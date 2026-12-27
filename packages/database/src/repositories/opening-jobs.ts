import { randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import type { Sql } from "postgres";
import { agentStepInputSchema } from "@aistudy/contracts";
import { lockAgentRun, syncAgentRunStatus } from "./opening-agent-runs";
import { failOpeningJob, releaseOpeningParseClaim } from "./opening-job-failure";
import type { OpeningScope } from "./opening-sources";
import { dispatchOpeningOutbox } from "./opening-job-dispatch";
import { lockWorkspaceLearningHistory } from "./opening-learning-facts";

export type OpeningJobErrorCode = "NOT_FOUND" | "CONFLICT";

export class OpeningJobError extends Error {
  readonly code: OpeningJobErrorCode;
  constructor(code: OpeningJobErrorCode, message: string) {
    super(message);
    this.name = "OpeningJobError";
    this.code = code;
  }
}

/** Persisted job snapshot; payload/result are opaque JSON to callers. */
export type OpeningJobRecord = {
  id: string;
  workspaceId: string;
  ownerUserId: string;
  key: string;
  kind: string;
  payload: unknown;
  result: unknown;
  state: string;
  privacyEpoch: number;
  claimToken?: string;
  runId?: string | null;
  runRevision?: number | null;
};

export type CreateOpeningJobInput = {
  key: string;
  kind: string;
  payload: unknown;
  privacyEpoch: number;
  runId?: string | null;
  runRevision?: number | null;
};

export type OpeningOutboxRecord = {
  id: string;
  workspaceId: string;
  jobId: string;
  payload: unknown;
};

export type OpeningWorkerBacklog = {
  stale_pending: number;
  stale_queued: number;
  failed_outbox: number;
  delayed_materials: number;
};

export async function readOpeningWorkerBacklog(sql: Sql): Promise<OpeningWorkerBacklog> {
  const [row] = await sql<OpeningWorkerBacklog[]>`
    WITH delayed AS (
      SELECT j.id, j.kind, o.state AS issue FROM opening_outbox o JOIN opening_jobs j ON j.id = o.job_id
      WHERE j.state = 'queued' AND (o.state = 'failed' OR
        (o.state = 'pending' AND o.created_at < now() - interval '15 minutes'))
        AND NOT EXISTS (SELECT 1 FROM opening_outbox newer WHERE newer.job_id = o.job_id
          AND (newer.created_at, newer.id) > (o.created_at, o.id))
      UNION ALL
      SELECT id, kind, 'queued' FROM opening_jobs WHERE state = 'queued' AND created_at < now() - interval '15 minutes'
    ), classified AS (
      SELECT *, kind IN ('parse','parse-media','build-course-knowledge','index-source','extract-study-actions') AS material
      FROM delayed
    )
    SELECT count(*) FILTER (WHERE NOT material AND issue = 'pending')::int AS stale_pending,
      count(*) FILTER (WHERE NOT material AND issue = 'queued')::int AS stale_queued,
      count(*) FILTER (WHERE NOT material AND issue = 'failed')::int AS failed_outbox,
      count(DISTINCT id) FILTER (WHERE material)::int AS delayed_materials
    FROM classified
  `;
  return {
    stale_pending: Number(row?.stale_pending ?? 0),
    stale_queued: Number(row?.stale_queued ?? 0),
    failed_outbox: Number(row?.failed_outbox ?? 0),
    delayed_materials: Number(row?.delayed_materials ?? 0),
  };
}

export type OpeningJobRepository = {
  /**
   * Idempotent enqueue keyed by (workspace_id, key): the same payload replays
   * the original row; a changed payload for the same key is a CONFLICT.
   */
  createOnce(scope: OpeningScope, input: CreateOpeningJobInput): Promise<OpeningJobRecord>;
  get(scope: OpeningScope, id: string): Promise<OpeningJobRecord>;
  dispatchPending(
    enqueue: (outbox: OpeningOutboxRecord) => Promise<void>,
    limit?: number,
  ): Promise<number>;
  claim(id: string): Promise<OpeningJobRecord | null>;
  heartbeat(id: string, claimToken: string, scope: OpeningScope): Promise<boolean>;
  recoverExpired(limit?: number): Promise<number>;
  sourcePrivacyEpoch(sourceId: string, workspaceId: string): Promise<number | null>;
  /** Workspace privacy epoch (M02); defaults to 0 if column absent / row missing. */
  workspacePrivacyEpoch(workspaceId: string): Promise<number>;
  finish(id: string, state: "succeeded" | "failed" | "outcome_unknown", value: unknown, claimToken?: string): Promise<boolean>;
  /**
   * Cancel a queued/running opening job (V2-07). For compile-teaching-unit,
   * also fences activity generate_status queued|generating → cancelled.
   */
  cancel(scope: OpeningScope, id: string): Promise<OpeningJobRecord | null>;
};

function mapJob(row: Record<string, unknown>): OpeningJobRecord {
  return {
    id: row.id as string,
    workspaceId: row.workspace_id as string,
    ownerUserId: row.owner_user_id as string,
    key: row.key as string,
    kind: row.kind as string,
    payload: row.payload,
    result: row.result ?? null,
    state: row.state as string,
    privacyEpoch: Number(row.privacy_epoch),
    runId: (row.run_id ?? null) as string | null,
    runRevision: (row.run_revision ?? null) as number | null,
    ...(typeof row.claim_token === "string" ? { claimToken: row.claim_token } : {}),
  };
}

function samePayload(a: unknown, b: unknown): boolean {
  return isDeepStrictEqual(a, b);
}

async function createOnce(sql: Sql, scope: OpeningScope, input: CreateOpeningJobInput, stepKey: string | null = null) {
  const inserted = await sql`
    INSERT INTO opening_jobs (id,workspace_id,owner_user_id,key,kind,payload,privacy_epoch,run_id,run_revision)
    VALUES (${randomUUID()},${scope.workspaceId},${scope.ownerUserId},${input.key},${input.kind},
      ${sql.json(input.payload as never)},${input.privacyEpoch},${input.runId ?? null},${input.runRevision ?? null})
    ON CONFLICT DO NOTHING RETURNING *
  `;
  if (inserted.length) return { job: mapJob(inserted[0]!), inserted: true };
  const [row] = await sql`SELECT j.* FROM opening_jobs j JOIN workspaces w ON w.id=j.workspace_id
    WHERE j.workspace_id=${scope.workspaceId} AND w.owner_user_id=${scope.ownerUserId}
      AND (j.key=${input.key} OR (j.run_id=${input.runId ?? null}::uuid AND j.run_revision=${input.runRevision ?? null}::int
        AND j.payload->>'stepKey'=${stepKey}::text))`;
  if (!row) throw new OpeningJobError("NOT_FOUND", "job disappeared after conflict");
  if (row.key !== input.key || row.kind !== input.kind || !samePayload(row.payload, input.payload) || (row.run_id ?? null) !== (input.runId ?? null)
    || (row.run_revision ?? null) !== (input.runRevision ?? null)) {
    throw new OpeningJobError("CONFLICT", "idempotency payload differs for the same key");
  }
  return { job: mapJob(row), inserted: false };
}

export function createOpeningJobRepository(sql: Sql): OpeningJobRepository {
  return {
    async createOnce(scope, input) {
      if (!input.runId && input.kind !== "agent-step") return (await createOnce(sql, scope, input)).job;
      if (!input.runId || !input.runRevision) throw new OpeningJobError("CONFLICT", "Run identity missing");
      const { runId, runRevision } = input;
      return sql.begin(async tx => {
        await lockWorkspaceLearningHistory(tx, scope);
        const [workspace] = await tx`SELECT privacy_epoch FROM workspaces WHERE id=${scope.workspaceId}
          AND owner_user_id=${scope.ownerUserId} FOR SHARE`;
        const run = await lockAgentRun(tx, scope, runId);
        if (!run || run.revision !== runRevision || run.status === "cancelled" ||
            workspace?.privacy_epoch !== input.privacyEpoch || run.privacy_epoch !== input.privacyEpoch) {
          throw new OpeningJobError("CONFLICT", "Run is no longer current");
        }
        const payload = input.payload as Record<string, unknown> | null;
        if (input.kind !== "agent-step") return (await createOnce(tx, scope, input)).job;
        const parsed = agentStepInputSchema.safeParse({ stepKey: payload?.stepKey, stepKind: payload?.stepKind, title: payload?.title });
        if (!parsed.success || payload?.runId !== runId || payload.runRevision !== runRevision)
          throw new OpeningJobError("CONFLICT", "Invalid agent-step payload");
        const { stepKey } = parsed.data;
        const normalized = { ...input, payload: { ...payload, ...parsed.data } };
        const { job, inserted } = await createOnce(tx, scope, normalized, stepKey);
        if (inserted) {
          await tx`INSERT INTO opening_outbox(workspace_id,job_id,topic,payload)
            VALUES (${scope.workspaceId},${job.id},'opening.job.enqueue',${tx.json({
              kind: job.kind, jobId: job.id, runId, runRevision, stepKey,
            })})`;
          await syncAgentRunStatus(tx, scope, runId, runRevision);
        }
        return job;
      });
    },
    async get(scope, id) {
      const rows = await sql`
        SELECT * FROM opening_jobs
        WHERE id = ${id} AND workspace_id = ${scope.workspaceId} AND owner_user_id = ${scope.ownerUserId}
      `;
      if (!rows.length) throw new OpeningJobError("NOT_FOUND", "job not found");
      return mapJob(rows[0] as Record<string, unknown>);
    },
    async dispatchPending(enqueue, limit = 50) {
      return dispatchOpeningOutbox(sql, enqueue, limit);
    },
    async sourcePrivacyEpoch(sourceId, workspaceId) {
      const rows = await sql`
        SELECT w.privacy_epoch FROM opening_sources s
        JOIN workspaces w ON w.id = s.workspace_id
        WHERE s.id = ${sourceId} AND s.workspace_id = ${workspaceId}
        LIMIT 1
      `;
      return rows.length ? Number((rows[0] as Record<string, unknown>).privacy_epoch ?? 0) : null;
    },
    async workspacePrivacyEpoch(workspaceId) {
      const rows = await sql`
        SELECT privacy_epoch FROM workspaces WHERE id = ${workspaceId} LIMIT 1
      `;
      if (!rows.length) return 0;
      return Number((rows[0] as Record<string, unknown>).privacy_epoch ?? 0);
    },
    async claim(id) {
      // Only identity drift becomes null, after rolling back any lazy ensure.
      const identityChanged = new Error("claim history coordination changed");
      try {
        return await sql.begin(async (tx) => {
          const [candidate] = await tx`SELECT w.id, w.owner_user_id, j.run_id,j.run_revision,j.kind FROM workspaces w
            JOIN opening_jobs j ON j.workspace_id = w.id WHERE j.id = ${id}`;
          if (!candidate) return null;
          const scope = { workspaceId: String(candidate.id), ownerUserId: String(candidate.owner_user_id) };
          try {
            await lockWorkspaceLearningHistory(tx, scope);
          } catch (error) {
            if (error instanceof Error && "code" in error && error.code === "NOT_FOUND" && error.message === "workspace not found") {
              const [current] = await tx`SELECT owner_user_id FROM workspaces WHERE id=${scope.workspaceId}`;
              if (!current || current.owner_user_id !== candidate.owner_user_id) throw identityChanged;
            }
            throw error;
          }
          // Retain the table fence, but only after history and for the original
          // candidate. Job owner is not API authorization or canonical identity.
          const [locked] = await tx`SELECT w.id FROM workspaces w
            WHERE w.id=${scope.workspaceId} AND w.owner_user_id=${scope.ownerUserId} FOR SHARE OF w`;
          if (!locked) throw identityChanged;
          if (candidate.kind === "agent-step") {
            const run = await lockAgentRun(tx, scope, candidate.run_id);
            if (!run || run.revision !== candidate.run_revision || run.status === "cancelled") return null;
          }
          // Never take over an execution with an unknown external outcome. The
          // recovery sweep ends stale running jobs instead of executing them twice.
          const rows = await tx`
            UPDATE opening_jobs SET state = 'running', claim_token = ${randomUUID()}, updated_at = now()
            WHERE id = ${id} AND workspace_id = ${scope.workspaceId} AND state = 'queued'
            RETURNING *
          `;
          if (!rows.length) {
            const [current] = await tx`SELECT workspace_id FROM opening_jobs WHERE id=${id}`;
            if (!current || current.workspace_id !== scope.workspaceId) throw identityChanged;
            return null;
          }
          const job = mapJob(rows[0] as Record<string, unknown>);
          if (job.kind === "agent-step" && job.runId && job.runRevision) {
            await syncAgentRunStatus(tx, scope, job.runId, job.runRevision);
          }
          // Honest source status: parse / parse-media claim → source running (G7).
          // Keep version fence; never overwrite ready/failed/unsupported.
          if (job.kind === "parse" || job.kind === "parse-media") {
            const payload = job.payload && typeof job.payload === "object" ? job.payload as Record<string, unknown> : null;
            const sourceId = payload && typeof payload.sourceId === "string" ? payload.sourceId : null;
            if (sourceId && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(sourceId)) {
              const rawVersion = payload && "sourceVersion" in payload ? payload.sourceVersion : null;
              const sourceVersion = typeof rawVersion === "number" && Number.isInteger(rawVersion) && rawVersion >= 0 ? rawVersion : null;
              await tx`
                UPDATE opening_sources s SET parse_state = 'running', updated_at = now()
                WHERE s.id = ${sourceId} AND s.workspace_id = ${job.workspaceId}
                  AND s.upload_state = 'uploaded'
                  AND (${sourceVersion}::integer IS NULL OR s.version = ${sourceVersion}::integer)
                  AND s.parse_state IN ('not_started', 'queued', 'running')`;
            }
          }
          return job;
        });
      } catch (error) {
        if (error === identityChanged) return null;
        throw error;
      }
    },
    async heartbeat(id, claimToken, scope) {
      const rows = await sql`WITH locked AS MATERIALIZED (
        SELECT id,kind,updated_at FROM opening_jobs
        WHERE id = ${id} AND state = 'running' AND claim_token = ${claimToken}
          AND workspace_id = ${scope.workspaceId} AND owner_user_id = ${scope.ownerUserId} FOR UPDATE
      ) UPDATE opening_jobs j SET updated_at=clock_timestamp() FROM locked WHERE j.id=locked.id
        AND (locked.kind <> 'agent-step' OR locked.updated_at >= clock_timestamp()-interval '5 minutes') RETURNING j.id`;
      return rows.length > 0;
    },
    async recoverExpired(limit = 50) {
      const rows = await sql`SELECT id, now() - interval '5 minutes' AS stale_before FROM opening_jobs
        WHERE state = 'running' AND updated_at < now() - interval '5 minutes'
        ORDER BY updated_at LIMIT ${limit}`;
      let recovered = 0;
      for (const row of rows) {
        if (await failOpeningJob(sql, row.id, {
          error: "worker execution interrupted; outcome requires reconciliation", retryable: false,
        }, "outcome_unknown", { staleBefore: row.stale_before as Date })) recovered += 1;
      }
      return recovered;
    },
    async finish(id, state, value, claimToken) {
      if (state === "failed" || state === "outcome_unknown") return failOpeningJob(sql, id, value, state, { claimToken: claimToken ?? null });
      // Agent-step success always goes through commitStepResult's revision and lease checks.
      const rows = await sql`
        UPDATE opening_jobs SET state = ${state},
          result = ${sql.json(value as never)},
          updated_at = now()
        WHERE id = ${id} AND state = 'running' AND kind <> 'agent-step'
          AND claim_token IS NOT DISTINCT FROM ${claimToken ?? null}::uuid RETURNING id
      `;
      return rows.length > 0;
    },
    async cancel(scope, id) {
      const identityChanged = new Error("cancel history coordination changed");
      try {
        return await sql.begin(async (tx) => {
          // Preserve the input workspace/owner casts before the job UUID cast,
          // without locking workspace ahead of its learning history.
          await tx`SELECT id FROM workspaces
            WHERE id = ${scope.workspaceId} AND owner_user_id = ${scope.ownerUserId}`;
          const [candidate] = await tx`SELECT w.id, w.owner_user_id, j.run_id,j.kind FROM opening_jobs j
            JOIN workspaces w ON w.id=j.workspace_id
            WHERE j.id=${id} AND j.workspace_id=${scope.workspaceId} AND j.owner_user_id=${scope.ownerUserId}`;
          if (!candidate) return null;
          const canonical = { workspaceId: String(candidate.id), ownerUserId: String(candidate.owner_user_id) };
          try {
            await lockWorkspaceLearningHistory(tx, canonical);
          } catch (error) {
            if (error instanceof Error && "code" in error && error.code === "NOT_FOUND" && error.message === "workspace not found") {
              const [current] = await tx`SELECT w.owner_user_id FROM opening_jobs j
                JOIN workspaces w ON w.id=j.workspace_id
                WHERE j.id=${id} AND j.workspace_id=${scope.workspaceId} AND j.owner_user_id=${scope.ownerUserId}`;
              if (!current || current.owner_user_id !== candidate.owner_user_id) throw identityChanged;
            }
            throw error;
          }
          // Canonical owner selects only the coordination key, not API authority.
          const [locked] = await tx`SELECT id FROM workspaces
            WHERE id=${canonical.workspaceId} AND owner_user_id=${canonical.ownerUserId} FOR UPDATE`;
          if (!locked) throw identityChanged;
          if (candidate.kind === "agent-step") await lockAgentRun(tx, canonical, candidate.run_id);
          const rows = await tx`
            UPDATE opening_jobs
            SET state = 'cancelled', claim_token = CASE WHEN kind='agent-step' THEN NULL ELSE claim_token END,
              result = ${tx.json({ message: "cancelled by user" } as never)},
              updated_at = now()
            WHERE id = ${id}
              AND workspace_id = ${scope.workspaceId}
              AND owner_user_id = ${scope.ownerUserId}
              AND state IN ('queued', 'running')
            RETURNING *
          `;
          if (!rows.length) {
            const [current] = await tx`SELECT workspace_id, owner_user_id FROM opening_jobs WHERE id=${id}`;
            if (!current || current.workspace_id !== canonical.workspaceId || current.owner_user_id !== scope.ownerUserId) throw identityChanged;
            return null;
          }
          const job = mapJob(rows[0] as Record<string, unknown>);
          await tx`DELETE FROM opening_outbox
            WHERE job_id=${id} AND state IN ('pending','failed')`;
          if (job.kind === "agent-step" && job.runId && job.runRevision) {
            await syncAgentRunStatus(tx, scope, job.runId, job.runRevision);
          }
          if (job.kind === "parse" || job.kind === "parse-media") {
            const payload = job.payload && typeof job.payload === "object" ? job.payload as Record<string, unknown> : null;
            const sourceId = payload?.sourceId;
            const sourceVersion = payload?.sourceVersion;
            if (typeof sourceId === "string" && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(sourceId)) {
              // The shared release is source-id-only. Hold the scoped row until
              // commit so relocation/deletion cannot escape this history fence.
              const [source] = await tx`SELECT id FROM opening_sources
                WHERE id=${sourceId} AND workspace_id=${canonical.workspaceId} FOR UPDATE`;
              if (source) await releaseOpeningParseClaim(tx, job.payload);
            }
            // A cancelled retry may never have been claimed: its source is still
            // queued, so the running-claim cleanup above cannot release it.
            if (typeof sourceId === "string" && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(sourceId)
              && typeof sourceVersion === "number" && Number.isSafeInteger(sourceVersion) && sourceVersion >= 0) {
              await tx`UPDATE opening_sources s SET parse_state='not_started', updated_at=now()
                WHERE s.id=${sourceId} AND s.workspace_id=${scope.workspaceId} AND s.version=${sourceVersion}
                  AND s.upload_state='uploaded' AND s.parse_state='queued'
                  AND EXISTS (SELECT 1 FROM workspaces w WHERE w.id=s.workspace_id AND w.owner_user_id=${scope.ownerUserId})
                  AND NOT EXISTS (SELECT 1 FROM opening_jobs active WHERE active.workspace_id=s.workspace_id
                    AND active.kind IN ('parse','parse-media') AND active.state IN ('queued','running')
                    AND active.payload->>'sourceId'=${sourceId})`;
            }
          }
          if (job.kind === "compile-teaching-unit") {
            const payload =
              job.payload && typeof job.payload === "object"
                ? (job.payload as Record<string, unknown>)
                : null;
            const activityId =
              payload && typeof payload.activityId === "string" ? payload.activityId : null;
            if (activityId) {
              await tx`
                UPDATE opening_teaching_activities
                SET generate_status = 'cancelled', updated_at = now()
                WHERE id = ${activityId}
                  AND workspace_id = ${scope.workspaceId}
                  AND owner_user_id = ${scope.ownerUserId}
                  AND generate_status IN ('queued', 'generating')
              `;
            }
          }
          return job;
        });
      } catch (error) {
        if (error === identityChanged) return null;
        throw error;
      }
    },
  };
}
