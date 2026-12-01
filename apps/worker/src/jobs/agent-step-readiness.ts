import type { Sql } from "postgres";
import { fanOutWhenSourcesReady, superAgentStepContextSchema } from "@aistudy/ai";
import { createOpeningAgentRunRepository, lockWorkspaceLearningHistory, OpeningAgentRunError, type OpeningScope } from "@aistudy/database";
import { transactionClient } from "./agent-step-transaction";

function hasNoSourceSteps(sql: Sql) {
  return sql`NOT EXISTS (SELECT 1 FROM opening_jobs j
    WHERE j.workspace_id=r.workspace_id AND j.owner_user_id=r.user_id AND j.run_id=r.id AND j.run_revision=r.revision
      AND j.kind='agent-step' AND coalesce(j.payload->>'stepKind','') <> 'system_query')`;
}

function recordedDeferredKinds(sql: Sql) {
  return sql`LEFT JOIN LATERAL (
    SELECT candidate.kinds FROM (
      SELECT recorded.kinds, recorded.priority, j.id AS job_id
      FROM opening_jobs j
      CROSS JOIN LATERAL (VALUES (j.payload->'deferredKinds', 0), (j.payload->'stepInput'->'deferredKinds', 1)) recorded(kinds, priority)
      WHERE j.workspace_id=r.workspace_id AND j.owner_user_id=r.user_id AND j.run_id=r.id AND j.run_revision=r.revision
        AND j.kind='agent-step' AND j.payload->>'stepKind'='system_query'
      UNION ALL SELECT r.context_json->'deferredKinds', 2, NULL::uuid
      WHERE r.context_json->'deferredRevision'=to_jsonb(r.revision)
    ) candidate
    WHERE CASE WHEN jsonb_typeof(candidate.kinds)='array' THEN jsonb_array_length(candidate.kinds)>0 ELSE false END
    ORDER BY candidate.priority,candidate.job_id LIMIT 1
  ) deferred ON true`;
}

function sourceReferences(sql: Sql) {
  return sql`CROSS JOIN LATERAL (SELECT ARRAY(
    SELECT lower(id) FROM jsonb_array_elements_text(CASE WHEN jsonb_typeof(r.context_json->'sourceIds')='array'
      THEN r.context_json->'sourceIds' ELSE '[]'::jsonb END) ids(id)
    UNION SELECT lower(r.context_json->'contextAnchor'->>'sourceId')
      WHERE r.context_json->'contextAnchor'->>'sourceId' IS NOT NULL
  ) AS ids) refs`;
}

function isWaitingForSources(sql: Sql) {
  // The current run repository persists revisions that have no jobs as queued.
  return sql`(r.status='deferred_waiting_source' OR (r.status='queued' AND NOT EXISTS (
    SELECT 1 FROM opening_jobs j WHERE j.workspace_id=r.workspace_id AND j.owner_user_id=r.user_id
      AND j.run_id=r.id AND j.run_revision=r.revision AND j.kind='agent-step'
  )))`;
}

function needsSourceReconciliation(sql: Sql) {
  return sql`r.status <> 'cancelled' AND ${hasNoSourceSteps(sql)}
    AND (${isWaitingForSources(sql)} OR deferred.kinds IS NOT NULL)`;
}

async function reconcileRun(sql: Sql, scope: OpeningScope, runId: string): Promise<void> {
  const runs = createOpeningAgentRunRepository(sql);
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const run = await runs.getRunSnapshot(scope, runId);
      if (run.status === "cancelled" || run.steps.some(step => step.stepKind !== "system_query")) return;
      const retry = await sql.begin(async tx => {
        // Agent-run writes take this same lock, including explicit enqueue for this revision.
        await lockWorkspaceLearningHistory(tx, scope);
        const db = transactionClient(tx);
        const [row] = await tx`SELECT r.revision,r.context_json,deferred.kinds AS deferred_kinds,
          ${isWaitingForSources(db)} AS waiting FROM agent_runs r
          JOIN workspaces w ON w.id=r.workspace_id AND w.owner_user_id=r.user_id AND w.privacy_epoch=r.privacy_epoch
          ${recordedDeferredKinds(db)}
          WHERE r.id=${runId} AND r.workspace_id=${scope.workspaceId} AND r.user_id=${scope.ownerUserId}
            AND ${needsSourceReconciliation(db)}`;
        if (!row) return false;
        if (row.revision !== run.revision) return true;
        const context = superAgentStepContextSchema.safeParse(row.context_json);
        if (!context.success) return false;
        const deferredKinds = superAgentStepContextSchema.shape.deferredKinds.safeParse(
          row.waiting ? undefined : row.deferred_kinds,
        );
        if (!deferredKinds.success) return false;
        await fanOutWhenSourcesReady({
          ...context.data, deferredKinds: deferredKinds.data, runId, expectedRevision: run.revision,
          goalText: context.data.goalText ?? run.goalSummary, steerInstruction: run.steerInstruction,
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
  const rows = await sql`SELECT r.id FROM agent_runs r ${recordedDeferredKinds(sql)} ${sourceReferences(sql)}
    WHERE r.workspace_id=${scope.workspaceId} AND r.user_id=${scope.ownerUserId}
      AND ${sourceId.toLowerCase()}=ANY(refs.ids)
      AND ${needsSourceReconciliation(sql)} ORDER BY r.created_at,r.id`;
  for (const row of rows) await reconcileRun(sql, scope, row.id);
}

// Keep PostgreSQL's timestamp precision when advancing between rows in the same millisecond.
const sweepCursors = new WeakMap<Sql, { createdAt: string; id: string }>();

export async function reconcileDeferredReadyAgentRuns(sql: Sql, { limit = 50 }: { limit?: number } = {}): Promise<void> {
  const cursor = sweepCursors.get(sql);
  const rows = await sql<{ id: string; workspace_id: string; user_id: string; created_at: string }[]>`
    SELECT r.id,r.workspace_id,r.user_id,r.created_at::text AS created_at FROM agent_runs r
    JOIN workspaces w ON w.id=r.workspace_id AND w.owner_user_id=r.user_id AND w.privacy_epoch=r.privacy_epoch
    ${recordedDeferredKinds(sql)} ${sourceReferences(sql)}
    WHERE ${needsSourceReconciliation(sql)}
      ${cursor ? sql`AND (r.created_at,r.id)>(${cursor.createdAt}::timestamptz,${cursor.id}::uuid)` : sql``}
      AND cardinality(refs.ids)>0
      AND NOT EXISTS (
        SELECT 1 FROM unnest(refs.ids) ref(id) WHERE NOT EXISTS (SELECT 1 FROM opening_sources s
          WHERE s.workspace_id=r.workspace_id AND s.id::text=ref.id AND s.parse_state='ready')
      ) ORDER BY r.created_at,r.id LIMIT ${limit}`;
  for (const row of rows) {
    sweepCursors.set(sql, { createdAt: row.created_at, id: row.id });
    await reconcileRun(sql, { workspaceId: row.workspace_id, ownerUserId: row.user_id }, row.id);
  }
  if (rows.length < limit) sweepCursors.delete(sql);
}
