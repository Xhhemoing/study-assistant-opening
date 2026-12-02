import { randomUUID } from "node:crypto";
import type { Sql, TransactionSql } from "postgres";
import type { SourceActionInput, SourceDeletion, SourceImpact } from "@aistudy/contracts";
import { effectiveSourceProcessingPolicy, hasSourceProcessingRegionBoundary, OpeningSourceError, parseJobKindForMime, sourceProcessingRegion, type OpeningScope,
  type SourceProcessingPin, type SourceProcessingPolicy } from "./opening-sources";
import { lockWorkspaceLearningHistory, nextWorkspaceLearningHistoryRevision } from "./opening-learning-facts";
import { invalidateOpeningLearningEligibility } from "./opening-learning-eligibility";
import { advanceOpeningWorkspacePrivacyEpoch, withOpeningTutorStreamFenceCommit } from "./opening-tutor-stream-fence";
import { enqueueOpeningSourceIndex } from "./opening-source-index-jobs";

type Keys = { stagingKey(id: string): string; finalKey(id: string, version: number): string };
type StagingKeyProvider = Pick<Keys, "stagingKey">;
export type CleanupOptions = {
  extraKeys?: readonly string[];
  keys?: StagingKeyProvider;
};
const defaultStagingKeys: StagingKeyProvider = {
  stagingKey: (id: string) => `opening/staging/${id}`,
};

/** The caller owns the workspace and source locks and has recorded the exclusion. */
export async function withdrawDerivedSourceProcessing(tx: TransactionSql, scope: OpeningScope, sourceId: string, mime: string) {
  const receipts = await tx`DELETE FROM opening_jobs WHERE workspace_id=${scope.workspaceId} AND lower(payload->>'sourceId')=${sourceId}
    AND kind='parse-media' AND payload->>'receiptKind' IN ('transcribe-chunk','keyframe-object')
    RETURNING CASE WHEN payload->>'receiptKind'='keyframe-object' THEN key END AS image_object_key`;
  await tx`DELETE FROM opening_source_visual_recognitions WHERE source_id=${sourceId} AND workspace_id=${scope.workspaceId}`;
  const chunks = await tx`DELETE FROM opening_source_chunks c WHERE c.source_id=${sourceId} AND NOT c.native_extraction AND (
    ${mime === "application/pdf" || mime.startsWith("audio/") || mime.startsWith("video/")}
    OR (${mime.startsWith("image/")} AND c.text <> '')
  ) RETURNING c.image_object_key`;
  await tx`DELETE FROM opening_pdf_parse_segments WHERE source_id=${sourceId} AND workspace_id=${scope.workspaceId}`;
  await tx`DELETE FROM opening_source_embeddings WHERE source_id=${sourceId}`;
  const prefix = `opening/sources/${sourceId}/`;
  const keys = [...new Set([...receipts, ...chunks].flatMap(row => {
    const key = row.image_object_key;
    return typeof key === "string" && key.toLowerCase().startsWith(prefix)
      && /^v\d+\/frames\/(?:policy-\d+-[\da-f-]+\/)?\d+\.png$/iu.test(key.slice(prefix.length)) ? [key] : [];
  }))];
  if (keys.length) await tx`INSERT INTO opening_jobs(workspace_id,owner_user_id,key,kind,payload,state)
    SELECT ${scope.workspaceId},${scope.ownerUserId},frames.key,'parse-media',
      jsonb_build_object('sourceId',${sourceId}::text,'receiptKind','keyframe-cleanup'),'succeeded'
    FROM unnest(${keys}::text[]) AS frames(key)
    ON CONFLICT(workspace_id,key) DO UPDATE SET payload=EXCLUDED.payload, updated_at=now()`;
  return chunks.length > 0;
}

/** Cleanup receipts are durable and are kept off the dispatch outbox. */
export async function sweepRevokedSourceKeyframes(sql: Sql, deleteObject: (key: string) => Promise<void>) {
  const receipts = await sql`SELECT id FROM opening_jobs WHERE kind='parse-media'
    AND payload->>'receiptKind'='keyframe-cleanup' AND updated_at < now() - interval '5 minutes'
    ORDER BY updated_at,id LIMIT 32`;
  for (const receipt of receipts) await sql.begin(async tx => {
    const [row] = await tx`SELECT key,payload->>'sourceId' AS source_id FROM opening_jobs WHERE id=${receipt.id}
      AND payload->>'receiptKind'='keyframe-cleanup' FOR UPDATE SKIP LOCKED`;
    if (!row) return;
    const key = String(row.key);
    if (!key.toLowerCase().startsWith(`opening/sources/${String(row.source_id).toLowerCase()}/`)) {
      throw new Error("Invalid revoked source keyframe object key");
    }
    await deleteObject(key);
    await tx`DELETE FROM opening_jobs WHERE id=${receipt.id}`;
  });
}

async function changeProcessingPolicy(tx: TransactionSql, scope: OpeningScope, sourceId: string,
  source: Record<string, unknown>, processingPolicy: SourceProcessingPolicy, processingRegion: string | null, now: Date, epoch: number,
): Promise<SourceProcessingPin> {
  const key = { sourceId, sourceVersion: Number(source.version) };
  const mime = String(source.mime), kind = parseJobKindForMime(mime);
  await tx`UPDATE opening_jobs SET state='cancelled', result=NULL, updated_at=${now}
    WHERE workspace_id=${scope.workspaceId} AND lower(payload->>'sourceId')=${sourceId}
      AND kind IN ('parse','parse-media','index-source') AND state IN ('queued','running')`;
  await tx`DELETE FROM opening_outbox o USING opening_jobs j
    WHERE o.job_id=j.id AND o.state IN ('pending','failed') AND j.workspace_id=${scope.workspaceId}
      AND lower(j.payload->>'sourceId')=${sourceId} AND j.kind IN ('parse','parse-media','index-source')
      AND j.state='cancelled'`;
  const withdrewChunks = processingPolicy !== "regional_cloud"
    && await withdrawDerivedSourceProcessing(tx, scope, sourceId, mime);
  const [readable] = source.parse_state === "ready" && processingPolicy !== "read_only"
    ? await tx`SELECT EXISTS (SELECT 1 FROM opening_source_chunks
      WHERE source_id=${sourceId} AND source_version=${key.sourceVersion} AND text ~ '[^[:space:]]') AS ready`
    : [];
  const ready = Boolean(readable?.ready);
  const restoreProcessing = processingPolicy !== "read_only" && (!ready || processingPolicy === "regional_cloud")
    && (kind === "parse-media" || mime === "application/pdf" || mime.startsWith("image/"));
  const reparse = source.upload_state === "uploaded" && (withdrewChunks || restoreProcessing
    || ["queued", "running"].includes(String(source.parse_state)));
  const reindex = processingPolicy === "regional_cloud" && ready;
  const [updated] = await tx`UPDATE opening_sources SET processing_policy=${processingPolicy}, processing_region=${processingRegion},
    policy_revision=policy_revision+1, updated_at=${now},
    parse_state=CASE WHEN ${reparse && !reindex} THEN 'queued' ELSE parse_state END,
    error=CASE WHEN ${reparse && !reindex} THEN NULL ELSE error END
    WHERE id=${sourceId} AND workspace_id=${scope.workspaceId} RETURNING policy_revision`;
  const policyRevision = Number(updated!.policy_revision);
  if (reparse) {
    const jobId = randomUUID();
    await tx`INSERT INTO opening_jobs(id,workspace_id,owner_user_id,key,kind,payload,privacy_epoch)
      VALUES(${jobId},${scope.workspaceId},${scope.ownerUserId},${`${kind}:${sourceId}:policy:${policyRevision}`},
        ${kind},${tx.json({ ...key, policyRevision })},${epoch})`;
    await tx`INSERT INTO opening_outbox(workspace_id,job_id,topic,payload)
      VALUES(${scope.workspaceId},${jobId},'opening.job.enqueue',${tx.json({ jobId, kind, sourceId })})`;
  }
  if (reindex) {
    await enqueueOpeningSourceIndex(tx, scope, sourceId, key.sourceVersion);
  }
  return { processingPolicy, policyRevision, processingRegion };
}

export const CONNECTOR_PUT_TIMEOUT_MS = 30_000;
export const CONNECTOR_RESERVATION_GRACE_MS = 60_000;
type Cleanup = { keys: string[]; notBefore: string | null; connectorReservation?: boolean };
type Db = Sql | TransactionSql;

async function owner(db: Db, scope: OpeningScope, lock = false) {
  const rows = await db`SELECT id FROM workspaces WHERE id=${scope.workspaceId}
    AND owner_user_id=${scope.ownerUserId} ${lock ? db`FOR UPDATE` : db``}`;
  if (!rows.length) throw new OpeningSourceError("NOT_FOUND", "Workspace not found");
}

async function courses(db: Db, scope: OpeningScope, id: string): Promise<SourceImpact["courses"]> {
  const rows = await db`SELECT m.id, c.id AS course_id, c.title, c.archived_at
    FROM course_asset_memberships m JOIN courses c ON c.id=m.course_id AND c.workspace_id=m.workspace_id
    WHERE m.workspace_id=${scope.workspaceId} AND m.asset_type='source' AND m.asset_id=${id}
    ORDER BY c.title, m.id`;
  return rows.map(row => ({ membershipId: String(row.id), courseId: String(row.course_id), title: String(row.title),
    archivedAt: row.archived_at ? new Date(row.archived_at).toISOString() : null }));
}

function isConnectorReservationRow(row: Record<string, unknown>): boolean {
  if (row.id == null || row.source_id == null || row.memory_id != null) return false;
  return String(row.id).toLowerCase() === connectorReservationId(String(row.source_id));
}

export function stagingDiscoveryPendingKey(sourceId: string): string {
  return `opening/sources/${sourceId.toLowerCase()}/.staging-discovery-pending`;
}

function validExtraObjectKeys(canonicalId: string, keys: StagingKeyProvider, extraKeys?: readonly string[]): string[] {
  if (!extraKeys?.length) return [];
  const ownPrefix = `opening/sources/${canonicalId}/`;
  const ownStagingKeyLower = keys.stagingKey(canonicalId).toLowerCase();
  return extraKeys.filter(extraKey => {
    const lowerExtra = extraKey.toLowerCase();
    return !extraKey.includes("..") && (lowerExtra === ownStagingKeyLower || lowerExtra.startsWith(ownPrefix));
  });
}

async function mergeExtraPendingKeys(
  tx: TransactionSql,
  scope: OpeningScope,
  row: Record<string, unknown>,
  canonicalId: string,
  keys: StagingKeyProvider,
  extraKeys?: readonly string[],
): Promise<void> {
  if (String(row.id ?? "").toLowerCase() === connectorReservationId(canonicalId)) return;
  const validExtra = validExtraObjectKeys(canonicalId, keys, extraKeys);
  if (!validExtra.length) return;
  const existingKeys = (row.pending_object_keys as string[] | null) ?? [];
  const mergedKeys = [...new Set([...existingKeys, ...validExtra])];
  if (mergedKeys.length > existingKeys.length) {
    await tx`UPDATE opening_privacy_exclusions SET pending_object_keys=${mergedKeys}
      WHERE workspace_id=${scope.workspaceId} AND source_id=${canonicalId} AND asset_deleted_at IS NOT NULL`;
    row.pending_object_keys = mergedKeys;
  }
}

function cleanup(row: Record<string, unknown>): Cleanup {
  return {
    keys: (row.pending_object_keys as string[] | null) ?? [],
    notBefore: row.cleanup_not_before ? new Date(row.cleanup_not_before as Date).toISOString() : null,
    ...(isConnectorReservationRow(row) ? { connectorReservation: true } : {}),
  };
}

// Ordinary exclusions are generated as UUIDv4. Use the attempt's UUID with
// the application-defined UUIDv8 version nibble only for temporary receipts.
export function connectorReservationId(sourceId: string) {
  const normalized = sourceId.toLowerCase();
  return normalized.slice(0, 14) + "8" + normalized.slice(15);
}

async function tryReleaseConnectorReservation(
  tx: TransactionSql,
  scope: OpeningScope,
  id: string,
  key: string,
  options?: { enforceNotBefore?: boolean; now?: Date },
): Promise<"released" | "deferred" | "none"> {
  const canonicalId = id.toLowerCase();
  const [receipt] = await tx`SELECT id, cleanup_not_before FROM opening_privacy_exclusions
    WHERE workspace_id=${scope.workspaceId} AND source_id=${canonicalId} AND id=${connectorReservationId(canonicalId)}
      AND asset_deleted_at IS NOT NULL AND pending_object_keys=ARRAY[${key}]::text[]
      AND NOT EXISTS (SELECT 1 FROM opening_sources WHERE id=${canonicalId})
    FOR UPDATE`;
  if (!receipt) return "none";
  if (options?.enforceNotBefore && receipt.cleanup_not_before) {
    const cutoff = options.now ?? new Date();
    if (new Date(receipt.cleanup_not_before as Date) > cutoff) return "deferred";
  }
  const removed = await tx`DELETE FROM opening_source_versions WHERE workspace_id=${scope.workspaceId}
    AND source_id=${canonicalId} AND version=0 AND availability='unavailable' AND sha256 IS NULL
    AND material_manifest IS NULL RETURNING source_id`;
  if (!removed.length) throw new OpeningSourceError("CONFLICT", "Connector reservation changed");
  await tx`DELETE FROM opening_privacy_exclusions WHERE id=${receipt.id}`;
  return "released";
}

export async function releaseConnectorReservation(
  tx: TransactionSql,
  scope: OpeningScope,
  id: string,
  key: string,
  options?: { enforceNotBefore?: boolean; now?: Date },
) {
  return (await tryReleaseConnectorReservation(tx, scope, id, key, options)) === "released";
}

async function claimCleanup(
  tx: TransactionSql,
  scope: OpeningScope,
  id: string,
  options?: CleanupOptions,
): Promise<Cleanup> {
  const canonicalInputId = id.toLowerCase();
  const [row] = await tx`SELECT id, source_id, pending_object_keys, cleanup_not_before FROM opening_privacy_exclusions
    WHERE workspace_id=${scope.workspaceId} AND source_id=${canonicalInputId} AND asset_deleted_at IS NOT NULL FOR UPDATE`;
  if (!row) throw new OpeningSourceError("NOT_FOUND", "Deletion receipt not found");
  const canonicalId = String(row.source_id).toLowerCase();
  if (String(row.id).toLowerCase() === connectorReservationId(canonicalId)) {
    // A running publisher may still commit this key. Only expose it once its
    // session lock is gone and its reservation row is still present.
    const [lock] = await tx`SELECT pg_try_advisory_xact_lock(hashtextextended(${canonicalId}, 0)) AS acquired`;
    if (!lock?.acquired) throw new OpeningSourceError("CONFLICT", "Connector upload in progress");
  } else {
    await mergeExtraPendingKeys(
      tx,
      scope,
      row,
      canonicalId,
      options?.keys ?? defaultStagingKeys,
      options?.extraKeys,
    );
  }
  return cleanup(row);
}

export function createOpeningSourceActionsRepository(sql: Sql) {
  return {
    async impact(scope: OpeningScope, id: string): Promise<SourceImpact> {
      const canonicalId = id.toLowerCase();
      await owner(sql, scope);
      const rows = await sql`SELECT s.version,s.processing_policy,s.policy_revision,s.processing_region, EXISTS(SELECT 1 FROM opening_privacy_exclusions e
          WHERE e.workspace_id=s.workspace_id AND e.source_id=s.id) AS excluded,
          EXISTS(SELECT 1 FROM opening_privacy_exclusions e WHERE e.workspace_id=s.workspace_id AND e.source_id=s.id
            AND (NOT e.source_policy_managed OR e.asset_deleted_at IS NOT NULL OR e.memory_id IS NOT NULL OR s.processing_policy='regional_cloud')) AS independently_excluded
        FROM opening_sources s WHERE s.id=${canonicalId} AND s.workspace_id=${scope.workspaceId}`;
      if (!rows.length) throw new OpeningSourceError("NOT_FOUND", "Source not found");
      const row = rows[0]!;
      return { sourceId: canonicalId, version: Number(row.version), aiExcluded: Boolean(row.excluded),
        processingPolicy: effectiveSourceProcessingPolicy(row), policyRevision: Number(row.policy_revision), processingRegion: row.processing_region as string | null,
        localRecognitionLocation: "regional_server", courses: await courses(sql, scope, canonicalId) };
    },

    /**
     * Read-only ownership preflight before scanning shared staging storage, so
     * missing or foreign-tenant targets fail with 404 without holding a DB lock
     * or listing S3 objects.
     */
    async shouldDiscoverStaging(
      scope: OpeningScope,
      id: string,
      input: { action: "delete"; expectedVersion: number } | { action: "retry_cleanup" },
    ): Promise<boolean> {
      const canonicalId = id.toLowerCase();
      await owner(sql, scope);
      if (input.action === "retry_cleanup") {
        const [row] = await sql`SELECT id, source_id, pending_object_keys, cleanup_not_before FROM opening_privacy_exclusions
          WHERE workspace_id=${scope.workspaceId} AND source_id=${canonicalId} AND asset_deleted_at IS NOT NULL`;
        if (!row) throw new OpeningSourceError("NOT_FOUND", "Deletion receipt not found");
        return !isConnectorReservationRow(row);
      }
      const sourceRows = await sql`SELECT version, upload_url_expires_at FROM opening_sources
        WHERE id=${canonicalId} AND workspace_id=${scope.workspaceId}`;
      if (sourceRows.length) {
        if (Number(sourceRows[0]!.version) !== input.expectedVersion) {
          throw new OpeningSourceError("CONFLICT", "Source changed; review its impact again");
        }
        return true;
      }
      const existing = await sql`SELECT * FROM opening_privacy_exclusions
        WHERE workspace_id=${scope.workspaceId} AND source_id=${canonicalId}`;
      if (existing[0]?.asset_deleted_at) {
        return !isConnectorReservationRow(existing[0]);
      }
      throw new OpeningSourceError("NOT_FOUND", "Source not found");
    },

    async apply(
      scope: OpeningScope,
      id: string,
      input: Exclude<SourceActionInput, { action: "retry_cleanup" }>,
      keys: Keys,
      now: Date,
      options?: { extraKeys?: readonly string[] },
    ): Promise<{ deleted: boolean; cleanup: Cleanup; policy?: SourceProcessingPin }> {
      const canonicalId = id.toLowerCase();
      return withOpeningTutorStreamFenceCommit(sql, async tx => {
        await lockWorkspaceLearningHistory(tx, scope);
        await owner(tx, scope, true);
        const sourceRows = input.action === "delete" ? await tx`SELECT version, upload_url_expires_at FROM opening_sources
          WHERE id=${canonicalId} AND workspace_id=${scope.workspaceId} FOR UPDATE`
          : await tx`SELECT version, processing_policy, policy_revision, processing_region, mime, upload_state, parse_state FROM opening_sources
          WHERE id=${canonicalId} AND workspace_id=${scope.workspaceId} FOR UPDATE`;
        const existing = await tx`SELECT * FROM opening_privacy_exclusions WHERE workspace_id=${scope.workspaceId} AND source_id=${canonicalId} FOR UPDATE`;
        if (!sourceRows.length) {
          if (input.action === "delete" && existing[0]?.asset_deleted_at) {
            const receipt = existing[0];
            const receiptSourceId = String(receipt.source_id).toLowerCase();
            if (String(receipt.id).toLowerCase() === connectorReservationId(receiptSourceId)) {
              return { deleted: true, cleanup: await claimCleanup(tx, scope, receiptSourceId) };
            }
            await mergeExtraPendingKeys(tx, scope, receipt, receiptSourceId, keys, options?.extraKeys);
            return { deleted: true, cleanup: cleanup(receipt) };
          }
          throw new OpeningSourceError("NOT_FOUND", "Source not found");
        }
        const source = sourceRows[0]!;
        if (Number(source.version) !== input.expectedVersion) throw new OpeningSourceError("CONFLICT", "Source changed; review its impact again");
        const exclusion = existing[0];
        const independentlyExcluded = Boolean(exclusion
          && (!exclusion.source_policy_managed || exclusion.asset_deleted_at || exclusion.memory_id));
        const currentPolicy = effectiveSourceProcessingPolicy({ ...source,
          independently_excluded: independentlyExcluded || Boolean(exclusion && source.processing_policy === "regional_cloud") });
        const policyRevision = Number(source.policy_revision ?? 0);
        const currentRegion = (source.processing_region as string | null) ?? null;
        const emptyCleanup = { keys: [], notBefore: null };
        if (input.action === "exclude" && independentlyExcluded) {
          return { deleted: false, cleanup: emptyCleanup, policy: { processingPolicy: "read_only", policyRevision, processingRegion: currentRegion } };
        }
        if (input.action === "set_processing_policy" && input.expectedPolicyRevision !== policyRevision) {
          throw new OpeningSourceError("CONFLICT", "Source processing policy changed; review its impact again");
        }
        const refs = await courses(tx, scope, canonicalId);
        if (refs.some(ref => !input.expectedMembershipIds.includes(ref.membershipId))
          || (input.action === "set_processing_policy" && new Set(input.expectedMembershipIds).size !== refs.length)) {
          throw new OpeningSourceError("CONFLICT", "Course references changed; review the impact again");
        }
        const policy = input.action === "set_processing_policy" ? input.processingPolicy : "read_only";
        const processingRegion = currentRegion ?? sourceProcessingRegion();
        if (input.action === "set_processing_policy" && policy !== "read_only" && !processingRegion && hasSourceProcessingRegionBoundary()) {
          throw new OpeningSourceError("CONFLICT", "Source processing region must be configured before authorization");
        }
        if (input.action === "set_processing_policy" && policy !== "read_only" && independentlyExcluded) {
          throw new OpeningSourceError("CONFLICT", "An independent privacy exclusion still applies to this source");
        }
        if (input.action === "set_processing_policy" && policy === currentPolicy && source.processing_policy === policy && currentRegion === processingRegion) {
          if (policy === "read_only"
            && await withdrawDerivedSourceProcessing(tx, scope, canonicalId, String(source.mime))) {
            await tx`UPDATE opening_sources SET parse_state='failed',error=${tx.json({
              code: "PARSE_POLICY_CHANGED", message: "资料授权已变化，可重新提取原生文本。", retryable: true,
            })},updated_at=${now} WHERE id=${canonicalId}`;
          }
          return { deleted: false, cleanup: emptyCleanup, policy: { processingPolicy: policy, policyRevision, processingRegion } };
        }
        if (input.action === "delete") {
          await tx`INSERT INTO opening_privacy_exclusions(id,workspace_id,source_id,deleted_at)
            VALUES(${randomUUID()},${scope.workspaceId},${canonicalId},${now}) ON CONFLICT(workspace_id,source_id) DO NOTHING`;
        } else if (input.action === "exclude") {
          await tx`INSERT INTO opening_privacy_exclusions(id,workspace_id,source_id,deleted_at,source_policy_managed)
            VALUES(${randomUUID()},${scope.workspaceId},${canonicalId},${now},false)
            ON CONFLICT(workspace_id,source_id) DO UPDATE SET source_policy_managed=false, deleted_at=EXCLUDED.deleted_at
            WHERE opening_privacy_exclusions.source_policy_managed`;
        } else if (policy === "regional_cloud") {
          await tx`DELETE FROM opening_privacy_exclusions WHERE workspace_id=${scope.workspaceId} AND source_id=${canonicalId}
            AND source_policy_managed AND memory_id IS NULL AND asset_deleted_at IS NULL`;
        } else {
          await tx`INSERT INTO opening_privacy_exclusions(id,workspace_id,source_id,deleted_at,source_policy_managed)
            VALUES(${randomUUID()},${scope.workspaceId},${canonicalId},${now},true)
            ON CONFLICT(workspace_id,source_id) DO UPDATE SET source_policy_managed=EXCLUDED.source_policy_managed
            WHERE opening_privacy_exclusions.source_policy_managed AND opening_privacy_exclusions.memory_id IS NULL
              AND opening_privacy_exclusions.asset_deleted_at IS NULL`;
        }
        await tx`UPDATE opening_course_knowledge SET node_definitions='{}'::jsonb
          WHERE workspace_id=${scope.workspaceId} AND owner_user_id=${scope.ownerUserId} AND source_versions ? ${canonicalId}`;
        await nextWorkspaceLearningHistoryRevision(tx, scope);
        await invalidateOpeningLearningEligibility(tx, scope, { sourceIds: [canonicalId] });
        if (input.action === "exclude") {
          await tx`UPDATE opening_jobs SET state='cancelled', result=NULL, updated_at=${now}
            WHERE workspace_id=${scope.workspaceId} AND lower(payload->>'sourceId')=${canonicalId}
              AND kind IN ('parse','parse-media','index-source') AND state IN ('queued','running')`;
          await tx`DELETE FROM opening_outbox o USING opening_jobs j
            WHERE o.job_id=j.id AND o.state IN ('pending','failed') AND j.workspace_id=${scope.workspaceId}
              AND lower(j.payload->>'sourceId')=${canonicalId} AND j.kind IN ('parse','parse-media','index-source')
              AND j.state='cancelled'`;
          if (source.upload_state === "uploaded" && ["queued", "running"].includes(String(source.parse_state))) {
            await tx`UPDATE opening_sources SET parse_state='failed', error=${tx.json({
              code: "PARSE_POLICY_CHANGED", message: "资料授权已变化，可重新提取原生文本。", retryable: true,
            })}::jsonb || CASE WHEN error ? 'pdfTextCap' THEN jsonb_build_object('pdfTextCap', error->'pdfTextCap') ELSE '{}'::jsonb END,
              updated_at=${now}
              WHERE id=${canonicalId} AND workspace_id=${scope.workspaceId}
                AND upload_state='uploaded' AND parse_state IN ('queued','running')
                AND NOT EXISTS (SELECT 1 FROM opening_jobs active WHERE active.workspace_id=${scope.workspaceId}
                  AND lower(active.payload->>'sourceId')=${canonicalId} AND active.kind IN ('parse','parse-media')
                  AND active.state IN ('queued','running'))`;
          }
          await tx`DELETE FROM opening_source_visual_recognitions WHERE source_id=${canonicalId} AND workspace_id=${scope.workspaceId}`;
          await tx`DELETE FROM opening_source_embeddings WHERE source_id=${canonicalId}`;
          await advanceOpeningWorkspacePrivacyEpoch(tx, scope);
          return { deleted: false, cleanup: emptyCleanup, policy: { processingPolicy: "read_only", policyRevision, processingRegion: currentRegion } };
        }
        if (input.action !== "delete") {
          const epoch = await advanceOpeningWorkspacePrivacyEpoch(tx, scope);
          return { deleted: false, cleanup: emptyCleanup, policy: await changeProcessingPolicy(tx, scope, canonicalId, source, policy, processingRegion, now, epoch) };
        }

        const versions = await tx`SELECT version FROM opening_source_versions WHERE workspace_id=${scope.workspaceId} AND source_id=${canonicalId}
          UNION SELECT source_version AS version FROM opening_source_chunks WHERE source_id=${canonicalId}`;
        const versionNumbers = [Number(source.version), ...versions.map(row => Number(row.version))];
        const upperId = canonicalId.toUpperCase();
        const variantIds = new Set([canonicalId]);
        if (upperId !== canonicalId) variantIds.add(upperId);
        if (id !== canonicalId) variantIds.add(id);
        const objectKeys = new Set<string>();
        for (const variantId of variantIds) {
          objectKeys.add(keys.stagingKey(variantId));
          for (const version of versionNumbers) {
            objectKeys.add(keys.finalKey(variantId, version));
          }
        }
        const sourcePrefix = "opening/sources/";
        const ownPrefix = `${sourcePrefix}${canonicalId}/`;
        for (const extraKey of validExtraObjectKeys(canonicalId, keys, options?.extraKeys)) {
          objectKeys.add(extraKey);
        }
        const images = await tx`SELECT image_object_key FROM opening_source_chunks
          WHERE source_id=${canonicalId} AND image_object_key IS NOT NULL
          UNION ALL SELECT key AS image_object_key FROM opening_jobs
          WHERE workspace_id=${scope.workspaceId} AND kind IN ('parse', 'parse-media')
            AND lower(payload->>'sourceId')=${canonicalId} AND lower(key) LIKE ${`${ownPrefix}v%`}`;
        for (const row of images) {
          const key = String(row.image_object_key);
          if (!key.toLowerCase().startsWith(ownPrefix) || key.includes("..")) {
            throw new OpeningSourceError("CONFLICT", "A stored image has unverifiable ownership; deletion requires repair");
          }
          objectKeys.add(key);
          const recordedId = key.slice(sourcePrefix.length, sourcePrefix.length + canonicalId.length);
          if (!variantIds.has(recordedId)) {
            variantIds.add(recordedId);
            objectKeys.add(keys.stagingKey(recordedId));
            for (const version of versionNumbers) {
              objectKeys.add(keys.finalKey(recordedId, version));
            }
          }
        }
        // Legacy rows predate lease tracking: wait one complete signing lifetime from this deletion.
        const notBefore = source.upload_url_expires_at ? new Date(source.upload_url_expires_at) : new Date(now.getTime() + 900_000);
        const pending = [...objectKeys];
        await tx`UPDATE opening_privacy_exclusions SET asset_deleted_at=${now}, pending_object_keys=${pending}, cleanup_not_before=${notBefore}
          WHERE workspace_id=${scope.workspaceId} AND source_id=${canonicalId}`;
        await tx`DELETE FROM course_asset_memberships WHERE workspace_id=${scope.workspaceId} AND asset_type='source' AND asset_id=${canonicalId}`;
        await tx`UPDATE opening_source_versions SET availability='unavailable' WHERE workspace_id=${scope.workspaceId} AND source_id=${canonicalId}`;
        await tx`DELETE FROM opening_sources WHERE workspace_id=${scope.workspaceId} AND id=${canonicalId}`;
        await advanceOpeningWorkspacePrivacyEpoch(tx, scope);
        return { deleted: true, cleanup: { keys: pending, notBefore: notBefore.toISOString() } };
      });
    },

    async cleanup(scope: OpeningScope, id: string, options?: CleanupOptions): Promise<Cleanup> {
      return sql.begin(async tx => {
        await owner(tx, scope);
        return claimCleanup(tx, scope, id, options);
      });
    },

    async cleaned(scope: OpeningScope, id: string, key: string, now = new Date()): Promise<boolean> {
      const canonicalId = id.toLowerCase();
      return sql.begin(async tx => {
        await owner(tx, scope);
        const status = await tryReleaseConnectorReservation(tx, scope, canonicalId, key, {
          enforceNotBefore: true,
          now,
        });
        if (status === "released") return true;
        if (status === "deferred") return false;
        await tx`UPDATE opening_privacy_exclusions SET pending_object_keys=array_remove(pending_object_keys,${key})
          WHERE workspace_id=${scope.workspaceId} AND source_id=${canonicalId} AND asset_deleted_at IS NOT NULL`;
        return false;
      });
    },

    async listPending(scope: OpeningScope, now: Date): Promise<SourceDeletion[]> {
      await owner(sql, scope);
      const rows = await sql`SELECT source_id, cardinality(pending_object_keys) AS pending, cleanup_not_before
        FROM opening_privacy_exclusions WHERE workspace_id=${scope.workspaceId} AND asset_deleted_at IS NOT NULL
          AND cardinality(pending_object_keys)>0 ORDER BY asset_deleted_at`;
      return rows.map(row => ({ sourceId: String(row.source_id), cleanupPending: Number(row.pending),
        retryAfter: row.cleanup_not_before && new Date(row.cleanup_not_before) > now ? new Date(row.cleanup_not_before).toISOString() : null }));
    },
  };
}
