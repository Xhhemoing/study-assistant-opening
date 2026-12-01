import { createHash, webcrypto } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  studyContextAnchorSchema,
  tutorModeSchema,
  type AgentRunSnapshot,
  type AssistantProposalRecord,
  type SourceRecord,
} from "@aistudy/contracts";
import { createSuperAgentApi, isAgentRunActive } from "./api";

const RUN_ID = "11111111-1111-4111-8111-111111111111";
const WS_ID = "22222222-2222-4222-8222-222222222222";
const USER_ID = "33333333-3333-4333-8333-333333333333";
const CONV_ID = "44444444-4444-4444-8444-444444444444";
const TURN_ID = "55555555-5555-4555-8555-555555555555";
const PROPOSAL_ID = "66666666-6666-4666-8666-666666666666";
const OBS_ID = "77777777-7777-4777-8777-777777777777";
const SOURCE_ID = "88888888-8888-4888-8888-888888888888";
const ISO = "2026-11-30T10:00:00.000Z";

function makeRun(overrides: Partial<AgentRunSnapshot> = {}): AgentRunSnapshot {
  return {
    id: RUN_ID,
    workspaceId: WS_ID,
    userId: USER_ID,
    conversationId: CONV_ID,
    sourceTurnId: TURN_ID,
    courseId: null,
    revision: 1,
    status: "running",
    goalSummary: "读讲义并排冲刺计划",
    steerInstruction: null,
    parentInteractionId: null,
    steps: [],
    createdAt: ISO,
    updatedAt: ISO,
    ...overrides,
  };
}

function makeProposal(overrides: Partial<AssistantProposalRecord> = {}): AssistantProposalRecord {
  return {
    id: PROPOSAL_ID,
    sourceTurnId: TURN_ID,
    tool: {
      name: "propose_card",
      arguments: {
        observationId: OBS_ID,
        front: "什么是特征向量？",
        back: "经线性变换后方向不变的非零向量。",
      },
    },
    version: 1,
    status: "accepted",
    createdAt: ISO,
    basisVersion: "v1",
    result: { kind: "card", id: OBS_ID, href: "/opening/review" },
    prepared: null,
    ...overrides,
  };
}

function makeSource(overrides: Partial<SourceRecord> = {}): SourceRecord {
  return {
    id: SOURCE_ID,
    workspaceId: WS_ID,
    name: "problem.png",
    mime: "image/png",
    bytes: 4,
    sha256: "a".repeat(64),
    version: 0,
    uploadState: "uploaded",
    parseState: "not_started",
    error: null,
    createdAt: ISO,
    ...overrides,
  };
}

describe("createSuperAgentApi", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("dispatches an idempotent request when randomUUID is unavailable", async () => {
    vi.stubGlobal("crypto", { getRandomValues: webcrypto.getRandomValues.bind(webcrypto) });
    const transport: typeof fetch = async (path, init) => {
      expect(path).toBe("/api/opening/agent-runs");
      expect(init?.method).toBe("POST");
      expect(JSON.parse(String(init?.body))).toEqual({
        text: "读讲义",
        clientKey: expect.stringMatching(/^agent-run-[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/),
      });
      return Response.json({ run: makeRun(), replayed: false }, { status: 201 });
    };

    await expect(createSuperAgentApi(transport).dispatchRun({ text: " 读讲义 " })).resolves.toEqual({
      run: makeRun(),
      replayed: false,
    });
  });

  it("dispatches, reads, steers, cancels runs and confirms proposals with strict schema validation", async () => {
    const calls: Array<{ url: string; method: string; body: unknown }> = [];
    const transport = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input.toString();
      const method = init?.method ?? "GET";
      const body = typeof init?.body === "string" ? JSON.parse(init.body) : null;
      calls.push({ url, method, body });

      if (url === "/api/opening/agent-runs" && method === "POST") {
        return new Response(JSON.stringify({ run: makeRun(), replayed: false }), {
          status: 201,
          headers: { "content-type": "application/json" },
        });
      }
      if (url === `/api/opening/agent-runs/${RUN_ID}` && method === "GET") {
        return new Response(
          JSON.stringify({ run: makeRun({ status: "completed" }), proposals: [makeProposal({ status: "draft" })] }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      if (url === `/api/opening/agent-runs/${RUN_ID}/steer` && method === "POST") {
        return new Response(
          JSON.stringify({
            run: makeRun({ revision: 2, steerInstruction: "先只做第 3 章" }),
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      if (url === `/api/opening/agent-runs/${RUN_ID}/cancel` && method === "POST") {
        return new Response(
          JSON.stringify({ run: makeRun({ revision: 3, status: "cancelled" }), replayed: false }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      if (url === `/api/opening/assistant-proposals/${PROPOSAL_ID}/decision` && method === "POST") {
        return new Response(JSON.stringify({ proposal: makeProposal({ status: "accepted" }) }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      return new Response(null, { status: 404 });
    });

    const api = createSuperAgentApi(transport as unknown as typeof fetch);

    const created = await api.dispatchRun({ text: "读讲义并排冲刺计划" });
    expect(created.run.id).toBe(RUN_ID);
    expect(isAgentRunActive(created.run.status)).toBe(true);

    const dispatchBody = calls[0]!.body as Record<string, unknown>;
    expect(tutorModeSchema.optional().safeParse(dispatchBody.mode).success).toBe(true);
    expect(studyContextAnchorSchema.optional().safeParse(dispatchBody.contextAnchor).success).toBe(true);
    expect(dispatchBody.mode).toBeUndefined();
    expect(dispatchBody.contextAnchor).toBeUndefined();

    const detail = await api.getRun(RUN_ID);
    expect(detail.run.status).toBe("completed");
    expect(detail.proposals).toHaveLength(1);
    expect(isAgentRunActive(detail.run.status)).toBe(false);

    const steered = await api.steerRun(RUN_ID, {
      instruction: "先只做第 3 章",
      expectedRevision: 1,
    });
    expect(steered.run.revision).toBe(2);
    expect(steered.run.steerInstruction).toBe("先只做第 3 章");

    const cancelled = await api.cancelRun(RUN_ID, { expectedRevision: 2 });
    expect(cancelled.run.status).toBe("cancelled");

    const decided = await api.decideProposal(PROPOSAL_ID, {
      expectedVersion: 1,
      action: "accept",
      clientKey: "super-agent-test-key-01",
    });
    expect(decided.status).toBe("accepted");

    expect(calls.map(c => `${c.method} ${c.url}`)).toEqual([
      "POST /api/opening/agent-runs",
      `GET /api/opening/agent-runs/${RUN_ID}`,
      `POST /api/opening/agent-runs/${RUN_ID}/steer`,
      `POST /api/opening/agent-runs/${RUN_ID}/cancel`,
      `POST /api/opening/assistant-proposals/${PROPOSAL_ID}/decision`,
    ]);
  });

  it("uploads through staging and enqueues parsing on HTTP without randomUUID or subtle", async () => {
    vi.stubGlobal("crypto", { getRandomValues: webcrypto.getRandomValues.bind(webcrypto) });
    const bytes = Uint8Array.of(137, 80, 78, 71);
    const calls: Array<{ url: string; method: string; userId?: string; workspaceId?: string }> = [];
    const transport = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input.toString();
      const method = init?.method ?? "GET";
      const headers = new Headers(init?.headers);
      calls.push({
        url,
        method,
        userId: headers.get("x-upload-user-id") ?? undefined,
        workspaceId: headers.get("x-upload-workspace-id") ?? undefined,
      });

      if (url === "/api/opening/sources" && method === "POST") {
        expect(JSON.parse(String(init?.body))).toMatchObject({
          name: "problem.png", mime: "image/png", bytes: bytes.length,
          sha256: createHash("sha256").update(bytes).digest("hex"),
        });
        return new Response(
          JSON.stringify({
            source: makeSource({ uploadState: "pending" }),
            uploadUrl: `http://minio.local/presigned/${SOURCE_ID}`,
            expiresAt: ISO,
          }),
          { status: 201, headers: { "content-type": "application/json" } },
        );
      }
      if (url === `/api/opening/sources/${SOURCE_ID}/staging` && method === "PUT") {
        return new Response(null, { status: 200 });
      }
      if (url === `/api/opening/sources/${SOURCE_ID}/complete` && method === "POST") {
        return new Response(JSON.stringify(makeSource({ uploadState: "uploaded", parseState: "not_started" })), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      if (url === `/api/opening/sources/${SOURCE_ID}/retry` && method === "POST") {
        return new Response(JSON.stringify(makeSource({ uploadState: "uploaded", parseState: "queued" })), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      return new Response(null, { status: 404 });
    });

    const api = createSuperAgentApi(transport as unknown as typeof fetch, {
      getSessionIdentity: () => ({ id: USER_ID, workspaceId: WS_ID }),
    });
    const file = new File([bytes], "problem.png", { type: "image/png" });
    const uploaded = await api.uploadAttachment(file);
    expect(uploaded.id).toBe(SOURCE_ID);

    // Allow fire-and-forget retryParse microtask to flush
    await Promise.resolve();
    expect(calls).toEqual([
      { url: "/api/opening/sources", method: "POST", userId: USER_ID, workspaceId: WS_ID },
      { url: `/api/opening/sources/${SOURCE_ID}/staging`, method: "PUT", userId: USER_ID, workspaceId: WS_ID },
      { url: `/api/opening/sources/${SOURCE_ID}/complete`, method: "POST", userId: USER_ID, workspaceId: WS_ID },
      { url: `/api/opening/sources/${SOURCE_ID}/retry`, method: "POST", userId: undefined, workspaceId: undefined },
    ]);
  });

  it("degrades gracefully with empty array when GET /api/opening/agent-runs returns 404", async () => {
    const transport = vi.fn(async () => new Response(null, { status: 404 }));
    const api = createSuperAgentApi(transport as unknown as typeof fetch);
    await expect(api.listRuns(5)).resolves.toEqual([]);
  });

  it("caches completed File uploads and skips beginUpload when retrying after a transient staging PUT failure", async () => {
    const beginUploadIds: string[] = [];
    let putAttempts = 0;

    const transport = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input.toString();
      const method = init?.method ?? "GET";

      if (url === "/api/opening/sources" && method === "POST") {
        const parsed = JSON.parse(String(init?.body ?? "{}")) as { uploadId?: string };
        if (parsed.uploadId) beginUploadIds.push(parsed.uploadId);
        return new Response(
          JSON.stringify({
            source: makeSource({ uploadState: "pending" }),
            uploadUrl: `http://minio.local/presigned/${SOURCE_ID}`,
            expiresAt: ISO,
          }),
          { status: 201, headers: { "content-type": "application/json" } },
        );
      }
      if (url === `/api/opening/sources/${SOURCE_ID}/staging` && method === "PUT") {
        putAttempts += 1;
        if (putAttempts === 1) {
          return new Response(
            JSON.stringify({ error: { message: "暂存上传中断，请重试" } }),
            { status: 503, headers: { "content-type": "application/json" } },
          );
        }
        return new Response(null, { status: 200 });
      }
      if (url === `/api/opening/sources/${SOURCE_ID}/complete` && method === "POST") {
        return new Response(
          JSON.stringify(makeSource({ uploadState: "uploaded", parseState: "queued" })),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      return new Response(null, { status: 404 });
    });

    const api = createSuperAgentApi(transport as unknown as typeof fetch, {
      getSessionIdentity: () => ({ id: USER_ID, workspaceId: WS_ID }),
    });
    const file = new File([new Uint8Array([1, 2, 3, 4])], "retry-photo.png", { type: "image/png" });

    // Attempt 1: beginUpload succeeds, PUT fails -> rejects and preserves ticket
    await expect(api.uploadAttachment(file)).rejects.toThrow("暂存上传中断");
    expect(beginUploadIds).toHaveLength(1);
    expect(putAttempts).toBe(1);

    // Attempt 2: skips beginUpload, retries PUT directly and completes
    const uploaded = await api.uploadAttachment(file);
    expect(uploaded.id).toBe(SOURCE_ID);
    expect(beginUploadIds).toHaveLength(1);
    expect(putAttempts).toBe(2);

    // Attempt 3: returns cached completed SourceRecord with zero additional requests
    const callsBeforeCacheHit = transport.mock.calls.length;
    const cached = await api.uploadAttachment(file);
    expect(cached).toEqual(uploaded);
    expect(transport.mock.calls.length).toBe(callsBeforeCacheHit);
  });

  it("reuses the exact same uploadId when retrying after a beginUpload network failure", async () => {
    const beginUploadIds: string[] = [];
    let beginAttempts = 0;

    const transport = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input.toString();
      const method = init?.method ?? "GET";

      if (url === "/api/opening/sources" && method === "POST") {
        beginAttempts += 1;
        const parsed = JSON.parse(String(init?.body ?? "{}")) as { uploadId?: string };
        if (parsed.uploadId) beginUploadIds.push(parsed.uploadId);
        if (beginAttempts === 1) {
          throw new TypeError("Failed to fetch");
        }
        return new Response(
          JSON.stringify({
            source: makeSource({ uploadState: "pending" }),
            uploadUrl: `http://minio.local/presigned/${SOURCE_ID}`,
            expiresAt: ISO,
          }),
          { status: 201, headers: { "content-type": "application/json" } },
        );
      }
      if (url === `/api/opening/sources/${SOURCE_ID}/staging` && method === "PUT") {
        return new Response(null, { status: 200 });
      }
      if (url === `/api/opening/sources/${SOURCE_ID}/complete` && method === "POST") {
        return new Response(
          JSON.stringify(makeSource({ uploadState: "uploaded", parseState: "queued" })),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      return new Response(null, { status: 404 });
    });

    const api = createSuperAgentApi(transport as unknown as typeof fetch, {
      getSessionIdentity: () => ({ id: USER_ID, workspaceId: WS_ID }),
    });
    const file = new File([new Uint8Array([9, 8, 7, 6])], "begin-retry.png", { type: "image/png" });

    await expect(api.uploadAttachment(file)).rejects.toThrow("Failed to fetch");
    expect(beginUploadIds).toHaveLength(1);

    const uploaded = await api.uploadAttachment(file);
    expect(uploaded.id).toBe(SOURCE_ID);
    expect(beginUploadIds).toHaveLength(2);
    expect(beginUploadIds[1]).toBe(beginUploadIds[0]);
  });

  it("skips beginUpload and staging PUT when retrying after completeUpload fails", async () => {
    let beginAttempts = 0;
    let putAttempts = 0;
    let completeAttempts = 0;

    const transport = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input.toString();
      const method = init?.method ?? "GET";

      if (url === "/api/opening/sources" && method === "POST") {
        beginAttempts += 1;
        return new Response(
          JSON.stringify({
            source: makeSource({ uploadState: "pending" }),
            uploadUrl: `http://minio.local/presigned/${SOURCE_ID}`,
            expiresAt: ISO,
          }),
          { status: 201, headers: { "content-type": "application/json" } },
        );
      }
      if (url === `/api/opening/sources/${SOURCE_ID}/staging` && method === "PUT") {
        putAttempts += 1;
        return new Response(null, { status: 200 });
      }
      if (url === `/api/opening/sources/${SOURCE_ID}/complete` && method === "POST") {
        completeAttempts += 1;
        if (completeAttempts === 1) {
          throw new TypeError("Connection reset");
        }
        return new Response(
          JSON.stringify(makeSource({ uploadState: "uploaded", parseState: "queued" })),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      return new Response(null, { status: 404 });
    });

    const api = createSuperAgentApi(transport as unknown as typeof fetch, {
      getSessionIdentity: () => ({ id: USER_ID, workspaceId: WS_ID }),
    });
    const file = new File([new Uint8Array([5, 6, 7, 8])], "complete-retry.png", {
      type: "image/png",
    });

    // Attempt 1: beginUpload + PUT succeed, completeUpload drops response
    await expect(api.uploadAttachment(file)).rejects.toThrow("Connection reset");
    expect(beginAttempts).toBe(1);
    expect(putAttempts).toBe(1);
    expect(completeAttempts).toBe(1);

    // Attempt 2: skips beginUpload & PUT, goes directly to completeUpload
    const uploaded = await api.uploadAttachment(file);
    expect(uploaded.id).toBe(SOURCE_ID);
    expect(beginAttempts).toBe(1);
    expect(putAttempts).toBe(1);
    expect(completeAttempts).toBe(2);
  });

  it("renews an expired staging upload ticket via beginUpload with the original uploadId when PUT returns 409", async () => {
    const beginUploadIds: string[] = [];
    let putAttempts = 0;
    let completeAttempts = 0;

    const transport = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input.toString();
      const method = init?.method ?? "GET";

      if (url === "/api/opening/sources" && method === "POST") {
        const parsed = JSON.parse(String(init?.body ?? "{}")) as { uploadId?: string };
        if (parsed.uploadId) beginUploadIds.push(parsed.uploadId);
        return new Response(
          JSON.stringify({
            source: makeSource({ uploadState: "pending" }),
            uploadUrl: `http://minio.local/presigned/${SOURCE_ID}?attempt=${beginUploadIds.length}`,
            expiresAt: ISO,
          }),
          { status: 201, headers: { "content-type": "application/json" } },
        );
      }
      if (url === `/api/opening/sources/${SOURCE_ID}/staging` && method === "PUT") {
        putAttempts += 1;
        if (putAttempts === 1) {
          return new Response(
            JSON.stringify({ error: { message: "暂存服务繁忙" } }),
            { status: 503, headers: { "content-type": "application/json" } },
          );
        }
        if (putAttempts === 2) {
          return new Response(
            JSON.stringify({ error: { message: "Upload lease has expired", code: "CONFLICT" } }),
            { status: 409, headers: { "content-type": "application/json" } },
          );
        }
        return new Response(null, { status: 200 });
      }
      if (url === `/api/opening/sources/${SOURCE_ID}/complete` && method === "POST") {
        completeAttempts += 1;
        return new Response(
          JSON.stringify(makeSource({ uploadState: "uploaded", parseState: "queued" })),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      return new Response(null, { status: 404 });
    });

    const api = createSuperAgentApi(transport as unknown as typeof fetch, {
      getSessionIdentity: () => ({ id: USER_ID, workspaceId: WS_ID }),
    });
    const file = new File([new Uint8Array([4, 3, 2, 1])], "expired-lease.png", {
      type: "image/png",
    });

    // Attempt 1: beginUpload succeeds, staging PUT hits transient 503 -> ticket preserved
    await expect(api.uploadAttachment(file)).rejects.toThrow("暂存服务繁忙");
    expect(beginUploadIds).toHaveLength(1);
    expect(putAttempts).toBe(1);

    // Attempt 2: staging PUT returns 409 (expired lease) -> renews ticket with the SAME uploadId,
    // retries PUT once, and completes upload cleanly!
    const uploaded = await api.uploadAttachment(file);
    expect(uploaded.id).toBe(SOURCE_ID);
    expect(beginUploadIds).toHaveLength(2);
    expect(beginUploadIds[1]).toBe(beginUploadIds[0]);
    expect(putAttempts).toBe(3);
    expect(completeAttempts).toBe(1);
  });

  it("recovers an already-uploaded SourceRecord when staging PUT returns 404 (initial or post-409 retry)", async () => {
    for (const scenario of ["initial-404", "retry-404"] as const) {
      let putAttempts = 0;
      let completeAttempts = 0;
      let sourceListLookups = 0;
      let capturedUploadId = "";

      const transport = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = typeof input === "string" ? input : input.toString();
        const method = init?.method ?? "GET";

        if (url === "/api/opening/sources" && method === "POST") {
          const parsed = JSON.parse(String(init?.body ?? "{}")) as { uploadId?: string };
          capturedUploadId = parsed.uploadId ?? SOURCE_ID;
          return new Response(
            JSON.stringify({
              source: makeSource({ id: capturedUploadId, uploadState: "pending" }),
              uploadUrl: `http://minio.local/presigned/${capturedUploadId}`,
              expiresAt: ISO,
            }),
            { status: 201, headers: { "content-type": "application/json" } },
          );
        }
        if (url === `/api/opening/sources/${capturedUploadId}/staging` && method === "PUT") {
          putAttempts += 1;
          if (scenario === "retry-404" && putAttempts === 1) {
            return new Response(
              JSON.stringify({ error: { message: "Upload lease has expired", code: "CONFLICT" } }),
              { status: 409, headers: { "content-type": "application/json" } },
            );
          }
          return new Response(
            JSON.stringify({ error: { message: "Pending upload not found", code: "NOT_FOUND" } }),
            { status: 404, headers: { "content-type": "application/json" } },
          );
        }
        if (url === "/api/opening/sources" && method === "GET") {
          sourceListLookups += 1;
          return new Response(
            JSON.stringify([
              makeSource({ id: capturedUploadId, uploadState: "uploaded", parseState: "queued" }),
            ]),
            { status: 200, headers: { "content-type": "application/json" } },
          );
        }
        if (url === `/api/opening/sources/${capturedUploadId}/complete` && method === "POST") {
          completeAttempts += 1;
          return new Response(null, { status: 500 });
        }
        return new Response(null, { status: 404 });
      });

      const api = createSuperAgentApi(transport as unknown as typeof fetch, {
        getSessionIdentity: () => ({ id: USER_ID, workspaceId: WS_ID }),
      });
      const file = new File([new Uint8Array([1, 3, 5, 7])], `${scenario}.png`, {
        type: "image/png",
      });

      const recovered = await api.uploadAttachment(file);
      expect(recovered.id).toBe(capturedUploadId);
      expect(recovered.uploadState).toBe("uploaded");
      expect(sourceListLookups).toBe(1);
      expect(completeAttempts).toBe(0);
      expect(putAttempts).toBe(scenario === "retry-404" ? 2 : 1);

      // Subsequent call hits cache with zero extra requests
      const callsBeforeCache = transport.mock.calls.length;
      const cached = await api.uploadAttachment(file);
      expect(cached).toEqual(recovered);
      expect(transport.mock.calls.length).toBe(callsBeforeCache);
    }
  });
});
