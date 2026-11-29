import { describe, expect, it, vi } from "vitest";
import type { CardQueueEntry } from "@aistudy/database";
import {
  issueOfflineLease, parseOfflineLeaseReconcile, reconcileOfflineLease,
  type ActiveOfflineLease, type OfflineLeaseStore, type OfflineLeaseTransaction,
} from "./offline-lease-service";

const userId = "17171717-1717-4717-8717-171717171717";
const workspaceId = "28282828-2828-4828-8828-282828282828";
const principal = { userId, workspaceId, sessionId: "session" };
const now = Date.parse("2026-11-28T09:00:00Z");
const firstCardId = "39999999-9999-4999-8999-999999999901";
const secondCardId = "39999999-9999-4999-8999-999999999902";

function item(id: string, kind: "concept" | "question" = "concept"): CardQueueEntry {
  return {
    card: { id, ownerUserId: userId, front: "Prompt", back: kind === "question" ? "Private answer" : "Back",
      sourceDocumentId: null, syllabusPointId: null, tags: [`review:${kind}`], courseId: null, skillLabel: null,
      archived: false, contentVersion: 1, pausedUntil: null, maintainUntil: null, excludeFromAssessment: false,
      createdAt: new Date(now - 1000).toISOString() },
    state: { cardId: id, ownerUserId: userId, workspaceId, updatedAt: new Date(now - 1000).toISOString(),
      dueAt: new Date(now - 1000).toISOString(), ease: 2.5, intervalDays: 0, reps: 0, lapses: 0, lastGrade: null },
    goalPriority: 0,
  };
}

function setup(queue = [item(firstCardId)]) {
  let active: ActiveOfflineLease | null = null;
  const receiptKeys = new Set<string>();
  const store: OfflineLeaseStore = {
    read: async () => active,
    write: async (value) => { active = value; },
  };
  const grade = vi.fn<OfflineLeaseTransaction["grade"]>(async (input) => {
    receiptKeys.add(input.idempotencyKey);
    const state = queue.find(({ card }) => card.id === input.cardId)!.state;
    state.reps++;
    state.lastGrade = input.grade;
    state.updatedAt = input.occurredAt;
    return true;
  });
  const tx: OfflineLeaseTransaction = {
    listDue: async () => queue,
    readCard: async (id) => queue.find(({ card }) => card.id === id) ?? null,
    receiptKeys: async (prefix) => [...receiptKeys].filter(key => key.startsWith(prefix)),
    grade,
  };
  return { issue: (at = now) => issueOfflineLease(tx, store, principal, at), grade, queue,
    reconcile: async (input: unknown, at = now + 1000) =>
      reconcileOfflineLease(tx, store, principal, parseOfflineLeaseReconcile(principal, input), at) };
}

function entry(lease: NonNullable<Awaited<ReturnType<ReturnType<typeof setup>["issue"]>>["lease"]>, index = 0) {
  return { leaseId: lease.leaseId, seq: index + 1, cardId: lease.cards[index]!.cardId,
    expectedCardRevision: lease.cards[index]!.cardRevision, rating: "easy", clientReviewedAtMs: now + 50, promoteMastery: true };
}

describe("offline lease", () => {
  it("issues up to 30 concept cards and never returns question answers", async () => {
    const queue = [item(firstCardId, "question"), ...Array.from({ length: 31 }, (_, i) =>
      item(`40000000-0000-4000-8000-${String(i).padStart(12, "0")}`))];
    const result = await setup(queue).issue();
    expect(result).toMatchObject({ issuedCount: 30, skippedCount: 2, maxCards: 30 });
    expect(result.lease?.expiresAtMs).toBe(now + 12 * 60 * 60 * 1000);
    expect(JSON.stringify(result)).not.toContain("Private answer");
    expect(await setup([item(firstCardId, "question")]).issue()).toMatchObject({ lease: null, issuedCount: 0, skippedCount: 1 });
  });

  it("grades once at server receipt using the capped rating and assisted evidence", async () => {
    const { issue, reconcile, grade } = setup();
    const lease = (await issue()).lease!;
    const review = entry(lease);
    expect(await reconcile({ lease, entries: [review, review] })).toMatchObject({ appliedCount: 1, duplicate: [{ seq: 1 }] });
    expect(grade).toHaveBeenCalledWith(expect.objectContaining({ grade: "good", assisted: true,
      occurredAt: new Date(now + 1000).toISOString() }));
    expect(await reconcile({ lease, entries: [review] })).toMatchObject({ appliedCount: 0, duplicate: [{ seq: 1 }] });
    expect(await reconcile({ lease, entries: [{ ...review, rating: "hard" }] })).toMatchObject({
      rejected: [{ seq: 1, code: "seq_payload_mismatch" }],
    });
    expect(grade).toHaveBeenCalledTimes(1);
  });

  it("rejects altered revisions, wrong scope, and superseded leases", async () => {
    const { issue, reconcile, grade, queue } = setup();
    const lease = (await issue()).lease!;
    const review = entry(lease);
    queue[0]!.card.contentVersion++;
    const forged = { ...lease, cards: [{ ...lease.cards[0], cardRevision: review.expectedCardRevision + 1 }] };
    expect(await reconcile({ lease: forged, entries: [{ ...review, expectedCardRevision: review.expectedCardRevision + 1 }] }))
      .toMatchObject({ rejected: [{ seq: 1, code: "reviewed_elsewhere" }] });
    await expect(reconcile({ lease: { ...lease, workspaceId: userId }, entries: [review] })).rejects.toMatchObject({ status: 403 });
    await issue(now + 1010);
    expect(await reconcile({ lease, entries: [review] }, now + 1020)).toMatchObject({ rejected: [{ code: "lease_superseded" }] });
    expect(grade).not.toHaveBeenCalled();
  });

  it("rejects at expiry even when the browser stamped an earlier review, while still returning verified pre-expiry receipts as duplicates", async () => {
    const { issue, reconcile, grade } = setup([item(firstCardId), item(secondCardId)]);
    const lease = (await issue()).lease!;
    const first = entry(lease, 0), second = entry(lease, 1);
    expect(await reconcile({ lease, entries: [first] }, now + 1000)).toMatchObject({ appliedCount: 1, settled: [{ seq: 1 }] });
    expect(await reconcile({ lease, entries: [first, second] }, lease.expiresAtMs)).toEqual({
      settled: [],
      duplicate: [{ seq: 1, cardId: firstCardId }],
      rejected: [{ seq: 2, cardId: secondCardId, code: "lease_expired" }],
      appliedCount: 0,
      errors: [],
    });
    expect(await reconcile({ lease, entries: [first] }, lease.expiresAtMs)).toEqual({
      settled: [],
      duplicate: [{ seq: 1, cardId: firstCardId }],
      rejected: [],
      appliedCount: 0,
      errors: [],
    });
    expect(grade).toHaveBeenCalledTimes(1);
  });

  it("detects a same-millisecond online review and still applies a different card", async () => {
    const { issue, reconcile, queue, grade } = setup([item(firstCardId), item(secondCardId)]);
    const lease = (await issue()).lease!;
    const state = queue[0]!.state;
    state.reps++;
    state.lastGrade = "good";
    state.updatedAt = new Date(now).toISOString();
    expect(await reconcile({ lease, entries: [entry(lease), entry(lease, 1)] })).toMatchObject({
      rejected: [{ seq: 1, code: "reviewed_elsewhere" }], settled: [{ seq: 2 }], appliedCount: 1,
    });
    expect(grade).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ cardId: secondCardId }));
  });

  it("retains a failed write for retry while settling another card in the batch", async () => {
    const { issue, reconcile, grade } = setup([item(firstCardId), item(secondCardId)]);
    const lease = (await issue()).lease!;
    const first = entry(lease), second = entry(lease, 1);
    grade.mockRejectedValueOnce(new Error("database unavailable"));
    expect(await reconcile({ lease, entries: [first, first, second] })).toMatchObject({
      settled: [{ seq: 2 }], duplicate: [], appliedCount: 1, errors: [{ seq: 1 }],
    });
    expect(await reconcile({ lease, entries: [first, second] })).toMatchObject({
      settled: [{ seq: 1 }], duplicate: [{ seq: 2 }], appliedCount: 1, errors: [],
    });
  });
});
