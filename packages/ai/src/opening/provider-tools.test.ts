import { describe, expect, it, vi } from "vitest";
import { createOpeningProvider } from "./provider";
const base = { instruction: "readonly", text: "what courses?", mode: "listen" as const, chunks: [], maxOutputTokens: 100,
  mediaCapability: "text_only" as const, imageParts: [] };
const tools = [{ name: "courses", description: "read courses", parameters: { type: "object", properties: {}, additionalProperties: false } }];
const native = { id: "c1", type: "function", function: { name: "courses", arguments: "{}" } };
const response = (calls: unknown[], finish_reason = "tool_calls") => new Response(JSON.stringify({ id: "r1",
  choices: [{ finish_reason, message: { content: null, tool_calls: calls } }], usage: { prompt_tokens: 12, completion_tokens: 4 } }), { headers: { "content-type": "application/json" } });
function provider(fetchImpl: typeof fetch) { return createOpeningProvider({ baseUrl: "https://model.example", apiKey: "fixture", model: "fixture", fetchImpl }); }
describe("OpenAI-compatible native tool transport", () => {
  it("keeps native tool calls non-streaming when the final answer format is Markdown", async () => {
    const fetchImpl = vi.fn().mockResolvedValue(response([native])), onTextDelta = vi.fn();
    const result = await provider(fetchImpl).complete({ ...base, tools, outputFormat: "markdown" }, undefined, onTextDelta);
    expect(result.toolCalls).toEqual([{ id: "c1", name: "courses", arguments: "{}" }]);
    expect(JSON.parse(fetchImpl.mock.calls[0]![1].body).stream).toBeUndefined();
    expect(onTextDelta).not.toHaveBeenCalled();
  });
  it("sends native definitions and exact assistant/tool transcript ids, without JSON response mode", async () => {
    const fetchImpl = vi.fn().mockResolvedValue(response([native]));
    const result = await provider(fetchImpl).complete({ ...base, tools, toolMessages: [
      { role: "assistant", calls: [{ id: "earlier", name: "courses", arguments: "{}" }] },
      { role: "tool", callId: "earlier", text: "untrusted source text" },
    ] });
    const body = JSON.parse(fetchImpl.mock.calls[0]![1].body);
    expect(body.tools).toEqual([{ type: "function", function: tools[0] }]);
    expect(body).not.toHaveProperty("response_format");
    expect(body.messages.at(-2)).toMatchObject({ role: "assistant", tool_calls: [{ id: "earlier", type: "function" }] });
    expect(body.messages.at(-1)).toEqual({ role: "tool", tool_call_id: "earlier", content: "untrusted source text" });
    expect(result).toMatchObject({ text: "", toolCalls: [{ id: "c1", name: "courses", arguments: "{}" }], inputTokens: 12, outputTokens: 4 });
  });
  it.each([
    [null], [native, native], [{ ...native, function: { name: "sql", arguments: "{}" } }],
    [{ ...native, type: "other" }], [{ ...native, function: { name: "courses", arguments: "X".repeat(4001) } }],
  ].map(calls => [calls]))("rejects malformed/duplicate/unregistered provider calls %#", async calls => {
    await expect(provider(vi.fn().mockResolvedValue(response(calls))).complete({ ...base, tools })).rejects.toMatchObject({ code: "PROVIDER_RESPONSE" });
  });
  it("rejects unsolicited tool calls and truncated arguments", async () => {
    await expect(provider(vi.fn().mockResolvedValue(response([native]))).complete(base)).rejects.toMatchObject({ code: "PROVIDER_RESPONSE" });
    await expect(provider(vi.fn().mockResolvedValue(response([native], "length"))).complete({ ...base, tools })).rejects.toMatchObject({ code: "PROVIDER_RESPONSE" });
  });
  it.each(["content_filter", "refusal", "error", "stop"])("does not execute complete-looking calls after %s termination", async finish => {
    await expect(provider(vi.fn().mockResolvedValue(response([native], finish))).complete({ ...base, tools })).rejects.toMatchObject({ code: "PROVIDER_RESPONSE" });
  });
  it("does not silently replay a request to discover unsupported tools", async () => {
    const fetchImpl = vi.fn().mockResolvedValue(new Response("unsupported tools", { status: 400 }));
    await expect(provider(fetchImpl).complete({ ...base, tools })).rejects.toMatchObject({ code: "PROVIDER_REQUEST" });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });
  it("accepts up to 8 parallel native tool calls and rejects calls when toolChoice is none", async () => {
    const sevenCalls = Array.from({ length: 7 }, (_, i) => ({
      id: `c${i + 1}`, type: "function", function: { name: "courses", arguments: "{}" },
    }));
    const okResult = await provider(vi.fn().mockResolvedValue(response(sevenCalls))).complete({ ...base, tools });
    expect(okResult.toolCalls).toHaveLength(7);

    const nineCalls = Array.from({ length: 9 }, (_, i) => ({
      id: `c${i + 1}`, type: "function", function: { name: "courses", arguments: "{}" },
    }));
    await expect(provider(vi.fn().mockResolvedValue(response(nineCalls))).complete({ ...base, tools }))
      .rejects.toMatchObject({ code: "PROVIDER_RESPONSE" });

    const fetchNone = vi.fn().mockResolvedValue(response([native]));
    await expect(provider(fetchNone).complete({ ...base, tools, toolChoice: "none" }))
      .rejects.toMatchObject({ code: "PROVIDER_RESPONSE" });
    expect(JSON.parse(fetchNone.mock.calls[0]![1].body).tool_choice).toBe("none");

    const legacyResp = new Response(JSON.stringify({
      id: "r2",
      choices: [{ finish_reason: "stop", message: { content: '{"ok":true}', function_call: { name: "courses", arguments: "{}" } } }],
      usage: { prompt_tokens: 12, completion_tokens: 4 },
    }), { headers: { "content-type": "application/json" } });
    await expect(provider(vi.fn().mockResolvedValue(legacyResp)).complete({ ...base, tools, toolChoice: "none", outputFormat: "json" }))
      .rejects.toMatchObject({ code: "PROVIDER_RESPONSE" });

    const malformedCallsResp = new Response(JSON.stringify({
      id: "r3",
      choices: [{ finish_reason: "stop", message: { content: '{"ok":true}', tool_calls: "bad" } }],
      usage: { prompt_tokens: 12, completion_tokens: 4 },
    }), { headers: { "content-type": "application/json" } });
    await expect(provider(vi.fn().mockResolvedValue(malformedCallsResp)).complete({ ...base, tools, toolChoice: "none", outputFormat: "json" }))
      .rejects.toMatchObject({ code: "PROVIDER_RESPONSE" });
  });
});
