import { beforeEach, describe, expect, it, vi } from "vitest";
import { AgentRunServiceError } from "../../../../../../features/opening/agent-runs/agent-run-service";

const steerRun = vi.hoisted(() => vi.fn());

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
      getAgentRunService: vi.fn(() => ({ steerRun })),
    };
  },
);

import { POST } from "./route";

const RUN_ID = "33333333-3333-4333-8333-333333333333";

describe("POST /api/opening/agent-runs/[id]/steer", () => {
  beforeEach(() => {
    steerRun.mockReset();
  });

  it("steers an active run and returns 200 with updated snapshot", async () => {
    const steered = {
      run: {
        id: RUN_ID,
        workspaceId: "11111111-1111-4111-8111-111111111111",
        userId: "22222222-2222-4222-8222-222222222222",
        conversationId: "44444444-4444-4444-8444-444444444444",
        sourceTurnId: "55555555-5555-4555-8555-555555555555",
        courseId: null,
        revision: 2,
        status: "queued",
        goalSummary: "整理冲刺计划",
        steerInstruction: "改为提炼闪卡",
        parentInteractionId: "agent-run:55555555-5555-4555-8555-555555555555",
        steps: [],
        createdAt: "2026-11-30T12:00:00.000Z",
        updatedAt: "2026-11-30T12:02:00.000Z",
      },
    };
    steerRun.mockResolvedValue(steered);

    const response = await POST(
      new Request(`http://localhost/api/opening/agent-runs/${RUN_ID}/steer`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          instruction: "改为提炼闪卡",
          expectedRevision: 1,
        }),
      }),
      { params: Promise.resolve({ id: RUN_ID }) },
    );

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual(steered);
  });

  it("maps 409 revision conflicts and 403 cross-tenant errors", async () => {
    steerRun.mockRejectedValueOnce(
      new AgentRunServiceError("CONFLICT", "Revision conflict", 409),
    );
    const conflict = await POST(
      new Request(`http://localhost/api/opening/agent-runs/${RUN_ID}/steer`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ instruction: "Steer", expectedRevision: 1 }),
      }),
      { params: Promise.resolve({ id: RUN_ID }) },
    );
    expect(conflict.status).toBe(409);

    steerRun.mockRejectedValueOnce(
      new AgentRunServiceError("FORBIDDEN", "Access denied", 403),
    );
    const forbidden = await POST(
      new Request(`http://localhost/api/opening/agent-runs/${RUN_ID}/steer`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ instruction: "Steer" }),
      }),
      { params: Promise.resolve({ id: RUN_ID }) },
    );
    expect(forbidden.status).toBe(403);
  });
});
