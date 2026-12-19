import { randomUUID } from "node:crypto";
import { request as httpsRequest } from "node:https";
import { isIP } from "node:net";
import { isPublicProviderAddress, providerConnectionLookup } from "./provider-network";

const PROTOCOL_BRIDGE_MAX_RESPONSE_BYTES = 5 * 1024 * 1024;
const PROTOCOL_BRIDGE_TIMEOUT_MS = 25_000;

export class ProtocolBridgeNetworkError extends Error {
  constructor(
    message: string,
    readonly code: "BLOCKED_ENDPOINT" | "HTTP_ERROR" | "JSONRPC_ERROR" | "PROTOCOL_ERROR" | "TIMEOUT" = "PROTOCOL_ERROR",
    readonly jsonRpcCode?: number,
  ) {
    super(message);
    this.name = "ProtocolBridgeNetworkError";
  }
}

export type ProtocolBridgeFetch = (url: string, init: RequestInit) => Promise<Response>;
export type ProtocolBridgeClientOptions = {
  fetchImpl?: ProtocolBridgeFetch;
  timeoutMs?: number;
  maxBytes?: number;
};

/**
 * Strict public-HTTPS-only validator for outbound MCP / A2A connections.
 * NEVER inherits OPENING_PROVIDER_ALLOW_LOCAL; always rejects HTTP, localhost,
 * private/link-local/metadata IPs, and embedded URL credentials before any socket opens.
 */
export function assertProtocolBridgeEndpoint(rawUrl: string): URL {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new ProtocolBridgeNetworkError("连接地址必须是合法的 HTTPS URL", "BLOCKED_ENDPOINT");
  }
  if (parsed.protocol !== "https:") {
    throw new ProtocolBridgeNetworkError("外部资料源仅允许使用 HTTPS 协议", "BLOCKED_ENDPOINT");
  }
  if (parsed.username !== "" || parsed.password !== "") {
    throw new ProtocolBridgeNetworkError("连接地址不允许内嵌账号或密码", "BLOCKED_ENDPOINT");
  }
  const hostname = parsed.hostname.replace(/^\[|\]$/g, "").toLowerCase();
  if (!hostname || hostname === "localhost" || hostname.endsWith(".localhost")) {
    throw new ProtocolBridgeNetworkError("不允许连接本地或内网地址", "BLOCKED_ENDPOINT");
  }
  if (isIP(hostname) && !isPublicProviderAddress(hostname)) {
    throw new ProtocolBridgeNetworkError("不允许连接私有、回环或保留 IP 地址", "BLOCKED_ENDPOINT");
  }
  return parsed;
}

async function defaultPublicHttpsFetch(
  rawUrl: string,
  init: RequestInit,
  maxBytes: number,
): Promise<Response> {
  const url = assertProtocolBridgeEndpoint(rawUrl);
  const headers = new Headers(init.headers);
  headers.set("accept-encoding", "identity");

  return new Promise((resolve, reject) => {
    const requestOptions = {
      method: init.method ?? "GET",
      headers: Object.fromEntries(headers),
      signal: init.signal ?? undefined,
      agent: false as const,
      autoSelectFamily: false,
      lookup: providerConnectionLookup(false),
    };
    const req = httpsRequest(
      url,
      requestOptions,
      (res) => {
        const status = res.statusCode ?? 502;
        if (status >= 300 && status < 400) {
          res.destroy();
          reject(new ProtocolBridgeNetworkError("不允许外部端点重定向 (3xx)", "BLOCKED_ENDPOINT"));
          return;
        }
        if (status < 200 || status > 599) {
          res.destroy();
          reject(new ProtocolBridgeNetworkError(`异常 HTTP 状态码: ${status}`, "HTTP_ERROR"));
          return;
        }
        const responseHeaders = new Headers();
        for (const [k, v] of Object.entries(res.headers)) {
          if (v !== undefined) responseHeaders.set(k, Array.isArray(v) ? v.join(", ") : v);
        }
        let bytes = 0;
        let closed = false;
        const onSignalAbort = () => {
          if (closed) return;
          closed = true;
          const err = new ProtocolBridgeNetworkError("连接外部服务超时", "TIMEOUT");
          res.destroy(err);
          req.destroy(err);
        };
        init.signal?.addEventListener("abort", onSignalAbort, { once: true });
        const cleanupSignal = () => init.signal?.removeEventListener("abort", onSignalAbort);
        const body = new ReadableStream<Uint8Array>({
          start(controller) {
            res.on("data", (chunk: Buffer) => {
              if (closed) return;
              bytes += chunk.length;
              if (bytes > maxBytes) {
                closed = true;
                cleanupSignal();
                const err = new ProtocolBridgeNetworkError("响应内容超过 5 MB 上限", "PROTOCOL_ERROR");
                controller.error(err);
                req.destroy(err);
                return;
              }
              controller.enqueue(chunk);
              if ((controller.desiredSize ?? 0) <= 0) res.pause();
            });
            res.on("error", (err) => {
              cleanupSignal();
              if (!closed) {
                closed = true;
                controller.error(err);
              }
            });
            res.on("end", () => {
              cleanupSignal();
              if (!closed) {
                closed = true;
                controller.close();
              }
            });
          },
          pull() {
            res.resume();
          },
          cancel() {
            cleanupSignal();
            closed = true;
            res.destroy();
            req.destroy();
          },
        });
        if (status === 204 || status === 205) {
          void body.cancel();
        }
        resolve(new Response(status === 204 || status === 205 ? null : body, { status, headers: responseHeaders }));
      },
    );
    req.on("error", (err) => {
      if (err instanceof ProtocolBridgeNetworkError) reject(err);
      else if (err.name === "AbortError" || err.name === "TimeoutError") {
        reject(new ProtocolBridgeNetworkError("连接外部服务超时", "TIMEOUT"));
      } else {
        reject(new ProtocolBridgeNetworkError(err.message || "网络请求失败", "HTTP_ERROR"));
      }
    });
    if (typeof init.body === "string") req.end(init.body);
    else req.end();
  });
}

type BoundedFetchHandle = {
  response: Response;
  readText: () => Promise<string>;
  dispose: () => void;
};

function toTimeoutOrNetworkError(err: unknown, signal?: AbortSignal): unknown {
  if (err instanceof ProtocolBridgeNetworkError) return err;
  if (signal?.aborted) {
    return signal.reason instanceof ProtocolBridgeNetworkError
      ? signal.reason
      : new ProtocolBridgeNetworkError("连接外部服务超时", "TIMEOUT");
  }
  if (err instanceof Error && (err.name === "AbortError" || err.name === "TimeoutError")) {
    return new ProtocolBridgeNetworkError("连接外部服务超时", "TIMEOUT");
  }
  return err;
}

async function boundedFetch(
  rawUrl: string,
  init: RequestInit,
  opts?: ProtocolBridgeClientOptions,
): Promise<BoundedFetchHandle> {
  const url = assertProtocolBridgeEndpoint(rawUrl);
  const timeoutMs = opts?.timeoutMs ?? PROTOCOL_BRIDGE_TIMEOUT_MS;
  const maxBytes = opts?.maxBytes ?? PROTOCOL_BRIDGE_MAX_RESPONSE_BYTES;
  const controller = new AbortController();
  const timeoutErr = new ProtocolBridgeNetworkError("连接外部服务超时", "TIMEOUT");
  const timer = setTimeout(() => controller.abort(timeoutErr), timeoutMs);
  const signal = init.signal
    ? AbortSignal.any([init.signal, controller.signal])
    : controller.signal;
  let released = false;
  const releaseTimer = () => {
    if (!released) {
      released = true;
      clearTimeout(timer);
    }
  };
  try {
    const res = opts?.fetchImpl
      ? await opts.fetchImpl(url.toString(), { ...init, signal, redirect: "error" })
      : await defaultPublicHttpsFetch(url.toString(), { ...init, signal }, maxBytes);
    if (res.status >= 300 && res.status < 400) {
      void res.body?.cancel().catch(() => undefined);
      releaseTimer();
      throw new ProtocolBridgeNetworkError("不允许外部端点重定向 (3xx)", "BLOCKED_ENDPOINT");
    }
    let bodyConsumed = false;
    return {
      response: res,
      readText: async () => {
        bodyConsumed = true;
        try {
          return await readBoundedText(res, maxBytes, signal);
        } catch (err) {
          throw toTimeoutOrNetworkError(err, signal);
        } finally {
          releaseTimer();
        }
      },
      dispose: () => {
        releaseTimer();
        if (!bodyConsumed) {
          bodyConsumed = true;
          void res.body?.cancel().catch(() => undefined);
        }
      },
    };
  } catch (err) {
    releaseTimer();
    throw toTimeoutOrNetworkError(err, signal);
  }
}

async function readBoundedText(
  response: Response,
  maxBytes = PROTOCOL_BRIDGE_MAX_RESPONSE_BYTES,
  signal?: AbortSignal,
): Promise<string> {
  if (!response.body) return "";
  if (signal?.aborted) {
    void response.body.cancel(signal.reason).catch(() => undefined);
    throw signal.reason instanceof ProtocolBridgeNetworkError
      ? signal.reason
      : new ProtocolBridgeNetworkError("连接外部服务超时", "TIMEOUT");
  }
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  let onAbort: (() => void) | undefined;
  const abortPromise = signal
    ? new Promise<never>((_, reject) => {
        onAbort = () => {
          const err = signal.reason instanceof ProtocolBridgeNetworkError
            ? signal.reason
            : new ProtocolBridgeNetworkError("连接外部服务超时", "TIMEOUT");
          reject(err);
          void reader.cancel(err).catch(() => undefined);
        };
        signal.addEventListener("abort", onAbort, { once: true });
      })
    : null;
  try {
    while (true) {
      const { done, value } = abortPromise
        ? await Promise.race([reader.read(), abortPromise])
        : await reader.read();
      if (signal?.aborted) {
        throw toTimeoutOrNetworkError(signal.reason, signal);
      }
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        void reader.cancel().catch(() => undefined);
        throw new ProtocolBridgeNetworkError("响应内容超过 5 MB 上限", "PROTOCOL_ERROR");
      }
      chunks.push(value);
    }
  } finally {
    if (signal && onAbort) signal.removeEventListener("abort", onAbort);
    reader.releaseLock();
  }
  const buf = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    buf.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder("utf-8").decode(buf);
}

type JsonRpcMessage = {
  jsonrpc?: string;
  id?: string | number | null;
  result?: unknown;
  error?: { code?: number; message?: string };
};

function parseJsonRpcResponseBody(text: string, contentType: string, expectedId: string | number): JsonRpcMessage {
  const ct = contentType.toLowerCase();
  if (ct.includes("text/event-stream")) {
    const frames: JsonRpcMessage[] = [];
    for (const rawLine of text.split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line.startsWith("data:")) continue;
      const payload = line.slice(5).trim();
      if (!payload || payload === "[DONE]") continue;
      try {
        frames.push(JSON.parse(payload) as JsonRpcMessage);
      } catch {
        // Ignore non-JSON SSE heartbeat frames
      }
    }
    const matched = frames.find((f) => f.id === expectedId && (f.result !== undefined || f.error !== undefined));
    const fallback = frames.find((f) => f.result !== undefined || f.error !== undefined);
    const chosen = matched ?? fallback;
    if (!chosen) throw new ProtocolBridgeNetworkError("SSE 响应中未找到有效的 JSON-RPC 结果", "PROTOCOL_ERROR");
    return chosen;
  }
  try {
    return JSON.parse(text) as JsonRpcMessage;
  } catch {
    throw new ProtocolBridgeNetworkError("外部服务返回了非 JSON 响应", "PROTOCOL_ERROR");
  }
}

function authHeaders(bearerToken?: string): Record<string, string> {
  return bearerToken ? { authorization: `Bearer ${bearerToken}` } : {};
}

async function sendJsonRpc(
  endpointUrl: string,
  method: string,
  params: Record<string, unknown>,
  bearerToken?: string,
  sessionId?: string | null,
  opts?: ProtocolBridgeClientOptions,
): Promise<{ result: unknown; sessionId: string | null }> {
  const id = randomUUID();
  const headers: Record<string, string> = {
    "content-type": "application/json",
    accept: "application/json, text/event-stream",
    ...authHeaders(bearerToken),
    ...(sessionId ? { "mcp-session-id": sessionId } : {}),
  };
  const handle = await boundedFetch(
    endpointUrl,
    {
      method: "POST",
      headers,
      body: JSON.stringify({ jsonrpc: "2.0", id, method, params }),
    },
    opts,
  );
  let body: string;
  try {
    if (!handle.response.ok) {
      throw new ProtocolBridgeNetworkError(`外部服务返回 HTTP ${handle.response.status}`, "HTTP_ERROR");
    }
    body = await handle.readText();
  } finally {
    handle.dispose();
  }
  const nextSessionId = handle.response.headers.get("mcp-session-id") ?? sessionId ?? null;
  const message = parseJsonRpcResponseBody(body, handle.response.headers.get("content-type") ?? "", id);
  if (message.error) {
    throw new ProtocolBridgeNetworkError(
      message.error.message || `JSON-RPC 错误 (${message.error.code ?? -32000})`,
      "JSONRPC_ERROR",
      message.error.code,
    );
  }
  return { result: message.result, sessionId: nextSessionId };
}

async function sendJsonRpcNotification(
  endpointUrl: string,
  method: string,
  params: Record<string, unknown>,
  bearerToken?: string,
  sessionId?: string | null,
  opts?: ProtocolBridgeClientOptions,
): Promise<void> {
  await boundedFetch(
    endpointUrl,
    {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
        ...authHeaders(bearerToken),
        ...(sessionId ? { "mcp-session-id": sessionId } : {}),
      },
      body: JSON.stringify({ jsonrpc: "2.0", method, params }),
    },
    opts,
  )
    .then((handle) => handle.dispose())
    .catch(() => undefined);
}

export type McpResourceSummary = {
  uri: string;
  name: string;
  description?: string;
  mimeType?: string;
};

export type McpToolSummary = {
  name: string;
  description?: string;
};

export type McpProbeResult = {
  protocolVersion: string;
  serverName?: string;
  sessionId: string | null;
  resources: McpResourceSummary[];
  tools: McpToolSummary[];
};

async function initializeMcpSession(
  endpointUrl: string,
  bearerToken?: string,
  opts?: ProtocolBridgeClientOptions,
): Promise<{ protocolVersion: string; serverName?: string; sessionId: string | null }> {
  const init = await sendJsonRpc(
    endpointUrl,
    "initialize",
    {
      protocolVersion: "2025-06-18",
      capabilities: {},
      clientInfo: { name: "aistudy", version: "1.0.0" },
    },
    bearerToken,
    null,
    opts,
  );
  const resObj = (init.result && typeof init.result === "object" ? init.result : {}) as Record<string, unknown>;
  const serverInfo = (resObj.serverInfo && typeof resObj.serverInfo === "object" ? resObj.serverInfo : {}) as Record<string, unknown>;
  if (init.sessionId) {
    await sendJsonRpcNotification(endpointUrl, "notifications/initialized", {}, bearerToken, init.sessionId, opts);
  }
  return {
    protocolVersion: typeof resObj.protocolVersion === "string" ? resObj.protocolVersion : "2025-06-18",
    ...(typeof serverInfo.name === "string" ? { serverName: serverInfo.name } : {}),
    sessionId: init.sessionId,
  };
}

export async function probeAndListMcp(
  endpointUrl: string,
  bearerToken?: string,
  opts?: ProtocolBridgeClientOptions,
): Promise<McpProbeResult> {
  const session = await initializeMcpSession(endpointUrl, bearerToken, opts);
  let resources: McpResourceSummary[] = [];
  let tools: McpToolSummary[] = [];

  try {
    const r = await sendJsonRpc(endpointUrl, "resources/list", {}, bearerToken, session.sessionId, opts);
    const list = (r.result as { resources?: unknown[] } | undefined)?.resources;
    if (Array.isArray(list)) {
      resources = list
        .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === "object"))
        .filter((item) => typeof item.uri === "string" && typeof item.name === "string")
        .slice(0, 100)
        .map((item) => ({
          uri: String(item.uri),
          name: String(item.name),
          ...(typeof item.description === "string" ? { description: item.description.slice(0, 300) } : {}),
          ...(typeof item.mimeType === "string" ? { mimeType: item.mimeType } : {}),
        }));
    }
  } catch (err) {
    if (!(err instanceof ProtocolBridgeNetworkError && err.jsonRpcCode === -32601)) throw err;
  }

  try {
    const t = await sendJsonRpc(endpointUrl, "tools/list", {}, bearerToken, session.sessionId, opts);
    const list = (t.result as { tools?: unknown[] } | undefined)?.tools;
    if (Array.isArray(list)) {
      tools = list
        .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === "object"))
        .filter((item) => typeof item.name === "string")
        .slice(0, 64)
        .map((item) => ({
          name: String(item.name),
          ...(typeof item.description === "string" ? { description: item.description.slice(0, 300) } : {}),
        }));
    }
  } catch (err) {
    if (!(err instanceof ProtocolBridgeNetworkError && err.jsonRpcCode === -32601)) throw err;
  }

  return {
    protocolVersion: session.protocolVersion,
    ...(session.serverName ? { serverName: session.serverName } : {}),
    sessionId: session.sessionId,
    resources,
    tools,
  };
}

function extractMcpContentText(items: unknown): string {
  if (!Array.isArray(items)) return "";
  const parts: string[] = [];
  for (const item of items) {
    if (!item || typeof item !== "object") continue;
    const obj = item as Record<string, unknown>;
    if (typeof obj.text === "string" && obj.text.trim()) {
      parts.push(obj.text);
    } else if (typeof obj.blob === "string" && obj.blob.length > 0) {
      try {
        const decoded = Buffer.from(obj.blob, "base64").toString("utf8");
        if (decoded.trim()) parts.push(decoded);
      } catch {
        // Ignore undecodable binary blobs
      }
    } else if (obj.data !== undefined) {
      parts.push(JSON.stringify(obj.data, null, 2));
    }
  }
  return parts.join("\n\n").trim();
}

export async function readMcpMaterial(
  endpointUrl: string,
  input:
    | { mode: "resource"; uri: string; title?: string }
    | { mode: "tool"; toolName: string; args?: Record<string, unknown>; title?: string },
  bearerToken?: string,
  opts?: ProtocolBridgeClientOptions,
): Promise<{ title: string; markdown: string; mime: "text/markdown" }> {
  const session = await initializeMcpSession(endpointUrl, bearerToken, opts);
  const res =
    input.mode === "resource"
      ? await sendJsonRpc(endpointUrl, "resources/read", { uri: input.uri }, bearerToken, session.sessionId, opts)
      : await sendJsonRpc(
          endpointUrl,
          "tools/call",
          { name: input.toolName, arguments: input.args ?? {} },
          bearerToken,
          session.sessionId,
          opts,
        );
  const resObj = (res.result && typeof res.result === "object" ? res.result : {}) as Record<string, unknown>;
  if (resObj.isError === true) {
    const errDetail = extractMcpContentText(resObj.content ?? resObj.contents);
    throw new ProtocolBridgeNetworkError(
      errDetail ? `外部 MCP 工具执行失败：${errDetail.slice(0, 200)}` : "外部 MCP 工具执行返回错误",
      "PROTOCOL_ERROR",
    );
  }
  const markdown = extractMcpContentText(resObj.contents ?? resObj.content);
  if (!markdown) {
    throw new ProtocolBridgeNetworkError("外部 MCP 源未返回可导入的文本内容", "PROTOCOL_ERROR");
  }
  const fallbackTitle =
    input.mode === "resource"
      ? decodeURIComponent(input.uri.split("/").pop() || "MCP资料")
      : `MCP-${input.toolName}`;
  return {
    title: (input.title?.trim() || fallbackTitle).slice(0, 80),
    markdown,
    mime: "text/markdown",
  };
}

export type A2aAgentCardSummary = {
  name: string;
  description?: string;
  serviceUrl: string;
  skills: string[];
};

export async function discoverA2aAgent(
  baseUrl: string,
  bearerToken?: string,
  opts?: ProtocolBridgeClientOptions,
): Promise<A2aAgentCardSummary> {
  const base = assertProtocolBridgeEndpoint(baseUrl);
  const candidates = [
    new URL("/.well-known/agent-card.json", base.origin).toString(),
    new URL("/.well-known/agent.json", base.origin).toString(),
  ];
  const trimmedPath = base.pathname.replace(/\/+$/, "");
  // If user pasted the full card URL directly (`.json` or `/agent-card`), try it first.
  if (trimmedPath.endsWith(".json") || trimmedPath.endsWith("/agent-card")) {
    candidates.unshift(base.toString());
  } else if (trimmedPath && trimmedPath !== "/") {
    candidates.push(new URL(`${trimmedPath}/agent-card`, base.origin).toString());
  }

  let lastError: unknown;
  for (const cardUrl of [...new Set(candidates)]) {
    let handle: BoundedFetchHandle | null = null;
    try {
      handle = await boundedFetch(
        cardUrl,
        {
          method: "GET",
          headers: { accept: "application/json", ...authHeaders(bearerToken) },
        },
        opts,
      );
      if (handle.response.status === 404) continue;
      if (!handle.response.ok) {
        throw new ProtocolBridgeNetworkError(`获取 Agent Card 失败 (HTTP ${handle.response.status})`, "HTTP_ERROR");
      }
      const raw = JSON.parse(await handle.readText()) as Record<string, unknown>;
      const serviceUrlRaw = typeof raw.url === "string" ? raw.url : base.toString();
      const validatedServiceUrl = assertProtocolBridgeEndpoint(serviceUrlRaw).toString();
      const skills = Array.isArray(raw.skills)
        ? raw.skills
            .filter((s): s is Record<string, unknown> => Boolean(s && typeof s === "object"))
            .map((s) => (typeof s.name === "string" ? s.name : typeof s.id === "string" ? s.id : ""))
            .filter(Boolean)
            .slice(0, 64)
        : [];
      return {
        name: typeof raw.name === "string" && raw.name.trim() ? raw.name.trim().slice(0, 120) : "A2A Agent",
        ...(typeof raw.description === "string" ? { description: raw.description.slice(0, 400) } : {}),
        serviceUrl: validatedServiceUrl,
        skills,
      };
    } catch (err) {
      lastError = err;
      if (err instanceof ProtocolBridgeNetworkError && (err.code === "BLOCKED_ENDPOINT" || err.code === "TIMEOUT")) {
        throw err;
      }
    } finally {
      handle?.dispose();
    }
  }
  throw lastError instanceof Error
    ? lastError
    : new ProtocolBridgeNetworkError("未找到可用的 A2A Agent Card", "PROTOCOL_ERROR");
}

function extractA2aPartsText(parts: unknown): string {
  if (!Array.isArray(parts)) return "";
  const out: string[] = [];
  for (const part of parts) {
    if (!part || typeof part !== "object") continue;
    const obj = part as Record<string, unknown>;
    if (typeof obj.text === "string" && obj.text.trim()) out.push(obj.text);
    else if (obj.data !== undefined) out.push(JSON.stringify(obj.data, null, 2));
  }
  return out.join("\n\n").trim();
}

export async function sendA2aMaterialTask(
  serviceUrl: string,
  input: { prompt: string; courseContext?: string; title?: string },
  bearerToken?: string,
  opts?: ProtocolBridgeClientOptions,
): Promise<{ title: string; markdown: string }> {
  const text = input.courseContext?.trim()
    ? `${input.prompt.trim()}\n\n[课程背景]\n${input.courseContext.trim()}`
    : input.prompt.trim();
  const payload = {
    message: {
      role: "user",
      messageId: randomUUID(),
      parts: [{ kind: "text", text }],
    },
    configuration: { blocking: true },
  };
  let rpcRes: { result: unknown; sessionId: string | null };
  try {
    rpcRes = await sendJsonRpc(serviceUrl, "message/send", payload, bearerToken, null, opts);
  } catch (err) {
    if (err instanceof ProtocolBridgeNetworkError && err.jsonRpcCode === -32601) {
      rpcRes = await sendJsonRpc(serviceUrl, "tasks/send", payload, bearerToken, null, opts);
    } else {
      throw err;
    }
  }
  const obj = (rpcRes.result && typeof rpcRes.result === "object" ? rpcRes.result : {}) as Record<string, unknown>;
  const statusObj = obj.status && typeof obj.status === "object" ? (obj.status as Record<string, unknown>) : null;
  const state = typeof statusObj?.state === "string" ? statusObj.state.trim().toLowerCase() : null;
  if (state !== null && state !== "completed") {
    throw new ProtocolBridgeNetworkError(`外部 A2A 任务未成功完成（状态：${state}）`, "PROTOCOL_ERROR");
  }
  const artifactTexts: string[] = [];
  let artifactTitle = input.title?.trim() || "";
  if (Array.isArray(obj.artifacts)) {
    for (const artifact of obj.artifacts) {
      if (!artifact || typeof artifact !== "object") continue;
      const art = artifact as Record<string, unknown>;
      if (!artifactTitle && typeof art.name === "string" && art.name.trim()) {
        artifactTitle = art.name.trim();
      }
      const artText = extractA2aPartsText(art.parts);
      if (artText) artifactTexts.push(artText);
    }
  }
  let markdown = artifactTexts.join("\n\n").trim();
  if (!markdown) {
    const statusMsg = (obj.status as { message?: { parts?: unknown } } | undefined)?.message?.parts;
    markdown = extractA2aPartsText(statusMsg ?? obj.parts);
  }
  if (!markdown) {
    throw new ProtocolBridgeNetworkError("外部 A2A 助手未返回可导入的学习资料", "PROTOCOL_ERROR");
  }
  return {
    title: (artifactTitle || "A2A 研究资料").slice(0, 80),
    markdown,
  };
}
