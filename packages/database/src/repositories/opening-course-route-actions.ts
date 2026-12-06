import { isDeepStrictEqual } from "node:util";
import { courseRouteActivityContextSchema, type CourseRouteActivityContext, type CourseRouteActionResult, type CourseRouteNext, type CourseRouteStart, type Scope } from "@aistudy/contracts";
import { courseRequirementProgress, selectCourseRouteStep, remainingCourseComprehensiveRequirements, resolveRuntimeScaffoldPolicy, toTeachingScaffoldPolicy } from "@aistudy/domain";
import { courseRouteDecisionInput,courseRouteTeachingStep } from "./opening-course-route-decision-input";
import { assertOpeningCourseRouteRetestCurrent,readOpeningCourseRouteRetest,readOpeningCourseRouteRetestOutcome,courseRouteDelayedProtocolSchema } from "./opening-course-route-retest-state";
import type { Sql,TransactionSql } from "postgres";
import { learningError,lockWorkspaceLearningHistory } from "./opening-learning-facts";
import { assertLearningGoalAction,readLearningGoal } from "./opening-learning-goals";
import { createOpeningTeachingActivityInTransaction,mapTeachingActivity } from "./opening-teaching-activities";
import { reserveOpeningLearningActivityBudget } from "./opening-learning-capacity";
import { readOpeningCourseRoute,readCourseRouteObservations,readCourseRouteSourceChunks } from "./opening-course-route-read";
import { readOpeningAiGradingStatusInTx } from "./opening-ai-grading-jobs";
import { captureOpeningCourseRouteDecision } from "./opening-course-route-decision";
import { readOpeningLearningDecisionByClientKey, recordOpeningLearningDecision } from "./opening-learning-decisions";
import { ReservedHistoryUnknown } from "./opening-course-reserved-selection";
import { assertCourseReservedStartPin, prepareCourseReservedStart, startCourseReservedQuestion, assertCourseReservedRecovery, type CourseReservedStart } from "./opening-course-route-reserved-start";

import { readConfirmedCourseSpanExerciseKeys } from "./opening-course-route-verification-policy";
import { createOpeningCourseSpanSessionInTx } from "./opening-span-session";
import { readOpeningSpanCourseBinding, hasOpeningSpanCourseBinding } from "./opening-span-course-binding";
import { lockSpanTutorAuthorization, readSpanTutorAuthorization } from "./opening-span-tutor-grant";
import { assertOwnedActivity } from "./opening-teaching-activities";
import { createOpeningSpanPrerequisiteInTx, readOpeningSpanPrerequisiteRepair, prerequisiteConflict } from "./opening-span-prerequisite-runtime";
import { createOpeningSpanSessionRepository } from "./opening-span-session";
import { stageResult } from "./opening-span-repair";
import { nextWorkspaceLearningHistoryRevision } from "./opening-learning-facts";
import { spanPrerequisiteReturnInputSchema, type SpanPrerequisiteReturnInput, type SpanPrerequisiteRepairPlan, type SpanRepairRequirementIdentity } from "@aistudy/contracts";

const href=(courseId:string,activityId?:string)=>activityId?`/opening/courses/${courseId}/study?activity=${activityId}`:`/opening/courses/${courseId}#course-learning-route`;
const messages={authorization_required:"导师工具尚未授权；未创建课程 span 活动或消耗预算。",binding_unavailable:"已确认 span 内容归属，但课程静态 span 执行桥尚不可用；未创建通用教学活动或消耗预算。",scope_unconfirmed:"先核对并确认本课程的完整要求范围；材料或题目缺口也保留在清单内。",source_unavailable:"要求引用的材料不可用或版本已变化，请核对材料后继续。",
  verification_unavailable:"本要求尚缺可用习题或判定标准；保留已有学习与答案，请补充验证材料。",evidence_unknown:"当前答案尚无可靠判定，请先核对评价；不会把缺少证据当作不会。",
  evidence_changed:"原活动的要求、材料或评价已变化，请读取当前课程路线再选择；已有活动和答案保留。",configuration:"教学内容生成尚未开启，未创建空白活动。",
  course_complete:"已完成当前确认范围的当前检查与逐项综合收尾；延迟验证单独记录。可回看课程记录，或明确安排延迟复测与维护。",
  retest_pending:"这项要求已有待进行的独立复测，请前往今日任务。",retest_waiting:"尚未到达本次复测的最早开始时间。原任务与学习位置保留。",retest_expired:"原延迟复测已过期，未降低能力记录或重新安排；可明确选择新的普通学习。",
  retest_cancelled:"原延迟复测已取消或失效，未重新开始；原答案保留，可明确选择新的普通学习。"};
function choice(courseId:string,reason:keyof typeof messages,ids:string[]=[]):CourseRouteActionResult{
  return {kind:"choice",reason,message:messages[reason],courseId,href:href(courseId),requirementIds:ids};
}
type Origin={row:Record<string,unknown>;context:CourseRouteActivityContext;input:CourseRouteNext};
type PrerequisiteReturn = { plan: SpanPrerequisiteRepairPlan; activityId: string; confirmationHead: string; outcome: "correct" | "incorrect"; assistance: string };
/** Shared strict reader: replay and completed-detour admission require the same receipt bytes. */
async function assertPrerequisiteReturnReceipt(tx: TransactionSql, scope: Scope, receipt: Record<string, unknown>,
  input: CourseRouteStart | CourseRouteNext, prerequisiteReturn: PrerequisiteReturn) {
  const decision = await readOpeningLearningDecisionByClientKey(tx, scope, `course-route-activity:${receipt.id}`);
  let captured: { request?: unknown; context?: unknown; returnBasis?: unknown; prerequisiteReturn?: unknown } | undefined;
  try { captured = decision ? JSON.parse(decision.intentVersion) : undefined; }
  catch { throw prerequisiteConflict("SPAN_PREREQUISITE_RECEIPT_MISMATCH"); }
  const expected = { activityId: prerequisiteReturn.activityId, observationId: prerequisiteReturn.confirmationHead,
    outcome: prerequisiteReturn.outcome, assistance: prerequisiteReturn.assistance };
  const context = (receipt.goal_json as { courseRoute?: CourseRouteActivityContext })?.courseRoute;
  if (!decision || decision.targetId !== String(receipt.id) || decision.selectedAction !== "return"
    || decision.policyVersion !== "course-route-1" || captured?.returnBasis !== "bounded_prerequisite_block"
    || !isDeepStrictEqual(captured.prerequisiteReturn, expected) || !isDeepStrictEqual(captured.request, input)
    || !isDeepStrictEqual(captured.context, context) || context?.action !== "return"
    || context.requirementId !== prerequisiteReturn.plan.returnToRequirementId
    || !decision.reasonCodes.includes("bounded_prerequisite_block_return")
    || decision.reasonCodes.includes("verified_prerequisite_return")
    || !decision.evidenceRefs.includes(`activity:${expected.activityId}`)
    || !decision.evidenceRefs.includes(`observation:${expected.observationId}`))
    throw prerequisiteConflict("SPAN_PREREQUISITE_RECEIPT_MISMATCH");
}

async function assertCompletedPrerequisiteReturn(tx: TransactionSql, scope: Scope, activityId: string, plan: SpanPrerequisiteRepairPlan) {
  const authorization = await readSpanTutorAuthorization(tx, scope, plan.courseBinding.courseId);
  if (!authorization.authorized || !authorization.grant) throw learningError("CONFLICT", "导师授权已停止，原位置保留。");
  await lockSpanTutorAuthorization(tx, scope, plan.courseBinding.courseId, authorization.grant.revision);
  await readOpeningSpanCourseBinding(tx, scope, activityId, { lockSources: true });
  const session = await createOpeningSpanSessionRepository(tx as unknown as Sql).get(scope, activityId);
  if (!session || session.status !== "completed" || session.moveId !== "self_study-reserved")
    throw prerequisiteConflict("SPAN_PREREQUISITE_EVIDENCE_CHANGED");
  const head = await stageResult(tx, scope, session, "confirmation", false);
  const operation = `span-prerequisite-return:${activityId}:${head.id}`;
  const [saved] = await tx`SELECT goal_json->'spanPrerequisiteReturn' AS returned FROM opening_teaching_activities
    WHERE id=${activityId} AND workspace_id=${scope.workspaceId} AND owner_user_id=${scope.ownerUserId}`;
  const returned = saved?.returned as { operation?: string; observationId?: string; targetActivityId?: string } | undefined;
  if (returned?.operation !== operation || returned.observationId !== head.id || !returned.targetActivityId)
    throw prerequisiteConflict("SPAN_PREREQUISITE_EVIDENCE_CHANGED");
  const request: CourseRouteStart = { goalId: plan.courseBinding.goalId, expectedGoalRevision: plan.courseBinding.goalRevision,
    requirementId: plan.returnToRequirementId, expectedRequirementRevision: plan.courseBinding.returnTarget!.revision,
    clientKey: operation, minutes: session.intent.timeBudgetMinutes };
  const [receipt] = await tx`SELECT * FROM opening_teaching_activities WHERE id::text=${returned.targetActivityId}
    AND workspace_id=${scope.workspaceId} AND owner_user_id=${scope.ownerUserId} AND course_id=${session.courseId}
    AND client_key=${`course-route-start:${session.courseId}:${operation}`}`;
  const context = courseRouteActivityContextSchema.safeParse((receipt?.goal_json as { courseRoute?: unknown })?.courseRoute);
  const target = plan.courseBinding.returnTarget!;
  if (!receipt || !context.success || context.data.goalId !== request.goalId || context.data.goalRevision !== request.expectedGoalRevision
    || context.data.requirementRevision !== target.revision || context.data.stableSkillId !== target.stableSkillId
    || context.data.requirementKey !== target.requirementKey)
    throw prerequisiteConflict("SPAN_PREREQUISITE_RECEIPT_MISMATCH");
  await assertPrerequisiteReturnReceipt(tx, scope, receipt, request, { plan, activityId,
    confirmationHead: head.id, outcome: head.serverEvaluation!.decision as "correct" | "incorrect", assistance: head.assistance });
}

function isBoundSelfCheckedPractice(
  observation: Awaited<ReturnType<typeof readCourseRouteObservations>>["projected"][number],
  requirement: { id: string; revision: number; stableSkillId: string; requirementKey: string },
  head: { verdictSource?: string; referenceCheck?: unknown } | undefined,
): boolean {
  return observation.requirementKey === requirement.requirementKey
    && observation.courseRequirement?.id === requirement.id
    && observation.courseRequirement.revision === requirement.revision
    && observation.courseRequirement.stableSkillId === requirement.stableSkillId
    && observation.courseRequirement.requirementKey === requirement.requirementKey
    && (head?.verdictSource === "self_report" || head?.verdictSource === "reference_checked")
    && Boolean(head.referenceCheck);
}

export function createOpeningCourseRouteActions(sql:Sql,options:{compilerEnabled:boolean;exactVerificationEnabled?:boolean}){
  async function act(tx:TransactionSql,scope:Scope,courseId:string,input:CourseRouteStart|CourseRouteNext,origin?:Origin,reservedStart?:CourseReservedStart,prerequisiteReturn?:PrerequisiteReturn):Promise<CourseRouteActionResult>{
    const returnPlan = prerequisiteReturn?.plan;
    const key=origin?`course-route-next:${origin.input.activityId}:${origin.input.observationId??"none"}`
      :"taskId" in input&&input.taskId?`course-route-task:${input.taskId.toLowerCase()}`:`course-route-start:${courseId}:${input.clientKey}`;
    const [receipt]=await tx`SELECT * FROM opening_teaching_activities WHERE workspace_id=${scope.workspaceId} AND owner_user_id=${scope.ownerUserId} AND client_key=${key}`;
    const snapshot=await readOpeningCourseRoute(tx,scope,courseId,undefined,options.exactVerificationEnabled);
    const start = "requirementId" in input ? input : undefined;
    if (start?.expectedRetestId || start?.protectPendingRetest) {
      const current = snapshot.requirements.find(row => row.requirement.id === start.requirementId);
      const delayed = current?.delayedCheck;
      if (start.expectedRetestId) {
        if (current?.status === "blocked" || current?.requirement.revision !== start.expectedRequirementRevision ||
          delayed?.status !== "pending" || delayed.retestId !== start.expectedRetestId ||
          delayed.taskId !== start.taskId) {
          return choice(courseId, "retest_cancelled", [start.requirementId]);
        }
        if (!delayed.notBeforeAt || Date.parse(delayed.notBeforeAt) > Date.now()) {
          return choice(courseId, "retest_waiting", [start.requirementId]);
        }
      } else if (delayed?.status === "pending") {
        return choice(courseId, "retest_pending", [start.requirementId]);
      }
    }
    if(receipt){
      if (start?.expectedRetestId) {
        const context = courseRouteActivityContextSchema.safeParse((receipt.goal_json as {courseRoute?: unknown})?.courseRoute);
        const [task] = await tx`SELECT status,version FROM opening_tasks WHERE id=${start.taskId ?? null}
          AND workspace_id=${scope.workspaceId} AND owner_user_id=${scope.ownerUserId}`;
        if (!context.success || context.data.retestId !== start.expectedRetestId ||
          context.data.goalRevision !== start.expectedGoalRevision || task?.status !== "pending" ||
          Number(task.version) !== start.expectedTaskVersion) {
          return choice(courseId, "retest_cancelled", [start.requirementId]);
        }
      }
      if (prerequisiteReturn) await assertPrerequisiteReturnReceipt(tx, scope, receipt, input, prerequisiteReturn);
      if (hasOpeningSpanCourseBinding(receipt.goal_json, receipt.create_intent)) {
        if (Object.hasOwn((receipt.goal_json ?? {}) as object, "spanPrerequisiteRepair")) {
          const plan = await readOpeningSpanPrerequisiteRepair(tx, scope, String(receipt.id));
          const original = (receipt.create_intent as { prerequisiteRequest?: { minutes?: number; key?: string } })?.prerequisiteRequest;
          if (!plan || original?.minutes !== input.minutes || original.key !== key || plan.courseBinding.goalId !== input.goalId
            || input.expectedGoalRevision !== plan.courseBinding.goalRevision
            || ("requirementId" in input ? input.requirementId !== plan.returnToRequirementId
              || input.expectedRequirementRevision !== plan.courseBinding.returnTarget!.revision
              : !origin || origin.context.requirementId !== plan.returnToRequirementId))
            throw prerequisiteConflict("SPAN_PREREQUISITE_RECEIPT_MISMATCH");
          const activity = await assertOwnedActivity(tx as unknown as Sql, scope, String(receipt.id));
          return { kind: "ready", activity, href: href(courseId, activity.id), resumed: true,
            requirementId: plan.courseBinding.requirement.id, action: "prerequisite" };
        }
        if (origin || "taskId" in input && input.taskId) return choice(courseId, "binding_unavailable");
        const session = await createOpeningCourseSpanSessionInTx(tx, scope, { ...input as CourseRouteStart, courseId });
        const authority = await readOpeningSpanCourseBinding(tx, scope, session.activityId);
        if (!authority) throw learningError("CONFLICT", "原课程 span 身份缺失。");
        const activity = await assertOwnedActivity(tx as unknown as Sql, scope, session.activityId);
        return { kind: "ready", activity, href: href(courseId, activity.id), resumed: true,
          requirementId: authority.binding.requirement.id, action: (receipt.goal_json as {courseRoute:CourseRouteActivityContext}).courseRoute.action };
      }
      await assertCourseReservedRecovery(sql,tx,scope,courseId,receipt,input,snapshot.requirements.map(row=>row.requirement));
      const context=courseRouteActivityContextSchema.parse((receipt.goal_json as {courseRoute:unknown}).courseRoute);
      if(context.goalId!==input.goalId)throw learningError("CONFLICT","原请求属于不同目标。");
      if((receipt.goal_json as {learningBudget?:{minutes?:number}}).learningBudget?.minutes!==input.minutes
        ||"requirementId" in input&&context.requirementId!==input.requirementId&&!context.returnTo)throw learningError("CONFLICT","同一次请求的要求或时长已变化，请恢复原请求。");
      const goal=await readLearningGoal(tx,scope,input.goalId);
      if(!goal||goal.revision!==context.goalRevision||!["active","maintenance","reduced"].includes(goal.lifecycle)||!goal.courseIds.includes(courseId))return choice(courseId,"evidence_changed",[context.requirementId]);
      const row=snapshot.requirements.find(row=>row.requirement.id===context.requirementId);
      if(!row?.sourcesAvailable||row.requirement.revision!==context.requirementRevision)return choice(courseId,"evidence_changed",[context.requirementId]);
      if(origin){
        const all=await readCourseRouteObservations(tx,scope,courseId);
        const head=all.raw.filter(row=>row.activityId===origin.input.activityId).sort((a,b)=>Date.parse(b.submittedAt??b.occurredAt)-Date.parse(a.submittedAt??a.occurredAt)||b.id.localeCompare(a.id))[0];
        if((head?.id??null)!==context.originObservationId)return choice(courseId,"evidence_changed",[context.requirementId]);
      }
      if(context.retestId){const retest=await readOpeningCourseRouteRetest(tx,scope,context.retestId);
        if(!retest||["cancelled","declined","invalidated","superseded"].includes(String(retest.status)))return choice(courseId,"retest_cancelled",[context.requirementId]);
        if(retest.status!=="completed"&&retest.deadline_at&&new Date(retest.deadline_at as Date).getTime()<Date.now())return choice(courseId,"retest_expired",[context.requirementId]);}
      const taskId=(receipt.create_intent as {taskId?:string}|undefined)?.taskId;
      if(taskId){const [task]=await tx`SELECT status FROM opening_tasks WHERE id=${taskId} AND workspace_id=${scope.workspaceId} AND owner_user_id=${scope.ownerUserId}`;
        if(!task||task.status==="skipped")return choice(courseId,context.retestId?"retest_cancelled":"evidence_changed",[context.requirementId]);}
      return {kind:"ready",activity:mapTeachingActivity(receipt),href:href(courseId,String(receipt.id)),resumed:true,requirementId:context.requirementId,action:context.action};
    }
    if (origin) {
      const currentGoal = await readLearningGoal(tx, scope, input.goalId);
      if (!currentGoal || currentGoal.revision !== origin.context.goalRevision || currentGoal.revision !== input.expectedGoalRevision
        || (currentGoal.lifecycle !== undefined && !["active", "maintenance", "reduced"].includes(currentGoal.lifecycle))
        || !currentGoal.courseIds.includes(courseId)) {
        return choice(courseId, "evidence_changed", [origin.context.requirementId]);
      }
    }
    const goal=await assertLearningGoalAction(tx,scope,input.goalId,input.expectedGoalRevision);
    if(!goal.courseIds.includes(courseId))throw learningError("VALIDATION","目标不属于本课程。");
    if(snapshot.scopeState!=="confirmed")return choice(courseId,"scope_unconfirmed");
    let progress=snapshot.requirements.filter(row=>row.requirement.goalIds.length===0||row.requirement.goalIds.includes(goal.id));
    let requestedId="requirementId" in input?input.requirementId:origin!.context.requirementId;
    const current=progress.find(row=>row.requirement.id===requestedId);
    if(!current)throw learningError("CONFLICT","要求已移出当前目标范围，请重新读取课程路线。");
    if("requirementId" in input&&current.requirement.revision!==input.expectedRequirementRevision)throw learningError("CONFLICT","课程要求已更新，请重新读取。");
    // Only an explicit start of P itself may enter R1. No next/task/retest or recursive T -> P admission.
    if (readConfirmedCourseSpanExerciseKeys(current.requirement.requirementKey, current.requirement.verification)) {
      if (origin || !("requirementId" in input) || input.taskId) return choice(courseId, "binding_unavailable", [current.requirement.id]);
      if (!options.exactVerificationEnabled) return choice(courseId, "configuration", [current.requirement.id]);
      if (!current.sourcesAvailable) return choice(courseId, "source_unavailable", [current.requirement.id]);
      const authorization = await readSpanTutorAuthorization(tx, scope, courseId);
      if (!authorization.authorized) return choice(courseId, "authorization_required", [current.requirement.id]);
      const session = await createOpeningCourseSpanSessionInTx(tx, scope, { ...input, courseId });
      const activity = await assertOwnedActivity(tx as unknown as Sql, scope, session.activityId);
      const [created] = await tx`SELECT goal_json FROM opening_teaching_activities WHERE id=${activity.id} AND workspace_id=${scope.workspaceId}`;
      const route = courseRouteActivityContextSchema.parse((created!.goal_json as {courseRoute:unknown}).courseRoute);
      return { kind: "ready", activity, href: href(courseId, activity.id), resumed: false, requirementId: current.requirement.id, action: route.action };
    }
    let notWeakPrerequisites: SpanRepairRequirementIdentity[] = [];
    if (!returnPlan && !origin?.context.retestId && !origin?.context.coveredRequirementIds && origin?.context.action !== "comprehensive"
      && progress.some(row => current.requirement.prerequisiteIds.includes(row.requirement.id)
      && readConfirmedCourseSpanExerciseKeys(row.requirement.requirementKey, row.requirement.verification)) && !("taskId" in input && input.taskId)) {
      if (!options.exactVerificationEnabled) return choice(courseId, "configuration", [current.requirement.id]);
      if (origin) {
        if (origin.context.goalRevision !== goal.revision || origin.context.requirementRevision !== current.requirement.revision
          || Number(origin.row.path_version) !== origin.input.expectedPathVersion) return choice(courseId, "evidence_changed", [current.requirement.id]);
        const all = await readCourseRouteObservations(tx, scope, courseId);
        const head = all.raw.filter(row => row.activityId === origin.input.activityId)
          .sort((a,b) => Date.parse(b.submittedAt ?? b.occurredAt)-Date.parse(a.submittedAt ?? a.occurredAt) || b.id.localeCompare(a.id))[0];
        if (!head || head.id !== origin.input.observationId) return choice(courseId, "evidence_changed", [current.requirement.id]);
        const currentObs = all.projected.find(row => row.id === head.id && row.usableForCurrentVersion === "yes");
        if (!currentObs) return choice(courseId, "evidence_unknown", [current.requirement.id]);
        if (currentObs.verifiedCorrect === "unknown" && !isBoundSelfCheckedPractice(currentObs, current.requirement, head)) {
          const grading = await readOpeningAiGradingStatusInTx(tx, scope, currentObs.id);
          if (grading.status === "queued" || grading.status === "grading") return choice(courseId, "evidence_unknown", [current.requirement.id]);
        }
      }
      const repair = await createOpeningSpanPrerequisiteInTx(tx, scope, { courseId, target: current.requirement,
        goalId: goal.id, goalRevision: goal.revision, minutes: input.minutes, key });
      if (repair.kind === "created") {
        if (origin) {
          const ended = await tx`UPDATE opening_teaching_activities SET status='completed',path_version=path_version+1,updated_at=now()
            WHERE id=${origin.input.activityId} AND workspace_id=${scope.workspaceId} AND owner_user_id=${scope.ownerUserId}
              AND path_version=${origin.input.expectedPathVersion} RETURNING id`;
          if (!ended.length) throw learningError("CONFLICT", "原活动位置已变化，未创建补讲。");
        }
        const activity = await assertOwnedActivity(tx as unknown as Sql, scope, repair.activityId);
        return { kind: "ready", activity, href: href(courseId, activity.id), resumed: false, requirementId: repair.requirementId, action: "prerequisite" };
      }
      if (repair.kind === "completed") await assertCompletedPrerequisiteReturn(tx, scope, repair.activityId, repair.plan);
      if (repair.kind !== "not_weak" && repair.kind !== "completed") {
        const unavailable = choice(courseId, repair.reason === "authorization_required" ? "authorization_required" : "evidence_unknown", [current.requirement.id]);
        if (unavailable.kind === "choice" && repair.reason === "needs_clarification") unavailable.message =
          "当前直接先修的证据、最早一步或已确认内容供给不足以执行一块补讲，请核对；未创建活动或消耗预算，未借用范围外题目。";
        return unavailable;
      }
      notWeakPrerequisites = repair.prerequisites;
    }
    let boundRetestId:string|undefined;
    if("requirementId" in input&&input.taskId){
      const [task]=await tx`SELECT * FROM opening_tasks WHERE id=${input.taskId} AND workspace_id=${scope.workspaceId} AND owner_user_id=${scope.ownerUserId}`;
      if(!task||task.status!=="pending"||Number(task.version)!==input.expectedTaskVersion||task.course_id!==courseId||task.requirement_key!==current.requirement.requirementKey)
        throw learningError("CONFLICT","维护抽查任务已变化或不属于此目标与课程要求，请重新读取。");
      const [retest]=await tx`SELECT id,learning_protocol,status,deadline_at,not_before_at FROM opening_retest_activities WHERE task_id=${input.taskId} AND workspace_id=${scope.workspaceId} AND owner_user_id=${scope.ownerUserId}`;
      if(input.expectedRetestId && input.expectedRetestId !== retest?.id)
        return choice(courseId,"retest_cancelled",[current.requirement.id]);
      if(retest){const protocol=courseRouteDelayedProtocolSchema.safeParse(retest.learning_protocol);
        if(!protocol.success||protocol.data.goalId!==goal.id||protocol.data.requirementId!==current.requirement.id)throw learningError("CONFLICT","复测任务不属于本目标与要求。");
        if(["cancelled","declined","invalidated","superseded","completed"].includes(String(retest.status)))return choice(courseId,"retest_cancelled",[current.requirement.id]);
        if(retest.deadline_at&&new Date(retest.deadline_at as Date).getTime()<Date.now())return choice(courseId,"retest_expired",[current.requirement.id]);
        if(retest.not_before_at&&new Date(retest.not_before_at as Date).getTime()>Date.now())return choice(courseId,"retest_waiting",[current.requirement.id]);
        boundRetestId=String(retest.id);await assertOpeningCourseRouteRetestCurrent(tx,scope,boundRetestId,courseId,current.requirement.id);
      }else if(typeof task.client_key!=="string"||!task.client_key.endsWith(`:maintenance:${goal.id}:${current.requirement.id}`))throw learningError("CONFLICT","任务缺少可信目标与要求绑定。");
    }
    let returnAfterUnknown=false;
    let selfCheckedPractice=false;
    let currentObservation:Awaited<ReturnType<typeof readCourseRouteObservations>>["projected"][number]|undefined;
    let comprehensiveIds=origin?.context.coveredRequirementIds;
    let comprehensiveRunKey=origin?.context.comprehensiveRunKey;
    if(origin){
      if(origin.context.requirementRevision!==current.requirement.revision||origin.context.goalRevision!==goal.revision)return choice(courseId,"evidence_changed",[requestedId]);
      const all=await readCourseRouteObservations(tx,scope,courseId);
      const head=all.raw.filter(row=>row.activityId===origin.input.activityId).sort((a,b)=>Date.parse(b.submittedAt??b.occurredAt)-Date.parse(a.submittedAt??a.occurredAt)||b.id.localeCompare(a.id))[0];
      if((head?.id??null)!==origin.input.observationId)throw learningError("CONFLICT","原答案的有效评价已更新，请重新读取。");
      const closure=(origin.row.goal_json as {courseRouteClosure?:{observationId:string;goalId:string}}).courseRouteClosure;
      if(closure?.observationId===origin.input.observationId&&closure.goalId===goal.id)return choice(courseId,"course_complete");
      if(Number(origin.row.path_version)!==origin.input.expectedPathVersion)throw learningError("CONFLICT","原学习位置已更新，请重新读取。");
      currentObservation=all.projected.find(row=>row.id===head?.id&&row.usableForCurrentVersion==="yes");
      if(origin.context.retestId){
        const outcome=await readOpeningCourseRouteRetestOutcome(tx,scope,origin.context.retestId,currentObservation??null);
        if(outcome==="cancelled")return choice(courseId,"retest_cancelled",[requestedId]);
        if(outcome==="expired")return choice(courseId,"retest_expired",[requestedId]);
        if(outcome==="insufficient_evidence")return choice(courseId,"evidence_unknown",[requestedId]);
        if(outcome==="assisted"&&currentObservation)currentObservation={...currentObservation,assistance:"hinted",independentAttempt:"no"};
      }
      if(!currentObservation)return choice(courseId,"evidence_unknown",[requestedId]);
      if(currentObservation.verifiedCorrect==="unknown"){
        if(origin.context.retestId||comprehensiveIds||origin.context.action==="comprehensive")return choice(courseId,"evidence_unknown",[requestedId]);
        // Only a self-check bound to the current requirement & revision can progress practice without changing projected evidence.
        selfCheckedPractice = isBoundSelfCheckedPractice(currentObservation, current.requirement, head);
        if(!selfCheckedPractice){
          const grading=await readOpeningAiGradingStatusInTx(tx,scope,currentObservation.id);
          if(grading.status==="queued"||grading.status==="grading")return choice(courseId,"evidence_unknown",[requestedId]);
        }
        returnAfterUnknown=Boolean(origin.context.returnTo);
      }
      // Origin feedback wins over later observations from another activity.
      const focused=all.projected.filter(row=>row.requirementKey!==current.requirement.requirementKey||row.id===head!.id||Date.parse(row.attemptedAt)<Date.parse(currentObservation!.attemptedAt))
        .map(row=>row.id===head!.id?currentObservation!:row);
      const recalculated=courseRequirementProgress(progress.map(row=>row.requirement),focused,new Map(snapshot.materials.filter(row=>row.available).map(row=>[row.sourceId,row.sourceVersion])),await readCourseRouteSourceChunks(tx,scope,courseId));
      progress=recalculated;
      if(origin.context.returnTo&&(returnAfterUnknown||recalculated.find(row=>row.requirement.id===requestedId)?.status==="verified")){
        if(!progress.some(row=>row.requirement.id===origin.context.returnTo))return choice(courseId,"evidence_changed",[origin.context.requirementId]);
        requestedId=origin.context.returnTo;
      }
      else if(recalculated.find(row=>row.requirement.id===requestedId)?.status==="verified")requestedId="";
      if(comprehensiveIds&&comprehensiveRunKey){
        const mandatory=progress.filter(row=>row.requirement.mandatory).map(row=>row.requirement.id);
        if(mandatory.length!==comprehensiveIds.length||mandatory.some(id=>!comprehensiveIds!.includes(id)))return choice(courseId,"evidence_changed",mandatory);
        const remaining=remainingCourseComprehensiveRequirements(progress,all.projected,comprehensiveRunKey);
        if(!remaining.length){
          await tx`UPDATE opening_teaching_activities SET status='completed',path_version=path_version+1,updated_at=now(),
            goal_json=goal_json||${tx.json({courseRouteClosure:{observationId:origin.input.observationId,goalId:goal.id,comprehensiveRunKey}})}
            WHERE id=${origin.input.activityId} AND workspace_id=${scope.workspaceId}`;
          return choice(courseId,"course_complete");
        }
        requestedId=remaining.includes(origin.context.requirementId)?origin.context.requirementId:remaining[0]!;
      }
    }
    // Exclude only this transaction's exact trusted not-weak/completed-block identities from an
    // explicit target's detour, not from ordinary course progression after T ends.
    // Keep actual progress/help facts intact for teaching policy and receipt capture.
    const routeProgress = requestedId ? progress.filter(row => !notWeakPrerequisites.some(identity =>
      identity.id === row.requirement.id && identity.revision === row.requirement.revision
      && identity.stableSkillId === row.requirement.stableSkillId && identity.requirementKey === row.requirement.requirementKey)) : progress;
    let step=returnPlan ? { requirementId: requestedId, action: "diagnose" as const, focusObservationId: null }
      : selectCourseRouteStep(returnAfterUnknown ? routeProgress.filter(row=>row.requirement.id===requestedId):routeProgress,requestedId||undefined);
    const initialStep=step;
    if(boundRetestId)step={requirementId:current.requirement.id,action:"transfer_check",focusObservationId:null};
    if(!step){
      const first=progress.find(row=>row.requirement.mandatory)??progress[0];
      if(!first)return choice(courseId,"scope_unconfirmed");
      step={requirementId:first.requirement.id,action:"comprehensive",focusObservationId:null};
      comprehensiveIds=progress.filter(row=>row.requirement.mandatory).map(row=>row.requirement.id);
      comprehensiveRunKey=key;
    }
    if(comprehensiveIds)step={requirementId:requestedId||step.requirementId,action:"comprehensive",focusObservationId:currentObservation?.verifiedCorrect==="no"?currentObservation.id:null};
    const selectedStep=step;
    const selected=progress.find(row=>row.requirement.id===selectedStep.requirementId)!;
    if(boundRetestId&&selected.requirement.requirementKey==="arithmetic"&&selected.requirement.verification.kind==="exact"&&!reservedStart)
      throw learningError("CONFLICT","保留复测缺少原始用途快照，请重新开始当前任务。");
    if(!selected.sourcesAvailable)return choice(courseId,"source_unavailable",[selected.requirement.id]);
    if (readConfirmedCourseSpanExerciseKeys(selected.requirement.requirementKey, selected.requirement.verification))
      return choice(courseId, "binding_unavailable", [selected.requirement.id]);
    const all=await readCourseRouteObservations(tx,scope,courseId);
    const decisionInput=courseRouteDecisionInput(selected.requirement,all.projected.map(row=>currentObservation&&row.id===currentObservation.id?currentObservation:row),{dueRetest:Boolean(boundRetestId),origin:currentObservation});
    if(selfCheckedPractice&&selected.requirement.id===origin?.context.requirementId&&!["prerequisite","comprehensive"].includes(step.action)){
      decisionInput.learningPhase="consolidate";
      decisionInput.phaseSource="automatic";
    }
    const observations=decisionInput.observations;
    // Shared policy result, or the recorded route-level assisted-correction override.
    const {decision}=courseRouteTeachingStep(decisionInput);
    // Keep route navigation/coverage actions, but use the shared policy for teaching.
    if(!["prerequisite","comprehensive"].includes(step.action))step={...step,action:decision.activityKind,focusObservationId:decision.focusObservationId};
    if(["transfer_check","comprehensive"].includes(step.action)&&selected.requirement.verification.status!=="ready")return choice(courseId,"verification_unavailable",[selected.requirement.id]);
    if(!options.compilerEnabled)return choice(courseId,"configuration",[selected.requirement.id]);
    const action=returnPlan || origin?.context.returnTo===selected.requirement.id?"return":step.action;
    // B returns have a semantic key per B activity + actual confirmation head. Only
    // that key's validated receipt above may resume them, never another B's T/action.
    const existing=prerequisiteReturn ? [] : await tx`SELECT * FROM opening_teaching_activities WHERE workspace_id=${scope.workspaceId} AND owner_user_id=${scope.ownerUserId} AND course_id=${courseId}
      AND status IN ('active','paused') AND goal_json->'courseRoute'->>'goalId'=${goal.id} AND goal_json->'courseRoute'->>'requirementId'=${selected.requirement.id}
      AND goal_json->'courseRoute'->>'requirementRevision'=${String(selected.requirement.revision)} AND goal_json->'courseRoute'->>'goalRevision'=${String(goal.revision)}
      AND goal_json->'courseRoute'->>'action'=${action} AND goal_json->'courseRoute'->>'originActivityId' IS NOT DISTINCT FROM ${origin?.input.activityId??null}
      AND goal_json->'courseRoute'->>'originObservationId' IS NOT DISTINCT FROM ${origin?.input.observationId??null}
      AND goal_json->'courseRoute'->>'comprehensiveRunKey' IS NOT DISTINCT FROM ${comprehensiveRunKey??null}
      AND goal_json->'courseRoute'->>'retestId' IS NOT DISTINCT FROM ${boundRetestId??null}
      AND lower(create_intent->>'taskId') IS NOT DISTINCT FROM ${"taskId" in input?input.taskId?.toLowerCase()??null:null}
      AND (${origin?.input.activityId??null}::uuid IS NULL OR id<>${origin?.input.activityId??null}::uuid)
      ORDER BY updated_at DESC,id DESC LIMIT 1`;
    if(existing[0]){
      await assertCourseReservedRecovery(sql,tx,scope,courseId,existing[0],input,snapshot.requirements.map(row=>row.requirement));
      const context=courseRouteActivityContextSchema.parse((existing[0].goal_json as {courseRoute:unknown}).courseRoute);
      return {kind:"ready",activity:mapTeachingActivity(existing[0]),href:href(courseId,String(existing[0].id)),resumed:true,requirementId:context.requirementId,action:context.action};}
    // A comprehensive run issues a real check per requirement, never one item for the whole course.
    const covering=[selected];
    const sourceIds=[...new Set(covering.flatMap(row=>row.requirement.sourceRefs.map(ref=>ref.sourceId)))];
    if(sourceIds.length>32||covering.some(row=>!row.sourcesAvailable))return choice(courseId,"source_unavailable",covering.map(row=>row.requirement.id));
    const context:CourseRouteActivityContext={goalId:goal.id,goalRevision:goal.revision,requirementId:selected.requirement.id,requirementRevision:selected.requirement.revision,
      stableSkillId:selected.requirement.stableSkillId,requirementKey:selected.requirement.requirementKey,action,
      ...(step.returnTo?{returnTo:step.returnTo}:origin?.context.returnTo&&selected.requirement.id!==origin.context.returnTo?{returnTo:origin.context.returnTo}:{}),
      ...(origin?{originActivityId:origin.input.activityId,originObservationId:origin.input.observationId}:{}),...(comprehensiveIds?{coveredRequirementIds:comprehensiveIds,comprehensiveRunKey}:{}),...(boundRetestId?{retestId:boundRetestId}:{})};
    const summary=step.action==="comprehensive"?`综合检查当前要求（全范围共${comprehensiveIds!.length}项，逐项检查）：${selected.requirement.title}；${selected.requirement.verification.rubric??"按本要求已确认标准判定"}`
      :`${action==="prerequisite"?"先补前置要求，检查后返回原要求：":action==="return"?"返回原要求：":"课程要求："}${selected.requirement.title}；本次${input.minutes}分钟；验证方式${selected.requirement.verification.kind}。${selected.requirement.verification.rubric??""}`;
    const receiptInput=await captureOpeningCourseRouteDecision(tx,scope,{courseId,goal,request:input,entry:origin?"next":"start",requestedId,progress,
      excluded:snapshot.requirements.filter(row=>!progress.some(candidate=>candidate.requirement.id===row.requirement.id)),initialStep,context,decisionInput,
      ...(prerequisiteReturn ? { returnBasis: "bounded_prerequisite_block" as const,
        prerequisiteReturn: { activityId: prerequisiteReturn.activityId, observationId: prerequisiteReturn.confirmationHead,
          outcome: prerequisiteReturn.outcome, assistance: prerequisiteReturn.assistance } }
        : action==="return"&&returnAfterUnknown?{returnBasis:"uncalibrated" as const}:{})});
    const focusedPart=all.projected.find(row=>row.id===decision.focusObservationId
      &&row.requirementKey===selected.requirement.requirementKey&&row.courseRequirement?.id===selected.requirement.id
      &&row.courseRequirement.revision===selected.requirement.revision&&row.courseRequirement.stableSkillId===selected.requirement.stableSkillId
      &&row.verifiedCorrect==="no"&&row.usableForCurrentVersion==="yes")?.examPartFocus;
    const scaffoldPolicy=toTeachingScaffoldPolicy(resolveRuntimeScaffoldPolicy({
      conceptKey:selected.requirement.requirementKey,
      observations,
      decisionReasonCode:decision.reasonCode,
    }));
    const createActivity = (writer: TransactionSql, mode: "ordinary" | "private" | "practice") => createOpeningTeachingActivityInTransaction(writer,scope,{clientKey:key,intentKind:"goal",intentSummary:summary.slice(0,2000),courseId,sourceIds,
      createIntent:{kind:"course_route",goalId:goal.id,requirementId:selected.requirement.id,...("taskId" in input&&input.taskId?{source:"task",taskId:input.taskId}:{}),
        ...(origin?{originActivityId:origin.input.activityId,observationId:origin.input.observationId}:{clientKey:input.clientKey})},
      goalJson:{courseRoute:context,...(reservedStart?{reservedStart}:{}),...(mode==="practice"?{reservedPracticeOnly:true}:{}),learnerFocus:{skillLabel:selected.requirement.title,requirementKey:selected.requirement.requirementKey,
        activityKind:decision.activityKind,reasonCode:decision.reasonCode,
        focusObservationId:decision.focusObservationId,...(focusedPart?{examPartFocus:focusedPart}:{}),...(scaffoldPolicy?{scaffoldPolicy}:{}),recentAssistance:observations.slice(0,3).map(row=>row.assistance),strategyVersion:"course-route-1"}}},{enqueueCompile:mode!=="private"});
    let activity;
    if (reservedStart) {
      if (!boundRetestId || action !== "transfer_check") throw learningError("CONFLICT","保留复测必须绑定当前延迟复测任务。");
      await assertCourseReservedStartPin(sql, tx, scope, reservedStart, selected.requirement);
      try {
        activity = await tx.savepoint(async nested => {
          const created = await createActivity(nested, "private");
          await startCourseReservedQuestion(sql, nested, scope, selected.requirement, created.id, reservedStart);
          const [issued] = await nested`SELECT * FROM opening_teaching_activities WHERE id=${created.id} AND workspace_id=${scope.workspaceId} AND owner_user_id=${scope.ownerUserId}`;
          return mapTeachingActivity(issued!);
        });
      } catch (error) {
        if (!(error instanceof ReservedHistoryUnknown)) throw error;
        activity = await createActivity(tx, "practice");
      }
    } else activity = await createActivity(tx, "ordinary");
    await reserveOpeningLearningActivityBudget(tx,scope,{activityId:activity.id,minutes:input.minutes,goalId:goal.id,expectedGoalRevision:goal.revision});
    if(origin)await tx`UPDATE opening_teaching_activities SET status='completed',path_version=path_version+1,updated_at=now() WHERE id=${origin.input.activityId} AND workspace_id=${scope.workspaceId}`;
    await recordOpeningLearningDecision(tx,scope,{...receiptInput,targetId:activity.id},`course-route-activity:${activity.id}`);
    return {kind:"ready",activity,href:href(courseId,activity.id),resumed:false,requirementId:selected.requirement.id,action};
  }
  return {
    /** Server-only explicit return: derive target from the validated saved plan, never caller flags. */
    async returnFromPrerequisiteInTx(tx: TransactionSql, scope: Scope, raw: SpanPrerequisiteReturnInput) {
      const input = spanPrerequisiteReturnInputSchema.parse(raw);
      await lockWorkspaceLearningHistory(tx, scope);
      const plan = await readOpeningSpanPrerequisiteRepair(tx, scope, input.activityId);
      if (!plan || plan.qualification.status !== "verified_weak") throw prerequisiteConflict("SPAN_PREREQUISITE_PLAN_UNSUPPORTED");
      const authorization = await readSpanTutorAuthorization(tx, scope, plan.courseBinding.courseId);
      if (!authorization.authorized || !authorization.grant) throw learningError("CONFLICT", "导师授权已停止，原位置保留。");
      await lockSpanTutorAuthorization(tx, scope, plan.courseBinding.courseId, authorization.grant.revision);
      await readOpeningSpanCourseBinding(tx, scope, input.activityId, { lockSources: true });
      const session = await createOpeningSpanSessionRepository(tx as unknown as Sql).get(scope, input.activityId);
      if (!session || session.moveId !== "self_study-reserved" || !["active", "completed"].includes(session.status))
        throw prerequisiteConflict("SPAN_PREREQUISITE_EVIDENCE_CHANGED");
      const head = await stageResult(tx, scope, session, "confirmation", false);
      if (head.id !== input.observationId) throw prerequisiteConflict("SPAN_PREREQUISITE_EVIDENCE_CHANGED");
      const operation = `span-prerequisite-return:${input.activityId}:${head.id}`;
      const [savedReturn] = await tx`SELECT goal_json->'spanPrerequisiteReturn' AS returned FROM opening_teaching_activities
        WHERE id=${input.activityId} AND workspace_id=${scope.workspaceId} AND owner_user_id=${scope.ownerUserId}`;
      const returned = savedReturn?.returned as { operation?: string; observationId?: string; targetActivityId?: string } | undefined;
      if (session.status === "completed" && (returned?.operation !== operation || returned.observationId !== head.id))
        throw prerequisiteConflict("SPAN_PREREQUISITE_EVIDENCE_CHANGED");
      const request: CourseRouteStart = { goalId: plan.courseBinding.goalId, expectedGoalRevision: plan.courseBinding.goalRevision,
        requirementId: plan.returnToRequirementId, expectedRequirementRevision: plan.courseBinding.returnTarget!.revision,
        clientKey: operation, minutes: session.intent.timeBudgetMinutes };
      if (session.revision !== input.expectedRevision && !(session.status === "completed" && session.revision === input.expectedRevision + 1))
        throw learningError("CONFLICT", "原学习位置已变化，请重新读取。");
      const result = await act(tx, scope, session.courseId, request, undefined, undefined, { plan, activityId: session.activityId,
        confirmationHead: head.id, outcome: head.serverEvaluation!.decision as "correct" | "incorrect", assistance: head.assistance });
      if (result.kind !== "ready") return result;
      if (session.status === "completed" && returned?.targetActivityId !== result.activity.id)
        throw prerequisiteConflict("SPAN_PREREQUISITE_RECEIPT_MISMATCH");
      if (session.status !== "completed") {
        const ended = await tx`UPDATE opening_teaching_activities SET status='completed',path_version=path_version+1,updated_at=now(),
            goal_json=goal_json || ${tx.json({ spanPrerequisiteReturn: { operation, observationId: head.id, targetActivityId: result.activity.id } })}::jsonb
          WHERE id=${input.activityId} AND workspace_id=${scope.workspaceId} AND owner_user_id=${scope.ownerUserId}
            AND path_version=${input.expectedRevision} AND status='active' RETURNING id`;
        if (!ended.length) throw learningError("CONFLICT", "原学习位置已变化，返回未生效。");
        await nextWorkspaceLearningHistoryRevision(tx, scope);
      }
      return result;
    }, async start(scope:Scope,courseId:string,input:CourseRouteStart){
    const reservedStart=await prepareCourseReservedStart(sql,scope,courseId,input);
    return sql.begin(async tx=>{await lockWorkspaceLearningHistory(tx,scope);return act(tx,scope,courseId,input,undefined,reservedStart);});},
    async next(scope:Scope,courseId:string,input:CourseRouteNext){return sql.begin(async tx=>{
      await lockWorkspaceLearningHistory(tx,scope);
      const [row]=await tx`SELECT * FROM opening_teaching_activities WHERE id=${input.activityId} AND workspace_id=${scope.workspaceId} AND owner_user_id=${scope.ownerUserId} AND course_id=${courseId}`;
      if(!row)throw learningError("NOT_FOUND","本课程的原活动不存在。");
      const context=courseRouteActivityContextSchema.parse((row.goal_json as {courseRoute?:unknown}).courseRoute);
      if(context.goalId!==input.goalId)throw learningError("CONFLICT","活动不属于所选目标。");
      return act(tx,scope,courseId,input,{row,context,input});
    });}};
}
