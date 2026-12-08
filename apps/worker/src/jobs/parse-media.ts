import { canParseSourceInWorkerRegion, openingJobScope, sourceProcessingPin, type SourceProcessingPin } from "@aistudy/database";
import { createWriteStream } from "node:fs";
import { mkdir, mkdtemp, readFile, rm } from "node:fs/promises";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import { Readable, Transform } from "node:stream";
import type { MediaSegment, Scope } from "@aistudy/contracts";
import type { OpeningJobRecord, OpeningScope, OpeningSourceChunksRepository, OpeningSourceRepository } from "@aistudy/database";
import type { Sql } from "postgres";
import {
  MEDIA_VIDEO_MAX_BYTES,
  MEDIA_VIDEO_MAX_DURATION_MS,
  MediaConfigurationError,
  MediaValidationError,
  createMediaProcess,
  mediaFrameObjectKey,
  type ExtractedKeyframe,
  type MediaProcess,
} from "../parsers/media-process";
import { validateMediaSegments } from "../parsers/media-segments";
import type { TranscribeAdapterInput } from "../parsers/transcribe-adapter";
import { fetchPresignedSourceObject, type LegacyFinalKeyResolver, type SourceDownloadStorage } from "./source-object-download";

const MEDIA_MIMES = new Set([
  "video/mp4",
  "video/webm",
  "audio/mpeg",
  "audio/mp4",
  "audio/wav",
  "audio/webm",
]);

/** Persist when faster-whisper / transcribe adapter is not configured (audio or video). */
const BLOCKED_NOT_CONFIGURED_ERROR = {
  code: "blocked_not_configured",
  message: "转写服务未配置，请到设置选择本地或模型转写；原件已保存，配置完成前重试无效。",
  retryable: false,
} as const;

type Storage = SourceDownloadStorage;

type SourceRepo = Pick<OpeningSourceRepository, "get" | "markParseState"> & LegacyFinalKeyResolver;

export const CONTINUUM_MEDIA_DENSITY_CURVE_KEY = "continuum.media_density_curve.v1" as const;
export const MEDIA_DENSITY_HIGH_THRESHOLD = 0.68 as const;

export type MediaDensityCurve = {
  sourceVersion: number;
  durationMs: number;
  binWidthMs: number;
  highThreshold: number;
  bins: number[];
};

export type ComputeMediaDensityCurveInput = {
  segments: ReadonlyArray<Pick<MediaSegment, "startMs" | "endMs" | "text">>;
  frameTimestampsMs: ReadonlyArray<number>;
  durationMs: number;
  sourceVersion: number;
};

const CJK_CHAR_RE = /[\u3040-\u30FF\u3400-\u9FFF\uF900-\uFAFF\uAC00-\uD7AF]/g;
const SYMBOLIC_REASONING_RE =
  /([=≈≠≤≥±∑∏∫∂∇√→⇒⇔]|\\[a-zA-Z]+|(?:定理|引理|证明|推导|故|因此|设|矛盾)|\b(?:lemma|theorem|proof|therefore)\b)/gi;

function countWeightedSpeechChars(text: string): number {
  if (!text) return 0;
  const cjkMatches = text.match(CJK_CHAR_RE);
  const cjkCount = cjkMatches ? cjkMatches.length : 0;
  const withoutCjk = cjkCount > 0 ? text.replace(CJK_CHAR_RE, "") : text;
  const asciiNonWhitespaceCount = withoutCjk.replace(/\s+/g, "").length;
  return cjkCount * 1.6 + asciiNonWhitespaceCount;
}

function countSymbolicReasoningHits(text: string): number {
  if (!text) return 0;
  const matches = text.match(SYMBOLIC_REASONING_RE);
  return matches ? matches.length : 0;
}

/**
 * Pure 3-signal (speech + symbolic/derivation + frame transition) density curve
 * with 3-tap Hann smoothing `[0.25, 0.5, 0.25]` and `p95` normalization (`0` LLM calls).
 */
export function computeMediaDensityCurve(input: ComputeMediaDensityCurveInput): MediaDensityCurve {
  const safeDurationMs =
    Number.isFinite(input.durationMs) && input.durationMs > 0 ? Math.round(input.durationMs) : 0;
  if (
    safeDurationMs <= 0 ||
    (input.segments.length === 0 && input.frameTimestampsMs.length === 0)
  ) {
    const emptyBinCount =
      safeDurationMs > 0 ? Math.min(64, Math.max(16, Math.ceil(safeDurationMs / 15000))) : 0;
    return {
      sourceVersion: input.sourceVersion,
      durationMs: safeDurationMs,
      binWidthMs: emptyBinCount > 0 ? Math.max(1, Math.round(safeDurationMs / emptyBinCount)) : 0,
      highThreshold: MEDIA_DENSITY_HIGH_THRESHOLD,
      bins: [],
    };
  }

  const binCount = Math.min(64, Math.max(16, Math.ceil(safeDurationMs / 15000)));
  const binWidth = safeDurationMs / binCount;
  const binDurationSec = Math.max(0.001, binWidth / 1000);

  const precomputedSegments = input.segments.map((seg) => ({
    startMs: seg.startMs,
    endMs: seg.endMs,
    durationMs: Math.max(1, seg.endMs - seg.startMs),
    weightedChars: countWeightedSpeechChars(seg.text),
    symbolicHits: countSymbolicReasoningHits(seg.text),
  }));

  const rawScores = new Array<number>(binCount).fill(0);
  for (let b = 0; b < binCount; b += 1) {
    const binStart = b * binWidth;
    const binEnd = (b + 1) * binWidth;

    let weightedCharsInBin = 0;
    let symbolicHitsInBin = 0;
    for (const seg of precomputedSegments) {
      if (seg.endMs <= binStart || seg.startMs >= binEnd) continue;
      const overlapMs = Math.max(0, Math.min(seg.endMs, binEnd) - Math.max(seg.startMs, binStart));
      if (overlapMs <= 0) continue;
      const omega = overlapMs / seg.durationMs;
      weightedCharsInBin += omega * seg.weightedChars;
      symbolicHitsInBin += omega * seg.symbolicHits;
    }

    const speechDensity = Math.min(1, weightedCharsInBin / binDurationSec / 14);
    const symbolicDensity = Math.min(1, symbolicHitsInBin / 4);

    let frameImpulse = 0;
    for (const ts of input.frameTimestampsMs) {
      const inBin =
        ts >= binStart && (ts < binEnd || (b === binCount - 1 && ts <= safeDurationMs));
      if (inBin) {
        frameImpulse = 1;
        break;
      }
    }

    rawScores[b] = 0.35 * speechDensity + 0.45 * symbolicDensity + 0.2 * frameImpulse;
  }

  // 3-tap Hann kernel [0.25, 0.5, 0.25] with edge replication
  const smoothed = new Array<number>(binCount).fill(0);
  for (let b = 0; b < binCount; b += 1) {
    const prev = rawScores[Math.max(0, b - 1)]!;
    const curr = rawScores[b]!;
    const next = rawScores[Math.min(binCount - 1, b + 1)]!;
    smoothed[b] = 0.25 * prev + 0.5 * curr + 0.25 * next;
  }

  const nonZero = smoothed.filter((v) => v > 0).sort((a, b) => a - b);
  if (nonZero.length === 0) {
    return {
      sourceVersion: input.sourceVersion,
      durationMs: safeDurationMs,
      binWidthMs: Math.max(1, Math.round(binWidth)),
      highThreshold: MEDIA_DENSITY_HIGH_THRESHOLD,
      bins: new Array<number>(binCount).fill(0),
    };
  }

  const pos = 0.95 * (nonZero.length - 1);
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  const p95 = Math.max(1e-9, nonZero[lo]! + (nonZero[hi]! - nonZero[lo]!) * (pos - lo));

  const bins = smoothed.map((value) => {
    if (value <= 0) return 0;
    const clamped = Math.min(1, Math.max(0, value / p95));
    return Math.round(clamped * 1000) / 1000;
  });

  return {
    sourceVersion: input.sourceVersion,
    durationMs: safeDurationMs,
    binWidthMs: Math.max(1, Math.round(binWidth)),
    highThreshold: MEDIA_DENSITY_HIGH_THRESHOLD,
    bins,
  };
}

/**
 * Default Postgres persistence into `library_properties` using `subject_type = 'document'`
 * (respecting `0001_library.sql` CHECK constraint under D16 zero-migration rule).
 */
export function createPersistMediaDensityCurve(sql: Sql) {
  return async (
    scope: OpeningScope,
    input: { sourceId: string; curve: MediaDensityCurve },
  ): Promise<void> => {
    await sql`
      INSERT INTO library_properties (
        workspace_id, subject_type, subject_id, key, value_type, value, updated_at
      )
      SELECT
        s.workspace_id,
        'document',
        s.id,
        ${CONTINUUM_MEDIA_DENSITY_CURVE_KEY},
        'json',
        ${sql.json(input.curve)},
        now()
      FROM opening_sources s
      JOIN workspaces w ON w.id = s.workspace_id
      WHERE s.id = ${input.sourceId}
        AND s.workspace_id = ${scope.workspaceId}
        AND w.owner_user_id = ${scope.ownerUserId}
        AND s.version = ${input.curve.sourceVersion}
        AND s.processing_policy <> 'read_only'
        AND NOT EXISTS (
          SELECT 1 FROM opening_privacy_exclusions e
          WHERE e.workspace_id = s.workspace_id AND e.source_id = s.id
        )
      ON CONFLICT (workspace_id, subject_type, subject_id, key)
      DO UPDATE SET
        value = EXCLUDED.value,
        value_type = EXCLUDED.value_type,
        updated_at = EXCLUDED.updated_at
    `;
  };
}

export type PutObjectFn = (input: { key: string; body: Buffer; mime: string }) => Promise<void>;

export type ParseMediaDeps = {
  sources: SourceRepo;
  chunks: Pick<OpeningSourceChunksRepository, "replaceChunks">;
  storage: Storage;
  tempDir: string;
  sql?: Sql;
  media?: MediaProcess;
  /**
   * Optional Python/transcription adapter. When omitted, validation-only probe
   * runs and the job records that live transcription is blocked/not configured.
   */
  transcribe?: (
    input: TranscribeAdapterInput,
    signal: AbortSignal,
  ) => Promise<MediaSegment[]>;
  /** Resolve once per job from the workspace's current engine setting. */
  resolveTranscribe?: (scope: Scope, job: OpeningJobRecord, sourceId: string, policy?: SourceProcessingPin & { sourceVersion: number }) => Promise<NonNullable<ParseMediaDeps["transcribe"]>>;
  /** Check deletion/exclusion fences before reading and before persisting derived data. */
  assertPrivacyCurrent?: (scope: Scope, job: OpeningJobRecord, sourceId: string, policy?: SourceProcessingPin & { sourceVersion: number }) => Promise<void>;
  /**
   * Persist keyframe PNGs under the I02 opening/sources/.../frames/ layout.
   * When omitted, extracted frames stay local-only and are not linked as chunks.
   */
  putObject?: PutObjectFn;
  registerFrame?: (scope: ReturnType<typeof openingJobScope>, identity: {
    sourceId: string; sourceVersion: number; policy?: SourceProcessingPin; key: string;
  }) => Promise<void>;
  authorizeFramePut?: (scope: ReturnType<typeof openingJobScope>, identity: {
    sourceId: string; sourceVersion: number; policy?: SourceProcessingPin;
  }, put: () => Promise<void>) => Promise<void>;
  /** Override keyframe extraction (tests). Default uses media.extractKeyframes when hasVideo. */
  extractFrames?: (
    input: { path: string; durationMs: number; outputDir: string },
    signal: AbortSignal,
  ) => Promise<{ frames: ExtractedKeyframe[]; visualCoverageLimited: boolean }>;
  /** Persist computed `densityCurve` into `library_properties` (`subject_type = 'document'`). */
  persistDensityCurve?: (
    scope: OpeningScope,
    input: { sourceId: string; curve: MediaDensityCurve },
  ) => Promise<void>;
  onSourceReady?: (scope: OpeningScope, input: { sourceId: string; sourceVersion: number }) => Promise<void>;
};

export type ParseMediaPayload = {
  sourceId: string;
  sourceVersion?: number;
  policyRevision?: number;
};

type ChunkRow = {
  page: number;
  slideLabel: string | null;
  startMs: number | null;
  endMs: number | null;
  text: string;
  imageObjectKey: string | null;
};

/**
 * Worker boundary for V01 media: source/version are loaded server-side only.
 * Does not load the whole media object into Web memory — streams to a temp file
 * with a declared-byte cap, then probes via ffprobe argv.
 */
export function createParseMediaHandler(deps: ParseMediaDeps) {
  const media = deps.media ?? createMediaProcess();
  const tempDir = path.resolve(deps.tempDir);
  const persistDensityCurve =
    deps.persistDensityCurve ??
    (deps.sql ? createPersistMediaDensityCurve(deps.sql) : undefined);

  return async (job: OpeningJobRecord, payload: unknown) => {
    const body = payload as (ParseMediaPayload & {
      mode?: string;
      correctedVersion?: number;
      segmentCount?: number;
    }) | null;
    const sourceId = body?.sourceId;
    if (typeof sourceId !== "string") throw new Error("parse-media payload missing sourceId");

    // Corrections receipt jobs reuse kind parse-media without outbox; if one is ever
    // dispatched, do not re-transcribe over user-corrected segments.
    if (body?.mode === "segments-correction") {
      return {
        ok: true,
        mode: "segments-correction",
        sourceId,
        correctedVersion: body.correctedVersion ?? null,
        segmentCount: body.segmentCount ?? null,
        claimsVisualUnderstanding: false,
        skipped: true,
      };
    }

    const scope = openingJobScope(job);
    const source = await deps.sources.get(scope, sourceId, { includeProcessingPolicy: true });
    if (source.uploadState !== "uploaded") throw new Error("source is not uploaded");
    const policy = sourceProcessingPin(source);
    const pinned = policy ? { ...policy, sourceVersion: source.version } : undefined;
    const expectedRevision = body?.policyRevision;
    if ((body?.sourceVersion !== undefined && body.sourceVersion !== source.version)
      || (expectedRevision !== undefined && expectedRevision !== policy?.policyRevision)) {
      throw Object.assign(new Error("source version or processing policy changed during parse"), { code: "CONFLICT" });
    }
    if (policy && !canParseSourceInWorkerRegion(policy)) {
      throw Object.assign(new Error("media processing region changed"), { code: "CONFLICT" });
    }
    const publication = { sourceId: source.id, sourceVersion: source.version, ...(policy ? { policy } : {}) };
    const assertCurrent = () => pinned
      ? deps.assertPrivacyCurrent?.(scope, job, source.id, pinned) : deps.assertPrivacyCurrent?.(scope, job, source.id);
    if (policy?.processingPolicy === "read_only") {
      await deps.chunks.replaceChunks(scope, { ...publication, chunks: [], allowSealedEmpty: true });
      return { ok: true, transcription: "skipped_read_only", claimsVisualUnderstanding: false };
    }
    if (!MEDIA_MIMES.has(source.mime)) {
      await deps.sources.markParseState(scope, source.id, "unsupported");
      return { unsupported: true, reason: "not a media MIME" };
    }

    const maxBytes = source.mime.startsWith("video/") ? MEDIA_VIDEO_MAX_BYTES : 200 * 1024 * 1024;
    if (source.bytes > maxBytes) {
      throw new MediaValidationError(
        `media exceeds size limit: ${source.bytes} bytes > ${maxBytes} bytes`,
      );
    }
    await assertCurrent();

    await mkdir(tempDir, { recursive: true });
    const workDir = await mkdtemp(path.join(tempDir, `${source.id}-${source.version}-`));
    const temp = path.join(workDir, "source.media");
    const framesDir = path.join(workDir, "frames");
    const signal = new AbortController().signal;

    try {
      const response = await fetchPresignedSourceObject({
        scope,
        source,
        job,
        payload,
        storage: deps.storage,
        sources: deps.sources,
      });
      if (!response.ok || !response.body) throw new Error("source download failed");
      let bytes = 0;
      const limited = new Transform({
        transform(chunk, _encoding, callback) {
          bytes += chunk.length;
          if (bytes > source.bytes) callback(new Error("source download exceeds declared bytes"));
          else callback(null, chunk);
        },
      });
      await pipeline(Readable.fromWeb(response.body as Parameters<typeof Readable.fromWeb>[0]), limited, createWriteStream(temp));

      const probe = await media.validateLocalMedia(
        {
          path: temp,
          mime: source.mime,
          maxBytes,
          maxDurationMs: MEDIA_VIDEO_MAX_DURATION_MS,
          sourceId: source.id,
          sourceVersion: source.version,
        },
        signal,
      );

      let segments: MediaSegment[] = [];
      let transcription: "completed" | "skipped_no_audio" | "blocked_not_configured" = "blocked_not_configured";

      if (!probe.hasAudio) {
        transcription = "skipped_no_audio";
        segments = [];
      } else if (deps.transcribe || deps.resolveTranscribe) {
        try {
          await assertCurrent();
          const transcribe = deps.resolveTranscribe
            ? await (pinned ? deps.resolveTranscribe(scope, job, source.id, pinned) : deps.resolveTranscribe(scope, job, source.id))
            : deps.transcribe!;
          segments = await transcribe(
            { path: temp, mime: source.mime, durationMs: probe.durationMs, hasAudio: probe.hasAudio,
              sourceId: source.id, sourceVersion: source.version },
            signal,
          );
          segments = validateMediaSegments(
            segments.map((s) => ({
              ...s,
              sourceId: source.id,
              sourceVersion: source.version,
            })),
            probe.durationMs,
          );
          transcription = "completed";
        } catch (error) {
          if (error instanceof MediaConfigurationError || (error as { code?: string }).code === "CONFIGURATION") {
            transcription = "blocked_not_configured";
            segments = [];
          } else {
            throw error;
          }
        }
      } else {
        transcription = "blocked_not_configured";
        segments = [];
      }

      let frames: ExtractedKeyframe[] = [];
      let visualCoverageLimited = false;
      if (probe.hasVideo) {
        const extract =
          deps.extractFrames ??
          ((input: { path: string; durationMs: number; outputDir: string }, sig: AbortSignal) =>
            media.extractKeyframes(input, sig));
        try {
          const extracted = await extract(
            { path: temp, durationMs: probe.durationMs, outputDir: framesDir },
            signal,
          );
          frames = extracted.frames;
          visualCoverageLimited = extracted.visualCoverageLimited;
        } catch (error) {
          // Keyframe failure must not invent visual understanding; keep transcript path if any.
          if (error instanceof MediaConfigurationError) {
            frames = [];
            visualCoverageLimited = false;
          } else {
            throw error;
          }
        }
      }

      const chunkRows: ChunkRow[] = [];
      for (const [index, segment] of segments.entries()) {
        chunkRows.push({
          page: index + 1,
          slideLabel: null,
          startMs: segment.startMs,
          endMs: segment.endMs,
          text: segment.text,
          imageObjectKey: null,
        });
      }

      const frameChunkMeta: Array<{ objectKey: string; timestampMs: number; page: number }> = [];
      await assertCurrent();
      if (frames.length > 0 && deps.putObject) {
        let page = chunkRows.length + 1;
        for (const frame of frames) {
          const canonicalKey = mediaFrameObjectKey(source.id, source.version, frame.timestampMs);
          const objectKey = policy && deps.registerFrame
            ? canonicalKey.replace("/frames/", `/frames/policy-${policy.policyRevision}-${job.id}/`)
            : canonicalKey;
          const body = await readFile(frame.path);
          await deps.registerFrame?.(scope, { ...publication, key: objectKey });
          const put = () => deps.putObject!({ key: objectKey, body, mime: "image/png" });
          if (deps.authorizeFramePut) await deps.authorizeFramePut(scope, publication, put);
          else await put();
          const startMs = frame.timestampMs;
          const endMs = Math.min(probe.durationMs, Math.max(startMs + 1, startMs + 1));
          chunkRows.push({
            page,
            slideLabel: null,
            startMs,
            endMs,
            text: `[keyframe @ ${startMs}ms]`,
            imageObjectKey: objectKey,
          });
          frameChunkMeta.push({ objectKey, timestampMs: startMs, page });
          page += 1;
        }
      }

      if (chunkRows.length > 0) {
        await assertCurrent();
        await deps.chunks.replaceChunks(scope, {
          ...publication,
          chunks: chunkRows,
        });
      } else if (transcription === "skipped_no_audio") {
        await deps.chunks.replaceChunks(scope, {
          ...publication,
          chunks: [
            {
              page: 1,
              slideLabel: null,
              startMs: 0,
              endMs: Math.max(1, probe.durationMs),
              text: "[no audio track; transcription skipped — visual frames not yet attached]",
              imageObjectKey: null,
            },
          ],
        });
      } else if (transcription === "blocked_not_configured" && !probe.hasVideo) {
        await deps.sources.markParseState(scope, source.id, "failed", BLOCKED_NOT_CONFIGURED_ERROR);
        return {
          ok: false,
          transcription,
          durationMs: probe.durationMs,
          hasAudio: probe.hasAudio,
          hasVideo: probe.hasVideo,
          error: "transcription engine not configured",
        };
      } else if (transcription === "blocked_not_configured") {
        // Video without wired transcription and without persisted frames.
        await deps.sources.markParseState(scope, source.id, "failed", BLOCKED_NOT_CONFIGURED_ERROR);
        return {
          ok: false,
          transcription,
          durationMs: probe.durationMs,
          hasAudio: probe.hasAudio,
          hasVideo: probe.hasVideo,
          frameCount: frames.length,
          visualCoverageLimited,
          error:
            frames.length > 0 && !deps.putObject
              ? "keyframes extracted but putObject not configured for I02 frame persistence"
              : "transcription engine not configured",
        };
      } else {
        // A silent audio track is a valid transcription result, but does not
        // make the material readable. Do not leave it queued after a successful job.
        await deps.sources.markParseState(scope, source.id, "failed", {
          code: "no_readable_media", message: "没有识别到可用的语音或关键帧，原件已保存。", retryable: false,
        });
        return { ok: false, transcription, durationMs: probe.durationMs,
          hasAudio: probe.hasAudio, hasVideo: probe.hasVideo, error: "no readable media content" };
      }

      if (persistDensityCurve) {
        const densityCurve = computeMediaDensityCurve({
          segments,
          frameTimestampsMs: frameChunkMeta.map((f) => f.timestampMs),
          durationMs: probe.durationMs,
          sourceVersion: source.version,
        });
        await assertCurrent();
        await persistDensityCurve(scope, {
          sourceId: source.id,
          curve: densityCurve,
        });
      }

      if (deps.onSourceReady) {
        try {
          await deps.onSourceReady(scope, { sourceId: source.id, sourceVersion: source.version });
        } catch {
          // Best-effort sync: parsed chunks are already durable.
        }
      }

      return {
        ok: true,
        transcription,
        durationMs: probe.durationMs,
        hasAudio: probe.hasAudio,
        hasVideo: probe.hasVideo,
        segmentCount: segments.length,
        frameCount: frameChunkMeta.length,
        visualCoverageLimited,
        // Audio-only / stored keyframes must never be advertised as board/slide understanding.
        claimsVisualUnderstanding: false,
      };
    } catch (error) {
      if (error instanceof MediaConfigurationError || error instanceof MediaValidationError) throw error;
      throw error;
    } finally {
      await rm(workDir, { recursive: true, force: true });
    }
  };
}
