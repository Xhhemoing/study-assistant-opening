"use client";

import { useCallback, useEffect, useState } from "react";
import type { BlindClientProblemView, StudyBoundary, VariantFamily } from "@aistudy/domain";
import type { SealedSubmitCommand, SealedSubmitOutcome } from "./study-template-shell";

export type DueBlindSlot = Readonly<{
  family: VariantFamily;
  problemId: string;
  dueAt: number;
}>;

const KNOWN_FAMILIES: ReadonlySet<string> = new Set<VariantFamily>([
  "lhopital",
  "substitution",
  "improper",
  "page_bits",
  "list_unlink",
  "pv",
]);

function matchesDiscipline(family: VariantFamily, discipline: "math1" | "cs408"): boolean {
  const isCs408 = family === "page_bits" || family === "list_unlink" || family === "pv";
  return discipline === "cs408" ? isCs408 : !isCs408;
}

function formatPromptBlocks(problem: BlindClientProblemView): string {
  return problem.promptBlocks
    .map((b) => (b.kind === "text" ? b.text : b.kind === "math" ? b.latex : b.rows.map((r) => r.join(" | ")).join("\n")))
    .join("\n");
}

function parseSubmittedAnswer(family: VariantFamily, raw: unknown): unknown {
  const text = typeof raw === "string" ? raw.trim() : "";
  if (family === "list_unlink") {
    return text.split(/[;\n,]+/).map((s) => s.trim()).filter(Boolean);
  }
  if (family === "pv") {
    try {
      return JSON.parse(text);
    } catch {
      return text;
    }
  }
  return text;
}

export function useSealedBlindRetest(input: {
  discipline: "math1" | "cs408";
  scope: string;
  externalBoundary?: StudyBoundary;
  initialE2?: number;
}) {
  const [dueSlots, setDueSlots] = useState<readonly DueBlindSlot[]>([]);
  const [sealedSession, setSealedSession] = useState<{
    family: VariantFamily;
    problemId: string;
    reservationToken: string;
    problem: BlindClientProblemView;
    epoch: number;
  } | null>(null);
  const [e2Bonus, setE2Bonus] = useState(0);
  const [bannerZh, setBannerZh] = useState<string | null>(null);

  useEffect(() => {
    if (input.externalBoundary && input.externalBoundary.kind !== "open") return;
    let cancelled = false;
    void (async () => {
      try {
        const res = await fetch("/api/opening/practice/workbench/ledger", { cache: "no-store" });
        if (!res.ok || cancelled) return;
        const data = (await res.json()) as { dueRetests?: Array<{ problemId: string; dueAt: number }> };
        if (cancelled) return;
        const parsed: DueBlindSlot[] = [];
        for (const item of data.dueRetests ?? []) {
          const idx = item.problemId.indexOf(":");
          if (idx <= 0) continue;
          const fam = item.problemId.slice(0, idx);
          const pid = item.problemId.slice(idx + 1);
          if (KNOWN_FAMILIES.has(fam) && pid && matchesDiscipline(fam as VariantFamily, input.discipline)) {
            parsed.push({ family: fam as VariantFamily, problemId: pid, dueAt: item.dueAt });
          }
        }
        setDueSlots(parsed);
      } catch {
        // Ignore offline/unmocked fetch in isolated unit tests
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [input.discipline, input.externalBoundary]);

  const startBlindRetest = useCallback(
    async (slot: DueBlindSlot) => {
      setBannerZh(null);
      try {
        const res = await fetch("/api/opening/practice/workbench/blind-variant", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "issue", family: slot.family, problemId: slot.problemId }),
        });
        const json = (await res.json()) as {
          status?: string;
          reservationToken?: string;
          problem?: BlindClientProblemView;
          messageZh?: string;
        };
        if (!res.ok || json.status !== "ready" || !json.reservationToken || !json.problem) {
          setBannerZh(json.messageZh ?? "当前暂不满足 48 小时闭卷复测条件。");
          return;
        }
        setSealedSession((prev) => ({
          family: slot.family,
          problemId: slot.problemId,
          reservationToken: json.reservationToken!,
          problem: json.problem!,
          epoch: (prev?.epoch ?? 1) + 1,
        }));
      } catch {
        setBannerZh("网络异常，未能开启 48 小时闭卷复测。");
      }
    },
    [],
  );

  const submitSealed = useCallback(
    async (cmd: SealedSubmitCommand): Promise<SealedSubmitOutcome> => {
      if (!sealedSession) {
        return { kind: "rejected", messageZh: "闭卷会话已失效，请重新发起复测。" };
      }
      const res = await fetch("/api/opening/practice/workbench/blind-variant", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "submit",
          family: sealedSession.family,
          problemId: sealedSession.problemId,
          itemId: cmd.itemId,
          reservationToken: sealedSession.reservationToken,
          mutationId: cmd.mutationId,
          rawAnswer: parseSubmittedAnswer(sealedSession.family, cmd.draft.value),
          assisted: false,
        }),
      });
      const data = (await res.json()) as {
        kind?: "committed" | "retry_same" | "rejected";
        passed?: boolean;
        messageZh?: string;
      };
      if (!res.ok && data.kind !== "rejected") {
        return { kind: "retry_same", messageZh: data.messageZh ?? "网络未确认提交结果，可按原锁定答案重试。" };
      }
      const outcomeKind = data.kind === "committed" || data.kind === "rejected" ? data.kind : "retry_same";
      if (outcomeKind === "committed") {
        if (data.passed) setE2Bonus((n) => n + 1);
        setDueSlots((prev) => prev.filter((s) => !(s.family === sealedSession.family && s.problemId === sealedSession.problemId)));
        setBannerZh(data.messageZh ?? "本次 48 小时闭卷提交已确认。");
        setSealedSession(null);
      }
      return { kind: outcomeKind, messageZh: data.messageZh ?? "已收到闭卷提交确认。" };
    },
    [sealedSession],
  );

  const activeBoundary: StudyBoundary =
    input.externalBoundary && input.externalBoundary.kind !== "open"
      ? input.externalBoundary
      : sealedSession
        ? {
            kind: "sealed",
            scope: input.scope,
            epoch: sealedSession.epoch,
            itemId: sealedSession.problem.itemId,
            inputSchemaKey: "text.v1",
            prompt: formatPromptBlocks(sealedSession.problem),
          }
        : input.externalBoundary ?? { kind: "open", scope: input.scope, epoch: 1 };

  return {
    dueSlots,
    activeBoundary,
    isInternalSealed: Boolean(sealedSession),
    e2Total: (input.initialE2 ?? 0) + e2Bonus,
    settledBannerZh: bannerZh,
    startBlindRetest,
    submitSealed,
  };
}
