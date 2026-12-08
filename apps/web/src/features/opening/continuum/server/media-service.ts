import "server-only";
import { randomUUID } from "node:crypto";
import { uuidSchema, type Scope } from "@aistudy/contracts";
import { OpeningS3 } from "@aistudy/database";
import type { Sql, TransactionSql } from "postgres";
import { ApiError } from "../../../auth/service";
import {
  CONTINUUM_DUAL_INK_META_KEY,
  CONTINUUM_MEDIA_DENSITY_CURVE_KEY,
  CONTINUUM_MEDIA_SKIP_CUTS_KEY,
  CONTINUUM_PDF_READ_HORIZON_KEY,
  SkipCutValidationError,
  continuumSourceMediaStatePatchSchema,
  continuumSourceMediaStateSchema,
  dualInkAdoptPatchSchema,
  dualInkBlockContentSchema,
  dualInkDocumentMetaPropertySchema,
  dualInkDocumentSchema,
  dualInkMergeInputSchema,
  mediaDensityCurveSchema,
  mediaSkipCutsSchema,
  normalizeAndValidateSkipCuts,
  pdfReadHorizonSchema,
  type ContinuumMediaKind,
  type ContinuumSourceChunkView,
  type ContinuumSourceMediaState,
  type DualInkBlockContent,
  type DualInkBlockRecord,
  type DualInkDocumentMetaProperty,
  type DualInkDocumentSummary,
  type DualInkStamp,
  type MediaDensityCurve,
  type MediaSkipCutsPropertyV1,
  type PdfReadHorizonPropertyV1,
} from "../media-types";

export type KeyframeObjectStorage = {
  getObjectStream(
    key: string,
  ): Promise<{
    body: ReadableStream<Uint8Array>;
    contentType: string;
    contentLength: number | undefined;
  }>;
};

let frameStorageOverride: KeyframeObjectStorage | null = null;

/** Test seam for authenticated keyframe streaming route tests. */
export function setOpeningFrameStorageForTests(storage: KeyframeObjectStorage | null): void {
  frameStorageOverride = storage;
}

export function getOpeningFrameStorage(): KeyframeObjectStorage {
  if (frameStorageOverride) return frameStorageOverride;
  return new OpeningS3({
    endpoint: process.env.S3_ENDPOINT ?? "http://127.0.0.1:9000",
    region: process.env.S3_REGION ?? "us-east-1",
    bucket: process.env.S3_BUCKET ?? "aistudy",
    accessKeyId: process.env.S3_ACCESS_KEY_ID ?? "minioadmin",
    secretAccessKey: process.env.S3_SECRET_ACCESS_KEY ?? "minioadmin",
    forcePathStyle: process.env.S3_FORCE_PATH_STYLE !== "false",
  });
}

type OwnedSourceRow = {
  id: string;
  workspace_id: string;
  name: string;
  mime: string;
  bytes: number;
  version: number;
  upload_state: string;
  parse_state: string;
  processing_policy?: string | null;
  updated_at: Date | string;
};

type SourceChunkRow = {
  id: string;
  page: number | null;
  slide_label: string | null;
  start_ms: number | null;
  end_ms: number | null;
  text: string;
  image_object_key: string | null;
};

type PropertyRow = {
  key: string;
  value: unknown;
};

type DualInkDocRow = {
  id: string;
  title: string;
  lifecycle: string;
  current_revision_number: number;
  created_at: Date | string;
  updated_at: Date | string;
  meta: unknown;
};

type LibraryBlockRow = {
  id: string;
  document_id?: string;
  type: string;
  position: number;
  content: unknown;
};

const SAFE_FRAME_TAIL_RE = /^(?:policy-\d+-[a-zA-Z0-9_-]+\/)?[a-zA-Z0-9_-]+\.png$/;
const DUAL_INK_TOPIC_WINDOW_MS = 60_000;
const DUAL_INK_STAMP_LOOKBACK_MS = 5_000;
const DUAL_INK_STAMP_LOOKAHEAD_MS = 20_000;

export function parseStrictUuidParam(raw: string, label: string): string {
  const parsed = uuidSchema.safeParse(raw);
  if (!parsed.success) {
    throw new ApiError("VALIDATION", `${label} 格式无效。`, 400);
  }
  return parsed.data.toLowerCase();
}

export function classifyContinuumMediaKind(mimeRaw: string): ContinuumMediaKind {
  const mime = mimeRaw.split(";", 1)[0]!.trim().toLowerCase();
  if (mime === "application/pdf") return "pdf";
  if (mime.startsWith("video/")) return "video";
  if (mime.startsWith("audio/")) return "audio";
  if (mime.startsWith("image/")) return "image";
  if (mime.startsWith("text/") || mime === "application/markdown") return "text";
  return "other";
}

function toIsoTimestamp(value: Date | string): string {
  if (value instanceof Date) return value.toISOString();
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? new Date(parsed).toISOString() : new Date().toISOString();
}

/**
 * Blocks path traversal, URL encoding tricks, cross-source keys, cross-version keys,
 * and non-PNG payloads before touching private object storage.
 */
export function isSafeSourceFrameObjectKey(
  imageObjectKey: unknown,
  sourceId: string,
  sourceVersion: number,
): imageObjectKey is string {
  if (typeof imageObjectKey !== "string" || imageObjectKey.length === 0) return false;
  if (
    imageObjectKey.includes("..") ||
    imageObjectKey.includes("\\") ||
    imageObjectKey.includes("%") ||
    imageObjectKey.includes("\0") ||
    imageObjectKey.includes("//")
  ) {
    return false;
  }
  const canonicalPrefix = `opening/sources/${sourceId.toLowerCase()}/v${sourceVersion}/frames/`;
  if (!imageObjectKey.startsWith(canonicalPrefix)) {
    return false;
  }
  const tail = imageObjectKey.slice(canonicalPrefix.length);
  return SAFE_FRAME_TAIL_RE.test(tail);
}

export function buildFrameWeakEtag(sourceId: string, sourceVersion: number, chunkId: string): string {
  return `W/"frame-${sourceId.toLowerCase()}-v${sourceVersion}-${chunkId.toLowerCase()}"`;
}

export function matchesIfNoneMatch(ifNoneMatchHeader: string | null, etag: string): boolean {
  if (!ifNoneMatchHeader) return false;
  const trimmed = ifNoneMatchHeader.trim();
  if (trimmed === "*") return true;
  const strongEquivalent = etag.startsWith("W/") ? etag.slice(2) : etag;
  return trimmed
    .split(",")
    .map((token) => token.trim())
    .some((token) => token === etag || token === strongEquivalent || `W/${token}` === etag);
}

async function requireOwnedReadableSource(
  db: Sql | TransactionSql,
  scope: Scope,
  sourceId: string,
  lock = false,
): Promise<OwnedSourceRow> {
  const [source] = await db<OwnedSourceRow[]>`
    SELECT
      s.id,
      s.workspace_id,
      s.name,
      s.mime,
      s.bytes,
      s.version,
      s.upload_state,
      s.parse_state,
      s.processing_policy,
      s.updated_at
    FROM opening_sources s
    JOIN workspaces w ON w.id = s.workspace_id
    WHERE s.id = ${sourceId}
      AND s.workspace_id = ${scope.workspaceId}
      AND w.owner_user_id = ${scope.ownerUserId}
      AND NOT EXISTS (
        SELECT 1 FROM opening_privacy_exclusions e
        WHERE e.workspace_id = s.workspace_id AND e.source_id = s.id
      )
    ${lock ? db`FOR NO KEY UPDATE OF s` : db``}
  `;
  if (!source) {
    throw new ApiError("NOT_FOUND", "资料不存在或已设为隐私排除。", 404);
  }
  return source;
}

async function readCurrentSourceChunks(
  db: Sql | TransactionSql,
  scope: Scope,
  sourceId: string,
  sourceVersion: number,
): Promise<SourceChunkRow[]> {
  return db<SourceChunkRow[]>`
    SELECT c.id, c.page, c.slide_label, c.start_ms, c.end_ms, c.text, c.image_object_key
    FROM opening_source_chunks c
    WHERE c.source_id = ${sourceId}
      AND c.source_version = ${sourceVersion}
      AND (
        c.page IS NULL
        OR NOT EXISTS (
          SELECT 1
          FROM opening_pdf_parse_segments seal
          WHERE seal.workspace_id = ${scope.workspaceId}
            AND seal.source_id = c.source_id
            AND seal.source_version = c.source_version
            AND seal.parser_profile = 'pdf-publication-page-seal-v1'
            AND seal.state = 'ready'
            AND seal.page_start = c.page
            AND seal.page_end = c.page
            AND (
              seal.pages->0->>'hadSealedContent' = 'true'
              OR seal.pages->0->>'sectionSealedAtEnd' = 'true'
              OR seal.pages->0->>'inlineSealedAtEnd' = 'true'
              OR seal.pages->0->>'publicationSealUnknown' = 'true'
            )
        )
      )
    ORDER BY COALESCE(c.page, 2147483647) ASC, COALESCE(c.start_ms, 2147483647) ASC, c.id ASC
  `;
}

async function readSourceMediaProperties(
  db: Sql | TransactionSql,
  scope: Scope,
  sourceId: string,
  sourceVersion: number,
): Promise<{
  densityCurve: MediaDensityCurve | null;
  skipCuts: MediaSkipCutsPropertyV1 | null;
  pdfReadHorizon: PdfReadHorizonPropertyV1 | null;
}> {
  const rows = await db<PropertyRow[]>`
    SELECT key, value
    FROM library_properties
    WHERE workspace_id = ${scope.workspaceId}
      AND subject_type = 'document'
      AND subject_id = ${sourceId}
      AND value_type = 'json'
      AND key IN (
        ${CONTINUUM_MEDIA_DENSITY_CURVE_KEY},
        ${CONTINUUM_MEDIA_SKIP_CUTS_KEY},
        ${CONTINUUM_PDF_READ_HORIZON_KEY}
      )
  `;

  let densityCurve: MediaDensityCurve | null = null;
  let skipCuts: MediaSkipCutsPropertyV1 | null = null;
  let pdfReadHorizon: PdfReadHorizonPropertyV1 | null = null;

  for (const row of rows) {
    if (row.key === CONTINUUM_MEDIA_DENSITY_CURVE_KEY) {
      const parsed = mediaDensityCurveSchema.safeParse(row.value);
      if (parsed.success && parsed.data.sourceVersion === sourceVersion) {
        densityCurve = parsed.data;
      }
    } else if (row.key === CONTINUUM_MEDIA_SKIP_CUTS_KEY) {
      const parsed = mediaSkipCutsSchema.safeParse(row.value);
      if (parsed.success && parsed.data.sourceVersion === sourceVersion) {
        skipCuts = parsed.data;
      }
    } else if (row.key === CONTINUUM_PDF_READ_HORIZON_KEY) {
      const parsed = pdfReadHorizonSchema.safeParse(row.value);
      if (parsed.success) {
        pdfReadHorizon = parsed.data;
      }
    }
  }

  return { densityCurve, skipCuts, pdfReadHorizon };
}

async function upsertSourceDocumentProperty(
  db: Sql | TransactionSql,
  scope: Scope,
  subjectId: string,
  key: string,
  value: unknown,
): Promise<void> {
  await db`
    INSERT INTO library_properties (
      workspace_id, subject_type, subject_id, key, value_type, value, updated_at
    ) VALUES (
      ${scope.workspaceId}, 'document', ${subjectId}, ${key}, 'json', ${db.json(value as never)}, now()
    )
    ON CONFLICT (workspace_id, subject_type, subject_id, key)
    DO UPDATE SET
      value = EXCLUDED.value,
      value_type = EXCLUDED.value_type,
      updated_at = EXCLUDED.updated_at
  `;
}

async function readLinkedDualInkDocuments(
  db: Sql | TransactionSql,
  scope: Scope,
  sourceId: string,
): Promise<DualInkDocumentSummary[]> {
  const docRows = await db<DualInkDocRow[]>`
    SELECT
      d.id,
      d.title,
      d.lifecycle,
      d.current_revision_number,
      d.created_at,
      d.updated_at,
      p.value AS meta
    FROM library_documents d
    JOIN library_properties p
      ON p.workspace_id = d.workspace_id
     AND p.subject_type = 'document'
     AND p.subject_id = d.id
     AND p.key = ${CONTINUUM_DUAL_INK_META_KEY}
     AND p.value_type = 'json'
    WHERE d.workspace_id = ${scope.workspaceId}
      AND d.deleted_at IS NULL
      AND p.value->>'sourceId' = ${sourceId}
    ORDER BY d.created_at DESC, d.id ASC
  `;

  if (docRows.length === 0) return [];

  const summaries: DualInkDocumentSummary[] = [];
  for (const doc of docRows) {
    const metaParsed = dualInkDocumentMetaPropertySchema.safeParse(doc.meta);
    if (!metaParsed.success || metaParsed.data.sourceId.toLowerCase() !== sourceId) {
      continue;
    }
    const blockRows = await db<LibraryBlockRow[]>`
      SELECT id, type, position, content
      FROM library_blocks
      WHERE workspace_id = ${scope.workspaceId}
        AND document_id = ${doc.id}
        AND type = 'dual_ink_segment'
      ORDER BY position ASC
    `;
    const blocks: DualInkBlockRecord[] = [];
    for (const block of blockRows) {
      const contentParsed = dualInkBlockContentSchema.safeParse(block.content);
      if (!contentParsed.success) continue;
      blocks.push({
        id: block.id,
        position: Number(block.position),
        type: "dual_ink_segment",
        content: contentParsed.data,
      });
    }
    summaries.push(
      dualInkDocumentSchema.parse({
        id: doc.id,
        title: doc.title,
        lifecycle: doc.lifecycle,
        currentRevisionNumber: Number(doc.current_revision_number),
        sourceId: metaParsed.data.sourceId,
        sourceVersion: metaParsed.data.sourceVersion,
        recordingId: metaParsed.data.recordingId,
        createdAt: toIsoTimestamp(doc.created_at),
        updatedAt: toIsoTimestamp(doc.updated_at),
        blocks,
      }),
    );
  }
  return summaries;
}

function projectChunkViews(
  sourceId: string,
  sourceVersion: number,
  chunkRows: ReadonlyArray<SourceChunkRow>,
): ContinuumSourceChunkView[] {
  return chunkRows.map((chunk) => {
    const hasSafeFrame = isSafeSourceFrameObjectKey(chunk.image_object_key, sourceId, sourceVersion);
    return {
      id: chunk.id,
      page: chunk.page === null ? null : Number(chunk.page),
      ...(chunk.slide_label !== null ? { slideLabel: chunk.slide_label } : { slideLabel: null }),
      startMs: chunk.start_ms === null ? null : Number(chunk.start_ms),
      endMs: chunk.end_ms === null ? null : Number(chunk.end_ms),
      text: chunk.text,
      hasFrame: hasSafeFrame,
      frameUrl: hasSafeFrame ? `/api/opening/sources/${sourceId}/frames/${chunk.id}` : null,
    };
  });
}

function inferMediaDurationMs(
  densityCurve: MediaDensityCurve | null,
  chunkRows: ReadonlyArray<SourceChunkRow>,
): number | null {
  if (densityCurve && densityCurve.durationMs > 0) {
    return densityCurve.durationMs;
  }
  let maxEndMs = 0;
  for (const chunk of chunkRows) {
    if (typeof chunk.end_ms === "number" && chunk.end_ms > maxEndMs) {
      maxEndMs = chunk.end_ms;
    }
  }
  return maxEndMs > 0 ? maxEndMs : null;
}

function inferTotalPages(
  mediaKind: ContinuumMediaKind,
  chunkRows: ReadonlyArray<SourceChunkRow>,
  pdfReadHorizon: PdfReadHorizonPropertyV1 | null,
): number {
  let maxPage = 0;
  for (const chunk of chunkRows) {
    if (mediaKind !== "pdf" && chunk.image_object_key !== null) continue;
    if (typeof chunk.page === "number" && chunk.page > maxPage) {
      maxPage = chunk.page;
    }
  }
  if (mediaKind === "pdf" && pdfReadHorizon) {
    maxPage = Math.max(maxPage, pdfReadHorizon.highWaterPage, pdfReadHorizon.readHorizonPage);
  }
  return maxPage;
}

function assembleSourceMediaState(input: {
  source: OwnedSourceRow;
  chunkRows: ReadonlyArray<SourceChunkRow>;
  densityCurve: MediaDensityCurve | null;
  skipCuts: MediaSkipCutsPropertyV1 | null;
  pdfReadHorizon: PdfReadHorizonPropertyV1 | null;
  dualInkDocuments: DualInkDocumentSummary[];
}): ContinuumSourceMediaState {
  const sourceId = input.source.id.toLowerCase();
  const sourceVersion = Number(input.source.version);
  const mediaKind = classifyContinuumMediaKind(input.source.mime);
  const durationMs =
    mediaKind === "video" || mediaKind === "audio"
      ? inferMediaDurationMs(input.densityCurve, input.chunkRows)
      : null;
  const totalPages = inferTotalPages(mediaKind, input.chunkRows, input.pdfReadHorizon);

  return continuumSourceMediaStateSchema.parse({
    source: {
      id: sourceId,
      name: input.source.name,
      mime: input.source.mime,
      bytes: Number(input.source.bytes),
      version: sourceVersion,
      uploadState: input.source.upload_state,
      parseState: input.source.parse_state,
      mediaKind,
      totalPages,
      durationMs,
      downloadUrl: `/api/opening/sources/${sourceId}/download?version=${sourceVersion}&disposition=inline`,
      updatedAt: toIsoTimestamp(input.source.updated_at),
    },
    chunks: projectChunkViews(sourceId, sourceVersion, input.chunkRows),
    densityCurve: input.densityCurve,
    skipCuts: input.skipCuts,
    pdfReadHorizon: input.pdfReadHorizon,
    dualInkDocuments: input.dualInkDocuments,
  });
}

function isReadableTranscriptChunk(chunk: SourceChunkRow): boolean {
  if (chunk.image_object_key !== null) return false;
  const trimmed = chunk.text.trim();
  if (!trimmed) return false;
  if (trimmed.startsWith("[keyframe @ ") || trimmed.startsWith("[no audio track;")) {
    return false;
  }
  return true;
}

/**
 * Pure Dual-Ink alignment helper:
 * - Aligns every student `ink_stamp` against parsed transcript chunks overlapping
 *   `[anchorMs - 5000, anchorMs + 20000]`.
 * - Preserves `humanInk` 100% verbatim (`stamp.humanText` is never modified or trimmed).
 * - Partitions remaining uncovered transcript segments into coherent `60s` topic windows.
 */
export function alignDualInkBlocks(input: {
  sourceId: string;
  sourceVersion: number;
  stamps: ReadonlyArray<DualInkStamp>;
  chunkRows: ReadonlyArray<SourceChunkRow>;
}): DualInkBlockRecord[] {
  const transcriptChunks = input.chunkRows
    .filter(isReadableTranscriptChunk)
    .map((chunk) => {
      const startMs = Math.max(0, Number(chunk.start_ms ?? 0));
      const endMs = Math.max(startMs, Number(chunk.end_ms ?? startMs));
      return {
        id: chunk.id,
        startMs,
        endMs,
        text: chunk.text,
      };
    })
    .sort((a, b) => a.startMs - b.startMs || a.endMs - b.endMs);

  const sortedStamps = [...input.stamps].sort((a, b) => a.anchorMs - b.anchorMs);
  const matchedChunkIds = new Set<string>();
  const pendingContents: DualInkBlockContent[] = [];

  for (const stamp of sortedStamps) {
    const winStart = Math.max(0, stamp.anchorMs - DUAL_INK_STAMP_LOOKBACK_MS);
    const winEnd = stamp.anchorMs + DUAL_INK_STAMP_LOOKAHEAD_MS;
    const overlapping = transcriptChunks.filter(
      (seg) => seg.endMs >= winStart && seg.startMs <= winEnd,
    );
    for (const seg of overlapping) {
      matchedChunkIds.add(seg.id);
    }

    const startMs =
      overlapping.length > 0
        ? Math.max(0, Math.min(stamp.anchorMs, overlapping[0]!.startMs))
        : stamp.anchorMs;
    const endMs =
      overlapping.length > 0
        ? Math.max(startMs, stamp.anchorMs, overlapping.at(-1)!.endMs)
        : stamp.anchorMs + 15_000;
    const aiInk = overlapping
      .map((seg) => seg.text.trim())
      .filter(Boolean)
      .join(" ");

    pendingContents.push(
      dualInkBlockContentSchema.parse({
        schemaVersion: 1,
        sourceId: input.sourceId,
        sourceVersion: input.sourceVersion,
        startMs,
        endMs,
        stampKind: stamp.kind,
        humanInk: stamp.humanText,
        aiInk,
        aiAdopted: false,
        ...(stamp.boardPhotoSourceId ? { boardPhotoSourceId: stamp.boardPhotoSourceId } : {}),
      }),
    );
  }

  const uncovered = transcriptChunks.filter((seg) => !matchedChunkIds.has(seg.id));
  let group: typeof uncovered = [];
  const flushGroup = () => {
    if (group.length === 0) return;
    const first = group[0]!;
    const last = group.at(-1)!;
    pendingContents.push(
      dualInkBlockContentSchema.parse({
        schemaVersion: 1,
        sourceId: input.sourceId,
        sourceVersion: input.sourceVersion,
        startMs: first.startMs,
        endMs: Math.max(first.startMs, last.endMs),
        stampKind: null,
        humanInk: "",
        aiInk: group
          .map((seg) => seg.text.trim())
          .filter(Boolean)
          .join(" "),
        aiAdopted: false,
      }),
    );
    group = [];
  };

  for (const seg of uncovered) {
    if (
      group.length > 0 &&
      seg.endMs - group[0]!.startMs > DUAL_INK_TOPIC_WINDOW_MS
    ) {
      flushGroup();
    }
    group.push(seg);
  }
  flushGroup();

  pendingContents.sort((a, b) => a.startMs - b.startMs || a.endMs - b.endMs);

  return pendingContents.map((content, position) => ({
    id: randomUUID(),
    position,
    type: "dual_ink_segment" as const,
    content,
  }));
}

export type AuthorizedKeyframeTarget = {
  sourceId: string;
  sourceVersion: number;
  chunkId: string;
  imageObjectKey: string;
  etag: string;
};

export function createContinuumMediaService(
  sql: Sql,
  options: { storage?: KeyframeObjectStorage; now?: () => Date } = {},
) {
  const now = options.now ?? (() => new Date());

  return {
    async getSourceMediaState(
      scope: Scope,
      sourceIdRaw: string,
    ): Promise<ContinuumSourceMediaState> {
      const sourceId = parseStrictUuidParam(sourceIdRaw, "sourceId");
      const source = await requireOwnedReadableSource(sql, scope, sourceId);
      const sourceVersion = Number(source.version);
      const [chunkRows, props, dualInkDocuments] = await Promise.all([
        readCurrentSourceChunks(sql, scope, sourceId, sourceVersion),
        readSourceMediaProperties(sql, scope, sourceId, sourceVersion),
        readLinkedDualInkDocuments(sql, scope, sourceId),
      ]);
      return assembleSourceMediaState({
        source,
        chunkRows,
        ...props,
        dualInkDocuments,
      });
    },

    async patchSourceMediaState(
      scope: Scope,
      sourceIdRaw: string,
      rawBody: unknown,
    ): Promise<ContinuumSourceMediaState> {
      const sourceId = parseStrictUuidParam(sourceIdRaw, "sourceId");
      const patch = continuumSourceMediaStatePatchSchema.parse(rawBody);

      return sql.begin(async (tx) => {
        const source = await requireOwnedReadableSource(tx, scope, sourceId, true);
        const sourceVersion = Number(source.version);
        const [chunkRows, currentProps, dualInkDocuments] = await Promise.all([
          readCurrentSourceChunks(tx, scope, sourceId, sourceVersion),
          readSourceMediaProperties(tx, scope, sourceId, sourceVersion),
          readLinkedDualInkDocuments(tx, scope, sourceId),
        ]);

        let nextSkipCuts = currentProps.skipCuts;
        if (patch.skipCuts !== undefined) {
          if (
            patch.skipCuts.sourceVersion !== undefined &&
            patch.skipCuts.sourceVersion !== sourceVersion
          ) {
            throw new ApiError("CONFLICT", "媒体版本已更新，请刷新后重试跳过区间编辑。", 409);
          }
          const resolvedDurationMs =
            inferMediaDurationMs(currentProps.densityCurve, chunkRows) ??
            patch.skipCuts.durationMs ??
            (patch.skipCuts.ranges.length === 0 ? 0 : null);
          if (resolvedDurationMs === null) {
            throw new ApiError("VALIDATION", "无法确定媒体总时长，暂不可保存跳过区间。", 400);
          }
          let normalizedRanges;
          try {
            normalizedRanges = normalizeAndValidateSkipCuts(
              patch.skipCuts.ranges,
              resolvedDurationMs,
            );
          } catch (error) {
            if (error instanceof SkipCutValidationError) {
              throw new ApiError("VALIDATION", error.message, 400);
            }
            throw error;
          }
          nextSkipCuts = mediaSkipCutsSchema.parse({
            schemaVersion: 1,
            sourceVersion,
            enabled: patch.skipCuts.enabled,
            ranges: normalizedRanges,
          });
          await upsertSourceDocumentProperty(
            tx,
            scope,
            sourceId,
            CONTINUUM_MEDIA_SKIP_CUTS_KEY,
            nextSkipCuts,
          );
        }

        let nextPdfReadHorizon = currentProps.pdfReadHorizon;
        if (patch.pdfReadHorizon !== undefined) {
          const prev = currentProps.pdfReadHorizon;
          const readHorizonPage = patch.pdfReadHorizon.readHorizonPage ?? prev?.readHorizonPage ?? 1;
          const highWaterPage = Math.max(
            readHorizonPage,
            patch.pdfReadHorizon.highWaterPage ?? prev?.highWaterPage ?? readHorizonPage,
          );
          const enforceSpoilerFence =
            patch.pdfReadHorizon.enforceSpoilerFence ?? prev?.enforceSpoilerFence ?? true;
          const highlights = patch.pdfReadHorizon.highlights ?? prev?.highlights;
          const spoilerZones = patch.pdfReadHorizon.spoilerZones ?? prev?.spoilerZones;

          nextPdfReadHorizon = pdfReadHorizonSchema.parse({
            readHorizonPage,
            highWaterPage,
            enforceSpoilerFence,
            updatedAt: now().toISOString(),
            ...(highlights !== undefined ? { highlights } : {}),
            ...(spoilerZones !== undefined ? { spoilerZones } : {}),
          });
          await upsertSourceDocumentProperty(
            tx,
            scope,
            sourceId,
            CONTINUUM_PDF_READ_HORIZON_KEY,
            nextPdfReadHorizon,
          );
        }

        return assembleSourceMediaState({
          source,
          chunkRows,
          densityCurve: currentProps.densityCurve,
          skipCuts: nextSkipCuts,
          pdfReadHorizon: nextPdfReadHorizon,
          dualInkDocuments,
        });
      });
    },

    async mergeDualInkRecording(
      scope: Scope,
      sourceIdRaw: string,
      rawBody: unknown,
    ): Promise<DualInkDocumentSummary> {
      const sourceId = parseStrictUuidParam(sourceIdRaw, "sourceId");
      const input = dualInkMergeInputSchema.parse(rawBody);

      return sql.begin(async (tx) => {
        const source = await requireOwnedReadableSource(tx, scope, sourceId, true);
        if (source.processing_policy === "read_only") {
          throw new ApiError("CONFLICT", "当前资料处于只读隐私策略，不可合并生成双墨笔记。", 409);
        }
        const sourceVersion = Number(source.version);
        const chunkRows = await readCurrentSourceChunks(tx, scope, sourceId, sourceVersion);
        const blocks = alignDualInkBlocks({
          sourceId,
          sourceVersion,
          stamps: input.stamps,
          chunkRows,
        });
        if (blocks.length === 0) {
          throw new ApiError(
            "CONFLICT",
            "当前录音尚无可用转写片段或课堂速记锚点，请等待转写完成后合并。",
            409,
          );
        }

        const documentId = randomUUID();
        const revisionId = randomUUID();
        const nowIso = now().toISOString();
        const title = input.title?.trim() || `${source.name} · 课堂双墨笔记`;
        const lifecycle = "scratch";

        await tx`
          INSERT INTO library_documents (
            id, workspace_id, title, lifecycle, schema_version, current_revision_number, created_at, updated_at
          ) VALUES (
            ${documentId}, ${scope.workspaceId}, ${title}, ${lifecycle}, 1, 1, ${nowIso}, ${nowIso}
          )
        `;

        for (const block of blocks) {
          await tx`
            INSERT INTO library_blocks (
              id, workspace_id, document_id, type, position, content, created_at, updated_at
            ) VALUES (
              ${block.id},
              ${scope.workspaceId},
              ${documentId},
              ${block.type},
              ${block.position},
              ${tx.json(block.content)},
              ${nowIso},
              ${nowIso}
            )
          `;
        }

        const revisionSnapshot = blocks.map((block) => ({
          id: block.id,
          type: block.type,
          position: block.position,
          content: block.content,
        }));

        await tx`
          INSERT INTO library_revisions (
            id, workspace_id, document_id, revision_number, parent_revision_number,
            title, lifecycle, reason, blocks, created_at
          ) VALUES (
            ${revisionId},
            ${scope.workspaceId},
            ${documentId},
            1,
            ${null},
            ${title},
            ${lifecycle},
            'classroom_recording_merge',
            ${tx.json(revisionSnapshot)},
            ${nowIso}
          )
        `;

        const meta: DualInkDocumentMetaProperty = dualInkDocumentMetaPropertySchema.parse({
          schemaVersion: 1,
          sourceId,
          sourceVersion,
          recordingId: input.recordingId ?? null,
          courseId: input.courseId ?? null,
          stampCount: input.stamps.length,
          createdAt: nowIso,
        });

        await upsertSourceDocumentProperty(
          tx,
          scope,
          documentId,
          CONTINUUM_DUAL_INK_META_KEY,
          meta,
        );

        return dualInkDocumentSchema.parse({
          id: documentId,
          title,
          lifecycle,
          currentRevisionNumber: 1,
          sourceId,
          sourceVersion,
          recordingId: meta.recordingId,
          createdAt: nowIso,
          updatedAt: nowIso,
          blocks,
        });
      });
    },

    async adoptDualInkBlock(
      scope: Scope,
      sourceIdRaw: string,
      rawBody: unknown,
    ): Promise<{ documentId: string; block: DualInkBlockRecord }> {
      const sourceId = parseStrictUuidParam(sourceIdRaw, "sourceId");
      const patch = dualInkAdoptPatchSchema.parse(rawBody);

      return sql.begin(async (tx) => {
        await requireOwnedReadableSource(tx, scope, sourceId);

        const [docRow] = await tx<{ id: string }[]>`
          SELECT d.id
          FROM library_documents d
          JOIN library_properties p
            ON p.workspace_id = d.workspace_id
           AND p.subject_type = 'document'
           AND p.subject_id = d.id
           AND p.key = ${CONTINUUM_DUAL_INK_META_KEY}
           AND p.value_type = 'json'
          WHERE d.id = ${patch.documentId}
            AND d.workspace_id = ${scope.workspaceId}
            AND d.deleted_at IS NULL
            AND p.value->>'sourceId' = ${sourceId}
          FOR NO KEY UPDATE OF d
        `;
        if (!docRow) {
          throw new ApiError("NOT_FOUND", "双墨笔记文档不存在或未关联至该资料。", 404);
        }

        const [blockRow] = await tx<LibraryBlockRow[]>`
          SELECT id, type, position, content
          FROM library_blocks
          WHERE workspace_id = ${scope.workspaceId}
            AND document_id = ${patch.documentId}
            AND id = ${patch.blockId}
            AND type = 'dual_ink_segment'
          FOR UPDATE
        `;
        if (!blockRow) {
          throw new ApiError("NOT_FOUND", "双墨笔记段落不存在。", 404);
        }

        const currentContent = dualInkBlockContentSchema.parse(blockRow.content);
        const nextContent: DualInkBlockContent = {
          ...currentContent,
          aiAdopted: patch.aiAdopted,
        };
        const nowIso = now().toISOString();

        await tx`
          UPDATE library_blocks
          SET content = ${tx.json(nextContent)}, updated_at = ${nowIso}
          WHERE workspace_id = ${scope.workspaceId}
            AND document_id = ${patch.documentId}
            AND id = ${patch.blockId}
        `;
        await tx`
          UPDATE library_documents
          SET updated_at = ${nowIso}
          WHERE workspace_id = ${scope.workspaceId}
            AND id = ${patch.documentId}
        `;

        return {
          documentId: patch.documentId,
          block: {
            id: blockRow.id,
            position: Number(blockRow.position),
            type: "dual_ink_segment",
            content: nextContent,
          },
        };
      });
    },

    async resolveAuthorizedKeyframe(
      scope: Scope,
      sourceIdRaw: string,
      chunkIdRaw: string,
    ): Promise<AuthorizedKeyframeTarget> {
      const sourceId = parseStrictUuidParam(sourceIdRaw, "id");
      const chunkId = parseStrictUuidParam(chunkIdRaw, "chunkId");

      const [row] = await sql<
        Array<{
          source_id: string;
          source_version: number;
          processing_policy: string | null;
          chunk_id: string;
          image_object_key: string | null;
        }>
      >`
        SELECT
          s.id AS source_id,
          s.version AS source_version,
          s.processing_policy,
          c.id AS chunk_id,
          c.image_object_key
        FROM opening_sources s
        JOIN workspaces w ON w.id = s.workspace_id
        JOIN opening_source_chunks c
          ON c.source_id = s.id
         AND c.source_version = s.version
        WHERE s.id = ${sourceId}
          AND s.workspace_id = ${scope.workspaceId}
          AND w.owner_user_id = ${scope.ownerUserId}
          AND s.upload_state = 'uploaded'
          AND s.processing_policy <> 'read_only'
          AND c.id = ${chunkId}
          AND c.image_object_key IS NOT NULL
          AND NOT EXISTS (
            SELECT 1 FROM opening_privacy_exclusions e
            WHERE e.workspace_id = s.workspace_id AND e.source_id = s.id
          )
      `;

      if (!row) {
        throw new ApiError("NOT_FOUND", "关键帧不存在或无权访问。", 404);
      }

      const canonicalSourceId = row.source_id.toLowerCase();
      const sourceVersion = Number(row.source_version);
      if (!isSafeSourceFrameObjectKey(row.image_object_key, canonicalSourceId, sourceVersion)) {
        throw new ApiError("NOT_FOUND", "关键帧存储路径无效。", 404);
      }

      return {
        sourceId: canonicalSourceId,
        sourceVersion,
        chunkId: row.chunk_id.toLowerCase(),
        imageObjectKey: row.image_object_key,
        etag: buildFrameWeakEtag(canonicalSourceId, sourceVersion, row.chunk_id),
      };
    },

    async openKeyframeStream(imageObjectKey: string) {
      const storage = options.storage ?? getOpeningFrameStorage();
      return storage.getObjectStream(imageObjectKey);
    },
  };
}
