import { describe, expect, it, vi } from "vitest";
import type { Sql, TransactionSql } from "postgres";
import { BudgetReplayError, OpeningProviderError, createOpeningProvider, copyGradingDiagnostic } from "@aistudy/ai";
import { canClaimJob, isUnknownOutcome, runJob } from "./run-job";
import * as database from "@aistudy/database";
import type { OpeningJobRecord } from "@aistudy/database";
import { createAgentStepHandler } from "../jobs/agent-step";
import { jobQueueId } from "./queue";
import { handlers, handlerForKind } from "./handlers";
import { MediaValidationError } from "../parsers/media-process";
import { BoundsExceededError } from "../parsers/docling-process";
import { PrivacyEpochError } from "./privacy-guard";

describe("opening worker runtime guards", () => {
  it("claims only queued jobs; running executions are never taken over", () => {
    expect(canClaimJob("queued")).toBe(true);
    expect(canClaimJob("running")).toBe(false);
    expect(canClaimJob("succeeded")).toBe(false);
    expect(canClaimJob("cancelled")).toBe(false);
    expect(canClaimJob("failed")).toBe(false);
    expect(canClaimJob("outcome_unknown")).toBe(false);
  });

  it("uses provider error codes for unknown outcomes", () => {
    expect(isUnknownOutcome({ code: "BUDGET_INVALID_ACTUAL" }, "agent-step")).toBe(true);
    expect(isUnknownOutcome(Object.assign(new Error("unknown cost"), { code: "GRADING_UNKNOWN_COST" }), "grade-observation")).toBe(true);
    expect(isUnknownOutcome(new Error("PROVIDER_NETWORK"))).toBe(false);
    expect(isUnknownOutcome(new OpeningProviderError("PROVIDER_TIMEOUT", "timed out"))).toBe(true);
    expect(isUnknownOutcome(new OpeningProviderError("PROVIDER_AUTH", "unauthorized"))).toBe(false);
  });

  it("finds unknown outcomes in nested causes and aggregate members", () => {
    const timeout = new OpeningProviderError("PROVIDER_TIMEOUT", "timed out");
    const wrapped = new Error("writeback failed", { cause: new AggregateError([new Error("ledger offline"), timeout]) });
    expect(isUnknownOutcome(wrapped, "agent-step")).toBe(true);
    const circular = new AggregateError([new OpeningProviderError("PROVIDER_AUTH", "unauthorized")]);
    circular.errors.push(circular);
    expect(isUnknownOutcome(circular, "agent-step")).toBe(false);
  });

  it("creates deterministic dash-safe queue IDs", () => {
    const id = jobQueueId("workspace-1", "job-2");
    expect(id).toBe("opening-ws-workspace-1-job-job-2");
    expect(id).not.toContain(":");
    expect(jobQueueId("workspace-1", "job-2")).toBe(id);
  });

  it("exposes only supported handlers and rejects unknown kinds", async () => {
    expect(Object.keys(handlers).sort()).toEqual(["agent-step", "build-course-knowledge", "compile-teaching-unit", "extract-study-actions", "grade-observation", "index-source", "parse", "parse-media", "recognize-photo-question", "remind", "retest", "tutor", "tutor-metadata"]);
    await expect(handlers.parse({} as never, {})).rejects.toThrow("not implemented until I02/T02");
    expect(() => handlerForKind("unknown")).toThrow("unknown opening job kind");
  });
});


describe("runJob workspace privacy epoch (M02-wire)", () => {
  function baseJob(over: Partial<OpeningJobRecord> = {}): OpeningJobRecord {
    return {
      id: "job-1",
      workspaceId: "ws-1",
      ownerUserId: "user-1",
      key: "k1",
      kind: "remind",
      payload: {},
      result: null,
      state: "running",
      privacyEpoch: 1,
      ...over,
    };
  }

  it.each([true, false])("returns the agent step's own commit status (%s)", async committed => {
    const job = baseJob({ kind: "agent-step" });
    const repository = { claim: vi.fn().mockResolvedValue(job), finish: vi.fn() };
    await expect(runJob(repository, job.id, async () => ({ committed }))).resolves.toBe(committed);
    expect(repository.finish).not.toHaveBeenCalled();
  });

  it("preserves unknown provider cost when privacy fences the step commit", async () => {
    const job = baseJob({ kind: "agent-step", claimToken: "token" });
    const finish = vi.fn(), finishAgentStepUnknown = vi.fn(async () => true);
    await expect(runJob({ claim: async () => job, finish, finishAgentStepUnknown }, job.id,
      async () => ({ committed: false, reason: "privacy_fenced", unknownOutcome: true }))).resolves.toBe(false);
    expect(finishAgentStepUnknown).toHaveBeenCalledExactlyOnceWith(job,
      expect.objectContaining({ outcomeUnknownNotice: expect.any(String) }));
    expect(finish).not.toHaveBeenCalled();
  });

  it("finishes an agent step with unknown cost when its first writeback rejects", async () => {
    const runId = "00000000-0000-4000-8000-000000000001";
    const payload = { stepKind: "blind_quiz", runId, runRevision: 1, stepKey: "quiz" };
    const job = baseJob({ kind: "agent-step", runId, runRevision: 1, claimToken: "token", payload });
    const tx = vi.fn(async () => [{
      revision: 1, run_epoch: job.privacyEpoch, privacy_epoch: job.privacyEpoch,
      state: "running", claim_token: job.claimToken, lease_current: true,
    }]) as unknown as TransactionSql;
    const sql = { begin: async (callback: (client: TransactionSql) => Promise<unknown>) => callback(tx) } as unknown as Sql;
    const runs = database.createOpeningAgentRunRepository(sql);
    const commitStepResult = vi.fn<typeof runs.commitStepResult>()
      .mockRejectedValueOnce(Object.assign(new Error("connection reset"), { code: "ECONNRESET" }));
    const timestamp = "2026-01-01T00:00:00.000Z";
    const runRepository = vi.spyOn(database, "createOpeningAgentRunRepository").mockReturnValue({
      ...runs, commitStepResult, getRunSnapshot: async () => ({
        id: runId, workspaceId: job.workspaceId, userId: job.ownerUserId, conversationId: "conversation-1",
        sourceTurnId: "turn-1", courseId: null, revision: 1, status: "running",
        goalSummary: "Make a quiz", steerInstruction: null, parentInteractionId: null,
        createdAt: timestamp, updatedAt: timestamp,
        steps: [{ jobId: job.id, runId, revision: 1, stepKey: "quiz", stepKind: "blind_quiz", title: "Quiz",
          state: "running", result: null, error: null, createdAt: timestamp, updatedAt: timestamp }],
      }),
    });
    const send = vi.fn(async () => ({
      text: "{}", citedChunkIds: [], candidates: [], requestId: null, inputTokens: null, outputTokens: 1,
    }));
    const handler = createAgentStepHandler({ sql, budget: database.createOpeningBudgetRepository(sql), gateway: { call: send } });
    const finish = vi.fn(), finishAgentStepUnknown = vi.fn(async () => true);

    try {
      await expect(runJob({ claim: async () => job, finish, finishAgentStepUnknown }, job.id, handler)).resolves.toBe(true);
    } finally {
      runRepository.mockRestore();
    }
    expect(send).toHaveBeenCalledTimes(1);
    expect(commitStepResult).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ state: "outcome_unknown" }));
    expect(finishAgentStepUnknown).toHaveBeenCalledExactlyOnceWith(job,
      expect.objectContaining({ outcomeUnknownNotice: expect.any(String) }));
    expect(finish).not.toHaveBeenCalled();
  });

  it.each([false, true])("stores only allowlisted grading diagnostics and fixed copy (trusted=%s)", async trusted => {
    const sensitive = "sk-secret https://private.example prompt answer rawresponse message stack";
    const error: Error = Object.assign(new Error(sensitive), { code: "GRADING_UNKNOWN_COST", diagnostic: { phase: sensitive, httpStatus: 502 }, endpoint: sensitive, key: sensitive });
    if (trusted) {
      const provider = createOpeningProvider({ baseUrl: "https://fixture.example", apiKey: sensitive, model: "fixture",
        fetchImpl: vi.fn(async () => new Response(sensitive, { status: 503 })) });
      const cause = await provider.complete({ instruction: "fixture", text: "fixture", mode: "explain", chunks: [], imageParts: [], mediaCapability: "text_only", maxOutputTokens: 64 }).catch(error => error);
      copyGradingDiagnostic(cause, error);
    }
    const finish = vi.fn(async () => true);
    await runJob({ claim: async () => baseJob({ kind: "grade-observation" }), finish }, "job-1", async () => { throw error; });
    expect(finish).toHaveBeenCalledExactlyOnceWith("job-1", "outcome_unknown", {
      error: "批改费用或发送结果尚未确认，原答案已保存，不会重复发送。",
      diagnostic: trusted ? { phase: "provider", errorClass: "OpeningProviderError", code: "PROVIDER_UNAVAILABLE", httpStatus: 503, attemptedFetch: true }
        : { phase: "admission", errorClass: "Error", code: "UNKNOWN", attemptedFetch: null },
    }, undefined);
    expect(JSON.stringify(finish.mock.calls)).not.toContain(sensitive);
  });

  it("rejects final writeback when workspace epoch bumped mid-job", async () => {
    let epoch = 1;
    const finished: Array<{ state: string; value: unknown }> = [];
    const repository = {
      claim: async () => baseJob(),
      sourcePrivacyEpoch: async () => 1,
      workspacePrivacyEpoch: async () => epoch,
      finish: async (_id: string, state: "succeeded" | "failed" | "outcome_unknown", value: unknown) => {
        finished.push({ state, value });
        return true;
      },
    };
    const ok = await runJob(repository, "job-1", async () => {
      epoch = 2;
      return { ok: true };
    });
    expect(ok).toBe(false);
    expect(finished).toEqual([
      { state: "failed", value: { error: "workspace privacy epoch changed before writeback" } },
    ]);
  });

  describe.each([
    Object.assign(new Error("could not obtain lock"), { code: "55P03" }),
    new Error("writeback connection reset"),
  ])("finish rejection: %s", finishError => {
    it.each([
      { path: "pre-dispatch epoch drift", state: "failed", value: { error: "workspace privacy epoch changed; job discarded" } },
      { path: "post-handler epoch drift", state: "failed", value: { error: "workspace privacy epoch changed before writeback" } },
      { path: "success", state: "succeeded", value: { ok: true } },
      { path: "handler error", state: "failed", value: { error: "conversion interrupted", retryable: true } },
      { path: "unknown outcome", state: "outcome_unknown", value: { error: "timed out", retryable: false } },
    ])("propagates $path rejection unchanged with one finish call", async ({ path, state, value }) => {
      const workspacePrivacyEpoch = vi.fn()
        .mockResolvedValueOnce(path === "pre-dispatch epoch drift" ? 2 : 1)
        .mockResolvedValueOnce(path === "post-handler epoch drift" ? 2 : 1);
      const finish = vi.fn().mockRejectedValue(finishError);
      const handler = vi.fn(async () => {
        if (path === "handler error") throw new Error("conversion interrupted");
        if (path === "unknown outcome") throw new OpeningProviderError("PROVIDER_TIMEOUT", "timed out", true);
        return { ok: true };
      });
      await expect(runJob({
        claim: async () => baseJob({ kind: "parse-media", claimToken: "claim-1" }),
        workspacePrivacyEpoch,
        finish,
      }, "job-1", handler)).rejects.toBe(finishError);
      expect(finish).toHaveBeenCalledTimes(1);
      expect(finish).toHaveBeenCalledWith("job-1", state, value, "claim-1");
      expect(handler).toHaveBeenCalledTimes(path === "pre-dispatch epoch drift" ? 0 : 1);
    });
  });

  it.each(["handler", "post-handler epoch lookup"])("preserves %s exception classification and finishes once", async source => {
    const finish = vi.fn().mockResolvedValue(false);
    const error = new OpeningProviderError("PROVIDER_TIMEOUT", "timed out", true);
    const workspacePrivacyEpoch = vi.fn().mockResolvedValueOnce(1).mockRejectedValueOnce(error);
    await expect(runJob({
      claim: async () => baseJob({ kind: "parse-media", claimToken: "claim-1" }),
      workspacePrivacyEpoch,
      finish,
    }, "job-1", async () => {
      if (source === "handler") throw error;
      return { ok: true };
    })).resolves.toBe(false);
    expect(finish).toHaveBeenCalledTimes(1);
    expect(finish).toHaveBeenCalledWith("job-1", "outcome_unknown", { error: "timed out", retryable: false }, "claim-1");
  });

  it("returns an unsuccessful success writeback unchanged", async () => {
    const result = { ok: true };
    const finish = vi.fn().mockResolvedValue(false);
    await expect(runJob({ claim: async () => baseJob(), finish }, "job-1", async () => result)).resolves.toBe(false);
    expect(finish).toHaveBeenCalledTimes(1);
    expect(finish).toHaveBeenCalledWith("job-1", "succeeded", result, undefined);
  });

  it("succeeds when epoch stays current", async () => {
    const finished: string[] = [];
    const repository = {
      claim: async () => baseJob({ privacyEpoch: 3 }),
      sourcePrivacyEpoch: async () => 3,
      workspacePrivacyEpoch: async () => 3,
      finish: async (_id: string, state: "succeeded" | "failed" | "outcome_unknown") => {
        finished.push(state);
        return true;
      },
    };
    expect(await runJob(repository, "job-1", async () => ({ ok: true }))).toBe(true);
    expect(finished).toEqual(["succeeded"]);
  });

  it.each([
    new BudgetReplayError({ kind: "unknown", reservationId: "r1", pendingReconcileCents: 1, reconciled: false }),
    new BudgetReplayError({ kind: "in_flight", reservationId: "r1" }),
    new OpeningProviderError("PROVIDER_ABORTED", "response interrupted", false, true),
    new OpeningProviderError("PROVIDER_RESPONSE", "response incomplete", false, true),
  ])("keeps the recognition job unknown when its ledger cannot confirm completion: %s", async error => {
    const states: string[] = [];
    await runJob({ claim: async () => baseJob({ kind: "recognize-photo-question" }),
      finish: async (_id, state) => { states.push(state); return true; } }, "job-1", async () => { throw error; });
    expect(states).toEqual(["outcome_unknown"]);
  });

  it("propagates a pre-dispatch epoch lookup failure without running or finishing the job", async () => {
    const finished: string[] = [];
    let ran = false;
    const repository = {
      claim: async () => baseJob(),
      workspacePrivacyEpoch: async (): Promise<number> => { throw new Error("connection reset"); },
      finish: async (_id: string, state: "succeeded" | "failed" | "outcome_unknown") => { finished.push(state); return true; },
    };
    await expect(runJob(repository, "job-1", async () => { ran = true; return {}; })).rejects.toThrow("connection reset");
    expect(ran).toBe(false);
    expect(finished).toEqual([]);
  });

  it("records a post-handler epoch lookup failure as that error, not as a privacy change", async () => {
    let calls = 0;
    const finished: Array<{ state: string; value: unknown }> = [];
    const repository = {
      claim: async () => baseJob(),
      workspacePrivacyEpoch: async () => { calls += 1; if (calls > 1) throw new Error("connection reset"); return 1; },
      finish: async (_id: string, state: "succeeded" | "failed" | "outcome_unknown", value: unknown) => { finished.push({ state, value }); return true; },
    };
    await runJob(repository, "job-1", async () => ({ ok: true }));
    expect(finished).toEqual([{ state: "failed", value: { error: "connection reset" } }]);
  });

  it("uses the workspace epoch for parse jobs even when source metadata is unavailable", async () => {
    const finished: string[] = [];
    const repository = {
      claim: async () => baseJob({ kind: "parse", payload: { sourceId: "source-1" }, privacyEpoch: 4 }),
      sourcePrivacyEpoch: async () => null,
      workspacePrivacyEpoch: async () => 4,
      finish: async (_id: string, state: "succeeded" | "failed" | "outcome_unknown") => {
        finished.push(state);
        return true;
      },
    };
    expect(await runJob(repository, "job-1", async () => ({ parsed: true }))).toBe(true);
    expect(finished).toEqual(["succeeded"]);
  });

  it.each([
    { error: new Error("third conversion interrupted"), state: "failed", retryable: true },
    { error: new OpeningProviderError("PROVIDER_RATE_LIMIT", "rate limited", true), state: "failed", retryable: true },
    { error: new OpeningProviderError("PROVIDER_TIMEOUT", "timed out", true), state: "outcome_unknown", retryable: false },
    { error: new OpeningProviderError("PROVIDER_NETWORK", "connection lost", true), state: "outcome_unknown", retryable: false },
    { error: new OpeningProviderError("PROVIDER_RESPONSE", "invalid response", true), state: "failed", retryable: false },
    { error: new MediaValidationError("invalid media"), state: "failed", retryable: false },
    { error: new BoundsExceededError("bounds exceeded"), state: "failed", retryable: false },
    { error: new PrivacyEpochError("excluded"), state: "failed", retryable: false },
    { error: new BudgetReplayError({ kind: "unknown", reservationId: "r1", pendingReconcileCents: 100, reconciled: false }), state: "failed", retryable: false },
  ])("records honest parse retry metadata for $error.constructor.name ($retryable)", async ({ error, state, retryable }) => {
    const finished: Array<{ state: string; value: unknown }> = [];
    await runJob({
      claim: async () => baseJob({ kind: "parse-media" }),
      finish: async (_id, nextState, value) => { finished.push({ state: nextState, value }); return true; },
    }, "job-1", async () => { throw error; });
    expect(finished).toEqual([{ state, value: { error: error.message, retryable } }]);
  });
});


describe("handlers map includes compile-teaching-unit", () => {
  it("resolves compile-teaching-unit via handlerForKind when registered", async () => {
    const { createHandlers, handlerForKind } = await import("./handlers");
    const stub = async () => ({ ok: true });
    const map = createHandlers(stub, { "compile-teaching-unit": stub });
    await expect(handlerForKind("compile-teaching-unit", map)({} as never, {})).resolves.toEqual({ ok: true });
  });
});
