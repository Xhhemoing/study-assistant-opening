import { isDeepStrictEqual } from "node:util";
import type { Sql, TransactionSql } from "postgres";
import { z } from "zod";
import {
  agentRunSnapshotSchema, agentStepInputSchema, cancelAgentRunRequestSchema, createAgentRunRequestSchema,
  sanitizeAgentStepPublicResult, steerAgentRunRequestSchema, uuidSchema,
  type AgentRunSnapshot, type AgentRunStatus, type AgentStepInput, type AgentStepSnapshot,
  type CancelAgentRunRequest, type CreateAgentRunRequest, type SteerAgentRunRequest,
} from "@aistudy/contracts";
import { lockWorkspaceLearningHistory } from "./opening-learning-facts";
import type { OpeningScope } from "./opening-sources";

export type OpeningAgentRunErrorCode = "FORBIDDEN" | "NOT_FOUND" | "CONFLICT" | "VALIDATION";
export class OpeningAgentRunError extends Error {
  constructor(readonly code: OpeningAgentRunErrorCode, message: string) {
    super(message);
    this.name = "OpeningAgentRunError";
  }
}
export type OpeningAgentRunCreateInput = CreateAgentRunRequest;
export type OpeningAgentRunSteerInput = SteerAgentRunRequest & { runId: string };
export type OpeningAgentRunCancelInput = CancelAgentRunRequest & { runId: string };
export type OpeningAgentRunEnqueueInput = { runId: string; expectedRevision: number; steps: AgentStepInput[] };
const enqueueInputSchema = z.object({ runId: uuidSchema, expectedRevision: z.number().int().positive(), steps: z.array(agentStepInputSchema) });
export type OpeningAgentRunListFilter = { conversationId?: string; courseId?: string; limit?: number };
export type OpeningAgentRunCommitInput = {
  scope: OpeningScope; runId: string; expectedRevision: number; jobId: string; stepKey: string; claimToken: string;
  state: "succeeded" | "failed" | "outcome_unknown"; result: unknown;
  sideEffects?: (tx: TransactionSql) => Promise<void>;
};
export type OpeningAgentRunCommitResult = { committed: true; runStatus: AgentRunStatus } | {
  committed: false; reason: "stale_revision" | "cancelled" | "stale_claim" | "privacy_fenced" | "not_found";
};

function validate<T>(schema: z.ZodType<T>, input: unknown): T {
  const parsed = schema.safeParse(input);
  if (!parsed.success) throw new OpeningAgentRunError("VALIDATION", parsed.error.message);
  return parsed.data;
}

const LONE_SURROGATE_RE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;

function assertValidJsonbString(value: string): void {
  if (value.includes("\u0000") || LONE_SURROGATE_RE.test(value)) {
    throw new OpeningAgentRunError("VALIDATION", "Step payload contains invalid Unicode or NUL byte for PostgreSQL jsonb");
  }
}

function assertFiniteJsonNumbers(value: unknown, seen = new Set<object>()): void {
  if (typeof value === "string") {
    assertValidJsonbString(value);
    return;
  }
  if (typeof value === "number") {
    if (!Number.isFinite(value)) {
      throw new OpeningAgentRunError("VALIDATION", "Step payload must not contain NaN or Infinity");
    }
    return;
  }
  if (typeof value === "bigint" || typeof value === "function" || typeof value === "symbol") {
    throw new OpeningAgentRunError("VALIDATION", "Step payload contains non-JSON type");
  }
  if (!value || typeof value !== "object") return;
  if (seen.has(value)) throw new OpeningAgentRunError("VALIDATION", "Step payload contains circular reference");
  seen.add(value);
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i += 1) {
      if (i in value && value[i] !== undefined) assertFiniteJsonNumbers(value[i], seen);
    }
    seen.delete(value);
    return;
  }
  const proto = Object.getPrototypeOf(value);
  if (proto !== Object.prototype && proto !== null) {
    throw new OpeningAgentRunError("VALIDATION", "Step payload must use plain JSON objects");
  }
  for (const [key, entry] of Object.entries(value)) {
    assertValidJsonbString(key);
    if (entry !== undefined) assertFiniteJsonNumbers(entry, seen);
  }
  seen.delete(value);
}

/**
 * Canonicalize an agent-step payload to the exact RFC-8259 JSON object value that
 * PostgreSQL `jsonb` receives on the wire (stripping `undefined` object keys,
 * normalizing `-0` -> `0` and sparse array holes -> `null`) ONCE before both
 * `INSERT` and `ON CONFLICT` replay comparison.
 */
export function normalizeStepPayloadForJsonb(payload: Record<string, unknown>): Record<string, unknown> {
  assertFiniteJsonNumbers(payload);
  let wire: string;
  try {
    wire = JSON.stringify(payload);
  } catch {
    throw new OpeningAgentRunError("VALIDATION", "Step payload is not serializable as JSON");
  }
  if (typeof wire !== "string" || !wire.startsWith("{")) {
    throw new OpeningAgentRunError("VALIDATION", "Step payload must serialize to a JSON object");
  }
  return JSON.parse(wire) as Record<string, unknown>;
}

function normalizeStoredJsonbRecord(stored: unknown): unknown {
  if (!stored || typeof stored !== "object") return stored;
  try {
    return JSON.parse(JSON.stringify(stored));
  } catch {
    return stored;
  }
}

async function lockWorkspace(tx: TransactionSql, scope: OpeningScope) {
  try {
    await lockWorkspaceLearningHistory(tx, scope);
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "NOT_FOUND") return null;
    throw error;
  }
  const [row] = await tx`SELECT privacy_epoch FROM workspaces
    WHERE id=${scope.workspaceId} AND owner_user_id=${scope.ownerUserId} FOR SHARE`;
  return row ? Number(row.privacy_epoch) : null;
}

type RunIdentity = { id: string; revision: number; status: AgentRunStatus; privacy_epoch: number };
export async function lockAgentRun(tx: TransactionSql, scope: OpeningScope, id: string) {
  const [run] = await tx<RunIdentity[]>`SELECT id, revision, status, privacy_epoch FROM agent_runs
    WHERE workspace_id=${scope.workspaceId} AND user_id=${scope.ownerUserId} AND id=${id} FOR UPDATE`;
  return run;
}

// Callers already hold the scoped parent row. Ignore older revisions and preserve cancellation.
export async function syncAgentRunStatus(tx: TransactionSql, scope: OpeningScope, id: string, revision: number) {
  const [row] = await tx<{ status: AgentRunStatus }[]>`UPDATE agent_runs r SET status=(
    SELECT CASE WHEN bool_or(state IN ('queued','running')) THEN 'running'
      WHEN r.context_json->'deferredRevision'=to_jsonb(r.revision)
        AND EXISTS (
          SELECT 1 FROM jsonb_array_elements_text(
            CASE WHEN jsonb_typeof(r.context_json->'deferredKinds')='array'
              THEN r.context_json->'deferredKinds' ELSE '[]'::jsonb END
          ) dk(kind) WHERE dk.kind <> 'system_query'
        )
        AND NOT EXISTS (
          SELECT 1 FROM opening_jobs d
          WHERE d.workspace_id=r.workspace_id AND d.owner_user_id=r.user_id
            AND d.kind='agent-step' AND d.run_id=r.id AND d.run_revision=r.revision
            AND coalesce(d.payload->>'stepKind','') <> 'system_query'
        ) THEN 'queued'
      WHEN r.context_json->'deferredFailedRevision'=to_jsonb(r.revision)
        THEN CASE WHEN bool_or(state='succeeded') THEN 'partial_failed' ELSE 'failed' END
      WHEN count(*) > 0 AND bool_and(state='succeeded') THEN 'completed'
      WHEN count(*) > 0 AND bool_and(state='cancelled') THEN 'cancelled'
      WHEN bool_or(state='succeeded') AND bool_or(state IN ('failed','outcome_unknown','cancelled')) THEN 'partial_failed'
      WHEN bool_or(state='outcome_unknown') THEN 'outcome_unknown' ELSE 'failed' END
    FROM opening_jobs j WHERE j.workspace_id=r.workspace_id AND j.owner_user_id=r.user_id
      AND j.kind='agent-step' AND j.run_id=r.id AND j.run_revision=r.revision
  ), updated_at=now() WHERE r.workspace_id=${scope.workspaceId} AND r.user_id=${scope.ownerUserId}
    AND r.id=${id} AND r.revision=${revision} AND r.status <> 'cancelled' RETURNING status`;
  return row?.status;
}

type RunRow = RunIdentity & {
  workspace_id: string; user_id: string; conversation_id: string; source_turn_id: string; course_id: string | null;
  goal_summary: string; steer_instruction: string | null; parent_interaction_id: string | null;
  created_at: Date; updated_at: Date; steps: {
    id: string; payload: AgentStepInput; state: AgentStepSnapshot["state"]; result: unknown; created_at: string; updated_at: string;
  }[];
};

async function snapshots(sql: Sql, scope: OpeningScope, filter: OpeningAgentRunListFilter & { id?: string; sourceTurnId?: string }) {
  const rows = await sql<RunRow[]>`SELECT r.*, (
    SELECT coalesce(jsonb_agg(jsonb_build_object('id', j.id, 'payload', j.payload, 'state', j.state,
      'result', j.result, 'created_at', j.created_at, 'updated_at', j.updated_at) ORDER BY j.created_at,j.id), '[]'::jsonb)
    FROM opening_jobs j WHERE j.workspace_id=r.workspace_id AND j.owner_user_id=r.user_id AND j.kind='agent-step'
      AND j.run_id=r.id AND j.run_revision=r.revision
  ) AS steps FROM agent_runs r WHERE r.workspace_id=${scope.workspaceId} AND r.user_id=${scope.ownerUserId}
    ${filter.id !== undefined ? sql`AND r.id=${filter.id}` : sql``}
    ${filter.sourceTurnId !== undefined ? sql`AND r.source_turn_id=${filter.sourceTurnId}` : sql``}
    ${filter.conversationId !== undefined ? sql`AND r.conversation_id=${filter.conversationId}` : sql``}
    ${filter.courseId !== undefined ? sql`AND r.course_id=${filter.courseId}` : sql``}
    ORDER BY r.updated_at DESC,r.id DESC LIMIT ${filter.limit ?? 50}`;
  return rows.map(r => agentRunSnapshotSchema.parse({
    id: r.id, workspaceId: r.workspace_id, userId: r.user_id, conversationId: r.conversation_id, sourceTurnId: r.source_turn_id,
    courseId: r.course_id, revision: r.revision, status: r.status, goalSummary: r.goal_summary, steerInstruction: r.steer_instruction,
    parentInteractionId: r.parent_interaction_id, createdAt: r.created_at.toISOString(), updatedAt: r.updated_at.toISOString(),
    steps: r.steps.map(j => ({
      jobId: j.id, runId: r.id, revision: r.revision, state: j.state, stepKey: j.payload.stepKey,
      stepKind: j.payload.stepKind, title: j.payload.title, result: sanitizeAgentStepPublicResult(j.result),
      error: j.state === "failed" ? { code: "STEP_FAILED", message: "Step failed." }
        : j.state === "outcome_unknown" ? { code: "OUTCOME_UNKNOWN", message: "Step outcome requires reconciliation.", retryable: false } : null,
      createdAt: new Date(j.created_at).toISOString(), updatedAt: new Date(j.updated_at).toISOString(),
    })),
  }));
}
async function snapshot(sql: Sql, scope: OpeningScope, id: string): Promise<AgentRunSnapshot> {
  const [run] = await snapshots(sql, scope, { id });
  if (!run) throw new OpeningAgentRunError("NOT_FOUND", "Run not found");
  return run;
}

async function enqueue(tx: TransactionSql, scope: OpeningScope, run: RunIdentity, steps: AgentStepInput[]) {
  let added = 0;
  for (const { stepKey, stepKind, title, stepInput } of steps) {
    const identity = { runId: run.id, runRevision: run.revision, stepKey };
    const wirePayload = normalizeStepPayloadForJsonb({ ...stepInput, ...identity, stepKind, title });
    const [job] = await tx`INSERT INTO opening_jobs(workspace_id,owner_user_id,key,kind,payload,privacy_epoch,run_id,run_revision)
      VALUES (${scope.workspaceId},${scope.ownerUserId},${"agent-step:" + run.id + ":r" + run.revision + ":" + stepKey},
        'agent-step',${tx.json(wirePayload as never)},${run.privacy_epoch},${run.id},${run.revision})
      ON CONFLICT (run_id,run_revision,(payload->>'stepKey')) WHERE run_id IS NOT NULL DO NOTHING RETURNING id`;
    if (!job) {
      const [prior] = await tx`SELECT payload FROM opening_jobs WHERE workspace_id=${scope.workspaceId}
        AND owner_user_id=${scope.ownerUserId} AND run_id=${run.id} AND run_revision=${run.revision}
        AND payload->>'stepKey'=${stepKey}`;
      if (!prior || !isDeepStrictEqual(normalizeStoredJsonbRecord(prior.payload), wirePayload)) {
        throw new OpeningAgentRunError("CONFLICT", "Step key already has different input");
      }
      continue;
    }
    await tx`INSERT INTO opening_outbox(workspace_id,job_id,topic,payload)
      VALUES (${scope.workspaceId},${job.id},'opening.job.enqueue',${tx.json({ jobId: job.id, kind: "agent-step", ...identity })})`;
    added++;
  }
  return added;
}

async function currentRun(tx: TransactionSql, scope: OpeningScope, id: string) {
  const epoch = await lockWorkspace(tx, scope);
  if (epoch === null) throw new OpeningAgentRunError("FORBIDDEN", "Workspace unavailable");
  const run = await lockAgentRun(tx, scope, id);
  if (!run) throw new OpeningAgentRunError("NOT_FOUND", "Run not found");
  return { run, epoch };
}
function checkRevision(run: RunIdentity, revision?: number) {
  if (run.status === "cancelled" || (revision !== undefined && revision !== run.revision)) {
    throw new OpeningAgentRunError("CONFLICT", "Run was cancelled or revised");
  }
}
async function cancelActive(tx: TransactionSql, scope: OpeningScope, runId: string, nextRevision: number, steer: boolean) {
  const result = steer ? { message: "superseded by steer", supersededByRevision: nextRevision } : { message: "cancelled by user" };
  await tx`WITH active AS MATERIALIZED (
    SELECT id FROM opening_jobs WHERE workspace_id=${scope.workspaceId} AND owner_user_id=${scope.ownerUserId}
      AND run_id=${runId} AND run_revision < ${nextRevision} AND state IN ('queued','running') ORDER BY id FOR UPDATE
  ), cancelled AS (
    UPDATE opening_jobs j SET state='cancelled',claim_token=NULL,result=${tx.json(result)},updated_at=now()
      FROM active WHERE j.id=active.id RETURNING j.id
  ) DELETE FROM opening_outbox o USING cancelled
    WHERE o.job_id=cancelled.id AND o.state IN ('pending','failed')`;
}

export function createOpeningAgentRunRepository(sql: Sql) {
  return {
    async createOrReplayRun(scope: OpeningScope, input: OpeningAgentRunCreateInput) {
      const data = validate(createAgentRunRequestSchema, input);
      return sql.begin(async tx => {
        const epoch = await lockWorkspace(tx, scope);
        if (epoch === null) throw new OpeningAgentRunError("FORBIDDEN", "Workspace unavailable");
        const [turn] = await tx`SELECT t.workspace_id,t.conversation_id,c.owner_user_id FROM opening_turns t
          JOIN opening_conversations c ON c.id=t.conversation_id AND c.workspace_id=t.workspace_id
          WHERE t.id=${data.sourceTurnId} FOR SHARE OF t,c`;
        if (!turn) throw new OpeningAgentRunError("NOT_FOUND", "Source turn not found");
        if (turn.workspace_id !== scope.workspaceId || turn.owner_user_id !== scope.ownerUserId)
          throw new OpeningAgentRunError("FORBIDDEN", "Source turn outside workspace");
        if (turn.conversation_id !== data.conversationId) throw new OpeningAgentRunError("CONFLICT", "Source turn belongs to another conversation");
        const [existing] = await snapshots(tx, scope, { sourceTurnId: data.sourceTurnId });
        if (existing) return { run: existing, replayed: true };
        if (data.courseId) {
          const [course] = await tx`SELECT id FROM courses WHERE id=${data.courseId} AND workspace_id=${scope.workspaceId} FOR SHARE`;
          if (!course) throw new OpeningAgentRunError("FORBIDDEN", "Course outside workspace");
        }
        const [run] = await tx<RunIdentity[]>`INSERT INTO agent_runs(workspace_id,user_id,conversation_id,source_turn_id,
          course_id,goal_summary,parent_interaction_id,context_json,privacy_epoch)
          VALUES (${scope.workspaceId},${scope.ownerUserId},${data.conversationId},${data.sourceTurnId},${data.courseId ?? null},
            ${data.goalSummary},${data.parentInteractionId ?? null},${tx.json(data.context ?? {})},${epoch}) RETURNING *`;
        await enqueue(tx, scope, run!, data.steps ?? []);
        return { run: await snapshot(tx, scope, run!.id), replayed: false };
      });
    },
    async enqueueStepsForRevision(scope: OpeningScope, input: OpeningAgentRunEnqueueInput) {
      const { runId, expectedRevision, steps } = validate(enqueueInputSchema, input);
      return sql.begin(async tx => {
        const { run, epoch } = await currentRun(tx, scope, runId);
        checkRevision(run, expectedRevision);
        if (run.privacy_epoch !== epoch) throw new OpeningAgentRunError("CONFLICT", "Workspace privacy changed");
        const added = await enqueue(tx, scope, run, steps);
        if (added) await syncAgentRunStatus(tx, scope, run.id, run.revision);
        return { run: await snapshot(tx, scope, run.id), replayed: added === 0 };
      });
    },
    async steerRun(scope: OpeningScope, { runId, ...raw }: OpeningAgentRunSteerInput) {
      const data = validate(steerAgentRunRequestSchema, raw);
      return sql.begin(async tx => {
        const { run, epoch } = await currentRun(tx, scope, runId);
        checkRevision(run, data.expectedRevision);
        if (run.privacy_epoch !== epoch) throw new OpeningAgentRunError("CONFLICT", "Workspace privacy changed");
        const [next] = data.context !== undefined
          ? await tx<RunIdentity[]>`UPDATE agent_runs SET revision=revision+1, status='queued',
              steer_instruction=${data.instruction}, context_json=${tx.json(data.context)}, updated_at=now()
              WHERE id=${runId} AND workspace_id=${scope.workspaceId} AND user_id=${scope.ownerUserId} RETURNING *`
          : await tx<RunIdentity[]>`UPDATE agent_runs SET revision=revision+1, status='queued',
              steer_instruction=${data.instruction}, updated_at=now()
              WHERE id=${runId} AND workspace_id=${scope.workspaceId} AND user_id=${scope.ownerUserId} RETURNING *`;
        await cancelActive(tx, scope, runId, next!.revision, true);
        await enqueue(tx, scope, next!, data.steps ?? []);
        return { run: await snapshot(tx, scope, runId) };
      });
    },
    async cancelRun(scope: OpeningScope, { runId, ...raw }: OpeningAgentRunCancelInput) {
      const data = validate(cancelAgentRunRequestSchema, raw);
      return sql.begin(async tx => {
        const { run } = await currentRun(tx, scope, runId);
        if (run.status === "cancelled") return { run: await snapshot(tx, scope, runId), replayed: true };
        checkRevision(run, data.expectedRevision);
        await tx`UPDATE agent_runs SET revision=revision+1,status='cancelled',updated_at=now()
          WHERE workspace_id=${scope.workspaceId} AND user_id=${scope.ownerUserId} AND id=${runId}`;
        await cancelActive(tx, scope, runId, run.revision + 1, false);
        return { run: await snapshot(tx, scope, runId), replayed: false };
      });
    },
    async commitStepResult(input: OpeningAgentRunCommitInput): Promise<OpeningAgentRunCommitResult> {
      const { scope, runId, expectedRevision, jobId } = input;
      return sql.begin(async (tx): Promise<OpeningAgentRunCommitResult> => {
        const epoch = await lockWorkspace(tx, scope);
        if (epoch === null) return { committed: false, reason: "not_found" };
        const run = await lockAgentRun(tx, scope, runId);
        if (!run) return { committed: false, reason: "not_found" };
        if (run.status === "cancelled") return { committed: false, reason: "cancelled" };
        if (run.revision !== expectedRevision) return { committed: false, reason: "stale_revision" };
        // Transaction and statement timestamps can predate a lock wait.
        const [job] = await tx`WITH locked AS MATERIALIZED (
          SELECT state,claim_token,privacy_epoch,run_revision,updated_at FROM opening_jobs
          WHERE id=${jobId} AND workspace_id=${scope.workspaceId} AND owner_user_id=${scope.ownerUserId}
            AND run_id=${runId} AND kind='agent-step' AND payload->>'stepKey'=${input.stepKey} FOR UPDATE
        ) SELECT *,updated_at >= clock_timestamp()-interval '5 minutes' AS lease_current FROM locked`;
        if (!job) return { committed: false, reason: "not_found" };
        if (job.run_revision !== expectedRevision) return { committed: false, reason: "stale_revision" };
        if (job.privacy_epoch !== epoch || run.privacy_epoch !== epoch) return { committed: false, reason: "privacy_fenced" };
        if (!job.lease_current || job.state !== "running" || !input.claimToken || job.claim_token !== input.claimToken)
          return { committed: false, reason: "stale_claim" };
        await input.sideEffects?.(tx);
        await tx`UPDATE opening_jobs SET state=${input.state},result=${tx.json(input.result as never)},claim_token=NULL,
          updated_at=now() WHERE id=${jobId} AND workspace_id=${scope.workspaceId} AND owner_user_id=${scope.ownerUserId}`;
        const runStatus = await syncAgentRunStatus(tx, scope, runId, expectedRevision);
        if (!runStatus) throw new OpeningAgentRunError("CONFLICT", "Run changed during step commit");
        return { committed: true, runStatus };
      });
    },
    getRunSnapshot: (scope: OpeningScope, runId: string) => snapshot(sql, scope, runId),
    async getRunBySourceTurn(scope: OpeningScope, sourceTurnId: string) {
      return (await snapshots(sql, scope, { sourceTurnId }))[0] ?? null;
    },
    listRuns: (scope: OpeningScope, filter: OpeningAgentRunListFilter = {}) => snapshots(sql, scope, filter),
  };
}
export type OpeningAgentRunRepository = ReturnType<typeof createOpeningAgentRunRepository>;
