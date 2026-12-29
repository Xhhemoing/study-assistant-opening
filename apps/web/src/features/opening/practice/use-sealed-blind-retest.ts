"use client";

import { useRef, useState } from "react";
import type { StudyBoundary, VariantFamily } from "@aistudy/domain";
import { z } from "zod";
import type { SealedSubmitCommand, SealedSubmitOutcome } from "./study-template-shell";
import { retestDiscipline, workbenchHeaders, workbenchUrl, type DueBlindSlot } from "./workbench-identity";

const issuedSchema = z.object({
  status: z.literal("ready"),
  reservationToken: z.string().min(1),
  problem: z.object({
    family: z.string(),
    itemId: z.string().min(1),
    promptBlocks: z.array(z.discriminatedUnion("kind", [
      z.object({ kind: z.literal("text"), text: z.string() }),
      z.object({ kind: z.literal("math"), latex: z.string() }),
      z.object({ kind: z.literal("table"), headers: z.array(z.string()), rows: z.array(z.array(z.string())) }),
    ])).min(1),
  }),
});
const resultSchema = z.object({
  kind: z.enum(["committed", "retry_same", "rejected"]),
  messageZh: z.string().min(1),
});

function formatPromptBlocks(problem: z.infer<typeof issuedSchema>["problem"]): string {
  return problem.promptBlocks
    .map((b) => (b.kind === "text" ? b.text : b.kind === "math" ? b.latex : [b.headers, ...b.rows].map((r) => r.join(" | ")).join("\n")))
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

export function useSealedBlindRetest() {
  const [session, setSession] = useState<{
    slot: DueBlindSlot;
    issued: z.infer<typeof issuedSchema>;
  } | null>(null);
  const [revision, setRevision] = useState(0);
  const [message, setMessage] = useState("");
  const [opening, setOpening] = useState(false);
  const issuing = useRef(false);

  async function start(slot: DueBlindSlot) {
    if (issuing.current || session) return;
    issuing.current = true;
    setOpening(true);
    setMessage("");
    try {
      const res = await fetch(workbenchUrl("blind-variant"), {
        method: "POST",
        headers: workbenchHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify({ action: "issue", family: slot.family, problemId: slot.problemId }),
      });
      const raw = await res.json();
      const issued = issuedSchema.safeParse(raw);
      if (!res.ok || !issued.success || issued.data.problem.family !== slot.family) {
        setMessage(typeof raw?.messageZh === "string" ? raw.messageZh : "暂时无法开启这道复测题，请重新读取。");
        return;
      }
      setSession({ slot, issued: issued.data });
    } catch {
      setMessage("网络异常，未能开启 48 小时闭卷复测。");
    } finally {
      issuing.current = false;
      setOpening(false);
    }
  }

  async function submit(cmd: SealedSubmitCommand): Promise<SealedSubmitOutcome> {
    if (!session || cmd.itemId !== session.issued.problem.itemId) {
      return { kind: "rejected", messageZh: "闭卷会话已失效，请重新发起复测。" };
    }
    const { family, problemId } = session.slot;
    const res = await fetch(workbenchUrl("blind-variant"), {
      method: "POST",
      headers: workbenchHeaders({ "Content-Type": "application/json" }),
      body: JSON.stringify({
        action: "submit", family, problemId, itemId: cmd.itemId,
        reservationToken: session.issued.reservationToken, mutationId: cmd.mutationId,
        rawAnswer: parseSubmittedAnswer(family, cmd.draft.value), assisted: false,
      }),
    });
    const result = resultSchema.safeParse(await res.json());
    if (!result.success || (!res.ok && result.data.kind !== "rejected")) {
      return { kind: "retry_same", messageZh: "网络未确认提交结果，可按原锁定答案重试。" };
    }
    if (result.data.kind === "committed") {
      setMessage(result.data.messageZh);
      setSession(null);
      setRevision(count => count + 1);
    }
    return result.data;
  }

  const boundary: StudyBoundary | null = session ? {
    kind: "sealed", scope: "practice:" + retestDiscipline(session.slot.family),
    epoch: revision + 1, itemId: session.issued.problem.itemId, inputSchemaKey: "text.v1",
    prompt: formatPromptBlocks(session.issued.problem),
  } : null;
  return { boundary, family: session?.slot.family, revision, message, opening, start, submit, leave: () => setSession(null) };
}
