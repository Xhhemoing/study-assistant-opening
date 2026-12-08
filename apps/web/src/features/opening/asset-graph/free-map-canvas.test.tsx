// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AssetGraphNode } from "@aistudy/contracts";
import { FreeMapCanvas, type FreeMapCanvasProps } from "./free-map-canvas";
import { freeMapStorageKey } from "./free-map-canvas-storage";

const nodes: AssetGraphNode[] = [
  { id: "course/a", kind: "course", label: "数项级数" },
  { id: "requirement/b", kind: "requirement", label: "比较判别法" },
  { id: "observation/c", kind: "observation", label: "我的辨析记录", meta: { assistance: "hinted" } },
];
let host: HTMLDivElement, root: Root;
let props: FreeMapCanvasProps;
const captureNames = ["setPointerCapture", "hasPointerCapture", "releasePointerCapture"] as const;
let captureDescriptors: (PropertyDescriptor | undefined)[];
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  localStorage.clear();
  captureDescriptors = captureNames.map(name => Object.getOwnPropertyDescriptor(SVGElement.prototype, name));
  for (const name of captureNames) Object.defineProperty(SVGElement.prototype, name, { configurable: true, value: vi.fn(() => name === "hasPointerCapture") });
  host = document.createElement("div"); document.body.append(host); root = createRoot(host);
  props = {
    nodes, edges: [
      { id: "ab", from: nodes[0]!.id, to: nodes[1]!.id, relation: "contains", basis: "recorded" },
      { id: "bc", from: nodes[1]!.id, to: nodes[2]!.id, relation: "hasObservation", basis: "recorded" },
    ], selectedId: null, mode: "exam", onSelect: vi.fn(), onExpand: vi.fn(), layoutKey: "scope-a",
  };
});
afterEach(async () => { await act(async () => root.unmount()); host.remove();
  captureNames.forEach((name, index) => { const descriptor = captureDescriptors[index]; if (descriptor) Object.defineProperty(SVGElement.prototype, name, descriptor); else Reflect.deleteProperty(SVGElement.prototype, name); });
  vi.unstubAllGlobals(); vi.restoreAllMocks(); });
async function render() { await act(async () => root.render(createElement(FreeMapCanvas, props))); }
function item(id: string) { return host.querySelector<SVGGElement>(`[data-free-map-node="${id}"]`)!; }
async function click(label: string) {
  const button = host.querySelector<HTMLElement>(`[aria-label="${label}"]`);
  expect(button).not.toBeNull();
  await act(async () => button!.dispatchEvent(new MouseEvent("click", { bubbles: true })));
}
async function key(id: string, keyName: string, altKey = false) {
  await act(async () => item(id).dispatchEvent(new KeyboardEvent("keydown", { key: keyName, altKey, bubbles: true })));
}

async function pointer(target: Element, type: string, id: number, x: number, y: number, pointerType = "mouse") {
  const event = new MouseEvent(type, { bubbles: true, clientX: x, clientY: y, button: 0 });
  Object.defineProperties(event, { pointerId: { value: id }, pointerType: { value: pointerType } });
  await act(async () => target.dispatchEvent(event));
}
function camera() {
  const transform = host.querySelector('svg[aria-label^="学习地图："] > g')!.getAttribute("transform")!;
  const [x, y, k] = transform.match(/-?\d+(?:\.\d+)?(?:e[+-]?\d+)?/g)!.map(Number);
  return { x: x!, y: y!, k: k! };
}

describe("FreeMapCanvas", () => {
  it("starts twenty independent roots at readable size and keeps the same camera when another page arrives", async () => {
    props = { ...props, edges: [], nodes: Array.from({ length: 20 }, (_, index) => ({ id: `course/${index}`, kind: "course", label: `课程 ${index}` })) };
    await render();
    expect(camera().k * 21).toBeGreaterThanOrEqual(15);
    const before = camera();
    const first = item("course/0").getAttribute("transform");
    props = { ...props, nodes: [...props.nodes, { id: "course/21", kind: "course", label: "第二页课程" }] }; await render();
    expect(camera()).toEqual(before);
    expect(item("course/0").getAttribute("transform")).toBe(first);
  });
  it("opens a readable local view on narrow screens and lets the user fit every loaded root", async () => {
    vi.spyOn(SVGElement.prototype, "getBoundingClientRect").mockReturnValue({ width: 328, height: 480 } as DOMRect);
    props = { ...props, edges: [], nodes: Array.from({ length: 20 }, (_, index) => ({ id: `course/${index}`, kind: "course", label: `课程 ${index}` })) };
    await render();
    expect(camera().k * 21).toBeGreaterThanOrEqual(15);
    expect(host.textContent).toContain("当前显示局部");
    const start = item("course/0").getAttribute("transform")!.match(/-?\d+(?:\.\d+)?/g)!.map(Number);
    expect(start[0]! * camera().k + camera().x).toBeGreaterThan(80);
    expect(start[0]! * camera().k + camera().x).toBeLessThan(248);
    const fit = [...host.querySelectorAll("button")].find(button => button.textContent === "适配")!;
    await act(async () => fit.click());
    expect(host.textContent).not.toContain("当前显示局部");
    expect(camera().k).toBeLessThan(0.75);
    for (const node of props.nodes) {
      const [x, y] = item(node.id).getAttribute("transform")!.match(/-?\d+(?:\.\d+)?/g)!.map(Number);
      expect(x! * camera().k + camera().x).toBeGreaterThan(0);
      expect(x! * camera().k + camera().x).toBeLessThan(328);
      expect(y! * camera().k + camera().y).toBeGreaterThan(0);
      expect(y! * camera().k + camera().y).toBeLessThan(480);
    }
  });
  it("reveals folded ancestors and locates explicit requests once, including a request waiting for a page", async () => {
    props = { ...props, nodes: nodes.slice(0, 2), edges: props.edges.slice(0, 1), locateRequest: { id: nodes[2]!.id, sequence: 1 } };
    await render();
    await click("收起数项级数分支");
    props = { ...props, nodes, edges: [
      ...props.edges, { id: "bc", from: nodes[1]!.id, to: nodes[2]!.id, relation: "hasObservation", basis: "recorded" },
    ] }; await render();
    expect(item(nodes[2]!.id)).not.toBeNull();
    const [x, y] = item(nodes[2]!.id).getAttribute("transform")!.match(/-?\d+(?:\.\d+)?/g)!.map(Number);
    expect(x! * camera().k + camera().x).toBeCloseTo(450);
    expect(y! * camera().k + camera().y).toBeCloseTo(280);
    const svg = host.querySelector<SVGSVGElement>('svg[aria-label^="学习地图："]')!;
    await act(async () => svg.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true })));
    const panned = camera();
    props = { ...props, mode: "study", nodes: [...nodes] }; await render();
    expect(camera()).toEqual(panned);
    props = { ...props, locateRequest: { id: nodes[2]!.id, sequence: 2 } }; await render();
    expect(x! * camera().k + camera().x).toBeCloseTo(450);
    expect(y! * camera().k + camera().y).toBeCloseTo(280);
  });
  it("shows both achieved requirements and a pending retest on exam cards", async () => {
    props = { ...props, nodes: [{ ...nodes[1]!, summary: { requirementStatus: "verified", learnerState: "retest" } }], edges: [] };
    await render();
    const caption = item(nodes[1]!.id).querySelector("text:last-child")!.textContent;
    expect(caption).toContain("已达到课程要求");
    expect(caption).toContain("待复测");
  });
  it("shows the version cited by a relationship alongside the latest source version", async () => {
    const source: AssetGraphNode = { id: "source/d", kind: "source", label: "讲义", meta: { version: 3 } };
    props = { ...props, nodes: [nodes[0]!, source], edges: [
      { id: "citation", from: nodes[0]!.id, to: source.id, relation: "usesSource", basis: "recorded", sourceVersion: 1, page: 12 },
    ] };
    await render();
    expect(item(source.id).textContent).toContain("第 3 版");
    const edge = host.querySelector('[data-free-map-edge="citation"]')!;
    expect(edge.querySelector("text")?.textContent).toContain("第 1 版 · 第12页");
    expect(edge.querySelector("title")?.textContent).toContain("第 1 版 · 第12页");
  });
  it("keeps wheel, buttons and pinch continuous below the usual floor after fitting a large graph", async () => {
    props = { ...props, edges: [], nodes: Array.from({ length: 100 }, (_, index) => ({
      id: `course/${index}`, kind: "course", label: `课程 ${index}`,
    })) };
    await render();
    const fitButton = [...host.querySelectorAll("button")].find(button => button.textContent === "适配")!;
    await act(async () => fitButton.click());
    const fitted = camera().k;
    expect(fitted).toBeLessThan(0.2);
    await click("缩小地图");
    expect(camera().k).toBeCloseTo(fitted);
    await click("放大地图");
    expect(camera().k).toBeCloseTo(fitted * 1.25);
    const svg = host.querySelector<SVGSVGElement>('svg[aria-label^="学习地图："]')!;
    await act(async () => svg.dispatchEvent(new WheelEvent("wheel", { bubbles: true, cancelable: true, deltaY: 120 })));
    expect(camera().k).toBeCloseTo(fitted);
    await pointer(svg, "pointerdown", 1, 100, 100, "touch");
    await pointer(svg, "pointerdown", 2, 200, 100, "touch");
    await pointer(svg, "pointermove", 2, 202, 100, "touch");
    expect(camera().k).toBeCloseTo(fitted * 1.02, 6);
  });
  it("distinguishes pointer click from drag and retains dragged geometry after cancellation", async () => {
    props = { ...props, persistKey: "owner/pointer" }; await render();
    const svg = host.querySelector<SVGSVGElement>('svg[aria-label^="学习地图："]')!;
    await pointer(item(nodes[1]!.id), "pointerdown", 1, 200, 200);
    await pointer(svg, "pointerup", 1, 201, 200);
    expect(props.onSelect).toHaveBeenCalledTimes(1);
    const before = item(nodes[1]!.id).getAttribute("transform");
    await pointer(item(nodes[1]!.id), "pointerdown", 2, 200, 200);
    await pointer(svg, "pointermove", 2, 250, 220);
    const moved = item(nodes[1]!.id).getAttribute("transform");
    expect(moved).not.toBe(before);
    await pointer(svg, "pointercancel", 2, 250, 220);
    expect(item(nodes[1]!.id).getAttribute("transform")).toBe(moved);
    expect(props.onSelect).toHaveBeenCalledTimes(1);
    expect(localStorage.length).toBe(1);
  });

  it("anchors wheel zoom at the pointer and turns a two-finger gesture into camera movement without selecting", async () => {
    await render(); const svg = host.querySelector<SVGSVGElement>('svg[aria-label^="学习地图："]')!;
    const before = camera();
    await act(async () => svg.dispatchEvent(new WheelEvent("wheel", { bubbles: true, cancelable: true, clientX: 317, clientY: 201, deltaY: -90 })));
    const after = camera();
    expect((317 - after.x) / after.k).toBeCloseTo((317 - before.x) / before.k);
    expect((201 - after.y) / after.k).toBeCloseTo((201 - before.y) / before.k);
    await pointer(svg, "pointerdown", 1, 100, 100, "touch");
    await pointer(svg, "pointerdown", 2, 200, 100, "touch");
    await pointer(svg, "pointermove", 2, 300, 150, "touch");
    expect(camera().k).toBeGreaterThan(after.k);
    await pointer(svg, "pointerup", 2, 300, 150, "touch");
    await pointer(svg, "pointerup", 1, 100, 100, "touch");
    expect(props.onSelect).not.toHaveBeenCalled();
  });

  it("selects and expands through the supplied callbacks and renders recorded evidence without inventing outcomes", async () => {
    await render(); await key(nodes[1]!.id, "Enter");
    expect(props.onSelect).toHaveBeenCalledWith(nodes[1]!.id);
    props = { ...props, selectedId: nodes[1]!.id }; await render();
    await click("加载所选节点的关联");
    expect(props.onExpand).toHaveBeenCalledWith(nodes[1]!.id);
    expect(host.textContent).toContain("已查看提示");
    expect(host.querySelectorAll("[data-free-map-edge]")).toHaveLength(2);
    expect(host.textContent).not.toContain("已掌握");
  });

  it("keeps manual geometry through selection, mode, pagination and collapse; Alt moves only one node", async () => {
    await render();
    const childStart = item(nodes[2]!.id).getAttribute("transform");
    await key(nodes[1]!.id, "ArrowRight");
    expect(item(nodes[2]!.id).getAttribute("transform")).not.toBe(childStart);
    const moved = item(nodes[2]!.id).getAttribute("transform");
    await click("收起比较判别法分支");
    expect(item(nodes[2]!.id)).toBeNull();
    await key(nodes[1]!.id, "ArrowRight");
    await click("展开比较判别法分支");
    expect(item(nodes[2]!.id).getAttribute("transform")).not.toBe(moved);
    const afterBranch = item(nodes[2]!.id).getAttribute("transform");
    await key(nodes[1]!.id, "ArrowRight", true);
    expect(item(nodes[2]!.id).getAttribute("transform")).toBe(afterBranch);
    const parentPosition = item(nodes[1]!.id).getAttribute("transform");
    props = { ...props, nodes: [...nodes, { id: "document/d", kind: "document", label: "新笔记" }], mode: "study", selectedId: nodes[1]!.id }; await render();
    expect(item(nodes[1]!.id).getAttribute("transform")).toBe(parentPosition);
    expect(item(nodes[2]!.id).getAttribute("transform")).toBe(afterBranch);
  });

  it("resets transient state at layoutKey changes and stores geometry only for an explicit persistKey", async () => {
    await render(); const initial = item(nodes[0]!.id).getAttribute("transform");
    await key(nodes[0]!.id, "ArrowRight"); expect(localStorage.length).toBe(0);
    props = { ...props, layoutKey: "scope-b", persistKey: "owner-one/course" }; await render();
    expect(item(nodes[0]!.id).getAttribute("transform")).toBe(initial);
    await key(nodes[0]!.id, "ArrowRight");
    const saved = localStorage.getItem(localStorage.key(0)!);
    expect(saved).not.toContain("数项级数"); expect(saved).not.toContain("assistance");
    props = { ...props, layoutKey: "scope-c" }; await render();
    expect(item(nodes[0]!.id).getAttribute("transform")).toBe(initial);
    props = { ...props, persistKey: "owner-two/course" }; await render();
    expect(item(nodes[0]!.id).getAttribute("transform")).toBe(initial);
  });

  it("restores the trusted context geometry and initially fits the restored coordinates", async () => {
    props = { ...props, persistKey: "owner/restored" };
    const positions = Object.fromEntries(nodes.map((node, index) => [node.id, { x: 10000 + index * 320, y: -10000 + index * 130 }]));
    localStorage.setItem(freeMapStorageKey(props.persistKey)!, JSON.stringify(positions));
    await render();
    expect(item(nodes[0]!.id).getAttribute("transform")).toBe("translate(10000 -10000)");
    const current = camera();
    expect(10000 * current.k + current.x).toBeGreaterThan(0);
    expect(10000 * current.k + current.x).toBeLessThan(900);
    expect(-10000 * current.k + current.y).toBeGreaterThan(0);
    expect(-10000 * current.k + current.y).toBeLessThan(560);
  });

  it("keeps operating when local storage is unavailable", async () => {
    props = { ...props, persistKey: "owner/unavailable" }; await render();
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new DOMException("Quota exceeded", "QuotaExceededError"); });
    const before = item(nodes[1]!.id).getAttribute("transform");
    await key(nodes[1]!.id, "ArrowDown");
    expect(item(nodes[1]!.id).getAttribute("transform")).not.toBe(before);
    expect(host.querySelector('[role="status"]')?.textContent).toContain("当前画布仍可操作");
  });

  it("keeps a selected node discoverable when outside the viewport, and handles empty data", async () => {
    await render(); props = { ...props, selectedId: nodes[2]!.id }; await render();
    expect(host.textContent).toContain("我的辨析记录");
    await click("定位所选节点");
    props = { ...props, nodes: [], edges: [], selectedId: null }; await render();
    expect(host.textContent).toContain("当前范围还没有已加载节点");
  });
});



