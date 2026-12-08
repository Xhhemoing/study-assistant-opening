// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { assetGraphPageSchema, type AssetGraphEdge, type AssetGraphNode, type AssetGraphPage } from "@aistudy/contracts";
import type { AssetGraphTransport } from "./asset-graph-client";
import { FreeMapEntry } from "./free-map-entry";

// Keep Entry, Review, store, gestures and SVG real: replacing Canvas masks remounts on return.
const COURSE = "course/10000000-0000-4000-8000-000000000001" as const;
const GOAL = "goal/20000000-0000-4000-8000-000000000001" as const;
const REQ = "requirement/30000000-0000-4000-8000-000000000001" as const;
const OBS = "observation/40000000-0000-4000-8000-000000000001" as const;
const course: AssetGraphNode = { id: COURSE, kind: "course", label: "数项级数课程" };
const goal: AssetGraphNode = { id: GOAL, kind: "goal", label: "独立判断级数敛散" };
const courseGoal: AssetGraphEdge = { id: "course-goal", from: COURSE, to: GOAL, relation: "servesGoal", basis: "recorded" };
const goalRequirement: AssetGraphEdge = { id: "goal-requirement", from: GOAL, to: REQ, relation: "scopes", basis: "recorded" };
const newEvidence: AssetGraphEdge = { id: "new-independent-observation", from: REQ, to: OBS, relation: "hasObservation", basis: "recorded" };
const page = (patch: Partial<AssetGraphPage>): AssetGraphPage => assetGraphPageSchema.parse({
  asOf: "2026-11-19T00:00:00.000Z", nodes: [], edges: [],
  page: { nextCursor: null }, completeness: "complete", warnings: [], detail: null, ...patch,
});

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.spyOn(SVGElement.prototype, "getBoundingClientRect").mockReturnValue({ width: 900, height: 560, left: 0, top: 0 } as DOMRect);
  host = document.createElement("div"); document.body.append(host); root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount()); host.remove(); vi.restoreAllMocks(); vi.unstubAllGlobals();
});
async function click(label: string) {
  const button = [...host.querySelectorAll("button")].find(item => item.textContent === label);
  expect(button, `Missing button: ${label}`).toBeDefined();
  await act(async () => button!.click());
}
function item(id: string) { return host.querySelector<SVGGElement>(`[data-free-map-node="${id}"]`); }
function assertSelectedRequirement() {
  expect(item(REQ)?.getAttribute("aria-pressed")).toBe("true");
  expect(host.querySelector('[aria-label="节点详情"] h2')?.textContent).toBe("比较判别法");
}

it("keeps a moved requirement selected and in place when a fifteen-minute learning handoff returns with new server evidence", async () => {
  let returned = false;
  const requirement = (): AssetGraphNode => ({
    id: REQ, kind: "requirement", label: "比较判别法",
    summary: returned ? { learnerState: "independent", requirementStatus: "needs_verification" }
      : { learnerState: "hinted", requirementStatus: "assisted" },
  });
  const transport = vi.fn<AssetGraphTransport>(async query => {
    expect(query.context).toEqual({ kind: "course", id: COURSE });
    if (query.op === "roots") {
      // The recommendation reads requirements independently of the course's one-hop neighbors.
      return page({ nodes: query.kinds?.includes("requirement") ? [requirement()] : [course, goal] });
    }
    if (query.op === "neighbors" && query.focus === COURSE) return page({ nodes: [course, goal], edges: [courseGoal] });
    if (query.op === "neighbors" && query.focus === REQ) return page({
      nodes: [goal, requirement(), ...(returned ? [{ id: OBS, kind: "observation" as const, label: "新提交的独立作答", meta: { assistance: "independent" as const } }] : [])],
      edges: [goalRequirement, ...(returned ? [newEvidence] : [])],
    });
    if (query.op === "detail" && query.focus === COURSE) return page({
      nodes: [course], detail: { id: COURSE, learnerState: null, requirementStatus: null, notes: [], actions: [] },
    });
    if (query.op === "detail" && query.focus === REQ) return page({
      nodes: [requirement()], detail: {
        id: REQ, ...requirement().summary!, notes: [returned ? "新增一次独立作答，仍待独立检验。" : "原记录是在提示后完成。"],
        actions: [{ kind: "startCourseRequirement", label: "继续学习这项要求", courseId: COURSE.slice(7), goalId: GOAL.slice(5), requirementId: REQ.slice(12), expectedGoalRevision: 2, expectedRequirementRevision: 3 }],
      },
    });
    throw new Error(`Unexpected graph query: ${JSON.stringify(query)}`);
  });
  await act(async () => root.render(createElement(FreeMapEntry, { transport, initialContext: { kind: "course", id: COURSE } })));
  expect(item(COURSE)).not.toBeNull(); expect(item(GOAL)).not.toBeNull(); expect(item(REQ)).toBeNull();
  expect(host.querySelector('[aria-label="本次考前复习"]')?.textContent).toContain("比较判别法");
  expect(transport.mock.calls.some(([query]) => query.op === "roots" && query.kinds?.includes("requirement"))).toBe(true);

  await click("在图中定位这项要求");
  assertSelectedRequirement();
  const [x, y] = item(REQ)!.getAttribute("transform")!.match(/-?\d+(?:\.\d+)?/g)!.map(Number);
  const [cx, cy, k] = host.querySelector('svg[aria-label^="学习地图："] > g')!.getAttribute("transform")!.match(/-?\d+(?:\.\d+)?/g)!.map(Number);
  expect(x! * k! + cx!).toBeCloseTo(450); expect(y! * k! + cy!).toBeCloseTo(280);
  const beforeMove = item(REQ)!.getAttribute("transform");
  await act(async () => item(REQ)!.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", shiftKey: true, bubbles: true })));
  const moved = item(REQ)!.getAttribute("transform");
  expect(moved).not.toBe(beforeMove);

  const link = [...host.querySelectorAll<HTMLAnchorElement>("a")].find(anchor => anchor.textContent?.startsWith("继续学习这项要求"))!;
  expect(link).toBeDefined(); expect(link.target).toBe("_blank"); expect(link.rel.split(" ")).toEqual(expect.arrayContaining(["noopener", "noreferrer"]));
  const destination = new URL(link.getAttribute("href")!, "https://aistudy.local");
  expect(destination.pathname).toBe("/opening/map");
  expect(Object.fromEntries(destination.searchParams)).toMatchObject({ context: "course", id: COURSE, focus: REQ, view: "workbench", minutes: "15" });
  link.addEventListener("click", event => event.preventDefault(), { once: true });
  await act(async () => link.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true })));
  expect(item(REQ)!.getAttribute("transform")).toBe(moved);
  expect(item(REQ)!.textContent).toContain("曾受助"); expect(item(REQ)!.textContent).toContain("提示后完成");
  expect(item(REQ)!.textContent).not.toContain("已达到课程要求"); expect(item(OBS)).toBeNull();

  const visibility = vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
  const beforeReturn = transport.mock.calls.length;
  await act(async () => document.dispatchEvent(new Event("visibilitychange")));
  expect(transport).toHaveBeenCalledTimes(beforeReturn);
  // Consult the map once before finishing the exercise in the already-open study tab.
  visibility.mockReturnValue("visible");
  await act(async () => document.dispatchEvent(new Event("visibilitychange")));
  expect(item(REQ)!.textContent).toContain("曾受助");
  expect(item(OBS)).toBeNull();
  visibility.mockReturnValue("hidden");
  await act(async () => document.dispatchEvent(new Event("visibilitychange")));
  returned = true;
  visibility.mockReturnValue("visible");
  await act(async () => document.dispatchEvent(new Event("visibilitychange")));
  await act(async () => window.dispatchEvent(new Event("focus")));

  assertSelectedRequirement();
  expect(item(REQ)!.textContent).toContain("独立完成"); expect(item(REQ)!.textContent).toContain("待独立检验");
  expect(item(REQ)!.textContent).not.toContain("已达到课程要求");
  expect(host.querySelector('[aria-label="节点详情"]')?.textContent).toContain("新增一次独立作答，仍待独立检验。");
  expect(item(OBS)?.textContent).toContain("新提交的独立作答");
  expect(host.querySelector(`[data-free-map-edge="${newEvidence.id}"] title`)?.textContent).toContain("新提交的独立作答");
  expect(item(REQ)!.getAttribute("transform"), "Returning from learning must preserve the manually arranged requirement").toBe(moved);
  const rereads = transport.mock.calls.slice(beforeReturn).map(([query]) => query);
  expect(rereads.some(query => query.op === "detail" && query.focus === REQ)).toBe(true);
  expect(rereads.some(query => query.op === "neighbors" && query.focus === REQ)).toBe(true);
});
