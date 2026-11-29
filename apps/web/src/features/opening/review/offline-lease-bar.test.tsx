// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { OfflineFlashcardLease } from "@aistudy/domain/offline-companion-bridge";
import { publishVerifiedSessionIdentity } from "../../auth/session-identity";
import { resetOpeningLocale, setOpeningLocale } from "../opening-copy";
import { OfflineLeaseBar } from "./offline-lease-bar";
import { loadOfflineLeaseBundle, saveOfflineLease } from "./offline-lease-storage";

const identity = { id: "learner", workspaceId: "workspace" };
let lease: OfflineFlashcardLease, root: Root, container: HTMLDivElement, releaseIdentity: () => void;
const button = (text: string) => Array.from(container.querySelectorAll("button")).find(item => item.textContent === text)!;
let originalLocksDescriptor: PropertyDescriptor | undefined;

function installLocks(requestImpl?: (name: string, optionsOrCb: unknown, cb?: () => unknown) => Promise<unknown>) {
  const request = vi.fn(requestImpl ?? (async (_name: string, optionsOrCb: unknown, cb?: () => unknown) => {
    const options = typeof optionsOrCb === "function" ? undefined : (optionsOrCb as { signal?: AbortSignal } | undefined);
    const callback = typeof optionsOrCb === "function" ? (optionsOrCb as () => unknown) : cb!;
    if (options?.signal?.aborted) throw new DOMException("Aborted", "AbortError");
    return await callback();
  }));
  Object.defineProperty(navigator, "locks", { configurable: true, value: { request } });
  return request;
}

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  localStorage.clear();
  resetOpeningLocale();
  originalLocksDescriptor = Object.getOwnPropertyDescriptor(navigator, "locks");
  installLocks();
  releaseIdentity = publishVerifiedSessionIdentity(identity);
  const issuedAtMs = Date.now() - 100;
  lease = { schemaVersion: 1, leaseId: "lease", learnerId: identity.id, workspaceId: identity.workspaceId, status: "active",
    issuedAtMs, expiresAtMs: issuedAtMs + 43_200_000, supersededAtMs: null, supersededByLeaseId: null, revokedAtMs: null,
    cards: [{ cardId: "a", cardKind: "flashcard", cardRevision: 1, lastServerReviewedAtMs: null, prompt: "Prompt A", backSummary: "Answer A" }] };
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  releaseIdentity();
  resetOpeningLocale();
  if (originalLocksDescriptor) Object.defineProperty(navigator, "locks", originalLocksDescriptor);
  else delete (navigator as unknown as Record<string, unknown>).locks;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("practices offline, retains failed writes on sync and refreshes after server settlement", async () => {
  saveOfflineLease(identity, lease);
  const online = vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
  const fetch = vi.fn<typeof globalThis.fetch>();
  vi.stubGlobal("fetch", fetch);
  const onSynced = vi.fn();
  await act(async () => root.render(createElement(OfflineLeaseBar, { onSynced })));
  expect(button("下载复习").disabled).toBe(true);
  await act(async () => button("离线复习").click());
  expect(container.textContent).toContain("Prompt A");
  expect(container.textContent).not.toContain("Answer A");
  await act(async () => button("显示背面").click());
  expect(container.textContent).toContain("Answer A");
  await act(async () => button("良好").click());
  expect(loadOfflineLeaseBundle(identity)?.entries).toMatchObject([{ rating: "good", seq: 1 }]);
  expect(fetch).not.toHaveBeenCalled();

  online.mockReturnValue(true);
  await act(async () => window.dispatchEvent(new Event("online")));
  fetch.mockResolvedValueOnce(Response.json({ settled: [], rejected: [], duplicate: [], appliedCount: 0, errors: [{ seq: 1, cardId: "a", code: "grade_unavailable" }] }));
  await act(async () => button("同步离线记录").click());
  expect(loadOfflineLeaseBundle(identity)?.entries).toHaveLength(1);
  fetch.mockResolvedValueOnce(Response.json({ settled: [{ seq: 1, cardId: "a" }], rejected: [], duplicate: [], appliedCount: 1, errors: [] }));
  await act(async () => button("同步离线记录").click());
  expect(loadOfflineLeaseBundle(identity)?.entries).toHaveLength(0);
  expect(onSynced).toHaveBeenCalledTimes(1);
  expect(onSynced).toHaveBeenCalledWith(["a"]);
  expect(container.querySelector('[aria-live="polite"]')?.textContent).toContain("已同步 1 条");
});

it("refreshes queues on duplicate receipts without emitting card IDs for active-session exclusion", async () => {
  saveOfflineLease(identity, lease);
  const online = vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
  const fetch = vi.fn<typeof globalThis.fetch>();
  vi.stubGlobal("fetch", fetch);
  const onSynced = vi.fn();
  await act(async () => root.render(createElement(OfflineLeaseBar, { onSynced })));
  await act(async () => button("离线复习").click());
  await act(async () => button("显示背面").click());
  await act(async () => button("重来").click());

  online.mockReturnValue(true);
  await act(async () => window.dispatchEvent(new Event("online")));
  fetch.mockResolvedValueOnce(Response.json({ settled: [], rejected: [], duplicate: [{ seq: 1, cardId: "a" }], appliedCount: 0, errors: [] }));
  await act(async () => button("同步离线记录").click());
  expect(loadOfflineLeaseBundle(identity)?.entries).toHaveLength(0);
  expect(onSynced).toHaveBeenCalledTimes(1);
  expect(onSynced).toHaveBeenCalledWith([]);
});

it("reports an empty download and saves the next available pack", async () => {
  vi.spyOn(navigator, "onLine", "get").mockReturnValue(true);
  const fetch = vi.fn<typeof globalThis.fetch>()
    .mockResolvedValueOnce(Response.json({ lease: null, issuedCount: 0 }))
    .mockResolvedValueOnce(Response.json({ lease, issuedCount: 1 }));
  vi.stubGlobal("fetch", fetch);
  await act(async () => root.render(createElement(OfflineLeaseBar, { onSynced: vi.fn() })));
  await act(async () => button("下载复习").click());
  expect(container.querySelector('[aria-live="polite"]')?.textContent).toContain("目前没有可下载的到期概念卡");
  expect(loadOfflineLeaseBundle(identity)).toBeNull();
  await act(async () => button("下载复习").click());
  expect(container.textContent).toContain("1 张离线复习卡");
  expect(loadOfflineLeaseBundle(identity)?.lease).toEqual(lease);
  expect(fetch).toHaveBeenCalledWith(
    "/api/opening/review/offline-lease",
    expect.objectContaining({
      method: "POST",
      body: JSON.stringify({ learnerId: identity.id, workspaceId: identity.workspaceId }),
    }),
  );
});

it("pauses old pack when replacement save fails or 409 conflicts, restores on 403, and keeps abort active through body read", async () => {
  saveOfflineLease(identity, lease);
  vi.spyOn(navigator, "onLine", "get").mockReturnValue(true);
  const nextLease = { ...lease, leaseId: "lease-next" };
  let bodySignal: AbortSignal | undefined;
  let bodyAbortedDuringJson = false;
  const fetch = vi.fn<typeof globalThis.fetch>()
    .mockResolvedValueOnce(Response.json({ error: { code: "WORKSPACE_FORBIDDEN" } }, { status: 403 }))
    .mockResolvedValueOnce(Response.json({ error: { code: "CONFLICT" } }, { status: 409 }))
    .mockResolvedValueOnce(Response.json({ lease: nextLease, issuedCount: 1 }))
    .mockImplementationOnce(async (_url, init) => {
      bodySignal = init?.signal as AbortSignal | undefined;
      return {
        ok: true,
        status: 200,
        json: () => new Promise((_resolve, reject) => {
          bodySignal?.addEventListener("abort", () => {
            bodyAbortedDuringJson = true;
            reject(new DOMException("Aborted", "AbortError"));
          }, { once: true });
        }),
      } as unknown as Response;
    });
  vi.stubGlobal("fetch", fetch);
  await act(async () => root.render(createElement(OfflineLeaseBar, { onSynced: vi.fn() })));

  // 403 confirms server did not replace the old pack -> practice remains available.
  await act(async () => button("下载复习").click());
  expect(loadOfflineLeaseBundle(identity)?.replacementPending).toBeUndefined();
  expect(button("离线复习").disabled).toBe(false);

  // 409 means server already holds a different lease -> keep old pack paused!
  await act(async () => button("下载复习").click());
  expect(loadOfflineLeaseBundle(identity)?.replacementPending).toBe(true);
  expect(button("离线复习").disabled).toBe(true);

  // Server issues new pack, then localStorage quota fails -> old pack stays paused!
  const realSetItem = Storage.prototype.setItem;
  vi.spyOn(Storage.prototype, "setItem").mockImplementation(function (this: Storage) {
    throw new DOMException("Quota", "QuotaExceededError");
  });
  await act(async () => button("下载复习").click());
  expect(loadOfflineLeaseBundle(identity)?.replacementPending).toBe(true);
  expect(button("离线复习").disabled).toBe(true);
  expect(container.textContent).toContain("旧内容已暂停练习");
  vi.spyOn(Storage.prototype, "setItem").mockImplementation(realSetItem);

  // Stalled response body must still receive abort when unmounted so the cross-tab lock releases.
  await act(async () => { button("下载复习").click(); });
  await act(async () => root.unmount());
  expect(bodySignal?.aborted).toBe(true);
  expect(bodyAbortedDuringJson).toBe(true);
});

it("disables offline writes when Web Locks are unavailable and aborts queued downloads on unmount", async () => {
  vi.spyOn(navigator, "onLine", "get").mockReturnValue(true);
  Object.defineProperty(navigator, "locks", { configurable: true, value: undefined });
  await act(async () => root.render(createElement(OfflineLeaseBar, { onSynced: vi.fn() })));
  expect(button("下载复习").disabled).toBe(true);
  expect(container.textContent).toContain("多标签安全锁");

  // Reinstall a queued lock that waits until aborted by unmount.
  const fetch = vi.fn<typeof globalThis.fetch>();
  vi.stubGlobal("fetch", fetch);
  let capturedSignal: AbortSignal | undefined;
  installLocks((_name, optionsOrCb) => {
    capturedSignal = (optionsOrCb as { signal?: AbortSignal }).signal;
    return new Promise((_resolve, reject) => {
      capturedSignal?.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")), { once: true });
    });
  });
  await act(async () => root.unmount());
  root = createRoot(container);
  await act(async () => root.render(createElement(OfflineLeaseBar, { onSynced: vi.fn() })));
  await act(async () => { button("下载复习").click(); });
  await act(async () => root.unmount());
  expect(capturedSignal?.aborted).toBe(true);
  expect(fetch).not.toHaveBeenCalled();
});

it("switches offline review controls and status receipts to English live", async () => {
  saveOfflineLease(identity, lease);
  vi.spyOn(navigator, "onLine", "get").mockReturnValue(true);
  await act(async () => root.render(createElement(OfflineLeaseBar, { onSynced: vi.fn() })));
  await act(async () => { setOpeningLocale("en"); });
  expect(container.querySelector('section[aria-label="Download for review"]')).not.toBeNull();
  expect(button("Download for review")).toBeDefined();
  expect(button("Review offline")).toBeDefined();
  expect(button("Sync offline records")).toBeDefined();
  expect(container.textContent).toContain("1 offline review cards");
});
