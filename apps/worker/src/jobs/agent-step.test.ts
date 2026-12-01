import { describe, expect, it, vi } from "vitest";
import type { Sql } from "postgres";
import type { OpeningBudgetRepository, OpeningJobRecord } from "@aistudy/database";
import { createAgentStepHandler } from "./agent-step";

const snapshot = vi.hoisted(() => vi.fn());
vi.mock("@aistudy/database", async importOriginal => ({
  ...await importOriginal<typeof import("@aistudy/database")>(),
  createOpeningAgentRunRepository: () => ({ getRunSnapshot: snapshot }),
}));

describe("agent-step execution admission", () => {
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
});
