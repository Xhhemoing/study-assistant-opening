import { beforeEach, describe, expect, it, vi } from "vitest";
import { AgentRunServiceError } from "../../../../../../features/opening/agent-runs/agent-run-service";

const cancelRun = vi.hoisted(() => vi.fn());

vi.mock("../../../../../../features/opening/runtime", () => ({
  requireOpeningScope: vi.fn(async () => ({
    scope: {
      workspaceId: "11111111-1111-4111-8111-111111111111",
      ownerUserId: "22222222-2222-4222-8222-222222222222",
    },
    sql: {},
  })),
}));

vi.mock(
  "../../../../../../features/opening/agent-runs/http",
  async (importOriginal) => {
    const actual =
      await importOriginal<
        typeof import("../../../../../../features/opening/agent-runs/http")
      >();
    return {
      ...actual,
      getAgentRunService: vi.fn(() => ({ cancelRun })),
    };
  },
);

import { POST } from "./route";

const RUN_ID = "33333333-3333-4333-8333-333333333333";

describe("POST /api/opening/agent-runs/[id]/cancel", () => {
  beforeEach(() => {
    cancelRun.mockReset();
  });

  it("accepts both empty request bodies and expectedRevision JSON payloads", async () => {
    const cancelled = {
      run: {
        id: RUN_ID,
        workspaceId: "11111111-1111-4111-8111-111111111111",
        userId: "22222222-2222-4222-8222-222222222222",
        conversationId: "44444444-4444-4444-8444-444444444444",
        sourceTurnId: "55555555-5555-4555-8555-555555555555",
        courseId: null,
        revision: 2,
        status: "cancelled",
        goalSummary: "整理冲刺计划",
        steerInstruction: null,
        parentInteractionId: "agent-run:55555555-5555-4555-8555-555555555555",
        steps: [],
        createdAt: "2026-11-30T12:00:00.000Z",
        updatedAt: "2026-11-30T12:02:00.000Z",
      },
      replayed: false,
    };
    cancelRun.mockResolvedValue(cancelled);

    const emptyBodyRes = await POST(
      new Request(`http://localhost/api/opening/agent-runs/${RUN_ID}/cancel`, {
        method: "POST",
      }),
      { params: Promise.resolve({ id: RUN_ID }) },
    );
    expect(emptyBodyRes.status).toBe(200);
    expect(cancelRun).toHaveBeenCalledWith(expect.any(Object), RUN_ID, {});
    await expect(emptyBodyRes.json()).resolves.toEqual(cancelled);

    const jsonBodyRes = await POST(
      new Request(`http://localhost/api/opening/agent-runs/${RUN_ID}/cancel`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ expectedRevision: 1 }),
      }),
      { params: Promise.resolve({ id: RUN_ID }) },
    );
    expect(jsonBodyRes.status).toBe(200);
    expect(cancelRun).toHaveBeenLastCalledWith(expect.any(Object), RUN_ID, {
      expectedRevision: 1,
    });
  });

  it("maps 409 expectedRevision conflicts and 403 cross-tenant errors", async () => {
    cancelRun.mockRejectedValueOnce(
      new AgentRunServiceError("CONFLICT", "Revision conflict", 409),
    );
    const conflict = await POST(
      new Request(`http://localhost/api/opening/agent-runs/${RUN_ID}/cancel`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ expectedRevision: 99 }),
      }),
      { params: Promise.resolve({ id: RUN_ID }) },
    );
    expect(conflict.status).toBe(409);

    cancelRun.mockRejectedValueOnce(
      new AgentRunServiceError("FORBIDDEN", "Access denied", 403),
    );
    const forbidden = await POST(
      new Request(`http://localhost/api/opening/agent-runs/${RUN_ID}/cancel`, {
        method: "POST",
      }),
      { params: Promise.resolve({ id: RUN_ID }) },
    );
    expect(forbidden.status).toBe(403);
  });
});
