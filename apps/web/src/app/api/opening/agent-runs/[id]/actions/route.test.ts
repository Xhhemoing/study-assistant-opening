import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AgentAppAction } from "@aistudy/contracts";

const mockRequireOpeningScope = vi.fn();
const mockGetRun = vi.fn();
const mockCreateCourse = vi.fn();
const mockAddMembership = vi.fn();
const mockCreateDocument = vi.fn();
const mockCreateCard = vi.fn();
const mockCreateTask = vi.fn();
const mockProposeMemory = vi.fn();

vi.mock("../../../../../../features/opening/runtime", () => ({
  requireOpeningScope: (...args: unknown[]) => mockRequireOpeningScope(...args),
  getPlanService: () => ({ createTaskWithOutcome: (...args: unknown[]) => mockCreateTask(...args) }),
}));
vi.mock("../../../../../../features/opening/agent-runs/http", () => ({
  requestAgentCorrelationId: () => "req-test-1",
  getAgentRunService: () => ({ getRun: (...args: unknown[]) => mockGetRun(...args) }),
  agentRunErrorResponse: (error: unknown) => {
    const code = (error as { code?: string })?.code ?? "INTERNAL";
    const status = code === "CONFLICT" ? 409 : code === "UNAUTHENTICATED" ? 401 : 500;
    return Response.json({ error: { code, message: error instanceof Error ? error.message : "error" } }, { status });
  },
}));
vi.mock("../../../../../../features/auth/service", () => ({
  createCourseForPrincipal: (...args: unknown[]) => mockCreateCourse(...args),
  addMembershipForPrincipal: (...args: unknown[]) => mockAddMembership(...args),
  createDocumentForPrincipal: (...args: unknown[]) => mockCreateDocument(...args),
}));
vi.mock("../../../../../../features/review/review-service", () => ({
  createCardForPrincipal: (...args: unknown[]) => mockCreateCard(...args),
}));
vi.mock("../../../../../../server/runtime", () => ({ getAuthRuntime: () => ({}) }));
vi.mock("../../../../../../features/opening/memory/memory-service", () => ({
  createOpeningMemoryService: () => ({ propose: (...args: unknown[]) => mockProposeMemory(...args) }),
}));

import { POST } from "./route";

const runId = "11111111-1111-4111-8111-111111111111";
const sourceId = "22222222-2222-4222-8222-222222222222";
const courseId = "33333333-3333-4333-8333-333333333333";

function makeRequest(body: unknown, origin = "http://localhost:3000") {
  return new Request(`http://localhost:3000/api/opening/agent-runs/${runId}/actions`, {
    method: "POST",
    headers: { "content-type": "application/json", origin },
    body: JSON.stringify(body),
  });
}

function seedRunWithActions(actions: AgentAppAction[], allowedSourceIds: string[] = [sourceId]) {
  const sql = vi.fn(async () => allowedSourceIds.map(id => ({ id })));
  mockRequireOpeningScope.mockResolvedValue({
    principal: { userId: "u1", workspaceId: "w1" },
    scope: { workspaceId: "w1", ownerUserId: "u1" },
    sql,
  });
  mockGetRun.mockResolvedValue({
    run: {
      id: runId,
      steps: [{ state: "succeeded", result: { appActions: actions } }],
    },
  });
}

describe("POST /api/opening/agent-runs/[id]/actions", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("rejects cross-origin requests with 403", async () => {
    const response = await POST(makeRequest({ actionId: "a1" }, "https://evil.example"), { params: Promise.resolve({ id: runId }) });
    expect(response.status).toBe(403);
  });

  it("rejects unverified action IDs with 409 conflict", async () => {
    seedRunWithActions([]);
    const response = await POST(makeRequest({ actionId: "missing" }), { params: Promise.resolve({ id: runId }) });
    expect(response.status).toBe(409);
  });

  it("organizes a course from verified workspace materials and blocks privacy-excluded sources", async () => {
    const action: AgentAppAction = {
      id: "act-org",
      kind: "organize_course_from_materials",
      label: "创建高等数学课程",
      title: "高等数学 I",
      sourceIds: [sourceId],
    };
    seedRunWithActions([action], [sourceId]);
    mockCreateCourse.mockResolvedValue({ id: courseId });
    mockAddMembership.mockResolvedValue({});

    const ok = await POST(makeRequest({ actionId: "act-org" }), { params: Promise.resolve({ id: runId }) });
    expect(ok.status).toBe(200);
    await expect(ok.json()).resolves.toMatchObject({
      ok: true,
      href: `/opening/courses/${courseId}/study`,
      createdIds: [courseId],
    });
    expect(mockAddMembership).toHaveBeenCalledWith(expect.anything(), expect.anything(), courseId, expect.objectContaining({ assetType: "source", assetId: sourceId }));

    seedRunWithActions([action], []);
    const blocked = await POST(makeRequest({ actionId: "act-org" }), { params: Promise.resolve({ id: runId }) });
    expect(blocked.status).toBe(409);
  });

  it("creates study notes (with optional course link), review cards, study tasks, and pending memories targeting valid routes", async () => {
    const actions: AgentAppAction[] = [
      { id: "act-note", kind: "create_study_note", label: "保存笔记", title: "极限定理", content: "内容", courseId },
      { id: "act-cards", kind: "create_review_cards", label: "保存卡片", cards: [{ front: "Q1", back: "A1" }], courseId },
      { id: "act-task", kind: "create_study_task", label: "加入计划", title: "复习第 7 单元", minutes: 30, courseId },
      { id: "act-mem", kind: "save_memory", label: "保存记忆", text: "偏好先看例题" },
      { id: "act-nav", kind: "open_route", label: "前往资料库", href: "/opening/library" },
    ];
    seedRunWithActions(actions);
    mockCreateDocument.mockResolvedValue({ id: "doc-1" });
    mockAddMembership.mockResolvedValue({});
    mockCreateCard.mockResolvedValue({ card: { id: "card-1" } });
    mockCreateTask.mockResolvedValue({ task: { id: "task-1" } });
    mockProposeMemory.mockResolvedValue({ id: "mem-1" });

    const noteRes = await POST(makeRequest({ actionId: "act-note" }), { params: Promise.resolve({ id: runId }) });
    expect(noteRes.status).toBe(200);
    await expect(noteRes.json()).resolves.toMatchObject({ ok: true, href: "/opening/library/doc-1" });
    expect(mockAddMembership).toHaveBeenCalledWith(expect.anything(), expect.anything(), courseId, expect.objectContaining({ assetType: "document", assetId: "doc-1" }));

    const cardRes = await POST(makeRequest({ actionId: "act-cards" }), { params: Promise.resolve({ id: runId }) });
    await expect(cardRes.json()).resolves.toMatchObject({ ok: true, href: "/opening/review", createdIds: ["card-1"] });

    const taskRes = await POST(makeRequest({ actionId: "act-task" }), { params: Promise.resolve({ id: runId }) });
    await expect(taskRes.json()).resolves.toMatchObject({ ok: true, href: "/opening/today", createdIds: ["task-1"] });

    const memRes = await POST(makeRequest({ actionId: "act-mem" }), { params: Promise.resolve({ id: runId }) });
    await expect(memRes.json()).resolves.toMatchObject({ ok: true, href: "/opening/settings/learning", createdIds: ["mem-1"] });

    const navRes = await POST(makeRequest({ actionId: "act-nav" }), { params: Promise.resolve({ id: runId }) });
    await expect(navRes.json()).resolves.toMatchObject({ ok: true, href: "/opening/library" });
  });
});
