import { describe, expect, it } from "vitest";
import type { AssetGraphEdge, AssetGraphNode } from "@aistudy/contracts";
import { extendFreeMapLayout, freeMapDescendants, freeMapVisibleIds, moveFreeMapNodes, moveFreeMapFromOrigin, emptyFreeMapLayout } from "./free-map-canvas-layout";
import { curveBetween, fitFreeMap, zoomFreeMapAt } from "./free-map-canvas-geometry";
import { decodeFreeMapPositions, freeMapStorageKey } from "./free-map-canvas-storage";

const node = (id: string, kind: AssetGraphNode["kind"] = "requirement"): AssetGraphNode => ({ id, kind, label: id });
const edge = (from: string, to: string, id = `${from}-${to}`): AssetGraphEdge => ({ id, from, to, relation: "contains", basis: "recorded" });

describe("free map incremental display forest", () => {
  it("packs a default page of independent roots into a readable area without moving earlier pages", () => {
    const roots = Array.from({ length: 20 }, (_, index) => node(`course/${String(index).padStart(2, "0")}`, "course"));
    const layout = extendFreeMapLayout(emptyFreeMapLayout(), roots, []);
    const points = Object.values(layout.positions);
    const fit = fitFreeMap(points, { width: 900, height: 560 });
    expect(21 * fit.k).toBeGreaterThanOrEqual(15);
    expect(new Set(points.map(point => point.x)).size).toBeGreaterThan(1);
    for (const [index, point] of points.entries()) for (const other of points.slice(index + 1)) {
      expect(Math.abs(point.x - other.x) >= 260 || Math.abs(point.y - other.y) >= 118).toBe(true);
    }
    const moved = moveFreeMapNodes(layout, [roots[3]!.id], { x: 20, y: 30 });
    const next = extendFreeMapLayout(moved, [...roots, node("course/20", "course"), node("course/21", "course")], []);
    for (const root of roots) expect(next.positions[root.id]).toEqual(moved.positions[root.id]);
  });
  it("covers multiple roots, cycles, self loops and isolated nodes without cyclic drag groups", () => {
    const nodes = [node("a", "course"), node("b"), node("c"), node("d"), node("e")];
    const edges = [edge("a", "b"), edge("b", "c"), edge("c", "a"), edge("d", "d")];
    const layout = extendFreeMapLayout(emptyFreeMapLayout(), nodes, edges);
    expect(Object.keys(layout.positions).sort()).toEqual(["a", "b", "c", "d", "e"]);
    expect(freeMapDescendants(layout, "a")).toEqual(["a", "b", "c"]);
    expect(layout.parents.d).toBeNull();
    expect(layout.parents.e).toBeNull();
    expect(edges).toHaveLength(4);
  });

  it("chooses one stable display parent for a multi-parent node across reordered pages and extra edges", () => {
    const nodes = [node("a", "course"), node("b"), node("c")];
    const original = extendFreeMapLayout(emptyFreeMapLayout(), nodes, [edge("a", "b"), edge("a", "c"), edge("b", "c")]);
    const moved = moveFreeMapNodes(original, ["c"], { x: 133, y: -21 });
    const next = extendFreeMapLayout(moved, [node("z"), ...nodes].reverse(), [edge("z", "c"), edge("b", "c"), edge("a", "c"), edge("a", "b")]);
    expect(next.parents.c).toBe("a");
    expect(next.positions.c).toEqual(moved.positions.c);
    expect(next.positions.a).toEqual(original.positions.a);
    expect(freeMapDescendants(next, "b")).toEqual(["b"]);
  });

  it("moves collapsed descendants and preserves their coordinates on disappearance and return", () => {
    const nodes = [node("a", "course"), node("b"), node("c")];
    const edges = [edge("a", "b"), edge("b", "c")];
    const original = extendFreeMapLayout(emptyFreeMapLayout(), nodes, edges);
    expect([...freeMapVisibleIds(original, nodes, new Set(["b"]))]).toEqual(["a", "b"]);
    const moved = moveFreeMapNodes(original, freeMapDescendants(original, "b"), { x: 70, y: 30 });
    expect(moved.positions.c).toEqual({ x: original.positions.c!.x + 70, y: original.positions.c!.y + 30 });
    const partial = extendFreeMapLayout(moved, nodes.slice(0, 2), edges.slice(0, 1));
    const returned = extendFreeMapLayout(partial, nodes, edges);
    expect(returned.positions.c).toEqual(moved.positions.c);
    expect(freeMapVisibleIds(returned, nodes, new Set()).size).toBe(3);
  });

  it("does not discard a page that arrives during an active drag", () => {
    const origin = extendFreeMapLayout(emptyFreeMapLayout(), [node("a", "course")], []);
    const page = extendFreeMapLayout(origin, [node("a", "course"), node("b")], [edge("a", "b")]);
    const dragged = moveFreeMapFromOrigin(page, origin, ["a"], { x: 10, y: 20 });
    expect(dragged.positions.b).toEqual(page.positions.b);
    expect(dragged.parents.b).toBe("a");
    expect(dragged.positions.a).toEqual({ x: origin.positions.a!.x + 10, y: origin.positions.a!.y + 20 });
  });

  it("keeps existing nodes stationary when a newly expanded branch is placed near a manually moved node", () => {
    let layout = extendFreeMapLayout(emptyFreeMapLayout(), [node("a", "course")], []);
    layout = moveFreeMapNodes(layout, ["a"], { x: -1700, y: 900 });
    const next = extendFreeMapLayout(layout, [node("a", "course"), node("b")], [edge("a", "b")]);
    expect(next.positions.a).toEqual(layout.positions.a);
    expect(Math.abs(next.positions.b!.x - layout.positions.a!.x)).toBeLessThan(700);
    expect(next.positions.b).not.toEqual(next.positions.a);
  });
});

describe("free map geometry and persistence", () => {
  it("anchors zoom at the exact pointer position, including clamped zoom", () => {
    const camera = { x: 80, y: -20, k: 1.2 };
    const anchor = { x: 317, y: 201 };
    for (const scale of [0.1, 2, 20]) {
      const next = zoomFreeMapAt(camera, scale, anchor);
      expect((anchor.x - next.x) / next.k).toBeCloseTo((anchor.x - camera.x) / camera.k);
      expect((anchor.y - next.y) / next.k).toBeCloseTo((anchor.y - camera.y) / camera.k);
      expect(next.k).toBeGreaterThanOrEqual(0.2);
      expect(next.k).toBeLessThanOrEqual(3);
    }
  });

  it("keeps edge control points continuous as a dragged node crosses the diagonal", () => {
    const controls = (y: number) => curveBetween({ x: 0, y: 0 }, { x: 400, y }, 0, 2).d
      .match(/-?\d+(?:\.\d+)?/g)!.map(Number);
    const before = controls(399.99), after = controls(400.01);
    expect(Math.max(...before.map((v, i) => Math.abs(v - after[i]!)))).toBeLessThan(0.1);
  });
  it("fits negative coordinates and produces finite curves for reverse, parallel and self edges", () => {
    const fit = fitFreeMap([{ x: -1100, y: -500 }, { x: 300, y: 400 }], { width: 800, height: 500 });
    expect(fit.k).toBeGreaterThan(0);
    for (const [a, b] of [[{ x: 0, y: 0 }, { x: -400, y: 20 }], [{ x: 0, y: 0 }, { x: 0, y: 0 }]]) {
      const first = curveBetween(a!, b!, 0, 2);
      const second = curveBetween(a!, b!, 1, 2);
      expect(first.d).not.toMatch(/NaN|Infinity/);
      expect(first.d).not.toEqual(second.d);
      expect(Number.isFinite(first.label.x)).toBe(true);
    }
  });

  it("accepts only finite geometry and uses an explicit owner/context persistence key", () => {
    expect(freeMapStorageKey(undefined)).toBeNull();
    expect(freeMapStorageKey("owner-a/context")).not.toEqual(freeMapStorageKey("owner-b/context"));
    expect(decodeFreeMapPositions('{"a":{"x":12,"y":-4,"label":"private"},"b":{"x":null,"y":0},"c":{"x":1e99,"y":0}}')).toEqual({ a: { x: 12, y: -4 } });
    expect(decodeFreeMapPositions("broken")).toEqual({});
    expect(decodeFreeMapPositions("[]")).toEqual({});
  });
});

