import { beforeEach, describe, expect, it, vi } from "vitest";

const submitTurn = vi.hoisted(() => vi.fn());
const preflightSuperAgentTurn = vi.hoisted(() => vi.fn());
const createOrReplayForSubmittedTurn = vi.hoisted(() => vi.fn());

vi.mock("../../../../features/opening/runtime", () => ({
  getTutorService: vi.fn(() => ({ submitTurn })),
  requireOpeningScope: vi.fn(async () => ({
    scope: { workspaceId: "workspace", ownerUserId: "owner" },
    sql: {},
  })),
}));

vi.mock("../../../../features/opening/agent-runs/http", () => ({
  getAgentRunService: vi.fn(() => ({
    preflightSuperAgentTurn,
    createOrReplayForSubmittedTurn,
  })),
  isOpeningAgentRunRepositoryError: vi.fn(() => false),
}));

import { POST } from "./route";

const validTurn = {
  conversationId: "11111111-1111-4111-8111-111111111111",
  text: "请解释这个概念",
  sourceIds: [],
  mode: "explain",
  clientKey: "client-key-123",
  privacy: "saved",
};

function post(body: string, contentLength?: string): Request {
  const headers = new Headers({ "content-type": "application/json" });
  if (contentLength !== undefined) headers.set("content-length", contentLength);
  return new Request("http://localhost/api/opening/turns", {
    method: "POST",
    headers,
    body,
  });
}

describe("POST /api/opening/turns request boundary", () => {
  beforeEach(() => {
    submitTurn.mockReset();
    submitTurn.mockResolvedValue({ jobId: "job-id", turnId: "turn-id" });
    preflightSuperAgentTurn.mockReset();
    preflightSuperAgentTurn.mockResolvedValue(undefined);
    createOrReplayForSubmittedTurn.mockReset();
  });

  it("rejects a Content-Length above the Opening JSON limit with the existing error shape", async () => {
    const response = await POST(post(JSON.stringify(validTurn), "131073"));

    expect(response.status).toBe(413);
    await expect(response.json()).resolves.toEqual({
      error: { code: "VALIDATION", message: "请求体过大" },
    });
    expect(submitTurn).not.toHaveBeenCalled();
  });

  it("rejects an oversized body when Content-Length is absent", async () => {
    const body = JSON.stringify({ ...validTurn, text: "x".repeat(128 * 1024) });

    const response = await POST(post(body));

    expect(response.status).toBe(413);
    expect(submitTurn).not.toHaveBeenCalled();
  });

  it("rejects an oversized body when Content-Length is misleading", async () => {
    const body = JSON.stringify({ ...validTurn, text: "x".repeat(128 * 1024) });

    const response = await POST(post(body, "1"));

    expect(response.status).toBe(413);
    expect(submitTurn).not.toHaveBeenCalled();
  });

  it("returns a validated request correlation ID", async () => {
    const correlationId = "22222222-2222-4222-8222-222222222222";

    const response = await POST(
      new Request("http://localhost/api/opening/turns", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-request-id": correlationId,
        },
        body: JSON.stringify(validTurn),
      }),
    );

    expect(response.status).toBe(201);
    await expect(response.json()).resolves.toEqual({
      jobId: "job-id",
      turnId: "turn-id",
    });
    expect(response.headers.get("x-request-id")).toBe(correlationId);
  });

  it("rejects an invalid request correlation ID", async () => {
    const response = await POST(
      new Request("http://localhost/api/opening/turns", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-request-id": "not-a-uuid",
        },
        body: JSON.stringify(validTurn),
      }),
    );

    expect(response.status).toBe(422);
    await expect(response.json()).resolves.toEqual({
      error: { code: "VALIDATION", message: "请求关联 ID 无效" },
    });
    expect(submitTurn).not.toHaveBeenCalled();
  });

  it("identifies an existing job replay so a refreshed tab does not report a new latency sample", async () => {
    submitTurn.mockResolvedValue({ jobId: "job-id", turnId: "turn-id", replayed: true });

    const response = await POST(post(JSON.stringify(validTurn)));

    expect(response.status).toBe(201);
    await expect(response.json()).resolves.toEqual({ jobId: "job-id", turnId: "turn-id", replayed: true });
  });

  it("allows a legitimate maximum contract text payload", async () => {
    const body = JSON.stringify({
      ...validTurn,
      text: "中".repeat(20_000),
      sourceIds: Array.from(
        { length: 32 },
        (_, index) => `11111111-1111-4111-8111-${String(index).padStart(12, "0")}`,
      ),
      clientKey: "k".repeat(200),
    });

    const response = await POST(post(body));

    expect(response.status).toBe(201);
    expect(response.headers.get("x-request-id")).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i,
    );
    expect(submitTurn).toHaveBeenCalledOnce();
  });

  it("triggers agentRun creation and strips superAgent before submitTurn when superAgent is true", async () => {
    const turnId = "33333333-3333-4333-8333-333333333333";
    const runSnapshot = {
      id: "44444444-4444-4444-8444-444444444444",
      workspaceId: "55555555-5555-4555-8555-555555555555",
      userId: "66666666-6666-4666-8666-666666666666",
      conversationId: validTurn.conversationId,
      sourceTurnId: turnId,
      courseId: null,
      revision: 1,
      status: "queued",
      goalSummary: validTurn.text,
      steerInstruction: null,
      parentInteractionId: `agent-run:${turnId}`,
      steps: [],
      createdAt: "2026-11-30T12:00:00.000Z",
      updatedAt: "2026-11-30T12:00:00.000Z",
    };
    submitTurn.mockResolvedValue({
      jobId: "job-id",
      turnId,
      replayed: false,
    });
    createOrReplayForSubmittedTurn.mockResolvedValue({
      run: runSnapshot,
      replayed: false,
    });

    const response = await POST(
      post(
        JSON.stringify({
          ...validTurn,
          purpose: "teach",
          querySystem: false,
          superAgent: true,
        }),
      ),
    );

    expect(response.status).toBe(201);
    expect(submitTurn).toHaveBeenCalledWith(
      { workspaceId: "workspace", ownerUserId: "owner" },
      { ...validTurn, purpose: "teach", querySystem: false },
    );
    expect(createOrReplayForSubmittedTurn).toHaveBeenCalledWith(
      { workspaceId: "workspace", ownerUserId: "owner" },
      expect.objectContaining({
        turnId,
        conversationId: validTurn.conversationId,
        text: validTurn.text,
        purpose: "teach",
        querySystem: false,
      }),
    );
    await expect(response.json()).resolves.toEqual({
      jobId: "job-id",
      turnId,
      replayed: false,
      agentRun: runSnapshot,
    });
  });

  it("forwards preflight-validated steps into createOrReplayForSubmittedTurn", async () => {
    const turnId = "33333333-3333-4333-8333-333333333333";
    const preflightSteps = [
      {
        stepKey: "system-query",
        stepKind: "system_query" as const,
        title: "查看当前学习进度与日程",
        stepInput: { goalText: validTurn.text },
      },
    ];
    const runSnapshot = {
      id: "44444444-4444-4444-8444-444444444444",
      workspaceId: "55555555-5555-4555-8555-555555555555",
      userId: "66666666-6666-4666-8666-666666666666",
      conversationId: validTurn.conversationId,
      sourceTurnId: turnId,
      courseId: null,
      revision: 1,
      status: "queued",
      goalSummary: validTurn.text,
      steerInstruction: null,
      parentInteractionId: `agent-run:${turnId}`,
      steps: [],
      createdAt: "2026-11-30T12:00:00.000Z",
      updatedAt: "2026-11-30T12:00:00.000Z",
    };
    preflightSuperAgentTurn.mockImplementationOnce(
      async (
        _scope: unknown,
        _turnBody: unknown,
        out?: { steps?: typeof preflightSteps },
      ) => {
        if (out) out.steps = preflightSteps;
      },
    );
    submitTurn.mockResolvedValueOnce({
      jobId: "job-id",
      turnId,
      replayed: false,
    });
    createOrReplayForSubmittedTurn.mockResolvedValueOnce({
      run: runSnapshot,
      replayed: false,
    });

    const response = await POST(
      post(JSON.stringify({ ...validTurn, superAgent: true })),
    );

    expect(response.status).toBe(201);
    expect(createOrReplayForSubmittedTurn).toHaveBeenCalledWith(
      { workspaceId: "workspace", ownerUserId: "owner" },
      expect.objectContaining({
        turnId,
        conversationId: validTurn.conversationId,
        steps: preflightSteps,
      }),
    );
  });

  it("aborts before submitTurn when preflightSuperAgentTurn rejects whitespace or blocked sources", async () => {
    const { AgentRunServiceError } = await import(
      "../../../../features/opening/agent-runs/agent-run-service"
    );
    preflightSuperAgentTurn.mockRejectedValueOnce(
      new AgentRunServiceError("VALIDATION", "请输入有效的学习目标或问题。", 400),
    );

    const response = await POST(
      post(JSON.stringify({ ...validTurn, text: "   ", superAgent: true })),
    );

    expect(response.status).toBe(400);
    expect(submitTurn).not.toHaveBeenCalled();
    expect(createOrReplayForSubmittedTurn).not.toHaveBeenCalled();
  });

  it("preserves legacy response shape when superAgent is false or orchestration is tutor, and validates orchestration options", async () => {
    const legacy = await POST(
      post(JSON.stringify({ ...validTurn, superAgent: false })),
    );
    expect(legacy.status).toBe(201);
    expect(submitTurn).toHaveBeenCalledWith(
      { workspaceId: "workspace", ownerUserId: "owner" },
      validTurn,
    );
    expect(createOrReplayForSubmittedTurn).not.toHaveBeenCalled();
    await expect(legacy.json()).resolves.toEqual({
      jobId: "job-id",
      turnId: "turn-id",
    });

    const tutorOrch = await POST(
      post(JSON.stringify({ ...validTurn, orchestration: "tutor" })),
    );
    expect(tutorOrch.status).toBe(201);
    expect(submitTurn).toHaveBeenLastCalledWith(
      { workspaceId: "workspace", ownerUserId: "owner" },
      validTurn,
    );
    expect(createOrReplayForSubmittedTurn).not.toHaveBeenCalled();
    await expect(tutorOrch.json()).resolves.toEqual({
      jobId: "job-id",
      turnId: "turn-id",
    });

    const turnId = "33333333-3333-4333-8333-333333333333";
    const runSnapshot = {
      id: "44444444-4444-4444-8444-444444444444",
      workspaceId: "55555555-5555-4555-8555-555555555555",
      userId: "66666666-6666-4666-8666-666666666666",
      conversationId: validTurn.conversationId,
      sourceTurnId: turnId,
      courseId: null,
      revision: 1,
      status: "queued",
      goalSummary: validTurn.text,
      steerInstruction: null,
      parentInteractionId: `agent-run:${turnId}`,
      steps: [],
      createdAt: "2026-11-30T12:00:00.000Z",
      updatedAt: "2026-11-30T12:00:00.000Z",
    };
    submitTurn.mockResolvedValueOnce({
      jobId: "job-id",
      turnId,
      replayed: false,
    });
    createOrReplayForSubmittedTurn.mockResolvedValueOnce({
      run: runSnapshot,
      replayed: false,
    });

    const superOrch = await POST(
      post(JSON.stringify({ ...validTurn, orchestration: "super_agent" })),
    );
    expect(superOrch.status).toBe(201);
    expect(submitTurn).toHaveBeenLastCalledWith(
      { workspaceId: "workspace", ownerUserId: "owner" },
      validTurn,
    );
    await expect(superOrch.json()).resolves.toEqual({
      jobId: "job-id",
      turnId,
      replayed: false,
      agentRun: runSnapshot,
    });

    submitTurn.mockClear();
    const invalidOrch = await POST(
      post(JSON.stringify({ ...validTurn, orchestration: "unknown" })),
    );
    expect(invalidOrch.status).toBe(422);
    expect(submitTurn).not.toHaveBeenCalled();

    const conflictingOrch = await POST(
      post(
        JSON.stringify({
          ...validTurn,
          orchestration: "tutor",
          superAgent: true,
        }),
      ),
    );
    expect(conflictingOrch.status).toBe(422);
    expect(submitTurn).not.toHaveBeenCalled();

    const bad = await POST(
      post(JSON.stringify({ ...validTurn, superAgent: "yes" })),
    );
    expect(bad.status).toBe(422);
    await expect(bad.json()).resolves.toMatchObject({
      error: { code: "VALIDATION" },
    });
    expect(submitTurn).not.toHaveBeenCalled();
  });
});
