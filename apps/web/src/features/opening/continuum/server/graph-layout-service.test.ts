import type { Sql } from "postgres";
import { expect, it, vi } from "vitest";
import { courseGraphLayoutSchema } from "../insights-types";
import { createGraphLayoutService } from "./graph-layout-service";

const courseId = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const scope = {
  workspaceId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
  ownerUserId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
};
const layout = {
  schemaVersion: 1, layoutRevision: 0, viewMode: "mindmap", heatmapEnabled: true,
  viewport: { panX: -10, panY: 100, zoom: 1.25 }, nodes: {}, zones: [],
};

function fixture(owned = true) {
  let saved: unknown;
  let locked = false;
  const sql = Object.assign(vi.fn((strings: TemplateStringsArray, ...values: unknown[]) => {
    const query = strings.join("?");
    if (query.includes("FROM courses c JOIN workspaces w")) {
      expect(values.slice(0, 3)).toEqual([courseId, scope.workspaceId, scope.ownerUserId]);
      locked = values.slice(3).includes("FOR NO KEY UPDATE OF c");
      return owned ? [{ id: courseId }] : [];
    }
    if (query.includes("FROM library_properties")) return saved ? [{ value: saved }] : [];
    if (query.includes("INSERT INTO library_properties")) {
      expect(locked).toBe(true);
      expect(query).toContain("'document'");
      expect(query).toContain("'json'");
      expect(values.slice(0, 3)).toEqual([scope.workspaceId, courseId, "continuum.graph_layout.v1"]);
      saved = values[3];
      return [];
    }
    return query.trim();
  }), {
    begin: (operation: (tx: unknown) => Promise<unknown>): Promise<unknown> => operation(sql),
    json: (value: unknown) => value,
  });
  return createGraphLayoutService(sql as unknown as Sql);
}

it("serves an empty layout, then round-trips a saved layout and increments its revision", async () => {
  const service = fixture();
  expect(await service.getGraphLayout(scope, courseId)).toMatchObject({ layoutRevision: 0, nodes: {}, zones: [] });
  const first = await service.putGraphLayout(scope, courseId, { expectedRevision: 0, layout });
  expect(first).toEqual({ ...layout, layoutRevision: 1 });
  const second = await service.putGraphLayout(scope, courseId, { layout: first });
  expect(second).toEqual({ ...layout, layoutRevision: 2 });
  expect(await service.getGraphLayout(scope, courseId)).toEqual(second);
});

it("preserves the saved layout when a stale tab tries to overwrite it", async () => {
  const service = fixture();
  const saved = await service.putGraphLayout(scope, courseId, layout);
  await expect(service.putGraphLayout(scope, courseId, {
    expectedRevision: 0, layout: { ...layout, heatmapEnabled: false },
  })).rejects.toMatchObject({ status: 409, code: "CONFLICT" });
  expect(await service.getGraphLayout(scope, courseId)).toEqual(saved);
});

it("returns 404 on both methods for a foreign course", async () => {
  const service = fixture(false);
  await expect(service.getGraphLayout(scope, courseId)).rejects.toMatchObject({ status: 404 });
  await expect(service.putGraphLayout(scope, courseId, layout)).rejects.toMatchObject({ status: 404 });
});

it.each([
  { viewport: { ...layout.viewport, zoom: 2.01 } },
  { viewport: { ...layout.viewport, panX: Infinity } },
  { nodes: { point: { x: 2401, y: 0, archetype: "axiom", pinned: false } } },
  { nodes: Object.fromEntries(Array.from({ length: 401 }, (_, i) => [`node-${i}`, { x: 0, y: 0, archetype: "axiom", pinned: false }])) },
  { zones: Array.from({ length: 33 }, (_, i) => ({ id: String(i), label: "", x: 0, y: 0, width: 10, height: 10 })) },
  { arbitraryField: true },
])("rejects layout fields outside the persisted contract", fields => {
  expect(courseGraphLayoutSchema.safeParse({ ...layout, ...fields }).success).toBe(false);
});
