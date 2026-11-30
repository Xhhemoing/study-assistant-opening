import { DAY_MS } from "./belief";

export const FSRS_BISTABLE_SHADOW_MODEL_ID = "fsrs-7-bistable" as const;
export const FSRS_BISTABLE_SHADOW_VERSION = "1" as const;

export type FsrsBistableRegime = "labile" | "consolidating" | "consolidated";

export type FsrsBistableParameters = {
  readonly priorRetrievability: number;
  readonly labileInitialStabilityDays: number;
  readonly consolidatedInitialStabilityDays: number;
  readonly labileMinStabilityDays: number;
  readonly labileMaxStabilityDays: number;
  readonly consolidatedMinStabilityDays: number;
  readonly consolidatedMaxStabilityDays: number;
  readonly labileDecayExponent: number;
  readonly consolidatedDecayExponent: number;
  readonly bistableThreshold: number;
  readonly consolidatedRegimeMin: number;
  readonly bistableDriftRate: number;
  readonly synapticTagCoupling: number;
  readonly consolidationGain: number;
  readonly labileGrowthFactor: number;
  readonly consolidatedGrowthFactor: number;
  readonly consolidatedDampingExponent: number;
  readonly lapseLabileRetention: number;
  readonly lapseConsolidatedSavings: number;
  readonly initialDifficulty: number;
};

export const DEFAULT_FSRS_BISTABLE_PARAMETERS: FsrsBistableParameters = {
  priorRetrievability: 0.5,
  labileInitialStabilityDays: 0.35,
  consolidatedInitialStabilityDays: 1.6,
  labileMinStabilityDays: 0.02,
  labileMaxStabilityDays: 14,
  consolidatedMinStabilityDays: 0.25,
  consolidatedMaxStabilityDays: 3650,
  labileDecayExponent: -0.8,
  consolidatedDecayExponent: -0.25,
  bistableThreshold: 0.38,
  consolidatedRegimeMin: 0.72,
  bistableDriftRate: 0.18,
  synapticTagCoupling: 0.42,
  consolidationGain: 0.55,
  labileGrowthFactor: 1.65,
  consolidatedGrowthFactor: 2.1,
  consolidatedDampingExponent: 0.22,
  lapseLabileRetention: 0.35,
  lapseConsolidatedSavings: 0.72,
  initialDifficulty: 5.0,
};

export type FsrsBistableStateV1 = {
  readonly schemaVersion: 1;
  readonly mode: "shadow";
  readonly calibrated: false;
  readonly writebackAllowed: false;
  readonly labileStabilityDays: number;
  readonly consolidatedStabilityDays: number;
  readonly labileActivation: number;
  readonly consolidationPhase: number;
  readonly difficulty: number;
  readonly reps: number;
  readonly lapses: number;
  readonly lastReviewAtMs: number | null;
};

export type FsrsBistablePrediction = {
  readonly modelId: typeof FSRS_BISTABLE_SHADOW_MODEL_ID;
  readonly modelVersion: typeof FSRS_BISTABLE_SHADOW_VERSION;
  readonly mode: "shadow";
  readonly calibrated: false;
  readonly writebackAllowed: false;
  readonly retrievability: number;
  readonly labileRetrievability: number;
  readonly consolidatedRetrievability: number;
  readonly consolidationPhase: number;
  readonly bistableRegime: FsrsBistableRegime;
  readonly elapsedDays: number | null;
};

export type FsrsBistableObservation = {
  readonly observationId: string;
  readonly attemptedAt: string;
  readonly recordedAt?: string | null;
  readonly correct: boolean;
  readonly grade?: "again" | "hard" | "good" | "easy";
  readonly learnerId?: string;
  readonly itemKey?: string;
  readonly familyKey?: string | null;
  readonly independent?: boolean;
  readonly usableForCurrentVersion?: boolean;
  readonly verified?: boolean;
  readonly aiGraded?: boolean;
};

export type FsrsBistableCalibrationBucket = {
  readonly binIndex: number;
  readonly lowerBound: number;
  readonly upperBound: number;
  readonly count: number;
  readonly meanPredicted: number | null;
  readonly empiricalAccuracy: number | null;
  readonly absCalibrationGap: number | null;
};

export type FsrsBistableMetrics = {
  readonly count: number;
  readonly brier: number | null;
  readonly logLoss: number | null;
  readonly ece: number | null;
  readonly aboveThresholdCount: number;
  readonly failedAboveThreshold: number;
  readonly failureRateAboveThreshold: number | null;
  readonly calibrationBuckets: readonly FsrsBistableCalibrationBucket[];
};

export type FsrsBistableReplayStep = {
  readonly observationId: string;
  readonly learnerKey: string;
  readonly itemKey: string;
  readonly attemptedAt: string;
  readonly correct: boolean;
  readonly predictedRetrievability: number;
  readonly labileRetrievability: number;
  readonly consolidatedRetrievability: number;
  readonly consolidationPhaseBefore: number;
  readonly consolidationPhaseAfter: number;
  readonly bistableRegimeAfter: FsrsBistableRegime;
  readonly stateAfter: FsrsBistableStateV1;
};

export type FsrsBistableReplayInput = {
  readonly events: readonly FsrsBistableObservation[];
  readonly cutoff: string;
  readonly forecastAt?: string;
  readonly targetLearnerId?: string;
  readonly targetItemKey?: string;
  readonly excludedFamilyKeys?: ReadonlySet<string> | readonly string[];
  readonly excludedObservationIds?: ReadonlySet<string> | readonly string[];
  readonly advanceThreshold?: number;
  readonly numBins?: number;
  readonly parameters?: Partial<FsrsBistableParameters>;
};

export type FsrsBistableReplayResult = {
  readonly modelId: typeof FSRS_BISTABLE_SHADOW_MODEL_ID;
  readonly modelVersion: typeof FSRS_BISTABLE_SHADOW_VERSION;
  readonly mode: "shadow";
  readonly calibrated: false;
  readonly writebackAllowed: false;
  readonly cutoff: string;
  readonly forecastAt: string;
  readonly count: number;
  readonly excludedCount: number;
  readonly steps: readonly FsrsBistableReplayStep[];
  readonly metrics: FsrsBistableMetrics;
  readonly targetState: FsrsBistableStateV1;
  readonly forecast: FsrsBistablePrediction;
};

const clamp = (value: number, min: number, max: number): number =>
  Math.min(max, Math.max(min, value));

const finiteOr = (value: number | undefined, fallback: number): number =>
  value !== undefined && Number.isFinite(value) ? value : fallback;

function resolveParameters(overrides?: Partial<FsrsBistableParameters>): FsrsBistableParameters {
  if (!overrides) return DEFAULT_FSRS_BISTABLE_PARAMETERS;
  const base = DEFAULT_FSRS_BISTABLE_PARAMETERS;
  const labileMin = Math.max(1e-4, finiteOr(overrides.labileMinStabilityDays, base.labileMinStabilityDays));
  const labileMax = Math.max(labileMin, finiteOr(overrides.labileMaxStabilityDays, base.labileMaxStabilityDays));
  const consMin = Math.max(labileMin, finiteOr(overrides.consolidatedMinStabilityDays, base.consolidatedMinStabilityDays));
  const consMax = Math.max(consMin, finiteOr(overrides.consolidatedMaxStabilityDays, base.consolidatedMaxStabilityDays));
  const labileExp = finiteOr(overrides.labileDecayExponent, base.labileDecayExponent);
  const consExp = finiteOr(overrides.consolidatedDecayExponent, base.consolidatedDecayExponent);
  if (!(labileExp < 0) || !(consExp < 0)) {
    throw new RangeError("FSRS-7 bistable decay exponents must be strictly negative");
  }
  const threshold = clamp(finiteOr(overrides.bistableThreshold, base.bistableThreshold), 0.05, 0.9);
  const consolidatedRegimeMin = clamp(
    finiteOr(overrides.consolidatedRegimeMin, base.consolidatedRegimeMin),
    threshold + 0.02,
    0.98,
  );
  return {
    priorRetrievability: clamp(finiteOr(overrides.priorRetrievability, base.priorRetrievability), 1e-6, 1 - 1e-6),
    labileInitialStabilityDays: clamp(finiteOr(overrides.labileInitialStabilityDays, base.labileInitialStabilityDays), labileMin, labileMax),
    consolidatedInitialStabilityDays: clamp(finiteOr(overrides.consolidatedInitialStabilityDays, base.consolidatedInitialStabilityDays), consMin, consMax),
    labileMinStabilityDays: labileMin,
    labileMaxStabilityDays: labileMax,
    consolidatedMinStabilityDays: consMin,
    consolidatedMaxStabilityDays: consMax,
    labileDecayExponent: labileExp,
    consolidatedDecayExponent: consExp,
    bistableThreshold: threshold,
    consolidatedRegimeMin,
    bistableDriftRate: clamp(finiteOr(overrides.bistableDriftRate, base.bistableDriftRate), 0, 2),
    synapticTagCoupling: clamp(finiteOr(overrides.synapticTagCoupling, base.synapticTagCoupling), 0, 2),
    consolidationGain: clamp(finiteOr(overrides.consolidationGain, base.consolidationGain), 0.01, 2),
    labileGrowthFactor: clamp(finiteOr(overrides.labileGrowthFactor, base.labileGrowthFactor), 1.01, 10),
    consolidatedGrowthFactor: clamp(finiteOr(overrides.consolidatedGrowthFactor, base.consolidatedGrowthFactor), 1.01, 10),
    consolidatedDampingExponent: clamp(finiteOr(overrides.consolidatedDampingExponent, base.consolidatedDampingExponent), 0.01, 1),
    lapseLabileRetention: clamp(finiteOr(overrides.lapseLabileRetention, base.lapseLabileRetention), 0.05, 0.95),
    lapseConsolidatedSavings: clamp(finiteOr(overrides.lapseConsolidatedSavings, base.lapseConsolidatedSavings), 0.1, 0.98),
    initialDifficulty: clamp(finiteOr(overrides.initialDifficulty, base.initialDifficulty), 1, 10),
  };
}

function classifyRegime(consolidationPhase: number, params: FsrsBistableParameters): FsrsBistableRegime {
  if (consolidationPhase >= params.consolidatedRegimeMin) return "consolidated";
  if (consolidationPhase >= params.bistableThreshold) return "consolidating";
  return "labile";
}

function powerCurve(elapsedDays: number, stabilityDays: number, exponent: number): number {
  if (elapsedDays <= 0) return 1;
  const factor = Math.expm1(Math.log(0.9) / exponent);
  return clamp(Math.exp(exponent * Math.log1p((factor * elapsedDays) / stabilityDays)), 0, 1);
}

function passiveConsolidationDrift(
  state: FsrsBistableStateV1,
  elapsedDays: number,
  labileRetrievability: number,
  params: FsrsBistableParameters,
): number {
  if (elapsedDays <= 0) return clamp(state.consolidationPhase, 0, 1);
  const c = clamp(state.consolidationPhase, 0, 1);
  const offlineWindow = 1 - Math.exp(-elapsedDays / 1.5);
  // Bistable double-well flow: C < threshold relaxes gently toward labile 0, C > threshold stabilizes toward 1.
  const doubleWell = params.bistableDriftRate * offlineWindow * c * (1 - c) * (c - params.bistableThreshold);
  // Synaptic tag-and-capture: active labile trace bridges offline spacing into structural consolidation.
  const tagCapture = params.synapticTagCoupling * offlineWindow * clamp(state.labileActivation, 0, 1)
    * labileRetrievability * (1 - c) * 0.25;
  return clamp(c + doubleWell + tagCapture, 0, 1);
}

export function createInitialFsrsBistableState(
  overrides?: Partial<FsrsBistableParameters>,
): FsrsBistableStateV1 {
  const params = resolveParameters(overrides);
  return {
    schemaVersion: 1,
    mode: "shadow",
    calibrated: false,
    writebackAllowed: false,
    labileStabilityDays: params.labileInitialStabilityDays,
    consolidatedStabilityDays: params.consolidatedInitialStabilityDays,
    labileActivation: 0,
    consolidationPhase: 0,
    difficulty: params.initialDifficulty,
    reps: 0,
    lapses: 0,
    lastReviewAtMs: null,
  };
}

/**
 * Pure deterministic coupled retrievability R_bistable(t) combining fast-decaying
 * labile working trace and slow-decaying consolidated bistable trace.
 */
export function predictFsrsBistableRetrievability(
  state: FsrsBistableStateV1,
  atMs: number,
  overrides?: Partial<FsrsBistableParameters>,
): FsrsBistablePrediction {
  if (!Number.isFinite(atMs)) {
    throw new RangeError("Invalid FSRS-7 bistable forecast timestamp");
  }
  const params = resolveParameters(overrides);
  if (state.lastReviewAtMs === null || state.reps <= 0 || !Number.isFinite(state.lastReviewAtMs)) {
    return {
      modelId: FSRS_BISTABLE_SHADOW_MODEL_ID,
      modelVersion: FSRS_BISTABLE_SHADOW_VERSION,
      mode: "shadow",
      calibrated: false,
      writebackAllowed: false,
      retrievability: params.priorRetrievability,
      labileRetrievability: params.priorRetrievability,
      consolidatedRetrievability: params.priorRetrievability,
      consolidationPhase: 0,
      bistableRegime: "labile",
      elapsedDays: null,
    };
  }
  const elapsedDays = Math.max(0, (atMs - state.lastReviewAtMs) / DAY_MS);
  const labileS = clamp(state.labileStabilityDays, params.labileMinStabilityDays, params.labileMaxStabilityDays);
  const consolidatedS = clamp(
    state.consolidatedStabilityDays,
    params.consolidatedMinStabilityDays,
    params.consolidatedMaxStabilityDays,
  );
  const labileR = powerCurve(elapsedDays, labileS, params.labileDecayExponent);
  const consolidatedR = powerCurve(elapsedDays, consolidatedS, params.consolidatedDecayExponent);
  const effectivePhase = passiveConsolidationDrift(state, elapsedDays, labileR, params);
  const retrievability = clamp(
    effectivePhase * consolidatedR + (1 - effectivePhase) * labileR,
    0,
    1,
  );
  return {
    modelId: FSRS_BISTABLE_SHADOW_MODEL_ID,
    modelVersion: FSRS_BISTABLE_SHADOW_VERSION,
    mode: "shadow",
    calibrated: false,
    writebackAllowed: false,
    retrievability,
    labileRetrievability: labileR,
    consolidatedRetrievability: consolidatedR,
    consolidationPhase: effectivePhase,
    bistableRegime: classifyRegime(effectivePhase, params),
    elapsedDays,
  };
}

/**
 * Pure causal state update. Evaluates pre-attempt retrievability strictly before
 * transitioning labile and consolidated traces. Rejects non-causal timestamps.
 */
export function stepFsrsBistableState(
  state: FsrsBistableStateV1,
  event: { readonly atMs: number; readonly correct: boolean; readonly grade?: "again" | "hard" | "good" | "easy" },
  overrides?: Partial<FsrsBistableParameters>,
): {
  readonly preAttempt: FsrsBistablePrediction;
  readonly state: FsrsBistableStateV1;
} {
  if (!Number.isFinite(event.atMs)) {
    throw new RangeError("Invalid FSRS-7 bistable event timestamp");
  }
  if (state.lastReviewAtMs !== null && event.atMs < state.lastReviewAtMs) {
    throw new RangeError("FSRS-7 bistable replay cannot step backward in time");
  }
  const params = resolveParameters(overrides);
  const preAttempt = predictFsrsBistableRetrievability(state, event.atMs, params);
  const grade = event.grade ?? (event.correct ? "good" : "again");
  const isSuccess = event.correct && grade !== "again";
  const easeFactor = (11 - clamp(state.difficulty, 1, 10)) / 10;
  const gradeMultiplier = grade === "easy" ? 1.25 : grade === "hard" ? 0.75 : 1.0;

  if (isSuccess) {
    const desirableDifficulty = state.reps === 0 ? 0.5 : clamp(1 - preAttempt.retrievability, 0, 1);
    const activeTag = state.reps === 0
      ? 0.5
      : clamp(0.4 + 0.6 * state.labileActivation * preAttempt.labileRetrievability, 0, 1);
    // Massed cramming (desirableDifficulty ~ 0) boosts labile activation without crossing the bistable barrier;
    // spaced successful retrieval drives C across bistableThreshold into the consolidated attractor.
    const consolidationImpulse = params.consolidationGain
      * (1 - preAttempt.consolidationPhase)
      * desirableDifficulty
      * activeTag
      * (0.6 + 0.4 * easeFactor)
      * gradeMultiplier;
    const nextPhase = clamp(preAttempt.consolidationPhase + consolidationImpulse, 0, 1);
    const nextLabileActivation = clamp(0.65 + 0.35 * (1 - desirableDifficulty), 0, 1);
    const nextLabileS = clamp(
      state.labileStabilityDays * (1 + (params.labileGrowthFactor - 1) * (0.35 + 0.65 * desirableDifficulty) * gradeMultiplier),
      params.labileMinStabilityDays,
      params.labileMaxStabilityDays,
    );
    const damping = Math.pow(Math.max(0.25, state.consolidatedStabilityDays), -params.consolidatedDampingExponent);
    const spacingBoost = Math.expm1(1.15 * desirableDifficulty);
    const consolidatedGain = params.consolidatedGrowthFactor
      * easeFactor
      * damping
      * spacingBoost
      * (0.35 + 0.65 * nextPhase)
      * gradeMultiplier;
    const nextConsolidatedS = clamp(
      state.consolidatedStabilityDays * (1 + consolidatedGain),
      Math.max(params.consolidatedMinStabilityDays, nextLabileS),
      params.consolidatedMaxStabilityDays,
    );
    const difficultyDelta = grade === "easy" ? -0.35 : grade === "hard" ? 0.2 : -0.1 * (desirableDifficulty - 0.2);
    const nextDifficulty = clamp(
      0.9 * (state.difficulty + difficultyDelta) + 0.1 * params.initialDifficulty,
      1,
      10,
    );
    return {
      preAttempt,
      state: {
        schemaVersion: 1,
        mode: "shadow",
        calibrated: false,
        writebackAllowed: false,
        labileStabilityDays: nextLabileS,
        consolidatedStabilityDays: nextConsolidatedS,
        labileActivation: nextLabileActivation,
        consolidationPhase: nextPhase,
        difficulty: nextDifficulty,
        reps: state.reps + 1,
        lapses: state.lapses,
        lastReviewAtMs: event.atMs,
      },
    };
  }

  // Lapse branch: labile stability resets sharply; consolidated branch retains bistable savings in relearning.
  const wasConsolidatedBasin = preAttempt.consolidationPhase >= params.bistableThreshold;
  const phaseRetention = wasConsolidatedBasin ? 0.78 : 0.45;
  const nextPhase = clamp(preAttempt.consolidationPhase * phaseRetention, 0, 1);
  const nextLabileS = clamp(
    state.labileStabilityDays * params.lapseLabileRetention,
    params.labileMinStabilityDays,
    params.labileMaxStabilityDays,
  );
  const consolidatedRetention = wasConsolidatedBasin
    ? params.lapseConsolidatedSavings
    : params.lapseConsolidatedSavings * 0.7;
  const nextConsolidatedS = clamp(
    state.consolidatedStabilityDays * consolidatedRetention,
    params.consolidatedMinStabilityDays,
    params.consolidatedMaxStabilityDays,
  );
  const nextDifficulty = clamp(state.difficulty + 0.65, 1, 10);
  return {
    preAttempt,
    state: {
      schemaVersion: 1,
      mode: "shadow",
      calibrated: false,
      writebackAllowed: false,
      labileStabilityDays: nextLabileS,
      consolidatedStabilityDays: nextConsolidatedS,
      labileActivation: 0.85,
      consolidationPhase: nextPhase,
      difficulty: nextDifficulty,
      reps: state.reps + 1,
      lapses: state.lapses + 1,
      lastReviewAtMs: event.atMs,
    },
  };
}

export function computeShadowCalibrationMetrics(
  samples: ReadonlyArray<{ readonly probability: number; readonly correct: boolean }>,
  options: { readonly numBins?: number; readonly advanceThreshold?: number } = {},
): FsrsBistableMetrics {
  const numBins = options.numBins ?? 10;
  const advanceThreshold = options.advanceThreshold ?? 0.8;
  if (!Number.isInteger(numBins) || numBins < 2 || numBins > 50) {
    throw new RangeError("Invalid shadow calibration bin count");
  }
  if (!Number.isFinite(advanceThreshold) || advanceThreshold < 0 || advanceThreshold > 1) {
    throw new RangeError("Invalid shadow advance threshold");
  }
  const buckets = Array.from({ length: numBins }, (_, binIndex) => ({
    binIndex,
    lowerBound: binIndex / numBins,
    upperBound: (binIndex + 1) / numBins,
    sumProb: 0,
    correctCount: 0,
    count: 0,
  }));

  let brierSum = 0;
  let logLossSum = 0;
  let aboveThresholdCount = 0;
  let failedAboveThreshold = 0;

  for (const sample of samples) {
    const p = sample.probability;
    if (!Number.isFinite(p) || p < 0 || p > 1) {
      throw new RangeError("Invalid shadow probability outside [0, 1]");
    }
    const clipped = clamp(p, 1e-15, 1 - 1e-15);
    brierSum += (p - Number(sample.correct)) ** 2;
    logLossSum -= sample.correct ? Math.log(clipped) : Math.log1p(-clipped);
    if (p >= advanceThreshold) {
      aboveThresholdCount += 1;
      if (!sample.correct) failedAboveThreshold += 1;
    }
    const binIdx = Math.min(numBins - 1, Math.floor(p * numBins));
    const bucket = buckets[binIdx]!;
    bucket.count += 1;
    bucket.sumProb += p;
    if (sample.correct) bucket.correctCount += 1;
  }

  const total = samples.length;
  let eceSum = 0;
  const calibrationBuckets: FsrsBistableCalibrationBucket[] = buckets.map(bucket => {
    if (bucket.count === 0) {
      return {
        binIndex: bucket.binIndex,
        lowerBound: bucket.lowerBound,
        upperBound: bucket.upperBound,
        count: 0,
        meanPredicted: null,
        empiricalAccuracy: null,
        absCalibrationGap: null,
      };
    }
    const meanPredicted = bucket.sumProb / bucket.count;
    const empiricalAccuracy = bucket.correctCount / bucket.count;
    const absCalibrationGap = Math.abs(meanPredicted - empiricalAccuracy);
    eceSum += (bucket.count / total) * absCalibrationGap;
    return {
      binIndex: bucket.binIndex,
      lowerBound: bucket.lowerBound,
      upperBound: bucket.upperBound,
      count: bucket.count,
      meanPredicted,
      empiricalAccuracy,
      absCalibrationGap,
    };
  });

  return {
    count: total,
    brier: total > 0 ? brierSum / total : null,
    logLoss: total > 0 ? logLossSum / total : null,
    ece: total > 0 ? eceSum : null,
    aboveThresholdCount,
    failedAboveThreshold,
    failureRateAboveThreshold: aboveThresholdCount > 0 ? failedAboveThreshold / aboveThresholdCount : null,
    calibrationBuckets,
  };
}

/**
 * Causal forward shadow replay over historical review/attempt sequences.
 * Strictly excludes future observations (>= cutoff), assisted attempts, AI-graded
 * feedback, unknown verification, and excluded families/observations.
 */
export function replayFsrsBistableShadow(input: FsrsBistableReplayInput): FsrsBistableReplayResult {
  const cutoffMs = Date.parse(input.cutoff);
  if (!Number.isFinite(cutoffMs)) {
    throw new RangeError("Invalid FSRS-7 bistable replay cutoff");
  }
  const forecastAtIso = input.forecastAt ?? input.cutoff;
  const forecastAtMs = Date.parse(forecastAtIso);
  if (!Number.isFinite(forecastAtMs) || forecastAtMs < cutoffMs) {
    throw new RangeError("Invalid FSRS-7 bistable forecast timestamp before cutoff");
  }
  const params = resolveParameters(input.parameters);
  const excludedFamilies = new Set(input.excludedFamilyKeys ?? []);
  const excludedObs = new Set(input.excludedObservationIds ?? []);

  type ParsedEvent = {
    readonly event: FsrsBistableObservation;
    readonly attemptedMs: number;
    readonly recordedMs: number | null;
    readonly learnerKey: string;
    readonly itemKey: string;
    readonly traceKey: string;
  };
  const eligible: ParsedEvent[] = [];
  let excludedCount = 0;

  for (const event of input.events) {
    const attemptedMs = Date.parse(event.attemptedAt);
    if (!Number.isFinite(attemptedMs)) {
      throw new RangeError("Invalid FSRS-7 bistable observation timestamp");
    }
    const recordedMs = event.recordedAt != null ? Date.parse(event.recordedAt) : null;
    if (event.recordedAt != null && !Number.isFinite(recordedMs)) {
      throw new RangeError("Invalid FSRS-7 bistable recording timestamp");
    }
    const isEligible = attemptedMs < cutoffMs
      && (recordedMs === null || recordedMs < cutoffMs)
      && event.independent !== false
      && event.usableForCurrentVersion !== false
      && event.verified !== false
      && event.aiGraded !== true
      && !excludedObs.has(event.observationId)
      && !(event.familyKey && excludedFamilies.has(event.familyKey))
      && (input.targetLearnerId === undefined || (event.learnerId ?? "__default__") === input.targetLearnerId)
      && (input.targetItemKey === undefined || (event.itemKey ?? "__default__") === input.targetItemKey);

    if (isEligible) {
      const learnerKey = event.learnerId ?? input.targetLearnerId ?? "__default__";
      const itemKey = event.itemKey ?? input.targetItemKey ?? "__default__";
      eligible.push({
        event,
        attemptedMs,
        recordedMs,
        learnerKey,
        itemKey,
        traceKey: `${learnerKey}::${itemKey}`,
      });
    } else {
      excludedCount += 1;
    }
  }

  eligible.sort(
    (left, right) =>
      left.attemptedMs - right.attemptedMs
      || left.event.observationId.localeCompare(right.event.observationId),
  );

  const traces = new Map<string, ParsedEvent[]>();
  for (const item of eligible) {
    const existing = traces.get(item.traceKey);
    if (existing) existing.push(item);
    else traces.set(item.traceKey, [item]);
  }

  const replayCausalPrefix = (traceEvents: readonly ParsedEvent[], upperMs: number): FsrsBistableStateV1 => {
    let state = createInitialFsrsBistableState(params);
    for (const obs of traceEvents) {
      if (obs.attemptedMs >= upperMs) break;
      if (obs.recordedMs !== null && obs.recordedMs >= upperMs) continue;
      state = stepFsrsBistableState(
        state,
        { atMs: obs.attemptedMs, correct: obs.event.correct, grade: obs.event.grade },
        params,
      ).state;
    }
    return state;
  };

  const steps: FsrsBistableReplayStep[] = [];

  for (const item of eligible) {
    const traceEvents = traces.get(item.traceKey) ?? [];
    const current = replayCausalPrefix(traceEvents, item.attemptedMs);
    const { preAttempt, state: nextState } = stepFsrsBistableState(
      current,
      { atMs: item.attemptedMs, correct: item.event.correct, grade: item.event.grade },
      params,
    );
    steps.push({
      observationId: item.event.observationId,
      learnerKey: item.learnerKey,
      itemKey: item.itemKey,
      attemptedAt: item.event.attemptedAt,
      correct: item.event.correct,
      predictedRetrievability: preAttempt.retrievability,
      labileRetrievability: preAttempt.labileRetrievability,
      consolidatedRetrievability: preAttempt.consolidatedRetrievability,
      consolidationPhaseBefore: preAttempt.consolidationPhase,
      consolidationPhaseAfter: nextState.consolidationPhase,
      bistableRegimeAfter: classifyRegime(nextState.consolidationPhase, params),
      stateAfter: nextState,
    });
  }

  const targetTraceKey = `${input.targetLearnerId ?? "__default__"}::${input.targetItemKey ?? "__default__"}`;
  const targetTraceEvents = traces.get(targetTraceKey)
    ?? (traces.size === 1 ? [...traces.values()][0] : undefined);
  const targetState = targetTraceEvents
    ? replayCausalPrefix(targetTraceEvents, cutoffMs)
    : createInitialFsrsBistableState(params);
  const forecast = predictFsrsBistableRetrievability(targetState, forecastAtMs, params);
  const metrics = computeShadowCalibrationMetrics(
    steps.map(step => ({ probability: step.predictedRetrievability, correct: step.correct })),
    { numBins: input.numBins, advanceThreshold: input.advanceThreshold },
  );

  return {
    modelId: FSRS_BISTABLE_SHADOW_MODEL_ID,
    modelVersion: FSRS_BISTABLE_SHADOW_VERSION,
    mode: "shadow",
    calibrated: false,
    writebackAllowed: false,
    cutoff: input.cutoff,
    forecastAt: forecastAtIso,
    count: steps.length,
    excludedCount,
    steps,
    metrics,
    targetState,
    forecast,
  };
}
