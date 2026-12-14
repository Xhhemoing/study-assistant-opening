"use client";

import { ChallengeSheet } from "./challenge-sheet";
import type { TryChallenge, TryLocale } from "./challenges";
import type { Math1CurriculumPayload } from "../practice/math1-exam-types";
import { PracticeWorkbenchHost, type WorkbenchSurfaceNav } from "../practice/practice-workbench-host";
import type { CourseScope } from "../practice/studio-course-scope";
import type { ProblemEnvelope } from "../practice/workbench-contract";

/**
 * Unified /try entry shell:
 * - Preserves exact { entry, initialLocale, initialChallengeId } contract tested by public-try-page.test.ts.
 * - Default /try mounts the real server-verified <PracticeWorkbenchHost entryMode="try" /> (ZERO fake data).
 * - Legacy deep-links (?challenge=os_vm_tlb etc.) continue to render ChallengeSheet cleanly.
 */
export function PublicTryWorkbenchShell({
  entry,
  initialLocale = "zh",
  initialChallengeId,
  initialProblem,
  initialNav,
  initialStageMode,
  initialCourseScope,
  math1Curriculum,
  liveModelReady,
}: {
  entry: "/login" | "/register";
  initialLocale?: TryLocale;
  initialChallengeId?: TryChallenge["id"];
  initialProblem?: ProblemEnvelope;
  initialNav?: WorkbenchSurfaceNav;
  initialStageMode?: "study" | "sprint";
  initialCourseScope?: CourseScope;
  math1Curriculum?: Math1CurriculumPayload;
  liveModelReady?: boolean;
}) {
  if (initialChallengeId) {
    return (
      <ChallengeSheet
        entry={entry}
        initialLocale={initialLocale}
        initialChallengeId={initialChallengeId}
      />
    );
  }
  return (
    <PracticeWorkbenchHost
      entryMode="try"
      authEntry={entry}
      initialProblem={initialProblem}
      initialNav={initialNav}
      initialStageMode={initialStageMode}
      initialCourseScope={initialCourseScope}
      math1Curriculum={math1Curriculum}
      liveModelReady={liveModelReady}
    />
  );
}
