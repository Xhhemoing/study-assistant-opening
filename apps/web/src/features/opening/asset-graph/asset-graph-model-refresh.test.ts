import { expect, it } from "vitest";
import type { AssetGraphPage } from "@aistudy/contracts";
import { AssetGraphRequestError, createAssetGraphClient, type AssetGraphTransport } from "./asset-graph-client";
import { createAssetGraphStore } from "./asset-graph-model";
const REQ="requirement/30000000-0000-4000-8000-000000000001" as const;
const SOURCE="source/40000000-0000-4000-8000-000000000001" as const;
const page=(patch:Partial<AssetGraphPage>={}):AssetGraphPage=>({asOf:"2026-11-19T00:00:00.000Z",nodes:[],edges:[],page:{nextCursor:null},completeness:"complete",warnings:[],detail:null,...patch});
const requirement={id:REQ,kind:"requirement" as const,label:"真实要求"};
it("atomically replaces refreshed centers and removes their deleted source without resetting layout generation",async()=>{
  let removed=false;
  const transport:AssetGraphTransport=async query=>query.op==="detail"?page({nodes:[requirement],detail:{id:REQ,learnerState:removed?"retest":"hinted",requirementStatus:"assisted",notes:[],actions:[]}}):page({nodes:removed?[requirement]:[requirement,{id:SOURCE,kind:"source",label:"已移除资料"}],edges:removed?[]:[{id:"source-edge",from:REQ,to:SOURCE,relation:"usesSource",basis:"recorded"}]});
  const store=createAssetGraphStore(createAssetGraphClient(transport));await store.expandNode(REQ,"both");await store.loadDetail(REQ);const generation=store.getState().requestGeneration;
  removed=true;await store.refreshVisible();
  expect(store.getState().nodesById[SOURCE]).toBeUndefined();expect(store.getState().edgesById).toEqual({});expect(store.getState().detail?.learnerState).toBe("retest");expect(store.getState().selectedNodeId).toBe(REQ);expect(store.getState().requestGeneration).toBe(generation);
});
it("refreshes a selected requirement's neighbors even when previously only detail was loaded",async()=>{
  const operations:string[]=[];
  const store=createAssetGraphStore(createAssetGraphClient(async query=>{operations.push(query.op);return page({nodes:[requirement],detail:query.op==="detail"?{id:REQ,learnerState:null,requirementStatus:null,notes:[],actions:[]}:null});}));
  await store.loadDetail(REQ);operations.length=0;await store.refreshVisible();expect(operations).toEqual(["neighbors","detail"]);
});
it.each(["FORBIDDEN","NOT_FOUND","CURSOR_STALE"] as const)("clears all old data after %s during refresh",async code=>{
  let rejected=false;const store=createAssetGraphStore(createAssetGraphClient(async()=>{if(rejected)throw new AssetGraphRequestError(code,"不可读取",403);return page({nodes:[requirement],detail:{id:REQ,learnerState:null,requirementStatus:null,notes:[],actions:[]}});}));
  await store.loadDetail(REQ);rejected=true;await store.refreshVisible();expect(store.getState().nodesById).toEqual({});expect(store.getState().detail).toBeNull();
});
it("does not commit a refresh completed after privacy invalidation",async()=>{
  let release:((value:AssetGraphPage)=>void)|undefined;let holding=false;
  const store=createAssetGraphStore(createAssetGraphClient(async()=>holding?new Promise(resolve=>{release=resolve;}):page({nodes:[requirement],detail:{id:REQ,learnerState:null,requirementStatus:null,notes:[],actions:[]}})));
  await store.loadDetail(REQ);holding=true;const refresh=store.refreshVisible();holding=false;await store.invalidateByPrivacy();release?.(page({nodes:[{id:SOURCE,kind:"source",label:"旧私有资料"}]}));await refresh;expect(store.getState().nodesById[SOURCE]).toBeUndefined();
});
