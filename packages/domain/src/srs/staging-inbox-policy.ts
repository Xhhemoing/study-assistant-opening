import type { RequirementProfileKind, ReviewCard, ReviewGrade, ReviewState } from "@aistudy/contracts";
import {
  REVIEW_STAGING_TAG,
  type StagingAdmissionBlockedReason,
  type StagingDiscipline,
  type StagingInboxSummary,
} from "../../../contracts/src/reviews";
import { createInitialState, scheduleReview } from "./scheduler";

export { REVIEW_STAGING_TAG };
export type { StagingAdmissionBlockedReason, StagingDiscipline, StagingInboxSummary };

export const STAGING_ADMITTED_DAY_TAG_PREFIX = "staging-admitted:" as const;
export const STAGING_RECEIPT_TAG_PREFIX = "staging-receipt:" as const;
export const DEFAULT_STEM_DAILY_NEW_CARD_CAP = 8;
export const DEFAULT_NON_STEM_DAILY_NEW_CARD_CAP = 4;
export const DEFAULT_DUE_BEFORE_NEW_BACKLOG_THRESHOLD = 0;

const LOCAL_DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const UTF8_ENCODER = new TextEncoder();

function encodeClientKeyHex(clientKey: string): string {
  let out = "";
  for (const byte of UTF8_ENCODER.encode(clientKey.trim())) out += byte.toString(16).padStart(2, "0");
  return out;
}

export function isStemRequirementProfileKind(kind?: RequirementProfileKind | null): boolean {
  return kind === "mathematical-procedural" || kind === "programming-project";
}

export function resolveDisciplineFromProfileKind(kind?: RequirementProfileKind | null): StagingDiscipline {
  return isStemRequirementProfileKind(kind) ? "stem" : "non_stem";
}

export function resolveDailyNewCardCap(input: {
  discipline: StagingDiscipline;
  overrideCap?: number;
  remainingBudgetMinutes?: number;
  minutesPerNewCard?: number;
}): number {
  const baseCap = input.discipline === "stem" ? DEFAULT_STEM_DAILY_NEW_CARD_CAP : DEFAULT_NON_STEM_DAILY_NEW_CARD_CAP;
  if (input.overrideCap !== undefined && !Number.isFinite(input.overrideCap)) return 0;
  const configuredCap = typeof input.overrideCap === "number"
    ? Math.max(0, Math.min(baseCap, Math.floor(input.overrideCap)))
    : baseCap;
  if (input.remainingBudgetMinutes !== undefined || input.minutesPerNewCard !== undefined) {
    if (
      typeof input.remainingBudgetMinutes !== "number"
      || typeof input.minutesPerNewCard !== "number"
      || !Number.isFinite(input.remainingBudgetMinutes)
      || !Number.isFinite(input.minutesPerNewCard)
      || input.minutesPerNewCard <= 0
    ) {
      return 0;
    }
    return Math.min(configuredCap, Math.max(0, Math.floor(input.remainingBudgetMinutes / input.minutesPerNewCard)));
  }
  return configuredCap;
}

export function isStagingCard(card: Pick<ReviewCard, "tags">): boolean {
  return Array.isArray(card.tags) && card.tags.includes(REVIEW_STAGING_TAG);
}

export function isReservedStagingSystemTag(tag: string): boolean {
  return tag === REVIEW_STAGING_TAG
    || tag.startsWith(STAGING_ADMITTED_DAY_TAG_PREFIX)
    || tag.startsWith(STAGING_RECEIPT_TAG_PREFIX);
}

export function buildAdmittedDayTag(localDate: string): string {
  if (!LOCAL_DAY_RE.test(localDate)) throw new RangeError(`Invalid localDate: ${localDate}`);
  return `${STAGING_ADMITTED_DAY_TAG_PREFIX}${localDate}`;
}

export function countAdmittedCardsForLocalDay(
  cards: readonly { readonly tags: readonly string[] }[],
  localDate: string,
): number {
  const expected = buildAdmittedDayTag(localDate);
  let count = 0;
  for (const card of cards) if (Array.isArray(card.tags) && card.tags.includes(expected)) count += 1;
  return count;
}

export function buildStagingReceiptTag(input: {
  clientKey: string;
  discipline: StagingDiscipline;
  maxCards?: number;
  localDate: string;
  orderIndex: number;
}): string {
  const maxPart = input.maxCards === undefined ? "auto" : String(input.maxCards);
  const orderPart = String(Math.max(0, Math.floor(input.orderIndex))).padStart(3, "0");
  return `${STAGING_RECEIPT_TAG_PREFIX}${encodeClientKeyHex(input.clientKey)}:${input.discipline}:${maxPart}:${input.localDate}:${orderPart}`;
}

export type StagingReceiptReplayMatch =
  | { status: "none" }
  | { status: "replayed"; admittedCardIds: string[]; localDate: string }
  | { status: "conflict" };

export function findStagingReceiptReplay(
  cards: readonly { readonly id: string; readonly tags: readonly string[] }[],
  input: { clientKey: string; discipline: StagingDiscipline; maxCards?: number },
): StagingReceiptReplayMatch {
  const prefix = `${STAGING_RECEIPT_TAG_PREFIX}${encodeClientKeyHex(input.clientKey)}:`;
  const expectedMax = input.maxCards === undefined ? "auto" : String(input.maxCards);
  const matched: Array<{ id: string; order: number; localDate: string }> = [];
  for (const card of cards) {
    if (!Array.isArray(card.tags)) continue;
    for (const tag of card.tags) {
      if (!tag.startsWith(prefix)) continue;
      const [discipline, maxPart, localDate, orderRaw] = tag.slice(prefix.length).split(":");
      const order = Number(orderRaw ?? 0);
      if (
        discipline !== input.discipline
        || maxPart !== expectedMax
        || !localDate
        || !LOCAL_DAY_RE.test(localDate)
        || !Number.isFinite(order)
        || order < 0
      ) {
        return { status: "conflict" };
      }
      matched.push({ id: card.id, order, localDate });
    }
  }
  if (!matched.length) return { status: "none" };
  const anchorDate = matched[0]!.localDate;
  if (matched.some((entry) => entry.localDate !== anchorDate)) return { status: "conflict" };
  matched.sort((a, b) => a.order - b.order || a.id.localeCompare(b.id));
  return { status: "replayed", admittedCardIds: matched.map((entry) => entry.id), localDate: anchorDate };
}

export function promoteCardTagsFromStaging(
  currentTags: readonly string[],
  input: { localDate: string; clientKey?: string; discipline: StagingDiscipline; maxCards?: number; orderIndex?: number },
): string[] {
  const retained = currentTags.filter((t) => t !== REVIEW_STAGING_TAG && !t.startsWith(STAGING_ADMITTED_DAY_TAG_PREFIX));
  const next = [...retained, buildAdmittedDayTag(input.localDate)];
  if (input.clientKey !== undefined) {
    next.push(buildStagingReceiptTag({
      clientKey: input.clientKey,
      discipline: input.discipline,
      maxCards: input.maxCards,
      localDate: input.localDate,
      orderIndex: input.orderIndex ?? 0,
    }));
  }
  return [...new Set(next)];
}

export type NewCardAdmissionGateDecision = {
  discipline: StagingDiscipline;
  dailyNewCap: number;
  remainingDailyAllowance: number;
  canAdmitNewCards: boolean;
  blockedReason: StagingAdmissionBlockedReason | null;
};

/** Enforces Due-Before-New and STEM (<=8/day) / non-STEM (<=4/day) daily active admission caps. */
export function evaluateNewCardAdmissionGate(input: {
  discipline: StagingDiscipline;
  dueBacklogCount: number;
  admittedTodayCount: number;
  dueBacklogThreshold?: number;
  overrideCap?: number;
  remainingBudgetMinutes?: number;
  minutesPerNewCard?: number;
}): NewCardAdmissionGateDecision {
  const baseDailyCap = resolveDailyNewCardCap({ discipline: input.discipline, overrideCap: input.overrideCap });
  if (!Number.isFinite(input.dueBacklogCount)) {
    return {
      discipline: input.discipline,
      dailyNewCap: baseDailyCap,
      remainingDailyAllowance: 0,
      canAdmitNewCards: false,
      blockedReason: "due_backlog_must_clear_first",
    };
  }
  if (!Number.isFinite(input.admittedTodayCount)) {
    return {
      discipline: input.discipline,
      dailyNewCap: baseDailyCap,
      remainingDailyAllowance: 0,
      canAdmitNewCards: false,
      blockedReason: "daily_new_cap_reached",
    };
  }
  const threshold = input.dueBacklogThreshold === undefined
    ? DEFAULT_DUE_BEFORE_NEW_BACKLOG_THRESHOLD
    : Number.isFinite(input.dueBacklogThreshold)
      ? Math.max(0, Math.floor(input.dueBacklogThreshold))
      : 0;
  const effectiveCap = resolveDailyNewCardCap(input);
  const dueBacklog = Math.max(0, Math.floor(input.dueBacklogCount));
  const admittedToday = Math.max(0, Math.floor(input.admittedTodayCount));
  const remainingFromCap = Math.max(0, effectiveCap - admittedToday);
  if (dueBacklog > threshold) {
    return {
      discipline: input.discipline,
      dailyNewCap: baseDailyCap,
      remainingDailyAllowance: Math.max(0, baseDailyCap - admittedToday),
      canAdmitNewCards: false,
      blockedReason: "due_backlog_must_clear_first",
    };
  }
  if (remainingFromCap <= 0) {
    return {
      discipline: input.discipline,
      dailyNewCap: baseDailyCap,
      remainingDailyAllowance: 0,
      canAdmitNewCards: false,
      blockedReason: "daily_new_cap_reached",
    };
  }
  return {
    discipline: input.discipline,
    dailyNewCap: baseDailyCap,
    remainingDailyAllowance: remainingFromCap,
    canAdmitNewCards: true,
    blockedReason: null,
  };
}

export function buildStagingInboxSummary(input: {
  localDate: string;
  timeZone: string;
  discipline: StagingDiscipline;
  stagingCount: number;
  dueBacklogCount: number;
  admittedTodayCount: number;
  dueBacklogThreshold?: number;
  overrideCap?: number;
  remainingBudgetMinutes?: number;
  minutesPerNewCard?: number;
}): StagingInboxSummary {
  const gate = evaluateNewCardAdmissionGate(input);
  return {
    localDate: input.localDate,
    timeZone: input.timeZone,
    discipline: input.discipline,
    stagingCount: Number.isFinite(input.stagingCount) ? Math.max(0, Math.floor(input.stagingCount)) : 0,
    dueBacklogCount: Number.isFinite(input.dueBacklogCount) ? Math.max(0, Math.floor(input.dueBacklogCount)) : 0,
    admittedTodayCount: Number.isFinite(input.admittedTodayCount) ? Math.max(0, Math.floor(input.admittedTodayCount)) : 0,
    dailyNewCap: gate.dailyNewCap,
    remainingDailyAllowance: gate.remainingDailyAllowance,
    canAdmitNewCards: gate.canAdmitNewCards,
    blockedReason: gate.blockedReason,
  };
}

export type SimulatedDeckEntry = {
  card: ReviewCard;
  state: ReviewState;
  goalPriority: number;
  syllabusWeight?: number;
};

export type SimulationDayHookContext = {
  dayIndex: number;
  localDate: string;
  now: Date;
  deck: SimulatedDeckEntry[];
};

export function createSimulatedStagingCard(input: {
  id: string;
  ownerUserId: string;
  createdAt: Date;
  staged: boolean;
  localDateForActive?: string;
  goalPriority?: number;
  syllabusWeight?: number;
  reviewKind?: "concept" | "question";
}): SimulatedDeckEntry {
  const tags: string[] = [input.reviewKind === "question" ? "review:question" : "review:concept"];
  if (input.staged) tags.push(REVIEW_STAGING_TAG);
  else if (input.localDateForActive) tags.push(buildAdmittedDayTag(input.localDateForActive));
  return {
    card: {
      id: input.id, ownerUserId: input.ownerUserId, front: `Prompt ${input.id}`, back: `Answer ${input.id}`,
      sourceDocumentId: null, syllabusPointId: null, tags, courseId: null, skillLabel: null,
      archived: false, contentVersion: 1, pausedUntil: null, maintainUntil: null,
      excludeFromAssessment: false, createdAt: input.createdAt.toISOString(),
    },
    state: createInitialState(input.id, input.createdAt),
    goalPriority: input.goalPriority ?? 3,
    ...(input.syllabusWeight !== undefined ? { syllabusWeight: input.syllabusWeight } : {}),
  };
}

export function applySimulatedReviewGrade(entry: SimulatedDeckEntry, grade: ReviewGrade, reviewedAt: Date): SimulatedDeckEntry {
  return { ...entry, state: scheduleReview(entry.state, grade, reviewedAt) };
}
