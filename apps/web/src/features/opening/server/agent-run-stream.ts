import "server-only";
import Redis from "ioredis";
import { openingRedisEndpoint } from "@aistudy/database";
import { loadEnv } from "@aistudy/config";
import type { AgentRunSnapshot } from "@aistudy/contracts";
import {
  createMonotonicSseSeqGate,
  dedupeOrderedSseFrames,
  type OrderedAgentSseFrame,
} from "../agent-runs/vellum-runtime-controls";

function frame(type: string, data: unknown): string {
  return `event: ${type}\ndata: ${JSON.stringify(data)}\n\n`;
}

export type AgentStreamRedisClient = {
  on(event: "error", listener: (err: unknown) => void): unknown;
  on(event: "message", listener: (channel: string, message: string) => void): unknown;
  removeAllListeners(event?: string): unknown;
  connect(): Promise<unknown>;
  subscribe(channel: string): Promise<unknown>;
  unsubscribe(channel: string): Promise<unknown>;
  disconnect(): void;
};

export type SubscribedAgentRunSnapshot = {
  run: AgentRunSnapshot;
  lastFlushedSeq: number;
};

function createDefaultRedisSubscriber(): AgentStreamRedisClient {
  return new Redis(openingRedisEndpoint(loadEnv(process.env).redisUrl).url, {
    lazyConnect: true,
    connectTimeout: 5_000,
    maxRetriesPerRequest: 1,
    retryStrategy: () => null,
  });
}

/**
 * Subscribe-before-read SSE stream:
 * 1. Connects and subscribes to Redis channel first, buffering incoming frames.
 * 2. Reads authoritative PG snapshot (`run` + `lastFlushedSeq`).
 * 3. Emits snapshot frame, then flushes strictly `frame.seq > lastFlushedSeq` in monotonic order.
 * 4. Continues streaming live frames through a monotonic `seq` deduplication gate.
 */
export async function openSubscribedAgentRunStream(input: {
  workspaceId: string;
  runId: string;
  readSnapshotAfterSubscribe: () => Promise<SubscribedAgentRunSnapshot>;
  signal: AbortSignal;
  createRedis?: () => AgentStreamRedisClient;
}): Promise<Response> {
  const redis = (input.createRedis ?? createDefaultRedisSubscriber)();
  redis.on("error", () => undefined);
  const channel = `opening:agent-run-stream:${input.workspaceId}:${input.runId}`;

  let buffering = true;
  let closed = false;
  const bufferedPayloads: Array<Record<string, unknown>> = [];
  let liveHandler: ((payload: Record<string, unknown>) => void) | null = null;

  redis.on("message", (_received, message) => {
    if (closed) return;
    try {
      const payload = JSON.parse(message) as Record<string, unknown>;
      if (!payload || typeof payload !== "object" || Array.isArray(payload)) return;
      if (buffering) {
        bufferedPayloads.push(payload);
      } else {
        liveHandler?.(payload);
      }
    } catch {
      /* malformed best-effort progress is ignored */
    }
  });

  let redisSubscribed = false;
  if (!input.signal.aborted) {
    try {
      await redis.connect();
      if (!input.signal.aborted) {
        await redis.subscribe(channel);
        redisSubscribed = true;
      }
    } catch {
      redis.removeAllListeners("message");
      redis.disconnect();
    }
  }

  let snapshot: SubscribedAgentRunSnapshot;
  try {
    snapshot = await input.readSnapshotAfterSubscribe();
  } catch (error) {
    closed = true;
    redis.removeAllListeners("message");
    if (redisSubscribed) {
      await redis.unsubscribe(channel).catch(() => undefined);
    }
    redis.disconnect();
    throw error;
  }

  const encoder = new TextEncoder();
  let heartbeat: ReturnType<typeof setInterval> | undefined;

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const close = async () => {
        if (closed) return;
        closed = true;
        if (heartbeat) {
          clearInterval(heartbeat);
          heartbeat = undefined;
        }
        redis.removeAllListeners("message");
        if (redisSubscribed) {
          await redis.unsubscribe(channel).catch(() => undefined);
        }
        redis.disconnect();
        try {
          controller.close();
        } catch {
          /* already closed */
        }
      };

      const safeEnqueue = (chunk: string) => {
        if (closed) return;
        try {
          controller.enqueue(encoder.encode(chunk));
        } catch {
          void close();
        }
      };

      if (input.signal.aborted) {
        await close();
        return;
      }

      input.signal.addEventListener(
        "abort",
        () => {
          void close();
        },
        { once: true },
      );

      // Emit authoritative PG snapshot first.
      safeEnqueue(frame("step", snapshot.run));

      // Filter and flush buffered frames strictly with seq > snapshot.lastFlushedSeq.
      const sequenced: OrderedAgentSseFrame[] = [];
      const unsequenced: Array<Record<string, unknown>> = [];
      for (const item of bufferedPayloads) {
        if (typeof item.seq === "number" && Number.isInteger(item.seq)) {
          sequenced.push({
            ...item,
            seq: item.seq,
            type: typeof item.type === "string" ? item.type : "message",
          });
        } else {
          unsequenced.push(item);
        }
      }

      const orderedBuffered = dedupeOrderedSseFrames(snapshot.lastFlushedSeq, sequenced);
      const seqGate = createMonotonicSseSeqGate(
        orderedBuffered.at(-1)?.seq ?? snapshot.lastFlushedSeq,
      );

      for (const orderedFrame of orderedBuffered) {
        safeEnqueue(frame(orderedFrame.type, orderedFrame));
      }
      for (const legacyFrame of unsequenced) {
        const type = typeof legacyFrame.type === "string" ? legacyFrame.type : "message";
        safeEnqueue(frame(type, legacyFrame));
      }
      bufferedPayloads.length = 0;

      liveHandler = (payload) => {
        if (closed) return;
        if (typeof payload.seq === "number") {
          if (!seqGate.accept(payload.seq)) return;
        }
        const type = typeof payload.type === "string" ? payload.type : "message";
        safeEnqueue(frame(type, payload));
      };
      buffering = false;

      if (!redisSubscribed) {
        await close();
        return;
      }

      if (!closed && !input.signal.aborted) {
        heartbeat = setInterval(() => {
          if (closed || input.signal.aborted) {
            void close();
            return;
          }
          safeEnqueue(": keep-alive\n\n");
        }, 15_000);
      }
    },
    cancel() {
      closed = true;
      if (heartbeat) {
        clearInterval(heartbeat);
        heartbeat = undefined;
      }
      redis.removeAllListeners("message");
      redis.disconnect();
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    },
  });
}

export function openAgentRunStream(input: {
  workspaceId: string;
  runId: string;
  initialRun: AgentRunSnapshot;
  lastFlushedSeq?: number;
  signal: AbortSignal;
}): Response {
  const redis = createDefaultRedisSubscriber();
  redis.on("error", () => undefined);
  const channel = `opening:agent-run-stream:${input.workspaceId}:${input.runId}`;
  const encoder = new TextEncoder();
  const seqGate = createMonotonicSseSeqGate(input.lastFlushedSeq ?? 0);
  let heartbeat: ReturnType<typeof setInterval> | undefined;
  let closed = false;

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const close = async () => {
        if (closed) return;
        closed = true;
        if (heartbeat) {
          clearInterval(heartbeat);
          heartbeat = undefined;
        }
        redis.removeAllListeners("message");
        await redis.unsubscribe(channel).catch(() => undefined);
        redis.disconnect();
        try {
          controller.close();
        } catch {
          /* already closed */
        }
      };

      const safeEnqueue = (chunk: string) => {
        if (closed) return;
        try {
          controller.enqueue(encoder.encode(chunk));
        } catch {
          void close();
        }
      };

      if (input.signal.aborted) {
        await close();
        return;
      }

      input.signal.addEventListener("abort", () => { void close(); }, { once: true });
      redis.on("message", (_received, message) => {
        if (closed) return;
        try {
          const payload = JSON.parse(message) as { type?: string; seq?: number };
          if (typeof payload.seq === "number" && !seqGate.accept(payload.seq)) return;
          safeEnqueue(frame(payload.type ?? "message", payload));
        } catch {
          /* malformed best-effort progress is ignored */
        }
      });

      try {
        await redis.connect();
        if (closed || input.signal.aborted) {
          await close();
          return;
        }
        await redis.subscribe(channel);
        if (closed || input.signal.aborted) {
          await close();
          return;
        }
        safeEnqueue(frame("step", input.initialRun));
        if (!closed && !input.signal.aborted) {
          heartbeat = setInterval(() => {
            if (closed || input.signal.aborted) {
              void close();
              return;
            }
            safeEnqueue(": keep-alive\n\n");
          }, 15_000);
        }
      } catch {
        await close();
      }
    },
    cancel() {
      closed = true;
      if (heartbeat) {
        clearInterval(heartbeat);
        heartbeat = undefined;
      }
      redis.removeAllListeners("message");
      redis.disconnect();
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    },
  });
}
