// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { AssetGraphNode, AssetGraphPage } from "@aistudy/contracts";
import { AssetGraphRequestError } from "./asset-graph-client";
import { FreeMapReview, chooseFreeMapReviewCandidate } from "./free-map-review";
const COURSE = "course/10000000-0000-4000-8000-000000000001" as const;
const REQ = "requirement/30000000-0000-4000-8000-000000000001" as const;
const requirement = (status: "needs_correction" | "assisted" | "blocked" | "verified" | null, learnerState: "retest" | "hinted" | null = null): AssetGraphNode => ({id:REQ, kind:"requirement", label:"真实要求", summary:{requirementStatus:status, learnerState}});
const page = (nodes: AssetGraphNode[] = []): AssetGraphPage => ({asOf:"2026-11-19T00:00:00.000Z",nodes,edges:[],page:{nextCursor:null},completeness:"complete",warnings:[],detail:null});
let host:HTMLDivElement; let root:Root;
beforeEach(() => {vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT",true);host=document.createElement("div");document.body.append(host);root=createRoot(host);});
afterEach(async () => {await act(async () => root.unmount());host.remove();vi.unstubAllGlobals();});
async function click(label:string) {const button=[...host.querySelectorAll("button")].find(button=>button.textContent===label);if(!button)throw new Error(label);await act(async()=>button.click());}
it("ranks only loaded real requirements and keeps blocked and unknown out of a readiness claim", () => {
  expect(chooseFreeMapReviewCandidate([requirement("blocked","retest")])).toBeNull();
  expect(chooseFreeMapReviewCandidate([requirement(null)])).toBeNull();
  expect(chooseFreeMapReviewCandidate([requirement("assisted")])?.reason).toContain("受助");
  expect(chooseFreeMapReviewCandidate([requirement("verified","retest")])?.reason).toContain("复测");
  expect(chooseFreeMapReviewCandidate([requirement("needs_correction")])?.reason).toContain("纠错");
});
it("discovers a real course requirement without relying on course neighbors and selects it",async()=>{
  const roots=vi.fn<Parameters<typeof FreeMapReview>[0]["client"]["roots"]>(async()=>page([requirement("needs_correction")]));const onChoose=vi.fn();
  await act(async()=>root.render(createElement(FreeMapReview,{client:{roots},courseId:COURSE,lens:"all",visible:true,disabled:false,refreshToken:0,privacySequence:0,onChoose})));
  expect(roots.mock.calls[0]?.[0]).toMatchObject({context:{kind:"course",id:COURSE},kinds:["requirement"],include:["summary"],limit:40});
  expect(host.textContent).toContain("仅当前已加载");expect(host.textContent).toContain("纠错");
  await click("在图中定位这项要求");expect(onChoose).toHaveBeenCalledWith(REQ);
  await click("本轮已在纸上复习");expect(host.textContent).toContain("仅表示接触");
  await click("撤销本轮纸上复习");expect(host.textContent).toContain("本轮已在纸上复习");
});
it("rereads server state after returning but preserves session contact until privacy changes",async()=>{
  let current=page([requirement("assisted")]);const roots=vi.fn<Parameters<typeof FreeMapReview>[0]["client"]["roots"]>(async()=>current);
  const props={client:{roots},courseId:COURSE,lens:"all" as const,visible:true,disabled:false,refreshToken:0,privacySequence:0,onChoose:vi.fn()};
  await act(async()=>root.render(createElement(FreeMapReview,props)));await click("本轮已在纸上复习");
  current=page([requirement("verified","retest")]);
  await act(async()=>root.render(createElement(FreeMapReview,{...props,refreshToken:1})));
  expect(host.textContent).toContain("复测");expect(host.textContent).toContain("撤销本轮纸上复习");
  await act(async()=>root.render(createElement(FreeMapReview,{...props,refreshToken:1,privacySequence:1})));
  expect(host.textContent).not.toContain("撤销本轮纸上复习");
});
it("shows an empty loaded page honestly and clears a rejected read before retrying",async()=>{
  let rejected=false;const roots=vi.fn<Parameters<typeof FreeMapReview>[0]["client"]["roots"]>(async()=>{if(rejected)throw new AssetGraphRequestError("FORBIDDEN","无法查看此范围",403);return page();});
  const props={client:{roots},courseId:COURSE,lens:"all" as const,visible:true,disabled:false,refreshToken:0,privacySequence:0,onChoose:vi.fn()};
  await act(async()=>root.render(createElement(FreeMapReview,props)));expect(host.textContent).toContain("当前已加载范围内没有");
  rejected=true;await act(async()=>root.render(createElement(FreeMapReview,{...props,refreshToken:1})));
  expect(host.textContent).toContain("无法查看此范围");expect(host.textContent).not.toContain("真实要求");
  rejected=false;await click("重试读取复习要求");expect(roots).toHaveBeenCalledTimes(3);
});

it("lets a manually selected requirement carry a reversible contact mark even when another requirement is recommended",async()=>{
  const roots=vi.fn<Parameters<typeof FreeMapReview>[0]["client"]["roots"]>(async()=>page([requirement("needs_correction")]));
  const selected:AssetGraphNode={id:"requirement/30000000-0000-4000-8000-000000000002",kind:"requirement",label:"用户自选要求",summary:{learnerState:"independent",requirementStatus:"verified"}};
  await act(async()=>root.render(createElement(FreeMapReview,{client:{roots},courseId:COURSE,lens:"all",visible:true,disabled:false,refreshToken:0,privacySequence:0,onChoose:vi.fn(),selectedRequirement:selected})));
  expect(host.textContent).toContain("本轮纸上复习：用户自选要求");await click("本轮已在纸上复习");expect(host.textContent).toContain("撤销本轮纸上复习");expect(host.textContent).toContain("纠错");
});
it("drops stale course pagination instead of merging an invalid older page",async()=>{
  const roots=vi.fn<Parameters<typeof FreeMapReview>[0]["client"]["roots"]>(async query=>{if(query.cursor)throw new AssetGraphRequestError("CURSOR_STALE","分页已过期",409);return {...page([requirement("assisted")]),page:{nextCursor:"old-page"}};});
  await act(async()=>root.render(createElement(FreeMapReview,{client:{roots},courseId:COURSE,lens:"all",visible:true,disabled:false,refreshToken:0,privacySequence:0,onChoose:vi.fn()})));
  await click("加载更多复习要求");expect(host.textContent).not.toContain("真实要求");expect(host.textContent).toContain("关联范围已经变化");
  await click("重试读取复习要求");expect(host.textContent).toContain("真实要求");expect(roots.mock.calls.at(-1)?.[0].cursor).toBeUndefined();
});
