import "server-only";
import Redis from "ioredis";
import { openingRedisEndpoint } from "@aistudy/database";
import { loadEnv } from "@aistudy/config";
import type { AgentRunSnapshot } from "@aistudy/contracts";

function frame(type: string, data: unknown): string {
  return `event: ${type}\ndata: ${JSON.stringify(data)}\n\n`;
}

export function openAgentRunStream(input: {
  workspaceId: string;
  runId: string;
  initialRun: AgentRunSnapshot;
  signal: AbortSignal;
}): Response {
  const redis = new Redis(openingRedisEndpoint(loadEnv(process.env).redisUrl).url, {
    lazyConnect: true,
    connectTimeout: 5_000,
    maxRetriesPerRequest: 1,
    retryStrategy: () => null,
  });
  redis.on("error", () => undefined);
  const channel = `opening:agent-run-stream:${input.workspaceId}:${input.runId}`;
  const encoder = new TextEncoder();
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
          const payload = JSON.parse(message) as { type?: string };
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
