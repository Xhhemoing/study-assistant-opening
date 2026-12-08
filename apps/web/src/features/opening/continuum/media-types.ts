import { z } from "zod";

/**
 * Namespaced `library_properties` keys for Wave 3 Continuum Scale 5 workbench.
 * Stored under `subject_type = 'document'` (D16 zero-migration constraint).
 */
export const CONTINUUM_MEDIA_DENSITY_CURVE_KEY = "continuum.media_density_curve.v1" as const;
export const CONTINUUM_MEDIA_SKIP_CUTS_KEY = "continuum.media_skip_cuts.v1" as const;
export const CONTINUUM_PDF_READ_HORIZON_KEY = "continuum.pdf_read_horizon.v1" as const;
export const CONTINUUM_DUAL_INK_META_KEY = "continuum.dual_ink_recording.v1" as const;

export const MEDIA_DENSITY_HIGH_THRESHOLD = 0.68 as const;
export const SKIP_CUT_MIN_RANGE_MS = 1000 as const;
export const SKIP_CUT_MERGE_GAP_MS = 250 as const;
export const SKIP_CUT_MIN_PLAYABLE_REMAINDER_MS = 1500 as const;

export class SkipCutValidationError extends Error {
  readonly code = "VALIDATION" as const;
  constructor(message: string) {
    super(message);
    this.name = "SkipCutValidationError";
  }
}

/** 3.1 Video/Audio semantic & visual density curve persisted on parse-media completion. */
export const mediaDensityCurveSchema = z
  .object({
    sourceVersion: z.number().int().nonnegative(),
    durationMs: z.number().int().nonnegative(),
    binWidthMs: z.number().int().nonnegative(),
    highThreshold: z.number().finite().min(0).max(1),
    bins: z.array(z.number().finite().min(0).max(1)).max(64),
  })
  .strict();
export type MediaDensityCurve = z.infer<typeof mediaDensityCurveSchema>;

/** 3.3 Skip-Cut persistence schema & validation. */
export const mediaSkipCutReasonSchema = z.enum(["filler", "off_topic", "silence", "manual"]);
export type MediaSkipCutReason = z.infer<typeof mediaSkipCutReasonSchema>;

export const mediaSkipCutRangeSchema = z
  .object({
    id: z.string().trim().min(1).max(120),
    startMs: z.number().int().nonnegative(),
    endMs: z.number().int().positive(),
    reason: mediaSkipCutReasonSchema,
  })
  .strict();
export type MediaSkipCutRange = z.infer<typeof mediaSkipCutRangeSchema>;

export const mediaSkipCutsSchema = z
  .object({
    schemaVersion: z.literal(1),
    sourceVersion: z.number().int().nonnegative(),
    enabled: z.boolean(),
    ranges: z.array(mediaSkipCutRangeSchema).max(200),
  })
  .strict();
export type MediaSkipCutsPropertyV1 = z.infer<typeof mediaSkipCutsSchema>;

/**
 * Pure invariant validator & normalizer for Skip-Cut intervals:
 * - Validates `0 <= startMs < endMs <= durationMs` and `endMs - startMs >= 1000` (min 1s)
 * - Sorts ascending by `startMs`, then `endMs`
 * - Merges overlapping or adjacent intervals within `<= 250ms` gap (`next.startMs <= prev.endMs + 250`)
 * - Rejects if merged skip ranges leave `< 1500ms` playable (`durationMs - totalSkippedMs < 1500`)
 */
export function normalizeAndValidateSkipCuts(
  ranges: ReadonlyArray<MediaSkipCutRange>,
  durationMs: number,
): MediaSkipCutRange[] {
  if (!Number.isInteger(durationMs) || durationMs < 0) {
    throw new SkipCutValidationError("durationMs must be a non-negative integer");
  }
  const parsed = z.array(mediaSkipCutRangeSchema).max(200).parse(ranges);
  if (parsed.length === 0) {
    return [];
  }
  if (durationMs <= SKIP_CUT_MIN_PLAYABLE_REMAINDER_MS) {
    throw new SkipCutValidationError(
      `media duration (${durationMs}ms) is too short to apply skip-cuts while keeping ${SKIP_CUT_MIN_PLAYABLE_REMAINDER_MS}ms playable`,
    );
  }

  for (const range of parsed) {
    if (range.startMs < 0 || range.endMs > durationMs || range.startMs >= range.endMs) {
      throw new SkipCutValidationError(
        `skip-cut range [${range.startMs}, ${range.endMs}] must stay within [0, ${durationMs}] with startMs < endMs`,
      );
    }
    if (range.endMs - range.startMs < SKIP_CUT_MIN_RANGE_MS) {
      throw new SkipCutValidationError(
        `skip-cut range [${range.startMs}, ${range.endMs}] must be at least ${SKIP_CUT_MIN_RANGE_MS}ms`,
      );
    }
  }

  const sorted = [...parsed].sort((a, b) => a.startMs - b.startMs || a.endMs - b.endMs);
  const merged: MediaSkipCutRange[] = [];

  for (const current of sorted) {
    const prev = merged.at(-1);
    if (prev && current.startMs <= prev.endMs + SKIP_CUT_MERGE_GAP_MS) {
      prev.endMs = Math.max(prev.endMs, current.endMs);
    } else {
      merged.push({ ...current });
    }
  }

  const totalSkippedMs = merged.reduce((sum, r) => sum + (r.endMs - r.startMs), 0);
  if (durationMs - totalSkippedMs < SKIP_CUT_MIN_PLAYABLE_REMAINDER_MS) {
    throw new SkipCutValidationError(
      `skip-cuts leave only ${durationMs - totalSkippedMs}ms playable; at least ${SKIP_CUT_MIN_PLAYABLE_REMAINDER_MS}ms must remain playable`,
    );
  }

  return merged;
}

/** 3.5 PDF Normalized Viewport Space `[0, 1000] x [0, 1000]` & Read Horizon Spoiler Fence. */
const nvsCoordSchema = z.number().finite().min(0).max(1000);
const nvsSpanSchema = z.number().finite().gt(0).max(1000);

export const pdfNvsRectSchema = z
  .object({
    x: nvsCoordSchema,
    y: nvsCoordSchema,
    w: nvsSpanSchema,
    h: nvsSpanSchema,
  })
  .strict()
  .refine(
    (rect) => rect.x + rect.w <= 1000 + 1e-6 && rect.y + rect.h <= 1000 + 1e-6,
    "NVS rectangle must remain within [0, 1000] x [0, 1000]",
  );
export type PdfNvsRect = z.infer<typeof pdfNvsRectSchema>;

export const pdfNvsHighlightSchema = z
  .object({
    id: z.string().trim().min(1).max(120),
    page: z.number().int().min(1).max(10000),
    rects: z.array(pdfNvsRectSchema).min(1).max(64),
    color: z.enum(["yellow", "mint", "ochre", "pine"]).default("yellow"),
    text: z.string().max(2000).optional(),
    note: z.string().max(2000).optional(),
    createdAt: z.string().datetime({ offset: true }).optional(),
  })
  .strict();
export type PdfNvsHighlight = z.infer<typeof pdfNvsHighlightSchema>;

export const pdfNvsSpoilerZoneSchema = z
  .object({
    id: z.string().trim().min(1).max(120),
    page: z.number().int().min(1).max(10000),
    rect: pdfNvsRectSchema,
    label: z.string().max(240).optional(),
    revealed: z.boolean().default(false),
    createdAt: z.string().datetime({ offset: true }).optional(),
  })
  .strict();
export type PdfNvsSpoilerZone = z.infer<typeof pdfNvsSpoilerZoneSchema>;

export const pdfReadHorizonSchema = z
  .object({
    readHorizonPage: z.number().int().min(1).max(10000),
    highWaterPage: z.number().int().min(1).max(10000),
    enforceSpoilerFence: z.boolean(),
    updatedAt: z.string().datetime({ offset: true }),
    highlights: z.array(pdfNvsHighlightSchema).max(500).optional(),
    spoilerZones: z.array(pdfNvsSpoilerZoneSchema).max(200).optional(),
  })
  .strict()
  .refine(
    (value) => value.highWaterPage >= value.readHorizonPage,
    "highWaterPage must be greater than or equal to readHorizonPage",
  );
export type PdfReadHorizonPropertyV1 = z.infer<typeof pdfReadHorizonSchema>;

/** 3.4 Dual-Ink Classroom Recording stamps, merged blocks, and atomic adoption schemas. */
export const dualInkStampKindSchema = z.enum([
  "note",
  "star_backtrack_15s",
  "doubt",
  "board_photo",
]);
export type DualInkStampKind = z.infer<typeof dualInkStampKindSchema>;

export const dualInkStampSchema = z
  .object({
    stampId: z.string().trim().min(1).max(120),
    anchorMs: z.number().int().nonnegative(),
    kind: dualInkStampKindSchema,
    humanText: z.string().max(10000),
    boardPhotoSourceId: z.string().uuid().optional(),
  })
  .strict();
export type DualInkStamp = z.infer<typeof dualInkStampSchema>;

export const dualInkBlockContentSchema = z
  .object({
    schemaVersion: z.literal(1),
    sourceId: z.string().uuid(),
    sourceVersion: z.number().int().nonnegative(),
    startMs: z.number().int().nonnegative(),
    endMs: z.number().int().nonnegative(),
    stampKind: dualInkStampKindSchema.nullable(),
    humanInk: z.string().max(10000),
    aiInk: z.string().max(20000),
    aiAdopted: z.boolean(),
    boardPhotoSourceId: z.string().uuid().optional(),
  })
  .strict();
export type DualInkBlockContent = z.infer<typeof dualInkBlockContentSchema>;

export const dualInkMergeInputSchema = z
  .object({
    recordingId: z.string().trim().min(1).max(120).optional(),
    title: z.string().trim().min(1).max(240).optional(),
    courseId: z.string().uuid().nullable().optional(),
    stamps: z.array(dualInkStampSchema).max(500),
  })
  .strict();
export type DualInkMergeInput = z.infer<typeof dualInkMergeInputSchema>;

export const dualInkAdoptPatchSchema = z
  .object({
    documentId: z.string().uuid(),
    blockId: z.string().uuid(),
    aiAdopted: z.boolean(),
  })
  .strict();
export type DualInkAdoptPatch = z.infer<typeof dualInkAdoptPatchSchema>;

export const dualInkBlockRecordSchema = z
  .object({
    id: z.string().uuid(),
    position: z.number().int().nonnegative(),
    type: z.literal("dual_ink_segment"),
    content: dualInkBlockContentSchema,
  })
  .strict();
export type DualInkBlockRecord = z.infer<typeof dualInkBlockRecordSchema>;

export const dualInkDocumentSchema = z
  .object({
    id: z.string().uuid(),
    title: z.string(),
    lifecycle: z.string(),
    currentRevisionNumber: z.number().int().nonnegative(),
    sourceId: z.string().uuid(),
    sourceVersion: z.number().int().nonnegative(),
    recordingId: z.string().nullable().optional(),
    createdAt: z.string().datetime({ offset: true }),
    updatedAt: z.string().datetime({ offset: true }),
    blocks: z.array(dualInkBlockRecordSchema),
  })
  .strict();
export type DualInkDocumentSummary = z.infer<typeof dualInkDocumentSchema>;

export const dualInkDocumentMetaPropertySchema = z
  .object({
    schemaVersion: z.literal(1),
    sourceId: z.string().uuid(),
    sourceVersion: z.number().int().nonnegative(),
    recordingId: z.string().nullable(),
    courseId: z.string().uuid().nullable(),
    stampCount: z.number().int().nonnegative(),
    createdAt: z.string().datetime({ offset: true }),
  })
  .strict();
export type DualInkDocumentMetaProperty = z.infer<typeof dualInkDocumentMetaPropertySchema>;

/** Assembled GET / PATCH response for `/api/opening/continuum/source/[sourceId]/media-state`. */
export const continuumMediaKindSchema = z.enum([
  "pdf",
  "video",
  "audio",
  "image",
  "text",
  "other",
]);
export type ContinuumMediaKind = z.infer<typeof continuumMediaKindSchema>;

export const continuumSourceChunkViewSchema = z
  .object({
    id: z.string().uuid(),
    page: z.number().int().nullable(),
    slideLabel: z.string().nullable().optional(),
    startMs: z.number().int().nullable(),
    endMs: z.number().int().nullable(),
    text: z.string(),
    hasFrame: z.boolean(),
    frameUrl: z.string().nullable(),
  })
  .strict();
export type ContinuumSourceChunkView = z.infer<typeof continuumSourceChunkViewSchema>;

export const continuumSourceMediaStateSchema = z
  .object({
    source: z
      .object({
        id: z.string().uuid(),
        name: z.string(),
        mime: z.string(),
        bytes: z.number().int().nonnegative(),
        version: z.number().int().nonnegative(),
        uploadState: z.string(),
        parseState: z.string(),
        mediaKind: continuumMediaKindSchema,
        totalPages: z.number().int().nonnegative(),
        durationMs: z.number().int().nonnegative().nullable(),
        downloadUrl: z.string(),
        updatedAt: z.string().datetime({ offset: true }),
      })
      .strict(),
    chunks: z.array(continuumSourceChunkViewSchema),
    densityCurve: mediaDensityCurveSchema.nullable(),
    skipCuts: mediaSkipCutsSchema.nullable(),
    pdfReadHorizon: pdfReadHorizonSchema.nullable(),
    dualInkDocuments: z.array(dualInkDocumentSchema),
  })
  .strict();
export type ContinuumSourceMediaState = z.infer<typeof continuumSourceMediaStateSchema>;

export const mediaSkipCutsPatchInputSchema = z
  .object({
    schemaVersion: z.literal(1).optional(),
    sourceVersion: z.number().int().nonnegative().optional(),
    durationMs: z.number().int().positive().optional(),
    enabled: z.boolean(),
    ranges: z.array(mediaSkipCutRangeSchema).max(200),
  })
  .strict();
export type MediaSkipCutsPatchInput = z.infer<typeof mediaSkipCutsPatchInputSchema>;

export const pdfReadHorizonPatchInputSchema = z
  .object({
    readHorizonPage: z.number().int().min(1).max(10000).optional(),
    highWaterPage: z.number().int().min(1).max(10000).optional(),
    enforceSpoilerFence: z.boolean().optional(),
    updatedAt: z.string().datetime({ offset: true }).optional(),
    highlights: z.array(pdfNvsHighlightSchema).max(500).optional(),
    spoilerZones: z.array(pdfNvsSpoilerZoneSchema).max(200).optional(),
  })
  .strict()
  .refine(
    (val) =>
      val.readHorizonPage !== undefined ||
      val.highWaterPage !== undefined ||
      val.enforceSpoilerFence !== undefined ||
      val.highlights !== undefined ||
      val.spoilerZones !== undefined,
    "At least one pdfReadHorizon field must be provided",
  );
export type PdfReadHorizonPatchInput = z.infer<typeof pdfReadHorizonPatchInputSchema>;

export const continuumSourceMediaStatePatchSchema = z
  .object({
    skipCuts: mediaSkipCutsPatchInputSchema.optional(),
    pdfReadHorizon: pdfReadHorizonPatchInputSchema.optional(),
  })
  .strict()
  .refine(
    (val) => val.skipCuts !== undefined || val.pdfReadHorizon !== undefined,
    "At least one of skipCuts or pdfReadHorizon must be provided",
  );
export type ContinuumSourceMediaStatePatch = z.infer<typeof continuumSourceMediaStatePatchSchema>;
