import type { SourceRecord } from "@aistudy/contracts";

export type UploadMime =
  | "application/pdf"
  | "application/vnd.openxmlformats-officedocument.presentationml.presentation"
  | "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
  | "image/jpeg"
  | "image/png"
  | "image/webp"
  | "audio/mpeg"
  | "audio/mp4"
  | "audio/wav"
  | "audio/webm"
  | "video/mp4"
  | "video/webm"
  | "text/markdown"
  | "text/plain"
  | "text/html"
  | "message/rfc822"
  | "application/vnd.ms-powerpoint";

const BY_EXTENSION: Record<string, UploadMime> = {
  pdf: "application/pdf",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  webp: "image/webp",
  md: "text/markdown",
  markdown: "text/markdown",
  tex: "text/markdown",
  latex: "text/markdown",
  ipynb: "text/markdown",
  txt: "text/plain",
  csv: "text/plain",
  tsv: "text/plain",
  py: "text/plain",
  c: "text/plain",
  cpp: "text/plain",
  h: "text/plain",
  hpp: "text/plain",
  java: "text/plain",
  sql: "text/plain",
  eml: "message/rfc822",
  html: "text/html",
  htm: "text/html",
  ppt: "application/vnd.ms-powerpoint",
  mp3: "audio/mpeg",
  m4a: "audio/mp4",
  wav: "audio/wav",
  mp4: "video/mp4",
  webm: "video/webm",
};

const SUPPORTED_UPLOAD_MIMES: ReadonlySet<UploadMime> = new Set([
  ...Object.values(BY_EXTENSION),
  "audio/webm",
]);

const TEX_MIMES = new Set([
  "application/x-tex",
  "text/x-tex",
  "application/x-latex",
  "text/x-latex",
  "text/plain",
  "text/markdown",
  "application/octet-stream",
]);
const IPYNB_MIMES = new Set([
  "application/json",
  "application/x-ipynb+json",
  "text/plain",
  "text/markdown",
  "application/octet-stream",
]);
const CODE_AND_TABLE_MIMES = new Set([
  "text/csv",
  "text/tab-separated-values",
  "text/x-python",
  "text/x-python-script",
  "application/x-python-code",
  "text/x-c",
  "text/x-csrc",
  "text/x-chdr",
  "text/x-c++",
  "text/x-c++src",
  "text/x-c++hdr",
  "text/x-java-source",
  "text/x-java",
  "application/sql",
  "text/x-sql",
  "application/octet-stream",
]);
const OCTET_STREAM_FALLBACK = new Set(["application/octet-stream"]);

const EXTENSION_MIME_ALIASES: Record<string, ReadonlySet<string>> = {
  tex: TEX_MIMES,
  latex: TEX_MIMES,
  ipynb: IPYNB_MIMES,
  csv: CODE_AND_TABLE_MIMES,
  tsv: CODE_AND_TABLE_MIMES,
  py: CODE_AND_TABLE_MIMES,
  c: CODE_AND_TABLE_MIMES,
  cpp: CODE_AND_TABLE_MIMES,
  h: CODE_AND_TABLE_MIMES,
  hpp: CODE_AND_TABLE_MIMES,
  java: CODE_AND_TABLE_MIMES,
  sql: CODE_AND_TABLE_MIMES,
  md: OCTET_STREAM_FALLBACK,
  markdown: OCTET_STREAM_FALLBACK,
  txt: OCTET_STREAM_FALLBACK,
};

const EXTENSION_MIMES: Record<string, readonly UploadMime[]> = {
  webm: ["video/webm", "audio/webm"],
};

/** Strip MIME parameters (e.g. `audio/webm;codecs=opus` -> `audio/webm`). */
export function normalizeUploadMime(value: string): string {
  return value.split(";", 1)[0]!.trim().toLowerCase();
}

export function resolveUploadMimesForExtension(extension: string): readonly UploadMime[] {
  const key = extension.trim().toLowerCase().replace(/^\./, "");
  const multiple = EXTENSION_MIMES[key];
  if (multiple) return multiple;
  const single = BY_EXTENSION[key];
  return single ? [single] : [];
}

/** Declared MIME (normalized without parameters), else extension. Unknown files are rejected, never renamed to PDF. */
export function resolveUploadMime(input: { name: string; type: string }): UploadMime | null {
  const rawDeclared = input.type.trim();
  const dot = input.name.lastIndexOf(".");
  const extension = dot >= 0 ? input.name.slice(dot + 1).toLowerCase() : "";
  if (rawDeclared) {
    const declared = normalizeUploadMime(rawDeclared);
    const aliases = EXTENSION_MIME_ALIASES[extension];
    if (aliases?.has(declared)) return BY_EXTENSION[extension] ?? null;
    return SUPPORTED_UPLOAD_MIMES.has(declared as UploadMime) ? (declared as UploadMime) : null;
  }
  return BY_EXTENSION[extension] ?? null;
}

/** Queued longer than this (by createdAt) gets slower-queue copy — never marks failed. */
export const AGED_QUEUED_MS = 3 * 60 * 1000;

function isAgedQueued(createdAt: string | undefined, nowMs: number): boolean {
  if (!createdAt) return false;
  const createdMs = Date.parse(createdAt);
  if (!Number.isFinite(createdMs)) return false;
  return nowMs - createdMs >= AGED_QUEUED_MS;
}

/** Uploaded + parse queued longer than AGED_QUEUED_MS — eligible for delete shortcut. */
export function isAgedQueuedParse(
  record: Pick<SourceRecord, "uploadState" | "parseState"> & { createdAt?: string },
  nowMs: number = Date.now(),
): boolean {
  return record.uploadState === "uploaded"
    && record.parseState === "queued"
    && isAgedQueued(record.createdAt, nowMs);
}

/** Inbox row delete shortcut: failed/rejected/pending/unsupported/aged-queued. */
export function canDeleteSourceShortcut(
  record: Pick<SourceRecord, "uploadState" | "parseState"> & { createdAt?: string },
  nowMs: number = Date.now(),
): boolean {
  if (record.uploadState === "rejected" || record.uploadState === "pending") return true;
  if (record.parseState === "failed" || record.parseState === "unsupported") return true;
  return isAgedQueuedParse(record, nowMs);
}

/**
 * Shared predicate for 「可以用于提问」 and tutoring materials admit.
 * Chunks presence is the source of truth when known; parseState ready is the
 * wire-level proxy (worker sets ready only after replaceChunks).
 */
export function sourceHasUsableChunksForQuestions(
  record: Pick<SourceRecord, "uploadState" | "parseState"> & {
    error?: SourceRecord["error"];
    /** Same chunks-exists check as opening-learning-facts admit/probe. */
    hasChunks?: boolean;
    processingPolicy?: SourceRecord["processingPolicy"];
  },
): boolean {
  if (record.uploadState !== "uploaded") return false;
  if (record.error?.code === "PRIVACY_EXCLUDED") return false;
  if (record.processingPolicy === "read_only") return false;
  if (record.hasChunks === false) return false;
  if (record.hasChunks === true) return true;
  return record.parseState === "ready";
}

export type SourceStatusLabelRecord = Pick<SourceRecord, "uploadState" | "parseState"> & {
  error?: SourceRecord["error"];
  createdAt?: string;
  hasChunks?: boolean;
  processingPolicy?: SourceRecord["processingPolicy"];
};

export function sourceStatusLabel(
  record: SourceStatusLabelRecord,
  nowMs: number = Date.now(),
): string {
  if (record.uploadState !== "uploaded") return "上传未完成";
  if (record.error?.code === "PRIVACY_EXCLUDED") return "已从学习上下文中排除";
  if (record.processingPolicy === "read_only") return "仅阅读（未开启 AI 解析）";
  if (sourceHasUsableChunksForQuestions(record)) return "可以用于提问";
  if (record.parseState === "failed") {
    const message = record.error?.message?.trim();
    return message || "原件已保存，解析失败";
  }
  if (record.parseState === "unsupported") return "原件已保存，暂不能提取文字";
  // Only queued/running represent active work; a released claim is not a queue.
  // Never invent a UI timeout that marks failed.
  if (record.parseState === "not_started") return "原件已保存，解析尚未开始";
  if (record.parseState === "running") return "原件已保存，正在解析";
  if (record.parseState === "queued") {
    if (isAgedQueued(record.createdAt, nowMs)) return "原件已保存，解析排队中，可能较慢";
    return "原件已保存，解析排队中";
  }
  return "原件已保存，正在解析";
}

export function isHeicUpload(input: { name: string; type: string }): boolean {
  const declared = input.type.trim().toLowerCase();
  if (declared === "image/heic" || declared === "image/heif") return true;
  const extension = input.name.toLowerCase().split(".").pop() ?? "";
  return extension === "heic" || extension === "heif";
}

/** Rejected upload tip. HEIC/HEIF stay unsupported; ask for JPG instead of decoding. */
export function unsupportedUploadMessage(input: { name: string; type: string }): string {
  if (isHeicUpload(input)) return "请导出为 JPG 后上传";
  return "不支持这个格式，未改名也未创建材料。";
}
