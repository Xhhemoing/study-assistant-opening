import { randomUUID } from "node:crypto";
import type { Sql, TransactionSql } from "postgres";
import { uuidSchema, type SourceRecord, type UploadInput, type UploadTicket } from "@aistudy/contracts";
import { resolveWorkspaceTimeZone } from "@aistudy/domain";
import type { OpeningJobRecord } from "./opening-jobs";
import { lockWorkspaceLearningHistory, nextWorkspaceLearningHistoryRevision } from "./opening-learning-facts";
import { invalidateOpeningLearningEligibility } from "./opening-learning-eligibility";
import { lockOpeningJobExecution, type OpeningJobScope } from "./opening-job-execution";
import { DEFAULT_OPENING_SOURCE_QUOTA, reserveOpeningSourceQuota, type OpeningSourceQuota } from "./opening-source-quota";
import { OpeningSourceError } from "./opening-source-errors";

export type { OpeningSourceQuota } from "./opening-source-quota";
export { OpeningSourceError, type OpeningSourceErrorCode } from "./opening-source-errors";

export type OpeningSourceRepositoryOptions = {
  quota?: OpeningSourceQuota;
  now?: () => Date;
};

export type OpeningScope = OpeningJobScope;
export type SourceProcessingPolicy = NonNullable<SourceRecord["processingPolicy"]>;
export type SourceProcessingPin = { processingPolicy: SourceProcessingPolicy; policyRevision: number; processingRegion?: string | null };

/** Deployment config is server-only. Clients never assign residency. */
export function sourceProcessingRegion(env: NodeJS.ProcessEnv = process.env): string | null {
  const region = env.OPENING_SOURCE_REGION?.trim();
  return region && region.length <= 64 && /^[a-z0-9]+(?:-[a-z0-9]+)*$/u.test(region) ? region : null;
}

export function hasSourceProcessingRegionBoundary(env: NodeJS.ProcessEnv = process.env): boolean {
  return Boolean(env.OPENING_SOURCE_REGION?.trim() || env.OPENING_SOURCE_REGIONAL_MODEL_ROUTES?.trim());
}

export function canParseSourceInWorkerRegion(policy: SourceProcessingPin): boolean {
  const region = policy.processingRegion ?? null;
  return region === null ? policy.processingPolicy === "read_only" || !hasSourceProcessingRegionBoundary()
    : region === sourceProcessingRegion();
}

/** Undefined selects the legacy single-region gateway; null blocks cloud access. */
export function sourceCloudProcessingRegion(policy?: SourceProcessingPin): string | null | undefined {
  if (policy && policy.processingPolicy !== "regional_cloud") return null;
  const region = policy?.processingRegion ?? null;
  if (region) return region === sourceProcessingRegion() ? region : null;
  return hasSourceProcessingRegionBoundary() ? null : undefined;
}

export function sourceProcessingPin(source: SourceRecord): SourceProcessingPin | undefined {
  if (source.processingPolicy === undefined || source.policyRevision === undefined) return undefined;
  return { processingPolicy: source.processingPolicy, policyRevision: source.policyRevision,
    ...(source.processingRegion !== undefined ? { processingRegion: source.processingRegion } : {}) };
}

export function effectiveSourceProcessingPolicy(row: Record<string, unknown>): SourceProcessingPolicy {
  if (row.independently_excluded) return "read_only";
  return (row.processing_policy as SourceProcessingPolicy | undefined) ?? "regional_cloud";
}

/** Caller takes the execution and workspace locks before taking the source lock. */
export async function lockSourceProcessingPolicy(tx: Sql | TransactionSql, scope: OpeningScope,
  input: { sourceId: string; sourceVersion: number; policy?: SourceProcessingPin },
) {
  const [source] = await tx`SELECT s.id, s.version, s.mime, s.upload_state, s.processing_policy, s.policy_revision,s.processing_region,
    EXISTS (SELECT 1 FROM opening_privacy_exclusions e WHERE e.workspace_id=s.workspace_id AND e.source_id=s.id
      AND (NOT e.source_policy_managed OR e.asset_deleted_at IS NOT NULL OR e.memory_id IS NOT NULL OR s.processing_policy='regional_cloud')) AS independently_excluded
    FROM opening_sources s WHERE s.id=${input.sourceId} AND s.workspace_id=${scope.workspaceId} FOR UPDATE OF s`;
  if (!source) throw new OpeningSourceError("NOT_FOUND", "source not found");
  const policy = effectiveSourceProcessingPolicy(source);
  if (Number(source.version) !== input.sourceVersion || source.upload_state !== "uploaded"
    || (input.policy && (policy !== input.policy.processingPolicy || Number(source.policy_revision) !== input.policy.policyRevision
      || (input.policy.processingRegion !== undefined && source.processing_region !== input.policy.processingRegion)))) {
    throw new OpeningSourceError("CONFLICT", "source version or processing policy changed during parse");
  }
  return { id: String(source.id), policy, policyRevision: Number(source.policy_revision),
    processingRegion: (source.processing_region as string | null) ?? null };
}

export async function authorizeSourceModelSend<T>(sql: Sql, assertCurrent: (tx: TransactionSql) => Promise<void>,
  startSend: () => Promise<T>): Promise<T> {
  let response: Promise<T> | undefined;
  await sql.begin(async tx => {
    await assertCurrent(tx);
    response = startSend();
    // A response can reject before COMMIT returns. The budget caller still owns it.
    void response.catch(() => undefined);
  });
  return response!;
}

export type OpeningTextCaptureIntent = { courseId: string | null; scheduleNextDayRetell: boolean; inputDigest: string; title: string; timeZone: string | null };

export type OpeningTextCapture = {
  oppositeUploadId: string;
  completedOnly?: boolean;
  intent: OpeningTextCaptureIntent;
};

function readCaptureIntent(value: unknown, sourceName: string): OpeningTextCaptureIntent | null {
  if (value == null) return null;
  if (typeof value !== "object" || Array.isArray(value)) throw new OpeningSourceError("CONFLICT", "讲解保存信息无效，请重新保存。");
  const intent = value as Record<string, unknown>;
  const courseId = intent.courseId;
  const zone = intent.timeZone ?? null;
  if ((courseId !== null && (typeof courseId !== "string" || !uuidSchema.safeParse(courseId).success))
    || typeof intent.scheduleNextDayRetell !== "boolean"
    || typeof intent.inputDigest !== "string" || !/^[a-f0-9]{64}$/.test(intent.inputDigest)
    || (intent.title !== undefined && (typeof intent.title !== "string" || !intent.title.trim() || intent.title.length > 180))
    || (zone !== null && (typeof zone !== "string" || !zone.trim() || zone.length > 100))) {
    throw new OpeningSourceError("CONFLICT", "讲解保存信息无效，请重新保存。");
  }
  if (typeof zone === "string") {
    try { resolveWorkspaceTimeZone(zone); } catch { throw new OpeningSourceError("CONFLICT", "讲解保存时区无效，请重新保存。"); }
  }
  return { courseId: courseId as string | null, scheduleNextDayRetell: intent.scheduleNextDayRetell,
    inputDigest: intent.inputDigest, title: typeof intent.title === "string" ? intent.title : sourceName.replace(/\.md$/i, "").trim() || "外部讲解", timeZone: zone as string | null };
}

/**
 * Null-lease fallback for pending rows that never got `upload_url_expires_at`
 * (create without ticket, or legacy pre-0034). Aligns with staging upload lease
 * `STAGING_UPLOAD_LEASE_MS = 900_000` and delete cleanup fallback in
 * opening-source-actions.
 */
export const PENDING_UPLOAD_TTL_FALLBACK_MS = 900_000;

/** Default batch size for global worker sweeps. */
export const PENDING_UPLOAD_TTL_SWEEP_LIMIT = 100;

/** Stored on `opening_sources.error` jsonb when TTL sweeper rejects a pending upload. */
export const UPLOAD_TTL_EXPIRED_ERROR = {
  code: "UPLOAD_TTL_EXPIRED",
  message: "上传凭证已过期，文件未在有效期内完成上传。",
  retryable: false,
} as const;

export type SweptPendingUpload = { id: string; workspaceId: string };

export type SweepExpiredPendingUploadsOptions = {
  /** Clock injection for tests; defaults to `new Date()`. */
  now?: Date;
  /** Max rows to reject per call (global All path); default PENDING_UPLOAD_TTL_SWEEP_LIMIT. */
  limit?: number;
};

export type OpeningSourceRepository = {
  create(scope: OpeningScope, input: UploadInput, capture?: OpeningTextCapture): Promise<SourceRecord>;
  get(scope: OpeningScope, id: string, options?: { includePdfTextCap?: true; includeProcessingPolicy?: true }): Promise<SourceRecord & { pdfTextCap?: unknown }>;
  getPendingUpload(scope: OpeningScope, id: string): Promise<{ source: SourceRecord; expiresAt: string }>;
  issueUploadTicket(scope: OpeningScope, id: string, sign: (source: SourceRecord) => Promise<Omit<UploadTicket, "source">>): Promise<UploadTicket>;
  /** Marks pending → uploaded after validateStoredUpload at the boundary. */
  complete(
    scope: OpeningScope,
    id: string,
    actual: { bytes: number; sha256: string; mime: string },
  ): Promise<SourceRecord>;
  completeWithParseJob(scope: OpeningScope, id: string, input: { key: string; payload: unknown; privacyEpoch: number; actual: { bytes: number; sha256: string; mime: string }; beforeComplete?: (current: SourceRecord) => Promise<void>; afterComplete?: (tx: TransactionSql, intent: OpeningTextCaptureIntent) => Promise<void>; onAlreadyCompleted?: () => void }): Promise<SourceRecord>;
  retryParseWithJob(scope: OpeningScope, id: string, input: { key: string; payload: unknown; privacyEpoch: number }): Promise<SourceRecord>;
  resolveLegacyFinalKey?(scope: OpeningScope, sourceId: string, canonicalFinalKey: string): Promise<string | null>;
  list(scope: OpeningScope): Promise<SourceRecord[]>;
  markParseState(scope: OpeningScope, id: string, state: SourceRecord["parseState"], error?: unknown): Promise<SourceRecord>;
  /**
   * Commits the source row, its parse job, and the outbox entry in ONE
   * transaction; any failure (e.g. an invalid job kind violates the CHECK)
   * rolls back so no orphan source remains.
   */
  createWithParseJob(
    scope: OpeningScope,
    input: {
      source: UploadInput;
      key: string;
      /** Enforced by the 0018 CHECK constraint: parse|tutor|retest|remind. */
      kind?: string;
      payload: unknown;
      privacyEpoch: number;
    },
  ): Promise<{ source: SourceRecord; job: OpeningJobRecord }>;
  /**
   * G4: reject workspace-scoped pending uploads whose upload lease (or null-lease
   * fallback) has expired. Idempotent — non-pending rows are skipped.
   * Returns swept ids for optional notify (no Slack/email send here).
   */
  sweepExpiredPendingUploads(
    scope: OpeningScope,
    options?: SweepExpiredPendingUploadsOptions,
  ): Promise<SweptPendingUpload[]>;
};

type StoredSourceError = NonNullable<SourceRecord["error"]> & { pdfTextCap?: number[] | string };

export function mapOpeningSourceError(value: unknown): SourceRecord["error"] {
  const error = value as StoredSourceError | null | undefined;
  return error?.code ? { code: error.code, message: error.message, retryable: error.retryable } : null;
}

function mapSource(row: Record<string, unknown>): SourceRecord {
  return {
    id: row.id as string,
    workspaceId: row.workspace_id as string,
    name: row.name as string,
    mime: row.mime as SourceRecord["mime"],
    bytes: Number(row.bytes),
    sha256: row.sha256 as string,
    version: Number(row.version),
    uploadState: row.upload_state as SourceRecord["uploadState"],
    parseState: row.parse_state as SourceRecord["parseState"],
    error: mapOpeningSourceError(row.error),
    createdAt: new Date(row.created_at as string | Date).toISOString(),
    ...(row.processing_policy ? { processingPolicy: effectiveSourceProcessingPolicy(row), policyRevision: Number(row.policy_revision),
      processingRegion: (row.processing_region as string | null) ?? null } : {}),
  };
}

export async function requireActiveCaptureCourse(tx: TransactionSql, scope: OpeningScope, courseId?: string | null) {
  if (!courseId) return;
  const [course] = await tx`SELECT c.id FROM courses c JOIN workspaces w ON w.id=c.workspace_id
    WHERE c.id=${courseId} AND c.workspace_id=${scope.workspaceId} AND w.owner_user_id=${scope.ownerUserId}
      AND c.archived_at IS NULL FOR SHARE OF c, w`;
  if (!course) throw new OpeningSourceError("NOT_FOUND", "找不到这门课程。");
}

function assertMatch(
  expected: { bytes: number; sha256: string; mime: string },
  actual: { bytes: number; sha256: string; mime: string },
): void {
  if (
    actual.bytes !== expected.bytes ||
    actual.sha256.toLowerCase() !== expected.sha256.toLowerCase() ||
    actual.mime !== expected.mime
  ) {
    throw new OpeningSourceError(
      "VALIDATION",
      "stored object does not match upload ticket",
    );
  }
}

export function parseJobKindForMime(mime: string): "parse" | "parse-media" {
  return mime.startsWith("video/") || mime.startsWith("audio/") ? "parse-media" : "parse";
}

function mapSwept(row: Record<string, unknown>): SweptPendingUpload {
  return {
    id: row.id as string,
    workspaceId: row.workspace_id as string,
  };
}

/**
 * G4 pending TTL: primary expiry is `upload_url_expires_at` (set by
 * issueUploadTicket from ticket.expiresAt ≈ now+15m). When that column is NULL,
 * fall back to created_at + PENDING_UPLOAD_TTL_FALLBACK_MS (same 15m lease).
 * Leaves parse_state unchanged (typically not_started). Sets error jsonb.
 */
async function sweepExpiredPendingUploadsQuery(
  sql: Sql,
  filter: { workspaceId?: string },
  options: SweepExpiredPendingUploadsOptions = {},
): Promise<SweptPendingUpload[]> {
  const now = options.now ?? new Date();
  const limit = options.limit ?? PENDING_UPLOAD_TTL_SWEEP_LIMIT;
  const fallbackCutoff = new Date(now.getTime() - PENDING_UPLOAD_TTL_FALLBACK_MS);
  // null workspaceId → global (worker); uuid → workspace-scoped. Avoid nested sql`` fragments.
  const workspaceId = filter.workspaceId ?? null;
  const rows = await sql`
    UPDATE opening_sources AS s
    SET
      upload_state = 'rejected',
      error = ${sql.json(UPLOAD_TTL_EXPIRED_ERROR as never)},
      updated_at = now()
    FROM (
      SELECT id
      FROM opening_sources
      WHERE upload_state = 'pending'
        AND (
          upload_url_expires_at < ${now}
          OR (
            upload_url_expires_at IS NULL
            AND created_at < ${fallbackCutoff}
          )
        )
        AND (${workspaceId}::uuid IS NULL OR workspace_id = ${workspaceId})
      ORDER BY created_at ASC
      LIMIT ${limit}
    ) AS expired
    WHERE s.id = expired.id
      AND s.upload_state = 'pending'
    RETURNING s.id, s.workspace_id
  `;
  return rows.map((row) => mapSwept(row as Record<string, unknown>));
}

/** Workspace-scoped pending upload TTL sweeper (G4). */
export async function sweepExpiredPendingUploads(
  sql: Sql,
  scope: OpeningScope,
  options: SweepExpiredPendingUploadsOptions = {},
): Promise<SweptPendingUpload[]> {
  return sweepExpiredPendingUploadsQuery(sql, { workspaceId: scope.workspaceId }, options);
}

/**
 * Global pending upload TTL sweeper for a worker/cron hook (G4).
 * Returns swept `{ id, workspaceId }` for optional notify — callers decide delivery.
 */
export async function sweepExpiredPendingUploadsAll(
  sql: Sql,
  options: SweepExpiredPendingUploadsOptions = {},
): Promise<SweptPendingUpload[]> {
  return sweepExpiredPendingUploadsQuery(sql, {}, options);
}

/**
 * Resolves a historical mixed-case object key recorded on an initial parse job
 * when the canonical lowercase finalKey object does not exist in storage.
 */
export async function resolveLegacySourceFinalKey(
  sql: Sql,
  scope: OpeningScope,
  sourceId: string,
  canonicalFinalKey: string,
): Promise<string | null> {
  const canonicalId = sourceId.toLowerCase();
  const ownPrefix = `opening/sources/${canonicalId}/`;
  const canonicalLower = canonicalFinalKey.toLowerCase();
  if (!canonicalLower.startsWith(ownPrefix) || canonicalFinalKey.includes("..")) {
    return null;
  }
  const rows = await sql`
    SELECT j.key FROM opening_jobs j
    JOIN workspaces w ON w.id = j.workspace_id
    WHERE j.workspace_id = ${scope.workspaceId}
      AND w.owner_user_id = ${scope.ownerUserId}
      AND j.kind IN ('parse', 'parse-media')
      AND lower(j.payload->>'sourceId') = ${canonicalId}
      AND lower(j.key) = ${canonicalLower}
      AND j.key <> ${canonicalFinalKey}
    ORDER BY j.created_at DESC, j.id DESC
    LIMIT 1
  `;
  const key = rows[0]?.key ? String(rows[0].key) : null;
  if (
    !key
    || key === canonicalFinalKey
    || key.toLowerCase() !== canonicalLower
    || !key.toLowerCase().startsWith(ownPrefix)
    || key.includes("..")
  ) {
    return null;
  }
  return key;
}

export function createOpeningSourceRepository(sql: Sql, options: OpeningSourceRepositoryOptions = {}): OpeningSourceRepository {
  const quota = options.quota ?? DEFAULT_OPENING_SOURCE_QUOTA;
  const now = options.now ?? (() => new Date());
  return {
    async create(scope, input, capture) {
      return sql.begin(async tx => {
        const unavailable = input.uploadId ? "Upload operation unavailable" : "Workspace not found";
        // Preserve the original owner/UUID boundary before history SQL, without
        // taking a business row lock ahead of the workspace history fence.
        const owners = await tx`SELECT id FROM workspaces WHERE id=${scope.workspaceId}
          AND owner_user_id=${scope.ownerUserId}`;
        if (!owners.length) throw new OpeningSourceError("NOT_FOUND", unavailable);
        try {
          await lockWorkspaceLearningHistory(tx, scope);
        } catch (error) {
          // Ownership can change after the plain lookup. Translate only the
          // helper's exact workspace error; database/lock failures must escape.
          if (error instanceof Error && "code" in error && error.code === "NOT_FOUND"
            && error.message === "workspace not found") {
            throw new OpeningSourceError("NOT_FOUND", unavailable);
          }
          throw error;
        }
        if (input.uploadId) {
          // A replay must not reserve quota again. The existing workspace lock
          // serializes same-owner requests before consulting the source PK.
          const owner = await tx`SELECT id FROM workspaces WHERE id=${scope.workspaceId}
            AND owner_user_id=${scope.ownerUserId} FOR NO KEY UPDATE`;
          if (!owner.length) throw new OpeningSourceError("NOT_FOUND", "Upload operation unavailable");
          if (capture) {
            const ids = [input.uploadId, capture.oppositeUploadId];
            const unavailable = await tx`SELECT id FROM opening_sources
              WHERE workspace_id=${scope.workspaceId} AND id=${capture.oppositeUploadId}
              UNION ALL SELECT source_id FROM opening_privacy_exclusions
              WHERE workspace_id=${scope.workspaceId} AND source_id IN ${tx(ids)}
              UNION ALL SELECT v.source_id FROM opening_source_versions v
              WHERE v.workspace_id=${scope.workspaceId} AND v.source_id IN ${tx(ids)}
                AND NOT EXISTS (SELECT 1 FROM opening_sources s WHERE s.id=v.source_id)
              LIMIT 1`;
            if (unavailable.length) throw new OpeningSourceError("CONFLICT", "这次保存请求已被使用。");
          }
          const excluded = await tx`SELECT source_id FROM opening_privacy_exclusions
            WHERE source_id=${input.uploadId} LIMIT 1`;
          if (excluded.length) throw new OpeningSourceError("NOT_FOUND", "Upload operation unavailable");
          const existing = await tx`SELECT * FROM opening_sources
            WHERE id=${input.uploadId} AND workspace_id=${scope.workspaceId} FOR UPDATE`;
          if (existing.length) {
            const source = mapSource(existing[0] as Record<string, unknown>);
            const binding = existing[0]!.text_capture_intent;
            if (capture && (binding?.courseId !== capture.intent.courseId
              || binding?.inputDigest !== capture.intent.inputDigest
              || binding?.scheduleNextDayRetell !== capture.intent.scheduleNextDayRetell
              || binding?.title !== capture.intent.title || binding?.timeZone !== capture.intent.timeZone)) {
              throw new OpeningSourceError("CONFLICT", "这次保存的讲解内容或设置已变化，请重新保存。");
            }
            const canResume = source.uploadState === "pending" && !capture?.completedOnly;
            const canReplay = capture && source.uploadState === "uploaded";
            if (source.name !== input.name || source.mime !== input.mime || source.bytes !== input.bytes
              || source.sha256.toLowerCase() !== input.sha256.toLowerCase()
              || source.version !== 0 || !(canResume || canReplay)) {
              throw new OpeningSourceError("CONFLICT", capture
                ? "这次保存请求已变化或结束，请重新保存讲解。" : "上传请求已变化或结束，请重新选择文件。");
            }
            if (canResume) await requireActiveCaptureCourse(tx, scope, binding?.courseId);
            return source;
          }
        }
        if (capture?.completedOnly) throw new OpeningSourceError("CONFLICT", "找不到这次保存的资料。");
        await requireActiveCaptureCourse(tx, scope, capture?.intent.courseId);
        await reserveOpeningSourceQuota(tx, scope, input.bytes, quota);
        const id = input.uploadId ?? randomUUID();
        const rows = await tx`
          INSERT INTO opening_sources (
            id, workspace_id, name, mime, bytes, sha256, version,
            upload_state, parse_state, error, text_capture_intent, processing_region
          ) VALUES (
            ${id}, ${scope.workspaceId}, ${input.name}, ${input.mime}, ${input.bytes},
            ${input.sha256}, 0, 'pending', 'not_started', NULL, ${capture ? tx.json(capture.intent) : null}, ${sourceProcessingRegion()}
          )
          ON CONFLICT (id) DO NOTHING
          RETURNING *
        `;
        if (!rows.length) throw new OpeningSourceError("NOT_FOUND", "Upload operation unavailable");
        if (input.uploadId) {
          // A deletion can commit between the initial read and INSERT. Fence
          // its durable journals again before this new identity can commit,
          // including historical references belonging to another workspace.
          const history = await tx`SELECT source_id FROM opening_privacy_exclusions WHERE source_id=${id}
            UNION ALL SELECT source_id FROM opening_source_versions WHERE source_id=${id} LIMIT 1`;
          if (history.length) throw new OpeningSourceError("NOT_FOUND", "Upload operation unavailable");
        }
        return mapSource(rows[0] as Record<string, unknown>);
      });
    },

    async get(scope, id, options) {
      const rows = await sql`
        SELECT s.*, EXISTS (SELECT 1 FROM opening_privacy_exclusions e WHERE e.workspace_id=s.workspace_id AND e.source_id=s.id
          AND (NOT e.source_policy_managed OR e.asset_deleted_at IS NOT NULL OR e.memory_id IS NOT NULL OR s.processing_policy='regional_cloud')) AS independently_excluded
        FROM opening_sources s WHERE s.id = ${id} AND s.workspace_id = ${scope.workspaceId}
        LIMIT 1
      `;
      if (!rows.length) {
        throw new OpeningSourceError("NOT_FOUND", `Source not found: ${id}`);
      }
      const row = rows[0] as Record<string, unknown>;
      const record = mapSource(row);
      const pdfTextCap = (row.error as StoredSourceError | null)?.pdfTextCap;
      return options?.includePdfTextCap && pdfTextCap !== undefined ? { ...record, pdfTextCap } : record;
    },

    async getPendingUpload(scope, id) {
      const rows = await sql`SELECT * FROM opening_sources
        WHERE id=${id} AND workspace_id=${scope.workspaceId} AND upload_state='pending'
          AND EXISTS (SELECT 1 FROM workspaces w WHERE w.id=${scope.workspaceId} AND w.owner_user_id=${scope.ownerUserId})
        LIMIT 1`;
      if (!rows.length || rows[0]!.upload_state !== "pending") throw new OpeningSourceError("NOT_FOUND", "Pending upload not found");
      const row = rows[0]!;
      const expires = row.upload_url_expires_at == null
        ? new Date(row.created_at as string | Date).getTime() + PENDING_UPLOAD_TTL_FALLBACK_MS
        : new Date(row.upload_url_expires_at as string | Date).getTime();
      if (!Number.isFinite(expires) || expires <= now().getTime()) throw new OpeningSourceError("CONFLICT", "Upload lease has expired");
      return { source: mapSource(row), expiresAt: new Date(expires).toISOString() };
    },

    async issueUploadTicket(scope, id, sign) {
      return sql.begin(async tx => {
        // Preserve the original source-only boundary before coordinating history.
        // The supplied owner is not authorization input for this method.
        const initial = await tx`SELECT * FROM opening_sources WHERE id=${id} AND workspace_id=${scope.workspaceId}`;
        if (!initial.length) throw new OpeningSourceError("NOT_FOUND", "Source not found");
        if (initial[0]!.upload_state !== "pending") throw new OpeningSourceError("CONFLICT", "Upload is no longer pending");
        const owners = await tx`SELECT owner_user_id FROM workspaces WHERE id=${scope.workspaceId}`;
        if (!owners.length) throw new OpeningSourceError("NOT_FOUND", "Source not found");
        const ownerUserId = owners[0]!.owner_user_id as string;
        try {
          await lockWorkspaceLearningHistory(tx, { workspaceId: scope.workspaceId, ownerUserId });
        } catch (error) {
          if (error instanceof Error && "code" in error && error.code === "NOT_FOUND"
            && error.message === "workspace not found") {
            const current = await tx`SELECT owner_user_id FROM workspaces WHERE id=${scope.workspaceId}`;
            if (!current.length) throw new OpeningSourceError("NOT_FOUND", "Source not found");
            throw new OpeningSourceError("CONFLICT", "Upload history coordination changed");
          }
          throw error;
        }
        // FOR SHARE (not KEY SHARE) fences non-key owner updates through sign
        // and commit. Dynamic owner drift is a coordination conflict, not auth.
        const currentOwners = await tx`SELECT owner_user_id FROM workspaces WHERE id=${scope.workspaceId} FOR SHARE`;
        if (!currentOwners.length) throw new OpeningSourceError("NOT_FOUND", "Source not found");
        if (currentOwners[0]!.owner_user_id !== ownerUserId) {
          throw new OpeningSourceError("CONFLICT", "Upload history coordination changed");
        }
        const rows = await tx`SELECT * FROM opening_sources WHERE id=${id} AND workspace_id=${scope.workspaceId} FOR UPDATE`;
        if (!rows.length) throw new OpeningSourceError("NOT_FOUND", "Source not found");
        const source = mapSource(rows[0] as Record<string, unknown>);
        if (source.uploadState !== "pending") throw new OpeningSourceError("CONFLICT", "Upload is no longer pending");
        // Awaiting the existing signer holds these locks. DB rollback cannot
        // revoke a ticket if a supplied signer has already issued it externally.
        const ticket = await sign(source);
        await tx`UPDATE opening_sources SET upload_url_expires_at=${new Date(ticket.expiresAt)} WHERE id=${id} AND workspace_id=${scope.workspaceId}`;
        return { source, ...ticket };
      });
    },

    async complete(scope, id, actual) {
      return sql.begin(async (tx) => {
        await lockWorkspaceLearningHistory(tx, scope);
        const currentRows = await tx`SELECT * FROM opening_sources
          WHERE id=${id} AND workspace_id=${scope.workspaceId} FOR UPDATE`;
        if (!currentRows.length) throw new OpeningSourceError("NOT_FOUND", `Source not found: ${id}`);
        const current = mapSource(currentRows[0] as Record<string, unknown>);
        if (current.uploadState === "uploaded") return current;
        if (currentRows[0]!.text_capture_intent != null) throw new OpeningSourceError("CONFLICT", "请通过讲解保存流程完成上传。");
        if (current.uploadState !== "pending") {
          throw new OpeningSourceError("CONFLICT", `cannot complete uploadState=${current.uploadState}`);
        }
        await requireActiveCaptureCourse(tx, scope, currentRows[0]!.text_capture_intent?.courseId);
        assertMatch({ bytes: current.bytes, sha256: current.sha256, mime: current.mime }, actual);
        const rows = await tx`
          WITH completed AS (
            UPDATE opening_sources SET upload_state = 'uploaded', updated_at = now()
            WHERE id = ${id} AND workspace_id = ${scope.workspaceId} AND upload_state = 'pending'
            RETURNING *
          ), captured AS (
            INSERT INTO opening_source_versions(source_id,version,workspace_id,bytes,sha256,availability)
            SELECT id,version,workspace_id,bytes,sha256,'available' FROM completed
            ON CONFLICT(source_id,version) DO NOTHING
          ) SELECT * FROM completed
        `;
        if (!rows.length) throw new OpeningSourceError("CONFLICT", "Upload is no longer pending");
        await nextWorkspaceLearningHistoryRevision(tx, scope);
        await invalidateOpeningLearningEligibility(tx, scope, { sourceIds: [id] });
        return mapSource(rows[0] as Record<string, unknown>);
      });
    },
    async completeWithParseJob(scope, id, input) {
      return sql.begin(async (tx) => {
        await lockWorkspaceLearningHistory(tx, scope);
        const owners = await tx`SELECT id, privacy_epoch FROM workspaces WHERE id=${scope.workspaceId} AND owner_user_id=${scope.ownerUserId} FOR SHARE`;
        if (!owners.length) throw new OpeningSourceError("NOT_FOUND", "Workspace not found");
        if (Number((owners[0] as Record<string, unknown>).privacy_epoch ?? 0) !== input.privacyEpoch) {
          throw new OpeningSourceError("CONFLICT", "Workspace privacy settings changed; retry the upload");
        }
        const currentRows = await tx`SELECT * FROM opening_sources WHERE id = ${id} AND workspace_id = ${scope.workspaceId} FOR UPDATE`;
        if (!currentRows.length) throw new OpeningSourceError("NOT_FOUND", `Source not found: ${id}`);
        const current = mapSource(currentRows[0] as Record<string, unknown>);
        if (current.uploadState === "uploaded") { input.onAlreadyCompleted?.(); return current; }
        if (current.uploadState !== "pending") throw new OpeningSourceError("CONFLICT", "Upload is no longer pending");
        const captureIntent = readCaptureIntent(currentRows[0]!.text_capture_intent, current.name);
        if (captureIntent && !input.afterComplete) throw new OpeningSourceError("CONFLICT", "请通过讲解保存流程完成上传。");
        await requireActiveCaptureCourse(tx, scope, captureIntent?.courseId);
        assertMatch({ bytes: current.bytes, sha256: current.sha256, mime: current.mime }, input.actual);
        await input.beforeComplete?.(current);
        const sourceRows = await tx`UPDATE opening_sources SET upload_state = 'uploaded', parse_state = 'queued', error = NULL, updated_at = now() WHERE id = ${id} AND workspace_id = ${scope.workspaceId} AND upload_state = 'pending' RETURNING *`;
        await tx`INSERT INTO opening_source_versions(source_id,version,workspace_id,bytes,sha256,availability)
          SELECT id,version,workspace_id,bytes,sha256,'available' FROM opening_sources
          WHERE id=${id} AND workspace_id=${scope.workspaceId} AND upload_state='uploaded'
          ON CONFLICT(source_id,version) DO NOTHING`;
        const jobId = randomUUID();
        const jobKind = parseJobKindForMime(current.mime);
        await tx`INSERT INTO opening_jobs (id, workspace_id, owner_user_id, key, kind, payload, privacy_epoch) VALUES (${jobId}, ${scope.workspaceId}, ${scope.ownerUserId}, ${input.key}, ${jobKind}, ${tx.json(input.payload as never)}, ${input.privacyEpoch})`;
        await tx`INSERT INTO opening_outbox (workspace_id, job_id, topic, payload) VALUES (${scope.workspaceId}, ${jobId}, 'opening.job.enqueue', ${tx.json({ jobId, kind: jobKind, sourceId: id } as never)})`;
        if (captureIntent) await input.afterComplete!(tx, captureIntent);
        await nextWorkspaceLearningHistoryRevision(tx, scope);
        await invalidateOpeningLearningEligibility(tx, scope, { sourceIds: [id] });
        return mapSource(sourceRows[0] as Record<string, unknown>);
      });
    },
    async retryParseWithJob(scope, id, input) {
      return sql.begin(async (tx) => {
        await lockWorkspaceLearningHistory(tx, scope);
        const owners = await tx`SELECT id, privacy_epoch FROM workspaces WHERE id=${scope.workspaceId} AND owner_user_id=${scope.ownerUserId} FOR SHARE`;
        if (!owners.length) throw new OpeningSourceError("NOT_FOUND", "Workspace not found");
        if (Number((owners[0] as Record<string, unknown>).privacy_epoch ?? 0) !== input.privacyEpoch) {
          throw new OpeningSourceError("CONFLICT", "Workspace privacy settings changed; retry parsing");
        }
        const currentRows = await tx`SELECT * FROM opening_sources WHERE id=${id} AND workspace_id=${scope.workspaceId} FOR UPDATE`;
        if (!currentRows.length) throw new OpeningSourceError("NOT_FOUND", `Source not found: ${id}`);
        const row = currentRows[0] as Record<string, unknown>;
        const current = mapSource(row);
        if (current.uploadState !== "uploaded") throw new OpeningSourceError("CONFLICT", "Only uploaded sources can be parsed again");
        if (current.parseState !== "failed" && !(current.parseState === "ready" && current.error?.code === "PARSE_PARTIAL" && current.error.retryable === true)) throw new OpeningSourceError("CONFLICT", "Only failed or retryable partial sources can be parsed again");
        if (current.error?.code === "PRIVACY_EXCLUDED") throw new OpeningSourceError("CONFLICT", "Excluded sources cannot be parsed again");
        // Clear the public error when queuing, but carry the PDF cap evidence
        // until publication replaces the corresponding chunks and warning.
        const pdfTextCap = current.mime === "application/pdf" ? (row.error as StoredSourceError | null)?.pdfTextCap
          ?? (current.error?.code === "PARSE_PARTIAL" ? current.error.message : undefined) : undefined;
        const sourceRows = await tx`UPDATE opening_sources
          SET parse_state='queued', error=${pdfTextCap === undefined ? null : tx.json({ pdfTextCap })}, updated_at=now()
          WHERE id=${id} AND workspace_id=${scope.workspaceId} AND upload_state='uploaded'
            AND (parse_state='failed' OR (parse_state='ready' AND error->>'code'='PARSE_PARTIAL' AND (error->>'retryable')::boolean))
          RETURNING *`;
        if (!sourceRows.length) throw new OpeningSourceError("CONFLICT", "Source parse state changed; refresh and try again");
        const jobId = randomUUID();
        const jobKind = parseJobKindForMime(current.mime);
        await tx`INSERT INTO opening_jobs (id, workspace_id, owner_user_id, key, kind, payload, privacy_epoch)
          VALUES (${jobId}, ${scope.workspaceId}, ${scope.ownerUserId}, ${input.key}, ${jobKind}, ${tx.json(input.payload as never)}, ${input.privacyEpoch})`;
        await tx`INSERT INTO opening_outbox (workspace_id, job_id, topic, payload)
          VALUES (${scope.workspaceId}, ${jobId}, 'opening.job.enqueue', ${tx.json({ jobId, kind: jobKind, sourceId: id } as never)})`;
        return mapSource(sourceRows[0] as Record<string, unknown>);
      });
    },

    async list(scope) {
      const rows = await sql`
        SELECT s.*, EXISTS (SELECT 1 FROM opening_privacy_exclusions e WHERE e.workspace_id=s.workspace_id AND e.source_id=s.id
          AND (NOT e.source_policy_managed OR e.asset_deleted_at IS NOT NULL OR e.memory_id IS NOT NULL OR s.processing_policy='regional_cloud')) AS independently_excluded
        FROM opening_sources s WHERE s.workspace_id = ${scope.workspaceId}
        ORDER BY s.created_at ASC
      `;
      return rows.map((row) => mapSource(row as Record<string, unknown>));
    },

    async markParseState(scope, id, state, error = null) {
      const write = async (tx: Sql) => {
        const rows = await tx`UPDATE opening_sources SET parse_state = ${state}, error = ${tx.json(error as never)}, updated_at = now() WHERE id = ${id} AND workspace_id = ${scope.workspaceId} RETURNING *`;
        if (!rows.length) throw new OpeningSourceError("NOT_FOUND", `Source not found: ${id}`);
        return mapSource(rows[0] as Record<string, unknown>);
      };
      // Identity-only sentinel: roll back a lazy history ensure if the workspace
      // disappears before its business lock, then preserve the source UUID error.
      const workspaceDeleted = new Error("parse state workspace deleted");
      try {
        return await sql.begin(async (tx) => {
          const execution = scope.jobExecution;
          let ownerUserId: string;
          if (execution) {
            // Same predicates/order as the original gate, but no business lock
            // before history. Stale execution still wins over missing/bad source.
            const workspaces = await tx`SELECT id FROM workspaces
              WHERE id = ${scope.workspaceId} AND owner_user_id = ${scope.ownerUserId}
                AND privacy_epoch = ${execution.privacyEpoch}`;
            const jobs = workspaces.length ? await tx`SELECT id FROM opening_jobs
              WHERE id = ${execution.id} AND workspace_id = ${scope.workspaceId} AND owner_user_id = ${scope.ownerUserId}
                AND state = 'running' AND claim_token = ${execution.token}` : [];
            if (!jobs.length) throw Object.assign(new Error("job execution is no longer current"), { code: "CONFLICT" });
            ownerUserId = scope.ownerUserId;
          } else {
            // Caller owner was never auth input here (including empty legacy
            // owners). Canonical owner is only the internal history key.
            const owners = await tx`SELECT owner_user_id FROM workspaces WHERE id=${scope.workspaceId}`;
            if (!owners.length) return write(tx as unknown as Sql);
            ownerUserId = owners[0]!.owner_user_id as string;
          }
          try {
            await lockWorkspaceLearningHistory(tx, { workspaceId: scope.workspaceId, ownerUserId });
          } catch (failure) {
            if (failure instanceof Error && "code" in failure && failure.code === "NOT_FOUND"
              && failure.message === "workspace not found") {
              if (execution) throw Object.assign(new Error("job execution is no longer current"), { code: "CONFLICT" });
              const current = await tx`SELECT owner_user_id FROM workspaces WHERE id=${scope.workspaceId}`;
              if (!current.length) return write(tx as unknown as Sql);
              throw new OpeningSourceError("CONFLICT", "Parse state history coordination changed");
            }
            throw failure;
          }
          if (execution) {
            // Keep the original locked workspace -> job reread after history.
            await lockOpeningJobExecution(tx, scope);
          } else {
            const current = await tx`SELECT owner_user_id FROM workspaces WHERE id=${scope.workspaceId} FOR SHARE`;
            if (!current.length) throw workspaceDeleted;
            if (current[0]!.owner_user_id !== ownerUserId) {
              throw new OpeningSourceError("CONFLICT", "Parse state history coordination changed");
            }
          }
          return write(tx as unknown as Sql);
        });
      } catch (failure) {
        if (failure !== workspaceDeleted) throw failure;
        // No UPDATE after rollback: retain invalid UUID cast precedence without
        // publishing to a recreated workspace or leaving an orphan history row.
        await sql`SELECT ${id}::uuid, ${scope.workspaceId}::uuid`;
        throw new OpeningSourceError("NOT_FOUND", `Source not found: ${id}`);
      }
    },

    async createWithParseJob(scope, input) {
      const kind = input.kind ?? "parse";
      return sql.begin(async (tx) => {
        await reserveOpeningSourceQuota(tx, scope, input.source.bytes, quota);
        const sourceId = randomUUID();
        const sourceRows = await tx`
          INSERT INTO opening_sources (
            id, workspace_id, name, mime, bytes, sha256, version,
            upload_state, parse_state, error, processing_region
          ) VALUES (
            ${sourceId}, ${scope.workspaceId}, ${input.source.name}, ${input.source.mime},
            ${input.source.bytes}, ${input.source.sha256}, 0, 'pending', 'not_started', NULL, ${sourceProcessingRegion()}
          )
          RETURNING *
        `;
        const jobId = randomUUID();
        const jobRows = await tx`
          INSERT INTO opening_jobs (id, workspace_id, owner_user_id, key, kind, payload, privacy_epoch)
          VALUES (
            ${jobId}, ${scope.workspaceId}, ${scope.ownerUserId}, ${input.key}, ${kind},
            ${tx.json(input.payload as never)}, ${input.privacyEpoch}
          )
          RETURNING *
        `;
        await tx`
          INSERT INTO opening_outbox (workspace_id, job_id, topic, payload)
          VALUES (
            ${scope.workspaceId}, ${jobId}, 'opening.job.enqueue',
            ${tx.json({ jobId, kind, sourceId } as never)}
          )
        `;
        return {
          source: mapSource(sourceRows[0] as Record<string, unknown>),
          job: {
            id: (jobRows[0] as Record<string, unknown>).id as string,
            workspaceId: scope.workspaceId,
            ownerUserId: scope.ownerUserId,
            key: input.key,
            kind,
            payload: input.payload,
            result: null,
            state: (jobRows[0] as Record<string, unknown>).state as string,
            privacyEpoch: input.privacyEpoch,
          } satisfies OpeningJobRecord,
        };
      });
    },

    sweepExpiredPendingUploads(scope, options) {
      return sweepExpiredPendingUploadsQuery(sql, { workspaceId: scope.workspaceId }, options);
    },

    resolveLegacyFinalKey(scope, sourceId, canonicalFinalKey) {
      return resolveLegacySourceFinalKey(sql, scope, sourceId, canonicalFinalKey);
    },
  };
}
