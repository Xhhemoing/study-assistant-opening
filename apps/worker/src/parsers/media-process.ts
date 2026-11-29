import { spawn } from "node:child_process";
import { stat } from "node:fs/promises";
import path from "node:path";
import type { MediaSegment } from "@aistudy/contracts";
import { validateMediaSegments } from "./media-segments";
import { createParserSubprocessEnv } from "./subprocess-env";

/** Hard limits for opening video uploads (contracts / capability-interfaces). */
export const MEDIA_VIDEO_MAX_BYTES = 512 * 1024 * 1024;
export const MEDIA_VIDEO_MAX_DURATION_MS = 120 * 60 * 1000;
/** Keyframe caps for scene extraction (plan V01). */
export const MEDIA_MAX_FRAMES_PER_MINUTE = 2;
export const MEDIA_MAX_FRAMES_PER_FILE = 120;

const BLOCKED_PROTOCOL = /^(https?|ftp|rtmp|rtsp|mms|tcp|udp|srtp|crypto|concat|subfile|data|gopher):/i;

export class MediaConfigurationError extends Error {
  readonly code = "CONFIGURATION";
  constructor(message: string) {
    super(message);
    this.name = "MediaConfigurationError";
  }
}

export class MediaValidationError extends Error {
  readonly code = "MEDIA_VALIDATION";
  constructor(message: string) {
    super(message);
    this.name = "MediaValidationError";
  }
}

export type MediaProbe = {
  durationMs: number;
  sizeBytes: number;
  formatName: string;
  hasAudio: boolean;
  hasVideo: boolean;
  width: number | null;
  height: number | null;
};

export type ExtractMediaInput = {
  path: string;
  mime: string;
  maxDurationMs?: number;
  maxBytes?: number;
  /** Bound segments to a known source; required before persistence. */
  sourceId?: string;
  sourceVersion?: number;
};

export type MediaBinaryRunner = (
  binary: "ffprobe" | "ffmpeg",
  argv: string[],
  signal: AbortSignal,
) => Promise<{ exitCode: number; stdout: string; stderr: string }>;

export type MediaProcessDeps = {
  run?: MediaBinaryRunner;
  ffprobePath?: string;
  ffmpegPath?: string;
};

function rejectNetworkOrRemotePath(mediaPath: string): void {
  const trimmed = mediaPath.trim();
  if (BLOCKED_PROTOCOL.test(trimmed)) {
    throw new MediaValidationError("network or remote media protocols are not allowed");
  }
  // ffprobe treats some strings as URLs even without a clear scheme; ban obvious hosts.
  if (/^(www\.|localhost[:/]|\/\/)/i.test(trimmed)) {
    throw new MediaValidationError("network or remote media protocols are not allowed");
  }
  if (!path.isAbsolute(trimmed) && (trimmed.includes("://") || trimmed.startsWith("//"))) {
    throw new MediaValidationError("network or remote media protocols are not allowed");
  }
}

/** Build ffprobe argv: JSON format probe, local file only, no shell. */
export function buildFfprobeArgv(mediaPath: string): string[] {
  rejectNetworkOrRemotePath(mediaPath);
  return [
    "-v",
    "error",
    "-show_entries",
    "format=duration,size,format_name:format_tags=DURATION,duration:stream=codec_type,duration,width,height:stream_tags=DURATION,duration",
    "-of",
    "json",
    mediaPath,
  ];
}

/**
 * Build bounded ffmpeg argv to determine actual decoded duration for duration-less
 * WebM/Matroska recordings. Caps decoding slightly above maxDurationMs so overlong
 * streams are still rejected without unbounded decoding.
 */
export function buildDurationProbeArgv(
  mediaPath: string,
  maxDurationMs = MEDIA_VIDEO_MAX_DURATION_MS,
): string[] {
  rejectNetworkOrRemotePath(mediaPath);
  const boundedMs = Number.isFinite(maxDurationMs) && maxDurationMs > 0 ? maxDurationMs : MEDIA_VIDEO_MAX_DURATION_MS;
  const limitSec = ((boundedMs + 1000) / 1000).toFixed(3);
  return [
    "-hide_banner",
    "-nostdin",
    "-v",
    "error",
    "-progress",
    "pipe:1",
    "-i",
    mediaPath,
    "-map",
    "0:v?",
    "-map",
    "0:a?",
    "-t",
    limitSec,
    "-f",
    "null",
    "-",
  ];
}

/** Build ffmpeg argv for extracting a mono 16k wav (transcription input). */
export function buildExtractAudioArgv(mediaPath: string, outputWav: string): string[] {
  rejectNetworkOrRemotePath(mediaPath);
  if (!path.isAbsolute(outputWav) && outputWav.includes("://")) {
    throw new MediaValidationError("network or remote media protocols are not allowed");
  }
  return [
    "-hide_banner",
    "-nostdin",
    "-y",
    "-i",
    mediaPath,
    "-vn",
    "-ac",
    "1",
    "-ar",
    "16000",
    "-f",
    "wav",
    outputWav,
  ];
}

/** Scene-change keyframes: select filter + capped frame count (caller enforces caps). */
export function buildKeyframeArgv(mediaPath: string, outputPattern: string, sceneThreshold = 0.4): string[] {
  rejectNetworkOrRemotePath(mediaPath);
  return [
    "-hide_banner",
    "-nostdin",
    "-y",
    "-i",
    mediaPath,
    "-vf",
    `select='gt(scene\\,${sceneThreshold})',showinfo`,
    "-vsync",
    "vfr",
    "-frames:v",
    String(MEDIA_MAX_FRAMES_PER_FILE),
    outputPattern,
  ];
}

export function createNodeMediaRunner(paths: { ffprobePath?: string; ffmpegPath?: string } = {}): MediaBinaryRunner {
  const resolveBinary = (binary: "ffprobe" | "ffmpeg") =>
    binary === "ffprobe" ? paths.ffprobePath ?? "ffprobe" : paths.ffmpegPath ?? "ffmpeg";

  return (binary, argv, signal) =>
    new Promise((resolve, reject) => {
      const child = spawn(resolveBinary(binary), argv, {
        signal,
        windowsHide: true,
        // Never use a shell — argv must remain literal.
        shell: false,
        env: createParserSubprocessEnv("media"),
      });
      let stdout = "";
      let stderr = "";
      child.stdout.on("data", (chunk: Buffer) => {
        if (Buffer.byteLength(stdout) < 2 * 1024 * 1024) stdout += chunk.toString("utf8");
      });
      child.stderr.on("data", (chunk: Buffer) => {
        if (Buffer.byteLength(stderr) < 64 * 1024) stderr += chunk.toString("utf8");
      });
      child.on("error", (error: NodeJS.ErrnoException) => {
        if (error.code === "ENOENT") {
          reject(
            new MediaConfigurationError(
              `${binary} is not installed or not on PATH; install FFmpeg to process opening media`,
            ),
          );
          return;
        }
        reject(error);
      });
      child.on("close", (exitCode) => {
        resolve({ exitCode: exitCode ?? 4, stdout, stderr: stderr.slice(-400) });
      });
    });
}

type FfprobeJson = {
  format?: {
    duration?: string | number;
    size?: string | number;
    format_name?: string;
    tags?: Record<string, unknown>;
  };
  streams?: Array<{
    codec_type?: string;
    duration?: string | number;
    width?: number;
    height?: number;
    tags?: Record<string, unknown>;
  }>;
};

type ParsedFfprobeMetadata = Omit<MediaProbe, "durationMs"> & {
  durationMs: number | null;
  knownMaxDurationMs: number | null;
};

function isWebmOrMatroskaFormat(formatName: string): boolean {
  const names = formatName.split(",").map((n) => n.trim().toLowerCase());
  const joined = formatName.toLowerCase();
  return names.includes("webm") || joined.includes("webm") || names.includes("matroska");
}

function parseDurationSeconds(raw: unknown): number | null {
  if (typeof raw === "number") {
    return Number.isFinite(raw) && raw >= 0 ? raw : null;
  }
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.toUpperCase() === "N/A") return null;
  const value = Number(trimmed);
  return Number.isFinite(value) && value >= 0 ? value : null;
}

function parseClockDurationSeconds(raw: string): number | null {
  const match = /^(\d+):([0-5]?\d):([0-5]?\d(?:\.\d+)?)$/.exec(raw.trim());
  if (!match) return null;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  const seconds = Number(match[3]);
  const total = hours * 3600 + minutes * 60 + seconds;
  return Number.isFinite(total) && total >= 0 ? total : null;
}

function tagDurationSeconds(tags?: Record<string, unknown>): number | null {
  if (!tags || typeof tags !== "object") return null;
  for (const [key, value] of Object.entries(tags)) {
    if (key.toLowerCase() !== "duration" || typeof value !== "string") continue;
    const numeric = parseDurationSeconds(value);
    if (numeric !== null && numeric > 0) return numeric;
    const clock = parseClockDurationSeconds(value);
    if (clock !== null && clock > 0) return clock;
  }
  return null;
}

/**
 * Parse decoded duration in milliseconds from ffmpeg `-progress pipe:1` stdout
 * (out_time_us / out_time) or stderr stats (`time=HH:MM:SS.xx`).
 */
export function parseFfmpegDurationMs(stdout: string, stderr = ""): number | null {
  let lastUs: number | null = null;
  let lastOutTimeSec: number | null = null;
  for (const rawLine of stdout.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (line.startsWith("out_time_us=")) {
      const val = line.slice("out_time_us=".length).trim();
      if (/^\d+$/.test(val)) {
        const us = Number(val);
        if (Number.isFinite(us) && us >= 0) lastUs = us;
      }
    } else if (line.startsWith("out_time=")) {
      const sec = parseClockDurationSeconds(line.slice("out_time=".length));
      if (sec !== null) lastOutTimeSec = sec;
    }
  }
  if (lastUs !== null) return Math.round(lastUs / 1000);
  if (lastOutTimeSec !== null) return Math.round(lastOutTimeSec * 1000);

  let lastStderrSec: number | null = null;
  const stderrRegex = /\btime=(\d+:[0-5]?\d:[0-5]?\d(?:\.\d+)?)/g;
  for (const match of stderr.matchAll(stderrRegex)) {
    const sec = parseClockDurationSeconds(match[1]!);
    if (sec !== null) lastStderrSec = sec;
  }
  return lastStderrSec !== null ? Math.round(lastStderrSec * 1000) : null;
}

function parseFfprobeMetadata(stdout: string): ParsedFfprobeMetadata {
  let parsed: FfprobeJson;
  try {
    parsed = JSON.parse(stdout) as FfprobeJson;
  } catch {
    throw new MediaValidationError("ffprobe returned invalid JSON");
  }
  const formatName = typeof parsed.format?.format_name === "string" ? parsed.format.format_name : "";
  if (!formatName) {
    throw new MediaValidationError("media container format is missing");
  }
  const sizeBytes = Number(parsed.format?.size ?? NaN);
  if (!Number.isFinite(sizeBytes) || sizeBytes < 0) {
    throw new MediaValidationError("media size is missing or invalid");
  }
  const streams = Array.isArray(parsed.streams) ? parsed.streams : [];
  const audio = streams.find((s) => s.codec_type === "audio");
  const video = streams.find((s) => s.codec_type === "video");
  const webmLike = isWebmOrMatroskaFormat(formatName);

  const formatDurationSec = parseDurationSeconds(parsed.format?.duration);
  let durationMs: number | null = null;
  let knownMaxDurationMs: number | null = null;
  if (!webmLike) {
    if (formatDurationSec !== null) {
      durationMs = Math.round(formatDurationSec * 1000);
      knownMaxDurationMs = durationMs;
    }
  } else {
    const formatTagSec = tagDurationSeconds(parsed.format?.tags);
    const relevantStreams = streams.filter((s) => s.codec_type === "audio" || s.codec_type === "video");
    let maxSec = formatDurationSec !== null && formatDurationSec > 0 ? formatDurationSec : 0;
    if (formatTagSec !== null && formatTagSec > maxSec) maxSec = formatTagSec;
    let allRelevantHaveDuration = relevantStreams.length > 0;
    for (const stream of relevantStreams) {
      const streamSec = parseDurationSeconds(stream.duration);
      const streamTagSec = tagDurationSeconds(stream.tags);
      const bestSec =
        streamSec !== null && streamSec > 0
          ? streamTagSec !== null && streamTagSec > streamSec
            ? streamTagSec
            : streamSec
          : streamTagSec;
      if (bestSec !== null && bestSec > 0) {
        if (bestSec > maxSec) maxSec = bestSec;
      } else {
        allRelevantHaveDuration = false;
      }
    }
    if (maxSec > 0) {
      knownMaxDurationMs = Math.round(maxSec * 1000);
      if (allRelevantHaveDuration) {
        durationMs = knownMaxDurationMs;
      }
    }
  }

  return {
    durationMs,
    knownMaxDurationMs,
    sizeBytes,
    formatName,
    hasAudio: Boolean(audio),
    hasVideo: Boolean(video),
    width: video && Number.isFinite(video.width) ? Number(video.width) : null,
    height: video && Number.isFinite(video.height) ? Number(video.height) : null,
  };
}

export function parseFfprobeOutput(stdout: string): MediaProbe {
  const meta = parseFfprobeMetadata(stdout);
  if (meta.durationMs === null) {
    throw new MediaValidationError("media duration is missing or invalid");
  }
  const { knownMaxDurationMs: _known, ...probe } = meta;
  return { ...probe, durationMs: meta.durationMs };
}

export function assertContainerMatchesMime(probe: MediaProbe, mime: string): void {
  const names = probe.formatName.split(",").map((n) => n.trim().toLowerCase());
  const joined = probe.formatName.toLowerCase();
  if (mime === "video/mp4") {
    if (!(names.includes("mp4") || joined.includes("mp4"))) {
      throw new MediaValidationError(`container ${probe.formatName} does not match video/mp4`);
    }
    if (!probe.hasVideo) {
      throw new MediaValidationError("video/mp4 requires a video track");
    }
    return;
  }
  if (mime === "video/webm") {
    if (!(names.includes("webm") || joined.includes("webm") || names.includes("matroska"))) {
      throw new MediaValidationError(`container ${probe.formatName} does not match video/webm`);
    }
    if (!probe.hasVideo) {
      throw new MediaValidationError("video/webm requires a video track");
    }
    return;
  }
  if (mime.startsWith("audio/")) {
    if (!probe.hasAudio) {
      throw new MediaValidationError("audio source requires an audio track");
    }
    // Allow common ffprobe labels for mpeg/mp4/wav/webm.
    if (mime === "audio/mpeg" && !(joined.includes("mp3") || joined.includes("mp2"))) {
      throw new MediaValidationError(`container ${probe.formatName} does not match audio/mpeg`);
    }
    if (mime === "audio/wav" && !joined.includes("wav")) {
      throw new MediaValidationError(`container ${probe.formatName} does not match audio/wav`);
    }
    if (mime === "audio/mp4" && !(joined.includes("mp4") || joined.includes("m4a"))) {
      throw new MediaValidationError(`container ${probe.formatName} does not match audio/mp4`);
    }
    if (mime === "audio/webm" && !(names.includes("webm") || joined.includes("webm") || names.includes("matroska"))) {
      throw new MediaValidationError(`container ${probe.formatName} does not match audio/webm`);
    }
    return;
  }
  throw new MediaValidationError(`unsupported media MIME: ${mime}`);
}

export function assertWithinLimits(
  probe: MediaProbe,
  limits: { maxBytes: number; maxDurationMs: number },
): void {
  if (probe.sizeBytes > limits.maxBytes) {
    throw new MediaValidationError(
      `media exceeds size limit: ${probe.sizeBytes} bytes > ${limits.maxBytes} bytes (512MiB for video)`,
    );
  }
  if (probe.durationMs > limits.maxDurationMs) {
    throw new MediaValidationError(
      `media exceeds duration limit: ${probe.durationMs} ms > ${limits.maxDurationMs} ms (120 minutes)`,
    );
  }
}

export function maxFramesForDuration(durationMs: number): number {
  const byRate = Math.max(0, Math.ceil((durationMs / 60_000) * MEDIA_MAX_FRAMES_PER_MINUTE));
  return Math.min(MEDIA_MAX_FRAMES_PER_FILE, byRate);
}


export type ExtractedKeyframe = {
  path: string;
  timestampMs: number;
};

/** I02-style object key for a stored video keyframe (timed image chunk). */
export function mediaFrameObjectKey(sourceId: string, version: number, timestampMs: number): string {
  if (!Number.isInteger(timestampMs) || timestampMs < 0) {
    throw new MediaValidationError("keyframe timestampMs must be a non-negative integer");
  }
  return `opening/sources/${sourceId}/v${version}/frames/${timestampMs}.png`;
}

/** Parse ffmpeg showinfo pts_time lines (stderr) into seconds. */
export function parseShowinfoTimestamps(stderr: string): number[] {
  const times: number[] = [];
  for (const line of stderr.split(/\r?\n/)) {
    if (!line.includes("pts_time:")) continue;
    const part = line.split("pts_time:")[1]?.split(/\s+/)[0];
    if (part == null) continue;
    const value = Number(part);
    if (Number.isFinite(value) && value >= 0) times.push(value);
  }
  return times;
}

export function createMediaProcess(deps: MediaProcessDeps = {}) {
  const run = deps.run ?? createNodeMediaRunner({ ffprobePath: deps.ffprobePath, ffmpegPath: deps.ffmpegPath });

  async function probeDurationWithFfmpeg(
    mediaPath: string,
    maxDurationMs: number,
    signal: AbortSignal,
  ): Promise<number> {
    const argv = buildDurationProbeArgv(mediaPath, maxDurationMs);
    const result = await run("ffmpeg", argv, signal);
    if (result.exitCode !== 0) {
      const detail = result.stderr ? `: ${result.stderr.slice(-200)}` : "";
      throw new MediaValidationError(`ffmpeg duration probe failed${detail}`);
    }
    const durationMs = parseFfmpegDurationMs(result.stdout, result.stderr);
    if (durationMs === null || durationMs <= 0) {
      throw new MediaValidationError("media duration is missing or invalid");
    }
    return durationMs;
  }

  async function probeMedia(
    mediaPath: string,
    signal: AbortSignal,
    options?: { maxDurationMs?: number },
  ): Promise<MediaProbe> {
    const argv = buildFfprobeArgv(mediaPath);
    const result = await run("ffprobe", argv, signal);
    if (result.exitCode !== 0) {
      const detail = result.stderr ? `: ${result.stderr.slice(-200)}` : "";
      throw new MediaValidationError(`ffprobe failed${detail}`);
    }
    const meta = parseFfprobeMetadata(result.stdout);
    const { knownMaxDurationMs, ...probeBase } = meta;
    if (meta.durationMs !== null) {
      return { ...probeBase, durationMs: meta.durationMs };
    }
    if (!isWebmOrMatroskaFormat(meta.formatName)) {
      throw new MediaValidationError("media duration is missing or invalid");
    }
    const maxDurationMs = options?.maxDurationMs ?? MEDIA_VIDEO_MAX_DURATION_MS;
    const decodedMs = await probeDurationWithFfmpeg(mediaPath, maxDurationMs, signal);
    const durationMs = Math.max(knownMaxDurationMs ?? 0, decodedMs);
    return { ...probeBase, durationMs };
  }

  async function validateLocalMedia(
    input: ExtractMediaInput,
    signal: AbortSignal,
  ): Promise<MediaProbe> {
    rejectNetworkOrRemotePath(input.path);
    let sizeBytes: number;
    try {
      const info = await stat(input.path);
      sizeBytes = info.size;
    } catch {
      throw new MediaValidationError("media file is missing or unreadable");
    }
    const maxBytes = input.maxBytes ?? (input.mime.startsWith("video/") ? MEDIA_VIDEO_MAX_BYTES : 200 * 1024 * 1024);
    if (sizeBytes > maxBytes) {
      throw new MediaValidationError(
        `media exceeds size limit: ${sizeBytes} bytes > ${maxBytes} bytes`,
      );
    }
    const maxDurationMs = input.maxDurationMs ?? MEDIA_VIDEO_MAX_DURATION_MS;
    const probe = await probeMedia(input.path, signal, { maxDurationMs });
    // Prefer on-disk size when ffprobe size is oddly zero/missing handling already done.
    const merged: MediaProbe = { ...probe, sizeBytes: Math.max(probe.sizeBytes, sizeBytes) };
    assertContainerMatchesMime(merged, input.mime);
    assertWithinLimits(merged, { maxBytes, maxDurationMs });
    return merged;
  }

  /**
   * Probe + validate only. Live transcription uses the Python adapter;
   * keyframes may be extracted here via extractKeyframes for I02 persistence.
   * Never loads the whole media file into Web/process memory as a single buffer.
   */
  async function extractMedia(input: ExtractMediaInput, signal: AbortSignal): Promise<MediaSegment[]> {
    const probe = await validateLocalMedia(input, signal);
    if (!probe.hasAudio) {
      // Silent video / board-only: no transcription claim; empty segments until frames land.
      return [];
    }
    // Placeholder segments are not invented here — the worker job invokes Python
    // transcription and then validateMediaSegments against probe.durationMs.
    if (input.sourceId != null && input.sourceVersion != null) {
      return validateMediaSegments([], probe.durationMs);
    }
    return [];
  }

  /**
   * Scene-change keyframes via ffmpeg argv. Caps at 2/min and 120/file.
   * Returns local PNG paths with original media timestamps when showinfo is present.
   * Does not upload — caller persists via I02 imageObjectKey layout.
   */
  async function extractKeyframes(
    input: { path: string; durationMs: number; outputDir: string; sceneThreshold?: number },
    signal: AbortSignal,
  ): Promise<{ frames: ExtractedKeyframe[]; visualCoverageLimited: boolean }> {
    rejectNetworkOrRemotePath(input.path);
    const cap = maxFramesForDuration(input.durationMs);
    if (cap < 1) return { frames: [], visualCoverageLimited: false };
    const { mkdir } = await import("node:fs/promises");
    await mkdir(input.outputDir, { recursive: true });
    const pattern = path.join(input.outputDir, "frame-%04d.png");
    const argv = buildKeyframeArgv(input.path, pattern, input.sceneThreshold ?? 0.4);
    // buildKeyframeArgv uses MEDIA_MAX_FRAMES_PER_FILE; override -frames:v to duration cap.
    const framesIdx = argv.indexOf("-frames:v");
    if (framesIdx >= 0 && argv[framesIdx + 1] != null) argv[framesIdx + 1] = String(cap);
    const result = await run("ffmpeg", argv, signal);
    if (result.exitCode !== 0) {
      const detail = result.stderr ? `: ${result.stderr.slice(-200)}` : "";
      throw new MediaValidationError(`ffmpeg keyframe extract failed${detail}`);
    }
    const { readdir } = await import("node:fs/promises");
    const names = (await readdir(input.outputDir))
      .filter((name) => /^frame-\d+\.png$/i.test(name))
      .sort();
    const times = parseShowinfoTimestamps(result.stderr);
    const frames: ExtractedKeyframe[] = names.map((name, index) => {
      const filePath = path.join(input.outputDir, name);
      const tsMs =
        index < times.length
          ? Math.round(times[index]! * 1000)
          : Math.round((index / Math.max(names.length, 1)) * input.durationMs);
      return { path: filePath, timestampMs: tsMs };
    });
    // Hitting -frames:v cap means further scenes may have been dropped.
    const visualCoverageLimited = frames.length >= cap && cap > 0;
    return { frames, visualCoverageLimited };
  }

  return {
    probeMedia,
    validateLocalMedia,
    extractMedia,
    extractKeyframes,
    run,
  };
}

export type MediaProcess = ReturnType<typeof createMediaProcess>;
