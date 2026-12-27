import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createOpeningTutorLearnerContextRepository, createOpeningKnowledgeRepository, createOpeningLearningGoalRepository, createOpeningLearningRepository, createOpeningTeachingContentRepository,
  createOpeningLearningAttemptRepository, createWorkspacePreferencesRepository, createOpeningCourseReadySourcesRepository, createOpeningTeachingActivitiesRepository } from "@aistudy/database";
import { createCourseRouteService } from "../../apps/web/src/features/opening/teaching/course-route-service";
import { createOpeningAttemptService } from "../../apps/web/src/features/opening/learning/attempt-service";
import { createInlineAttemptPreparation } from "../../apps/web/src/features/opening/teaching/inline-attempt-prepare";
import { createInlineAttemptSubmission } from "../../apps/web/src/features/opening/teaching/inline-attempt-submission";
import { createOpeningCourseRouteRepository } from "../../packages/database/src/repositories/opening-course-route";
import { createOpeningCourseRouteRetestRepository } from "../../packages/database/src/repositories/opening-course-route-retest";
import { createOpeningContentDeliveryRepository } from "../../packages/database/src/repositories/opening-content-delivery";
import { saveOpeningReservedCandidates } from "../../packages/database/src/repositories/opening-course-reserved-selection";
import * as exposure from "../../packages/database/src/repositories/opening-course-question-exposure";
import * as starts from "../../packages/database/src/repositories/opening-course-route-reserved-start";
import { readOpeningLearningCapacity } from "../../packages/database/src/repositories/opening-learning-capacity";
import { createOpeningFixture, type OpeningFixture } from "./opening-fixture";
import { backupRows } from "./opening-backup-records-fixture";
import { activitySpecClientInitSchema, courseRouteActionResultSchema, uuidSchema,
  type CourseRouteActionResult, type CourseRouteStart, type TeachingActivity } from "@aistudy/contracts";

let f: OpeningFixture;
beforeEach(async () => { f = await createOpeningFixture(); });
afterEach(async () => { vi.restoreAllMocks(); await f?.close(); });
const ready = (result: CourseRouteActionResult) => {
  expect(result.kind).toBe("ready");
  if (result.kind !== "ready") throw new Error(JSON.stringify(result));
  return result;
};
// Only explicit metadata paths may contain answer-like digits inside UUIDs.
// Never exempt UUID-shaped strings in prompt bodies, feedback, hints or checkpoints.
function assertNoPrivateKey(value: unknown, answer: string, path = ''): void {
  if (typeof value === 'string') {
    const metadata = /^(result\.requirementId|result\.activity\.(id|workspaceId|ownerUserId|courseId|sourceIds\.\d+)|init\.(id|activityId|teachingUnitId|documentId)|init\.(blocks|blockOrder)\.\d+\.blockId|init\.sourceRefs\.\d+\.(sourceId|chunkId)|serverEvaluation\.(observationId|attemptId|problemId|itemVersionId))$/;
    if (metadata.test(path) && uuidSchema.safeParse(value).success) return;
    const href = path === 'result.href' ? /^\/opening\/courses\/([^/]+)\/study\?activity=(.+)$/.exec(value) : null;
    if (href && uuidSchema.safeParse(href[1]).success && uuidSchema.safeParse(href[2]).success) return;
    if (path === 'result.activity.clientKey' && value.startsWith('course-route-task:')
      && uuidSchema.safeParse(value.slice('course-route-task:'.length)).success) return;
    expect(value, path).not.toContain(answer);
  } else if (typeof value === 'number') expect(String(value), path).not.toContain(answer);
  else if (Array.isArray(value)) value.forEach((entry, index) => assertNoPrivateKey(entry, answer, `${path}.${index}`));
  else if (value && typeof value === 'object') for (const [key, entry] of Object.entries(value)) {
    expect(key, `${path}.${key}`).not.toMatch(/^(?:answer|key)(?:$|_|[A-Z])/);
    expect(key, path).not.toContain(answer);
    assertNoPrivateKey(entry, answer, path ? `${path}.${key}` : key);
  }
}
function assertPrivatePromptOnly(result: unknown, init: unknown, answer: string) {
  // Parse the original values, not a stripped/projected copy: unknown API fields
  // must still fail even if their value does not contain the answer's digits.
  courseRouteActionResultSchema.parse(result);
  activitySpecClientInitSchema.parse(init);
  assertNoPrivateKey({ result, init }, answer);
}
// Real service, database, private admission and exposure history; no model calls.
async function setup(candidate = { text: '137*19', answer: '2603' }, withSiblingRequirement = false) {

  const rows = backupRows(f.sql, f.scope), sourceId = await rows.source("uploaded", 1), chunkId = randomUUID(), courseId = randomUUID();
  await f.sql`UPDATE opening_sources SET mime='text/plain' WHERE id=${sourceId}`;
  await f.sql`INSERT INTO opening_source_chunks(id,source_id,source_version,page,text) VALUES(${chunkId},${sourceId},1,1,'Rational arithmetic.')`;
  await f.sql`INSERT INTO courses(id,workspace_id,title,slug) VALUES(${courseId},${f.scope.workspaceId},'Arithmetic',${courseId})`;
  await f.sql`INSERT INTO course_asset_memberships(workspace_id,course_id,asset_type,asset_id,role,visibility)
    VALUES(${f.scope.workspaceId},${courseId},'source',${sourceId},'core','course')`;

  const goal = await createOpeningLearningGoalRepository(f.sql).create(f.scope, { clientKey: randomUUID(), courseIds: [courseId], title: 'Arithmetic', kind: 'custom',
    targetDate: null, examDate: null, weeklyMinutes: 120, priority: 1, learningMode: 'understand', successCriteria: 'Independent arithmetic' });
  const route = createOpeningCourseRouteRepository(f.sql, { compilerEnabled: true, exactVerificationEnabled: true });

  const requirementKeys = withSiblingRequirement ? ['arithmetic', 'addition'] : ['arithmetic'];
  const snapshot = await route.confirm(f.scope, courseId, { expectedRevisions: [], confirmScope: true,
    requirements: requirementKeys.map((requirementKey, position) => ({ id: randomUUID(), stableSkillId: randomUUID(),
      knowledgeNodeId: null, requirementKey, title: requirementKey === 'arithmetic' ? 'Arithmetic' : 'Addition', position, mandatory: true,
      goalIds: [goal.id], prerequisiteIds: [], sourceRefs: [{ sourceId, sourceVersion: 1, chunkId }],
      verification: { kind: 'exact', status: 'missing', exerciseKeys: [], rubric: null, missingReasons: [] }, origin: 'confirmed' })) });
  const requirement = snapshot.requirements[0]!.requirement;
  const base: CourseRouteStart = { goalId: goal.id, expectedGoalRevision: 1, requirementId: requirement.id, expectedRequirementRevision: 1, minutes: 20, clientKey: randomUUID() };

  const origin = ready(await route.start(f.scope, courseId, base)).activity;

  await publishBaseline(origin, sourceId);

  const { attempt, observation } = await submitBaseline(origin, courseId, sourceId, 'Arithmetic');

  await f.sql`UPDATE opening_learning_attempts SET started_at=started_at-interval '4 days',submitted_at=submitted_at-interval '4 days' WHERE id=${attempt.id}`;
  await f.sql`UPDATE opening_learning_observations SET started_at=started_at-interval '4 days',submitted_at=submitted_at-interval '4 days',recorded_at=recorded_at-interval '4 days',occurred_at=occurred_at-interval '4 days' WHERE id=${observation.id}`;
  await createWorkspacePreferencesRepository(f.sql).setLearningPreferences(f.scope, { assessmentEnabled: true, retestSuggestionsEnabled: true, automaticRemindersEnabled: false });
  const retests = createOpeningCourseRouteRetestRepository(f.sql, { exactVerificationEnabled: true });

  const receipt = await retests.schedule(f.scope, courseId, { goalId: goal.id, expectedGoalRevision: 1, activityId: origin.id, expectedPathVersion: 1, observationId: observation.id, clientKey: randomUUID(), minutes: 20 });

  const task = await retests.readTask(f.scope, courseId, receipt.taskId);
  if (!task.managed) throw new Error('missing managed task');
  const input = { ...base, taskId: task.taskId, expectedTaskVersion: task.expectedTaskVersion, clientKey: randomUUID() };

  const purposes = createOpeningCourseReadySourcesRepository(f.sql), pin = await purposes.readSourcePurposePin(f.scope, { activityId: origin.id, materialUse: 'teaching' });

  await saveOpeningReservedCandidates(f.sql, f.scope, origin.id, [{ ...candidate, interaction: { kind: 'numeric' } }],
    { assertPinnedContext: tx => purposes.assertSourcePurposePin(f.scope, pin, tx) });
  const service = createCourseRouteService(f.sql, { OPENING_TEACHING_COMPILER_ENABLED: '1' });

  const capacityBefore = await readOpeningLearningCapacity(f.sql, f.scope);
  return { courseId, sourceId, requirement, origin, input, service, capacityBefore, route, observation,
    siblingRequirement: snapshot.requirements.find(entry => entry.requirement.requirementKey === 'addition')?.requirement };
}
async function submitBaseline(activity: TeachingActivity, courseId: string, sourceId: string, skillLabel: string) {
  const session = await createOpeningLearningRepository(f.sql).createSession(f.scope, { activityId: activity.id, courseId, sourceIds: [sourceId], skillLabel });
  const spec = (await createOpeningTeachingContentRepository(f.sql).getActivitySpec(f.scope, activity.id))!;
  const attempt = await createOpeningLearningAttemptRepository(f.sql).create(f.scope, { sessionId: session.id,
    clientKey: randomUUID(), teachingBlock: { blockId: spec.blockOrder[0]!.blockId, contentVersion: 1 } });
  const observation = await createOpeningAttemptService(f.sql).submit(f.scope, attempt.id, {
    clientKey: randomUUID(), answer: '7', outcome: 'unverified', assistance: 'independent', verdictSource: 'self_report',
  });
  return { attempt, observation };
}
async function publishBaseline(activity: TeachingActivity, sourceId: string, question = { text: '3+4', answer: '7' }) {
  const documentId = randomUUID(), revisionId = randomUUID(), unitId = randomUUID(), prompt = randomUUID(), answer = randomUUID();
  const blocks = [{ id: prompt, type: 'prompt', position: 0, content: { text: question.text, interaction: { kind: 'numeric' } } },
    { id: answer, type: 'answer_key', position: 1, content: { text: question.answer } }];
  await f.sql`INSERT INTO library_documents(id,workspace_id,title,lifecycle,current_revision_number) VALUES(${documentId},${f.scope.workspaceId},'Baseline','published',1)`;
  await f.sql`INSERT INTO library_revisions(id,workspace_id,document_id,revision_number,title,lifecycle,reason,blocks) VALUES(${revisionId},${f.scope.workspaceId},${documentId},1,'Baseline','published','fixture',${f.sql.json(blocks)})`;
  for (const block of blocks) await f.sql`INSERT INTO library_blocks(id,workspace_id,document_id,type,position,content) VALUES(${block.id},${f.scope.workspaceId},${documentId},${block.type},${block.position},${f.sql.json(block.content)})`;
  await f.sql`INSERT INTO opening_teaching_units(id,workspace_id,owner_user_id,title,document_id,current_revision_number) VALUES(${unitId},${f.scope.workspaceId},${f.scope.ownerUserId},'Baseline',${documentId},1)`;
  await f.sql`INSERT INTO opening_teaching_activity_specs(id,workspace_id,owner_user_id,activity_id,teaching_unit_id,document_id,revision_number,block_order,source_refs,version)
    VALUES(${randomUUID()},${f.scope.workspaceId},${f.scope.ownerUserId},${activity.id},${unitId},${documentId},1,
    ${f.sql.json([{ blockId: prompt, blockType: 'prompt', role: 'prompt', position: 0 }, { blockId: answer, blockType: 'answer_key', role: 'answer_key', position: 1 }])},${f.sql.json([{ sourceId, version: 1 }])},1)`;
  await f.sql`UPDATE opening_teaching_activities SET content_version=1,generate_status='needs_check' WHERE id=${activity.id}`;
}
async function noPublication(x: Awaited<ReturnType<typeof setup>>) {
  expect(await f.sql`SELECT id FROM opening_teaching_activities WHERE course_id=${x.courseId}`).toHaveLength(1);
  expect(await f.sql`SELECT state FROM opening_course_reserved_questions WHERE course_id=${x.courseId}`).toEqual([{ state: 'available' }]);
  expect(await f.sql`SELECT id FROM opening_learning_attempts WHERE course_id=${x.courseId}`).toHaveLength(1);
  expect(await f.sql`SELECT id FROM library_revisions WHERE workspace_id=${f.scope.workspaceId}`).toHaveLength(1);
  expect((await readOpeningLearningCapacity(f.sql, f.scope)).usedMinutes).toBe(x.capacityBefore.usedMinutes);
}
it.each(['missing', 'invalidated'] as const)('real service compiles ordinary practice for %s history without consuming a private question', async coverage => {
  const x = await setup();
  if (coverage === 'missing') await f.sql`DELETE FROM opening_course_question_exposure_coverage WHERE workspace_id=${f.scope.workspaceId}`;
  else await f.sql`UPDATE opening_course_question_exposure_coverage SET invalidated=true WHERE workspace_id=${f.scope.workspaceId}`;
  const practice = ready(await x.service.start(f.scope, x.courseId, x.input)).activity;
  expect(practice.generateStatus).toBe('queued');
  expect(ready(await x.service.start(f.scope, x.courseId, x.input)).activity.id).toBe(practice.id);
  expect(await f.sql`SELECT id FROM opening_jobs WHERE kind='compile-teaching-unit' AND payload->>'activityId'=${practice.id}`).toHaveLength(1);
  expect(await f.sql`SELECT state FROM opening_course_reserved_questions WHERE course_id=${x.courseId}`).toEqual([{ state: 'available' }]);
  expect(await f.sql`SELECT id FROM library_revisions WHERE workspace_id=${f.scope.workspaceId}`).toHaveLength(1);
  expect(await f.sql`SELECT surface_key FROM opening_course_question_exposures WHERE workspace_id=${f.scope.workspaceId} AND kind='presented'`).toHaveLength(0);
  await publishBaseline(practice, x.sourceId, { text: '12-5', answer: '7' });
  const spec = (await createOpeningTeachingContentRepository(f.sql).getClientInit(f.scope, practice.id))!;
  const session = await createOpeningLearningRepository(f.sql).createSession(f.scope, { courseId: x.courseId, activityId: practice.id, sourceIds: [x.sourceId], skillLabel: 'Arithmetic' });
  const service = createOpeningAttemptService(f.sql);
  const attempt = await service.create(f.scope, { sessionId: session.id, clientKey: randomUUID(), teachingBlock: { blockId: spec.blockOrder[0]!.blockId, contentVersion: 1 } });
  const observation = await service.submit(f.scope, attempt.id, { clientKey: randomUUID(), answer: '7', outcome: 'unverified', assistance: 'independent', verdictSource: 'self_report' });
  expect(observation).toMatchObject({ assistance: 'independent', outcome: 'correct',
    eligibility: { independentAttempt: 'yes', usableForDelayedCheck: 'no' } });
  expect((await x.service.read(f.scope, x.courseId)).requirements[0]!.delayedCheck?.status).toBe('insufficient_evidence');
});
it.each(['\uFEFF求值 42', '\uFEFF设x 42', 'calculate设x'])('does not issue private supply after %j is replaced before the first scan', async text => {
  const x = await setup();
  const rows = backupRows(f.sql, f.scope), id = randomUUID();
  const [coverage] = await f.sql`SELECT complete FROM opening_course_question_exposure_coverage WHERE workspace_id=${f.scope.workspaceId}`;
  expect(coverage).toEqual({ complete: false });
  await f.sql`INSERT INTO opening_turns(id,workspace_id,conversation_id,role,text,mode,status,source_ids,source_versions)
    VALUES(${id},${f.scope.workspaceId},${await rows.conversation()},'assistant',${text},'hint','complete','{}','{}')`;
  await f.sql`UPDATE opening_turns SET text='Reworded explanation' WHERE id=${id}`;
  expect((await x.service.read(f.scope, x.courseId)).requirements[0]!.reservedSupply).toMatchObject({ status: 'unknown', available: 0 });
  const practice = ready(await x.service.start(f.scope, x.courseId, x.input)).activity;
  expect(practice.generateStatus).toBe('queued');
  expect(await f.sql`SELECT state FROM opening_course_reserved_questions WHERE course_id=${x.courseId}`).toEqual([{ state: 'available' }]);
  expect(await f.sql`SELECT id FROM opening_learning_attempts WHERE activity_id=${practice.id}`).toHaveLength(0);
});
it.each([['2603', 'correct'], ['2604', 'incorrect'], ['not a number', 'unverified']] as const)('real caller grades %s as %s after durable prompt-only issuance', async (submitted, expected) => {
  const x = await setup();
  const result = ready(await x.service.start(f.scope, x.courseId, x.input));
  expect(result.activity.contentVersion).toBe(1);
  expect(await f.sql`SELECT state FROM opening_course_reserved_questions WHERE course_id=${x.courseId}`).toEqual([{ state: 'issued' }]);
  const init = await createOpeningTeachingContentRepository(f.sql).getClientInit(f.scope, result.activity.id);
  expect(init?.blocks[0]?.content).toMatchObject({ text: '137*19' });
  assertPrivatePromptOnly(result, init, '2603');
  const [attempt] = await f.sql`SELECT a.id,a.requirement_key,v.evaluation_spec FROM opening_learning_attempts a
    JOIN opening_learning_item_versions v ON v.id=a.item_version_id WHERE a.activity_id=${result.activity.id}`;
  expect(attempt).toMatchObject({ requirement_key: 'arithmetic', evaluation_spec: { courseRequirement: {
    id: x.requirement.id, revision: 1, stableSkillId: x.requirement.stableSkillId, requirementKey: 'arithmetic' } } });
  const canonical = await createOpeningLearningAttemptRepository(f.sql).get(f.scope, String(attempt!.id));
  expect(canonical?.reservedRetestQualification).toMatchObject({ eligible: false,
    reasons: expect.arrayContaining([{ code: 'independent_blind_solve_missing', message: expect.any(String) }]) });
  assertNoPrivateKey(canonical?.reservedRetestQualification, '2603');
  expect(await f.sql`SELECT id FROM opening_learning_observations WHERE course_id=${x.courseId}`).toHaveLength(1); // issuance alone is no mastery evidence
  const answer = await createOpeningAttemptService(f.sql).submit(f.scope, String(attempt!.id), {
    clientKey: randomUUID(), answer: submitted, outcome: 'unverified', assistance: 'independent', verdictSource: 'self_report' });
  expect(answer.retestId).toBeTruthy();
  expect(answer.outcome).toBe(expected);
  if (expected !== 'unverified') {
    expect(answer).toMatchObject({ verdictSource: 'deterministic', assistance: 'independent', eligibility: { independentAttempt: 'yes' } });
    expect((await createOpeningLearningAttemptRepository(f.sql).get(f.scope, String(attempt!.id)))?.reservedRetestQualification).toEqual({ eligible: true, reasons: [] });
    expect(answer.eligibility?.usableForDelayedCheck).toBe(expected === 'correct' ? 'yes' : 'no');
    expect(answer.serverEvaluation).toMatchObject({ decision: expected, evaluatorVersion: 'teaching-key-exact-v1' });
    assertNoPrivateKey({ serverEvaluation: answer.serverEvaluation }, '2603');
    if (expected === 'correct') {
      const status = async () => (await x.service.read(f.scope, x.courseId)).requirements[0]!.delayedCheck?.status;
      expect(await status()).toBe('passed');
      const tutor = await createOpeningTutorLearnerContextRepository(f.sql).read(f.scope, { courseId: x.courseId, sourceIds: [x.sourceId] });
      expect(tutor?.recentPractice?.[0]).toMatchObject({ latest: 'independent_correct', delayedCheck: true });
      await f.sql`UPDATE opening_learning_eligibility SET usable_for_delayed_check='no'
        WHERE workspace_id=${f.scope.workspaceId} AND head_observation_id=${answer.id}`;
      expect(await status()).toBe('passed');
      await f.sql`DELETE FROM opening_learning_eligibility WHERE workspace_id=${f.scope.workspaceId} AND head_observation_id=${answer.id}`;
      expect(await status()).toBe('passed');
    }
  }
  const feedback = await createOpeningTeachingContentRepository(f.sql).getClientInit(f.scope, result.activity.id);
  assertPrivatePromptOnly(result, feedback, '2603');
});
it('real inline preparation and submission resume the sole issued attempt and qualifies the first unaided inline answer', async () => {
  const x = await setup(), issued = ready(await x.service.start(f.scope, x.courseId, x.input));
  const content = (await createOpeningTeachingContentRepository(f.sql).getClientInit(f.scope, issued.activity.id))!;
  const service = createOpeningAttemptService(f.sql);
  const client = {
    createSession: (input: Parameters<ReturnType<typeof createOpeningLearningRepository>['createSession']>[1]) =>
      createOpeningLearningRepository(f.sql).createSession(f.scope, input),
    createAttempt: (input: unknown) => service.create(f.scope, input),
    submitAttempt: (id: string, input: unknown) => service.submit(f.scope, id, input),
  };
  const input = { activityId: issued.activity.id, courseId: x.courseId, blockId: content.blockOrder[0]!.blockId,
    contentVersion: 1, sourceIds: [x.sourceId], prompt: '137*19', skillLabel: 'Arithmetic' };
  let checkpoint: import('../../apps/web/src/features/opening/teaching/inline-attempt-prepare').InlineAttemptPreparationCheckpoint | undefined;
  const prepared = await createInlineAttemptPreparation(input, client, { onCheckpoint: value => { checkpoint = value; } }).prepare();
  expect(prepared.reservedRetestQualification).toMatchObject({ eligible: false });
  const submitted = await createInlineAttemptSubmission({ ...input, answer: '2603' }, client, { preparation: checkpoint }).submit();
  expect(submitted.attemptId).toBe(prepared.id);
  expect(submitted.observation).toMatchObject({ outcome: 'correct', assistance: 'independent', eligibility: { independentAttempt: 'yes' } });
  expect(await f.sql`SELECT id FROM opening_learning_attempts WHERE activity_id=${issued.activity.id}`).toHaveLength(1);
});
it('withholds delayed evidence when interval practice receives same-requirement help before issuance', async () => {
  const x = await setup();
  const issued = ready(await x.service.start(f.scope, x.courseId, x.input));
  const [attempt] = await f.sql`SELECT id FROM opening_learning_attempts WHERE activity_id=${issued.activity.id}`;
  const [baseline] = await f.sql`SELECT id,session_id,attempt_id,problem_id FROM opening_learning_observations WHERE course_id=${x.courseId}`;
  const practiceId = randomUUID();
  await f.sql`INSERT INTO opening_learning_attempts
    (id,workspace_id,owner_user_id,session_id,course_id,activity_id,skill_label,requirement_key,started_at,client_key,create_intent,history_revision)
    SELECT ${practiceId},a.workspace_id,a.owner_user_id,a.session_id,a.course_id,a.activity_id,a.skill_label,a.requirement_key,
      o.recorded_at+interval '12 hours',${randomUUID()},'{}',a.history_revision
    FROM opening_learning_observations o JOIN opening_learning_attempts a ON a.id=o.attempt_id WHERE o.id=${baseline!.id}`;
  const rows = backupRows(f.sql, f.scope);
  const helpId = await rows.help(String(baseline!.session_id), await rows.turn(await rows.conversation()), String(baseline!.problem_id));
  await f.sql`UPDATE opening_help_exposures SET attempt_id=${practiceId},delivered_at=o.recorded_at+interval '1 day'
    FROM opening_learning_observations o WHERE opening_help_exposures.id=${helpId} AND o.id=${baseline!.id}`;
  const answer = await createOpeningAttemptService(f.sql).submit(f.scope, String(attempt!.id), {
    clientKey: randomUUID(), answer: '2603', outcome: 'correct', assistance: 'independent' });
  expect(answer.eligibility).toMatchObject({ usableForDelayedCheck: 'no', reasonCodes: expect.arrayContaining(['delayed_interval_help_recorded']) });
  expect((await x.service.read(f.scope, x.courseId)).requirements[0]!.delayedCheck?.status).toBe('assisted');
});

it('reports missing GET inventory when the only unissued question belongs to a seen family', async () => {
  const x = await setup({ text: '17+19', answer: '36' });
  expect((await x.service.read(f.scope, x.courseId)).requirements[0]!.reservedSupply).toMatchObject({ status: 'missing', available: 0 });
});
it.each(['hinted', 'revealed'] as const)('never upgrades a reserved submission after %s assistance', async assistance => {
  const x = await setup(), issued = ready(await x.service.start(f.scope, x.courseId, x.input));
  const [attempt] = await f.sql`SELECT id FROM opening_learning_attempts WHERE activity_id=${issued.activity.id}`;
  const observation = await createOpeningAttemptService(f.sql).submit(f.scope, String(attempt!.id), {
    clientKey: randomUUID(), answer: '2603', outcome: 'correct', assistance, verdictSource: 'self_report',
  });
  expect(observation.eligibility?.independentAttempt).toBe('no');
  expect(observation.assistance).toBe(assistance);
  const restored = await createOpeningLearningAttemptRepository(f.sql).get(f.scope, String(attempt!.id));
  expect(restored?.reservedRetestQualification?.eligible).toBe(false);
});
it('withholds independence after a delivered help record despite an independent declaration', async () => {
  const x = await setup(), issued = ready(await x.service.start(f.scope, x.courseId, x.input));
  const [attempt] = await f.sql`SELECT id,session_id,problem_id FROM opening_learning_attempts WHERE activity_id=${issued.activity.id}`;
  const rows = backupRows(f.sql, f.scope);
  const conversation = await rows.conversation(), turn = await rows.turn(conversation);
  await rows.help(String(attempt!.session_id), turn, String(attempt!.problem_id));
  const observation = await createOpeningAttemptService(f.sql).submit(f.scope, String(attempt!.id), {
    clientKey: randomUUID(), answer: '2603', outcome: 'unverified', assistance: 'independent', verdictSource: 'self_report',
  });
  expect(observation).toMatchObject({ outcome: 'correct', eligibility: { independentAttempt: 'no', usableForDelayedCheck: 'no' } });
  const restored = await createOpeningLearningAttemptRepository(f.sql).get(f.scope, String(attempt!.id));
  expect(restored?.reservedRetestQualification).toMatchObject({ eligible: false,
    reasons: expect.arrayContaining([expect.objectContaining({ code: 'help_not_excluded' })]) });
});
it.each([['addition', true], ['arithmetic', false]] as const)(
  'evaluates blind-solve eligibility after reading %s answer history without an attempt link', async (requirementKey, eligible) => {
    const x = await setup(undefined, requirementKey === 'addition');
    let history = x.observation;
    if (requirementKey === 'addition') {
      const sibling = ready(await x.route.start(f.scope, x.courseId, {
        ...x.input, taskId: undefined, expectedTaskVersion: undefined, requirementId: x.siblingRequirement!.id, clientKey: randomUUID(),
      })).activity;
      await publishBaseline(sibling, x.sourceId);
      ({ observation: history } = await submitBaseline(sibling, x.courseId, x.sourceId, 'Addition'));
    }
    expect(history).toMatchObject({ requirementKey, courseId: x.courseId, itemVersionId: expect.any(String) });

    const issued = ready(await x.service.start(f.scope, x.courseId, x.input));
    const [attempt] = await f.sql`SELECT id FROM opening_learning_attempts WHERE activity_id=${issued.activity.id}`;
    const [receipt] = await createOpeningContentDeliveryRepository(f.sql).history(f.scope, randomUUID(), [history]);
    const [help] = await f.sql`SELECT h.delivered,h.kind,h.attempt_id,h.course_id,h.item_version_id,h.activity_id,
      h.release_intent->'originReference'->>'requirementKey' AS requirement_key,h.released_at>=q.issued_at AS after_issue
      FROM opening_help_exposures h JOIN opening_course_reserved_questions q ON q.reserved_activity_id=${issued.activity.id}
      WHERE h.id=${receipt!.id}`;
    expect(help).toMatchObject({ delivered: true, kind: 'hint', attempt_id: null, course_id: x.courseId,
      item_version_id: history.itemVersionId, activity_id: expect.any(String), requirement_key: requirementKey, after_issue: true });

    const answer = await createOpeningAttemptService(f.sql).submit(f.scope, String(attempt!.id), {
      clientKey: randomUUID(), answer: '2603', outcome: 'unverified', assistance: 'independent', verdictSource: 'self_report',
    });
    expect(answer.outcome).toBe('correct');
    expect(answer.serverEvaluation?.reasonCodes?.includes('reserved_blind_solve')).toBe(eligible);
    expect(answer.assistance).toBe(eligible ? 'independent' : 'hinted');
    const restored = await createOpeningLearningAttemptRepository(f.sql).get(f.scope, String(attempt!.id));
    expect(restored?.reservedRetestQualification?.eligible).toBe(eligible);
    expect(restored?.reservedRetestQualification?.reasons.some(reason => reason.code === 'help_not_excluded')).toBe(!eligible);
  });
it.each(['course', 'language', 'instruction', 'bound course', 'bound requirement'] as const)(
  'preserves a reserved blind solve after unrelated %s help', async unrelated => {
    const x = await setup(), issued = ready(await x.service.start(f.scope, x.courseId, x.input));
    const [attempt] = await f.sql`SELECT id,session_id FROM opening_learning_attempts WHERE activity_id=${issued.activity.id}`;
    const rows = backupRows(f.sql, f.scope);
    const helpId = await rows.help(String(attempt!.session_id), await rows.turn(await rows.conversation()));
    const otherCourse = randomUUID();
    if (unrelated === 'course' || unrelated === 'bound course') {
      await f.sql`INSERT INTO courses(id,workspace_id,title,slug)
        VALUES(${otherCourse},${f.scope.workspaceId},'Other course',${otherCourse})`;
    }
    let boundAttemptId: string | null = null;
    if (unrelated === 'bound course' || unrelated === 'bound requirement') {
      boundAttemptId = randomUUID();
      await f.sql`INSERT INTO opening_learning_attempts
        (id,workspace_id,owner_user_id,session_id,course_id,activity_id,skill_label,requirement_key,client_key,create_intent,history_revision)
        SELECT ${boundAttemptId},workspace_id,owner_user_id,session_id,${unrelated === 'bound course' ? otherCourse : x.courseId},
          activity_id,skill_label,${unrelated === 'bound requirement' ? 'different-requirement' : 'arithmetic'},${randomUUID()},'{}',history_revision
        FROM opening_learning_attempts WHERE id=${String(attempt!.id)}`;
    }
    await f.sql`UPDATE opening_help_exposures SET course_id=${unrelated === 'course' ? otherCourse : null},
      support_domain=${unrelated === 'language' ? 'language' : 'math'},kind=${unrelated === 'instruction' ? 'instruction' : 'hint'},
      attempt_id=${boundAttemptId} WHERE id=${helpId}`;
    const answer = await createOpeningAttemptService(f.sql).submit(f.scope, String(attempt!.id), {
      clientKey: randomUUID(), answer: '2603', outcome: 'unverified', assistance: 'independent', verdictSource: 'self_report',
    });
    expect(answer).toMatchObject({ outcome: 'correct', assistance: 'independent', eligibility: { independentAttempt: 'yes' } });
    expect((await createOpeningLearningAttemptRepository(f.sql).get(f.scope, String(attempt!.id)))?.reservedRetestQualification)
      .toMatchObject({ eligible: true });
  });
it('accepts UUID metadata containing answer digits but detects private fields and visible-body leaks', async () => {
  const x = await setup(), result = ready(await x.service.start(f.scope, x.courseId, x.input));
  const init = await createOpeningTeachingContentRepository(f.sql).getClientInit(f.scope, result.activity.id);
  if (!init) throw new Error('missing client init');
  const publicInit = structuredClone(init);
  publicInit.sourceRefs[0]!.chunkId = '7f02603b-68d7-4281-888f-3b8b7b7c9ccd';
  expect(() => assertPrivatePromptOnly(result, publicInit, '2603')).not.toThrow();
  for (const content of [
    { text: '137*19', answer: '2603' }, { text: '137*19', key: { answer: '2603' } },
    { text: '137*19', key_json: { answer: '2603' } }, { text: '137*19', keyRefId: randomUUID() },
    { text: '137*19', answer: publicInit.sourceRefs[0]!.chunkId }, { text: '137*19', body: 2603 },
    { text: '137*19 = 2603' }, { text: '137*19', body: '2603' },
    { text: '137*19', feedback: 'The answer is 2603.' }, { text: '137*19', hints: ['2603'] },
    { text: publicInit.sourceRefs[0]!.chunkId }, // UUID shape is not a body exemption.
  ]) {
    const leaked = structuredClone(publicInit);
    leaked.blocks[0]!.content = content;
    expect(() => assertPrivatePromptOnly(result, leaked, '2603')).toThrow();
  }
  expect(() => assertPrivatePromptOnly({ ...result, answer: 'redacted' }, publicInit, '2603')).toThrow();
  expect(() => assertPrivatePromptOnly(result, { ...publicInit, key: 'redacted' }, '2603')).toThrow();
  const sampleEvaluation = {
    observationId: '12914c61-2603-45a2-b690-7349b9809edc',
    attemptId: '22914c61-2603-45a2-b690-7349b9809edc',
    problemId: '32914c61-2603-45a2-b690-7349b9809edc',
    itemVersionId: '42914c61-2603-45a2-b690-7349b9809edc',
    requirementKey: 'arithmetic',
    evaluatorVersion: 'teaching-key-exact-v1',
    specVersion: 'teaching-key-v1',
    decision: 'incorrect',
    outcome: 'incorrect',
    reasonCodes: ['teaching_key_mismatch'],
    evaluatedAt: '2026-11-21T07:55:48.000Z',
  };
  expect(() => assertNoPrivateKey({ serverEvaluation: sampleEvaluation }, '2603')).not.toThrow();
  expect(() => assertNoPrivateKey(sampleEvaluation, '2603')).toThrow();
  expect(() => assertNoPrivateKey({ serverEvaluation: { ...sampleEvaluation, observationId: 'not-a-uuid-2603' } }, '2603')).toThrow();
  expect(() => assertNoPrivateKey({ serverEvaluation: { ...sampleEvaluation, requirementKey: 'arithmetic-2603' } }, '2603')).toThrow();
  expect(() => assertNoPrivateKey({ serverEvaluation: { ...sampleEvaluation, reasonCodes: ['leak-2603'] } }, '2603')).toThrow();
});
it.each([
  ['1+2*3+3', '10', 'correct'], ['1+2*3+3', '127', 'incorrect'],
  ['$1*2*3+4$', '10', 'correct'], ['$1*2*3+4$', '127', 'incorrect'],
  ['$$1*2*3+4$$', '10', 'correct'], ['$$1*2*3+4$$', '127', 'incorrect'],
] as const)('real caller respects immutable published Markdown %j for %s → %s', async (text, submitted, expected) => {
  const x = await setup({ text, answer: '10' });
  const issued = ready(await x.service.start(f.scope, x.courseId, x.input));
  const content = createOpeningTeachingContentRepository(f.sql);
  const init = await content.getClientInit(f.scope, issued.activity.id);
  expect(init?.blocks[0]?.content).toMatchObject({ text });
  expect(init?.blocks).toHaveLength(1);
  const [attempt] = await f.sql`SELECT id FROM opening_learning_attempts WHERE activity_id=${issued.activity.id}`;
  const result = await createOpeningAttemptService(f.sql).submit(f.scope, String(attempt!.id), {
    clientKey: randomUUID(), answer: submitted, outcome: 'unverified', assistance: 'independent', verdictSource: 'self_report' });
  expect(result.outcome).toBe(expected);
  expect(result).toMatchObject({ verdictSource: 'deterministic', assistance: 'independent', eligibility: { independentAttempt: 'yes' } });
  expect(result.serverEvaluation).toMatchObject({ evaluatorVersion: 'teaching-key-exact-v1', specVersion: 'teaching-key-v1',
    decision: expected, outcome: expected, reasonCodes: [expected === 'correct' ? 'teaching_key_match' : 'teaching_key_mismatch', 'reserved_blind_solve'] });
  expect(result.serverEvaluation).not.toHaveProperty('answer');
  expect(result.serverEvaluation).not.toHaveProperty('keyRef');
  const feedback = await content.getClientInit(f.scope, issued.activity.id);
  expect(feedback?.blocks[0]?.content).toMatchObject({ text });
  expect(feedback?.blocks).toHaveLength(1);
});
it.each([['1*2*3+4', '10'], ['- 3 + 4', '1'], ['(1+\n1)-1', '1']])('does not stock or issue ambiguous Markdown %j', async (text, answer) => {
  const x = await setup({ text, answer });
  expect(await f.sql`SELECT id FROM opening_course_reserved_questions WHERE course_id=${x.courseId}`).toHaveLength(0);
  expect((await x.service.read(f.scope, x.courseId)).requirements[0]!.reservedSupply).toMatchObject({ status: 'missing', available: 0 });
  await expect(x.service.start(f.scope, x.courseId, x.input)).rejects.toMatchObject({ code: 'CONFLICT' });
  expect(await f.sql`SELECT id FROM opening_teaching_activities WHERE course_id=${x.courseId}`).toEqual([{ id: x.origin.id }]);
  expect(await f.sql`SELECT id FROM opening_learning_attempts WHERE course_id=${x.courseId}`).toHaveLength(1);
});
it.each(['requirement', 'source', 'purpose_cas', 'purpose', 'task_version', 'protocol'] as const)('rejects reserved submission after %s changes without recording an answer', async changed => {
  const x = await setup();

  const issued = ready(await x.service.start(f.scope, x.courseId, x.input));

  const [attempt] = await f.sql`SELECT id FROM opening_learning_attempts WHERE activity_id=${issued.activity.id}`;

  if (changed === 'requirement') await f.sql`UPDATE course_requirements SET revision=revision+1 WHERE id=${x.requirement.id}`;
  if (changed === 'source') await f.sql`UPDATE opening_sources SET version=version+1 WHERE id=${x.sourceId}`;
  if (changed === 'purpose_cas') await f.sql`UPDATE course_asset_memberships SET updated_at=updated_at+interval '1 microsecond' WHERE course_id=${x.courseId}`;
  if (changed === 'purpose') await f.sql`UPDATE course_asset_memberships SET purpose='reference' WHERE course_id=${x.courseId}`;
  if (changed === 'task_version') await f.sql`UPDATE opening_tasks SET version=version+1 WHERE id=${x.input.taskId}`;
  if (changed === 'protocol') await f.sql`UPDATE opening_retest_activities SET learning_protocol=jsonb_set(learning_protocol,'{stableSkillId}',to_jsonb(${randomUUID()}::text)) WHERE task_id=${x.input.taskId}`;

  await expect(createOpeningAttemptService(f.sql).submit(f.scope, String(attempt!.id), {
    clientKey: randomUUID(), answer: '2603', outcome: 'unverified', assistance: 'independent', verdictSource: 'self_report',
  })).rejects.toMatchObject({ code: changed === 'source' ? 'VALIDATION' : 'CONFLICT' });

  expect(await f.sql`SELECT id FROM opening_learning_observations WHERE activity_id=${issued.activity.id}`).toHaveLength(0);

});
it.each(['unsupported', 'interaction', 'spec', 'other_key', 'bad_key', 'stale_issued', 'shadow_body'] as const)('withholds deterministic authority for %s private content', async changed => {
  const x = await setup();

  const issued = ready(await x.service.start(f.scope, x.courseId, x.input));

  const [attempt] = await f.sql`SELECT a.*,v.teaching_revision_id FROM opening_learning_attempts a JOIN opening_learning_item_versions v ON v.id=a.item_version_id WHERE a.activity_id=${issued.activity.id}`;
  const submit = () => createOpeningAttemptService(f.sql).submit(f.scope, String(attempt!.id), {
    clientKey: randomUUID(), answer: '2603', outcome: 'unverified', assistance: 'independent', verdictSource: 'self_report',
  });
  if (changed === 'spec') await f.sql`UPDATE opening_learning_item_versions SET evaluation_spec=jsonb_set(evaluation_spec,'{activityId}',to_jsonb(${randomUUID()}::text)) WHERE id=${attempt!.item_version_id}`;
  if (changed === 'stale_issued') {
    await expect(f.sql`UPDATE opening_course_reserved_questions SET issued_item_version_id=NULL WHERE course_id=${x.courseId}`).rejects.toMatchObject({ code: '23514' });
    return;
  }
  if (changed === 'bad_key') {
    await expect(f.sql`UPDATE opening_course_reserved_questions SET key_json=jsonb_set(key_json,'{answer}','"2604"') WHERE course_id=${x.courseId}`).rejects.toThrow('reserved question content is immutable');
    return;
  }
  if (changed === 'other_key') await f.sql`UPDATE opening_learning_item_versions SET evaluation_spec=evaluation_spec||'{"id":"caller-chosen-key","itemVersionId":"caller-chosen-item"}'::jsonb WHERE id=${attempt!.item_version_id}`;
  if (changed === 'unsupported') {
    await expect(f.sql`UPDATE library_revisions SET blocks=jsonb_set(blocks,'{0,content,text}','"137^19"') WHERE id=${attempt!.teaching_revision_id}`).rejects.toThrow('library_revisions is append-only');
    return;
  }
  if (changed === 'interaction' || changed === 'shadow_body') {
    const path = changed === 'interaction' ? '{0,content,interaction}' : '{0,content,figure}';
    await expect(f.sql`UPDATE library_revisions SET blocks=jsonb_set(blocks,${path}::text[],'"untrusted"') WHERE id=${attempt!.teaching_revision_id}`).rejects.toThrow('library_revisions is append-only');
    return;
  }
  const result = await submit();
  expect(result.outcome).toBe('unverified');
  expect(result.verdictSource).not.toBe('deterministic');

});
it('replays the same retest key and skill link after a later hint without changing jobs or budget', async () => {
  const x = await setup(), issued = ready(await x.service.start(f.scope, x.courseId, x.input));
  const [attempt] = await f.sql`SELECT * FROM opening_learning_attempts WHERE activity_id=${issued.activity.id}`;
  const [retest] = await f.sql`SELECT id FROM opening_retest_activities WHERE task_id=${x.input.taskId}`;
  const nodeId = randomUUID();
  await createOpeningKnowledgeRepository(f.sql).replace(f.scope, x.courseId, { expectedVersion: 0, sourceVersions: { [x.sourceId]: 1 },
    snapshot: { courseId: x.courseId, version: 1, edges: [], nodes: [{ id: nodeId, courseId: x.courseId,
      label: 'Arithmetic', kind: 'concept', status: 'needs_check', evidenceChunkIds: [x.requirement.sourceRefs[0]!.chunkId!] }] } });
  const service = createOpeningAttemptService(f.sql), input = { clientKey: randomUUID(), answer: '2603', outcome: 'correct',
    assistance: 'independent', verdictSource: 'self_report', retestId: String(retest!.id) };
  const capacity = await readOpeningLearningCapacity(f.sql, f.scope);
  const jobs = await f.sql`SELECT id FROM opening_jobs WHERE workspace_id=${f.scope.workspaceId} ORDER BY id`;
  const reservations = await f.sql`SELECT * FROM opening_budget_reservations WHERE workspace_id=${f.scope.workspaceId} ORDER BY id`;
  const first = await service.submit(f.scope, String(attempt!.id), input);
  const [saved] = await f.sql`SELECT submitted_intent FROM opening_learning_observations WHERE id=${first.id}`;
  expect(saved?.submitted_intent).toMatchObject({ retestId: input.retestId, nodeId, dimension: 'transfer' });
  const rows = backupRows(f.sql, f.scope);
  const helpId = await rows.help(String(attempt!.session_id), await rows.turn(await rows.conversation()), String(attempt!.problem_id));
  await f.sql`UPDATE opening_help_exposures SET attempt_id=${attempt!.id},delivered_at=clock_timestamp() WHERE id=${helpId}`;
  expect(await createOpeningLearningRepository(f.sql).listDeliveredExposures(f.scope, String(attempt!.session_id), { attemptId: String(attempt!.id) })).toContain('hinted');
  expect(await service.submit(f.scope, String(attempt!.id), input)).toMatchObject({ id: first.id, assistance: 'independent',
    eligibility: { independentAttempt: 'yes' } });
  await expect(service.submit(f.scope, String(attempt!.id), { ...input, answer: '2604' })).rejects.toMatchObject({ code: 'CONFLICT' });
  const missingRetest = { ...input, retestId: randomUUID() };
  await expect(service.submit(f.scope, String(attempt!.id), missingRetest)).rejects.toMatchObject({ code: 'CONFLICT' });
  await expect(createOpeningLearningRepository(f.sql).insertObservation(f.scope, {
    ...missingRetest, attemptId: String(attempt!.id), sessionId: String(attempt!.session_id),
    courseId: x.courseId, skillLabel: 'Arithmetic', sourceIds: [x.sourceId], problemId: String(attempt!.problem_id),
  })).rejects.toMatchObject({ code: 'CONFLICT' });
  await expect(service.submit(f.otherScope, String(attempt!.id), input)).rejects.toMatchObject({ code: 'NOT_FOUND' });
  expect(first).toMatchObject({ outcome: 'correct', assistance: 'independent', eligibility: { independentAttempt: 'yes' } });
  // A completed retest still refuses NEW preparation; only the acknowledged
  // submit key replays. The live inline caller resumes before submission above.
  await expect(service.create(f.scope, { sessionId: attempt!.session_id, clientKey: randomUUID(),
    teachingBlock: attempt!.create_intent.teachingBlock })).rejects.toMatchObject({ code: 'CONFLICT' });
  await expect(service.submit(f.scope, String(attempt!.id), { ...input, clientKey: randomUUID() })).rejects.toMatchObject({ code: 'CONFLICT' });
  expect(await f.sql`SELECT id FROM opening_learning_observations WHERE activity_id=${issued.activity.id}`).toHaveLength(1);
  expect(await f.sql`SELECT node_id,dimension FROM opening_skill_evidence WHERE observation_id=${first.id}`).toEqual([{ node_id: nodeId, dimension: 'transfer' }]);
  expect(await f.sql`SELECT id FROM opening_jobs WHERE workspace_id=${f.scope.workspaceId} ORDER BY id`).toEqual(jobs);
  expect(await f.sql`SELECT * FROM opening_budget_reservations WHERE workspace_id=${f.scope.workspaceId} ORDER BY id`).toEqual(reservations);
  expect((await readOpeningLearningCapacity(f.sql, f.scope)).usedMinutes).toBe(capacity.usedMinutes);
});
it('explicit real service start issues once across concurrent clicks and replays, without exposing the private key', async () => {
  const x = await setup();
  const [a, b] = await Promise.all([x.service.start(f.scope, x.courseId, x.input), x.service.start(f.scope, x.courseId, { ...x.input, clientKey: randomUUID() })]);
  const one = ready(a), two = ready(b);
  expect(one.activity.id).toBe(two.activity.id);
  expect(one.activity.contentVersion).toBe(1);
  expect(ready(await x.service.start(f.scope, x.courseId, { ...x.input, taskId: x.input.taskId.toUpperCase() })).activity.id).toBe(one.activity.id);
  const content = createOpeningTeachingContentRepository(f.sql), init = await content.getClientInit(f.scope, one.activity.id);
  expect(init?.blocks).toHaveLength(1);
  expect(init?.blocks[0]?.content).toMatchObject({ text: '137*19' });
  assertPrivatePromptOnly(a, init, '2603');
  assertPrivatePromptOnly(b, init, '2603');
  expect(await f.sql`SELECT id FROM opening_learning_attempts WHERE activity_id=${one.activity.id}`).toHaveLength(1);
  expect(await f.sql`SELECT state FROM opening_course_reserved_questions WHERE course_id=${x.courseId}`).toEqual([{ state: 'issued' }]);
  expect(await f.sql`SELECT id FROM opening_jobs WHERE kind='compile-teaching-unit' AND payload->>'activityId'=${one.activity.id}`).toHaveLength(0);
  expect((await x.service.read(f.scope, x.courseId)).requirements[0]!.reservedSupply).toMatchObject({ status: 'missing', available: 0 });
  await expect(x.service.start(f.scope, x.courseId, { ...x.input, expectedTaskVersion: x.input.expectedTaskVersion + 1 })).rejects.toMatchObject({ code: 'CONFLICT' });
  await f.sql`UPDATE course_asset_memberships SET updated_at=updated_at+interval '1 microsecond' WHERE course_id=${x.courseId}`;
  await expect(x.service.start(f.scope, x.courseId, x.input)).rejects.toMatchObject({ code: 'CONFLICT' });
  expect(await f.sql`SELECT id FROM opening_learning_attempts WHERE activity_id=${one.activity.id}`).toHaveLength(1);
});
it('rejects wrong course/owner before selecting private supply', async () => {
  const x = await setup(), reader = vi.spyOn(exposure, 'readCourseQuestionHistory');
  await expect(x.service.start(f.otherScope, x.courseId, x.input)).rejects.toMatchObject({ code: 'NOT_FOUND' });
  await expect(x.service.start(f.scope, randomUUID(), x.input)).rejects.toMatchObject({ code: 'NOT_FOUND' });
  expect(reader).not.toHaveBeenCalled();
  await noPublication(x);
});
it.each(['empty', 'exposed_family', 'task_version'] as const)('refuses %s before producing an empty or replacement activity', async reason => {
  const x = await setup();
  if (reason === 'empty') await f.sql`DELETE FROM opening_course_reserved_questions WHERE course_id=${x.courseId}`;
  if (reason === 'exposed_family') await f.sql.begin(tx => exposure.recordCourseQuestionExposure(tx, f.scope, {
    surfaceKey: 'teaching:prior-family', kind: 'example', text: '139*23', sourceVersions: {},
  }));
  const request = reason === 'task_version' ? { ...x.input, expectedTaskVersion: x.input.expectedTaskVersion + 1 } : x.input;
  await expect(x.service.start(f.scope, x.courseId, request)).rejects.toMatchObject({ code: 'CONFLICT' });
  expect(await f.sql`SELECT id FROM opening_teaching_activities WHERE course_id=${x.courseId}`).toHaveLength(1);
  expect(await f.sql`SELECT id FROM opening_learning_attempts WHERE course_id=${x.courseId}`).toHaveLength(1);
  expect(await f.sql`SELECT id FROM library_revisions WHERE workspace_id=${f.scope.workspaceId}`).toHaveLength(1);
  expect((await readOpeningLearningCapacity(f.sql, f.scope)).usedMinutes).toBe(x.capacityBefore.usedMinutes);
});
it.each(['receipt', 'existing'] as const)('rejects a pre-private delayed activity without an original pin at the %s recovery entrance', async entrance => {
  const x = await setup();
  const [retest] = await f.sql`SELECT id FROM opening_retest_activities WHERE task_id=${x.input.taskId}`;
  const [origin] = await f.sql`SELECT goal_json FROM opening_teaching_activities WHERE id=${x.origin.id}`;
  // Historical shape: a task-linked compiled activity, never a private reservation,
  // receipt or issued item. First create an ordinary legal activity; fixture-only
  // SQL then models the pre-private stored record, not a public authority writer.
  const legacy = await createOpeningTeachingActivitiesRepository(f.sql).create(f.scope, {
    clientKey: randomUUID(), intentKind: 'goal', intentSummary: 'Legacy delayed arithmetic',
    courseId: x.courseId, sourceIds: [x.sourceId], createIntent: {},
  });
  await f.sql`UPDATE opening_teaching_activities SET
    client_key=${entrance === 'receipt' ? `course-route-task:${x.input.taskId}` : legacy.clientKey},
    create_intent=${f.sql.json({ kind: 'course_route', source: 'task', taskId: x.input.taskId, goalId: x.input.goalId, requirementId: x.requirement.id })},
    goal_json=${f.sql.json({ courseRoute: { ...origin!.goal_json.courseRoute, action: 'transfer_check', retestId: retest!.id },
      learningBudget: origin!.goal_json.learningBudget })}
    WHERE id=${legacy.id} AND workspace_id=${f.scope.workspaceId} AND owner_user_id=${f.scope.ownerUserId}`;
  await publishBaseline(legacy, x.sourceId);
  const facts = async () => ({
    activities: await f.sql`SELECT id,goal_json FROM opening_teaching_activities WHERE course_id=${x.courseId} ORDER BY id`,
    privateRows: await f.sql`SELECT * FROM opening_course_reserved_questions WHERE course_id=${x.courseId}`,
    bodies: await f.sql`SELECT id,blocks FROM library_revisions WHERE workspace_id=${f.scope.workspaceId} ORDER BY id`,
    attempts: await f.sql`SELECT id FROM opening_learning_attempts WHERE course_id=${x.courseId} ORDER BY id`,
    exposures: await f.sql`SELECT id FROM opening_course_question_exposures WHERE workspace_id=${f.scope.workspaceId} ORDER BY id`,
    jobs: await f.sql`SELECT id FROM opening_jobs WHERE workspace_id=${f.scope.workspaceId} ORDER BY id`,
    capacity: await readOpeningLearningCapacity(f.sql, f.scope),
  });
  const before = await facts();
  await expect(x.service.start(f.scope, x.courseId, x.input)).rejects.toMatchObject({ code: 'CONFLICT' });
  await expect(x.service.start(f.scope, x.courseId, { ...x.input, expectedTaskVersion: x.input.expectedTaskVersion + 1 })).rejects.toMatchObject({ code: 'CONFLICT' });
  await f.sql`UPDATE course_asset_memberships SET updated_at=updated_at+interval '1 microsecond' WHERE course_id=${x.courseId}`;
  await expect(x.service.start(f.scope, x.courseId, x.input)).rejects.toMatchObject({ code: 'CONFLICT' });
  expect(await facts()).toEqual(before);
});
it('rolls back a stale original purpose CAS after capture', async () => {
  const x = await setup();
  const original = starts.prepareCourseReservedStart;
  vi.spyOn(starts, 'prepareCourseReservedStart').mockImplementation(async (...args) => {
    const pin = await original(...args);
    await f.sql`UPDATE course_asset_memberships SET updated_at=updated_at+interval '1 microsecond' WHERE course_id=${x.courseId}`;
    return pin;
  });
  await expect(x.service.start(f.scope, x.courseId, x.input)).rejects.toMatchObject({ code: 'CONFLICT' });
  await noPublication(x);
});
it('rolls back all issued bodies, attempts and exposures when the final presentation write fails', async () => {
  const x = await setup();
  const record = exposure.recordCourseQuestionExposure;
  vi.spyOn(exposure, 'recordCourseQuestionExposure').mockImplementation(async (...args) => {
    await record(...args);
    throw new Error('presentation failed');
  });
  await expect(x.service.start(f.scope, x.courseId, x.input)).rejects.toThrow('presentation failed');
  await noPublication(x);
  expect(await f.sql`SELECT id FROM opening_course_question_exposures WHERE workspace_id=${f.scope.workspaceId}`).toHaveLength(0);
});
it('does not consume a private pending reservation through default GET', async () => {
  const x = await setup();
  await f.sql`UPDATE opening_course_reserved_questions SET state='reserved',reservation_key=${`course-reserved:${x.origin.id}`},
    reserved_activity_id=${x.origin.id},reserved_at=now() WHERE course_id=${x.courseId}`;
  await expect(createOpeningTeachingContentRepository(f.sql).getClientInit(f.scope, x.origin.id)).rejects.toMatchObject({ code: 'CONFLICT' });
  expect(await f.sql`SELECT state FROM opening_course_reserved_questions WHERE course_id=${x.courseId}`).toEqual([{ state: 'reserved' }]);
  expect(await f.sql`SELECT id FROM opening_learning_attempts WHERE course_id=${x.courseId}`).toHaveLength(1);
});
it('restores private inventory if history becomes unknown between reservation and issue', async () => {
  const x = await setup();
  const read = exposure.readCourseQuestionHistory;
  let lockedReads = 0;
  vi.spyOn(exposure, 'readCourseQuestionHistory').mockImplementation(async (db, scope, lock) =>
    lock && ++lockedReads === 2 ? null : read(db, scope, lock));
  const activity = ready(await x.service.start(f.scope, x.courseId, x.input)).activity;
  expect(lockedReads).toBe(2);
  expect(activity.generateStatus).toBe('queued');
  expect(await f.sql`SELECT state,reservation_key FROM opening_course_reserved_questions WHERE course_id=${x.courseId}`)
    .toEqual([{ state: 'available', reservation_key: null }]);
  expect(await f.sql`SELECT id FROM opening_learning_attempts WHERE activity_id=${activity.id}`).toHaveLength(0);
});
