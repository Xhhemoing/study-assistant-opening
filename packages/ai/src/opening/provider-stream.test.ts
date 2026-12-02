import { afterEach, describe, expect, it, vi } from "vitest";
import type { ProviderInput } from "@aistudy/contracts";
import { createOpeningProvider, openingProviderRequestBody } from "./provider";
import { LENGTH_TRUNCATION_NOTICE, onFailedResponseUsage, onThinkingDelta } from "./provider-stream";

const input: ProviderInput = { instruction: "Teach", text: "Explain", chunks: [], mode: "explain", maxOutputTokens: 100,
  mediaCapability: "text_only", imageParts: [], outputFormat: "markdown" };
const encoder = new TextEncoder();
const event = (value: unknown) => `data: ${JSON.stringify(value)}\r\n\r\n`;
const delta = (content: string) => event({ id: "stream-1", choices: [{ index: 0, delta: { content }, finish_reason: null }] });
const stop = event({ choices: [{ index: 0, delta: {}, finish_reason: "stop" }] });
const usage = event({ choices: [], usage: { prompt_tokens: 24, completion_tokens: 8 } });
const done = "data: [DONE]\r\n\r\n";
function harness(idleTimeoutMs = 60_000) {
  let controller!: ReadableStreamDefaultController<Uint8Array>;
  const cancel = vi.fn();
  const body = new ReadableStream<Uint8Array>({ start(value) { controller = value; }, cancel });
  const fetchImpl = vi.fn().mockResolvedValue(new Response(body, { headers: { "content-type": "text/event-stream" } }));
  const provider = createOpeningProvider({ baseUrl: "https://model.example", apiKey: "key", model: "model", fetchImpl, idleTimeoutMs });
  return { provider, cancel, fetchImpl, write: (value: string | Uint8Array) => controller.enqueue(typeof value === "string" ? encoder.encode(value) : value), close: () => controller.close() };
}
afterEach(() => vi.useRealTimers());

describe("direct Markdown streaming", () => {
  it("sends an unwrapped streaming request and decodes UTF-8, CRLF, multiline events and trailing usage", async () => {
    const h = harness(), received: string[] = [];
    const pending = h.provider.complete(input, undefined, async text => { received.push(text); });
    const raw = ": heartbeat\r\n\r\n" + delta("你好 **World**\n$1+1=2$")
      + "data: {\r\ndata: \"choices\": [{\"index\":0,\"delta\":{\"content\":\"!\"}}]}\r\n\r\n" + stop + usage + done;
    for (const byte of encoder.encode(raw)) h.write(new Uint8Array([byte]));
    const output = await pending;
    expect(received).toEqual(["你好 **World**\n$1+1=2$", "!"]);
    expect(output).toMatchObject({ text: received.join(""), requestId: "stream-1", inputTokens: 24, outputTokens: 8, candidates: [], citedChunkIds: [] });
    const request = JSON.parse(h.fetchImpl.mock.calls[0]![1].body);
    expect(request).toMatchObject({ stream: true, stream_options: { include_usage: true } });
    expect(request.response_format).toBeUndefined();
    expect(request.messages[0].content).toContain("直接输出 Markdown");
    expect(h.cancel).toHaveBeenCalledOnce();
  });

  it("preserves JSON/tool non-stream requests and leaves absent stream usage unknown", async () => {
    expect(openingProviderRequestBody({ ...input, outputFormat: "json" }, { model: "model" })).toMatchObject({ response_format: { type: "json_object" } });
    const h = harness();
    h.write(delta("answer") + stop + done);
    expect(await h.provider.complete(input)).toMatchObject({ text: "answer", inputTokens: null, outputTokens: null });
  });

  it.each([
    ["early EOF", delta("partial")],
    ["missing stop", delta("partial") + done],
    ["empty answer", stop + done],
    ["empty truncation", event({ choices: [{ index: 0, delta: {}, finish_reason: "length" }] }) + done],
    ["content filter", delta("partial") + event({ choices: [{ index: 0, delta: {}, finish_reason: "content_filter" }] }) + done],
    ["embedded rate limit", delta("partial") + event({ error: { code: 429, message: "late failure" } })],
    ["malformed event", "data: {bad}\n\n"],
    ["tool call", event({ choices: [{ index: 0, delta: { tool_calls: [{}] } }] })],
  ])("does not turn %s into a complete answer", async (_name, raw) => {
    const h = harness(); h.write(raw); h.close();
    await expect(h.provider.complete(input)).rejects.toMatchObject({ code: "PROVIDER_RESPONSE", requestSent: true });
  });

  it("treats a streamed refusal as a sent failure", async () => {
    const h = harness(); h.write(event({ choices: [{ index: 0, delta: { refusal: "refused" } }] }) + stop + done);
    await expect(h.provider.complete(input)).rejects.toMatchObject({ code: "PROVIDER_REFUSAL", requestSent: true });
    expect(h.cancel).toHaveBeenCalledOnce();
  });

  it("preserves terminal refusal usage when a zero trailer follows", async () => {
    const h = harness(), receipt = vi.fn();
    const deliver = Object.assign(vi.fn(), { [onFailedResponseUsage]: receipt });
    h.write(event({ id: "stream-1", choices: [{ index: 0, delta: { refusal: "refused" } }] })
      + event({ choices: [{ index: 0, delta: {}, finish_reason: "stop" }], usage: { prompt_tokens: 24, completion_tokens: 1100 } })
      + event({ choices: [], usage: { prompt_tokens: 24, completion_tokens: 0 } }) + done);
    await expect(h.provider.complete(input, undefined, deliver)).rejects.toMatchObject({ code: "PROVIDER_REFUSAL", requestSent: true });
    expect(receipt).toHaveBeenCalledExactlyOnceWith({ requestId: "stream-1", inputTokens: 24, outputTokens: 1100, cachedInputTokens: null });
  });

  it("drops oversized stream requestId values when reporting failed response usage", async () => {
    const h = harness(), receipt = vi.fn();
    const deliver = Object.assign(vi.fn(), { [onFailedResponseUsage]: receipt });
    h.write(event({ id: "x".repeat(201), choices: [{ index: 0, delta: { refusal: "refused" } }] })
      + event({ choices: [{ index: 0, delta: {}, finish_reason: "stop" }], usage: { prompt_tokens: 24, completion_tokens: 11 } })
      + done);
    await expect(h.provider.complete(input, undefined, deliver)).rejects.toMatchObject({ code: "PROVIDER_REFUSAL", requestSent: true });
    expect(receipt).toHaveBeenCalledExactlyOnceWith({ requestId: null, inputTokens: 24, outputTokens: 11, cachedInputTokens: null });
  });

  it.each([0, undefined])("leaves earlier interim usage unresolved when trailing text and a %s output count follow", async completionTokens => {
    const h = harness();
    h.write(delta("answer") + event({ choices: [], usage: { prompt_tokens: 24, completion_tokens: 1100 } })
      + delta("!") + stop + event({ choices: [], usage: { prompt_tokens: 0, completion_tokens: completionTokens } }) + done);
    await expect(h.provider.complete(input)).resolves.toMatchObject({
      text: "answer!", inputTokens: null, outputTokens: null, cachedInputTokens: null,
    });
  });

  it("leaves interim usage unresolved on normal completion when trailing text has no final usage", async () => {
    const h = harness();
    h.write(delta("answer") + event({ choices: [], usage: { prompt_tokens: 24, completion_tokens: 5 } })
      + delta(" more") + stop + done);
    await expect(h.provider.complete(input)).resolves.toMatchObject({
      text: "answer more", inputTokens: null, outputTokens: null, cachedInputTokens: null,
    });
  });

  it("leaves usage unresolved when a zero-output trailer follows non-empty streamed content", async () => {
    const h = harness();
    h.write(delta("answer") + stop + event({ choices: [], usage: { prompt_tokens: 24, completion_tokens: 0 } }) + done);
    await expect(h.provider.complete(input)).resolves.toMatchObject({
      text: "answer", inputTokens: null, outputTokens: null, cachedInputTokens: null,
    });
  });

  it("leaves usage unresolved when non-monotonic output counts follow trailing text", async () => {
    const h = harness();
    h.write(delta("answer") + event({ choices: [], usage: { prompt_tokens: 24, completion_tokens: 10 } })
      + delta("!") + stop + event({ choices: [], usage: { prompt_tokens: 24, completion_tokens: 5 } }) + done);
    await expect(h.provider.complete(input)).resolves.toMatchObject({
      text: "answer!", inputTokens: null, outputTokens: null, cachedInputTokens: null,
    });
  });

  it("leaves usage unresolved on normal completion when a frame after new content only repeats the previous output count", async () => {
    for (const includeUsageOnStop of [false, true]) {
      const h = harness();
      const tail = includeUsageOnStop
        ? event({ choices: [{ index: 0, delta: {}, finish_reason: "stop" }], usage: { prompt_tokens: 24, completion_tokens: 5 } }) + done
        : stop + event({ choices: [], usage: { prompt_tokens: 24, completion_tokens: 5 } }) + done;
      h.write(delta("answer") + event({ choices: [], usage: { prompt_tokens: 24, completion_tokens: 5 } })
        + delta(" more") + tail);
      await expect(h.provider.complete(input)).resolves.toMatchObject({
        text: "answer more", inputTokens: null, outputTokens: null, cachedInputTokens: null,
      });
    }
  });

  it("keeps identical repeated terminal summary usage valid when no new content arrived in between", async () => {
    const h = harness();
    h.write(delta("answer") + event({ choices: [], usage: { prompt_tokens: 24, completion_tokens: 8 } })
      + stop + event({ choices: [], usage: { prompt_tokens: 24, completion_tokens: 8 } }) + done);
    await expect(h.provider.complete(input)).resolves.toMatchObject({
      text: "answer", inputTokens: 24, outputTokens: 8, cachedInputTokens: null,
    });
  });

  it("does not validate repeated earlier partial usage on failure after more output arrives", async () => {
    const h = harness(), receipt = vi.fn();
    const deliver = Object.assign(vi.fn(), { [onFailedResponseUsage]: receipt });
    h.write(delta("partial") + event({ choices: [], usage: { prompt_tokens: 37, completion_tokens: 5 } })
      + delta(" more") + event({ choices: [{ index: 0, delta: {}, finish_reason: "content_filter" }] })
      + event({ choices: [], usage: { prompt_tokens: 37, completion_tokens: 5 } }) + done);
    await expect(h.provider.complete(input, undefined, deliver)).rejects.toMatchObject({ code: "PROVIDER_RESPONSE" });
    expect(receipt).not.toHaveBeenCalled();
  });

  it("accepts strictly larger usage after interim usage and additional content on completion and non-stop failure", async () => {
    const h1 = harness();
    h1.write(delta("answer") + event({ choices: [], usage: { prompt_tokens: 24, completion_tokens: 5 } })
      + delta(" more") + stop + event({ choices: [], usage: { prompt_tokens: 24, completion_tokens: 12 } }) + done);
    await expect(h1.provider.complete(input)).resolves.toMatchObject({
      text: "answer more", inputTokens: 24, outputTokens: 12, cachedInputTokens: null,
    });

    const h2 = harness(), receipt = vi.fn();
    const deliver = Object.assign(vi.fn(), { [onFailedResponseUsage]: receipt });
    h2.write(delta("partial") + event({ choices: [], usage: { prompt_tokens: 37, completion_tokens: 5 } })
      + delta(" more") + event({ choices: [{ index: 0, delta: {}, finish_reason: "content_filter" }] })
      + event({ choices: [], usage: { prompt_tokens: 37, completion_tokens: 11 } }) + done);
    await expect(h2.provider.complete(input, undefined, deliver)).rejects.toMatchObject({ code: "PROVIDER_RESPONSE" });
    expect(receipt).toHaveBeenCalledExactlyOnceWith({ requestId: "stream-1", inputTokens: 37, outputTokens: 11, cachedInputTokens: null });
  });

  it("does not validate earlier partial usage on failure when a zero-count trailer follows more output", async () => {
    const h = harness(), receipt = vi.fn();
    const deliver = Object.assign(vi.fn(), { [onFailedResponseUsage]: receipt });
    h.write(delta("partial") + event({ choices: [], usage: { prompt_tokens: 37, completion_tokens: 1 } })
      + delta(" more") + event({ choices: [{ index: 0, delta: {}, finish_reason: "content_filter" }] })
      + event({ choices: [], usage: { prompt_tokens: 0, completion_tokens: 0 } }) + done);
    await expect(h.provider.complete(input, undefined, deliver)).rejects.toMatchObject({ code: "PROVIDER_RESPONSE" });
    expect(receipt).not.toHaveBeenCalled();
  });

  it.each(["one chunk", "two chunks"])("preserves non-empty answers and settles usage on finish_reason length (%s)", async chunks => {
    const h = harness(), receipt = vi.fn();
    const truncated = delta("partial") + event({ choices: [{ index: 0, delta: { content: " tail" }, finish_reason: "length" }] });
    const trailer = event({ choices: [], usage: { prompt_tokens: 37, completion_tokens: 11 } }) + done;
    if (chunks === "one chunk") h.write(truncated + trailer);
    else { h.write(truncated); h.write(trailer); }
    h.close();
    const deliver = Object.assign(vi.fn(), { [onFailedResponseUsage]: receipt });
    await expect(h.provider.complete(input, undefined, deliver)).resolves.toMatchObject({
      text: `partial tail${LENGTH_TRUNCATION_NOTICE}`,
      requestId: "stream-1",
      inputTokens: 37,
      outputTokens: 11,
      cachedInputTokens: null,
    });
    expect(receipt).not.toHaveBeenCalled();
    expect(deliver.mock.calls).toEqual([["partial"], [" tail"], [LENGTH_TRUNCATION_NOTICE]]);
  });

  it("rejects empty-text finish_reason length (even after reasoning tokens) and collects failed usage", async () => {
    const h = harness(), receipt = vi.fn(), thinking: string[] = [];
    const deliver = Object.assign(vi.fn(), {
      [onFailedResponseUsage]: receipt,
      [onThinkingDelta]: (chunk: string) => { thinking.push(chunk); },
    });
    h.write(event({ id: "stream-1", choices: [{ index: 0, delta: { reasoning_content: "deep thought" }, finish_reason: null }] })
      + event({ choices: [{ index: 0, delta: {}, finish_reason: "length" }] })
      + event({ choices: [], usage: { prompt_tokens: 40, completion_tokens: 2048 } }) + done);
    await expect(h.provider.complete(input, undefined, deliver)).rejects.toMatchObject({ code: "PROVIDER_RESPONSE" });
    expect(thinking).toEqual(["deep thought"]);
    expect(deliver).not.toHaveBeenCalled();
    expect(receipt).toHaveBeenCalledExactlyOnceWith({ requestId: "stream-1", inputTokens: 40, outputTokens: 2048, cachedInputTokens: null });
  });

  it("streams reasoning_content, reasoning, and split inline <think> blocks to onThinkingDelta without polluting answer text", async () => {
    const h1 = harness(), thinking1: string[] = [], text1: string[] = [];
    h1.write(
      event({ id: "stream-r1", choices: [{ index: 0, delta: { reasoning_content: "先看条件。" }, finish_reason: null }] })
      + event({ choices: [{ index: 0, delta: { reasoning: "再推导。" }, finish_reason: null }] })
      + delta("结论：a < b。")
      + stop + usage + done,
    );
    const out1 = await h1.provider.complete(input, undefined, chunk => { text1.push(chunk); }, chunk => { thinking1.push(chunk); });
    expect(thinking1).toEqual(["先看条件。", "再推导。"]);
    expect(text1).toEqual(["结论：a < b。"]);
    expect(out1.text).toBe("结论：a < b。");

    const h2 = harness(), thinking2: string[] = [], text2: string[] = [];
    const onDelta2 = Object.assign((chunk: string) => { text2.push(chunk); }, {
      [onThinkingDelta]: (chunk: string) => { thinking2.push(chunk); },
    });
    h2.write(
      delta("<") + delta("thi") + delta("nk>第一步") + delta("验证</th") + delta("ink>\n\n最终") + delta("答案 a <") + delta(" b")
      + stop + usage + done,
    );
    const out2 = await h2.provider.complete(input, undefined, onDelta2);
    expect(thinking2.join("")).toBe("第一步验证");
    expect(text2.join("")).toBe("最终答案 a < b");
    expect(out2.text).toBe("最终答案 a < b");
  });

  it("keeps literal <think> tags mid-answer verbatim once visible prose has started", async () => {
    const h = harness(), thinking: string[] = [], text: string[] = [];
    const onDelta = Object.assign((chunk: string) => { text.push(chunk); }, {
      [onThinkingDelta]: (chunk: string) => { thinking.push(chunk); },
    });
    h.write(
      delta("在提示词中可以用 ")
      + delta("`<think>`思考内容`</think>`")
      + delta(" 或 <think>字面标签</think> 来演示格式。")
      + stop + usage + done,
    );
    const out = await h.provider.complete(input, undefined, onDelta);
    expect(thinking).toEqual([]);
    expect(text.join("")).toBe("在提示词中可以用 `<think>`思考内容`</think>` 或 <think>字面标签</think> 来演示格式。");
    expect(out.text).toBe("在提示词中可以用 `<think>`思考内容`</think>` 或 <think>字面标签</think> 来演示格式。");
  });

  it("fails closed on unclosed leading <think> and still reports valid failed usage", async () => {
    const h = harness(), receipt = vi.fn(), thinking: string[] = [], text: string[] = [];
    const deliver = Object.assign((chunk: string) => { text.push(chunk); }, {
      [onFailedResponseUsage]: receipt,
      [onThinkingDelta]: (chunk: string) => { thinking.push(chunk); },
    });
    h.write(
      delta("<think>尚未闭合的思考过程")
      + event({ choices: [{ index: 0, delta: {}, finish_reason: "stop" }] })
      + event({ choices: [], usage: { prompt_tokens: 55, completion_tokens: 19 } })
      + done,
    );
    await expect(h.provider.complete(input, undefined, deliver)).rejects.toMatchObject({ code: "PROVIDER_RESPONSE" });
    expect(thinking.join("")).toBe("尚未闭合的思考过程");
    expect(text).toEqual([]);
    expect(receipt).toHaveBeenCalledExactlyOnceWith({ requestId: "stream-1", inputTokens: 55, outputTokens: 19, cachedInputTokens: null });
  });

  it("reports valid monotonic usage observed before a non-stop failure even without a second trailer", async () => {
    const h = harness(), receipt = vi.fn();
    const deliver = Object.assign(vi.fn(), { [onFailedResponseUsage]: receipt });
    h.write(
      delta("partial")
      + event({ choices: [], usage: { prompt_tokens: 41, completion_tokens: 13 } })
      + event({ choices: [{ index: 0, delta: {}, finish_reason: "content_filter" }] })
      + done,
    );
    await expect(h.provider.complete(input, undefined, deliver)).rejects.toMatchObject({ code: "PROVIDER_RESPONSE" });
    expect(receipt).toHaveBeenCalledExactlyOnceWith({ requestId: "stream-1", inputTokens: 41, outputTokens: 13, cachedInputTokens: null });
  });

  it("discards interim usage when the stream produces more text before EOF", async () => {
    const h = harness(), receipt = vi.fn();
    h.write(delta("partial") + event({ choices: [], usage: { prompt_tokens: 37, completion_tokens: 1 } }) + delta(" additional output"));
    h.close();
    const deliver = Object.assign(vi.fn(), { [onFailedResponseUsage]: receipt });
    await expect(h.provider.complete(input, undefined, deliver)).rejects.toMatchObject({ code: "PROVIDER_RESPONSE" });
    expect(receipt).not.toHaveBeenCalled();
  });

  it("cancels the body when delivering a delta fails", async () => {
    const h = harness(); h.write(delta("partial"));
    await expect(h.provider.complete(input, undefined, async () => { throw new Error("Redis unavailable"); }))
      .rejects.toMatchObject({ code: "PROVIDER_RESPONSE", requestSent: true });
    expect(h.cancel).toHaveBeenCalledOnce();
  });

  it("resets the 60-second idle deadline for arriving bytes, even before a full SSE event", async () => {
    vi.useFakeTimers();
    const h = harness(), received: string[] = [];
    const pending = h.provider.complete(input, undefined, text => { received.push(text); });
    await vi.advanceTimersByTimeAsync(59_000);
    h.write("data: "); await vi.advanceTimersByTimeAsync(59_000);
    h.write(delta("answer").slice(6)); await vi.advanceTimersByTimeAsync(59_000);
    h.write(stop + usage + done);
    expect(await pending).toMatchObject({ text: "answer", outputTokens: 8 });
    expect(received).toEqual(["answer"]);
  });

  it("times out stalled streams and stalled async delivery without returning partial success", async () => {
    vi.useFakeTimers();
    for (const stallCallback of [false, true]) {
      const h = harness();
      const pending = h.provider.complete(input, undefined, stallCallback ? () => new Promise<void>(() => undefined) : undefined);
      const failed = expect(pending).rejects.toMatchObject({ code: "PROVIDER_TIMEOUT", requestSent: true });
      h.write(delta("partial")); await vi.advanceTimersByTimeAsync(60_000);
      await failed;
      expect(h.cancel).toHaveBeenCalledOnce();
    }
  });

  it("distinguishes caller cancellation after a partial answer from idle timeout", async () => {
    const h = harness(), caller = new AbortController();
    h.write(delta("partial"));
    const pending = h.provider.complete(input, caller.signal, () => caller.abort());
    await expect(pending).rejects.toMatchObject({ code: "PROVIDER_ABORTED", requestSent: true });
    expect(h.cancel).toHaveBeenCalledOnce();
  });

  it("extracts cachedInputTokens from prompt_tokens_details and prompt_cache_hit_tokens in SSE usage", async () => {
    const h1 = harness();
    h1.write(delta("answer") + stop + event({
      choices: [],
      usage: { prompt_tokens: 100, completion_tokens: 12, prompt_tokens_details: { cached_tokens: 80 } },
    }) + done);
    await expect(h1.provider.complete(input)).resolves.toMatchObject({
      text: "answer",
      inputTokens: 100,
      outputTokens: 12,
      cachedInputTokens: 80,
    });

    const h2 = harness();
    h2.write(delta("answer") + stop + event({
      choices: [],
      usage: { prompt_tokens: 100, completion_tokens: 12, prompt_cache_hit_tokens: 64 },
    }) + done);
    await expect(h2.provider.complete(input)).resolves.toMatchObject({
      text: "answer",
      inputTokens: 100,
      outputTokens: 12,
      cachedInputTokens: 64,
    });
  });

  it("clamps streamed cached tokens to prompt_tokens and leaves absent cached usage null", async () => {
    const h1 = harness();
    h1.write(delta("answer") + stop + event({
      choices: [],
      usage: { prompt_tokens: 50, completion_tokens: 10, prompt_tokens_details: { cached_tokens: 99 } },
    }) + done);
    await expect(h1.provider.complete(input)).resolves.toMatchObject({
      inputTokens: 50,
      outputTokens: 10,
      cachedInputTokens: 50,
    });

    const h2 = harness();
    h2.write(delta("answer") + stop + done);
    await expect(h2.provider.complete(input)).resolves.toMatchObject({
      inputTokens: null,
      outputTokens: null,
      cachedInputTokens: null,
    });
  });

  it("retains earlier non-null usage fields across split SSE usage chunks and clamps against final prompt_tokens", async () => {
    const h1 = harness();
    h1.write(
      delta("answer")
      + event({ choices: [], usage: { prompt_tokens: 120, prompt_tokens_details: { cached_tokens: 96 } } })
      + stop
      + event({ choices: [], usage: { completion_tokens: 18 } })
      + done,
    );
    await expect(h1.provider.complete(input)).resolves.toMatchObject({
      text: "answer",
      inputTokens: 120,
      outputTokens: 18,
      cachedInputTokens: 96,
    });

    const h2 = harness();
    h2.write(
      delta("answer")
      + event({ choices: [], usage: { prompt_tokens_details: { cached_tokens: 90 } } })
      + stop
      + event({ choices: [], usage: { prompt_tokens: 50, completion_tokens: 10 } })
      + done,
    );
    await expect(h2.provider.complete(input)).resolves.toMatchObject({
      text: "answer",
      inputTokens: 50,
      outputTokens: 10,
      cachedInputTokens: 50,
    });

    const h3 = harness();
    h3.write(
      delta("answer")
      + event({ choices: [], usage: { prompt_tokens: 50 } })
      + event({ choices: [], usage: { prompt_tokens_details: { cached_tokens: 90 } } })
      + stop
      + event({ choices: [], usage: { prompt_tokens: 120, completion_tokens: 10 } })
      + done,
    );
    await expect(h3.provider.complete(input)).resolves.toMatchObject({
      text: "answer",
      inputTokens: 120,
      outputTokens: 10,
      cachedInputTokens: 90,
    });

    const h4 = harness();
    h4.write(
      delta("answer")
      + event({ choices: [], usage: { prompt_tokens: 50, prompt_tokens_details: { cached_tokens: 90 } } })
      + stop
      + event({ choices: [], usage: { prompt_tokens: 120, completion_tokens: 10 } })
      + done,
    );
    await expect(h4.provider.complete(input)).resolves.toMatchObject({
      text: "answer",
      inputTokens: 120,
      outputTokens: 10,
      cachedInputTokens: 90,
    });
  });

  it.each([{ prompt: 120, cached: 96, trailer: 0 }, { prompt: 120, cached: 96, trailer: 30 },
    { prompt: 0, cached: 0, trailer: 0 }])("keeps prompt $prompt and cached $cached when a trailer reports $trailer",
  async ({ prompt, cached, trailer }) => {
    const h = harness();
    h.write(event({ choices: [], usage: { prompt_tokens: prompt, prompt_cache_hit_tokens: cached } })
      + delta("answer") + stop
      + event({ choices: [], usage: { prompt_tokens: trailer, prompt_cache_hit_tokens: trailer, completion_tokens: 18 } })
      + done);
    await expect(h.provider.complete(input)).resolves.toMatchObject({ inputTokens: prompt, cachedInputTokens: cached, outputTokens: 18 });
  });

  it.each([
    ["negative cached_tokens", { prompt_tokens: 24, completion_tokens: 8, prompt_tokens_details: { cached_tokens: -1 } }],
    ["float cached_tokens", { prompt_tokens: 24, completion_tokens: 8, prompt_tokens_details: { cached_tokens: 1.5 } }],
    ["string cached_tokens", { prompt_tokens: 24, completion_tokens: 8, prompt_tokens_details: { cached_tokens: "10" } }],
    ["non-object prompt_tokens_details", { prompt_tokens: 24, completion_tokens: 8, prompt_tokens_details: "bad" }],
    ["negative prompt_cache_hit_tokens", { prompt_tokens: 24, completion_tokens: 8, prompt_cache_hit_tokens: -3 }],
  ])("rejects malformed streamed cached usage (%s)", async (_name, badUsage) => {
    const h = harness();
    h.write(delta("answer") + stop + event({ choices: [], usage: badUsage }) + done);
    await expect(h.provider.complete(input)).rejects.toMatchObject({ code: "PROVIDER_RESPONSE", requestSent: true });
  });
});
