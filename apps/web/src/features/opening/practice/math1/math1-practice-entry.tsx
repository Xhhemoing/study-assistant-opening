"use client";

import { useState } from "react";
import type { Math1CurriculumPayload } from "../math1-exam-types";
import {
  StudyTemplateShell,
  type BlindSubmissionAnswer,
  type BlindSubmitReceipt,
  type StudyTemplateMode,
  type StudyTemplateShellProps,
} from "../study-template-shell";
import type { ProblemEnvelope } from "../workbench-contract";

export type Math1PracticeEntryProps = {
  initialView: "math1" | "studio";
  curriculum: Math1CurriculumPayload;
  liveModelReady: boolean;
  studioInitialProblem: ProblemEnvelope;
  initialMastery?: Readonly<{ e2: number; e1: number }>;
  initialBlind?: StudyTemplateShellProps["blind"];
  blindSubmitEndpoint?: string;
};

const DEFAULT_MASTERY = { e2: 0, e1: 0 } as const;
const DEFAULT_BLIND: StudyTemplateShellProps["blind"] = {
  phase: "waiting",
  publicProblem: null,
  settledMark: null,
};

export function Math1PracticeEntry({
  initialView,
  curriculum,
  liveModelReady,
  studioInitialProblem,
  initialMastery = DEFAULT_MASTERY,
  initialBlind = DEFAULT_BLIND,
  blindSubmitEndpoint,
}: Math1PracticeEntryProps) {
  const [mode, setMode] = useState<StudyTemplateMode>(
    initialView === "studio" ? "deep_atelier" : "sprint_exam",
  );

  // Never render an unsubmittable closed_book_active prompt without a real submission endpoint
  const effectiveBlind: StudyTemplateShellProps["blind"] =
    initialBlind.phase === "closed_book_active" && !blindSubmitEndpoint
      ? { phase: "closed_book_active", publicProblem: null, settledMark: null }
      : initialBlind;

  async function submitBlindToEndpoint(input: Readonly<{ itemId: string; answer: BlindSubmissionAnswer }>): Promise<BlindSubmitReceipt> {
    if (!blindSubmitEndpoint) {
      return { kind: "rejected", messageZh: "闭卷交卷通道未配置，保护态已锁定。" };
    }
    const resp = await fetch(blindSubmitEndpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(input),
    });
    if (!resp.ok) {
      return { kind: "retry_same", messageZh: "服务端暂未确认交卷回执，可按原锁定答案重试。" };
    }
    const data = (await resp.json()) as Partial<BlindSubmitReceipt>;
    if (data.kind === "accepted" || data.kind === "retry_same" || data.kind === "rejected") {
      return { kind: data.kind, messageZh: String(data.messageZh || "已收到交卷回执。") };
    }
    return { kind: "retry_same", messageZh: "回执格式异常，请重试。" };
  }

  return (
    <StudyTemplateShell
      mode={mode}
      onModeChange={setMode}
      deepAtelier={{
        entryMode: "capture_blind",
        initialProblem: studioInitialProblem,
      }}
      sprintExam={{
        initialCurriculum: curriculum,
        liveModelReady,
      }}
      mastery={initialMastery}
      blind={effectiveBlind}
      renderMath={(latex) => <code className="font-mono text-xs">{latex}</code>}
      onSubmitBlind={submitBlindToEndpoint}
    />
  );
}
