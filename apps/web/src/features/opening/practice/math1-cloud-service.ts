import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { math1PersistedStateSchema } from "./math1-exam-types";
import { OpeningS3, OpeningStorageError } from "@aistudy/database";
import type { Sql } from "postgres";
import { getAuthRuntime } from "../../../server/runtime";
import { requirePrincipal } from "../../auth/service";
import { mergeMath1SprintStates, restorePracticeHistory, type Math1SprintPersistedState } from "./math1-exam-store";

const SYNC_CODE_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{5,47}$/;
const MAX_STATE_BYTES = 64 * 1024;
const S3_PREFIX = "opening/math1-sprint-sync/";

export { math1PersistedStateSchema };

export type Math1SyncIdentity =
  | { mode: "account"; scopeHash: string; userId: string }
  | { mode: "sync_code"; scopeHash: string }
  | { mode: "none" };

export type Math1CloudEnvelope = {
  state: Math1SprintPersistedState;
  updatedAt: number;
};

export function normalizeSyncCode(raw?: string | null): string | null {
  if (!raw || typeof raw !== "string") return null;
  const trimmed = raw.trim();
  return SYNC_CODE_RE.test(trimmed) ? trimmed : null;
}

function hashScopeKey(rawKey: string): string {
  const secret = process.env.AUTH_SECRET?.trim() || "aistudy-math1-sync-local-dev";
  return crypto.createHmac("sha256", secret).update(rawKey).digest("hex").slice(0, 40);
}

export async function tryResolveAuthenticatedUserId(request?: Request): Promise<string | null> {
  const ctx = await tryResolveMath1TutorContext(request);
  return ctx.userId;
}

export async function tryResolveMath1TutorContext(
  request?: Request,
): Promise<{ userId: string | null; sql: Sql | null; scope: { workspaceId: string; ownerUserId: string } | null }> {
  if (!request) return { userId: null, sql: null, scope: null };
  const cookieHeader = request.headers.get("cookie");
  if (!cookieHeader) return { userId: null, sql: null, scope: null };
  if (!process.env.DATABASE_URL?.trim() || !process.env.AUTH_SECRET?.trim()) {
    return { userId: null, sql: null, scope: null };
  }
  try {
    const runtime = getAuthRuntime();
    const principal = await requirePrincipal(runtime, request);
    if (!principal.userId) return { userId: null, sql: null, scope: null };
    return {
      userId: principal.userId,
      sql: runtime.sql,
      scope: principal.workspaceId
        ? { workspaceId: principal.workspaceId, ownerUserId: principal.userId }
        : null,
    };
  } catch {
    return { userId: null, sql: null, scope: null };
  }
}

export async function resolveMath1SyncIdentity(
  request: Request | undefined,
  explicitSyncCode?: string | null,
): Promise<Math1SyncIdentity> {
  const normalizedCode = normalizeSyncCode(explicitSyncCode);
  if (normalizedCode) {
    return {
      mode: "sync_code",
      scopeHash: hashScopeKey(`sync_code:${normalizedCode.toLowerCase()}`),
    };
  }
  const userId = await tryResolveAuthenticatedUserId(request);
  if (userId) {
    return {
      mode: "account",
      userId,
      scopeHash: hashScopeKey(`account:${userId}`),
    };
  }
  return { mode: "none" };
}

let cachedS3: OpeningS3 | null | undefined;

function getOptionalS3(): OpeningS3 | null {
  if (process.env.NODE_ENV === "test") return null;
  if (cachedS3 !== undefined) return cachedS3;
  const endpoint = process.env.S3_ENDPOINT?.trim();
  const bucket = process.env.S3_BUCKET?.trim();
  const accessKeyId = process.env.S3_ACCESS_KEY_ID?.trim();
  const secretAccessKey = process.env.S3_SECRET_ACCESS_KEY?.trim();
  if (!endpoint || !bucket || !accessKeyId || !secretAccessKey) {
    cachedS3 = null;
    return null;
  }
  const region = process.env.S3_REGION?.trim() || "us-east-1";
  const forcePathStyle =
    !["0", "false", "no"].includes((process.env.S3_FORCE_PATH_STYLE ?? "true").trim().toLowerCase());
  cachedS3 = new OpeningS3({
    endpoint,
    region,
    bucket,
    accessKeyId,
    secretAccessKey,
    forcePathStyle,
  });
  return cachedS3;
}

function resolveDiskSyncDir(): string {
  const configured = process.env.AISTUDY_MATH1_SYNC_DIR?.trim();
  if (configured) return path.resolve(configured);
  if (process.platform !== "win32" && fs.existsSync("/opt/aistudy")) {
    return "/opt/aistudy/.runtime/math1-sprint-sync";
  }
  return path.resolve(process.cwd(), ".runtime", "math1-sprint-sync");
}

function diskPathForScope(scopeHash: string): string {
  return path.join(resolveDiskSyncDir(), `${scopeHash}.json`);
}

async function readStreamToUtf8(stream: ReadableStream<Uint8Array>, maxBytes: number): Promise<string> {
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      total += value.byteLength;
      if (total > maxBytes) throw new Error("Sync payload exceeds limit");
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  return Buffer.concat(chunks).toString("utf8");
}

function parseStoredEnvelope(rawText: string): Math1CloudEnvelope | null {
  try {
    const parsed = JSON.parse(rawText) as { state?: unknown; updatedAt?: unknown };
    const stateCheck = math1PersistedStateSchema.safeParse(parsed.state);
    if (!stateCheck.success) return null;
    const updatedAt =
      typeof parsed.updatedAt === "number" && Number.isFinite(parsed.updatedAt)
        ? parsed.updatedAt
        : (stateCheck.data.updatedAt ?? Date.now());
    return {
      state: restorePracticeHistory({ ...stateCheck.data, updatedAt }),
      updatedAt,
    };
  } catch {
    return null;
  }
}

export async function loadMath1CloudState(
  scopeHash: string,
): Promise<{ envelope: Math1CloudEnvelope | null; backend: "s3" | "disk" }> {
  const s3 = getOptionalS3();
  if (s3) {
    try {
      const { body } = await s3.getObjectStream(`${S3_PREFIX}${scopeHash}.json`);
      const text = await readStreamToUtf8(body, MAX_STATE_BYTES);
      return { envelope: parseStoredEnvelope(text), backend: "s3" };
    } catch (error) {
      if (error instanceof OpeningStorageError && error.code === "NOT_FOUND") {
        return { envelope: null, backend: "s3" };
      }
      // Fall through to disk mirror on transient S3 issues
    }
  }

  const filePath = diskPathForScope(scopeHash);
  try {
    if (!fs.existsSync(filePath)) return { envelope: null, backend: "disk" };
    const stat = fs.statSync(filePath);
    if (stat.size > MAX_STATE_BYTES) return { envelope: null, backend: "disk" };
    const raw = fs.readFileSync(filePath, "utf8");
    return { envelope: parseStoredEnvelope(raw), backend: "disk" };
  } catch {
    return { envelope: null, backend: "disk" };
  }
}

const pendingSaves = new Map<string, Promise<unknown>>();

export async function saveMath1CloudState(scopeHash: string, state: Math1SprintPersistedState) {
  // Serialize overlapping saves for the same account/code on this worker.
  const previous = pendingSaves.get(scopeHash);
  const save = async () => {
    const { envelope } = await loadMath1CloudState(scopeHash);
    const current = { ...state, updatedAt: Date.now() };
    const merged = envelope ? mergeMath1SprintStates(envelope.state, current) : current;
    return writeMath1CloudState(scopeHash, merged);
  };
  const operation = previous ? previous.then(save, save) : save();
  pendingSaves.set(scopeHash, operation);
  try {
    return await operation;
  } finally {
    if (pendingSaves.get(scopeHash) === operation) pendingSaves.delete(scopeHash);
  }
}

async function writeMath1CloudState(
  scopeHash: string,
  state: Math1SprintPersistedState,
): Promise<{ updatedAt: number; backend: "s3" | "disk" }> {
  const updatedAt = Date.now();
  const normalized = restorePracticeHistory({
    ...state,
    attemptEvents: state.attemptEvents.slice(-40),
    updatedAt,
  });
  const payload = JSON.stringify({ state: normalized, updatedAt });
  const bytes = Buffer.from(payload, "utf8");
  if (bytes.byteLength > MAX_STATE_BYTES) {
    throw new Error("Sync state exceeds 64 KiB limit.");
  }

  const s3 = getOptionalS3();
  if (s3) {
    try {
      await s3.putObject(`${S3_PREFIX}${scopeHash}.json`, new Uint8Array(bytes), {
        mime: "application/json",
      });
      return { updatedAt, backend: "s3" };
    } catch {
      // Fall through to durable local disk if S3 is momentarily unavailable
    }
  }

  const filePath = diskPathForScope(scopeHash);
  const dir = path.dirname(filePath);
  fs.mkdirSync(dir, { recursive: true });
  const tmpPath = `${filePath}.${crypto.randomBytes(6).toString("hex")}.tmp`;
  fs.writeFileSync(tmpPath, bytes);
  fs.renameSync(tmpPath, filePath);
  return { updatedAt, backend: "disk" };
}

// --- Public AI Tutor Sliding-Window Rate Limiter ---

type RateBucket = {
  shortWindow: number[];
  dayWindow: number[];
};

const TEN_MINUTES_MS = 10 * 60 * 1000;
const ONE_HOUR_MS = 60 * 60 * 1000;
const ONE_DAY_MS = 24 * 60 * 60 * 1000;

const ANON_LIMIT_10M = 3;
const ANON_LIMIT_DAY = 3;
const ANON_IP_CEILING_10M = 9;
const ANON_IP_CEILING_DAY = 15;
const ANON_GLOBAL_LIMIT_1H = 120;
const AUTH_LIMIT_10M = 40;
const AUTH_LIMIT_DAY = 200;

function resolveAnonDailyLimit(): number {
  const configured = Number(process.env.OPENING_ANON_TUTOR_DAILY_LIMIT);
  return Number.isInteger(configured) && configured >= 1 && configured <= 100 ? configured : ANON_LIMIT_DAY;
}

function extractAnonVisitorToken(request?: Request): string {
  const ip = extractClientIp(request);
  if (!request) return ip;
  const cookie = request.headers.get("cookie") ?? "";
  const cookieToken = /(?:^|;\s*)aistudy_wb_learner=([A-Za-z0-9_-]{4,64})/.exec(cookie)?.[1];
  return cookieToken ? `${ip}:${cookieToken}` : ip;
}

const rateBuckets = new Map<string, RateBucket>();
let globalAnonTimestamps: number[] = [];

function prune(list: number[], cutoff: number): number[] {
  let firstKeep = 0;
  while (firstKeep < list.length && list[firstKeep]! < cutoff) firstKeep += 1;
  return firstKeep === 0 ? list : list.slice(firstKeep);
}

function extractClientIp(request?: Request): string {
  if (!request) return "local";
  const trustedHeader = process.env.AUTH_TRUSTED_IP_HEADER?.trim().toLowerCase();
  if (trustedHeader) {
    const val = request.headers.get(trustedHeader)?.split(",")[0]?.trim();
    if (val) return val.slice(0, 64);
  }
  const realIp = request.headers.get("x-real-ip")?.trim();
  if (realIp) return realIp.slice(0, 64);
  const forwarded = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  if (forwarded) return forwarded.slice(0, 64);
  return "anonymous";
}

export type Math1AiRateDecision = {
  allowed: boolean;
  remainingShort: number;
  retryAfterSeconds?: number;
  reason?: string;
};

export function checkMath1AiRateLimit(
  request: Request | undefined,
  authenticatedUserId: string | null,
  nowMs = Date.now(),
): Math1AiRateDecision {
  const isAuth = Boolean(authenticatedUserId);
  const key = isAuth ? `u:${authenticatedUserId}` : `anon:${extractAnonVisitorToken(request)}`;

  // Bound memory for public scanners
  if (rateBuckets.size > 2000) {
    for (const [k, b] of rateBuckets) {
      b.dayWindow = prune(b.dayWindow, nowMs - ONE_DAY_MS);
      if (b.dayWindow.length === 0) rateBuckets.delete(k);
    }
  }

  if (!isAuth) {
    globalAnonTimestamps = prune(globalAnonTimestamps, nowMs - ONE_HOUR_MS);
    if (globalAnonTimestamps.length >= ANON_GLOBAL_LIMIT_1H) {
      const oldest = globalAnonTimestamps[0] ?? nowMs;
      return {
        allowed: false,
        remainingShort: 0,
        retryAfterSeconds: Math.max(30, Math.ceil((oldest + ONE_HOUR_MS - nowMs) / 1000)),
        reason: "公网免登录 AI 通道当前繁忙，已自动切回离线精讲点拨；登录账号可独享更高额度。",
      };
    }

    // Hard per-IP ceiling blocks single-IP attackers rotating forged unsigned cookies
    const rawIpKey = `anon_ip:${extractClientIp(request)}`;
    const ipBucket = rateBuckets.get(rawIpKey) ?? { shortWindow: [], dayWindow: [] };
    ipBucket.shortWindow = prune(ipBucket.shortWindow, nowMs - TEN_MINUTES_MS);
    ipBucket.dayWindow = prune(ipBucket.dayWindow, nowMs - ONE_DAY_MS);
    if (ipBucket.shortWindow.length >= ANON_IP_CEILING_10M || ipBucket.dayWindow.length >= ANON_IP_CEILING_DAY) {
      rateBuckets.set(rawIpKey, ipBucket);
      return {
        allowed: false,
        remainingShort: 0,
        retryAfterSeconds: 60,
        reason: "当前网络免登录 AI 追问频次已达上限，已自动切换为离线精讲点拨；登录账号可独享更高额度。",
      };
    }
  }

  const bucket = rateBuckets.get(key) ?? { shortWindow: [], dayWindow: [] };
  bucket.shortWindow = prune(bucket.shortWindow, nowMs - TEN_MINUTES_MS);
  bucket.dayWindow = prune(bucket.dayWindow, nowMs - ONE_DAY_MS);

  const anonLimitDay = resolveAnonDailyLimit();
  const maxShort = isAuth ? AUTH_LIMIT_10M : Math.min(ANON_LIMIT_10M, anonLimitDay);
  const maxDay = isAuth ? AUTH_LIMIT_DAY : anonLimitDay;

  if (bucket.shortWindow.length >= maxShort) {
    const oldest = bucket.shortWindow[0] ?? nowMs;
    rateBuckets.set(key, bucket);
    return {
      allowed: false,
      remainingShort: 0,
      retryAfterSeconds: Math.max(15, Math.ceil((oldest + TEN_MINUTES_MS - nowMs) / 1000)),
      reason: isAuth
        ? "10 分钟内 AI 追问频次已达上限，已自动提供离线精讲点拨，稍后可继续实时提问。"
        : "免登录 10 分钟内 AI 追问频次已达上限，已自动提供离线精讲点拨；登录账号可解锁更高额度。",
    };
  }

  if (bucket.dayWindow.length >= maxDay) {
    const oldest = bucket.dayWindow[0] ?? nowMs;
    rateBuckets.set(key, bucket);
    return {
      allowed: false,
      remainingShort: 0,
      retryAfterSeconds: Math.max(60, Math.ceil((oldest + ONE_DAY_MS - nowMs) / 1000)),
      reason: isAuth
        ? "今日 AI 追问额度已达上限，已自动切换为离线精讲点拨（符号验算不受任何限制）。"
        : "免登录今日 AI 追问额度已达上限，已自动切换为离线精讲点拨；登录账号可继续使用实时 AI。",
    };
  }

  bucket.shortWindow.push(nowMs);
  bucket.dayWindow.push(nowMs);
  rateBuckets.set(key, bucket);
  if (!isAuth) {
    globalAnonTimestamps.push(nowMs);
    const rawIpKey = `anon_ip:${extractClientIp(request)}`;
    const ipBucket = rateBuckets.get(rawIpKey) ?? { shortWindow: [], dayWindow: [] };
    ipBucket.shortWindow.push(nowMs);
    ipBucket.dayWindow.push(nowMs);
    rateBuckets.set(rawIpKey, ipBucket);
  }

  return {
    allowed: true,
    remainingShort: Math.max(0, maxShort - bucket.shortWindow.length),
  };
}

export function resetMath1AiRateLimiterForTests(): void {
  rateBuckets.clear();
  globalAnonTimestamps = [];
}
