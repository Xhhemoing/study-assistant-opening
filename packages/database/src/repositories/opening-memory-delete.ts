import type { Sql } from "postgres";
import type { OpeningScope } from "./opening-sources";
import { parseContextSourceRefs } from "./opening-context-provenance";
import { readMemoryDeletionSourceIds } from "./opening-memory-admission";
import { OpeningMemoryError } from "./opening-memory-types";
import { lockWorkspaceLearningHistory } from "./opening-learning-facts";
import { advanceOpeningWorkspacePrivacyEpoch, withOpeningTutorStreamFenceCommit } from "./opening-tutor-stream-fence";
import { applyIndependentSourceExclusions } from "./opening-source-actions";
import { recordIndependentSourceExclusions } from "./opening-privacy";

export type MemoryDeletionReceipt = {
  memoryId: string;
  workspaceId: string;
  privacyEpoch: number;
  excludedSourceIds: string[];
  deletedAt: string;
};

/** Tombstone, privacy epoch, and content-free exclusions share one transaction. */
export function deleteOwnedMemory(
  sql: Sql,
  scope: OpeningScope,
  input: { id: string; expectedVersion: number; deleteSourceText: boolean; clientKey: string },
): Promise<MemoryDeletionReceipt> {
  return withOpeningTutorStreamFenceCommit(sql, async (tx) => {
    await lockWorkspaceLearningHistory(tx, scope);
    const owners = await tx`
      SELECT id, privacy_epoch FROM workspaces
      WHERE id = ${scope.workspaceId} AND owner_user_id = ${scope.ownerUserId}
      FOR UPDATE`;
    if (!owners.length) throw new OpeningMemoryError("NOT_FOUND", "workspace not found");
    const rows = await tx`
      SELECT * FROM opening_memories
      WHERE id = ${input.id} AND workspace_id = ${scope.workspaceId}
      FOR UPDATE`;
    if (!rows.length) throw new OpeningMemoryError("NOT_FOUND", "memory not found");
    const row = rows[0] as Record<string, unknown>;
    const keyOwners = await tx`
      SELECT id, status FROM opening_memories
      WHERE workspace_id = ${scope.workspaceId}
        AND last_decision_client_key = ${input.clientKey}
      ORDER BY id
      FOR UPDATE`;
    const matchingDeletionReplay = row.status === "deleted" && row.last_decision_client_key === input.clientKey;
    if (keyOwners.length && !matchingDeletionReplay) {
      throw new OpeningMemoryError("CONFLICT", "clientKey was already used for another memory operation");
    }
    if (keyOwners.some((item) => String((item as { id: string }).id) !== input.id)) {
      throw new OpeningMemoryError("CONFLICT", "clientKey was already used for another memory operation");
    }
    const deletedAt = new Date();
    if (matchingDeletionReplay) {
      const excl = await tx`
        SELECT source_id FROM opening_privacy_exclusions
        WHERE workspace_id = ${scope.workspaceId} AND memory_id = ${input.id}`;
      return {
        memoryId: input.id,
        workspaceId: scope.workspaceId,
        privacyEpoch: Number((owners[0] as { privacy_epoch: number }).privacy_epoch),
        excludedSourceIds: excl.map((e) => (e as { source_id: string }).source_id),
        deletedAt: deletedAt.toISOString(),
      };
    }
    if (Number(row.version) !== input.expectedVersion) {
      throw new OpeningMemoryError("CONFLICT", "stale memory version");
    }
    if (row.status === "deleted") throw new OpeningMemoryError("CONFLICT", "memory already deleted");
    const turnIds = (row.source_turn_ids as string[]) ?? [];
    const sourceIds: string[] = [];
    const storedTurnIds: string[] = [];
    for (const turnId of turnIds) {
      const [turn] = await tx<{ id: string; source_ids: string[] | null; context_source_refs: unknown }[]>`
        SELECT source_ids, context_source_refs, id FROM opening_turns
        WHERE workspace_id = ${scope.workspaceId} AND id = ${turnId}
        LIMIT 1`;
      if (turn) {
        if (turn.id !== undefined) storedTurnIds.push(turn.id);
        sourceIds.push(...(turn.source_ids ?? []));
        sourceIds.push(...(parseContextSourceRefs(turn.context_source_refs) ?? []).map((ref) => ref.sourceId));
      }
    }
    if (storedTurnIds.length) {
      // The history and workspace locks serialize lineage mutations during this read.
      sourceIds.push(...await readMemoryDeletionSourceIds(tx, scope, storedTurnIds));
    }
    await tx`
      UPDATE opening_memories
      SET status = 'deleted', version = ${Number(row.version) + 1},
          last_decision_client_key = ${input.clientKey}, updated_at = now()
      WHERE id = ${input.id} AND workspace_id = ${scope.workspaceId}
        AND version = ${input.expectedVersion}`;
    const excludedSourceIds = [...new Set(sourceIds)];
    const newlyExcluded = await recordIndependentSourceExclusions(tx, scope, excludedSourceIds, input.id, deletedAt);
    // Preserve the memory deletion receipt for sources that were already independently excluded.
    if (excludedSourceIds.length !== newlyExcluded.length) {
      await tx`UPDATE opening_privacy_exclusions SET memory_id=${input.id}, deleted_at=${deletedAt}
        WHERE workspace_id=${scope.workspaceId} AND source_id=ANY(${excludedSourceIds}::uuid[])
          AND NOT (source_id=ANY(${newlyExcluded}::uuid[]))`;
    }
    if (input.deleteSourceText) {
      for (const turnId of turnIds) {
        await tx`UPDATE opening_turns SET text = '' WHERE workspace_id = ${scope.workspaceId} AND id = ${turnId}`;
      }
    }
    const privacyEpoch = await advanceOpeningWorkspacePrivacyEpoch(tx, scope);
    await applyIndependentSourceExclusions(tx, scope, newlyExcluded, deletedAt, privacyEpoch);
    return {
      memoryId: input.id,
      workspaceId: scope.workspaceId,
      privacyEpoch,
      excludedSourceIds,
      deletedAt: deletedAt.toISOString(),
    };
  });
}
