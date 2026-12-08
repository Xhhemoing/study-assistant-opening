import { beforeEach, expect, it, vi } from "vitest";
import { ApiError } from "../../../../features/auth/service";
import { GET as getCourse } from "./course/[courseId]/route";
import { PATCH } from "./course/[courseId]/state/route";
import { GET as getWorkspace } from "./workspace/route";

const requireScope = vi.hoisted(() => vi.fn());
vi.mock("../../../../features/opening/runtime", () => ({ requireOpeningScope: requireScope }));

const courseId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const scope = { workspaceId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", ownerUserId: "cccccccc-cccc-4ccc-8ccc-cccccccccccc" };
const context = { params: Promise.resolve({ courseId }) };
const url = "http://localhost/api/opening/continuum";

beforeEach(() => {
  const sql = Object.assign(
    async (strings: TemplateStringsArray) => strings.join("").includes("FROM courses c") ? [{ id: courseId }] : [],
    { begin: (operation: (tx: unknown) => Promise<unknown>): Promise<unknown> => operation(sql), json: (value: unknown) => value },
  );
  requireScope.mockReset().mockResolvedValue({
    scope,
    sql,
  });
});

it("returns an empty bootstrap with no-store for a workspace without data", async () => {
  requireScope.mockResolvedValue({ scope, sql: async () => [] });
  const response = await getWorkspace(new Request(`${url}/workspace`));
  expect(response.status).toBe(200);
  expect(response.headers.get("Cache-Control")).toBe("no-store");
  await expect(response.json()).resolves.toMatchObject({ courses: [], dueReviewCount: 0, recentResume: null });
});

it("maps malformed course IDs to a no-store validation error", async () => {
  const response = await getCourse(new Request(`${url}/course/invalid`), { params: Promise.resolve({ courseId: "invalid" }) });
  expect(response.status).toBe(400);
  expect(response.headers.get("Cache-Control")).toBe("no-store");
  await expect(response.json()).resolves.toMatchObject({ error: { code: "VALIDATION" } });
});

it.each(['{"lastScale":6}', "{"])("maps an invalid patch %s to a no-store validation error", async (body) => {
  const response = await PATCH(new Request(`${url}/course/${courseId}/state`, { method: "PATCH", body }), context);
  expect(response.status).toBe(400);
  expect(response.headers.get("Cache-Control")).toBe("no-store");
  await expect(response.json()).resolves.toMatchObject({ error: { code: "VALIDATION" } });
});

it("returns the saved state with no-store on a successful patch", async () => {
  const response = await PATCH(new Request(`${url}/course/${courseId}/state`, {
    method: "PATCH", body: '{"lastScale":4,"notesByNode":{"node":"a line"}}',
  }), context);
  expect(response.status).toBe(200);
  expect(response.headers.get("Cache-Control")).toBe("no-store");
  await expect(response.json()).resolves.toMatchObject({ lastScale: 4, notesByNode: { node: "a line" } });
});

it("requires authentication before reading workspace data", async () => {
  requireScope.mockRejectedValue(new ApiError("UNAUTHENTICATED", "请先登录", 401));
  const response = await getWorkspace(new Request(`${url}/workspace`));
  expect(response.status).toBe(401);
  expect(response.headers.get("Cache-Control")).toBe("no-store");
});
