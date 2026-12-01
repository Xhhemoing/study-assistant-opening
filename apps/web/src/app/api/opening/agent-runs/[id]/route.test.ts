import { beforeEach, describe, expect, it, vi } from "vitest";
import { AgentRunServiceError } from "../../../../../features/opening/agent-runs/agent-run-service";

const getRun = vi.hoisted(() => vi.fn());

vi.mock("../../../../../features/opening/runtime", () => ({
  requireOpeningScope: vi.fn(async () => ({
    scope: {
      workspaceId: "11111111-1111-4111-8111-111111111111",
      ownerUserId: "22222222-2222-4222-8222-222222222222",
    },
    sql: {},
  })),
}));

vi.mock(
  "../../../../../features/opening/agent-runs/http",
  async (importOriginal) => {
    const actual =
      await importOriginal<
        typeof import("../../../../../features/opening/agent-runs/http")
      >();
    return {
      ...actual,
      getAgentRunService: vi.fn(() => ({ getRun })),
    };
  },
);

import { GET } from "./route";

const RUN_ID = "33333333-3333-4333-8333-333333333333";

describe("GET /api/opening/agent-runs/[id]", () => {
  beforeEach(() => {
    getRun.mockReset();
  });

  it("returns the persisted run snapshot and hydrated proposals", async () => {
    const payload = {
      run: {
        id: RUN_ID,
        workspaceId: "11111111-1111-4111-8111-111111111111",
        userId: "22222222-2222-4222-8222-222222222222",
        conversationId: "44444444-4444-4444-8444-444444444444",
        sourceTurnId: "55555555-5555-4555-8555-555555555555",
        courseId: null,
        revision: 2,
        status: "running",
        goalSummary: "整理冲刺计划",
        steerInstruction: "增加盲测",
        parentInteractionId: "agent-run:55555555-5555-4555-8555-555555555555",
        steps: [],
        createdAt: "2026-11-30T12:00:00.000Z",
        updatedAt: "2026-11-30T12:01:00.000Z",
      },
      proposals: [],
    };
    getRun.mockResolvedValue(payload);

    const response = await GET(
      new Request(`http://localhost/api/opening/agent-runs/${RUN_ID}`),
      { params: Promise.resolve({ id: RUN_ID }) },
    );

    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    await expect(response.json()).resolves.toEqual(payload);
  });

  it("maps cross-tenant 403 and missing 404 errors deterministically", async () => {
    getRun.mockRejectedValueOnce(
      new AgentRunServiceError("FORBIDDEN", "Access denied", 403),
    );
    const forbidden = await GET(
      new Request(`http://localhost/api/opening/agent-runs/${RUN_ID}`),
      { params: Promise.resolve({ id: RUN_ID }) },
    );
    expect(forbidden.status).toBe(403);
    await expect(forbidden.json()).resolves.toEqual({
      error: { code: "FORBIDDEN", message: "Access denied" },
    });

    getRun.mockRejectedValueOnce(
      new AgentRunServiceError("NOT_FOUND", "运行记录不存在。", 404),
    );
    const missing = await GET(
      new Request(`http://localhost/api/opening/agent-runs/${RUN_ID}`),
      { params: Promise.resolve({ id: RUN_ID }) },
    );
    expect(missing.status).toBe(404);
  });
});
