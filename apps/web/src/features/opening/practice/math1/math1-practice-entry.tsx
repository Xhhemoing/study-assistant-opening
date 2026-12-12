"use client";

import { useState } from "react";
import type { Math1CurriculumPayload } from "../math1-exam-types";
import {
  StudyTemplateShell,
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
};

const DEFAULT_MASTERY = { e2: 0, e1: 0 } as const;
const DEFAULT_BLIND: StudyTemplateShellProps["blind"] = {
  phase: "waiting",
  publicProblem: null,
  settledMark: null,
};

const defaultSubmitBlind = async (): Promise<BlindSubmitReceipt> => ({
  kind: "rejected",
  messageZh: "当前未处于有效闭卷签发会话，请从到期复测入口进入。",
});

export function Math1PracticeEntry({
  initialView,
  curriculum,
  liveModelReady,
  studioInitialProblem,
  initialMastery = DEFAULT_MASTERY,
  initialBlind = DEFAULT_BLIND,
}: Math1PracticeEntryProps) {
  const [mode, setMode] = useState<StudyTemplateMode>(
    initialView === "studio" ? "deep_atelier" : "sprint_exam",
  );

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
      blind={initialBlind}
      renderMath={(latex) => <code className="font-mono text-xs">{latex}</code>}
      onSubmitBlind={defaultSubmitBlind}
    />
  );
}
