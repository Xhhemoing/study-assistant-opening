import { describe, expect, it, vi } from "vitest";
import {
  ledgerActionForProviderError,
  runBudgetedCall,
  settleCentsForActual,
  isPostProviderFailure,
} from "./budgeted-call";
import { createOpeningProvider, OpeningProviderError } from "./provider";
import type { ProviderInput, ProviderOutput } from "@aistudy/contracts";

const output: ProviderOutput = {
  text: "ok",
  citedChunkIds: [],
  requestId: null,
  candidates: [],
  inputTokens: 1,
  outputTokens: 1,
};

type FakeRepo = {
  reserved: { requestId: string; amountCents: number; purpose?: string }[];
  released: string[];
  settled: { reservationId: string; actualCents: number }[];
  unknowns: string[];
  overages: { reservationId: string; reservedCents: number; actualCents: number; settledCents: number }[];
};

function fakeBudget() {
  const repo: FakeRepo = { reserved: [], released: [], settled: [], unknowns: [], overages: [] };
  return {
    repo,
    api: {
      reserve: async (input: { requestId: string; amountCents: number; purpose: string }) => {
        const existing = repo.reserved.find((r) => r.requestId === input.requestId);
        if (existing) {
          return { id: `res-${repo.reserved.indexOf(existing) + 1}` };
        }
        repo.reserved.push(input);
        return { id: `res-${repo.reserved.length}` };
      },
      release: async (requestId: string) => {
        repo.released.push(requestId);
      },
      settle: async (reservationId: string, actualCents: number) => {
        repo.settled.push({ reservationId, actualCents });
      },
      claimExecution: async () => true, markUnknown: async (reservationId: string) => {
        repo.unknowns.push(reservationId);
      },
      noteOverage: async (audit: FakeRepo["overages"][number]) => {
        repo.overages.push(audit);
      },
    },
  };
}

const options = {
  requestId: "req-1",
  reservedCents: 500,
  actualCents: () => 120,
  input: {
    instruction: "You are a tutor.",
    text: "2+2?",
    maxOutputTokens: 64,
    citedChunkIds: [],
  },
};

describe("ledgerActionForProviderError", () => {
  it("locks the BC1 v1 code→ledger action table", () => {
    expect(ledgerActionForProviderError("PROVIDER_AUTH")).toBe("release");
    expect(ledgerActionForProviderError("PROVIDER_RATE_LIMIT")).toBe("release");
    expect(ledgerActionForProviderError("PROVIDER_REQUEST")).toBe("release");
    expect(ledgerActionForProviderError("PROVIDER_REQUEST", { requestSent: true })).toBe("markUnknown");
    expect(ledgerActionForProviderError("PROVIDER_UNAVAILABLE")).toBe("markUnknown");
    expect(ledgerActionForProviderError("PROVIDER_TIMEOUT")).toBe("markUnknown");
    expect(ledgerActionForProviderError("PROVIDER_MEDIA_UNSUPPORTED")).toBe("release");
    // 413: the provider refused the payload size before processing it.
    expect(ledgerActionForProviderError("PROVIDER_PAYLOAD_TOO_LARGE")).toBe("release");
  });
});

describe("durable provider receipts", () => {
  const streamInput: ProviderInput = {
    instruction: "teach", text: "question", mode: "explain", chunks: [], maxOutputTokens: 100,
    mediaCapability: "text_only", imageParts: [], outputFormat: "markdown",
  };
  const streamFrame = (value: unknown) => `data: ${JSON.stringify(value)}\n\n`;
  const streamChoice = (delta: object, finish_reason: string | null = null) => streamFrame({
    choices: [{ index: 0, delta, finish_reason }],
  });
  const promptUsage = streamFrame({ choices: [], usage: { prompt_tokens: 37, prompt_cache_hit_tokens: 10 } });
  const completionUsage = streamFrame({ choices: [], usage: { prompt_tokens: 0, prompt_cache_hit_tokens: 0, completion_tokens: 11 } });
  const done = "data: [DONE]\n\n";

  it("settles prompt and cached usage reported before generated text with trailer completion usage", async () => {
    const b = fakeBudget();
    const body = promptUsage + streamChoice({ content: "ans" }) + streamChoice({ content: "wer" })
      + streamChoice({}, "stop") + completionUsage + done;
    const provider = createOpeningProvider({ baseUrl: "https://model.example", apiKey: "key", model: "model",
      fetchImpl: async () => new Response(body) });
    const actualCents = vi.fn((usage: ProviderOutput) => usage.inputTokens! + usage.outputTokens! - usage.cachedInputTokens!);
    await expect(runBudgetedCall({ ...options, input: streamInput, provider, budget: b.api, actualCents }))
      .resolves.toMatchObject({ text: "answer", inputTokens: 37, outputTokens: 11, cachedInputTokens: 10 });
    expect(actualCents).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      inputTokens: 37, outputTokens: 11, cachedInputTokens: 10,
    }));
    expect(b.repo.settled).toEqual([{ reservationId: "res-1", actualCents: 38 }]);
    expect(b.repo.unknowns).toEqual([]);
  });

  it.each([
    { label: "stop", tail: streamChoice({}, "stop") + completionUsage + done, complete: true },
    { label: "content_filter", tail: streamChoice({}, "content_filter") + completionUsage + done, complete: true },
    { label: "usage and DONE only", tail: completionUsage + done, complete: true },
    { label: "usage then EOF", tail: completionUsage, complete: false },
    { label: "stop and usage then EOF", tail: streamChoice({}, "stop") + completionUsage, complete: false },
    { label: "DONE without output usage", tail: done, complete: false },
  ])("accounts for a streamed refusal with $label", async ({ tail, complete }) => {
    const b = fakeBudget(), delivered = vi.fn(), persistResult = vi.fn();
    const body = promptUsage + streamChoice({ refusal: "refused", content: "hidden" })
      + streamChoice({ content: "also hidden" })
      + tail;
    const provider = createOpeningProvider({ baseUrl: "https://model.example", apiKey: "key", model: "model",
      fetchImpl: async () => new Response(body) });
    const actualCents = vi.fn((usage: ProviderOutput) => usage.inputTokens! + usage.outputTokens! - usage.cachedInputTokens!);
    await expect(runBudgetedCall({ ...options, input: streamInput, provider, budget: b.api, actualCents,
      onTextDelta: delivered, persistResult })).rejects.toMatchObject({ code: "PROVIDER_REFUSAL", requestSent: true });
    expect(delivered).not.toHaveBeenCalled();
    expect(persistResult).not.toHaveBeenCalled();
    expect(b.repo.released).toEqual([]);
    if (complete) {
      expect(actualCents).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
        inputTokens: 37, outputTokens: 11, cachedInputTokens: 10,
      }));
      expect(b.repo.settled).toEqual([{ reservationId: "res-1", actualCents: 38 }]);
      expect(b.repo.unknowns).toEqual([]);
    } else {
      expect(actualCents).not.toHaveBeenCalled();
      expect(b.repo.settled).toEqual([]);
      expect(b.repo.unknowns).toEqual(["res-1"]);
    }
  });

  it.each(["interrupted", "aborted", "delivery failed"])("keeps a partial stream %s unknown and refuses the same ledger key on replay", async failure => {
    const b = fakeBudget(), persistResult = vi.fn();
    const caller = new AbortController(), deltas: string[] = [];
    const stream = 'data: {"choices":[{"index":0,"delta":{"content":"partial"},"finish_reason":null}],"usage":{"prompt_tokens":37,"completion_tokens":1}}\n\n';
    const fetchImpl = vi.fn().mockResolvedValue(new Response(stream));
    const provider = createOpeningProvider({ baseUrl: "https://model.example", apiKey: "key", model: "model", fetchImpl });
    const input: ProviderInput = { instruction: "teach", text: "question", mode: "explain", chunks: [], maxOutputTokens: 100,
      mediaCapability: "text_only", imageParts: [], outputFormat: "markdown" };
    const budget = { ...b.api, reserve: async (entry: Parameters<typeof b.api.reserve>[0]) => {
      const reservation = await b.api.reserve(entry);
      return { ...reservation, ...(b.repo.unknowns.length ? { state: "reserved", outcomeUnknownAt: new Date() } : {}) };
    } };
    const call = () => runBudgetedCall({ ...options, input, provider, budget, signal: caller.signal, persistResult,
      onTextDelta: async text => { deltas.push(text); if (failure === "aborted") caller.abort(); if (failure === "delivery failed") throw new Error("delivery failed"); },
    });
    await expect(call()).rejects.toMatchObject({ requestSent: true });
    expect(deltas).toEqual(["partial"]);
    expect(b.repo.unknowns).toEqual(["res-1"]);
    expect(b.repo.released).toEqual([]); expect(b.repo.settled).toEqual([]); expect(persistResult).not.toHaveBeenCalled();
    await expect(call()).rejects.toMatchObject({ code: "BUDGET_OUTCOME_UNKNOWN" });
    expect(fetchImpl).toHaveBeenCalledOnce(); expect(b.repo.reserved).toHaveLength(1);
  });

  it("persists the response with its actual charge before settlement", async () => {
    const b = fakeBudget();
    const order: string[] = [];
    const budget = { ...b.api, settle: async (...args: Parameters<typeof b.api.settle>) => {
      order.push("settle"); return b.api.settle(...args);
    } };
    await runBudgetedCall({ ...options, input: options.input as never, provider: { complete: async () => output }, budget,
      persistResult: async (actualOutput, receipt) => {
        expect(actualOutput).toBe(output);
        expect(receipt).toEqual({ reservationId: "res-1", settledCents: 120 });
        order.push("persist");
      },
    });
    expect(order).toEqual(["persist", "settle"]);
  });

  it("settles the actual receipt even when persistence fails, then rethrows the same error", async () => {
    const b = fakeBudget();
    const failure = new Error("storage failed");
    const settle = vi.fn(b.api.settle);
    await expect(runBudgetedCall({ ...options, input: options.input as never, provider: { complete: async () => output },
      budget: { ...b.api, settle }, resultRef: "missing-result",
      persistResult: async () => { throw failure; },
    })).rejects.toBe(failure);
    expect(b.repo.unknowns).toEqual([]);
    expect(b.repo.released).toEqual([]);
    expect(settle).toHaveBeenCalledExactlyOnceWith("res-1", 120);
  });

  it.each([
    { termination: "EOF", code: "PROVIDER_RESPONSE", usageChunk: '{"prompt_tokens":37,"completion_tokens":11,"prompt_cache_hit_tokens":13}' },
    { termination: "socket error", code: "PROVIDER_NETWORK", usageChunk: '{"prompt_tokens":37,"completion_tokens":11,"prompt_cache_hit_tokens":13}' },
    { termination: "incomplete usage", code: "PROVIDER_RESPONSE", usageChunk: '{"prompt_tokens":37}' },
  ])("retains only authoritative stream usage before $termination", async ({ termination, code, usageChunk }) => {
    const b = fakeBudget(), persistResult = vi.fn();
    const frames = 'data: {"choices":[{"index":0,"delta":{"content":"partial"},"finish_reason":"stop"}]}\n\n'
      + `data: {"choices":[],"usage":${usageChunk}}\n\n`;
    let sentFrames = false;
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        if (!sentFrames) {
          sentFrames = true;
          controller.enqueue(new TextEncoder().encode(frames));
        } else if (termination === "socket error") {
          controller.error(new Error("socket disconnected"));
        } else {
          controller.close();
        }
      },
    });
    const provider = createOpeningProvider({ baseUrl: "https://model.example", apiKey: "key", model: "model",
      fetchImpl: async () => new Response(body) });
    const input: ProviderInput = { instruction: "teach", text: "question", mode: "explain", chunks: [], maxOutputTokens: 100,
      mediaCapability: "text_only", imageParts: [], outputFormat: "markdown" };
    const actualCents = vi.fn((receipt: ProviderOutput) => receipt.inputTokens! + receipt.outputTokens! - receipt.cachedInputTokens!);
    await expect(runBudgetedCall({ ...options, input, provider, budget: b.api, actualCents, persistResult }))
      .rejects.toMatchObject({ code, requestSent: true });
    expect(persistResult).not.toHaveBeenCalled();
    expect(b.repo.released).toEqual([]);
    if (termination === "incomplete usage") {
      expect(actualCents).not.toHaveBeenCalled();
      expect(b.repo.settled).toEqual([]);
      expect(b.repo.unknowns).toEqual(["res-1"]);
    } else {
      expect(actualCents).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
        inputTokens: 37, outputTokens: 11, cachedInputTokens: 13,
      }));
      expect(b.repo.settled).toEqual([{ reservationId: "res-1", actualCents: 35 }]);
      expect(b.repo.unknowns).toEqual([]);
    }
  });

  it.each([
    { failure: "truncated stream", format: "markdown", code: "PROVIDER_RESPONSE", billed: true,
      body: 'data: {"choices":[{"index":0,"delta":{"content":"partial"},"finish_reason":"length"}]}\n\ndata: {"choices":[],"usage":{"prompt_tokens":37,"completion_tokens":11}}\n\ndata: [DONE]\n\n' },
    { failure: "interim stream usage", format: "markdown", code: "PROVIDER_RESPONSE", billed: false,
      body: 'data: {"choices":[{"index":0,"delta":{"content":"partial"}}]}\n\ndata: {"choices":[],"usage":{"prompt_tokens":37,"completion_tokens":3}}\n\ndata: {"choices":[{"index":0,"delta":{"content":" more"}}]}\n\n' },
    { failure: "interim stream usage with zero trailer", format: "markdown", code: "PROVIDER_RESPONSE", billed: false,
      body: 'data: {"choices":[{"index":0,"delta":{"content":"partial"}}]}\n\ndata: {"choices":[],"usage":{"prompt_tokens":37,"completion_tokens":3}}\n\ndata: {"choices":[{"index":0,"delta":{"content":" more"}}]}\n\ndata: {"choices":[{"index":0,"delta":{},"finish_reason":"length"}]}\n\ndata: {"choices":[],"usage":{"prompt_tokens":0,"completion_tokens":0}}\n\ndata: [DONE]\n\n' },
    { failure: "HTTP refusal", format: "json", code: "PROVIDER_REFUSAL", billed: true,
      body: '{"choices":[{"message":{"refusal":"no"}}],"usage":{"prompt_tokens":37,"completion_tokens":11}}' },
    { failure: "malformed HTTP task JSON", format: "json", code: "PROVIDER_RESPONSE", billed: true,
      body: '{"choices":[{"message":{"content":"{broken"}}],"usage":{"prompt_tokens":37,"completion_tokens":11}}' },
    { failure: "HTTP length finish", format: "json", code: "PROVIDER_RESPONSE", billed: true,
      body: '{"choices":[{"finish_reason":"length","message":{"content":"{}"}}],"usage":{"prompt_tokens":37,"completion_tokens":11}}' },
  ] as const)("accounts for $failure without persisting an answer", async ({ format, code, billed, body }) => {
    const b = fakeBudget(), persistResult = vi.fn();
    const settle = vi.fn(b.api.settle);
    const actualCents = vi.fn((receipt: ProviderOutput) => receipt.inputTokens! + receipt.outputTokens!);
    const provider = createOpeningProvider({ baseUrl: "https://model.example", apiKey: "key", model: "model",
      fetchImpl: vi.fn(async () => new Response(body)),
    });
    const failed = runBudgetedCall({ ...options, provider, budget: { ...b.api, settle }, actualCents, persistResult,
      resultRef: "must-not-publish", input: { instruction: options.input.instruction, text: options.input.text,
        maxOutputTokens: 64, chunks: [], mode: "explain", mediaCapability: "text_only", imageParts: [], outputFormat: format },
    });
    await expect(failed).rejects.toMatchObject({ code });
    expect(isPostProviderFailure(await failed.catch(error => error))).toBe(true);
    expect(persistResult).not.toHaveBeenCalled();
    expect(b.repo.released).toEqual([]);
    if (billed) {
      expect(actualCents).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ inputTokens: 37, outputTokens: 11 }));
      expect(settle).toHaveBeenCalledExactlyOnceWith("res-1", 48);
      expect(b.repo.unknowns).toEqual([]);
    } else {
      expect(actualCents).not.toHaveBeenCalled();
      expect(settle).not.toHaveBeenCalled();
      expect(b.repo.unknowns).toEqual(["res-1"]);
    }
  });

  it("persists usable output without inventing a price when usage is missing", async () => {
    const b = fakeBudget();
    await runBudgetedCall({ ...options, input: options.input as never,
      provider: { complete: async () => ({ ...output, inputTokens: null }) }, budget: b.api,
      persistResult: async (_, receipt) => { expect(receipt.settledCents).toBeNull(); },
    });
    expect(b.repo.unknowns).toEqual(["res-1"]);
    expect(b.repo.settled).toEqual([]);
  });

  it("leaves completed stream usage unresolved when more content follows an interim usage chunk", async () => {
    const b = fakeBudget();
    const body = streamFrame({ choices: [{ index: 0, delta: { content: "ans" } }] })
      + streamFrame({ choices: [], usage: { prompt_tokens: 37, completion_tokens: 2 } })
      + streamFrame({ choices: [{ index: 0, delta: { content: "wer" } }] })
      + streamChoice({}, "stop")
      + done;
    const provider = createOpeningProvider({ baseUrl: "https://model.example", apiKey: "key", model: "model",
      fetchImpl: async () => new Response(body) });
    const result = await runBudgetedCall({ ...options, input: streamInput, provider, budget: b.api });
    expect(result).toMatchObject({ text: "answer", inputTokens: null, outputTokens: null });
    expect(b.repo.unknowns).toEqual(["res-1"]);
    expect(b.repo.settled).toEqual([]);
  });
});

describe("settleCentsForActual", () => {
  it("preserves actual overage and flags audit", () => {
    expect(settleCentsForActual(10, 999)).toEqual({ settledCents: 999, overage: true });
    expect(settleCentsForActual(500, 120)).toEqual({ settledCents: 120, overage: false });
  });
});

describe("runBudgetedCall", () => {
  it("fails with PROVIDER_DISABLED and makes zero network or budget calls", async () => {
    const { repo, api } = fakeBudget();
    await expect(
      runBudgetedCall({ ...options, provider: null, budget: api }),
    ).rejects.toMatchObject({ code: "PROVIDER_DISABLED" });
    expect(repo.reserved).toHaveLength(0);
  });

  it("rejects reservedCents<=0 with BUDGET_INVALID_RESERVE before reserve", async () => {
    const { repo, api } = fakeBudget();
    await expect(
      runBudgetedCall({ ...options, reservedCents: 0, provider: { complete: async () => output }, budget: api }),
    ).rejects.toMatchObject({ code: "BUDGET_INVALID_RESERVE" });
    expect(repo.reserved).toHaveLength(0);
  });

  it("reserves pessimistically then settles to the actual cost", async () => {
    const { repo, api } = fakeBudget();
    const result = await runBudgetedCall({
      ...options,
      provider: { complete: async () => output },
      budget: api,
    });
    expect(result.text).toBe("ok");
    expect(repo.reserved[0]).toMatchObject({ requestId: "req-1", amountCents: 500 });
    expect(repo.settled).toEqual([{ reservationId: "res-1", actualCents: 120 }]);
    expect(repo.released).toHaveLength(0);
    expect(repo.unknowns).toHaveLength(0);
  });

  it("settles full actual cost when it exceeds reserved and notes overage audit", async () => {
    const { repo, api } = fakeBudget();
    await runBudgetedCall({
      ...options,
      reservedCents: 50,
      actualCents: () => 80,
      provider: { complete: async () => output },
      budget: api,
    });
    expect(repo.settled).toEqual([{ reservationId: "res-1", actualCents: 80 }]);
    expect(repo.overages).toEqual([{
      reservationId: "res-1",
      reservedCents: 50,
      actualCents: 80,
      settledCents: 80,
    }]);
    expect(repo.unknowns).toHaveLength(0);
  });

  it("authorizeAndStartSend releases not_sent before startSend, runs provider synchronously under lock, and marks unknown if commit fails post-start", async () => {
    // 1. Rejection before startSend releases not_sent and never invokes provider.complete.
    const preFail = fakeBudget();
    const neverCalled = vi.fn(async () => output);
    await expect(runBudgetedCall({
      ...options,
      budget: preFail.api,
      provider: { complete: neverCalled },
      authorizeAndStartSend: async () => {
        throw Object.assign(new Error("revoked before send"), { code: "CONFLICT" });
      },
    })).rejects.toMatchObject({ code: "CONFLICT" });
    expect(neverCalled).not.toHaveBeenCalled();
    expect(preFail.repo.released).toEqual(["req-1"]);
    expect(preFail.repo.unknowns).toEqual([]);

    // 2. Synchronous provider initiation under lock settles normally after lock release.
    const ok = fakeBudget();
    const events: string[] = [];
    let finishNetwork!: (value: typeof output) => void;
    const networkPromise = new Promise<typeof output>(resolve => { finishNetwork = resolve; });
    const call = runBudgetedCall({
      ...options,
      budget: ok.api,
      provider: {
        complete: () => {
          events.push("provider-started-sync");
          return networkPromise;
        },
      },
      authorizeAndStartSend: async startSend => {
        events.push("lock-held");
        const inFlight = startSend();
        events.push("lock-released");
        return await inFlight;
      },
    });
    await vi.waitFor(() => expect(events).toEqual(["lock-held", "provider-started-sync", "lock-released"]));
    finishNetwork(output);
    expect((await call).text).toBe("ok");
    expect(ok.repo.settled).toEqual([{ reservationId: "res-1", actualCents: 120 }]);

    // 3. Rejection AFTER startSend() was invoked (e.g. DB commit failure) marks unknown, never releases not_sent.
    const postStartFail = fakeBudget();
    const commitError = new Error("db commit dropped after fetch initiated");
    await expect(runBudgetedCall({
      ...options,
      budget: postStartFail.api,
      provider: { complete: () => new Promise(() => undefined) },
      authorizeAndStartSend: async startSend => {
        const inFlight = startSend();
        void inFlight.catch(() => undefined);
        throw commitError;
      },
    })).rejects.toBe(commitError);
    expect(isPostProviderFailure(commitError)).toBe(true);
    expect(postStartFail.repo.released).toEqual([]);
    expect(postStartFail.repo.unknowns).toEqual(["res-1"]);
  });

  it("releases the reservation by requestId on a definitive failure", async () => {
    const { repo, api } = fakeBudget();
    await expect(
      runBudgetedCall({
        ...options,
        provider: {
          complete: async () => {
            throw new OpeningProviderError("PROVIDER_AUTH", "bad key");
          },
        },
        budget: api,
      }),
    ).rejects.toMatchObject({ code: "PROVIDER_AUTH" });
    expect(repo.released).toEqual(["req-1"]);
    expect(repo.unknowns).toHaveLength(0);
  });

  it("releases PROVIDER_REQUEST (client / not-sent path)", async () => {
    const { repo, api } = fakeBudget();
    await expect(
      runBudgetedCall({
        ...options,
        provider: {
          complete: async () => {
            throw new OpeningProviderError("PROVIDER_REQUEST", "bad req");
          },
        },
        budget: api,
      }),
    ).rejects.toMatchObject({ code: "PROVIDER_REQUEST" });
    expect(repo.released).toEqual(["req-1"]);
    expect(repo.unknowns).toHaveLength(0);
  });

  it.each(["PROVIDER_RESPONSE", "PROVIDER_REFUSAL", "PROVIDER_UNAVAILABLE"])("retains potentially charged failures: %s", async (code) => {
    const { repo, api } = fakeBudget();
    await expect(runBudgetedCall({ ...options, budget: api, provider: { complete: async () => { throw new OpeningProviderError(code, "failed"); } } })).rejects.toThrow();
    expect(repo.unknowns).toEqual(["res-1"]);
    expect(repo.released).toEqual([]);
  });

  it("keeps missing usage reserved and returns the answer", async () => {
    const { repo, api } = fakeBudget();
    const answer = await runBudgetedCall({ ...options, budget: api, provider: { complete: async () => ({ ...output, inputTokens: null }) } });
    expect(answer.text).toBe("ok");
    expect(repo.unknowns).toEqual(["res-1"]);
    expect(repo.settled).toEqual([]);
  });

  it("never releases a charge when settlement fails", async () => {
    const { repo, api } = fakeBudget();
    await expect(runBudgetedCall({ ...options, budget: { ...api, settle: async () => { throw new Error("database failure"); } }, provider: { complete: async () => output } })).rejects.toThrow("database failure");
    expect(repo.released).toEqual([]);
  });

  it("retains the reservation on an unknown post-send outcome", async () => {
    const { repo, api } = fakeBudget();
    await expect(
      runBudgetedCall({
        ...options,
        provider: {
          complete: async () => {
            throw new OpeningProviderError("PROVIDER_TIMEOUT", "aborted", true);
          },
        },
        budget: api,
      }),
    ).rejects.toMatchObject({ code: "PROVIDER_TIMEOUT" });
    expect(repo.unknowns).toEqual(["res-1"]);
    expect(repo.released).toHaveLength(0);
  });

  it("defaults purpose to tutor when omitted", async () => {
    const { repo, api } = fakeBudget();
    await runBudgetedCall({
      ...options,
      provider: { complete: async () => output },
      budget: api,
    });
    expect(repo.reserved[0]?.purpose).toBe("tutor");
  });

  it("propagates compile-teaching-unit purpose to reserve", async () => {
    const { repo, api } = fakeBudget();
    await runBudgetedCall({
      ...options,
      purpose: "compile-teaching-unit",
      provider: { complete: async () => output },
      budget: api,
    });
    expect(repo.reserved[0]?.purpose).toBe("compile-teaching-unit");
  });

  it("reuses ledger reservation when operationId is shared across attempts", async () => {
    const { repo, api } = fakeBudget();
    await expect(
      runBudgetedCall({
        ...options,
        requestId: "attempt-1",
        operationId: "op-shared",
        provider: {
          complete: async () => {
            throw new OpeningProviderError("PROVIDER_UNAVAILABLE", "down", true);
          },
        },
        budget: api,
      }),
    ).rejects.toMatchObject({ code: "PROVIDER_UNAVAILABLE" });
    await runBudgetedCall({
      ...options,
      requestId: "attempt-2",
      operationId: "op-shared",
      provider: { complete: async () => output },
      budget: api,
    });
    expect(repo.reserved).toHaveLength(1);
    expect(repo.reserved[0]?.requestId).toBe("op-shared");
    expect(repo.settled).toEqual([{ reservationId: "res-1", actualCents: 120 }]);
  });
});

it("runs beforeSend after reserving and releases a rejected pre-send request", async () => {
  const { repo, api } = fakeBudget();
  let sent = false;
  const failure = new Error("privacy changed before sending");
  await expect(runBudgetedCall({ ...options, budget: api,
    beforeSend: async () => { expect(repo.reserved).toHaveLength(1); throw failure; },
    provider: { complete: async () => { sent = true; return output; } },
  })).rejects.toBe(failure);
  expect(sent).toBe(false);
  expect(repo.released).toEqual(["req-1"]);
  expect(repo.unknowns).toEqual([]);
  expect(repo.settled).toEqual([]);
});

describe("parent interaction budget boundary", () => {
  it("passes the same durable parent to the real ledger reservation and keeps actual overage", async () => {
    const { api, repo } = fakeBudget();
    const parentBudget = { id: "study-turn:1", budgetCents: 1000, maxProviderCalls: 4 };
    await runBudgetedCall({ ...options, budget: api, provider: { complete: async () => output }, parentBudget, reservedCents: 50, actualCents: () => 80 });
    expect(repo.reserved[0]).toMatchObject({ parentBudget });
    expect(repo.settled).toEqual([{ reservationId: "res-1", actualCents: 80 }]);
    expect(repo.overages[0]).toMatchObject({ actualCents: 80, settledCents: 80 });
  });

  it("never reserves or sends media without a verifiable model billing bound", async () => {
    const { api, repo } = fakeBudget();
    let sent = false;
    await expect(runBudgetedCall({ ...options, budget: api, parentBudget: { id: "study-turn:1" },
      provider: { complete: async () => { sent = true; return output; } },
      input: { ...options.input, imageParts: [{ data: "data:image/png;base64,AAA=", mediaType: "image/png" }] },
    })).rejects.toMatchObject({ code: "BUDGET_MEDIA_COST_UNBOUNDED" });
    expect(repo.reserved).toHaveLength(0);
    expect(sent).toBe(false);
  });

  it("retains the reservation when a sent request is rejected ambiguously", async () => {
    const { api, repo } = fakeBudget();
    await expect(runBudgetedCall({ ...options, budget: api, parentBudget: { id: "study-turn:1" },
      provider: { complete: async () => { throw new OpeningProviderError("PROVIDER_REQUEST", "ambiguous request", false, true); } },
    })).rejects.toMatchObject({ code: "PROVIDER_REQUEST" });
    expect(repo.unknowns).toEqual(["res-1"]);
    expect(repo.released).toHaveLength(0);
  });

  it("does not price invalid provider usage as a free paid-model result", async () => {
    const { api, repo } = fakeBudget();
    await expect(runBudgetedCall({ ...options, budget: api, provider: { complete: async () => output }, actualCents: () => Number.NaN,
      parentBudget: { id: "study-turn:1" },
    })).rejects.toMatchObject({ code: "BUDGET_INVALID_ACTUAL" });
    expect(repo.unknowns).toEqual(["res-1"]);
    expect(repo.released).toEqual([]);
    expect(repo.settled).toHaveLength(0);
  });
});

it("sends configured media under its byte bound and identifies usage pricing as provisional", async () => {
  const { api } = fakeBudget();
  let sent = 0;
  let settlementMeta: unknown;
  let persistedReceipt: unknown;
  const snapshot = { id: "visual", providerId: "p", modelName: "v", inputCentsPerMillion: 1, outputCentsPerMillion: 1,
    mediaInputTokenUpperBound: 8192, mediaMaxInputBytes: 10, mediaInputCentsPerMillion: 2 };
  await runBudgetedCall({ ...options, parentBudget: { id: "media-parent" }, modelSnapshot: snapshot,
    budget: { ...api, settle: async (_id: string, _cost: number, meta?: unknown) => { settlementMeta = meta; } },
    provider: { complete: async () => { sent++; return output; } },
    persistResult: async (_output, receipt) => { persistedReceipt = receipt; },
    input: { ...options.input, imageParts: [{ data: "data:image/png;base64,aGVsbG8=", mediaType: "image/png" }] },
  });
  expect(sent).toBe(1);
  expect(persistedReceipt).toEqual({ reservationId: "res-1", settledCents: 120, costBasis: "media_usage_upper_bound" });
  expect(settlementMeta).toEqual({ costBasis: "media_usage_upper_bound" });
  await runBudgetedCall({ ...options, requestId: "req-2", parentBudget: { id: "media-parent" }, modelSnapshot: snapshot,
    budget: api,
    provider: { complete: async () => { sent++; return { ...output, inputTokens: null }; } },
    persistResult: async (_output, receipt) => { persistedReceipt = receipt; },
    input: { ...options.input, imageParts: [{ data: "data:image/png;base64,aGVsbG8=", mediaType: "image/png" }] },
  });
  expect(persistedReceipt).toEqual({ reservationId: "res-2", settledCents: null });
  await expect(runBudgetedCall({ ...options, parentBudget: { id: "media-parent" }, modelSnapshot: { ...snapshot, mediaMaxInputBytes: 1 },
    budget: api, provider: { complete: async () => { sent++; return output; } },
    input: { ...options.input, imageParts: [{ data: "data:image/png;base64,aGVsbG8=", mediaType: "image/png" }] },
  })).rejects.toMatchObject({ code: "BUDGET_MEDIA_INPUT_TOO_LARGE" });
  expect(sent).toBe(2);
});
