import type { LearnerStateFeature } from "./learner-state";
import type { EvidenceEligibility } from "./evidence-eligibility";
import { predictClassicalBkt, predictSmoothedFrequency, CLASSICAL_BKT_PARAMETERS } from "./measurement/models";
import { isAiGradedEvidence } from "./ai-evaluation";
import { computeCardRetrievability, createInitialState, scheduleReview } from "../srs/scheduler";
import { effectiveRetrievability, retrievability, type SkillBeliefV1 } from "../epistemic/belief";
import { conditionalSuccessProbability, GAUSS_HERMITE_3, type SkillItemModel } from "../epistemic/gauss-hermite";
import {
  computeShadowCalibrationMetrics,
  FSRS_BISTABLE_SHADOW_MODEL_ID,
  FSRS_BISTABLE_SHADOW_VERSION,
  replayFsrsBistableShadow,
  type FsrsBistableCalibrationBucket,
  type FsrsBistableRegime,
} from "../epistemic/fsrs-bistable-shadow";
import type { ShadowV2Row } from "../epistemic/shadow-v2";

/** Predeclared experiment threshold, not fitted or calibrated for a learner. */
export const LEARNER_SHADOW_ADVANCE_THRESHOLD = 0.8;
export const LEARNER_PFA_PARAMETERS = { intercept: -0.8, success: 0.45, failure: -0.35 } as const;
export const COLD_START_KT_MODEL_ID = "cold-start-kt-64-128" as const;
export const COLD_START_KT_TIER_THRESHOLDS = { tier1Min: 64, tier2Min: 128 } as const;

export type LegacyShadowModelId = "classical-bkt" | "pfa" | "smoothed-frequency";
export type ExtendedLearnerShadowModelId = typeof COLD_START_KT_MODEL_ID | typeof FSRS_BISTABLE_SHADOW_MODEL_ID;
export type AllLearnerShadowModelId = LegacyShadowModelId | ExtendedLearnerShadowModelId;

export type ColdStartKtTier = "lt_64" | "64_to_127" | "gte_128";
export type ColdStartKtTierLabel = "<64" | "64-127" | "128+";

export type LearnerShadowPrediction = {
  modelId: LegacyShadowModelId;
  modelVersion: "1";
  calibrated: false;
  probability: number;
  parameters: Record<string, number>;
};

export type ColdStartKtShadowPrediction = {
  readonly modelId: typeof COLD_START_KT_MODEL_ID;
  readonly modelVersion: "1";
  readonly mode: "shadow";
  readonly calibrated: false;
  readonly writebackAllowed: false;
  readonly tier: ColdStartKtTier;
  readonly tierLabel: ColdStartKtTierLabel;
  readonly sampleCount: number;
  readonly shrinkageWeight: number;
  readonly probability: number;
  readonly parameters: {
    readonly priorCorrectRate: number;
    readonly shrinkageWeight: number;
    readonly pInit: number;
    readonly pLearn: number;
    readonly pSlip: number;
    readonly pGuess: number;
  };
};

export type FsrsBistableShadowSummary = {
  readonly modelId: typeof FSRS_BISTABLE_SHADOW_MODEL_ID;
  readonly modelVersion: typeof FSRS_BISTABLE_SHADOW_VERSION;
  readonly mode: "shadow";
  readonly calibrated: false;
  readonly writebackAllowed: false;
  readonly probability: number;
  readonly labileRetrievability: number;
  readonly consolidatedRetrievability: number;
  readonly consolidationPhase: number;
  readonly bistableRegime: FsrsBistableRegime;
  readonly sampleCount: number;
  readonly replayMetrics: {
    readonly brier: number | null;
    readonly logLoss: number | null;
    readonly ece: number | null;
  };
};

export type ExtendedShadowComparisonRow = {
  readonly predictions: LearnerShadowPrediction[];
  readonly correct: boolean;
  readonly familyKey: string;
  readonly predictedAt: string;
  readonly coldStartKt?: ColdStartKtShadowPrediction;
  readonly fsrsBistable?: FsrsBistableShadowSummary;
};

export type ExtendedShadowModelSummary = {
  readonly modelId: AllLearnerShadowModelId;
  readonly count: number;
  readonly aboveThresholdCount: number;
  readonly failedAboveThreshold: number;
  readonly failureRateAboveThreshold: number | null;
  readonly brier: number | null;
  readonly logLoss: number | null;
  readonly ece: number | null;
};

export type ColdStartTierComparisonRow = {
  readonly tier: ColdStartKtTier;
  readonly label: ColdStartKtTierLabel;
  readonly count: number;
  readonly coldStartKtBrier: number | null;
  readonly classicalBktBrier: number | null;
  readonly fsrsBistableBrier: number | null;
  readonly meanShrinkageWeight: number | null;
};

const clamp = (value: number, min: number, max: number): number =>
  Math.min(max, Math.max(min, value));

export function classifyColdStartKtTier(sampleCount: number): ColdStartKtTier {
  if (!Number.isFinite(sampleCount) || sampleCount < COLD_START_KT_TIER_THRESHOLDS.tier1Min) {
    return "lt_64";
  }
  if (sampleCount < COLD_START_KT_TIER_THRESHOLDS.tier2Min) {
    return "64_to_127";
  }
  return "gte_128";
}

export function coldStartTierLabel(tier: ColdStartKtTier): ColdStartKtTierLabel {
  return tier === "lt_64" ? "<64" : tier === "64_to_127" ? "64-127" : "128+";
}

/**
 * C1-smooth, strictly monotonically increasing shrinkage weight across
 * Tier 0 (<64: [0, 0.25)), Tier 1 (64..127: [0.25, 0.90)), and Tier 2 (>=128: [0.90, 1.0)).
 */
export function coldStartShrinkageWeight(sampleCount: number): number {
  const n = Math.max(0, Number.isFinite(sampleCount) ? sampleCount : 0);
  if (n < 64) {
    const u = n / 64;
    return 0.25 * u * u * (3 - 2 * u);
  }
  if (n < 128) {
    const u = (n - 64) / 64;
    return 0.25 + 0.65 * u * u * (3 - 2 * u);
  }
  const excess = n - 128;
  return 0.9 + 0.1 * ((excess * excess) / (excess * excess + 1024));
}

function forwardBktProbability(
  outcomes: readonly boolean[],
  params: { pInit: number; pLearn: number; pSlip: number; pGuess: number },
): number {
  let mastery = clamp(params.pInit, 1e-6, 1 - 1e-6);
  const slip = clamp(params.pSlip, 1e-6, 0.49);
  const guess = clamp(params.pGuess, 1e-6, 0.49);
  const learn = clamp(params.pLearn, 0, 1);
  for (const correct of outcomes) {
    const num = correct ? mastery * (1 - slip) : mastery * slip;
    const den = correct
      ? mastery * (1 - slip) + (1 - mastery) * guess
      : mastery * slip + (1 - mastery) * (1 - guess);
    const posterior = den > 0 ? num / den : mastery;
    mastery = posterior + (1 - posterior) * learn;
  }
  return clamp(mastery * (1 - slip) + (1 - mastery) * guess, 1e-6, 1 - 1e-6);
}

/**
 * 64/128 Cold-Start Tiered KT Shadow Predictor:
 * - < 64 observations: strong regularized prior pooling layer
 * - 64..127 observations: hierarchical Empirical-Bayes shrinkage layer
 * - >= 128 observations: individualized fine-grained KT parameter layer
 */
export function predictColdStartTieredKtShadow(
  outcomes: readonly boolean[],
  options: { readonly priorCorrectRate?: number } = {},
): ColdStartKtShadowPrediction {
  const n = outcomes.length;
  const successes = outcomes.filter(Boolean).length;
  const priorRate = clamp(
    options.priorCorrectRate !== undefined && Number.isFinite(options.priorCorrectRate)
      ? options.priorCorrectRate
      : 0.5,
    0.2,
    0.8,
  );
  const tier = classifyColdStartKtTier(n);
  const shrinkageWeight = coldStartShrinkageWeight(n);

  const poolParams = {
    pInit: clamp(0.15 + 0.5 * priorRate, 0.15, 0.75),
    pLearn: 0.08,
    pSlip: 0.16,
    pGuess: 0.2,
  };
  const betaPool = (successes + 12 * priorRate) / (n + 12);
  const pooledProb = 0.65 * forwardBktProbability(outcomes, poolParams) + 0.35 * betaPool;

  let errOpportunities = 0;
  let errToCorr = 0;
  let corrOpportunities = 0;
  let corrToCorr = 0;
  for (let i = 0; i + 1 < n; i++) {
    if (outcomes[i]) {
      corrOpportunities += 1;
      if (outcomes[i + 1]) corrToCorr += 1;
    } else {
      errOpportunities += 1;
      if (outcomes[i + 1]) errToCorr += 1;
    }
  }
  const empiricalRate = (successes + 2 * priorRate) / (n + 2);
  const learnSignal = (errToCorr + 1.5 * empiricalRate + 0.5) / (errOpportunities + 2);
  const retainSignal = (corrToCorr + 2 * empiricalRate) / (corrOpportunities + 2);
  const indParams = {
    pInit: clamp(0.1 + 0.8 * empiricalRate, 0.05, 0.92),
    pLearn: clamp(0.05 + 0.25 * learnSignal, 0.03, 0.35),
    pSlip: clamp(0.22 - 0.19 * retainSignal, 0.02, 0.3),
    pGuess: clamp(0.04 + 0.22 * empiricalRate, 0.03, 0.28),
  };
  const betaInd = (successes + 1.5 * priorRate) / (n + 1.5);
  const individualProb = 0.7 * forwardBktProbability(outcomes, indParams) + 0.3 * betaInd;

  const probability = clamp(
    (1 - shrinkageWeight) * pooledProb + shrinkageWeight * individualProb,
    1e-6,
    1 - 1e-6,
  );

  return {
    modelId: COLD_START_KT_MODEL_ID,
    modelVersion: "1",
    mode: "shadow",
    calibrated: false,
    writebackAllowed: false,
    tier,
    tierLabel: coldStartTierLabel(tier),
    sampleCount: n,
    shrinkageWeight,
    probability,
    parameters: {
      priorCorrectRate: priorRate,
      shrinkageWeight,
      pInit: (1 - shrinkageWeight) * poolParams.pInit + shrinkageWeight * indParams.pInit,
      pLearn: (1 - shrinkageWeight) * poolParams.pLearn + shrinkageWeight * indParams.pLearn,
      pSlip: (1 - shrinkageWeight) * poolParams.pSlip + shrinkageWeight * indParams.pSlip,
      pGuess: (1 - shrinkageWeight) * poolParams.pGuess + shrinkageWeight * indParams.pGuess,
    },
  };
}

function isEligibleIndependentShadowEvidence(row: {
  readonly eligibility: Pick<EvidenceEligibility, "independentAttempt" | "usableForCurrentVersion" | "verifiedCorrect" | "reasonCodes">;
  readonly views?: readonly string[];
}): boolean {
  return (
    row.eligibility.independentAttempt === "yes"
    && row.eligibility.usableForCurrentVersion === "yes"
    && row.eligibility.verifiedCorrect !== "unknown"
    && !isAiGradedEvidence(row.eligibility as EvidenceEligibility)
    && !(row.views?.includes("help") ?? false)
  );
}

function predictPfaProbability(outcomes: readonly boolean[]): number {
  const success = outcomes.filter(Boolean).length;
  const failure = outcomes.length - success;
  return 1 / (1 + Math.exp(-(
    LEARNER_PFA_PARAMETERS.intercept
    + LEARNER_PFA_PARAMETERS.success * success
    + LEARNER_PFA_PARAMETERS.failure * failure
  )));
}

/** Only comparable, independently verified, current-version binary evidence enters these unfitted models. */
export function predictLearnerShadow(input: {
  features: readonly LearnerStateFeature[];
  courseId: string;
  requirementKey: string;
  cutoff: string;
  excludedProblemIds: readonly string[];
  cohortPriorCorrectRate?: number;
}) {
  const cutoff = Date.parse(input.cutoff);
  if (!Number.isFinite(cutoff)) throw new RangeError("Invalid shadow prediction cutoff");
  const eligible = input.features.filter(row => row.courseId === input.courseId && row.requirementKey === input.requirementKey
    && isEligibleIndependentShadowEvidence(row)
    && Date.parse(row.attemptedAt) < cutoff
    && (row.recordedAt == null || Date.parse(row.recordedAt) < cutoff)
    && !input.excludedProblemIds.includes(row.observationId));
  const ordered = [...eligible].sort((a, b) => Date.parse(a.attemptedAt) - Date.parse(b.attemptedAt) || a.observationId.localeCompare(b.observationId));
  const outcomes = ordered.map(row => row.eligibility.verifiedCorrect === "yes");
  const success = outcomes.filter(Boolean).length, failure = outcomes.length - success;
  const pfa = predictPfaProbability(outcomes);
  const predictions: LearnerShadowPrediction[] = [
    { modelId: "classical-bkt", modelVersion: "1", calibrated: false, probability: predictClassicalBkt(outcomes), parameters: { ...CLASSICAL_BKT_PARAMETERS } },
    { modelId: "pfa", modelVersion: "1", calibrated: false, probability: pfa, parameters: { ...LEARNER_PFA_PARAMETERS } },
    { modelId: "smoothed-frequency", modelVersion: "1", calibrated: false, probability: predictSmoothedFrequency(outcomes), parameters: { priorCorrect: 1, priorIncorrect: 1 } },
  ];
  const coldStartKt = predictColdStartTieredKtShadow(outcomes, { priorCorrectRate: input.cohortPriorCorrectRate });
  const bistableReplay = replayFsrsBistableShadow({
    events: ordered.map(row => ({
      observationId: row.observationId,
      attemptedAt: row.attemptedAt,
      recordedAt: row.recordedAt,
      correct: row.eligibility.verifiedCorrect === "yes",
      itemKey: input.requirementKey,
      independent: true,
      usableForCurrentVersion: true,
      verified: true,
      aiGraded: false,
    })),
    cutoff: input.cutoff,
    forecastAt: input.cutoff,
    targetItemKey: input.requirementKey,
  });
  const fsrsBistable: FsrsBistableShadowSummary = {
    modelId: FSRS_BISTABLE_SHADOW_MODEL_ID,
    modelVersion: FSRS_BISTABLE_SHADOW_VERSION,
    mode: "shadow",
    calibrated: false,
    writebackAllowed: false,
    probability: bistableReplay.forecast.retrievability,
    labileRetrievability: bistableReplay.forecast.labileRetrievability,
    consolidatedRetrievability: bistableReplay.forecast.consolidatedRetrievability,
    consolidationPhase: bistableReplay.forecast.consolidationPhase,
    bistableRegime: bistableReplay.forecast.bistableRegime,
    sampleCount: ordered.length,
    replayMetrics: {
      brier: bistableReplay.metrics.brier,
      logLoss: bistableReplay.metrics.logLoss,
      ece: bistableReplay.metrics.ece,
    },
  };
  return {
    predictions,
    coldStartKt,
    fsrsBistable,
    shadowIsolation: { mode: "shadow" as const, calibrated: false as const, writebackAllowed: false as const },
    evidenceObservationIds: ordered.map(row => row.observationId),
    success,
    failure,
  };
}

function summarizeShadowSeries(
  modelId: AllLearnerShadowModelId,
  samples: ReadonlyArray<{ readonly probability: number; readonly correct: boolean }>,
  advanceThreshold: number,
): ExtendedShadowModelSummary {
  const metrics = computeShadowCalibrationMetrics(samples, { advanceThreshold });
  return {
    modelId,
    count: metrics.count,
    aboveThresholdCount: metrics.aboveThresholdCount,
    failedAboveThreshold: metrics.failedAboveThreshold,
    failureRateAboveThreshold: metrics.failureRateAboveThreshold,
    brier: metrics.brier,
    logLoss: metrics.logLoss,
    ece: metrics.ece,
  };
}

/** Comparison is descriptive and paired on exactly the same held-out answers, never a mastery update. */
export function compareLearnerShadow(
  rows: readonly ExtendedShadowComparisonRow[],
  options: { advanceThreshold?: number } = {},
) {
  const advanceThreshold = options.advanceThreshold ?? LEARNER_SHADOW_ADVANCE_THRESHOLD;
  if (!Number.isFinite(advanceThreshold) || advanceThreshold < 0 || advanceThreshold > 1) {
    throw new RangeError("Invalid predeclared advance threshold");
  }
  const ids = ["classical-bkt", "pfa", "smoothed-frequency"] as const;
  for (const row of rows) {
    if (!Array.isArray(row.predictions) || row.predictions.length !== ids.length
      || ids.some(id => row.predictions.filter(p => p.modelId === id).length !== 1)
      || row.predictions.some(prediction => prediction.modelVersion !== "1" || prediction.calibrated !== false
        || !Number.isFinite(prediction.probability) || prediction.probability < 0 || prediction.probability > 1)) {
      throw new RangeError("Invalid persisted shadow prediction pair");
    }
    if (row.coldStartKt !== undefined) {
      if (row.coldStartKt.calibrated !== false || row.coldStartKt.mode !== "shadow"
        || !Number.isFinite(row.coldStartKt.probability) || row.coldStartKt.probability < 0 || row.coldStartKt.probability > 1) {
        throw new RangeError("Invalid persisted shadow prediction pair");
      }
    }
    if (row.fsrsBistable !== undefined) {
      if (row.fsrsBistable.calibrated !== false || row.fsrsBistable.mode !== "shadow"
        || !Number.isFinite(row.fsrsBistable.probability) || row.fsrsBistable.probability < 0 || row.fsrsBistable.probability > 1) {
        throw new RangeError("Invalid persisted shadow prediction pair");
      }
    }
  }
  const paired = rows;
  const extendedPaired = paired.filter(
    (row): row is ExtendedShadowComparisonRow & { coldStartKt: ColdStartKtShadowPrediction; fsrsBistable: FsrsBistableShadowSummary } =>
      row.coldStartKt !== undefined && row.fsrsBistable !== undefined,
  );

  const extendedModels: ExtendedShadowModelSummary[] = [
    summarizeShadowSeries(
      COLD_START_KT_MODEL_ID,
      extendedPaired.map(row => ({ probability: row.coldStartKt.probability, correct: row.correct })),
      advanceThreshold,
    ),
    summarizeShadowSeries(
      FSRS_BISTABLE_SHADOW_MODEL_ID,
      extendedPaired.map(row => ({ probability: row.fsrsBistable.probability, correct: row.correct })),
      advanceThreshold,
    ),
  ];

  const tiers: readonly ColdStartKtTier[] = ["lt_64", "64_to_127", "gte_128"];
  const coldStartTiers: ColdStartTierComparisonRow[] = tiers.map(tier => {
    const matching = extendedPaired.filter(row => row.coldStartKt.tier === tier);
    const meanLoss = (fn: (row: typeof matching[number]) => number) =>
      matching.length
        ? matching.reduce((sum, row) => sum + (fn(row) - Number(row.correct)) ** 2, 0) / matching.length
        : null;
    return {
      tier,
      label: coldStartTierLabel(tier),
      count: matching.length,
      coldStartKtBrier: meanLoss(row => row.coldStartKt.probability),
      classicalBktBrier: meanLoss(row => row.predictions.find(p => p.modelId === "classical-bkt")!.probability),
      fsrsBistableBrier: meanLoss(row => row.fsrsBistable.probability),
      meanShrinkageWeight: matching.length
        ? matching.reduce((sum, row) => sum + row.coldStartKt.shrinkageWeight, 0) / matching.length
        : null,
    };
  });

  const bistableCalibration = computeShadowCalibrationMetrics(
    extendedPaired.map(row => ({ probability: row.fsrsBistable.probability, correct: row.correct })),
    { advanceThreshold },
  );
  const regimeCounts = { labile: 0, consolidating: 0, consolidated: 0 };
  for (const row of extendedPaired) {
    regimeCounts[row.fsrsBistable.bistableRegime] += 1;
  }

  return {
    mode: "shadow" as const,
    calibrated: false as const,
    shadowIsolation: { mode: "shadow" as const, calibrated: false as const, writebackAllowed: false as const },
    count: paired.length,
    families: [...new Set(paired.map(row => row.familyKey))],
    cutoff: paired.map(row => row.predictedAt).sort().at(-1) ?? null,
    advanceThreshold,
    thresholdPolicyVersion: "shadow-advance-threshold-v1" as const,
    models: ids.map(modelId => {
      const aboveThreshold = paired.filter(row => row.predictions.find(p => p.modelId === modelId)!.probability >= advanceThreshold);
      const failedAboveThreshold = aboveThreshold.filter(row => !row.correct).length;
      return {
        modelId,
        count: paired.length,
        aboveThresholdCount: aboveThreshold.length,
        failedAboveThreshold,
        failureRateAboveThreshold: aboveThreshold.length ? failedAboveThreshold / aboveThreshold.length : null,
        brier: paired.length
          ? paired.reduce((sum, row) => sum + (row.predictions.find(p => p.modelId === modelId)!.probability - Number(row.correct)) ** 2, 0) / paired.length
          : null,
        logLoss: paired.length
          ? paired.reduce((sum, row) => {
              const p = Math.max(1e-15, Math.min(1 - 1e-15, row.predictions.find(p => p.modelId === modelId)!.probability));
              return sum - (row.correct ? Math.log(p) : Math.log1p(-p));
            }, 0) / paired.length
          : null,
      };
    }),
    extendedModels,
    coldStartTiers,
    fsrsBistableSummary: {
      count: bistableCalibration.count,
      brier: bistableCalibration.brier,
      logLoss: bistableCalibration.logLoss,
      ece: bistableCalibration.ece,
      calibrationBuckets: bistableCalibration.calibrationBuckets as readonly FsrsBistableCalibrationBucket[],
      regimeCounts,
    },
  };
}

export type DualHoldoutObservation = {
  readonly observationId: string;
  readonly learnerId: string;
  readonly courseId: string;
  readonly requirementKey: string;
  readonly attemptedAt: string;
  readonly recordedAt?: string | null;
  readonly problemId?: string | null;
  readonly familyKey?: string | null;
  readonly eligibility: Pick<EvidenceEligibility, "independentAttempt" | "usableForCurrentVersion" | "verifiedCorrect" | "reasonCodes">;
  readonly views?: readonly string[];
};

export type DualHoldoutObservationIdentity = {
  readonly observationId: string;
  readonly attemptId?: string | null;
  readonly problemId?: string | null;
  readonly familyKey?: string | null;
};

export type DualHoldoutShadowReceiptFallback = {
  readonly observationId?: string | null;
  readonly attemptId?: string | null;
  readonly problemId?: string | null;
  readonly familyKey?: string | null;
};

const nonEmptyIdentity = (value: string | null | undefined): string | null =>
  typeof value === "string" && value.trim().length > 0 ? value : null;

/**
 * Maps canonical learner-state features to Student × Time dual-holdout observations
 * using primary DB observation/item identities (`problemId`, `familyKey`) with shadow
 * prediction receipts strictly as a fallback when primary fields are absent.
 */
export function assembleDualHoldoutObservations(input: {
  readonly learnerId: string;
  readonly features: readonly LearnerStateFeature[];
  readonly observationIdentities?: readonly DualHoldoutObservationIdentity[];
  readonly shadowReceipts?: readonly DualHoldoutShadowReceiptFallback[];
}): DualHoldoutObservation[] {
  const identityByObservationId = new Map<string, DualHoldoutObservationIdentity>();
  const identityByAttemptId = new Map<string, DualHoldoutObservationIdentity>();
  for (const row of input.observationIdentities ?? []) {
    identityByObservationId.set(row.observationId, row);
    const attemptId = nonEmptyIdentity(row.attemptId);
    if (attemptId && !identityByAttemptId.has(attemptId)) {
      identityByAttemptId.set(attemptId, row);
    }
  }

  const receiptByObservationId = new Map<string, DualHoldoutShadowReceiptFallback>();
  const receiptByAttemptId = new Map<string, DualHoldoutShadowReceiptFallback>();
  for (const receipt of input.shadowReceipts ?? []) {
    const obsId = nonEmptyIdentity(receipt.observationId);
    if (obsId) receiptByObservationId.set(obsId, receipt);
    const attId = nonEmptyIdentity(receipt.attemptId);
    if (attId) receiptByAttemptId.set(attId, receipt);
  }

  return input.features
    .filter(feature => typeof feature.requirementKey === "string" && feature.requirementKey.length > 0)
    .map((feature): DualHoldoutObservation => {
      const attemptId = nonEmptyIdentity(feature.attemptId);
      const dbIdentity = identityByObservationId.get(feature.observationId)
        ?? (attemptId ? identityByAttemptId.get(attemptId) : undefined);
      const receiptFallback = receiptByObservationId.get(feature.observationId)
        ?? (attemptId ? receiptByAttemptId.get(attemptId) : undefined);
      return {
        observationId: feature.observationId,
        learnerId: input.learnerId,
        courseId: feature.courseId,
        requirementKey: feature.requirementKey!,
        attemptedAt: feature.attemptedAt,
        recordedAt: feature.recordedAt,
        problemId: nonEmptyIdentity(dbIdentity?.problemId) ?? nonEmptyIdentity(receiptFallback?.problemId) ?? null,
        familyKey: nonEmptyIdentity(dbIdentity?.familyKey) ?? nonEmptyIdentity(receiptFallback?.familyKey) ?? null,
        eligibility: feature.eligibility,
        views: feature.views,
      };
    });
}

export type DualHoldoutCellSummary = {
  readonly count: number;
  readonly learnerCount: number;
  readonly models: readonly ExtendedShadowModelSummary[];
};

export type DualHoldoutEvaluation = {
  readonly mode: "shadow";
  readonly calibrated: false;
  readonly writebackAllowed: false;
  readonly splitPolicy: "student_x_time_v1";
  readonly cutoff: string;
  readonly seenLearnerIds: readonly string[];
  readonly holdoutLearnerIds: readonly string[];
  readonly trainPreCutoffCount: number;
  readonly excludedIneligibleCount: number;
  readonly cohortPriorCorrectRate: number;
  readonly cells: {
    readonly seenLearnerPostCutoff: DualHoldoutCellSummary;
    readonly unseenLearnerPreCutoff: DualHoldoutCellSummary;
    readonly unseenLearnerPostCutoff: DualHoldoutCellSummary;
  };
  readonly tierBreakdown: readonly ColdStartTierComparisonRow[];
  readonly leakageGuarantees: {
    readonly futureResponsesExcludedFromFitAndHistory: true;
    readonly unseenLearnersExcludedFromCohortPrior: true;
    readonly sameProblemAndFamilyExcludedFromHistory: true;
    readonly assistedAndAiGradedExcluded: true;
  };
};

function fnv1aHash32(input: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

/**
 * Deterministic Student × Time Dual Holdout Evaluator:
 * Partitions learners (seen vs unseen holdout) × timestamps (pre-cutoff vs post-cutoff).
 * - Cohort prior is estimated exclusively on `seenLearners` strictly before `cutoff`.
 * - Post-cutoff evaluations condition only on strictly pre-cutoff causal history (< cutoff),
 *   and exclude same-problem / same-family exposures to prevent item/temporal leakage.
 * - Assisted, AI-graded, unknown, or outdated-version observations are strictly rejected.
 */
export function evaluateStudentTimeDualHoldout(input: {
  readonly observations: readonly DualHoldoutObservation[];
  readonly cutoff: string;
  readonly holdoutLearnerIds?: ReadonlySet<string> | readonly string[];
  readonly holdoutFraction?: number;
  readonly splitSeed?: string;
  readonly advanceThreshold?: number;
}): DualHoldoutEvaluation {
  const cutoffMs = Date.parse(input.cutoff);
  if (!Number.isFinite(cutoffMs)) {
    throw new RangeError("Invalid dual holdout cutoff");
  }
  const advanceThreshold = input.advanceThreshold ?? LEARNER_SHADOW_ADVANCE_THRESHOLD;
  if (!Number.isFinite(advanceThreshold) || advanceThreshold < 0 || advanceThreshold > 1) {
    throw new RangeError("Invalid dual holdout advance threshold");
  }
  const holdoutFraction = input.holdoutFraction ?? 0.25;
  if (!Number.isFinite(holdoutFraction) || holdoutFraction < 0 || holdoutFraction > 1) {
    throw new RangeError("Invalid dual holdout learner fraction");
  }
  const splitSeed = input.splitSeed ?? "wave-r3-2-student-x-time-v1";

  type QualifiedObs = {
    readonly obs: DualHoldoutObservation;
    readonly attemptedMs: number;
    readonly recordedMs: number | null;
    readonly correct: boolean;
  };

  const qualified: QualifiedObs[] = [];
  let excludedIneligibleCount = 0;

  for (const obs of input.observations) {
    const attemptedMs = Date.parse(obs.attemptedAt);
    if (!Number.isFinite(attemptedMs)) {
      throw new RangeError("Invalid dual holdout observation timestamp");
    }
    const recordedMs = obs.recordedAt != null ? Date.parse(obs.recordedAt) : null;
    if (obs.recordedAt != null && !Number.isFinite(recordedMs)) {
      throw new RangeError("Invalid dual holdout recording timestamp");
    }
    if (!isEligibleIndependentShadowEvidence(obs) || !obs.learnerId.trim() || !obs.requirementKey.trim()) {
      excludedIneligibleCount += 1;
      continue;
    }
    qualified.push({
      obs,
      attemptedMs,
      recordedMs,
      correct: obs.eligibility.verifiedCorrect === "yes",
    });
  }

  qualified.sort(
    (a, b) =>
      a.attemptedMs - b.attemptedMs
      || a.obs.learnerId.localeCompare(b.obs.learnerId)
      || a.obs.observationId.localeCompare(b.obs.observationId),
  );

  const distinctLearners = [...new Set(qualified.map(row => row.obs.learnerId))].sort();
  const explicitHoldout = input.holdoutLearnerIds ? new Set(input.holdoutLearnerIds) : null;
  const holdoutSet = new Set<string>();
  const seenSet = new Set<string>();

  for (const learnerId of distinctLearners) {
    const isHoldout = explicitHoldout
      ? explicitHoldout.has(learnerId)
      : (fnv1aHash32(`${splitSeed}:${learnerId}`) / 0x1_0000_0000) < holdoutFraction;
    if (isHoldout) holdoutSet.add(learnerId);
    else seenSet.add(learnerId);
  }

  const isStrictlyPreCutoff = (row: QualifiedObs): boolean =>
    row.attemptedMs < cutoffMs && (row.recordedMs === null || row.recordedMs < cutoffMs);

  // Cohort prior uses ONLY seen learners strictly pre-cutoff.
  const trainPreCutoff = qualified.filter(
    row => seenSet.has(row.obs.learnerId) && isStrictlyPreCutoff(row),
  );
  const trainSuccesses = trainPreCutoff.filter(row => row.correct).length;
  // Laplace-smoothed cohort prior in [0.2, 0.8] so empty cohort defaults cleanly to 0.5.
  const cohortPriorCorrectRate = clamp(
    (trainSuccesses + 4) / (trainPreCutoff.length + 8),
    0.2,
    0.8,
  );

  // Group eligible rows by (learnerId, courseId, requirementKey) for fast causal prefix lookup.
  const byLearnerSkill = new Map<string, QualifiedObs[]>();
  for (const row of qualified) {
    const key = `${row.obs.learnerId}::${row.obs.courseId}::${row.obs.requirementKey}`;
    const existing = byLearnerSkill.get(key);
    if (existing) existing.push(row);
    else byLearnerSkill.set(key, [row]);
  }

  type EvaluatedSample = {
    readonly learnerId: string;
    readonly correct: boolean;
    readonly coldStartTier: ColdStartKtTier;
    readonly shrinkageWeight: number;
    readonly predictions: Record<AllLearnerShadowModelId, number>;
  };

  function evaluateTarget(target: QualifiedObs, historyUpperBoundMs: number): EvaluatedSample {
    const key = `${target.obs.learnerId}::${target.obs.courseId}::${target.obs.requirementKey}`;
    const candidates = byLearnerSkill.get(key) ?? [];
    const upperMs = Math.min(target.attemptedMs, historyUpperBoundMs);
    const priorUpperMs = Math.min(target.attemptedMs, cutoffMs);
    const targetPriorSamples = trainPreCutoff.filter(sample =>
      sample.attemptedMs < priorUpperMs
      && (sample.recordedMs === null || sample.recordedMs < priorUpperMs)
      && sample.obs.observationId !== target.obs.observationId
      && !(target.obs.problemId && sample.obs.problemId && sample.obs.problemId === target.obs.problemId)
      && !(target.obs.familyKey && sample.obs.familyKey && sample.obs.familyKey === target.obs.familyKey),
    );
    const targetPriorSuccesses = targetPriorSamples.filter(sample => sample.correct).length;
    const targetPriorCorrectRate = clamp(
      (targetPriorSuccesses + 4) / (targetPriorSamples.length + 8),
      0.2,
      0.8,
    );
    const history = candidates.filter(prior =>
      prior.obs.observationId !== target.obs.observationId
      && prior.attemptedMs < upperMs
      && (prior.recordedMs === null || prior.recordedMs < upperMs)
      && !(target.obs.problemId && prior.obs.problemId && prior.obs.problemId === target.obs.problemId)
      && !(target.obs.familyKey && prior.obs.familyKey && prior.obs.familyKey === target.obs.familyKey),
    );
    const outcomes = history.map(row => row.correct);
    const coldStart = predictColdStartTieredKtShadow(outcomes, { priorCorrectRate: targetPriorCorrectRate });
    const bistable = replayFsrsBistableShadow({
      events: history.map(row => ({
        observationId: row.obs.observationId,
        attemptedAt: row.obs.attemptedAt,
        recordedAt: row.obs.recordedAt,
        correct: row.correct,
        learnerId: row.obs.learnerId,
        itemKey: row.obs.requirementKey,
        familyKey: row.obs.familyKey,
        independent: true,
        usableForCurrentVersion: true,
        verified: true,
        aiGraded: false,
      })),
      cutoff: new Date(upperMs).toISOString(),
      forecastAt: target.obs.attemptedAt,
      targetLearnerId: target.obs.learnerId,
      targetItemKey: target.obs.requirementKey,
      parameters: { priorRetrievability: targetPriorCorrectRate },
    });
    return {
      learnerId: target.obs.learnerId,
      correct: target.correct,
      coldStartTier: coldStart.tier,
      shrinkageWeight: coldStart.shrinkageWeight,
      predictions: {
        "classical-bkt": predictClassicalBkt(outcomes),
        pfa: predictPfaProbability(outcomes),
        "smoothed-frequency": predictSmoothedFrequency(outcomes),
        "cold-start-kt-64-128": coldStart.probability,
        "fsrs-7-bistable": bistable.forecast.retrievability,
      },
    };
  }

  const allModelIds: readonly AllLearnerShadowModelId[] = [
    "classical-bkt",
    "pfa",
    "smoothed-frequency",
    COLD_START_KT_MODEL_ID,
    FSRS_BISTABLE_SHADOW_MODEL_ID,
  ];

  function summarizeCell(samples: readonly EvaluatedSample[]): DualHoldoutCellSummary {
    return {
      count: samples.length,
      learnerCount: new Set(samples.map(s => s.learnerId)).size,
      models: allModelIds.map(modelId =>
        summarizeShadowSeries(
          modelId,
          samples.map(s => ({ probability: s.predictions[modelId], correct: s.correct })),
          advanceThreshold,
        ),
      ),
    };
  }

  const seenPostRows = qualified.filter(row => seenSet.has(row.obs.learnerId) && row.attemptedMs >= cutoffMs);
  const unseenPreRows = qualified.filter(row => holdoutSet.has(row.obs.learnerId) && isStrictlyPreCutoff(row));
  const unseenPostRows = qualified.filter(row => holdoutSet.has(row.obs.learnerId) && row.attemptedMs >= cutoffMs);

  const seenPostEvaluated = seenPostRows.map(row => evaluateTarget(row, cutoffMs));
  const unseenPreEvaluated = unseenPreRows.map(row => evaluateTarget(row, cutoffMs));
  const unseenPostEvaluated = unseenPostRows.map(row => evaluateTarget(row, cutoffMs));

  const combinedHoldout = [...seenPostEvaluated, ...unseenPreEvaluated, ...unseenPostEvaluated];
  const tiers: readonly ColdStartKtTier[] = ["lt_64", "64_to_127", "gte_128"];
  const tierBreakdown: ColdStartTierComparisonRow[] = tiers.map(tier => {
    const matching = combinedHoldout.filter(sample => sample.coldStartTier === tier);
    const meanBrier = (modelId: AllLearnerShadowModelId) =>
      matching.length
        ? matching.reduce((sum, sample) => sum + (sample.predictions[modelId] - Number(sample.correct)) ** 2, 0) / matching.length
        : null;
    return {
      tier,
      label: coldStartTierLabel(tier),
      count: matching.length,
      coldStartKtBrier: meanBrier(COLD_START_KT_MODEL_ID),
      classicalBktBrier: meanBrier("classical-bkt"),
      fsrsBistableBrier: meanBrier(FSRS_BISTABLE_SHADOW_MODEL_ID),
      meanShrinkageWeight: matching.length
        ? matching.reduce((sum, sample) => sum + sample.shrinkageWeight, 0) / matching.length
        : null,
    };
  });

  return {
    mode: "shadow",
    calibrated: false,
    writebackAllowed: false,
    splitPolicy: "student_x_time_v1",
    cutoff: input.cutoff,
    seenLearnerIds: [...seenSet].sort(),
    holdoutLearnerIds: [...holdoutSet].sort(),
    trainPreCutoffCount: trainPreCutoff.length,
    excludedIneligibleCount,
    cohortPriorCorrectRate,
    cells: {
      seenLearnerPostCutoff: summarizeCell(seenPostEvaluated),
      unseenLearnerPreCutoff: summarizeCell(unseenPreEvaluated),
      unseenLearnerPostCutoff: summarizeCell(unseenPostEvaluated),
    },
    tierBreakdown,
    leakageGuarantees: {
      futureResponsesExcludedFromFitAndHistory: true,
      unseenLearnersExcludedFromCohortPrior: true,
      sameProblemAndFamilyExcludedFromHistory: true,
      assistedAndAiGradedExcluded: true,
    },
  };
}

function epistemicSuccess(belief: SkillBeliefV1, item: SkillItemModel, recall: number): number {
  const deltas = new Map(item.misconceptions?.map(({ id, delta }) => [id, delta]));
  const scale = Math.sqrt(3 * belief.abilityVariance);
  const probability = GAUSS_HERMITE_3.reduce((sum, { weight, offset }) => {
    const theta = belief.abilityMean + scale * offset;
    const success = belief.misconceptionMass.reduce((total, [id, mass]) =>
      total + mass * conditionalSuccessProbability(item, theta, deltas.get(id) ?? 0),
    belief.otherMass * conditionalSuccessProbability(item, theta));
    return sum + weight * success;
  }, 0);
  // Match the outcome model used by updateBeliefWithEvidence on a no-recall branch.
  return recall * probability + (1 - recall) * 0.25;
}

/** Scores a forecast from a replay that has already enforced the v2 evidence boundary. */
export function scoreLearnerShadowV2(input: {
  features: readonly LearnerStateFeature[];
  courseId: string;
  requirementKey: string;
  cutoff: string;
  belief: SkillBeliefV1;
  noDcmBelief: SkillBeliefV1;
  item: SkillItemModel;
  includeExtendedShadow?: boolean;
}): ShadowV2Row["predictions"] {
  const { belief, noDcmBelief, item, cutoff } = input;
  const at = new Date(cutoff);
  const { predictions, coldStartKt, fsrsBistable } = predictLearnerShadow({ ...input, excludedProblemIds: [] });
  // Binary verified attempts map to Good/Again on a shadow skill card, using the existing FSRS engine.
  const first = input.features[0];
  const card = first ? input.features.reduce((state, row) => scheduleReview(state,
    row.eligibility.verifiedCorrect === "yes" ? "good" : "again", new Date(row.attemptedAt)),
  createInitialState(input.requirementKey, new Date(first.attemptedAt))) : null;
  const base: ShadowV2Row["predictions"] = {
    "classical-bkt": predictions[0]!.probability,
    pfa: predictions[1]!.probability,
    "smoothed-frequency": predictions[2]!.probability,
    "ts-fsrs": (card && computeCardRetrievability(card, at).retrievability) ?? 0.5,
    "hsrs-fire-dcm-v1": epistemicSuccess(belief, item, effectiveRetrievability(belief, at.getTime())),
    "no-fire": epistemicSuccess(belief, item, retrievability(belief, at.getTime())),
    "no-dcm": epistemicSuccess(noDcmBelief, { ...item, misconceptions: undefined }, effectiveRetrievability(noDcmBelief, at.getTime())),
  };
  if (!input.includeExtendedShadow) {
    return base;
  }
  return {
    ...base,
    "fsrs-7-bistable": fsrsBistable.probability,
    "cold-start-kt-64-128": coldStartKt.probability,
  };
}
