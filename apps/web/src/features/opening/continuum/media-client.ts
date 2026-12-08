import { z } from "zod";
import { createSessionFetch } from "../../auth/session-expiry";
import { OpeningApiError } from "../client/api";
import type { FetchLike } from "./client";
import {
  continuumSourceMediaStatePatchSchema,
  continuumSourceMediaStateSchema,
  dualInkAdoptPatchSchema,
  dualInkBlockRecordSchema,
  dualInkDocumentSchema,
  dualInkMergeInputSchema,
  type ContinuumSourceMediaState,
  type ContinuumSourceMediaStatePatch,
  type DualInkAdoptPatch,
  type DualInkDocumentSummary,
  type DualInkMergeInput,
  type DualInkStamp,
  type MediaSkipCutsPropertyV1,
} from "./media-types";

export const SEEK_EPSILON_SEC = 0.08;
export const COOLDOWN_MS = 350;
export const MAX_CHAIN_JUMPS = 3;

export const LIVE_RECORDER_DB_NAME = "aistudy_live_recorder_v1";
export const LIVE_RECORDER_DB_VERSION = 1;
export const LIVE_RECORDER_TIMESLICE_MS = 3000;
export const LIVE_RECORDER_MIN_QUOTA_BYTES = 50 * 1024 * 1024;

const dualInkAdoptResponseSchema = z
  .object({
    documentId: z.string().uuid(),
    block: dualInkBlockRecordSchema,
  })
  .strict();

export type DualInkAdoptResponse = z.infer<typeof dualInkAdoptResponseSchema>;

function readMediaApiError(body: unknown, status: number): OpeningApiError {
  if (body && typeof body === "object" && "error" in body) {
    const err = (body as { error?: { message?: unknown; code?: unknown; reason?: unknown } }).error;
    if (err && typeof err.message === "string") {
      return new OpeningApiError(
        status,
        err.message,
        typeof err.code === "string" ? err.code : null,
        typeof err.reason === "string" ? err.reason : null,
      );
    }
  }
  return new OpeningApiError(status, `媒体操作未能完成（状态码 ${status}）`);
}

async function requestMediaJson(
  path: string,
  init: RequestInit | undefined,
  transport: FetchLike = fetch,
): Promise<unknown> {
  const fetchImpl = createSessionFetch(transport);
  const res = await fetchImpl(path, {
    ...init,
    headers: {
      ...(init?.body !== undefined ? { "content-type": "application/json" } : {}),
      ...(init?.headers ?? {}),
    },
  });
  const text = await res.text();
  let body: unknown = null;
  if (text) {
    try {
      body = JSON.parse(text);
    } catch {
      body = null;
    }
  }
  if (!res.ok) {
    throw readMediaApiError(body, res.status);
  }
  return body;
}

export async function fetchSourceMediaState(
  sourceId: string,
  fetcher: FetchLike = fetch,
  signal?: AbortSignal,
): Promise<ContinuumSourceMediaState> {
  const body = await requestMediaJson(
    `/api/opening/continuum/source/${encodeURIComponent(sourceId)}/media-state`,
    { method: "GET", cache: "no-store", signal },
    fetcher,
  );
  return continuumSourceMediaStateSchema.parse(body);
}

export async function patchSourceMediaState(
  sourceId: string,
  patch: ContinuumSourceMediaStatePatch,
  fetcher: FetchLike = fetch,
): Promise<ContinuumSourceMediaState> {
  const validated = continuumSourceMediaStatePatchSchema.parse(patch);
  const body = await requestMediaJson(
    `/api/opening/continuum/source/${encodeURIComponent(sourceId)}/media-state`,
    {
      method: "PATCH",
      body: JSON.stringify(validated),
    },
    fetcher,
  );
  return continuumSourceMediaStateSchema.parse(body);
}

export async function mergeDualInkRecording(
  sourceId: string,
  payload: DualInkMergeInput,
  fetcher: FetchLike = fetch,
): Promise<DualInkDocumentSummary> {
  const validated = dualInkMergeInputSchema.parse(payload);
  const body = await requestMediaJson(
    `/api/opening/continuum/source/${encodeURIComponent(sourceId)}/dual-ink`,
    {
      method: "POST",
      body: JSON.stringify(validated),
    },
    fetcher,
  );
  return dualInkDocumentSchema.parse(body);
}

export async function adoptDualInkBlock(
  sourceId: string,
  payload: DualInkAdoptPatch,
  fetcher: FetchLike = fetch,
): Promise<DualInkAdoptResponse> {
  const validated = dualInkAdoptPatchSchema.parse(payload);
  const body = await requestMediaJson(
    `/api/opening/continuum/source/${encodeURIComponent(sourceId)}/dual-ink`,
    {
      method: "PATCH",
      body: JSON.stringify(validated),
    },
    fetcher,
  );
  return dualInkAdoptResponseSchema.parse(body);
}

export type SkipCutMediaElement = Pick<
  HTMLMediaElement,
  "currentTime" | "duration" | "paused" | "seeking"
>;

export type SkipCutGuardOptions = {
  now?: () => number;
};

export type SkipCutGuardState = {
  isAutoSeeking: boolean;
  chainCount: number;
  lastManualSeekTargetSec: number | null;
  circuitOpen: boolean;
};

export type SkipCutGuard = {
  onUserManualSeek: (targetSec: number) => void;
  onSeeked: () => void;
  onTimeUpdate: (video: SkipCutMediaElement, cuts: MediaSkipCutsPropertyV1 | null) => boolean;
  getState: () => SkipCutGuardState;
  reset: () => void;
};

/**
 * Anti-loop guard for `<video>` / `<audio>` `timeupdate` Skip-Cut jumps.
 * Prevents keyframe snap-back loops, respects deliberate user seeks inside cut intervals,
 * and trips a circuit breaker after `MAX_CHAIN_JUMPS` consecutive auto-jumps.
 */
export function createSkipCutGuard(options: SkipCutGuardOptions = {}): SkipCutGuard {
  const now =
    options.now ??
    (() => (typeof performance !== "undefined" ? performance.now() : Date.now()));

  let isAutoSeeking = false;
  let lastJumpWallMs: number | null = null;
  let lastManualSeekTargetSec: number | null = null;
  let chainCount = 0;

  return {
    onUserManualSeek(targetSec: number) {
      if (Number.isFinite(targetSec) && targetSec >= 0) {
        lastManualSeekTargetSec = targetSec;
        chainCount = 0;
      }
    },
    onSeeked() {
      isAutoSeeking = false;
    },
    onTimeUpdate(video: SkipCutMediaElement, cuts: MediaSkipCutsPropertyV1 | null): boolean {
      if (!cuts?.enabled || !cuts.ranges.length || video.paused || video.seeking || isAutoSeeking) {
        return false;
      }
      const nowWall = now();
      if (lastJumpWallMs !== null && nowWall - lastJumpWallMs < COOLDOWN_MS) {
        return false;
      }

      const curMs = video.currentTime * 1000;
      const hit = cuts.ranges.find((r) => curMs >= r.startMs && curMs < r.endMs - 120);
      if (!hit) {
        chainCount = 0;
        if (lastManualSeekTargetSec !== null) {
          lastManualSeekTargetSec = null;
        }
        return false;
      }

      // Do not hijack when the learner deliberately scrubbed inside this exact cut interval.
      if (
        lastManualSeekTargetSec !== null &&
        lastManualSeekTargetSec * 1000 >= hit.startMs &&
        lastManualSeekTargetSec * 1000 < hit.endMs
      ) {
        return false;
      }

      if (chainCount >= MAX_CHAIN_JUMPS) {
        return false;
      }

      const maxTargetSec =
        Number.isFinite(video.duration) && video.duration > 0 ? video.duration - 0.05 : Infinity;
      const targetSec = Math.min(maxTargetSec, hit.endMs / 1000 + SEEK_EPSILON_SEC);
      if (targetSec <= video.currentTime) {
        return false;
      }

      isAutoSeeking = true;
      lastJumpWallMs = nowWall;
      chainCount += 1;
      video.currentTime = targetSec;
      return true;
    },
    getState(): SkipCutGuardState {
      return {
        isAutoSeeking,
        chainCount,
        lastManualSeekTargetSec,
        circuitOpen: chainCount >= MAX_CHAIN_JUMPS,
      };
    },
    reset() {
      isAutoSeeking = false;
      lastJumpWallMs = null;
      lastManualSeekTargetSec = null;
      chainCount = 0;
    },
  };
}

export type RecorderSessionStatus = "recording" | "sealing" | "uploading" | "merged";

export type RecorderSessionRecord = {
  recordingId: string;
  courseId: string | null;
  sourceId: string | null;
  mimeType: string;
  startedAtEpochMs: number;
  status: RecorderSessionStatus;
  lastSeq: number;
  totalBytes: number;
};

export type RecorderAudioChunkRecord = {
  recordingId: string;
  seq: number;
  offsetStartMs: number;
  offsetEndMs: number;
  blob: Blob;
  byteLength: number;
};

export type RecorderInkStampRecord = DualInkStamp & {
  recordingId: string;
};

export type LiveRecorderStorageMode = "indexeddb" | "memory";

export type LiveRecorderChunkStore = {
  getStorageMode: () => Promise<LiveRecorderStorageMode>;
  upsertSession: (session: RecorderSessionRecord) => Promise<void>;
  getSession: (recordingId: string) => Promise<RecorderSessionRecord | null>;
  appendAudioChunk: (chunk: RecorderAudioChunkRecord) => Promise<void>;
  listAudioChunks: (recordingId: string) => Promise<RecorderAudioChunkRecord[]>;
  saveInkStamp: (stamp: RecorderInkStampRecord) => Promise<void>;
  listInkStamps: (recordingId: string) => Promise<RecorderInkStampRecord[]>;
  assembleAudioBlob: (recordingId: string, mimeType?: string) => Promise<Blob | null>;
  clearRecording: (recordingId: string) => Promise<void>;
};

function requestToPromise<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error("IndexedDB request error"));
  });
}

function transactionDone(tx: IDBTransaction): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error("IndexedDB transaction error"));
    tx.onabort = () => reject(tx.error ?? new Error("IndexedDB transaction aborted"));
  });
}

function openRecorderDatabase(dbName: string): Promise<IDBDatabase | null> {
  if (typeof indexedDB === "undefined") {
    return Promise.resolve(null);
  }
  return new Promise<IDBDatabase | null>((resolve) => {
    try {
      const request = indexedDB.open(dbName, LIVE_RECORDER_DB_VERSION);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains("sessions")) {
          db.createObjectStore("sessions", { keyPath: "recordingId" });
        }
        if (!db.objectStoreNames.contains("audio_chunks")) {
          db.createObjectStore("audio_chunks", { keyPath: ["recordingId", "seq"] });
        }
        if (!db.objectStoreNames.contains("ink_stamps")) {
          db.createObjectStore("ink_stamps", { keyPath: ["recordingId", "stampId"] });
        }
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => resolve(null);
      request.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

/**
 * Crash-safe 3s audio chunk & ink stamp store backed by IndexedDB (`aistudy_live_recorder_v1`),
 * automatically degrading to an in-memory buffer when IndexedDB is unavailable (private mode or jsdom).
 */
export function createLiveRecorderChunkStore(options?: {
  dbName?: string;
  preferMemory?: boolean;
}): LiveRecorderChunkStore {
  const dbName = options?.dbName ?? LIVE_RECORDER_DB_NAME;
  const preferMemory = options?.preferMemory ?? false;

  const memSessions = new Map<string, RecorderSessionRecord>();
  const memChunks = new Map<string, RecorderAudioChunkRecord[]>();
  const memStamps = new Map<string, RecorderInkStampRecord[]>();

  let dbPromise: Promise<IDBDatabase | null> | null = null;

  function resolveDb(): Promise<IDBDatabase | null> {
    if (preferMemory) return Promise.resolve(null);
    if (!dbPromise) {
      dbPromise = openRecorderDatabase(dbName);
    }
    return dbPromise;
  }

  return {
    async getStorageMode(): Promise<LiveRecorderStorageMode> {
      const db = await resolveDb();
      return db ? "indexeddb" : "memory";
    },

    async upsertSession(session: RecorderSessionRecord): Promise<void> {
      const db = await resolveDb();
      if (!db) {
        memSessions.set(session.recordingId, { ...session });
        return;
      }
      const tx = db.transaction(["sessions"], "readwrite");
      tx.objectStore("sessions").put(session);
      await transactionDone(tx);
    },

    async getSession(recordingId: string): Promise<RecorderSessionRecord | null> {
      const db = await resolveDb();
      if (!db) {
        return memSessions.get(recordingId) ?? null;
      }
      const tx = db.transaction(["sessions"], "readonly");
      const result = await requestToPromise(
        tx.objectStore("sessions").get(recordingId) as IDBRequest<RecorderSessionRecord | undefined>,
      );
      return result ?? null;
    },

    async appendAudioChunk(chunk: RecorderAudioChunkRecord): Promise<void> {
      const db = await resolveDb();
      if (!db) {
        const list = memChunks.get(chunk.recordingId) ?? [];
        const next = list.filter((item) => item.seq !== chunk.seq);
        next.push(chunk);
        next.sort((a, b) => a.seq - b.seq);
        memChunks.set(chunk.recordingId, next);
        const existingSession = memSessions.get(chunk.recordingId);
        if (existingSession) {
          existingSession.lastSeq = Math.max(existingSession.lastSeq, chunk.seq);
          existingSession.totalBytes += chunk.byteLength;
        }
        return;
      }
      const tx = db.transaction(["audio_chunks", "sessions"], "readwrite");
      tx.objectStore("audio_chunks").put(chunk);
      const sessionStore = tx.objectStore("sessions");
      const existing = await requestToPromise(
        sessionStore.get(chunk.recordingId) as IDBRequest<RecorderSessionRecord | undefined>,
      );
      if (existing) {
        sessionStore.put({
          ...existing,
          lastSeq: Math.max(existing.lastSeq, chunk.seq),
          totalBytes: existing.totalBytes + chunk.byteLength,
        });
      }
      await transactionDone(tx);
    },

    async listAudioChunks(recordingId: string): Promise<RecorderAudioChunkRecord[]> {
      const db = await resolveDb();
      if (!db) {
        return [...(memChunks.get(recordingId) ?? [])].sort((a, b) => a.seq - b.seq);
      }
      const tx = db.transaction(["audio_chunks"], "readonly");
      const range = IDBKeyRange.bound([recordingId, 0], [recordingId, Number.MAX_SAFE_INTEGER]);
      const rows = await requestToPromise(
        tx.objectStore("audio_chunks").getAll(range) as IDBRequest<RecorderAudioChunkRecord[]>,
      );
      return rows.sort((a, b) => a.seq - b.seq);
    },

    async saveInkStamp(stamp: RecorderInkStampRecord): Promise<void> {
      const db = await resolveDb();
      if (!db) {
        const list = memStamps.get(stamp.recordingId) ?? [];
        const next = list.filter((item) => item.stampId !== stamp.stampId);
        next.push(stamp);
        next.sort((a, b) => a.anchorMs - b.anchorMs);
        memStamps.set(stamp.recordingId, next);
        return;
      }
      const tx = db.transaction(["ink_stamps"], "readwrite");
      tx.objectStore("ink_stamps").put(stamp);
      await transactionDone(tx);
    },

    async listInkStamps(recordingId: string): Promise<RecorderInkStampRecord[]> {
      const db = await resolveDb();
      if (!db) {
        return [...(memStamps.get(recordingId) ?? [])].sort((a, b) => a.anchorMs - b.anchorMs);
      }
      const tx = db.transaction(["ink_stamps"], "readonly");
      const range = IDBKeyRange.bound([recordingId, ""], [recordingId, "\uffff"]);
      const rows = await requestToPromise(
        tx.objectStore("ink_stamps").getAll(range) as IDBRequest<RecorderInkStampRecord[]>,
      );
      return rows.sort((a, b) => a.anchorMs - b.anchorMs);
    },

    async assembleAudioBlob(recordingId: string, mimeType?: string): Promise<Blob | null> {
      const chunks = await this.listAudioChunks(recordingId);
      if (chunks.length === 0) return null;
      const session = await this.getSession(recordingId);
      const resolvedMime = mimeType || session?.mimeType || chunks[0]?.blob.type || "audio/webm";
      return new Blob(
        chunks.map((c) => c.blob),
        { type: resolvedMime },
      );
    },

    async clearRecording(recordingId: string): Promise<void> {
      const db = await resolveDb();
      if (!db) {
        memSessions.delete(recordingId);
        memChunks.delete(recordingId);
        memStamps.delete(recordingId);
        return;
      }
      const tx = db.transaction(["sessions", "audio_chunks", "ink_stamps"], "readwrite");
      tx.objectStore("sessions").delete(recordingId);
      tx.objectStore("audio_chunks").delete(
        IDBKeyRange.bound([recordingId, 0], [recordingId, Number.MAX_SAFE_INTEGER]),
      );
      tx.objectStore("ink_stamps").delete(
        IDBKeyRange.bound([recordingId, ""], [recordingId, "\uffff"]),
      );
      await transactionDone(tx);
    },
  };
}

export function pickPreferredRecordingMimeType(): string {
  if (typeof MediaRecorder === "undefined" || typeof MediaRecorder.isTypeSupported !== "function") {
    return "audio/webm";
  }
  const candidates = ["audio/webm;codecs=opus", "audio/mp4", "audio/webm"];
  for (const mime of candidates) {
    if (MediaRecorder.isTypeSupported(mime)) {
      return mime;
    }
  }
  return "";
}

export async function checkRecordingStorageQuota(): Promise<{
  ok: boolean;
  remainingBytes: number | null;
}> {
  if (typeof navigator === "undefined" || !navigator.storage?.estimate) {
    return { ok: true, remainingBytes: null };
  }
  try {
    const { quota, usage } = await navigator.storage.estimate();
    if (typeof quota !== "number" || typeof usage !== "number") {
      return { ok: true, remainingBytes: null };
    }
    const remainingBytes = Math.max(0, quota - usage);
    return { ok: remainingBytes >= LIVE_RECORDER_MIN_QUOTA_BYTES, remainingBytes };
  } catch {
    return { ok: true, remainingBytes: null };
  }
}
