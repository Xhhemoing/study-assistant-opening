// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AssetGraphNode, AssetGraphPage } from "@aistudy/contracts";
import { notifyOpeningPrivacyChange } from "../client/privacy-change";
import { AssetGraphRequestError, type AssetGraphTransport } from "./asset-graph-client";
import { FreeMapEntry } from "./free-map-entry";

vi.mock("./free-map-review", () => ({ FreeMapReview: () => null }));
vi.mock("./free-map-canvas", () => ({
  FreeMapCanvas: (props: { nodes: readonly AssetGraphNode[]; mode: string; layoutKey: string; persistKey?: string; onSelect: (id: string) => void; onExpand: (id: string) => void }) =>
    createElement("div", { "data-canvas": "", "data-layout": props.layoutKey, "data-mode": props.mode, "data-persist": props.persistKey },
      props.nodes.map(node => createElement("button", { key: node.id, "data-summary": JSON.stringify(node.summary), onClick: () => props.onSelect(node.id) }, node.label))),
}));

const COURSE = "course/10000000-0000-4000-8000-000000000001" as const;
const GOAL = "goal/20000000-0000-4000-8000-000000000001" as const;
const REQ = "requirement/30000000-0000-4000-8000-000000000001" as const;
const nodes: AssetGraphNode[] = [
  { id: COURSE, kind: "course", label: "真实课程" },
  { id: GOAL, kind: "goal", label: "真实目标" },
  { id: REQ, kind: "requirement", label: "真实要求" },
];
const page = (patch: Partial<AssetGraphPage> = {}): AssetGraphPage => ({
  asOf: "2026-11-19T00:00:00.000Z", nodes: [], edges: [],
  page: { nextCursor: null }, completeness: "complete", warnings: [], detail: null, ...patch,
});
let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  host = document.createElement("div"); document.body.append(host); root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); vi.restoreAllMocks();
});
async function render(props: Parameters<typeof FreeMapEntry>[0]) {
  await act(async () => { root.render(createElement(FreeMapEntry, props)); });
}
async function click(text: string) {
  const button = [...host.querySelectorAll("button")].find(item => item.textContent === text);
  if (!button) throw new Error(`Missing button: ${text}`);
  await act(async () => button.click());
}

describe("FreeMapEntry", () => {
  it("loads a scoped course detail and real neighbors sequentially, and mode never fetches or reflows", async () => {
    const transport = vi.fn<AssetGraphTransport>(async query => query.op === "detail"
      ? page({ nodes: [nodes[0]!], detail: { id: COURSE, learnerState: null, requirementStatus: null, notes: [], actions: [] } })
      : page({ nodes: nodes.slice(0, 2), edges: [{ id: "course-goal", from: COURSE, to: GOAL, relation: "servesGoal", basis: "recorded" }] }));
    await render({ transport, initialContext: { kind: "course", id: COURSE } });
    expect(transport.mock.calls.map(([q]) => q.op)).toEqual(["detail", "neighbors"]);
    expect(transport.mock.calls[1]![0]).toMatchObject({ focus: COURSE, context: { kind: "course", id: COURSE }, direction: "both" });
    expect(host.textContent).toContain("真实目标");
    const layout = host.querySelector("[data-canvas]")!.getAttribute("data-layout");
    await click("整理关系");
    expect(transport).toHaveBeenCalledTimes(2);
    expect(host.querySelector("[data-canvas]")!.getAttribute("data-layout")).toBe(layout);
    expect(host.querySelector("[data-canvas]")!.getAttribute("data-persist")).toBeNull();
    expect(host.querySelector("[data-canvas]")!.getAttribute("data-mode")).toBe("study");
  });

  it("keeps explicit focus/lens/context in the workbench action and never issues a learning write", async () => {
    const transport = vi.fn<AssetGraphTransport>(async query => page({ nodes: [nodes[2]!], detail: query.op === "detail" ? {
      id: REQ, learnerState: "hinted", requirementStatus: "assisted", notes: ["真实证据说明"],
      actions: [{ kind: "startCourseRequirement", label: "继续学习这项要求", courseId: COURSE.slice(7), goalId: GOAL.slice(5), requirementId: REQ.slice(12), expectedGoalRevision: 3, expectedRequirementRevision: 2 }],
    } : null }));
    await render({ transport, initialContext: { kind: "course", id: COURSE }, initialFocus: REQ, initialLens: "evidence" });
    expect(transport.mock.calls.map(([q]) => q.op)).toEqual(["detail", "neighbors"]);
    expect(host.textContent).toContain("提示后完成");
    const action = [...host.querySelectorAll("a")].find(a => a.textContent?.includes("继续学习这项要求"))!;
    const url = new URL(action.href);
    expect(url.searchParams.get("view")).toBe("workbench");
    expect(url.searchParams.get("context")).toBe("course");
    expect(url.searchParams.get("id")).toBe(COURSE);
    expect(url.searchParams.get("focus")).toBe(REQ);
    expect(url.searchParams.get("lens")).toBe("evidence");
    expect(host.textContent).not.toContain("做两步辨析");
  });

  it("does not turn empty workspace roots into a course or sample graph", async () => {
    const transport = vi.fn<AssetGraphTransport>(async () => page());
    await render({ transport });
    expect(transport.mock.calls.map(([q]) => q.op)).toEqual(["roots"]);
    expect(host.textContent).toContain("当前范围暂无可显示内容");
    expect(host.textContent).toContain("数项级数示例");
    expect(host.querySelector("[data-canvas]")).toBeNull();
  });

  it("clears private nodes and geometry immediately on invalidation, even while refresh is pending", async () => {
    let refreshed = false;
    const transport = vi.fn<AssetGraphTransport>(async () => {
      if (refreshed) return new Promise(() => undefined);
      return page({ nodes: [nodes[0]!] });
    });
    await render({ transport });
    expect(host.querySelector("[data-canvas]")).not.toBeNull();
    refreshed = true;
    await act(async () => notifyOpeningPrivacyChange());
    expect(host.querySelector("[data-canvas]")).toBeNull();
    expect(host.textContent).not.toContain("真实课程");
  });

  it("does not restore a forbidden focus or its stale details and retries the actual scope", async () => {
    let forbidden = false;
    const transport = vi.fn<AssetGraphTransport>(async () => {
      if (forbidden) throw new AssetGraphRequestError("FORBIDDEN", "无法查看此范围", 403);
      return page({ nodes: [nodes[0]!] });
    });
    await render({ transport, initialContext: { kind: "course", id: COURSE } });
    forbidden = true;
    await act(async () => notifyOpeningPrivacyChange());
    expect(host.textContent).not.toContain("真实课程");
    expect(host.textContent).toContain("无法查看此范围");
    expect(host.querySelector("[data-canvas]")).toBeNull();
  });

  it("loads the next roots page and represents partial responses honestly", async () => {
    const transport = vi.fn<AssetGraphTransport>(async query => query.op === "roots" && !query.cursor
      ? page({ nodes: [nodes[0]!], page: { nextCursor: "next-page" }, completeness: "partial", warnings: ["部分资料尚未整理"] })
      : page({ nodes: [nodes[1]!] }));
    await render({ transport });
    expect(host.textContent).toContain("部分资料尚未整理");
    await click("加载更多起点");
    expect(transport.mock.calls[1]![0]).toMatchObject({ op: "roots", cursor: "next-page" });
    expect(host.textContent).toContain("真实目标");
  });
  it("opens a goal directly without substituting workspace roots", async () => {
    const transport = vi.fn<AssetGraphTransport>(async query => {
      if (query.op === "roots") throw new Error("Goal entry must not query global roots");
      return query.op === "detail" ? page({ nodes: [nodes[1]!], detail: { id: GOAL, learnerState: null, requirementStatus: null, notes: [], actions: [] } })
        : page({ nodes: nodes.slice(1), edges: [{ id: "goal-req", from: GOAL, to: REQ, relation: "scopes", basis: "recorded" }], page: { nextCursor: "more-reqs" } });
    });
    await render({ transport, initialContext: { kind: "goal", id: GOAL } });
    expect(host.textContent).toContain("真实要求");
    expect(transport.mock.calls.map(([q]) => q.op)).toEqual(["detail", "neighbors"]);
    await click("继续展开 真实目标");
    expect(transport.mock.calls[2]![0]).toMatchObject({ op: "neighbors", context: { kind: "goal", id: GOAL }, focus: GOAL, cursor: "more-reqs" });
  });

  it("clears the previous geometry when a stale cursor restarts roots", async () => {
    let rootsRead = 0;
    const transport = vi.fn<AssetGraphTransport>(async query => {
      if (query.op !== "roots") throw new Error("Only roots expected");
      if (query.cursor) throw new AssetGraphRequestError("CURSOR_STALE", "分页已过期", 409);
      return rootsRead++ === 0 ? page({ nodes: [nodes[0]!], page: { nextCursor: "stale" } }) : page({ nodes: [nodes[1]!] });
    });
    await render({ transport });
    const oldLayout = host.querySelector("[data-canvas]")!.getAttribute("data-layout");
    await click("加载更多起点");
    expect(host.textContent).not.toContain("真实课程");
    expect(host.textContent).toContain("真实目标");
    expect(host.querySelector("[data-canvas]")!.getAttribute("data-layout")).not.toBe(oldLayout);
    expect(transport.mock.calls.map(([q]) => q.op)).toEqual(["roots", "roots", "roots"]);
  });

  it("retries the failed detail on the selected requirement in a course map", async () => {
    let attempts = 0;
    const transport = vi.fn<AssetGraphTransport>(async query => {
      if (query.op === "detail" && query.focus === REQ && ++attempts === 1) throw new Error("offline");
      return page({ nodes: [nodes[0]!, nodes[2]!], detail: query.op === "detail" ? {
        id: query.focus, learnerState: null, requirementStatus: null, actions: [], notes: ["已读详情"],
      } : null });
    });
    await render({ transport, initialContext: { kind: "course", id: COURSE } });
    await click("真实要求");
    expect(host.querySelector('[role="alert"]')).not.toBeNull();
    await click("重试读取");
    expect(attempts).toBe(2);
    expect(transport.mock.calls.at(-1)?.[0]).toMatchObject({ op: "detail", focus: REQ });
    expect(host.querySelector('[aria-label="节点详情"]')?.textContent).toContain("已读详情");
  });

  it("lets an authoritative empty detail override an older successful summary", async () => {
    const transport = vi.fn<AssetGraphTransport>(async () => page({
      nodes: [{ ...nodes[2]!, summary: { learnerState: "independent", requirementStatus: "verified" } }],
      detail: { id: REQ, learnerState: null, requirementStatus: null, notes: [], actions: [] },
    }));
    await render({ transport, initialFocus: REQ });
    const detail = host.querySelector('[aria-label="节点详情"]')!;
    expect(detail.textContent).toContain("暂无足够记录");
    expect(detail.textContent).toContain("暂无达成记录");
    expect(detail.textContent).not.toContain("已达到课程要求");
    expect(detail.textContent).not.toContain("独立完成");
    expect(host.querySelector("[data-canvas] button")!.getAttribute("data-summary")).toBe(JSON.stringify({ learnerState: null, requirementStatus: null }));
  });
});
