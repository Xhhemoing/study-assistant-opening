import { EventEmitter } from "node:events";
import type IORedis from "ioredis";
import { expect, it, vi } from "vitest";
import {
  clampUtf8Bytes, createTutorStreamReader, createTutorStreamWriter, createWorkerTutorStreamWriter, isDefinitiveRedisRejection,
  isNonMutatingRedisReplyError, isTutorStreamExpiredError, isUnconfirmedStreamSealError, TutorStreamExpiredError,
  UnconfirmedStreamSealError, withTutorDeltaBatches,
} from "./tutor-stream";

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>(done => { resolve = done; });
  return { promise, resolve };
}

it("sm95 parses the cached attempt fence and rejects malformed identities before delivery", async () => {
  const id = "10000000-0000-4000-8000-000000000001";
  const context = { privacyEpoch: 0, contextSourceRefs: [], exposureReceiptId: null, historyCourseBindings: [],
    attemptFence: { attemptId: id, itemVersionId: id, rootObservationId: id, headObservationId: id, answerRevision: 1 } };
  const hgetall = vi.fn().mockResolvedValueOnce({ context: JSON.stringify(context), text: "cached", sequence: "1" })
    .mockResolvedValueOnce({ context: JSON.stringify({ ...context, attemptFence: { ...context.attemptFence, headRevision: 7 } }), text: "cached", sequence: "1" })
    .mockResolvedValueOnce({ context: JSON.stringify({ ...context, attemptFence: { ...context.attemptFence, answerRevision: 0 } }), text: "cached", sequence: "1" })
    .mockResolvedValueOnce({ context: JSON.stringify({ ...context, attemptFence: { ...context.attemptFence, headRevision: -1 } }), text: "cached", sequence: "1" });
  const reader = createTutorStreamReader({ hgetall } as unknown as IORedis);
  expect(await reader.read(id, id)).toMatchObject({ ...context, text: "cached", sequence: 1 });
  expect(await reader.read(id, id)).toMatchObject({ attemptFence: { ...context.attemptFence, headRevision: 7 }, text: "cached", sequence: 1 });
  await expect(reader.read(id, id)).rejects.toThrow();
  await expect(reader.read(id, id)).rejects.toThrow();
});

it("passes monotonic attempt-head revision key and headRevision argument in writer.begin", async () => {
  const id = "10000000-0000-4000-8000-000000000001";
  const evalScript = vi.fn().mockResolvedValue(undefined);
  const writer = createTutorStreamWriter({ eval: evalScript } as unknown as IORedis);
  await writer.begin(id, id, {
    privacyEpoch: 1, contextSourceRefs: [], exposureReceiptId: null, executionId: id,
    attemptFence: { attemptId: id, itemVersionId: id, rootObservationId: id, headObservationId: id, answerRevision: 2, headRevision: 12 },
  });
  expect(evalScript).toHaveBeenCalledOnce();
  const [script, keyCount, _streamKey, _epochKey, headKey, revKey, _exec, _ctx, _ttl, _epoch, headId, headRev] = evalScript.mock.calls[0]!;
  expect(keyCount).toBe(4);
  expect(revKey).toBe(`${headKey}:rev`);
  expect(headId).toBe(id);
  expect(headRev).toBe("12");
  expect(script).toContain("attemptHeadRevision");
  expect(script).toContain("cachedRev > jobRev");
});

it("parses cached materialPurposePin and rejects malformed pins before delivery", async () => {
  const id = "10000000-0000-4000-8000-000000000001";
  const materialPurposePin = { courseId: id, materialUse: "citation" as const, sources: [{
    sourceId: id, sourceVersion: 0, membershipId: id, purposeRevision: "2026-11-20T00:00:00.000000Z", purpose: "teaching" as const,
  }] };
  const context = { privacyEpoch: 0, contextSourceRefs: [{ sourceId: id, sourceVersion: 0 }], exposureReceiptId: null,
    materialPurposePin, historyCourseBindings: [] };
  const hgetall = vi.fn().mockResolvedValueOnce({ context: JSON.stringify(context), text: "cached", sequence: "1" })
    .mockResolvedValueOnce({ context: JSON.stringify({ ...context, materialPurposePin: { ...materialPurposePin, materialUse: "unknown" } }), text: "cached", sequence: "1" });
  const reader = createTutorStreamReader({ hgetall } as unknown as IORedis);
  expect(await reader.read(id, id)).toMatchObject({ ...context, text: "cached", sequence: 1 });
  await expect(reader.read(id, id)).rejects.toThrow();
});

it("round-trips origin course authority through the cache and rejects malformed bindings", async () => {
  const id = "10000000-0000-4000-8000-00000000000a";
  const uppercaseId = id.toUpperCase();
  const context = { privacyEpoch: 0, contextSourceRefs: [], exposureReceiptId: null };
  const ref = { sourceId: uppercaseId, sourceVersion: 1 };
  const binding = { courseId: uppercaseId, materialUse: "citation" as const, sourceIds: [uppercaseId, id], sourceRefs: [ref],
    memoryIds: [uppercaseId, id], memoryBackings: [[uppercaseId]] };
  const evalScript = vi.fn().mockResolvedValue(undefined);
  await createTutorStreamWriter({ eval: evalScript } as unknown as IORedis).begin(id, id, {
    ...context, historyCourseBindings: [binding],
  });
  const cached = evalScript.mock.calls[0]?.[7] as string;
  const hgetall = vi.fn().mockResolvedValueOnce({ context: cached, text: "buffered", sequence: "1" });
  const invalidBindings = [undefined, null, {}, [null],
    [{ courseId: id, materialUse: "citation", sourceIds: [id], sourceRefs: [ref] }],
    [{ ...binding, unknownKey: [id] }], [{ ...binding, selectedDestinationSourceIds: null }],
    [{ ...binding, courseId: "invalid" }],
    [{ ...binding, materialUse: "exam" }], [{ ...binding, sourceIds: ["invalid"] }],
    [{ ...binding, sourceRefs: [{ ...ref, memoryOnly: true }] }], [{ ...binding, sourceRefs: [{ ...ref, sourceVersion: "1" }] }],
    [{ ...binding, sourceIds: [] }], [{ ...binding, memoryIds: ["invalid"] }], [{ ...binding, memoryBackings: [[]] }]];
  for (const invalid of invalidBindings) {
    hgetall.mockResolvedValueOnce({ context: JSON.stringify({ ...context, historyCourseBindings: invalid }), text: "buffered", sequence: "1" });
  }
  const reader = createTutorStreamReader({ hgetall } as unknown as IORedis);
  await expect(reader.read(id, id)).resolves.toMatchObject({
    text: "buffered", historyCourseBindings: [{ courseId: id, materialUse: "citation", sourceIds: [id],
      sourceRefs: [{ sourceId: id, sourceVersion: 1 }], memoryIds: [id], memoryBackings: [[id]] }],
  });
  for (const _binding of invalidBindings) await expect(reader.read(id, id)).rejects.toThrow("invalid tutor stream cache");
});

it("preserves an explicitly empty destination selection in cached history", async () => {
  const id = "10000000-0000-4000-8000-000000000001";
  const binding = { courseId: id, materialUse: "citation", sourceIds: [id], sourceRefs: [],
    memoryIds: [], memoryBackings: [], selectedDestinationSourceIds: [] };
  const context = { privacyEpoch: 0, contextSourceRefs: [], exposureReceiptId: null, historyCourseBindings: [binding] };
  const hgetall = vi.fn().mockResolvedValue({ context: JSON.stringify(context), text: "cached", sequence: "1" });
  const reader = createTutorStreamReader({ hgetall } as unknown as IORedis);
  await expect(reader.read(id, id)).resolves.toMatchObject({ historyCourseBindings: [binding] });
});

it("round-trips misconception snapshots and rejects malformed or mismatched cache bindings", async () => {
  const id = "10000000-0000-4000-8000-000000000001";
  const renderedMarkdown = "- 待确认：检查定义";
  const snapshot = { courseId: id, effectiveCourseId: id, privacyEpoch: 2, revisionIds: [id],
    renderedMarkdown, byteLength: Buffer.byteLength(renderedMarkdown) };
  const empty = { ...snapshot, effectiveCourseId: null, revisionIds: [], renderedMarkdown: "", byteLength: 0 };
  const historyMisconceptionLineage = { kind: "v3_misconception_lineage" as const, courseId: id, revisionIds: [id] };
  const context = { privacyEpoch: 2, contextSourceRefs: [], historyCourseBindings: [], exposureReceiptId: null, historyMisconceptionLineage };
  const evalScript = vi.fn().mockResolvedValue(undefined);
  const writer = createTutorStreamWriter({ eval: evalScript } as unknown as IORedis);
  for (const misconceptionSnapshot of [snapshot, empty]) await writer.begin(id, id, { ...context, misconceptionSnapshot });
  const hgetall = vi.fn();
  for (const call of evalScript.mock.calls) hgetall.mockResolvedValueOnce({ context: call[7], text: "buffered", sequence: "1" });
  const reader = createTutorStreamReader({ hgetall } as unknown as IORedis);
  for (const misconceptionSnapshot of [snapshot, empty]) {
    await expect(reader.read(id, id)).resolves.toMatchObject({ text: "buffered", misconceptionSnapshot, historyMisconceptionLineage });
  }
  for (const misconceptionSnapshot of [null, { ...snapshot, courseId: "invalid" }, { ...snapshot, courseId: null },
    { ...snapshot, effectiveCourseId: "invalid" }, { ...snapshot, privacyEpoch: 1 }, { ...snapshot, revisionIds: ["invalid"] },
    { ...snapshot, renderedMarkdown: null }, { ...snapshot, byteLength: renderedMarkdown.length },
    { ...snapshot, renderedMarkdown: "a".repeat(2049), byteLength: 2049 }]) {
    hgetall.mockResolvedValueOnce({ context: JSON.stringify({ ...context, misconceptionSnapshot }), text: "buffered", sequence: "1" });
    await expect(reader.read(id, id)).rejects.toThrow("invalid tutor stream cache");
  }
});

it("parses temporaryMemoryExpiresAt and memoryOnly provenance refs and rejects invalid timestamps", async () => {
  const id = "10000000-0000-4000-8000-000000000001";
  const expiresAt = "2026-11-21T01:00:00.000Z";
  const context = {
    privacyEpoch: 0,
    contextSourceRefs: [{ sourceId: id, sourceVersion: 0, memoryOnly: true }],
    exposureReceiptId: null,
    historyCourseBindings: [],
    temporaryMemoryExpiresAt: expiresAt,
  };
  const hgetall = vi.fn()
    .mockResolvedValueOnce({ context: JSON.stringify(context), text: "cached", sequence: "1" })
    .mockResolvedValueOnce({ context: JSON.stringify({ ...context, temporaryMemoryExpiresAt: "not-a-date" }), text: "cached", sequence: "1" });
  const reader = createTutorStreamReader({ hgetall } as unknown as IORedis);
  expect(await reader.read(id, id)).toMatchObject({
    contextSourceRefs: [{ sourceId: id, sourceVersion: 0, memoryOnly: true }],
    temporaryMemoryExpiresAt: expiresAt,
    text: "cached",
    sequence: 1,
  });
  await expect(reader.read(id, id)).rejects.toThrow("invalid tutor stream cache");
});

it("returns only confirmed publication sequences and includes the expected execution identity", async () => {
  const evalScript = vi.fn().mockResolvedValueOnce(1).mockResolvedValueOnce(0);
  const writer = createTutorStreamWriter({ eval: evalScript } as unknown as IORedis);
  expect(await writer.append("workspace", "job", "hello", "execution", 2)).toBe(1);
  expect(await writer.append("workspace", "job", "stale", "old-execution", 1)).toBe(0);
  expect(evalScript.mock.calls[0]?.slice(-3)).toEqual(["execution", 2, ""]);
  expect(await writer.append("workspace", "job", "", "execution", 2)).toBe(0);
  expect(evalScript).toHaveBeenCalledTimes(2);
});

it.each([
  "ERR command rejected by Redis",
  "OOM command not allowed when used memory > 'maxmemory'",
  "READONLY You can't write against a read only replica.",
  "NOPERM this user has no permissions to run the 'eval' command",
  "WRONGPASS invalid username-password pair",
  "NOAUTH Authentication required",
])("classifies definitive Redis rejections as non-retryable seal failures: %s", message => {
  const error = Object.assign(new Error(message), { name: "ReplyError" });
  expect(isDefinitiveRedisRejection(error)).toBe(true);
});

it.each(["LOADING Redis is loading the dataset in memory", "BUSY Redis is busy running a script",
  "CLUSTERDOWN Hash slot is not served", "MASTERDOWN Link with MASTER is down", "TRYAGAIN Multiple keys request during rehashing"])(
  "retries transient Redis reply %s while confirming a seal", async message => {
    vi.useFakeTimers();
    const appendError = new Error("Command timed out");
    const transientError = Object.assign(new Error(message), { name: "ReplyError" });
    const append = { status: "ready", on: vi.fn(), connect: vi.fn().mockResolvedValue(undefined), disconnect: vi.fn(),
      eval: vi.fn().mockRejectedValue(appendError) };
    const transient = { status: "ready", on: vi.fn(), connect: vi.fn().mockResolvedValue(undefined), disconnect: vi.fn(),
      eval: vi.fn().mockRejectedValue(transientError) };
    const confirmed = { status: "ready", on: vi.fn(), connect: vi.fn().mockResolvedValue(undefined), disconnect: vi.fn(),
      eval: vi.fn().mockResolvedValue(undefined) };
    const producer = { duplicate: vi.fn().mockReturnValueOnce(append).mockReturnValueOnce(transient).mockReturnValueOnce(confirmed) };
    const writer = createWorkerTutorStreamWriter(producer as unknown as IORedis, vi.fn());
    try {
      const result = writer.append("workspace", "job", "tail", "execution", 0).then(
        () => undefined,
        error => error,
      );
      await vi.waitFor(() => expect(transient.eval).toHaveBeenCalledOnce());
      await vi.advanceTimersByTimeAsync(500);
      await vi.waitFor(() => expect(confirmed.eval).toHaveBeenCalledOnce());
      await expect(result).resolves.toBe(appendError);
    } finally {
      writer.disconnect();
      vi.useRealTimers();
    }
  },
);

it.each(["NOAUTH Authentication required", "NOPERM this user has no permissions", "WRONGPASS invalid password",
  "ERR command rejected", "READONLY replica is read only", "OOM command not allowed"])(
  "fails fast on definitive seal reply %s", async message => {
    const appendError = new Error("Command timed out");
    const sealError = Object.assign(new Error(message), { name: "ReplyError" });
    const append = { status: "ready", on: vi.fn(), connect: vi.fn().mockResolvedValue(undefined), disconnect: vi.fn(),
      eval: vi.fn().mockRejectedValue(appendError) };
    const control = { status: "ready", on: vi.fn(), connect: vi.fn().mockResolvedValue(undefined), disconnect: vi.fn(),
      eval: vi.fn().mockRejectedValue(sealError) };
    const producer = { duplicate: vi.fn().mockReturnValueOnce(append).mockReturnValueOnce(control) };
    const writer = createWorkerTutorStreamWriter(producer as unknown as IORedis, vi.fn());
    try {
      const error = await writer.append("workspace", "job", "tail", "execution", 0).catch(err => err);
      expect(error).toBe(sealError);
      expect(isUnconfirmedStreamSealError(error)).toBe(true);
      expect(producer.duplicate).toHaveBeenCalledTimes(2);
    } finally {
      writer.disconnect();
    }
  },
);

it.each(["WRONGPASS invalid username-password pair", "NOAUTH Authentication required"])(
  "preserves the emitted Redis rejection when connect closes: %s", async message => {
    const appendError = new Error("Command timed out");
    const reply = Object.assign(new Error(message), { name: "ReplyError" });
    const append = { status: "ready", on: vi.fn(), connect: vi.fn().mockResolvedValue(undefined), disconnect: vi.fn(),
      eval: vi.fn().mockRejectedValue(appendError) };
    const control = Object.assign(new EventEmitter(), { status: "end", disconnect: vi.fn(), eval: vi.fn() });
    const connect = vi.fn(async () => {
      control.emit("error", reply);
      throw new Error("Connection is closed.");
    });
    const replacement = { ...append, eval: vi.fn().mockResolvedValue(undefined) };
    const producer = { duplicate: vi.fn().mockReturnValueOnce(append)
      .mockReturnValueOnce(Object.assign(control, { connect })).mockReturnValue(replacement) };
    const reportError = vi.fn();
    const writer = createWorkerTutorStreamWriter(producer as unknown as IORedis, reportError);
    try {
      await expect(writer.append("workspace", "job", "tail", "execution", 0)).rejects.toBe(reply);
      expect(reportError).toHaveBeenCalledWith(reply);
      expect(control.eval).not.toHaveBeenCalled();
      expect(control.disconnect).toHaveBeenCalledOnce();
      expect(producer.duplicate).toHaveBeenCalledTimes(2);
    } finally {
      writer.disconnect();
    }
  },
);

it("treats every Redis ReplyError as a non-mutating append rejection", () => {
  const error = Object.assign(new Error("LOADING Redis is loading the dataset in memory"), { name: "ReplyError" });
  expect(isNonMutatingRedisReplyError(error)).toBe(true);
});

it("does not retry a Redis OOM seal while an append publication is held", async () => {
  const appendError = new Error("Command timed out");
  const sealError = Object.assign(new Error("OOM command not allowed when used memory > 'maxmemory'"), { name: "ReplyError" });
  const append = { status: "ready", on: vi.fn(), connect: vi.fn().mockResolvedValue(undefined), disconnect: vi.fn(),
    eval: vi.fn().mockRejectedValue(appendError) };
  const control = { status: "ready", on: vi.fn(), connect: vi.fn().mockResolvedValue(undefined), disconnect: vi.fn(),
    eval: vi.fn().mockRejectedValue(sealError) };
  const producer = { duplicate: vi.fn().mockReturnValueOnce(append).mockReturnValueOnce(control) };
  const writer = createWorkerTutorStreamWriter(producer as unknown as IORedis, vi.fn());

  await expect(writer.append("workspace", "job", "tail", "execution", 0)).rejects.toBe(sealError);
  expect(producer.duplicate).toHaveBeenCalledTimes(2);
  writer.disconnect();
});

it("propagates an append OOM without opening a seal retry loop", async () => {
  const appendError = Object.assign(new Error("OOM command not allowed when used memory > 'maxmemory'"), { name: "ReplyError" });
  const append = { status: "ready", on: vi.fn(), connect: vi.fn().mockResolvedValue(undefined), disconnect: vi.fn(),
    eval: vi.fn().mockRejectedValue(appendError) };
  const producer = { duplicate: vi.fn().mockReturnValueOnce(append) };
  const writer = createWorkerTutorStreamWriter(producer as unknown as IORedis, vi.fn());

  await expect(writer.append("workspace", "job", "tail", "execution", 0)).rejects.toBe(appendError);
  expect(producer.duplicate).toHaveBeenCalledOnce();
  writer.disconnect();
});

it("flushes at the monotonic deadline even when the timer callback has not run", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  const now = vi.spyOn(performance, "now").mockReturnValue(0);
  try {
    const published: string[] = [];
    await withTutorDeltaBatches(async (_signal, delta) => {
      await delta("first");
      await delta(" second");
      expect(published).toEqual(["first"]);
      now.mockReturnValue(41);
      await delta(" third");
      expect(published).toEqual(["first", " second"]);
    }, async text => { published.push(text); });
    expect(published).toEqual(["first", " second", " third"]);
    expect(vi.getTimerCount()).toBe(0);
  } finally {
    now.mockRestore();
    vi.useRealTimers();
  }
});

it.each(["Done.", "Done!", "Done?", "好。", "好！", "什么？", "Line\nNext"])("publishes %j before the provider finishes", async delta => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
  try {
    const published: string[] = [];
    await withTutorDeltaBatches(async (_signal, emit) => {
      await emit("First");
      await emit(" Next: ");
      expect(published).toEqual(["First"]);
      await emit(delta);
      expect(published).toEqual(["First", " Next: " + delta]);
    }, async text => { published.push(text); });
  } finally {
    vi.useRealTimers();
  }
});

it("confirms an unknown append on a replacement control connection after an outage", async () => {
  const transportError = new Error("Command timed out");
  const connectionClosed = new Error("Connection is closed.");
  const producer = { duplicate: vi.fn() };
  const appendConnection = {
    status: "ready", on: vi.fn(), connect: vi.fn().mockResolvedValue(undefined), disconnect: vi.fn(),
    eval: vi.fn().mockRejectedValue(transportError),
  };
  const unreachable = {
    status: "end", on: vi.fn(), disconnect: vi.fn(), connect: vi.fn().mockRejectedValue(connectionClosed),
  };
  const confirmation = deferred();
  const replacement = {
    status: "ready", on: vi.fn(), disconnect: vi.fn(),
    eval: vi.fn(() => confirmation.promise), connect: vi.fn().mockResolvedValue(undefined),
  };
  producer.duplicate.mockReturnValueOnce(appendConnection).mockReturnValueOnce(unreachable).mockReturnValue(replacement);
  const writer = createWorkerTutorStreamWriter(producer as unknown as IORedis, vi.fn());
  let failure: unknown;
  const result = writer.append("workspace", "job", "tail", "execution", 0).catch(error => { failure = error; });
  try {
    await vi.waitFor(() => expect(unreachable.disconnect).toHaveBeenCalled());
    expect(failure).toBeUndefined();
    expect(replacement.eval).toHaveBeenCalledTimes(1);
  } finally {
    confirmation.resolve();
    await result;
    writer.disconnect();
  }
  expect(failure).toBe(transportError);
  expect(replacement.disconnect).toHaveBeenCalledOnce();
});

it("retries a timed-out ready control on a fresh connection before releasing the append failure", async () => {
  const appendError = new Error("Append timed out");
  const sealError = new Error("Command timed out");
  const append = { status: "ready", on: vi.fn(), connect: vi.fn().mockResolvedValue(undefined),
    disconnect: vi.fn(), eval: vi.fn().mockRejectedValue(appendError) };
  const stuckControl = { status: "ready", on: vi.fn(), connect: vi.fn().mockResolvedValue(undefined),
    disconnect: vi.fn(), stream: { destroy: vi.fn() }, eval: vi.fn().mockRejectedValue(sealError) };
  const confirmation = deferred();
  const freshControl = { on: vi.fn(), connect: vi.fn().mockResolvedValue(undefined), disconnect: vi.fn(),
    eval: vi.fn(() => confirmation.promise) };
  const producer = { status: "ready", eval: vi.fn().mockResolvedValue(undefined), duplicate: vi.fn()
    .mockReturnValueOnce(append).mockReturnValueOnce(stuckControl).mockReturnValue(freshControl) };
  const writer = createWorkerTutorStreamWriter(producer as unknown as IORedis, vi.fn());
  let failure: unknown;
  const result = writer.append("workspace", "job", "tail", "execution", 0).catch(error => { failure = error; });
  try {
    // Let the failed seal and its immediate retry drain without advancing any timer.
    await new Promise<void>(resolve => { setImmediate(resolve); });
    expect(stuckControl.disconnect).toHaveBeenCalledOnce();
    expect(stuckControl.stream.destroy).toHaveBeenCalledOnce();
    expect(freshControl.eval).toHaveBeenCalledOnce();
    expect(failure).toBeUndefined();
  } finally {
    confirmation.resolve();
    await result;
    writer.disconnect();
  }
  expect(failure).toBe(appendError);
});

it("drains overlapping callbacks accepted before close in arrival order", async () => {
  const firstStarted = deferred();
  const releaseFirst = deferred();
  const finishProvider = deferred();
  const published: string[] = [];
  let emit!: (text: string) => Promise<void>;
  const run = withTutorDeltaBatches(async (_signal, delta) => {
    emit = delta;
    await finishProvider.promise;
  }, async text => {
    if (text === "first") {
      firstStarted.resolve();
      await releaseFirst.promise;
    }
    published.push(text);
  });
  const first = emit("first");
  await firstStarted.promise;
  const second = emit(" second");
  const third = emit(" third");
  finishProvider.resolve();
  await new Promise<void>(resolve => { setImmediate(resolve); });
  await emit(" late");
  releaseFirst.resolve();
  await Promise.all([first, second, third, run]);
  expect(published.join("")).toBe("first second third");
});

it("bounds seal confirmation during a Redis outage and throws UnconfirmedStreamSealError", async () => {
  vi.useFakeTimers();
  const appendError = new Error("Command timed out");
  const connectError = Object.assign(new Error("connect ECONNREFUSED"), { code: "ECONNREFUSED" });
  const append = { status: "ready", on: vi.fn(), connect: vi.fn().mockResolvedValue(undefined), disconnect: vi.fn(),
    eval: vi.fn().mockRejectedValue(appendError) };
  const failingControl = () => ({ status: "end", on: vi.fn(), disconnect: vi.fn(), stream: { destroy: vi.fn() },
    connect: vi.fn().mockRejectedValue(connectError), eval: vi.fn() });
  const producer = { duplicate: vi.fn().mockReturnValueOnce(append).mockImplementation(failingControl) };
  const reportError = vi.fn();
  const writer = createWorkerTutorStreamWriter(producer as unknown as IORedis, reportError, {
    sealDeadlineMs: 1_200, sealRetryIntervalMs: 500,
  });
  try {
    const result = writer.append("workspace", "job", "tail", "execution", 0).then(
      () => undefined,
      error => error,
    );
    await vi.advanceTimersByTimeAsync(1_200);
    const error = await result;
    expect(error).toBeInstanceOf(UnconfirmedStreamSealError);
    expect(isUnconfirmedStreamSealError(error)).toBe(true);
    expect((error as UnconfirmedStreamSealError).cause).toBe(appendError);
    expect((error as UnconfirmedStreamSealError).sealError).toBe(connectError);
    expect(reportError).toHaveBeenCalledWith(connectError);
    expect(vi.getTimerCount()).toBe(0);
  } finally {
    writer.disconnect();
    vi.useRealTimers();
  }
});

it("aborts a hung seal attempt at sealDeadlineMs and destroys the stuck control socket", async () => {
  vi.useFakeTimers();
  const appendError = new Error("Command timed out");
  const append = { status: "ready", on: vi.fn(), connect: vi.fn().mockResolvedValue(undefined), disconnect: vi.fn(),
    eval: vi.fn().mockRejectedValue(appendError) };
  const hungControl = { status: "connecting", on: vi.fn(), disconnect: vi.fn(), stream: { destroy: vi.fn() },
    connect: vi.fn(() => new Promise<void>(() => undefined)), eval: vi.fn() };
  const producer = { duplicate: vi.fn().mockReturnValueOnce(append).mockReturnValueOnce(hungControl) };
  const reportError = vi.fn();
  const writer = createWorkerTutorStreamWriter(producer as unknown as IORedis, reportError, {
    sealDeadlineMs: 1_500,
  });
  try {
    const result = writer.append("workspace", "job", "tail", "execution", 0).then(
      () => undefined,
      error => error,
    );
    await vi.advanceTimersByTimeAsync(1_500);
    const error = await result;
    expect(error).toBeInstanceOf(UnconfirmedStreamSealError);
    expect(hungControl.disconnect).toHaveBeenCalledOnce();
    expect(hungControl.stream.destroy).toHaveBeenCalledOnce();
    expect(reportError).toHaveBeenCalledOnce();
    expect(vi.getTimerCount()).toBe(0);
  } finally {
    writer.disconnect();
    vi.useRealTimers();
  }
});

it("enforces temporaryMemoryExpiresAt after Redis connect/reconnect and inside begin/append Lua scripts", async () => {
  vi.useFakeTimers();
  try {
    vi.setSystemTime(new Date("2026-11-21T00:00:00.000Z"));
    const expiresAt = "2026-11-21T00:00:01.000Z";
    const id = "10000000-0000-4000-8000-000000000001";

    // 1. Direct writer checks Redis TIME + effectiveNowMs inside Lua and converts EXPIRED / -1 into TutorStreamExpiredError.
    const evalScript = vi.fn()
      .mockResolvedValueOnce("EXPIRED")
      .mockResolvedValueOnce(-1);
    const direct = createTutorStreamWriter({ eval: evalScript } as unknown as IORedis);
    await expect(direct.begin(id, id, {
      privacyEpoch: 0, contextSourceRefs: [], exposureReceiptId: null, executionId: id, temporaryMemoryExpiresAt: expiresAt,
    })).rejects.toBeInstanceOf(TutorStreamExpiredError);
    expect(evalScript.mock.calls[0]?.[0]).toContain("redis.call('TIME')");
    expect(evalScript.mock.calls[0]?.[0]).toContain("temporaryMemoryExpiresAt");

    await expect(direct.append(id, id, "delta", id, 0, undefined, expiresAt))
      .rejects.toBeInstanceOf(TutorStreamExpiredError);
    expect(evalScript.mock.calls[1]?.[0]).toContain("redis.call('TIME')");
    expect(evalScript.mock.calls[1]?.[0]).toContain("redis.call('HSET', KEYS[1], 'sealed', '1')");

    // 2. Worker writer re-checks Date.now() synchronously AFTER slow connect()/reconnect resolves, never issuing EVAL.
    const appendConn = {
      status: "ready",
      on: vi.fn(),
      disconnect: vi.fn(),
      connect: vi.fn(async () => {
        // Reconnect latency crosses temporaryMemoryExpiresAt before EVAL is dispatched.
        vi.advanceTimersByTime(2_000);
      }),
      eval: vi.fn(),
    };
    const producer = { duplicate: vi.fn().mockReturnValueOnce(appendConn) };
    const workerWriter = createWorkerTutorStreamWriter(producer as unknown as IORedis, vi.fn());
    try {
      const err = await workerWriter.append(id, id, "stale after reconnect", id, 0, undefined, expiresAt).catch(e => e);
      expect(err).toBeInstanceOf(TutorStreamExpiredError);
      expect(isTutorStreamExpiredError(err)).toBe(true);
      expect(appendConn.eval).not.toHaveBeenCalled();
      expect(producer.duplicate).toHaveBeenCalledOnce();
    } finally {
      workerWriter.disconnect();
    }
  } finally {
    vi.useRealTimers();
  }
});

it("round-trips optional thinking and phase fields, clamps thinking to 32,000 UTF-8 bytes, and keeps :events strictly for text deltas", async () => {
  const id = "10000000-0000-4000-8000-000000000001";
  const context = { privacyEpoch: 0, contextSourceRefs: [], exposureReceiptId: null, historyCourseBindings: [] };
  const hgetall = vi.fn()
    .mockResolvedValueOnce({ context: JSON.stringify(context), text: "", thinking: "步骤1", phase: "thinking", sequence: "0" })
    .mockResolvedValueOnce({ context: JSON.stringify(context), text: "答案", thinking: "", phase: "", sequence: "1" });
  const reader = createTutorStreamReader({ hgetall } as unknown as IORedis);
  expect(await reader.read(id, id)).toMatchObject({ text: "", thinking: "步骤1", phase: "thinking", sequence: 0 });
  const plain = await reader.read(id, id);
  expect(plain).toMatchObject({ text: "答案", sequence: 1 });
  expect(plain).not.toHaveProperty("thinking");
  expect(plain).not.toHaveProperty("phase");

  // UTF-8 safe clamping at exact 32,000-byte boundary (3-byte CJK chars never split mid-codepoint).
  const oversized = "思".repeat(12_000); // 36,000 UTF-8 bytes
  const clamped = clampUtf8Bytes(oversized, 32_000);
  expect(Buffer.byteLength(clamped, "utf8")).toBe(31_998);
  expect(clamped).toBe("思".repeat(10_666));
  expect(Buffer.from(clamped, "utf8").toString("utf8")).toBe(clamped);

  const evalScript = vi.fn().mockResolvedValueOnce(1).mockResolvedValueOnce(1).mockResolvedValueOnce(31_998).mockResolvedValueOnce(2);
  const writer = createTutorStreamWriter({ eval: evalScript } as unknown as IORedis);
  await writer.begin(id, id, { ...context, executionId: id });
  expect(evalScript.mock.calls[0]?.[0]).toContain("'phase', ''");
  expect(evalScript.mock.calls[0]?.[0]).not.toContain("KEYS[1] .. ':meta'");

  // append() without prior thinking keeps phase empty so legacy snapshots stay exact.
  expect(await writer.append(id, id, "首段", id, 0)).toBe(1);
  expect(evalScript.mock.calls[1]?.[0]).toContain("if currentPhase and currentPhase ~= '' and currentPhase ~= 'answering' then");
  expect(evalScript.mock.calls[1]?.[0]).not.toContain("HSET', KEYS[1], 'text', text .. ARGV[1], 'phase', 'answering'");

  // begin() -> appendThinking() -> append() transitions thinking -> answering without shifting sequence.
  expect(await writer.appendThinking(id, id, oversized, id, 0)).toBe(31_998);
  const thinkingCall = evalScript.mock.calls[2]!;
  expect(thinkingCall[0]).toContain("utf8_truncate");
  expect(thinkingCall[0]).toContain("'phase', 'thinking'");
  expect(thinkingCall[0]).not.toContain("HINCRBY");
  expect(thinkingCall[3]).toContain(":meta");
  expect(Buffer.byteLength(String(thinkingCall[7]), "utf8")).toBe(31_998);

  expect(await writer.append(id, id, "次段", id, 0)).toBe(2);
  expect(evalScript.mock.calls[3]?.[0]).toContain("redis.call('HSET', KEYS[1], 'phase', 'answering')");

  // Legacy subscribe() subscribes ONLY to :events; includeMeta subscribes to :events and :meta.
  const legacySub = Object.assign(new EventEmitter(), {
    connect: vi.fn().mockResolvedValue(undefined),
    subscribe: vi.fn().mockResolvedValue(undefined),
    disconnect: vi.fn(),
  });
  const metaSub = Object.assign(new EventEmitter(), {
    connect: vi.fn().mockResolvedValue(undefined),
    subscribe: vi.fn().mockResolvedValue(undefined),
    disconnect: vi.fn(),
  });
  const duplicate = vi.fn().mockReturnValueOnce(legacySub).mockReturnValueOnce(metaSub);
  const subReader = createTutorStreamReader({ duplicate } as unknown as IORedis);
  const legacyEvents: unknown[] = [];
  const metaEvents: unknown[] = [];
  const unsubLegacy = await subReader.subscribe(id, id, d => legacyEvents.push(d));
  const unsubMeta = await subReader.subscribe(id, id, d => metaEvents.push(d), undefined, { includeMeta: true });
  expect(legacySub.subscribe).toHaveBeenCalledWith(`opening:tutor-stream:${id}:${id}:events`);
  expect(metaSub.subscribe).toHaveBeenCalledWith(
    `opening:tutor-stream:${id}:${id}:events`,
    `opening:tutor-stream:${id}:${id}:meta`,
  );
  legacySub.emit("message", `opening:tutor-stream:${id}:${id}:meta`, JSON.stringify({ phase: "thinking", sequence: 0 }));
  legacySub.emit("message", `opening:tutor-stream:${id}:${id}:events`, JSON.stringify({ text: "First", sequence: 1 }));
  metaSub.emit("message", `opening:tutor-stream:${id}:${id}:meta`, JSON.stringify({ thinking: "推导", phase: "thinking", sequence: 0 }));
  expect(legacyEvents).toEqual([{ text: "First", sequence: 1 }]);
  expect(metaEvents).toEqual([{ text: "", thinking: "推导", phase: "thinking", sequence: 0 }]);
  await unsubLegacy();
  await unsubMeta();

  const order: string[] = [];
  await withTutorDeltaBatches(
    async (_signal, onTextDelta, onThinkingDelta) => {
      await onThinkingDelta("第一念头");
      await onThinkingDelta("继续思考");
      await onTextDelta("正式回答");
      return "done";
    },
    async text => { order.push(`text:${text}`); },
    async thinking => { order.push(`thinking:${thinking}`); },
  );
  expect(order).toEqual(["thinking:第一念头", "thinking:继续思考", "text:正式回答"]);
});
