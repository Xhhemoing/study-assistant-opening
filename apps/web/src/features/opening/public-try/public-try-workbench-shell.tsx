"use client";

import { ChallengeSheet } from "./challenge-sheet";
import type { TryChallenge, TryLocale } from "./challenges";
import { PracticeWorkbenchHost, type WorkbenchSurfaceNav } from "../practice/practice-workbench-host";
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
}: {
  entry: "/login" | "/register";
  initialLocale?: TryLocale;
  initialChallengeId?: TryChallenge["id"];
  initialProblem?: ProblemEnvelope;
  initialNav?: WorkbenchSurfaceNav;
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
    />
  );
}
