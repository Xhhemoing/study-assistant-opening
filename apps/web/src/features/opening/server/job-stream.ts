import "server-only";
import { loadEnv, loadOpeningJobStaleConfig } from "@aistudy/config";
import { createOpeningTutorJobsRepository, openingRedisEndpoint, type OpeningScope, type OpeningTutorJobRecord } from "@aistudy/database";
import { Redis } from "ioredis";
import type { Sql } from "postgres";
import { createTutorStreamReader, type TutorStreamSnapshot } from "../../../../../worker/src/runtime/tutor-stream";
import { ApiError } from "../../auth/service";

type StreamJob = Pick<OpeningTutorJobRecord, "status" | "assistantTurnId" | "conversationId">;
type StreamReader = {
  read(): Promise<TutorStreamSnapshot | null>;
  subscribe(onDelta: () => void, onUnavailable: () => void): Promise<() => Promise<void>>;
};

const isTerminal = (job: StreamJob) => job.status !== "queued" && job.status !== "running";
const encoder = new TextEncoder();

/** Cache bytes are tentative; PostgreSQL owns both permission and completion. */
export async function createJobStreamResponse(input: {
  job: StreamJob;
  signal: AbortSignal;
  reader: StreamReader;
  getJob(): Promise<StreamJob | null>;
  authorizeSnapshot(
    snapshot: TutorStreamSnapshot,
    commitAuthorized?: (job: StreamJob) => void,
    canDeliver?: () => boolean,
  ): Promise<StreamJob | null>;
  close(): void;
}): Promise<Response> {
  let controller: ReadableStreamDefaultController<Uint8Array> | undefined;
  let closed = false;
  let unsubscribe: (() => Promise<void>) | undefined;
  let timer: ReturnType<typeof setInterval> | undefined;
  let busy = false;
  let pending = false;
  let firstSnapshot = true;
  let sentText = "";
  let sentThinking = "";
  let sentPhase = "";
  let sentSequence = 0;
  let sentExecutionId: string | undefined;

  const close = () => {
    if (closed) return;
    closed = true;
    if (timer) clearInterval(timer);
    input.signal.removeEventListener("abort", close);
    const cleanup = unsubscribe;
    unsubscribe = undefined;
    // Disconnect is unconditional even when a subscription has already failed.
    if (cleanup) void cleanup().catch(() => undefined).finally(input.close);
    else input.close();
    controller?.close();
  };
  const send = (event: string, data: unknown, sequence?: number) => {
    if (!closed) controller?.enqueue(encoder.encode(
      `${sequence === undefined ? "" : `id: ${sequence}\n`}event: ${event}\ndata: ${JSON.stringify(data)}\n\n`,
    ));
  };
  const terminal = (job: StreamJob) => {
    send("terminal", { status: job.status, assistantTurnId: job.assistantTurnId, conversationId: job.conversationId });
    close();
  };
  const emitSnapshot = (job: StreamJob, snapshot: TutorStreamSnapshot | null) => {
    const text = snapshot?.text ?? "";
    const thinking = snapshot?.thinking ?? "";
    const phase = snapshot?.phase ?? "";
    const hasAuthorizedContent = Boolean(text || thinking || phase);
    const executionId = hasAuthorizedContent ? snapshot?.executionId : undefined;
    const identity = { assistantTurnId: job.assistantTurnId, conversationId: job.conversationId, ...(executionId ? { executionId } : {}) };
    const sequence = snapshot?.sequence ?? 0;
    const textAdvanced = text.length > sentText.length;
    const metaAdvanced = thinking.length > sentThinking.length || phase !== sentPhase;
    const sequenceMatchesDelta = textAdvanced
      ? sequence === sentSequence + 1
      : (sequence === sentSequence || sequence === sentSequence + 1);
    if (
      firstSnapshot
      || executionId !== sentExecutionId
      || sequence < sentSequence
      || sequence > sentSequence + 1
      || !text.startsWith(sentText)
      || !thinking.startsWith(sentThinking)
      || (textAdvanced && !sequenceMatchesDelta)
    ) {
      send("snapshot", {
        ...identity,
        text,
        sequence,
        ...(thinking ? { thinking } : {}),
        ...(phase ? { phase } : {}),
      }, sequence);
      firstSnapshot = false;
    } else if (sequenceMatchesDelta && (textAdvanced || metaAdvanced)) {
      const textDelta = text.slice(sentText.length);
      const thinkingDelta = thinking.slice(sentThinking.length);
      send("delta", {
        ...identity,
        text: textDelta,
        sequence,
        ...(thinkingDelta ? { thinking: thinkingDelta } : {}),
        ...(phase && phase !== sentPhase ? { phase } : {}),
      }, sequence);
    }
    sentText = text;
    sentThinking = thinking;
    sentPhase = phase;
    sentSequence = sequence;
    sentExecutionId = executionId;
  };
  const flush = async () => {
    if (!controller || closed || busy) return;
    busy = true;
    try {
      do {
        pending = false;
        const snapshot = await input.reader.read();
        if (closed) break;
        // Empty snapshots never deliver help. Every nonempty batch (including
        // thinking or phase metadata) is checked against live source/privacy
        // facts and enqueued synchronously before readStream releases its locks.
        let deliveredInTransaction = false;
        const canDeliver = () => !closed && Boolean(controller);
        const commitAuthorized = (authorizedJob: StreamJob) => {
          if (!canDeliver()) throw new Error("stream closed before delivery");
          if (snapshot?.temporaryMemoryExpiresAt) {
            const expiresAt = Date.parse(snapshot.temporaryMemoryExpiresAt);
            if (Number.isNaN(expiresAt) || expiresAt <= Date.now()) {
              throw new Error("stream temporary memory expired before delivery");
            }
          }
          if (authorizedJob.status !== "running" || deliveredInTransaction) return;
          deliveredInTransaction = true;
          emitSnapshot(authorizedJob, snapshot);
        };
        const hasAuthorizedContent = Boolean(snapshot?.text || snapshot?.thinking || snapshot?.phase);
        const job = hasAuthorizedContent
          ? await input.authorizeSnapshot(snapshot!, commitAuthorized, canDeliver)
          : await input.getJob();
        if (closed) break;
        if (!job) { close(); break; }
        if (isTerminal(job)) { terminal(job); break; }
        if (hasAuthorizedContent && job.status !== "running") break;
        if (!deliveredInTransaction) emitSnapshot(job, snapshot);
      } while (pending && !closed);
    } catch {
      // The normal job endpoint remains the recovery path. In particular,
      // permission failures never serialize an old cached answer or raw error.
      close();
    } finally {
      busy = false;
    }
  };
  const wake = () => { pending = true; void flush(); };

  if (!isTerminal(input.job)) {
    try {
      unsubscribe = await input.reader.subscribe(wake, close);
    } catch {
      input.close();
      throw new ApiError("SERVICE_UNAVAILABLE", "实时回答暂不可用，请稍后查看完整回答。", 503);
    }
  }
  if (closed || input.signal.aborted) {
    // An abort during subscribe still owns the newly created subscriber.
    await unsubscribe?.().catch(() => undefined);
    input.close();
    return new Response(null, { status: 204 });
  }
  const body = new ReadableStream<Uint8Array>({
    start(nextController) {
      controller = nextController;
      input.signal.addEventListener("abort", close, { once: true });
      if (isTerminal(input.job)) { terminal(input.job); return; }
      wake();
      // Completion is a database fact, not a Redis event. This also handles
      // failure/cancellation before the model has emitted any text.
      timer = setInterval(() => {
        void input.getJob().then(job => {
          if (closed) return;
          if (!job) close();
          else if (isTerminal(job)) terminal(job);
        }).catch(close);
      }, 1_000);
    },
    cancel() { controller = undefined; close(); },
  });
  return new Response(body, { headers: {
    "Content-Type": "text/event-stream; charset=utf-8",
    "Cache-Control": "private, no-cache, no-store, no-transform",
    "Connection": "keep-alive",
    "X-Accel-Buffering": "no",
  } });
}

/** Defer help-exposure receipt release until actual thinking or answer text bytes exist. */
export function snapshotForStreamAuthorization(snapshot: TutorStreamSnapshot): TutorStreamSnapshot {
  return snapshot.text || snapshot.thinking ? snapshot : { ...snapshot, exposureReceiptId: null };
}

export async function openTutorJobStream(
  sql: Sql, scope: OpeningScope, job: OpeningTutorJobRecord, signal: AbortSignal,
): Promise<Response> {
  const jobs = createOpeningTutorJobsRepository(sql, { staleMs: loadOpeningJobStaleConfig().tutorJobStaleMs });
  if (isTerminal(job)) {
    return createJobStreamResponse({ job, signal,
      reader: { read: async () => null, subscribe: async () => async () => undefined },
      getJob: () => jobs.get(scope, job.id), authorizeSnapshot: async () => job, close: () => undefined });
  }
  let client: Redis | undefined;
  try {
    const redis = client = new Redis(openingRedisEndpoint(loadEnv(process.env).redisUrl).url, {
      lazyConnect: true, enableOfflineQueue: false, maxRetriesPerRequest: 0,
      connectTimeout: 2_000, commandTimeout: 2_000, retryStrategy: () => null,
    });
    // Surface a bounded failure without exposing the Redis URL.
    redis.on("error", () => undefined);
    await redis.connect();
    const reader = createTutorStreamReader(redis);
    return await createJobStreamResponse({ job, signal,
      reader: {
        read: () => reader.read(scope.workspaceId, job.id),
        subscribe: (onDelta, onUnavailable) => reader.subscribe(scope.workspaceId, job.id, onDelta, onUnavailable, { includeMeta: true }),
      },
      getJob: () => jobs.get(scope, job.id),
      authorizeSnapshot: (snapshot, commitAuthorized, canDeliver) =>
        jobs.readStream(scope, job.id, snapshotForStreamAuthorization(snapshot), commitAuthorized, canDeliver),
      close: () => redis.disconnect(),
    });
  } catch (error) {
    client?.disconnect();
    if (error instanceof ApiError) throw error;
    throw new ApiError("SERVICE_UNAVAILABLE", "实时回答暂不可用，请稍后查看完整回答。", 503);
  }
}
