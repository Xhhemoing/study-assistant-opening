"use client";
import { useEffect, useRef, useState } from "react";
import { courseRouteStartSchema, type CourseRouteSnapshot, type CourseRouteStart, type LearningGoalList, type LearningAttempt } from "@aistudy/contracts";
import { safeRandomUUID } from "../../../lib/client-crypto";
import { userFacingMessage } from "../../../lib/user-facing-error";
import { conversationObjectHref } from "../assistant/conversation-links";
import { createCourseRouteClient, CourseRouteRequestError, type CourseRouteClient } from "../courses/course-route-client";
import { createLearningGoalClient, type LearningGoalClient } from "../courses/learning-goal-client";
import { ui } from "../design/ui";
import { TransitionLink } from "../v3/motion/view-transition";

export type MaterialPracticeAnchor = { courseId:string; sourceId:string; sourceVersion:number; page?:number; chunkId?:string };
type Target = {kind:"start";input:CourseRouteStart}|{kind:"waiting";message:string};
const waiting = (message:string):Target => ({kind:"waiting",message:`待验证：${message} 本次不计入独立作答记录。`});

/** Only a confirmed, current course requirement can authorize a material handoff.
 * A title, generated tutor text, or student's "懂了" never identifies a verified exercise. */
export function chooseMaterialPracticeTarget(snapshot:CourseRouteSnapshot, goals:LearningGoalList, anchor:MaterialPracticeAnchor, clientKey:string):Target {
  if(snapshot.courseId!==anchor.courseId || snapshot.scopeState!=="confirmed") return waiting("先确认课程要求。");
  if(!snapshot.materials.some(row=>row.available&&row.sourceId===anchor.sourceId&&row.sourceVersion===anchor.sourceVersion))
    return waiting("当前材料的版本还没有确认。");
  const goal=goals.goals.find(row=>row.id===goals.selectedGoalIds[anchor.courseId]&&row.courseIds.includes(anchor.courseId)&&["active","reduced","maintenance"].includes(row.lifecycle));
  if(!goal) return waiting("先确认本次学习目标。");
  const matched=snapshot.requirements.filter(({requirement:r})=>r.courseId===anchor.courseId&&r.lifecycle==="active"&&r.approvedAt
    &&(!r.goalIds.length||r.goalIds.includes(goal.id))&&r.sourceRefs.some(ref=>ref.sourceId===anchor.sourceId&&ref.sourceVersion===anchor.sourceVersion
      &&(ref.page===undefined||ref.page===anchor.page)&&(ref.chunkId===undefined||ref.chunkId===anchor.chunkId)));
  if(matched.length!==1) return waiting("还没有唯一对应当前材料位置的课程要求。");
  const row=matched[0]!,r=row.requirement;
  // reservedSupply describes a separate arithmetic delayed-retest inventory; the current route owns immediate question selection.
  if(!row.sourcesAvailable||row.status==="blocked"||r.verification.status!=="ready"||r.verification.kind!=="exact"||!r.verification.exerciseKeys.length
    ||row.delayedCheck?.status==="pending")
    return waiting("暂时没有确认可用的相关题目，或已有独立复测安排；原来的学习要求仍保留。");
  return {kind:"start",input:{goalId:goal.id,expectedGoalRevision:goal.revision,requirementId:r.id,expectedRequirementRevision:r.revision,
    clientKey,minutes:20,protectPendingRetest:true}};
}

type Props={anchor:MaterialPracticeAnchor;originalConversationId?:string|null; disabled?:boolean;routeClient?:CourseRouteClient;goalClient?:LearningGoalClient};
export function MaterialPracticeHandoff({anchor,originalConversationId,disabled,routeClient,goalClient}:Props){
  const busy=useRef(false), pending=useRef<CourseRouteStart|null>(null);
  const [state,setState]=useState<{busy?:boolean;message?:string;href?:string}>({});
  const key=`material-practice:${originalConversationId??"none"}:${anchor.courseId}:${anchor.sourceId}:${anchor.sourceVersion}:${anchor.page??"all"}:${anchor.chunkId??"whole"}`;
  const alive=useRef(true);
  useEffect(()=>{alive.current=true;return()=>{alive.current=false;};},[]);
  const display=(value:typeof state)=>{if(alive.current)setState(value);};
  async function open(){
    if(busy.current||disabled||state.href)return;
    busy.current=true;display({busy:true});
    const route=routeClient??createCourseRouteClient(),goal=goalClient??createLearningGoalClient();
    try{
      if(!pending.current){
        try { const saved=courseRouteStartSchema.safeParse(JSON.parse(sessionStorage.getItem(key)??"null")); if(saved.success)pending.current=saved.data; } catch { /* No automatic retry of invalid storage. */ }
      }
      if(!pending.current){
        const [snapshot,goals]=await Promise.all([route.read(anchor.courseId),goal.list(anchor.courseId)]);
        const target=chooseMaterialPracticeTarget(snapshot,goals,anchor,`practice-handoff:${safeRandomUUID()}`);
        if(target.kind==="waiting"){ display({message:target.message});return; }
        if(!alive.current)return;
        pending.current=target.input;
        try {sessionStorage.setItem(key,JSON.stringify(target.input));}catch { /* In-memory request still retryable. */ }
      }
      const input=pending.current;
      const result=await route.start(anchor.courseId,input);
      pending.current=null;
      try {sessionStorage.removeItem(key);}catch { /* Receipt already confirmed. */ }
      if(result.kind==="choice"){
        display({message:`待验证：${result.message}`});
        return;
      }
      display({message:result.requirementId===input.requirementId
        ?"已找到对应学习活动，进入后由系统发题和核对作答。"
        :"需先完成对应的前置学习活动；原要求仍待验证。",
        href:conversationObjectHref(result.href,originalConversationId)});
    }catch(reason){
      if(reason instanceof CourseRouteRequestError&&reason.status>=400&&reason.status<500&&reason.status!==408){pending.current=null;try {sessionStorage.removeItem(key);}catch { /* Explicit rejection. */ }}
      display({message:`待验证：${userFacingMessage(reason,"安排结果尚未确认，请再核对这一次。")}`});
    }finally{busy.current=false;}
  }
  return <div className="space-y-1" key={key}>
    {!state.href?<button type="button" className={ui.secondary} disabled={disabled||state.busy} onClick={()=>void open()}>{state.busy?"正在核对…":pending.current?"重新确认这次练习":"回课程闭卷练一道相关题"}</button>
      :<TransitionLink className={ui.secondary} href={state.href}>打开学习活动</TransitionLink>}
    {state.message?<p role="status" className="text-xs leading-5 text-text-2">{state.message}</p>:null}
  </div>;
}


/** Continue an already-issued, current course activity, never create an unbound chat question. */
export function boundAttemptPracticeHref(snapshot:CourseRouteSnapshot,attempt:LearningAttempt,activityId:string,conversationId?:string|null):string|null{
  const route=snapshot.currentRoute,binding=attempt.courseRequirement,requirement=snapshot.requirements.find(row=>row.requirement.id===binding?.id);
  if(snapshot.courseId!==attempt.courseId||snapshot.scopeState!=="confirmed"||snapshot.currentActivity?.id!==activityId
    ||snapshot.observationId===null||snapshot.observationId!==attempt.observationId||!route||!binding
    ||route.requirementId!==binding.id||route.requirementRevision!==binding.revision
    ||route.stableSkillId!==binding.stableSkillId||route.requirementKey!==binding.requirementKey
    ||!requirement?.sourcesAvailable||requirement.requirement.revision!==binding.revision
    ||!requirement.requirement.sourceRefs.some(ref=>attempt.sourceVersions[ref.sourceId]===ref.sourceVersion
       &&snapshot.materials.some(material=>material.available&&material.sourceId===ref.sourceId&&material.sourceVersion===ref.sourceVersion)))
    return null;
  return conversationObjectHref(`/opening/courses/${attempt.courseId}/study?activity=${activityId}`,conversationId);
}
export function BoundAttemptPracticeHandoff({attempt,activityId,originalConversationId,disabled,routeClient}:{
 attempt:LearningAttempt;activityId?:string|null;originalConversationId?:string|null;disabled?:boolean;routeClient?:CourseRouteClient;
}){
 const [state,setState]=useState<{busy?:boolean;href?:string;message?:string}>({});
 const busy=useRef(false);
 async function check(){
   if(disabled||busy.current||state.href)return;
   busy.current=true;setState({busy:true});
   try{
     const route=routeClient??createCourseRouteClient();
     const href=activityId?boundAttemptPracticeHref(await route.read(attempt.courseId,activityId),attempt,activityId,originalConversationId):null;
     setState(href?{href,message:"回到当前学习活动，由系统安排下一道有效练习。"}:{message:"待验证：暂未找到与当前作答绑定的有效练习，原作答记录不变。"});
   }catch{setState({message:"待验证：当前作答对应的学习活动暂不可核实，原作答记录不变。"});}
   finally{busy.current=false;}
 }
 return <div className="space-y-1">
   {state.href?<TransitionLink className={ui.secondary} href={state.href}>返回相关练习</TransitionLink>:<button className={ui.secondary} type="button" disabled={disabled||state.busy} onClick={()=>void check()}>{state.busy?"正在核对…":"试一道独立变式"}</button>}
   {state.message?<p role="status" className="text-xs leading-5 text-text-2">{state.message}</p>:null}
 </div>;
}

