// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { AssetGraphNode, AssetGraphPage } from "@aistudy/contracts";
import { notifyOpeningPrivacyChange } from "../client/privacy-change";
import { AssetGraphRequestError, type AssetGraphTransport } from "./asset-graph-client";
import { FreeMapEntry } from "./free-map-entry";
vi.mock("./free-map-canvas",()=>({FreeMapCanvas:(props:{nodes:readonly AssetGraphNode[];locateRequest?:{id:string;sequence:number};layoutKey:string;onSelect:(id:string)=>void})=>createElement("div",{"data-canvas":"","data-locate":JSON.stringify(props.locateRequest),"data-layout":props.layoutKey},props.nodes.map(node=>createElement("button",{key:node.id,onClick:()=>props.onSelect(node.id)},`选择${node.label}`)))}));
const COURSE="course/10000000-0000-4000-8000-000000000001" as const;
const GOAL="goal/20000000-0000-4000-8000-000000000001" as const;
const REQ="requirement/30000000-0000-4000-8000-000000000001" as const;
const course:AssetGraphNode={id:COURSE,kind:"course",label:"真实课程"};
const goal:AssetGraphNode={id:GOAL,kind:"goal",label:"真实目标"};
const requirement:AssetGraphNode={id:REQ,kind:"requirement",label:"真实要求",summary:{learnerState:"hinted",requirementStatus:"assisted"}};
const page=(patch:Partial<AssetGraphPage>={}):AssetGraphPage=>({asOf:"2026-11-19T00:00:00.000Z",nodes:[],edges:[],page:{nextCursor:null},completeness:"complete",warnings:[],detail:null,...patch});
let host:HTMLDivElement;let root:Root;
beforeEach(()=>{vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT",true);host=document.createElement("div");document.body.append(host);root=createRoot(host);});
afterEach(async()=>{await act(async()=>root.unmount());host.remove();vi.unstubAllGlobals();});
async function render(transport:AssetGraphTransport){await act(async()=>root.render(createElement(FreeMapEntry,{transport,initialContext:{kind:"course",id:COURSE}})));}
async function click(label:string){const button=[...host.querySelectorAll("button")].find(button=>button.textContent===label);if(!button)throw new Error(label);await act(async()=>button.click());}
it("hydrates the recommended real requirement, locates it, hands off with fifteen minutes, and rereads on return",async()=>{
  let returned=false;
  const transport=vi.fn<AssetGraphTransport>(async query=>{
    if(query.op==="roots")return page({nodes:query.kinds?[{...requirement,summary:returned?{learnerState:"retest",requirementStatus:"verified"}:requirement.summary}]:[course]});
    if(query.op==="neighbors")return page({nodes:[course,goal],edges:[{id:"course-goal",from:COURSE,to:GOAL,relation:"servesGoal",basis:"recorded"}]});
    if(query.focus===REQ)return page({nodes:[requirement],detail:{id:REQ,learnerState:returned?"retest":"hinted",requirementStatus:returned?"verified":"assisted",notes:[returned?"返回后的真实记录":"当前真实记录"],actions:[{kind:"startCourseRequirement",label:"继续学习这项要求",courseId:COURSE.slice(7),goalId:GOAL.slice(5),requirementId:REQ.slice(12),expectedGoalRevision:1,expectedRequirementRevision:1}]}});
    return page({nodes:[course],detail:{id:COURSE,learnerState:null,requirementStatus:null,notes:[],actions:[]}});
  });
  await render(transport);
  expect(host.querySelector("[data-canvas]")?.textContent).not.toContain("真实要求");
  await click("在图中定位这项要求");
  expect(transport.mock.calls.at(-1)?.[0]).toMatchObject({op:"detail",focus:REQ});
  expect(host.querySelector("[data-canvas]")?.getAttribute("data-locate")).toBe(JSON.stringify({id:REQ,sequence:1}));
  await click("选择真实要求");
  expect(host.querySelector("[data-canvas]")?.getAttribute("data-locate")).toBe(JSON.stringify({id:REQ,sequence:1}));
  const layout = host.querySelector("[data-canvas]")?.getAttribute("data-layout");
  await click("本轮已在纸上复习");
  const link=[...host.querySelectorAll("a")].find(a=>a.textContent?.includes("继续学习这项要求"))!;
  expect(link.target).toBe("_blank");expect(link.rel).toContain("noopener");expect(new URL(link.href).searchParams.get("minutes")).toBe("15");
  await act(async()=>link.dispatchEvent(new MouseEvent("click",{bubbles:true,cancelable:true})));
  returned=true;const before=transport.mock.calls.length;
  await act(async()=>window.dispatchEvent(new Event("focus")));
  expect(transport.mock.calls.slice(before).map(([query])=>query.op)).toEqual(expect.arrayContaining(["roots","neighbors","detail"]));
  expect(host.querySelector("[data-canvas]")?.getAttribute("data-layout")).toBe(layout);
  expect(host.textContent).toContain("返回后的真实记录");expect(host.textContent).toContain("需要再次独立检验");expect(host.textContent).toContain("撤销本轮纸上复习");
});
it("clears contact and old private content on privacy invalidation without turning denial into readiness",async()=>{
  let denied=false;
  const transport=vi.fn<AssetGraphTransport>(async query=>{if(denied)throw new AssetGraphRequestError("FORBIDDEN","无法查看此范围",403);return page({nodes:query.op==="roots"?[requirement]:[course],detail:query.op==="detail"?{id:COURSE,learnerState:null,requirementStatus:null,notes:[],actions:[]}:null});});
  await render(transport);await click("本轮已在纸上复习");
  denied=true;await act(async()=>notifyOpeningPrivacyChange());
  expect(host.textContent).not.toContain("真实要求");expect(host.textContent).not.toContain("撤销本轮纸上复习");expect(host.querySelector("[data-canvas]")).toBeNull();expect(host.textContent).toContain("无法查看此范围");
});
it.each(["WORKSPACE_FORBIDDEN", "UNAUTHENTICATED"] as const)("drops old map data when the review pager reports %s", async code => {
  let denied = false;
  const transport: AssetGraphTransport = async query => {
    if (denied) throw new AssetGraphRequestError(code, "无法查看此范围", code === "UNAUTHENTICATED" ? 401 : 403);
    if (query.op === "roots") return page({ nodes: [requirement], page: { nextCursor: "next" } });
    return page({ nodes: [course], detail: query.op === "detail" ? { id: COURSE, learnerState: null, requirementStatus: null, notes: [], actions: [] } : null });
  };
  await render(transport);
  await click("本轮已在纸上复习");
  denied = true;
  await click("加载更多复习要求");
  expect(host.querySelector("[data-canvas]")).toBeNull();
  expect(host.querySelector('[aria-label="本次考前复习"]')).toBeNull();
  expect(host.textContent).not.toContain("真实要求");
  expect(host.textContent).toContain("无法查看此范围");
});
