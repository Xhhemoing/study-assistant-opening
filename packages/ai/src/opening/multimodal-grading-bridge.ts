import {
  extractAnswerInterpretationLowConfidenceTokens,
  resolveInlineTokenConfirmationsAgainstText,
  tokenizeHandwritingTranscriptionSteps,
  type AnswerInterpretationConfirmationSource,
  type AnswerInterpretationMetadata,
  type ProviderInput,
} from "@aistudy/contracts";
import type { BlindHandwritingTranscriptionOutput } from "./source-visual-recognition";
import {
  applyLearnerSymbolConfirmations,
  evaluateHandwritingStage1,
  evaluateHandwritingStage2,
  evaluateRawAudioRetentionPolicy,
  issueSpeechTimingReceipt,
  sha256HexUtf8,
  type CropConfirmationPrompt,
  type HandwritingStepInput,
  type LearnerSymbolConfirmation,
  type NormalizedBoundingBox,
  type RawAudioRetentionPolicyInput,
  type SpeechTimingReceiptInput,
} from "@aistudy/domain/multimodal-evidence";
import type { OpeningRubricCalibrationHook } from "./rubric-grading-bridge";

type GradingContext = Parameters<OpeningRubricCalibrationHook>[0];

export type HandwritingTranscriptionConfirmationSource =
  | AnswerInterpretationConfirmationSource
  | "high_confidence_auto_ocr"
  | "unconfirmed_low_confidence_ocr";

export type HandwritingTranscriptionOrigin =
  | "visual_blind"
  | "learner_confirmed"
  | "historical_evaluation_unverified";

/** OCR and confirmations loaded from the saved, scoped submission by the server. */
export type OpeningHandwritingEvidence = {
  readonly observationId: string;
  readonly answerRevision: number;
  readonly workSource: GradingContext["workSource"];
  readonly photoStorageKey?: string | null;
  readonly steps: readonly HandwritingStepInput[];
  readonly confirmations?: readonly LearnerSymbolConfirmation[];
  readonly confirmedTranscription?: string | null;
  readonly blindTranscription?: string | null;
  readonly transcriptionOrigin?: HandwritingTranscriptionOrigin | null;
  readonly confirmationSource?: HandwritingTranscriptionConfirmationSource | null;
};

export function canReuseHandwritingEvidenceWithoutBlindStage1(
  evidence: OpeningHandwritingEvidence | null | undefined,
): boolean {
  if (!evidence || evidence.transcriptionOrigin === "historical_evaluation_unverified") return false;
  if (evidence.transcriptionOrigin === "learner_confirmed" || evidence.transcriptionOrigin === "visual_blind") {
    return true;
  }
  return evidence.transcriptionOrigin == null && !evidence.blindTranscription;
}

export type OpeningMultimodalEvidenceHook = (
  context: GradingContext,
) => OpeningHandwritingEvidence | null | Promise<OpeningHandwritingEvidence | null>;

export type HandwritingStage2Diagnostics = Readonly<{
  overallVerdict: "valid" | "invalid" | "unknown" | "blocked";
  firstRootCauseStepIndex: number | null;
  suppressedDependentStepIndices: readonly number[];
}>;

export type HandwritingGradingEvidence = {
  readonly verified: boolean;
  readonly gateStatus:
    | "not_applicable"
    | "verified_high_confidence"
    | "verified_learner_confirmed"
    | "blocked_missing_or_mismatched_evidence"
    | "blocked_unconfirmed_low_confidence"
    | "blocked_conflicting_confirmations";
  readonly blockAutoDeduction: boolean;
  readonly confirmationSource: HandwritingTranscriptionConfirmationSource | null;
  readonly confirmedTranscription: string | null;
  readonly unconfirmedCriticalPrompts: readonly CropConfirmationPrompt[];
  readonly symbolConfirmations: readonly { step: number; token: number; symbol: string; bbox: NormalizedBoundingBox }[];
  readonly stage2Diagnostics?: HandwritingStage2Diagnostics;
};

const blockedHandwriting = (
  gateStatus: Extract<
    HandwritingGradingEvidence["gateStatus"],
    "blocked_missing_or_mismatched_evidence" | "blocked_unconfirmed_low_confidence" | "blocked_conflicting_confirmations"
  >,
  confirmationSource: HandwritingTranscriptionConfirmationSource | null = null,
  unconfirmedCriticalPrompts: readonly CropConfirmationPrompt[] = [],
): HandwritingGradingEvidence => ({
  verified: false,
  gateStatus,
  blockAutoDeduction: true,
  confirmationSource,
  confirmedTranscription: null,
  unconfirmedCriticalPrompts,
  symbolConfirmations: [],
});

const glyphKey = (stepId: string, tokenId: string) => JSON.stringify([stepId, tokenId]);

export function resolveOpeningHandwritingForGrading(
  { observation, input, answerRevision, workSource }: GradingContext,
  evidence: OpeningHandwritingEvidence | null,
): HandwritingGradingEvidence {
  const photoStorageKey = observation.photoStorageKey ?? null;
  if (!photoStorageKey && !workSource && !input.workSourceId) {
    return {
      verified: true,
      gateStatus: "not_applicable",
      blockAutoDeduction: false,
      confirmationSource: null,
      confirmedTranscription: null,
      unconfirmedCriticalPrompts: [],
      symbolConfirmations: [],
    };
  }
  if (
    !evidence ||
    evidence.observationId !== observation.id ||
    evidence.answerRevision !== answerRevision ||
    (evidence.photoStorageKey ?? null) !== photoStorageKey
  ) {
    return blockedHandwriting("blocked_missing_or_mismatched_evidence");
  }

  const boundWorkSource = evidence.workSource;
  if (
    boundWorkSource?.id !== workSource?.id ||
    boundWorkSource?.version !== workSource?.version ||
    boundWorkSource?.physicalPage !== workSource?.physicalPage
  ) {
    return blockedHandwriting("blocked_missing_or_mismatched_evidence");
  }
  if (
    input.workSourceId &&
    (input.workSourceId !== workSource?.id ||
      input.workSourceVersion !== workSource.version ||
      input.physicalPage !== workSource.physicalPage)
  ) {
    return blockedHandwriting("blocked_missing_or_mismatched_evidence");
  }

  if (evidence.confirmedTranscription !== undefined && evidence.confirmedTranscription !== null && !evidence.confirmedTranscription.trim()) {
    return blockedHandwriting("blocked_missing_or_mismatched_evidence");
  }

  const confirmations = evidence.confirmations ?? [];
  const byGlyph = new Map<string, string>();
  for (const { stepId, tokenId, confirmedText } of confirmations) {
    const key = glyphKey(stepId, tokenId);
    const symbol = confirmedText.trim();
    const previous = byGlyph.get(key);
    if (!symbol || (previous !== undefined && previous !== symbol)) {
      return blockedHandwriting("blocked_conflicting_confirmations", evidence.confirmationSource ?? null);
    }
    byGlyph.set(key, symbol);
  }
  for (const { stepId, ast } of evidence.steps) {
    for (const token of ast.tokens) {
      const key = glyphKey(stepId, token.tokenId);
      const symbol = byGlyph.get(key);
      if (symbol === undefined) continue;
      if (token.confirmedByLearner && (token.confirmedText ?? token.rawText).trim() !== symbol) {
        return blockedHandwriting("blocked_conflicting_confirmations", evidence.confirmationSource ?? null);
      }
      byGlyph.delete(key);
    }
  }
  if (byGlyph.size) {
    return blockedHandwriting("blocked_conflicting_confirmations", evidence.confirmationSource ?? null);
  }

  const steps = confirmations.length ? applyLearnerSymbolConfirmations(evidence.steps, confirmations) : evidence.steps;
  const stage1 = evaluateHandwritingStage1(steps);
  if (
    !stage1.readyForStage2 ||
    evidence.confirmationSource === "unconfirmed_low_confidence_ocr" ||
    evidence.transcriptionOrigin === "historical_evaluation_unverified" ||
    (evidence.transcriptionOrigin == null && Boolean(evidence.blindTranscription))
  ) {
    return blockedHandwriting(
      stage1.steps.length === 0 ? "blocked_missing_or_mismatched_evidence" : "blocked_unconfirmed_low_confidence",
      evidence.confirmationSource ?? "unconfirmed_low_confidence_ocr",
      stage1.cropConfirmationPrompts,
    );
  }
  const stage2 = steps.length > 0 ? evaluateHandwritingStage2(steps) : null;
  if (stage2?.status === "blocked_unconfirmed_ocr") {
    return blockedHandwriting(
      "blocked_unconfirmed_low_confidence",
      evidence.confirmationSource ?? "unconfirmed_low_confidence_ocr",
      stage2.unconfirmedPrompts,
    );
  }
  const stage2Diagnostics: HandwritingStage2Diagnostics | undefined =
    stage2?.status === "evaluated"
      ? {
          overallVerdict: stage2.overallVerdict,
          firstRootCauseStepIndex: stage2.firstRootCauseError?.stepIndex ?? null,
          suppressedDependentStepIndices: stage2.suppressedDependentStepIndices,
        }
      : undefined;

  const symbolConfirmations = stage1.steps.flatMap(({ stepIndex, tokens }) =>
    tokens.flatMap((token, index) =>
      token.isCritical && token.confirmedByLearner
        ? [{ step: stepIndex + 1, token: index + 1, symbol: token.effectiveText, bbox: token.bbox }]
        : [],
    ),
  );
  if (symbolConfirmations.length && !workSource) {
    return blockedHandwriting("blocked_missing_or_mismatched_evidence");
  }

  const hasLearnerConfirmation =
    symbolConfirmations.length > 0 ||
    (evidence.confirmationSource !== undefined &&
      evidence.confirmationSource !== null &&
      evidence.confirmationSource !== "high_confidence_auto_ocr");
  const resolvedSource: HandwritingTranscriptionConfirmationSource =
    evidence.confirmationSource ??
    (hasLearnerConfirmation ? "learner_inline_token_edit" : "high_confidence_auto_ocr");
  const confirmedTranscription =
    evidence.confirmedTranscription?.trim() ||
    (hasLearnerConfirmation ? stage1.steps.map(step => step.effectiveExpression).join("\n").trim() || null : null);

  return {
    verified: true,
    gateStatus: hasLearnerConfirmation ? "verified_learner_confirmed" : "verified_high_confidence",
    blockAutoDeduction: false,
    confirmationSource: resolvedSource,
    confirmedTranscription,
    unconfirmedCriticalPrompts: [],
    symbolConfirmations,
    ...(stage2Diagnostics ? { stage2Diagnostics } : {}),
  };
}

export function canGradeOpeningHandwriting(context: GradingContext, evidence: OpeningHandwritingEvidence | null): boolean {
  return resolveOpeningHandwritingForGrading(context, evidence).verified;
}

/** Build scoped OpeningHandwritingEvidence from server-owned transcription, OCR uncertainties, and learner interpretation. */
export function buildOpeningHandwritingEvidenceFromInterpretation(input: {
  observationId: string;
  answerRevision: number;
  workSource: GradingContext["workSource"];
  photoStorageKey?: string | null;
  originalTranscription?: string | null;
  priorEvaluationTranscription?: string | null;
  transcriptionOrigin?: HandwritingTranscriptionOrigin | null;
  uncertainties?: readonly string[];
  overallConfidence?: number | null;
  unverifiedSteps?: readonly { stepIndex: number; claim: string; feedback?: string }[];
  interpretation?: AnswerInterpretationMetadata | null;
}): OpeningHandwritingEvidence | null {
  if (!input.workSource) return null;
  const interpretation = input.interpretation ?? null;
  if (interpretation) {
    const resolvedSource: AnswerInterpretationConfirmationSource =
      interpretation.confirmationSource ??
      (interpretation.correctedTranscription.trim() === interpretation.originalTranscription.trim()
        ? "learner_confirmed_as_is"
        : "learner_full_text_correction");
    const verifiedBlindOriginal =
      input.transcriptionOrigin === "visual_blind" && input.originalTranscription?.trim()
        ? input.originalTranscription.trim()
        : null;

    if (interpretation.tokenConfirmations?.length || resolvedSource === "learner_confirmed_as_is") {
      const correctedText = interpretation.correctedTranscription;
      const originalText = interpretation.originalTranscription || correctedText;
      const correctedSteps = tokenizeHandwritingTranscriptionSteps(correctedText);
      const originalSteps = tokenizeHandwritingTranscriptionSteps(originalText);
      const correctedKeys = new Set(
        correctedSteps.flatMap(step => step.tokens.map(token => `${step.stepId}\u0000${token.tokenId}`)),
      );
      const originalKeys = new Set(
        originalSteps.flatMap(step => step.tokens.map(token => `${step.stepId}\u0000${token.tokenId}`)),
      );
      const requestedConfirmations = interpretation.tokenConfirmations ?? [];
      const allInCorrected =
        requestedConfirmations.length === 0
          ? correctedSteps.length > 0
          : requestedConfirmations.every(item => correctedKeys.has(`${item.stepId}\u0000${item.tokenId}`));
      const allInOriginal =
        requestedConfirmations.length > 0 &&
        requestedConfirmations.every(item => originalKeys.has(`${item.stepId}\u0000${item.tokenId}`));
      const useCorrectedBase = allInCorrected || !allInOriginal;
      const baseText = useCorrectedBase ? correctedText : originalText;
      const baseSteps = useCorrectedBase ? correctedSteps : originalSteps;
      const lowConfidence = extractAnswerInterpretationLowConfidenceTokens({
        transcription: baseText,
        uncertainties: input.uncertainties,
        overallConfidence: input.overallConfidence,
        unverifiedSteps: input.unverifiedSteps,
      });
      const lowMap = new Map(lowConfidence.map(item => [`${item.stepId}\u0000${item.tokenId}`, item]));
      const steps: HandwritingStepInput[] = baseSteps.map(step => ({
        stepId: step.stepId,
        bbox: step.bbox,
        ast: {
          kind: "expression",
          rawExpression: step.rawExpression,
          tokens: step.tokens.map(token => {
            const low = lowMap.get(`${step.stepId}\u0000${token.tokenId}`);
            return {
              tokenId: token.tokenId,
              rawText: token.rawText,
              kind: token.kind,
              confidence: low ? low.confidence : 0.95,
              span: token.span,
              bbox: token.bbox,
              ...(low?.candidates ? { visualCandidates: low.candidates } : {}),
            };
          }),
        },
      }));
      const effectiveTokenConfirmations =
        requestedConfirmations.length > 0 && !allInCorrected && !allInOriginal
          ? resolveInlineTokenConfirmationsAgainstText({
              currentText: correctedText,
              referenceText: originalText,
              tokens: lowConfidence,
              confirmations: requestedConfirmations,
              previousConfirmations: Object.fromEntries(
                requestedConfirmations.map(item => [`${item.stepId}\u0000${item.tokenId}`, item.confirmedText]),
              ),
            }).resolvedConfirmations
          : requestedConfirmations;
      const confirmations: LearnerSymbolConfirmation[] = effectiveTokenConfirmations.length
        ? effectiveTokenConfirmations.map(item => ({
            stepId: item.stepId,
            tokenId: item.tokenId,
            confirmedText: item.confirmedText,
          }))
        : lowConfidence.length > 0
          ? lowConfidence.map(item => ({
              stepId: item.stepId,
              tokenId: item.tokenId,
              confirmedText: item.rawText,
            }))
          : baseSteps.flatMap(step =>
              step.tokens.slice(0, 1).map(token => ({
                stepId: step.stepId,
                tokenId: token.tokenId,
                confirmedText: token.rawText,
              })),
            );
      return {
        observationId: input.observationId,
        answerRevision: input.answerRevision,
        workSource: input.workSource,
        photoStorageKey: input.photoStorageKey ?? null,
        steps,
        confirmations,
        confirmedTranscription: interpretation.correctedTranscription,
        blindTranscription: verifiedBlindOriginal,
        transcriptionOrigin: "learner_confirmed",
        confirmationSource: resolvedSource,
      };
    }

    const correctedSteps = tokenizeHandwritingTranscriptionSteps(interpretation.correctedTranscription);
    const steps: HandwritingStepInput[] = correctedSteps.map(step => ({
      stepId: step.stepId,
      bbox: step.bbox,
      ast: {
        kind: "expression",
        rawExpression: step.rawExpression,
        tokens: step.tokens.map(token => ({
          tokenId: token.tokenId,
          rawText: token.rawText,
          kind: token.kind,
          confidence: 0.95,
          span: token.span,
          bbox: token.bbox,
          confirmedByLearner: true,
          confirmedText: token.rawText,
        })),
      },
    }));
    return {
      observationId: input.observationId,
      answerRevision: input.answerRevision,
      workSource: input.workSource,
      photoStorageKey: input.photoStorageKey ?? null,
      steps,
      confirmations: [],
      confirmedTranscription: interpretation.correctedTranscription,
      blindTranscription: verifiedBlindOriginal,
      transcriptionOrigin: "learner_confirmed",
      confirmationSource: resolvedSource,
    };
  }

  const visualText =
    input.transcriptionOrigin === "historical_evaluation_unverified"
      ? ""
      : (input.originalTranscription?.trim() ?? "");
  const historicalText =
    input.transcriptionOrigin === "historical_evaluation_unverified"
      ? (input.originalTranscription?.trim() || input.priorEvaluationTranscription?.trim() || "")
      : (input.priorEvaluationTranscription?.trim() ?? "");
  const rawText = visualText || historicalText;
  if (!rawText) return null;
  const isBlindVisual = Boolean(visualText);
  const lowConfidence = extractAnswerInterpretationLowConfidenceTokens({
    transcription: rawText,
    uncertainties: input.uncertainties,
    ...(isBlindVisual ? {} : { overallConfidence: input.overallConfidence, unverifiedSteps: input.unverifiedSteps }),
  });
  if (lowConfidence.length === 0 && isBlindVisual) return null;
  const lowMap = new Map(lowConfidence.map(item => [`${item.stepId}\u0000${item.tokenId}`, item]));
  const tokenized = tokenizeHandwritingTranscriptionSteps(rawText);
  return {
    observationId: input.observationId,
    answerRevision: input.answerRevision,
    workSource: input.workSource,
    photoStorageKey: input.photoStorageKey ?? null,
    steps: tokenized.map(step => ({
      stepId: step.stepId,
      bbox: step.bbox,
      ast: {
        kind: "expression",
        rawExpression: step.rawExpression,
        tokens: step.tokens.map(token => {
          const low = lowMap.get(`${step.stepId}\u0000${token.tokenId}`);
          return {
            tokenId: token.tokenId,
            rawText: token.rawText,
            kind: token.kind,
            confidence: low ? low.confidence : isBlindVisual ? 0.95 : 0.6,
            span: token.span,
            bbox: token.bbox,
            ...(low?.candidates ? { visualCandidates: low.candidates } : {}),
          };
        }),
      },
    })),
    confirmations: [],
    confirmedTranscription: null,
    blindTranscription: isBlindVisual ? rawText : null,
    transcriptionOrigin: isBlindVisual ? "visual_blind" : "historical_evaluation_unverified",
    confirmationSource: "unconfirmed_low_confidence_ocr",
  };
}

/** Convert parsed Stage 1 blind handwriting transcription output into scoped OpeningHandwritingEvidence. */
export function buildOpeningHandwritingEvidenceFromBlindStage1(input: {
  observationId: string;
  answerRevision: number;
  workSource: GradingContext["workSource"];
  photoStorageKey?: string | null;
  stage1: BlindHandwritingTranscriptionOutput;
}): OpeningHandwritingEvidence {
  const { stage1 } = input;
  const trimmedTranscription = stage1.transcription.trim();
  if (stage1.steps.length > 0) {
    const steps: HandwritingStepInput[] = stage1.steps.map(step => ({
      stepId: step.stepId,
      bbox: step.bbox,
      ast: {
        kind: step.ast.kind,
        ...(step.ast.rawExpression !== undefined ? { rawExpression: step.ast.rawExpression } : {}),
        ...(step.ast.diagramType !== undefined ? { diagramType: step.ast.diagramType } : {}),
        tokens: step.ast.tokens.map(token => ({
          tokenId: token.tokenId,
          rawText: token.rawText,
          kind: token.kind,
          confidence: token.confidence,
          ...(token.span ? { span: token.span } : {}),
          ...(token.bbox ? { bbox: token.bbox } : {}),
          ...(token.visualCandidates ? { visualCandidates: token.visualCandidates } : {}),
        })),
      },
    }));
    const hasLowConfidenceToken = stage1.steps.some(step => step.ast.tokens.some(token => token.confidence < 0.85));
    const hasAmbiguity = hasLowConfidenceToken || stage1.uncertainties.length > 0;
    return {
      observationId: input.observationId,
      answerRevision: input.answerRevision,
      workSource: input.workSource,
      photoStorageKey: input.photoStorageKey ?? null,
      steps,
      confirmations: [],
      confirmedTranscription: hasAmbiguity ? null : trimmedTranscription || null,
      blindTranscription: trimmedTranscription,
      transcriptionOrigin: "visual_blind",
      confirmationSource: hasAmbiguity ? "unconfirmed_low_confidence_ocr" : "high_confidence_auto_ocr",
    };
  }

  if (!trimmedTranscription) {
    return {
      observationId: input.observationId,
      answerRevision: input.answerRevision,
      workSource: input.workSource,
      photoStorageKey: input.photoStorageKey ?? null,
      steps: [],
      confirmations: [],
      confirmedTranscription: null,
      blindTranscription: "",
      transcriptionOrigin: "visual_blind",
      confirmationSource: "unconfirmed_low_confidence_ocr",
    };
  }

  const tokenized = tokenizeHandwritingTranscriptionSteps(trimmedTranscription);
  const lowTokens = extractAnswerInterpretationLowConfidenceTokens({
    transcription: trimmedTranscription,
    uncertainties: stage1.uncertainties,
  });
  const lowMap = new Map(lowTokens.map(item => [`${item.stepId}\u0000${item.tokenId}`, item]));
  const hasAmbiguity = lowTokens.length > 0 || stage1.uncertainties.length > 0;
  return {
    observationId: input.observationId,
    answerRevision: input.answerRevision,
    workSource: input.workSource,
    photoStorageKey: input.photoStorageKey ?? null,
    steps: tokenized.map(step => ({
      stepId: step.stepId,
      bbox: step.bbox,
      ast: {
        kind: "expression",
        rawExpression: step.rawExpression,
        tokens: step.tokens.map(token => {
          const low = lowMap.get(`${step.stepId}\u0000${token.tokenId}`);
          return {
            tokenId: token.tokenId,
            rawText: token.rawText,
            kind: token.kind,
            confidence: low ? low.confidence : hasAmbiguity ? 0.6 : 0.95,
            span: token.span,
            bbox: token.bbox,
            ...(low?.candidates ? { visualCandidates: low.candidates } : {}),
          };
        }),
      },
    })),
    confirmations: [],
    confirmedTranscription: hasAmbiguity ? null : trimmedTranscription,
    blindTranscription: trimmedTranscription,
    transcriptionOrigin: "visual_blind",
    confirmationSource: hasAmbiguity ? "unconfirmed_low_confidence_ocr" : "high_confidence_auto_ocr",
  };
}

/** Inject verified handwriting transcription, confirmation provenance, and symbol confirmations into Stage 2 grading input. */
export function bridgeHandwritingEvidenceToGradingInput(
  gradingInput: ProviderInput,
  resolved: HandwritingGradingEvidence,
): ProviderInput {
  if (!resolved.verified) return gradingInput;
  const payload = JSON.parse(gradingInput.text) as Record<string, unknown>;
  const enriched: Record<string, unknown> = {
    ...payload,
    ...(resolved.confirmationSource ? { handwritingConfirmationSource: resolved.confirmationSource } : {}),
    ...(resolved.confirmedTranscription ? { confirmedHandwritingTranscription: resolved.confirmedTranscription } : {}),
    ...(resolved.symbolConfirmations.length ? { handwritingSymbolConfirmations: resolved.symbolConfirmations } : {}),
  };
  return {
    ...gradingInput,
    text: JSON.stringify(enriched),
  };
}

export type OpeningSpeechTimingInput = {
  readonly timing: SpeechTimingReceiptInput & { readonly issuedAtMs: number };
  readonly audio: Omit<RawAudioRetentionPolicyInput, "durationMs" | "issuedAtMs">;
};

export function buildOpeningSpeechTimingEvidence({ timing, audio }: OpeningSpeechTimingInput) {
  const retention = evaluateRawAudioRetentionPolicy({
    ...audio,
    durationMs: timing.totalOriginalDurationMs,
    issuedAtMs: timing.issuedAtMs,
  });
  if (!retention.accepted) return { receipt: null, transcriptDigest: null, retention };

  const receipt = issueSpeechTimingReceipt(timing);
  const transcriptDigest = `sha256:${sha256HexUtf8(receipt.words.map(word => word.word).join(" "))}`;
  return { receipt, transcriptDigest, retention };
}
