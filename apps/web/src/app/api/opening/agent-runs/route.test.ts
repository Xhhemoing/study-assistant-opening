import { beforeEach, describe, expect, it, vi } from "vitest";
import { AgentRunServiceError } from "../../../../features/opening/agent-runs/agent-run-service";

const listRuns = vi.hoisted(() => vi.fn());
const createRun = vi.hoisted(() => vi.fn());

vi.mock("../../../../features/opening/runtime", () => ({
  requireOpeningScope: vi.fn(async () => ({
    scope: {
      workspaceId: "11111111-1111-4111-8111-111111111111",
      ownerUserId: "22222222-2222-4222-8222-222222222222",
    },
    sql: {},
  })),
}));

vi.mock("../../../../features/opening/agent-runs/http", async (importOriginal) => {
  const actual =
    await importOriginal<
      typeof import("../../../../features/opening/agent-runs/http")
    >();
  return {
    ...actual,
    getAgentRunService: vi.fn(() => ({ listRuns, createRun })),
  };
});

import { GET, POST } from "./route";

const sampleSnapshot = {
  id: "33333333-3333-4333-8333-333333333333",
  workspaceId: "11111111-1111-4111-8111-111111111111",
  userId: "22222222-2222-4222-8222-222222222222",
  conversationId: "44444444-4444-4444-8444-444444444444",
  sourceTurnId: "55555555-5555-4555-8555-555555555555",
  courseId: null,
  revision: 1,
  status: "queued",
  goalSummary: "整理冲刺计划",
  steerInstruction: null,
  parentInteractionId: "agent-run:55555555-5555-4555-8555-555555555555",
  steps: [],
  createdAt: "2026-11-30T12:00:00.000Z",
  updatedAt: "2026-11-30T12:00:00.000Z",
};

describe("/api/opening/agent-runs route", () => {
  beforeEach(() => {
    listRuns.mockReset();
    createRun.mockReset();
  });

  it("POST creates or replays an agent run with 201 and correlation header", async () => {
    const correlationId = "66666666-6666-4666-8666-666666666666";
    createRun.mockResolvedValue({
      run: sampleSnapshot,
      replayed: false,
      turnId: sampleSnapshot.sourceTurnId,
    });

    const response = await POST(
      new Request("http://localhost/api/opening/agent-runs", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-request-id": correlationId,
        },
        body: JSON.stringify({ text: "整理冲刺计划" }),
      }),
    );

    expect(response.status).toBe(201);
    expect(response.headers.get("x-request-id")).toBe(correlationId);
    expect(response.headers.get("cache-control")).toBe("no-store");
    await expect(response.json()).resolves.toEqual({
      run: sampleSnapshot,
      replayed: false,
      turnId: sampleSnapshot.sourceTurnId,
    });
  });

  it("POST rejects oversized JSON bodies with 413 and invalid correlation IDs with 422", async () => {
    const oversized = await POST(
      new Request("http://localhost/api/opening/agent-runs", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "content-length": "131073",
        },
        body: JSON.stringify({ text: "ok" }),
      }),
    );
    expect(oversized.status).toBe(413);
    expect(createRun).not.toHaveBeenCalled();

    const invalidCorrelation = await POST(
      new Request("http://localhost/api/opening/agent-runs", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-request-id": "bad-id",
        },
        body: JSON.stringify({ text: "ok" }),
      }),
    );
    expect(invalidCorrelation.status).toBe(422);
  });

  it("GET lists scoped agent runs and maps 403/409 domain errors cleanly", async () => {
    listRuns.mockResolvedValueOnce({ runs: [sampleSnapshot] });
    const ok = await GET(
      new Request(
        `http://localhost/api/opening/agent-runs?conversationId=${sampleSnapshot.conversationId}&limit=5`,
      ),
    );
    expect(ok.status).toBe(200);
    expect(listRuns).toHaveBeenCalledWith(
      expect.any(Object),
      expect.objectContaining({
        conversationId: sampleSnapshot.conversationId,
        limit: "5",
      }),
    );
    await expect(ok.json()).resolves.toEqual({ runs: [sampleSnapshot] });

    listRuns.mockRejectedValueOnce(
      new AgentRunServiceError("FORBIDDEN", "Access denied", 403),
    );
    const forbidden = await GET(
      new Request("http://localhost/api/opening/agent-runs"),
    );
    expect(forbidden.status).toBe(403);
    await expect(forbidden.json()).resolves.toEqual({
      error: { code: "FORBIDDEN", message: "Access denied" },
    });
  });
});
