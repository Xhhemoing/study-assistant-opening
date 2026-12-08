import {
  evaluateRubricMicroFollowup,
  type ErrorClassification,
  type ReviewGrade,
  type ReviewState,
  type RubricCheckPoint,
  type RubricDimension,
  type SealVisualState,
} from "@aistudy/contracts";
import {
  scheduleReview,
  SRS_VERSION,
} from "@aistudy/domain";

export type VariantReviewDeadline = Parameters<typeof scheduleReview>[3];

export const EXPOSURE_HEARTBEAT_THRESHOLD_MS = 5_000 as const;
export const COLD_VARIANT_UNLOCK_WINDOW_MS = 24 * 60 * 60 * 1_000;
export const EXAM_48H_MIN_GAP_MS = 30 * 60 * 1_000;
export const EXAM_48H_MIN_INTERLEAVED_ATOMS = 2 as const;
export const REVIEW_UNDO_WINDOW_MS = 10_000 as const;
export const MICRO_FOLLOWUP_WINDOW_SECONDS = 15 as const;

export const DUAL_LEDGER_STORAGE_KEY = "vellum:dual-ledger:v1" as const;

export type ExposureSurface = "bilingual" | "hint" | "ai_explanation" | "explain";

export type ExposureHeartbeatInput = {
  userId: string;
  cardId: string;
  familyKey: string;
  sessionId: string;
  surface: ExposureSurface;
  dwellMs: number;
  variantSkinId?: string;
  nowMs?: number;
};

export type ExposureHeartbeatEvent = {
  eventId: string;
  eventKind: "exposure_heartbeat";
  userId: string;
  cardId: string;
  familyKey: string;
  sessionId: string;
  surface: ExposureSurface;
  dwellMs: number;
  cumulativeDwellMs: number;
  exposed: boolean;
  variantSkinId: string | null;
  recordedAtMs: number;
  recordedAt: string;
};

export type MisconceptionEdgePayload = {
  userId: string;
  cardId: string;
  familyKey: string;
  missingPoints: RubricDimension[];
  kintsugiGoldMend: true;
  recordedAt: string;
};

export type SealGradeAuditEvent = {
  eventId: string;
  eventKind: "seal_grade";
  userId: string;
  cardId: string;
  familyKey: string;
  sessionId: string;
  variantSkinId: string;
  sealState: SealVisualState;
  countedInSession: boolean;
  errorClassification: ErrorClassification | null;
  writeMisconceptionEdge: boolean;
  srsVersion: string;
  previousDueAt: string;
  nextDueAt: string;
  recordedAtMs: number;
  recordedAt: string;
};

export type ReviewUndoAuditEvent = {
  eventId: string;
  eventKind: "review_undo";
  userId: string;
  cardId: string;
  familyKey: string;
  targetEventId: string;
  undoToken: string;
  restoredDueAt: string;
  restoredStateSnapshot: ReviewState;
  recordedAtMs: number;
  recordedAt: string;
};

export type DualLedgerAuditEvent =
  | ExposureHeartbeatEvent
  | SealGradeAuditEvent
  | ReviewUndoAuditEvent;

export type MicroFollowupDirective = {
  missingPoint: RubricDimension;
  windowSeconds: typeof MICRO_FOLLOWUP_WINDOW_SECONDS;
  promptHint: string;
};

export type PendingUndoRecord = {
  undoToken: string;
  originalEventId: string;
  userId: string;
  cardId: string;
  familyKey: string;
  sessionId: string;
  submittedAtMs: number;
  previousReviewState: ReviewState;
  appliedReviewState: ReviewState;
  originalEvent: SealGradeAuditEvent;
  markedSessionAward: boolean;
  previousLastSkinId: string | null;
  consumed: boolean;
};

export type StorageLike = {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem?(key: string): void;
};

type SerializedDualLedgerState = {
  seq: number;
  events: DualLedgerAuditEvent[];
  dwellTotals: Array<[string, number]>;
  lastSkinByUserFamily: Array<[string, string]>;
  exposedSkinsByUserFamily?: Array<[string, string[]]>;
  sessionAwardKeys: string[];
  reviewStates: Array<[string, ReviewState]>;
  undoRecords: Array<[string, PendingUndoRecord]>;
};

export type DualLedgerStore = {
  nextEventId: (prefix: string) => string;
  getEvents: () => readonly DualLedgerAuditEvent[];
  appendEvent: (event: DualLedgerAuditEvent) => void;
  addDwellMs: (key: string, deltaMs: number) => number;
  getLastSkinId: (userId: string, familyKey: string) => string | null;
  setLastSkinId: (userId: string, familyKey: string, skinId: string | null) => void;
  addExposedSkinId?: (userId: string, familyKey: string, skinId: string) => void;
  hasExposedSkinId?: (userId: string, familyKey: string, skinId: string) => boolean;
  hasSessionAward: (userId: string, familyKey: string, sessionId: string) => boolean;
  markSessionAward: (userId: string, familyKey: string, sessionId: string) => void;
  unmarkSessionAward: (userId: string, familyKey: string, sessionId: string) => void;
  getReviewState: (userId: string, cardId: string) => ReviewState | null;
  setReviewState: (userId: string, cardId: string, state: ReviewState) => void;
  saveUndoRecord: (record: PendingUndoRecord) => void;
  getUndoRecord: (undoToken: string) => PendingUndoRecord | null;
  consumeUndoRecord: (undoToken: string) => void;
};

function cloneReviewState(state: ReviewState): ReviewState {
  return {
    ...state,
    fsrs: state.fsrs ? { ...state.fsrs } : state.fsrs,
  };
}

function userFamilyKey(userId: string, familyKey: string): string {
  return `${userId}::${familyKey}`;
}

function userCardKey(userId: string, cardId: string): string {
  return `${userId}::${cardId}`;
}

function sessionAwardKey(userId: string, familyKey: string, sessionId: string): string {
  return `${userId}::${familyKey}::${sessionId}`;
}

function dwellKey(userId: string, familyKey: string, sessionId: string): string {
  return `${userId}::${familyKey}::${sessionId}`;
}

/**
 * Creates a dual-ledger store backed by in-memory structures and an optional
 * `StorageLike` persistence layer so 5s exposure heartbeats survive `F5` reloads.
 */
export function createDualLedgerStore(options?: {
  storage?: StorageLike | null;
  storageKey?: string;
}): DualLedgerStore {
  const storage = options?.storage ?? null;
  const storageKey = options?.storageKey ?? DUAL_LEDGER_STORAGE_KEY;

  let seq = 0;
  let events: DualLedgerAuditEvent[] = [];
  const dwellTotals = new Map<string, number>();
  const lastSkinByUserFamily = new Map<string, string>();
  const exposedSkinsByUserFamily = new Map<string, Set<string>>();
  const sessionAwardKeys = new Set<string>();
  const reviewStates = new Map<string, ReviewState>();
  const undoRecords = new Map<string, PendingUndoRecord>();

  if (storage) {
    try {
      const raw = storage.getItem(storageKey);
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<SerializedDualLedgerState>;
        if (typeof parsed.seq === "number" && Number.isFinite(parsed.seq)) {
          seq = parsed.seq;
        }
        if (Array.isArray(parsed.events)) {
          events = parsed.events as DualLedgerAuditEvent[];
        }
        if (Array.isArray(parsed.dwellTotals)) {
          for (const [k, v] of parsed.dwellTotals) {
            if (typeof k === "string" && typeof v === "number") dwellTotals.set(k, v);
          }
        }
        if (Array.isArray(parsed.lastSkinByUserFamily)) {
          for (const [k, v] of parsed.lastSkinByUserFamily) {
            if (typeof k === "string" && typeof v === "string") lastSkinByUserFamily.set(k, v);
          }
        }
        if (Array.isArray(parsed.exposedSkinsByUserFamily)) {
          for (const [k, list] of parsed.exposedSkinsByUserFamily) {
            if (typeof k === "string" && Array.isArray(list)) {
              exposedSkinsByUserFamily.set(
                k,
                new Set(list.filter((s): s is string => typeof s === "string")),
              );
            }
          }
        }
        if (Array.isArray(parsed.sessionAwardKeys)) {
          for (const k of parsed.sessionAwardKeys) {
            if (typeof k === "string") sessionAwardKeys.add(k);
          }
        }
        if (Array.isArray(parsed.reviewStates)) {
          for (const [k, v] of parsed.reviewStates) {
            if (typeof k === "string" && v) reviewStates.set(k, cloneReviewState(v));
          }
        }
        if (Array.isArray(parsed.undoRecords)) {
          for (const [k, v] of parsed.undoRecords) {
            if (typeof k === "string" && v) undoRecords.set(k, v);
          }
        }
      }
    } catch {
      // Ignore corrupt local snapshot; start fresh in memory.
    }
  }

  const persist = () => {
    if (!storage) return;
    const payload: SerializedDualLedgerState = {
      seq,
      events,
      dwellTotals: [...dwellTotals.entries()],
      lastSkinByUserFamily: [...lastSkinByUserFamily.entries()],
      exposedSkinsByUserFamily: [...exposedSkinsByUserFamily.entries()].map(([k, set]) => [
        k,
        [...set.values()],
      ]),
      sessionAwardKeys: [...sessionAwardKeys.values()],
      reviewStates: [...reviewStates.entries()],
      undoRecords: [...undoRecords.entries()],
    };
    try {
      storage.setItem(storageKey, JSON.stringify(payload));
    } catch {
      // Non-fatal in constrained storage environments.
    }
  };

  return {
    nextEventId(prefix: string): string {
      seq += 1;
      persist();
      return `${prefix}_${seq}`;
    },
    getEvents(): readonly DualLedgerAuditEvent[] {
      return events;
    },
    appendEvent(event: DualLedgerAuditEvent): void {
      events.push(event);
      persist();
    },
    addDwellMs(key: string, deltaMs: number): number {
      const safeDelta = Number.isFinite(deltaMs) && deltaMs > 0 ? Math.round(deltaMs) : 0;
      const next = (dwellTotals.get(key) ?? 0) + safeDelta;
      dwellTotals.set(key, next);
      persist();
      return next;
    },
    getLastSkinId(userId: string, familyKey: string): string | null {
      return lastSkinByUserFamily.get(userFamilyKey(userId, familyKey)) ?? null;
    },
    setLastSkinId(userId: string, familyKey: string, skinId: string | null): void {
      const key = userFamilyKey(userId, familyKey);
      if (skinId === null) {
        lastSkinByUserFamily.delete(key);
      } else {
        lastSkinByUserFamily.set(key, skinId);
      }
      persist();
    },
    addExposedSkinId(userId: string, familyKey: string, skinId: string): void {
      const key = userFamilyKey(userId, familyKey);
      const set = exposedSkinsByUserFamily.get(key) ?? new Set<string>();
      set.add(skinId);
      exposedSkinsByUserFamily.set(key, set);
      persist();
    },
    hasExposedSkinId(userId: string, familyKey: string, skinId: string): boolean {
      const key = userFamilyKey(userId, familyKey);
      if (exposedSkinsByUserFamily.get(key)?.has(skinId)) return true;
      return events.some(
        (ev) =>
          ev.eventKind === "exposure_heartbeat" &&
          ev.exposed &&
          ev.userId === userId &&
          ev.familyKey === familyKey &&
          ev.variantSkinId === skinId,
      );
    },
    hasSessionAward(userId: string, familyKey: string, sessionId: string): boolean {
      return sessionAwardKeys.has(sessionAwardKey(userId, familyKey, sessionId));
    },
    markSessionAward(userId: string, familyKey: string, sessionId: string): void {
      sessionAwardKeys.add(sessionAwardKey(userId, familyKey, sessionId));
      persist();
    },
    unmarkSessionAward(userId: string, familyKey: string, sessionId: string): void {
      sessionAwardKeys.delete(sessionAwardKey(userId, familyKey, sessionId));
      persist();
    },
    getReviewState(userId: string, cardId: string): ReviewState | null {
      const state = reviewStates.get(userCardKey(userId, cardId));
      return state ? cloneReviewState(state) : null;
    },
    setReviewState(userId: string, cardId: string, state: ReviewState): void {
      reviewStates.set(userCardKey(userId, cardId), cloneReviewState(state));
      persist();
    },
    saveUndoRecord(record: PendingUndoRecord): void {
      undoRecords.set(record.undoToken, {
        ...record,
        previousReviewState: cloneReviewState(record.previousReviewState),
        appliedReviewState: cloneReviewState(record.appliedReviewState),
      });
      persist();
    },
    getUndoRecord(undoToken: string): PendingUndoRecord | null {
      const record = undoRecords.get(undoToken);
      if (!record) return null;
      return {
        ...record,
        previousReviewState: cloneReviewState(record.previousReviewState),
        appliedReviewState: cloneReviewState(record.appliedReviewState),
      };
    },
    consumeUndoRecord(undoToken: string): void {
      const record = undoRecords.get(undoToken);
      if (!record) return;
      record.consumed = true;
      undoRecords.set(undoToken, record);
      persist();
    },
  };
}

/**
 * Records a bilingual / hint / AI-explanation dwell heartbeat.
 * Once cumulative dwell in the session reaches `>= 5000ms`, the atom is durably
 * marked exposed so an `F5` reload cannot wash it into a blind pass.
 */
export function recordExposureHeartbeat(
  store: DualLedgerStore,
  input: ExposureHeartbeatInput,
): ExposureHeartbeatEvent {
  const nowMs = input.nowMs ?? Date.now();
  const safeDwellMs =
    Number.isFinite(input.dwellMs) && input.dwellMs > 0 ? Math.round(input.dwellMs) : 0;
  const cumulativeDwellMs = store.addDwellMs(
    dwellKey(input.userId, input.familyKey, input.sessionId),
    safeDwellMs,
  );
  const exposed = cumulativeDwellMs >= EXPOSURE_HEARTBEAT_THRESHOLD_MS;

  const event: ExposureHeartbeatEvent = {
    eventId: store.nextEventId("exp"),
    eventKind: "exposure_heartbeat",
    userId: input.userId,
    cardId: input.cardId,
    familyKey: input.familyKey,
    sessionId: input.sessionId,
    surface: input.surface,
    dwellMs: safeDwellMs,
    cumulativeDwellMs,
    exposed,
    variantSkinId: input.variantSkinId ?? null,
    recordedAtMs: nowMs,
    recordedAt: new Date(nowMs).toISOString(),
  };
  store.appendEvent(event);

  if (exposed && input.variantSkinId) {
    store.setLastSkinId(input.userId, input.familyKey, input.variantSkinId);
    store.addExposedSkinId?.(input.userId, input.familyKey, input.variantSkinId);
  }

  return event;
}

function findLatestExposureEvent(
  store: DualLedgerStore,
  query: { userId: string; familyKey: string; cardId?: string; nowMs: number },
): ExposureHeartbeatEvent | null {
  const events = store.getEvents();
  let latest: ExposureHeartbeatEvent | null = null;
  for (let i = events.length - 1; i >= 0; i -= 1) {
    const ev = events[i]!;
    if (ev.eventKind !== "exposure_heartbeat" || !ev.exposed) continue;
    if (ev.userId !== query.userId) continue;
    if (ev.familyKey !== query.familyKey && ev.cardId !== query.cardId) continue;
    if (ev.recordedAtMs > query.nowMs) continue;
    latest = ev;
    break;
  }
  return latest;
}

/**
 * Checks whether the atom has a durable `>= 5000ms` exposure in the active session
 * OR within the rolling `< 24h` window (survives `F5` reload with a new sessionId).
 */
export function hasExposureInSession(
  store: DualLedgerStore,
  query: {
    userId: string;
    familyKey: string;
    cardId?: string;
    sessionId?: string;
    nowMs?: number;
  },
): boolean {
  const nowMs = query.nowMs ?? Date.now();
  const latest = findLatestExposureEvent(store, {
    userId: query.userId,
    familyKey: query.familyKey,
    cardId: query.cardId,
    nowMs,
  });
  if (!latest) return false;
  if (query.sessionId && latest.sessionId === query.sessionId) {
    return true;
  }
  return nowMs - latest.recordedAtMs < COLD_VARIANT_UNLOCK_WINDOW_MS;
}

export type GradeVariantAttemptInput = {
  userId: string;
  cardId: string;
  familyKey: string;
  variantSkinId: string;
  sessionId: string;
  currentReviewState: ReviewState;
  checkpoints: readonly RubricCheckPoint[];
  followupAlreadyUsed?: boolean;
  followupPrompts?: Partial<Record<RubricDimension, string>>;
  errorClassification?: ErrorClassification;
  reviewGrade?: ReviewGrade;
  exam48hEmergencyMode?: boolean;
  /** Number of distinct other knowledge atoms interleaved since exposure. */
  interleavedDistinctAtoms?: number;
  /** Optional list of interleaved atom IDs (deduplicated excluding current familyKey/cardId). */
  interleavedAtomIds?: readonly string[];
  deadline?: VariantReviewDeadline;
  nowMs?: number;
};

export type GradeVariantAttemptResult = {
  outcome: "sealed" | "micro_followup" | "needs_review";
  sealState: SealVisualState;
  checkpoints: readonly RubricCheckPoint[];
  microFollowup: MicroFollowupDirective | null;
  errorClassification: ErrorClassification | null;
  writeMisconceptionEdge: boolean;
  misconceptionEdge: MisconceptionEdgePayload | null;
  dueAt: string;
  nextReviewState: ReviewState;
  nextColdVariantAt: string | null;
  countedInSession: boolean;
  sameSkinBlocked: boolean;
  undoToken: string | null;
  auditEvent: SealGradeAuditEvent | null;
};

function countInterleavedDistinctAtoms(input: GradeVariantAttemptInput): number {
  if (input.interleavedAtomIds && input.interleavedAtomIds.length > 0) {
    const distinct = new Set<string>();
    for (const rawId of input.interleavedAtomIds) {
      const id = rawId.trim();
      if (!id || id === input.familyKey || id === input.cardId) continue;
      distinct.add(id);
    }
    return distinct.size;
  }
  const n = input.interleavedDistinctAtoms ?? 0;
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
}

/**
 * Honest Dual-Ledger Variant Grading (Master Bible v3.0 Ch. 1 / Ch. 7 E2E-10 / Ch. 8.2):
 * - NEVER mutates native FSRS `stability` (0.5xS / 1.25xS forbidden).
 * - Assisted/hollow exposure (`< 24h`) NEVER pushes `dueAt` forward and schedules a `>= 24h` cold variant.
 * - Solid celadon seal (`verified_celadon`) awarded ONLY on zero-exposure blind pass OR `>= 24h` cross-day
 *   cold variant with distinct skin (`variantSkinId !== lastSkinId`) for the same `familyKey` (counting once per retry session).
 * - 3-point transparent rubric with quoted evidence; 2/3 triggers ONE 15s micro-followup.
 * - Strict `slip` (`writeMisconceptionEdge: false`) vs `misconception` (`writeMisconceptionEdge: true`).
 * - Exam-48h emergency mode awards `exam_amber` when `elapsed >= 30min` AND `interleavedDistinctAtoms >= 2`
 *   AND fresh skin, without diluting permanent 24h `verified_celadon`.
 */
export function gradeVariantAttempt(
  store: DualLedgerStore,
  input: GradeVariantAttemptInput,
): GradeVariantAttemptResult {
  const nowMs = input.nowMs ?? Date.now();
  const now = new Date(nowMs);
  const preState = cloneReviewState(input.currentReviewState);
  const latestExposure = findLatestExposureEvent(store, {
    userId: input.userId,
    familyKey: input.familyKey,
    cardId: input.cardId,
    nowMs,
  });

  const elapsedSinceExposureMs = latestExposure ? nowMs - latestExposure.recordedAtMs : null;
  const exposedWithin24h =
    latestExposure !== null &&
    (latestExposure.sessionId === input.sessionId ||
      (elapsedSinceExposureMs !== null && elapsedSinceExposureMs < COLD_VARIANT_UNLOCK_WINDOW_MS));

  const decision = evaluateRubricMicroFollowup({
    checkpoints: input.checkpoints,
    followupAlreadyUsed: input.followupAlreadyUsed,
    followupPrompts: input.followupPrompts,
    errorClassification: input.errorClassification,
    assistedExposed: exposedWithin24h,
  });

  // 1) 2/3 hit on initial attempt -> trigger single 15s targeted micro-followup (no state mutation yet).
  if (decision.outcome === "trigger_micro_followup") {
    return {
      outcome: "micro_followup",
      sealState: "unverified",
      checkpoints: input.checkpoints,
      microFollowup: {
        missingPoint: decision.missingPoint,
        windowSeconds: decision.followupWindowSeconds,
        promptHint: decision.promptHint,
      },
      errorClassification: null,
      writeMisconceptionEdge: false,
      misconceptionEdge: null,
      dueAt: preState.dueAt,
      nextReviewState: preState,
      nextColdVariantAt: exposedWithin24h && latestExposure
        ? new Date(latestExposure.recordedAtMs + COLD_VARIANT_UNLOCK_WINDOW_MS).toISOString()
        : null,
      countedInSession: false,
      sameSkinBlocked: false,
      undoToken: null,
      auditEvent: null,
    };
  }

  const previousLastSkinId = store.getLastSkinId(input.userId, input.familyKey);

  // 2) Needs review (<2/3 or post-followup miss) -> strict slip vs misconception separation.
  if (decision.outcome === "needs_review") {
    const isMisconception = decision.writesMisconceptionMemory;
    const sealState: SealVisualState = exposedWithin24h ? "assisted_hollow" : "unverified";

    // Never push `dueAt` forward on assisted exposure; on unexposed genuine misconception use native FSRS "again".
    let nextState = preState;
    if (!exposedWithin24h && isMisconception) {
      const scheduled = scheduleReview(preState, "again", now, input.deadline);
      // Guardrail: never push dueAt forward on a miss.
      nextState =
        Date.parse(scheduled.dueAt) <= Date.parse(preState.dueAt) || preState.reps === 0
          ? scheduled
          : preState;
    }

    store.setReviewState(input.userId, input.cardId, nextState);

    const misconceptionEdge: MisconceptionEdgePayload | null = isMisconception
      ? {
          userId: input.userId,
          cardId: input.cardId,
          familyKey: input.familyKey,
          missingPoints: [...decision.missingPoints],
          kintsugiGoldMend: true,
          recordedAt: now.toISOString(),
        }
      : null;

    const auditEvent: SealGradeAuditEvent = {
      eventId: store.nextEventId("grade"),
      eventKind: "seal_grade",
      userId: input.userId,
      cardId: input.cardId,
      familyKey: input.familyKey,
      sessionId: input.sessionId,
      variantSkinId: input.variantSkinId,
      sealState,
      countedInSession: false,
      errorClassification: decision.errorClassification,
      writeMisconceptionEdge: isMisconception,
      srsVersion: nextState.srsVersion ?? SRS_VERSION,
      previousDueAt: preState.dueAt,
      nextDueAt: nextState.dueAt,
      recordedAtMs: nowMs,
      recordedAt: now.toISOString(),
    };
    store.appendEvent(auditEvent);

    const undoToken = store.nextEventId("undo");
    store.saveUndoRecord({
      undoToken,
      originalEventId: auditEvent.eventId,
      userId: input.userId,
      cardId: input.cardId,
      familyKey: input.familyKey,
      sessionId: input.sessionId,
      submittedAtMs: nowMs,
      previousReviewState: preState,
      appliedReviewState: nextState,
      originalEvent: auditEvent,
      markedSessionAward: false,
      previousLastSkinId,
      consumed: false,
    });

    return {
      outcome: "needs_review",
      sealState,
      checkpoints: input.checkpoints,
      microFollowup: null,
      errorClassification: decision.errorClassification,
      writeMisconceptionEdge: isMisconception,
      misconceptionEdge,
      dueAt: nextState.dueAt,
      nextReviewState: nextState,
      nextColdVariantAt:
        exposedWithin24h && latestExposure
          ? new Date(latestExposure.recordedAtMs + COLD_VARIANT_UNLOCK_WINDOW_MS).toISOString()
          : null,
      countedInSession: false,
      sameSkinBlocked: false,
      undoToken,
      auditEvent,
    };
  }

  // 3) All 3/3 rubric points passed (either blind initial or upgraded via 15s micro-followup).
  const lastSkinId = previousLastSkinId ?? latestExposure?.variantSkinId ?? null;
  const wasSkinExposed =
    (store.hasExposedSkinId?.(input.userId, input.familyKey, input.variantSkinId) ?? false) ||
    latestExposure?.variantSkinId === input.variantSkinId;
  const isFreshSkin =
    !wasSkinExposed && (lastSkinId === null || input.variantSkinId !== lastSkinId);

  let sealState: SealVisualState;
  let nextState: ReviewState = preState;
  let nextColdVariantAt: string | null = null;
  let countedInSession = false;
  let sameSkinBlocked = false;
  let markedSessionAward = false;

  if (exposedWithin24h && latestExposure) {
    const coldUnlockIso = new Date(
      latestExposure.recordedAtMs + COLD_VARIANT_UNLOCK_WINDOW_MS,
    ).toISOString();
    const interleavedCount = countInterleavedDistinctAtoms(input);
    const qualifiesForExamAmber =
      input.exam48hEmergencyMode === true &&
      elapsedSinceExposureMs !== null &&
      elapsedSinceExposureMs >= EXAM_48H_MIN_GAP_MS &&
      interleavedCount >= EXAM_48H_MIN_INTERLEAVED_ATOMS &&
      isFreshSkin;

    if (qualifiesForExamAmber) {
      // Exam-48h emergency amber seal: short-term exam readiness without diluting 24h permanent celadon seal or mutating FSRS stability.
      sealState = "exam_amber";
      nextState = preState;
      nextColdVariantAt = coldUnlockIso;
      store.setLastSkinId(input.userId, input.familyKey, input.variantSkinId);
    } else {
      // Exposed in session / same day (<24h) -> hollow celadon ring only; dueAt NEVER pushed forward.
      sealState = "assisted_hollow";
      nextState = preState;
      nextColdVariantAt = coldUnlockIso;
      if (lastSkinId === null) {
        store.setLastSkinId(input.userId, input.familyKey, input.variantSkinId);
      }
    }
  } else if (latestExposure !== null && !isFreshSkin) {
    // Cross-day >= 24h cold variant MUST use a distinct skin (variantSkinId !== lastSkinId).
    sealState = "assisted_hollow";
    nextState = preState;
    sameSkinBlocked = true;
    nextColdVariantAt = now.toISOString();
  } else {
    // Zero-exposure blind pass OR >= 24h cross-day cold variant with distinct skin -> solid celadon seal!
    sealState = "verified_celadon";
    const alreadyCounted = store.hasSessionAward(input.userId, input.familyKey, input.sessionId);
    if (alreadyCounted) {
      // Count once per retry session; do not double-advance FSRS.
      countedInSession = false;
      nextState = preState;
    } else {
      countedInSession = true;
      markedSessionAward = true;
      const grade: ReviewGrade = input.reviewGrade ?? "good";
      nextState = scheduleReview(preState, grade, now, input.deadline);
      store.markSessionAward(input.userId, input.familyKey, input.sessionId);
    }
    store.setLastSkinId(input.userId, input.familyKey, input.variantSkinId);
  }

  store.setReviewState(input.userId, input.cardId, nextState);

  const auditEvent: SealGradeAuditEvent = {
    eventId: store.nextEventId("grade"),
    eventKind: "seal_grade",
    userId: input.userId,
    cardId: input.cardId,
    familyKey: input.familyKey,
    sessionId: input.sessionId,
    variantSkinId: input.variantSkinId,
    sealState,
    countedInSession,
    errorClassification: null,
    writeMisconceptionEdge: false,
    srsVersion: nextState.srsVersion ?? SRS_VERSION,
    previousDueAt: preState.dueAt,
    nextDueAt: nextState.dueAt,
    recordedAtMs: nowMs,
    recordedAt: now.toISOString(),
  };
  store.appendEvent(auditEvent);

  const undoToken = store.nextEventId("undo");
  store.saveUndoRecord({
    undoToken,
    originalEventId: auditEvent.eventId,
    userId: input.userId,
    cardId: input.cardId,
    familyKey: input.familyKey,
    sessionId: input.sessionId,
    submittedAtMs: nowMs,
    previousReviewState: preState,
    appliedReviewState: nextState,
    originalEvent: auditEvent,
    markedSessionAward,
    previousLastSkinId,
    consumed: false,
  });

  return {
    outcome: "sealed",
    sealState,
    checkpoints: input.checkpoints,
    microFollowup: null,
    errorClassification: null,
    writeMisconceptionEdge: false,
    misconceptionEdge: null,
    dueAt: nextState.dueAt,
    nextReviewState: nextState,
    nextColdVariantAt,
    countedInSession,
    sameSkinBlocked,
    undoToken,
    auditEvent,
  };
}

export type UndoRecentReviewGradeResult =
  | {
      undone: true;
      restoredReviewState: ReviewState;
      originalEvent: SealGradeAuditEvent;
      compensationEvent: ReviewUndoAuditEvent;
    }
  | {
      undone: false;
      reason: "WINDOW_EXPIRED" | "NOT_FOUND" | "ALREADY_UNDONE" | "SUPERSEDED_BY_NEWER_GRADE";
    };

/**
 * 10-second gentle undo (Master Bible v3.0 Redline 8 & E2E-11):
 * Within `<= 10_000ms` of submission, restores the pre-grade `card_review_states`
 * snapshot ONLY when the target grade is still the latest active grade for that card,
 * and appends an immutable `review_undo` compensation audit record while preserving
 * the original grade event untouched.
 */
export function undoRecentReviewGrade(
  store: DualLedgerStore,
  input: {
    undoToken: string;
    nowMs?: number;
  },
): UndoRecentReviewGradeResult {
  const record = store.getUndoRecord(input.undoToken);
  if (!record) {
    return { undone: false, reason: "NOT_FOUND" };
  }
  if (record.consumed) {
    return { undone: false, reason: "ALREADY_UNDONE" };
  }

  const nowMs = input.nowMs ?? Date.now();
  const elapsedMs = nowMs - record.submittedAtMs;
  if (elapsedMs < 0 || elapsedMs > REVIEW_UNDO_WINDOW_MS) {
    return { undone: false, reason: "WINDOW_EXPIRED" };
  }

  // Guard against stale undo overwriting a newer grade B on the same card.
  const allEvents = store.getEvents();
  const undoneTargetIds = new Set<string>();
  for (const ev of allEvents) {
    if (ev.eventKind === "review_undo" && ev.userId === record.userId && ev.cardId === record.cardId) {
      undoneTargetIds.add(ev.targetEventId);
    }
  }
  let latestActiveGradeId: string | null = null;
  for (let i = allEvents.length - 1; i >= 0; i -= 1) {
    const ev = allEvents[i]!;
    if (
      ev.eventKind === "seal_grade" &&
      ev.userId === record.userId &&
      ev.cardId === record.cardId &&
      !undoneTargetIds.has(ev.eventId)
    ) {
      latestActiveGradeId = ev.eventId;
      break;
    }
  }
  if (latestActiveGradeId !== null && latestActiveGradeId !== record.originalEventId) {
    return { undone: false, reason: "SUPERSEDED_BY_NEWER_GRADE" };
  }

  const restoredReviewState = cloneReviewState(record.previousReviewState);
  store.setReviewState(record.userId, record.cardId, restoredReviewState);
  store.consumeUndoRecord(record.undoToken);

  if (record.markedSessionAward) {
    store.unmarkSessionAward(record.userId, record.familyKey, record.sessionId);
  }
  store.setLastSkinId(record.userId, record.familyKey, record.previousLastSkinId);

  const compensationEvent: ReviewUndoAuditEvent = {
    eventId: store.nextEventId("undo_evt"),
    eventKind: "review_undo",
    userId: record.userId,
    cardId: record.cardId,
    familyKey: record.familyKey,
    targetEventId: record.originalEventId,
    undoToken: record.undoToken,
    restoredDueAt: restoredReviewState.dueAt,
    restoredStateSnapshot: restoredReviewState,
    recordedAtMs: nowMs,
    recordedAt: new Date(nowMs).toISOString(),
  };
  store.appendEvent(compensationEvent);

  return {
    undone: true,
    restoredReviewState,
    originalEvent: record.originalEvent,
    compensationEvent,
  };
}
