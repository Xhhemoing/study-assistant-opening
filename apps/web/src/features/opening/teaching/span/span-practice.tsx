import type { LearningObservation, StudySessionIntent } from "@aistudy/contracts";
import { practiceScope } from "../../learning/practice-draft";
import type { SpanExecutionPhase } from "./span-session-client";
import {
  buildDecisionInput,
  nextLearningStep,
  resolveRuntimeScaffoldPolicy,
  SPAN_REQUIREMENT_KEY,
  SPAN_SKILL_LABEL,
  type RuntimeScaffoldPolicy,
  type SnapshotObservation,
} from "@aistudy/domain";

/** Derive authoritative PUSH_LIMIT scaffold policy from server-qualified span observations. */
export function spanScaffoldPolicyFromObservations(
  observations: ReadonlyArray<LearningObservation>,
): RuntimeScaffoldPolicy {
  const snapshotObservations: SnapshotObservation[] = observations.map((row) => ({
    id: row.id,
    skillLabel: SPAN_SKILL_LABEL,
    requirementKey: SPAN_REQUIREMENT_KEY,
    problemId: row.problemId ?? null,
    attemptedAt: row.submittedAt ?? row.occurredAt,
    submittedAt: row.submittedAt ?? null,
    assistance: row.assistance,
    verifiedCorrect: row.eligibility?.verifiedCorrect ?? "unknown",
    independentAttempt: row.eligibility?.independentAttempt ?? "unknown",
    usableForCurrentVersion: row.eligibility?.usableForCurrentVersion ?? "unknown",
    errors:
      row.outcome === "incorrect" &&
      row.serverEvaluation?.evaluatorVersion === "span-exact-v1" &&
      row.serverEvaluation.skills
        ? Object.entries(row.serverEvaluation.skills)
            .filter(([, value]) => value === "incorrect")
            .slice(0, 3)
            .map(([label]) => ({
              observationId: row.id,
              label,
              feedback: "这一步在先前作答中有误，结合原题确认原因。",
              source: "verified_steps" as const,
            }))
        : [],
  }));
  const decisionInput = buildDecisionInput({
    observations: snapshotObservations,
    wantsFullExplanation: false,
  });
  const { reasonCode } = nextLearningStep(decisionInput);
  const newestAttempt = decisionInput.observations[0];
  const hasNewerUnqualifiedAttempt =
    newestAttempt !== undefined &&
    (newestAttempt.usableForCurrentVersion !== "yes" ||
      newestAttempt.verifiedCorrect !== "yes" ||
      newestAttempt.independentAttempt !== "yes");
  const decisionReasonCode =
    hasNewerUnqualifiedAttempt && reasonCode === "independent"
      ? "needs_check"
      : reasonCode;
  return resolveRuntimeScaffoldPolicy({
    conceptKey: SPAN_REQUIREMENT_KEY,
    observations: decisionInput.observations,
    decisionReasonCode,
  });
}

/** Faded examples start with the first hint unless the learner is consolidating or in PUSH_LIMIT withdrawal. */
export function spanStartsWithHint(
  problemId: string,
  intent: StudySessionIntent,
  executionPhase?: SpanExecutionPhase,
  scaffoldMode?: "standard" | "push_limit",
) {
  if (scaffoldMode === "push_limit") return false;
  return problemId === "span-faded-3d" && (executionPhase?.phase ?? intent.learningPhase) !== "consolidate";
}

export function spanPracticeScope(courseId: string, retestId?: string, newEvidenceEventId?: string, activityId?: string, problemId?: string): string {
  const parts = JSON.parse(practiceScope(courseId, "span", retestId ? { retestId, skillLabel: "线性组合与 span", prompt: "span delayed check", requirementKey: SPAN_REQUIREMENT_KEY } : null)) as unknown[];
  // The existing activity and prompt slots isolate this lesson and its step.
  // Legacy drafts keep their exact seven-element scope.
  if (activityId) { parts[3] = activityId; parts[6] = problemId ?? null; }
  if (newEvidenceEventId) parts.push(newEvidenceEventId);
  return JSON.stringify(parts);
}
