// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { OfflineFlashcardLease } from "@aistudy/domain/offline-companion-bridge";
import { publishVerifiedSessionIdentity } from "../../auth/session-identity";
import { OfflineLeaseBar } from "./offline-lease-bar";
import { loadOfflineLeaseBundle, saveOfflineLease } from "./offline-lease-storage";

const identity = { id: "learner", workspaceId: "workspace" };
let lease: OfflineFlashcardLease, root: Root, container: HTMLDivElement, releaseIdentity: () => void;
const button = (text: string) => Array.from(container.querySelectorAll("button")).find(item => item.textContent === text)!;

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  localStorage.clear();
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
  expect(button("下载离线卡包").disabled).toBe(true);
  await act(async () => button("离线刷卡").click());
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
  expect(container.querySelector('[aria-live="polite"]')?.textContent).toContain("已同步 1 条");
});

it("reports an empty download and saves the next available pack", async () => {
  vi.spyOn(navigator, "onLine", "get").mockReturnValue(true);
  const fetch = vi.fn<typeof globalThis.fetch>()
    .mockResolvedValueOnce(Response.json({ lease: null, issuedCount: 0 }))
    .mockResolvedValueOnce(Response.json({ lease, issuedCount: 1 }));
  vi.stubGlobal("fetch", fetch);
  await act(async () => root.render(createElement(OfflineLeaseBar, { onSynced: vi.fn() })));
  await act(async () => button("下载离线卡包").click());
  expect(container.querySelector('[aria-live="polite"]')?.textContent).toContain("目前没有可下载的到期概念卡");
  expect(loadOfflineLeaseBundle(identity)).toBeNull();
  await act(async () => button("下载离线卡包").click());
  expect(container.textContent).toContain("1 张离线卡");
  expect(loadOfflineLeaseBundle(identity)?.lease).toEqual(lease);
});
