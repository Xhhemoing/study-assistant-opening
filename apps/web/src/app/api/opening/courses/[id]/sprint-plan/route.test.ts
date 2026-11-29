import { beforeEach, describe, expect, it, vi } from "vitest";

const f = vi.hoisted(() => ({ scope: { workspaceId: "workspace", ownerUserId: "owner" }, sql: {},
  requireScope: vi.fn(), read: vi.fn(), apply: vi.fn() }));
vi.mock("../../../../../../features/opening/runtime", () => ({ requireOpeningScope: f.requireScope }));
vi.mock("../../../../../../features/opening/exam-sprint/sprint-budget-runtime", () => ({
  getSprintChecklistService: () => ({ read: f.read, apply: f.apply }),
}));
import { GET, POST } from "./route";

const courseId = "a1111111-1111-4111-8111-111111111111";
const context = { params: Promise.resolve({ id: courseId.toUpperCase() }) };
const request = (body?: unknown) => new Request(`http://localhost/api/opening/courses/${courseId}/sprint-plan`,
  body ? { method: "POST", body: JSON.stringify(body) } : {});

beforeEach(() => {
  vi.resetAllMocks();
  f.requireScope.mockResolvedValue({ scope: f.scope, sql: f.sql });
});

describe("sprint plan HTTP boundary", () => {
  it("passes the authenticated scope and normalized course to the read service", async () => {
    f.read.mockResolvedValue({ courseId });
    const response = await GET(request(), context);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(await response.json()).toEqual({ courseId });
    expect(f.read).toHaveBeenCalledWith(f.scope, courseId);
  });
  it("validates before writing and returns an actionable 409", async () => {
    expect((await POST(request({ action: "archive", assetIds: [] }), context)).status).toBe(400);
    expect(f.apply).not.toHaveBeenCalled();
    f.apply.mockRejectedValue(Object.assign(new Error("日常安排已变化，请重新预览。"), { code: "CONFLICT" }));
    const response = await POST(request({ action: "restore", previewId: courseId }), context);
    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({ error: { code: "CONFLICT", message: "日常安排已变化，请重新预览。" } });
    expect(f.apply).toHaveBeenCalledWith(f.scope, courseId, { action: "restore", previewId: courseId });
  });
});
