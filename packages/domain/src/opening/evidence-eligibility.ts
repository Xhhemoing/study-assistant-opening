import { evaluateAssistance, evaluateDelayedCheck } from "./evidence-eligibility-timing";
import { evaluateAiCorrectness } from "./ai-evaluation";
import { isPlainCartridgeRecord, readCartridgeDataProperty } from "./cartridges/clone-cartridge-data";
import {
  malformedCartridgeEmission,
  qualifyCartridgeEmission,
  type CartridgeEvidenceObservationFacts,
  type CartridgeEvidenceQualification,
  type CartridgeObservationEmission,
} from "./cartridges/evidence-gate";
import type { CartridgeRegistry } from "./cartridges/registry";
import type {
  EvidenceEligibility,
  EvidenceEligibilityContext,
  EvidenceEligibilityReasonCode,
  EvidenceEligibilityValue,
  EvidenceObservation,
} from "./evidence-eligibility-types";

export type {
  EvidenceEligibility,
  EvidenceEligibilityContext,
  EvidenceEligibilityReasonCode,
  EvidenceEligibilityValue,
  EvidenceHelpExposure,
  EvidenceObservation,
  EvidenceVersionApplicability,
} from "./evidence-eligibility-types";

type Reasons = Set<EvidenceEligibilityReasonCode>;

/** Effective current-attempt help; a self-report cannot erase an established delivery. */
export function resolveEvidenceAssistance(observation: EvidenceObservation, context: EvidenceEligibilityContext) {
  if (context.selfReportedAnswerConditions?.copiedAnswer) return "revealed" as const;
  const assistance = evaluateAssistance(observation, context.helpHistory, new Set()).assistance;
  if (assistance === "revealed") return assistance;
  if (context.examAttempt?.lessonAssistance === true || context.examAttempt?.partialExample === true) return "hinted" as const;
  if (assistance === "hinted") return assistance;
  if (context.examAttempt && (context.examAttempt.lessonAssistance === null
    || context.examAttempt.partialExample === null
    || context.examAttempt.firstFamilyExposure === null || context.examAttempt.exposureCoverage !== undefined)) return "unknown" as const;
  return assistance;
}

function evaluateCorrectness(
  observation: EvidenceObservation,
  check: EvidenceEligibilityContext["referenceCheck"],
  reasons: Reasons,
  automatic: EvidenceEligibilityContext["serverEvaluation"],
  authority: EvidenceEligibilityContext["referenceCheckAuthority"],
): EvidenceEligibilityValue {
  if (observation.verdictSource === "deterministic") {
    const supported = automatic && (
      automatic.evaluatorVersion === "matrix-exact-v1" && automatic.specVersion === "matrix-arithmetic-v1"
      || automatic.evaluatorVersion === "exam-choice-exact-v1" && automatic.specVersion === "exam-choice-v1"
      || automatic.evaluatorVersion === "span-exact-v1" && automatic.specVersion === "span-v1"
      || automatic.evaluatorVersion === "teaching-key-exact-v1" && automatic.specVersion === "teaching-key-v1"
    );
    if (!automatic || !supported || automatic.evaluatorVersion === "span-exact-v1" && automatic.decision === "correct" && automatic.coreEvidenceComplete !== true) {
      reasons.add("server_evaluation_incomplete"); return "unknown";
    }
    if (!observation.observationId || automatic.observationId !== observation.observationId
      || automatic.attemptId !== observation.attemptId || automatic.problemId !== observation.problemId
      || automatic.itemVersionId !== observation.itemVersionId || automatic.requirementKey !== observation.requirementKey) {
      reasons.add("server_evaluation_identity_mismatch"); return "unknown";
    }
    if (automatic.decision === "abstain") { reasons.add("server_evaluation_abstained"); return "unknown"; }
    if (automatic.outcome !== observation.outcome || automatic.decision !== automatic.outcome) {
      reasons.add("server_evaluation_outcome_conflict"); return "unknown";
    }
    reasons.add(automatic.outcome === "correct" ? "deterministic_correct" : "deterministic_incorrect");
    return automatic.outcome === "correct" ? "yes" : "no";
  }
  if (observation.verdictSource !== "reference_checked") {
    reasons.add("verification_source_untrusted");
    if (observation.verdictSource === "self_report" && check) reasons.add("learner_reference_compare");
    return "unknown";
  }
  if (!check?.referenceId || !check.method || !check.checkerId || !check.outcome) {
    reasons.add("reference_check_incomplete");
    return "unknown";
  }
  if (check.attemptId !== observation.attemptId || check.problemId !== observation.problemId || check.itemVersionId !== observation.itemVersionId) {
    reasons.add("reference_check_identity_mismatch");
    return "unknown";
  }
  if (check.scope !== "whole_answer") {
    reasons.add("reference_check_scope_incomplete");
    return "unknown";
  }
  if (check.outcome !== observation.outcome) {
    reasons.add("reference_check_outcome_conflict");
    return "unknown";
  }
  if (check.outcome === "unverified") {
    reasons.add("outcome_unverified");
    return "unknown";
  }
  if (authority === "learner" || /^learner_self_compare(?:\s|$)/.test(check.method)) {
    reasons.add("learner_reference_compare");
    return "unknown";
  }
  if (authority !== "independent_review") {
    reasons.add("reference_check_authority_unknown");
    return "unknown";
  }
  // A trusted server context can establish an independently reviewed reference check.
  reasons.add(check.outcome === "correct" ? "reference_checked_correct" : "reference_checked_incorrect");
  return check.outcome === "correct" ? "yes" : "no";
}

function evaluateVersion(
  observation: EvidenceObservation,
  version: EvidenceEligibilityContext["version"],
  reasons: Reasons,
): EvidenceEligibilityValue {
  if (!version || version.applicability === "version_unknown") {
    reasons.add("version_unknown");
    return "unknown";
  }
  if (version.applicability === "unavailable" || version.applicability === "privacy_excluded") {
    reasons.add(version.applicability === "unavailable" ? "version_unavailable" : "version_privacy_excluded");
    return "no";
  }
  if (version.applicability === "changed_needs_check") {
    reasons.add("version_changed_needs_check");
    return "unknown";
  }
  if (version.applicability === "exact") {
    const exact = version.currentItemVersionId === observation.itemVersionId;
    reasons.add(exact ? "version_exact" : "version_exact_mismatch");
    return exact ? "yes" : "unknown";
  }
  const confirmation = version.equivalence;
  const equivalent = Boolean(
    confirmation?.confirmationId && observation.courseId && observation.requirementKey &&
    confirmation.courseId === observation.courseId &&
    confirmation.requirementKey === observation.requirementKey &&
    confirmation.problemId === observation.problemId &&
    confirmation.fromItemVersionId === observation.itemVersionId &&
    version.currentItemVersionId && confirmation.toItemVersionId === version.currentItemVersionId,
  );
  reasons.add(equivalent ? "version_equivalent_confirmed" : "version_equivalence_unconfirmed");
  return equivalent ? "yes" : "unknown";
}

/** Pure qualification of captured facts. Does not replace them or infer mastery. */
export function evaluateEvidenceEligibility(
  observation: EvidenceObservation,
  context: EvidenceEligibilityContext,
): EvidenceEligibility {
  const result: EvidenceEligibility = {
    independentAttempt: "unknown",
    verifiedCorrect: "unknown",
    usableForCurrentVersion: "unknown",
    usableForDelayedCheck: "unknown",
    reasonCodes: [],
    policyVersion: "opening-evidence-v4",
  };
  if (context.courseRetestEvidence) result.usableForDelayedCheck = "no";
  if (context.courseRetestEvidence === "unqualified_reserved") result.independentAttempt = "no";
  if (!observation.attemptId || !observation.problemId || !observation.itemVersionId) {
    result.reasonCodes.push("observation_identity_incomplete");
    return result;
  }
  const reasons: Reasons = new Set();
  const assistance = evaluateAssistance(observation, context.helpHistory, reasons);
  result.independentAttempt = context.courseRetestEvidence === "unqualified_reserved" ? "no" : assistance.independent;
  if (context.selfReportedAnswerConditions?.copiedAnswer) {
    result.independentAttempt = "no";
    reasons.add("self_reported_copied_answer");
  }
  if (context.selfReportedAnswerConditions?.reportedGuess) {
    if (result.independentAttempt !== "no") result.independentAttempt = "unknown";
    reasons.add("self_reported_guess");
  }
  if (context.examAttempt?.lessonAssistance === true) {
    result.independentAttempt = "no";
    reasons.add("exam_lesson_assistance");
  }
  if (context.examAttempt && (context.examAttempt.lessonAssistance === null
    || context.examAttempt.firstFamilyExposure === null || context.examAttempt.partialExample === null)) {
    if (result.independentAttempt !== "no") result.independentAttempt = "unknown";
    reasons.add("exam_exposure_history_unknown");
  }
  if (context.examAttempt?.exposureCoverage !== undefined) {
    if (result.independentAttempt !== "no") result.independentAttempt = "unknown";
    reasons.add(context.examAttempt.exposureCoverage === "legacy_untracked_source"
      ? "exam_legacy_untracked_source" : "exam_exposure_history_unknown");
  }
  if (context.examAttempt?.partialExample === true) {
    result.independentAttempt = "no";
    reasons.add("exam_partial_example_exposure");
  }
  if (context.examAttempt?.firstFamilyExposure === false) {
    result.independentAttempt = "no";
    reasons.add("exam_family_already_seen");
  }
  if (context.examAttempt) {
    if (context.examAttempt.answerUnchanged === false) {
      result.independentAttempt = "no";
      reasons.add("exam_answer_changed");
    } else if (context.examAttempt.answerUnchanged !== true) {
      if (result.independentAttempt !== "no") result.independentAttempt = "unknown";
      reasons.add("exam_answer_history_unknown");
    }
  }
  result.verifiedCorrect = observation.verdictSource === "ai_graded"
    ? evaluateAiCorrectness(observation, context.aiEvaluation, reasons)
    : evaluateCorrectness(observation, context.referenceCheck, reasons, context.serverEvaluation, context.referenceCheckAuthority);
  result.usableForCurrentVersion = evaluateVersion(observation, context.version, reasons);
  if (context.courseRetestEvidence) reasons.add("delayed_prerequisite_not_met");
  else result.usableForDelayedCheck = evaluateDelayedCheck(
    observation,
    context.delayedCheck,
    [result.independentAttempt, result.verifiedCorrect, result.usableForCurrentVersion],
    assistance.priorAnswer,
    reasons,
  );
  result.reasonCodes = [...reasons].sort();
  return result;
}

/** Server-assembled cartridge facts: the trusted registry plus raw emissions keyed by observation id. */
export type CartridgeEvidenceInput = {
  registry: CartridgeRegistry;
  emissions: Readonly<Record<string, CartridgeObservationEmission>>;
};

/**
 * Cartridge metadata can only withhold formal qualification, never grant it. An emission
 * that is not from an L4 cartridge with a verified distinguishable probe stays honest
 * practice/continuity feedback: correctness and delayed-check use become unknown.
 */
export function applyCartridgeEvidenceGate(
  eligibility: EvidenceEligibility,
  qualification: CartridgeEvidenceQualification | null | undefined,
): EvidenceEligibility {
  if (!qualification || qualification.qualified) return eligibility;
  const reasonCodes = [...new Set<EvidenceEligibilityReasonCode>([...eligibility.reasonCodes, "verification_source_untrusted"])].sort();
  return {
    ...eligibility,
    verifiedCorrect: "unknown",
    usableForDelayedCheck: eligibility.usableForDelayedCheck === "no" ? "no" : "unknown",
    reasonCodes,
  };
}

/** Gate an already-qualified observation by its cartridge emission, if one was recorded. */
export function gateObservationCartridgeEvidence(
  eligibility: EvidenceEligibility,
  observationId: string,
  observation: CartridgeEvidenceObservationFacts,
  input: CartridgeEvidenceInput | null | undefined,
): { eligibility: EvidenceEligibility; qualification: CartridgeEvidenceQualification | null } {
  if (input == null) return { eligibility, qualification: null };
  let qualification: CartridgeEvidenceQualification;
  try {
    if (!isPlainCartridgeRecord(input)) throw new TypeError("Cartridge evidence input requires a plain record");
    const emissionsProperty = Object.getOwnPropertyDescriptor(input, "emissions");
    if (!emissionsProperty) return { eligibility, qualification: null };
    if (!Object.hasOwn(emissionsProperty, "value")) throw new TypeError("Cartridge emissions require a data property");

    const emissions: unknown = emissionsProperty.value;
    if (emissions === undefined) return { eligibility, qualification: null };
    if (!isPlainCartridgeRecord(emissions)) throw new TypeError("Cartridge emissions require a plain record");
    const entry = Object.getOwnPropertyDescriptor(emissions, observationId);
    if (!entry) return { eligibility, qualification: null };
    if (!Object.hasOwn(entry, "value")) throw new TypeError("Cartridge emission requires a data property");

    qualification = qualifyCartridgeEmission(readCartridgeDataProperty(input, "registry"), entry.value, observation);
  } catch {
    qualification = malformedCartridgeEmission();
  }
  return { eligibility: applyCartridgeEvidenceGate(eligibility, qualification), qualification };
}

/** `evaluateEvidenceEligibility` followed by the optional cartridge gate. */
export function evaluateCartridgeEvidenceEligibility(
  observation: EvidenceObservation,
  context: EvidenceEligibilityContext,
  cartridge?: { registry: CartridgeRegistry; emission: CartridgeObservationEmission } | null,
): { eligibility: EvidenceEligibility; qualification: CartridgeEvidenceQualification | null } {
  const eligibility = evaluateEvidenceEligibility(observation, context);
  if (cartridge === null || cartridge === undefined) return { eligibility, qualification: null };
  let qualification: CartridgeEvidenceQualification;
  try {
    if (!isPlainCartridgeRecord(cartridge)) throw new TypeError("Cartridge evidence wrapper requires a plain record");
    const registryProperty = Object.getOwnPropertyDescriptor(cartridge, "registry");
    const emissionProperty = Object.getOwnPropertyDescriptor(cartridge, "emission");
    if (!registryProperty || !Object.hasOwn(registryProperty, "value")
      || !emissionProperty || !Object.hasOwn(emissionProperty, "value")) {
      throw new TypeError("Cartridge evidence wrapper requires data properties");
    }
    qualification = qualifyCartridgeEmission(registryProperty.value, emissionProperty.value,
      { outcome: observation.outcome ?? null, requirementKey: observation.requirementKey ?? null });
  } catch {
    qualification = malformedCartridgeEmission();
  }
  return { eligibility: applyCartridgeEvidenceGate(eligibility, qualification), qualification };
}
