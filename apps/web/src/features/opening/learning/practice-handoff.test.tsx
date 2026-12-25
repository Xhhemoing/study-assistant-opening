// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { beforeEach, afterEach, expect, it, vi } from "vitest";
import type { CourseRouteSnapshot, LearningGoalList, LearningAttempt } from "@aistudy/contracts";
import type { CourseRouteClient } from "../courses/course-route-client";
import type { LearningGoalClient } from "../courses/learning-goal-client";
import { MaterialPracticeHandoff, chooseMaterialPracticeTarget, boundAttemptPracticeHref } from "./practice-handoff";

const courseId="11111111-1111-4111-8111-111111111111", sourceId="22222222-2222-4222-8222-222222222222",
 goalId="33333333-3333-4333-8333-333333333333", requirementId="44444444-4444-4444-8444-444444444444",
 activityId="55555555-5555-4555-8555-555555555555", conversationId="66666666-6666-4666-8666-666666666666";
const anchor={courseId,sourceId,sourceVersion:2,page:1};
const at="2026-01-01T00:00:00.000Z";
const goals:LearningGoalList={selectedGoalIds:{[courseId]:goalId},legacyConflicts:[],goals:[{id:goalId,courseIds:[courseId],revision:3,lifecycle:"active",
 workspaceId:courseId,title:"期末",kind:"final-exam",targetDate:null,examDate:null,weeklyMinutes:120,priority:1,learningMode:"understand",successCriteria:"独立作答",
 maintenanceIntervalDays:null,milestones:[],createdAt:at,updatedAt:at}]};
const requirement={id:requirementId,courseId,revision:4,lifecycle:"active",approvedAt:"2026-01-01T00:00:00.000Z",goalIds:[goalId],
 sourceRefs:[{sourceId,sourceVersion:2,page:1}],verification:{kind:"exact",status:"ready",exerciseKeys:["catalog-item"],missingReasons:[]}};
const snapshot={courseId,scopeState:"confirmed",materials:[{sourceId,sourceVersion:2,available:true}],
 requirements:[{requirement,status:"assisted",sourcesAvailable:true,missingReasons:[],reservedSupply:{status:"missing",available:0,reason:"私有延迟复测生成题型未支持"}}]} as unknown as CourseRouteSnapshot;
let host: HTMLDivElement, root: Root;
beforeEach(() => {vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT",true);sessionStorage.clear();host=document.createElement("div");document.body.append(host);root=createRoot(host);});
afterEach(async()=>{await act(async()=>root.unmount());host.remove();vi.unstubAllGlobals();});
function altered(values:Record<string,unknown>) {return {...snapshot,requirements:[{...snapshot.requirements[0],requirement:{...snapshot.requirements[0]!.requirement,...values}}]} as CourseRouteSnapshot;}
it("requires the confirmed exact current material/page and selected goal, not a title or a near match",()=>{
 expect(chooseMaterialPracticeTarget(snapshot,goals,anchor,"key-1234")).toMatchObject({kind:"start",input:{goalId,expectedGoalRevision:3,requirementId,expectedRequirementRevision:4}});
 for (const item of [
  altered({sourceRefs:[{sourceId,sourceVersion:1,page:1}]}),
  altered({sourceRefs:[{sourceId,sourceVersion:2,page:2}]}),
  altered({goalIds:["77777777-7777-4777-8777-777777777777"]}),
  altered({verification:{kind:"unavailable",status:"missing",exerciseKeys:[]}}),
  {...snapshot,scopeState:"unconfirmed"},
  {...snapshot,requirements:[...snapshot.requirements,...snapshot.requirements]},
 ]) expect(chooseMaterialPracticeTarget(item as CourseRouteSnapshot,goals,anchor,"key-1234").kind).toBe("waiting");
});
it("does not guess a page, goal or material revision when user did not pin them",()=>{
 expect(chooseMaterialPracticeTarget(snapshot,goals,{...anchor,page:undefined},"key-1234").kind).toBe("waiting");
 expect(chooseMaterialPracticeTarget(snapshot,{...goals,selectedGoalIds:{}},anchor,"key-1234").kind).toBe("waiting");
 expect(chooseMaterialPracticeTarget(snapshot,goals,{...anchor,sourceVersion:1},"key-1234").kind).toBe("waiting");
});
function clients(value=snapshot){return {route:{read:vi.fn(async()=>value),start:vi.fn(async()=>({kind:"ready",activity:{id:activityId,courseId},requirementId,action:"reduced_help_practice",href:`/opening/courses/${courseId}/study?activity=${activityId}`}))} as unknown as CourseRouteClient,
 goal:{list:vi.fn(async()=>goals)} as unknown as LearningGoalClient};}
async function render(value=snapshot) {
 const c=clients(value);
 await act(async()=>root.render(<MaterialPracticeHandoff anchor={anchor} originalConversationId={conversationId} routeClient={c.route} goalClient={c.goal}/>));
 return c;
}
it("clicks once into the real route and carries the original conversation; no simulated correct answer",async()=>{
 const c=await render();expect(c.route.start).not.toHaveBeenCalled();
 await act(async()=>host.querySelector("button")!.click());
 expect(c.route.read).toHaveBeenCalledWith(courseId);
 expect(c.route.start).toHaveBeenCalledTimes(1);
 expect(c.route.start).toHaveBeenCalledWith(courseId,expect.objectContaining({requirementId,expectedRequirementRevision:4,goalId}));
 expect(host.querySelector("a")?.getAttribute("href")).toBe(`/opening/courses/${courseId}/study?activity=${activityId}&conversation=${conversationId}`);
 expect(host.textContent).not.toMatch(/已掌握|已独立答对/);
});
it("missing matching exercise keeps an explicit outstanding check, with no start or grade request",async()=>{
 const c=await render(altered({verification:{kind:"unavailable",status:"missing",exerciseKeys:[]}}));
 await act(async()=>host.querySelector("button")!.click());
 expect(c.route.start).not.toHaveBeenCalled();expect(host.textContent).toContain("待验证");
 expect(host.textContent).not.toMatch(/已掌握|已独立答对/);
});

it("retries an uncertain start using the sealed prior input after restoring the component",async()=>{
 const c=clients();
 vi.mocked(c.route.start).mockRejectedValueOnce(new Error("network timeout"));
 await act(async()=>root.render(<MaterialPracticeHandoff anchor={anchor} originalConversationId={conversationId} routeClient={c.route} goalClient={c.goal}/>));
 await act(async()=>host.querySelector("button")!.click());
 const sent=vi.mocked(c.route.start).mock.calls[0]![1];
 await act(async()=>root.render(null));
 await act(async()=>root.render(<MaterialPracticeHandoff anchor={anchor} originalConversationId={conversationId} routeClient={c.route} goalClient={c.goal}/>));
 await act(async()=>host.querySelector("button")!.click());
 expect(vi.mocked(c.route.start).mock.calls[1]![1]).toEqual(sent);
 expect(c.route.read).toHaveBeenCalledTimes(1);
 expect(host.querySelector("a")).toBeTruthy();
});
it("requires the same verified attempt, requirement revision and original activity before returning to independent practice",()=>{
 const observationId="77777777-7777-4777-8777-777777777777", stableSkillId="88888888-8888-4888-8888-888888888888";
 const attempt:LearningAttempt={id:activityId,workspaceId:courseId,sessionId:activityId,courseId,observationId,skillLabel:"线性组合",requirementKey:"span:linear-combination:v1",
 problemId:activityId,itemVersionId:activityId,sourceIds:[sourceId],sourceVersions:{[sourceId]:2},startedAt:at,submittedAt:at,historyRevision:1,
 courseRequirement:{id:requirementId,revision:4,stableSkillId,requirementKey:"span:linear-combination:v1"}};
 const route={...snapshot,observationId,currentActivity:{id:activityId},currentRoute:{requirementId,requirementRevision:4,stableSkillId,requirementKey:"span:linear-combination:v1"}} as unknown as CourseRouteSnapshot;
 expect(boundAttemptPracticeHref(route,attempt,activityId,conversationId)).toContain(`activity=${activityId}&conversation=${conversationId}`);
 expect(boundAttemptPracticeHref({...route,observationId:null},attempt,activityId)).toBeNull();
 expect(boundAttemptPracticeHref({...route,currentRoute:{...route.currentRoute!,requirementRevision:5}},attempt,activityId)).toBeNull();
 expect(boundAttemptPracticeHref({...route,materials:[]},attempt,activityId)).toBeNull();
 expect(boundAttemptPracticeHref(route,{...attempt,courseRequirement:undefined},activityId)).toBeNull();
});
