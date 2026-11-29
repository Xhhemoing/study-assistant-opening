"use client";

import type { TeachingLearnerFocus } from "@aistudy/contracts";
import { useOpeningLocale } from "../opening-copy";

/** A concise explanation of the activity's saved teaching intention, not a mastery claim. */
export function TeachingGoalGuidance({ focus }: { focus?: TeachingLearnerFocus }) {
  const { copy } = useOpeningLocale();
  const goal = focus?.goalContext;
  if (!goal) return null;
  const repair = focus.prerequisiteRepair;
  const t = copy.goalGuidance;
  return <aside className="rounded-lg bg-surface-2 px-3 py-2 text-xs leading-6 text-text-2" aria-label={copy.terms.currentGoal}>
    <p className="font-medium text-text">{goal.mode === "exam" ? t.examFocus : t.understandFocus}</p>
    {goal.reasonCode === "deadline_near" ? <p>{goal.daysRemaining === 0 ? t.deadlineToday : t.deadlineDays(goal.daysRemaining ?? 0)}</p> : null}
    {repair ? <details className="mt-1">
      <summary className="min-h-11 cursor-pointer py-2">{t.repairSummary(repair.skillLabel, repair.returnToSkillLabel)}</summary>
      <p>{repair.reason}</p>
      <p>{t.repairDuration(repair.maxMinutes, repair.stopCondition)}</p>
    </details> : null}
  </aside>;
}
