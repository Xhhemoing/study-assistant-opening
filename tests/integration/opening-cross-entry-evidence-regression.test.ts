import { randomUUID } from "node:crypto";
import { afterEach, expect, it, vi } from "vitest";
import { z } from "zod";
import {
  learningAttemptSchema, learningObservationSchema, observationRevisionResultSchema,
  photoWorkSourceResponseSchema, teachingHintResponseSchema, type CourseRouteRequirementInput,
} from "@aistudy/contracts";
import {
  createOpeningLearningAgendaRepository, createOpeningLearningGoalRepository, createOpeningLearningRepository,
  createOpeningRetestRepository, createOpeningTeachingContentRepository, createWorkspacePreferencesRepository,
  readOpeningCourseLearningSummary, readOpeningRetestReviewCandidates,
} from "@aistudy/database";
import * as domain from "@aistudy/domain";
import { POST as createAttempt } from "../../apps/web/src/app/api/opening/attempts/route";
import { POST as submitAttempt } from "../../apps/web/src/app/api/opening/attempts/[id]/submit/route";
import { POST as preparePhoto } from "../../apps/web/src/app/api/opening/attempts/[id]/work-source/route";
import { GET as getCapabilities } from "../../apps/web/src/app/api/opening/capabilities/route";
import { POST as reviseObservation } from "../../apps/web/src/app/api/opening/observations/revisions/route";
import { POST as releaseHint } from "../../apps/web/src/app/api/opening/teaching/hint/route";
import { createAuthRuntime } from "../../apps/web/src/features/auth/service";
import { setAuthRuntimeForTests } from "../../apps/web/src/server/runtime";
import { createOpeningCourseRouteRepository } from "../../packages/database/src/repositories/opening-course-route";
import { createOpeningCourseRouteRetestRepository } from "../../packages/database/src/repositories/opening-course-route-retest";
import { backupRows } from "./opening-backup-records-fixture";
import { createOpeningFixture, type OpeningFixture } from "./opening-fixture";

let fixture: OpeningFixture;
let runtime: ReturnType<typeof createAuthRuntime>;

afterEach(async () => {
  setAuthRuntimeForTests(null);
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  await runtime?.close();
  await fixture?.close();
});

function request(path: string, body?: unknown) {
  return new Request(`http://localhost/api/opening${path}`, {
    method: body === undefined ? "GET" : "POST",
    headers: { cookie: fixture.cookie, "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

it("keeps the same scoped evidence in Today and Course Route when a hinted photo self-check is withdrawn", async () => {
  fixture = await createOpeningFixture();
  const { sql, scope } = fixture;
  runtime = createAuthRuntime({
    databaseUrl: process.env.DATABASE_URL!,
    authSecret: process.env.AUTH_SECRET ?? "opening-fixture-secret-opening-fixture-secret",
    authCookieName: "aistudy_session", sessionCookieSecure: false, sessionTtlSeconds: 3600,
  });
  setAuthRuntimeForTests(runtime);
  vi.stubEnv("OPENING_TEACHING_LOOP", "1");
  vi.stubEnv("OPENING_TEACHING_WORKSPACE", "1");
  vi.stubEnv("OPENING_STUDY_SESSION_V2", "1");
  vi.stubEnv("OPENING_STUDY_SESSION_V2_PHOTO_ANSWER", "1");
  vi.stubEnv("OPENING_CHAT_PROSE", "1");
  vi.stubEnv("OPENING_CHAT_ARTIFACTS", "0");
  vi.stubEnv("OPENING_CHAT_SENSEWEAVE", "off");

  const courseId = randomUUID(), rows = backupRows(sql, scope);
  const sourceId = await rows.source(), chunkId = await rows.chunk(sourceId), photoId = await rows.source();
  await sql`UPDATE opening_source_chunks SET image_object_key=NULL WHERE id=${chunkId}`;
  await sql`UPDATE opening_sources SET name='work.png',mime='image/png' WHERE id=${photoId}`;
  await sql`INSERT INTO courses(id,workspace_id,title,slug) VALUES (${courseId},${scope.workspaceId},'Linear algebra',${courseId})`;
  await sql`INSERT INTO course_asset_memberships(workspace_id,course_id,asset_type,asset_id,role,visibility)
    VALUES (${scope.workspaceId},${courseId},'source',${sourceId},'core','course')`;
  await createWorkspacePreferencesRepository(sql).setLearningPreferences(scope, {
    assessmentEnabled: true, retestSuggestionsEnabled: true, automaticRemindersEnabled: false, autoGradeOnSave: false,
  });
  const goal = await createOpeningLearningGoalRepository(sql).create(scope, {
    clientKey: randomUUID(), courseIds: [courseId], title: "Matrix rank", kind: "custom",
    targetDate: null, examDate: null, weeklyMinutes: 120, priority: 1, learningMode: "understand",
    successCriteria: "Explain rank using linear independence",
  });
  const identity = { courseId, requirementKey: "matrix-rank", skillLabel: "Matrix rank" };
  const requirement: CourseRouteRequirementInput = {
    id: randomUUID(), stableSkillId: randomUUID(), knowledgeNodeId: null, requirementKey: identity.requirementKey,
    title: identity.skillLabel, position: 0, mandatory: true, goalIds: [goal.id], prerequisiteIds: [],
    sourceRefs: [{ sourceId, sourceVersion: 1, chunkId }],
    verification: { kind: "rubric", status: "missing", exerciseKeys: [], rubric: null, missingReasons: [] },
    origin: "confirmed",
  };
  const route = createOpeningCourseRouteRepository(sql, { compilerEnabled: true });
  await route.confirm(scope, courseId, { expectedRevisions: [], confirmScope: true, requirements: [requirement] });
  const goalInput = { goalId: goal.id, expectedGoalRevision: goal.revision, minutes: 15 };
  const startRoute = () => route.start(scope, courseId, {
    ...goalInput, requirementId: requirement.id, expectedRequirementRevision: 1, clientKey: randomUUID(),
  });
  const started = await startRoute();
  if (started.kind !== "ready") throw new Error(JSON.stringify(started));
  const activityId = started.activity.id;

  const blockId = randomUUID(), answerId = randomUUID();
  const content = createOpeningTeachingContentRepository(sql);
  const direction = "Inspect which columns can be expressed using the others.";
  const unit = await content.createUnit(scope, { title: identity.skillLabel, blocks: [
    { id: blockId, type: "prompt", content: { text: "Explain why a nonzero matrix with proportional columns has rank one." } },
    { id: answerId, type: "answer_key", content: {
      hidden: true, text: "All columns lie in the span of a single nonzero column.",
      hints: { direction, concept: "Rank is the dimension of the column space.", firstStep: "Choose a nonzero column." },
      citedChunkIds: [chunkId],
    } },
  ] });
  const spec = await content.publishActivitySpec(scope, {
    activityId, teachingUnitId: unit.id, expectedVersion: 0, revisionNumber: unit.currentRevisionNumber,
    expectedRevisionNumber: unit.currentRevisionNumber,
    blockOrder: [
      { blockId, position: 0, role: "prompt", blockType: "prompt" },
      { blockId: answerId, position: 1, role: "answer_key", blockType: "answer_key" },
    ],
    sourceRefs: [{ sourceId, chunkId, version: 1 }],
  });
  const learning = createOpeningLearningRepository(sql);
  const session = await learning.createSession(scope, { ...identity, activityId, sourceIds: [sourceId] });
  const created = await createAttempt(request("/attempts", {
    sessionId: session.id, clientKey: randomUUID(), teachingBlock: { blockId, contentVersion: spec.version },
  }));
  expect(created.status).toBe(201);
  const attempt = learningAttemptSchema.parse(await created.json());
  const params = { params: Promise.resolve({ id: attempt.id }) };
  const binding = { id: requirement.id, revision: 1, stableSkillId: requirement.stableSkillId, requirementKey: identity.requirementKey };
  expect(attempt.courseRequirement).toEqual(binding);

  const photo = await preparePhoto(request(`/attempts/${attempt.id}/work-source`, {
    sourceId: photoId, sourceVersion: 1, physicalPage: 1,
  }), params);
  expect(photo.status).toBe(200);
  const { workSource } = photoWorkSourceResponseSchema.parse(await photo.json());
  expect(workSource).toEqual({ id: photoId, version: 1, physicalPage: 1 });
  const hint = await releaseHint(request("/teaching/hint", { attemptId: attempt.id, level: 1 }));
  expect(hint.status).toBe(200);
  const delivered = teachingHintResponseSchema.parse(await hint.json());
  expect(delivered.text).toBe(direction);
  const helpLedger = () => sql`SELECT * FROM opening_help_exposures WHERE workspace_id=${scope.workspaceId}
    AND owner_user_id=${scope.ownerUserId} AND attempt_id=${attempt.id} ORDER BY id`;
  const released = await helpLedger();
  expect(released).toEqual([expect.objectContaining({
    id: delivered.exposureReceipt.id, level: "hinted", delivered: true, released_at: expect.any(Date),
  })]);

  const submitted = await submitAttempt(request(`/attempts/${attempt.id}/submit`, {
    clientKey: randomUUID(), answer: "", outcome: "unverified", assistance: "independent", workSource,
  }), params);
  expect(submitted.status).toBe(201);
  const submittedObservationSchema = learningObservationSchema.extend({ allowsIndependent: z.boolean() });
  const original = submittedObservationSchema.parse(await submitted.json());
  const unverified = { independentAttempt: "no", verifiedCorrect: "unknown", usableForCurrentVersion: "yes" };
  expect(original).toMatchObject({
    ...identity, attemptId: attempt.id, assistance: "hinted", allowsIndependent: false,
    eligibility: { ...unverified, usableForDelayedCheck: "no" },
  });
  const summary = () => readOpeningCourseLearningSummary(sql, scope, { courseId, limit: 20 });
  const unverifiedGroup = { identity, sampleCount: 1, independentVerifiedCurrentCount: 0, latestIndependentVerifiedCurrentCount: 0, unverifiedCount: 1 };
  expect(await summary()).toMatchObject({ status: "ready", groups: [unverifiedGroup] });

  const revisionOf = (headId: string) => ({
    rootObservationId: original.id, revisesObservationId: headId, expectedHead: headId, clientKey: randomUUID(),
  });
  const check = await reviseObservation(request("/observations/revisions", {
    ...revisionOf(original.id), revisionKind: "replace", reason: "Compare with the reference",
    replacement: {
      answer: original.answer, outcome: "correct", assistance: "independent", verdictSource: "reference_checked",
      referenceSourceId: sourceId, referenceCheck: { referenceSourceId: sourceId, method: "learner_self_compare", scope: "whole_answer" },
    },
  }));
  expect(check.status).toBe(201);
  const checked = observationRevisionResultSchema.parse(await check.json());
  expect(checked.observation).toMatchObject({
    attemptId: attempt.id, outcome: "correct", verdictSource: "self_report",
    eligibility: { ...unverified, usableForDelayedCheck: "no", reasonCodes: expect.arrayContaining(["learner_reference_compare"]) },
  });
  expect(await summary()).toMatchObject({ status: "ready", groups: [unverifiedGroup] });

  const agenda = createOpeningLearningAgendaRepository(sql);
  const builder = vi.spyOn(domain, "buildDecisionInput");
  const courseState = () => route.read(scope, courseId, activityId);
  const inBothEntries = async (reasonCode: string, agendaActivityId = activityId, freshStart = false) => {
    builder.mockClear();
    const today = await agenda.get(scope, courseId, agendaActivityId);
    const todayInput = builder.mock.lastCall?.[0];
    expect(today).toMatchObject({ courseId, activityId: agendaActivityId, requirement: identity.requirementKey, decisionCurrent: false,
      suggestion: { activityKind: "diagnose", reasonCode, focusObservationId: null } });
    builder.mockClear();
    const routeResult = await startRoute();
    expect(routeResult).toMatchObject({
      kind: "ready",
      resumed: !freshStart,
      requirementId: requirement.id,
      action: "diagnose",
      activity: { learnerFocus: freshStart ? { activityKind: "diagnose", reasonCode } : { activityKind: "diagnose" } },
    });
    expect(builder.mock.lastCall?.[0]).toEqual(todayInput);
    if (routeResult.kind !== "ready") throw new Error(JSON.stringify(routeResult));
    return { observations: todayInput?.observations, startedActivityId: routeResult.activity.id };
  };
  const { observations: checkedFacts } = await inBothEntries("unverified_only");
  expect(checkedFacts).toEqual([expect.objectContaining({
    id: checked.headObservationId, courseRequirement: binding, assistance: "hinted", ...unverified,
  })]);
  const checkedRoute = await courseState();
  const notScheduled = { status: "not_scheduled", retestId: null, taskId: null, notBeforeAt: null };
  expect(checkedRoute).toMatchObject({ observationId: checked.headObservationId, summary: { verified: 0 },
    requirements: [{ status: "assisted", delayedCheck: notScheduled }] });
  const scheduleChecked = async () => {
    const [row] = await sql`SELECT path_version FROM opening_teaching_activities WHERE id=${activityId} AND workspace_id=${scope.workspaceId}`;
    return createOpeningCourseRouteRetestRepository(sql).schedule(scope, courseId, {
      ...goalInput, activityId, observationId: checked.headObservationId, clientKey: randomUUID(),
      expectedPathVersion: Number(row!.path_version),
    });
  };
  await expect(scheduleChecked()).rejects.toMatchObject({ code: "VALIDATION" });

  // A pending practice proposal can be based on unverified work. Revoking its
  // evidence must remove it from the active schedule without deleting history.
  const retests = createOpeningRetestRepository(sql);
  const proposal = {
    ...identity, id: randomUUID(), kind: "task" as const, accepted: false, prompt: "Explain rank on a different example.",
    sourceIds: [sourceId], dueAt: new Date(Date.now() + 86_400_000).toISOString(),
    evidenceObservationIds: [checked.headObservationId], evidenceRootIds: [original.id],
  };
  expect(await retests.saveCandidates(scope, [proposal])).toEqual([proposal]);
  expect(await readOpeningRetestReviewCandidates(sql, scope)).toEqual([proposal]);

  const evidenceLedger = () => sql`SELECT * FROM opening_learning_observations WHERE workspace_id=${scope.workspaceId}
    AND owner_user_id=${scope.ownerUserId} AND attempt_id=${attempt.id} ORDER BY workspace_history_revision`;
  const eligibilityProjection = () => sql`SELECT * FROM opening_learning_eligibility WHERE workspace_id=${scope.workspaceId}
    AND owner_user_id=${scope.ownerUserId} AND root_observation_id=${original.id}`;
  const beforeSwitch = { evidence: await evidenceLedger(), help: await helpLedger(), eligibility: await eligibilityProjection() };
  expect(beforeSwitch.eligibility).toEqual([expect.objectContaining({
    head_observation_id: checked.headObservationId, independent_attempt: "no", verified_correct: "unknown",
  })]);
  const capabilities = async () => {
    const response = await getCapabilities(request("/capabilities"));
    expect(response.status).toBe(200);
    return response.json();
  };
  expect(await capabilities()).toMatchObject({ capabilities: {
    studySessionV2PhotoAnswer: true, chatArtifacts: false, chatSenseWeave: "off",
  } });
  vi.stubEnv("OPENING_CHAT_ARTIFACTS", "1");
  vi.stubEnv("OPENING_CHAT_SENSEWEAVE", "on");
  vi.stubEnv("OPENING_CHAT_SENSEWEAVE_BETA_USERS", scope.ownerUserId);
  expect(await capabilities()).toMatchObject({ capabilities: { chatArtifacts: true, chatSenseWeave: "on" } });
  expect((await inBothEntries("unverified_only")).observations).toEqual(checkedFacts);
  expect(await summary()).toMatchObject({ status: "ready", groups: [unverifiedGroup] });
  expect({ evidence: await evidenceLedger(), help: await helpLedger(), eligibility: await eligibilityProjection() }).toEqual(beforeSwitch);

  builder.mockClear();
  const continued = await route.next(scope, courseId, {
    ...goalInput, activityId, expectedPathVersion: checkedRoute.currentActivity!.pathVersion,
    observationId: checked.headObservationId, clientKey: randomUUID(),
  });
  if (continued.kind !== "ready") throw new Error(JSON.stringify(continued));
  expect(continued).toMatchObject({ requirementId: requirement.id, action: "reduced_help_practice",
    activity: { learnerFocus: { activityKind: "reduced_help_practice", reasonCode: "self_check_continue" } } });
  expect(builder.mock.lastCall?.[0].observations).toEqual(checkedFacts);
  // Now that the initial activity is completed, a fresh route start must create a new diagnose activity with unverified_only.
  const freshUnverified = await inBothEntries("unverified_only", activityId, true);
  expect(freshUnverified.observations).toEqual(checkedFacts);

  const undo = await reviseObservation(request("/observations/revisions", {
    ...revisionOf(checked.headObservationId), revisionKind: "retract", reason: "Withdraw my reference comparison",
  }));
  expect(undo.status).toBe(201);
  const withdrawn = observationRevisionResultSchema.parse(await undo.json());
  expect(withdrawn).toMatchObject({ rootObservationId: original.id, revisionKind: "retract", observation: null });
  const history = await learning.observationHistory(scope, original.id);
  expect(history.headObservationId).toBe(withdrawn.headObservationId);
  expect(history.revisions.map(row => row.id)).toEqual([original.id, checked.headObservationId, withdrawn.headObservationId]);
  expect(await evidenceLedger()).toEqual([original.id, checked.headObservationId, withdrawn.headObservationId].map(id =>
    expect.objectContaining({ id, attempt_id: attempt.id, grading_work_source: workSource })));
  expect(await helpLedger()).toEqual(released);
  expect(await eligibilityProjection()).toEqual([]);
  expect(await summary()).toMatchObject({ status: "ready", groups: [] });
  // Complete the prior fresh-started activity so the post-retract comparison also exercises a fresh start (resumed: false).
  await sql`UPDATE opening_teaching_activities SET status='completed', updated_at=now()
    WHERE id=${freshUnverified.startedActivityId} AND workspace_id=${scope.workspaceId}`;
  expect((await inBothEntries("no_evidence", freshUnverified.startedActivityId, true)).observations).toEqual([]);
  expect(await courseState()).toMatchObject({ observationId: null, summary: { verified: 0 },
    requirements: [{ status: "unobserved", delayedCheck: notScheduled }] });
  await expect(scheduleChecked()).rejects.toMatchObject({ code: "CONFLICT" });
  expect(await readOpeningRetestReviewCandidates(sql, scope)).toEqual([]);
  expect(await sql`SELECT status,reason FROM opening_retest_activities WHERE workspace_id=${scope.workspaceId}
    AND owner_user_id=${scope.ownerUserId} AND candidate_id=${proposal.id}`).toEqual([
    { status: "invalidated", reason: "evidence_changed" },
  ]);
}, 20_000);
