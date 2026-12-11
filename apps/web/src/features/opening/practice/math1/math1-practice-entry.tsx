"use client";

import { useState } from "react";
import { PracticeWorkbenchHost } from "../practice-workbench-host";
import type { ProblemEnvelope } from "../workbench-contract";
import type { Math1CurriculumPayload } from "../math1-exam-types";
import { Math1SprintWorkspace } from "./math1-sprint-workspace";

export type Math1PracticeEntryProps = {
  initialView: "math1" | "studio";
  curriculum: Math1CurriculumPayload;
  liveModelReady: boolean;
  studioInitialProblem: ProblemEnvelope;
};

export function Math1PracticeEntry({
  initialView,
  curriculum,
  liveModelReady,
  studioInitialProblem,
}: Math1PracticeEntryProps) {
  const [view, setView] = useState<"math1" | "studio">(initialView);

  if (view === "studio") {
    return (
      <div className="relative">
        <div className="fixed right-4 bottom-4 z-50">
          <button
            type="button"
            onClick={() => setView("math1")}
            className="rounded-pill border border-studio-pine-border bg-studio-pine px-3.5 py-2 text-xs font-semibold text-studio-on-pine shadow-studio-card hover:opacity-90"
          >
            切回 Math I 期末冲刺台
          </button>
        </div>
        <PracticeWorkbenchHost
          entryMode="capture_blind"
          initialProblem={studioInitialProblem}
        />
      </div>
    );
  }

  return (
    <Math1SprintWorkspace
      initialCurriculum={curriculum}
      liveModelReady={liveModelReady}
      onSwitchToV22Studio={() => setView("studio")}
    />
  );
}
