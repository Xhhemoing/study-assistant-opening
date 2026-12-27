import { beforeEach, describe, expect, it, vi } from "vitest";
import { OpeningMonthlyFirewallError } from "@aistudy/ai";
import type { Sql } from "postgres";
import type { OpeningBudgetRepository, OpeningJobRecord } from "@aistudy/database";
import { createAgentStepHandler } from "./agent-step";

const snapshot = vi.hoisted(() => vi.fn());
const commitStepResult = vi.hoisted(() => vi.fn());
const executeReadTool = vi.hoisted(() => vi.fn());

vi.mock("@aistudy/database", async importOriginal => ({
  ...await importOriginal<typeof import("@aistudy/database")>(),
  createOpeningAgentRunRepository: () => ({ getRunSnapshot: snapshot, commitStepResult }),
  lockWorkspaceLearningHistory: vi.fn(async () => undefined),
  authorizeSourceModelSend: vi.fn(async (_sql: unknown, authorize: (tx: unknown) => Promise<void>, send: () => Promise<unknown>) => {
    await authorize({});
    return send();
  }),
}));

vi.mock("./agent-step-read-tools", () => ({
  executeAgentStepReadTool: (...args: unknown[]) => executeReadTool(...args),
}));

describe("agent-step execution admission and multi-round tool loop", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it.each([
    [{ revision: 2, status: "running" }, "stale_revision"],
    [{ revision: 2, status: "cancelled" }, "cancelled"],
  ])("rejects obsolete jobs before database or provider work (%o)", async (run, reason) => {
    snapshot.mockResolvedValueOnce(run);
    const call = vi.fn(), begin = vi.fn();
    const handler = createAgentStepHandler({ sql: { begin } as unknown as Sql, budget: {} as OpeningBudgetRepository, gateway: { call } });
    const job = { id: "job", workspaceId: "workspace", ownerUserId: "owner", runId: "run", runRevision: 1, claimToken: "claim" } as OpeningJobRecord;
    await expect(handler(job)).resolves.toEqual({ committed: false, reason });
    expect(begin).not.toHaveBeenCalled();
    expect(call).not.toHaveBeenCalled();
  });

  it("uses per-round independent operationIds without shared requestFamily across multi-round tool calls and disables tools on final round", async () => {
    const jobId = "11111111-1111-4111-8111-111111111111";
    const runId = "22222222-2222-4222-8222-222222222222";
    const workspaceId = "33333333-3333-4333-8333-333333333333";
    const ownerUserId = "44444444-4444-4444-8444-444444444444";

    snapshot.mockResolvedValueOnce({
      id: runId,
      revision: 1,
      status: "running",
      goalSummary: "整理我的资料为课程",
      courseId: null,
      sourceTurnId: "55555555-5555-4555-8555-555555555555",
      conversationId: "66666666-6666-4666-8666-666666666666",
      steps: [{ jobId, stepKey: "cited-answer", stepKind: "cited_answer", state: "running", title: "Cited answer" }],
    });
    commitStepResult.mockResolvedValueOnce({ committed: true, runStatus: "succeeded" });
    executeReadTool
      .mockResolvedValueOnce({
        payload: [{ id: "chunk-tool-1", source_id: "77777777-7777-4777-8777-777777777777", page: null, excerpt: "Unit 7 Theorem", name: "Math.md" }],
        addedSources: [{ id: "77777777-7777-4777-8777-777777777777", version: 1, label: "Math.md", policyRevision: 1, region: "cn-east" }],
        addedPassages: [{ id: "chunk-tool-1", sourceId: "77777777-7777-4777-8777-777777777777", sourceVersion: 1, label: "Math.md", page: null, text: "Unit 7 Theorem" }],
      })
      .mockResolvedValueOnce({ payload: [{ id: "c1", title: "Calculus" }], addedSources: [], addedPassages: [] });

    const tx = vi.fn(async () => [{
      revision: 1,
      status: "running",
      run_epoch: 0,
      privacy_epoch: 0,
      state: "running",
      claim_token: "claim-1",
      lease_current: true,
    }]);
    const sql = { begin: async <T>(fn: (client: unknown) => Promise<T>) => fn(tx) } as unknown as Sql;
    const call = vi.fn()
      .mockResolvedValueOnce({
        text: "",
        citedChunkIds: [],
        candidates: [],
        toolCalls: [{ id: "tc1", name: "search_material_content", arguments: '{"query":"Theorem"}' }],
        inputTokens: 10,
        outputTokens: 5,
        requestId: "r1",
      })
      .mockResolvedValueOnce({
        text: "",
        citedChunkIds: [],
        candidates: [],
        toolCalls: [{ id: "tc2", name: "list_courses", arguments: "{}" }],
        inputTokens: 12,
        outputTokens: 6,
        requestId: "r2",
      })
      .mockResolvedValueOnce({
        text: JSON.stringify({ summaryText: "已为你整理课程方案。", citedPassageIds: ["chunk-tool-1"] }),
        citedChunkIds: [],
        candidates: [],
        inputTokens: 15,
        outputTokens: 20,
        requestId: "r3",
      });

    const handler = createAgentStepHandler({ sql, budget: {} as OpeningBudgetRepository, gateway: { call } });
    const job = {
      id: jobId,
      workspaceId,
      ownerUserId,
      runId,
      runRevision: 1,
      claimToken: "claim-1",
      privacyEpoch: 0,
      payload: {
        stepKind: "cited_answer",
        runId,
        runRevision: 1,
        stepKey: "cited-answer",
        goalText: "整理我的资料为课程",
        sourceIds: [],
      },
    } as unknown as OpeningJobRecord;

    await expect(handler(job)).resolves.toEqual({ committed: true, runStatus: "succeeded" });
    expect(call).toHaveBeenCalledTimes(3);
    expect(call.mock.calls[0]![2]).toMatchObject({ operationId: `agent-step:${jobId}` });
    expect(call.mock.calls[0]![2]).not.toHaveProperty("requestFamily");
    expect(call.mock.calls[0]![2].input.tools?.length).toBe(16);

    expect(call.mock.calls[1]![2]).toMatchObject({ operationId: `agent-step:${jobId}:round-2`, requiredRegion: "cn-east" });
    expect(call.mock.calls[1]![2]).not.toHaveProperty("requestFamily");
    expect(call.mock.calls[1]![2].input.tools?.length).toBe(16);

    expect(call.mock.calls[2]![2]).toMatchObject({ operationId: `agent-step:${jobId}:round-3`, requiredRegion: "cn-east" });
    expect(call.mock.calls[2]![2]).not.toHaveProperty("requestFamily");
    expect(call.mock.calls[2]![2].input.tools?.length).toBe(16);
    expect(call.mock.calls[2]![2].input.toolChoice).toBe("auto");
    expect(commitStepResult).toHaveBeenCalledWith(expect.objectContaining({
      state: "succeeded",
      result: expect.objectContaining({
        citations: [expect.objectContaining({ sourceId: "77777777-7777-4777-8777-777777777777", label: "Math.md" })],
      }),
    }));
  });

  it("reports a monthly cap on a plain explanation without retrying the model", async () => {
    const runId = "22222222-2222-4222-8222-222222222222", step = { jobId: "job", stepKey: "answer", stepKind: "cited_answer" };
    snapshot.mockResolvedValueOnce({ id: runId, revision: 1, goalSummary: "讲讲SVD", steps: [step] });
    const tx = vi.fn(async () => [{ revision: 1, run_epoch: 0, privacy_epoch: 0, state: "running", claim_token: "claim", lease_current: true }]);
    const sql = { begin: async <T>(fn: (client: unknown) => Promise<T>) => fn(tx) } as unknown as Sql;
    const call = vi.fn().mockRejectedValue(new OpeningMonthlyFirewallError({ kind: "stop", reason: "bucket_cap", fallback: "unavailable" }));
    const handle = createAgentStepHandler({ sql, budget: {} as OpeningBudgetRepository, gateway: { call } });
    await handle({ id: step.jobId, runId, runRevision: 1, claimToken: "claim", privacyEpoch: 0,
      payload: { stepKind: step.stepKind, stepKey: step.stepKey, runId, runRevision: 1, mode: "explain", sourceIds: [] } } as OpeningJobRecord);
    expect(call).toHaveBeenCalledTimes(1);
    expect(commitStepResult).toHaveBeenCalledWith(expect.objectContaining({ state: "failed", result: expect.objectContaining({ summaryText: expect.stringContaining("下月") }) }));
  });
  it("supports up to 4 read-tool rounds and disables tools on round 5 finalization", async () => {
    const jobId = "11111111-1111-4111-8111-111111111111";
    const runId = "22222222-2222-4222-8222-222222222222";
    const workspaceId = "33333333-3333-4333-8333-333333333333";
    const ownerUserId = "44444444-4444-4444-8444-444444444444";

    snapshot.mockResolvedValueOnce({
      id: runId, revision: 1, status: "running", goalSummary: "诊断我的薄弱点", courseId: null,
      sourceTurnId: "55555555-5555-4555-8555-555555555555", conversationId: "66666666-6666-4666-8666-666666666666",
      steps: [{ jobId, stepKey: "cited-answer", stepKind: "cited_answer", state: "running", title: "Cited answer" }],
    });
    commitStepResult.mockResolvedValueOnce({ committed: true, runStatus: "succeeded" });
    executeReadTool.mockResolvedValue({ payload: [], addedSources: [], addedPassages: [] });
    const tx = vi.fn(async () => [{
      revision: 1, status: "running", run_epoch: 0, privacy_epoch: 0, state: "running", claim_token: "claim-4", lease_current: true,
    }]);
    const sql = { begin: async <T>(fn: (client: unknown) => Promise<T>) => fn(tx) } as unknown as Sql;
    const call = vi.fn();
    for (let i = 1; i <= 4; i += 1) {
      call.mockResolvedValueOnce({
        text: "", citedChunkIds: [], candidates: [],
        toolCalls: [{ id: `tc-${i}`, name: "list_courses", arguments: "{}" }],
        inputTokens: 10, outputTokens: 5, requestId: `r-${i}`,
      });
    }
    call.mockResolvedValueOnce({
      text: JSON.stringify({ summaryText: "已完成四轮多跳排查。", citedPassageIds: [] }),
      citedChunkIds: [], candidates: [], inputTokens: 15, outputTokens: 15, requestId: "r-5",
    });

    const handler = createAgentStepHandler({ sql, budget: {} as OpeningBudgetRepository, gateway: { call } });
    const job = {
      id: jobId, workspaceId, ownerUserId, runId, runRevision: 1, claimToken: "claim-4", privacyEpoch: 0,
      payload: { stepKind: "cited_answer", runId, runRevision: 1, stepKey: "cited-answer", goalText: "诊断我的薄弱点", sourceIds: [] },
    } as unknown as OpeningJobRecord;

    await expect(handler(job)).resolves.toEqual({ committed: true, runStatus: "succeeded" });
    expect(call).toHaveBeenCalledTimes(5);
    expect(call.mock.calls[3]![2].input.toolChoice).toBe("auto");
    expect(call.mock.calls[4]![2].input.toolChoice).toBe("none");
  });
});
