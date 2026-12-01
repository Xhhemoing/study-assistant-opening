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
});
