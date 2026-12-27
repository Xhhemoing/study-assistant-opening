import { z } from "zod";
import {
  apiFailureSchema,
  isoDateTimeSchema,
  sha256HexSchema,
  uuidSchema,
} from "./foundation";

/** Course-local source use, independent of membership role and visibility.
 * null is explicitly unclassified; it retains legacy teaching admission.
 */
export const courseSourcePurposeSchema = z.enum(["teaching", "practice", "mock_exam", "reference"]);
export type CourseSourcePurpose = z.infer<typeof courseSourcePurposeSchema>;
export const courseSourceUseSchema = z.enum(["teaching", "practice", "citation"]);
export type CourseSourceUse = z.infer<typeof courseSourceUseSchema>;

/** Server-only captured admission. Never accepted from HTTP or model output. */
export const openingMaterialPurposePinSchema = z.object({
  courseId: uuidSchema.nullable(),
  materialUse: courseSourceUseSchema,
  sources: z.array(z.object({
    sourceId: uuidSchema,
    sourceVersion: z.number().int().nonnegative(),
    membershipId: uuidSchema.nullable(),
    purposeRevision: z.string().min(1).max(64).nullable(),
    purpose: courseSourcePurposeSchema.nullable(),
  }).strict()),
}).strict();
export type OpeningMaterialPurposePin = {
  readonly courseId: string | null;
  readonly materialUse: CourseSourceUse;
  readonly sources: readonly {
    readonly sourceId: string;
    readonly sourceVersion: number;
    readonly membershipId: string | null;
    readonly purposeRevision: string | null;
    readonly purpose: CourseSourcePurpose | null;
  }[];
};

/** Server owners must enforce this on current course memberships, not global sources. */
export function courseSourcePurposeAllows(purpose: CourseSourcePurpose | null, use: CourseSourceUse): boolean {
  if (purpose === null || purpose === "teaching") return true;
  if (purpose === "mock_exam") return false;
  if (use === "citation") return true;
  return use === "practice" && purpose === "practice";
}

export const sourceMimeSchema = z.enum([
  "application/pdf",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "image/jpeg",
  "image/png",
  "image/webp",
  "audio/mpeg",
  "audio/mp4",
  "audio/wav",
  "audio/webm",
  "video/mp4",
  "video/webm",
  "message/rfc822",
  "text/markdown",
  "text/plain",
  "text/html",
  "application/vnd.ms-powerpoint",
]);

const MAX_NAME = 180;
const IMAGE_MAX = 20 * 1024 * 1024;
const DOCUMENT_MAX = 50 * 1024 * 1024;
const AUDIO_MAX = 200 * 1024 * 1024;

function maxBytesForMime(mime: z.infer<typeof sourceMimeSchema>): number {
  if (mime.startsWith("image/")) return IMAGE_MAX;
  if (mime.startsWith("audio/")) return AUDIO_MAX;
  if (mime.startsWith("video/")) return 512 * 1024 * 1024;
  if (mime === "message/rfc822") return 25 * 1024 * 1024;
  if (mime === "text/markdown" || mime === "text/plain" || mime === "text/html") return DOCUMENT_MAX;
  if (mime === "application/vnd.ms-powerpoint") return DOCUMENT_MAX;
  return DOCUMENT_MAX;
}

export const uploadInputSchema = z
  .object({
    name: z
      .string()
      .min(1)
      .max(MAX_NAME)
      .refine(
        (name) => !name.includes("..") && !["\\", "/", "\u0000"].some((bad) => name.includes(bad)),
        "name must not contain path separators, NUL, or ..",
      ),
    mime: sourceMimeSchema,
    bytes: z.number().int().positive(),
    sha256: sha256HexSchema,
    /** Stable identity of one upload operation; intentional new uploads use a new UUID. */
    uploadId: uuidSchema.optional(),
  })
  .strict()
  .superRefine((value, ctx) => {
    const max = maxBytesForMime(value.mime);
    if (value.bytes > max) {
      ctx.addIssue({
        code: "custom",
        message: `bytes exceeds max ${max} for ${value.mime}`,
        path: ["bytes"],
      });
    }
  });

export const sourceProcessingPolicySchema = z.enum(["read_only", "local_only", "regional_cloud"]);
export type SourceProcessingPolicy = z.infer<typeof sourceProcessingPolicySchema>;

const sourceProcessingFields = {
  processingPolicy: sourceProcessingPolicySchema.optional(),
  policyRevision: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER).optional(),
  processingRegion: z.string().max(64).regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/u).nullable().optional(),
  localRecognitionLocation: z.enum(["device", "regional_server"]).optional(),
};

export const sourceRecordSchema = z
  .object({
    id: uuidSchema,
    workspaceId: uuidSchema,
    name: z.string().min(1).max(MAX_NAME),
    mime: sourceMimeSchema,
    bytes: z.number().int().positive(),
    sha256: sha256HexSchema,
    version: z.number().int().nonnegative(),
    uploadState: z.enum(["pending", "uploaded", "rejected"]),
    parseState: z.enum([
      "not_started",
      "queued",
      "running",
      "ready",
      "failed",
      "unsupported",
    ]),
    error: apiFailureSchema.nullable(),
    createdAt: isoDateTimeSchema,
    ...sourceProcessingFields,
  })
  .strict();

export const uploadTicketSchema = z
  .object({
    source: sourceRecordSchema,
    uploadUrl: z.string().url(),
    expiresAt: isoDateTimeSchema,
  })
  .strict();

export const sourceDownloadSchema = z
  .object({
    url: z.string().url(),
    expiresAt: isoDateTimeSchema,
    version: z.number().int().nonnegative(),
    currentVersion: z.number().int().nonnegative(),
    versionMismatch: z.boolean(),
  })
  .strict();

/**
 * `page` = physical page index. `slideLabel` = optional PPTX logical label.
 * Never equate them across MIME types. Do not dedupe by text hash.
 * `imageObjectKey` is storage-only — not provider vision input.
 */
export const sourceChunkSchema = z
  .object({
    id: uuidSchema,
    sourceId: uuidSchema,
    sourceVersion: z.number().int().nonnegative(),
    page: z.number().int().positive().nullable(),
    slideLabel: z.string().min(1).max(120).nullable().optional(),
    startMs: z.number().int().nonnegative().nullable(),
    endMs: z.number().int().nonnegative().nullable(),
    text: z.string().max(100_000),
    imageObjectKey: z.string().min(1).max(512).nullable(),
  })
  .strict();

/** Optional locators for in-app source viewer deep-links (cite Package D). */
/** One-based positions are always relative to the original versioned chunk. */
export function citationParagraphs(text: string): string[] {
  return text.split(/\r?\n[ \t]*\r?\n/u).map(part => part.trim()).filter(Boolean);
}

export const citationSchema = z
  .object({
    chunkId: uuidSchema,
    paragraph: z.number().int().positive().optional(),
    sourceId: uuidSchema,
    sourceVersion: z.number().int().nonnegative(),
    label: z.string().min(1).max(240),
    page: z.number().int().positive().optional(),
    startMs: z.number().int().nonnegative().optional(),
    endMs: z.number().int().nonnegative().optional(),
    keyframeChunkId: z.string().trim().min(1).max(120).optional(),
    slideLabel: z.string().min(1).max(120).optional(),
  })
  .strict()
  .refine(({ startMs, endMs }) => startMs === undefined || endMs === undefined || endMs >= startMs, {
    path: ["endMs"],
    message: "endMs must be at or after startMs",
  });

export type SourceMime = z.infer<typeof sourceMimeSchema>;
export type UploadInput = z.infer<typeof uploadInputSchema>;
export type SourceRecord = z.infer<typeof sourceRecordSchema>;
export type UploadTicket = z.infer<typeof uploadTicketSchema>;
export type SourceDownload = z.infer<typeof sourceDownloadSchema>;
export type SourceChunk = z.infer<typeof sourceChunkSchema>;
export type MaterialSegment = { chunk: SourceChunk; segmentIndex: number; cosineSimilarity?: number };
export type Citation = z.infer<typeof citationSchema>;

/** RU-01: attach opening source to a course via membership (not ownership). */
export const sourceCourseLinkInputSchema = z
  .object({
    sourceId: uuidSchema,
    courseId: uuidSchema,
    clientKey: z.string().min(8).max(200),
  })
  .strict();

export const sourceCourseUnlinkInputSchema = z
  .object({
    sourceId: uuidSchema,
    courseId: uuidSchema,
    clientKey: z.string().min(8).max(200),
  })
  .strict();

export type SourceCourseLinkInput = z.infer<typeof sourceCourseLinkInputSchema>;
export type SourceCourseUnlinkInput = z.infer<typeof sourceCourseUnlinkInputSchema>;

const sourceConfirmation = {
  expectedVersion: z.number().int().nonnegative(),
  expectedMembershipIds: z.array(uuidSchema),
};

export const sourceActionInputSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("exclude"), ...sourceConfirmation }).strict(),
  z.object({ action: z.literal("delete"), ...sourceConfirmation }).strict(),
  z.object({ action: z.literal("retry_cleanup") }).strict(),
  z.object({ action: z.literal("set_processing_policy"), ...sourceConfirmation,
    processingPolicy: sourceProcessingPolicySchema, expectedPolicyRevision: sourceProcessingFields.policyRevision.unwrap(),
  }).strict(),
]);

export const sourceImpactSchema = z.object({
  sourceId: uuidSchema,
  version: z.number().int().nonnegative(),
  aiExcluded: z.boolean(),
  ...sourceProcessingFields,
  courses: z.array(z.object({
    membershipId: uuidSchema,
    courseId: uuidSchema,
    title: z.string(),
    archivedAt: isoDateTimeSchema.nullable(),
  }).strict()),
}).strict();

export const sourceActionResultSchema = z.object({
  sourceId: uuidSchema,
  aiExcluded: z.boolean(),
  deleted: z.boolean(),
  cleanupPending: z.number().int().nonnegative(),
  retryAfter: isoDateTimeSchema.nullable(),
  ...sourceProcessingFields,
}).strict();

export const sourceDeletionListSchema = z.array(sourceActionResultSchema.pick({ sourceId: true, cleanupPending: true, retryAfter: true }));
export type SourceActionInput = z.infer<typeof sourceActionInputSchema>;
export type SourceImpact = z.infer<typeof sourceImpactSchema>;
export type SourceActionResult = z.infer<typeof sourceActionResultSchema>;
export type SourceDeletion = z.infer<typeof sourceDeletionListSchema>[number];
