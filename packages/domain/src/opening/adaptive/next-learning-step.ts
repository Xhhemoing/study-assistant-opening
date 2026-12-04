import type { FrozenOriginalContext } from "../../diagnostic-placement";
import type { LearningDecisionCandidate } from "../learning-decision";
import { resolveRuntimeScaffoldPolicy } from "../dual-mastery-ledger";
import { remediationLimitEvidence } from "../remediation-cycle";
import { metacognitiveStepMetadata } from "./metacognitive-epistemic-bridge";
import type { LearningPhase, NextLearningStep, NextLearningStepInput, SnapshotObservation } from "./snapshot-sources";

// Restored D5 assisted-success policy plus evidenced D4 remediation cycles.
export const NEXT_LEARNING_STEP_VERSION = "next-learning-step-6";

/** Four-stage selection is metadata around the existing activity policy. */
export function learningPhaseForInput(input: Pick<NextLearningStepInput, "observations" | "dueRetest" | "learningPhase" | "phaseSource">): { phase: LearningPhase; source: "automatic" | "explicit" } {
  if (input.learningPhase === "maintain" && !input.dueRetest) return { phase: "explore", source: input.phaseSource ?? "explicit" };
  if (input.learningPhase) return { phase: input.learningPhase, source: input.phaseSource ?? "explicit" };
  if (input.dueRetest) return { phase: "maintain", source: "automatic" };
  const observations = input.observations.filter(row => row.usableForCurrentVersion === "yes");
  if (!observations.length || observations.every(row => row.verifiedCorrect === "unknown")) return { phase: "explore", source: "automatic" };
  if (observations[0]?.verifiedCorrect === "no") return { phase: "new_learning", source: "automatic" };
  if (observations[0]?.assistance === "hinted" || observations[0]?.assistance === "revealed") return { phase: "consolidate", source: "automatic" };
  return { phase: "explore", source: "automatic" };
}

export function withLearningPhase(decision: NextLearningStep, input: NextLearningStepInput): NextLearningStep {
  // Keep the historical shape byte-for-byte for legacy callers and receipts.
  if (input.learningPhase === undefined && input.dueRetest === undefined && input.phaseSource === undefined) return decision;
  const phase = learningPhaseForInput(input);
  return { ...decision, phase: phase.phase, phaseSource: phase.source };
}

function unresolvedOriginalError(observations: readonly SnapshotObservation[], context: FrozenOriginalContext): SnapshotObservation | undefined {
  const attemptIndex = observations.findIndex(row => row.id === context.originalAttemptId);
  // An external attempt key can still be resolved by its original problem identity.
  const index = attemptIndex >= 0 ? attemptIndex : observations.findIndex(row =>
    row.problemId === context.originalItemId && row.verifiedCorrect === "no");
  const original = observations[index];
  if (original?.verifiedCorrect !== "no") return undefined;

  const solved = observations.slice(0, index).some(row => row.verifiedCorrect === "yes"
    && (row.problemId === context.originalItemId || (original.problemId !== null && row.problemId === original.problemId)));
  return solved ? undefined : original;
}

/** Capture only branches actually evaluated, in priority order; later rules did not compete. */
export function captureNextLearningStep(input: NextLearningStepInput): {
  decision: NextLearningStep; candidates: LearningDecisionCandidate[];
} {
  const candidates: LearningDecisionCandidate[] = [];
  const check = (action: NextLearningStep["activityKind"], eligible: boolean, reason: string, rejected: string, evidenceRefs: string[] = []) => {
    candidates.push({ action, eligible, reasonCodes: [eligible ? reason : rejected], evidenceRefs });
    return eligible;
  };
  const placement = input.placementRoute;
  const metacognition = metacognitiveStepMetadata(input);
  const result = (
    activityKind: NextLearningStep["activityKind"],
    reasonCode: NextLearningStep["reasonCode"],
    focusObservationId: string | null = null,
    extra?: Pick<NextLearningStep, "scaffoldMode">,
  ) =>
    ({ decision: withLearningPhase({ activityKind, focusObservationId, reasonCode, ...(placement !== undefined
      ? { placementRoute: placement.route, holdoutVerificationRequired: placement.holdoutVerificationRequired }
      : {}), ...metacognition, ...(extra ?? {}) }, input), candidates });
  const phase = learningPhaseForInput(input);
  if (input.learningPhase === "new_learning") {
    check("full_explain", true, "explicit_new_learning", "explicit_new_learning");
    return result("full_explain", "requested_full");
  }
  if (input.dueRetest && phase.phase === "maintain") {
    check("transfer_check", true, "due_retest", "due_retest");
    return result("transfer_check", "due_retest");
  }
  const remediationRefs = remediationLimitEvidence(input.remediationCycles);
  if (input.wantsFullExplanation && remediationRefs) {
    check("full_explain", true, "requested_full", "not_requested_full");
    return result("full_explain", "requested_full");
  }
  if (remediationRefs) {
    check("diagnose", true, "remediation_limit", "remediation_limit", remediationRefs);
    return result("diagnose", "remediation_limit", input.observations[0]?.id ?? null);
  }
  if (input.learningPhase === "consolidate") {
    const automatic = input.phaseSource === "automatic";
    const reasonCode = automatic ? "self_check_continue" : "requested_consolidate";
    const candidateReason = automatic ? "self_check_continue" : "explicit_consolidate";
    check("reduced_help_practice", true, candidateReason, candidateReason);
    return result("reduced_help_practice", reasonCode);
  }
  if (check("full_explain", !!input.wantsFullExplanation, "requested_full", "not_requested_full")) return result("full_explain", "requested_full");
  const observations = input.observations.filter(row => row.usableForCurrentVersion === "yes");
  const latest = observations[0], refs = observations.map(row => `observation:${row.id}`);
  if (input.drilldownSnapshot?.status === "restore_original_attempt"
    && input.drilldownSnapshot.rootCause === "integration_step_coordination" && input.drilldownSnapshot.restoreContext) {
    const original = unresolvedOriginalError(observations, input.drilldownSnapshot.restoreContext);
    if (original) {
      check("targeted_explain", true, "drilldown_integration_step_restore", "drilldown_integration_step_restore", [`observation:${original.id}`]);
      return result("targeted_explain", "verified_incorrect", original.id);
    }
  }
  if (!latest && placement?.route === "inferred_skip_candidate") {
    check("transfer_check", true, "placement_inferred_skip_holdout_check", "placement_inferred_skip_holdout_check");
    return result("transfer_check", "correct_needs_independent_check");
  }
  if (check("diagnose", !latest, "no_evidence", "has_current_evidence", refs)) return result("diagnose", "no_evidence");
  const lastCorrectIndex = observations.findIndex(row => row.verifiedCorrect === "yes");
  // A verified success resolves earlier errors; only inspect the latest unresolved segment.
  const unresolved = lastCorrectIndex < 0 ? observations : observations.slice(0, lastCorrectIndex);
  const assistedErrors = unresolved.filter(row => row.verifiedCorrect === "no"
    && (row.assistance === "hinted" || row.assistance === "revealed") && row.errors?.some(error => error.source === "verified_steps"));
  const [newerError, olderError] = assistedErrors;
  const sharedError = newerError?.errors?.find(error => error.source === "verified_steps"
    && olderError?.errors?.some(previous => previous.source === "verified_steps" && previous.label === error.label));
  if (check("full_explain", Boolean(newerError && olderError && sharedError), "repeated_assisted_error", "not_repeated_assisted_error",
    newerError && olderError ? [`observation:${newerError.id}`, `observation:${olderError.id}`] : refs))
    return result("full_explain", "repeated_assisted_error", newerError!.id);
  if (check("targeted_explain", latest!.verifiedCorrect === "no", "verified_incorrect", "latest_not_verified_incorrect", [`observation:${latest!.id}`]))
    return result("targeted_explain", "verified_incorrect", latest!.id);
  if (check("diagnose", observations.every(row => row.verifiedCorrect === "unknown"), "unverified_only", "has_verified_evidence", refs)) return result("diagnose", "unverified_only");
  const assistedSuccess = latest?.verifiedCorrect === "yes"
    && (latest.assistance === "hinted" || latest.assistance === "revealed");
  if (check("reduced_help_practice", assistedSuccess, "assisted_success", "not_assisted_success", latest ? [`observation:${latest.id}`] : refs))
    return result("reduced_help_practice", "assisted_success");
  if (latest && metacognition?.metacognitiveRoute === "lucky_guess_verification_probe") {
    check("transfer_check", true, "correct_needs_independent_check", "no_lucky_guess", [`observation:${latest.id}`]);
    return result("transfer_check", "correct_needs_independent_check");
  }
  const recent = observations.slice(0, 3);
  const assistedCount = recent.filter(row => row.assistance === "hinted" || row.assistance === "revealed").length;
  if (check("reduced_help_practice", assistedCount > recent.length / 2, "assistance_dependent", "no_assisted_majority", recent.map(row => `observation:${row.id}`)))
    return result("reduced_help_practice", "assistance_dependent");
  const scaffoldPolicy = resolveRuntimeScaffoldPolicy({
    conceptKey: observations[0]?.requirementKey ?? observations[0]?.skillLabel ?? "skill",
    observations,
  });
  if (check("transfer_check", scaffoldPolicy.mode === "push_limit", "push_limit_scaffold_withdrawal", "not_push_limit", refs))
    return result("transfer_check", "independent", null, { scaffoldMode: "push_limit" });
  if (check("transfer_check", input.status === "observed_independent", "independent", "not_observed_independent", refs)) return result("transfer_check", "independent");
  if (check("transfer_check", latest!.verifiedCorrect === "yes" && latest!.independentAttempt === "unknown"
    && latest!.assistance !== "hinted" && latest!.assistance !== "revealed", "correct_needs_independent_check", "no_unknown_independence_check", [`observation:${latest!.id}`]))
    return result("transfer_check", "correct_needs_independent_check");
  check("diagnose", true, "needs_check", "needs_check", refs);
  return result("diagnose", "needs_check");
}

/** Select the next activity from effective observation heads, newest first. */
export function nextLearningStep(input: NextLearningStepInput): NextLearningStep {
  return captureNextLearningStep(input).decision;
}
