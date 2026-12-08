import { beforeEach, describe, expect, it, vi } from "vitest";

const callOrder: string[] = [];
const mockRequireOpeningScope = vi.fn();
const mockGetRun = vi.fn();
let messageListeners: Array<(channel: string, message: string) => void> = [];
let onSubscribeHook: (() => void) | null = null;

vi.mock("ioredis", () => {
  return {
    default: class FakeRedis {
      on(event: string, listener: (channel: string, message: string) => void) {
        if (event === "message") messageListeners.push(listener);
        return this;
      }
      removeAllListeners() {
        messageListeners = [];
        return this;
      }
      async connect() {
        callOrder.push("redis.connect");
      }
      async subscribe(channel: string) {
        callOrder.push(`redis.subscribe:${channel}`);
        onSubscribeHook?.();
      }
      async unsubscribe() {
        callOrder.push("redis.unsubscribe");
      }
      disconnect() {
        callOrder.push("redis.disconnect");
      }
    },
  };
});

vi.mock("@aistudy/config", () => ({
  loadEnv: () => ({ redisUrl: "redis://localhost:6379" }),
}));

vi.mock("@aistudy/database", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@aistudy/database")>()),
  openingRedisEndpoint: (url: string) => ({ url }),
}));

vi.mock("../../../../../../features/opening/runtime", () => ({
  requireOpeningScope: (...args: unknown[]) => mockRequireOpeningScope(...args),
}));

vi.mock("../../../../../../features/opening/agent-runs/http", () => ({
  requestAgentCorrelationId: () => "req-stream-1",
  getAgentRunService: () => ({
    getRun: (...args: unknown[]) => {
      callOrder.push("pg.getRun");
      return mockGetRun(...args);
    },
  }),
  agentRunErrorResponse: (error: unknown) => {
    const status = (error as { status?: number })?.status ?? 500;
    return Response.json(
      { error: { message: error instanceof Error ? error.message : "error" } },
      { status },
    );
  },
}));

import { GET } from "./route";

const runId = "11111111-1111-4111-8111-111111111111";
const workspaceId = "22222222-2222-4222-8222-222222222222";

function emitRedisMessage(payload: Record<string, unknown>) {
  const raw = JSON.stringify(payload);
  for (const fn of messageListeners) {
    fn(`opening:agent-run-stream:${workspaceId}:${runId}`, raw);
  }
}

describe("GET /api/opening/agent-runs/[id]/stream", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    callOrder.length = 0;
    messageListeners = [];
    onSubscribeHook = null;
  });

  it("blocks companion SSE streaming immediately when X-Seal-Session: 1 header is present", async () => {
    const req = new Request(`http://localhost:3000/api/opening/agent-runs/${runId}/stream`, {
      headers: { "X-Seal-Session": "1" },
    });

    const res = await GET(req, { params: Promise.resolve({ id: runId }) });
    expect(res.status).toBe(409);
    await expect(res.json()).resolves.toMatchObject({
      error: {
        code: "SEAL_SESSION_ACTIVE",
        message: "合卷静思中，伴学与验算暂歇；交卷后立刻为你展开。",
      },
    });
    expect(mockRequireOpeningScope).not.toHaveBeenCalled();
    expect(callOrder).toEqual([]);
  });

  it("subscribes to Redis BEFORE reading PG snapshot and deduplicates buffered + live frames by seq > lastFlushedSeq", async () => {
    const sql = vi.fn(async () => {
      callOrder.push("pg.readLastFlushedSeq");
      return [{ context_json: { lastFlushedSeq: 10 } }];
    });

    mockRequireOpeningScope.mockResolvedValue({
      scope: { workspaceId, ownerUserId: "u1" },
      sql,
    });

    // Simulate frames arriving in the race window AFTER subscribe but BEFORE PG snapshot finishes!
    onSubscribeHook = () => {
      emitRedisMessage({ seq: 9, type: "thinking", phase: "stale-9" });
      emitRedisMessage({ seq: 10, type: "thinking", phase: "already-in-pg-10" });
      emitRedisMessage({ seq: 12, type: "delta", text: "frame-12" });
      emitRedisMessage({ seq: 11, type: "tool", name: "list_courses" });
      emitRedisMessage({ seq: 12, type: "delta", text: "dup-frame-12" });
    };

    mockGetRun.mockResolvedValue({
      run: { id: runId, status: "running", steps: [] },
    });

    const controller = new AbortController();
    const req = new Request(`http://localhost:3000/api/opening/agent-runs/${runId}/stream`, {
      signal: controller.signal,
    });

    const res = await GET(req, { params: Promise.resolve({ id: runId }) });
    expect(res.status).toBe(200);

    // Strictly verify subscribe-before-read ordering!
    expect(callOrder.slice(0, 4)).toEqual([
      "redis.connect",
      `redis.subscribe:opening:agent-run-stream:${workspaceId}:${runId}`,
      "pg.getRun",
      "pg.readLastFlushedSeq",
    ]);

    const reader = res.body!.getReader();
    const decoder = new TextDecoder();
    let collected = "";
    // Drain initial snapshot ("step") + buffered seq 11 and seq 12 frames.
    for (let i = 0; i < 3; i++) {
      const chunk = await reader.read();
      if (chunk.value) collected += decoder.decode(chunk.value);
    }

    // Emit live frames: seq 12 (duplicate) must be dropped, seq 13 (new) must be delivered.
    emitRedisMessage({ seq: 12, type: "delta", text: "live-dup-12" });
    emitRedisMessage({ seq: 13, type: "done", status: "completed" });
    const liveChunk = await reader.read();
    if (liveChunk.value) collected += decoder.decode(liveChunk.value);

    controller.abort();

    expect(collected).toContain("event: step\n");
    expect(collected).not.toContain("stale-9");
    expect(collected).not.toContain("already-in-pg-10");
    expect(collected).not.toContain("dup-frame-12");
    expect(collected).not.toContain("live-dup-12");

    const idx11 = collected.indexOf('"seq":11');
    const idx12 = collected.indexOf('"seq":12');
    const idx13 = collected.indexOf('"seq":13');
    expect(idx11).toBeGreaterThan(-1);
    expect(idx12).toBeGreaterThan(idx11);
    expect(idx13).toBeGreaterThan(idx12);
  });
});
