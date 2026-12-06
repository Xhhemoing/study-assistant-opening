import { describe, expect, it } from "vitest";
import {
  DAY_MS,
  createSkillBelief,
  effectiveRetrievability,
  retrievability,
  type SkillBeliefV1,
} from "./belief";
import {
  applyEvidenceChannel,
  deriveSessionScaffoldingAbility,
  prerequisiteInspectionWeights,
  propagateFireCredit,
} from "./fire-credit";
import {
  conditionalSuccessProbability,
  logSumExp,
  posteriorMisconceptionMass,
  updateBeliefWithEvidence,
  type EvidenceObservation,
  type SkillItemModel,
} from "./gauss-hermite";
import {
  calibrateItemRevision,
  type CalibrationAttempt,
  type ParameterSnapshotV1,
} from "./calibration";
import {
  explorationWeight,
  mutualInformation,
  planFiniteHorizon,
} from "./bellman-scheduler";
import {
  evaluateShadowV2Holdout,
  type ShadowV2Input,
  type ShadowV2Row,
} from "./shadow-v2";
import {
  createInitialFsrsBistableState,
  stepFsrsBistableState,
} from "./fsrs-bistable-shadow";
import {
  initialMemory,
  refillPerDay,
  repairWeek,
  review,
  stockCap,
} from "./rolling-memory-and-week-repair";
import {
  buildMultiSkillBeliefTrajectories,
  buildSkillBeliefTrajectory,
} from "../opening/adaptive/metacognitive-epistemic-bridge";
import type { LearnerStateFeature } from "../opening/learner-state";
import type { SnapshotObservation } from "../opening/adaptive/snapshot-sources";

const baseBelief = (overrides: Partial<SkillBeliefV1> = {}): SkillBeliefV1 => createSkillBelief({
  workspaceId: "w",
  learnerId: "l",
  courseId: "c",
  confirmedSkillVersion: 1,
  lastDirectRecallAtMs: 0,
  ...overrides,
});

describe("hsrs-fire-dcm-v1 belief curve", () => {
  it("hits 0.9 at one stability interval and keeps implicit credit separate", () => {
    const belief = baseBelief({ logStability: Math.log(10), implicitLogCredit: Math.log(1.2) });
    expect(retrievability(belief, 10 * DAY_MS)).toBeCloseTo(0.9, 12);
    expect(effectiveRetrievability(belief, 10 * DAY_MS)).toBeGreaterThan(retrievability({ ...belief, implicitLogCredit: 0 }, 10 * DAY_MS));
  });

  it("uses the family prior before the first direct recall and normalizes sparse mass", () => {
    const belief = createSkillBelief({
      workspaceId: "w", learnerId: "l", courseId: "c", confirmedSkillVersion: "v1",
      lastDirectRecallAtMs: null, misconceptionMass: [["z", 0.1], ["a", 0.2]], otherMass: 0.8,
    });
    expect(retrievability(belief, Date.now())).toBeCloseTo(0.5, 12);
    expect(belief.misconceptionMass.map(([id]) => id)).toEqual(["a", "z"]);
    expect(belief.otherMass + belief.misconceptionMass.reduce((s, [, m]) => s + m, 0)).toBeCloseTo(1, 12);
  });
});

describe("bounded belief inputs", () => {
  it("keeps retrievability finite at extreme stability and invalid times", () => {
    const belief = { ...baseBelief(), logStability: -1000, implicitLogCredit: Infinity };
    expect(retrievability(belief, 0)).toBe(1);
    expect(retrievability(belief, DAY_MS)).toBe(retrievability({ ...belief, logStability: -6 }, DAY_MS));
    expect(effectiveRetrievability(belief, DAY_MS)).toBe(retrievability(belief, DAY_MS));
    expect(effectiveRetrievability({ ...belief, implicitLogCredit: 1000 }, DAY_MS))
      .toBe(effectiveRetrievability({ ...belief, implicitLogCredit: Math.log(1.2) }, DAY_MS));
    expect(retrievability({ ...belief, logStability: 1000 }, DAY_MS))
      .toBe(retrievability({ ...belief, logStability: 8 }, DAY_MS));
    expect(retrievability({ ...belief, logStability: NaN }, NaN)).toBe(0.5);
    expect(retrievability({ ...belief, logStability: NaN }, DAY_MS))
      .toBe(retrievability({ ...belief, logStability: Math.log(10) }, DAY_MS));
    expect(retrievability({ ...belief, lastDirectRecallAtMs: NaN }, DAY_MS, { familyPrior: NaN })).toBe(0.5);
    expect(retrievability({ ...belief, lastDirectRecallAtMs: null }, DAY_MS, { familyPrior: 0 })).toBe(1e-6);
    expect(retrievability({ ...belief, lastDirectRecallAtMs: null }, DAY_MS, { familyPrior: 1 })).toBe(1 - 1e-6);
  });

  it("preserves zero other mass when misconception mass is positive", () => {
    const misconceptionMass = [["a", 2], ["b", 3]] as const;
    for (const otherMass of [0, undefined]) {
      const belief = baseBelief({ misconceptionMass, otherMass });
      expect(belief.otherMass).toBe(0);
      expect(belief.misconceptionMass).toEqual([["a", 0.4], ["b", 0.6]]);
    }
    expect(baseBelief({ otherMass: 0 }).otherMass).toBe(1);
  });
});

describe("HSRS-IRT-DCM evidence update", () => {
  const item: SkillItemModel = { itemId: "i", a: 1, b: 0, g: 0.2, l: 0.05, misconceptions: [{ id: "sign", delta: 1 }] };

  it("evaluates log-space likelihoods without underflow", () => {
    expect(logSumExp([-1000, -1001])).toBeCloseTo(-999.6867383124818, 10);
  });

  it("updates ability and misconception posterior with three-point quadrature", () => {
    const result = updateBeliefWithEvidence({
      belief: baseBelief({ misconceptionMass: [["sign", 0.05]], otherMass: 0.95 }),
      item,
      observation: { outcome: false, channel: "distractor", misconceptionId: "sign", powerWeight: 1 },
      atMs: DAY_MS,
    });
    expect(result.belief.misconceptionMass.find(([id]) => id === "sign")?.[1]).toBeGreaterThan(0.25);
    expect(result.belief.abilityVariance).toBeGreaterThanOrEqual(0.02);
  });

  it("matches the curated distractor 5% prior and likelihood-ratio-8 diagnostic", () => {
    expect(posteriorMisconceptionMass({ priorMass: 0.05, likelihoodRatio: 8 })).toBeCloseTo(0.296296, 5);
  });

  it("does not refresh direct recall for a non-fresh family or an unlocalized wrong answer", () => {
    const before = baseBelief({ lastDirectRecallAtMs: 0, logStability: Math.log(3) });
    const repeated = updateBeliefWithEvidence({ belief: before, item, observation: { outcome: true, channel: "unassisted", isFreshFamily: false }, atMs: DAY_MS });
    expect(repeated.belief.lastDirectRecallAtMs).toBe(before.lastDirectRecallAtMs);
    expect(prerequisiteInspectionWeights({ localizedFailures: [] })).toEqual([]);
  });

  it("preserves priors and recall history for zero-mass free-response retrieval", () => {
    const belief = baseBelief({ lastDirectRecallAtMs: 123, logStability: Math.log(3), implicitLogCredit: 0.1,
      misconceptionMass: [["sign", 0.2]], otherMass: 0.8 });
    const result = updateBeliefWithEvidence({ belief, item: { ...item, g: 0, l: 0, responseKind: "free" },
      observation: { outcome: true, isFreshFamily: true, retrievalProbability: 0 }, atMs: DAY_MS });
    expect(result.belief.lastDirectRecallAtMs).toBe(123);
    expect(result.belief.logStability).toBe(belief.logStability);
    expect(result.belief.implicitLogCredit).toBe(belief.implicitLogCredit);
    expect(result.retrievedProbability).toBe(0);
    expect(result.posteriorMass).toEqual([["__none__", 0.8], ["sign", 0.2]]);
    expect(result.prerequisiteInspectionWeights).toEqual([]);
  });

  it("records a lapse without shifting priors for a zero-mass unretrieved failure", () => {
    const belief = baseBelief({ logStability: Math.log(3), implicitLogCredit: 0.1,
      misconceptionMass: [["sign", 0.2]], otherMass: 0.8 });
    const result = updateBeliefWithEvidence({ belief, item: { ...item, unretrievedGuess: 1 },
      observation: { outcome: false, retrievalProbability: 0 }, atMs: DAY_MS });
    expect(result.belief.logStability).toBeCloseTo(belief.logStability - 0.25, 12);
    expect(result.belief.lastDirectRecallAtMs).toBe(belief.lastDirectRecallAtMs);
    expect(result.belief.implicitLogCredit).toBe(0);
    expect(result.retrievedProbability).toBe(0);
    expect(result.posteriorMass).toEqual([["__none__", 0.8], ["sign", 0.2]]);
  });

  it("gives channel two no persistent credit and caps session scaffolding across retries", () => {
    const before = baseBelief({ logStability: Math.log(3), implicitLogCredit: 0 });
    const after = applyEvidenceChannel({ belief: before, channel: "hinted", atMs: DAY_MS, item, outcome: true });
    expect(after.belief).toEqual(before);
    const first = deriveSessionScaffoldingAbility({ belief: before, item, atMs: DAY_MS, retryIndex: 0 });
    const third = deriveSessionScaffoldingAbility({ belief: before, item, atMs: DAY_MS, retryIndex: 2 });
    expect(third).toBeGreaterThanOrEqual(first);
    expect(third - before.abilityMean).toBeLessThanOrEqual(0.5);
  });
});

describe("power-weighted evidence", () => {
  const item: SkillItemModel = { itemId: "joint", a: 1, b: 0, g: 0, l: 0, misconceptions: [{ id: "target", delta: 1 }] };
  const belief = baseBelief({ lastDirectRecallAtMs: null, implicitLogCredit: 0.1, misconceptionMass: [["target", 0.2]], otherMass: 0.8 });

  it.each([
    { outcome: false, channel: "hinted", misconceptionId: "target" },
    { outcome: false, channel: "assisted" },
    { outcome: true, channel: "multi-draft", isFreshFamily: true },
    { outcome: false, channel: "distractor", misconceptionId: "target", hintsOrExposures: true },
    { outcome: false, channel: "step-failure", misconceptionId: "target", powerWeight: 0 },
    { outcome: true, channel: "unassisted", isFreshFamily: true, powerWeight: -1 },
  ] satisfies Array<EvidenceObservation & { channel: NonNullable<EvidenceObservation["channel"]> }>)(
    "preserves the complete prior for $channel at zero evidence weight",
    observation => {
      const result = updateBeliefWithEvidence({ belief, item, observation, atMs: DAY_MS });
      expect(result.belief).toBe(belief);
      expect(result.posteriorMass).toEqual([["__none__", 0.8], ["target", 0.2]]);
      expect(result.retrievedProbability).toBe(0.5);
      const applied = applyEvidenceChannel({ belief, item, atMs: DAY_MS, ...observation });
      expect(applied.belief).toBe(belief);
      expect(applied.posteriorMass).toEqual(result.posteriorMass);
    },
  );

  it.each([
    { channel: "distractor", omega: 1, mass: 0.6985014502836692, mean: -0.134218107125985, variance: 0.9500699570808507, rho: 0.4573026105106047 },
    { channel: "distractor", omega: 0.5, mass: 0.4324436232953933, mean: -0.0737828788727207, variance: 0.9790183418025802, rho: 0.428738156825037 },
    { channel: "step-failure", omega: 1, mass: 0.6985014502836692, mean: -0.134218107125985, variance: 0.9500699570808507, rho: 0.4573026105106047 },
  ] as const)("marginalizes the joint $channel posterior at weight $omega", ({ channel, omega, mass, mean, variance, rho }) => {
    // Independently evaluated joint masses with prior retrieval 1/2, guess-failure 3/4,
    // zero IRT slip/guess, node offsets ±sqrt(3), and target likelihood ratio 8.
    const observation = { outcome: false, channel, misconceptionId: "target", powerWeight: omega, misconceptionLikelihoodRatio: 8 };
    const result = updateBeliefWithEvidence({ belief, item, atMs: DAY_MS, observation });
    expect(result.belief.abilityMean).toBeCloseTo(mean, 12);
    expect(result.belief.abilityVariance).toBeCloseTo(variance, 12);
    expect(result.retrievedProbability).toBeCloseTo(rho, 12);
    expect(new Map(result.posteriorMass).get("target")).toBeCloseTo(mass, 12);
    expect(result.belief.misconceptionMass[0]?.[1]).toBeCloseTo(mass, 12);
    expect(result.belief.otherMass).toBeCloseTo(1 - mass, 12);
    expect(result.posteriorMass.reduce((sum, [, p]) => sum + p, 0)).toBeCloseTo(1, 12);
    expect(result.belief.logStability).toBeCloseTo(belief.logStability - 0.25 * omega * (1 - rho), 12);
    expect(result.belief.implicitLogCredit).toBe(0);
    expect(applyEvidenceChannel({ belief, item, atMs: DAY_MS, ...observation }).belief).toEqual(result.belief);
  });

  it("uses posterior retrieval to decay a plain lapse and preserves the direct recall timestamp", () => {
    const result = updateBeliefWithEvidence({ belief, item: { ...item, misconceptions: [] }, atMs: DAY_MS, observation: { outcome: false } });
    // A symmetric ability prior and no IRT deltas give mean P(y=0 | retrieved)=1/2.
    expect(result.retrievedProbability).toBeCloseTo(0.4, 12);
    expect(result.belief.logStability).toBeCloseTo(belief.logStability - 0.15, 12);
    expect(result.belief.implicitLogCredit).toBe(0);
    expect(result.belief.lastDirectRecallAtMs).toBeNull();
  });

  it("treats explicit retrievalProbability as the prior entering the Bayesian posterior update", () => {
    const plainItem = { ...item, misconceptions: [] };
    const omitted = updateBeliefWithEvidence({ belief, item: plainItem, atMs: DAY_MS, observation: { outcome: false } });
    const explicit = updateBeliefWithEvidence({
      belief,
      item: plainItem,
      atMs: DAY_MS,
      observation: { outcome: false, retrievalProbability: 0.5 },
    });
    expect(explicit.directRetrievability).toBeCloseTo(0.5, 12);
    expect(explicit.retrievedProbability).toBeCloseTo(0.4, 12);
    expect(explicit.retrievedProbability).toBe(omitted.retrievedProbability);
    expect(explicit.belief.logStability).toBeCloseTo(belief.logStability - 0.15, 12);
    expect(explicit.belief).toEqual(omitted.belief);
    expect(explicit.posteriorMass).toEqual(omitted.posteriorMass);

    const omittedSuccess = updateBeliefWithEvidence({
      belief,
      item: plainItem,
      atMs: DAY_MS,
      observation: { outcome: true, isFreshFamily: true },
    });
    const explicitSuccess = updateBeliefWithEvidence({
      belief,
      item: plainItem,
      atMs: DAY_MS,
      observation: { outcome: true, isFreshFamily: true, retrievalProbability: omittedSuccess.directRetrievability },
    });
    expect(explicitSuccess.retrievedProbability).toBeCloseTo(2 / 3, 12);
    expect(explicitSuccess.retrievedProbability).toBe(omittedSuccess.retrievedProbability);
    expect(explicitSuccess.belief).toEqual(omittedSuccess.belief);
  });

  it("decays a lapse at certainty, preserves stability on success and weights fresh recall credit", () => {
    const current = baseBelief({ implicitLogCredit: 0.1 });
    const update = (observation: EvidenceObservation) => updateBeliefWithEvidence({ belief: current, item, atMs: DAY_MS, observation });
    expect(update({ outcome: false, retrievalProbability: 1 }).belief.logStability).toBeLessThan(current.logStability);
    expect(update({ outcome: true, channel: "distractor", retrievalProbability: 0 }).belief.logStability).toBe(current.logStability);
    const fresh = update({ outcome: true, isFreshFamily: true, retrievalProbability: 0.8, powerWeight: 0.5 });
    expect(fresh.retrievedProbability).toBeGreaterThan(0.8);
    expect(fresh.retrievedProbability).toBeLessThan(1);
    expect(fresh.belief.lastDirectRecallAtMs).toBe(DAY_MS);
    expect(fresh.belief.logStability).toBeCloseTo(
      current.logStability + 0.25 * 0.5 * fresh.retrievedProbability * (1 - fresh.directRetrievability),
      12,
    );
    const certainFresh = update({ outcome: true, isFreshFamily: true, retrievalProbability: 1, powerWeight: 0.5 });
    expect(certainFresh.retrievedProbability).toBe(1);
    expect(certainFresh.belief.logStability).toBeCloseTo(
      current.logStability + 0.125 * (1 - certainFresh.directRetrievability),
      12,
    );
  });

  it("preserves direct-recall history and blocks FIRe credit on a zero-responsibility fresh-family guess", () => {
    const guessItem: SkillItemModel = { itemId: "guess-only", a: 1, b: 0, g: 0.25, l: 0.05 };
    const unseeded = baseBelief({ lastDirectRecallAtMs: null, implicitLogCredit: 0 });
    const result = updateBeliefWithEvidence({
      belief: unseeded,
      item: guessItem,
      atMs: DAY_MS,
      observation: { outcome: true, channel: "unassisted", isFreshFamily: true, retrievalProbability: 0 },
    });
    expect(result.retrievedProbability).toBe(0);
    expect(result.belief.lastDirectRecallAtMs).toBeNull();
    expect(result.belief.logStability).toBe(unseeded.logStability);
    expect(result.belief.implicitLogCredit).toBe(0);
    expect(retrievability(result.belief, DAY_MS)).toBeCloseTo(0.5, 12);
    expect(retrievability(result.belief, 2 * DAY_MS)).toBeCloseTo(0.5, 12);

    const fire = propagateFireCredit({
      sourceSkillId: "encompassing",
      attemptId: "attempt-after-guess",
      atMs: 2 * DAY_MS,
      source: baseBelief({ lastDirectRecallAtMs: DAY_MS }),
      targets: {
        guessed: { belief: result.belief, edgeWeight: 0.8, covered: true, stepPassed: true },
      },
    });
    expect(fire.propagatedSkillIds).toEqual([]);
    expect(fire.targets.guessed.belief.implicitLogCredit).toBe(0);

    const seeded = baseBelief({ lastDirectRecallAtMs: 0, implicitLogCredit: 0.1 });
    const seededGuess = updateBeliefWithEvidence({
      belief: seeded,
      item: guessItem,
      atMs: DAY_MS,
      observation: { outcome: true, channel: "unassisted", isFreshFamily: true, retrievalProbability: 0 },
    });
    expect(seededGuess.retrievedProbability).toBe(0);
    expect(seededGuess.belief.lastDirectRecallAtMs).toBe(0);
    expect(seededGuess.belief.logStability).toBe(seeded.logStability);
    expect(seededGuess.belief.implicitLogCredit).toBe(0.1);
  });
});

describe("FIRe implicit credit", () => {
  it("requires encompassing edge, coverage, passed step and direct-history gates", () => {
    const target = baseBelief({ lastDirectRecallAtMs: DAY_MS, logStability: Math.log(4) });
    const result = propagateFireCredit({
      sourceSkillId: "u", attemptId: "a", atMs: 2 * DAY_MS,
      source: baseBelief({ lastDirectRecallAtMs: 0 }), targets: {
        trig: { belief: target, edgeWeight: 0.8, covered: false, stepPassed: true },
        parts: { belief: target, edgeWeight: 0.8, covered: true, stepPassed: true },
      },
    });
    expect(result.targets.trig.belief.implicitLogCredit).toBe(0);
    expect(result.targets.parts.belief.implicitLogCredit).toBeGreaterThan(0);
    let capped = target;
    for (let i = 0; i < 100; i++) {
      capped = propagateFireCredit({
        sourceSkillId: "u", attemptId: `a-${i}`, atMs: 2 * DAY_MS,
        source: baseBelief({ lastDirectRecallAtMs: 0 }),
        targets: { parts: { belief: capped, edgeWeight: 1, covered: true, stepPassed: true } },
      }).targets.parts.belief;
    }
    expect(Math.exp(capped.implicitLogCredit)).toBeLessThanOrEqual(1.2 + 1e-12);
    const blocked = propagateFireCredit({
      sourceSkillId: "u", attemptId: "seen", atMs: 2 * DAY_MS, source: baseBelief({ lastDirectRecallAtMs: 0 }),
      seenAttemptIds: ["seen"], targets: { parts: { belief: target, edgeWeight: 1, covered: true, stepPassed: true } },
    });
    expect(blocked.propagatedSkillIds).toEqual([]);
  });
});

describe("three-tier empirical Bayes calibration", () => {
  const attempts: CalibrationAttempt[] = Array.from({ length: 10 }, (_, index) => ({
    learnerId: `l-${index}`, publisherItemRevisionId: "rev-1", outcome: index < 8 ? "correct" : "incorrect",
    independent: true, firstIndependentSubmission: true, abandoned: false, hinted: false, theta: 0,
  }));

  it("keeps tier zero human count at zero and widens uncertainty for blind-solve disagreement", () => {
    const result = calibrateItemRevision({ publisherItemRevisionId: "rev-0", difficultyTag: "hard", choiceCount: 4,
      attempts: [], blindSolveDisagreement: 3 });
    expect(result.tier).toBe(0);
    expect(result.humanCount).toBe(0);
    expect(result.needsHumanKeyReview).toBe(true);
    expect(result.priorStandardDeviation).toBeGreaterThan(1);
  });

  it("clips the tier one MAP serving difficulty to the author prior window", () => {
    const result = calibrateItemRevision({ publisherItemRevisionId: "rev-1", difficultyTag: "medium", choiceCount: 5, attempts });
    expect(result.tier).toBe(1);
    expect(result.servingDifficulty).toBeCloseTo(-0.6, 2);
    expect(result.unclippedDifficulty).toBeLessThan(-0.6);
  });

  it("deduplicates learners and preserves an immutable tier two snapshot", () => {
    const duplicate = { ...attempts[0]!, outcome: "incorrect" as const, attemptedAt: "2026-01-02T00:00:00Z" };
    const tierOne = calibrateItemRevision({ publisherItemRevisionId: "rev-1", difficultyTag: "medium", attempts: [...attempts, duplicate] });
    expect(tierOne.humanCount).toBe(10);
    const snapshot = { schemaVersion: 1 as const, parameterSnapshotVersion: "17", publisherItemRevisionId: "rev-2", discrimination: 1.2, difficulty: 0.3, guessing: 0.25, lapse: 0.05, misconceptionDeltas: [] as ReadonlyArray<readonly [string, number]> };
    const tierTwo = calibrateItemRevision({ publisherItemRevisionId: "rev-2", difficultyTag: "easy", attempts: Array.from({ length: 50 }, (_, index) => ({ ...attempts[index % attempts.length]!, learnerId: `unique-${index}`, publisherItemRevisionId: "rev-2" })), previousParameterSnapshot: snapshot });
    expect(tierTwo.tier).toBe(2);
    expect(tierTwo.parameterSnapshot).toBe(snapshot);
    expect(tierTwo.servingDifficulty).toBe(0.3);
  });
});

describe("initial tier two MAP snapshot", () => {
  const attempts: CalibrationAttempt[] = Array.from({ length: 50 }, (_, index) => ({
    learnerId: `l-${index}`, publisherItemRevisionId: "rev-2", outcome: "correct",
    independent: true, firstIndependentSubmission: true, abandoned: false, hinted: false, theta: 0,
    attemptedAt: "2026-01-02T00:30:00+02:00",
  }));

  it("fits the first tier two snapshot from chronologically deduplicated human attempts", () => {
    const later = attempts.map(attempt => ({ ...attempt, outcome: "incorrect" as const, attemptedAt: "2026-01-01T23:00:00Z" }));
    const input = { publisherItemRevisionId: "rev-2", difficultyTag: "medium" as const, parameterSnapshotVersion: "19" };
    const result = calibrateItemRevision({ ...input, attempts: [...later, ...attempts] });
    expect(result.humanCount).toBe(50);
    expect(result.tier).toBe(2);
    // MAP solves b + 50 * sigmoid(b) = 0 for all correct, theta=0, guessing=0.
    expect(result.servingDifficulty).toBeCloseTo(-2.817989, 5);
    expect(result.parameterSnapshot).toMatchObject({ parameterSnapshotVersion: "19", publisherItemRevisionId: "rev-2", difficulty: result.servingDifficulty });
  });

  it("refits a foreign revision and moves uphill when the initial posterior is convex", () => {
    const foreign: ParameterSnapshotV1 = {
      schemaVersion: 1, parameterSnapshotVersion: "foreign", publisherItemRevisionId: "rev-1",
      discrimination: 2, difficulty: -3, guessing: 0.25, lapse: 0.15, misconceptionDeltas: [],
    };
    const result = calibrateItemRevision({
      publisherItemRevisionId: "rev-2", difficultyTag: "medium", previousParameterSnapshot: foreign,
      attempts: attempts.map(attempt => ({ ...attempt, theta: 5, outcome: "incorrect" })),
    });
    expect(result.parameterSnapshot).toMatchObject({ publisherItemRevisionId: "rev-2", discrimination: 1, guessing: 0, lapse: 0.05 });
    expect(result.servingDifficulty).toBeGreaterThan(5);
    expect(result.parameterSnapshot?.difficulty).toBe(result.servingDifficulty);
  });

  it("finds the global MAP mode on a bimodal two-choice tier two posterior", () => {
    const bimodalAttempts = attempts.map(attempt => ({ ...attempt, theta: -6.13, outcome: "correct" as const }));
    const result = calibrateItemRevision({
      publisherItemRevisionId: "rev-2",
      difficultyTag: "medium",
      choiceCount: 2,
      attempts: bimodalAttempts,
      parameterSnapshotVersion: "20",
    });
    const logPosterior = (difficulty: number): number => {
      const prior = -0.5 * (difficulty - result.priorDifficulty) ** 2;
      const probability = conditionalSuccessProbability(
        { itemId: "rev-2", a: 1, b: difficulty, g: 0.5, l: 0.05 },
        -6.13,
      );
      return prior + bimodalAttempts.length * Math.log(probability);
    };
    expect(result.tier).toBe(2);
    expect(result.servingDifficulty).toBeCloseTo(-6.67, 2);
    expect(result.parameterSnapshot?.difficulty).toBe(result.servingDifficulty);
    expect(logPosterior(result.servingDifficulty)).toBeGreaterThan(-34.4);
    expect(logPosterior(result.servingDifficulty)).toBeGreaterThan(logPosterior(-0.108396));
  });
});

describe("72 hour finite-horizon scheduler", () => {
  it("uses smooth cubic deadline exploration and a finite-horizon plan", () => {
    expect(explorationWeight(72, { min: 0.1, max: 0.9 })).toBeCloseTo(0.1, 12);
    expect(explorationWeight(120, { min: 0.1, max: 0.9 })).toBeCloseTo(0.5, 12);
    const plan = planFiniteHorizon({ horizonMinutes: 10, actions: [
      { id: "six", durationMinutes: 6, utility: 6 },
      { id: "five-a", durationMinutes: 5, utility: 5 },
      { id: "five-b", durationMinutes: 5, utility: 5 },
    ] });
    expect(plan.actionIds).toEqual(["five-a", "five-b"]);
    expect(plan.utility).toBe(10);
    expect(planFiniteHorizon({ horizonMinutes: 10, actions: [{ id: "blocked", durationMinutes: 1, utility: 100, available: false }] }).actionIds).toEqual([]);
  });

  it("computes mutual information in nats and returns zero for a non-teaching probe", () => {
    expect(mutualInformation([{ probability: 0.9, outcome: [0.9, 0.1] }, { probability: 0.1, outcome: [0.1, 0.9] }])).toBeCloseTo(0.1463105134, 10);
    expect(mutualInformation([{ probability: 0.5, outcome: [1, 0] }, { probability: 0.5, outcome: [0, 1] }])).toBeCloseTo(Math.LN2, 12);
    expect(mutualInformation([{ probability: 5, outcome: [2, 0, 0] }, { probability: 5, outcome: [0, 0, 8] }])).toBeCloseTo(Math.LN2, 12);
    expect(mutualInformation([{ probability: 9, outcome: [1, 2] }, { probability: 1, outcome: [2, 4] }])).toBe(0);
  });

  it("waits for release slots and never fits a late or repeated action", () => {
    const plan = planFiniteHorizon({ horizonMinutes: 5, slotMinutes: 1, actions: [
      { id: "delayed", durationMinutes: 1, utility: 10, earliestSlot: 10 },
      { id: "release", durationMinutes: 2, utility: 5, earliestSlot: 3 },
      { id: "early", durationMinutes: 1, utility: 1 },
    ] });
    expect(plan.actionIds).toEqual(["early", "release"]);
    expect(plan.actionStartSlots).toEqual([0, 3]);
    expect(plan.elapsedMinutes).toBe(5);
    expect(plan.utility).toBe(6);
  });

  it("can choose idle slots over immediate work and consumes each action ID at most once", () => {
    const plan = planFiniteHorizon({ horizonMinutes: 6, slotMinutes: 1, actions: [
      { id: "too-long-now", durationMinutes: 4, utility: 8 },
      { id: "released-later", durationMinutes: 3, utility: 10, earliestSlot: 2 },
      { id: "one-off", durationMinutes: 1, utility: 4 },
      { id: "one-off", durationMinutes: 1, utility: 4 },
    ] });
    expect(plan.actionIds).toEqual(["one-off", "released-later"]);
    expect(plan.actionStartSlots).toEqual([0, 2]);
    expect(plan.utility).toBe(14);
  });

  it("orders probes by the deadline weight inside the Bellman transition", () => {
    const plan = planFiniteHorizon({ horizonMinutes: 120, slotMinutes: 60, deadlineHours: 73, actions: [
      { id: "retention", durationMinutes: 60, retentionGain: 2 },
      { id: "probe", durationMinutes: 60, diagnosticInformationGain: 100, utility: 1 },
    ] });
    expect(plan.actionIds).toEqual(["probe", "retention"]);
    expect(plan.actionStartSlots).toEqual([0, 1]);
    expect(plan.utility).toBeCloseTo(3 + 90 * (3 / 96 ** 2 - 2 / 96 ** 3), 12);
    expect(plan.valueByStep).toEqual([plan.utility, 2, 0]);
  });

  it("advances by rounded slots and can wait when a negative diagnostic gain improves", () => {
    const plan = planFiniteHorizon({ horizonMinutes: 180, slotMinutes: 60, deadlineHours: 74, actions: [
      { id: "retention", durationMinutes: 60.1, utility: 2 },
      { id: "cost", durationMinutes: 5, retentionGain: 1, informationGain: -1000 },
    ] });
    expect(plan.actionIds).toEqual(["retention", "cost"]);
    expect(plan.actionStartSlots).toEqual([0, 2]);
    expect(plan.utility).toBe(3);
  });

  it.each([{ horizonMinutes: NaN }, { horizonMinutes: Infinity }, { horizonMinutes: -1 },
    { slotMinutes: NaN }, { slotMinutes: Infinity }, { slotMinutes: 0 }, { slotMinutes: -1 }])(
    "rejects invalid temporal input %j",
    override => expect(() => planFiniteHorizon({ horizonMinutes: 5, actions: [], ...override })).toThrow(RangeError),
  );

  it("schedules a large action set deterministically with fractional slots and release checks", () => {
    const actions = Array.from({ length: 40 }, (_, i) => ({
      id: `a-${i}`, durationMinutes: 0.5, utility: i + 1, earliestSlot: i === 39 ? 4 : 0,
    }));
    const input = { horizonMinutes: 2.5, slotMinutes: 0.5, actions };
    const plan = planFiniteHorizon(input);
    expect(planFiniteHorizon(input)).toEqual(plan);
    expect(plan.actionIds).toEqual(["a-38", "a-37", "a-36", "a-35", "a-39"]);
    expect(plan.actionStartSlots).toEqual([0, 1, 2, 3, 4]);
    expect(plan.elapsedMinutes).toBe(2.5);
  });
});

it("keeps the median of a representative large-action rollout below five milliseconds", () => {
  const actions = Array.from({ length: 128 }, (_, index) => ({
    id: String(index), durationMinutes: 1 + index % 11,
    retentionGain: 1 + index % 13, diagnosticInformationGain: index % 19,
    earliestSlot: index % 24,
  }));
  const input = { horizonMinutes: 120, slotMinutes: 5, deadlineHours: 74, actions };
  const plan = planFiniteHorizon(input);
  const samples = Array.from({ length: 30 }, () => {
    const start = performance.now();
    planFiniteHorizon(input);
    return performance.now() - start;
  }).sort((a, b) => a - b);
  expect(samples[15]).toBeLessThan(5);
  expect(plan.actionIds.length).toBeGreaterThan(0);
  expect(new Set(plan.actionIds).size).toBe(plan.actionIds.length);
  expect(plan.elapsedMinutes).toBeLessThanOrEqual(input.horizonMinutes);
});

describe("paired shadow v2", () => {
  it("keeps strict pre-attempt cutoff and excludes target family plus propagated history", () => {
    const predictions: ShadowV2Row["predictions"] = {
      "classical-bkt": 0.5, pfa: 0.5, "smoothed-frequency": 0.5, "ts-fsrs": 0.65,
      "hsrs-fire-dcm-v1": 0.9, "no-fire": 0.8, "no-dcm": 0.6,
    };
    const input: ShadowV2Input = {
      cutoff: "2026-01-02T00:00:00Z", targetFamilyKeys: ["heldout"], propagatedFamilyKeys: new Set(["prereq"]),
      rows: [
        { observationId: "before", familyKey: "other", attemptedAt: "2026-01-01T00:00:00Z", correct: true, predictions },
        { observationId: "wrong", familyKey: "other", attemptedAt: "2026-01-01T00:00:00Z", correct: false, predictions: { ...predictions, "hsrs-fire-dcm-v1": 0.1, "no-fire": 0.3, "no-dcm": 0.5 } },
        { observationId: "at-cutoff", familyKey: "other", attemptedAt: "2026-01-02T00:00:00Z", correct: false, predictions },
        { observationId: "after", familyKey: "other", attemptedAt: "2026-01-03T00:00:00Z", correct: false, predictions },
        { observationId: "target", familyKey: "heldout", attemptedAt: "2026-01-01T00:00:00Z", correct: false, predictions },
        { observationId: "propagated", familyKey: "prereq", attemptedAt: "2026-01-01T00:00:00Z", correct: false, predictions },
      ],
    };
    const receipt = evaluateShadowV2Holdout(input);
    expect(receipt.schemaVersion).toBe(2);
    expect(receipt.count).toBe(2);
    expect(receipt.excludedFamilyKeys).toEqual(["heldout", "prereq"]);
    expect(receipt.models.find(model => model.modelId === "hsrs-fire-dcm-v1")?.brierDelta).toBeLessThan(0);
    expect(receipt.models.find(model => model.modelId === "ts-fsrs")?.count).toBe(2);
    expect(receipt.ablation).toEqual(["no-fire", "no-dcm"]);
    expect(receipt.ablationMetrics[0]?.brier).toBeCloseTo(0.065, 12);
    expect(receipt.ablationMetrics[0]?.logLoss).toBeCloseTo(-Math.log(0.56) / 2, 12);
    expect(receipt.ablationMetrics[1]?.brier).toBeCloseTo(0.205, 12);
    expect(receipt.ablationMetrics[1]?.logLoss).toBeCloseTo(-Math.log(0.3) / 2, 12);
    expect(() => evaluateShadowV2Holdout({ ...input, propagatedFamilyKeys: undefined } as unknown as ShadowV2Input)).toThrow(/propagated/i);
    expect(() => evaluateShadowV2Holdout({ ...input, rows: [{ ...input.rows[0]!, predictions: { ...predictions, pfa: 2 } }] })).toThrow(/prediction/);
    expect(() => evaluateShadowV2Holdout({ ...input, rows: [{ ...input.rows[0]!, predictions: { ...predictions, "no-fire": NaN } }] })).toThrow(/prediction/);
  });
});

describe("STEM hardening regressions (bistable FSRS, Bellman fillers, FIRe conservation, rolling memory)", () => {
  it("prevents simultaneous-timestamp cramming from inflating consolidated stability", () => {
    let state = createInitialFsrsBistableState();
    const afterFirst = stepFsrsBistableState(state, { atMs: 0, correct: true, grade: "good" }).state;
    state = afterFirst;
    for (let i = 1; i < 18; i++) {
      state = stepFsrsBistableState(state, { atMs: 0, correct: true, grade: "good" }).state;
    }
    expect(state.consolidatedStabilityDays).toBeCloseTo(afterFirst.consolidatedStabilityDays, 12);
    expect(state.consolidatedStabilityDays).toBeLessThan(3);
  });

  it("bounds rolling 48h long-term gain and repairs feasible weekly plans", () => {
    let state = initialMemory(0);
    let rollingGain = 0;
    const window: Array<[number, number]> = [];
    for (let i = 1; i <= 300; i++) {
      const at = i * 0.017 + (i % 7) * 0.001;
      const result = review(state, { at, correct: i % 23 !== 0, independentFresh: true, rho: 0.97 });
      state = result.state;
      if (result.longGain > 0) {
        expect(result.predicted).toBeGreaterThan(0.7);
        expect(result.predicted).toBeLessThan(0.9);
      }
      window.push([at, result.longGain]);
      rollingGain += result.longGain;
      while (window.length > 0 && window[0]![0] < at - 2) {
        rollingGain -= window.shift()![1];
      }
      expect(rollingGain).toBeLessThanOrEqual(stockCap + 2 * refillPerDay + 1e-10);
    }

    const base = { duration: 1, load: 1, gap: 0, required: true, skill: "", value: () => 3 };
    const repaired = repairWeek({
      slotsPerDay: 4,
      caps: [4, 4, 4, 4, 4, 4, 4],
      tasks: [
        { ...base, id: "old", starts: [0, 1], old: 0 },
        { ...base, id: "new", starts: [0], old: null },
      ],
    }, 1000);
    expect(repaired.status).toBe("feasible");
    expect(repaired.plan.get("old")).toBe(1);
    expect(repaired.plan.get("new")).toBe(0);
  });

  it("ignores zero-utility filler actions and preserves optimal Bellman utility", () => {
    const profitable = [
      { id: "short", durationMinutes: 1, utility: 1.01 },
      { id: "long", durationMinutes: 10, utility: 10 },
    ];
    const filler = Array.from({ length: 15 }, (_, index) => ({
      id: `filler-${index}`,
      durationMinutes: 1,
      utility: 0,
    }));
    const withFillers = planFiniteHorizon({ horizonMinutes: 10, actions: [...profitable, ...filler] });
    expect(withFillers.utility).toBe(10);
    expect(withFillers.actionIds).toEqual(["long"]);
  });

  it("conserves total FIRe credit across star-graph fan-out and excludes self-loops or zero-delta targets", () => {
    const targetBelief = baseBelief({ lastDirectRecallAtMs: 0, logStability: Math.log(1) });
    const targets: Record<string, { belief: SkillBeliefV1; edgeWeight: number; covered: boolean; stepPassed: boolean }> = {
      source: { belief: targetBelief, edgeWeight: 1, covered: true, stepPassed: true },
      alreadyCapped: { belief: baseBelief({ lastDirectRecallAtMs: 0, implicitLogCredit: Math.log(1.2) }), edgeWeight: 1, covered: true, stepPassed: true },
    };
    for (let i = 0; i < 20; i++) {
      targets[`child-${i}`] = { belief: targetBelief, edgeWeight: 1, covered: true, stepPassed: true };
    }
    const result = propagateFireCredit({
      sourceSkillId: "source",
      attemptId: "star-attempt",
      atMs: 2 * DAY_MS,
      source: baseBelief({ lastDirectRecallAtMs: DAY_MS }),
      targets,
    });
    expect(result.propagatedSkillIds).not.toContain("source");
    expect(result.propagatedSkillIds).not.toContain("alreadyCapped");
    const totalGranted = result.propagatedSkillIds.reduce(
      (sum, id) => sum + result.targets[id]!.belief.implicitLogCredit,
      0,
    );
    expect(totalGranted).toBeLessThanOrEqual(Math.log(1.2) + 1e-12);
  });

  it("integrates steep IRT slopes accurately via adaptive quadrature and marginalizes missing theta in calibration", () => {
    const steep = updateBeliefWithEvidence({
      belief: baseBelief({ abilityMean: 0, abilityVariance: 1 }),
      item: { itemId: "steep", a: 1000, b: 0.1, g: 0, l: 0, responseKind: "free", quadrature: "adaptive" },
      atMs: DAY_MS,
      observation: { outcome: true, channel: "unassisted", isFreshFamily: true, retrievalProbability: 1 },
    });
    // Exact standard normal truncated at c = 0.1: mean ≈ 0.862617, var ≈ 0.342153.
    expect(steep.belief.abilityMean).toBeCloseTo(0.862617, 3);
    expect(steep.belief.abilityVariance).toBeCloseTo(0.342155, 5);

    // 400 missing-theta learners from N(1.6, 1.3^2) with 190/400 correct -> true b = 1.6
    const missingThetaAttempts: CalibrationAttempt[] = Array.from({ length: 400 }, (_, i) => ({
      learnerId: `m-${i}`,
      publisherItemRevisionId: "rev-missing",
      outcome: i < 190 ? "correct" : "incorrect",
      independent: true,
      firstIndependentSubmission: true,
      abandoned: false,
      hinted: false,
      abilityPrior: { mean: 1.6, sd: 1.3 },
    }));
    const cal = calibrateItemRevision({
      publisherItemRevisionId: "rev-missing",
      difficultyTag: "medium",
      attempts: missingThetaAttempts,
    });
    expect(Math.abs(cal.unclippedDifficulty - 1.6)).toBeLessThan(0.05);
  });

  it("handles zero-likelihood mass across both branches at nonzero retrieval without throwing or granting FIRe credit", () => {
    const prior = baseBelief({
      abilityMean: 0.35,
      abilityVariance: 0.64,
      lastDirectRecallAtMs: 123,
      logStability: Math.log(4),
      implicitLogCredit: 0.08,
      misconceptionMass: [["sign", 0.25]],
      otherMass: 0.75,
    });
    const impossibleCorrectItem: SkillItemModel = {
      itemId: "impossible-correct",
      a: 1.2,
      b: 0,
      g: 0,
      l: 1,
      misconceptions: [{ id: "sign", delta: 0.9 }],
    };
    const impossibleCorrect = updateBeliefWithEvidence({
      belief: prior,
      item: impossibleCorrectItem,
      atMs: DAY_MS,
      observation: {
        outcome: true,
        channel: "unassisted",
        isFreshFamily: true,
        retrievalProbability: 1,
      },
    });
    expect(impossibleCorrect.retrievedProbability).toBe(0);
    expect(impossibleCorrect.belief.abilityMean).toBe(prior.abilityMean);
    expect(impossibleCorrect.belief.abilityVariance).toBe(prior.abilityVariance);
    expect(impossibleCorrect.belief.otherMass).toBe(prior.otherMass);
    expect(impossibleCorrect.belief.misconceptionMass).toEqual(prior.misconceptionMass);
    expect(impossibleCorrect.posteriorMass).toEqual([["__none__", 0.75], ["sign", 0.25]]);
    expect(impossibleCorrect.belief.logStability).toBe(prior.logStability);
    expect(impossibleCorrect.belief.lastDirectRecallAtMs).toBe(prior.lastDirectRecallAtMs);
    expect(impossibleCorrect.belief.implicitLogCredit).toBe(prior.implicitLogCredit);

    const prereqPrior = baseBelief({ lastDirectRecallAtMs: 0, logStability: Math.log(3), implicitLogCredit: 0 });
    const directFire = propagateFireCredit({
      sourceSkillId: "encompassing",
      attemptId: "attempt-impossible-correct",
      atMs: 2 * DAY_MS,
      source: impossibleCorrect.belief,
      rhoPlus: impossibleCorrect.retrievedProbability,
      targets: {
        prereq: { belief: prereqPrior, edgeWeight: 0.9, covered: true, stepPassed: true },
      },
    });
    expect(directFire.propagatedSkillIds).toEqual([]);
    expect(directFire.implicitCreditGranted).toBe(false);
    expect(directFire.targets.prereq.belief.implicitLogCredit).toBe(0);

    // End-to-end trajectory replay with prerequisite edges (both at direct=1 retrieval certainty and free-response unretrievedGuess=0)
    const obsAt = (day: number) => `2026-10-${String(day).padStart(2, "0")}T10:00:00.000Z`;
    const makeObs = (
      id: string,
      requirementKey: string,
      attemptedAt: string,
      itemVersionId: string,
    ): SnapshotObservation => ({
      id,
      skillLabel: requirementKey,
      requirementKey,
      problemId: id,
      familyKey: `fam-${id}`,
      itemVersionId,
      attemptedAt,
      verifiedCorrect: "yes",
      independentAttempt: "yes",
      usableForCurrentVersion: "yes",
      assistance: "independent",
    });
    const makeFeature = (row: SnapshotObservation): LearnerStateFeature => ({
      observationId: row.id,
      attemptId: `att-${row.id}`,
      courseId: "math",
      requirementKey: row.requirementKey!,
      itemVersionId: row.itemVersionId!,
      skillLabel: row.skillLabel,
      attemptedAt: row.attemptedAt,
      recordedAt: row.attemptedAt,
      availability: "available",
      views: ["independent"],
      ordinal: 0,
      outcome: "correct",
      eligibility: {
        verifiedCorrect: "yes",
        independentAttempt: "yes",
        usableForCurrentVersion: "yes",
        reasonCodes: [],
      } as LearnerStateFeature["eligibility"],
      sourceIds: [],
      sourceVersions: {},
      transfer: {} as LearnerStateFeature["transfer"],
      gaps: [],
      retention: {
        protocolId: null,
        earliestAt: null,
        recordedIntervalSupportCount: null,
        intervalExposureComplete: null,
      },
    });
    const prereqSeed = makeObs("prereq-seed", "prereq-skill", obsAt(1), "item-prereq");
    const sourceAttempt = makeObs("source-zero-mass", "encompassing-skill", obsAt(5), "item-zero-mass");
    const observations = [prereqSeed, sourceAttempt];
    const features = observations.map(makeFeature);
    const itemModelsByVersion = new Map<string, SkillItemModel>([
      ["item-zero-mass", { itemId: "item-zero-mass", a: 1.2, b: 0, g: 0, l: 1, responseKind: "free" }],
    ]);
    const edge = { edgeWeight: 0.9, covered: true, stepPassed: true };
    const singleTarget = buildSkillBeliefTrajectory({
      scope: { workspaceId: "w", learnerId: "l", courseId: "math", requirementKey: "prereq-skill", confirmedSkillVersion: 1 },
      cutoff: obsAt(6),
      observations,
      features,
      itemModelsByVersion,
      fireEdgesByObservationId: new Map([[sourceAttempt.id, { sourceSkillVersion: 1, ...edge }]]),
    });
    expect(singleTarget.belief.implicitLogCredit).toBe(0);

    const multiTarget = buildMultiSkillBeliefTrajectories({
      scope: { workspaceId: "w", learnerId: "l", courseId: "math", confirmedSkillVersion: 1 },
      cutoff: obsAt(6),
      observations,
      features,
      itemModelsByVersion,
      fireTargetsByObservationId: new Map([
        [sourceAttempt.id, { sourceSkillVersion: 1, targets: { "prereq-skill": edge } }],
      ]),
      targetRequirementKeys: ["prereq-skill", "encompassing-skill"],
    });
    expect(multiTarget.get("prereq-skill")!.belief.implicitLogCredit).toBe(0);
    expect(multiTarget.get("encompassing-skill")!.belief.lastDirectRecallAtMs).toBeNull();

    const impossibleIncorrect = updateBeliefWithEvidence({
      belief: prior,
      item: { itemId: "impossible-incorrect", a: 1.2, b: 0, g: 1, l: 0, misconceptions: [{ id: "sign", delta: 0.9 }] },
      atMs: DAY_MS,
      observation: { outcome: false, retrievalProbability: 1 },
    });
    expect(impossibleIncorrect.retrievedProbability).toBe(0);
    expect(impossibleIncorrect.belief.abilityMean).toBe(prior.abilityMean);
    expect(impossibleIncorrect.belief.abilityVariance).toBe(prior.abilityVariance);
    expect(impossibleIncorrect.belief.otherMass).toBe(prior.otherMass);
    expect(impossibleIncorrect.belief.misconceptionMass).toEqual(prior.misconceptionMass);
    expect(Number.isFinite(impossibleIncorrect.belief.logStability)).toBe(true);
    expect(impossibleIncorrect.belief.logStability).toBeCloseTo(prior.logStability - 0.25, 12);
    expect(impossibleIncorrect.belief.implicitLogCredit).toBe(0);

    // Numerical underflow across quadrature nodes also degrades cleanly without throwing RangeError
    for (const quadrature of ["legacy3", "adaptive"] as const) {
      const underflow = updateBeliefWithEvidence({
        belief: prior,
        item: { itemId: `underflow-${quadrature}`, a: 1e308, b: 100, g: 0, l: 0, responseKind: "free", quadrature },
        atMs: DAY_MS,
        observation: { outcome: true, channel: "unassisted", isFreshFamily: true, retrievalProbability: 1 },
      });
      expect(underflow.retrievedProbability).toBe(0);
      expect(underflow.belief.logStability).toBe(prior.logStability);
      expect(underflow.belief.lastDirectRecallAtMs).toBe(prior.lastDirectRecallAtMs);
    }

    // Input-validation RangeError guards remain intact
    expect(() =>
      updateBeliefWithEvidence({
        belief: prior,
        item: { itemId: "bad-sum", a: 1, b: 0, g: 0.6, l: 0.6 },
        atMs: DAY_MS,
        observation: { outcome: true },
      }),
    ).toThrow(RangeError);
    expect(() =>
      updateBeliefWithEvidence({
        belief: prior,
        item: { itemId: "bad-choice", a: 1, b: 0, g: 0.2, l: 0.05, choiceCount: 1 },
        atMs: DAY_MS,
        observation: { outcome: true },
      }),
    ).toThrow(RangeError);
    expect(() =>
      updateBeliefWithEvidence({
        belief: prior,
        item: { itemId: "bad-guess", a: 1, b: 0, g: 0.2, l: 0.05, unretrievedGuess: 1.2 },
        atMs: DAY_MS,
        observation: { outcome: true },
      }),
    ).toThrow(RangeError);
  });
});
