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
  it("forwards explicitly selected slots and rejects duplicates before writing", async () => {
    const block = { day: "2026-11-29", taskId: courseId, start: "2026-11-29T03:00:00Z", end: "2026-11-29T03:20:00Z" };
    const selection = { minutes: 20, edits: [], taskIds: [courseId], blocks: [block] };
    const command = { action: "save", expectedVersion: 0, selection };
    expect((await POST(request({ ...command, selection: { ...selection, blocks: [block, block] } }), context)).status).toBe(400);
    expect(f.apply).not.toHaveBeenCalled();
    f.apply.mockResolvedValue({ plan: { version: 1, selection, archived: null }, preview: null });
    expect((await POST(request(command), context)).status).toBe(200);
    expect(f.apply).toHaveBeenCalledExactlyOnceWith(f.scope, courseId, command);
  });
  it.each([{ action: "preview_archive" }, { action: "archive", previewId: courseId, assetIds: [] }])(
    "returns 409 when $action requires exam-day confirmation and forwards explicit confirmation", async command => {
      f.apply.mockRejectedValueOnce(Object.assign(new Error("请先确认本场考试已结束，再归档这次冲刺。"), { code: "CONFLICT" }));
      expect((await POST(request(command), context)).status).toBe(409);
      expect((await POST(request({ ...command, examEndedConfirmed: "true" }), context)).status).toBe(400);
      f.apply.mockResolvedValueOnce({ plan: { version: 0, selection: null, archived: null }, preview: null });
      const confirmed = { ...command, examEndedConfirmed: true };
      expect((await POST(request(confirmed), context)).status).toBe(200);
      expect(f.apply).toHaveBeenCalledTimes(2);
      expect(f.apply).toHaveBeenLastCalledWith(f.scope, courseId, confirmed);
    },
  );
});
