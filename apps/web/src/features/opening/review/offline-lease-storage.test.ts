// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { OfflineFlashcardLease } from "@aistudy/domain/offline-companion-bridge";
import { appendOfflineReviewEntry, clearOfflineLeaseBundle, hasOfflineLeaseCrossTabLock, loadOfflineLeaseBundle,
  removeSettledOutboxEntries, saveOfflineLease, setOfflineLeaseReplacementPending, withOfflineLeaseBundleLock } from "./offline-lease-storage";

const identity = { id: "learner", workspaceId: "workspace" };
const lease: OfflineFlashcardLease = {
  schemaVersion: 1, leaseId: "lease", learnerId: identity.id, workspaceId: identity.workspaceId, status: "active",
  issuedAtMs: 1000, expiresAtMs: 43_201_000, supersededAtMs: null, supersededByLeaseId: null, revokedAtMs: null,
  cards: ["a", "b"].map(cardId => ({ cardId, cardKind: "flashcard", cardRevision: 1, lastServerReviewedAtMs: null, prompt: cardId, backSummary: "back" })),
};
beforeEach(() => localStorage.clear());
afterEach(() => vi.restoreAllMocks());

it("isolates bundles by account and workspace, and retains practice progress after settlement", () => {
  expect(saveOfflineLease(identity, lease)).toBeTruthy();
  expect(loadOfflineLeaseBundle({ ...identity, workspaceId: "other" })).toBeNull();
  const first = appendOfflineReviewEntry(identity, lease.leaseId, "a", "good", 1200);
  expect(first?.entries).toEqual([{ leaseId: "lease", seq: 1, cardId: "a", expectedCardRevision: 1, rating: "good", clientReviewedAtMs: 1200 }]);
  expect(removeSettledOutboxEntries(identity, lease.leaseId, [1])).toMatchObject({ entries: [], nextIndex: 1 });
  expect(appendOfflineReviewEntry(identity, lease.leaseId, "b", "hard", 1300)?.entries[0]?.seq).toBe(2);
  expect(clearOfflineLeaseBundle(identity)).toBe(true);
  expect(loadOfflineLeaseBundle(identity)).toBeNull();
});

it("preserves pending entries on replacement and stale sync callbacks", () => {
  saveOfflineLease(identity, lease);
  appendOfflineReviewEntry(identity, lease.leaseId, "a", "again", 1200);
  expect(saveOfflineLease(identity, { ...lease, leaseId: "replacement" })).toBeNull();
  expect(removeSettledOutboxEntries(identity, "older", [1])).toMatchObject({ entries: [{ seq: 1 }] });
  expect(appendOfflineReviewEntry(identity, lease.leaseId, "b", "good", lease.expiresAtMs)).toBeNull();
});

it("handles corrupted storage and reports failed writes without advancing practice", () => {
  saveOfflineLease(identity, lease);
  const key = localStorage.key(0)!;
  localStorage.setItem(key, JSON.stringify({ lease, entries: [null], nextIndex: 1 }));
  expect(loadOfflineLeaseBundle(identity)).toBeNull();
  saveOfflineLease(identity, lease);
  vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new DOMException("Quota", "QuotaExceededError"); });
  expect(appendOfflineReviewEntry(identity, lease.leaseId, "a", "good", 1200)).toBeNull();
  expect(loadOfflineLeaseBundle(identity)).toMatchObject({ nextIndex: 0, entries: [] });
});

it("blocks practice while replacement is pending and rejects lock acquisition when Web Locks are unavailable", async () => {
  saveOfflineLease(identity, lease);
  expect(setOfflineLeaseReplacementPending(identity, lease.leaseId, true)).toMatchObject({ replacementPending: true });
  expect(appendOfflineReviewEntry(identity, lease.leaseId, "a", "good", 1200)).toBeNull();
  expect(setOfflineLeaseReplacementPending(identity, lease.leaseId, false)?.replacementPending).toBeUndefined();
  expect(appendOfflineReviewEntry(identity, lease.leaseId, "a", "good", 1200)).toMatchObject({ nextIndex: 1 });

  vi.stubGlobal("navigator", {});
  expect(hasOfflineLeaseCrossTabLock()).toBe(false);
  await expect(withOfflineLeaseBundleLock(identity, () => "ok")).rejects.toThrow("OFFLINE_LEASE_LOCK_UNAVAILABLE");
  vi.unstubAllGlobals();
});
