import { randomUUID } from "node:crypto";
import { loadOpeningUploadQuota } from "@aistudy/config";
import {
  createOpeningSourceRepository,
  createOpeningSourceActionsRepository,
  createOpeningSourceChunksRepository,
  createOpeningPrivacyRepository,
  createOpeningKnowledgeRepository,
  readOpeningExamPublicSource,
  resolveLegacySourceFinalKey,
  sourceProcessingPin,
  stagingDiscoveryPendingKey,
  OpeningSourceError,
  OpeningS3,
  magicMatchesMime,
  DOCX_MIME,
  FAST_LANE_MAX_BYTES,
  isFastLaneMime,
  extractFastTextChunks,
  type OpeningScope,
  type OpeningStorage,
  type OpeningSourceRepository,
  type OpeningTextCapture,
} from "@aistudy/database";
import { sourceActionInputSchema, uploadInputSchema, type SourceActionInput, type SourceActionResult, type SourceRecord, type UploadInput, type UploadTicket } from "@aistudy/contracts";
import type { Sql } from "postgres";
import { validatedUploadStream, validateStoredUpload, UploadPolicyError } from "./upload-policy";
import { isPreviewableMime } from "./preview-mime";
import type { Principal } from "../../../lib/authorization";
import { assertAuthorized, boundWorkspaceId } from "../../../lib/authorization";
import { finishCaptureInTransaction } from "../imports-text/retell-task";

const STAGING_UPLOAD_LEASE_MS = 900_000;
const FAST_LANE_SPOILER_GUARD_RE =
  /(?:^|\n)\s*(?:#{1,6}\s*|【\s*)?(?:参考答案(?:与解析)?|标准答案|正确答案|课后(?:习题|练习)?答案|习题(?:答案|解答)|练习(?:题)?(?:答案|解答)|答案与解析|答案|解析|解答|Answer\s+Key|Answers?\s+to\s+(?:Exercises|Problems|Questions)|Solutions?\s+(?:to\s+(?:Exercises|Problems|Questions)|Manual)|Answers?|Solutions?)(?:\s*】|\s*[:：]|\s*$)|\\begin\{solution\}/imu;

async function readStreamBytes(body: ReadableStream<Uint8Array>, maxBytes: number): Promise<Uint8Array> {
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        void reader.cancel().catch(() => undefined);
        throw new Error("fast-lane stream exceeds declared bytes");
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  return Buffer.concat(chunks);
}

function normalizeMime(value: string): string {
  return value.split(";", 1)[0]!.trim().toLowerCase();
}

function stagingUploadUrl(sourceId: string): string {
  const configured = process.env.PUBLIC_BASE_URL?.trim();
  const canonicalId = sourceId.toLowerCase();
  if (!configured) {
    if (process.env.NODE_ENV === "production") {
      throw new Error("PUBLIC_BASE_URL is required in production to mint staging upload URLs");
    }
    return new URL(`/api/opening/sources/${canonicalId}/staging`, "http://127.0.0.1:3000").toString();
  }
  return new URL(`/api/opening/sources/${canonicalId}/staging`, configured).toString();
}

function contentDispositionHeader(filename: string, kind: "attachment" | "inline"): string {
  const fallback = Array.from(filename).map((ch) => {
    const code = ch.charCodeAt(0);
    return code < 32 || code > 126 || ch === '"' || ch === "\\" || ch === ";" ? "_" : ch;
  }).join("") || "download";
  // Header values must be byte strings. Keep Unicode only in RFC 5987's
  // percent-encoded parameter, and replace unpaired UTF-16 surrogates safely.
  const unicodeFilename = new TextDecoder().decode(new TextEncoder().encode(filename));
  const encoded = encodeURIComponent(unicodeFilename).replace(/[!'()*]/g, (ch) => `%${ch.charCodeAt(0).toString(16).toUpperCase()}`);
  return `${kind}; filename="${fallback}"; filename*=UTF-8''${encoded}`;
}

function contentDispositionAttachment(filename: string): string {
  return contentDispositionHeader(filename, "attachment");
}

export type DownloadDisposition = "attachment" | "inline";

/** Resolve attachment vs inline; non-previewable MIME always stays attachment. */
export function resolveDownloadDisposition(
  mime: string,
  requested: DownloadDisposition = "attachment",
): DownloadDisposition {
  if (requested === "inline" && isPreviewableMime(mime)) return "inline";
  return "attachment";
}


export function createOpeningSourceService(sql: Sql, storage: OpeningStorage = new OpeningS3({ endpoint: process.env.S3_ENDPOINT ?? "http://127.0.0.1:9000", region: process.env.S3_REGION ?? "us-east-1", bucket: process.env.S3_BUCKET ?? "aistudy", accessKeyId: process.env.S3_ACCESS_KEY_ID ?? "minioadmin", secretAccessKey: process.env.S3_SECRET_ACCESS_KEY ?? "minioadmin", forcePathStyle: process.env.S3_FORCE_PATH_STYLE !== "false" }), options: { now?: () => Date } = {}) {
  const sources: OpeningSourceRepository = createOpeningSourceRepository(sql, { quota: loadOpeningUploadQuota(), now: options.now });
  const actions = createOpeningSourceActionsRepository(sql);
  const privacy = createOpeningPrivacyRepository(sql);
  const now = options.now ?? (() => new Date());
  const scopeOf = (p: Principal) => ({ workspaceId: boundWorkspaceId(p), ownerUserId: p.userId });
  const auth = (p: Principal, action: string) => assertAuthorized(p, action as never, { type: "workspace", workspaceId: boundWorkspaceId(p) });
  async function resolveRecordedLegacyFinalKey(
    scope: OpeningScope,
    sourceId: string,
    canonicalKey: string,
  ): Promise<string | null> {
    const recordedKey = await (sources.resolveLegacyFinalKey
      ? sources.resolveLegacyFinalKey(scope, sourceId, canonicalKey)
      : resolveLegacySourceFinalKey(sql, scope, sourceId, canonicalKey));
    if (
      !recordedKey
      || recordedKey === canonicalKey
      || recordedKey.toLowerCase() !== canonicalKey.toLowerCase()
      || recordedKey.includes("..")
    ) {
      return null;
    }
    return recordedKey;
  }
  async function resolveReadableFinalKey(
    scope: OpeningScope,
    rawId: string,
    sourceId: string,
    version: number,
    purpose: "retry" | "downloadUrl" | "downloadStream",
  ): Promise<string> {
    const canonicalKey = storage.finalKey(sourceId, version);
    if (typeof storage.objectExists !== "function") {
      return canonicalKey;
    }
    let recordedKey: string | null = null;
    if (purpose === "retry" && rawId === sourceId) {
      recordedKey = await resolveRecordedLegacyFinalKey(scope, sourceId, canonicalKey);
      // The worker fetches the canonical object. Only probe storage here to choose between key spellings.
      if (!recordedKey) return canonicalKey;
    }
    if (await storage.objectExists(canonicalKey)) {
      return canonicalKey;
    }
    if (rawId !== sourceId) {
      const rawKey = storage.finalKey(rawId, version);
      if (await storage.objectExists(rawKey)) return rawKey;
    }
    recordedKey ??= await resolveRecordedLegacyFinalKey(scope, sourceId, canonicalKey);
    if (recordedKey && await storage.objectExists(recordedKey)) {
      return recordedKey;
    }
    if (purpose === "downloadUrl") {
      throw new OpeningSourceError("NOT_FOUND", "cited source version is unavailable");
    }
    return canonicalKey;
  }
  async function completeUpload(p: Principal, id: string, capture = false) {
    auth(p, "source.complete");
    const scope = scopeOf(p);
    const sourceId = id.toLowerCase();
    const source = await sources.get(scope, sourceId);
    if (source.uploadState === "uploaded") {
      if (capture) {
        await storage.deleteObject(storage.stagingKey(sourceId)).catch(() => undefined);
        if (id !== sourceId) await storage.deleteObject(storage.stagingKey(id)).catch(() => undefined);
      }
      return { source, replayed: true };
    }
    let key = storage.stagingKey(sourceId);
    let head = await storage.headObject(key);
    if (!head.exists && id !== sourceId) {
      const legacyKey = storage.stagingKey(id);
      const legacyHead = await storage.headObject(legacyKey);
      if (legacyHead.exists) { key = legacyKey; head = legacyHead; }
    }
    if (!head.exists) throw new UploadPolicyError("upload not found; PUT to uploadUrl first");
    const digest = await storage.streamDigest(key, source.bytes + 1);
    if (!magicMatchesMime(digest.firstBytes, source.mime)) throw new UploadPolicyError("stored object magic bytes do not match declared MIME");
    const actual = { bytes: digest.bytes, sha256: digest.sha256, mime: source.mime };
    validateStoredUpload(source, actual);
    let replayed = false;
    const done = await sources.completeWithParseJob(scope, sourceId, {
      key: storage.finalKey(sourceId, source.version),
      payload: { sourceId, sourceVersion: source.version },
      privacyEpoch: await privacy.getWorkspaceEpoch(scope),
      actual,
      beforeComplete: current => storage.copyStagingToFinal(key, storage.finalKey(sourceId, current.version), { expectedEtag: head.etag }),
      afterComplete: async (tx, intent) => {
        await finishCaptureInTransaction(tx, scope, { sourceId, title: intent.title, courseId: intent.courseId,
          timeZone: intent.timeZone ?? undefined, scheduleNextDayRetell: intent.scheduleNextDayRetell });
      },
      onAlreadyCompleted: () => { replayed = true; },
    });
    if (capture && replayed) {
      await storage.deleteObject(storage.stagingKey(sourceId)).catch(() => undefined);
      if (id !== sourceId) await storage.deleteObject(storage.stagingKey(id)).catch(() => undefined);
    } else {
      await storage.deleteObject(key);
    }
    let resultSource = done;
    if (
      !replayed
      && done.processingPolicy !== "read_only"
      && done.bytes <= FAST_LANE_MAX_BYTES
      && isFastLaneMime(done.mime)
      && done.mime !== DOCX_MIME
      && !/\.(?:docx|ipynb|tex|latex)$/iu.test(done.name)
    ) {
      try {
        const finalKey = storage.finalKey(sourceId, done.version);
        const obj = await storage.getObjectStream(finalKey);
        const bytes = await readStreamBytes(obj.body, done.bytes);
        const extracted = extractFastTextChunks({
          mime: done.mime,
          name: done.name,
          bytes,
        });
        if (
          extracted.length > 0
          && extracted.some((chunk) => chunk.text.trim().length > 0)
          && !extracted.some((chunk) => FAST_LANE_SPOILER_GUARD_RE.test(chunk.text))
        ) {
          const latest = await sources.get(scope, sourceId);
          if (
            latest.version === done.version
            && (latest.parseState === "not_started" || latest.parseState === "queued")
          ) {
            const policy = sourceProcessingPin(done);
            await createOpeningSourceChunksRepository(sql).replaceChunks(scope, {
              sourceId: done.id,
              sourceVersion: done.version,
              ...(policy ? { policy } : {}),
              chunks: extracted.map((chunk) => ({
                page: chunk.page,
                slideLabel: null,
                startMs: null,
                endMs: null,
                text: chunk.text,
                imageObjectKey: null,
              })),
            });
            resultSource = await sources.get(scope, sourceId);
          }
        }
      } catch {
        // Fail-soft: the already-enqueued worker parse job remains the durable fallback.
      }
    }
    return { source: resultSource, replayed };
  }
  return {
    async listSources(p: Principal): Promise<SourceRecord[]> { auth(p, "source.list"); return sources.list(scopeOf(p)); },
    async beginUpload(p: Principal, input: UploadInput): Promise<UploadTicket> {
      auth(p, "source.create");
      const scope = scopeOf(p), source = await sources.create(scope, uploadInputSchema.parse(input));
      return sources.issueUploadTicket(scope, source.id, async current => {
        const uploadUrl = stagingUploadUrl(current.id);
        return { uploadUrl, expiresAt: new Date(now().getTime() + STAGING_UPLOAD_LEASE_MS).toISOString() };
      });
    },
    async captureSource(p: Principal, input: UploadInput, capture: OpeningTextCapture) {
      auth(p, "source.create");
      return sources.create(scopeOf(p), input, capture);
    },
    /**
     * Same-origin staging PUT target metadata (bytes/mime) for request size guards.
     * Rejects missing / wrong-owner / non-pending sources as NOT_FOUND.
     */
    async getStagingPutTarget(p: Principal, id: string): Promise<{ bytes: number; mime: string; expiresAt: string }> {
      auth(p, "source.create");
      const { source, expiresAt } = await sources.getPendingUpload(scopeOf(p), id.toLowerCase());
      return { bytes: source.bytes, mime: source.mime, expiresAt };
    },
    async putStagingStream(
      p: Principal,
      id: string,
      input: { contentType: string; body: ReadableStream<Uint8Array>; signal?: AbortSignal },
    ): Promise<{ ok: true }> {
      let signal: AbortSignal | undefined;
      let uploadAbort: AbortController | undefined;
      let deadline: ReturnType<typeof setTimeout> | undefined;
      const cancelUpload = () => uploadAbort?.abort();
      try {
        auth(p, "source.create");
        const sourceId = id.toLowerCase();
        const { source, expiresAt } = await sources.getPendingUpload(scopeOf(p), sourceId);
        const requestMime = normalizeMime(input.contentType);
        if (!requestMime || requestMime !== normalizeMime(source.mime)) {
          throw new UploadPolicyError(`request mime ${requestMime || "(missing)"} != expected ${source.mime}`);
        }
        const remaining = new Date(expiresAt).getTime() - now().getTime();
        if (remaining <= 0) throw new UploadPolicyError("上传凭证已过期，请重试上传。");
        uploadAbort = new AbortController();
        signal = uploadAbort.signal;
        if (input.signal?.aborted) cancelUpload();
        else input.signal?.addEventListener("abort", cancelUpload, { once: true });
        deadline = setTimeout(cancelUpload, Math.min(STAGING_UPLOAD_LEASE_MS, remaining));
        deadline.unref();
        const body = validatedUploadStream(input.body, source, signal);
        await storage.putObjectStream(storage.stagingKey(sourceId), body, { mime: source.mime, bytes: source.bytes, signal });
      } catch (error) {
        // Also close the sender on ownership/MIME/expired-lease failures before
        // storage started; the HTTP route and internal callers share this path.
        void input.body.cancel().catch(() => undefined);
        if (error instanceof UploadPolicyError) throw error;
        if (signal?.aborted) throw new UploadPolicyError("上传已取消或凭证已过期，请重试上传。");
        throw error;
      } finally {
        if (deadline) clearTimeout(deadline);
        input.signal?.removeEventListener("abort", cancelUpload);
      }
      return { ok: true };
    },
    /**
     * Compatibility for server imports that already hold bounded bytes.
     * Browser PUTs use putStagingStream; size and MIME still match the ticket.
     */
    async putStaging(
      p: Principal,
      id: string,
      input: { contentType: string; bytes: Uint8Array },
    ): Promise<{ ok: true }> {
      auth(p, "source.create");
      const scope = scopeOf(p);
      const sourceId = id.toLowerCase();
      const source = await sources.get(scope, sourceId);
      if (source.uploadState !== "pending") {
        throw new OpeningSourceError("NOT_FOUND", "source is not pending");
      }
      const requestMime = normalizeMime(input.contentType);
      if (!requestMime || requestMime !== normalizeMime(source.mime)) {
        throw new UploadPolicyError(
          `request mime ${requestMime || "(missing)"} != expected ${source.mime}`,
        );
      }
      if (input.bytes.byteLength !== source.bytes) {
        throw new UploadPolicyError(
          `request bytes ${input.bytes.byteLength} != expected ${source.bytes}`,
        );
      }
      await storage.putObject(storage.stagingKey(sourceId), input.bytes, { mime: source.mime });
      return { ok: true };
    },
    async completeUpload(p: Principal, id: string): Promise<SourceRecord> { return (await completeUpload(p, id)).source; },
    async completeCaptureUpload(p: Principal, id: string) {
      return completeUpload(p, id, true);
    },
    async retryParse(p: Principal, id: string): Promise<SourceRecord> {
      auth(p, "source.complete");
      const scope = scopeOf(p);
      const sourceId = id.toLowerCase();
      const source = await sources.get(scope, sourceId);
      const canonicalFinalKey = storage.finalKey(sourceId, source.version);
      const objectKey = await resolveReadableFinalKey(scope, id, sourceId, source.version, "retry");
      return sources.retryParseWithJob(scope, sourceId, {
        key: `parse:${sourceId}:v${source.version}:retry:${randomUUID()}`,
        payload: {
          sourceId,
          sourceVersion: source.version,
          ...(objectKey !== canonicalFinalKey ? { objectKey } : {}),
        },
        privacyEpoch: await privacy.getWorkspaceEpoch(scope),
      });
    },
    async getSourceImpact(p: Principal, id: string) { auth(p, "source.read"); return actions.impact(scopeOf(p), id.toLowerCase()); },
    async listSourceDeletions(p: Principal) { auth(p, "source.list"); return actions.listPending(scopeOf(p), now()); },
    async actOnSource(p: Principal, id: string, raw: SourceActionInput): Promise<SourceActionResult> {
      auth(p, "source.delete");
      const sourceId = id.toLowerCase();
      const input = sourceActionInputSchema.parse(raw), scope = scopeOf(p);
      const currentTime = now();
      let stagingDiscoveryFailed = false;
      let discoveredStagingKeys: string[] = [];
      const discoveryPendingKey = stagingDiscoveryPendingKey(sourceId);
      const listMatchingStagingKeys = storage.listMatchingStagingKeys;
      if ((input.action === "delete" || input.action === "retry_cleanup") && typeof listMatchingStagingKeys === "function") {
        const shouldDiscover = typeof actions.shouldDiscoverStaging === "function"
          ? await actions.shouldDiscoverStaging(scope, id, input)
          : true;
        if (shouldDiscover) {
          try {
            discoveredStagingKeys = await listMatchingStagingKeys.call(storage, sourceId);
          } catch {
            stagingDiscoveryFailed = true;
          }
        }
      }
      const extraKeysForReceipt = stagingDiscoveryFailed ? [discoveryPendingKey] : discoveredStagingKeys;
      const result = input.action === "retry_cleanup"
        ? { deleted: true, cleanup: await actions.cleanup(scope, sourceId, { extraKeys: extraKeysForReceipt, keys: storage }) }
        : await actions.apply(scope, id, input, storage, currentTime, { extraKeys: extraKeysForReceipt });
      if (input.action !== "retry_cleanup") {
        try {
          await createOpeningKnowledgeRepository(sql).reconcileCoursesForSource(scope, {
            sourceId,
            markInvalidated: true,
          });
        } catch {
          // Best-effort sync: source action already committed.
        }
      }
      if (result.cleanup.connectorReservation) {
        stagingDiscoveryFailed = false;
      }
      if (!result.deleted) {
        const policy = "policy" in result ? result.policy : undefined;
        return { sourceId, aiExcluded: policy?.processingPolicy !== "regional_cloud", deleted: false, cleanupPending: 0, retryAfter: null,
          ...(policy ? { ...policy, localRecognitionLocation: "regional_server" as const } : {}) };
      }
      let released = false;
      const cleanupKeys = new Set(result.cleanup.keys);
      const canonicalStagingKey = storage.stagingKey(sourceId);
      const requestedStagingKey = id !== sourceId ? storage.stagingKey(id) : canonicalStagingKey;
      const deferredConnector = Boolean(
        result.cleanup.connectorReservation
        && result.cleanup.notBefore
        && new Date(result.cleanup.notBefore) > currentTime,
      );
      let remaining: { keys: string[]; notBefore: string | null };
      if (deferredConnector) {
        remaining = result.cleanup;
      } else {
        const extraStagingKeys = !result.cleanup.connectorReservation
          ? discoveredStagingKeys.filter(
            key => key.toLowerCase() === canonicalStagingKey.toLowerCase() && !key.includes("..") && !cleanupKeys.has(key),
          )
          : [];
        let extraStagingFailed = false;
        for (const key of extraStagingKeys) {
          try { await storage.deleteObject(key); }
          catch { extraStagingFailed = true; }
        }
        const hasCanonicalStagingDeferred = cleanupKeys.has(canonicalStagingKey);
        const hasStagingKeyInResult = result.cleanup.keys.some(
          key => key.toLowerCase() === canonicalStagingKey.toLowerCase(),
        );
        const notBeforeActive = Boolean(result.cleanup.notBefore && new Date(result.cleanup.notBefore) > currentTime);
        for (const key of result.cleanup.keys) {
          if (key === discoveryPendingKey) continue;
          try { await storage.deleteObject(key); }
          catch { continue; } // The receipt keeps this failed key visible and retryable.
          const isStagingKey = key.toLowerCase() === canonicalStagingKey.toLowerCase();
          if ((stagingDiscoveryFailed || extraStagingFailed) && (isStagingKey || !hasStagingKeyInResult)) continue;
          const keepStagingDeferred = isStagingKey && notBeforeActive && (
            key === canonicalStagingKey
            || key === requestedStagingKey
            || !hasCanonicalStagingDeferred
          );
          if (keepStagingDeferred) continue;
          if (await actions.cleaned(scope, sourceId, key, currentTime)) released = true;
        }
        if (
          cleanupKeys.has(discoveryPendingKey)
          && typeof listMatchingStagingKeys === "function"
          && !stagingDiscoveryFailed
          && !extraStagingFailed
        ) {
          if (await actions.cleaned(scope, sourceId, discoveryPendingKey, currentTime)) released = true;
        }
        if (released) {
          remaining = { keys: [], notBefore: null };
        } else {
          try {
            remaining = await actions.cleanup(scope, sourceId);
          } catch (error) {
            if (error instanceof OpeningSourceError && error.code === "NOT_FOUND" && result.cleanup.keys.length > 0) {
              // Concurrent cleanup may have already released a temporary connector reservation.
              remaining = { keys: [], notBefore: null };
            } else {
              throw error;
            }
          }
        }
      }
      return { sourceId, aiExcluded: true, deleted: true, cleanupPending: remaining.keys.length,
        retryAfter: remaining.keys.length && remaining.notBefore && new Date(remaining.notBefore) > currentTime ? remaining.notBefore : null };
    },
    /**
     * Server/worker-oriented download ticket. Still uses MinIO loopback presignGet.
     * Browser must use getDownloadStream / GET .../download (same-origin bytes) instead.
     */
    async getDownloadUrl(p: Principal, id: string, version?: number) {
      auth(p, "source.read");
      const scope = scopeOf(p);
      const sourceId = id.toLowerCase();
      const source = await sources.get(scope, sourceId);
      if (source.uploadState !== "uploaded") throw new OpeningSourceError("CONFLICT", "source is not uploaded");
      const requested = version ?? source.version;
      if (!Number.isInteger(requested) || requested < 0 || requested > source.version) {
        throw new OpeningSourceError("NOT_FOUND", "cited source version is unavailable");
      }
      const key = await resolveReadableFinalKey(scope, id, sourceId, requested, "downloadUrl");
      return {
        url: await storage.presignGet(key, { expiresInSeconds: 900, responseContentDisposition: contentDispositionAttachment(source.name), responseCacheControl: "private, no-store" }),
        expiresAt: new Date(Date.now() + 900000).toISOString(),
        version: requested,
        currentVersion: source.version,
        versionMismatch: requested !== source.version,
      };
    },
    /**
     * Same-origin download: GetObject stream + disposition metadata (no MinIO URL to browser).
     */
    async getDownloadStream(
      p: Principal,
      id: string,
      version?: number,
      options?: { disposition?: DownloadDisposition },
    ) {
      auth(p, "source.read");
      const scope = scopeOf(p);
      const sourceId = id.toLowerCase();
      const source = await sources.get(scope, sourceId);
      if (source.uploadState !== "uploaded") throw new OpeningSourceError("CONFLICT", "source is not uploaded");
      const requested = version ?? source.version;
      if (!Number.isInteger(requested) || requested < 0 || requested > source.version) {
        throw new OpeningSourceError("NOT_FOUND", "cited source version is unavailable");
      }
      const publicSource = source.mime === "text/plain" && requested === 0
        ? await readOpeningExamPublicSource(sql, scope, sourceId, requested) : null;
      const downloadKey = !publicSource
        ? await resolveReadableFinalKey(scope, id, sourceId, requested, "downloadStream")
        : "";
      const object = publicSource ? {
        body: new ReadableStream<Uint8Array>({ start(controller) {
          controller.enqueue(new TextEncoder().encode(publicSource.text));
          controller.close();
        } }),
        contentType: "text/plain", contentLength: publicSource.bytes,
      } : await storage.getObjectStream(downloadKey).catch(async (error) => {
        if (typeof storage.objectExists === "function") throw error;
        const rawKey = id !== sourceId ? storage.finalKey(id, requested) : null;
        if (rawKey) {
          try { return await storage.getObjectStream(rawKey); } catch { /* fall through */ }
        }
        const recordedKey = await resolveRecordedLegacyFinalKey(scope, sourceId, downloadKey);
        if (recordedKey) return storage.getObjectStream(recordedKey);
        throw error;
      });
      const contentType = source.mime || object.contentType;
      const disposition = resolveDownloadDisposition(contentType, options?.disposition ?? "attachment");
      return {
        body: object.body,
        contentType,
        contentLength: object.contentLength ?? source.bytes,
        contentDisposition: contentDispositionHeader(source.name, disposition),
        version: requested,
        currentVersion: source.version,
        versionMismatch: requested !== source.version,
      };
    },
    /**
     * Re-issue same-origin staging PUT lease for a pending source (same id; no new row).
     */
    async reissueUploadTicket(p: Principal, id: string): Promise<UploadTicket> {
      auth(p, "source.create");
      const scope = scopeOf(p);
      return sources.issueUploadTicket(scope, id.toLowerCase(), async current => {
        const uploadUrl = stagingUploadUrl(current.id);
        return { uploadUrl, expiresAt: new Date(now().getTime() + STAGING_UPLOAD_LEASE_MS).toISOString() };
      });
    },
  };
}
export type OpeningSourceService = ReturnType<typeof createOpeningSourceService>;
