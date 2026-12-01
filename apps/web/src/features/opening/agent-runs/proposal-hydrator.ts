import "server-only";
import type { Sql } from "postgres";
import {
  assistantProposalCreateSchema,
  assistantProposalRecordSchema,
  uuidSchema,
  type AgentRunSnapshot,
  type AssistantProposalRecord,
  type Scope,
} from "@aistudy/contracts";
import { contextSourceRefsIncluded } from "@aistudy/database";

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

function filterSameTurnProposals(
  candidates: readonly AssistantProposalRecord[],
  run: AgentRunSnapshot,
): AssistantProposalRecord[] {
  if (run.status === "cancelled") return [];
  const sourceTurnId = run.sourceTurnId.toLowerCase();
  const referencedIds = collectRunProposalIds(run);
  return candidates.filter(
    (proposal) =>
      proposal.sourceTurnId.toLowerCase() === sourceTurnId &&
      (referencedIds.size === 0 ||
        referencedIds.has(proposal.id.toLowerCase())),
  );
}

function mapProposalRow(row: Record<string, unknown>): AssistantProposalRecord {
  const intent = assistantProposalCreateSchema.parse(row.intent);
  return assistantProposalRecordSchema.parse({
    id: row.id,
    sourceTurnId: row.source_turn_id,
    tool: intent.tool,
    version: Number(row.version),
    status: row.status,
    createdAt: new Date(row.created_at as Date).toISOString(),
    basisVersion: row.basis_version,
    result: row.result ?? null,
    prepared: row.prepared ?? null,
  });
}

export function createProposalHydratorFromRepository(proposalsRepo: {
  list(scope: Scope, sourceTurnId?: string): Promise<AssistantProposalRecord[]>;
}): AgentRunProposalHydrator {
  return {
    async hydrateForRun(
      scope: Scope,
      run: AgentRunSnapshot,
    ): Promise<AssistantProposalRecord[]> {
      const owned = await proposalsRepo.list(scope, run.sourceTurnId);
      return filterSameTurnProposals(owned, run);
    },
  };
}

export function createProposalHydrator(sql: Sql): AgentRunProposalHydrator {
  return createProposalHydratorFromRepository({
    async list(scope: Scope, sourceTurnId?: string) {
      const rows = await sql`
        SELECT p.*
        FROM opening_assistant_proposals p
        JOIN workspaces w
          ON w.id = p.workspace_id AND w.owner_user_id = p.owner_user_id
        WHERE p.workspace_id = ${scope.workspaceId}
          AND p.owner_user_id = ${scope.ownerUserId}
          ${sourceTurnId ? sql`AND p.source_turn_id = ${sourceTurnId}` : sql``}
          AND p.privacy_epoch = w.privacy_epoch
          AND ${contextSourceRefsIncluded(sql, scope.workspaceId, () => sql`p.context_source_refs`)}
        ORDER BY p.created_at DESC, p.id
      `;
      return rows.map(mapProposalRow);
    },
  });
}
