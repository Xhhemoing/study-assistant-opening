import { describe, expect, it } from "vitest";
import type { Sql } from "postgres";
import { createOpeningAgentRunRepository, OpeningAgentRunError } from "./opening-agent-runs";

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
});
