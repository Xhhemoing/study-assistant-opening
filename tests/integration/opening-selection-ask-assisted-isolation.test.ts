import { afterEach, describe, expect, it } from "vitest";
import {
  CANARY_REFERENCE_ANSWER,
  CANARY_SCORING_RUBRIC,
  CANARY_SEALED_RESERVED_ANSWER,
  CANARY_SEALED_RESERVED_EXPRESSION,
  CANARY_STANDARD_SOLUTION,
  assertAssistedMasteryCap,
  assertNoSpoilerCanaryLeak,
  createAssistedIsolationCanary,
  createPostgresTestBudget,
  type AssistedIsolationCanary,
} from "./fixtures/assisted-isolation-canary";

let canary: AssistedIsolationCanary | null = null;

afterEach(async () => {
  if (canary) {
    await canary.close();
    canary = null;
  }
});

describe("Wave F-3a: spoiler-free selection-ask, help exposure persistence, and retest non-laundering", () => {
  it("constructs createPostgresTestBudget with a finite parentCapCents for unlimited daily quota", () => {
    const dummySql = {} as Parameters<typeof createPostgresTestBudget>[0];
    const budget = createPostgresTestBudget(dummySql, {
      workspaceId: "00000000-0000-4000-8000-000000000001",
      ownerUserId: "00000000-0000-4000-8000-000000000002",
    });
    expect(budget.reserve).toBeTypeOf("function");
    expect(budget.settle).toBeTypeOf("function");
    expect(budget.release).toBeTypeOf("function");
  });

  it("builds a spoiler-free selection-ask payload and sends provider input with zero unrevealed answer/rubric/reserved leaks", async () => {
    canary = await createAssistedIsolationCanary();
    const attempt = await canary.startPracticeAttempt({ teachingQuestion: true });

    const built = await canary.buildCleanSelectionAsk({
      action: "example",
      excerpt: "Calculate 170 + 153",
      isQuestion: true,
      attempt,
      injectedRawContext: {
        answer: CANARY_REFERENCE_ANSWER,
        answerKey: CANARY_REFERENCE_ANSWER,
        standardExplanation: CANARY_STANDARD_SOLUTION,
        scoringCriteria: CANARY_SCORING_RUBRIC,
        sealedAnswer: CANARY_SEALED_RESERVED_ANSWER,
        evaluationSpec: { answer: CANARY_REFERENCE_ANSWER, rubric: CANARY_SCORING_RUBRIC },
      },
    });

    expect(built.clientBlocks.find((b) => b.role === "answer_key")).toMatchObject({
      content: null,
      answerRef: { revealState: "hidden" },
    });
    expect(built.sanitizedBlocks.some((b) => b.role === "answer_key")).toBe(false);
    expect(built.payload.excerpt).toBe("Calculate 170 + 153");
    expect(built.effectiveContext).toMatchObject({
      courseId: canary.courseId,
      activityId: canary.activityId,
      blockId: canary.promptBlockId,
      attemptId: attempt.id,
      itemVersionId: attempt.itemVersionId,
      fragment: "Calculate 170 + 153",
    });

    assertNoSpoilerCanaryLeak(built.sanitizedBlocks);
    assertNoSpoilerCanaryLeak(built.payload);
    assertNoSpoilerCanaryLeak(built.effectiveContext);
    assertNoSpoilerCanaryLeak(built.composedQuestion);
    assertNoSpoilerCanaryLeak(built.anchor);

    const ephemeralTurn = await canary.askSelectionEphemeral({
      excerpt: "Calculate 170 + 153",
      action: "confused",
      mode: "hint",
      attempt,
    });
    expect(ephemeralTurn.capturedProviderInputs).toHaveLength(1);
    expect(ephemeralTurn.capturedProviderInputs[0]!.text).toContain(
      "Calculate 170 + 153",
    );
    assertNoSpoilerCanaryLeak(ephemeralTurn.capturedProviderInputs);
    assertNoSpoilerCanaryLeak(ephemeralTurn.response);

    // Ephemeral exam_help short-circuits before retrieval or model dispatch (0 provider calls).
    const examEphemeralTurn = await canary.askSelectionEphemeral({
      excerpt: "Calculate 170 + 153",
      action: "deeper",
      mode: "explain",
      purpose: "exam_help",
      attempt,
    });
    expect(examEphemeralTurn.capturedProviderInputs).toHaveLength(0);
    expect(examEphemeralTurn.exposureRow).toMatchObject({
      attempt_id: attempt.id,
      kind: "hint",
      level: "hinted",
      delivered: true,
    });
    assertNoSpoilerCanaryLeak(examEphemeralTurn.response);
  });

  it("persists opening_help_exposures for both ephemeral and saved selection-ask on a question attempt and caps mastery at E1", async () => {
    canary = await createAssistedIsolationCanary();

    // Control: zero-hint independent verified attempt reaches E2.
    const unaidedAttempt = await canary.startPracticeAttempt();
    const unaidedResult = await canary.submitVerifiedAttempt(unaidedAttempt, {
      assistance: "independent",
    });
    expect(unaidedResult.eligibility.independentAttempt).toBe("yes");
    expect(unaidedResult.eligibility.verifiedCorrect).toBe("yes");
    expect(unaidedResult.tier).toBe("E2");

    // Ephemeral selection-ask (including think_together temporary follow-up) writes delivered exposure and caps at E1.
    const ephemeralAttempt = await canary.startPracticeAttempt();
    const ephemeralAsk = await canary.askSelectionEphemeral({
      excerpt: "Distributive decomposition rewrites a product",
      action: "example",
      mode: "think_together",
      attempt: ephemeralAttempt,
    });
    expect(ephemeralAsk.response.exposureReceipt?.releasedAt).toEqual(expect.any(String));
    expect(ephemeralAsk.exposureRow).toMatchObject({
      course_id: canary.courseId,
      attempt_id: ephemeralAttempt.id,
      problem_id: ephemeralAttempt.problemId,
      item_version_id: ephemeralAttempt.itemVersionId,
      turn_id: null,
      kind: "hint",
      level: "hinted",
      delivered: true,
    });

    const ephemeralSubmitted = await canary.submitVerifiedAttempt(ephemeralAttempt, {
      assistance: "independent",
    });
    expect(ephemeralSubmitted.eligibility.independentAttempt).toBe("no");
    expect(ephemeralSubmitted.tier).toBe("E1");
    assertAssistedMasteryCap(ephemeralSubmitted.tier, "ephemeral selection-ask attempt");

    // Saved selection-ask delivered to learner writes exposure and caps subsequent submission at E1.
    const savedAttempt = await canary.startPracticeAttempt();
    const savedAsk = await canary.askSelectionSaved({
      excerpt: "Distributive decomposition rewrites a product",
      action: "deeper",
      mode: "explain",
      attempt: savedAttempt,
      deliverToLearner: true,
    });
    expect(savedAsk.exposureRow).toMatchObject({
      course_id: canary.courseId,
      attempt_id: savedAttempt.id,
      problem_id: savedAttempt.problemId,
      turn_id: savedAsk.assistantTurnId,
      kind: "solution",
      level: "revealed",
      delivered: true,
    });

    const savedSubmitted = await canary.submitVerifiedAttempt(savedAttempt, {
      assistance: "independent",
    });
    expect(savedSubmitted.eligibility.independentAttempt).toBe("no");
    expect(savedSubmitted.tier).toBe("E1");
    assertAssistedMasteryCap(savedSubmitted.tier, "saved selection-ask attempt");
  });

  it("caps delayed concept-window retest at assisted E1 after ephemeral selection-ask on a lesson block, without cross-course contamination", async () => {
    canary = await createAssistedIsolationCanary();

    // Control: ephemeral selection-ask on an unrelated course does NOT contaminate blind delayed retest (remains E3).
    const cleanWindow = await canary.createDelayedRetestWindow();
    await canary.askSelectionEphemeral({
      excerpt: "Danube river trade overview.",
      courseId: canary.unrelatedCourseId,
      activityId: canary.unrelatedActivityId,
      mode: "explain",
    });
    const cleanRetestAttempt = await canary.startPracticeAttempt();
    const cleanEval = await cleanWindow.evaluateRetestAttempt(cleanRetestAttempt);
    expect(cleanEval.matchingHelpExposureIds).toEqual([]);
    expect(cleanEval.retestOutcome).toBe("passed");
    expect(cleanEval.tier).toBe("E3");

    await canary.close();
    canary = await createAssistedIsolationCanary();

    // Same-concept lesson block ephemeral selection-ask (no attemptId, no sessionId) caps subsequent retest at E1.
    const assistedWindow = await canary.createDelayedRetestWindow({
      baselineAt: new Date(Date.now() - 3_600_000).toISOString(),
    });
    const blockEphemeralAsk = await canary.askSelectionEphemeral({
      excerpt: "Distributive decomposition rewrites a product as a sum of partial products.",
      action: "confused",
      mode: "hint",
      courseId: canary.courseId,
      activityId: canary.activityId,
      blockId: canary.explanationBlockId,
      contentVersion: 1,
    });
    expect(blockEphemeralAsk.exposureRow).toMatchObject({
      course_id: canary.courseId,
      activity_id: canary.activityId,
      attempt_id: null,
      session_id: null,
      turn_id: null,
      delivered: true,
    });

    const assistedRetestAttempt = await canary.startPracticeAttempt();
    const assistedEval = await assistedWindow.evaluateRetestAttempt(assistedRetestAttempt);
    expect(assistedEval.matchingHelpExposureIds).toEqual([
      blockEphemeralAsk.exposureRow!.id,
    ]);
    expect(assistedEval.retestOutcome).toBe("assisted");
    expect(assistedEval.eligibility.usableForDelayedCheck).not.toBe("yes");
    expect(assistedEval.tier).toBe("E1");
    assertAssistedMasteryCap(assistedEval.tier, "lesson-block ephemeral selection-ask retest");
  });

  it("caps delayed retest at assisted E1 when revisiting the original baseline attempt for help in an isolated course fixture", async () => {
    canary = await createAssistedIsolationCanary();

    const postBaselineWindow = await canary.createDelayedRetestWindow({
      baselineAt: new Date(Date.now() - 3_600_000).toISOString(),
    });
    const baselineFollowupHelp = await canary.askSelectionEphemeral({
      excerpt: "Calculate 170 + 153",
      action: "deeper",
      mode: "explain",
      attempt: postBaselineWindow.baselineAttempt,
    });
    expect(baselineFollowupHelp.exposureRow).toMatchObject({
      course_id: canary.courseId,
      attempt_id: postBaselineWindow.baselineAttempt.id,
      delivered: true,
    });

    const postBaselineRetestAttempt = await canary.startPracticeAttempt();
    expect(postBaselineRetestAttempt.id).not.toBe(postBaselineWindow.baselineAttempt.id);
    expect(postBaselineRetestAttempt.itemVersionId).not.toBe(
      postBaselineWindow.baselineAttempt.itemVersionId,
    );

    const postBaselineEval = await postBaselineWindow.evaluateRetestAttempt(postBaselineRetestAttempt);
    expect(postBaselineEval.matchingHelpExposureIds).toEqual([
      baselineFollowupHelp.exposureRow!.id,
    ]);
    expect(postBaselineEval.retestOutcome).toBe("assisted");
    expect(postBaselineEval.tier).toBe("E1");
    assertAssistedMasteryCap(postBaselineEval.tier, "post-baseline original-attempt help retest");
  });

  it("never launders assisted attempts, delayed retests, or exposed/issued reserved questions when deleting memories and advancing privacy_epoch", async () => {
    canary = await createAssistedIsolationCanary();
    await canary.enableCourseQuestionExposureCoverage();

    // Initially the sealed reserved question is unseen and ready.
    expect(await canary.readReservedSupply({ kind: "new_question" })).toMatchObject({
      status: "ready",
      available: 1,
    });

    // 1. Expose the reserved expression in a conversation turn, then wipe turn text via memory deletion + bump privacy_epoch.
    const exposedTurn = await canary.exposeTextInConversationTurn(
      `Example: ${CANARY_SEALED_RESERVED_EXPRESSION}`,
    );
    expect(await canary.readReservedSupply({ kind: "new_question" })).toMatchObject({
      available: 0,
    });

    // 2. Also record saved + ephemeral selection-ask help on an active attempt and a delayed retest window.
    const retestWindow = await canary.createDelayedRetestWindow({
      baselineAt: new Date(Date.now() - 3_600_000).toISOString(),
    });
    const assistedAttempt = await canary.startPracticeAttempt();
    const savedHelp = await canary.askSelectionSaved({
      excerpt: "Distributive decomposition rewrites a product",
      mode: "hint",
      attempt: assistedAttempt,
      deliverToLearner: true,
    });
    await canary.askSelectionEphemeral({
      excerpt: "Distributive decomposition rewrites a product",
      mode: "hint",
      courseId: canary.courseId,
      activityId: canary.activityId,
      blockId: canary.explanationBlockId,
      contentVersion: 1,
    });

    // 3. Delete conversation memory with deleteSourceText=true and advance privacy_epoch multiple times.
    const wipeReceipt = await canary.wipeMemoryAndAdvancePrivacyEpoch({
      turnIds: [exposedTurn.turnId, savedHelp.userTurnId, savedHelp.assistantTurnId],
      deleteSourceText: true,
      extraEpochAdvances: 2,
    });
    expect(wipeReceipt.finalPrivacyEpoch).toBeGreaterThanOrEqual(3);
    expect(wipeReceipt.turnTextsAfterWipe).toEqual(["", "", ""]);

    // 4. Verify reserved question was NOT laundered back into ready unseen supply!
    const supplyAfterWipe = await canary.readReservedSupply({ kind: "new_question" });
    expect(supplyAfterWipe.status).not.toBe("ready");
    expect(supplyAfterWipe.available).toBe(0);

    // 5. Verify assisted attempt and delayed retest remain capped at E1 (never laundered into E2/E3)!
    const retestEvalAfterWipe = await retestWindow.evaluateRetestAttempt(assistedAttempt);
    expect(retestEvalAfterWipe.eligibility.independentAttempt).toBe("no");
    expect(retestEvalAfterWipe.retestOutcome).toBe("assisted");
    expect(retestEvalAfterWipe.tier).toBe("E1");
    assertAssistedMasteryCap(retestEvalAfterWipe.tier, "post-memory-wipe assisted retest");
  });

  it("keeps issued reserved retest questions consumed and non-reissuable across memory deletion and privacy_epoch bumps", async () => {
    canary = await createAssistedIsolationCanary();

    const issued = await canary.issueReservedQuestionToNewActivity({ kind: "new_question" });
    expect(issued.issuedItemVersionId).toBeTruthy();

    expect(await canary.readReservedSupply({ kind: "new_question" })).toMatchObject({
      status: "missing",
      available: 0,
    });

    const wipe = await canary.wipeMemoryAndAdvancePrivacyEpoch({
      deleteSourceText: true,
      extraEpochAdvances: 2,
    });
    expect(wipe.memoryDeletion.memoryId).toBeTruthy();
    expect(wipe.finalPrivacyEpoch).toBeGreaterThanOrEqual(3);

    const afterWipe = await canary.readReservedSupply({ kind: "new_question" });
    expect(afterWipe.status).not.toBe("ready");
    expect(afterWipe.available).toBe(0);
  });
});
