import { describe, expect, it } from "vitest";
import type { Sql } from "postgres";
import {
  createOpeningAgentRunRepository,
  normalizeStepPayloadForJsonb,
  OpeningAgentRunError,
  syncAgentRunStatus,
} from "./opening-agent-runs";

const scope = { workspaceId: "74dd3d36-fc4c-49be-9ab2-f21c1a6e18a1", ownerUserId: "750c3422-8727-4421-a062-b5af614999a1" };
describe("agent run mutation inputs", () => {
  const repo = createOpeningAgentRunRepository({} as Sql);
  it.each([
    { runId: "invalid", expectedRevision: 1 },
    { runId: scope.workspaceId, expectedRevision: 0 },
    { runId: scope.workspaceId, expectedRevision: 1.5 },
  ])("validates fan-out identity before opening a transaction: %j", async identity => {
    await expect(repo.enqueueStepsForRevision(scope, { ...identity, steps: [] }))
      .rejects.toMatchObject({ code: "VALIDATION" });
  });
  it("reports typed validation errors before creating a transaction", async () => {
    const input = { conversationId: scope.workspaceId, sourceTurnId: scope.ownerUserId, goalSummary: " " };
    await expect(repo.createOrReplayRun(scope, input)).rejects.toBeInstanceOf(OpeningAgentRunError);
    await expect(repo.createOrReplayRun(scope, input)).rejects.toMatchObject({ code: "VALIDATION" });
  });
  it("rejects steering or cancellation with invalid revision values", async () => {
    await expect(repo.steerRun(scope, { runId: scope.workspaceId, instruction: "next", expectedRevision: 1.5 }))
      .rejects.toMatchObject({ code: "VALIDATION" });
    await expect(repo.cancelRun(scope, { runId: scope.workspaceId, expectedRevision: 0 }))
      .rejects.toMatchObject({ code: "VALIDATION" });
  });

  it("retires pending and failed outbox rows when cancelling an active run", async () => {
    const calls: string[] = [];
    const run = {
      id: scope.ownerUserId,
      revision: 1,
      status: "running",
      privacy_epoch: 0,
      workspace_id: scope.workspaceId,
      user_id: scope.ownerUserId,
      conversation_id: scope.workspaceId,
      source_turn_id: scope.ownerUserId,
      course_id: null,
      goal_summary: "Practice",
      steer_instruction: null,
      parent_interaction_id: null,
      context_json: {},
      created_at: new Date("2026-01-01T00:00:00.000Z"),
      updated_at: new Date("2026-01-01T00:00:00.000Z"),
    };
    const sql = ((strings: TemplateStringsArray, ..._values: unknown[]) => {
      const query = strings.join("?");
      calls.push(query);
      if (query.includes("SELECT id FROM workspaces WHERE id=? AND owner_user_id=?")) return Promise.resolve([{ id: scope.workspaceId }]);
      if (query.includes("SELECT privacy_epoch FROM workspaces")) return Promise.resolve([{ privacy_epoch: 0 }]);
      if (query.includes("SELECT id, revision, status, privacy_epoch FROM agent_runs")) return Promise.resolve([run]);
      if (query.includes("UPDATE agent_runs SET revision")) return Promise.resolve([{ ...run, revision: 2, status: "cancelled" }]);
      if (query.includes("SELECT r.*, (")) return Promise.resolve([{ ...run, status: "cancelled", revision: 2, steps: [] }]);
      return Promise.resolve([]);
    }) as unknown as Sql;
    sql.begin = ((callback: (tx: Sql) => unknown) => callback(sql)) as Sql["begin"];
    sql.json = ((value: unknown) => value) as Sql["json"];

    await createOpeningAgentRunRepository(sql).cancelRun(scope, { runId: scope.ownerUserId, expectedRevision: 1 });

    const cleanupIndex = calls.findIndex(query => query.includes("DELETE FROM opening_outbox"));
    expect(cleanupIndex).toBeGreaterThan(-1);
    expect(calls[cleanupIndex]).toContain("state IN ('pending','failed')");
    expect(calls[cleanupIndex]).toContain("FOR UPDATE");
  });

  it("canonicalizes undefined keys, -0, and rejects NaN/NUL/non-plain objects for jsonb replay parity", () => {
    const wire = normalizeStepPayloadForJsonb({
      stepKey: "s1",
      optionalHint: undefined,
      zero: -0,
      nested: { keep: "ok", dropMe: undefined },
    });
    expect(wire).toEqual({
      stepKey: "s1",
      zero: 0,
      nested: { keep: "ok" },
    });
    expect("optionalHint" in wire).toBe(false);

    // Valid Emoji / math surrogate pairs & literal backslash "\\u0000" source snippets MUST pass!
    const unicodeOk = normalizeStepPayloadForJsonb({
      title: "微积分 📚 𝒙²",
      codeText: "const s = '\\u0000';",
    });
    expect(unicodeOk.title).toBe("微积分 📚 𝒙²");
    expect(unicodeOk.codeText).toBe("const s = '\\u0000';");

    expect(() => normalizeStepPayloadForJsonb({ bad: Number.NaN })).toThrowError(OpeningAgentRunError);
    expect(() => normalizeStepPayloadForJsonb({ bad: "hello\u0000world" })).toThrowError(OpeningAgentRunError);
    expect(() => normalizeStepPayloadForJsonb({ loneSurrogate: "broken\uD800tail" })).toThrowError(OpeningAgentRunError);
  });

  it("replays idempotently after PG jsonb round-trip strips undefined keys, while rejecting mismatched inputs or missing scoped rows", async () => {
    const run = {
      id: scope.ownerUserId,
      revision: 1,
      status: "running" as const,
      privacy_epoch: 0,
      workspace_id: scope.workspaceId,
      user_id: scope.ownerUserId,
      conversation_id: scope.workspaceId,
      source_turn_id: scope.ownerUserId,
      course_id: null,
      goal_summary: "Practice",
      steer_instruction: null,
      parent_interaction_id: null,
      context_json: {},
      created_at: new Date("2026-01-01T00:00:00.000Z"),
      updated_at: new Date("2026-01-01T00:00:00.000Z"),
    };
    const persistedJobs = new Map<string, Record<string, unknown>>();
    let outboxInserts = 0;

    const sql = ((strings: TemplateStringsArray, ...values: unknown[]) => {
      const query = strings.join("?");
      if (query.includes("SELECT id FROM workspaces WHERE id=? AND owner_user_id=?")) return Promise.resolve([{ id: scope.workspaceId }]);
      if (query.includes("SELECT privacy_epoch FROM workspaces")) return Promise.resolve([{ privacy_epoch: 0 }]);
      if (query.includes("SELECT id, revision, status, privacy_epoch FROM agent_runs")) return Promise.resolve([run]);
      if (query.includes("INSERT INTO opening_jobs(")) {
        const rawPayload = values[3] as Record<string, unknown>;
        const stepKey = String(rawPayload.stepKey);
        if (persistedJobs.has(stepKey)) return Promise.resolve([]);
        // Simulate real PostgreSQL jsonb serialization stripping undefined keys
        persistedJobs.set(stepKey, JSON.parse(JSON.stringify(rawPayload)) as Record<string, unknown>);
        return Promise.resolve([{ id: "11111111-1111-4111-8111-111111111111" }]);
      }
      if (query.includes("SELECT payload FROM opening_jobs")) {
        const stepKey = String(values[4]);
        const hit = persistedJobs.get(stepKey);
        return Promise.resolve(hit ? [{ payload: hit }] : []);
      }
      if (query.includes("INSERT INTO opening_outbox(")) {
        outboxInserts += 1;
        return Promise.resolve([]);
      }
      if (query.includes("UPDATE agent_runs r SET status=")) return Promise.resolve([{ status: "running" }]);
      if (query.includes("SELECT r.*, (")) return Promise.resolve([{ ...run, steps: [] }]);
      return Promise.resolve([]);
    }) as unknown as Sql;
    sql.begin = ((callback: (tx: Sql) => unknown) => callback(sql)) as Sql["begin"];
    sql.json = ((value: unknown) => value) as Sql["json"];

    const activeRepo = createOpeningAgentRunRepository(sql);
    const stepWithNegativeZero = {
      stepKey: "step-parse-1",
      stepKind: "cited_answer" as const,
      title: "Verify step",
      stepInput: { prompt: "check derivative", offset: -0 },
    };

    // First insert succeeds and writes 1 outbox message
    const first = await activeRepo.enqueueStepsForRevision(scope, {
      runId: scope.ownerUserId,
      expectedRevision: 1,
      steps: [stepWithNegativeZero],
    });
    expect(first.replayed).toBe(false);
    expect(outboxInserts).toBe(1);

    // Second replay with -0 must match stored PG jsonb (0) without throwing CONFLICT or duplicating outbox!
    // (Note: Node's isDeepStrictEqual({ offset: 0 }, { offset: -0 }) is FALSE without wire canonicalization!)
    const replay = await activeRepo.enqueueStepsForRevision(scope, {
      runId: scope.ownerUserId,
      expectedRevision: 1,
      steps: [stepWithNegativeZero],
    });
    expect(replay.replayed).toBe(true);
    expect(outboxInserts).toBe(1);

    // Genuine payload mutation on same stepKey MUST reject with CONFLICT
    await expect(
      activeRepo.enqueueStepsForRevision(scope, {
        runId: scope.ownerUserId,
        expectedRevision: 1,
        steps: [{
          stepKey: "step-parse-1",
          stepKind: "cited_answer",
          title: "Verify step",
          stepInput: { prompt: "TAMPERED PROMPT" },
        }],
      }),
    ).rejects.toMatchObject({ code: "CONFLICT" });
  });

  it("keeps deferred runs queued in syncAgentRunStatus and persists context_json on steerRun", async () => {
    const queries: string[] = [];
    const run = {
      id: scope.ownerUserId, revision: 1, status: "queued" as const, privacy_epoch: 0,
      workspace_id: scope.workspaceId, user_id: scope.ownerUserId, conversation_id: scope.workspaceId,
      source_turn_id: scope.ownerUserId, course_id: null, goal_summary: "Analyze",
      steer_instruction: null, parent_interaction_id: null, context_json: { deferredRevision: 2, deferredKinds: ["cited_answer"] },
      created_at: new Date("2026-01-01T00:00:00.000Z"), updated_at: new Date("2026-01-01T00:00:00.000Z"),
    };
    const sql = ((strings: TemplateStringsArray) => {
      const q = strings.join("?");
      queries.push(q);
      if (q.includes("SELECT id FROM workspaces")) return Promise.resolve([{ id: scope.workspaceId }]);
      if (q.includes("SELECT privacy_epoch")) return Promise.resolve([{ privacy_epoch: 0 }]);
      if (q.includes("SELECT id, revision, status")) return Promise.resolve([run]);
      if (q.includes("UPDATE agent_runs r SET status=")) return Promise.resolve([{ status: "queued" }]);
      if (q.includes("UPDATE agent_runs SET revision")) return Promise.resolve([{ ...run, revision: 2 }]);
      if (q.includes("SELECT r.*, (")) return Promise.resolve([{ ...run, revision: 2, steps: [] }]);
      return Promise.resolve([]);
    }) as unknown as Sql;
    sql.begin = ((cb: (tx: Sql) => unknown) => cb(sql)) as Sql["begin"];
    sql.json = ((v: unknown) => v) as Sql["json"];
    await expect(syncAgentRunStatus(sql, scope, scope.ownerUserId, 1)).resolves.toBe("queued");
    expect(queries[0]).toContain("deferredRevision");
    expect(queries[0]).toContain("THEN 'queued'");
    expect(queries[0]).toContain("deferredFailedRevision");
    expect(queries[0]).toContain("'partial_failed'");
    expect(queries[0]).toContain("'failed'");
    await createOpeningAgentRunRepository(sql).steerRun(scope, { runId: scope.ownerUserId, instruction: "Focus", expectedRevision: 1, context: { deferredRevision: 2, deferredKinds: ["cited_answer"] } });
    expect(queries.some(q => q.includes("context_json=?"))).toBe(true);
  });
});
