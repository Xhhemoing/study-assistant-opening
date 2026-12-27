// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  clearStoredTryHandoff,
  handoffStorageKey,
  readStoredTryHandoff,
  redeemStoredTryHandoff,
  requestAndStoreTryHandoff,
} from "./handoff-client";

const endpoint = "/api/opening/public-try/misconception-handoff";

beforeEach(() => {
  window.sessionStorage.clear();
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("requests and stores a signed handoff receipt on PUT success", async () => {
  const fetchMock = vi.fn().mockResolvedValue(
    new Response(JSON.stringify({ receipt: "signed.token-1" }), { status: 201 }),
  );

  const result = await requestAndStoreTryHandoff(
    { challenge: "limit", step: 0, reason: 1 },
    fetchMock,
  );

  expect(result).toBe("stored");
  expect(fetchMock).toHaveBeenCalledWith(endpoint, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    credentials: "same-origin",
    body: JSON.stringify({ challenge: "limit", step: 0, reason: 1 }),
  });
  expect(JSON.parse(window.sessionStorage.getItem(handoffStorageKey)!)).toEqual({
    challenge: "limit",
    step: 0,
    receipt: "signed.token-1",
  });
});

it("clears stale storage and returns not_needed when server returns null receipt", async () => {
  window.sessionStorage.setItem(
    handoffStorageKey,
    JSON.stringify({ challenge: "limit", step: 0, receipt: "stale.token" }),
  );
  const fetchMock = vi.fn().mockResolvedValue(
    new Response(JSON.stringify({ receipt: null }), { status: 200 }),
  );

  const result = await requestAndStoreTryHandoff(
    { challenge: "limit", step: 2, reason: 0 },
    fetchMock,
  );

  expect(result).toBe("not_needed");
  expect(window.sessionStorage.getItem(handoffStorageKey)).toBeNull();
});

it("returns unavailable without throwing on 503, network error, missing fetch, or blocked storage", async () => {
  const serviceUnavailable = vi.fn().mockResolvedValue(new Response("{}", { status: 503 }));
  expect(
    await requestAndStoreTryHandoff({ challenge: "limit", step: 0, reason: 1 }, serviceUnavailable),
  ).toBe("unavailable");

  const networkFail = vi.fn().mockRejectedValue(new TypeError("offline"));
  expect(
    await requestAndStoreTryHandoff({ challenge: "limit", step: 0, reason: 1 }, networkFail),
  ).toBe("unavailable");

  vi.stubGlobal("fetch", undefined);
  expect(await requestAndStoreTryHandoff({ challenge: "limit", step: 0, reason: 1 })).toBe("unavailable");

  vi.spyOn(window, "sessionStorage", "get").mockImplementation(() => {
    throw new Error("denied");
  });
  const okFetch = vi.fn().mockResolvedValue(
    new Response(JSON.stringify({ receipt: "signed.token" }), { status: 201 }),
  );
  expect(
    await requestAndStoreTryHandoff({ challenge: "limit", step: 0, reason: 1 }, okFetch),
  ).toBe("unavailable");
  expect(() => clearStoredTryHandoff()).not.toThrow();
  expect(readStoredTryHandoff({ challenge: "limit", step: 0 })).toBeNull();
});

it("reads only valid matching stored handoff receipts", () => {
  window.sessionStorage.setItem(
    handoffStorageKey,
    JSON.stringify({ challenge: "os_vm_tlb", step: 1, receipt: "abc.def" }),
  );
  expect(readStoredTryHandoff()).toBe("abc.def");
  expect(readStoredTryHandoff({ challenge: "os_vm_tlb", step: 1 })).toBe("abc.def");
  expect(readStoredTryHandoff({ challenge: "os_vm_tlb", step: 2 })).toBeNull();
  expect(readStoredTryHandoff({ challenge: "limit", step: 1 })).toBeNull();

  window.sessionStorage.setItem(handoffStorageKey, "{broken");
  expect(readStoredTryHandoff()).toBeNull();

  window.sessionStorage.setItem(
    handoffStorageKey,
    JSON.stringify({ challenge: "limit", step: 1, receipt: "" }),
  );
  expect(readStoredTryHandoff()).toBeNull();
});

it("returns none without calling fetch when no matching receipt is stored", async () => {
  const fetchMock = vi.fn();
  expect(await redeemStoredTryHandoff({ challenge: "limit", step: 0 }, fetchMock)).toBe("none");
  expect(fetchMock).not.toHaveBeenCalled();

  window.sessionStorage.setItem(
    handoffStorageKey,
    JSON.stringify({ challenge: "matrix", step: 1, receipt: "other.token" }),
  );
  expect(await redeemStoredTryHandoff({ challenge: "limit", step: 0 }, fetchMock)).toBe("none");
  expect(fetchMock).not.toHaveBeenCalled();
});

it("redeems stored receipt on 201/200 and settles handoff so reloads do not duplicate saves", async () => {
  window.sessionStorage.setItem(
    "opening:public-try:v1",
    JSON.stringify({ challenge: "limit", step: 1, reason: 1 }),
  );
  window.sessionStorage.setItem(
    handoffStorageKey,
    JSON.stringify({ challenge: "limit", step: 1, receipt: "signed.new" }),
  );
  const createdFetch = vi.fn().mockResolvedValue(new Response(JSON.stringify({ replayed: false }), { status: 201 }));
  expect(await redeemStoredTryHandoff({ challenge: "limit", step: 1 }, createdFetch)).toBe("saved");
  expect(createdFetch).toHaveBeenCalledWith(endpoint, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    credentials: "same-origin",
    body: JSON.stringify({ receipt: "signed.new" }),
  });
  expect(readStoredTryHandoff({ challenge: "limit", step: 1 })).toBeNull();
  // Reloading in the same tab with the saved attempt still present must NOT re-issue or re-POST
  const reloadFetch = vi.fn();
  expect(await redeemStoredTryHandoff({ challenge: "limit", step: 1 }, reloadFetch)).toBe("none");
  expect(reloadFetch).not.toHaveBeenCalled();

  window.sessionStorage.setItem(
    handoffStorageKey,
    JSON.stringify({ challenge: "limit", step: 1, receipt: "signed.replayed" }),
  );
  const replayedFetch = vi.fn().mockResolvedValue(new Response(JSON.stringify({ replayed: true }), { status: 200 }));
  expect(await redeemStoredTryHandoff({ challenge: "limit", step: 1 }, replayedFetch)).toBe("already_saved");
  expect(readStoredTryHandoff({ challenge: "limit", step: 1 })).toBeNull();
  expect(await redeemStoredTryHandoff({ challenge: "limit", step: 1 }, reloadFetch)).toBe("none");
  expect(reloadFetch).not.toHaveBeenCalled();
});

it("settles stale storage and returns expired on 400/401/403/404/409 without re-issuing on reload", async () => {
  window.sessionStorage.setItem(
    "opening:public-try:v1",
    JSON.stringify({ challenge: "integral", step: 2, reason: 0 }),
  );
  for (const status of [400, 401, 403, 404, 409]) {
    window.sessionStorage.setItem(
      handoffStorageKey,
      JSON.stringify({ challenge: "integral", step: 2, receipt: `stale.${status}` }),
    );
    const fetchMock = vi.fn().mockResolvedValue(new Response("{}", { status }));
    expect(await redeemStoredTryHandoff({ challenge: "integral", step: 2 }, fetchMock)).toBe("expired");
    expect(readStoredTryHandoff({ challenge: "integral", step: 2 })).toBeNull();
    const reloadFetch = vi.fn();
    expect(await redeemStoredTryHandoff({ challenge: "integral", step: 2 }, reloadFetch)).toBe("none");
    expect(reloadFetch).not.toHaveBeenCalled();
  }
});

it("guards against stale PUT overwrites and stale POST deletions of newer receipts", async () => {
  const controller = new AbortController();
  const slowPut = vi.fn().mockImplementation(async () => {
    controller.abort();
    return new Response(JSON.stringify({ receipt: "old.late.receipt" }), { status: 201 });
  });
  window.sessionStorage.setItem(
    handoffStorageKey,
    JSON.stringify({ challenge: "matrix", step: 1, receipt: "new.active.receipt" }),
  );
  expect(
    await requestAndStoreTryHandoff(
      { challenge: "limit", step: 0, reason: 1 },
      slowPut,
      { signal: controller.signal },
    ),
  ).toBe("unavailable");
  expect(readStoredTryHandoff({ challenge: "matrix", step: 1 })).toBe("new.active.receipt");

  // During an in-flight POST for "old.token", a new attempt replaces storage with "newer.token"
  window.sessionStorage.setItem(
    handoffStorageKey,
    JSON.stringify({ challenge: "limit", step: 0, receipt: "old.token" }),
  );
  const slowPost = vi.fn().mockImplementation(async () => {
    window.sessionStorage.setItem(
      handoffStorageKey,
      JSON.stringify({ challenge: "limit", step: 0, receipt: "newer.token" }),
    );
    return new Response(JSON.stringify({ replayed: false }), { status: 201 });
  });
  expect(await redeemStoredTryHandoff({ challenge: "limit", step: 0 }, slowPost)).toBe("saved");
  expect(readStoredTryHandoff({ challenge: "limit", step: 0 })).toBe("newer.token");
});

it.each(["other", "same", "settled", "reason", "reset", "blocked"] as const)(
  "does not redeem a slow recovery over a newer attempt (%s)", async change => {
    const attemptKey = "opening:public-try:v1";
    const expected = { challenge: "os_vm_tlb", step: 0 };
    window.sessionStorage.setItem(attemptKey, JSON.stringify({ ...expected, reason: 0 }));
    const newer = change === "other" ? { challenge: "matrix", step: 1, receipt: "new.other" }
      : change === "same" ? { ...expected, receipt: "new.same" }
      : change === "settled" ? { ...expected, settled: true } : null;
    const run = vi.fn().mockImplementationOnce(async () => {
      if (newer) window.sessionStorage.setItem(handoffStorageKey, JSON.stringify(newer));
      if (change === "reason") window.sessionStorage.setItem(attemptKey, JSON.stringify({ ...expected, reason: 1 }));
      if (change === "reset") window.sessionStorage.removeItem(attemptKey);
      if (change === "blocked") vi.spyOn(Storage.prototype, "getItem").mockImplementationOnce(() => { throw new Error("unreadable"); });
      return Response.json({ receipt: "old.recovered" }, { status: 201 });
    }).mockResolvedValue(new Response("{}", { status: 201 }));
    expect.soft(await redeemStoredTryHandoff(expected, run)).toBe(change === "blocked" ? "failed" : "none");
    expect.soft(run.mock.calls.map(([, init]) => init.method)).toEqual(["PUT"]);
    expect(window.sessionStorage.getItem(handoffStorageKey)).toBe(newer ? JSON.stringify(newer) : null);
  },
);

it("recovers and redeems a saved wrong attempt once, prevents duplicate save on reload, and preserves retry after 503", async () => {
  window.sessionStorage.setItem(
    "opening:public-try:v1",
    JSON.stringify({ challenge: "os_vm_tlb", step: 0, reason: 0 }),
  );
  // First attempt fails transiently during recovery PUT -> returns "failed" and remains retryable
  const failPut = vi.fn().mockResolvedValue(new Response("{}", { status: 503 }));
  expect(await redeemStoredTryHandoff({ challenge: "os_vm_tlb", step: 0 }, failPut)).toBe("failed");

  // Retry succeeds -> issues + redeems + marks settled
  const fetchMock = vi.fn()
    .mockResolvedValueOnce(new Response(JSON.stringify({ receipt: "recovered.signed.token" }), { status: 201 }))
    .mockResolvedValueOnce(new Response(JSON.stringify({ replayed: false }), { status: 201 }));
  expect(await redeemStoredTryHandoff({ challenge: "os_vm_tlb", step: 0 }, fetchMock)).toBe("saved");
  expect(fetchMock).toHaveBeenCalledTimes(2);
  expect(fetchMock.mock.calls[0]?.[1]?.method).toBe("PUT");
  expect(fetchMock.mock.calls[1]?.[1]?.method).toBe("POST");
  expect(readStoredTryHandoff({ challenge: "os_vm_tlb", step: 0 })).toBeNull();

  // Subsequent reload in same tab returns "none" with zero network calls
  const afterReloadFetch = vi.fn();
  expect(await redeemStoredTryHandoff({ challenge: "os_vm_tlb", step: 0 }, afterReloadFetch)).toBe("none");
  expect(afterReloadFetch).not.toHaveBeenCalled();

  // Correct saved attempts do not trigger recovery even when unsettled
  clearStoredTryHandoff();
  window.sessionStorage.setItem(
    "opening:public-try:v1",
    JSON.stringify({ challenge: "os_vm_tlb", step: 2, reason: 1 }),
  );
  const unusedFetch = vi.fn();
  expect(await redeemStoredTryHandoff({ challenge: "os_vm_tlb", step: 2 }, unusedFetch)).toBe("none");
  expect(unusedFetch).not.toHaveBeenCalled();
});

it("preserves storage and returns failed on 5xx or network failure", async () => {
  const stored = JSON.stringify({ challenge: "os_deadlock", step: 1, receipt: "retry.me" });
  window.sessionStorage.setItem(handoffStorageKey, stored);

  const serverError = vi.fn().mockResolvedValue(new Response("{}", { status: 503 }));
  expect(await redeemStoredTryHandoff({ challenge: "os_deadlock", step: 1 }, serverError)).toBe("failed");
  expect(window.sessionStorage.getItem(handoffStorageKey)).toBe(stored);

  const networkError = vi.fn().mockRejectedValue(new TypeError("network down"));
  expect(await redeemStoredTryHandoff({ challenge: "os_deadlock", step: 1 }, networkError)).toBe("failed");
  expect(window.sessionStorage.getItem(handoffStorageKey)).toBe(stored);
});
