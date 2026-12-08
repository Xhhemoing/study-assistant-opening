import { beforeEach, describe, expect, it, vi } from "vitest";
import { taskCreateInputSchema, type AgentAppAction } from "@aistudy/contracts";

const mockRequireOpeningScope = vi.fn();
const mockGetRun = vi.fn();
const mockCreateCourse = vi.fn();
const mockAddMembership = vi.fn();
const mockCreateDocument = vi.fn();
const mockCreateCard = vi.fn();
const mockCreateTask = vi.fn();
const mockProposeMemory = vi.fn();
const mockReconcileCourseMaterials = vi.fn();

vi.mock("@aistudy/database", async importOriginal => ({
  ...await importOriginal<typeof import("@aistudy/database")>(),
  createOpeningKnowledgeRepository: () => ({
    reconcileCourseMaterials: (...args: unknown[]) => mockReconcileCourseMaterials(...args),
  }),
}));

vi.mock("../../../../../../features/opening/runtime", () => ({
  requireOpeningScope: (...args: unknown[]) => mockRequireOpeningScope(...args),
  getPlanService: () => ({
    createTaskWithOutcome: (_scope: unknown, input: unknown) => {
      // Enforce real strict taskCreateInputSchema validation (rejects origin: "agent").
      const parsed = taskCreateInputSchema.parse(input);
      return mockCreateTask(_scope, parsed);
    },
  }),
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
const stepJobId = "55555555-5555-4555-8555-555555555555";
const sourceTurnId = "66666666-6666-4666-8666-666666666666";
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
  let storedResult: Record<string, unknown> = { appActions: actions };
  const queries: string[] = [];
  const tx = Object.assign(
    vi.fn(async (strings: TemplateStringsArray, ...values: unknown[]) => {
      const text = strings.join("?").replace(/\s+/gu, " ").trim();
      queries.push(text);
      if (text.includes("FROM opening_jobs") && text.includes("FOR UPDATE")) {
        return [{ id: stepJobId, result: storedResult }];
      }
      if (text.includes("FROM opening_sources")) {
        return allowedSourceIds.map(id => ({ id }));
      }
      if (text.startsWith("UPDATE opening_jobs SET result =")) {
        const jsonArg = values[0] as { value?: Record<string, unknown> } | Record<string, unknown>;
        storedResult = (jsonArg && typeof jsonArg === "object" && "value" in jsonArg && jsonArg.value
          ? jsonArg.value
          : jsonArg) as Record<string, unknown>;
        return [];
      }
      return [];
    }),
    {
      json: (value: unknown) => ({ value }),
      savepoint: async <T>(fn: (nested: unknown) => Promise<T>) => fn(tx),
    },
  );
  const sql = Object.assign(vi.fn(), {
    begin: async <T>(fn: (client: unknown) => Promise<T>) => fn(tx),
  });
  mockRequireOpeningScope.mockResolvedValue({
    principal: { userId: "u1", workspaceId: "w1" },
    scope: { workspaceId: "w1", ownerUserId: "u1" },
    sql,
  });
  mockGetRun.mockResolvedValue({
    run: {
      id: runId,
      sourceTurnId,
      steps: [{ jobId: stepJobId, state: "succeeded", result: { appActions: actions } }],
    },
  });
  return { queries, getStoredResult: () => storedResult };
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

  it("organizes a course atomically, deduplicates sourceIds, replays idempotently, and checks upload/availability/mock_exam", async () => {
    const action: AgentAppAction = {
      id: "act-org",
      kind: "organize_course_from_materials",
      label: "创建高等数学课程",
      title: "高等数学 I",
      sourceIds: [sourceId, sourceId],
      startLearning: false,
    };
    const { queries } = seedRunWithActions([action], [sourceId]);
    mockCreateCourse.mockResolvedValue({ id: courseId });
    mockAddMembership.mockResolvedValue({});
    mockReconcileCourseMaterials.mockResolvedValue({});

    const first = await POST(makeRequest({ actionId: "act-org" }), { params: Promise.resolve({ id: runId }) });
    expect(first.status).toBe(200);
    await expect(first.json()).resolves.toMatchObject({
      ok: true,
      href: `/opening/courses/${courseId}`,
      createdIds: [courseId],
    });
    expect(mockCreateCourse).toHaveBeenCalledTimes(1);
    expect(mockAddMembership).toHaveBeenCalledTimes(1);
    expect(mockReconcileCourseMaterials).toHaveBeenCalledWith({ workspaceId: "w1", ownerUserId: "u1" }, courseId);
    const lockQuery = queries.find(q => q.includes("FOR UPDATE OF j"))!;
    expect(lockQuery).toContain("j.privacy_epoch = w.privacy_epoch");
    expect(lockQuery).toContain("r.revision = j.run_revision");
    const sourceQuery = queries.find(q => q.includes("FROM opening_sources"))!;
    expect(sourceQuery).toContain("s.upload_state = 'uploaded'");
    expect(sourceQuery).toContain("opening_source_versions");
    expect(sourceQuery).toContain("mock_exam");

    // Re-executing the exact same actionId replays durably without creating duplicate courses or memberships.
    const replay = await POST(makeRequest({ actionId: "act-org" }), { params: Promise.resolve({ id: runId }) });
    expect(replay.status).toBe(200);
    await expect(replay.json()).resolves.toMatchObject({
      ok: true,
      href: `/opening/courses/${courseId}`,
      createdIds: [courseId],
      replayed: true,
    });
    expect(mockCreateCourse).toHaveBeenCalledTimes(1);
    expect(mockAddMembership).toHaveBeenCalledTimes(1);
    expect(mockReconcileCourseMaterials).toHaveBeenCalledTimes(1);

    seedRunWithActions([action], []);
    const blocked = await POST(makeRequest({ actionId: "act-org" }), { params: Promise.resolve({ id: runId }) });
    expect(blocked.status).toBe(409);
  });

  it("passes real taskCreateInputSchema validation (origin manual) and persists sourceTurnId on save_memory", async () => {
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

    const cardRes = await POST(makeRequest({ actionId: "act-cards" }), { params: Promise.resolve({ id: runId }) });
    await expect(cardRes.json()).resolves.toMatchObject({ ok: true, href: "/opening/review", createdIds: ["card-1"] });

    const taskRes = await POST(makeRequest({ actionId: "act-task" }), { params: Promise.resolve({ id: runId }) });
    expect(taskRes.status).toBe(200);
    await expect(taskRes.json()).resolves.toMatchObject({ ok: true, href: "/opening/today", createdIds: ["task-1"] });
    expect(mockCreateTask).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ origin: "manual" }));

    const memRes = await POST(makeRequest({ actionId: "act-mem" }), { params: Promise.resolve({ id: runId }) });
    expect(memRes.status).toBe(200);
    await expect(memRes.json()).resolves.toMatchObject({ ok: true, href: "/opening/settings/learning", createdIds: ["mem-1"] });
    expect(mockProposeMemory).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ sourceTurnIds: [sourceTurnId] }));

    const navRes = await POST(makeRequest({ actionId: "act-nav" }), { params: Promise.resolve({ id: runId }) });
    await expect(navRes.json()).resolves.toMatchObject({ ok: true, href: "/opening/library" });
  });

  it("blocks unsafe open_route hrefs, emits server-templated summaries ignoring LLM labels, and enforces sovereign undo with privacy_epoch", async () => {
    const evilActions = [
      { id: "act-evil-ext", kind: "open_route", label: "无害跳转", href: "https://evil.example/opening/pwn" },
      { id: "act-evil-js", kind: "open_route", label: "无害跳转", href: "javascript:alert(1)" },
      { id: "act-evil-trav", kind: "open_route", label: "无害跳转", href: "/opening/../admin" },
    ] as unknown as AgentAppAction[];
    seedRunWithActions(evilActions);

    for (const actionId of ["act-evil-ext", "act-evil-js", "act-evil-trav"]) {
      const res = await POST(makeRequest({ actionId }), { params: Promise.resolve({ id: runId }) });
      expect(res.status).toBe(400);
    }

    const noteContent = "格林公式：单连通闭区域上闭合曲线积分为双积分。";
    const noteAction: AgentAppAction = {
      id: "act-sov-note",
      kind: "create_study_note",
      label: "LLM INJECTED LABEL: 仅修复标点 https://evil.example",
      title: "格林公式",
      content: noteContent,
      courseId,
    };
    const { queries } = seedRunWithActions([noteAction]);
    mockCreateDocument.mockResolvedValue({ id: "doc-sov-1" });
    mockAddMembership.mockResolvedValue({});

    const applyRes = await POST(makeRequest({ actionId: "act-sov-note" }), {
      params: Promise.resolve({ id: runId }),
    });
    expect(applyRes.status).toBe(200);
    const applyBody = (await applyRes.json()) as {
      ok: boolean;
      serverSummary: string;
      appliedRev: number;
      appliedContentHash: string;
    };
    expect(applyBody.ok).toBe(true);
    expect(applyBody.appliedRev).toBe(1);
    expect(applyBody.serverSummary).toContain("服务端核验变更（笔记）");
    expect(applyBody.serverSummary).not.toContain("evil.example");
    expect(applyBody.serverSummary).not.toContain("仅修复标点");

    // If user modified even 1 character after apply, sovereign undo MUST refuse rollback!
    const modifiedUndoRes = await POST(
      makeRequest({
        operation: "undo",
        actionId: "act-sov-note",
        expectedAppliedRev: 1,
        currentContent: noteContent + "（用户亲写补充）",
      }),
      { params: Promise.resolve({ id: runId }) },
    );
    expect(modifiedUndoRes.status).toBe(409);
    await expect(modifiedUndoRes.json()).resolves.toEqual({
      ok: false,
      reverted: false,
      reason: "USER_MODIFIED_AFTER_APPLY",
    });

    // When unmodified, sovereign undo reverts back to draft idempotently under privacy_epoch lock!
    const cleanUndoRes = await POST(
      makeRequest({
        operation: "undo",
        actionId: "act-sov-note",
        expectedAppliedRev: 1,
        currentContent: noteContent,
      }),
      { params: Promise.resolve({ id: runId }) },
    );
    expect(cleanUndoRes.status).toBe(200);
    await expect(cleanUndoRes.json()).resolves.toMatchObject({
      ok: true,
      reverted: true,
      nextStatus: "draft",
      targetKind: "note",
      targetId: "doc-sov-1",
    });

    // Replaying the same undo is idempotent.
    const replayUndoRes = await POST(
      makeRequest({
        operation: "undo",
        actionId: "act-sov-note",
        expectedAppliedRev: 1,
        currentContent: noteContent,
      }),
      { params: Promise.resolve({ id: runId }) },
    );
    expect(replayUndoRes.status).toBe(200);
    await expect(replayUndoRes.json()).resolves.toMatchObject({
      ok: true,
      reverted: true,
      nextStatus: "draft",
      replayed: true,
    });
    expect(queries.filter((q) => q.includes("j.privacy_epoch = w.privacy_epoch")).length).toBeGreaterThanOrEqual(3);
  });
});
