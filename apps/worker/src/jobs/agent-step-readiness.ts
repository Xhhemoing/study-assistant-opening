import type { Sql } from "postgres";
import { fanOutWhenSourcesReady, superAgentStepContextSchema } from "@aistudy/ai";
import { createOpeningAgentRunRepository, lockWorkspaceLearningHistory, OpeningAgentRunError, type OpeningScope } from "@aistudy/database";
import { transactionClient } from "./agent-step-transaction";

function hasNoSourceSteps(sql: Sql) {
  return sql`NOT EXISTS (SELECT 1 FROM opening_jobs j
    WHERE j.workspace_id=r.workspace_id AND j.run_id=r.id AND j.run_revision=r.revision
      AND j.kind='agent-step' AND coalesce(j.payload->>'stepKind','') <> 'system_query')`;
}

async function reconcileRun(sql: Sql, scope: OpeningScope, runId: string, activeOnly: boolean): Promise<void> {
  const runs = createOpeningAgentRunRepository(sql);
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const run = await runs.getRunSnapshot(scope, runId);
      if (run.status === "cancelled" || run.steps.some(step => step.stepKind !== "system_query")) return;
      const retry = await sql.begin(async tx => {
        // Agent-run writes take this same lock, including explicit enqueue for this revision.
        await lockWorkspaceLearningHistory(tx, scope);
        const db = transactionClient(tx);
        const [row] = await tx`SELECT r.revision,r.context_json FROM agent_runs r
          JOIN workspaces w ON w.id=r.workspace_id AND w.owner_user_id=r.user_id AND w.privacy_epoch=r.privacy_epoch
          WHERE r.id=${runId} AND r.workspace_id=${scope.workspaceId} AND r.user_id=${scope.ownerUserId}
            AND r.status <> 'cancelled' AND (${!activeOnly} OR r.status IN ('queued','running')) AND ${hasNoSourceSteps(db)}`;
        if (!row) return false;
        if (row.revision !== run.revision) return true;
        const context = superAgentStepContextSchema.safeParse(row.context_json);
        if (!context.success) return false;
        await fanOutWhenSourcesReady({
          ...context.data, runId, expectedRevision: run.revision, goalText: run.goalSummary, steerInstruction: run.steerInstruction,
          courseId: run.courseId, conversationId: run.conversationId, sourceTurnId: run.sourceTurnId, parentInteractionId: run.parentInteractionId,
        }, async sourceIds => {
          const states = await tx`SELECT id,parse_state FROM opening_sources
            WHERE workspace_id=${scope.workspaceId} AND id=ANY(${sourceIds}::uuid[]) ORDER BY id FOR SHARE`;
          return Object.fromEntries(states.map(source => [source.id, source.parse_state]));
        }, input => createOpeningAgentRunRepository(db).enqueueStepsForRevision(scope, input));
        return false;
      });
      if (!retry) return;
    } catch (error) {
      if (!(error instanceof OpeningAgentRunError)) throw error;
      if (error.code === "NOT_FOUND" || error.code === "FORBIDDEN") return;
      if (error.code !== "CONFLICT") throw error;
    }
  }
}

export async function reconcileAgentRunsForReadySource(sql: Sql, scope: OpeningScope, { sourceId }: { sourceId: string }): Promise<void> {
  const rows = await sql`SELECT r.id FROM agent_runs r
    WHERE r.workspace_id=${scope.workspaceId} AND r.user_id=${scope.ownerUserId} AND r.status <> 'cancelled'
      AND (r.context_json->'sourceIds' @> ${sql.json([sourceId])}::jsonb OR r.context_json->'contextAnchor'->>'sourceId'=${sourceId})
      AND ${hasNoSourceSteps(sql)} ORDER BY r.created_at,r.id`;
  for (const row of rows) await reconcileRun(sql, scope, row.id, false);
}

export async function reconcileDeferredReadyAgentRuns(sql: Sql): Promise<void> {
  const rows = await sql`SELECT r.id,r.workspace_id,r.user_id FROM agent_runs r
    JOIN workspaces w ON w.id=r.workspace_id AND w.owner_user_id=r.user_id AND w.privacy_epoch=r.privacy_epoch
    CROSS JOIN LATERAL (SELECT ARRAY(
      SELECT id FROM jsonb_array_elements_text(CASE WHEN jsonb_typeof(r.context_json->'sourceIds')='array'
        THEN r.context_json->'sourceIds' ELSE '[]'::jsonb END) ids(id)
      UNION SELECT r.context_json->'contextAnchor'->>'sourceId' WHERE r.context_json->'contextAnchor'->>'sourceId' IS NOT NULL
    ) AS ids) refs
    WHERE r.status IN ('queued','running') AND ${hasNoSourceSteps(sql)}
      AND cardinality(refs.ids)>0
      AND NOT EXISTS (
        SELECT 1 FROM unnest(refs.ids) ref(id) WHERE NOT EXISTS (SELECT 1 FROM opening_sources s
          WHERE s.workspace_id=r.workspace_id AND s.id::text=ref.id AND s.parse_state='ready')
      ) ORDER BY r.created_at,r.id`;
  for (const row of rows) await reconcileRun(sql, { workspaceId: row.workspace_id, ownerUserId: row.user_id }, row.id, true);
}
