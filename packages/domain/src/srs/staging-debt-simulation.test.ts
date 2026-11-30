import { describe, expect, it } from "vitest";
import { z } from "zod";
import {
  debtWriteDownSummarySchema,
  learningGoalSchema,
  learningLifecycleCommandSchema,
  learningManagementOverviewSchema,
  synthesisArtifactCycleSchema,
  woopPlanSchema,
  type ReviewGrade,
} from "@aistudy/contracts";
import { createSkillBelief } from "../epistemic/belief";
import { propagateFireCredit } from "../epistemic/fire-credit";
import { createInitialOfflineFsrsSnapshot } from "../offline-companion-bridge";
import { addLocalDays } from "../opening/daily-draft";
import {
  applyHonestDebtWriteDownToDeck,
  buildFourteenDayArtifactCycle,
  normalizeDebtWriteDownSummary,
  planHonestDebtWriteDown,
} from "../opening/long-term-planning";
import { buildReviewQueue, isCardEligibleForMode } from "./eligibility";
import {
  admitStagingCardsRequestSchema,
  issueReviewQueueOfflineLease,
  reconcileReviewQueueOfflineOutbox,
  stagingInboxSummarySchema,
} from "./offline-lease-bridge";
import { computeCardRetrievability, createInitialState, scheduleReview } from "./scheduler";
import {
  DEFAULT_NON_STEM_DAILY_NEW_CARD_CAP,
  DEFAULT_STEM_DAILY_NEW_CARD_CAP,
  REVIEW_STAGING_TAG,
  applySimulatedReviewGrade,
  buildStagingInboxSummary,
  countAdmittedCardsForLocalDay,
  createSimulatedStagingCard,
  encodeStagingReceiptClientKey,
  evaluateNewCardAdmissionGate,
  findStagingReceiptReplay,
  isStagingCard,
  promoteCardTagsFromStaging,
  resolveDisciplineFromProfileKind,
  type SimulatedDeckEntry,
  type SimulationDayHookContext,
  type StagingAdmissionBlockedReason,
  type StagingDiscipline,
} from "./staging-inbox-policy";

const OWNER_ID = "11111111-1111-4111-8111-111111111111";
const WORKSPACE_ID = "22222222-2222-4222-8222-222222222222";
const DAY_MS = 86_400_000;

export type StagingDebtSimulationConfig = {
  days?: number;
  startDate?: string;
  incomingCardsPerDay: number;
  gated: boolean;
  discipline?: StagingDiscipline;
  dailyBudgetMinutes: number;
  minutesPerReview?: number;
  dueBacklogThreshold?: number;
  inactiveDays?: ReadonlySet<number>;
  gradeForReview?: (ctx: { dayIndex: number; reviewIndex: number; cardReps: number }) => ReviewGrade;
  onBeforeDay?: (ctx: SimulationDayHookContext) => void;
};

export type DailySimulationMetrics = {
  dayIndex: number;
  localDate: string;
  admittedNewCards: number;
  openingDueBacklog: number;
  endOfDayDueBacklog: number;
  stagingInboxCount: number;
  estimatedDueReviewMinutes: number;
  actualReviewedMinutes: number;
  blockedReason: StagingAdmissionBlockedReason | null;
};

export type StagingDebtSimulationReport = {
  dailyAdmittedSummary: {
    dailyCounts: number[];
    maxDailyAdmitted: number;
    totalAdmitted: number;
    zeroAdmissionDays: number;
  };
  backlogSummary: {
    peakOpeningDueBacklog: number;
    peakEndOfDayDueBacklog: number;
    steadyStateMeanOpeningDueBacklog: number;
    steadyStateMeanEndOfDayDueBacklog: number;
  };
  reviewTimeSummary: {
    dailyEstimatedMinutes: number[];
    peakEstimatedDueMinutes: number;
    steadyStateMeanEstimatedDueMinutes: number;
    maxActualDailyMinutes: number;
  };
  days: DailySimulationMetrics[];
  finalStagingInboxCount: number;
  finalDeck: SimulatedDeckEntry[];
};

function simCardUuid(seq: number): string {
  return `00000000-0000-4000-8000-${String(seq).padStart(12, "0")}`;
}

function deterministicGrade(ctx: { dayIndex: number; reviewIndex: number; cardReps: number }): ReviewGrade {
  const bucket = (ctx.dayIndex * 7 + ctx.reviewIndex * 13 + ctx.cardReps * 3) % 20;
  return bucket < 2 ? "again" : bucket < 5 ? "hard" : bucket < 18 ? "good" : "easy";
}

function mean(values: readonly number[]): number {
  return values.length ? values.reduce((acc, v) => acc + v, 0) / values.length : 0;
}

function countAutoDueCards(deck: readonly SimulatedDeckEntry[], now: Date, localDate: string): number {
  let count = 0;
  for (const entry of deck) {
    if (isCardEligibleForMode(entry.card, entry.state, "auto", now, localDate)) count += 1;
  }
  return count;
}

/**
 * Deterministic 90-day FSRS-6.0 debt-avalanche simulator.
 * Exports `inactiveDays` and `onBeforeDay` hooks for Wave A-1b (14-day dormancy write-down).
 */
export function runStagingDebtSimulation(config: StagingDebtSimulationConfig): StagingDebtSimulationReport {
  const totalDays = config.days ?? 90;
  const startDate = config.startDate ?? "2026-09-01";
  const discipline = config.discipline ?? "stem";
  const minutesPerReview = config.minutesPerReview ?? 0.75;
  const gradeFn = config.gradeForReview ?? deterministicGrade;
  const deck: SimulatedDeckEntry[] = [];
  const days: DailySimulationMetrics[] = [];
  let nextSeq = 1;

  for (let dayIndex = 0; dayIndex < totalDays; dayIndex += 1) {
    const localDate = addLocalDays(startDate, dayIndex);
    const dayNow = new Date(`${localDate}T09:00:00.000Z`);
    for (let i = 0; i < config.incomingCardsPerDay; i += 1) {
      deck.push(createSimulatedStagingCard({
        id: simCardUuid(nextSeq++),
        ownerUserId: OWNER_ID,
        createdAt: dayNow,
        staged: config.gated,
        localDateForActive: config.gated ? undefined : localDate,
      }));
    }

    config.onBeforeDay?.({ dayIndex, localDate, now: dayNow, deck });

    const isInactive = config.inactiveDays?.has(dayIndex) === true;
    const maxReviewsToday = isInactive ? 0 : Math.max(0, Math.floor(config.dailyBudgetMinutes / minutesPerReview));
    const openingDueBacklog = countAutoDueCards(deck, dayNow, localDate);
    const estimatedDueReviewMinutes = Number((openingDueBacklog * minutesPerReview).toFixed(2));
    const selectedDue = maxReviewsToday > 0 && openingDueBacklog > 0
      ? buildReviewQueue(deck, "auto", dayNow, localDate, { maxSessionCards: maxReviewsToday })
      : [];

    let reviewsUsed = 0;
    const byId = new Map(deck.map((entry, idx) => [entry.card.id, idx]));
    for (const dueItem of selectedDue) {
      const idx = byId.get(dueItem.card.id);
      if (idx === undefined) continue;
      const grade = gradeFn({ dayIndex, reviewIndex: reviewsUsed, cardReps: deck[idx]!.state.reps });
      deck[idx] = applySimulatedReviewGrade(deck[idx]!, grade, new Date(dayNow.getTime() + (reviewsUsed + 1) * 45_000));
      reviewsUsed += 1;
    }

    const postDueClock = new Date(dayNow.getTime() + (reviewsUsed + 1) * 45_000);
    const unpaidDueAfterReview = countAutoDueCards(deck, postDueClock, localDate);
    let admittedNewCards = config.gated ? 0 : config.incomingCardsPerDay;
    let blockedReason: StagingAdmissionBlockedReason | null = null;

    if (config.gated) {
      const threshold = config.dueBacklogThreshold ?? 0;
      if (isInactive) {
        blockedReason = unpaidDueAfterReview > threshold ? "due_backlog_must_clear_first" : "daily_new_cap_reached";
      } else {
        const remainingBudgetMinutes = Math.max(0, config.dailyBudgetMinutes - reviewsUsed * minutesPerReview);
        const admittedSoFar = countAdmittedCardsForLocalDay(deck.map((e) => e.card), localDate);
        const gate = evaluateNewCardAdmissionGate({
          discipline, dueBacklogCount: unpaidDueAfterReview, admittedTodayCount: admittedSoFar,
          dueBacklogThreshold: threshold, remainingBudgetMinutes, minutesPerNewCard: minutesPerReview,
        });
        blockedReason = gate.blockedReason;
        if (gate.canAdmitNewCards && gate.remainingDailyAllowance > 0) {
          const stagingIndices: number[] = [];
          for (let idx = 0; idx < deck.length && stagingIndices.length < gate.remainingDailyAllowance; idx += 1) {
            if (isStagingCard(deck[idx]!.card) && !deck[idx]!.card.archived) stagingIndices.push(idx);
          }
          for (const [orderIndex, idx] of stagingIndices.entries()) {
            const current = deck[idx]!;
            const admitAt = new Date(postDueClock.getTime() + (orderIndex + 1) * 1_000);
            const promotedCard = {
              ...current.card,
              tags: promoteCardTagsFromStaging(current.card.tags, {
                localDate, clientKey: `sim-admit-${localDate}`, discipline, orderIndex,
              }),
            };
            const grade = gradeFn({ dayIndex, reviewIndex: reviewsUsed, cardReps: 0 });
            deck[idx] = applySimulatedReviewGrade(
              { ...current, card: promotedCard, state: createInitialState(current.card.id, admitAt) },
              grade,
              new Date(admitAt.getTime() + 30_000),
            );
            reviewsUsed += 1;
            admittedNewCards += 1;
          }
        }
      }
    }

    const endOfDayDueBacklog = countAutoDueCards(deck, new Date(`${localDate}T22:00:00.000Z`), localDate);
    const stagingInboxCount = deck.filter((entry) => isStagingCard(entry.card)).length;
    days.push({
      dayIndex, localDate, admittedNewCards, openingDueBacklog, endOfDayDueBacklog, stagingInboxCount,
      estimatedDueReviewMinutes, actualReviewedMinutes: Number((reviewsUsed * minutesPerReview).toFixed(2)), blockedReason,
    });
  }

  const steadySlice = days.slice(Math.floor((totalDays * 2) / 3));
  const dailyCounts = days.map((d) => d.admittedNewCards);
  const dailyEstimatedMinutes = days.map((d) => d.estimatedDueReviewMinutes);
  return {
    dailyAdmittedSummary: {
      dailyCounts,
      maxDailyAdmitted: Math.max(0, ...dailyCounts),
      totalAdmitted: dailyCounts.reduce((acc, n) => acc + n, 0),
      zeroAdmissionDays: dailyCounts.filter((n) => n === 0).length,
    },
    backlogSummary: {
      peakOpeningDueBacklog: Math.max(0, ...days.map((d) => d.openingDueBacklog)),
      peakEndOfDayDueBacklog: Math.max(0, ...days.map((d) => d.endOfDayDueBacklog)),
      steadyStateMeanOpeningDueBacklog: Number(mean(steadySlice.map((d) => d.openingDueBacklog)).toFixed(2)),
      steadyStateMeanEndOfDayDueBacklog: Number(mean(steadySlice.map((d) => d.endOfDayDueBacklog)).toFixed(2)),
    },
    reviewTimeSummary: {
      dailyEstimatedMinutes,
      peakEstimatedDueMinutes: Math.max(0, ...dailyEstimatedMinutes),
      steadyStateMeanEstimatedDueMinutes: Number(mean(steadySlice.map((d) => d.estimatedDueReviewMinutes)).toFixed(2)),
      maxActualDailyMinutes: Math.max(0, ...days.map((d) => d.actualReviewedMinutes)),
    },
    days,
    finalStagingInboxCount: deck.filter((entry) => isStagingCard(entry.card)).length,
    finalDeck: deck,
  };
}

describe("Wave A-1a: 90-day staging inbox, Due-Before-New, STEM/non-STEM caps, FIRe gate, and #519 lease replay", () => {
  it("prevents 90-day review debt avalanche vs ungated intake and reports separate admission, backlog, and review-minute metrics", () => {
    const ungated = runStagingDebtSimulation({ days: 90, incomingCardsPerDay: 20, gated: false, dailyBudgetMinutes: 30 });
    const stemGated = runStagingDebtSimulation({ days: 90, incomingCardsPerDay: 20, gated: true, discipline: "stem", dailyBudgetMinutes: 30 });
    const nonStemGated = runStagingDebtSimulation({ days: 90, incomingCardsPerDay: 20, gated: true, discipline: "non_stem", dailyBudgetMinutes: 30 });

    // ① Daily new-card admission caps (20/day ungated vs <= 8/day STEM vs <= 4/day non-STEM)
    expect(ungated.dailyAdmittedSummary.totalAdmitted).toBe(1800);
    expect(stemGated.dailyAdmittedSummary.maxDailyAdmitted).toBeLessThanOrEqual(DEFAULT_STEM_DAILY_NEW_CARD_CAP);
    expect(nonStemGated.dailyAdmittedSummary.maxDailyAdmitted).toBeLessThanOrEqual(DEFAULT_NON_STEM_DAILY_NEW_CARD_CAP);
    expect(nonStemGated.dailyAdmittedSummary.totalAdmitted).toBeLessThan(stemGated.dailyAdmittedSummary.totalAdmitted);
    expect(stemGated.finalStagingInboxCount).toBe(1800 - stemGated.dailyAdmittedSummary.totalAdmitted);

    // ② Due backlog peak & steady-state scale (days 61..90)
    expect(ungated.backlogSummary.peakEndOfDayDueBacklog).toBeGreaterThan(400);
    expect(ungated.backlogSummary.steadyStateMeanEndOfDayDueBacklog).toBeGreaterThan(200);
    expect(stemGated.backlogSummary.steadyStateMeanOpeningDueBacklog).toBeLessThan(
      ungated.backlogSummary.steadyStateMeanOpeningDueBacklog * 0.15,
    );
    expect(nonStemGated.backlogSummary.peakOpeningDueBacklog).toBeLessThan(stemGated.backlogSummary.peakOpeningDueBacklog);

    // ③ Daily estimated review duration (minutes) stays bounded within/near the 30-min daily budget
    expect(ungated.reviewTimeSummary.peakEstimatedDueMinutes).toBeGreaterThan(300);
    expect(stemGated.reviewTimeSummary.steadyStateMeanEstimatedDueMinutes).toBeLessThanOrEqual(30);
    expect(nonStemGated.reviewTimeSummary.steadyStateMeanEstimatedDueMinutes).toBeLessThanOrEqual(20);
    expect(stemGated.reviewTimeSummary.maxActualDailyMinutes).toBeLessThanOrEqual(30);
  }, 15_000);

  it("freezes new admissions automatically under a tight 15-minute budget during a multi-day high-error storm", () => {
    const report = runStagingDebtSimulation({
      days: 90, incomingCardsPerDay: 15, gated: true, discipline: "stem", dailyBudgetMinutes: 15, minutesPerReview: 0.75,
      gradeForReview: ({ dayIndex, reviewIndex }) => (dayIndex >= 14 && dayIndex <= 27
        ? (reviewIndex % 4 === 0 ? "good" : "again")
        : (reviewIndex % 10 === 0 ? "hard" : "good")),
    });
    const stormBacklogDays = report.days.filter(
      (d) => d.dayIndex >= 15 && d.dayIndex <= 27 && d.blockedReason === "due_backlog_must_clear_first",
    );
    expect(stormBacklogDays.length).toBeGreaterThan(0);
    for (const day of report.days) {
      if (day.blockedReason !== null) expect(day.admittedNewCards).toBe(0);
      expect(day.actualReviewedMinutes).toBeLessThanOrEqual(15);
    }
    expect(report.backlogSummary.steadyStateMeanEndOfDayDueBacklog).toBeLessThan(report.backlogSummary.peakEndOfDayDueBacklog);
    expect(report.backlogSummary.steadyStateMeanEndOfDayDueBacklog).toBeLessThanOrEqual(DEFAULT_STEM_DAILY_NEW_CARD_CAP);
  });

  it("excludes review:staging cards from auto queue, enforces Due-Before-New & fail-closed guards, and replays clientKey receipts idempotently", () => {
    const now = new Date("2026-10-01T10:00:00.000Z");
    const staged = createSimulatedStagingCard({ id: simCardUuid(1), ownerUserId: OWNER_ID, createdAt: now, staged: true });
    const active = createSimulatedStagingCard({ id: simCardUuid(2), ownerUserId: OWNER_ID, createdAt: now, staged: false, localDateForActive: "2026-10-01" });
    expect(isCardEligibleForMode(staged.card, staged.state, "auto", now, "2026-10-01")).toBe(false);
    expect(buildReviewQueue([staged, active], "auto", now, "2026-10-01").map((i) => i.card.id)).toEqual([active.card.id]);

    const blockedSummary = buildStagingInboxSummary({
      localDate: "2026-10-01", timeZone: "Asia/Shanghai", discipline: "stem",
      stagingCount: 12, dueBacklogCount: 3, admittedTodayCount: 0,
    });
    expect(stagingInboxSummarySchema.parse(blockedSummary)).toMatchObject({
      canAdmitNewCards: false, blockedReason: "due_backlog_must_clear_first",
    });

    // Configurable backlog threshold freezes only once dueBacklogCount exceeds dueBacklogThreshold
    expect(evaluateNewCardAdmissionGate({
      discipline: "stem", dueBacklogCount: 2, admittedTodayCount: 0, dueBacklogThreshold: 2,
    }).canAdmitNewCards).toBe(true);
    expect(evaluateNewCardAdmissionGate({
      discipline: "stem", dueBacklogCount: 3, admittedTodayCount: 0, dueBacklogThreshold: 2,
    })).toMatchObject({ canAdmitNewCards: false, blockedReason: "due_backlog_must_clear_first" });

    // Non-finite inputs fail closed rather than allowing admissions
    expect(evaluateNewCardAdmissionGate({
      discipline: "stem", dueBacklogCount: Number.NaN, admittedTodayCount: 0,
    })).toMatchObject({ canAdmitNewCards: false, blockedReason: "due_backlog_must_clear_first", remainingDailyAllowance: 0 });
    expect(evaluateNewCardAdmissionGate({
      discipline: "stem", dueBacklogCount: 0, admittedTodayCount: Number.POSITIVE_INFINITY,
    })).toMatchObject({ canAdmitNewCards: false, blockedReason: "daily_new_cap_reached", remainingDailyAllowance: 0 });

    const promotedTags = promoteCardTagsFromStaging(staged.card.tags, {
      localDate: "2026-10-01",
      workspaceId: WORKSPACE_ID,
      ownerUserId: OWNER_ID,
      clientKey: "admit-client:key:/+=?001",
      discipline: "stem",
      maxCards: 4,
      orderIndex: 0,
    });
    const encodedKey = encodeStagingReceiptClientKey({
      workspaceId: WORKSPACE_ID,
      ownerUserId: OWNER_ID,
      clientKey: "  admit-client:key:/+=?001  ",
    });
    expect(encodedKey).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(encodedKey).toBe(
      Buffer.from(JSON.stringify([WORKSPACE_ID, OWNER_ID, "admit-client:key:/+=?001"]), "utf8").toString("base64url"),
    );
    expect(promotedTags).not.toContain(REVIEW_STAGING_TAG);
    expect(promotedTags).toContain(`staging-receipt:${encodedKey}:stem:4:2026-10-01:000`);
    expect(admitStagingCardsRequestSchema.parse({ clientKey: "admit-client-key-001" }).discipline).toBe("stem");
    expect(findStagingReceiptReplay([{ id: staged.card.id, tags: promotedTags }], {
      workspaceId: WORKSPACE_ID, ownerUserId: OWNER_ID, clientKey: "admit-client:key:/+=?001", discipline: "stem", maxCards: 4,
    })).toEqual({ status: "replayed", admittedCardIds: [staged.card.id], localDate: "2026-10-01" });
    // Scope isolation & delimiter-injection resistance across workspaceId / ownerUserId boundaries
    expect(findStagingReceiptReplay([{ id: staged.card.id, tags: promotedTags }], {
      workspaceId: simCardUuid(999), ownerUserId: OWNER_ID, clientKey: "admit-client:key:/+=?001", discipline: "stem", maxCards: 4,
    })).toEqual({ status: "none" });
    expect(findStagingReceiptReplay([{ id: staged.card.id, tags: promotedTags }], {
      workspaceId: WORKSPACE_ID, ownerUserId: simCardUuid(998), clientKey: "admit-client:key:/+=?001", discipline: "stem", maxCards: 4,
    })).toEqual({ status: "none" });
    expect(encodeStagingReceiptClientKey({
      workspaceId: "ws:a", ownerUserId: "owner", clientKey: "k",
    })).not.toBe(encodeStagingReceiptClientKey({
      workspaceId: "ws", ownerUserId: "a:owner", clientKey: "k",
    }));
    expect(findStagingReceiptReplay([{ id: staged.card.id, tags: promotedTags }], {
      workspaceId: WORKSPACE_ID, ownerUserId: OWNER_ID, clientKey: "admit-client:key:/+=?001", discipline: "non_stem", maxCards: 4,
    })).toEqual({ status: "conflict" });
    expect(findStagingReceiptReplay([{
      id: staged.card.id,
      tags: [`staging-receipt:${encodedKey}:stem:4:2026-10-01:000:extra`],
    }], {
      workspaceId: WORKSPACE_ID, ownerUserId: OWNER_ID, clientKey: "admit-client:key:/+=?001", discipline: "stem", maxCards: 4,
    })).toEqual({ status: "conflict" });
  });

  it("forbids FIRe downward implicit credit in non-STEM disciplines while preserving STEM propagation", () => {
    expect(resolveDisciplineFromProfileKind("mathematical-procedural")).toBe("stem");
    expect(resolveDisciplineFromProfileKind("programming-project")).toBe("stem");
    expect(resolveDisciplineFromProfileKind("language")).toBe("non_stem");
    expect(resolveDisciplineFromProfileKind("research-writing")).toBe("non_stem");

    const baseTarget = createSkillBelief({
      workspaceId: WORKSPACE_ID, learnerId: OWNER_ID, courseId: simCardUuid(90), skillId: "vocab-root", confirmedSkillVersion: 1,
    });
    const recalledTarget = { ...baseTarget, lastDirectRecallAtMs: DAY_MS, logStability: Math.log(4) };
    const sourceBelief = { ...baseTarget, lastDirectRecallAtMs: 0 };

    const nonStem = propagateFireCredit({
      sourceSkillId: "essay-synthesis", attemptId: "attempt-humanities-1", atMs: 2 * DAY_MS, source: sourceBelief,
      discipline: "non_stem", targets: { vocab: { belief: recalledTarget, edgeWeight: 0.9, covered: true, stepPassed: true } },
    });
    expect(nonStem).toMatchObject({ propagatedSkillIds: [], implicitCreditGranted: false, blockedReason: "non_stem_domain_forbidden" });
    expect(nonStem.targets.vocab!.belief.implicitLogCredit).toBe(0);

    const profileNonStem = propagateFireCredit({
      sourceSkillId: "essay-synthesis", attemptId: "attempt-language-1", atMs: 2 * DAY_MS, source: sourceBelief,
      discipline: "stem", profileKind: "language",
      targets: { vocab: { belief: recalledTarget, edgeWeight: 0.9, covered: true, stepPassed: true } },
    });
    expect(profileNonStem.blockedReason).toBe("non_stem_domain_forbidden");

    const stem = propagateFireCredit({
      sourceSkillId: "integration-by-parts", attemptId: "attempt-stem-1", atMs: 2 * DAY_MS, source: sourceBelief,
      discipline: "stem", targets: { derivative: { belief: recalledTarget, edgeWeight: 0.9, covered: true, stepPassed: true } },
    });
    expect(stem.implicitCreditGranted).toBe(true);
    expect(stem.blockedReason).toBeNull();
    expect(stem.targets.derivative!.belief.implicitLogCredit).toBeGreaterThan(0);
  });

  it("never leases review:staging cards in #519 offline packs and keeps outbox replay idempotent without bypassing admission ledger", () => {
    const issuedAtMs = Date.parse("2026-10-05T08:00:00.000Z");
    const staged = createSimulatedStagingCard({ id: simCardUuid(101), ownerUserId: OWNER_ID, createdAt: new Date(issuedAtMs), staged: true });
    const admitted = createSimulatedStagingCard({ id: simCardUuid(102), ownerUserId: OWNER_ID, createdAt: new Date(issuedAtMs), staged: false, localDateForActive: "2026-10-05" });
    const serverCards = new Map([
      [staged.card.id, createInitialOfflineFsrsSnapshot(staged.card.id, issuedAtMs, 1)],
      [admitted.card.id, createInitialOfflineFsrsSnapshot(admitted.card.id, issuedAtMs, 1)],
    ]);
    const issued = issueReviewQueueOfflineLease({
      leaseId: simCardUuid(500), workspaceId: WORKSPACE_ID, learnerId: OWNER_ID, issuedAtMs,
      queue: [staged, admitted], serverCards,
    });
    expect(issued.ok).toBe(true);
    if (!issued.ok) throw new Error("expected lease issued");
    expect(issued.lease.cards.map((c) => c.cardId)).toEqual([admitted.card.id]);

    const entry = {
      leaseId: issued.lease.leaseId, seq: 1, cardId: admitted.card.id,
      expectedCardRevision: 1, rating: "good" as const, clientReviewedAtMs: issuedAtMs + 60_000,
    };
    const firstSync = reconcileReviewQueueOfflineOutbox({
      lease: issued.lease, serverCards, stagingCardIds: new Set([staged.card.id]),
      serverReceiptAtMs: issuedAtMs + 120_000, entries: [entry],
    });
    expect(firstSync.ok).toBe(true);
    if (!firstSync.ok) throw new Error("expected sync ok");
    expect(firstSync.settledCount).toBe(1);
    expect(firstSync.updatedServerCards[admitted.card.id]!.reps).toBe(1);

    const duplicateSync = reconcileReviewQueueOfflineOutbox({
      lease: issued.lease, serverCards: firstSync.updatedServerCards, processedLedger: firstSync.nextProcessedLedger,
      stagingCardIds: new Set([staged.card.id]), serverReceiptAtMs: issuedAtMs + 180_000, entries: [entry],
    });
    expect(duplicateSync.ok).toBe(true);
    if (!duplicateSync.ok) throw new Error("expected duplicate sync ok");
    expect(duplicateSync.settledCount).toBe(0);
    expect(duplicateSync.replayedCount).toBe(1);
    expect(duplicateSync.updatedServerCards[admitted.card.id]!.reps).toBe(1);
    expect(countAdmittedCardsForLocalDay([staged.card, admitted.card], "2026-10-05")).toBe(1);
  });

  it("supports inactiveDays and onBeforeDay hooks for Wave A-1b 14-day interruption simulations", () => {
    const inactiveDays = new Set(Array.from({ length: 14 }, (_, idx) => 20 + idx));
    const hookDays: number[] = [];
    const report = runStagingDebtSimulation({
      days: 45, incomingCardsPerDay: 8, gated: true, discipline: "stem", dailyBudgetMinutes: 25,
      inactiveDays, onBeforeDay: ({ dayIndex }) => { if (dayIndex === 34) hookDays.push(dayIndex); },
    });
    expect(hookDays).toEqual([34]);
    for (let d = 20; d < 34; d += 1) {
      expect(report.days[d]!.actualReviewedMinutes).toBe(0);
      expect(report.days[d]!.admittedNewCards).toBe(0);
    }
  });
});

describe("Wave A-1b: 90-day simulation with 14-day interruption + honest wake-up debt write-down, WOOP, and 14-day synthesis cycle", () => {
  it("bounds wake-up day backlog after a consecutive 14-day interruption while strictly preserving card stability, reps, and lastReviewAt", () => {
    const inactiveDays = new Set(Array.from({ length: 14 }, (_, idx) => 30 + idx)); // Days 30..43 inactive, wake up on Day 44
    const wakeDayIndex = 44;
    const dailyCapCards = 8;
    const spreadDays = 7;

    const withoutWriteDown = runStagingDebtSimulation({
      days: 90,
      incomingCardsPerDay: 12,
      gated: true,
      discipline: "stem",
      dailyBudgetMinutes: 25,
      inactiveDays,
    });

    let preWriteDownOverdue = 0;
    let rescheduledCount = 0;
    let retainedTodayCount = 0;

    const withWriteDown = runStagingDebtSimulation({
      days: 90,
      incomingCardsPerDay: 12,
      gated: true,
      discipline: "stem",
      dailyBudgetMinutes: 25,
      inactiveDays,
      onBeforeDay: ({ dayIndex, localDate, now, deck }) => {
        if (dayIndex !== wakeDayIndex) return;
        const snapshotsBefore = new Map(
          deck.map((entry) => [
            entry.card.id,
            {
              stability: entry.state.fsrs?.stability ?? null,
              difficulty: entry.state.fsrs?.difficulty ?? null,
              reps: entry.state.reps,
              fsrsReps: entry.state.fsrs?.reps ?? null,
              lapses: entry.state.lapses,
              fsrsLapses: entry.state.fsrs?.lapses ?? null,
              lastReviewAt: entry.state.fsrs?.lastReview ?? null,
              lastGrade: entry.state.lastGrade,
              intervalDays: entry.state.intervalDays,
              retrievability: computeCardRetrievability(entry.state, now),
              staged: isStagingCard(entry.card),
              dueAt: entry.state.dueAt,
            },
          ]),
        );

        const applied = applyHonestDebtWriteDownToDeck(deck, {
          now,
          localDate,
          timeZone: "UTC",
          spreadDays,
          dailyCapCards,
        });
        preWriteDownOverdue = applied.plan.summary.evaluatedOverdueCards;
        rescheduledCount = applied.plan.summary.rescheduledCards;
        retainedTodayCount = applied.plan.summary.retainedTodayCards;
        expect(applied.plan.summary.preservedStabilityGuaranteed).toBe(true);

        deck.splice(0, deck.length, ...applied.deck);

        for (const afterEntry of deck) {
          const before = snapshotsBefore.get(afterEntry.card.id)!;
          expect(afterEntry.state.fsrs?.stability ?? null).toBe(before.stability);
          expect(afterEntry.state.fsrs?.difficulty ?? null).toBe(before.difficulty);
          expect(afterEntry.state.reps).toBe(before.reps);
          expect(afterEntry.state.fsrs?.reps ?? null).toBe(before.fsrsReps);
          expect(afterEntry.state.lapses).toBe(before.lapses);
          expect(afterEntry.state.fsrs?.lapses ?? null).toBe(before.fsrsLapses);
          expect(afterEntry.state.fsrs?.lastReview ?? null).toBe(before.lastReviewAt);
          expect(afterEntry.state.lastGrade).toBe(before.lastGrade);
          expect(afterEntry.state.intervalDays).toBe(before.intervalDays);
          expect(computeCardRetrievability(afterEntry.state, now)).toEqual(before.retrievability);
          if (before.staged) {
            expect(afterEntry.state.dueAt).toBe(before.dueAt);
          }
        }
      },
    });

    // 14 inactive days accumulated significant overdue debt (> dailyCapCards)
    expect(withoutWriteDown.days[wakeDayIndex]!.openingDueBacklog).toBeGreaterThan(20);
    expect(preWriteDownOverdue).toBe(withoutWriteDown.days[wakeDayIndex]!.openingDueBacklog);
    expect(rescheduledCount).toBe(preWriteDownOverdue - dailyCapCards);
    expect(retainedTodayCount).toBe(dailyCapCards);

    // First wake-up day backlog is strictly bounded by dailyCapCards (only same-day 'again' lapses remain at 22:00)
    expect(withWriteDown.days[wakeDayIndex]!.openingDueBacklog).toBe(dailyCapCards);
    expect(withWriteDown.days[wakeDayIndex]!.openingDueBacklog).toBeLessThan(
      withoutWriteDown.days[wakeDayIndex]!.openingDueBacklog,
    );
    expect(withWriteDown.days[wakeDayIndex]!.endOfDayDueBacklog).toBeLessThan(dailyCapCards);
    expect(withWriteDown.reviewTimeSummary.maxActualDailyMinutes).toBeLessThanOrEqual(25);
    expect(withWriteDown.backlogSummary.steadyStateMeanEndOfDayDueBacklog).toBeLessThanOrEqual(
      DEFAULT_STEM_DAILY_NEW_CARD_CAP,
    );
  });

  it("prioritizes higher forgetting risk (lower retrievability) and higher goalPriority ahead of stable/low-priority cards and validates WOOP + 14-day artifacts", () => {
    const t0 = new Date("2026-10-01T09:00:00.000Z");
    const wakeNow = new Date("2026-10-20T09:00:00.000Z");

    // Fragile card: 1 "again" lapse after initial "good", very low stability -> low retrievability at Day +19
    let fragileState = scheduleReview(createInitialState(simCardUuid(1), t0), "good", t0);
    fragileState = scheduleReview(fragileState, "again", new Date("2026-10-03T09:00:00.000Z"));

    // Stable card: multiple "easy" reviews -> high stability, still overdue by wakeNow when pulled earlier or after moderate gap
    let stableLowPrioState = scheduleReview(createInitialState(simCardUuid(2), t0), "easy", t0);
    stableLowPrioState = { ...stableLowPrioState, dueAt: "2026-10-18T09:00:00.000Z" };

    // Equal-risk cards with high vs low goalPriority
    const highGoalState = scheduleReview(createInitialState(simCardUuid(3), t0), "good", t0);
    const lowGoalState = scheduleReview(createInitialState(simCardUuid(4), t0), "good", t0);

    const fragile = { ...createSimulatedStagingCard({ id: simCardUuid(1), ownerUserId: OWNER_ID, createdAt: t0, staged: false, localDateForActive: "2026-10-01", goalPriority: 2 }), state: fragileState };
    const stableLow = { ...createSimulatedStagingCard({ id: simCardUuid(2), ownerUserId: OWNER_ID, createdAt: t0, staged: false, localDateForActive: "2026-10-01", goalPriority: 1 }), state: stableLowPrioState };
    const highGoal = { ...createSimulatedStagingCard({ id: simCardUuid(3), ownerUserId: OWNER_ID, createdAt: t0, staged: false, localDateForActive: "2026-10-01", goalPriority: 5 }), state: highGoalState };
    const lowGoal = { ...createSimulatedStagingCard({ id: simCardUuid(4), ownerUserId: OWNER_ID, createdAt: t0, staged: false, localDateForActive: "2026-10-01", goalPriority: 1 }), state: lowGoalState };
    const stagedIgnored = createSimulatedStagingCard({ id: simCardUuid(5), ownerUserId: OWNER_ID, createdAt: t0, staged: true, goalPriority: 5 });

    const plan = planHonestDebtWriteDown({
      candidates: [stableLow, lowGoal, fragile, highGoal, stagedIgnored].map((item) => ({
        cardId: item.card.id,
        card: item.card,
        state: item.state,
        goalPriority: item.goalPriority,
      })),
      now: wakeNow,
      localDate: "2026-10-20",
      timeZone: "UTC",
      spreadDays: 2,
      dailyCapCards: 2,
    });

    expect(plan.summary.evaluatedOverdueCards).toBe(4); // staged card excluded
    expect(plan.summary.retainedTodayCards).toBe(2);
    expect(plan.summary.rescheduledCards).toBe(2);
    expect(plan.summary.scheduleByDay).toEqual([
      { dayOffset: 0, localDate: "2026-10-20", count: 2 },
      { dayOffset: 1, localDate: "2026-10-21", count: 2 },
    ]);
    expect(debtWriteDownSummarySchema.parse(plan.summary)).toEqual(plan.summary);
    expect(JSON.stringify(plan.summary)).not.toContain(fragile.card.id);
    expect(JSON.stringify(plan.summary)).not.toContain(highGoal.card.id);

    // Legacy stored summary with historical cardIds is strictly scrubbed to pure counts
    const scrubbedLegacySummary = normalizeDebtWriteDownSummary({
      ...plan.summary,
      scheduleByDay: [
        { dayOffset: 0, localDate: "2026-10-20", count: 2, cardIds: [fragile.card.id, highGoal.card.id] },
        { dayOffset: 1, localDate: "2026-10-21", count: 2, cardIds: [lowGoal.card.id, stableLow.card.id] },
      ],
    });
    expect(scrubbedLegacySummary).toEqual(plan.summary);
    expect(JSON.stringify(scrubbedLegacySummary)).not.toContain(fragile.card.id);

    // Fragile card (lowest retrievability) and highGoal card (higher goalPriority than lowGoal) stay on Day 0
    expect(plan.assignments.slice(0, 2).map((a) => a.cardId)).toEqual([fragile.card.id, highGoal.card.id]);
    expect(plan.assignments.slice(2).map((a) => a.cardId)).toEqual([lowGoal.card.id, stableLow.card.id]);
    expect(plan.assignments[2]!.dayOffset).toBe(1);
    expect(plan.assignments[3]!.dayOffset).toBe(1);

    // Structured WOOP + 14-day synthesis artifact cycle contract & domain validation
    const woop = woopPlanSchema.parse({
      wish: "独立推导特征值分解与谱定理证明",
      outcome: "闭卷完成两道跨条件反例题并流利讲回",
      obstacle: "晚间疲劳时习惯直接点开完整解析产生流利度幻觉",
      ifThenPlan: "若想直接看解析，则先在空白纸写出已知条件与卡点行号满 5 分钟",
    });
    const cycle = buildFourteenDayArtifactCycle({
      artifactKind: "teach_back_recording",
      cycleStartDate: "2026-10-20",
      title: "谱定理与二次型几何意义独立讲回录音",
      status: "in_progress",
      summary: "覆盖正交对角化充要条件与退化反例",
    });
    expect(cycle).toEqual({
      artifactKind: "teach_back_recording",
      cycleStartDate: "2026-10-20",
      dueDate: "2026-11-03",
      title: "谱定理与二次型几何意义独立讲回录音",
      status: "in_progress",
      summary: "覆盖正交对角化充要条件与退化反例",
    });
    expect(
      synthesisArtifactCycleSchema.safeParse({
        ...cycle,
        dueDate: "2026-10-19",
      }).success,
    ).toBe(false);
    expect(
      learningLifecycleCommandSchema.parse({
        goalId: simCardUuid(77),
        expectedRevision: 3,
        lifecycle: "active",
        acceptedPolicy: "keep",
        debtWriteDown: { enabled: true, spreadDays: 7, dailyCapCards: 6 },
        woop,
        artifactCycle: cycle,
      }),
    ).toMatchObject({
      lifecycle: "active",
      debtWriteDown: { enabled: true, spreadDays: 7, dailyCapCards: 6 },
    });

    // Default overview schema stays strictly free of top-level goalCommitments, and legacy 3-key lifecycle response parses strictly
    const legacyStrictLifecycleResult = z.object({
      goal: learningGoalSchema,
      acceptedPolicy: z.literal("keep"),
      message: z.string(),
    }).strict();
    expect(
      legacyStrictLifecycleResult.safeParse({
        goal: {
          id: simCardUuid(77),
          workspaceId: WORKSPACE_ID,
          courseIds: [simCardUuid(90)],
          title: "谱理论",
          kind: "custom",
          targetDate: "2027-01-01",
          examDate: null,
          weeklyMinutes: 120,
          priority: 3,
          learningMode: "understand",
          successCriteria: "独立推导",
          revision: 4,
          lifecycle: "active",
          maintenanceIntervalDays: null,
          milestones: [],
          createdAt: "2026-10-01T00:00:00.000Z",
          updatedAt: "2026-10-20T09:00:00.000Z",
        },
        acceptedPolicy: "keep",
        message: "目标状态已保存。",
      }).success,
    ).toBe(true);
    expect(
      learningManagementOverviewSchema.safeParse({
        date: "2026-10-20",
        timeZone: "UTC",
        budget: null,
        acceptedVersion: 0,
        acceptedBlocks: [],
        committedMinutes: 0,
        remainingMinutes: 0,
        overcommittedMinutes: 0,
        tasks: [],
        recovery: { kind: "none", activityId: null, taskId: null, href: null },
        warnings: [],
        cardSessions: [],
        maintenanceTasks: [],
        goalCommitments: [],
      }).success,
    ).toBe(false);
  });
});
