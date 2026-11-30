import {
  debtWriteDownSummarySchema,
  goalHibernationStateSchema,
  synthesisArtifactCycleSchema,
  woopPlanSchema,
  type DayAdjustmentCapacitySummary,
  type DebtWriteDownSummary,
  type GoalHibernationState,
  type LearningGoal,
  type PlannedBlock,
  type ReviewCard,
  type ReviewState,
  type SynthesisArtifactCycle,
  type SynthesisArtifactKind,
  type SynthesisArtifactStatus,
  type TimeBlock,
  type WoopPlan,
} from "@aistudy/contracts";
import { computeCardRetrievability } from "../srs/scheduler";
import { isStagingCard, REVIEW_STAGING_TAG } from "../srs/staging-inbox-policy";
import { addLocalDays } from "./daily-draft";
import { resolveLocalDayBounds, resolveWorkspaceTimeZone } from "./local-day-bounds";
import { availableTimeSlots } from "./planning-time";

export { REVIEW_STAGING_TAG };

/** One workspace cap. Accepted work remains fixed even when it exceeds a newly reduced cap. */
export function allocateLearningCapacity(input: {
  dailyMinutes: number;
  bufferMinutes: number;
  spentMinutes: number;
  free: readonly TimeBlock[];
  accepted: readonly PlannedBlock[];
  reservations: readonly { key: string; minutes: number }[];
  acceptedTaskIds?: ReadonlySet<string>;
  /** Optional active day-exception ceiling for remaining work after the declaration instant. */
  exceptionCapMinutes?: number | null;
}) {
  const accepted = [...input.accepted].map(block => [Date.parse(block.start), Date.parse(block.end)] as const).sort((a, b) => a[0] - b[0]);
  let acceptedMs = 0, end = -Infinity;
  for (const [start, until] of accepted) { acceptedMs += Math.max(0, until - Math.max(start, end)); end = Math.max(end, until); }
  const acceptedIds = input.acceptedTaskIds ?? new Set(input.accepted.map(block => block.taskId));
  const reservations = new Map<string, number>();
  for (const item of input.reservations) {
    if (item.key.startsWith("task:") && acceptedIds.has(item.key.slice(5))) continue;
    reservations.set(item.key, Math.max(reservations.get(item.key) ?? 0, item.minutes));
  }
  const committedMinutes = acceptedMs / 60000 + input.spentMinutes + [...reservations.values()].reduce((sum, value) => sum + value, 0);
  const dailyRemaining = Math.max(0, input.dailyMinutes - input.bufferMinutes - committedMinutes);
  const effectiveRemaining = input.exceptionCapMinutes == null
    ? dailyRemaining
    : Math.max(0, Math.min(dailyRemaining, input.exceptionCapMinutes));
  let remaining = effectiveRemaining;
  const free: TimeBlock[] = [];
  const slots = availableTimeSlots([...input.free, ...input.accepted.map(block => ({ start: block.start, end: block.end, kind: "locked" as const }))]);
  for (const slot of slots) {
    const from = Date.parse(slot.start), until = Math.min(Date.parse(slot.end), from + remaining * 60000);
    if (until > from) { free.push({ start: slot.start, end: new Date(until).toISOString(), kind: "free" }); remaining -= (until - from) / 60000; }
  }
  return {
    committedMinutes,
    remainingMinutes: effectiveRemaining,
    overcommittedMinutes: Math.max(0, committedMinutes + input.bufferMinutes - input.dailyMinutes),
    free,
  };
}

export function learningRecoveryChoice(input: { activityId: string | null; taskId: string | null; pending: boolean }) {
  return { kind: input.activityId ? "continue" as const : input.pending ? "replan" as const : "none" as const, activityId: input.activityId, taskId: input.taskId };
}

function roundMinutes(value: number): number {
  return Math.round(Math.max(0, value) * 1000) / 1000;
}

/**
 * Exact [minAfter, maxAfter] bounds for an activity whose only known time metric
 * is total duration `minutes`, relative to a day-exception `effectiveAtMs`.
 */
export function straddlingUsageBounds(input: {
  minutes: number;
  startMs: number | null;
  endMs: number | null;
  effectiveAtMs: number;
}): { minAfter: number; maxAfter: number } {
  const total = Math.max(0, input.minutes);
  if (total === 0) return { minAfter: 0, maxAfter: 0 };
  const startMs = input.startMs !== null && Number.isFinite(input.startMs) ? input.startMs : null;
  const endMs = input.endMs !== null && Number.isFinite(input.endMs) ? input.endMs : null;
  if (startMs !== null && startMs >= input.effectiveAtMs) {
    return { minAfter: total, maxAfter: total };
  }
  if (endMs !== null && endMs <= input.effectiveAtMs) {
    return { minAfter: 0, maxAfter: 0 };
  }
  // Straddles effectiveAt (or lacks boundary timestamps) with only total elapsed minutes.
  const wallBefore = startMs !== null ? Math.max(0, (input.effectiveAtMs - startMs) / 60_000) : Infinity;
  const wallAfter = endMs !== null ? Math.max(0, (endMs - input.effectiveAtMs) / 60_000) : Infinity;
  if (Number.isFinite(wallBefore) && Number.isFinite(wallAfter) && wallBefore + wallAfter + 1e-6 < total) {
    // Clock skew or paused/non-wall elapsed duration: stay conservatively within [0, total].
    return { minAfter: 0, maxAfter: total };
  }
  const minAfter = Number.isFinite(wallBefore) ? Math.max(0, Math.min(total, total - wallBefore)) : 0;
  const maxAfter = Number.isFinite(wallAfter) ? Math.max(minAfter, Math.min(total, wallAfter)) : total;
  return { minAfter: roundMinutes(minAfter), maxAfter: roundMinutes(maxAfter) };
}

/**
 * Post-replacement capacity formula:
 * available = max(0, min(D - B - Sday, remainingMinutes - Safter))
 * shortfall = max(0, F - available)
 * Returns usageUncertain=true ONLY when straddling usage bounds change feasibility of F.
 */
export function evaluateDayExceptionCapacity(input: {
  dailyMinutes: number | null;
  bufferMinutes: number | null;
  dayUsedMinutes: number;
  exceptionRemainingMinutes: number | null;
  afterLowerMinutes: number;
  afterUpperMinutes: number;
  requiredMinutes: number;
}): DayAdjustmentCapacitySummary {
  const dailyCap = input.dailyMinutes !== null ? input.dailyMinutes - (input.bufferMinutes ?? 0) : null;
  const dayRemaining = dailyCap !== null ? Math.max(0, dailyCap - input.dayUsedMinutes) : null;
  const excUpper = input.exceptionRemainingMinutes !== null
    ? Math.max(0, input.exceptionRemainingMinutes - input.afterLowerMinutes)
    : null;
  const excLower = input.exceptionRemainingMinutes !== null
    ? Math.max(0, input.exceptionRemainingMinutes - input.afterUpperMinutes)
    : null;

  let availableUpperMinutes: number;
  let availableLowerMinutes: number;
  if (dayRemaining !== null && excUpper !== null && excLower !== null) {
    availableUpperMinutes = Math.max(0, Math.min(dayRemaining, excUpper));
    availableLowerMinutes = Math.max(0, Math.min(dayRemaining, excLower));
  } else if (excUpper !== null && excLower !== null) {
    availableUpperMinutes = Math.max(0, excUpper);
    availableLowerMinutes = Math.max(0, excLower);
  } else if (dayRemaining !== null) {
    availableUpperMinutes = Math.max(0, dayRemaining);
    availableLowerMinutes = availableUpperMinutes;
  } else {
    availableUpperMinutes = 1440;
    availableLowerMinutes = 1440;
  }

  const requiredMinutes = roundMinutes(input.requiredMinutes);
  const availLower = roundMinutes(availableLowerMinutes);
  const availUpper = roundMinutes(availableUpperMinutes);
  const feasibleLower = requiredMinutes <= availLower + 1e-6;
  const feasibleUpper = requiredMinutes <= availUpper + 1e-6;
  const usageUncertain = !feasibleLower && feasibleUpper;
  const shortfallMinutes = feasibleUpper ? 0 : roundMinutes(Math.max(0, requiredMinutes - availUpper));

  return {
    dailyMinutes: input.dailyMinutes,
    bufferMinutes: input.bufferMinutes,
    dayUsedMinutes: roundMinutes(input.dayUsedMinutes),
    exceptionRemainingMinutes: input.exceptionRemainingMinutes,
    afterLowerMinutes: roundMinutes(input.afterLowerMinutes),
    afterUpperMinutes: roundMinutes(input.afterUpperMinutes),
    availableLowerMinutes: availLower,
    availableUpperMinutes: availUpper,
    requiredMinutes,
    shortfallMinutes,
    usageUncertain,
  };
}

/**
 * Finds one indivisible continuous slot of `durationMinutes` inside `freeSlots`.
 * Never truncates or splits a task duration.
 */
export function findContinuousFreeSlot(input: {
  freeSlots: readonly TimeBlock[];
  durationMinutes: number;
  earliestMs: number;
  dueMs?: number | null;
  preferredStartMs?: number | null;
  /** Current instant so default slots inside an in-progress gap reserve confirmation buffer when slack permits. */
  confirmBufferNowMs?: number | null;
}): TimeBlock | null {
  const durationMs = input.durationMinutes * 60_000;
  if (!Number.isFinite(durationMs) || durationMs <= 0) return null;
  const dueMs = input.dueMs != null && Number.isFinite(input.dueMs) ? input.dueMs : Number.POSITIVE_INFINITY;
  const sorted = [...input.freeSlots]
    .filter((slot) => slot.kind === "free")
    .map((slot) => ({ start: Date.parse(slot.start), end: Date.parse(slot.end) }))
    .filter((slot) => Number.isFinite(slot.start) && Number.isFinite(slot.end) && slot.end > slot.start)
    .sort((a, b) => a.start - b.start || a.end - b.end);

  if (input.preferredStartMs != null && Number.isFinite(input.preferredStartMs)) {
    const start = input.preferredStartMs;
    const end = start + durationMs;
    if (start >= input.earliestMs && end <= dueMs) {
      const fits = sorted.some((slot) => start >= slot.start && end <= slot.end);
      return fits ? { start: new Date(start).toISOString(), end: new Date(end).toISOString(), kind: "free" } : null;
    }
    return null;
  }

  for (const slot of sorted) {
    const baseStart = Math.max(slot.start, input.earliestMs);
    const slotLimit = Math.min(slot.end, dueMs);
    if (baseStart + durationMs > slotLimit) continue;

    let chosenStart = baseStart;
    if (
      input.confirmBufferNowMs != null
      && Number.isFinite(input.confirmBufferNowMs)
      && baseStart <= input.confirmBufferNowMs
    ) {
      const ceilMinute = Math.ceil(input.confirmBufferNowMs / 60_000) * 60_000;
      const bufferedCandidates = [
        ceilMinute + 5 * 60_000,
        ceilMinute + 2 * 60_000,
        ceilMinute + 1 * 60_000,
        ceilMinute,
      ];
      for (const candidate of bufferedCandidates) {
        if (candidate >= baseStart && candidate + durationMs <= slotLimit) {
          chosenStart = candidate;
          break;
        }
      }
    }

    return {
      start: new Date(chosenStart).toISOString(),
      end: new Date(chosenStart + durationMs).toISOString(),
      kind: "free",
    };
  }
  return null;
}

export const DEFAULT_DEBT_WRITE_DOWN_SPREAD_DAYS = 7;
export const DEFAULT_DEBT_WRITE_DOWN_DAILY_CAP_CARDS = 8;
export const DEFAULT_SYNTHESIS_ARTIFACT_CYCLE_DAYS = 14;

export const SYNTHESIS_ARTIFACT_KIND_LABELS: Record<SynthesisArtifactKind, string> = {
  structured_critique_note: "结构化思辨笔记",
  teach_back_recording: "独立讲回录音",
  runnable_verified_solution: "可运行/可验算解题方案",
  multi_draft_essay: "多稿深度文章",
};

export const SYNTHESIS_ARTIFACT_STATUS_LABELS: Record<SynthesisArtifactStatus, string> = {
  planned: "已计划",
  in_progress: "进行中",
  completed: "已完成",
};

export function normalizeWoopPlan(raw: unknown): WoopPlan | null {
  const parsed = woopPlanSchema.safeParse(raw);
  return parsed.success ? parsed.data : null;
}

export function normalizeSynthesisArtifactCycle(raw: unknown): SynthesisArtifactCycle | null {
  const parsed = synthesisArtifactCycleSchema.safeParse(raw);
  return parsed.success ? parsed.data : null;
}

export function normalizeGoalHibernationState(
  raw: unknown,
  fallbackLifecycle: LearningGoal["lifecycle"] = "active",
): GoalHibernationState {
  const parsed = goalHibernationStateSchema.safeParse(raw);
  if (parsed.success) return parsed.data;
  return {
    hibernating: fallbackLifecycle === "paused",
    hibernatedAt: null,
    resumedAt: null,
    reason: null,
  };
}

export function normalizeDebtWriteDownSummary(raw: unknown): DebtWriteDownSummary | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const candidate = raw as Record<string, unknown>;
  const sanitized = Array.isArray(candidate.scheduleByDay)
    ? {
        ...candidate,
        scheduleByDay: candidate.scheduleByDay.map((item) => {
          if (!item || typeof item !== "object" || Array.isArray(item)) return item;
          const slice = item as Record<string, unknown>;
          return {
            dayOffset: slice.dayOffset,
            localDate: slice.localDate,
            count:
              typeof slice.count === "number"
                ? slice.count
                : Array.isArray(slice.cardIds)
                  ? slice.cardIds.length
                  : slice.count,
          };
        }),
      }
    : candidate;
  const parsed = debtWriteDownSummarySchema.safeParse(sanitized);
  return parsed.success ? parsed.data : null;
}

export function buildFourteenDayArtifactCycle(input: {
  artifactKind: SynthesisArtifactKind;
  cycleStartDate: string;
  dueDate?: string;
  title: string;
  status?: SynthesisArtifactStatus;
  summary?: string;
}): SynthesisArtifactCycle {
  const dueDate = input.dueDate ?? addLocalDays(input.cycleStartDate, DEFAULT_SYNTHESIS_ARTIFACT_CYCLE_DAYS);
  const trimmedSummary = input.summary?.trim();
  return synthesisArtifactCycleSchema.parse({
    artifactKind: input.artifactKind,
    cycleStartDate: input.cycleStartDate,
    dueDate,
    title: input.title,
    status: input.status ?? "planned",
    ...(trimmedSummary ? { summary: trimmedSummary } : {}),
  });
}

export function deriveGoalHibernationTransition(input: {
  previous: GoalHibernationState | null;
  previousLifecycle: LearningGoal["lifecycle"];
  nextLifecycle: LearningGoal["lifecycle"];
  hibernationInput?: { hibernating?: boolean; reason?: string | null };
  nowIso: string;
}): GoalHibernationState {
  const prev = input.previous ?? {
    hibernating: input.previousLifecycle === "paused",
    hibernatedAt: null,
    resumedAt: null,
    reason: null,
  };
  const explicitHibernating = input.hibernationInput?.hibernating;
  const nextHibernating = explicitHibernating !== undefined
    ? explicitHibernating && !["archived", "stopped"].includes(input.nextLifecycle)
    : input.nextLifecycle === "paused";
  const reason = input.hibernationInput?.reason !== undefined
    ? (input.hibernationInput.reason?.trim() || null)
    : (nextHibernating ? (prev.reason ?? null) : null);

  if (nextHibernating) {
    return {
      hibernating: true,
      hibernatedAt: prev.hibernating && prev.hibernatedAt ? prev.hibernatedAt : input.nowIso,
      resumedAt: prev.resumedAt,
      reason,
    };
  }
  const wokeUp = prev.hibernating || input.previousLifecycle === "paused";
  return {
    hibernating: false,
    hibernatedAt: prev.hibernatedAt,
    resumedAt: wokeUp && ["active", "maintenance", "reduced"].includes(input.nextLifecycle)
      ? input.nowIso
      : prev.resumedAt,
    reason,
  };
}

export type HonestDebtWriteDownCandidate = {
  cardId: string;
  card: Pick<ReviewCard, "id" | "archived" | "autoPaused" | "pausedUntil" | "maintainUntil" | "tags">;
  state: ReviewState;
  goalPriority: number;
  syllabusWeight?: number;
};

export type HonestDebtWriteDownAssignment = {
  cardId: string;
  previousDueAt: string;
  newDueAt: string;
  dayOffset: number;
  targetLocalDate: string;
  rescheduled: boolean;
  retrievability: number | null;
  goalPriority: number;
};

export type HonestDebtWriteDownPlan = {
  assignments: HonestDebtWriteDownAssignment[];
  summary: DebtWriteDownSummary;
};

function clampInt(value: number | undefined, fallback: number, min: number, max: number): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return fallback;
  return Math.max(min, Math.min(max, Math.floor(value)));
}

function isOverdueWriteDownEligible(
  card: Pick<ReviewCard, "archived" | "autoPaused" | "pausedUntil" | "maintainUntil" | "tags">,
  state: ReviewState,
  now: Date,
  localDate: string,
): boolean {
  if (card.archived || card.autoPaused || isStagingCard(card)) return false;
  if (card.pausedUntil && Date.parse(card.pausedUntil) > now.getTime()) return false;
  if (card.maintainUntil && card.maintainUntil < localDate) return false;
  const dueMs = Date.parse(state.dueAt);
  return Number.isFinite(dueMs) && dueMs <= now.getTime();
}

/**
 * Honest wake-up debt write-down:
 * Staggers overdue cards across `today` (up to `dailyCapCards`) and the next `1..spreadDays`
 * ordered by forgetting risk (lowest FSRS retrievability first) and goal priority.
 * NEVER fabricates review logs or mutates stability, difficulty, reps, lapses, or lastReview.
 */
export function planHonestDebtWriteDown(input: {
  candidates: readonly HonestDebtWriteDownCandidate[];
  now: Date;
  localDate: string;
  timeZone?: string;
  spreadDays?: number;
  dailyCapCards?: number;
}): HonestDebtWriteDownPlan {
  const spreadDays = clampInt(input.spreadDays, DEFAULT_DEBT_WRITE_DOWN_SPREAD_DAYS, 1, 90);
  const dailyCapCards = clampInt(input.dailyCapCards, DEFAULT_DEBT_WRITE_DOWN_DAILY_CAP_CARDS, 1, 200);
  const zone = resolveWorkspaceTimeZone(input.timeZone);
  const nowMs = input.now.getTime();

  const scored = input.candidates
    .filter((entry) => isOverdueWriteDownEligible(entry.card, entry.state, input.now, input.localDate))
    .map((entry) => {
      const ret = computeCardRetrievability(entry.state, input.now);
      const retrievability = ret.retrievabilityStatus === "known" ? ret.retrievability : null;
      const effectivePriority = typeof entry.syllabusWeight === "number" && Number.isFinite(entry.syllabusWeight)
        ? Math.max(entry.goalPriority, entry.syllabusWeight)
        : entry.goalPriority;
      return {
        entry,
        retrievability,
        riskBucket: retrievability === null ? 101 : Math.round(retrievability * 100),
        effectivePriority,
      };
    });

  scored.sort((a, b) => {
    const aKnown = a.retrievability !== null;
    const bKnown = b.retrievability !== null;
    if (aKnown !== bKnown) return aKnown ? -1 : 1;
    if (a.riskBucket !== b.riskBucket) return a.riskBucket - b.riskBucket;
    if (b.effectivePriority !== a.effectivePriority) return b.effectivePriority - a.effectivePriority;
    if (b.entry.goalPriority !== a.entry.goalPriority) return b.entry.goalPriority - a.entry.goalPriority;
    if (a.retrievability !== null && b.retrievability !== null && a.retrievability !== b.retrievability) {
      return a.retrievability - b.retrievability;
    }
    const dueDiff = Date.parse(a.entry.state.dueAt) - Date.parse(b.entry.state.dueAt);
    if (Number.isFinite(dueDiff) && dueDiff !== 0) return dueDiff;
    return a.entry.cardId.localeCompare(b.entry.cardId);
  });

  const assignments: HonestDebtWriteDownAssignment[] = [];
  const buckets = new Map<number, { localDate: string; count: number }>();

  for (let idx = 0; idx < scored.length; idx += 1) {
    const { entry, retrievability } = scored[idx]!;
    let dayOffset = 0;
    if (idx >= dailyCapCards) {
      const deferredIdx = idx - dailyCapCards;
      const primaryCapacity = spreadDays * dailyCapCards;
      dayOffset = deferredIdx < primaryCapacity
        ? Math.floor(deferredIdx / dailyCapCards) + 1
        : ((deferredIdx - primaryCapacity) % spreadDays) + 1;
    }
    const targetLocalDate = dayOffset === 0 ? input.localDate : addLocalDays(input.localDate, dayOffset);
    let newDueAt = entry.state.dueAt;
    let rescheduled = false;
    if (dayOffset > 0) {
      const targetStartMs = resolveLocalDayBounds(targetLocalDate, zone).dayStart.getTime();
      newDueAt = new Date(Math.max(nowMs + 60_000, targetStartMs)).toISOString();
      rescheduled = newDueAt !== entry.state.dueAt;
    }

    assignments.push({
      cardId: entry.cardId,
      previousDueAt: entry.state.dueAt,
      newDueAt,
      dayOffset,
      targetLocalDate,
      rescheduled,
      retrievability,
      goalPriority: entry.goalPriority,
    });

    const bucket = buckets.get(dayOffset) ?? { localDate: targetLocalDate, count: 0 };
    bucket.count += 1;
    buckets.set(dayOffset, bucket);
  }

  const scheduleByDay = [...buckets.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([dayOffset, value]) => ({
      dayOffset,
      localDate: value.localDate,
      count: value.count,
    }));

  const rescheduledCards = assignments.filter((a) => a.rescheduled).length;
  const retainedTodayCards = assignments.length - rescheduledCards;

  return {
    assignments,
    summary: {
      enabled: true,
      evaluatedOverdueCards: assignments.length,
      rescheduledCards,
      retainedTodayCards,
      spreadDays,
      dailyCapCards,
      scheduleByDay,
      preservedStabilityGuaranteed: true,
      executedAt: input.now.toISOString(),
    },
  };
}

/**
 * Applies honest debt write-down to an in-memory deck strictly by updating `state.dueAt`
 * on deferred overdue cards while leaving `fsrs` (`stability`, `difficulty`, `reps`,
 * `lapses`, `lastReview`) and top-level `reps`/`lapses` completely untouched.
 */
export function applyHonestDebtWriteDownToDeck<
  T extends { card: ReviewCard; state: ReviewState; goalPriority: number; syllabusWeight?: number },
>(
  deck: readonly T[],
  options: {
    now: Date;
    localDate: string;
    timeZone?: string;
    spreadDays?: number;
    dailyCapCards?: number;
  },
): { deck: T[]; plan: HonestDebtWriteDownPlan } {
  const plan = planHonestDebtWriteDown({
    candidates: deck.map((entry) => ({
      cardId: entry.card.id,
      card: entry.card,
      state: entry.state,
      goalPriority: entry.goalPriority,
      syllabusWeight: entry.syllabusWeight,
    })),
    ...options,
  });
  const byCardId = new Map(plan.assignments.map((item) => [item.cardId, item]));
  const updatedDeck = deck.map((entry) => {
    const assignment = byCardId.get(entry.card.id);
    if (!assignment || !assignment.rescheduled) return entry;
    return {
      ...entry,
      state: {
        ...entry.state,
        dueAt: assignment.newDueAt,
      },
    };
  });
  return { deck: updatedDeck, plan };
}
