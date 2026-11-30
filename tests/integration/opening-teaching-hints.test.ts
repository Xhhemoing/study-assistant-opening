import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ANTI_PADDING_COUNTERFACTUAL_TRIPLETS, evaluateHumanitiesEcdRubric } from "@aistudy/ai";
import { TEACHING_RESERVED_EXIT_COPY } from "@aistudy/contracts";
import {
  createOpeningAiGradingRepository,
  createOpeningCourseExamRepository,
  createOpeningLearningAttemptRepository,
  createOpeningLearningGoalRepository,
  createOpeningTeachingActivitiesRepository,
  createOpeningTeachingContentRepository,
  createOpeningTeachingHintRepository,
  createOpeningLearningRepository,
  createOpeningLearnerStateService,
  createOpeningStudyExposureRepository,
  createWorkspacePreferencesRepository,
} from "@aistudy/database";
import { nextLearningStep } from "@aistudy/domain";
import {
  PUSH_LIMIT,
  buildDualMasteryLedger,
  evaluateDualMasteryAttempt,
  evaluateScaffoldWithdrawal,
  resolveMisconceptionDiagnosis,
} from "../../packages/domain/src/opening/assistance";
import { createOpeningCourseRouteRepository } from "../../packages/database/src/repositories/opening-course-route";
import { createOpeningCourseRouteRetestRepository } from "../../packages/database/src/repositories/opening-course-route-retest";
import { listReleasedHelpForDualMastery } from "../../packages/database/src/repositories/opening-learning-help";
import { createOpeningAttemptService } from "../../apps/web/src/features/opening/learning/attempt-service";
import { createOpeningFixture, type OpeningFixture } from "./opening-fixture";
import { learningAttemptFixture } from "./opening-learning-attempt-fixture";
import { backupRows } from "./opening-backup-records-fixture";

let fixture: OpeningFixture;
beforeAll(async () => { fixture = await createOpeningFixture(); });
afterAll(async () => { await fixture?.close(); });
const generatedHints = { direction: "先确定列向量是否线性无关。", concept: "矩阵的秩等于线性无关列的最大数量。", firstStep: "将第一列写为 (1,0)，再考察第二列。" };

async function seed(hints: unknown = generatedHints) {
  const base = await learningAttemptFixture(fixture);
  const activity = await createOpeningTeachingActivitiesRepository(fixture.sql).create(fixture.scope, {
    clientKey: randomUUID(), intentKind: "topic", intentSummary: "单位矩阵的秩", courseId: base.courseId, sourceIds: [base.sourceId], createIntent: {},
  });
  const content = createOpeningTeachingContentRepository(fixture.sql), blockId = randomUUID(), answerId = randomUUID();
  const unit = await content.createUnit(fixture.scope, { title: "矩阵秩", blocks: [
    { id: blockId, type: "prompt", content: { text: "求二阶单位矩阵的秩。" } },
    { id: answerId, type: "answer_key", content: { answer: "两列分别为 (1,0) 与 (0,1)，线性无关，所以秩为 2。", hidden: true, hints, citedChunkIds: [base.chunkId] } },
  ] });
  await content.publishActivitySpec(fixture.scope, { activityId: activity.id, teachingUnitId: unit.id, expectedVersion: 0,
    expectedRevisionNumber: unit.currentRevisionNumber, revisionNumber: unit.currentRevisionNumber,
    blockOrder: [{ blockId, position: 0, role: "prompt", blockType: "prompt" }, { blockId: answerId, position: 1, role: "answer_key", blockType: "answer_key" }],
    sourceRefs: [{ sourceId: base.sourceId, chunkId: base.chunkId, version: 1 }],
  });
  const session = await createOpeningLearningRepository(fixture.sql).createSession(fixture.scope, {
    courseId: base.courseId, activityId: activity.id, skillLabel: "矩阵秩", sourceIds: [base.sourceId],
  });
  const attempts = createOpeningAttemptService(fixture.sql);
  const attempt = await attempts.create(fixture.scope, { sessionId: session.id, clientKey: randomUUID(), teachingBlock: { blockId, contentVersion: 1 },
    problem: { sourceId: base.sourceId, chunkId: base.chunkId, stemSnapshot: "求二阶单位矩阵的秩。", artifactKind: "reference_item" } });
  const submit = () => attempts.submit(fixture.scope, attempt.id, { clientKey: randomUUID(), answer: "2", outcome: "unverified", assistance: "independent", verdictSource: "self_report" });
  const read = (level: 1 | 2 | 3 | 4) => createOpeningTeachingHintRepository(fixture.sql).read(fixture.scope, { attemptId: attempt.id, level });
  return { ...base, activity, blockId, answerId, unit, content, attempt, submit, read };
}

describe("generic teaching hint ledger", () => {
  it("restores only released stages with their original receipts, without new exposure or history mutations", async () => {
    const f = await seed(), hints = createOpeningTeachingHintRepository(fixture.sql);
    const readReleased = () => hints.readReleased(fixture.scope, { attemptId: f.attempt.id });
    expect(await readReleased()).toEqual([]);
    const first = await f.read(1);
    const generated = await createOpeningStudyExposureRepository(fixture.sql).generate(fixture.scope, {
      releaseKey: `teaching-hint-v1:${f.attempt.id}:2`,
      contextAnchor: { attemptId: f.attempt.id, itemVersionId: f.attempt.itemVersionId, courseId: f.courseId, activityId: f.activity.id, blockId: f.blockId, contentVersion: 1, purpose: "learning_help" },
      sessionId: f.attempt.sessionId, origin: "assistant", kind: "hint", level: "hinted", supportDomain: "unknown",
    });
    expect(generated.releasedAt).toBeNull();
    const before = await fixture.sql`SELECT id,release_key,released_at,acknowledged_at,history_revision FROM opening_help_exposures WHERE attempt_id=${f.attempt.id} ORDER BY release_key`;
    const [historyBefore] = await fixture.sql`SELECT revision FROM opening_workspace_history_revisions WHERE workspace_id=${fixture.scope.workspaceId}`;
    expect(await readReleased()).toEqual([first]);
    expect(await readReleased()).toEqual([first]);
    const after = await fixture.sql`SELECT id,release_key,released_at,acknowledged_at,history_revision FROM opening_help_exposures WHERE attempt_id=${f.attempt.id} ORDER BY release_key`;
    const [historyAfter] = await fixture.sql`SELECT revision FROM opening_workspace_history_revisions WHERE workspace_id=${fixture.scope.workspaceId}`;
    expect(after).toEqual(before); expect(historyAfter).toEqual(historyBefore);
    expect(JSON.stringify(await readReleased())).not.toContain(generatedHints.concept);
    expect(JSON.stringify(await readReleased())).not.toContain("所以秩为 2");
    const observation = await f.submit();
    const state = await createOpeningLearnerStateService(fixture.sql).read(fixture.scope, { courseId: f.courseId });
    expect(state.features.find(row => row.observationId === observation.id)?.eligibility.independentAttempt).toBe("no");
    const full = await f.read(4);
    expect(await readReleased()).toEqual([first, full]);
    await expect(hints.readReleased(fixture.otherScope, { attemptId: f.attempt.id })).rejects.toMatchObject({ code: "NOT_FOUND" });
    await fixture.sql`UPDATE opening_sources SET version=2 WHERE id=${f.sourceId}`;
    await backupRows(fixture.sql, fixture.scope).chunk(f.sourceId, 2);
    await expect(readReleased()).rejects.toMatchObject({ code: "CONFLICT" });
    await fixture.sql`UPDATE opening_sources SET version=1 WHERE id=${f.sourceId}`;
    await fixture.sql`UPDATE opening_teaching_activities SET content_version=2 WHERE id=${f.activity.id}`;
    await expect(readReleased()).rejects.toMatchObject({ code: "CONFLICT" });
  });
  it.each([false, true])("feeds a graded classroom answer into the next step and preserves help history (hinted=%s)", async hinted => {
    const f = await seed();
    if (hinted) await f.read(1);
    expect(await createOpeningTeachingHintRepository(fixture.sql).readReleased(fixture.scope, { attemptId: f.attempt.id })).toHaveLength(hinted ? 1 : 0);
    const original = await f.submit();
    const grader = createOpeningAiGradingRepository(fixture.sql);
    expect((await grader.context(fixture.scope, { observationId: original.id })).stem).toBe("求二阶单位矩阵的秩。");
    const graded = await grader.apply(fixture.scope, { observationId: original.id }, {
      outcome: "correct", questionMatch: true, confidence: 0.93,
      feedback: "二阶单位矩阵有两个线性无关的列，秩为2。",
      criteria: [{ label: "矩阵秩", verdict: "correct", feedback: "秩为2。" }],
    }, "test-grader");
    const state = await createOpeningLearnerStateService(fixture.sql).read(fixture.scope, { courseId: f.courseId });
    const feature = state.features.find(row => row.observationId === graded.id)!;
    expect(feature.eligibility).toMatchObject({ verifiedCorrect: "unknown", usableForCurrentVersion: "yes", independentAttempt: hinted ? "no" : "yes" });
    expect(state.features.some(row => row.observationId === original.id)).toBe(false);
    const summary = state.summary.find(row => row.requirementKey === graded.requirementKey)!;
    expect(summary).toMatchObject({ sampleCount: 1, status: "needs_check" });
    expect(nextLearningStep({ wantsFullExplanation: false, status: summary.status, observations: [{
      id: graded.id, skillLabel: graded.skillLabel, attemptedAt: graded.submittedAt ?? graded.occurredAt,
      problemId: graded.problemId ?? null, assistance: graded.assistance,
      independentAttempt: feature.eligibility.independentAttempt,
      verifiedCorrect: feature.eligibility.verifiedCorrect, usableForCurrentVersion: feature.eligibility.usableForCurrentVersion,
    }] }).activityKind).toBe("diagnose");
    const [saved] = await fixture.sql`SELECT answer,outcome FROM opening_learning_observations WHERE id=${original.id}`;
    expect(saved).toMatchObject({ answer: "2", outcome: "unverified" });
  });

  it("hides all generated stages until requested and releases each actual stage only once", async () => {
    const f = await seed();
    const init = await f.content.getClientInit(fixture.scope, f.activity.id);
    expect(JSON.stringify(init)).not.toContain(generatedHints.firstStep);
    expect(JSON.stringify(init)).not.toContain("所以秩为 2");
    await expect(f.read(4)).rejects.toMatchObject({ code: "NOT_FOUND" });
    const [first, replay] = await Promise.all([f.read(1), f.read(1)]);
    expect(first.text).toBe(generatedHints.direction);
    expect(first.exposureReceipt.id).toBe(replay.exposureReceipt.id);
    expect(first.exposureReceipt).toMatchObject({ hintStage: 1, initiatedBy: "user", origin: "assistant", supportDomain: "unknown", releasedAt: expect.any(String),
      contextAnchor: { activityId: f.activity.id, blockId: f.blockId, contentVersion: 1, attemptId: f.attempt.id, itemVersionId: f.attempt.itemVersionId } });
    expect(await f.read(2)).toMatchObject({ text: generatedHints.concept, exposureReceipt: { hintStage: 2, initiatedBy: "user" } });
    expect(await f.read(3)).toMatchObject({ text: generatedHints.firstStep, exposureReceipt: { hintStage: 3, initiatedBy: "user" } });
    const rows = await fixture.sql`SELECT level,kind,delivered,release_key FROM opening_help_exposures WHERE attempt_id=${f.attempt.id}`;
    expect(rows).toHaveLength(3);
    expect(rows.every(row => row.level === "hinted" && row.kind === "hint" && row.delivered === true)).toBe(true);
    const observation = await f.submit();
    const state = await createOpeningLearnerStateService(fixture.sql).read(fixture.scope, { courseId: f.courseId });
    expect(state.features.find(row => row.observationId === observation.id)?.eligibility.independentAttempt).toBe("no");
    const full = await f.read(4);
    expect(full).toMatchObject({ level: 4, referenceSourceId: f.sourceId, text: expect.stringContaining("所以秩为 2"),
      exposureReceipt: { hintStage: 4, initiatedBy: "user", origin: "history_solution", contextAnchor: { purpose: "history_solution" } } });
    const old = await f.content.getSubmittedAnswerKey(fixture.scope, f.activity.id, f.blockId, f.attempt.id);
    expect(old).toEqual({ answer: full.text, referenceSourceId: f.sourceId });
    const [count] = await fixture.sql`SELECT count(*)::int AS total FROM opening_help_exposures WHERE attempt_id=${f.attempt.id}`;
    expect(count?.total).toBe(4);
    const refreshed = await createOpeningLearnerStateService(fixture.sql).read(fixture.scope, { courseId: f.courseId });
    expect(refreshed.display.counts.retest).toBe(1);
    const [tasks] = await fixture.sql`SELECT count(*)::int AS total FROM opening_retest_activities WHERE workspace_id=${fixture.scope.workspaceId} AND course_id=${f.courseId}`;
    expect(tasks?.total).toBe(0);
  });

  it("does not fabricate legacy hints and still allows the original answer to be saved", async () => {
    const f = await seed(null);
    await expect(f.read(1)).rejects.toMatchObject({ code: "CONFLICT", message: expect.stringContaining("没有分级提示") });
    expect(await f.submit()).toMatchObject({ attemptId: f.attempt.id });
    expect((await f.read(4)).text).toContain("所以秩为 2");
    const rows = await fixture.sql`SELECT level FROM opening_help_exposures WHERE attempt_id=${f.attempt.id}`;
    expect(rows.map(row => row.level)).toEqual(["revealed"]);
  });

  it("keeps generated-only help independent and shares the post-answer receipt with the old answer entry", async () => {
    const f = await seed(), exposures = createOpeningStudyExposureRepository(fixture.sql);
    const generated = await exposures.generate(fixture.scope, {
      releaseKey: randomUUID(), contextAnchor: { attemptId: f.attempt.id, purpose: "learning_help" },
      origin: "assistant", kind: "hint", level: "hinted", hintStage: 2, initiatedBy: "user",
    });
    expect(generated).toMatchObject({ releasedAt: null, hintStage: 2, initiatedBy: "user", historyRevision: 0 });
    const observation = await f.submit();
    const state = () => createOpeningLearnerStateService(fixture.sql).read(fixture.scope, { courseId: f.courseId });
    expect((await state()).features.find(row => row.observationId === observation.id)?.eligibility.independentAttempt).toBe("yes");
    await f.content.getSubmittedAnswerKey(fixture.scope, f.activity.id, f.blockId, f.attempt.id);
    const full = await f.read(4);
    expect(full.exposureReceipt).toMatchObject({ hintStage: 4, initiatedBy: "user", releasedAt: expect.any(String) });
    expect(await createOpeningTeachingHintRepository(fixture.sql).readReleased(fixture.scope, { attemptId: f.attempt.id })).toEqual([full]);
    expect((await f.read(4)).exposureReceipt).toEqual(full.exposureReceipt);
    expect((await state()).features.find(row => row.observationId === observation.id)?.eligibility.independentAttempt).toBe("yes");
    expect((await fixture.sql`SELECT delivered,released_at FROM opening_help_exposures WHERE id=${generated.id}`)[0]).toMatchObject({ delivered: false, released_at: null });
  });

  it("replays pre-upgrade keys without changing their intent or backfilling released facts", async () => {
    const f = await seed(), exposures = createOpeningStudyExposureRepository(fixture.sql);
    const input = {
      releaseKey: `teaching-hint-v1:${f.attempt.id}:1`,
      contextAnchor: { attemptId: f.attempt.id, itemVersionId: f.attempt.itemVersionId, courseId: f.courseId, activityId: f.activity.id, blockId: f.blockId, contentVersion: 1, purpose: "learning_help" as const },
      sessionId: f.attempt.sessionId, origin: "assistant" as const, kind: "hint" as const, level: "hinted" as const, supportDomain: "unknown" as const,
    };
    const old = await exposures.deliver(fixture.scope, input);
    expect(old).toMatchObject({ hintStage: null, initiatedBy: null });
    expect(await exposures.generate(fixture.scope, { ...input, hintStage: null, initiatedBy: null })).toEqual(old);
    expect((await f.read(1)).exposureReceipt).toEqual(old);
    const [row] = await fixture.sql`SELECT release_intent,hint_stage,initiated_by FROM opening_help_exposures WHERE id=${old.id}`;
    expect(row).toMatchObject({ release_intent: input, hint_stage: null, initiated_by: null });
    const fresh = await exposures.generate(fixture.scope, { ...input, releaseKey: randomUUID(), hintStage: 1, initiatedBy: "user" });
    await expect(exposures.generate(fixture.scope, { ...input, releaseKey: fresh.releaseKey, hintStage: 2, initiatedBy: "user" })).rejects.toMatchObject({ code: "CONFLICT" });
    await expect(exposures.generate(fixture.scope, { ...input, releaseKey: fresh.releaseKey, hintStage: 1, initiatedBy: "assistant" })).rejects.toMatchObject({ code: "CONFLICT" });
  });

  it("fails closed for foreign ownership and changed source/content versions, including prior receipt replays", async () => {
    const f = await seed();
    await expect(createOpeningTeachingHintRepository(fixture.sql).read(fixture.otherScope, { attemptId: f.attempt.id, level: 1 })).rejects.toMatchObject({ code: "NOT_FOUND" });
    const first = await f.read(1);
    await fixture.sql`UPDATE opening_sources SET version=2 WHERE id=${f.sourceId}`;
    await backupRows(fixture.sql, fixture.scope).chunk(f.sourceId, 2);
    await expect(f.read(1)).rejects.toMatchObject({ code: "CONFLICT" });
    await fixture.sql`UPDATE opening_sources SET version=1 WHERE id=${f.sourceId}`;
    await fixture.sql`UPDATE opening_teaching_activities SET content_version=2 WHERE id=${f.activity.id}`;
    await expect(f.read(2)).rejects.toMatchObject({ code: "CONFLICT" });
    await fixture.sql`UPDATE opening_teaching_activities SET content_version=1 WHERE id=${f.activity.id}`;
    await backupRows(fixture.sql, fixture.scope).exclude(f.sourceId);
    await expect(f.read(1)).rejects.toMatchObject({ code: "VALIDATION" });
    const rows = await fixture.sql`SELECT id FROM opening_help_exposures WHERE attempt_id=${f.attempt.id}`;
    expect(rows.map(row => row.id)).toEqual([first.exposureReceipt.id]);
  });

  it("rejects hints, level 4, answer key, and released replay once a course source is marked mock_exam or reference", async () => {
    const f = await seed(), repo = createOpeningTeachingHintRepository(fixture.sql);
    const first = await f.read(1);
    await f.submit();
    await fixture.sql`UPDATE course_asset_memberships SET purpose='practice',updated_at=now()
      WHERE workspace_id=${fixture.scope.workspaceId} AND course_id=${f.courseId} AND asset_id=${f.sourceId}`;
    expect((await repo.read(fixture.scope, { attemptId: f.attempt.id, level: 2 })).text).toBe(generatedHints.concept);
    for (const disallowed of ["mock_exam", "reference"] as const) {
      await fixture.sql`UPDATE course_asset_memberships SET purpose=${disallowed},updated_at=now()
        WHERE workspace_id=${fixture.scope.workspaceId} AND course_id=${f.courseId} AND asset_id=${f.sourceId}`;
      await expect(repo.read(fixture.scope, { attemptId: f.attempt.id, level: 3 })).rejects.toMatchObject({ code: "CONFLICT" });
      await expect(repo.read(fixture.scope, { attemptId: f.attempt.id, level: 4 })).rejects.toMatchObject({ code: "CONFLICT" });
      await expect(repo.readReleased(fixture.scope, { attemptId: f.attempt.id })).rejects.toMatchObject({ code: "CONFLICT" });
      await expect(f.content.getSubmittedAnswerKey(fixture.scope, f.activity.id, f.blockId, f.attempt.id))
        .rejects.toMatchObject({ code: "CONFLICT" });
    }
    const rows = await fixture.sql`SELECT release_key FROM opening_help_exposures WHERE attempt_id=${f.attempt.id} ORDER BY release_key`;
    expect(rows.map(row => row.release_key)).toEqual([first.exposureReceipt.releaseKey, `teaching-hint-v1:${f.attempt.id}:2`]);
  });

  it("blocks exam-only course-exam hints, level 4, answer key, and released replay after mock_exam source change or removal", async () => {
    const base = await learningAttemptFixture(fixture);
    await fixture.sql`UPDATE course_asset_memberships SET role='reference',visibility='private',purpose='mock_exam'
      WHERE workspace_id=${fixture.scope.workspaceId} AND course_id=${base.courseId} AND asset_type='source' AND asset_id=${base.sourceId}`;
    await fixture.sql`UPDATE opening_source_chunks SET text='线性代数期末真题：求二阶单位矩阵的秩。' WHERE id=${base.chunkId}`;
    const exams = createOpeningCourseExamRepository(fixture.sql);
    const ctx = await exams.begin(fixture.scope, base.courseId, { clientKey: randomUUID(), sourceId: base.sourceId, questionCount: 3 });
    const activityId = await exams.complete(fixture.scope, base.courseId, ctx.request.id, {
      title: "线性代数模拟练习",
      topics: [{ label: "矩阵秩", evidenceChunkIds: [base.chunkId] }],
      questions: [1, 2, 3].map(index => ({
        topic: "矩阵秩",
        prompt: `第${index}题：计算二阶单位矩阵的秩并说明理由。`,
        referenceAnswer: "两列线性无关，因此秩等于2。",
        rubric: ["识别线性无关列", "秩等于2"],
        hints: generatedHints,
        evidenceChunkIds: [base.chunkId],
        estimatedMinutes: 5,
      })),
    }, "fixture-model");
    const content = createOpeningTeachingContentRepository(fixture.sql);
    const client = (await content.getClientInit(fixture.scope, activityId))!;
    expect(client.sourceRefs).toEqual([]);
    const prompt = client.blocks.find(block => block.role === "prompt")!;
    const session = await createOpeningLearningRepository(fixture.sql).createSession(fixture.scope, {
      courseId: base.courseId, activityId, skillLabel: "矩阵秩", sourceIds: [],
    });
    const attempts = createOpeningAttemptService(fixture.sql);
    const attempt = await attempts.create(fixture.scope, {
      sessionId: session.id, clientKey: randomUUID(), teachingBlock: { blockId: prompt.blockId, contentVersion: client.contentVersion },
    });
    const repo = createOpeningTeachingHintRepository(fixture.sql);
    const first = await repo.read(fixture.scope, { attemptId: attempt.id, level: 1 });
    expect(first.text).toBe(generatedHints.direction);
    await attempts.submit(fixture.scope, attempt.id, {
      clientKey: randomUUID(), answer: "秩为2", outcome: "unverified", assistance: "independent", verdictSource: "self_report",
    });
    const full = await repo.read(fixture.scope, { attemptId: attempt.id, level: 4 });
    expect(full.text).toContain("秩等于2");
    expect(await repo.readReleased(fixture.scope, { attemptId: attempt.id })).toEqual([first, full]);

    // Repurpose mock_exam -> practice (allowed for normal practice, but exam-only origin requires mock_exam)
    await fixture.sql`UPDATE course_asset_memberships SET purpose='practice',updated_at=now()
      WHERE workspace_id=${fixture.scope.workspaceId} AND course_id=${base.courseId} AND asset_id=${base.sourceId}`;
    for (const level of [1, 2, 3, 4] as const) {
      await expect(repo.read(fixture.scope, { attemptId: attempt.id, level })).rejects.toMatchObject({ code: "CONFLICT" });
    }
    await expect(repo.readReleased(fixture.scope, { attemptId: attempt.id })).rejects.toMatchObject({ code: "CONFLICT" });
    await expect(content.getSubmittedAnswerKey(fixture.scope, activityId, prompt.blockId, attempt.id))
      .rejects.toMatchObject({ code: "CONFLICT" });

    // Restore purpose='mock_exam', then remove the backing course membership entirely
    await fixture.sql`UPDATE course_asset_memberships SET purpose='mock_exam',updated_at=now()
      WHERE workspace_id=${fixture.scope.workspaceId} AND course_id=${base.courseId} AND asset_id=${base.sourceId}`;
    expect(await repo.readReleased(fixture.scope, { attemptId: attempt.id })).toEqual([first, full]);
    await fixture.sql`DELETE FROM course_asset_memberships
      WHERE workspace_id=${fixture.scope.workspaceId} AND course_id=${base.courseId} AND asset_id=${base.sourceId}`;
    for (const level of [1, 2, 3, 4] as const) {
      await expect(repo.read(fixture.scope, { attemptId: attempt.id, level })).rejects.toMatchObject({ code: "CONFLICT" });
    }
    await expect(repo.readReleased(fixture.scope, { attemptId: attempt.id })).rejects.toMatchObject({ code: "CONFLICT" });
    await expect(content.getSubmittedAnswerKey(fixture.scope, activityId, prompt.blockId, attempt.id))
      .rejects.toMatchObject({ code: "CONFLICT" });

    const rows = await fixture.sql`SELECT release_key FROM opening_help_exposures WHERE attempt_id=${attempt.id} ORDER BY release_key`;
    expect(rows.map(row => row.release_key)).toEqual([first.exposureReceipt.releaseKey, full.exposureReceipt.releaseKey]);
  });

  it("enforces L1 -> L2 -> L3 progressive order, rejects skip-level requests with CONFLICT and zero DB writes, and ignores unreleased pre-generations", async () => {
    const f = await seed();
    const exposures = createOpeningStudyExposureRepository(fixture.sql);

    const [historyBefore] = await fixture.sql`SELECT revision FROM opening_workspace_history_revisions WHERE workspace_id=${fixture.scope.workspaceId}`;

    // Skip-level L2 and L3 before L1 must fail with CONFLICT and zero rows written.
    await expect(f.read(2)).rejects.toMatchObject({ code: "CONFLICT" });
    await expect(f.read(3)).rejects.toMatchObject({ code: "CONFLICT" });
    expect(await fixture.sql`SELECT id FROM opening_help_exposures WHERE attempt_id=${f.attempt.id}`).toHaveLength(0);
    const [historyAfterSkip1] = await fixture.sql`SELECT revision FROM opening_workspace_history_revisions WHERE workspace_id=${fixture.scope.workspaceId}`;
    expect(historyAfterSkip1).toEqual(historyBefore);

    // Background pre-generation of L1 (released_at = null) must NOT unlock L2!
    const preGeneratedL1 = await exposures.generate(fixture.scope, {
      releaseKey: `teaching-hint-v1:${f.attempt.id}:1`,
      contextAnchor: {
        attemptId: f.attempt.id,
        itemVersionId: f.attempt.itemVersionId,
        courseId: f.courseId,
        activityId: f.activity.id,
        blockId: f.blockId,
        contentVersion: 1,
        purpose: "learning_help",
      },
      sessionId: f.attempt.sessionId,
      origin: "assistant",
      kind: "hint",
      level: "hinted",
      supportDomain: "unknown",
      hintStage: 1,
      initiatedBy: "user",
    });
    expect(preGeneratedL1.releasedAt).toBeNull();
    await expect(f.read(2)).rejects.toMatchObject({ code: "CONFLICT" });

    // Releasing L1 succeeds, idempotently replays L1, still blocks skipping to L3, then unlocks L2 -> L3.
    const l1 = await f.read(1);
    expect(l1.text).toBe(generatedHints.direction);
    const l1Replay = await f.read(1);
    expect(l1Replay.exposureReceipt.id).toBe(l1.exposureReceipt.id);

    const [historyAfterL1] = await fixture.sql`SELECT revision FROM opening_workspace_history_revisions WHERE workspace_id=${fixture.scope.workspaceId}`;
    await expect(f.read(3)).rejects.toMatchObject({ code: "CONFLICT" });
    const [historyAfterSkip3] = await fixture.sql`SELECT revision FROM opening_workspace_history_revisions WHERE workspace_id=${fixture.scope.workspaceId}`;
    expect(historyAfterSkip3).toEqual(historyAfterL1);

    const l2 = await f.read(2);
    expect(l2.text).toBe(generatedHints.concept);
    const l3 = await f.read(3);
    expect(l3.text).toBe(generatedHints.firstStep);
    expect(l3.text).not.toContain("所以秩为 2");
  });

  it("forbids teaching hints and sealed answers on reserved retest routes even if hints exist, returning only fixed exit copy with hintStage=null", async () => {
    const base = await learningAttemptFixture(fixture);
    const requirementKey = "matrix-rank-retest";
    const content = createOpeningTeachingContentRepository(fixture.sql);
    const attempts = createOpeningAttemptService(fixture.sql);

    const goal = await createOpeningLearningGoalRepository(fixture.sql).create(fixture.scope, {
      clientKey: randomUUID(),
      courseIds: [base.courseId],
      title: "矩阵秩",
      kind: "custom",
      targetDate: null,
      examDate: null,
      weeklyMinutes: 120,
      priority: 1,
      learningMode: "understand",
      successCriteria: "独立求解矩阵秩",
    });
    const route = createOpeningCourseRouteRepository(fixture.sql, {
      compilerEnabled: true,
      exactVerificationEnabled: true,
    });
    const snapshot = await route.confirm(fixture.scope, base.courseId, {
      expectedRevisions: [],
      confirmScope: true,
      requirements: [
        {
          id: randomUUID(),
          stableSkillId: randomUUID(),
          knowledgeNodeId: null,
          requirementKey,
          title: "矩阵秩",
          position: 0,
          mandatory: true,
          goalIds: [goal.id],
          prerequisiteIds: [],
          sourceRefs: [{ sourceId: base.sourceId, sourceVersion: 1, chunkId: base.chunkId }],
          verification: {
            kind: "exact",
            status: "missing",
            exerciseKeys: [],
            rubric: null,
            missingReasons: [],
          },
          origin: "confirmed",
        },
      ],
    });
    const requirement = snapshot.requirements[0]!.requirement;

    const started = await route.start(fixture.scope, base.courseId, {
      goalId: goal.id,
      expectedGoalRevision: 1,
      requirementId: requirement.id,
      expectedRequirementRevision: 1,
      minutes: 20,
      clientKey: randomUUID(),
    });
    if (started.kind !== "ready") throw new Error(JSON.stringify(started));
    const origin = started.activity;

    const baselinePromptId = randomUUID(), baselineAnswerId = randomUUID();
    const baselineUnit = await content.createUnit(fixture.scope, {
      title: "矩阵秩基线",
      blocks: [
        { id: baselinePromptId, type: "prompt", content: { text: "求二阶单位矩阵的秩。", interaction: { kind: "numeric" } } },
        { id: baselineAnswerId, type: "answer_key", content: { text: "2" } },
      ],
    });
    await content.publishActivitySpec(fixture.scope, {
      activityId: origin.id,
      teachingUnitId: baselineUnit.id,
      expectedVersion: 0,
      expectedRevisionNumber: baselineUnit.currentRevisionNumber,
      revisionNumber: baselineUnit.currentRevisionNumber,
      blockOrder: [
        { blockId: baselinePromptId, position: 0, role: "prompt", blockType: "prompt" },
        { blockId: baselineAnswerId, position: 1, role: "answer_key", blockType: "answer_key" },
      ],
      sourceRefs: [{ sourceId: base.sourceId, chunkId: base.chunkId, version: 1 }],
    });
    const baselineSession = await createOpeningLearningRepository(fixture.sql).createSession(fixture.scope, {
      activityId: origin.id,
      courseId: base.courseId,
      sourceIds: [base.sourceId],
      skillLabel: "矩阵秩",
    });
    const baselineAttempt = await createOpeningLearningAttemptRepository(fixture.sql).create(fixture.scope, {
      sessionId: baselineSession.id,
      clientKey: randomUUID(),
      teachingBlock: { blockId: baselinePromptId, contentVersion: 1 },
    });
    const baselineObservation = await attempts.submit(fixture.scope, baselineAttempt.id, {
      clientKey: randomUUID(),
      answer: "2",
      outcome: "unverified",
      assistance: "independent",
      verdictSource: "self_report",
    });
    await fixture.sql`UPDATE opening_learning_attempts SET started_at=started_at-interval '4 days',submitted_at=submitted_at-interval '4 days' WHERE id=${baselineAttempt.id}`;
    await fixture.sql`UPDATE opening_learning_observations SET started_at=started_at-interval '4 days',submitted_at=submitted_at-interval '4 days',recorded_at=recorded_at-interval '4 days',occurred_at=occurred_at-interval '4 days' WHERE id=${baselineObservation.id}`;
    await createWorkspacePreferencesRepository(fixture.sql).setLearningPreferences(fixture.scope, {
      assessmentEnabled: true,
      retestSuggestionsEnabled: true,
      automaticRemindersEnabled: false,
    });
    const retestReceipt = await createOpeningCourseRouteRetestRepository(fixture.sql, {
      exactVerificationEnabled: true,
    }).schedule(fixture.scope, base.courseId, {
      goalId: goal.id,
      expectedGoalRevision: 1,
      activityId: origin.id,
      expectedPathVersion: 1,
      observationId: baselineObservation.id,
      clientKey: randomUUID(),
      minutes: 20,
    });

    const activity = await createOpeningTeachingActivitiesRepository(fixture.sql).create(fixture.scope, {
      clientKey: randomUUID(),
      intentKind: "topic",
      intentSummary: "复测验证题",
      courseId: base.courseId,
      sourceIds: [base.sourceId],
      createIntent: {},
    });
    await fixture.sql`UPDATE opening_teaching_activities SET goal_json=${fixture.sql.json({
      courseRoute: {
        goalId: goal.id,
        goalRevision: 1,
        requirementId: requirement.id,
        requirementRevision: 1,
        stableSkillId: requirement.stableSkillId,
        requirementKey,
        action: "transfer_check",
        retestId: retestReceipt.retestId,
      },
    })} WHERE id=${activity.id}`;

    const blockId = randomUUID(), answerId = randomUUID();
    const unit = await content.createUnit(fixture.scope, {
      title: "矩阵秩保留复测",
      blocks: [
        { id: blockId, type: "prompt", content: { text: "独立复测：求三阶单位矩阵的秩。" } },
        { id: answerId, type: "answer_key", content: { answer: "密封复测答案：秩为 3。", hidden: true, hints: generatedHints, citedChunkIds: [base.chunkId] } },
      ],
    });
    await content.publishActivitySpec(fixture.scope, {
      activityId: activity.id,
      teachingUnitId: unit.id,
      expectedVersion: 0,
      expectedRevisionNumber: unit.currentRevisionNumber,
      revisionNumber: unit.currentRevisionNumber,
      blockOrder: [
        { blockId, position: 0, role: "prompt", blockType: "prompt" },
        { blockId: answerId, position: 1, role: "answer_key", blockType: "answer_key" },
      ],
      sourceRefs: [{ sourceId: base.sourceId, chunkId: base.chunkId, version: 1 }],
    });
    const session = await createOpeningLearningRepository(fixture.sql).createSession(fixture.scope, {
      courseId: base.courseId,
      activityId: activity.id,
      skillLabel: "矩阵秩",
      sourceIds: [base.sourceId],
    });
    const attempt = await attempts.create(fixture.scope, {
      sessionId: session.id,
      clientKey: randomUUID(),
      teachingBlock: { blockId, contentVersion: 1 },
      problem: { sourceId: base.sourceId, chunkId: base.chunkId, stemSnapshot: "独立复测：求三阶单位矩阵的秩。", artifactKind: "reference_item" },
    });
    await fixture.sql`UPDATE opening_learning_attempts SET requirement_key=${requirementKey} WHERE id=${attempt.id}`;

    const repo = createOpeningTeachingHintRepository(fixture.sql);
    await expect(repo.read(fixture.scope, { attemptId: attempt.id, level: 2 })).rejects.toMatchObject({ code: "CONFLICT" });
    await expect(repo.read(fixture.scope, { attemptId: attempt.id, level: 3 })).rejects.toMatchObject({ code: "CONFLICT" });

    const exitReceipt = await repo.read(fixture.scope, { attemptId: attempt.id, level: 1 });
    expect(exitReceipt.text).toBe(TEACHING_RESERVED_EXIT_COPY);
    expect(exitReceipt.exposureReceipt.hintStage).toBeNull();
    expect(JSON.stringify(exitReceipt)).not.toContain(generatedHints.direction);
    expect(JSON.stringify(exitReceipt)).not.toContain("密封复测答案");

    // Idempotent replay of voluntary exit keeps hintStage === null.
    const replayExit = await repo.read(fixture.scope, { attemptId: attempt.id, level: 1 });
    expect(replayExit.exposureReceipt.id).toBe(exitReceipt.exposureReceipt.id);
    expect(replayExit.exposureReceipt.hintStage).toBeNull();

    // Draft submission still converts cleanly to practice and caps evidence at assisted (E1).
    const obs = await attempts.submit(fixture.scope, attempt.id, {
      clientKey: randomUUID(),
      answer: "3",
      outcome: "correct",
      assistance: "independent",
      verdictSource: "self_report",
    });
    await expect(repo.read(fixture.scope, { attemptId: attempt.id, level: 4 })).rejects.toMatchObject({ code: "CONFLICT" });
    const releasedFacts = await listReleasedHelpForDualMastery(fixture.sql, fixture.scope, {
      courseId: base.courseId,
      conceptKey: requirementKey,
      attemptId: attempt.id,
    });
    const dualEval = evaluateDualMasteryAttempt(
      {
        attemptId: attempt.id,
        learnerId: fixture.scope.ownerUserId,
        sessionId: session.id,
        problemId: attempt.problemId,
        conceptKey: requirementKey,
        firstSubmittedAt: obs.submittedAt ?? obs.occurredAt,
        outcome: "correct",
        verifiedCorrect: true,
        declaredAssistance: "independent",
        voluntaryVerificationExit: true,
      },
      releasedFacts,
    );
    expect(dualEval.tier).toBe("E1");
    expect(dualEval.track).toBe("process");
  });

  it("couples server-persisted hint timestamps with dual-mastery ledger E1/E2/E3 tiers, post-submit L4 immunity, and PUSH_LIMIT (>80%)", async () => {
    // Inline isolated fixture (zero shared file touch with PR #545 canary).
    const hintedSeed = await seed();
    await hintedSeed.read(1);
    const hintedObs = await hintedSeed.submit();
    const hintedHelp = await listReleasedHelpForDualMastery(fixture.sql, fixture.scope, {
      courseId: hintedSeed.courseId,
      conceptKey: "matrix-rank",
      problemId: hintedSeed.attempt.problemId,
      attemptId: hintedSeed.attempt.id,
    });

    // Recreated attempt in new tab on same problem/concept window with client-claimed "independent" stays capped at E1.
    const recreatedEval = evaluateDualMasteryAttempt(
      {
        attemptId: randomUUID(),
        learnerId: fixture.scope.ownerUserId,
        sessionId: randomUUID(),
        problemId: hintedSeed.attempt.problemId,
        conceptKey: "matrix-rank",
        firstSubmittedAt: new Date(Date.parse(hintedObs.submittedAt ?? hintedObs.occurredAt) + 5_000).toISOString(),
        outcome: "correct",
        verifiedCorrect: true,
        declaredAssistance: "independent",
      },
      hintedHelp,
    );
    expect(recreatedEval.tier).toBe("E1");
    expect(recreatedEval.track).toBe("process");

    // Sibling problem B in the same concept/activity window also sees problem A's released hint via listReleasedHelpForDualMastery.
    const siblingHelp = await listReleasedHelpForDualMastery(fixture.sql, fixture.scope, {
      courseId: hintedSeed.courseId,
      conceptKey: "matrix-rank",
      activityId: hintedSeed.activity.id,
      problemId: randomUUID(),
      attemptId: randomUUID(),
    });
    const siblingEval = evaluateDualMasteryAttempt(
      {
        attemptId: randomUUID(),
        learnerId: fixture.scope.ownerUserId,
        sessionId: randomUUID(),
        problemId: randomUUID(),
        conceptKey: "matrix-rank",
        firstSubmittedAt: new Date(Date.parse(hintedObs.submittedAt ?? hintedObs.occurredAt) + 10_000).toISOString(),
        outcome: "correct",
        verifiedCorrect: true,
        declaredAssistance: "independent",
      },
      siblingHelp,
    );
    expect(siblingEval.tier).toBe("E1");
    expect(siblingEval.cappedByPreSubmissionHelp).toBe(true);

    // Independent attempt followed by post-submission L4 reference view retains E2 (and cross-session unseen transfer retains E3).
    const cleanSeed = await seed();
    const cleanObs = await cleanSeed.submit();
    await cleanSeed.read(4);
    const cleanHelp = await listReleasedHelpForDualMastery(fixture.sql, fixture.scope, {
      courseId: cleanSeed.courseId,
      conceptKey: "matrix-rank-clean",
      attemptId: cleanSeed.attempt.id,
    });
    const cleanSubmission = {
      attemptId: cleanSeed.attempt.id,
      learnerId: fixture.scope.ownerUserId,
      sessionId: cleanSeed.attempt.sessionId,
      problemId: cleanSeed.attempt.problemId,
      conceptKey: "matrix-rank-clean",
      firstSubmittedAt: cleanObs.submittedAt ?? cleanObs.occurredAt,
      outcome: "correct" as const,
      verifiedCorrect: true,
      declaredAssistance: "independent" as const,
    };
    const e2 = evaluateDualMasteryAttempt(cleanSubmission, cleanHelp);
    expect(e2.tier).toBe("E2");
    expect(e2.postSubmissionHelpIgnored).toBe(true);

    const e3 = evaluateDualMasteryAttempt(
      {
        attemptId: randomUUID(),
        learnerId: fixture.scope.ownerUserId,
        sessionId: randomUUID(),
        problemId: randomUUID(),
        conceptKey: "matrix-rank-clean",
        firstSubmittedAt: new Date(Date.parse(cleanSubmission.firstSubmittedAt) + 86_400_000).toISOString(),
        outcome: "correct",
        verifiedCorrect: true,
        declaredAssistance: "independent",
        delayedTransfer: {
          originSessionId: cleanSeed.attempt.sessionId,
          baselineMasteryAt: cleanSubmission.firstSubmittedAt,
          unseenTransferItem: true,
        },
      },
      cleanHelp,
      [cleanSubmission],
    );
    expect(e3.tier).toBe("E3");

    const ledger = buildDualMasteryLedger({
      learnerId: fixture.scope.ownerUserId,
      conceptKey: "matrix-rank-clean",
      submissions: [cleanSubmission],
      helpReleases: cleanHelp,
    });
    expect(ledger.highestTier).toBe("E2");
    expect(PUSH_LIMIT).toBe(5);
    expect(
      evaluateScaffoldWithdrawal({
        learnerId: fixture.scope.ownerUserId,
        conceptKey: "push-check",
        submissions: [1, 2, 3, 4, 5].map(i => ({
          attemptId: `a-${i}`,
          learnerId: fixture.scope.ownerUserId,
          sessionId: `s-${i}`,
          problemId: `p-${i}`,
          conceptKey: "push-check",
          firstSubmittedAt: new Date(Date.UTC(2026, 10, 30, 12, i)).toISOString(),
          outcome: i <= 4 ? "correct" : "incorrect",
          verifiedCorrect: i <= 4,
          declaredAssistance: "independent",
        })),
      }).withdrawScaffold,
    ).toBe(false);
    expect(
      resolveMisconceptionDiagnosis({
        signals: [{ misconceptionId: "unknown", confidence: 0.5 }],
        knownMisconceptions: [],
      }).promptText,
    ).toBe("你依据哪条信息决定下一步？");
  });
});

describe("humanities ECD evidence-chain rubric", () => {
  const sourcePassage =
    "19世纪末江南市镇丝织业并非单纯受外资挤压而衰落；海关档案记载1895至1905年间太湖流域机坊数量增长近四成，手工业户通过改良铁轮机与包买商信贷网络维持了区域市场份额。";

  it("verifies (Claim, source-verified Evidence, explicit ID-linked Reasoning) triples and awards zero bonus for template padding", () => {
    const concise = evaluateHumanitiesEcdRubric({
      submissionId: "hum-ecd-concise",
      sources: [{ sourceId: "src-jiangnan", text: sourcePassage }],
      claims: [
        { id: "c1", text: "晚清江南丝织手工业通过技术与商业组织调适展现出结构韧性。" },
      ],
      evidences: [
        { id: "e1", sourceId: "src-jiangnan", quote: "1895至1905年间太湖流域机坊数量增长近四成" },
        { id: "e2", sourceId: "src-jiangnan", quote: "通过改良铁轮机与包买商信贷网络维持了区域市场份额" },
      ],
      reasonings: [
        {
          id: "r1",
          text: "机坊数量在十年间增长近四成，直接反驳了单一衰落论，说明本地生产规模仍在扩张。",
          claimIds: ["c1"],
          evidenceIds: ["e1"],
        },
        {
          id: "r2",
          text: "铁轮机技术改良与包买商信贷结合，解释了手工业户得以稳住市场份额的具体机制。",
          claimIds: ["c1"],
          evidenceIds: ["e2"],
        },
      ],
    });

    expect(concise.valid).toBe(true);
    expect(concise.status).toBe("verified");
    expect(concise.verifiedTripleCount).toBe(2);
    expect(concise.normalizedScore).toBe(1);
    expect(concise.band).toBe(9);
    expect(concise.isTemplatePadded).toBe(false);
    expect(concise.countsTowardMastery).toBe(true);
    expect(concise.paddingBonusScore).toBe(0);

    // Append heavy template padding from canonical ANTI_PADDING_COUNTERFACTUAL_TRIPLETS + CJK clichés: zero extra score, mastery excluded!
    const paddedProse = `${ANTI_PADDING_COUNTERFACTUAL_TRIPLETS[0]!.templatePaddedExpansion} 综上所述，不难发现，这是一把双刃剑，扮演着不可或缺的关键角色。`;
    const padded = evaluateHumanitiesEcdRubric({
      submissionId: "hum-ecd-padded",
      sources: [{ sourceId: "src-jiangnan", text: sourcePassage }],
      claims: [{ id: "c1", text: "晚清江南丝织手工业展现出结构韧性。" }],
      evidences: [{ id: "e1", sourceId: "src-jiangnan", quote: "1895至1905年间太湖流域机坊数量增长近四成" }],
      reasonings: [
        {
          id: "r1",
          text: "机坊数量增长支撑了韧性论断。",
          claimIds: ["c1"],
          evidenceIds: ["e1"],
        },
      ],
      proseText: paddedProse,
    });
    const unpaddedSingle = evaluateHumanitiesEcdRubric({
      submissionId: "hum-ecd-single",
      sources: [{ sourceId: "src-jiangnan", text: sourcePassage }],
      claims: [{ id: "c1", text: "晚清江南丝织手工业展现出结构韧性。" }],
      evidences: [{ id: "e1", sourceId: "src-jiangnan", quote: "1895至1905年间太湖流域机坊数量增长近四成" }],
      reasonings: [
        {
          id: "r1",
          text: "机坊数量增长支撑了韧性论断。",
          claimIds: ["c1"],
          evidenceIds: ["e1"],
        },
      ],
    });

    expect(padded.valid).toBe(true);
    expect(padded.isTemplatePadded).toBe(true);
    expect(padded.paddingReport.isTemplatePadded).toBe(true);
    expect(padded.normalizedScore).toBe(unpaddedSingle.normalizedScore);
    expect(padded.band).toBe(unpaddedSingle.band);
    expect(padded.paddingBonusScore).toBe(0);
    expect(padded.countsTowardMastery).toBe(false);

    // Registering the same (sourceId, normalizedQuote) under two distinct evidenceIds for the same claim counts only once.
    const duplicatedQuoteIdentity = evaluateHumanitiesEcdRubric({
      submissionId: "hum-ecd-dup-quote-id",
      sources: [{ sourceId: "src-jiangnan", text: sourcePassage }],
      claims: [{ id: "c1", text: "晚清江南丝织手工业展现出结构韧性。" }],
      evidences: [
        { id: "e1", sourceId: "src-jiangnan", quote: "1895至1905年间太湖流域机坊数量增长近四成" },
        { id: "e2", sourceId: "src-jiangnan", quote: " 1895至1905年间太湖流域机坊数量增长近四成 " },
      ],
      reasonings: [
        { id: "r1", text: "第一段推理引用该统计事实支撑韧性。", claimIds: ["c1"], evidenceIds: ["e1"] },
        { id: "r2", text: "第二段推理重复包装同一条原文引文。", claimIds: ["c1"], evidenceIds: ["e2"] },
      ],
    });
    expect(duplicatedQuoteIdentity.valid).toBe(true);
    expect(duplicatedQuoteIdentity.verifiedTripleCount).toBe(1);
    expect(duplicatedQuoteIdentity.normalizedScore).toBe(0.5);
  });

  it("rejects empty references, duplicate references, dangling IDs, and unverified evidence quotes", () => {
    const emptyRefs = evaluateHumanitiesEcdRubric({
      submissionId: "ecd-empty-refs",
      sourceText: sourcePassage,
      claims: [{ id: "c1", text: "江南丝织业维持了市场份额。" }],
      evidences: [{ id: "e1", quote: "维持了区域市场份额" }],
      reasonings: [{ id: "r1", text: "推理链缺失引用。", claimIds: [], evidenceIds: [""] }],
    });
    expect(emptyRefs.valid).toBe(false);
    expect(emptyRefs.rejectionReasons).toEqual(
      expect.arrayContaining(["empty_claim_reference", "empty_evidence_reference"]),
    );

    const duplicateRefs = evaluateHumanitiesEcdRubric({
      submissionId: "ecd-dup-refs",
      sourceText: sourcePassage,
      claims: [{ id: "c1", text: "江南丝织业维持了市场份额。" }],
      evidences: [{ id: "e1", quote: "维持了区域市场份额" }],
      reasonings: [{ id: "r1", text: "重复引用同一证据。", claimIds: ["c1", "c1"], evidenceIds: ["e1", "e1"] }],
    });
    expect(duplicateRefs.valid).toBe(false);
    expect(duplicateRefs.rejectionReasons).toEqual(
      expect.arrayContaining(["duplicate_claim_reference", "duplicate_evidence_reference"]),
    );

    const danglingRefs = evaluateHumanitiesEcdRubric({
      submissionId: "ecd-dangling-refs",
      sourceText: sourcePassage,
      claims: [{ id: "c1", text: "江南丝织业维持了市场份额。" }],
      evidences: [{ id: "e1", quote: "维持了区域市场份额" }],
      reasonings: [{ id: "r1", text: "引用了不存在的论点与证据。", claimIds: ["c999"], evidenceIds: ["e999"] }],
    });
    expect(danglingRefs.valid).toBe(false);
    expect(danglingRefs.rejectionReasons).toEqual(
      expect.arrayContaining(["dangling_claim_id", "dangling_evidence_id"]),
    );

    const fabricatedQuote = evaluateHumanitiesEcdRubric({
      submissionId: "ecd-fabricated",
      sourceText: sourcePassage,
      claims: [{ id: "c1", text: "江南丝织业全面破产。" }],
      evidences: [{ id: "e1", quote: "所有机坊在1898年全部倒闭停产" }],
      reasonings: [{ id: "r1", text: "依据伪造引文推导。", claimIds: ["c1"], evidenceIds: ["e1"] }],
    });
    expect(fabricatedQuote.valid).toBe(false);
    expect(fabricatedQuote.rejectionReasons).toContain("unverified_evidence_quote");
  });
});
