import { randomUUID } from "node:crypto";
import { createOpeningCourseSpanSessionInTx } from "../../packages/database/src/repositories/opening-span-session";
import { readOpeningSpanCourseBinding } from "../../packages/database/src/repositories/opening-span-course-binding";
import * as courseBindingReader from "../../packages/database/src/repositories/opening-span-course-binding";
import { createOpeningTeachingActivitiesRepository } from "../../packages/database/src/repositories/opening-teaching-activities";
import { normalizeOpeningImportedEvaluation } from "../../packages/database/src/repositories/opening-backup-evaluation";
import { DEFAULT_OPENING_ADAPTIVE_PREFS } from "@aistudy/contracts";
import { nextLearningStep, solveSpanProblem, SPAN_REQUIREMENT_KEY } from "@aistudy/domain";
import { readOpeningSpanPrerequisiteRepair } from "../../packages/database/src/repositories/opening-span-prerequisite-runtime";
import { createOpeningAdaptivePrefsRepository } from "../../packages/database/src/repositories/opening-adaptive-prefs";
import { createSpanHintService } from "../../apps/web/src/features/opening/teaching/span/hint-service";
import { createSpanNextActionService } from "../../apps/web/src/features/opening/teaching/span/next-action-service";
import * as prerequisiteDomain from "@aistudy/domain";
import { getSpanItemIdentity, getSpanTeachingProblem } from "@aistudy/domain/span-heldout-catalog";
import { createSpanPresentationService } from "../../apps/web/src/features/opening/teaching/span/presentation-service";
import { createSpanReservedService } from "../../apps/web/src/features/opening/teaching/span/reserved-service";
import { createSpanLessonSessionService } from "../../apps/web/src/features/opening/teaching/span/lesson-session-service";
import { createOpeningLearningAttemptRepository } from "../../packages/database/src/repositories/opening-learning-attempts";
import { readCourseRouteObservations } from "../../packages/database/src/repositories/opening-course-route-read";
import { lockWorkspaceLearningHistory } from "../../packages/database/src/repositories/opening-learning-facts";
import { insertOpeningLearningObservationInTx } from "../../packages/database/src/repositories/opening-learning-observations";
import { resolveCourseSpanExerciseKeys } from "../../packages/database/src/repositories/opening-course-route-verification-policy";
import { createOpeningSpanTutorContextRepository } from "../../packages/database/src/repositories/opening-span-tutor-context";
import { reviseOpeningLearningObservation } from "../../packages/database/src/repositories/opening-observation-revisions";
import { readOpeningLearningCapacity } from "../../packages/database/src/repositories/opening-learning-capacity";
import { createOpeningLearningDecisionsRepository } from "../../packages/database/src/repositories/opening-learning-decisions";
import * as decisionWriter from "../../packages/database/src/repositories/opening-learning-decisions";
import { readOpeningLearnerState } from "../../packages/database/src/repositories/opening-learner-state-read";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { CourseRouteRequirementInput } from "@aistudy/contracts";
import { createOpeningLearningRepository, createOpeningAiGradingRepository, createOpeningTeachingContentRepository, createWorkspacePreferencesRepository, createOpeningSpanSessionRepository } from "@aistudy/database";
import { assertOpeningCourseRouteReady } from "../../packages/database/src/repositories/opening-course-route-origin";
import { createOpeningAiGradingJobRepository } from "../../packages/database/src/repositories/opening-ai-grading-jobs";
import { createOpeningCourseRouteRepository } from "../../packages/database/src/repositories/opening-course-route";
import { createOpeningAttemptService } from "../../apps/web/src/features/opening/learning/attempt-service";
import { createCourseRouteService } from "../../apps/web/src/features/opening/teaching/course-route-service";
import { createOpeningTeachingResumeService } from "../../apps/web/src/features/opening/teaching/resume-service";
import { createOpeningFixture,type OpeningFixture } from "./opening-fixture";
import { controlledCourseGrading } from "./opening-controlled-grade-fixture";
import { createCourseRouteTestHelpers } from "./fixtures/opening-course-route-helpers";

let f: OpeningFixture;
let gradingFixture: ReturnType<typeof controlledCourseGrading>;
beforeEach(async () => { f = await createOpeningFixture(); gradingFixture = controlledCourseGrading(); vi.stubEnv("OPENING_TEACHING_COMPILER_ENABLED", "1"); vi.stubEnv("OPENING_TEACHING_VALIDATION_ENABLED", "0"); });
afterEach(async () => { vi.restoreAllMocks(); vi.unstubAllEnvs(); await f?.close(); });
const { ready, seed, compile, answer, activityDecision, confirmSpanContent, courseSpanAuthorityFixture, publicCourseSpan, prerequisiteRuntimeFixture, allWorkspaceRows, runtimeSnapshot, finishPrerequisiteBlock } = createCourseRouteTestHelpers(() => ({ f, gradingFixture }));
it.each(["correct","incorrect"] as const)("continues actual AI-only %s feedback without upgrading evidence",async outcome=>{
  gradingFixture.restore();
  const x=await seed(),one=ready(await x.start());await compile(one.activity);
  const result=await answer(one.activity,0,outcome);
  expect(result.observation).toMatchObject({outcome,verdictSource:"ai_graded",eligibility:{verifiedCorrect:"unknown",policyVersion:"opening-evidence-v4",reasonCodes:expect.arrayContaining(["ai_evaluation_uncalibrated"])}});
  const snapshot=await x.repo.read(f.scope,x.courseId,one.activity.id),before=await readOpeningLearningCapacity(f.sql,f.scope);
  const request={goalId:x.goal.id,expectedGoalRevision:1,activityId:one.activity.id,expectedPathVersion:snapshot.currentActivity!.pathVersion,observationId:result.observation.id,clientKey:randomUUID(),minutes:20};
  const next=ready(await x.repo.next(f.scope,x.courseId,request));
  expect(next).toMatchObject({requirementId:x.requirements[0]!.id,action:"diagnose",activity:{learnerFocus:{reasonCode:"unverified_only"}}});
  expect(ready(await x.repo.next(f.scope,x.courseId,request))).toMatchObject({resumed:true,activity:{id:next.activity.id}});
  expect((await readOpeningLearningCapacity(f.sql,f.scope)).usedMinutes).toBe(before.usedMinutes+20);
  expect((await x.repo.read(f.scope,x.courseId)).requirements[0]!.status).not.toBe("verified");
});
it("waits for a queued grading job on ordinary unknown evidence",async()=>{
  const x=await seed(),one=ready(await x.start());await compile(one.activity);
  const result=await answer(one.activity,0,"correct","independent",false);
  const jobs=createOpeningAiGradingJobRepository(f.sql);await jobs.enqueue(f.scope,{observationId:result.observation.id});
  expect(await jobs.read(f.scope,{observationId:result.observation.id})).toMatchObject({status:"queued"});
  const snapshot=await x.repo.read(f.scope,x.courseId,one.activity.id),before=await readOpeningLearningCapacity(f.sql,f.scope);
  expect(await x.repo.next(f.scope,x.courseId,{goalId:x.goal.id,expectedGoalRevision:1,activityId:one.activity.id,expectedPathVersion:snapshot.currentActivity!.pathVersion,observationId:result.observation.id,clientKey:randomUUID(),minutes:20})).toMatchObject({kind:"choice",reason:"evidence_unknown"});
  expect((await readOpeningLearningCapacity(f.sql,f.scope)).usedMinutes).toBe(before.usedMinutes);
});
it("withholds a completed route recommendation when a newer unusable observation becomes the route head", async () => {
  const x = await seed();
  const { activity } = ready(await x.start());
  await compile(activity);
  const { observation: checked, session } = await answer(activity, 0, "correct", "hinted");
  const activities = createOpeningTeachingActivitiesRepository(f.sql);
  const current = await activities.get(f.scope, activity.id);
  await activities.setStatus(f.scope, activity.id, { status: "completed", expectedUpdatedAt: current!.updatedAt });
  const summary = createOpeningTeachingResumeService(f.sql);
  expect((await summary.getSummary(f.scope, activity.id))?.nextStep).toEqual({ kind: "assisted_check", observationId: checked.id });
  expect((await x.repo.read(f.scope, x.courseId, activity.id)).observationId).toBe(checked.id);

  const latest = await createOpeningLearningRepository(f.sql).insertObservation(f.scope, {
    sessionId: session.id, courseId: x.courseId, skillLabel: activity.learnerFocus!.skillLabel,
    sourceIds: activity.sourceIds, clientKey: randomUUID(), answer: "补记一次作答",
    outcome: "unverified", assistance: "unknown", verdictSource: "self_report",
  });
  await f.sql`UPDATE opening_learning_observations SET occurred_at=GREATEST(occurred_at, ${checked.submittedAt ?? checked.occurredAt}::timestamptz + interval '1 second') WHERE id=${latest.id}`;
  expect(latest.eligibility?.usableForCurrentVersion).not.toBe("yes");
  expect((await x.repo.read(f.scope, x.courseId, activity.id)).observationId).toBe(latest.id);
  expect((await summary.getSummary(f.scope, activity.id))?.nextStep).toBeUndefined();
});
it("binds completed ordinary matrix practice to a new check on the same course source", async () => {
  const { courseId, sourceId } = await seed();
  await f.sql`UPDATE course_asset_memberships SET purpose='practice' WHERE course_id=${courseId} AND asset_id=${sourceId}`;
  const learning = createOpeningLearningRepository(f.sql);
  const session = await learning.createSession(f.scope, { courseId, skillLabel: "矩阵加法", sourceIds: [sourceId] });
  const attempts = createOpeningAttemptService(f.sql);
  const attempt = await attempts.create(f.scope, {
    sessionId: session.id, clientKey: randomUUID(), matrixExercise: { sourceId, exerciseKey: "addition", variant: 1 },
  });
  const checked = await attempts.submit(f.scope, attempt.id, {
    clientKey: randomUUID(), answer: "[[5,-3],[-3,1]]", outcome: "unverified", assistance: "hinted", verdictSource: "self_report",
  });
  expect(checked.eligibility).toMatchObject({ verifiedCorrect: "yes", usableForCurrentVersion: "yes" });
  const activityId = attempt.contextAnchor!.activityId!;
  await createOpeningTeachingActivitiesRepository(f.sql).setStatus(f.scope, activityId, { status: "completed" });

  const summary = createOpeningTeachingResumeService(f.sql);
  expect((await summary.getSummary(f.scope, activityId))?.nextStep).toEqual({
    kind: "assisted_check", observationId: checked.id, matrixPractice: { sourceId, exerciseKey: "addition", variant: 2 },
  });
});
it("persists zero source versions through real course start and next without rolling back activities",async()=>{
  const x=await seed(1,0),one=ready(await x.start());
  expect((await activityDecision(one)).sourceVersions).toEqual({[x.sourceId]:[0]});
  expect(one.activity.sourceIds).toContain(x.sourceId);
  await compile(one.activity);const answered=await answer(one.activity,0,"incorrect");
  const snapshot=await x.repo.read(f.scope,x.courseId,one.activity.id);
  const next=ready(await x.repo.next(f.scope,x.courseId,{goalId:x.goal.id,expectedGoalRevision:1,activityId:one.activity.id,
    expectedPathVersion:snapshot.currentActivity!.pathVersion,observationId:answered.observation.id,clientKey:randomUUID(),minutes:20}));
  expect(next.action).toBe("targeted_explain");
  expect((await activityDecision(next)).sourceVersions).toEqual({[x.sourceId]:[0]});
  expect(next.activity.sourceIds).toContain(x.sourceId);
  expect(await f.sql`SELECT id FROM opening_teaching_activities WHERE course_id=${x.courseId}`).toHaveLength(2);
  const [origin]=await f.sql`SELECT status FROM opening_teaching_activities WHERE id=${one.activity.id}`;
  expect(origin!.status).toBe("completed");
});
it("captures course start inputs before writes and never recomputes or backfills replay receipts",async()=>{
  const x=await seed(2),key=randomUUID(),state=await f.sql.begin(tx=>readOpeningLearnerState(tx,f.scope,{courseId:x.courseId}));
  const one=ready(await x.start(0,key)),receipt=await activityDecision(one);
  expect(receipt.stateVersion).toBe(state.stateVersion);
  expect(receipt.sourceVersions).toEqual({[x.sourceId]:[1]});
  expect(receipt.evidenceRefs).toContain(`requirement:${x.requirements[0]!.id}:v1`);
  expect(receipt.candidates).toContainEqual(expect.objectContaining({eligible:false,reasonCodes:expect.arrayContaining(["explicit_requirement_not_selected"])}));
  expect(ready(await x.start(0,key)).activity.id).toBe(one.activity.id);
  expect(ready(await x.start()).activity.id).toBe(one.activity.id);
  await x.goals.update(f.scope,x.goal.id,{expectedRevision:1,successCriteria:"新标准"});
  await f.sql`UPDATE opening_sources SET version=2 WHERE id=${x.sourceId}`;
  expect(await createOpeningLearningDecisionsRepository(f.sql).get(f.scope,receipt.id)).toEqual(receipt);
  expect(await x.start(0,key)).toMatchObject({kind:"choice",reason:"evidence_changed"});
  expect(await createOpeningLearningDecisionsRepository(f.sql).list(f.scope,{layer:"activity",targetId:one.activity.id})).toEqual([receipt]);
  const old=await seed(),oldKey=randomUUID(),legacy=ready(await old.start(0,oldKey));
  await f.sql`DELETE FROM opening_learning_decisions WHERE target_id=${legacy.activity.id}`;
  expect(ready(await old.start(0,oldKey)).activity.id).toBe(legacy.activity.id);
  expect(ready(await old.start()).activity.id).toBe(legacy.activity.id);
  expect(await createOpeningLearningDecisionsRepository(f.sql).list(f.scope,{layer:"activity",targetId:legacy.activity.id})).toEqual([]);
});
it("rolls back course activity, compile, budget and origin completion when its decision write fails",async()=>{
  const x=await seed(),one=ready(await x.start());await compile(one.activity);const answered=await answer(one.activity,0,"incorrect");
  const snapshot=await x.repo.read(f.scope,x.courseId,one.activity.id);
  const before=await f.sql`SELECT id,status,path_version,goal_json FROM opening_teaching_activities WHERE course_id=${x.courseId}`;
  const jobs=await f.sql`SELECT id FROM opening_jobs WHERE workspace_id=${f.scope.workspaceId}`;
  const receipts=await f.sql`SELECT id FROM opening_learning_decisions WHERE workspace_id=${f.scope.workspaceId}`;
  const writer=vi.spyOn(decisionWriter,"recordOpeningLearningDecision").mockRejectedValueOnce(new Error("receipt write failed"));
  try{await expect(x.repo.next(f.scope,x.courseId,{goalId:x.goal.id,expectedGoalRevision:1,activityId:one.activity.id,
    expectedPathVersion:snapshot.currentActivity!.pathVersion,observationId:answered.observation.id,clientKey:randomUUID(),minutes:20})).rejects.toThrow("receipt write failed");}
  finally{writer.mockRestore();}
  expect(await f.sql`SELECT id,status,path_version,goal_json FROM opening_teaching_activities WHERE course_id=${x.courseId}`).toEqual(before);
  expect(await f.sql`SELECT id FROM opening_jobs WHERE workspace_id=${f.scope.workspaceId}`).toEqual(jobs);
  expect(await f.sql`SELECT id FROM opening_learning_decisions WHERE workspace_id=${f.scope.workspaceId}`).toEqual(receipts);
});
it("confirms public span content through the normal manifest API without trusting submitted verification", async () => {
  const x = await confirmSpanContent(), service = createCourseRouteService(f.sql), snapshot = await service.confirm(f.scope, x.courseId, x.request);
  const keys = resolveCourseSpanExerciseKeys(["span-example-2d"]);
  expect(snapshot.requirements[0]!.requirement.verification).toEqual({ kind: "exact", status: "ready", exerciseKeys: keys, rubric: null, missingReasons: [] });
  expect(snapshot.spanBindingOptions?.find(option => option.id === "span-example-2d")).toMatchObject({ version: "1", dimension: 2, familyId: "span:independent-2d" });
  expect(snapshot.spanBindingOptions?.some(option => option.id.includes("validation"))).toBe(false);
  const stored = snapshot.requirements[0]!.requirement;
  expect((await x.repo.confirm(f.scope, x.courseId, x.request)).requirements[0]!.requirement).toEqual(stored);
  expect((await x.repo.confirm(f.scope, x.courseId, { expectedRevisions: [], requirements: [x.requirement], confirmScope: true })).requirements[0]!.requirement).toEqual(stored);
  const before = await f.sql`SELECT id FROM opening_teaching_activities WHERE course_id=${x.courseId}`;
  const budget = await readOpeningLearningCapacity(f.sql, f.scope);
  expect(await service.start(f.scope, x.courseId, { goalId: x.goal.id, expectedGoalRevision: 1, requirementId: stored.id,
    expectedRequirementRevision: stored.revision, clientKey: randomUUID(), minutes: 20 })).toMatchObject({ kind: "choice", reason: "authorization_required" });
  expect(await f.sql`SELECT id FROM opening_teaching_activities WHERE course_id=${x.courseId}`).toEqual(before);
  expect((await readOpeningLearningCapacity(f.sql, f.scope)).usedMinutes).toBe(budget.usedMinutes);
});
it("writes course span authority only from normal confirmation with one budget and an exact atomic receipt", async () => {
  const x = await courseSpanAuthorityFixture(), before = await readOpeningLearningCapacity(f.sql, f.scope);
  const session = await x.create();
  const read = await readOpeningSpanCourseBinding(f.sql, f.scope, session.activityId);
  expect(read?.binding.requirement).toEqual({ id: x.requirement.id, revision: x.requirement.revision,
    stableSkillId: x.requirement.stableSkillId, requirementKey: SPAN_REQUIREMENT_KEY });
  expect(read?.allowedExerciseKeys).toEqual(resolveCourseSpanExerciseKeys(["span-example-2d"]));
  expect((await x.create()).activityId).toBe(session.activityId);
  expect((await readOpeningLearningCapacity(f.sql, f.scope)).usedMinutes).toBe(before.usedMinutes + 20);
  expect(await f.sql`SELECT id FROM opening_jobs WHERE workspace_id=${f.scope.workspaceId} AND kind='compile-teaching-unit'`).toHaveLength(0);
  const [activity] = await f.sql`SELECT * FROM opening_teaching_activities WHERE id=${session.activityId}`;
  expect(activity!.goal_json).toHaveProperty("tutorBudget");
  expect(activity!.goal_json).not.toHaveProperty("learningBudget");
  const decisions = await createOpeningLearningDecisionsRepository(f.sql).list(f.scope, { layer: "activity", targetId: session.activityId });
  expect(decisions).toHaveLength(1);
  expect(decisions[0]?.policyVersion).toBe("course-span-start-1");
  await expect(readOpeningSpanCourseBinding(f.sql, { ...f.scope, ownerUserId: randomUUID() }, session.activityId)).rejects.toMatchObject({ code: "NOT_FOUND" });
  const repo = createOpeningTeachingActivitiesRepository(f.sql);
  await expect(repo.associateCourse(f.scope, session.activityId, { courseId: null })).rejects.toMatchObject({ code: "CONFLICT" });
  await expect(repo.setStatus(f.scope, session.activityId, { status: "completed" })).rejects.toMatchObject({ code: "CONFLICT" });
  await expect(repo.requestCompile(f.scope, session.activityId, randomUUID())).rejects.toMatchObject({ code: "CONFLICT" });
  const attempt = await createOpeningAttemptService(f.sql).create(f.scope, { sessionId: session.sessionId, clientKey: randomUUID(),
    spanExercise: { sourceId: x.sourceId, problemId: "span-example-2d", version: 1 } });
  expect(attempt.courseRequirement?.id).toBe(x.requirement.id);
  expect(await f.sql`SELECT id FROM opening_learning_attempts WHERE activity_id=${session.activityId}`).toHaveLength(2);
  // Preserve history and permit pause even after authority drift; never reinterpret it as an ordinary span session.
  const imported = normalizeOpeningImportedEvaluation("opening_teaching_activities", activity!);
  expect(imported.goal_json).not.toHaveProperty("spanCourseBinding");
  await f.sql.begin(async tx => {
    await tx`UPDATE opening_teaching_activities SET goal_json=${tx.json(imported.goal_json as never)} WHERE id=${session.activityId}`;
    await expect(readOpeningSpanCourseBinding(tx, f.scope, session.activityId)).rejects.toMatchObject({ code: "CONFLICT" });
    throw Object.assign(new Error("test rollback"), { testRollback: true });
  }).catch(error => { if (!error.testRollback) throw error; });
  expect((await readOpeningSpanCourseBinding(f.sql, f.scope, session.activityId))?.binding).toEqual(read?.binding);
  await repo.setStatus(f.scope, session.activityId, { status: "paused" });
  await expect(repo.setStatus(f.scope, session.activityId, { status: "active" })).rejects.toMatchObject({ code: "CONFLICT" });
  await expect(readOpeningSpanCourseBinding(f.sql, f.scope, randomUUID())).rejects.toMatchObject({ code: "NOT_FOUND" });
});
it("runs normal confirm -> explicit P public start -> scoped issue/submit -> trusted attempt/course projection", async () => {
  const x = await publicCourseSpan(), attempts = createOpeningLearningAttemptRepository(f.sql);
  const issued = await attempts.listByActivity(f.scope, x.session.activityId);
  expect(issued).toHaveLength(1);
  const attempt = issued[0]!;
  expect(x.session.moveId).toBe("self_study-reserved");
  expect(attempt.courseRequirement).toEqual({ id: x.requirement.id, revision: x.requirement.revision,
    stableSkillId: x.requirement.stableSkillId, requirementKey: SPAN_REQUIREMENT_KEY });
  expect(resolveCourseSpanExerciseKeys(["span-example-2d"])).toContain(attempt.spanExercise!.id);
  expect(attempt.spanExercise!.familyId).toBe("span:independent-2d");
  const [saved] = await f.sql`SELECT a.create_intent,v.evaluation_spec FROM opening_learning_attempts a
    JOIN opening_learning_item_versions v ON v.id=a.item_version_id WHERE a.id=${attempt.id}`;
  expect(saved!.create_intent.spanCourseBinding.requirement.id).toBe(x.requirement.id);
  expect(saved!.evaluation_spec).not.toHaveProperty("courseRequirement");
  const budget = await readOpeningLearningCapacity(f.sql, f.scope);
  expect((await x.repo.read(f.scope, x.courseId)).currentActivity?.staticLesson?.sessionId).toBe(x.session.sessionId);
  const resumed = ready(await x.service.start(f.scope, x.courseId, x.request));
  expect(resumed.activity.id).toBe(x.session.activityId);
  expect((await readOpeningLearningCapacity(f.sql, f.scope)).usedMinutes).toBe(budget.usedMinutes);
  const submission = { clientKey: randomUUID(), answer: JSON.stringify({ membership: "not_in_span" }),
    outcome: "unverified" as const, assistance: "independent" as const, verdictSource: "self_report" as const };
  const observation = await createOpeningAttemptService(f.sql).submit(f.scope, attempt.id, submission);
  expect(observation).toMatchObject({ attemptId: attempt.id, verdictSource: "deterministic", outcome: "incorrect" });
  expect((await createOpeningAttemptService(f.sql).submit(f.scope, attempt.id, submission)).id).toBe(observation.id);
  expect((await attempts.get(f.scope, attempt.id))?.courseRequirement).toEqual(attempt.courseRequirement);
  const projected = (await readCourseRouteObservations(f.sql, f.scope, x.courseId)).projected.find(row => row.id === observation.id);
  expect(projected?.courseRequirement).toEqual(attempt.courseRequirement);
  expect((await x.repo.read(f.scope, x.courseId)).requirements[0]?.status).toBe("needs_correction");
  await expect(attempts.get(f.otherScope, attempt.id)).resolves.toBeNull();
  await expect(createOpeningAttemptService(f.sql).create(f.scope, { sessionId: x.session.sessionId, clientKey: randomUUID(),
    spanExercise: { sourceId: x.sourceId, problemId: "span-independent-3d", version: 1 } })).rejects.toMatchObject({ code: "CONFLICT" });
  for (const attemptId of [undefined, randomUUID()]) await expect(createOpeningLearningRepository(f.sql).insertObservation(f.scope,
    { sessionId: x.session.sessionId, courseId: x.courseId, skillLabel: attempt.skillLabel, sourceIds: [x.sourceId], attemptId,
      clientKey: randomUUID(), answer: "unbound", outcome: "correct", assistance: "independent" }))
    .rejects.toMatchObject({ code: "CONFLICT", reasonCode: "SPAN_COURSE_BINDING_CHANGED" });
  await expect(createOpeningLearningRepository(f.sql).insertObservation(f.otherScope,
    { sessionId: x.session.sessionId, courseId: x.courseId, skillLabel: attempt.skillLabel, sourceIds: [x.sourceId], attemptId: attempt.id,
      clientKey: randomUUID(), answer: "foreign", outcome: "correct", assistance: "independent" })).rejects.toMatchObject({ code: "NOT_FOUND" });
  expect(await f.sql`SELECT id FROM opening_jobs WHERE workspace_id=${f.scope.workspaceId} AND kind='compile-teaching-unit'`).toHaveLength(0);
});
it.each(["requirement", "goal", "source", "receipt", "attempt_snapshot"])("rejects submit/direct observation/replay after %s drift and preserves original receipt/budget/history", async drift => {
  const x = await publicCourseSpan(), attempt = (await createOpeningLearningAttemptRepository(f.sql).listByActivity(f.scope, x.session.activityId))[0]!;
  const [rawAttempt] = await f.sql`SELECT client_key,create_intent FROM opening_learning_attempts WHERE id=${attempt.id}`;
  const input = { sessionId: x.session.sessionId, courseId: x.courseId, skillLabel: attempt.skillLabel, sourceIds: [x.sourceId], attemptId: attempt.id,
    clientKey: randomUUID(), answer: "{}", outcome: "unverified" as const, assistance: "independent" as const };
  const learning = createOpeningLearningRepository(f.sql), original = await learning.insertObservation(f.scope, input);
  if (drift === "requirement") await f.sql`UPDATE course_requirements SET revision=revision+1 WHERE id=${x.requirement.id}`;
  if (drift === "goal") await x.goals.update(f.scope, x.goal.id, { expectedRevision: 1, successCriteria: "changed" });
  if (drift === "source") await f.sql`UPDATE opening_sources SET version=version+1 WHERE id=${x.sourceId}`;
  if (drift === "receipt") await f.sql`DELETE FROM opening_learning_decisions WHERE target_id=${x.session.activityId}`;
  if (drift === "attempt_snapshot") await f.sql`UPDATE opening_learning_attempts SET create_intent=create_intent-'spanCourseBinding' WHERE id=${attempt.id}`;
  const before = await f.sql`SELECT * FROM opening_workspace_history_revisions WHERE workspace_id=${f.scope.workspaceId}`;
  const activity = await f.sql`SELECT goal_json FROM opening_teaching_activities WHERE id=${x.session.activityId}`;
  for (const key of [input.clientKey, randomUUID()]) await expect(learning.insertObservation(f.scope, { ...input, clientKey: key }))
    .rejects.toMatchObject({ code: "CONFLICT", reasonCode: "SPAN_COURSE_BINDING_CHANGED" });
  await expect(createOpeningAttemptService(f.sql).submit(f.scope, attempt.id, { clientKey: randomUUID(), answer: "{}", outcome: "unverified", assistance: "independent" }))
    .rejects.toMatchObject({ code: "CONFLICT", reasonCode: "SPAN_COURSE_BINDING_CHANGED" });
  await expect(createOpeningLearningAttemptRepository(f.sql).create(f.scope, { sessionId: x.session.sessionId,
    clientKey: String(rawAttempt!.client_key), spanExercise: rawAttempt!.create_intent.spanExercise })).rejects.toMatchObject({ code: "CONFLICT", reasonCode: "SPAN_COURSE_BINDING_CHANGED" });
  expect(await f.sql`SELECT * FROM opening_workspace_history_revisions WHERE workspace_id=${f.scope.workspaceId}`).toEqual(before);
  expect(await f.sql`SELECT goal_json FROM opening_teaching_activities WHERE id=${x.session.activityId}`).toEqual(activity);
  expect(await f.sql`SELECT id FROM opening_learning_observations WHERE activity_id=${x.session.activityId}`).toEqual([{ id: original.id }]);
  const history = await createSpanLessonSessionService(f.sql).read(f.scope, x.courseId, x.session.activityId);
  expect(history).toMatchObject({ originChange: { reason: "evidence_changed" } });
  expect(history.attempts).toHaveLength(1);
  await createOpeningSpanSessionRepository(f.sql).save(f.scope, x.session.activityId, { expectedRevision: x.session.revision,
    intent: x.session.intent, moveId: x.session.moveId, status: "paused" });
});
it("keeps binding on each attempt while reusing an item across explicit root sessions", async () => {
  const x = await publicCourseSpan(), attempts = createOpeningLearningAttemptRepository(f.sql);
  const first = (await attempts.listByActivity(f.scope, x.session.activityId))[0]!;
  const next = ready(await x.service.start(f.scope, x.courseId, { ...x.request, clientKey: randomUUID() }));
  const session = await createOpeningSpanSessionRepository(f.sql).get(f.scope, next.activity.id);
  const reused = await attempts.create(f.scope, { sessionId: session!.sessionId, clientKey: randomUUID(),
    spanExercise: { sourceId: x.sourceId, problemId: first.spanExercise!.id, version: Number(first.spanExercise!.version) } });
  expect(reused.itemVersionId).toBe(first.itemVersionId);
  expect(reused.courseRequirement).toEqual(first.courseRequirement);
  const [item] = await f.sql`SELECT activity_id,evaluation_spec FROM opening_learning_item_versions WHERE id=${reused.itemVersionId!}`;
  expect(item!.activity_id).toBe(x.session.activityId);
  expect(item!.activity_id).not.toBe(next.activity.id);
  expect(item!.evaluation_spec).not.toHaveProperty("courseRequirement");
  const submitted = await createOpeningAttemptService(f.sql).submit(f.scope, reused.id, { clientKey: randomUUID(), answer: "{}", outcome: "unverified", assistance: "independent" });
  expect(submitted.attemptId).toBe(reused.id);
});
it("refuses task/ordinary next and leaves unsupported direct T-to-P repair as a non-executing choice", async () => {
  const x = await publicCourseSpan(), before = await f.sql`SELECT id FROM opening_teaching_activities WHERE course_id=${x.courseId}`;
  expect(await x.service.start(f.scope, x.courseId, { ...x.request, clientKey: randomUUID(), taskId: randomUUID(), expectedTaskVersion: 1 }))
    .toMatchObject({ kind: "choice", reason: "binding_unavailable" });
  expect(await x.repo.next(f.scope, x.courseId, { goalId: x.goal.id, expectedGoalRevision: 1, activityId: x.session.activityId,
    expectedPathVersion: x.session.revision, observationId: null, clientKey: randomUUID(), minutes: 20 }))
    .toMatchObject({ kind: "choice", reason: "binding_unavailable" });
  expect(await f.sql`SELECT id FROM opening_teaching_activities WHERE course_id=${x.courseId}`).toEqual(before);
  const issued = (await createOpeningLearningAttemptRepository(f.sql).listByActivity(f.scope, x.session.activityId))[0]!;
  await createOpeningAttemptService(f.sql).submit(f.scope, issued.id, { clientKey: randomUUID(), answer: JSON.stringify({ membership: "not_in_span" }), outcome: "unverified", assistance: "independent" });
  const scope = await x.repo.read(f.scope, x.courseId);
  const { courseId: _courseId, revision: _revision, lifecycle: _lifecycle, approvedAt: _approvedAt, ...definition } = x.requirement;
  const target: CourseRouteRequirementInput = { ...x.requirements[0]!, id: randomUUID(), stableSkillId: randomUUID(),
    requirementKey: "requirement:target", prerequisiteIds: [x.requirement.id], position: 1 };
  await x.repo.confirm(f.scope, x.courseId, { expectedRevisions: scope.requirements.map(row => ({id:row.requirement.id,revision:row.requirement.revision})),
    requirements: [definition, target], confirmScope: true });
  expect(await x.service.start(f.scope, x.courseId, { ...x.request, requirementId: target.id, expectedRequirementRevision: 1, clientKey: randomUUID() }))
    .toMatchObject({ kind: "choice", reason: "evidence_unknown", requirementIds: [target.id] });
  expect(await f.sql`SELECT id FROM opening_teaching_activities WHERE course_id=${x.courseId}`).toEqual(before);
});
it.each(["wrong", "correct", "unknown", "helped_wrong", "helped_correct", "retract_new", "fresh_wrong", "fresh_correct", "retract_old", "no_drift"] as const)(
  "validates old active B against current original P %s without rewriting history", async scenario => {
  const x = await prerequisiteRuntimeFixture(), started = ready(await x.startB());
  const plan = (await readOpeningSpanPrerequisiteRepair(f.sql, f.scope, started.activity.id))!;
  const lessons = createOpeningSpanSessionRepository(f.sql), session = (await lessons.get(f.scope, started.activity.id))!;
  let observation = x.observation;
  if (scenario !== "retract_old" && scenario !== "no_drift") {
    const excluded = [x.attempt.spanExercise!.id, plan.teachingExample.problemId, plan.practiceVariant.problemId];
    const fresh = resolveCourseSpanExerciseKeys(["span-example-2d"]).map(id => getSpanTeachingProblem(id))
      .find(problem => problem && !excluded.includes(problem.id) && solveSpanProblem(problem).kind === "unique");
    if (scenario.startsWith("fresh") && !fresh) throw new Error("expected independent problem in confirmed P bank");
    const attempts = createOpeningAttemptService(f.sql);
    const attempt = await attempts.create(f.scope, { sessionId: x.attempt.sessionId, clientKey: randomUUID(),
      spanExercise: { sourceId: x.sourceId, problemId: scenario.startsWith("fresh") ? fresh!.id : x.attempt.spanExercise!.id, version: 1 } });
    const problem = attempt.spanExercise!, solution = solveSpanProblem(problem);
    if (solution.kind !== "unique") throw new Error("expected unique controlled P solution");
    expect(problem.familyId).toBe(x.attempt.spanExercise!.familyId);
    if (scenario.startsWith("helped")) await createSpanHintService(f.sql).read(f.scope, { attemptId: attempt.id, level: 1 });
    const correct = scenario === "correct" || scenario === "helped_correct" || scenario === "fresh_correct";
    observation = await attempts.submit(f.scope, attempt.id, { clientKey: randomUUID(),
      answer: scenario === "unknown" ? "unrecognized P response" : JSON.stringify({ membership: "in_span",
        coefficients: correct ? solution.coefficients : ["0", "0"],
        equation: { vectors: correct ? problem.vectors : [["999", "0"], ["0", "999"]], target: problem.target }, coordinateChecks: problem.target }),
      outcome: "unverified", assistance: "independent" });
    expect(observation.id).not.toBe(x.observation.id);
    expect(observation).toMatchObject({ outcome: scenario === "unknown" ? "unverified" : correct ? "correct" : "incorrect", verdictSource: "deterministic" });
    if (scenario.startsWith("helped")) expect(observation.assistance).toBe("hinted");
    if (scenario.startsWith("fresh")) expect(observation.assistance).toBe("independent");
  }
  if (scenario === "retract_new" || scenario === "retract_old") await reviseOpeningLearningObservation(f.sql, f.scope, {
    rootObservationId: observation.rootObservationId ?? observation.id, revisesObservationId: observation.id,
    expectedHead: observation.id, revisionKind: "retract", reason: "撤回先修依据", clientKey: randomUUID() });
  const [latest] = await f.sql`SELECT o.id,o.revision_kind FROM opening_learning_attempts a
    JOIN opening_learning_observations root ON root.id=a.observation_id
    JOIN opening_learning_observations o ON o.id=COALESCE(root.effective_head_id,root.id)
    WHERE a.course_id=${x.courseId} AND a.create_intent->'spanCourseBinding'->'requirement'->>'id'=${x.requirement.id}
      AND NOT (a.create_intent->'spanCourseBinding' ? 'returnTarget')
    ORDER BY a.submitted_at DESC NULLS LAST,a.started_at DESC,a.id DESC LIMIT 1`;
  if (scenario.startsWith("retract")) expect(latest!.revision_kind).toBe("retract");
  else expect(latest!.id).toBe(observation.id);
  const before = await allWorkspaceRows(), chooser = vi.spyOn(prerequisiteDomain, "chooseSpanRepairTeaching");
  const history = await createSpanLessonSessionService(f.sql).read(f.scope, x.courseId, started.activity.id);
  expect(history.session?.activityId).toBe(started.activity.id);
  if (!history.session) throw new Error("expected saved lesson history");
  expect((await x.repo.read(f.scope, x.courseId, started.activity.id)).currentActivity?.id).toBe(started.activity.id);
  if (scenario === "no_drift") {
    expect(ready(await x.startB())).toMatchObject({ action: "prerequisite", resumed: true, activity: { id: started.activity.id } });
    expect(await readOpeningSpanPrerequisiteRepair(f.sql, f.scope, started.activity.id)).toEqual(plan);
    expect(history.prerequisiteRepair).toBeTruthy();
    expect(history.executionUnavailable).toBeUndefined();
  } else {
    const conflict = { code: "CONFLICT", reasonCode: "SPAN_PREREQUISITE_EVIDENCE_CHANGED" };
    await expect(x.startB()).rejects.toMatchObject(conflict);
    await expect(readOpeningSpanPrerequisiteRepair(f.sql, f.scope, started.activity.id)).rejects.toMatchObject(conflict);
    await expect(createSpanPresentationService(f.sql).read(f.scope, { activityId: started.activity.id,
      prerequisiteRepairVersion: 1, stage: "example", clientKey: randomUUID() })).rejects.toMatchObject(conflict);
    expect(history.executionUnavailable?.reasonCode).toBe(conflict.reasonCode);
    expect(history.prerequisiteRepair).toBeUndefined();
  }
  const [saved] = await f.sql`SELECT goal_json FROM opening_teaching_activities WHERE id=${started.activity.id}`;
  expect(saved!.goal_json.spanPrerequisiteRepair).toEqual(plan);
  expect(await f.sql`SELECT id FROM opening_learning_observations WHERE id=${x.observation.id}`).toHaveLength(1);
  expect(chooser).not.toHaveBeenCalled();
  expect(await allWorkspaceRows()).toEqual(before);
  if (scenario !== "no_drift") {
    expect(await lessons.save(f.scope, started.activity.id, { expectedRevision: session.revision,
      intent: session.intent, moveId: session.moveId, status: "paused" })).toMatchObject({ status: "paused", activityId: started.activity.id });
    const paused = await allWorkspaceRows();
    const read = await createSpanLessonSessionService(f.sql).read(f.scope, x.courseId, started.activity.id);
    expect(read.session?.status).toBe("paused");
    if (!read.session) throw new Error("expected paused lesson history");
    expect(read.executionUnavailable?.reasonCode).toBe("SPAN_PREREQUISITE_EVIDENCE_CHANGED");
    expect(await allWorkspaceRows()).toEqual(paused);
  }
});
it("refuses unconfirmed prerequisite scope without manufacturing evidence or a B", async () => {
  const x = await prerequisiteRuntimeFixture();
  await f.sql`UPDATE course_requirements SET approved_at=NULL WHERE id=${x.requirement.id}`;
  const before = await allWorkspaceRows();
  expect(await x.startB()).toMatchObject({ kind: "choice", reason: "scope_unconfirmed" });
  expect(await allWorkspaceRows()).toEqual(before);
});
it("persists real direct P qualification and first B plan exactly once under concurrent public T starts", async () => {
  const x = await prerequisiteRuntimeFixture(), before = await runtimeSnapshot(x.courseId);
  const qualification = vi.spyOn(prerequisiteDomain, "qualifySpanPrerequisiteRepair");
  const [one, two] = await Promise.all([x.startB(), x.startB()]);
  const result = ready(one);
  expect(result).toMatchObject({ action: "prerequisite", requirementId: x.requirement.id });
  expect(ready(two).activity.id).toBe(result.activity.id);
  expect(qualification.mock.results.some(r => r.value.status === "verified_weak")).toBe(true);
  const plan = await readOpeningSpanPrerequisiteRepair(f.sql, f.scope, result.activity.id);
  expect(plan).toMatchObject({ status: "ready", targetSkill: "equation", returnToRequirementId: x.target.id,
    qualification: { status: "verified_weak", basis: { observationId: x.observation.id, attemptId: x.attempt.id } } });
  const session = (await createOpeningSpanSessionRepository(f.sql).get(f.scope, result.activity.id))!;
  expect(session).toMatchObject({ moveId: "self-example", status: "active" });
  const after = await runtimeSnapshot(x.courseId);
  expect(after.activities).toHaveLength(before.activities.length + 1);
  expect(after.sessions).toHaveLength(before.sessions.length + 1);
  expect(after.attempts).toEqual(before.attempts);
  expect(after.capacity.usedMinutes).toBe(before.capacity.usedMinutes + 20);
  const activity = after.activities.find(row => row.id === result.activity.id)!;
  expect(activity.goal_json).toHaveProperty("tutorBudget");
  expect(activity.goal_json).not.toHaveProperty("learningBudget");
  const receipt = after.receipts.filter(row => row.target_id === result.activity.id);
  expect(receipt).toHaveLength(1);
  expect(receipt[0]!.receipt.policyVersion).toBe("next-learning-step-6/span-prerequisite-execution-1");
  expect(JSON.parse(receipt[0]!.receipt.intentVersion).spanPrerequisiteRepair).toEqual(plan);
  const saved = await runtimeSnapshot(x.courseId);
  const chooser = vi.spyOn(prerequisiteDomain, "chooseSpanRepairTeaching");
  for (let i = 0; i < 2; i++) {
    const read = await createSpanLessonSessionService(f.sql).read(f.scope, x.courseId, session.activityId);
    expect(read).toMatchObject({ prerequisiteRepair: { returnToRequirementId: x.target.id } });
  }
  expect(chooser).not.toHaveBeenCalled();
  expect(await runtimeSnapshot(x.courseId)).toEqual(saved);
});
it.each(["correct", "incorrect"] as const)("runs real B release -> exact variant -> POST validation (%s) -> strict idempotent return to T without looping to P", async outcome => {
  const x = await finishPrerequisiteBlock(outcome), before = await runtimeSnapshot(x.courseId);
  const service = createSpanNextActionService(f.sql);
  const [one, two] = await Promise.all([service.next(f.scope, x.returnRequest), service.next(f.scope, { ...x.returnRequest, clientKey: randomUUID() })]);
  expect(one).toMatchObject({ kind: "ready", href: expect.stringContaining(`/opening/courses/${x.courseId}/study?activity=`) });
  expect(two).toEqual({ ...one, resumed: !one.resumed });
  expect([one.resumed, two.resumed].sort()).toEqual([false, true]);
  if (one.kind !== "ready") throw new Error("expected strict T return");
  const after = await runtimeSnapshot(x.courseId), target = after.activities.find(row => row.id === one.activityId)!;
  expect(target.goal_json.courseRoute).toMatchObject({ requirementId: x.target.id, action: "return" });
  expect(target.goal_json).not.toHaveProperty("spanPrerequisiteRepair");
  expect(after.activities.find(row => row.id === x.session.activityId)).toMatchObject({ status: "completed", path_version: x.session.revision + 1 });
  expect(after.activities).toHaveLength(before.activities.length + 1);
  expect(after.capacity.usedMinutes).toBe(before.capacity.usedMinutes + 20);
  expect(after.attempts).toEqual(before.attempts);
  const receipt = after.receipts.find(row => row.target_id === one.activityId)!.receipt;
  expect(receipt.reasonCodes).toContain("bounded_prerequisite_block_return");
  expect(receipt.reasonCodes).not.toContain("verified_prerequisite_return");
  expect(receipt.evidenceRefs).toContain(`observation:${x.observed.id}`);
  expect(JSON.parse(receipt.intentVersion)).toMatchObject({ returnBasis: "bounded_prerequisite_block",
    prerequisiteReturn: { activityId: x.session.activityId, observationId: x.observed.id, outcome, assistance: x.observed.assistance } });
  // Existing requirement verification may count two real exact answers; it is not delayed/mastery evidence.
  expect((await x.repo.read(f.scope, x.courseId)).requirements.find(row => row.requirement.id === x.requirement.id)?.status)
    .toBe(outcome === "correct" ? "verified" : "needs_correction");
});
it.each([
  ["correct", "correct"], ["correct", "incorrect"], ["incorrect", "correct"], ["incorrect", "incorrect"],
] as const)("continues real returned T %s after completed B %s without unknown or a repeated detour", async (targetOutcome, confirmationOutcome) => {
  const fixture = await prerequisiteRuntimeFixture();
  // As in seed(), ready supply is a server-side fixture prerequisite, not a client claim.
  await f.sql`UPDATE course_requirements SET verification=${f.sql.json(fixture.target.verification)} WHERE id=${fixture.target.id}`;
  const x = await finishPrerequisiteBlock(confirmationOutcome, { fixture, started: ready(await fixture.startB()) });
  const returned = await createSpanNextActionService(f.sql).next(f.scope, x.returnRequest);
  if (returned.kind !== "ready") throw new Error("return must be ready");
  const target = (await createOpeningTeachingActivitiesRepository(f.sql).get(f.scope, returned.activityId))!;
  await compile(target);
  const answered = await answer(target, 0, targetOutcome);
  const progress = (await x.repo.read(f.scope, x.courseId)).requirements.find(row => row.requirement.id === x.requirement.id)!;
  const original = await f.sql`SELECT * FROM opening_learning_observations WHERE id=${x.observation.id}`;
  const before = await runtimeSnapshot(x.courseId);
  const request = { goalId: x.goal.id, expectedGoalRevision: 1, activityId: target.id, expectedPathVersion: target.pathVersion,
    observationId: answered.observation.id, clientKey: randomUUID(), minutes: 20 };
  const next = ready(await x.service.next(f.scope, x.courseId, request));
  expect(next.requirementId).toBe(x.target.id);
  expect(next.action).not.toBe("prerequisite");
  expect(ready(await x.service.next(f.scope, x.courseId, request))).toMatchObject({ resumed: true, activity: { id: next.activity.id } });
  const restarted = ready(await x.service.start(f.scope, x.courseId, { ...x.targetRequest, clientKey: randomUUID() }));
  expect(restarted.requirementId).toBe(x.target.id);
  expect(restarted.action).not.toBe("prerequisite");
  const stable = await runtimeSnapshot(x.courseId);
  expect(ready(await x.service.start(f.scope, x.courseId, { ...x.targetRequest, clientKey: randomUUID() })).activity.id).toBe(restarted.activity.id);
  expect(await runtimeSnapshot(x.courseId)).toEqual(stable);
  expect(stable.activities).toHaveLength(before.activities.length + 2);
  expect(stable.capacity.usedMinutes).toBe(before.capacity.usedMinutes + 40);
  expect(stable.attempts).toEqual(before.attempts);
  expect(stable.activities.filter(row => row.goal_json.spanPrerequisiteRepair)).toHaveLength(1);
  expect(await f.sql`SELECT * FROM opening_learning_observations WHERE id=${x.observation.id}`).toEqual(original);
  expect((await x.repo.read(f.scope, x.courseId)).requirements.find(row => row.requirement.id === x.requirement.id)).toEqual(progress);
  const receipt = await activityDecision(next);
  expect(JSON.parse(receipt.intentVersion).progress.find((row: { requirement: { id: string } }) => row.requirement.id === x.requirement.id))
    .toMatchObject({ requirement: progress.requirement, status: progress.status, observationId: progress.observationId, sourcesAvailable: progress.sourcesAvailable });
});
it("grant stop preserves all workspace rows for old and fresh T keys and B return replay", async () => {
  const x = await finishPrerequisiteBlock("incorrect"), returning = createSpanNextActionService(f.sql);
  const returned = await returning.next(f.scope, x.returnRequest);
  if (returned.kind !== "ready") throw new Error("expected T before grant stop");
  const target = (await createOpeningTeachingActivitiesRepository(f.sql).get(f.scope, returned.activityId))!;
  await compile(target);
  const answered = await answer(target, 0, "incorrect");
  const prefs = createOpeningAdaptivePrefsRepository(f.sql), current = await prefs.get(f.scope);
  const grant = current.prefs.spanTutorGrants![x.courseId]!;
  await prefs.patch(f.scope, { spanTutorGrant: { courseId: x.courseId, enabled: false, dailyMinutes: grant.dailyMinutes,
    expiresOn: grant.expiresOn, expectedRevision: grant.revision } });
  const before = await allWorkspaceRows();
  const start = { ...x.targetRequest, clientKey: randomUUID() };
  const next = { goalId: x.goal.id, expectedGoalRevision: 1, activityId: target.id, expectedPathVersion: target.pathVersion,
    observationId: answered.observation.id, clientKey: randomUUID(), minutes: 20 };
  for (const fresh of [false, false, true]) {
    await expect(x.service.start(f.scope, x.courseId, { ...start, ...(fresh ? { clientKey: randomUUID() } : {}) }))
      .rejects.toMatchObject({ code: "CONFLICT", message: "导师授权已停止，原位置保留。" });
    expect(await allWorkspaceRows()).toEqual(before);
    await expect(x.service.next(f.scope, x.courseId, { ...next, ...(fresh ? { clientKey: randomUUID() } : {}) }))
      .rejects.toMatchObject({ code: "CONFLICT", message: "导师授权已停止，原位置保留。" });
    expect(await allWorkspaceRows()).toEqual(before);
  }
  await expect(returning.next(f.scope, { ...x.returnRequest, clientKey: randomUUID() })).rejects.toMatchObject({ code: "CONFLICT" });
  expect(await allWorkspaceRows()).toEqual(before);
});
it.each(["target_revision", "prerequisite_revision", "source", "return_receipt"] as const)(
  "completed B %s drift preserves all workspace rows", async drift => {
  const x = await finishPrerequisiteBlock("incorrect");
  const returned = await createSpanNextActionService(f.sql).next(f.scope, x.returnRequest);
  if (returned.kind !== "ready") throw new Error("expected T before drift");
  if (drift === "target_revision" || drift === "prerequisite_revision") {
    const id = drift === "target_revision" ? x.target.id : x.requirement.id;
    await f.sql`UPDATE course_requirements SET revision=revision+1 WHERE id=${id}`;
  }
  if (drift === "source") await f.sql`UPDATE opening_sources SET version=version+1 WHERE id=${x.sourceId}`;
  if (drift === "return_receipt") {
    const [row] = await f.sql`SELECT id,receipt FROM opening_learning_decisions WHERE target_id=${returned.activityId}`;
    const receipt = structuredClone(row!.receipt); receipt.evidenceRefs = [];
    await f.sql`UPDATE opening_learning_decisions SET receipt=${f.sql.json(receipt)} WHERE id=${row!.id}`;
  }
  const before = await allWorkspaceRows();
  const request = { ...x.targetRequest, expectedRequirementRevision: drift === "target_revision" ? 2 : 1, clientKey: randomUUID() };
  if (drift === "source" || drift === "prerequisite_revision")
    expect(await x.service.start(f.scope, x.courseId, request)).toMatchObject({ kind: "choice", reason: "evidence_unknown" });
  else await expect(x.service.start(f.scope, x.courseId, request)).rejects.toMatchObject({ code: "CONFLICT" });
  expect(await allWorkspaceRows()).toEqual(before);
});
it("Hf03 fails closed on T start and next after a completed B return and a legitimate course grant stop without replay writes", async () => {
  const x = await finishPrerequisiteBlock("incorrect");
  const returned = await createSpanNextActionService(f.sql).next(f.scope, x.returnRequest);
  if (returned.kind !== "ready") throw new Error("return must be ready before stopping authorization");
  const target = (await createOpeningTeachingActivitiesRepository(f.sql).get(f.scope, returned.activityId))!;
  await compile(target);
  const answered = await answer(target, 0, "incorrect");
  const progress = (await x.repo.read(f.scope, x.courseId)).requirements.find(row => row.requirement.id === x.requirement.id)!;
  expect(progress.status).toBe("needs_correction");
  expect(x.observation).toMatchObject({ outcome: "incorrect", verdictSource: "deterministic" });
  const prefs = createOpeningAdaptivePrefsRepository(f.sql), current = await prefs.get(f.scope);
  const grant = current.prefs.spanTutorGrants![x.courseId]!;
  expect(grant.enabled).toBe(true);
  const stopped = await prefs.patch(f.scope, { spanTutorGrant: { courseId: x.courseId, enabled: false,
    dailyMinutes: grant.dailyMinutes, expiresOn: grant.expiresOn, expectedRevision: grant.revision } });
  expect(stopped.prefs.spanTutorGrants?.[x.courseId]).toMatchObject({ enabled: false, revision: grant.revision + 1 });
  // The legitimate preference write precedes the zero-write boundary; keep its new revision.
  const snapshot = async () => ({
    runtime: await runtimeSnapshot(x.courseId),
    observations: await f.sql`SELECT * FROM opening_learning_observations WHERE workspace_id=${f.scope.workspaceId} ORDER BY id`,
    help: await f.sql`SELECT * FROM opening_help_exposures WHERE workspace_id=${f.scope.workspaceId} ORDER BY id`,
    tasks: await f.sql`SELECT * FROM opening_tasks WHERE workspace_id=${f.scope.workspaceId} ORDER BY id`,
    jobs: await f.sql`SELECT * FROM opening_jobs WHERE workspace_id=${f.scope.workspaceId} ORDER BY id`,
    budget: await f.sql`SELECT * FROM opening_budget_reservations WHERE workspace_id=${f.scope.workspaceId} ORDER BY id`,
    preferences: await f.sql`SELECT * FROM workspace_preferences WHERE workspace_id=${f.scope.workspaceId}`,
  });
  const before = await snapshot();
  const startRequest = { ...x.targetRequest, clientKey: randomUUID() };
  const nextRequest = { goalId: x.goal.id, expectedGoalRevision: 1, activityId: target.id, expectedPathVersion: target.pathVersion,
    observationId: answered.observation.id, clientKey: randomUUID(), minutes: 20 };
  for (let replay = 0; replay < 2; replay++) {
    await expect(x.service.start(f.scope, x.courseId, startRequest)).rejects.toMatchObject({
      code: "CONFLICT", message: "导师授权已停止，原位置保留。" });
    expect(await snapshot()).toEqual(before);
    await expect(x.service.next(f.scope, x.courseId, nextRequest)).rejects.toMatchObject({
      code: "CONFLICT", message: "导师授权已停止，原位置保留。" });
    expect(await snapshot()).toEqual(before);
    expect((await x.repo.read(f.scope, x.courseId)).requirements.find(row => row.requirement.id === x.requirement.id)).toEqual(progress);
  }
});
it.each(["operation", "activity", "outcome", "assistance", "refs", "marker", "target", "plan_receipt", "confirmation_retract", "basis_retract"] as const)("refuses completed B detour exemption on %s without writes", async drift => {
  const x = await finishPrerequisiteBlock("incorrect");
  const returned = await createSpanNextActionService(f.sql).next(f.scope, x.returnRequest);
  if (returned.kind !== "ready") throw new Error("return must be ready");
  if (drift === "confirmation_retract" || drift === "basis_retract") {
    const observation = drift === "basis_retract" ? x.observation : x.observed;
    await reviseOpeningLearningObservation(f.sql, f.scope, { rootObservationId: observation.rootObservationId ?? observation.id,
      revisesObservationId: observation.id, expectedHead: observation.id, revisionKind: "retract", reason: "撤回免重复补讲依据", clientKey: randomUUID() });
  } else if (drift === "marker") {
    await f.sql`UPDATE opening_teaching_activities SET goal_json=goal_json-'spanPrerequisiteReturn' WHERE id=${x.session.activityId}`;
  } else if (drift === "target") {
    await f.sql`UPDATE opening_teaching_activities SET goal_json=jsonb_set(goal_json,'{spanPrerequisiteReturn,targetActivityId}',${f.sql.json(randomUUID())}) WHERE id=${x.session.activityId}`;
  } else if (drift === "plan_receipt") {
    await f.sql`UPDATE opening_learning_decisions SET receipt=jsonb_set(receipt,'{intentVersion}',${f.sql.json("{}")}) WHERE target_id=${x.session.activityId}`;
  } else {
    const [saved] = await f.sql`SELECT id,receipt FROM opening_learning_decisions WHERE target_id=${returned.activityId}`;
    const receipt = structuredClone(saved!.receipt), intent = JSON.parse(receipt.intentVersion);
    if (drift === "operation") intent.request.clientKey = randomUUID();
    if (drift === "activity") intent.prerequisiteReturn.activityId = randomUUID();
    if (drift === "outcome") intent.prerequisiteReturn.outcome = "correct";
    if (drift === "assistance") intent.prerequisiteReturn.assistance = "revealed";
    if (drift === "refs") receipt.evidenceRefs = [];
    receipt.intentVersion = JSON.stringify(intent);
    await f.sql`UPDATE opening_learning_decisions SET receipt=${f.sql.json(receipt)} WHERE id=${saved!.id}`;
  }
  const before = await runtimeSnapshot(x.courseId);
  const action = x.service.start(f.scope, x.courseId, { ...x.targetRequest, clientKey: randomUUID() });
  if (drift === "basis_retract") expect(await action).toMatchObject({ kind: "choice", reason: "evidence_unknown" });
  else await expect(action).rejects.toMatchObject({ code: "CONFLICT" });
  expect(await runtimeSnapshot(x.courseId)).toEqual(before);
});
it.each(["target_revision", "prerequisite_revision", "source", "replaced_head"] as const)("does not borrow a completed B exemption across %s drift", async drift => {
  const x = await finishPrerequisiteBlock("incorrect");
  expect(await createSpanNextActionService(f.sql).next(f.scope, x.returnRequest)).toMatchObject({ kind: "ready" });
  if (drift === "target_revision" || drift === "prerequisite_revision") {
    const id = drift === "target_revision" ? x.target.id : x.requirement.id;
    await f.sql`UPDATE course_requirements SET revision=revision+1 WHERE id=${id}`;
  }
  if (drift === "source") await f.sql`UPDATE opening_sources SET version=version+1 WHERE id=${x.sourceId}`;
  if (drift === "replaced_head") await reviseOpeningLearningObservation(f.sql, f.scope, {
    rootObservationId: x.observation.rootObservationId ?? x.observation.id, revisesObservationId: x.observation.id,
    expectedHead: x.observation.id, revisionKind: "replace", reason: "重核先修依据", clientKey: randomUUID(),
    replacement: { answer: x.observation.answer, outcome: "unverified", assistance: "independent" } });
  const before = await runtimeSnapshot(x.courseId);
  const action = x.service.start(f.scope, x.courseId, { ...x.targetRequest,
    expectedRequirementRevision: drift === "target_revision" ? 2 : 1, clientKey: randomUUID() });
  if (drift === "target_revision") await expect(action).rejects.toMatchObject({ code: "CONFLICT" });
  else expect(await action).toMatchObject({ kind: "choice", reason: "evidence_unknown" });
  expect(await runtimeSnapshot(x.courseId)).toEqual(before);
});
it("propagates real NOWAIT 55P03 while validating a completed B detour exemption", async () => {
  const x = await finishPrerequisiteBlock("incorrect");
  expect(await createSpanNextActionService(f.sql).next(f.scope, x.returnRequest)).toMatchObject({ kind: "ready" });
  const before = await runtimeSnapshot(x.courseId), original = courseBindingReader.readOpeningSpanCourseBinding;
  const holder = await f.sql.reserve();
  try {
    await holder`BEGIN`;
    await holder`SELECT id FROM opening_learning_attempts WHERE id=${x.confirmation.id} FOR UPDATE`;
    vi.spyOn(courseBindingReader, "readOpeningSpanCourseBinding").mockImplementation(async (db, scope, activityId, options) => {
      if (activityId === x.session.activityId && options?.lockSources) await f.sql.begin(async tx => {
        await tx`SELECT id FROM opening_learning_attempts WHERE id=${x.confirmation.id} FOR SHARE NOWAIT`;
      });
      return original(db, scope, activityId, options);
    });
    await expect(x.service.start(f.scope, x.courseId, { ...x.targetRequest, clientKey: randomUUID() })).rejects.toMatchObject({ code: "55P03" });
    expect(await runtimeSnapshot(x.courseId)).toEqual(before);
  } finally { await holder`ROLLBACK`; holder.release(); }
});
it("does not reuse a completed B for a new real P wrong basis", async () => {
  const x = await finishPrerequisiteBlock("incorrect");
  expect(await createSpanNextActionService(f.sql).next(f.scope, x.returnRequest)).toMatchObject({ kind: "ready" });
  const attempt = await createOpeningAttemptService(f.sql).create(f.scope, { sessionId: x.attempt.sessionId, clientKey: randomUUID(),
    spanExercise: { sourceId: x.sourceId, problemId: x.attempt.spanExercise!.id, version: 1 } });
  const observation = await createOpeningAttemptService(f.sql).submit(f.scope, attempt.id, { clientKey: randomUUID(),
    answer: JSON.stringify({ membership: "in_span", coefficients: ["0", "0"], equation: { vectors: [["999", "0"], ["0", "999"]], target: attempt.spanExercise!.target },
      coordinateChecks: attempt.spanExercise!.target }), outcome: "unverified", assistance: "independent" });
  expect(observation).toMatchObject({ outcome: "incorrect", verdictSource: "deterministic" });
  expect(observation.id).not.toBe(x.observation.id);
  const before = await runtimeSnapshot(x.courseId), qualification = vi.spyOn(prerequisiteDomain, "qualifySpanPrerequisiteRepair");
  const result = await x.service.start(f.scope, x.courseId, { ...x.targetRequest, clientKey: randomUUID() });
  // A new basis must run admission again; existing delivered help may honestly exhaust the finite pair.
  if (result.kind === "ready") {
    expect(result.action).toBe("prerequisite");
    const plan = await readOpeningSpanPrerequisiteRepair(f.sql, f.scope, result.activity.id);
    expect(plan?.qualification).toMatchObject({ basis: { observationId: observation.id } });
  } else {
    expect(result).toMatchObject({ kind: "choice", reason: "evidence_unknown" });
    expect(await runtimeSnapshot(x.courseId)).toEqual(before);
  }
  expect(qualification.mock.results.some(r => r.value.status === "verified_weak" && r.value.basis.observationId === observation.id)).toBe(true);
  // The newest non-B attempt still wins after retraction; never search backward
  // to the older wrong answer (which already has a completed B).
  await reviseOpeningLearningObservation(f.sql, f.scope, { rootObservationId: observation.rootObservationId ?? observation.id,
    revisesObservationId: observation.id, expectedHead: observation.id, revisionKind: "retract", reason: "撤回最新先修答案", clientKey: randomUUID() });
  const retracted = await runtimeSnapshot(x.courseId);
  expect(await x.service.start(f.scope, x.courseId, { ...x.targetRequest, clientKey: randomUUID() }))
    .toMatchObject({ kind: "choice", reason: "evidence_unknown" });
  expect(await runtimeSnapshot(x.courseId)).toEqual(retracted);
});
it.each([false, true])("allows original T start and next when P's own current trusted exact head rules out a weak detour (helped=%s)", async helped => {
  const x = await prerequisiteRuntimeFixture(120, "correct", helped);
  expect(x.observation.assistance).toBe(helped ? "hinted" : "independent");
  const originalProgress = (await x.repo.read(f.scope, x.courseId)).requirements.find(row => row.requirement.id === x.requirement.id)!;
  expect(originalProgress.status).toBe(helped ? "assisted" : "needs_verification");
  const qualification = vi.spyOn(prerequisiteDomain, "qualifySpanPrerequisiteRepair");
  const started = ready(await x.startB());
  expect(started.requirementId).toBe(x.target.id);
  expect(started.action).not.toBe("prerequisite");
  expect(started.activity.staticLesson).toBeUndefined();
  expect(qualification.mock.results.some(r => r.value.reasonCode === "prerequisite_not_verified_weak")).toBe(true);
  await compile(started.activity);
  const answered = await answer(started.activity, 0, "incorrect");
  const route = await x.repo.read(f.scope, x.courseId, started.activity.id);
  const next = ready(await x.service.next(f.scope, x.courseId, { goalId: x.goal.id, expectedGoalRevision: 1,
    activityId: started.activity.id, expectedPathVersion: route.currentActivity!.pathVersion, observationId: answered.observation.id,
    clientKey: randomUUID(), minutes: 20 }));
  expect(next).toMatchObject({ requirementId: x.target.id, action: "targeted_explain" });
  expect(await f.sql`SELECT id FROM opening_teaching_activities WHERE course_id=${x.courseId} AND goal_json ? 'spanPrerequisiteRepair'`).toHaveLength(0);
  const receipt = await activityDecision(next);
  expect(JSON.parse(receipt.intentVersion).progress.find((row: { requirement: { id: string } }) => row.requirement.id === x.requirement.id))
    .toMatchObject({ status: originalProgress.status, observationId: x.observation.id });
  expect((await x.repo.read(f.scope, x.courseId)).requirements.find(row => row.requirement.id === x.requirement.id)).toEqual(originalProgress);
});
it.each(["active", "paused"] as const)("binds two pre-exposure independent B returns to their own confirmations with first T %s", async status => {
  const fixture = await prerequisiteRuntimeFixture();
  const first = ready(await fixture.startB());
  const second = ready(await fixture.service.start(f.scope, fixture.courseId, { ...fixture.targetRequest, clientKey: randomUUID() }));
  expect(second.activity.id).not.toBe(first.activity.id);
  const plans = await Promise.all([first, second].map(started => readOpeningSpanPrerequisiteRepair(f.sql, f.scope, started.activity.id)));
  expect(plans[0]!.qualification).toEqual(plans[1]!.qualification);
  expect(await f.sql`SELECT id FROM opening_help_exposures WHERE workspace_id=${f.scope.workspaceId}`).toHaveLength(0);
  const one = await finishPrerequisiteBlock("correct", { fixture, started: first });
  const service = createSpanNextActionService(f.sql), returnedOne = await service.next(f.scope, one.returnRequest);
  if (returnedOne.kind !== "ready") throw new Error("first return must be ready");
  if (status === "paused") await createOpeningTeachingActivitiesRepository(f.sql).setStatus(f.scope, returnedOne.activityId, { status: "paused" });
  const two = await finishPrerequisiteBlock("incorrect", { fixture, started: second });
  expect(two.observed.id).not.toBe(one.observed.id);
  const before = await runtimeSnapshot(fixture.courseId);
  const [returnedTwo, replay] = await Promise.all([service.next(f.scope, two.returnRequest),
    service.next(f.scope, { ...two.returnRequest, clientKey: randomUUID() })]);
  if (returnedTwo.kind !== "ready" || replay.kind !== "ready") throw new Error("second return must be ready");
  expect(returnedTwo.activityId).not.toBe(returnedOne.activityId);
  expect(replay.activityId).toBe(returnedTwo.activityId);
  expect([returnedTwo.resumed, replay.resumed].sort()).toEqual([false, true]);
  const after = await runtimeSnapshot(fixture.courseId);
  expect(after.activities).toHaveLength(before.activities.length + 1);
  expect(after.capacity.usedMinutes).toBe(before.capacity.usedMinutes + 20);
  for (const [block, returned] of [[one, returnedOne], [two, returnedTwo]] as const) {
    const receipts = after.receipts.filter(row => row.target_id === returned.activityId);
    expect(receipts).toHaveLength(1);
    expect(JSON.parse(receipts[0]!.receipt.intentVersion)).toMatchObject({ returnBasis: "bounded_prerequisite_block",
      prerequisiteReturn: { activityId: block.session.activityId, observationId: block.observed.id,
        outcome: block.observed.outcome, assistance: block.observed.assistance } });
    expect(receipts[0]!.receipt.evidenceRefs).toEqual(expect.arrayContaining([
      `activity:${block.session.activityId}`, `observation:${block.observed.id}`]));
    expect(receipts[0]!.receipt.reasonCodes).not.toContain("verified_prerequisite_return");
    expect(after.activities.find(row => row.id === block.session.activityId)!.goal_json.spanPrerequisiteReturn)
      .toMatchObject({ observationId: block.observed.id, targetActivityId: returned.activityId });
  }
  expect(after.activities.find(row => row.id === returnedOne.activityId)!.status).toBe(status);
  expect(await service.next(f.scope, { ...one.returnRequest, clientKey: randomUUID() })).toMatchObject({ activityId: returnedOne.activityId, resumed: true });
  expect(await runtimeSnapshot(fixture.courseId)).toEqual(after);
  // A receipt with another B's confirmation must not restore this completed B.
  const secondReceipt = after.receipts.find(row => row.target_id === returnedTwo.activityId)!;
  const corrupted = structuredClone(secondReceipt.receipt);
  const intent = JSON.parse(corrupted.intentVersion);
  intent.prerequisiteReturn.observationId = one.observed.id;
  corrupted.intentVersion = JSON.stringify(intent);
  await f.sql`UPDATE opening_learning_decisions SET receipt=${f.sql.json(corrupted)} WHERE id=${secondReceipt.id}`;
  const tampered = await runtimeSnapshot(fixture.courseId);
  await expect(service.next(f.scope, two.returnRequest)).rejects.toMatchObject({ code: "CONFLICT", reasonCode: "SPAN_PREREQUISITE_RECEIPT_MISMATCH" });
  expect(await runtimeSnapshot(fixture.courseId)).toEqual(tampered);
});
it.each(["operation", "activity", "outcome", "assistance", "refs"] as const)("refuses B return replay with changed receipt %s without writes", async field => {
  const x = await finishPrerequisiteBlock("incorrect"), service = createSpanNextActionService(f.sql);
  const returned = await service.next(f.scope, x.returnRequest);
  if (returned.kind !== "ready") throw new Error("return must be ready");
  const [saved] = await f.sql`SELECT id,receipt FROM opening_learning_decisions WHERE target_id=${returned.activityId}
    AND workspace_id=${f.scope.workspaceId} AND owner_user_id=${f.scope.ownerUserId}`;
  const receipt = structuredClone(saved!.receipt), intent = JSON.parse(receipt.intentVersion);
  if (field === "operation") intent.request.clientKey = `span-prerequisite-return:${randomUUID()}:${x.observed.id}`;
  if (field === "activity") intent.prerequisiteReturn.activityId = randomUUID();
  if (field === "outcome") intent.prerequisiteReturn.outcome = "correct";
  if (field === "assistance") intent.prerequisiteReturn.assistance = x.observed.assistance === "independent" ? "hinted" : "independent";
  if (field === "refs") receipt.evidenceRefs = receipt.evidenceRefs.filter((ref: string) => ref !== `observation:${x.observed.id}`);
  receipt.intentVersion = JSON.stringify(intent);
  await f.sql`UPDATE opening_learning_decisions SET receipt=${f.sql.json(receipt)} WHERE id=${saved!.id}`;
  const before = await runtimeSnapshot(x.courseId);
  await expect(service.next(f.scope, { ...x.returnRequest, clientKey: randomUUID() }))
    .rejects.toMatchObject({ code: "CONFLICT", reasonCode: "SPAN_PREREQUISITE_RECEIPT_MISMATCH" });
  expect(await runtimeSnapshot(x.courseId)).toEqual(before);
});
it.each(["budget", "receipt"])("rolls back B first-save activity/session/plan/history/budget on %s failure", async failure => {
  const x = await prerequisiteRuntimeFixture(failure === "budget" ? 20 : 120), before = await runtimeSnapshot(x.courseId);
  if (failure === "receipt") vi.spyOn(decisionWriter, "recordOpeningLearningDecision")
    .mockRejectedValueOnce(Object.assign(new Error("B receipt failure"), { code: "55P03" }));
  await expect(x.startB()).rejects.toMatchObject({ code: failure === "receipt" ? "55P03" : "CONFLICT" });
  expect(await runtimeSnapshot(x.courseId)).toEqual(before);
});
it.each(["replace", "retract", "relation", "source", "receipt"] as const)("refuses saved B %s drift without reselecting or rewriting original plan/receipt", async drift => {
  const x = await finishPrerequisiteBlock(), session = x.session;
  if (drift === "replace" || drift === "retract") await reviseOpeningLearningObservation(f.sql, f.scope, {
    rootObservationId: x.observation.rootObservationId ?? x.observation.id, revisesObservationId: x.observation.id,
    expectedHead: x.observation.id, reason: "核对先修原始依据", clientKey: randomUUID(),
    ...(drift === "replace" ? { revisionKind: "replace", replacement: { answer: x.observation.answer, outcome: "unverified", assistance: "independent" } } : { revisionKind: "retract" }) });
  if (drift === "relation") {
    const snapshot = await x.repo.read(f.scope, x.courseId);
    await x.service.confirm(f.scope, x.courseId, { expectedRevisions: snapshot.requirements.map(row => ({ id: row.requirement.id, revision: row.requirement.revision })),
      requirements: snapshot.requirements.map(({ requirement: { courseId: _c, revision: _r, lifecycle: _l, approvedAt: _a, ...definition } }) =>
        definition.id === x.target.id ? { ...definition, prerequisiteIds: [] } : definition), confirmScope: true });
  }
  if (drift === "source") await f.sql`UPDATE opening_sources SET version=version+1 WHERE id=${x.sourceId}`;
  if (drift === "receipt") await f.sql`UPDATE opening_learning_decisions SET receipt=jsonb_set(receipt,'{intentVersion}',${f.sql.json("{}")}) WHERE target_id=${session.activityId}`;
  const before = await runtimeSnapshot(x.courseId), chooser = vi.spyOn(prerequisiteDomain, "chooseSpanRepairTeaching");
  await expect(readOpeningSpanPrerequisiteRepair(f.sql, f.scope, session.activityId)).rejects.toMatchObject({ code: "CONFLICT" });
  const read = await createSpanLessonSessionService(f.sql).read(f.scope, x.courseId, session.activityId);
  expect("executionUnavailable" in read ? read.executionUnavailable : undefined).toBeTruthy();
  expect("prerequisiteRepair" in read ? read.prerequisiteRepair : undefined).toBeFalsy();
  const route = await x.repo.read(f.scope, x.courseId, session.activityId);
  expect(route.currentActivity?.id).toBe(session.activityId);
  const history = await readCourseRouteObservations(f.sql, f.scope, x.courseId);
  expect(history.raw.some(row => row.id === x.observed.id)).toBe(true);
  if (["relation", "source", "receipt"].includes(drift))
    expect(history.projected.find(row => row.id === x.observed.id)?.courseRequirement).toBeUndefined();
  await expect(createSpanPresentationService(f.sql).read(f.scope, { activityId: session.activityId,
    prerequisiteRepairVersion: 1, stage: "example", clientKey: randomUUID() })).rejects.toMatchObject({ code: "CONFLICT" });
  expect(chooser).not.toHaveBeenCalled();
  expect(await runtimeSnapshot(x.courseId)).toEqual(before);
  await createOpeningSpanSessionRepository(f.sql).save(f.scope, session.activityId, { expectedRevision: session.revision,
    intent: session.intent, moveId: session.moveId, status: "paused" });
});
it("does not swallow a real SQL NOWAIT 55P03 while reading course B history", async () => {
  const x = await finishPrerequisiteBlock(), original = courseBindingReader.readOpeningSpanCourseAttempt;
  const holder = await f.sql.reserve();
  try {
    await holder`BEGIN`;
    await holder`SELECT id FROM opening_learning_attempts WHERE id=${x.confirmation.id} FOR UPDATE`;
    vi.spyOn(courseBindingReader, "readOpeningSpanCourseAttempt").mockImplementation(async (db, scope, attempt, current) => {
      if (attempt.id === x.confirmation.id) await f.sql.begin(async tx => {
        await tx`SELECT id FROM opening_learning_attempts WHERE id=${x.confirmation.id} FOR SHARE NOWAIT`;
      });
      return original(db, scope, attempt, current);
    });
    await expect(x.repo.read(f.scope, x.courseId, x.session.activityId)).rejects.toMatchObject({ code: "55P03" });
  } finally { await holder`ROLLBACK`; holder.release(); }
});
it("keeps B retry first answer/help, semantic replay and stale CAS restrictions on the persisted plan", async () => {
  const x = await prerequisiteRuntimeFixture(), started = ready(await x.startB());
  const lessons = createOpeningSpanSessionRepository(f.sql), issuer = createSpanReservedService(f.sql);
  let session = (await lessons.get(f.scope, started.activity.id))!;
  await createSpanPresentationService(f.sql).read(f.scope, { activityId: session.activityId,
    prerequisiteRepairVersion: 1, stage: "example", clientKey: randomUUID() });
  session = await lessons.save(f.scope, session.activityId, { expectedRevision: session.revision,
    intent: session.intent, moveId: "self-faded", status: "active" });
  const request = { activityId: session.activityId, prerequisiteRepairVersion: 1, expectedRevision: session.revision,
    stage: "variant", clientKey: randomUUID() };
  const variant = await issuer.issue(f.scope, request);
  const retryRequest = { ...request, retryAfterAttemptId: variant.id };
  await expect(issuer.issue(f.scope, retryRequest)).rejects.toMatchObject({ code: "CONFLICT" });
  const first = await createOpeningAttemptService(f.sql).submit(f.scope, variant.id, { clientKey: randomUUID(),
    answer: JSON.stringify({ membership: "in_span", coefficients: ["0", "0"] }), outcome: "unverified", assistance: "independent" });
  const [retry, replay] = await Promise.all([issuer.issue(f.scope, retryRequest), issuer.issue(f.scope, { ...retryRequest, clientKey: randomUUID() })]);
  expect(replay).toEqual(retry);
  expect(retry.id).not.toBe(variant.id);
  expect(retry.itemVersionId).toBe(variant.itemVersionId);
  await expect(issuer.issue(f.scope, { ...retryRequest, expectedRevision: session.revision + 1 })).rejects.toMatchObject({ code: "CONFLICT" });
  await expect(createOpeningLearningAttemptRepository(f.sql).create(f.scope, { sessionId: session.sessionId,
    clientKey: randomUUID(), spanExercise: { sourceId: x.sourceId, problemId: retry.spanExercise!.id, version: 1 } })).rejects.toMatchObject({ code: "CONFLICT" });
  const solution = solveSpanProblem(retry.spanExercise!);
  if (solution.kind !== "unique") throw new Error("requires unique solution");
  const corrected = await createOpeningAttemptService(f.sql).submit(f.scope, retry.id, { clientKey: randomUUID(),
    answer: JSON.stringify({ membership: "in_span", coefficients: solution.coefficients,
      equation: { vectors: retry.spanExercise!.vectors, target: retry.spanExercise!.target }, coordinateChecks: retry.spanExercise!.target }),
    outcome: "unverified", assistance: "independent" });
  expect(corrected).toMatchObject({ outcome: "correct", serverEvaluation: { coreEvidenceComplete: true } });
  expect(corrected.assistance).not.toBe("independent");
  const [original] = await f.sql`SELECT answer,server_evaluation FROM opening_learning_observations WHERE id=${first.id}`;
  expect(original).toEqual({ answer: first.answer, server_evaluation: first.serverEvaluation });
  await lessons.save(f.scope, session.activityId, { expectedRevision: session.revision, intent: session.intent,
    moveId: "self_study-reserved", status: "active" });
});
it.each(["receipt", "configuration", "head", "budget"] as const)("keeps B confirmation position and all writes atomic on strict return %s failure", async failure => {
  const x = await finishPrerequisiteBlock();
  if (failure === "configuration") vi.stubEnv("OPENING_TEACHING_COMPILER_ENABLED", "0");
  if (failure === "budget") await f.sql`UPDATE workspace_preferences SET learning_management=${f.sql.json({
    dailyMinutes: 40, bufferMinutes: 0, revision: 1, updatedAt: new Date().toISOString() })} WHERE workspace_id=${f.scope.workspaceId}`;
  if (failure === "head") await reviseOpeningLearningObservation(f.sql, f.scope, {
    rootObservationId: x.observed.rootObservationId ?? x.observed.id, revisesObservationId: x.observed.id, expectedHead: x.observed.id,
    revisionKind: "retract", reason: "撤回本次确认", clientKey: randomUUID() });
  const before = await runtimeSnapshot(x.courseId);
  if (failure === "receipt") vi.spyOn(decisionWriter, "recordOpeningLearningDecision")
    .mockRejectedValueOnce(Object.assign(new Error("T return receipt failure"), { code: "55P03" }));
  const returning = createSpanNextActionService(f.sql).next(f.scope, x.returnRequest);
  if (failure === "configuration") expect(await returning).toMatchObject({ kind: "choice", reason: "evidence_changed" });
  else await expect(returning).rejects.toMatchObject({ code: failure === "receipt" ? "55P03" : "CONFLICT" });
  expect(await runtimeSnapshot(x.courseId)).toEqual(before);
});
it.each(["start", "return"] as const)("holds history before owner/source/root locks on B %s and rechecks a concurrent retract", async operation => {
  const x = operation === "return" ? await finishPrerequisiteBlock() : await prerequisiteRuntimeFixture();
  const connection = await f.sql.reserve();
  let pending: Promise<unknown> | undefined;
  try {
    const [backend] = await connection`SELECT pg_backend_pid() AS pid`;
    const pinned = new Proxy(f.sql, { get(target, key, receiver) {
      if (key === "begin") return async (callback: (tx: import("postgres").TransactionSql) => Promise<unknown>) => {
        await connection`BEGIN`;
        try { const result = await callback(connection as unknown as import("postgres").TransactionSql); await connection`COMMIT`; return result; }
        catch (error) { await connection`ROLLBACK`; throw error; }
      };
      return Reflect.get(target, key, receiver);
    } });
    await f.sql.begin(async tx => {
      await lockWorkspaceLearningHistory(tx, f.scope);
      pending = operation === "start" ? createCourseRouteService(pinned).start(f.scope, x.courseId, x.targetRequest)
        : createSpanNextActionService(pinned).next(f.scope, (x as Awaited<ReturnType<typeof finishPrerequisiteBlock>>).returnRequest);
      void pending.catch(() => undefined);
      let blocked = false;
      for (let i = 0; i < 100; i++) {
        const [waiting] = await tx`SELECT cardinality(pg_blocking_pids(${Number(backend!.pid)}))>0 AS blocked`;
        if (waiting?.blocked) { blocked = true; break; }
      }
      expect(blocked).toBe(true);
      // Each NOWAIT succeeds while the other backend waits on history: no reverse acquisition.
      await tx`SELECT id FROM workspaces WHERE id=${f.scope.workspaceId} FOR UPDATE NOWAIT`;
      await tx`SELECT id FROM courses WHERE id=${x.courseId} FOR UPDATE NOWAIT`;
      await tx`SELECT id FROM opening_sources WHERE id=${x.sourceId} FOR UPDATE NOWAIT`;
      const observation = operation === "start" ? x.observation : (x as Awaited<ReturnType<typeof finishPrerequisiteBlock>>).observed;
      await tx`SELECT id FROM opening_learning_observations WHERE id=${observation.id} FOR UPDATE NOWAIT`;
      const nested = new Proxy(tx, { get(target, key, receiver) {
        if (key === "begin") return (callback: (nested: import("postgres").TransactionSql) => Promise<unknown>) => target.savepoint(callback);
        return Reflect.get(target, key, receiver);
      } }) as unknown as import("postgres").Sql;
      await reviseOpeningLearningObservation(nested, f.scope, { rootObservationId: observation.rootObservationId ?? observation.id,
        revisesObservationId: observation.id, expectedHead: observation.id, revisionKind: "retract", reason: "并发撤回原依据", clientKey: randomUUID() });
    });
    const before = await runtimeSnapshot(x.courseId);
    if (operation === "start") expect(await pending).toMatchObject({ kind: "choice", reason: "evidence_unknown" });
    else await expect(pending).rejects.toMatchObject({ code: "CONFLICT" });
    expect(await runtimeSnapshot(x.courseId)).toEqual(before);
  } finally { await pending?.catch(() => undefined); connection.release(); }
});
it("preserves a legacy finite confirmation until explicit spanBindings upgrades it under manifest CAS", async () => {
  const x = await courseSpanAuthorityFixture();
  const expanded = x.requirement.verification.exerciseKeys;
  const legacy = expanded.filter(id => getSpanItemIdentity(id)?.purpose !== "teaching");
  // Compatibility fixture only: this is an old stored confirmation, never positive B authority.
  await f.sql`UPDATE course_requirements SET verification=jsonb_set(verification,'{exerciseKeys}',${f.sql.json(legacy)}) WHERE id=${x.requirement.id}`;
  const current = await x.repo.read(f.scope, x.courseId);
  const manifest = current.requirements.map(({ requirement: { courseId: _c, revision: _r, lifecycle: _l, approvedAt: _a, ...definition } }) => definition);
  const before = await f.sql`SELECT * FROM course_requirements WHERE id=${x.requirement.id}`;
  const request = { expectedRevisions: [{ id: x.requirement.id, revision: x.requirement.revision }], requirements: manifest, confirmScope: true as const };
  await x.repo.confirm(f.scope, x.courseId, request);
  expect(await f.sql`SELECT * FROM course_requirements WHERE id=${x.requirement.id}`).toEqual(before);
  const explicit = { ...request, spanBindings: [{ requirementId: x.requirement.id, exerciseKeys: ["span-example-2d"], confirmContent: true as const }] };
  await expect(x.repo.confirm(f.scope, x.courseId, { ...explicit, expectedRevisions: [] })).rejects.toMatchObject({ code: "CONFLICT" });
  expect(await f.sql`SELECT * FROM course_requirements WHERE id=${x.requirement.id}`).toEqual(before);
  const upgraded = await x.repo.confirm(f.scope, x.courseId, explicit);
  expect(upgraded.requirements[0]!.requirement).toMatchObject({ revision: x.requirement.revision + 1,
    verification: { exerciseKeys: expanded } });
  expect((await x.repo.confirm(f.scope, x.courseId, explicit)).requirements[0]!.requirement.revision).toBe(x.requirement.revision + 1);
});
it("serializes concurrent public start into one root/session/attempt/budget/receipt", async () => {
  const x = await courseSpanAuthorityFixture(), service = createCourseRouteService(f.sql);
  const { courseId: _courseId, ...request } = x.writerRequest;
  const before = await readOpeningLearningCapacity(f.sql, f.scope);
  const [one, two] = await Promise.all([service.start(f.scope, x.courseId, request), service.start(f.scope, x.courseId, request)]);
  expect(ready(one).activity.id).toBe(ready(two).activity.id);
  expect(await f.sql`SELECT id FROM opening_teaching_activities WHERE course_id=${x.courseId}`).toHaveLength(1);
  expect(await f.sql`SELECT id FROM opening_learning_sessions WHERE course_id=${x.courseId}`).toHaveLength(1);
  expect(await f.sql`SELECT id FROM opening_learning_attempts WHERE course_id=${x.courseId}`).toHaveLength(1);
  expect(await f.sql`SELECT id FROM opening_learning_decisions WHERE target_id=${ready(one).activity.id}`).toHaveLength(1);
  expect((await readOpeningLearningCapacity(f.sql, f.scope)).usedMinutes).toBe(before.usedMinutes + 20);
});
it("rechecks final observation authority after successful preflight while a second connection changes the requirement", async () => {
  const x = await publicCourseSpan();
  const attempt = (await createOpeningLearningAttemptRepository(f.sql).listByActivity(f.scope, x.session.activityId))[0]!;
  await createOpeningLearningAttemptRepository(f.sql).assertAccess(f.scope, attempt.id);
  const submitter = await f.sql.reserve();
  let pending: Promise<unknown> | undefined;
  try {
    const [backend] = await submitter`SELECT pg_backend_pid() AS pid`;
    await f.sql.begin(async tx => {
      await lockWorkspaceLearningHistory(tx, f.scope);
      pending = (async () => {
        await submitter`BEGIN`;
        try {
          const result = await insertOpeningLearningObservationInTx(submitter as unknown as import("postgres").TransactionSql, f.scope,
            { sessionId: x.session.sessionId, courseId: x.courseId, skillLabel: attempt.skillLabel, sourceIds: [x.sourceId], attemptId: attempt.id,
              clientKey: randomUUID(), answer: "{}", outcome: "unverified", assistance: "independent" });
          await submitter`COMMIT`;
          return result;
        } catch (error) { await submitter`ROLLBACK`; throw error; }
      })();
      void pending.catch(() => undefined);
      // Observe a real blocked history lock, not a timing assumption or injected binding.
      let blocked = false;
      for (let i = 0; i < 100; i++) {
        const [waiting] = await tx`SELECT cardinality(pg_blocking_pids(${Number(backend!.pid)}))>0 AS blocked`;
        if (waiting?.blocked) { blocked = true; break; }
      }
      expect(blocked).toBe(true);
      await tx`UPDATE course_requirements SET revision=revision+1 WHERE id=${x.requirement.id}`;
    });
    await expect(pending).rejects.toMatchObject({ code: "CONFLICT", reasonCode: "SPAN_COURSE_BINDING_CHANGED" });
    expect(await f.sql`SELECT id FROM opening_learning_observations WHERE attempt_id=${attempt.id}`).toHaveLength(0);
    expect((await f.sql`SELECT submitted_at FROM opening_learning_attempts WHERE id=${attempt.id}`)[0]?.submitted_at).toBeNull();
  } finally { await pending?.catch(() => undefined); submitter.release(); }
});
it("rejects cross-requirement snapshots without widening the globally unique course span key", async () => {
  const x = await publicCourseSpan(), other = await publicCourseSpan(), attempts = createOpeningLearningAttemptRepository(f.sql);
  const original = (await attempts.listByActivity(f.scope, x.session.activityId))[0]!;
  const second = (await attempts.listByActivity(f.scope, other.session.activityId))[0]!;
  expect(second.courseRequirement?.id).toBe(other.requirement.id);
  expect(second.courseRequirement?.id).not.toBe(original.courseRequirement?.id);
  // Only negative probe mutates saved identity; positive authority above uses normal confirm/start.
  await f.sql`UPDATE opening_learning_attempts SET create_intent=jsonb_set(create_intent,'{spanCourseBinding,requirement}',${f.sql.json(original.courseRequirement!)}) WHERE id=${second.id}`;
  await expect(createOpeningLearningRepository(f.sql).insertObservation(f.scope, { sessionId: second.sessionId, courseId: other.courseId,
    skillLabel: second.skillLabel, sourceIds: [other.sourceId], attemptId: second.id, clientKey: randomUUID(), answer: "{}", outcome: "unverified", assistance: "independent" }))
    .rejects.toMatchObject({ code: "CONFLICT", reasonCode: "SPAN_COURSE_BINDING_CHANGED" });
});
it("uses scoped POST choosers for worked content and reserved validation, with no GET selection or write", async () => {
  const x = await publicCourseSpan(), sessions = createOpeningSpanSessionRepository(f.sql);
  const count = async () => f.sql`SELECT id FROM opening_learning_attempts WHERE activity_id=${x.session.activityId} ORDER BY id`;
  const before = await count();
  await createSpanLessonSessionService(f.sql).read(f.scope, x.courseId, x.session.activityId);
  await createSpanLessonSessionService(f.sql).read(f.scope, x.courseId, x.session.activityId);
  expect(await count()).toEqual(before);
  const exampleStage = await sessions.save(f.scope, x.session.activityId, { expectedRevision: x.session.revision,
    intent: x.session.intent, moveId: "self-example", status: "active" });
  const request = { sessionId: x.session.sessionId, courseId: x.courseId, sourceId: x.sourceId, kind: "worked", clientKey: randomUUID() };
  const example = await createSpanPresentationService(f.sql).read(f.scope, request);
  expect(example.problem.familyId).toBe("span:independent-2d");
  expect(getSpanTeachingProblem(example.problem.id, example.problem.version)).toBeTruthy();
  expect((await createSpanPresentationService(f.sql).read(f.scope, request)).problem).toEqual(example.problem);
  await sessions.save(f.scope, x.session.activityId, { expectedRevision: exampleStage.revision, intent: x.session.intent, moveId: "self_study-reserved", status: "active" });
  const issued = await createSpanReservedService(f.sql).issue(f.scope, { sessionId: x.session.sessionId, sourceId: x.sourceId,
    clientKey: randomUUID(), mode: "self_study" });
  expect(issued.spanExercise?.familyId).toBe("span:independent-2d");
  expect(issued.courseRequirement?.id).toBe(x.requirement.id);
  await expect(createSpanReservedService(f.sql).issue(f.scope, { sessionId: x.session.sessionId, sourceId: x.sourceId,
    clientKey: randomUUID(), mode: "challenge" })).rejects.toMatchObject({ code: "CONFLICT" });
});
it("rejects public course span authority spoofing and another requirement without creating receipts or budgets", async () => {
  const x = await courseSpanAuthorityFixture();
  const repo = createOpeningTeachingActivitiesRepository(f.sql);
  for (const payload of [
    { goalJson: { spanCourseBinding: { version: 1 } }, createIntent: {} },
    { goalJson: { courseRoute: { requirementId: x.requirement.id } }, createIntent: {} },
    { goalJson: { spanPrerequisiteRepair: {} }, createIntent: {} },
    { createIntent: { protocol: "span-lesson-v1" } },
    { createIntent: { kind: "course_route" } },
  ]) await expect(repo.create(f.scope, { clientKey: randomUUID(), intentKind: "topic", intentSummary: "forged",
    courseId: x.courseId, sourceIds: [x.sourceId], ...payload })).rejects.toMatchObject({ code: "VALIDATION" });
  await expect(f.sql.begin(tx => createOpeningCourseSpanSessionInTx(tx, f.scope, {
    ...x.writerRequest, requirementId: x.requirements[0]!.id,
  }))).rejects.toMatchObject({ code: "CONFLICT" });
  expect(await f.sql`SELECT id FROM opening_teaching_activities WHERE course_id=${x.courseId}`).toHaveLength(0);
  expect(await f.sql`SELECT id FROM opening_learning_decisions WHERE workspace_id=${f.scope.workspaceId}`).toHaveLength(0);
});
it.each(["budget", "receipt"])("rolls back course span authority/session/budget/history on %s failure", async failure => {
  const x = await courseSpanAuthorityFixture(failure === "budget" ? 10 : 40);
  const tables = ["opening_teaching_activities", "opening_learning_sessions", "opening_learning_decisions"];
  const counts = async () => Promise.all(tables.map(table => f.sql.unsafe(`SELECT * FROM ${table} WHERE workspace_id=$1 ORDER BY id`, [f.scope.workspaceId])));
  const before = await counts(), history = await f.sql`SELECT * FROM opening_workspace_history_revisions WHERE workspace_id=${f.scope.workspaceId}`;
  const budget = await readOpeningLearningCapacity(f.sql, f.scope);
  if (failure === "receipt") vi.spyOn(decisionWriter, "recordOpeningLearningDecision").mockRejectedValueOnce(Object.assign(new Error("receipt write failure"), { code: "55P03" }));
  const { courseId: _courseId, ...request } = x.writerRequest;
  await expect(createCourseRouteService(f.sql).start(f.scope, x.courseId, request)).rejects.toMatchObject({ code: failure === "receipt" ? "55P03" : "CONFLICT" });
  expect(await counts()).toEqual(before);
  expect(await f.sql`SELECT * FROM opening_workspace_history_revisions WHERE workspace_id=${f.scope.workspaceId}`).toEqual(history);
  expect((await readOpeningLearningCapacity(f.sql, f.scope)).usedMinutes).toBe(budget.usedMinutes);
});
it.each(["requirement", "goal", "source", "receipt", "receipt_binding", "session", "source_purpose", "chunk"])("rejects current course span %s drift without changing original history", async drift => {
  const x = await courseSpanAuthorityFixture(), session = await x.create();
  const [original] = await f.sql`SELECT goal_json FROM opening_teaching_activities WHERE id=${session.activityId}`;
  if (drift === "requirement") await f.sql`UPDATE course_requirements SET revision=revision+1 WHERE id=${x.requirement.id}`;
  if (drift === "goal") await f.sql`UPDATE course_goals SET revision=revision+1 WHERE id=${x.goal.id}`;
  if (drift === "source") await f.sql`UPDATE opening_sources SET version=version+1 WHERE id=${x.sourceId}`;
  if (drift === "receipt") await f.sql`UPDATE opening_learning_decisions SET receipt=jsonb_set(receipt,'{intentVersion}',${f.sql.json(JSON.stringify({ courseBinding: {} }))}) WHERE target_id=${session.activityId}`;
  if (drift === "receipt_binding") {
    const [decision] = await f.sql`SELECT id,receipt FROM opening_learning_decisions WHERE target_id=${session.activityId}`;
    const captured = JSON.parse(decision!.receipt.intentVersion);
    captured.courseBinding.requirement.id = randomUUID();
    await f.sql`UPDATE opening_learning_decisions SET receipt=jsonb_set(receipt,'{intentVersion}',${f.sql.json(JSON.stringify(captured))}) WHERE id=${decision!.id}`;
  }
  if (drift === "session") await f.sql`UPDATE opening_learning_sessions SET source_ids=${[] as string[]} WHERE id=${session.sessionId}`;
  if (drift === "source_purpose") await f.sql`UPDATE course_asset_memberships SET purpose='reference' WHERE course_id=${x.courseId}`;
  if (drift === "chunk") await f.sql`UPDATE opening_source_chunks SET text='',image_object_key=NULL WHERE id=${x.chunkId}`;
  await expect(readOpeningSpanCourseBinding(f.sql, f.scope, session.activityId)).rejects.toMatchObject({ code: "CONFLICT", reasonCode: "SPAN_COURSE_BINDING_CHANGED" });
  await createOpeningSpanSessionRepository(f.sql).save(f.scope, session.activityId, { expectedRevision: session.revision,
    intent: session.intent, moveId: session.moveId, status: "paused" });
  expect((await f.sql`SELECT goal_json->'spanCourseBinding' AS binding FROM opening_teaching_activities WHERE id=${session.activityId}`)[0]?.binding).toEqual(original!.goal_json.spanCourseBinding);
});
it("rejects hidden span identities, disabled features, changed skill identities and missing source fragments atomically", async () => {
  const x = await confirmSpanContent();
  const before = await x.repo.read(f.scope, x.courseId);
  for (const exerciseKeys of [["span-reserved-20261021-q01"], ["teaching-item:forged"], ["span-example-2d:v2"]])
    await expect(x.repo.confirm(f.scope, x.courseId, { ...x.request, spanBindings: [{ ...x.request.spanBindings[0]!, exerciseKeys }] })).rejects.toMatchObject({ code: "VALIDATION" });
  await expect(createOpeningCourseRouteRepository(f.sql, { compilerEnabled: true }).confirm(f.scope, x.courseId, x.request)).rejects.toMatchObject({ code: "VALIDATION" });
  await expect(x.repo.confirm(f.scope, x.courseId, { ...x.request, requirements: [{ ...x.requirement, sourceRefs: [{ sourceId: x.sourceId, sourceVersion: 1, chunkId: randomUUID() }] }] })).rejects.toMatchObject({ code: "CONFLICT", reasonCode: "SPAN_PREREQUISITE_SOURCE_UNAVAILABLE" });
  await expect(x.repo.confirm(f.scope, x.courseId, { ...x.request, requirements: [{ ...x.requirement, id: x.requirements[0]!.id }],
    spanBindings: [{ ...x.request.spanBindings[0]!, requirementId: x.requirements[0]!.id }] })).rejects.toMatchObject({ code: "CONFLICT" });
  expect((await x.repo.read(f.scope, x.courseId)).requirements).toEqual(before.requirements);
});
it("does not backfill old exact keys and requires explicit reconfirmation after a definition change", async () => {
  const x = await confirmSpanContent();
  const unbound = await x.repo.confirm(f.scope, x.courseId, { ...x.request, spanBindings: undefined });
  expect(unbound.requirements[0]!.requirement.verification.exerciseKeys).toEqual([]);
  const request = { ...x.request, expectedRevisions: [{ id: x.requirement.id, revision: 1 }] };
  const bound = await x.repo.confirm(f.scope, x.courseId, request);
  expect(bound.requirements[0]!.requirement.revision).toBe(2);
  const changed = await x.repo.confirm(f.scope, x.courseId, { requirements: [{ ...x.requirement, title: "重新定义后的要求" }], confirmScope: true,
    expectedRevisions: [{ id: x.requirement.id, revision: 2 }] });
  expect(changed.requirements[0]!.requirement.verification.exerciseKeys).toEqual([]);
  expect(changed.requirements[0]!.requirement.revision).toBe(3);
});
it("reads all 45 confirmed requirements including material gaps and replays confirmation without revision churn",async()=>{
  const x=await seed(45),snapshot=await x.repo.read(f.scope,x.courseId);expect(snapshot.summary.total).toBe(45);
  const list=x.requirements.map((row,index)=>index===44?{...row,sourceRefs:[],verification:{...row.verification,status:"missing" as const,missingReasons:["缺习题材料"]}}:row);
  const updated=await x.repo.confirm(f.scope,x.courseId,{expectedRevisions:snapshot.requirements.map(row=>({id:row.requirement.id,revision:row.requirement.revision})),requirements:list,confirmScope:true});
  expect(updated.requirements).toHaveLength(45);expect(updated.requirements[44]!.status).toBe("blocked");
  expect((await x.repo.confirm(f.scope,x.courseId,{expectedRevisions:[],requirements:list,confirmScope:true})).requirements[0]!.requirement.revision).toBe(1);
  expect(updated.requirements[44]!.requirement.revision).toBe(2);
});
it("creates and compiles a real question, keeps canonical requirement identity, corrects a failed answer and refresh-replays next",async()=>{
  const x=await seed(),one=ready(await x.start());expect(one.activity).toMatchObject({generateStatus:"queued",contentVersion:0,routeManaged:true});
  await compile(one.activity);const result=await answer(one.activity,0,"incorrect");
  expect(result.attempt.requirementKey).toBe(x.requirements[0]!.requirementKey);
  const snapshot=await x.repo.read(f.scope,x.courseId,one.activity.id);expect(snapshot.observationId).toBe(result.observation.id);
  const request={goalId:x.goal.id,expectedGoalRevision:1,activityId:one.activity.id,expectedPathVersion:snapshot.currentActivity!.pathVersion,observationId:snapshot.observationId,clientKey:randomUUID(),minutes:20};
  const next=ready(await x.repo.next(f.scope,x.courseId,request));expect(next.action).toBe("targeted_explain");
  const receipt=await activityDecision(next);expect(receipt.reasonCodes).toContain("entry:course-route-next");
  expect(receipt.evidenceRefs).toContain(`observation:${result.observation.id}`);
  const refreshed=await x.repo.read(f.scope,x.courseId,one.activity.id);
  expect(ready(await x.repo.next(f.scope,x.courseId,{...request,clientKey:randomUUID(),expectedPathVersion:refreshed.currentActivity!.pathVersion})).activity.id).toBe(next.activity.id);
  expect(await createOpeningLearningDecisionsRepository(f.sql).list(f.scope,{layer:"activity",targetId:next.activity.id})).toEqual([receipt]);
  expect(await f.sql`SELECT id FROM opening_teaching_activities WHERE course_id=${x.courseId}`).toHaveLength(2);
});
it.each([false,true])("replaces same-action revised successors without refunding consumed history (consumed=%s)",async consumed=>{
  const x=await seed(2),one=ready(await x.start());await compile(one.activity);const first=await answer(one.activity,0,"incorrect");
  const request={goalId:x.goal.id,expectedGoalRevision:1,activityId:one.activity.id,expectedPathVersion:(await x.repo.read(f.scope,x.courseId,one.activity.id)).currentActivity!.pathVersion,
    observationId:first.observation.id,clientKey:randomUUID(),minutes:20};
  const old=ready(await x.repo.next(f.scope,x.courseId,request)),receipt=await activityDecision(old);
  let saved:Awaited<ReturnType<typeof answer>>|undefined;
  if(consumed){await compile(old.activity,1);saved=await answer(old.activity,0,"incorrect");}
  const unrelated=ready(await x.start(1));
  expect((await readOpeningLearningCapacity(f.sql,f.scope)).usedMinutes).toBe(60);
  const grading=createOpeningAiGradingRepository(f.sql),proposal={outcome:"incorrect" as const,confidence:.99,questionMatch:true,feedback:"重新核对原答案。",criteria:[{label:"秩",verdict:"incorrect" as const,feedback:"仍然错误。"}]};
  const correction={rootObservationId:first.observation.rootObservationId??first.observation.id,revisesObservationId:first.observation.id,expectedHead:first.observation.id,
    revisionKind:"replace" as const,reason:"更正原答案",clientKey:randomUUID(),replacement:{answer:"-98",outcome:"unverified" as const,assistance:"independent" as const}};
  const corrected=await reviseOpeningLearningObservation(f.sql,f.scope,correction);
  const revised=await gradingFixture.apply(grading,f.scope,{observationId:corrected.headObservationId},proposal,"controlled-fixture");
  expect(revised.id).not.toBe(first.observation.id);
  expect((await readOpeningLearningCapacity(f.sql,f.scope)).usedMinutes).toBe(consumed?60:40);
  expect((await x.repo.read(f.scope,x.courseId)).currentActivity?.id).not.toBe(old.activity.id);
  await expect(assertOpeningCourseRouteReady(f.sql,f.scope,old.activity.id)).rejects.toMatchObject({code:"CONFLICT"});
  await expect(assertOpeningCourseRouteReady(f.sql,f.scope,unrelated.activity.id)).resolves.not.toBeNull();
  expect(await x.repo.next(f.scope,x.courseId,request)).toMatchObject({kind:"choice",reason:"evidence_changed"});
  const freshRequest={...request,observationId:revised.id,expectedPathVersion:(await x.repo.read(f.scope,x.courseId,one.activity.id)).currentActivity!.pathVersion};
  const fresh=ready(await x.repo.next(f.scope,x.courseId,freshRequest));expect(fresh.action).toBe(old.action);expect(fresh.activity.id).not.toBe(old.activity.id);
  expect((await activityDecision(fresh)).evidenceRefs).toContain(`observation:${revised.id}`);
  expect(ready(await x.repo.next(f.scope,x.courseId,freshRequest)).activity.id).toBe(fresh.activity.id);
  expect((await readOpeningLearningCapacity(f.sql,f.scope)).usedMinutes).toBe(consumed?80:60);
  expect((await reviseOpeningLearningObservation(f.sql,f.scope,correction)).headObservationId).toBe(corrected.headObservationId);
  expect(await gradingFixture.apply(grading,f.scope,{observationId:corrected.headObservationId},proposal,"controlled-fixture")).toEqual(revised);
  expect(await createOpeningLearningDecisionsRepository(f.sql).get(f.scope,receipt.id)).toEqual(receipt);
  if(saved)expect((await createOpeningAttemptService(f.sql).getContext(f.scope,saved.attempt.id)).attempt.id).toBe(saved.attempt.id);
});
it.each([false,true])("shares released course reservations with the real span tutor budget (consumed=%s)",async consumed=>{
  const x=await seed(),one=ready(await x.start());await compile(one.activity);const first=await answer(one.activity,0,"incorrect");
  const old=ready(await x.repo.next(f.scope,x.courseId,{goalId:x.goal.id,expectedGoalRevision:1,activityId:one.activity.id,
    expectedPathVersion:(await x.repo.read(f.scope,x.courseId,one.activity.id)).currentActivity!.pathVersion,
    observationId:first.observation.id,clientKey:randomUUID(),minutes:20}));
  const receipt=await activityDecision(old);
  if(consumed){await compile(old.activity,1);await answer(old.activity,0,"incorrect");}
  const [original]=await f.sql`SELECT goal_json FROM opening_teaching_activities WHERE id=${old.activity.id}`;
  await reviseOpeningLearningObservation(f.sql,f.scope,{rootObservationId:first.observation.rootObservationId??first.observation.id,
    revisesObservationId:first.observation.id,expectedHead:first.observation.id,revisionKind:"replace",reason:"更正原评价",clientKey:randomUUID(),
    replacement:{answer:"-98",outcome:"unverified",assistance:"independent"}});
  expect((await readOpeningLearningCapacity(f.sql,f.scope)).usedMinutes).toBe(consumed?40:20);
  await createWorkspacePreferencesRepository(f.sql).setLearningPreferences(f.scope,{assessmentEnabled:true,retestSuggestionsEnabled:true,automaticRemindersEnabled:false});
  const at=new Date().toISOString(),grant={enabled:true,dailyMinutes:40,revision:1,confirmedAt:at,updatedAt:at,expiresOn:null};
  await f.sql`UPDATE workspace_preferences SET adaptive_planning=${f.sql.json({...DEFAULT_OPENING_ADAPTIVE_PREFS,spanTutorGrants:{[x.courseId]:grant}})}::jsonb WHERE workspace_id=${f.scope.workspaceId}`;
  const tutor=createOpeningSpanTutorContextRepository(f.sql),request={courseId:x.courseId,sourceIds:[x.sourceId],sourceVersions:{[x.sourceId]:1},question:"继续学习"};
  const context=(await tutor.read(f.scope,request))!;expect(context).not.toBeNull();expect(context.intent.timeBudgetMinutes).toBe(20);
  const input={context,decision:nextLearningStep(context.decisionInput),operationId:`tutor-next:${randomUUID()}`};
  if(consumed){
    await expect(tutor.execute(f.scope,input)).rejects.toMatchObject({code:"CONFLICT",message:expect.stringContaining("预算不足")});
    expect((await readOpeningLearningCapacity(f.sql,f.scope)).usedMinutes).toBe(40);
    expect(await f.sql`SELECT id FROM opening_teaching_activities WHERE course_id=${x.courseId} AND goal_json ? 'tutorBudget'`).toHaveLength(0);
  }else{
    const session=await tutor.execute(f.scope,input);
    const activity=await createOpeningSpanSessionRepository(f.sql).get(f.scope,session.activityId);
    expect(activity?.activityId).toBe(session.activityId);
    const [budget]=await f.sql`SELECT goal_json->'tutorBudget' AS receipt FROM opening_teaching_activities WHERE id=${session.activityId}`;
    expect(budget!.receipt).toMatchObject({minutes:20,grantRevision:1});
    expect((await readOpeningLearningCapacity(f.sql,f.scope)).usedMinutes).toBe(40);
    expect((await tutor.execute(f.scope,input)).activityId).toBe(session.activityId);
    expect(await createOpeningLearningDecisionsRepository(f.sql).list(f.scope,{layer:"activity",targetId:session.activityId})).toHaveLength(1);
    expect(await f.sql`SELECT id FROM opening_teaching_activities WHERE course_id=${x.courseId}`).toHaveLength(3);
  }
  expect((await f.sql`SELECT goal_json FROM opening_teaching_activities WHERE id=${old.activity.id}`)[0]).toEqual(original);
  expect(await createOpeningLearningDecisionsRepository(f.sql).get(f.scope,receipt.id)).toEqual(receipt);
});
it("returns configuration without creating an empty activity, and rejects stale formal goal starts",async()=>{
  const x=await seed(),repo=createOpeningCourseRouteRepository(f.sql,{compilerEnabled:false});
  expect(await repo.start(f.scope,x.courseId,{goalId:x.goal.id,expectedGoalRevision:1,requirementId:x.requirements[0]!.id,expectedRequirementRevision:1,clientKey:randomUUID(),minutes:20})).toMatchObject({kind:"choice",reason:"configuration"});
  expect(await f.sql`SELECT id FROM opening_teaching_activities WHERE course_id=${x.courseId}`).toHaveLength(0);
  await x.goals.update(f.scope,x.goal.id,{expectedRevision:1,lifecycle:"paused"});await expect(x.start()).rejects.toMatchObject({code:"CONFLICT"});
});
it("preserves old attempts while changed goal or source prevents new questions",async()=>{
  const x=await seed(),one=ready(await x.start());await compile(one.activity);const old=await answer(one.activity);
  const spec=await createOpeningTeachingContentRepository(f.sql).getActivitySpec(f.scope,one.activity.id),service=createOpeningAttemptService(f.sql);
  await x.goals.update(f.scope,x.goal.id,{expectedRevision:1,successCriteria:"新增证明标准"});
  await expect(service.create(f.scope,{sessionId:old.session.id,clientKey:randomUUID(),teachingBlock:{blockId:spec!.blockOrder.find(row=>row.role==="prompt")!.blockId,contentVersion:1}})).rejects.toMatchObject({code:"CONFLICT"});
  expect((await service.getContext(f.scope,old.attempt.id)).attempt.id).toBe(old.attempt.id);
});
it("does not bump unchanged requirement revisions and blocks a vanished reference chunk",async()=>{
  const x=await seed(2),one=ready(await x.start());await compile(one.activity);await answer(one.activity,0);await answer(one.activity,1);
  const before=await x.repo.read(f.scope,x.courseId);expect(before.requirements[0]!.status).toBe("verified");
  const changed=x.requirements.map((row,index)=>index===1?{...row,title:"只编辑第二项"}:row);
  const after=await x.repo.confirm(f.scope,x.courseId,{expectedRevisions:before.requirements.map(row=>({id:row.requirement.id,revision:1})),requirements:changed,confirmScope:true});
  expect(after.requirements[0]).toMatchObject({status:"verified",requirement:{revision:1}});expect(after.requirements[1]!.requirement.revision).toBe(2);
  await f.sql`DELETE FROM opening_source_chunks WHERE id=${x.chunkId}`;
  expect((await x.repo.read(f.scope,x.courseId)).requirements[0]!.sourcesAvailable).toBe(false);
  await expect(assertOpeningCourseRouteReady(f.sql,f.scope,one.activity.id)).rejects.toMatchObject({code:"CONFLICT"});
});
it("rejects model-send and new publication after the actual course is archived",async()=>{
  const x=await seed(),one=ready(await x.start());await compile(one.activity);
  await f.sql`UPDATE courses SET archived_at=now() WHERE id=${x.courseId} AND workspace_id=${f.scope.workspaceId}`;
  await expect(assertOpeningCourseRouteReady(f.sql,f.scope,one.activity.id)).rejects.toMatchObject({code:"NOT_FOUND"});
  const content=createOpeningTeachingContentRepository(f.sql),spec=(await content.getActivitySpec(f.scope,one.activity.id))!;
  await expect(content.publishActivitySpec(f.scope,{activityId:one.activity.id,teachingUnitId:spec.teachingUnitId,expectedVersion:1,revisionNumber:spec.revisionNumber,
    blockOrder:spec.blockOrder,sourceRefs:spec.sourceRefs})).rejects.toMatchObject({code:"NOT_FOUND"});
});
/** Test-only clock fixture: move the immutable fixture's whole baseline chronology together, never a production clock override. */
