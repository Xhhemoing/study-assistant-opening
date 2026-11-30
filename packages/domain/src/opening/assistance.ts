import {
  assistanceLevelSchema,
  observationAllowsIndependent,
} from "@aistudy/contracts";
import type { z } from "zod";
import { exposuresAffectingItemAssistance } from "./teaching-exposure";

export type AssistanceLevel = z.infer<typeof assistanceLevelSchema>;
export type HelpExposureLevel = "hinted" | "revealed";
export type ObservationOutcome = "correct" | "incorrect" | "unverified";

/**
 * Client cannot erase server-known exposure for the SAME session.
 * Only delivered exposures should be passed in (HelpExposure.delivered === true).
 */
export function resolveAssistance(
  declared: AssistanceLevel,
  exposures: ReadonlyArray<HelpExposureLevel>,
): AssistanceLevel {
  if (exposures.includes("revealed")) return "revealed";
  if (exposures.includes("hinted")) return "hinted";
  return declared;
}

export type KindedHelpExposureLevel = {
  level: HelpExposureLevel;
  kind?: "instruction" | "hint" | "solution" | null;
};

/**
 * Resolve assistance from kind-aware exposures.
 * Instruction kind is ignored for item assistance elevation (V2-13).
 */
export function resolveAssistanceFromExposures(
  declared: AssistanceLevel,
  exposures: ReadonlyArray<KindedHelpExposureLevel | HelpExposureLevel>,
): AssistanceLevel {
  const levels = exposuresAffectingItemAssistance(
    exposures.map((row) => (typeof row === "string" ? { level: row, kind: "hint" as const } : row)),
  ).map((row) => row.level);
  return resolveAssistance(declared, levels);
}

/** Thin wrapper used by L01 observation services. */
export function qualifyObservationAssistance(input: {
  declared: AssistanceLevel;
  exposures: ReadonlyArray<HelpExposureLevel | KindedHelpExposureLevel>;
  problemId?: string | null;
  outcome: ObservationOutcome;
}): {
  assistance: AssistanceLevel;
  allowsIndependent: boolean;
} {
  const assistance = resolveAssistanceFromExposures(input.declared, input.exposures);
  const allowsIndependent = observationAllowsIndependent({
    problemId: input.problemId,
    assistance,
    outcome: input.outcome,
  });
  return { assistance, allowsIndependent };
}

export const MISCONCEPTION_DIAGNOSIS_CONFIDENCE_THRESHOLD = 0.8 as const;
export const DEFAULT_NEUTRAL_METACOGNITIVE_PROMPT = "你依据哪条信息决定下一步？" as const;

export type DiagnosticFallbackReason =
  | "missing_signal"
  | "unknown_misconception_id"
  | "conflicting_signals"
  | "low_confidence";

export interface MisconceptionSignalCandidate {
  readonly misconceptionId?: string | null;
  readonly confidence?: number | null;
  readonly source?: string;
}

export interface KnownMisconceptionDefinition {
  readonly id: string;
  readonly manifestation?: string;
  readonly reason?: string;
  readonly correction: string;
}

export interface ResolveMisconceptionDiagnosisInput {
  readonly signals?: ReadonlyArray<MisconceptionSignalCandidate> | null;
  readonly knownMisconceptions?:
    | ReadonlyArray<KnownMisconceptionDefinition | string>
    | ReadonlySet<string>
    | null;
  readonly confidenceThreshold?: number;
  readonly neutralPrompt?: string;
}

export interface MisconceptionDiagnosisResolution {
  readonly mode: "targeted_remediation" | "neutral_metacognitive";
  readonly diagnosedMisconceptionId: string | null;
  readonly confidence: number | null;
  readonly promptText: string;
  readonly assertsMisconception: boolean;
  readonly mutatesMasteryLedger: false;
  readonly fallbackReason: DiagnosticFallbackReason | null;
}

const VALID_MISCONCEPTION_ID = /^[a-z][a-z0-9_-]{0,79}$/;

function buildKnownMisconceptionMap(
  known: ResolveMisconceptionDiagnosisInput["knownMisconceptions"],
): Map<string, KnownMisconceptionDefinition> {
  const map = new Map<string, KnownMisconceptionDefinition>();
  if (!known) return map;
  for (const item of known) {
    if (typeof item === "string") {
      const id = item.trim();
      if (id && id !== "other" && VALID_MISCONCEPTION_ID.test(id)) {
        map.set(id, { id, correction: DEFAULT_NEUTRAL_METACOGNITIVE_PROMPT });
      }
    } else if (item && typeof item.id === "string") {
      const id = item.id.trim();
      const correction = item.correction.trim();
      if (id && id !== "other" && VALID_MISCONCEPTION_ID.test(id) && correction) {
        map.set(id, { ...item, id, correction });
      }
    }
  }
  return map;
}

function neutralFallback(
  reason: DiagnosticFallbackReason,
  neutralPrompt?: string,
  confidence: number | null = null,
): MisconceptionDiagnosisResolution {
  const promptText =
    typeof neutralPrompt === "string" && neutralPrompt.trim().length > 0
      ? neutralPrompt.trim()
      : DEFAULT_NEUTRAL_METACOGNITIVE_PROMPT;
  return Object.freeze({
    mode: "neutral_metacognitive",
    diagnosedMisconceptionId: null,
    confidence,
    promptText,
    assertsMisconception: false,
    mutatesMasteryLedger: false,
    fallbackReason: reason,
  });
}

/**
 * Wrong-diagnosis ablation safety gate:
 * Falls back to a neutral metacognitive question whenever signals are absent,
 * reference an unknown/reserved misconception ID, conflict across multiple IDs,
 * or have confidence < 0.8. Never asserts an unverified misconception or mutates mastery.
 */
export function resolveMisconceptionDiagnosis(
  input: ResolveMisconceptionDiagnosisInput,
): MisconceptionDiagnosisResolution {
  const rawSignals = input.signals;
  if (!rawSignals || rawSignals.length === 0) {
    return neutralFallback("missing_signal", input.neutralPrompt);
  }

  const nonBlankSignals = rawSignals.filter(
    (sig) => sig != null && typeof sig.misconceptionId === "string" && sig.misconceptionId.trim().length > 0,
  );
  if (nonBlankSignals.length === 0) {
    return neutralFallback("missing_signal", input.neutralPrompt);
  }

  const distinctIds = new Set(nonBlankSignals.map((sig) => sig.misconceptionId!.trim()));
  if (distinctIds.size > 1) {
    return neutralFallback("conflicting_signals", input.neutralPrompt);
  }

  const candidateId = [...distinctIds][0]!;
  const knownMap = buildKnownMisconceptionMap(input.knownMisconceptions);
  if (
    candidateId === "other" ||
    !VALID_MISCONCEPTION_ID.test(candidateId) ||
    !knownMap.has(candidateId)
  ) {
    return neutralFallback("unknown_misconception_id", input.neutralPrompt);
  }

  const threshold = Math.max(
    MISCONCEPTION_DIAGNOSIS_CONFIDENCE_THRESHOLD,
    typeof input.confidenceThreshold === "number" && Number.isFinite(input.confidenceThreshold)
      ? Math.min(1, input.confidenceThreshold)
      : MISCONCEPTION_DIAGNOSIS_CONFIDENCE_THRESHOLD,
  );

  const confidences: number[] = [];
  for (const sig of nonBlankSignals) {
    const c = sig.confidence;
    if (typeof c !== "number" || !Number.isFinite(c) || c < 0 || c > 1) {
      return neutralFallback("low_confidence", input.neutralPrompt, null);
    }
    confidences.push(c);
  }

  const minConfidence = Math.min(...confidences);
  const maxConfidence = Math.max(...confidences);
  if (minConfidence < threshold && maxConfidence >= threshold) {
    return neutralFallback("conflicting_signals", input.neutralPrompt, minConfidence);
  }
  if (minConfidence < threshold) {
    return neutralFallback("low_confidence", input.neutralPrompt, minConfidence);
  }

  const definition = knownMap.get(candidateId)!;
  return Object.freeze({
    mode: "targeted_remediation",
    diagnosedMisconceptionId: candidateId,
    confidence: minConfidence,
    promptText: definition.correction,
    assertsMisconception: true,
    mutatesMasteryLedger: false,
    fallbackReason: null,
  });
}

export * from "./dual-mastery-ledger";
