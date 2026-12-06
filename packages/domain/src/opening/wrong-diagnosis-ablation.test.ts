import { describe, expect, it } from "vitest";
import {
  DEFAULT_NEUTRAL_METACOGNITIVE_PROMPT,
  MISCONCEPTION_DIAGNOSIS_CONFIDENCE_THRESHOLD,
  PUSH_LIMIT,
  SCAFFOLD_WITHDRAWAL_MIN_ACCURACY_EXCLUSIVE,
  buildDualMasteryLedger,
  evaluateDualMasteryAttempt,
  evaluateScaffoldWithdrawal,
  resolveMisconceptionDiagnosis,
  type DualMasteryAttemptSubmission,
  type DualMasteryHelpRelease,
  type KnownMisconceptionDefinition,
} from "./assistance";

const KNOWN_MISCONCEPTIONS: readonly KnownMisconceptionDefinition[] = [
  {
    id: "rank-equals-row-count",
    manifestation: "直接把矩阵行数当作矩阵的秩。",
    reason: "混淆了矩阵阶数与极大线性无关组的秩。",
    correction: "请先化为行阶梯形，统计非零行（主元列）的数量。",
  },
  {
    id: "zero-vector-linearly-independent",
    manifestation: "认为含零向量的向量组仍线性无关。",
    reason: "忽略了非全零系数 1·0 = 0 恒成立。",
    correction: "检查是否存在不全为零的系数使线性组合为零向量。",
  },
];

describe("wrong-diagnosis ablation safety fallback", () => {
  it("falls back to neutral metacognitive prompt when diagnostic signals are missing or blank", () => {
    for (const signals of [undefined, null, [], [{ misconceptionId: "" }, { misconceptionId: "   ", confidence: 0.99 }]]) {
      const result = resolveMisconceptionDiagnosis({
        signals,
        knownMisconceptions: KNOWN_MISCONCEPTIONS,
      });
      expect(result).toEqual({
        mode: "neutral_metacognitive",
        diagnosedMisconceptionId: null,
        confidence: null,
        promptText: DEFAULT_NEUTRAL_METACOGNITIVE_PROMPT,
        assertsMisconception: false,
        mutatesMasteryLedger: false,
        fallbackReason: "missing_signal",
      });
    }
  });

  it("falls back safely when misconception ID is unknown, reserved 'other', or malformed", () => {
    for (const badId of ["other", "unregistered-id", "INVALID_UPPER", "123-starts-with-digit"]) {
      const result = resolveMisconceptionDiagnosis({
        signals: [{ misconceptionId: badId, confidence: 0.97 }],
        knownMisconceptions: KNOWN_MISCONCEPTIONS,
      });
      expect(result.mode).toBe("neutral_metacognitive");
      expect(result.diagnosedMisconceptionId).toBeNull();
      expect(result.assertsMisconception).toBe(false);
      expect(result.mutatesMasteryLedger).toBe(false);
      expect(result.fallbackReason).toBe("unknown_misconception_id");
      expect(result.promptText).toBe("你依据哪条信息决定下一步？");
    }

    // Empty known catalog also refuses to assert any misconception ID.
    const emptyCatalog = resolveMisconceptionDiagnosis({
      signals: [{ misconceptionId: "rank-equals-row-count", confidence: 0.95 }],
      knownMisconceptions: [],
    });
    expect(emptyCatalog.fallbackReason).toBe("unknown_misconception_id");
    expect(emptyCatalog.diagnosedMisconceptionId).toBeNull();
  });

  it("falls back safely when multiple signals conflict across distinct IDs or disagree across threshold", () => {
    const distinctConflict = resolveMisconceptionDiagnosis({
      signals: [
        { misconceptionId: "rank-equals-row-count", confidence: 0.91, source: "detector-a" },
        { misconceptionId: "zero-vector-linearly-independent", confidence: 0.86, source: "detector-b" },
      ],
      knownMisconceptions: KNOWN_MISCONCEPTIONS,
    });
    expect(distinctConflict).toMatchObject({
      mode: "neutral_metacognitive",
      diagnosedMisconceptionId: null,
      assertsMisconception: false,
      mutatesMasteryLedger: false,
      fallbackReason: "conflicting_signals",
      promptText: DEFAULT_NEUTRAL_METACOGNITIVE_PROMPT,
    });

    const thresholdDisagreement = resolveMisconceptionDiagnosis({
      signals: [
        { misconceptionId: "rank-equals-row-count", confidence: 0.92 },
        { misconceptionId: "rank-equals-row-count", confidence: 0.61 },
      ],
      knownMisconceptions: KNOWN_MISCONCEPTIONS,
    });
    expect(thresholdDisagreement.mode).toBe("neutral_metacognitive");
    expect(thresholdDisagreement.fallbackReason).toBe("conflicting_signals");
    expect(thresholdDisagreement.assertsMisconception).toBe(false);
  });

  it("falls back safely whenever confidence < 0.8 or non-finite, and enforces the 0.8 floor even if caller passes lower threshold", () => {
    expect(MISCONCEPTION_DIAGNOSIS_CONFIDENCE_THRESHOLD).toBe(0.8);
    for (const low of [0, 0.25, 0.79, 0.799999, NaN, Infinity, -0.2, 1.05, null, undefined]) {
      const res = resolveMisconceptionDiagnosis({
        signals: [{ misconceptionId: "rank-equals-row-count", confidence: low }],
        knownMisconceptions: KNOWN_MISCONCEPTIONS,
        confidenceThreshold: 0.3, // cannot weaken the 0.8 safety floor
      });
      expect(res.mode).toBe("neutral_metacognitive");
      expect(res.diagnosedMisconceptionId).toBeNull();
      expect(res.assertsMisconception).toBe(false);
      expect(res.mutatesMasteryLedger).toBe(false);
      expect(res.fallbackReason).toBe("low_confidence");
      expect(res.promptText).toBe(DEFAULT_NEUTRAL_METACOGNITIVE_PROMPT);
      expect(res.promptText).not.toContain("行阶梯形");
    }
  });

  it("delivers targeted remediation at confidence >= 0.8 for a single known non-conflicting misconception without mutating mastery", () => {
    const exactFloor = resolveMisconceptionDiagnosis({
      signals: [{ misconceptionId: "rank-equals-row-count", confidence: 0.8 }],
      knownMisconceptions: KNOWN_MISCONCEPTIONS,
    });
    expect(exactFloor).toEqual({
      mode: "targeted_remediation",
      diagnosedMisconceptionId: "rank-equals-row-count",
      confidence: 0.8,
      promptText: "请先化为行阶梯形，统计非零行（主元列）的数量。",
      assertsMisconception: true,
      mutatesMasteryLedger: false,
      fallbackReason: null,
    });

    const corroborated = resolveMisconceptionDiagnosis({
      signals: [
        { misconceptionId: "rank-equals-row-count", confidence: 0.94 },
        { misconceptionId: "rank-equals-row-count", confidence: 0.85 },
      ],
      knownMisconceptions: KNOWN_MISCONCEPTIONS,
    });
    expect(corroborated.mode).toBe("targeted_remediation");
    expect(corroborated.confidence).toBe(0.85);
  });

  it("never pollutes the dual mastery ledger when ablated or noisy wrong-diagnosis signals fire alongside independent work", () => {
    const baseSubmission: DualMasteryAttemptSubmission = {
      attemptId: "att-clean-1",
      learnerId: "learner-1",
      sessionId: "sess-1",
      problemId: "prob-1",
      conceptKey: "matrix-rank",
      firstSubmittedAt: "2026-11-30T10:00:00.000Z",
      outcome: "correct",
      verifiedCorrect: true,
      declaredAssistance: "independent",
    };

    const beforeSnapshot = buildDualMasteryLedger({
      learnerId: "learner-1",
      conceptKey: "matrix-rank",
      submissions: [baseSubmission],
      helpReleases: [],
    });

    // Simulate ablated/conflicting wrong diagnosis on next step: zero ledger mutation!
    const ablated = resolveMisconceptionDiagnosis({
      signals: [
        { misconceptionId: "unknown-hallucinated-error", confidence: 0.42 },
      ],
      knownMisconceptions: KNOWN_MISCONCEPTIONS,
    });
    expect(ablated.mode).toBe("neutral_metacognitive");
    expect(ablated.mutatesMasteryLedger).toBe(false);

    const afterSnapshot = buildDualMasteryLedger({
      learnerId: "learner-1",
      conceptKey: "matrix-rank",
      submissions: [baseSubmission],
      helpReleases: [],
    });
    expect(afterSnapshot).toEqual(beforeSnapshot);
    expect(afterSnapshot.highestTier).toBe("E2");
  });
});

describe("dual mastery ledger & PUSH_LIMIT scaffold withdrawal invariants", () => {
  const learnerId = "learner-dual-1";
  const conceptKey = "linear-independence";

  it("caps evidence at E1 (process track) whenever any hint/help is released before submission in the same concept window, defeating tab-switch, attempt recreation, and client unassisted claims", () => {
    const earlyHint: DualMasteryHelpRelease = {
      id: "help-tab-a",
      learnerId,
      releasedAt: "2026-11-30T09:00:00.000Z",
      delivered: true,
      serverSequence: 10,
      kind: "hint",
      level: "hinted",
      attemptId: "att-tab-a",
      problemId: "prob-shared",
      conceptKey,
      windowId: "win-1",
    };

    // Learner switches tabs, creates a brand-new attemptId on a different problem in the SAME verification window,
    // and client self-reports declaredAssistance: "independent".
    const recreatedAttempt: DualMasteryAttemptSubmission = {
      attemptId: "att-tab-b-recreated",
      learnerId,
      sessionId: "sess-tab-b",
      problemId: "prob-variant-in-same-window",
      conceptKey,
      windowId: "win-1",
      windowStartedAt: "2026-11-30T08:55:00.000Z",
      firstSubmittedAt: "2026-11-30T09:05:00.000Z",
      serverSequence: 12,
      outcome: "correct",
      verifiedCorrect: true,
      declaredAssistance: "independent",
      delayedTransfer: {
        originSessionId: "sess-prior-day",
        baselineMasteryAt: "2026-11-29T09:00:00.000Z",
        unseenTransferItem: true,
      },
    };

    const evaluated = evaluateDualMasteryAttempt(recreatedAttempt, [earlyHint]);
    expect(evaluated.tier).toBe("E1");
    expect(evaluated.maxAllowedTier).toBe("E1");
    expect(evaluated.track).toBe("process");
    expect(evaluated.countsTowardIndependentMastery).toBe(false);
    expect(evaluated.cappedByPreSubmissionHelp).toBe(true);
    expect(evaluated.triggeringHelpIds).toEqual(["help-tab-a"]);
  });

  it("grants E2 for unassisted verified-correct first attempts, E3 for cross-session delayed unseen transfer, and never retroactively downgrades when viewing explanations AFTER submission", () => {
    const usableAttempt: DualMasteryAttemptSubmission = {
      attemptId: "att-e2",
      learnerId,
      sessionId: "sess-day-1",
      problemId: "prob-e2",
      conceptKey,
      firstSubmittedAt: "2026-11-30T10:00:00.000Z",
      serverSequence: 20,
      outcome: "correct",
      verifiedCorrect: true,
      declaredAssistance: "independent",
    };

    // Background unreleased pre-generation BEFORE submit + full L4 solution viewed AFTER submit.
    const exposures: DualMasteryHelpRelease[] = [
      {
        id: "help-bg-unreleased",
        learnerId,
        releasedAt: null,
        delivered: false,
        kind: "hint",
        level: "hinted",
        attemptId: "att-e2",
        problemId: "prob-e2",
        conceptKey,
      },
      {
        id: "help-post-submit-solution",
        learnerId,
        releasedAt: "2026-11-30T10:02:00.000Z",
        delivered: true,
        serverSequence: 25,
        kind: "solution",
        level: "revealed",
        attemptId: "att-e2",
        problemId: "prob-e2",
        conceptKey,
      },
    ];

    const e2Eval = evaluateDualMasteryAttempt(usableAttempt, exposures);
    expect(e2Eval.tier).toBe("E2");
    expect(e2Eval.track).toBe("independent_mastery");
    expect(e2Eval.countsTowardIndependentMastery).toBe(true);
    expect(e2Eval.postSubmissionHelpIgnored).toBe(true);

    // Cross-session delayed unseen transfer -> E3 (and post-submit explanation on transfer also preserves E3).
    const durableAttempt: DualMasteryAttemptSubmission = {
      attemptId: "att-e3",
      learnerId,
      sessionId: "sess-day-3",
      problemId: "prob-unseen-transfer",
      conceptKey,
      windowStartedAt: "2026-12-02T10:00:00.000Z",
      firstSubmittedAt: "2026-12-02T10:05:00.000Z",
      serverSequence: 50,
      outcome: "correct",
      verifiedCorrect: true,
      declaredAssistance: "independent",
      delayedTransfer: {
        originSessionId: "sess-day-1",
        baselineMasteryAt: "2026-11-30T10:00:00.000Z",
        unseenTransferItem: true,
        minDelayMs: 86_400_000,
      },
    };
    const postTransferSolution: DualMasteryHelpRelease = {
      id: "help-post-e3",
      learnerId,
      releasedAt: "2026-12-02T10:06:00.000Z",
      delivered: true,
      serverSequence: 51,
      kind: "solution",
      level: "revealed",
      attemptId: "att-e3",
      problemId: "prob-unseen-transfer",
      conceptKey,
    };

    const e3Eval = evaluateDualMasteryAttempt(
      durableAttempt,
      [...exposures, postTransferSolution],
      [usableAttempt],
    );
    expect(e3Eval.tier).toBe("E3");
    expect(e3Eval.track).toBe("independent_mastery");
    expect(e3Eval.postSubmissionHelpIgnored).toBe(true);

    // Same-session or already-seen transfer item stays at E2, never promoted to E3.
    const sameSessionEval = evaluateDualMasteryAttempt({
      ...durableAttempt,
      sessionId: "sess-day-1",
    });
    expect(sameSessionEval.tier).toBe("E2");
    expect(sameSessionEval.reasons).toContain("delayed_transfer_same_session");
  });

  it("preserves E3 for delayed unseen transfer without explicit windowStartedAt after post-submission L4 solution on baseline attempt, while still capping same-problem retries and sibling-item window hints at E1", () => {
    const baselineSubmittedAt = "2026-11-30T10:00:00.010Z";
    const cleanSubmission: DualMasteryAttemptSubmission = {
      attemptId: "att-clean-baseline",
      learnerId,
      sessionId: "sess-baseline",
      problemId: "prob-clean-baseline",
      conceptKey: "matrix-rank-clean",
      firstSubmittedAt: baselineSubmittedAt,
      outcome: "correct",
      verifiedCorrect: true,
      declaredAssistance: "independent",
    };

    const cleanHelp: DualMasteryHelpRelease[] = [
      {
        id: "help-l4-after-baseline",
        learnerId,
        releasedAt: "2026-11-30T10:00:00.020Z",
        delivered: true,
        serverSequence: 15,
        kind: "solution",
        level: "revealed",
        origin: "history_solution",
        postSubmissionOnAttempt: true,
        attemptId: cleanSubmission.attemptId,
        problemId: cleanSubmission.problemId,
        conceptKey: "matrix-rank-clean",
      },
      {
        id: "help-unrelated-concept",
        learnerId,
        releasedAt: "2026-11-30T12:00:00.000Z",
        delivered: true,
        serverSequence: 18,
        kind: "hint",
        level: "hinted",
        origin: "assistant",
        postSubmissionOnAttempt: false,
        attemptId: "att-det",
        problemId: "prob-det",
        conceptKey: "determinant",
      },
    ];

    const e2 = evaluateDualMasteryAttempt(cleanSubmission, cleanHelp);
    expect(e2.tier).toBe("E2");
    expect(e2.postSubmissionHelpIgnored).toBe(true);

    // Exact reproduction of opening-teaching-hints.test.ts:513-533 (no windowStartedAt supplied):
    const e3 = evaluateDualMasteryAttempt(
      {
        attemptId: "att-delayed-unseen",
        learnerId,
        sessionId: "sess-next-day",
        problemId: "prob-unseen-next-day",
        conceptKey: "matrix-rank-clean",
        firstSubmittedAt: new Date(Date.parse(baselineSubmittedAt) + 86_400_000).toISOString(),
        outcome: "correct",
        verifiedCorrect: true,
        declaredAssistance: "independent",
        delayedTransfer: {
          originSessionId: cleanSubmission.sessionId,
          baselineMasteryAt: baselineSubmittedAt,
          unseenTransferItem: true,
        },
      },
      cleanHelp,
      [cleanSubmission],
    );
    expect(e3.tier).toBe("E3");
    expect(e3.track).toBe("independent_mastery");

    // Retrying the SAME baseline problem after viewing its L4 solution MUST still cap at E1.
    const sameProblemRetry = evaluateDualMasteryAttempt(
      {
        attemptId: "att-retry-same-prob",
        learnerId,
        sessionId: "sess-next-day",
        problemId: cleanSubmission.problemId,
        conceptKey: "matrix-rank-clean",
        firstSubmittedAt: "2026-12-01T10:00:00.000Z",
        outcome: "correct",
        verifiedCorrect: true,
        declaredAssistance: "independent",
      },
      cleanHelp,
      [cleanSubmission],
    );
    expect(sameProblemRetry.tier).toBe("E1");
    expect(sameProblemRetry.reasons).toContain("prior_answer_revealed_on_item");

    // Sibling problem B in the active concept window after pre-submission hint on problem A MUST cap at E1.
    const siblingEval = evaluateDualMasteryAttempt(
      {
        attemptId: "att-sibling-b",
        learnerId,
        sessionId: "sess-active-window",
        problemId: "prob-sibling-b",
        conceptKey: "matrix-rank-clean",
        firstSubmittedAt: "2026-11-30T11:05:00.000Z",
        outcome: "correct",
        verifiedCorrect: true,
        declaredAssistance: "independent",
      },
      [
        {
          id: "help-sibling-a",
          learnerId,
          releasedAt: "2026-11-30T11:00:00.000Z",
          delivered: true,
          kind: "hint",
          level: "hinted",
          origin: "assistant",
          postSubmissionOnAttempt: false,
          attemptId: "att-sibling-a",
          problemId: "prob-sibling-a",
          conceptKey: "matrix-rank-clean",
        },
      ],
    );
    expect(siblingEval.tier).toBe("E1");
    expect(siblingEval.cappedByPreSubmissionHelp).toBe(true);
  });

  it("enforces PUSH_LIMIT >= 5 distinct independent first attempts (including wrong attempts in denominator!) and strict accuracy > 80% (4/5 does NOT withdraw; 5/5 and 5/6 DO withdraw)", () => {
    expect(PUSH_LIMIT).toBe(5);
    expect(SCAFFOLD_WITHDRAWAL_MIN_ACCURACY_EXCLUSIVE).toBe(0.8);

    const makeIndependent = (idx: number, correct: boolean): DualMasteryAttemptSubmission => ({
      attemptId: `att-${idx}`,
      learnerId,
      sessionId: `sess-${idx}`,
      problemId: `prob-${idx}`,
      conceptKey,
      firstSubmittedAt: new Date(Date.UTC(2026, 10, 30, 10, idx, 0)).toISOString(),
      serverSequence: idx,
      outcome: correct ? "correct" : "incorrect",
      verifiedCorrect: correct,
      declaredAssistance: "independent",
    });

    // 4/4 = 100%, but count = 4 < PUSH_LIMIT (5) -> does NOT withdraw!
    const fourOfFour = evaluateScaffoldWithdrawal({
      learnerId,
      conceptKey,
      submissions: [1, 2, 3, 4].map((i) => makeIndependent(i, true)),
    });
    expect(fourOfFour.independentFirstAttemptCount).toBe(4);
    expect(fourOfFour.withdrawScaffold).toBe(false);

    // 4/5 = 80.0% (4 correct + 1 wrong included in denominator) -> strictly > 80% required -> does NOT withdraw!
    const fourOfFive = evaluateScaffoldWithdrawal({
      learnerId,
      conceptKey,
      submissions: [
        makeIndependent(1, true),
        makeIndependent(2, true),
        makeIndependent(3, true),
        makeIndependent(4, true),
        makeIndependent(5, false),
      ],
    });
    expect(fourOfFive.independentFirstAttemptCount).toBe(5);
    expect(fourOfFive.verifiedCorrectCount).toBe(4);
    expect(fourOfFive.incorrectOrUnverifiedCount).toBe(1);
    expect(fourOfFive.accuracy).toBe(0.8);
    expect(fourOfFive.withdrawScaffold).toBe(false);

    // Retrying prob-5 correctly on a second attempt MUST NOT erase the wrong first attempt or push 4/5 into withdrawal!
    const fourOfFiveWithRetry = evaluateScaffoldWithdrawal({
      learnerId,
      conceptKey,
      submissions: [
        makeIndependent(1, true),
        makeIndependent(2, true),
        makeIndependent(3, true),
        makeIndependent(4, true),
        makeIndependent(5, false),
        {
          ...makeIndependent(6, true),
          attemptId: "att-5-retry",
          problemId: "prob-5",
        },
      ],
    });
    expect(fourOfFiveWithRetry.independentFirstAttemptCount).toBe(5);
    expect(fourOfFiveWithRetry.verifiedCorrectCount).toBe(4);
    expect(fourOfFiveWithRetry.withdrawScaffold).toBe(false);

    // 5/5 = 100% > 80% -> withdraws scaffold!
    const fiveOfFive = evaluateScaffoldWithdrawal({
      learnerId,
      conceptKey,
      submissions: [1, 2, 3, 4, 5].map((i) => makeIndependent(i, true)),
    });
    expect(fiveOfFive.independentFirstAttemptCount).toBe(5);
    expect(fiveOfFive.verifiedCorrectCount).toBe(5);
    expect(fiveOfFive.withdrawScaffold).toBe(true);

    // 5/6 = 83.33% > 80% (with 1 wrong attempt in denominator) -> withdraws scaffold!
    const fiveOfSix = evaluateScaffoldWithdrawal({
      learnerId,
      conceptKey,
      submissions: [
        makeIndependent(1, true),
        makeIndependent(2, false),
        makeIndependent(3, true),
        makeIndependent(4, true),
        makeIndependent(5, true),
        makeIndependent(6, true),
      ],
    });
    expect(fiveOfSix.independentFirstAttemptCount).toBe(6);
    expect(fiveOfSix.verifiedCorrectCount).toBe(5);
    expect(fiveOfSix.incorrectOrUnverifiedCount).toBe(1);
    expect(fiveOfSix.withdrawScaffold).toBe(true);

    // 8/10 = 80.0% exact boundary -> does NOT withdraw!
    const eightOfTen = evaluateScaffoldWithdrawal({
      learnerId,
      conceptKey,
      submissions: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((i) => makeIndependent(i, i <= 8)),
    });
    expect(eightOfTen.accuracy).toBe(0.8);
    expect(eightOfTen.withdrawScaffold).toBe(false);

    // Invalid/missing first timestamp reserves the problemId so a later retry cannot launder into an independent first attempt.
    const invalidFirstThenRetry = evaluateScaffoldWithdrawal({
      learnerId,
      conceptKey,
      submissions: [
        makeIndependent(1, true),
        makeIndependent(2, true),
        makeIndependent(3, true),
        makeIndependent(4, true),
        {
          ...makeIndependent(5, false),
          attemptId: "att-5-invalid-ts",
          firstSubmittedAt: null,
        },
        {
          ...makeIndependent(6, true),
          attemptId: "att-5-retry-valid-ts",
          problemId: "prob-5",
        },
      ],
    });
    expect(invalidFirstThenRetry.independentFirstAttemptCount).toBe(4);
    expect(invalidFirstThenRetry.verifiedCorrectCount).toBe(4);
    expect(invalidFirstThenRetry.withdrawScaffold).toBe(false);
  });
});
