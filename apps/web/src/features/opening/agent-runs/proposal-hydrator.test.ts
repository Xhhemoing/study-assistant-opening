import { describe, expect, it, vi } from "vitest";
import type { AgentRunSnapshot, AssistantProposalRecord } from "@aistudy/contracts";
import {
  collectRunProposalIds,
  createProposalHydratorFromRepository,
} from "./proposal-hydrator";

const WORKSPACE_ID = "11111111-1111-4111-8111-111111111111";
const USER_ID = "22222222-2222-4222-8222-222222222222";
const CONV_ID = "33333333-3333-4333-8333-333333333333";
const TURN_ID = "44444444-4444-4444-8444-444444444444";
const OTHER_TURN_ID = "55555555-5555-4555-8555-555555555555";
const RUN_ID = "66666666-6666-4666-8666-666666666666";
const JOB_ID = "77777777-7777-4777-8777-777777777777";
const PROPOSAL_FOREIGN_TURN = "88888888-8888-4888-8888-888888888888";
const PROPOSAL_SAME_TURN = "99999999-9999-4999-8999-999999999999";
const PROPOSAL_UNRELATED = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const NOW = "2026-11-30T12:00:00.000Z";

function makeProposal(
  id: string,
  sourceTurnId: string,
): AssistantProposalRecord {
  return {
    id,
    sourceTurnId,
    tool: {
      name: "propose_plan_change",
      arguments: { date: "2026-11-30", instruction: "Adjust sprint" },
    },
    version: 1,
    status: "draft",
    createdAt: NOW,
    basisVersion: "1:privacy:0:prefs:none",
    result: null,
    prepared: null,
  } as AssistantProposalRecord;
}

describe("proposal-hydrator", () => {
  const run: AgentRunSnapshot = {
    id: RUN_ID,
    workspaceId: WORKSPACE_ID,
    userId: USER_ID,
    conversationId: CONV_ID,
    sourceTurnId: TURN_ID,
    courseId: null,
    revision: 1,
    status: "completed",
    goalSummary: "Sprint plan",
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
        state: "succeeded",
        result: {
          summaryText: "Generated sprint",
          citations: [],
          proposalIds: [PROPOSAL_FOREIGN_TURN],
          artifactRefs: [
            {
              kind: "proposal",
              targetId: PROPOSAL_SAME_TURN,
              proposalId: PROPOSAL_SAME_TURN,
            },
          ],
        },
        error: null,
        createdAt: NOW,
        updatedAt: NOW,
      },
    ],
  };

  it("collects referenced proposal IDs from step results and artifactRefs", () => {
    expect([...collectRunProposalIds(run)]).toEqual([
      PROPOSAL_FOREIGN_TURN,
      PROPOSAL_SAME_TURN,
    ]);
  });

  it("enforces proposal.sourceTurnId === run.sourceTurnId even if another turn's proposalId is referenced", async () => {
    const list = vi.fn(async () => [
      makeProposal(PROPOSAL_FOREIGN_TURN, OTHER_TURN_ID),
      makeProposal(PROPOSAL_SAME_TURN, TURN_ID),
      makeProposal(PROPOSAL_UNRELATED, OTHER_TURN_ID),
    ]);
    const hydrator = createProposalHydratorFromRepository({ list });
    const scope = { workspaceId: WORKSPACE_ID, ownerUserId: USER_ID };
    const hydrated = await hydrator.hydrateForRun(scope, run);

    expect(list).toHaveBeenCalledWith(scope, TURN_ID);
    expect(hydrated.map((p) => p.id)).toEqual([PROPOSAL_SAME_TURN]);
  });

  it("returns empty proposals for cancelled runs", async () => {
    const list = vi.fn(async () => [makeProposal(PROPOSAL_SAME_TURN, TURN_ID)]);
    const hydrator = createProposalHydratorFromRepository({ list });
    const hydrated = await hydrator.hydrateForRun(
      { workspaceId: WORKSPACE_ID, ownerUserId: USER_ID },
      { ...run, status: "cancelled", steps: [] },
    );
    expect(hydrated).toEqual([]);
  });
});
