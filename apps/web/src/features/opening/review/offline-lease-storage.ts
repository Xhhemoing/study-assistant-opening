import { z } from "zod";
import {
  MAX_OFFLINE_LEASE_CARDS, OFFLINE_LEASE_TTL_MS, type OfflineEffectiveRating, type OfflineFlashcardLease,
} from "@aistudy/domain/offline-companion-bridge";
import type { SessionIdentity } from "../../auth/session-identity";

const stamp = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
const id = z.string().min(1);
const timestamp = stamp.max(8_640_000_000_000_000);
const flashcard = z.object({ cardId: id, cardKind: z.literal("flashcard"), cardRevision: stamp,
  lastServerReviewedAtMs: timestamp.nullable(), prompt: z.string().min(1), backSummary: z.string().min(1) });

export const offlineFlashcardLeaseSchema = z.object({
  schemaVersion: z.literal(1), leaseId: id, learnerId: id, workspaceId: id, status: z.literal("active"),
  issuedAtMs: timestamp, expiresAtMs: timestamp, supersededAtMs: z.null(), supersededByLeaseId: z.null(), revokedAtMs: z.null(),
  cards: z.array(flashcard).min(1).max(MAX_OFFLINE_LEASE_CARDS),
}).refine(lease => lease.expiresAtMs - lease.issuedAtMs === OFFLINE_LEASE_TTL_MS
  && new Set(lease.cards.map(card => card.cardId)).size === lease.cards.length);

const entrySchema = z.object({ leaseId: id, seq: stamp.min(1), cardId: id, expectedCardRevision: stamp,
  rating: z.enum(["again", "hard", "good"]), clientReviewedAtMs: stamp });
const bundleSchema = z.object({ lease: offlineFlashcardLeaseSchema, entries: z.array(entrySchema).max(MAX_OFFLINE_LEASE_CARDS),
  nextIndex: stamp.max(MAX_OFFLINE_LEASE_CARDS), replacementPending: z.boolean().optional() }).refine(({ lease, entries, nextIndex }) =>
  nextIndex <= lease.cards.length && new Set(entries.map(entry => entry.seq)).size === entries.length
  && entries.every(entry => {
    const card = lease.cards[entry.seq - 1];
    return entry.leaseId === lease.leaseId && entry.seq <= nextIndex && card?.cardId === entry.cardId
      && card.cardRevision === entry.expectedCardRevision;
  }));

export type OfflineLeaseBundle = z.infer<typeof bundleSchema>;

function storageKey(identity: SessionIdentity): string {
  return `aistudy.offline-flashcards.v1:${JSON.stringify([identity.id, identity.workspaceId])}`;
}

export function hasOfflineLeaseCrossTabLock(): boolean {
  return typeof navigator !== "undefined" && typeof navigator.locks?.request === "function";
}

/** Serialize mutations across tabs using Web Locks; reject when cross-tab locking is unavailable. */
export function withOfflineLeaseBundleLock<T>(
  identity: SessionIdentity,
  run: () => T | Promise<T>,
  options?: { signal?: AbortSignal },
): Promise<T> {
  if (!hasOfflineLeaseCrossTabLock()) {
    return Promise.reject(new Error("OFFLINE_LEASE_LOCK_UNAVAILABLE"));
  }
  const locks = navigator.locks;
  return options?.signal
    ? locks.request(storageKey(identity), { signal: options.signal }, run)
    : locks.request(storageKey(identity), run);
}

function matchesIdentity(lease: OfflineFlashcardLease, identity: SessionIdentity): boolean {
  return lease.learnerId === identity.id && lease.workspaceId === identity.workspaceId;
}

export function loadOfflineLeaseBundle(identity: SessionIdentity): OfflineLeaseBundle | null {
  try {
    const stored = window.localStorage.getItem(storageKey(identity));
    const parsed = stored ? bundleSchema.safeParse(JSON.parse(stored)) : null;
    return parsed?.success && matchesIdentity(parsed.data.lease, identity) ? parsed.data : null;
  } catch {
    return null;
  }
}

function saveBundle(identity: SessionIdentity, bundle: OfflineLeaseBundle): OfflineLeaseBundle | null {
  try {
    window.localStorage.setItem(storageKey(identity), JSON.stringify(bundle));
    return bundle;
  } catch {
    return null;
  }
}

export function saveOfflineLease(identity: SessionIdentity, lease: OfflineFlashcardLease): OfflineLeaseBundle | null {
  const parsed = offlineFlashcardLeaseSchema.safeParse(lease);
  if (!parsed.success || !matchesIdentity(parsed.data, identity)) return null;
  const previous = loadOfflineLeaseBundle(identity);
  if (previous?.lease.leaseId === lease.leaseId) return previous;
  if (previous?.entries.length) return null;
  return saveBundle(identity, { lease: parsed.data, entries: [], nextIndex: 0 });
}

export function setOfflineLeaseReplacementPending(
  identity: SessionIdentity,
  leaseId: string,
  replacementPending: boolean,
): OfflineLeaseBundle | null {
  const bundle = loadOfflineLeaseBundle(identity);
  if (!bundle || bundle.lease.leaseId !== leaseId) return null;
  const { replacementPending: _ignored, ...rest } = bundle;
  void _ignored;
  return saveBundle(identity, replacementPending ? { ...rest, replacementPending: true } : rest);
}

export function appendOfflineReviewEntry(identity: SessionIdentity, leaseId: string, cardId: string, rating: OfflineEffectiveRating,
  reviewedAtMs = Date.now()): OfflineLeaseBundle | null {
  const bundle = loadOfflineLeaseBundle(identity);
  if (!bundle || bundle.replacementPending || bundle.lease.leaseId !== leaseId || !timestamp.safeParse(reviewedAtMs).success || reviewedAtMs >= bundle.lease.expiresAtMs) return null;
  const card = bundle.lease.cards[bundle.nextIndex];
  if (card?.cardId !== cardId) return null;
  const nextIndex = bundle.nextIndex + 1;
  return saveBundle(identity, { ...bundle, nextIndex, entries: [...bundle.entries, {
    leaseId, seq: nextIndex, cardId, expectedCardRevision: card.cardRevision, rating, clientReviewedAtMs: reviewedAtMs,
  }] });
}

export function removeSettledOutboxEntries(identity: SessionIdentity, leaseId: string, sequences: readonly number[]): OfflineLeaseBundle | null {
  const bundle = loadOfflineLeaseBundle(identity);
  if (!bundle || bundle.lease.leaseId !== leaseId || !sequences.length) return bundle;
  const settled = new Set(sequences);
  return saveBundle(identity, { ...bundle, entries: bundle.entries.filter(entry => !settled.has(entry.seq)) });
}

export function clearOfflineLeaseBundle(identity: SessionIdentity): boolean {
  try {
    window.localStorage.removeItem(storageKey(identity));
    return true;
  } catch {
    return false;
  }
}
