import { randomUUID } from "node:crypto";
import { readOpeningSpanCourseBinding } from "../../packages/database/src/repositories/opening-span-course-binding";
import { createOpeningTeachingActivitiesRepository } from "../../packages/database/src/repositories/opening-teaching-activities";
import { evaluateEvidenceEligibility, planDay } from "@aistudy/domain";
import { readOpeningLearningEvidenceContexts } from "../../packages/database/src/repositories/opening-learning-evidence-context";
import { createOpeningAdaptivePrefsRepository } from "../../packages/database/src/repositories/opening-adaptive-prefs";
import { createSpanNextActionService } from "../../apps/web/src/features/opening/teaching/span/next-action-service";
import { getSpanItemIdentity } from "@aistudy/domain/span-heldout-catalog";
import { createSpanReservedService } from "../../apps/web/src/features/opening/teaching/span/reserved-service";
import { createSpanLessonSessionService } from "../../apps/web/src/features/opening/teaching/span/lesson-session-service";
import { createOpeningLearningAttemptRepository } from "../../packages/database/src/repositories/opening-learning-attempts";
import { readCourseRouteObservations } from "../../packages/database/src/repositories/opening-course-route-read";
import { resolveCourseSpanExerciseKeys } from "../../packages/database/src/repositories/opening-course-route-verification-policy";
import { reviseOpeningLearningObservation } from "../../packages/database/src/repositories/opening-observation-revisions";
import { readOpeningLearningCapacity } from "../../packages/database/src/repositories/opening-learning-capacity";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { TeachingActivity, TimeBlock } from "@aistudy/contracts";
import { createOpeningLearningRepository, createOpeningTeachingContentRepository, createWorkspacePreferencesRepository, createOpeningRetestActivityRepository, createOpeningTeachingHintRepository, createOpeningSpanSessionRepository, createOpeningPlansRepository, createOpeningPlanningSettingsRepository } from "@aistudy/database";
import { createOpeningCourseRouteRetestRepository } from "../../packages/database/src/repositories/opening-course-route-retest";
import { createOpeningStudyExposureRepository } from "../../packages/database/src/repositories/opening-study-exposure";
import { assertOpeningCourseRouteReady } from "../../packages/database/src/repositories/opening-course-route-origin";
import { createOpeningCourseRouteVerificationRepository } from "../../packages/database/src/repositories/opening-course-route-verification";
import { readOpeningBackupRecords } from "../../packages/database/src/repositories/opening-backup-records";
import { validateBackupRetestProtocols } from "../../packages/domain/src/opening/backup-retest-protocol";
import { createOpeningAttemptService } from "../../apps/web/src/features/opening/learning/attempt-service";
import { createOpeningPlanService } from "../../apps/web/src/features/opening/planning/plan-service";
import { createCourseRouteService } from "../../apps/web/src/features/opening/teaching/course-route-service";
import { createOpeningFixture,type OpeningFixture } from "./opening-fixture";
import { controlledCourseGrading } from "./opening-controlled-grade-fixture";
import { createCourseRouteTestHelpers } from "./fixtures/opening-course-route-helpers";

let f: OpeningFixture;
let gradingFixture: ReturnType<typeof controlledCourseGrading>;
beforeEach(async () => { f = await createOpeningFixture(); gradingFixture = controlledCourseGrading(); vi.stubEnv("OPENING_TEACHING_COMPILER_ENABLED", "1"); vi.stubEnv("OPENING_TEACHING_VALIDATION_ENABLED", "0"); });
afterEach(async () => { vi.restoreAllMocks(); vi.unstubAllEnvs(); await f?.close(); });
const { ready, seed, compile, answer, activityDecision, confirmSpanContent, courseSpanAuthorityFixture, publicCourseSpan, prerequisiteRuntimeFixture, allWorkspaceRows: closureAllWorkspaceRows, runtimeSnapshot, finishPrerequisiteBlock } = createCourseRouteTestHelpers(() => ({ f, gradingFixture }));
async function ageBaseline(courseId:string){
  await f.sql`UPDATE opening_learning_attempts SET started_at=started_at-interval '4 days',submitted_at=submitted_at-interval '4 days' WHERE course_id=${courseId} AND workspace_id=${f.scope.workspaceId}`;
  await f.sql`UPDATE opening_learning_observations SET started_at=started_at-interval '4 days',submitted_at=submitted_at-interval '4 days',recorded_at=recorded_at-interval '4 days',occurred_at=occurred_at-interval '4 days'
    WHERE course_id=${courseId} AND workspace_id=${f.scope.workspaceId}`;
}
async function delayedSeed(twoChecks=false){
  const x=await seed();await createWorkspacePreferencesRepository(f.sql).setLearningPreferences(f.scope,{assessmentEnabled:true,retestSuggestionsEnabled:true,automaticRemindersEnabled:false});
  const baseline=ready(await x.start());await compile(baseline.activity);let answered=await answer(baseline.activity);
  if(twoChecks)answered=await answer(baseline.activity,1);
  await ageBaseline(x.courseId);
  const retests=createOpeningCourseRouteRetestRepository(f.sql),snapshot=await x.repo.read(f.scope,x.courseId,baseline.activity.id);
  const request={goalId:x.goal.id,expectedGoalRevision:1,activityId:baseline.activity.id,expectedPathVersion:snapshot.currentActivity!.pathVersion,
    observationId:answered.observation.id,clientKey:randomUUID(),minutes:20};
  const receipt=await retests.schedule(f.scope,x.courseId,request),context=await retests.readTask(f.scope,x.courseId,receipt.taskId);
  expect(context.managed).toBe(true);if(!context.managed)throw new Error("Expected managed retest");
  const started=ready(await x.repo.start(f.scope,x.courseId,{goalId:context.goalId,expectedGoalRevision:context.expectedGoalRevision,requirementId:context.requirementId,
    expectedRequirementRevision:context.expectedRequirementRevision,taskId:context.taskId,expectedTaskVersion:context.expectedTaskVersion,minutes:context.minutes,clientKey:randomUUID()}));
  await compile(started.activity,1);
  return {...x,retests,receipt,request,started,baselineAnswer:answered};
}
it("keeps a delayed retest separate from an active ordinary transfer check",async()=>{
  const x=await seed();await createWorkspacePreferencesRepository(f.sql).setLearningPreferences(f.scope,{assessmentEnabled:true,retestSuggestionsEnabled:true,automaticRemindersEnabled:false});
  const baseline=ready(await x.start());await compile(baseline.activity);const answered=await answer(baseline.activity);
  await ageBaseline(x.courseId);
  const ordinary=ready(await x.start());expect(ordinary.action).toBe("transfer_check");
  expect(ready(await x.start()).activity.id).toBe(ordinary.activity.id);
  const retests=createOpeningCourseRouteRetestRepository(f.sql),snapshot=await x.repo.read(f.scope,x.courseId,baseline.activity.id);
  const receipt=await retests.schedule(f.scope,x.courseId,{goalId:x.goal.id,expectedGoalRevision:1,activityId:baseline.activity.id,
    expectedPathVersion:snapshot.currentActivity!.pathVersion,observationId:answered.observation.id,clientKey:randomUUID(),minutes:20});
  const task=await retests.readTask(f.scope,x.courseId,receipt.taskId,{includeRetestId:true});
  expect(task.managed).toBe(true);if(!task.managed)throw new Error("Expected managed retest");
  expect(task.retestId).toBe(receipt.retestId);
  const request={goalId:task.goalId,expectedGoalRevision:task.expectedGoalRevision,requirementId:task.requirementId,
    expectedRequirementRevision:task.expectedRequirementRevision,taskId:task.taskId,expectedTaskVersion:task.expectedTaskVersion,
    clientKey:randomUUID(),minutes:task.minutes};
  await f.sql`UPDATE opening_tasks SET version=version+1 WHERE id=${task.taskId} AND workspace_id=${f.scope.workspaceId}`;
  await expect(x.repo.start(f.scope,x.courseId,{...request,expectedRetestId:receipt.retestId})).rejects.toMatchObject({code:"CONFLICT"});
  request.expectedTaskVersion++;
  const started=ready(await x.repo.start(f.scope,x.courseId,{...request,expectedRetestId:receipt.retestId}));
  const retestDecision=await activityDecision(started);expect(retestDecision.reasonCodes).toContain("accepted_retest_transfer_check");
  expect(retestDecision.evidenceRefs).toContain(`retest:${receipt.retestId}`);
  expect(started.activity.id).not.toBe(ordinary.activity.id);
  expect(ready(await x.repo.start(f.scope,x.courseId,{...request,clientKey:randomUUID()})).activity.id).toBe(started.activity.id);
  expect(ready(await x.repo.start(f.scope,x.courseId,{...request,taskId:request.taskId.toUpperCase(),clientKey:randomUUID()})).activity.id).toBe(started.activity.id);
  expect(ready(await x.start()).activity.id).toBe(ordinary.activity.id);
  const [binding]=await f.sql`SELECT goal_json,create_intent FROM opening_teaching_activities WHERE id=${started.activity.id}`;
  expect(binding!.goal_json.courseRoute.retestId).toBe(receipt.retestId);
  expect(binding!.create_intent.taskId).toBe(receipt.taskId);
  await compile(started.activity,1);const result=await answer(started.activity);
  expect(result.observation.retestId).toBe(receipt.retestId);
  const [completed]=await f.sql`SELECT t.status AS task_status,r.status AS retest_status FROM opening_tasks t
    JOIN opening_retest_activities r ON r.task_id=t.id WHERE t.id=${receipt.taskId}`;
  expect(completed).toMatchObject({task_status:"done",retest_status:"completed"});
});
it.each(["passed","failed","assisted","assisted_failed","insufficient_evidence"] as const)("connects a real generic delayed retest %s to the actual next action",async branch=>{
  const assisted=branch==="assisted"||branch==="assisted_failed",failed=branch==="failed"||branch==="assisted_failed";
  const x=await delayedSeed(),result=await answer(x.started.activity,0,failed?"incorrect":"correct",assisted?"hinted":"independent",branch!=="insufficient_evidence");
  const snapshot=await x.repo.read(f.scope,x.courseId,x.started.activity.id);
  expect(snapshot.requirements[0]!.delayedCheck?.status).toBe(branch==="assisted_failed"?"failed":branch);
  const [fact]=await f.sql`SELECT retest_id,outcome,assistance FROM opening_learning_observations WHERE id=${result.observation.id}`;
  expect(fact).toMatchObject({retest_id:x.receipt.retestId,outcome:branch==="insufficient_evidence"?"unverified":failed?"incorrect":"correct",assistance:assisted?"hinted":"independent"});
  if(assisted)expect(await f.sql`SELECT id FROM opening_help_exposures WHERE attempt_id=${result.attempt.id} AND delivered=true`).toHaveLength(1);
  const before=await readOpeningLearningCapacity(f.sql,f.scope);
  expect(before.usedMinutes).toBe(40);
  const request={goalId:x.goal.id,expectedGoalRevision:1,activityId:x.started.activity.id,expectedPathVersion:snapshot.currentActivity!.pathVersion,
    observationId:result.observation.id,clientKey:randomUUID(),minutes:20};
  const next=await x.repo.next(f.scope,x.courseId,request);
  if(branch==="insufficient_evidence"){
    expect(next).toMatchObject({kind:"choice",reason:"evidence_unknown"});
    expect(await x.repo.next(f.scope,x.courseId,request)).toEqual(next);
    expect((await readOpeningLearningCapacity(f.sql,f.scope)).usedMinutes).toBe(before.usedMinutes);
    expect(await f.sql`SELECT id FROM opening_teaching_activities WHERE course_id=${x.courseId}`).toHaveLength(2);
  }else{
    const successor=ready(next);expect(successor.action).toBe(failed?"targeted_explain":assisted?"reduced_help_practice":"comprehensive");
    await activityDecision(successor);
    expect(ready(await x.repo.next(f.scope,x.courseId,request)).activity.id).toBe(successor.activity.id);
    expect((await readOpeningLearningCapacity(f.sql,f.scope)).usedMinutes).toBe(before.usedMinutes+20);
    const [reservation]=await f.sql`SELECT goal_json->'learningBudget' AS budget FROM opening_teaching_activities WHERE id=${successor.activity.id}`;
    expect(reservation!.budget).toMatchObject({minutes:20,goalId:x.goal.id});
    expect(await f.sql`SELECT id FROM opening_teaching_activities WHERE course_id=${x.courseId}`).toHaveLength(3);
    await compile(successor.activity,2);
    expect((await answer(successor.activity)).attempt.itemVersionId).not.toBe(result.attempt.itemVersionId);
    expect((await readOpeningLearningCapacity(f.sql,f.scope)).usedMinutes).toBe(before.usedMinutes+20);
  }
  if(branch==="passed"){const snapshot=await readOpeningBackupRecords(f.sql,f.scope),errors:string[]=[];validateBackupRetestProtocols(snapshot.tables,errors);expect(errors).toEqual([]);}
});
it.each(["cancelled","expired"] as const)("keeps a real %s delayed retest terminal and does not resurrect it on receipts or next",async branch=>{
  const x=await delayedSeed();
  if(branch==="cancelled")await createOpeningRetestActivityRepository(f.sql).transition(f.scope,x.receipt.retestId,{type:"cancel",at:new Date().toISOString()});
  else await f.sql`UPDATE opening_retest_activities SET deadline_at=now()-interval '1 minute' WHERE id=${x.receipt.retestId}`;
  const snapshot=await x.repo.read(f.scope,x.courseId,x.started.activity.id);
  expect(snapshot.requirements[0]!.delayedCheck?.status).toBe(branch);
  const next=await x.repo.next(f.scope,x.courseId,{goalId:x.goal.id,expectedGoalRevision:1,activityId:x.started.activity.id,expectedPathVersion:snapshot.currentActivity!.pathVersion,
    observationId:null,clientKey:randomUUID(),minutes:20});expect(next).toMatchObject({kind:"choice",reason:branch==="cancelled"?"retest_cancelled":"retest_expired"});
  const replay=await x.retests.schedule(f.scope,x.courseId,x.request);expect(replay.retestId).toBe(x.receipt.retestId);
  await expect(assertOpeningCourseRouteReady(f.sql,f.scope,x.started.activity.id)).rejects.toMatchObject({code:"CONFLICT"});
  expect(await f.sql`SELECT id FROM opening_teaching_activities WHERE course_id=${x.courseId}`).toHaveLength(2);
});
it.each(["cancel","snooze"] as const)("does not restore a %s delayed arrangement after baseline correction",async type=>{
  const x=await delayedSeed(),activities=createOpeningRetestActivityRepository(f.sql),until=new Date(Date.now()+86400000).toISOString();
  await activities.transition(f.scope,x.receipt.retestId,type==="cancel"?{type,at:new Date().toISOString()}:{type,until});
  const before=await f.sql`SELECT status,snoozed_until,task_id FROM opening_retest_activities WHERE id=${x.receipt.retestId}`;
  expect(before[0]!.status).toBe(type==="cancel"?"cancelled":"accepted");
  if(type==="snooze")expect(new Date(before[0]!.snoozed_until).toISOString()).toBe(until);
  const capacity=await readOpeningLearningCapacity(f.sql,f.scope),future=await readOpeningLearningCapacity(f.sql,f.scope,new Date(until));
  // Already-issued content retains today's reservation; only a snoozed pending task occupies the future day.
  expect(capacity.usedMinutes).toBe(40);expect(future.usedMinutes).toBe(type==="snooze"?20:0);
  const route=await x.repo.read(f.scope,x.courseId,x.started.activity.id);
  const nextRequest={goalId:x.goal.id,expectedGoalRevision:1,activityId:x.started.activity.id,expectedPathVersion:route.currentActivity!.pathVersion,
    observationId:null,clientKey:randomUUID(),minutes:20};
  expect(await x.repo.next(f.scope,x.courseId,nextRequest)).toMatchObject({kind:"choice",reason:type==="cancel"?"retest_cancelled":"evidence_unknown"});
  expect(await x.repo.next(f.scope,x.courseId,nextRequest)).toMatchObject({kind:"choice"});
  expect((await readOpeningLearningCapacity(f.sql,f.scope)).usedMinutes).toBe(capacity.usedMinutes);
  const tasks=await f.sql`SELECT status,version FROM opening_tasks WHERE id=${x.receipt.taskId}`;
  const fact=x.baselineAnswer.observation;
  await reviseOpeningLearningObservation(f.sql,f.scope,{rootObservationId:fact.rootObservationId??fact.id,revisesObservationId:fact.id,expectedHead:fact.id,
    revisionKind:"replace",reason:"核对原评价",clientKey:randomUUID(),replacement:{answer:fact.answer,outcome:"unverified",assistance:fact.assistance}});
  expect(await f.sql`SELECT status,snoozed_until,task_id FROM opening_retest_activities WHERE id=${x.receipt.retestId}`)
    .toEqual(before.map(row=>({...row,status:type==='snooze'?'invalidated':row.status})));
  expect(await f.sql`SELECT status,version FROM opening_tasks WHERE id=${x.receipt.taskId}`).toEqual(tasks);
  expect(await f.sql`SELECT id FROM opening_retest_activities WHERE course_id=${x.courseId}`).toHaveLength(1);
  expect(await x.retests.schedule(f.scope,x.courseId,x.request)).toMatchObject({retestId:x.receipt.retestId,taskId:x.receipt.taskId});
  expect((await readOpeningLearningCapacity(f.sql,f.scope)).usedMinutes).toBe(capacity.usedMinutes);
  expect((await readOpeningLearningCapacity(f.sql,f.scope,new Date(until))).usedMinutes).toBe(future.usedMinutes);
  expect(await f.sql`SELECT id FROM opening_teaching_activities WHERE course_id=${x.courseId}`).toHaveLength(2);
});
it.each(["activity", "different_attempt", "during_answer"] as const)("classifies real interval help bound to %s after two prior independent checks",async binding=>{
  const x=await delayedSeed(true);
  const activityHint=async()=>{
    const help=await createOpeningStudyExposureRepository(f.sql).deliver(f.scope,{
      releaseKey:randomUUID(),origin:"assistant",kind:"hint",level:"hinted",supportDomain:"math",
      contextAnchor:{purpose:"learning_help",courseId:x.courseId,activityId:x.started.activity.id},
    });
    expect(help.contextAnchor).toMatchObject({activityId:x.started.activity.id,attemptId:null});
  };
  if(binding==="activity")await activityHint();
  if(binding==="different_attempt"){
    await createOpeningTeachingHintRepository(f.sql).read(f.scope,{attemptId:x.baselineAnswer.attempt.id,level:1});
  }
  const result=binding==="during_answer"?await answer(x.started.activity,0,"correct","independent",true,activityHint):await answer(x.started.activity);
  const snapshot=await x.repo.read(f.scope,x.courseId,x.started.activity.id);
  expect(snapshot.requirements[0]!.delayedCheck?.status).toBe(binding==="different_attempt"?"passed":"assisted");
  // A later retest reads this attempt as its baseline without following another protocol.
  const baseline=(await readOpeningLearningEvidenceContexts(f.sql,f.scope,[result.observation],false))[result.observation.id]!;
  expect(evaluateEvidenceEligibility(baseline.observation,baseline.context).independentAttempt).toBe(binding==="during_answer"?"no":"yes");
  if(binding==="different_attempt")return;
  expect(ready(await x.repo.next(f.scope,x.courseId,{goalId:x.goal.id,expectedGoalRevision:1,activityId:x.started.activity.id,
    expectedPathVersion:snapshot.currentActivity!.pathVersion,observationId:result.observation.id,clientKey:randomUUID(),minutes:20})).action).toBe("reduced_help_practice");
});
it("retains a hint on the same retest prompt across sessions before either attempt is graded",async()=>{
  const x=await delayedSeed(),activity=x.started.activity,spec=(await createOpeningTeachingContentRepository(f.sql).getActivitySpec(f.scope,activity.id))!;
  const session=await createOpeningLearningRepository(f.sql).createSession(f.scope,{courseId:x.courseId,activityId:activity.id,skillLabel:activity.learnerFocus!.skillLabel,sourceIds:[x.sourceId]});
  const first=await createOpeningAttemptService(f.sql).create(f.scope,{sessionId:session.id,clientKey:randomUUID(),teachingBlock:{blockId:spec.blockOrder.find(row=>row.role==="prompt")!.blockId,contentVersion:1}});
  await createOpeningTeachingHintRepository(f.sql).read(f.scope,{attemptId:first.id,level:1});
  const retry=await answer(activity,0,"correct","independent",false);
  expect(retry.attempt.sessionId).not.toBe(first.sessionId);
  expect(retry.observation).toMatchObject({retestId:x.receipt.retestId,problemId:first.problemId,eligibility:{independentAttempt:"no"}});
});
it.each(["cancelled","expired"] as const)("preserves an already-issued %s answer and old hint receipt, while refusing new questions/help",async branch=>{
  const x=await delayedSeed(),content=createOpeningTeachingContentRepository(f.sql),spec=(await content.getActivitySpec(f.scope,x.started.activity.id))!;
  const session=await createOpeningLearningRepository(f.sql).createSession(f.scope,{courseId:x.courseId,activityId:x.started.activity.id,
    skillLabel:x.started.activity.learnerFocus!.skillLabel,sourceIds:[x.sourceId]});
  const service=createOpeningAttemptService(f.sql),request={sessionId:session.id,clientKey:randomUUID(),teachingBlock:{blockId:spec.blockOrder.find(row=>row.role==="prompt")!.blockId,contentVersion:1}};
  const attempt=await service.create(f.scope,request),hints=createOpeningTeachingHintRepository(f.sql),oldHint=await hints.read(f.scope,{attemptId:attempt.id,level:1});
  if(branch==="cancelled")await createOpeningRetestActivityRepository(f.sql).transition(f.scope,x.receipt.retestId,{type:"cancel",at:new Date().toISOString()});
  else await f.sql`UPDATE opening_retest_activities SET deadline_at=now()-interval '1 minute' WHERE id=${x.receipt.retestId}`;
  expect((await service.create(f.scope,request)).id).toBe(attempt.id);
  const fact=await service.submit(f.scope,attempt.id,{clientKey:randomUUID(),answer:"6",outcome:"unverified",assistance:"independent",verdictSource:"self_report"});
  expect(fact.retestId).toBe(x.receipt.retestId);
  expect(await hints.read(f.scope,{attemptId:attempt.id,level:1})).toEqual(oldHint);
  await expect(hints.read(f.scope,{attemptId:attempt.id,level:2})).rejects.toMatchObject({code:"CONFLICT"});
  await expect(service.create(f.scope,{...request,clientKey:randomUUID()})).rejects.toMatchObject({code:"CONFLICT"});
  expect((await x.repo.read(f.scope,x.courseId)).requirements[0]!.delayedCheck?.status).toBe(branch);
});
it("creates a prerequisite repair activity and really returns to its original requirement",async()=>{
  const x=await seed(2),snapshot=await x.repo.read(f.scope,x.courseId),list=x.requirements.map((row,index)=>index===1?{...row,prerequisiteIds:[x.requirements[0]!.id]}:row);
  await x.repo.confirm(f.scope,x.courseId,{expectedRevisions:snapshot.requirements.map(row=>({id:row.requirement.id,revision:1})),requirements:list,confirmScope:true});
  const basic=ready(await x.start());await compile(basic.activity);await answer(basic.activity,0,"incorrect");
  const repair=ready(await x.repo.start(f.scope,x.courseId,{goalId:x.goal.id,expectedGoalRevision:1,requirementId:x.requirements[1]!.id,expectedRequirementRevision:2,clientKey:randomUUID(),minutes:20}));
  expect(repair).toMatchObject({requirementId:x.requirements[0]!.id,action:"prerequisite"});
  const repairDecision=await activityDecision(repair);expect(repairDecision.reasonCodes).toContain("weak_explicit_prerequisite");
  expect(repairDecision.candidates).toContainEqual(expect.objectContaining({eligible:false,reasonCodes:expect.arrayContaining(["deferred_for_weak_prerequisite"])}));
  await compile(repair.activity,2);const firstCheck=await answer(repair.activity,0);
  const firstSnapshot=await x.repo.read(f.scope,x.courseId,repair.activity.id),practice=ready(await x.repo.next(f.scope,x.courseId,{goalId:x.goal.id,expectedGoalRevision:1,
    activityId:repair.activity.id,expectedPathVersion:firstSnapshot.currentActivity!.pathVersion,observationId:firstCheck.observation.id,clientKey:randomUUID(),minutes:20}));
  expect(practice).toMatchObject({requirementId:x.requirements[0]!.id,action:"transfer_check"});
  await compile(practice.activity,3);const checked=await answer(practice.activity);
  const current=await x.repo.read(f.scope,x.courseId,practice.activity.id),returned=ready(await x.repo.next(f.scope,x.courseId,{goalId:x.goal.id,expectedGoalRevision:1,
    activityId:practice.activity.id,expectedPathVersion:current.currentActivity!.pathVersion,observationId:checked.observation.id,clientKey:randomUUID(),minutes:20}));
  expect(returned).toMatchObject({requirementId:x.requirements[1]!.id,action:"return"});expect(returned.activity.id).not.toBe(repair.activity.id);
  const returnDecision=await activityDecision(returned);expect(returnDecision.reasonCodes).toContain("verified_prerequisite_return");expect(returnDecision.reasonCodes).not.toContain("uncalibrated_prerequisite_return");
});
it("returns from an uncalibrated prerequisite without claiming verification",async()=>{
  const x=await seed(2),snapshot=await x.repo.read(f.scope,x.courseId),list=x.requirements.map((row,index)=>index===1?{...row,prerequisiteIds:[x.requirements[0]!.id]}:row);
  await x.repo.confirm(f.scope,x.courseId,{expectedRevisions:snapshot.requirements.map(row=>({id:row.requirement.id,revision:1})),requirements:list,confirmScope:true});
  const basic=ready(await x.start());await compile(basic.activity);await answer(basic.activity,0,"incorrect");
  const repair=ready(await x.repo.start(f.scope,x.courseId,{goalId:x.goal.id,expectedGoalRevision:1,requirementId:x.requirements[1]!.id,expectedRequirementRevision:2,clientKey:randomUUID(),minutes:20}));
  expect(repair).toMatchObject({requirementId:x.requirements[0]!.id,action:"prerequisite"});
  await compile(repair.activity,2);const checked=await answer(repair.activity,0,"correct","hinted",false);
  expect(checked.observation).toMatchObject({eligibility:{verifiedCorrect:"unknown"}});
  const current=await x.repo.read(f.scope,x.courseId,repair.activity.id),returned=ready(await x.repo.next(f.scope,x.courseId,{goalId:x.goal.id,expectedGoalRevision:1,activityId:repair.activity.id,expectedPathVersion:current.currentActivity!.pathVersion,observationId:checked.observation.id,clientKey:randomUUID(),minutes:20}));
  expect(returned).toMatchObject({requirementId:x.requirements[1]!.id,action:"return"});
  const receipt=await activityDecision(returned);expect(receipt.reasonCodes).toContain("uncalibrated_prerequisite_return");expect(receipt.reasonCodes).not.toContain("verified_prerequisite_return");
  expect((await x.repo.read(f.scope,x.courseId)).requirements[0]!.status).not.toBe("verified");
});
it("preserves activity, budget and decisions when the prerequisite return target is archived",async()=>{
  const x=await seed(2),snapshot=await x.repo.read(f.scope,x.courseId),list=x.requirements.map((row,index)=>index===1?{...row,prerequisiteIds:[x.requirements[0]!.id]}:row);
  await x.repo.confirm(f.scope,x.courseId,{expectedRevisions:snapshot.requirements.map(row=>({id:row.requirement.id,revision:1})),requirements:list,confirmScope:true});
  const basic=ready(await x.start());await compile(basic.activity);await answer(basic.activity,0,"incorrect");
  const repair=ready(await x.repo.start(f.scope,x.courseId,{goalId:x.goal.id,expectedGoalRevision:1,requirementId:x.requirements[1]!.id,expectedRequirementRevision:2,clientKey:randomUUID(),minutes:20}));
  expect(repair).toMatchObject({requirementId:x.requirements[0]!.id,action:"prerequisite"});
  await compile(repair.activity,2);const checked=await answer(repair.activity,0,"correct","hinted",false);
  const beforeArchive=await x.repo.read(f.scope,x.courseId,repair.activity.id);
  await x.repo.confirm(f.scope,x.courseId,{expectedRevisions:beforeArchive.requirements.map(row=>({id:row.requirement.id,revision:row.requirement.revision})),requirements:[list[0]!],confirmScope:true});
  const current=await x.repo.read(f.scope,x.courseId,repair.activity.id),capacity=await readOpeningLearningCapacity(f.sql,f.scope);
  const activities=await f.sql`SELECT id FROM opening_teaching_activities WHERE workspace_id=${f.scope.workspaceId} ORDER BY id`;
  const decisions=await f.sql`SELECT id FROM opening_learning_decisions WHERE workspace_id=${f.scope.workspaceId} ORDER BY id`;
  expect(await x.repo.next(f.scope,x.courseId,{goalId:x.goal.id,expectedGoalRevision:1,activityId:repair.activity.id,expectedPathVersion:current.currentActivity!.pathVersion,observationId:checked.observation.id,clientKey:randomUUID(),minutes:20}))
    .toMatchObject({kind:"choice",reason:"evidence_changed",requirementIds:[x.requirements[0]!.id]});
  expect(await f.sql`SELECT id FROM opening_teaching_activities WHERE workspace_id=${f.scope.workspaceId} ORDER BY id`).toEqual(activities);
  expect((await readOpeningLearningCapacity(f.sql,f.scope)).usedMinutes).toBe(capacity.usedMinutes);
  expect(await f.sql`SELECT id FROM opening_learning_decisions WHERE workspace_id=${f.scope.workspaceId} ORDER BY id`).toEqual(decisions);
});
it("runs a separate comprehensive check for every requirement before an idempotent current-scope finish",async()=>{
  const x=await seed(2),a=ready(await x.start(0));await compile(a.activity,0);await answer(a.activity,0);await answer(a.activity,1);
  const b=ready(await x.start(1));await compile(b.activity,1);await answer(b.activity,0);const result=await answer(b.activity,1);
  async function next(activity:TeachingActivity,observationId:string){const current=await x.repo.read(f.scope,x.courseId,activity.id);return x.repo.next(f.scope,x.courseId,{goalId:x.goal.id,
    expectedGoalRevision:1,activityId:activity.id,expectedPathVersion:current.currentActivity!.pathVersion,observationId,clientKey:randomUUID(),minutes:20});}
  const first=ready(await next(b.activity,result.observation.id));expect(first).toMatchObject({action:"comprehensive",requirementId:x.requirements[0]!.id});
  expect((await activityDecision(first)).reasonCodes).toContain("current_scope_comprehensive_run");
  await compile(first.activity,3);const checkedA=await answer(first.activity);const second=ready(await next(first.activity,checkedA.observation.id));
  expect(second).toMatchObject({action:"comprehensive",requirementId:x.requirements[1]!.id});
  await activityDecision(second);
  await compile(second.activity,4);const checkedB=await answer(second.activity);
  expect(await next(second.activity,checkedB.observation.id)).toMatchObject({kind:"choice",reason:"course_complete"});
  expect(await next(second.activity,checkedB.observation.id)).toMatchObject({kind:"choice",reason:"course_complete"});
  expect(await f.sql`SELECT id FROM opening_teaching_activities WHERE course_id=${x.courseId}`).toHaveLength(4);
});
it("makes a real saved submitted question usable only after explicit verification confirmation, without upgrading old answers",async()=>{
  const x=await seed();await x.repo.read(f.scope,x.courseId);const definition={...x.requirements[0]!,verification:{...x.requirements[0]!.verification,status:"needs_check" as const,exerciseKeys:[],rubric:x.requirements[0]!.verification.rubric+" 新标准"}};
  await x.repo.confirm(f.scope,x.courseId,{expectedRevisions:[{id:definition.id,revision:1}],requirements:[definition],confirmScope:true});
  const started=ready(await x.repo.start(f.scope,x.courseId,{goalId:x.goal.id,expectedGoalRevision:1,requirementId:definition.id,expectedRequirementRevision:2,clientKey:randomUUID(),minutes:20}));
  await compile(started.activity);const helped=await answer(started.activity,1,"correct","hinted",false);
  const readOldHelp=async()=>({
    exposures:await f.sql`SELECT * FROM opening_help_exposures WHERE attempt_id=${helped.attempt.id} ORDER BY id`,
    observations:await f.sql`SELECT * FROM opening_learning_observations WHERE id=${helped.observation.id} OR root_observation_id=${helped.observation.id} ORDER BY id`,
  });
  const savedHelp=await readOldHelp();
  expect(savedHelp.exposures).toHaveLength(1);expect(savedHelp.exposures[0]).toMatchObject({delivered:true});
  expect(savedHelp.observations).toHaveLength(1);expect(savedHelp.observations[0]).toMatchObject({assistance:"hinted",outcome:"unverified",verdict_source:"self_report"});
  const answerA=await answer(started.activity,0,"correct","independent",false),verification=createOpeningCourseRouteVerificationRepository(f.sql);
  const unknown=await x.repo.read(f.scope,x.courseId,started.activity.id);
  const unknownRequest={goalId:x.goal.id,expectedGoalRevision:1,activityId:started.activity.id,expectedPathVersion:unknown.currentActivity!.pathVersion,
    observationId:answerA.observation.id,clientKey:randomUUID(),minutes:20};
  expect(unknown.requirements[0]).toMatchObject({status:"needs_verification",observationId:answerA.observation.id});
  const savedUnknown=await f.sql`SELECT * FROM opening_learning_observations WHERE id=${answerA.observation.id}`;
  const continued=ready(await x.repo.next(f.scope,x.courseId,unknownRequest));
  expect(continued).toMatchObject({requirementId:definition.id,action:"diagnose",activity:{learnerFocus:{reasonCode:"unverified_only"}}});
  expect(ready(await x.repo.next(f.scope,x.courseId,unknownRequest))).toMatchObject({resumed:true,activity:{id:continued.activity.id}});
  expect((await x.repo.read(f.scope,x.courseId)).requirements[0]!.status).not.toBe("verified");
  const originalJobs=await f.sql`SELECT id,kind FROM opening_jobs WHERE workspace_id=${f.scope.workspaceId} ORDER BY id`;
  expect((await readOpeningLearningCapacity(f.sql,f.scope)).usedMinutes).toBe(40);
  const view=await verification.read(f.scope,x.courseId,started.activity.id);expect(view.available).toBe(true);expect(view.items).toHaveLength(2);
  const input={goalId:x.goal.id,expectedGoalRevision:1,activityId:started.activity.id,expectedContentVersion:1,requirementId:definition.id,expectedRequirementRevision:2,
    itemVersionIds:[answerA.attempt.itemVersionId!],confirmed:true as const};
  const confirmed=await verification.confirm(f.scope,x.courseId,input);expect(confirmed.requirements[0]).toMatchObject({status:"unobserved",requirement:{revision:3,verification:{status:"ready"}}});
  expect((await verification.confirm(f.scope,x.courseId,input)).requirements[0]!.requirement.revision).toBe(3);
  expect(view.items.find(item=>item.itemVersionId===answerA.attempt.itemVersionId)).toMatchObject({itemVersionId:answerA.attempt.itemVersionId,prompt:answerA.attempt.stemSnapshot,referenceText:expect.stringContaining("5 − 2 = 3")});
  expect(view.rubric).toBe(definition.verification.rubric);
  expect((await x.repo.read(f.scope,x.courseId)).requirements[0]).toMatchObject({status:"unobserved",requirement:{revision:3}});
  expect(await f.sql`SELECT id,kind FROM opening_jobs WHERE workspace_id=${f.scope.workspaceId} ORDER BY id`).toEqual(originalJobs);
  expect(await readOldHelp()).toEqual(savedHelp);
  expect((await readOpeningLearningCapacity(f.sql,f.scope)).usedMinutes).toBe(40);
  const startRequest={goalId:x.goal.id,expectedGoalRevision:1,requirementId:definition.id,expectedRequirementRevision:3,clientKey:randomUUID(),minutes:20};
  const fresh=ready(await x.repo.start(f.scope,x.courseId,startRequest));expect(fresh.activity.id).not.toBe(started.activity.id);
  expect(ready(await x.repo.start(f.scope,x.courseId,startRequest)).activity.id).toBe(fresh.activity.id);
  expect((await readOpeningLearningCapacity(f.sql,f.scope)).usedMinutes).toBe(60);
  await compile(fresh.activity,1);const checked=await answer(fresh.activity);
  expect(checked.attempt.itemVersionId).not.toBe(answerA.attempt.itemVersionId);
  expect(checked.attempt.stemSnapshot).not.toBe(answerA.attempt.stemSnapshot);
  expect(checked.attempt.courseRequirement).toMatchObject({id:definition.id,revision:3});
  const current=await x.repo.read(f.scope,x.courseId,fresh.activity.id);
  expect(current.requirements[0]).toMatchObject({status:"needs_verification",observationId:checked.observation.id});
  const nextRequest={goalId:x.goal.id,expectedGoalRevision:1,activityId:fresh.activity.id,expectedPathVersion:current.currentActivity!.pathVersion,
    observationId:checked.observation.id,clientKey:randomUUID(),minutes:20};
  const next=ready(await x.repo.next(f.scope,x.courseId,nextRequest));expect(next.action).toBe("transfer_check");
  expect((await activityDecision(next)).evidenceRefs).toContain(`observation:${checked.observation.id}`);
  expect(ready(await x.repo.next(f.scope,x.courseId,nextRequest)).activity.id).toBe(next.activity.id);
  expect((await readOpeningLearningCapacity(f.sql,f.scope)).usedMinutes).toBe(80);
  expect(await f.sql`SELECT * FROM opening_learning_observations WHERE id=${answerA.observation.id}`).toEqual(savedUnknown);
  expect(await readOldHelp()).toEqual(savedHelp);
  expect(await f.sql`SELECT id FROM opening_learning_observations WHERE root_observation_id=${answerA.observation.id} AND id<>${answerA.observation.id}`).toHaveLength(0);
  expect(await f.sql`SELECT id FROM opening_jobs WHERE workspace_id=${f.scope.workspaceId} AND kind='grade-observation'`).toHaveLength(0);
  await expect(verification.confirm(f.otherScope,x.courseId,input)).rejects.toMatchObject({code:"NOT_FOUND"});
});
it("does not confirm a saved question against another goal or a later requirement standard",async()=>{
  const x=await seed(),definition={...x.requirements[0]!,verification:{...x.requirements[0]!.verification,status:"needs_check" as const,exerciseKeys:[],rubric:x.requirements[0]!.verification.rubric+" 新标准"}};
  await x.repo.confirm(f.scope,x.courseId,{expectedRevisions:[{id:definition.id,revision:1}],requirements:[definition],confirmScope:true});
  const started=ready(await x.repo.start(f.scope,x.courseId,{goalId:x.goal.id,expectedGoalRevision:1,requirementId:definition.id,expectedRequirementRevision:2,clientKey:randomUUID(),minutes:20}));
  await compile(started.activity);const answered=await answer(started.activity),verification=createOpeningCourseRouteVerificationRepository(f.sql);
  const input={goalId:x.goal.id,expectedGoalRevision:1,activityId:started.activity.id,expectedContentVersion:1,requirementId:definition.id,expectedRequirementRevision:2,itemVersionIds:[answered.attempt.itemVersionId!],confirmed:true as const};
  const otherGoal=await x.goals.create(f.scope,{clientKey:randomUUID(),courseIds:[x.courseId],title:"第二目标",kind:"custom",targetDate:null,examDate:null,weeklyMinutes:60,
    priority:1,learningMode:"understand",successCriteria:"另一标准"});
  await expect(verification.confirm(f.scope,x.courseId,{...input,goalId:otherGoal.id})).rejects.toMatchObject({code:"CONFLICT"});
  const view=await verification.read(f.scope,x.courseId,started.activity.id);expect(view.items[0]!.referenceText).toContain("5 − 2 = 3");
  await x.repo.confirm(f.scope,x.courseId,{expectedRevisions:[{id:definition.id,revision:2}],requirements:[{...definition,verification:{...definition.verification,rubric:"新增必须给出证明的新标准"}}],confirmScope:true});
  expect(await verification.read(f.scope,x.courseId,started.activity.id)).toMatchObject({available:false,items:[]});
  await expect(verification.confirm(f.scope,x.courseId,{...input,expectedRequirementRevision:3})).rejects.toMatchObject({code:"CONFLICT"});
  expect((await x.repo.read(f.scope,x.courseId)).requirements[0]!.requirement.verification.status).toBe("needs_check");
});

// #360 synthetic boundary regressions. Fixtures above use public confirmation/start;
// only explicit negative probes mutate persistence. No live model calls.
async function closure360Snapshot(courseId: string) {
  return {
    ...await runtimeSnapshot(courseId),
    jobs: await f.sql`SELECT * FROM opening_jobs WHERE workspace_id=${f.scope.workspaceId} ORDER BY id`,
    items: await f.sql`SELECT * FROM opening_learning_item_versions WHERE workspace_id=${f.scope.workspaceId} ORDER BY id`,
    problems: await f.sql`SELECT * FROM opening_problem_refs WHERE workspace_id=${f.scope.workspaceId} ORDER BY problem_id`,
    help: await f.sql`SELECT * FROM opening_help_exposures WHERE workspace_id=${f.scope.workspaceId} ORDER BY id`,
    preferences: await f.sql`SELECT * FROM workspace_preferences WHERE workspace_id=${f.scope.workspaceId}`,
  };
}
it.each([
  { exerciseKeys: ["span-example-2d"] }, { exerciseKeys: resolveCourseSpanExerciseKeys(["span-example-2d"]) },
  { exerciseKeys: ["span-reserved-20261021-q01"] },
])("360 refuses new requirement authority from submitted exact keys without explicit binding ($exerciseKeys)", async ({ exerciseKeys }) => {
  const x = await confirmSpanContent(), service = createCourseRouteService(f.sql);
  const confirmed = await service.confirm(f.scope, x.courseId, { ...x.request, spanBindings: undefined,
    requirements: [{ ...x.requirement, verification: { kind: "exact", status: "ready", exerciseKeys, rubric: null, missingReasons: [] } }] });
  expect(confirmed.requirements[0]!.requirement.verification.exerciseKeys).toEqual([]);
  // Empty exact keys may still use the ordinary compiler route; they cannot select
  // the privileged static span route or manufacture a tutor grant/binding.
  const result = ready(await service.start(f.scope, x.courseId, { goalId: x.goal.id, expectedGoalRevision: 1,
    requirementId: x.requirement.id, expectedRequirementRevision: 1, clientKey: randomUUID(), minutes: 20 }));
  expect(result.activity.staticLesson).toBeUndefined();
  const [activity] = await f.sql`SELECT goal_json,create_intent FROM opening_teaching_activities WHERE id=${result.activity.id}`;
  expect(activity!.goal_json).not.toHaveProperty("spanCourseBinding");
  expect(activity!.goal_json).not.toHaveProperty("tutorBudget");
  expect(activity!.create_intent).not.toHaveProperty("courseSpanRequest");
  expect(await createOpeningSpanSessionRepository(f.sql).get(f.scope, result.activity.id)).toBeNull();
});
it("360 never widens a legacy finite set from forged submitted verification or GET reads", async () => {
  const x = await courseSpanAuthorityFixture();
  const legacy = x.requirement.verification.exerciseKeys.filter(key => getSpanItemIdentity(key)?.purpose !== "teaching");
  expect(legacy.length).toBeGreaterThan(0);
  expect(legacy.length).toBeLessThan(x.requirement.verification.exerciseKeys.length);
  await f.sql`UPDATE course_requirements SET verification=jsonb_set(verification,'{exerciseKeys}',${f.sql.json(legacy)}) WHERE id=${x.requirement.id}`;
  const snapshot = await x.repo.read(f.scope, x.courseId);
  const definitions = snapshot.requirements.map(({ requirement: { courseId: _c, revision: _r, lifecycle: _l, approvedAt: _a, ...definition } }) => ({
    ...definition, verification: { ...definition.verification, exerciseKeys: resolveCourseSpanExerciseKeys(["span-example-2d", "span-independent-3d"]) },
  }));
  const before = await f.sql`SELECT * FROM course_requirements WHERE id=${x.requirement.id}`;
  const confirmed = await x.repo.confirm(f.scope, x.courseId, { requirements: definitions, confirmScope: true,
    expectedRevisions: [{ id: x.requirement.id, revision: x.requirement.revision }] });
  expect(confirmed.requirements[0]!.requirement.verification.exerciseKeys).toEqual(legacy);
  await x.repo.read(f.scope, x.courseId);
  expect(await f.sql`SELECT * FROM course_requirements WHERE id=${x.requirement.id}`).toEqual(before);
  const session = await x.create();
  expect((await readOpeningSpanCourseBinding(f.sql, f.scope, session.activityId))?.allowedExerciseKeys).toEqual(legacy);
});
it.each(["spanCourseBinding", "courseRoute", "createIntent", "spanBindings", "goalJson"])(
  "360 public start rejects spoof field %s before any budget/session/history writes", async field => {
    const x = await courseSpanAuthorityFixture(), service = createCourseRouteService(f.sql);
    const { courseId: _courseId, ...request } = x.writerRequest;
    const before = await closure360Snapshot(x.courseId);
    expect(() => service.start(f.scope, x.courseId, { ...request, [field]: { requirementId: x.requirement.id } }))
      .toThrowError(expect.objectContaining({ name: "ZodError" }));
    expect(await closure360Snapshot(x.courseId)).toEqual(before);
  });
it.each(["root", "prerequisite"] as const)("360 rolls back %s after SQL proves session budget plan and receipt were inserted", async kind => {
  const x = kind === "root" ? await courseSpanAuthorityFixture() : await prerequisiteRuntimeFixture();
  const before = await closure360Snapshot(x.courseId);
  // A real PostgreSQL AFTER INSERT fault, not a replacement repository implementation.
  // The trigger is scoped to this fixture workspace and removed in finally.
  const suffix = randomUUID().replaceAll("-", ""), fn = `closure360_${suffix}`, trigger = `closure360_${suffix}`;
  await f.sql.unsafe(`CREATE FUNCTION ${fn}() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN
      IF NEW.workspace_id='${f.scope.workspaceId}'::uuid THEN
        IF NOT EXISTS (SELECT 1 FROM opening_learning_sessions s JOIN opening_teaching_activities a ON a.id=s.activity_id
          WHERE a.id=NEW.target_id AND a.goal_json ? 'tutorBudget'
          AND a.goal_json ? '${kind === "root" ? "spanCourseBinding" : "spanPrerequisiteRepair"}') THEN
          RAISE EXCEPTION USING ERRCODE='P0002', MESSAGE='360 injection did not reach expected atomic stage';
        END IF;
        RAISE EXCEPTION USING ERRCODE='P0001', MESSAGE='360 reached session budget plan receipt stage';
      END IF;
      RETURN NEW;
    END $$`);
  await f.sql.unsafe(`CREATE TRIGGER ${trigger} AFTER INSERT ON opening_learning_decisions FOR EACH ROW EXECUTE FUNCTION ${fn}()`);
  try {
    const operation = kind === "root"
      ? (() => { const { courseId: _c, ...request } = x.writerRequest; return createCourseRouteService(f.sql).start(f.scope, x.courseId, request); })()
      : (x as Awaited<ReturnType<typeof prerequisiteRuntimeFixture>>).startB();
    await expect(operation).rejects.toMatchObject({ code: "P0001", message: "360 reached session budget plan receipt stage" });
    expect(await closure360Snapshot(x.courseId)).toEqual(before);
  } finally {
    await f.sql.unsafe(`DROP TRIGGER ${trigger} ON opening_learning_decisions`);
    await f.sql.unsafe(`DROP FUNCTION ${fn}()`);
  }
});
it("360 rolls back the root receipt budget session and history when final initial-attempt insert fails", async () => {
  const x = await courseSpanAuthorityFixture(), before = await closure360Snapshot(x.courseId);
  const suffix = randomUUID().replaceAll("-", ""), fn = `closure360_${suffix}`;
  await f.sql.unsafe(`CREATE FUNCTION ${fn}() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN
      IF NEW.workspace_id='${f.scope.workspaceId}'::uuid THEN
        IF NOT EXISTS (SELECT 1 FROM opening_learning_decisions WHERE target_id=NEW.activity_id) THEN
          RAISE EXCEPTION USING ERRCODE='P0002', MESSAGE='360 missing receipt before attempt';
        END IF;
        RAISE EXCEPTION USING ERRCODE='55P03', MESSAGE='360 final attempt insertion unavailable';
      END IF;
      RETURN NEW;
    END $$`);
  await f.sql.unsafe(`CREATE TRIGGER ${fn} BEFORE INSERT ON opening_learning_attempts FOR EACH ROW EXECUTE FUNCTION ${fn}()`);
  try {
    const { courseId: _c, ...request } = x.writerRequest;
    await expect(createCourseRouteService(f.sql).start(f.scope, x.courseId, request))
      .rejects.toMatchObject({ code: "55P03", message: "360 final attempt insertion unavailable" });
    expect(await closure360Snapshot(x.courseId)).toEqual(before);
  } finally {
    await f.sql.unsafe(`DROP TRIGGER ${fn} ON opening_learning_attempts`);
    await f.sql.unsafe(`DROP FUNCTION ${fn}()`);
  }
});
it.each(["session", "source_purpose", "chunk", "receipt_binding"] as const)(
  "360 %s drift revokes execution while original attempt observation and receipt stay readable", async drift => {
    const x = await publicCourseSpan(), attempts = createOpeningLearningAttemptRepository(f.sql);
    const attempt = (await attempts.listByActivity(f.scope, x.session.activityId))[0]!;
    const observation = await createOpeningAttemptService(f.sql).submit(f.scope, attempt.id,
      { clientKey: randomUUID(), answer: "{}", outcome: "unverified", assistance: "independent" });
    if (drift === "session") await f.sql`UPDATE opening_learning_sessions SET source_ids=${[] as string[]} WHERE id=${x.session.sessionId}`;
    if (drift === "source_purpose") await f.sql`UPDATE course_asset_memberships SET purpose='reference' WHERE course_id=${x.courseId}`;
    if (drift === "chunk") await f.sql`UPDATE opening_source_chunks SET text='',image_object_key=NULL WHERE id=${x.chunkId}`;
    if (drift === "receipt_binding") {
      const [row] = await f.sql`SELECT id,receipt FROM opening_learning_decisions WHERE target_id=${x.session.activityId}`;
      const intent = JSON.parse(row!.receipt.intentVersion); intent.courseBinding.requirement.id = randomUUID();
      await f.sql`UPDATE opening_learning_decisions SET receipt=jsonb_set(receipt,'{intentVersion}',${f.sql.json(JSON.stringify(intent))}) WHERE id=${row!.id}`;
    }
    const before = await closure360Snapshot(x.courseId);
    const lessons = createSpanLessonSessionService(f.sql);
    for (let i = 0; i < 2; i++) {
      const history = await lessons.read(f.scope, x.courseId, x.session.activityId);
      if (!("originChange" in history)) throw new Error("Expected read-only changed-origin history");
      expect(history.originChange?.reason).toBe("evidence_changed");
      expect(history.attempts.map(row => row.id)).toContain(attempt.id);
      expect(history.observations.map(row => row.id)).toContain(observation.id);
      // get/assertAccess are execution preflights; the historical read API is listByActivity.
      expect((await attempts.listByActivity(f.scope, x.session.activityId)).map(row => row.id)).toContain(attempt.id);
      const route = await readCourseRouteObservations(f.sql, f.scope, x.courseId);
      expect(route.raw.some(row => row.id === observation.id)).toBe(true);
      expect(route.projected.find(row => row.id === observation.id)?.courseRequirement).toBeUndefined();
    }
    await expect(createOpeningAttemptService(f.sql).submit(f.scope, attempt.id,
      { clientKey: randomUUID(), answer: "{}", outcome: "unverified", assistance: "independent" }))
      .rejects.toMatchObject({ code: "CONFLICT", reasonCode: "SPAN_COURSE_BINDING_CHANGED" });
    await expect(createSpanReservedService(f.sql).issue(f.scope, { sessionId: x.session.sessionId, sourceId: x.sourceId,
      clientKey: randomUUID(), mode: "self_study" })).rejects.toMatchObject({ code: drift === "session" ? "NOT_FOUND" : "CONFLICT" });
    expect(await closure360Snapshot(x.courseId)).toEqual(before);
    await createOpeningSpanSessionRepository(f.sql).save(f.scope, x.session.activityId, { expectedRevision: x.session.revision,
      intent: x.session.intent, moveId: x.session.moveId, status: "paused" });
    expect((await lessons.read(f.scope, x.courseId, x.session.activityId)).session?.status).toBe("paused");
  });

it("360 creates root authority only after a real explicit preference grant CAS and refuses start replay after stop", async () => {
  const x = await confirmSpanContent(), service = createCourseRouteService(f.sql);
  const requirement = (await service.confirm(f.scope, x.courseId, x.request)).requirements[0]!.requirement;
  await createWorkspacePreferencesRepository(f.sql).setLearningPreferences(f.scope,
    { assessmentEnabled: true, retestSuggestionsEnabled: true, automaticRemindersEnabled: false });
  const request = { goalId: x.goal.id, expectedGoalRevision: 1, requirementId: requirement.id,
    expectedRequirementRevision: requirement.revision, clientKey: randomUUID(), minutes: 20 };
  const before = await closure360Snapshot(x.courseId);
  expect(await service.start(f.scope, x.courseId, request)).toMatchObject({ kind: "choice", reason: "authorization_required" });
  expect(await closure360Snapshot(x.courseId)).toEqual(before);
  const prefs = createOpeningAdaptivePrefsRepository(f.sql);
  const grant = { courseId: x.courseId, enabled: true, dailyMinutes: 40, expiresOn: null, expectedRevision: 0 };
  expect((await prefs.patch(f.scope, { spanTutorGrant: grant })).prefs.spanTutorGrants?.[x.courseId])
    .toMatchObject({ enabled: true, revision: 1 });
  const granted = await closure360Snapshot(x.courseId);
  await expect(prefs.patch(f.scope, { spanTutorGrant: grant })).rejects.toMatchObject({ code: "CONFLICT" });
  expect(await closure360Snapshot(x.courseId)).toEqual(granted);
  const started = ready(await service.start(f.scope, x.courseId, request));
  const binding = await readOpeningSpanCourseBinding(f.sql, f.scope, started.activity.id);
  expect(binding?.binding.requirement.id).toBe(requirement.id);
  expect((await readOpeningLearningCapacity(f.sql, f.scope)).usedMinutes).toBe(granted.capacity.usedMinutes + 20);
  await prefs.patch(f.scope, { spanTutorGrant: { ...grant, enabled: false, expectedRevision: 1 } });
  const stopped = await closure360Snapshot(x.courseId);
  // Replay rechecks its existing writer grant and rejects; a fresh request returns a chooser.
  await expect(service.start(f.scope, x.courseId, request)).rejects.toMatchObject({ code: "CONFLICT" });
  expect(await service.start(f.scope, x.courseId, { ...request, clientKey: randomUUID() }))
    .toMatchObject({ kind: "choice", reason: "authorization_required" });
  const history = await createSpanLessonSessionService(f.sql).read(f.scope, x.courseId, started.activity.id);
  expect(history.session?.activityId).toBe(started.activity.id);
  expect(history.attempts).toHaveLength(1);
  expect(await closure360Snapshot(x.courseId)).toEqual(stopped);
});

// Exercise the same full workspace snapshot as the other course-route refusals.
it('closure independent: grant stop leaves EVERY workspace table unchanged for old/fresh T start+next and B-return keys', async () => {
  const x = await finishPrerequisiteBlock('incorrect');
  const returning = createSpanNextActionService(f.sql);
  const returned = await returning.next(f.scope, x.returnRequest);
  if (returned.kind !== 'ready') throw new Error('Expected T before grant stop');
  const target = (await createOpeningTeachingActivitiesRepository(f.sql).get(f.scope, returned.activityId))!;
  await compile(target);
  const answered = await answer(target, 0, 'incorrect');
  const prefs = createOpeningAdaptivePrefsRepository(f.sql), current = await prefs.get(f.scope);
  const grant = current.prefs.spanTutorGrants![x.courseId]!;
  await prefs.patch(f.scope, { spanTutorGrant: { courseId: x.courseId, enabled: false, dailyMinutes: grant.dailyMinutes,
    expiresOn: grant.expiresOn, expectedRevision: grant.revision } });
  const before = await closureAllWorkspaceRows();
  const start = { ...x.targetRequest, clientKey: randomUUID() };
  const next = { goalId: x.goal.id, expectedGoalRevision: 1, activityId: target.id, expectedPathVersion: target.pathVersion,
    observationId: answered.observation.id, clientKey: randomUUID(), minutes: 20 };
  for (const fresh of [false, false, true]) {
    await expect(x.service.start(f.scope, x.courseId, { ...start, ...(fresh ? {clientKey:randomUUID()} : {}) }))
      .rejects.toMatchObject({code:'CONFLICT',message:'导师授权已停止，原位置保留。'});
    expect(await closureAllWorkspaceRows()).toEqual(before);
    await expect(x.service.next(f.scope, x.courseId, { ...next, ...(fresh ? {clientKey:randomUUID()} : {}) }))
      .rejects.toMatchObject({code:'CONFLICT',message:'导师授权已停止，原位置保留。'});
    expect(await closureAllWorkspaceRows()).toEqual(before);
  }
  // A strict return replay also must not write after authorization has stopped.
  await expect(returning.next(f.scope, {...x.returnRequest,clientKey:randomUUID()})).rejects.toMatchObject({code:'CONFLICT'});
  expect(await closureAllWorkspaceRows()).toEqual(before);
});
it.each(['wrong_observation','original_P_observation','stale_revision','foreign_scope','client_target','client_trusted'] as const)(
'closure independent: strict return %s refuses with EVERY workspace table unchanged', async failure => {
  const x = await finishPrerequisiteBlock('incorrect');
  const before = await closureAllWorkspaceRows();
  const input: Record<string,unknown> = {...x.returnRequest};
  if (failure === 'wrong_observation') input.observationId=randomUUID();
  if (failure === 'original_P_observation') input.observationId=x.observation.id;
  if (failure === 'stale_revision') input.expectedRevision=x.session.revision-1;
  if (failure === 'client_target') input.returnToRequirementId=x.target.id;
  if (failure === 'client_trusted') input.trusted=true;
  const returning=createSpanNextActionService(f.sql).next(failure === 'foreign_scope' ? f.otherScope : f.scope,input);
  if (failure==='client_target'||failure==='client_trusted') await expect(returning).rejects.toMatchObject({name:'ZodError'});
  else if (failure==='foreign_scope') await expect(returning).rejects.toMatchObject({code:'NOT_FOUND'});
  else await expect(returning).rejects.toMatchObject({code:'CONFLICT'});
  expect(await closureAllWorkspaceRows()).toEqual(before);
});
it('closure independent: legacy finite keys cannot manufacture B and do not backfill any workspace table', async () => {
  const x = await prerequisiteRuntimeFixture();
  const legacy = x.requirement.verification.exerciseKeys.filter(id => getSpanItemIdentity(id)?.purpose !== 'teaching');
  expect(legacy.length).toBeGreaterThan(0);
  await f.sql`UPDATE course_requirements SET verification=jsonb_set(verification,'{exerciseKeys}',${f.sql.json(legacy)}) WHERE id=${x.requirement.id}`;
  const before = await closureAllWorkspaceRows();
  for (let replay=0;replay<2;replay++) {
    expect(await x.service.start(f.scope,x.courseId,{...x.targetRequest,clientKey:randomUUID()}))
      .toMatchObject({kind:'choice',reason:'evidence_unknown'});
    expect(await closureAllWorkspaceRows()).toEqual(before);
  }
});
it.each(['target_revision','prerequisite_revision','source','return_receipt'] as const)(
'closure independent: completed B %s drift is zero-write across EVERY workspace table', async drift => {
  const x = await finishPrerequisiteBlock('incorrect');
  const returned = await createSpanNextActionService(f.sql).next(f.scope,x.returnRequest);
  if (returned.kind!=='ready') throw new Error('Expected T');
  if (drift==='target_revision'||drift==='prerequisite_revision') {
    const id=drift==='target_revision'?x.target.id:x.requirement.id;
    await f.sql`UPDATE course_requirements SET revision=revision+1 WHERE id=${id}`;
  }
  if (drift==='source') await f.sql`UPDATE opening_sources SET version=version+1 WHERE id=${x.sourceId}`;
  if (drift==='return_receipt') {
    const [row]=await f.sql`SELECT id,receipt FROM opening_learning_decisions WHERE target_id=${returned.activityId}`;
    const receipt=structuredClone(row!.receipt);receipt.evidenceRefs=[];
    await f.sql`UPDATE opening_learning_decisions SET receipt=${f.sql.json(receipt)} WHERE id=${row!.id}`;
  }
  const before=await closureAllWorkspaceRows();
  const request={...x.targetRequest,expectedRequirementRevision:drift==='target_revision'?2:1,clientKey:randomUUID()};
  if (drift==='source'||drift==='prerequisite_revision')
    expect(await x.service.start(f.scope,x.courseId,request)).toMatchObject({kind:'choice',reason:'evidence_unknown'});
  else await expect(x.service.start(f.scope,x.courseId,request)).rejects.toMatchObject({code:'CONFLICT'});
  expect(await closureAllWorkspaceRows()).toEqual(before);
});

async function seedScheduledDelayedRetestAtMonday() {
  const x = await seed();
  await createWorkspacePreferencesRepository(f.sql).setLearningPreferences(f.scope, {
    assessmentEnabled: true,
    retestSuggestionsEnabled: true,
    automaticRemindersEnabled: false,
  });
  const baseline = ready(await x.start());
  await compile(baseline.activity);
  const answered = await answer(baseline.activity);
  const baselineIso = "2026-10-12T19:00:00.000Z";
  await f.sql`UPDATE opening_learning_attempts SET started_at=${baselineIso}, submitted_at=${baselineIso}
    WHERE course_id=${x.courseId} AND workspace_id=${f.scope.workspaceId}`;
  await f.sql`UPDATE opening_learning_observations
    SET started_at=${baselineIso}, submitted_at=${baselineIso}, recorded_at=${baselineIso}, occurred_at=${baselineIso}
    WHERE course_id=${x.courseId} AND workspace_id=${f.scope.workspaceId}`;
  const retests = createOpeningCourseRouteRetestRepository(f.sql);
  const snapshot = await x.repo.read(f.scope, x.courseId, baseline.activity.id);
  const request = {
    goalId: x.goal.id,
    expectedGoalRevision: 1,
    activityId: baseline.activity.id,
    expectedPathVersion: snapshot.currentActivity!.pathVersion,
    observationId: answered.observation.id,
    clientKey: randomUUID(),
    minutes: 25,
  };
  return { ...x, retests, request };
}

it.each(["new_row", "legacy_miswritten"] as const)(
  "decouples delayed retest hard deadline from 72h earliest start across all three Counterexample 1 windows (%s)",
  async (mode) => {
    const x = await seedScheduledDelayedRetestAtMonday();
    const receipt = await x.retests.schedule(f.scope, x.courseId, x.request);
    const earliestAt = "2026-10-15T19:00:00.000Z";
    const deadline14d = "2026-10-26T19:00:00.000Z";
    const fridaySlotStart = "2026-10-16T19:15:00.000Z";
    const fridaySlotEnd = "2026-10-16T19:40:00.000Z";
    const friday1930 = "2026-10-16T19:30:00.000Z";

    const [persistedTask] = await f.sql`SELECT not_before, due_at FROM opening_tasks WHERE id=${receipt.taskId}`;
    const [persistedRetest] = await f.sql`SELECT not_before_at, recommended_at, deadline_at FROM opening_retest_activities WHERE id=${receipt.retestId}`;
    expect(new Date(persistedTask!.not_before as Date).toISOString()).toBe(earliestAt);
    expect(new Date(persistedTask!.due_at as Date).toISOString()).toBe(deadline14d);
    expect(new Date(persistedRetest!.not_before_at as Date).toISOString()).toBe(earliestAt);
    expect(new Date(persistedRetest!.recommended_at as Date).toISOString()).toBe(earliestAt);
    expect(new Date(persistedRetest!.deadline_at as Date).toISOString()).toBe(deadline14d);

    if (mode === "legacy_miswritten") {
      // Exact pre-fix storage shape: due_at copied from 72h earliest start with immutable candidate receipt intact.
      await f.sql`UPDATE opening_tasks SET due_at=not_before WHERE id=${receipt.taskId}`;
    }

    const fridayNow = new Date("2026-10-16T19:00:00.000Z");
    const plans = createOpeningPlansRepository(f.sql, { now: () => fridayNow });
    const fridayFree: TimeBlock[] = [{ start: fridaySlotStart, end: fridaySlotEnd, kind: "free" }];

    // 1) Real 14-day deadline -> Friday 19:15-19:40 UTC schedules full 25m and accepts cleanly.
    const tasks14d = await plans.listTasks(f.scope);
    const retestTask = tasks14d.find((item) => item.id === receipt.taskId);
    expect(retestTask).toMatchObject({
      dueAt: deadline14d,
      notBefore: earliestAt,
      retest: { activityId: receipt.retestId, recommendedAt: earliestAt },
    });
    const planned14d = planDay(tasks14d, fridayFree, { planningNow: fridayNow.toISOString() });
    expect(planned14d.blocks).toEqual([
      expect.objectContaining({ taskId: receipt.taskId, start: fridaySlotStart, end: fridaySlotEnd }),
    ]);
    expect(planned14d.unscheduled).toEqual([]);

    const draft14d = await plans.proposePlan(f.scope, {
      date: "2026-10-16",
      tasks: tasks14d,
      free: fridayFree,
      blocks: planned14d.blocks,
      unscheduledTaskIds: planned14d.unscheduledTaskIds,
      unscheduledReasons: planned14d.unscheduled,
    });
    const acceptKey = randomUUID();
    const accepted = await plans.acceptPlan(f.scope, { draftId: draft14d.id, expectedBaseVersion: 0, clientKey: acceptKey });
    expect(accepted).toMatchObject({ status: "accepted", version: 1 });
    // Post-accept same-clientKey replay returns original receipt without bumping accepted_version.
    const replayed = await plans.acceptPlan(f.scope, { draftId: draft14d.id, expectedBaseVersion: 0, clientKey: acceptKey });
    expect(replayed).toMatchObject({ id: draft14d.id, status: "accepted", version: 1 });
    expect((await plans.getToday(f.scope, "2026-10-16"))?.acceptedVersion).toBe(1);

    // 3) Truly past 14-day hard deadline -> deadline_passed.
    const pastFree: TimeBlock[] = [{ start: "2026-10-27T19:15:00.000Z", end: "2026-10-27T19:40:00.000Z", kind: "free" }];
    const plannedPast = planDay(tasks14d, pastFree, { planningNow: "2026-10-27T19:00:00.000Z" });
    expect(plannedPast.blocks).toEqual([]);
    expect(plannedPast.unscheduled).toEqual([{ taskId: receipt.taskId, reason: "deadline_passed" }]);

    // 2) Confirmed earlier deadline (Friday 19:30 UTC) -> no_slot_before_deadline and rejects forged accept ending at 19:40.
    await f.sql`UPDATE opening_retest_activities SET deadline_at=${friday1930} WHERE id=${receipt.retestId}`;
    const tasksEarlier = await plans.listTasks(f.scope);
    expect(tasksEarlier.find((item) => item.id === receipt.taskId)?.dueAt).toBe(friday1930);
    const plannedEarlier = planDay(tasksEarlier, fridayFree, { planningNow: fridayNow.toISOString() });
    expect(plannedEarlier.blocks).toEqual([]);
    expect(plannedEarlier.unscheduled).toEqual([{ taskId: receipt.taskId, reason: "no_slot_before_deadline" }]);

    const forgedDraft = await plans.proposePlan(f.scope, {
      date: "2026-10-16",
      tasks: tasksEarlier,
      free: fridayFree,
      blocks: [{ taskId: receipt.taskId, start: fridaySlotStart, end: fridaySlotEnd, reason: "forged" }],
      unscheduledTaskIds: [],
    });
    await expect(
      plans.acceptPlan(f.scope, { draftId: forgedDraft.id, expectedBaseVersion: 1, clientKey: randomUUID() }),
    ).rejects.toMatchObject({ code: "CONFLICT", reason: "task_changed" });
    expect((await plans.getToday(f.scope, "2026-10-16"))?.acceptedVersion).toBe(1);
  },
);

it("Counterexample 2: preserves schedule idempotency/conflict and rejects accept after cancel, snooze, or deadline narrowing", async () => {
  const x = await seedScheduledDelayedRetestAtMonday();
  const [first, concurrent] = await Promise.all([
    x.retests.schedule(f.scope, x.courseId, x.request),
    x.retests.schedule(f.scope, x.courseId, x.request),
  ]);
  const replayed = await x.retests.schedule(f.scope, x.courseId, x.request);
  expect(concurrent).toEqual(first);
  expect(replayed).toEqual(first);
  expect(await f.sql`SELECT id FROM opening_retest_activities WHERE workspace_id=${f.scope.workspaceId}`).toHaveLength(1);
  expect(await f.sql`SELECT id FROM opening_tasks WHERE workspace_id=${f.scope.workspaceId}`).toHaveLength(1);

  // Same clientKey with modified minutes must conflict.
  await expect(
    x.retests.schedule(f.scope, x.courseId, { ...x.request, minutes: 30 }),
  ).rejects.toMatchObject({ code: "CONFLICT" });

  // Test post-proposal cancel, snooze, and deadline narrowing on fresh plans without changing accepted_version.
  const fridayNow = new Date("2026-10-16T19:00:00.000Z");
  const fridayFree: TimeBlock[] = [{ start: "2026-10-16T19:15:00.000Z", end: "2026-10-16T20:15:00.000Z", kind: "free" }];
  const plans = createOpeningPlansRepository(f.sql, { now: () => fridayNow });
  const ordinaryTask = await plans.createTask(f.scope, {
    title: "普通复习任务",
    minutes: 25,
    dueAt: null,
    priority: 1,
    candidateId: null,
  });

  for (const mutation of ["snooze", "narrow_deadline", "cancel"] as const) {
    const tasks = await plans.listTasks(f.scope, { excludeInactiveRetests: true });
    const planned = planDay(tasks, fridayFree, {
      localDate: "2026-10-16",
      timeZone: "UTC",
      planningNow: fridayNow.toISOString(),
    });
    expect(planned.blocks.some((b) => b.taskId === first.taskId), mutation).toBe(true);
    const draft = await plans.proposePlan(f.scope, {
      date: "2026-10-16",
      tasks,
      free: fridayFree,
      blocks: planned.blocks,
      unscheduledTaskIds: planned.unscheduledTaskIds,
      unscheduledReasons: planned.unscheduled,
    });
    const activities = createOpeningRetestActivityRepository(f.sql);
    if (mutation === "snooze") {
      await activities.transition(f.scope, first.retestId, { type: "snooze", until: "2026-10-17T19:00:00.000Z" });
    } else if (mutation === "narrow_deadline") {
      await f.sql`UPDATE opening_retest_activities SET deadline_at='2026-10-16T19:30:00.000Z' WHERE id=${first.retestId}`;
    } else {
      await activities.transition(f.scope, first.retestId, { type: "cancel", at: fridayNow.toISOString() });
    }
    await expect(
      plans.acceptPlan(f.scope, { draftId: draft.id, expectedBaseVersion: 0, clientKey: randomUUID() }),
      mutation,
    ).rejects.toMatchObject({ code: "CONFLICT", reason: "task_changed" });
    expect((await plans.getToday(f.scope, "2026-10-16"))?.acceptedVersion ?? 0, mutation).toBe(0);

    // Restore snooze / deadline before next loop iteration (cancel runs last).
    if (mutation === "snooze") {
      await f.sql`UPDATE opening_retest_activities SET snoozed_until=NULL WHERE id=${first.retestId}`;
    } else if (mutation === "narrow_deadline") {
      await f.sql`UPDATE opening_retest_activities SET deadline_at='2026-10-26T19:00:00.000Z' WHERE id=${first.retestId}`;
    }
  }

  // Blocking Item 1 regression: after cancelling (and also when invalidated), normal draft generation
  // must exclude the inactive pending retest so the day's plan can be regenerated and confirmed cleanly,
  // while the unfiltered UI task list still sees the pending task.
  expect((await plans.listTasks(f.scope)).some((t) => t.id === first.taskId)).toBe(true);
  await createOpeningPlanningSettingsRepository(f.sql).set(f.scope, {
    weekOneMonday: "2026-09-07",
    periodTimes: {},
    dailyWindow: { start: "19:00", end: "21:00" },
    lunch: { start: "12:00", end: "13:00" },
    dinner: { start: "18:00", end: "19:00" },
    sleep: { start: "23:00", end: "07:00" },
    timeZone: "UTC",
  });
  const service = createOpeningPlanService(f.sql, { now: () => fridayNow });
  const recoveredDraft = await service.proposePlan(f.scope, {
    date: "2026-10-16",
    free: fridayFree,
  });
  expect(recoveredDraft.blocks.some((b) => b.taskId === first.taskId)).toBe(false);
  expect(recoveredDraft.blocks.some((b) => b.taskId === ordinaryTask.id)).toBe(true);
  const recoveredAccepted = await plans.acceptPlan(f.scope, {
    draftId: recoveredDraft.id,
    expectedBaseVersion: 0,
    clientKey: randomUUID(),
  });
  expect(recoveredAccepted).toMatchObject({ status: "accepted", version: 1 });
  expect(await plans.getToday(f.scope, "2026-10-16")).toMatchObject({
    acceptedVersion: 1,
    blocks: recoveredDraft.blocks,
  });

  // Also verify invalidated status follows the exact same exclusion and confirmation path.
  await f.sql`UPDATE opening_retest_activities SET status='invalidated' WHERE id=${first.retestId}`;
  const invalidatedTasks = await plans.listTasks(f.scope, { excludeInactiveRetests: true });
  expect(invalidatedTasks.some((t) => t.id === first.taskId)).toBe(false);
  const invalidatedPlanned = planDay(invalidatedTasks, fridayFree, {
    localDate: "2026-10-16",
    timeZone: "UTC",
    planningNow: fridayNow.toISOString(),
  });
  expect(invalidatedPlanned.blocks.some((b) => b.taskId === first.taskId)).toBe(false);
  const invalidatedDraft = await plans.proposePlan(f.scope, {
    date: "2026-10-16",
    tasks: invalidatedTasks,
    free: fridayFree,
    blocks: invalidatedPlanned.blocks,
    unscheduledTaskIds: invalidatedPlanned.unscheduledTaskIds,
    unscheduledReasons: invalidatedPlanned.unscheduled,
  });
  const invalidatedAccepted = await plans.acceptPlan(f.scope, {
    draftId: invalidatedDraft.id,
    expectedBaseVersion: 1,
    clientKey: randomUUID(),
  });
  expect(invalidatedAccepted).toMatchObject({ status: "accepted", version: 2 });
  expect((await plans.getToday(f.scope, "2026-10-16"))?.blocks.some((b) => b.taskId === first.taskId)).toBe(false);
});

it.each([
  ["thursday", "2026-10-15", "2026-10-15T19:15:00.000Z", "2026-10-15T19:40:00.000Z", "2026-10-15T19:00:00.000Z"],
  ["saturday", "2026-10-17", "2026-10-17T19:15:00.000Z", "2026-10-17T19:40:00.000Z", "2026-10-17T19:00:00.000Z"],
] as const)(
  "pins explicit %s retest reservation to its workspace local day and rejects forged Friday confirmation without altering either day",
  async (_label, reservedDay, slotStart, slotEnd, reservedNowIso) => {
    const x = await seedScheduledDelayedRetestAtMonday();
    const receipt = await x.retests.schedule(f.scope, x.courseId, x.request);
    await createOpeningPlanningSettingsRepository(f.sql).set(f.scope, {
      weekOneMonday: "2026-09-07",
      periodTimes: {},
      dailyWindow: { start: "19:00", end: "21:00" },
      lunch: { start: "12:00", end: "13:00" },
      dinner: { start: "18:00", end: "19:00" },
      sleep: { start: "23:00", end: "07:00" },
      timeZone: "UTC",
    });
    await f.sql`UPDATE opening_retest_activities SET scheduled_start_at=${slotStart} WHERE id=${receipt.retestId}`;

    // 1) On the reserved day, normal planning schedules and confirms cleanly (v1).
    const reservedPlans = createOpeningPlansRepository(f.sql, { now: () => new Date(reservedNowIso) });
    const reservedTasks = await reservedPlans.listTasks(f.scope, { excludeInactiveRetests: true });
    const reservedFree: TimeBlock[] = [{ start: slotStart, end: slotEnd, kind: "free" }];
    const reservedPlanned = planDay(reservedTasks, reservedFree, {
      localDate: reservedDay,
      timeZone: "UTC",
      planningNow: reservedNowIso,
    });
    expect(reservedPlanned.blocks).toEqual([
      expect.objectContaining({ taskId: receipt.taskId, start: slotStart, end: slotEnd }),
    ]);
    const reservedDraft = await reservedPlans.proposePlan(f.scope, {
      date: reservedDay,
      tasks: reservedTasks,
      free: reservedFree,
      blocks: reservedPlanned.blocks,
      unscheduledTaskIds: reservedPlanned.unscheduledTaskIds,
      unscheduledReasons: reservedPlanned.unscheduled,
    });
    expect(await reservedPlans.acceptPlan(f.scope, {
      draftId: reservedDraft.id,
      expectedBaseVersion: 0,
      clientKey: randomUUID(),
    })).toMatchObject({ status: "accepted", version: 1 });
    const reservedDayState = await reservedPlans.getToday(f.scope, reservedDay);
    expect(reservedDayState).toMatchObject({ acceptedVersion: 1, blocks: reservedPlanned.blocks });

    // 2) On Friday, planDay must NOT schedule the task reserved for another day.
    const friday = "2026-10-16";
    const fridayNow = new Date("2026-10-16T19:00:00.000Z");
    const fridayPlans = createOpeningPlansRepository(f.sql, { now: () => fridayNow });
    const fridayFree: TimeBlock[] = [{ start: "2026-10-16T19:15:00.000Z", end: "2026-10-16T19:40:00.000Z", kind: "free" }];
    const fridayPlanned = planDay(reservedTasks, fridayFree, {
      localDate: friday,
      timeZone: "UTC",
      planningNow: fridayNow.toISOString(),
    });
    expect(fridayPlanned.blocks).toEqual([]);
    expect(fridayPlanned.unscheduledTaskIds).toEqual([]);

    // 3) Forging a Friday draft containing that cross-day retest must fail acceptPlan with CONFLICT task_changed,
    // leaving BOTH the reserved day (v1, blocks intact) and Friday (still null) completely unchanged.
    const fridayStateBefore = await fridayPlans.getToday(f.scope, friday);
    expect(fridayStateBefore).toBeNull();
    const forgedFridayDraft = await fridayPlans.proposePlan(f.scope, {
      date: friday,
      tasks: reservedTasks,
      free: fridayFree,
      blocks: [{
        taskId: receipt.taskId,
        start: "2026-10-16T19:15:00.000Z",
        end: "2026-10-16T19:40:00.000Z",
        reason: "forged-cross-day",
      }],
      unscheduledTaskIds: [],
    });
    await expect(fridayPlans.acceptPlan(f.scope, {
      draftId: forgedFridayDraft.id,
      expectedBaseVersion: 0,
      clientKey: randomUUID(),
    })).rejects.toMatchObject({ code: "CONFLICT", reason: "task_changed" });

    expect(await fridayPlans.getToday(f.scope, friday)).toEqual(fridayStateBefore);
    expect(await reservedPlans.getToday(f.scope, reservedDay)).toEqual(reservedDayState);

    // 4) Forging a draft ON the reserved day itself whose block lies on a later day (2026-10-18)
    // must ALSO fail acceptPlan with CONFLICT task_changed without modifying either day.
    const forgedTargetDay = "2026-10-18";
    const forgedTargetStateBefore = await reservedPlans.getToday(f.scope, forgedTargetDay);
    expect(forgedTargetStateBefore).toBeNull();
    const forgedOutOfDayBlockDraft = await reservedPlans.proposePlan(f.scope, {
      date: reservedDay,
      tasks: reservedTasks,
      free: reservedFree,
      blocks: [{
        taskId: receipt.taskId,
        start: "2026-10-18T19:15:00.000Z",
        end: "2026-10-18T19:40:00.000Z",
        reason: "forged-block-outside-reserved-day",
      }],
      unscheduledTaskIds: [],
    });
    await expect(reservedPlans.acceptPlan(f.scope, {
      draftId: forgedOutOfDayBlockDraft.id,
      expectedBaseVersion: 1,
      clientKey: randomUUID(),
    })).rejects.toMatchObject({ code: "CONFLICT", reason: "task_changed" });

    expect(await reservedPlans.getToday(f.scope, reservedDay)).toEqual(reservedDayState);
    expect(await reservedPlans.getToday(f.scope, forgedTargetDay)).toEqual(forgedTargetStateBefore);
  },
);
