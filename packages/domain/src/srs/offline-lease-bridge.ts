import {
  admitStagingCardsRequestSchema,
  admitStagingCardsResponseSchema,
  cardReviewKind,
  createCardRequestSchema,
  stagingAdmissionBlockedReasonSchema,
  stagingDisciplineSchema,
  stagingInboxQuerySchema,
  stagingInboxSummarySchema,
  type AdmitStagingCardsRequest,
  type AdmitStagingCardsResponse,
  type StagingInboxQuery,
} from "../../../contracts/src/reviews";
import {
  issueOfflineFlashcardLease, MAX_OFFLINE_LEASE_CARDS, reconcileOfflineLeaseOutbox,
  type ForbiddenMissVariantField, type IssueOfflineFlashcardLeaseInput, type IssueOfflineFlashcardLeaseResult,
  type OfflineLeaseCardCandidate, type OfflineMissVariantCandidate, type ReconcileOfflineLeaseOutboxInput,
  type ReconcileOfflineLeaseOutboxResult, type ServerFlashcardSnapshot,
} from "../offline-companion-bridge";
import type { ReviewQueueItem, TriagedReviewQueueItem } from "./eligibility";
import { isStagingCard } from "./staging-inbox-policy";

export * from "./staging-inbox-policy";
export {
  admitStagingCardsRequestSchema,
  admitStagingCardsResponseSchema,
  createCardRequestSchema,
  stagingAdmissionBlockedReasonSchema,
  stagingDisciplineSchema,
  stagingInboxQuerySchema,
  stagingInboxSummarySchema,
  type AdmitStagingCardsRequest,
  type AdmitStagingCardsResponse,
  type StagingInboxQuery,
};

export type ReconcileReviewQueueOfflineOutboxInput = ReconcileOfflineLeaseOutboxInput & {
  /** Un-admitted staging card IDs remain excluded from offline settlement. */
  readonly stagingCardIds?: ReadonlySet<string>;
};

export function reconcileReviewQueueOfflineOutbox({
  stagingCardIds, serverCards, ...rest
}: ReconcileReviewQueueOfflineOutboxInput): ReconcileOfflineLeaseOutboxResult {
  if (!stagingCardIds?.size) {
    return reconcileOfflineLeaseOutbox({ ...rest, serverCards });
  }
  const filtered = new Map<string, ServerFlashcardSnapshot>();
  const entries = serverCards instanceof Map ? serverCards.entries() : Object.entries(serverCards);
  for (const [id, snapshot] of entries) {
    if (!stagingCardIds.has(id) && !stagingCardIds.has(id.toLowerCase())) {
      filtered.set(id, snapshot);
    }
  }
  return reconcileOfflineLeaseOutbox({ ...rest, serverCards: filtered });
}

type FreshOfflineVariant = Pick<OfflineMissVariantCandidate, "freshVariantId" | "freshVariantStem" | ForbiddenMissVariantField>;

export type IssueReviewQueueOfflineLeaseInput = Omit<IssueOfflineFlashcardLeaseInput, "candidates"> & {
  /** Server-selected queue in triage order, after eligibility checks. */
  readonly queue: readonly (ReviewQueueItem | TriagedReviewQueueItem)[];
  readonly serverCards: ReadonlyMap<string, ServerFlashcardSnapshot>;
  /** Server-generated stem and private values used for leak screening, keyed by card ID. */
  readonly freshVariants?: ReadonlyMap<string, FreshOfflineVariant>;
};

export function issueReviewQueueOfflineLease({
  queue, serverCards, freshVariants, ...lease
}: IssueReviewQueueOfflineLeaseInput): IssueOfflineFlashcardLeaseResult {
  const candidates: OfflineLeaseCardCandidate[] = [];
  for (const entry of queue) {
    // The core's 30-card lease cap is stricter than the 200-card SRS session cap.
    if (candidates.length === MAX_OFFLINE_LEASE_CARDS) break;
    const { card } = "item" in entry ? entry.item : entry;
    if (isStagingCard(card)) continue;
    const snapshot = serverCards.get(card.id);
    if (card.ownerUserId !== lease.learnerId || snapshot?.cardId !== card.id) continue;

    const kind = cardReviewKind(card);
    const binding = { cardId: card.id, cardRevision: snapshot.revision, lastServerReviewedAtMs: snapshot.lastServerReviewedAtMs };
    if (kind === "question") {
      const variant = freshVariants?.get(card.id);
      if (!variant) continue;
      // Preserve hidden fields and accessors for the core's plain-data check.
      const fields = Object.getOwnPropertyDescriptors(variant);
      const sealedPayload = fields.sealedPayload;
      // Put the original answer in the core's protected input alongside the fresh answer.
      // Leave accessors and inherited fields for the core to reject without reading them.
      const canAddOriginal = sealedPayload ? Object.hasOwn(sealedPayload, "value") : !("sealedPayload" in variant);
      candidates.push(Object.create(Object.getPrototypeOf(variant), {
        ...fields,
        ...Object.getOwnPropertyDescriptors({ ...binding, cardKind: "miss_variant" }),
        ...(canAddOriginal ? { sealedPayload: { value: { originalCardBack: card.back, variantPayload: sealedPayload?.value } } } : {}),
      }) as OfflineMissVariantCandidate);
    } else if (kind === "concept") {
      candidates.push({ ...binding, cardKind: "flashcard", prompt: card.front, backSummary: card.back });
    }
  }
  return issueOfflineFlashcardLease({ ...lease, candidates });
}
