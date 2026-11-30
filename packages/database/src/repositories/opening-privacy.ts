import { randomUUID } from "node:crypto";
import type { Sql, TransactionSql } from "postgres";
import type { OpeningScope } from "./opening-sources";
import { lockWorkspaceLearningHistory, nextWorkspaceLearningHistoryRevision } from "./opening-learning-facts";
import { invalidateOpeningLearningEligibility } from "./opening-learning-eligibility";
import { advanceOpeningWorkspacePrivacyEpoch, withOpeningTutorStreamFenceCommit } from "./opening-tutor-stream-fence";
import { withdrawDerivedSourceProcessing } from "./opening-source-actions";

export type PrivacyExclusion = {
  workspaceId: string;
  sourceId: string;
  memoryId: string | null;
  deletedAt: string;
};

export type DeletionReceipt = {
  memoryId: string;
  workspaceId: string;
  privacyEpoch: number;
  excludedSourceIds: string[];
  deletedAt: string;
};

/** Caller holds the workspace and semantic history locks. */
export async function recordIndependentSourceExclusions(tx: TransactionSql, scope: OpeningScope,
  sourceIds: string[], memoryId: string, deletedAt: Date,
): Promise<string[]> {
  const recorded: string[] = [];
  for (const sourceId of sourceIds) {
    const [row] = await tx`INSERT INTO opening_privacy_exclusions (id, workspace_id, source_id, memory_id, deleted_at, source_policy_managed)
      VALUES (${randomUUID()}, ${scope.workspaceId}, ${sourceId}, ${memoryId}, ${deletedAt}, false)
      ON CONFLICT (workspace_id, source_id) DO UPDATE
        SET source_policy_managed=false, memory_id=EXCLUDED.memory_id, deleted_at=EXCLUDED.deleted_at
      WHERE opening_privacy_exclusions.source_policy_managed
      RETURNING source_id`;
    if (row) recorded.push(String(row.source_id));
  }
  if (recorded.length) {
    await tx`UPDATE opening_course_knowledge SET node_definitions='{}'::jsonb
      WHERE workspace_id=${scope.workspaceId} AND owner_user_id=${scope.ownerUserId}
        AND source_versions ?| ${recorded}::text[]`;
    await nextWorkspaceLearningHistoryRevision(tx, scope);
    await invalidateOpeningLearningEligibility(tx, scope, { sourceIds: recorded });
    const sources = await tx`SELECT id,mime FROM opening_sources WHERE workspace_id=${scope.workspaceId}
      AND id=ANY(${recorded}::uuid[]) ORDER BY id FOR UPDATE`;
    for (const source of sources) {
      const id = String(source.id);
      if (await withdrawDerivedSourceProcessing(tx, scope, id, String(source.mime))) await tx`UPDATE opening_sources
        SET parse_state='failed',error=${tx.json({
          code: "PARSE_POLICY_CHANGED", message: "资料授权已变化，可重新提取原生文本。", retryable: true,
        })},updated_at=${deletedAt}
        WHERE id=${id} AND upload_state='uploaded'`;
    }
  }
  return recorded;
}

export function createOpeningPrivacyRepository(sql: Sql | TransactionSql) {
  return {
    async getWorkspaceEpoch(scope: OpeningScope): Promise<number> {
      const rows = await sql`
        SELECT privacy_epoch FROM workspaces
        WHERE id = ${scope.workspaceId} AND owner_user_id = ${scope.ownerUserId}
        LIMIT 1`;
      if (!rows.length) return 0;
      return Number((rows[0] as { privacy_epoch: number }).privacy_epoch);
    },

    async isSourceExcluded(scope: OpeningScope, sourceId: string): Promise<boolean> {
      const rows = await sql`
        SELECT 1 FROM opening_privacy_exclusions
        WHERE workspace_id = ${scope.workspaceId} AND source_id = ${sourceId}
        LIMIT 1`;
      return rows.length > 0;
    },

    async listExcludedSourceIds(scope: OpeningScope): Promise<string[]> {
      const rows = await sql`
        SELECT source_id FROM opening_privacy_exclusions
        WHERE workspace_id = ${scope.workspaceId}`;
      return rows.map((row) => (row as { source_id: string }).source_id);
    },

    /** Asset deletion is separate from AI exclusion, and survives backup restore. */
    async isSourceAssetDeleted(scope: OpeningScope, sourceId: string): Promise<boolean> {
      const rows = await sql`SELECT 1 FROM opening_privacy_exclusions e JOIN workspaces w ON w.id=e.workspace_id
        WHERE e.workspace_id=${scope.workspaceId} AND e.source_id=${sourceId}
          AND w.owner_user_id=${scope.ownerUserId} AND e.asset_deleted_at IS NOT NULL LIMIT 1`;
      return rows.length > 0;
    },

    async listAssetDeletedSourceIds(scope: OpeningScope): Promise<string[]> {
      const rows = await sql`SELECT e.source_id FROM opening_privacy_exclusions e JOIN workspaces w ON w.id=e.workspace_id
        WHERE e.workspace_id=${scope.workspaceId} AND w.owner_user_id=${scope.ownerUserId} AND e.asset_deleted_at IS NOT NULL`;
      return rows.map(row => String(row.source_id));
    },

    /** Owns the transaction so callers cannot acquire the workspace lock before its semantic counter. */
    async recordExclusions(
      db: Sql,
      scope: OpeningScope,
      input: { sourceIds: string[]; memoryId: string; deletedAt: Date },
    ): Promise<string[]> {
      const sourceIds = [...new Set(input.sourceIds)];
      if (!sourceIds.length) return [];
      return withOpeningTutorStreamFenceCommit(db, async (tx) => {
        await lockWorkspaceLearningHistory(tx, scope);
        await tx`SELECT id FROM workspaces WHERE id=${scope.workspaceId}
          AND owner_user_id=${scope.ownerUserId} FOR UPDATE`;
        const recorded = await recordIndependentSourceExclusions(tx, scope, sourceIds, input.memoryId, input.deletedAt);
        if (recorded.length) {
          await advanceOpeningWorkspacePrivacyEpoch(tx, scope);
        }
        return sourceIds;
      });
    },
  };
}

export type OpeningPrivacyRepository = ReturnType<typeof createOpeningPrivacyRepository>;
