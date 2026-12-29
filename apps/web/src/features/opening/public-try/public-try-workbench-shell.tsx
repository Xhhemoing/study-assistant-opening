"use client";

import { ChallengeSheet } from "./challenge-sheet";
import { useEffect } from "react";
import { recordTryVisit } from "./handoff-client";
import type { TryChallenge, TryLocale } from "./challenges";
import type { CohortReportSummary, PartnerProfile } from "./partner-cohort";
import { PartnerGauntletSheet } from "./partner-gauntlet-sheet";
import { HandoutPractice } from "../practice/math1/handout-practice";
import { PublicTopBar } from "./public-top-bar";
import type { Math1CurriculumPayload } from "../practice/math1-exam-types";
import { PracticeWorkbenchHost, type PracticeView } from "../practice/practice-workbench-host";
import type { CourseScope } from "../practice/studio-course-scope";
import type { ProblemEnvelope } from "../practice/workbench-contract";

export function PublicTryWorkbenchShell({
  entry,
  authenticated = false,
  initialLocale = "zh",
  initialChallengeId,
  initialProblem,
  initialView,
  initialStageMode,
  initialCourseScope,
  math1Curriculum,
  liveModelReady,
  useHeavyStudio = false,
  partnerProfile,
  gauntletViewMode = "gauntlet",
  initialCohortReport = null,
}: {
  entry: "/login" | "/register";
  authenticated?: boolean;
  initialLocale?: TryLocale;
  initialChallengeId?: TryChallenge["id"];
  initialProblem?: ProblemEnvelope;
  initialView?: PracticeView;
  initialStageMode?: "study" | "sprint" | "import";
  initialCourseScope?: CourseScope;
  math1Curriculum?: Math1CurriculumPayload;
  liveModelReady?: boolean;
  useHeavyStudio?: boolean;
  partnerProfile?: PartnerProfile;
  gauntletViewMode?: "gauntlet" | "report";
  initialCohortReport?: CohortReportSummary | null;
}) {
  useEffect(() => {
    if (!authenticated && gauntletViewMode !== "report") recordTryVisit("opened");
  }, [authenticated, gauntletViewMode]);
  if (initialChallengeId) {
    return (
      <div className="v19-paper min-h-dvh">
        <PublicTopBar entry={entry} locale={initialLocale} authenticated={authenticated} />
        <ChallengeSheet
          entry={entry}
          initialLocale={initialLocale}
          initialChallengeId={initialChallengeId}
        />
      </div>
    );
  }
  if (initialStageMode === "import" && math1Curriculum) {
    return (
      <div lang={initialLocale} className="v19-paper min-h-dvh text-text">
        <PublicTopBar entry={entry} locale={initialLocale} returnTo="/opening/practice?import=1" />
        <main id="main-content">
          <HandoutPractice guest locale={initialLocale} curriculum={math1Curriculum} />
        </main>
      </div>
    );
  }
  if (!useHeavyStudio && partnerProfile) {
    return (
      <PartnerGauntletSheet
        entry={entry}
        authenticated={authenticated}
        partner={partnerProfile}
        locale={initialLocale}
        viewMode={gauntletViewMode}
        initialReport={initialCohortReport}
      />
    );
  }
  return (
    <PracticeWorkbenchHost
      entryMode="try"
      authEntry={entry}
      initialLocale={initialLocale}
      initialProblem={initialProblem}
      initialView={initialView}
      initialStageMode={initialStageMode === "sprint" ? "sprint" : "study"}
      initialCourseScope={initialCourseScope}
      math1Curriculum={math1Curriculum}
      liveModelReady={liveModelReady}
    />
  );
}
