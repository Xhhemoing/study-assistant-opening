import { beforeEach, expect, it, vi } from "vitest";
import { ApiError } from "../../../../../../../features/auth/service";
import { GET, PUT } from "./route";

const requireScope = vi.hoisted(() => vi.fn());
vi.mock("../../../../../../../features/opening/runtime", () => ({ requireOpeningScope: requireScope }));

const courseId = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const url = `http://localhost/api/opening/continuum/course/${courseId}/graph-layout`;
const context = { params: Promise.resolve({ courseId }) };
const layout = {
  schemaVersion: 1, layoutRevision: 0, viewMode: "mindmap", heatmapEnabled: false,
  viewport: { panX: 0, panY: 0, zoom: 1 }, nodes: {}, zones: [],
};

beforeEach(() => {
  let saved: unknown;
  const sql = Object.assign(async (strings: TemplateStringsArray, ...values: unknown[]) => {
    const query = strings.join("");
    if (query.includes("FROM courses c")) return [{ id: courseId }];
    if (query.includes("FROM library_properties")) return saved ? [{ value: saved }] : [];
    if (query.includes("INSERT INTO library_properties")) saved = values[3];
    return [];
  }, {
    begin: (operation: (tx: unknown) => Promise<unknown>): Promise<unknown> => operation(sql),
    json: (value: unknown) => value,
  });
  requireScope.mockReset().mockResolvedValue({
    scope: { workspaceId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", ownerUserId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb" },
    sql,
  });
});

function put(body: string) {
  return PUT(new Request(url, { method: "PUT", body }), context);
}

it("returns no-store on successful PUT, GET and stale-revision conflict", async () => {
  const saved = await put(JSON.stringify({ expectedRevision: 0, layout }));
  const read = await GET(new Request(url), context);
  const stale = await put(JSON.stringify(layout));
  for (const response of [saved, read, stale]) expect(response.headers.get("Cache-Control")).toBe("no-store");
  expect([saved.status, read.status, stale.status]).toEqual([200, 200, 409]);
  await expect(saved.json()).resolves.toEqual({ ...layout, layoutRevision: 1 });
  await expect(read.json()).resolves.toEqual({ ...layout, layoutRevision: 1 });
  await expect(stale.json()).resolves.toMatchObject({ error: { code: "CONFLICT" } });
});

it.each(["{", "{}"])("maps invalid JSON or layout %s to 400", async body => {
  const response = await put(body);
  expect(response.status).toBe(400);
  expect(response.headers.get("Cache-Control")).toBe("no-store");
});

it("denies both reads and writes for a foreign course", async () => {
  requireScope.mockResolvedValue({ scope: {}, sql: Object.assign(async () => [], { begin: (operation: (tx: unknown) => Promise<unknown>) => operation(async () => []) }) });
  expect((await GET(new Request(url), context)).status).toBe(404);
  expect((await put(JSON.stringify(layout))).status).toBe(404);
});

it("requires authentication", async () => {
  requireScope.mockRejectedValue(new ApiError("UNAUTHENTICATED", "请先登录", 401));
  const response = await GET(new Request(url), context);
  expect(response.status).toBe(401);
  expect(response.headers.get("Cache-Control")).toBe("no-store");
});
