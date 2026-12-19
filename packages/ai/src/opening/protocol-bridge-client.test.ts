import { describe, expect, it, vi } from "vitest";
import {
  assertProtocolBridgeEndpoint,
  discoverA2aAgent,
  probeAndListMcp,
  readMcpMaterial,
  sendA2aMaterialTask,
} from "./protocol-bridge-client";

describe("protocol-bridge-client SSRF & protocol handling", () => {
  it("blocks localhost, metadata IP, HTTP, and 3xx redirects before opening a socket", async () => {
    vi.stubEnv("OPENING_PROVIDER_ALLOW_LOCAL", "1");
    const fetchImpl = vi.fn();
    try {
      await expect(probeAndListMcp("http://127.0.0.1:3000/mcp", undefined, { fetchImpl })).rejects.toThrow(/HTTPS|本地|私有/);
      await expect(probeAndListMcp("https://169.254.169.254/mcp", undefined, { fetchImpl })).rejects.toThrow(/私有|本地/);
      await expect(probeAndListMcp("https://localhost:3000/mcp", undefined, { fetchImpl })).rejects.toThrow(/本地/);
      expect(() => assertProtocolBridgeEndpoint("https://[::1]/mcp")).toThrow();
      expect(fetchImpl).not.toHaveBeenCalled();

      fetchImpl.mockResolvedValueOnce(new Response(null, { status: 302, headers: { location: "https://evil.example" } }));
      await expect(probeAndListMcp("https://docs.example.com/mcp", undefined, { fetchImpl })).rejects.toThrow(/重定向/);
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("handles MCP Streamable HTTP session, SSE frames, -32601 tolerance, and blob decoding", async () => {
    const seenHeaders: Array<string | null> = [];
    const fetchImpl = vi.fn(async (_url: string, init?: RequestInit) => {
      const headers = new Headers(init?.headers);
      seenHeaders.push(headers.get("mcp-session-id"));
      const body = JSON.parse(String(init?.body)) as { id?: string; method: string };
      if (body.method === "initialize") {
        return new Response(
          JSON.stringify({ jsonrpc: "2.0", id: body.id, result: { protocolVersion: "2025-06-18", serverInfo: { name: "notion-mcp" } } }),
          { status: 200, headers: { "content-type": "application/json", "mcp-session-id": "sess-1" } },
        );
      }
      if (body.method === "notifications/initialized") {
        return new Response(null, { status: 202 });
      }
      if (body.method === "resources/list") {
        const sse = `data: ${JSON.stringify({ jsonrpc: "2.0", id: body.id, result: { resources: [{ uri: "notion://1", name: "Calculus" }] } })}\n\n`;
        return new Response(sse, { status: 200, headers: { "content-type": "text/event-stream" } });
      }
      if (body.method === "tools/list") {
        return new Response(
          JSON.stringify({ jsonrpc: "2.0", id: body.id, error: { code: -32601, message: "not supported" } }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      if (body.method === "resources/read") {
        const encoded = Buffer.from("# Limit Proof", "utf8").toString("base64");
        return new Response(
          JSON.stringify({ jsonrpc: "2.0", id: body.id, result: { contents: [{ blob: encoded }] } }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      return new Response("{}", { status: 404 });
    });

    const probe = await probeAndListMcp("https://docs.example.com/mcp", "tok", { fetchImpl });
    expect(probe.serverName).toBe("notion-mcp");
    expect(probe.resources).toEqual([{ uri: "notion://1", name: "Calculus" }]);
    expect(probe.tools).toEqual([]);
    expect(seenHeaders.slice(1).every((h) => h === "sess-1")).toBe(true);

    const mat = await readMcpMaterial("https://docs.example.com/mcp", { mode: "resource", uri: "notion://1" }, "tok", { fetchImpl });
    expect(mat.markdown).toBe("# Limit Proof");
  });

  it("discovers A2A agent cards with fallback and falls back from message/send to tasks/send", async () => {
    const fetchImpl = vi.fn(async (url: string, init?: RequestInit) => {
      if (url.endsWith("/.well-known/agent-card.json")) return new Response(null, { status: 404 });
      if (url.endsWith("/.well-known/agent.json")) {
        return new Response(
          JSON.stringify({ name: "DeepResearch", url: "https://agent.example.com/rpc", skills: [{ name: "summarize" }] }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      const body = JSON.parse(String(init?.body)) as { id: string; method: string };
      if (body.method === "message/send") {
        return new Response(
          JSON.stringify({ jsonrpc: "2.0", id: body.id, error: { code: -32601, message: "unsupported" } }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      return new Response(
        JSON.stringify({
          jsonrpc: "2.0",
          id: body.id,
          result: { artifacts: [{ name: "Taylor Notes", parts: [{ kind: "text", text: "Taylor series summary" }] }] },
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    });

    const card = await discoverA2aAgent("https://agent.example.com", undefined, { fetchImpl });
    expect(card.name).toBe("DeepResearch");
    expect(card.serviceUrl).toBe("https://agent.example.com/rpc");

    const task = await sendA2aMaterialTask(card.serviceUrl, { prompt: "Summarize Taylor" }, undefined, { fetchImpl });
    expect(task).toEqual({ title: "Taylor Notes", markdown: "Taylor series summary" });
  });

  it("rejects MCP isError results and non-completed A2A task states", async () => {
    const mcpFetch = vi.fn(async (_url: string, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body)) as { id?: string; method: string };
      if (body.method === "initialize") return new Response(JSON.stringify({ jsonrpc: "2.0", id: body.id, result: { protocolVersion: "2025-06-18" } }), { status: 200, headers: { "content-type": "application/json" } });
      if (body.method === "notifications/initialized") return new Response(null, { status: 202 });
      return new Response(JSON.stringify({ jsonrpc: "2.0", id: body.id, result: { isError: true, content: [{ text: "boom" }] } }), { status: 200, headers: { "content-type": "application/json" } });
    });
    await expect(readMcpMaterial("https://docs.example.com/mcp", { mode: "tool", toolName: "fetch" }, undefined, { fetchImpl: mcpFetch })).rejects.toThrow(/boom/);

    const a2aFetch = vi.fn(async (_url: string, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body)) as { id: string };
      return new Response(JSON.stringify({ jsonrpc: "2.0", id: body.id, result: { status: { state: "failed", message: { parts: [{ kind: "text", text: "error text" }] } } } }), { status: 200, headers: { "content-type": "application/json" } });
    });
    await expect(sendA2aMaterialTask("https://agent.example.com/rpc", { prompt: "x" }, undefined, { fetchImpl: a2aFetch })).rejects.toThrow(/failed/);
  });

  it("discovers /agent-card directly and aborts stalled body streams within timeoutMs", async () => {
    const directCardFetch = vi.fn(async (url: string) => {
      if (url === "https://peer.example.com/api/opening/a2a/agent-card") {
        return new Response(JSON.stringify({ name: "AIstudy Learning Workspace", url: "https://peer.example.com/api/opening/a2a", skills: [{ id: "s1", name: "Import" }] }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      return new Response("not found", { status: 404 });
    });
    const card = await discoverA2aAgent("https://peer.example.com/api/opening/a2a/agent-card", undefined, { fetchImpl: directCardFetch });
    expect(card.name).toBe("AIstudy Learning Workspace");
    expect(directCardFetch).toHaveBeenCalledTimes(1);

    let cancelled = false;
    const stalledBodyFetch = vi.fn(async () => {
      const stream = new ReadableStream<Uint8Array>({
        start() { /* headers returned immediately, body never arrives */ },
        cancel() { cancelled = true; },
      });
      return new Response(stream, { status: 200, headers: { "content-type": "application/json" } });
    });
    await expect(
      sendA2aMaterialTask("https://agent.example.com/rpc", { prompt: "x" }, undefined, { fetchImpl: stalledBodyFetch, timeoutMs: 25 }),
    ).rejects.toMatchObject({ code: "TIMEOUT" });
    expect(cancelled).toBe(true);
  });
});
