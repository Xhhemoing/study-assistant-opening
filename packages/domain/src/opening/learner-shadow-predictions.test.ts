import { describe, expect, it } from "vitest";
import { DAY_MS } from "../epistemic/belief";
import {
  createInitialFsrsBistableState,
  predictFsrsBistableRetrievability,
  replayFsrsBistableShadow,
  stepFsrsBistableState,
  type FsrsBistableObservation,
} from "../epistemic/fsrs-bistable-shadow";
import { evaluateShadowV2Holdout, type ShadowV2Row } from "../epistemic/shadow-v2";
import { assembleLearnerState, type LearnerStateFeature } from "./learner-state";
import { courseEvidence } from "./learning-summary-fixtures";
import {
  assembleDualHoldoutObservations,
  classifyColdStartKtTier,
  coldStartShrinkageWeight,
  compareLearnerShadow,
  evaluateStudentTimeDualHoldout,
  predictColdStartTieredKtShadow,
  predictLearnerShadow,
  type DualHoldoutObservation,
} from "./learner-shadow-predictions";

function baseFeature(): LearnerStateFeature {
  const [feature] = assembleLearnerState({
    evidence: courseEvidence(),
    stateVersion: "v1",
    dataAsOf: "2026-10-19T00:00:00Z",
  }).features;
  return {
    ...feature!,
    courseId: "course",
    requirementKey: "requirement",
    observationId: "obs-0",
    attemptedAt: "2026-10-01T00:00:00Z",
    recordedAt: "2026-10-01T00:00:00Z",
  };
}

it("uses ordered features and excludes future, mismatched requirements and held-out families", () => {
  const a = { ...baseFeature(), observationId: "old", attemptedAt: "2026-10-17T00:00:00Z", recordedAt: "2026-10-17T00:00:00Z" };
  const result = predictLearnerShadow({
    courseId: "course",
    requirementKey: "requirement",
    cutoff: "2026-10-19T00:00:00Z",
    excludedProblemIds: ["same-family"],
    features: [
      a,
      { ...a, observationId: "same-family" },
      { ...a, observationId: "future", attemptedAt: "2026-10-20T00:00:00Z" },
      { ...a, observationId: "wrong", requirementKey: "other" },
    ],
  });
  expect(result.evidenceObservationIds).toEqual(["old"]);
  expect(result.predictions.map(row => row.modelId)).toEqual(["classical-bkt", "pfa", "smoothed-frequency"]);
  expect(result.predictions.every(row => row.calibrated === false && row.probability > 0 && row.probability < 1)).toBe(true);
  expect(result.coldStartKt).toMatchObject({
    modelId: "cold-start-kt-64-128",
    mode: "shadow",
    calibrated: false,
    writebackAllowed: false,
    tier: "lt_64",
    tierLabel: "<64",
    sampleCount: 1,
  });
  expect(result.fsrsBistable).toMatchObject({
    modelId: "fsrs-7-bistable",
    mode: "shadow",
    calibrated: false,
    writebackAllowed: false,
    sampleCount: 1,
  });
  const compared = compareLearnerShadow([{
    predictions: result.predictions,
    coldStartKt: result.coldStartKt,
    fsrsBistable: result.fsrsBistable,
    correct: true,
    familyKey: "held-out",
    predictedAt: "2026-10-19T00:00:00Z",
  }]);
  expect(compared).toMatchObject({
    mode: "shadow",
    calibrated: false,
    shadowIsolation: { mode: "shadow", calibrated: false, writebackAllowed: false },
    count: 1,
    families: ["held-out"],
  });
  expect(compared.extendedModels).toHaveLength(2);
  expect(compared.coldStartTiers.find(row => row.tier === "lt_64")?.count).toBe(1);
});

it("reports held-out failure denominators at a predeclared threshold and null with no qualifying samples", () => {
  const predictions = (["classical-bkt", "pfa", "smoothed-frequency"] as const).map(modelId => ({
    modelId, modelVersion: "1" as const, calibrated: false as const, probability: 0.9, parameters: {},
  }));
  const rows = [{ predictions, correct: false, familyKey: "reserved-family", predictedAt: "2026-10-19T00:00:00Z" }];
  expect(compareLearnerShadow(rows, { advanceThreshold: 0.8 }).models[0]).toMatchObject({
    count: 1, aboveThresholdCount: 1, failedAboveThreshold: 1, failureRateAboveThreshold: 1,
  });
  expect(compareLearnerShadow(rows, { advanceThreshold: 0.95 }).models[0]).toMatchObject({
    count: 1, aboveThresholdCount: 0, failedAboveThreshold: 0, failureRateAboveThreshold: null,
  });
  expect(compareLearnerShadow([]).models[0]?.failureRateAboveThreshold).toBeNull();
  expect(() => compareLearnerShadow(rows, { advanceThreshold: 1.1 })).toThrow(/threshold/);
});

it("fails visibly on corrupt stored probabilities rather than producing a misleading score", () => {
  expect(() => compareLearnerShadow([{
    predictions: [{ modelId: "pfa", modelVersion: "1", calibrated: false, probability: Number.NaN, parameters: {} }],
    correct: true,
    familyKey: "family",
    predictedAt: "2026-10-19T00:00:00Z",
  }])).toThrow(/persisted/);
});

it("does not train BKT, PFA, Cold-Start KT, or FSRS-7 Bistable on AI-graded or assisted evidence", () => {
  const f = baseFeature();
  const input = {
    features: [f],
    courseId: f.courseId,
    requirementKey: f.requirementKey!,
    cutoff: "2026-10-21T08:00:00Z",
    excludedProblemIds: [],
  };
  const aiFeature: LearnerStateFeature = {
    ...f,
    observationId: "ai-result",
    eligibility: {
      ...f.eligibility,
      reasonCodes: [...f.eligibility.reasonCodes, "ai_graded_correct"],
    },
  };
  const hintedFeature: LearnerStateFeature = {
    ...f,
    observationId: "hinted-result",
    views: ["help"],
    eligibility: {
      ...f.eligibility,
      independentAttempt: "no",
      reasonCodes: ["declared_help"],
    },
  };
  const unknownFeature: LearnerStateFeature = {
    ...f,
    observationId: "unknown-result",
    eligibility: {
      ...f.eligibility,
      verifiedCorrect: "unknown",
    },
  };
  const staleVersionFeature: LearnerStateFeature = {
    ...f,
    observationId: "stale-version",
    eligibility: {
      ...f.eligibility,
      usableForCurrentVersion: "no",
    },
  };
  const result = predictLearnerShadow({
    ...input,
    features: [f, aiFeature, hintedFeature, unknownFeature, staleVersionFeature],
  });
  expect(result).toEqual(predictLearnerShadow(input));
  expect(result.evidenceObservationIds).toEqual([f.observationId]);
});

describe("64/128 cold-start tiered KT shadow", () => {
  it("transitions monotonically and smoothly across <64, 64..127, and >=128 with probabilities strictly in [0, 1]", () => {
    expect(classifyColdStartKtTier(0)).toBe("lt_64");
    expect(classifyColdStartKtTier(63)).toBe("lt_64");
    expect(classifyColdStartKtTier(64)).toBe("64_to_127");
    expect(classifyColdStartKtTier(127)).toBe("64_to_127");
    expect(classifyColdStartKtTier(128)).toBe("gte_128");
    expect(classifyColdStartKtTier(256)).toBe("gte_128");

    const weights = Array.from({ length: 180 }, (_, n) => coldStartShrinkageWeight(n));
    for (let n = 0; n + 1 < weights.length; n++) {
      expect(weights[n]!).toBeGreaterThanOrEqual(0);
      expect(weights[n]!).toBeLessThanOrEqual(1);
      if (n > 0) {
        expect(weights[n + 1]!).toBeGreaterThan(weights[n]!);
      }
    }
    // Smooth C1 boundary transitions without cliffs at n = 64 and n = 128.
    expect(Math.abs(weights[64]! - weights[63]!)).toBeLessThan(0.002);
    expect(Math.abs(weights[65]! - weights[64]!)).toBeLessThan(0.002);
    expect(Math.abs(weights[128]! - weights[127]!)).toBeLessThan(0.002);
    expect(Math.abs(weights[129]! - weights[128]!)).toBeLessThan(0.002);

    const successCurve = Array.from({ length: 165 }, (_, n) =>
      predictColdStartTieredKtShadow(Array.from({ length: n }, () => true)),
    );
    const failureCurve = Array.from({ length: 165 }, (_, n) =>
      predictColdStartTieredKtShadow(Array.from({ length: n }, () => false)),
    );

    for (let n = 0; n < successCurve.length; n++) {
      const pos = successCurve[n]!;
      const neg = failureCurve[n]!;
      expect(pos.calibrated).toBe(false);
      expect(pos.mode).toBe("shadow");
      expect(pos.writebackAllowed).toBe(false);
      expect(pos.probability).toBeGreaterThan(0);
      expect(pos.probability).toBeLessThan(1);
      expect(neg.probability).toBeGreaterThan(0);
      expect(neg.probability).toBeLessThan(1);
      if (n + 1 < successCurve.length) {
        expect(successCurve[n + 1]!.probability).toBeGreaterThan(pos.probability);
        expect(failureCurve[n + 1]!.probability).toBeLessThan(neg.probability);
      }
    }
    expect(Math.abs(successCurve[64]!.probability - successCurve[63]!.probability)).toBeLessThan(0.01);
    expect(Math.abs(successCurve[128]!.probability - successCurve[127]!.probability)).toBeLessThan(0.01);
    expect(Math.abs(failureCurve[64]!.probability - failureCurve[63]!.probability)).toBeLessThan(0.01);
    expect(Math.abs(failureCurve[128]!.probability - failureCurve[127]!.probability)).toBeLessThan(0.01);
  });
});

describe("FSRS-7 bistable memory shadow replay", () => {
  it("models coupled labile and consolidated traces where spaced retrieval outperforms massed cramming", () => {
    const t0 = Date.parse("2026-10-01T00:00:00Z");
    let crammed = createInitialFsrsBistableState();
    for (let i = 0; i < 4; i++) {
      crammed = stepFsrsBistableState(crammed, { atMs: t0 + i * 60_000, correct: true }).state;
    }

    let spaced = createInitialFsrsBistableState();
    const dayOffsets = [0, 1, 4, 11];
    for (const day of dayOffsets) {
      spaced = stepFsrsBistableState(spaced, { atMs: t0 + day * DAY_MS, correct: true }).state;
    }

    expect(spaced.consolidationPhase).toBeGreaterThan(crammed.consolidationPhase);
    expect(spaced.consolidatedStabilityDays).toBeGreaterThan(crammed.consolidatedStabilityDays);

    const crammedAfter14d = predictFsrsBistableRetrievability(crammed, crammed.lastReviewAtMs! + 14 * DAY_MS);
    const spacedAfter14d = predictFsrsBistableRetrievability(spaced, spaced.lastReviewAtMs! + 14 * DAY_MS);
    expect(spacedAfter14d.retrievability).toBeGreaterThan(crammedAfter14d.retrievability);
    expect(spacedAfter14d.retrievability).toBeGreaterThanOrEqual(0);
    expect(spacedAfter14d.retrievability).toBeLessThanOrEqual(1);
  });

  it("is strictly deterministic, causal, and immune to future observation mutations", () => {
    const baseEvents: FsrsBistableObservation[] = [
      { observationId: "e1", attemptedAt: "2026-10-01T10:00:00Z", correct: true, itemKey: "kc-1" },
      { observationId: "e2", attemptedAt: "2026-10-03T10:00:00Z", correct: false, itemKey: "kc-1" },
      { observationId: "e3", attemptedAt: "2026-10-06T10:00:00Z", correct: true, itemKey: "kc-1" },
      { observationId: "e4", attemptedAt: "2026-10-10T10:00:00Z", correct: true, itemKey: "kc-1" },
    ];
    const futureMutated: FsrsBistableObservation[] = [
      ...baseEvents.slice(0, 3),
      { observationId: "e4", attemptedAt: "2026-10-10T10:00:00Z", correct: false, itemKey: "kc-1" },
      { observationId: "e5-future", attemptedAt: "2026-10-15T10:00:00Z", correct: false, itemKey: "kc-1" },
      { observationId: "assisted-noise", attemptedAt: "2026-10-02T10:00:00Z", correct: true, itemKey: "kc-1", independent: false },
      { observationId: "ai-noise", attemptedAt: "2026-10-04T10:00:00Z", correct: false, itemKey: "kc-1", aiGraded: true },
    ];

    const prefixCutoff = "2026-10-08T00:00:00Z";
    const originalPrefix = replayFsrsBistableShadow({ events: baseEvents, cutoff: prefixCutoff });
    const mutatedPrefix = replayFsrsBistableShadow({ events: [...futureMutated].reverse(), cutoff: prefixCutoff });
    expect(mutatedPrefix.steps).toEqual(originalPrefix.steps);
    expect(mutatedPrefix.forecast).toEqual(originalPrefix.forecast);
    expect(mutatedPrefix.metrics).toEqual(originalPrefix.metrics);

    // Even when replaying past 2026-10-10, steps e1..e3 before e4 must remain identical.
    const fullOriginal = replayFsrsBistableShadow({ events: baseEvents, cutoff: "2026-10-20T00:00:00Z" });
    const fullMutated = replayFsrsBistableShadow({ events: futureMutated, cutoff: "2026-10-20T00:00:00Z" });
    expect(fullMutated.steps.slice(0, 3)).toEqual(fullOriginal.steps.slice(0, 3));
    expect(fullOriginal.metrics.brier).not.toBeNull();
    expect(fullOriginal.metrics.logLoss).not.toBeNull();
    expect(fullOriginal.metrics.ece).not.toBeNull();
    expect(fullOriginal.metrics.calibrationBuckets).toHaveLength(10);

    // Integrates cleanly with ShadowV2 holdout evaluation.
    const v2Row: ShadowV2Row = {
      observationId: "v2-1",
      familyKey: "other-family",
      attemptedAt: "2026-10-05T00:00:00Z",
      correct: true,
      predictions: {
        "classical-bkt": 0.6,
        pfa: 0.55,
        "smoothed-frequency": 0.65,
        "ts-fsrs": 0.7,
        "hsrs-fire-dcm-v1": 0.82,
        "no-fire": 0.78,
        "no-dcm": 0.75,
        "fsrs-7-bistable": fullOriginal.forecast.retrievability,
        "cold-start-kt-64-128": 0.72,
      },
    };
    const v2Receipt = evaluateShadowV2Holdout({
      cutoff: "2026-10-10T00:00:00Z",
      targetFamilyKeys: ["target-family"],
      propagatedFamilyKeys: [],
      rows: [v2Row],
    });
    expect(v2Receipt.bistableShadow).toMatchObject({
      modelId: "fsrs-7-bistable",
      calibrated: false,
      mode: "shadow",
      writebackAllowed: false,
      count: 1,
    });
  });

  it("excludes late-recorded observations and simultaneous attempts from step-by-step pre-attempt predictions", () => {
    const cutoff = "2026-10-10T00:00:00Z";
    const oct2Target: FsrsBistableObservation = {
      observationId: "oct2-target",
      attemptedAt: "2026-10-02T10:00:00Z",
      recordedAt: "2026-10-02T10:01:00Z",
      correct: true,
      itemKey: "kc-1",
    };
    const oct4Followup: FsrsBistableObservation = {
      observationId: "oct4-followup",
      attemptedAt: "2026-10-04T10:00:00Z",
      recordedAt: "2026-10-04T10:01:00Z",
      correct: true,
      itemKey: "kc-1",
    };

    const withoutOct1 = replayFsrsBistableShadow({
      events: [oct2Target, oct4Followup],
      cutoff,
    });
    const withLateRecordedOct1True = replayFsrsBistableShadow({
      events: [
        {
          observationId: "oct1-late-recorded",
          attemptedAt: "2026-10-01T10:00:00Z",
          recordedAt: "2026-10-03T09:00:00Z",
          correct: true,
          itemKey: "kc-1",
        },
        oct2Target,
        oct4Followup,
      ],
      cutoff,
    });
    const withLateRecordedOct1False = replayFsrsBistableShadow({
      events: [
        {
          observationId: "oct1-late-recorded",
          attemptedAt: "2026-10-01T10:00:00Z",
          recordedAt: "2026-10-03T09:00:00Z",
          correct: false,
          itemKey: "kc-1",
        },
        {
          observationId: "oct1-recorded-at-exact-target-ms",
          attemptedAt: "2026-10-01T12:00:00Z",
          recordedAt: "2026-10-02T10:00:00Z",
          correct: false,
          itemKey: "kc-1",
        },
        oct2Target,
        oct4Followup,
      ],
      cutoff,
    });

    const baselineOct2Step = withoutOct1.steps.find(step => step.observationId === "oct2-target")!;
    const lateTrueOct2Step = withLateRecordedOct1True.steps.find(step => step.observationId === "oct2-target")!;
    const lateFalseOct2Step = withLateRecordedOct1False.steps.find(step => step.observationId === "oct2-target")!;
    expect(lateTrueOct2Step).toEqual(baselineOct2Step);
    expect(lateFalseOct2Step).toEqual(baselineOct2Step);

    // By Oct 4, the Oct 1 attempt (recorded Oct 3) IS causally available and informs Oct 4 prediction.
    const baselineOct4Step = withoutOct1.steps.find(step => step.observationId === "oct4-followup")!;
    const lateTrueOct4Step = withLateRecordedOct1True.steps.find(step => step.observationId === "oct4-followup")!;
    expect(lateTrueOct4Step.predictedRetrievability).not.toBe(baselineOct4Step.predictedRetrievability);

    // Simultaneous attempts at the exact same timestamp must never contaminate each other.
    const priorAnchor: FsrsBistableObservation = {
      observationId: "oct1-anchor",
      attemptedAt: "2026-10-01T08:00:00.000Z",
      recordedAt: "2026-10-01T08:00:30.000Z",
      correct: true,
      itemKey: "kc-1",
    };
    const sameTs = "2026-10-02T15:00:00.000Z";
    const soloTarget = replayFsrsBistableShadow({
      events: [
        priorAnchor,
        { observationId: "concurrent-b", attemptedAt: sameTs, recordedAt: sameTs, correct: true, itemKey: "kc-1" },
      ],
      cutoff,
    });
    const withEarlierIdPeerTrue = replayFsrsBistableShadow({
      events: [
        priorAnchor,
        { observationId: "concurrent-a", attemptedAt: sameTs, recordedAt: sameTs, correct: true, itemKey: "kc-1" },
        { observationId: "concurrent-b", attemptedAt: sameTs, recordedAt: sameTs, correct: true, itemKey: "kc-1" },
      ],
      cutoff,
    });
    const withEarlierIdPeerFalse = replayFsrsBistableShadow({
      events: [
        priorAnchor,
        { observationId: "concurrent-a", attemptedAt: sameTs, recordedAt: sameTs, correct: false, itemKey: "kc-1" },
        { observationId: "concurrent-b", attemptedAt: sameTs, recordedAt: sameTs, correct: true, itemKey: "kc-1" },
      ],
      cutoff,
    });

    const soloStepB = soloTarget.steps.find(step => step.observationId === "concurrent-b")!;
    const peerTrueStepA = withEarlierIdPeerTrue.steps.find(step => step.observationId === "concurrent-a")!;
    const peerTrueStepB = withEarlierIdPeerTrue.steps.find(step => step.observationId === "concurrent-b")!;
    const peerFalseStepB = withEarlierIdPeerFalse.steps.find(step => step.observationId === "concurrent-b")!;

    expect(peerTrueStepA.predictedRetrievability).toBe(soloStepB.predictedRetrievability);
    expect(peerTrueStepB).toEqual(soloStepB);
    expect(peerFalseStepB).toEqual(soloStepB);
  });
});

describe("Student × Time dual holdout evaluator", () => {
  const makeObs = (
    id: string,
    learnerId: string,
    day: number,
    correct: boolean,
    overrides: Partial<DualHoldoutObservation> = {},
  ): DualHoldoutObservation => ({
    observationId: id,
    learnerId,
    courseId: "course-1",
    requirementKey: "skill-1",
    attemptedAt: `2026-10-${String(day).padStart(2, "0")}T12:00:00Z`,
    recordedAt: `2026-10-${String(day).padStart(2, "0")}T12:01:00Z`,
    problemId: `prob-${id}`,
    familyKey: `fam-${id}`,
    eligibility: {
      independentAttempt: "yes",
      usableForCurrentVersion: "yes",
      verifiedCorrect: correct ? "yes" : "no",
      reasonCodes: [correct ? "deterministic_correct" : "deterministic_incorrect"],
    },
    views: ["independent"],
    ...overrides,
  });

  it("guarantees zero temporal leakage, zero unseen-student prior leakage, zero same-family leakage, and assisted exclusion", () => {
    const cutoff = "2026-10-10T00:00:00Z";
    const baseDataset: DualHoldoutObservation[] = [
      makeObs("s1-pre-1", "seen-1", 2, true),
      makeObs("s1-pre-2", "seen-1", 4, true),
      makeObs("s2-pre-1", "seen-2", 3, true),
      makeObs("s1-post-1", "seen-1", 12, true),
      makeObs("u1-pre-1", "unseen-1", 5, false),
      makeObs("u1-post-1", "unseen-1", 14, true),
    ];

    const baseline = evaluateStudentTimeDualHoldout({
      observations: baseDataset,
      cutoff,
      holdoutLearnerIds: ["unseen-1"],
    });

    expect(baseline).toMatchObject({
      mode: "shadow",
      calibrated: false,
      writebackAllowed: false,
      splitPolicy: "student_x_time_v1",
      seenLearnerIds: ["seen-1", "seen-2"],
      holdoutLearnerIds: ["unseen-1"],
      trainPreCutoffCount: 3,
      excludedIneligibleCount: 0,
    });
    expect(baseline.cells.seenLearnerPostCutoff.count).toBe(1);
    expect(baseline.cells.unseenLearnerPreCutoff.count).toBe(1);
    expect(baseline.cells.unseenLearnerPostCutoff.count).toBe(1);

    // 1. Mutating unseen learner pre-cutoff & post-cutoff data must NEVER change cohortPriorCorrectRate or seen-learner forecasts.
    const unseenFlipped = evaluateStudentTimeDualHoldout({
      observations: [
        ...baseDataset.filter(row => row.learnerId !== "unseen-1"),
        makeObs("u1-pre-1", "unseen-1", 5, true),
        makeObs("u1-pre-extra", "unseen-1", 6, true),
        makeObs("u1-post-1", "unseen-1", 14, false),
      ],
      cutoff,
      holdoutLearnerIds: ["unseen-1"],
    });
    expect(unseenFlipped.cohortPriorCorrectRate).toBe(baseline.cohortPriorCorrectRate);
    expect(unseenFlipped.cells.seenLearnerPostCutoff).toEqual(baseline.cells.seenLearnerPostCutoff);

    // 2. Adding extra post-cutoff future observations must NEVER alter pre-cutoff cohort prior, unseen pre-cutoff, or existing post-cutoff forecasts.
    const withFutureLeakAttempt = evaluateStudentTimeDualHoldout({
      observations: [
        ...baseDataset,
        makeObs("s1-future-extra", "seen-1", 11, false),
        makeObs("u1-future-extra", "unseen-1", 11, false),
      ],
      cutoff,
      holdoutLearnerIds: ["unseen-1"],
    });
    expect(withFutureLeakAttempt.cohortPriorCorrectRate).toBe(baseline.cohortPriorCorrectRate);
    expect(withFutureLeakAttempt.cells.unseenLearnerPreCutoff).toEqual(baseline.cells.unseenLearnerPreCutoff);

    // 3. Same-family / same-problem prior exposure and assisted/AI observations are strictly excluded from history.
    const withAssistedAndSameFamily = evaluateStudentTimeDualHoldout({
      observations: [
        ...baseDataset,
        makeObs("same-fam-pre", "unseen-1", 6, true, { familyKey: "fam-u1-post-1" }),
        makeObs("same-prob-pre", "unseen-1", 7, true, { problemId: "prob-u1-post-1" }),
        makeObs("assisted-pre", "unseen-1", 8, true, {
          views: ["help"],
          eligibility: {
            independentAttempt: "no",
            usableForCurrentVersion: "yes",
            verifiedCorrect: "yes",
            reasonCodes: ["declared_help"],
          },
        }),
        makeObs("ai-graded-pre", "seen-1", 1, false, {
          eligibility: {
            independentAttempt: "yes",
            usableForCurrentVersion: "yes",
            verifiedCorrect: "no",
            reasonCodes: ["ai_graded_incorrect"],
          },
        }),
      ],
      cutoff,
      holdoutLearnerIds: ["unseen-1"],
    });
    expect(withAssistedAndSameFamily.excludedIneligibleCount).toBe(2);
    expect(withAssistedAndSameFamily.cohortPriorCorrectRate).toBe(baseline.cohortPriorCorrectRate);
    expect(withAssistedAndSameFamily.cells.unseenLearnerPostCutoff).toEqual(baseline.cells.unseenLearnerPostCutoff);
  });

  it("truncates seen-learner cohort prior per target timestamp and excludes same-family and same-problem prior leakage", () => {
    const cutoff = "2026-10-10T00:00:00Z";
    const targetPre = makeObs("target-oct5", "unseen-1", 5, true, {
      familyKey: "fam-shared",
      problemId: "prob-shared",
    });
    const targetPost = makeObs("target-oct12", "unseen-1", 12, true, {
      familyKey: "fam-post-shared",
      problemId: "prob-post-shared",
    });

    const buildDataset = (options: {
      seenOct2DistinctCorrect: boolean;
      seenOct7AfterTargetCorrect: boolean;
      seenOct5SimultaneousCorrect: boolean;
      seenOct3LateRecordedCorrect: boolean;
      seenOct3SameFamilyCorrect: boolean;
      seenOct3SameProblemCorrect: boolean;
      seenOct4PostSameFamilyCorrect: boolean;
    }): DualHoldoutObservation[] => [
      makeObs("seen-oct2-distinct", "seen-1", 2, options.seenOct2DistinctCorrect, {
        familyKey: "fam-other-1",
        problemId: "prob-other-1",
      }),
      // Seen learner attempt on Oct 7 (< global cutoff Oct 10, but AFTER target-oct5): must have 0 effect on target-oct5.
      makeObs("seen-oct7-after-target", "seen-1", 7, options.seenOct7AfterTargetCorrect, {
        familyKey: "fam-other-2",
        problemId: "prob-other-2",
      }),
      // Seen learner attempt at exact same timestamp as target-oct5: must have 0 effect on target-oct5.
      makeObs("seen-oct5-simultaneous", "seen-2", 5, options.seenOct5SimultaneousCorrect, {
        attemptedAt: targetPre.attemptedAt,
        recordedAt: targetPre.attemptedAt,
        familyKey: "fam-other-3",
        problemId: "prob-other-3",
      }),
      // Seen learner attempt on Oct 3, but recorded Oct 6 (>= target-oct5 attemptedAt): must have 0 effect on target-oct5.
      makeObs("seen-oct3-late-rec", "seen-2", 3, options.seenOct3LateRecordedCorrect, {
        recordedAt: "2026-10-06T08:00:00Z",
        familyKey: "fam-other-4",
        problemId: "prob-other-4",
      }),
      // Seen learner attempts strictly before target-oct5 sharing familyKey or problemId: must have 0 effect on target-oct5.
      makeObs("seen-oct3-same-family", "seen-1", 3, options.seenOct3SameFamilyCorrect, {
        familyKey: "fam-shared",
        problemId: "prob-distinct-a",
      }),
      makeObs("seen-oct4-same-problem", "seen-2", 4, options.seenOct3SameProblemCorrect, {
        familyKey: "fam-distinct-b",
        problemId: "prob-shared",
      }),
      // Seen learner pre-cutoff attempt sharing familyKey with post-cutoff target: must have 0 effect on target-oct12.
      makeObs("seen-oct4-post-same-family", "seen-1", 4, options.seenOct4PostSameFamilyCorrect, {
        familyKey: "fam-post-shared",
        problemId: "prob-distinct-c",
      }),
      targetPre,
      targetPost,
    ];

    const reference = evaluateStudentTimeDualHoldout({
      observations: buildDataset({
        seenOct2DistinctCorrect: true,
        seenOct7AfterTargetCorrect: true,
        seenOct5SimultaneousCorrect: true,
        seenOct3LateRecordedCorrect: true,
        seenOct3SameFamilyCorrect: true,
        seenOct3SameProblemCorrect: true,
        seenOct4PostSameFamilyCorrect: true,
      }),
      cutoff,
      holdoutLearnerIds: ["unseen-1"],
    });

    const flippedFutureAndSameFamily = evaluateStudentTimeDualHoldout({
      observations: buildDataset({
        seenOct2DistinctCorrect: true,
        seenOct7AfterTargetCorrect: false,
        seenOct5SimultaneousCorrect: false,
        seenOct3LateRecordedCorrect: false,
        seenOct3SameFamilyCorrect: false,
        seenOct3SameProblemCorrect: false,
        seenOct4PostSameFamilyCorrect: true,
      }),
      cutoff,
      holdoutLearnerIds: ["unseen-1"],
    });

    // Zero probability impact on target-oct5 across all models (count === 1 so Brier & LogLoss uniquely pin probability).
    expect(flippedFutureAndSameFamily.cells.unseenLearnerPreCutoff).toEqual(reference.cells.unseenLearnerPreCutoff);

    // Flipping only post-target same-family seen observation also has zero impact on post-cutoff target when other prior is fixed.
    const onlyPostSameFamilyFlipped = evaluateStudentTimeDualHoldout({
      observations: buildDataset({
        seenOct2DistinctCorrect: true,
        seenOct7AfterTargetCorrect: true,
        seenOct5SimultaneousCorrect: true,
        seenOct3LateRecordedCorrect: true,
        seenOct3SameFamilyCorrect: true,
        seenOct3SameProblemCorrect: true,
        seenOct4PostSameFamilyCorrect: false,
      }),
      cutoff,
      holdoutLearnerIds: ["unseen-1"],
    });
    expect(onlyPostSameFamilyFlipped.cells.unseenLearnerPostCutoff).toEqual(reference.cells.unseenLearnerPostCutoff);

    // Positive control: flipping genuinely causal, distinct-family seen observation before target-oct5 DOES change prior-driven predictions.
    const flippedValidCausalPrior = evaluateStudentTimeDualHoldout({
      observations: buildDataset({
        seenOct2DistinctCorrect: false,
        seenOct7AfterTargetCorrect: true,
        seenOct5SimultaneousCorrect: true,
        seenOct3LateRecordedCorrect: true,
        seenOct3SameFamilyCorrect: true,
        seenOct3SameProblemCorrect: true,
        seenOct4PostSameFamilyCorrect: true,
      }),
      cutoff,
      holdoutLearnerIds: ["unseen-1"],
    });
    const refKt = reference.cells.unseenLearnerPreCutoff.models.find(m => m.modelId === "cold-start-kt-64-128")!;
    const altKt = flippedValidCausalPrior.cells.unseenLearnerPreCutoff.models.find(m => m.modelId === "cold-start-kt-64-128")!;
    const refFsrs = reference.cells.unseenLearnerPreCutoff.models.find(m => m.modelId === "fsrs-7-bistable")!;
    const altFsrs = flippedValidCausalPrior.cells.unseenLearnerPreCutoff.models.find(m => m.modelId === "fsrs-7-bistable")!;
    expect(altKt.brier).not.toBe(refKt.brier);
    expect(altFsrs.brier).not.toBe(refFsrs.brier);
  });

  it("maps real problemId and familyKey from DB observation identities and excludes prior same-problem or same-family records even when shadow receipts are missing", () => {
    const f = baseFeature();
    const makeFeature = (
      observationId: string,
      day: number,
      correct: boolean,
      attemptId: string | null = null,
    ): LearnerStateFeature => ({
      ...f,
      observationId,
      attemptId,
      courseId: "course-1",
      requirementKey: "skill-1",
      attemptedAt: `2026-10-${String(day).padStart(2, "0")}T12:00:00Z`,
      recordedAt: `2026-10-${String(day).padStart(2, "0")}T12:01:00Z`,
      outcome: correct ? "correct" : "incorrect",
      eligibility: {
        ...f.eligibility,
        independentAttempt: "yes",
        usableForCurrentVersion: "yes",
        verifiedCorrect: correct ? "yes" : "no",
        reasonCodes: [correct ? "deterministic_correct" : "deterministic_incorrect"],
      },
      views: ["independent"],
    });

    const cutoff = "2026-10-10T00:00:00Z";
    const distinctPriorTrue = makeFeature("prior-distinct", 2, true, "att-distinct");
    const targetSameProblem = makeFeature("target-same-prob", 12, true, "att-target-prob");

    const baselineAssembled = assembleDualHoldoutObservations({
      learnerId: "learner-1",
      features: [distinctPriorTrue, targetSameProblem],
      observationIdentities: [
        { observationId: "prior-distinct", attemptId: "att-distinct", problemId: "prob-distinct", familyKey: "fam-distinct" },
        { observationId: "target-same-prob", attemptId: "att-target-prob", problemId: "prob-shared", familyKey: "fam-shared" },
      ],
      // Only the post-cutoff target has a shadow receipt; prior observations have none.
      shadowReceipts: [
        { observationId: "target-same-prob", attemptId: "att-target-prob", problemId: "prob-shared", familyKey: "fam-shared" },
      ],
    });
    expect(baselineAssembled).toMatchObject([
      { observationId: "prior-distinct", problemId: "prob-distinct", familyKey: "fam-distinct" },
      { observationId: "target-same-prob", problemId: "prob-shared", familyKey: "fam-shared" },
    ]);

    const baselineHoldout = evaluateStudentTimeDualHoldout({
      observations: baselineAssembled,
      cutoff,
      holdoutLearnerIds: [],
    });

    // Inject prior same-problem (no familyKey, no shadow receipt), prior same-family (no shadow receipt),
    // and a revised observation whose stripped DB familyKey falls back to its attempt's shadow receipt.
    const withMissingReceiptSameProblemAndFamily = (priorCorrect: boolean) =>
      assembleDualHoldoutObservations({
        learnerId: "learner-1",
        features: [
          distinctPriorTrue,
          makeFeature("prior-same-prob-no-receipt", 3, priorCorrect, null),
          makeFeature("prior-same-fam-no-receipt", 4, priorCorrect, null),
          makeFeature("prior-revised-receipt-fallback", 5, priorCorrect, "att-fallback"),
          targetSameProblem,
        ],
        observationIdentities: [
          { observationId: "prior-distinct", attemptId: "att-distinct", problemId: "prob-distinct", familyKey: "fam-distinct" },
          { observationId: "prior-same-prob-no-receipt", problemId: "prob-shared", familyKey: null },
          { observationId: "prior-same-fam-no-receipt", problemId: "prob-other", familyKey: "fam-shared" },
          { observationId: "prior-revised-receipt-fallback", attemptId: "att-fallback", problemId: "prob-fallback", familyKey: null },
          { observationId: "target-same-prob", attemptId: "att-target-prob", problemId: "prob-shared", familyKey: "fam-shared" },
        ],
        shadowReceipts: [
          { observationId: "root-before-revision", attemptId: "att-fallback", familyKey: "fam-shared" },
          { observationId: "target-same-prob", attemptId: "att-target-prob", problemId: "prob-shared", familyKey: "fam-shared" },
        ],
      });

    const assembledTrue = withMissingReceiptSameProblemAndFamily(true);
    expect(assembledTrue.find(row => row.observationId === "prior-same-prob-no-receipt")).toMatchObject({
      problemId: "prob-shared",
      familyKey: null,
    });
    expect(assembledTrue.find(row => row.observationId === "prior-same-fam-no-receipt")).toMatchObject({
      problemId: "prob-other",
      familyKey: "fam-shared",
    });
    expect(assembledTrue.find(row => row.observationId === "prior-revised-receipt-fallback")).toMatchObject({
      problemId: "prob-fallback",
      familyKey: "fam-shared",
    });

    const holdoutWithSameTrue = evaluateStudentTimeDualHoldout({
      observations: assembledTrue,
      cutoff,
      holdoutLearnerIds: [],
    });
    const holdoutWithSameFalse = evaluateStudentTimeDualHoldout({
      observations: withMissingReceiptSameProblemAndFamily(false),
      cutoff,
      holdoutLearnerIds: [],
    });

    // Neither KT nor FSRS-7 bistable priors/trajectories are polluted by missing-receipt same-problem/same-family attempts.
    expect(holdoutWithSameTrue.cells.seenLearnerPostCutoff).toEqual(baselineHoldout.cells.seenLearnerPostCutoff);
    expect(holdoutWithSameFalse.cells.seenLearnerPostCutoff).toEqual(baselineHoldout.cells.seenLearnerPostCutoff);

    // Positive control: flipping the distinct prior observation DOES change KT and FSRS-7 bistable predictions.
    const holdoutDistinctFlipped = evaluateStudentTimeDualHoldout({
      observations: assembleDualHoldoutObservations({
        learnerId: "learner-1",
        features: [makeFeature("prior-distinct", 2, false, "att-distinct"), targetSameProblem],
        observationIdentities: [
          { observationId: "prior-distinct", attemptId: "att-distinct", problemId: "prob-distinct", familyKey: "fam-distinct" },
          { observationId: "target-same-prob", attemptId: "att-target-prob", problemId: "prob-shared", familyKey: "fam-shared" },
        ],
        shadowReceipts: [],
      }),
      cutoff,
      holdoutLearnerIds: [],
    });
    const baseKt = baselineHoldout.cells.seenLearnerPostCutoff.models.find(m => m.modelId === "cold-start-kt-64-128")!;
    const altKt = holdoutDistinctFlipped.cells.seenLearnerPostCutoff.models.find(m => m.modelId === "cold-start-kt-64-128")!;
    const baseFsrs = baselineHoldout.cells.seenLearnerPostCutoff.models.find(m => m.modelId === "fsrs-7-bistable")!;
    const altFsrs = holdoutDistinctFlipped.cells.seenLearnerPostCutoff.models.find(m => m.modelId === "fsrs-7-bistable")!;
    expect(altKt.brier).not.toBe(baseKt.brier);
    expect(altFsrs.brier).not.toBe(baseFsrs.brier);
  });
});
