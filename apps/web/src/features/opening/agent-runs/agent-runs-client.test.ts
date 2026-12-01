import { describe, expect, it, vi } from "vitest";
import type { AgentRunSnapshot } from "@aistudy/contracts";
import { AgentRunApiError, createAgentRunsClient } from "./agent-runs-client";

const RUN_ID = "11111111-1111-4111-8111-111111111111";
const WORKSPACE_ID = "22222222-2222-4222-8222-222222222222";
const USER_ID = "33333333-3333-4333-8333-333333333333";
const CONV_ID = "44444444-4444-4444-8444-444444444444";
const TURN_ID = "55555555-5555-4555-8555-555555555555";
const JOB_ID = "66666666-6666-4666-8666-666666666666";
const NOW = "2026-11-30T12:00:00.000Z";

const sampleRun: AgentRunSnapshot = {
  id: RUN_ID,
  workspaceId: WORKSPACE_ID,
  userId: USER_ID,
  conversationId: CONV_ID,
  sourceTurnId: TURN_ID,
  courseId: null,
  revision: 1,
  status: "queued",
  goalSummary: "整理冲刺计划",
  steerInstruction: null,
  parentInteractionId: `agent-run:${TURN_ID}`,
  createdAt: NOW,
  updatedAt: NOW,
  steps: [
    {
      jobId: JOB_ID,
      runId: RUN_ID,
      revision: 1,
      stepKey: "sprint-draft",
      stepKind: "sprint_draft",
      title: "整理备考冲刺计划",
      state: "queued",
      result: null,
      error: null,
      createdAt: NOW,
      updatedAt: NOW,
    },
  ],
};

describe("agent-runs-client", () => {
  it("calls create, list, get, steer, and cancel endpoints with schema validation", async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        Response.json(
          { run: sampleRun, replayed: false, turnId: TURN_ID, jobId: JOB_ID },
          { status: 201 },
        ),
      )
      .mockResolvedValueOnce(
        Response.json({ runs: [sampleRun] }, { status: 200 }),
      )
      .mockResolvedValueOnce(
        Response.json({ run: sampleRun, proposals: [] }, { status: 200 }),
      )
      .mockResolvedValueOnce(
        Response.json(
          {
            run: {
              ...sampleRun,
              revision: 2,
              steerInstruction: "改为生成闪卡",
            },
          },
          { status: 200 },
        ),
      )
      .mockResolvedValueOnce(
        Response.json(
          {
            run: { ...sampleRun, revision: 3, status: "cancelled", steps: [] },
            replayed: false,
          },
          { status: 200 },
        ),
      );

    const client = createAgentRunsClient(fetchMock);
    const created = await client.createRun({ text: "整理冲刺计划" });
    expect(created.run.id).toBe(RUN_ID);
    expect(created.jobId).toBe(JOB_ID);

    const listed = await client.listRuns({ conversationId: CONV_ID, limit: 10 });
    expect(listed.runs).toHaveLength(1);
    expect(fetchMock.mock.calls[1]?.[0]).toBe(
      `/api/opening/agent-runs?conversationId=${CONV_ID}&limit=10`,
    );

    const detail = await client.getRun(RUN_ID);
    expect(detail.run.id).toBe(RUN_ID);
    expect(detail.proposals).toEqual([]);

    const steered = await client.steerRun(RUN_ID, {
      instruction: "改为生成闪卡",
      expectedRevision: 1,
    });
    expect(steered.run.revision).toBe(2);

    const cancelled = await client.cancelRun(RUN_ID, { expectedRevision: 2 });
    expect(cancelled.run.status).toBe("cancelled");
  });

  it("throws AgentRunApiError with server code and status on non-OK responses", async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(
      Response.json(
        { error: { code: "FORBIDDEN", message: "Access denied" } },
        { status: 403 },
      ),
    );
    const client = createAgentRunsClient(fetchMock);
    await expect(client.getRun(RUN_ID)).rejects.toMatchObject({
      name: "AgentRunApiError",
      status: 403,
      code: "FORBIDDEN",
    } satisfies Partial<AgentRunApiError>);
  });
});
