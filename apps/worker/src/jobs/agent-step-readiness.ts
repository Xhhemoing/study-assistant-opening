import type { Sql } from "postgres";
import { fanOutWhenSourcesReady, superAgentStepContextSchema } from "@aistudy/ai";
import { createOpeningAgentRunRepository, OpeningAgentRunError, type OpeningScope } from "@aistudy/database";

export async function reconcileAgentRunsForReadySource(sql: Sql, scope: OpeningScope, { sourceId }: { sourceId: string }): Promise<void> {
  const runs = createOpeningAgentRunRepository(sql);
  const rows = await sql`SELECT id,revision,goal_summary,steer_instruction,course_id,conversation_id,source_turn_id,parent_interaction_id,context_json
    FROM agent_runs WHERE workspace_id=${scope.workspaceId} AND user_id=${scope.ownerUserId} AND status <> 'cancelled'
      AND (context_json->'sourceIds' @> ${sql.json([sourceId])}::jsonb OR context_json->'contextAnchor'->>'sourceId'=${sourceId})
    ORDER BY created_at,id`;

  for (const row of rows) {
    const context = superAgentStepContextSchema.safeParse(row.context_json);
    if (!context.success) continue;
    try {
      await fanOutWhenSourcesReady({
        ...context.data,
        runId: row.id, expectedRevision: row.revision, goalText: row.goal_summary, steerInstruction: row.steer_instruction,
        courseId: row.course_id, conversationId: row.conversation_id, sourceTurnId: row.source_turn_id,
        parentInteractionId: row.parent_interaction_id,
      }, async sourceIds => {
        const states = await sql`SELECT id,parse_state FROM opening_sources
          WHERE workspace_id=${scope.workspaceId} AND id=ANY(${sourceIds}::uuid[])`;
        return Object.fromEntries(states.map(source => [source.id, source.parse_state]));
      }, async input => {
        const run = await runs.getRunSnapshot(scope, input.runId);
        if (run.revision !== input.expectedRevision || run.status === "cancelled") return;
        const existing = new Set(run.steps.map(step => step.stepKey));
        const steps = input.steps.filter(step => !existing.has(step.stepKey));
        if (steps.length) await runs.enqueueStepsForRevision(scope, { ...input, steps });
      });
    } catch (error) {
      if (!(error instanceof OpeningAgentRunError && (error.code === "CONFLICT" || error.code === "NOT_FOUND"))) throw error;
    }
  }
}
