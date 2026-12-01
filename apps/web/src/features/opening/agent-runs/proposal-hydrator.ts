import "server-only";
import type { Sql } from "postgres";
import {
  uuidSchema,
  type AgentRunSnapshot,
  type AssistantProposalRecord,
  type Scope,
} from "@aistudy/contracts";
import { createOpeningAssistantProposalsRepository } from "@aistudy/database";

export type AgentRunProposalHydrator = {
  hydrateForRun(
    scope: Scope,
    run: AgentRunSnapshot,
  ): Promise<AssistantProposalRecord[]>;
};

export function collectRunProposalIds(run: AgentRunSnapshot): Set<string> {
  const ids = new Set<string>();
  for (const step of run.steps) {
    const result = step.result;
    if (!result) continue;
    for (const id of result.proposalIds) {
      ids.add(id.toLowerCase());
    }
    for (const ref of result.artifactRefs) {
      if (ref.proposalId) {
        ids.add(ref.proposalId.toLowerCase());
      } else if (
        ref.kind === "proposal" &&
        uuidSchema.safeParse(ref.targetId).success
      ) {
        ids.add(ref.targetId.toLowerCase());
      }
    }
  }
  return ids;
}

export function createProposalHydratorFromRepository(proposalsRepo: {
  list(scope: Scope): Promise<AssistantProposalRecord[]>;
}): AgentRunProposalHydrator {
  return {
    async hydrateForRun(
      scope: Scope,
      run: AgentRunSnapshot,
    ): Promise<AssistantProposalRecord[]> {
      const referencedIds = collectRunProposalIds(run);
      const sourceTurnId = run.sourceTurnId.toLowerCase();
      const allOwned = await proposalsRepo.list(scope);
      return allOwned.filter(
        (proposal) =>
          referencedIds.has(proposal.id.toLowerCase()) ||
          proposal.sourceTurnId.toLowerCase() === sourceTurnId,
      );
    },
  };
}

export function createProposalHydrator(sql: Sql): AgentRunProposalHydrator {
  const repo = createOpeningAssistantProposalsRepository(sql);
  return createProposalHydratorFromRepository(repo);
}
