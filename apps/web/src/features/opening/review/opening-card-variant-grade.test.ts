import { describe, expect, it } from "vitest";
import type { RubricCheckPoint } from "@aistudy/contracts";
import { createInitialState, scheduleReview, SRS_VERSION } from "@aistudy/domain";
import {
  COLD_VARIANT_UNLOCK_WINDOW_MS,
  createDualLedgerStore,
  EXAM_48H_MIN_GAP_MS,
  gradeVariantAttempt,
  hasExposureInSession,
  recordExposureHeartbeat,
  REVIEW_UNDO_WINDOW_MS,
  undoRecentReviewGrade,
  type StorageLike,
} from "./opening-card-variant-grade";

const USER_ID = "user-vellum-01";
const CARD_ID = "11111111-1111-4111-8111-111111111111";
const FAMILY_KEY = "atom:greens-theorem-singularity";
const T0 = Date.parse("2026-12-01T10:00:00.000Z");

function makeMemoryStorage(): StorageLike {
  const map = new Map<string, string>();
  return {
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => {
      map.set(key, value);
    },
    removeItem: (key) => {
      map.delete(key);
    },
  };
}

function makeCheckpoints(passed: [boolean, boolean, boolean]): RubricCheckPoint[] {
  return [
    {
      id: "core_mechanism",
      passed: passed[0],
      label: "Core Mechanism",
      explanation: "Explained excising the singularity with a small inner circle.",
      evidenceQuote: "围绕原点挖去半径 ε 的小圆，使环域单连通",
    },
    {
      id: "boundary_condition",
      passed: passed[1],
      label: "Boundary Condition",
      explanation: "Verified P, Q continuous first partial derivatives on the excised annulus.",
      evidenceQuote: "在挖洞后的闭区域上 P, Q 具有连续一阶偏导",
    },
    {
      id: "intuitive_explanation",
      passed: passed[2],
      label: "Intuitive Explanation",
      explanation: "Connected zero curl inside annulus to orientation cancellation.",
      evidenceQuote: "旋度为零所以外边界环量等于内洞逆时针环量",
    },
  ];
}

describe("opening-card-variant-grade: Honest Dual-Ledger, 5s Exposure, 3-Point Rubric, Exam-48h & 10s Undo", () => {
  it("E2E-10: 5s bilingual/hint dwell persists across F5 reload, yields assisted_hollow without pushing dueAt, and unlocks verified_celadon at >=24h with distinct skin", () => {
    const persistentStorage = makeMemoryStorage();
    const storeBeforeReload = createDualLedgerStore({ storage: persistentStorage });
    const initialState = createInitialState(CARD_ID, new Date(T0));

    // Dwell 3s first -> not yet exposed
    const hb1 = recordExposureHeartbeat(storeBeforeReload, {
      userId: USER_ID,
      cardId: CARD_ID,
      familyKey: FAMILY_KEY,
      sessionId: "sess-1",
      surface: "bilingual",
      dwellMs: 3_000,
      variantSkinId: "skin-a",
      nowMs: T0 + 3_000,
    });
    expect(hb1.exposed).toBe(false);
    expect(
      hasExposureInSession(storeBeforeReload, {
        userId: USER_ID,
        familyKey: FAMILY_KEY,
        sessionId: "sess-1",
        nowMs: T0 + 3_000,
      }),
    ).toBe(false);

    // Dwell another 3s (total 6s >= 5s) -> durably exposed
    const hb2 = recordExposureHeartbeat(storeBeforeReload, {
      userId: USER_ID,
      cardId: CARD_ID,
      familyKey: FAMILY_KEY,
      sessionId: "sess-1",
      surface: "bilingual",
      dwellMs: 3_000,
      variantSkinId: "skin-a",
      nowMs: T0 + 6_000,
    });
    expect(hb2.exposed).toBe(true);

    // Simulate F5 page reload: fresh DualLedgerStore instance + new sessionId
    const storeAfterReload = createDualLedgerStore({ storage: persistentStorage });
    expect(
      hasExposureInSession(storeAfterReload, {
        userId: USER_ID,
        familyKey: FAMILY_KEY,
        sessionId: "sess-after-f5",
        nowMs: T0 + 12_000,
      }),
    ).toBe(true);

    // Attempt blind pass right after F5 reload (< 24h) -> ONLY assisted_hollow, dueAt & stability untouched!
    const assistedResult = gradeVariantAttempt(storeAfterReload, {
      userId: USER_ID,
      cardId: CARD_ID,
      familyKey: FAMILY_KEY,
      variantSkinId: "skin-b",
      sessionId: "sess-after-f5",
      currentReviewState: initialState,
      checkpoints: makeCheckpoints([true, true, true]),
      nowMs: T0 + 60_000,
    });

    expect(assistedResult.sealState).toBe("assisted_hollow");
    expect(assistedResult.dueAt).toBe(initialState.dueAt);
    expect(assistedResult.nextReviewState.dueAt).toBe(initialState.dueAt);
    expect(assistedResult.nextReviewState.fsrs?.stability).toBe(initialState.fsrs?.stability);
    expect(assistedResult.nextColdVariantAt).toBe(
      new Date(T0 + 6_000 + COLD_VARIANT_UNLOCK_WINDOW_MS).toISOString(),
    );

    // Cross-day >= 24h with SAME skin ("skin-a") -> blocked from verified_celadon
    const t24h = T0 + 6_000 + COLD_VARIANT_UNLOCK_WINDOW_MS + 1_000;
    const sameSkinAttempt = gradeVariantAttempt(storeAfterReload, {
      userId: USER_ID,
      cardId: CARD_ID,
      familyKey: FAMILY_KEY,
      variantSkinId: "skin-a",
      sessionId: "sess-day-2",
      currentReviewState: initialState,
      checkpoints: makeCheckpoints([true, true, true]),
      nowMs: t24h,
    });
    expect(sameSkinAttempt.sealState).toBe("assisted_hollow");
    expect(sameSkinAttempt.sameSkinBlocked).toBe(true);
    expect(sameSkinAttempt.dueAt).toBe(initialState.dueAt);

    // Cross-day >= 24h with DISTINCT skin ("skin-c") -> awards verified_celadon with exact native FSRS stability!
    const expectedNative = scheduleReview(initialState, "good", new Date(t24h + 5_000));
    const coldVariantPass = gradeVariantAttempt(storeAfterReload, {
      userId: USER_ID,
      cardId: CARD_ID,
      familyKey: FAMILY_KEY,
      variantSkinId: "skin-c",
      sessionId: "sess-day-2",
      currentReviewState: initialState,
      checkpoints: makeCheckpoints([true, true, true]),
      nowMs: t24h + 5_000,
    });

    expect(coldVariantPass.sealState).toBe("verified_celadon");
    expect(coldVariantPass.countedInSession).toBe(true);
    expect(coldVariantPass.nextReviewState.srsVersion).toBe(SRS_VERSION);
    expect(coldVariantPass.nextReviewState.fsrs?.stability).toBe(expectedNative.fsrs?.stability);
    expect(coldVariantPass.nextReviewState.dueAt).toBe(expectedNative.dueAt);

    // Retrying again in the SAME retry session ("sess-day-2") counts ONLY once and does not double-advance FSRS
    const duplicateInSameSession = gradeVariantAttempt(storeAfterReload, {
      userId: USER_ID,
      cardId: CARD_ID,
      familyKey: FAMILY_KEY,
      variantSkinId: "skin-d",
      sessionId: "sess-day-2",
      currentReviewState: coldVariantPass.nextReviewState,
      checkpoints: makeCheckpoints([true, true, true]),
      nowMs: t24h + 15_000,
    });
    expect(duplicateInSameSession.sealState).toBe("verified_celadon");
    expect(duplicateInSameSession.countedInSession).toBe(false);
    expect(duplicateInSameSession.nextReviewState.reps).toBe(coldVariantPass.nextReviewState.reps);
    expect(duplicateInSameSession.nextReviewState.dueAt).toBe(coldVariantPass.nextReviewState.dueAt);
  });

  it("evaluates 3-point rubric: 2/3 triggers ONE 15s targeted micro-followup and passing upgrades to verified_celadon", () => {
    const store = createDualLedgerStore();
    const initialState = createInitialState(CARD_ID, new Date(T0));

    // Zero-exposure initial attempt: 2/3 hit (missing boundary_condition)
    const probe = gradeVariantAttempt(store, {
      userId: USER_ID,
      cardId: CARD_ID,
      familyKey: FAMILY_KEY,
      variantSkinId: "skin-blind-1",
      sessionId: "sess-blind",
      currentReviewState: initialState,
      checkpoints: makeCheckpoints([true, false, true]),
      followupPrompts: {
        boundary_condition: "核心机制已抓准！只差一步边界前提：若此处奇点在域内还成立吗？",
      },
      nowMs: T0 + 1_000,
    });

    expect(probe.outcome).toBe("micro_followup");
    expect(probe.sealState).toBe("unverified");
    expect(probe.microFollowup).toEqual({
      missingPoint: "boundary_condition",
      windowSeconds: 15,
      promptHint: "核心机制已抓准！只差一步边界前提：若此处奇点在域内还成立吗？",
    });
    expect(probe.writeMisconceptionEdge).toBe(false);
    expect(probe.dueAt).toBe(initialState.dueAt);

    // Passing the 15s targeted micro-followup upgrades directly to verified_celadon!
    const upgraded = gradeVariantAttempt(store, {
      userId: USER_ID,
      cardId: CARD_ID,
      familyKey: FAMILY_KEY,
      variantSkinId: "skin-blind-1",
      sessionId: "sess-blind",
      currentReviewState: initialState,
      checkpoints: makeCheckpoints([true, true, true]),
      followupAlreadyUsed: true,
      nowMs: T0 + 12_000,
    });

    expect(upgraded.outcome).toBe("sealed");
    expect(upgraded.sealState).toBe("verified_celadon");
    expect(upgraded.checkpoints[0]?.evidenceQuote).toContain("挖去半径");
    expect(upgraded.writeMisconceptionEdge).toBe(false);
  });

  it("strictly separates slip (writeMisconceptionEdge: false) from misconception (writeMisconceptionEdge: true with kintsugi edge)", () => {
    const store = createDualLedgerStore();
    const initialState = createInitialState(CARD_ID, new Date(T0));

    const slipResult = gradeVariantAttempt(store, {
      userId: USER_ID,
      cardId: CARD_ID,
      familyKey: FAMILY_KEY,
      variantSkinId: "skin-slip",
      sessionId: "sess-slip",
      currentReviewState: initialState,
      checkpoints: makeCheckpoints([true, false, false]),
      errorClassification: "slip",
      nowMs: T0 + 2_000,
    });

    expect(slipResult.outcome).toBe("needs_review");
    expect(slipResult.errorClassification).toBe("slip");
    expect(slipResult.writeMisconceptionEdge).toBe(false);
    expect(slipResult.misconceptionEdge).toBeNull();
    expect(slipResult.nextReviewState.lapses).toBe(initialState.lapses);

    const misconceptionResult = gradeVariantAttempt(store, {
      userId: USER_ID,
      cardId: CARD_ID,
      familyKey: FAMILY_KEY,
      variantSkinId: "skin-misconception",
      sessionId: "sess-misc",
      currentReviewState: initialState,
      checkpoints: makeCheckpoints([false, false, true]),
      errorClassification: "misconception",
      nowMs: T0 + 5_000,
    });

    expect(misconceptionResult.outcome).toBe("needs_review");
    expect(misconceptionResult.errorClassification).toBe("misconception");
    expect(misconceptionResult.writeMisconceptionEdge).toBe(true);
    expect(misconceptionResult.misconceptionEdge).toMatchObject({
      familyKey: FAMILY_KEY,
      missingPoints: ["core_mechanism", "boundary_condition"],
      kintsugiGoldMend: true,
    });
  });

  it("Exam-48h emergency amber seal requires >=30min elapsed, >=2 distinct interleaved atoms, and fresh skin without diluting 24h verified_celadon", () => {
    const store = createDualLedgerStore();
    const initialState = createInitialState(CARD_ID, new Date(T0));

    recordExposureHeartbeat(store, {
      userId: USER_ID,
      cardId: CARD_ID,
      familyKey: FAMILY_KEY,
      sessionId: "sess-cram",
      surface: "ai_explanation",
      dwellMs: 6_000,
      variantSkinId: "skin-orig",
      nowMs: T0,
    });

    // Only 20 min elapsed -> still assisted_hollow
    const tooSoon = gradeVariantAttempt(store, {
      userId: USER_ID,
      cardId: CARD_ID,
      familyKey: FAMILY_KEY,
      variantSkinId: "skin-fresh-1",
      sessionId: "sess-cram-2",
      currentReviewState: initialState,
      checkpoints: makeCheckpoints([true, true, true]),
      exam48hEmergencyMode: true,
      interleavedDistinctAtoms: 3,
      nowMs: T0 + 20 * 60 * 1_000,
    });
    expect(tooSoon.sealState).toBe("assisted_hollow");

    // >= 30 min elapsed but only 1 interleaved atom -> still assisted_hollow
    const tooFewInterleaved = gradeVariantAttempt(store, {
      userId: USER_ID,
      cardId: CARD_ID,
      familyKey: FAMILY_KEY,
      variantSkinId: "skin-fresh-1",
      sessionId: "sess-cram-2",
      currentReviewState: initialState,
      checkpoints: makeCheckpoints([true, true, true]),
      exam48hEmergencyMode: true,
      interleavedAtomIds: ["atom:other-1", FAMILY_KEY],
      nowMs: T0 + EXAM_48H_MIN_GAP_MS,
    });
    expect(tooFewInterleaved.sealState).toBe("assisted_hollow");

    // >= 30 min elapsed + >= 2 distinct interleaved atoms + fresh skin -> awards exam_amber!
    const amber = gradeVariantAttempt(store, {
      userId: USER_ID,
      cardId: CARD_ID,
      familyKey: FAMILY_KEY,
      variantSkinId: "skin-fresh-1",
      sessionId: "sess-cram-2",
      currentReviewState: initialState,
      checkpoints: makeCheckpoints([true, true, true]),
      exam48hEmergencyMode: true,
      interleavedAtomIds: ["atom:other-1", "atom:other-2", "atom:other-1"],
      nowMs: T0 + EXAM_48H_MIN_GAP_MS,
    });
    expect(amber.sealState).toBe("exam_amber");
    // Does NOT tamper with FSRS stability or push dueAt forward, still schedules 24h permanent celadon check
    expect(amber.dueAt).toBe(initialState.dueAt);
    expect(amber.nextReviewState.fsrs?.stability).toBe(initialState.fsrs?.stability);
    expect(amber.nextColdVariantAt).toBe(
      new Date(T0 + COLD_VARIANT_UNLOCK_WINDOW_MS).toISOString(),
    );
  });

  it("E2E-11: 10s gentle undo restores exact card_review_states at 7s with append-only compensation event and rejects at 11s", () => {
    const store = createDualLedgerStore();
    const initialState = createInitialState(CARD_ID, new Date(T0));

    // Submit blind pass -> advances FSRS via native scheduleReview
    const graded = gradeVariantAttempt(store, {
      userId: USER_ID,
      cardId: CARD_ID,
      familyKey: FAMILY_KEY,
      variantSkinId: "skin-1",
      sessionId: "sess-undo",
      currentReviewState: initialState,
      checkpoints: makeCheckpoints([true, true, true]),
      nowMs: T0 + 1_000,
    });
    expect(graded.sealState).toBe("verified_celadon");
    expect(graded.undoToken).toBeTruthy();
    expect(graded.nextReviewState.reps).toBe(1);
    expect(graded.nextReviewState.dueAt).not.toBe(initialState.dueAt);

    // Undo at 7s (<= 10_000ms) -> restores pre-grade snapshot & appends review_undo compensation record
    const undone = undoRecentReviewGrade(store, {
      undoToken: graded.undoToken!,
      nowMs: T0 + 1_000 + 7_000,
    });

    expect(undone.undone).toBe(true);
    if (undone.undone) {
      expect(undone.restoredReviewState).toEqual(initialState);
      expect(store.getReviewState(USER_ID, CARD_ID)).toEqual(initialState);
      expect(undone.originalEvent.eventKind).toBe("seal_grade");
      expect(undone.compensationEvent.eventKind).toBe("review_undo");
      expect(undone.compensationEvent.targetEventId).toBe(undone.originalEvent.eventId);
      expect(undone.compensationEvent.restoredStateSnapshot).toEqual(initialState);
    }

    // Both original seal_grade event AND append-only review_undo compensation remain in audit stream
    const kinds = store.getEvents().map((ev) => ev.eventKind);
    expect(kinds).toContain("seal_grade");
    expect(kinds).toContain("review_undo");

    // Grade again and attempt undo at 11s (> 10_000ms) -> WINDOW_EXPIRED
    const graded2 = gradeVariantAttempt(store, {
      userId: USER_ID,
      cardId: CARD_ID,
      familyKey: FAMILY_KEY,
      variantSkinId: "skin-2",
      sessionId: "sess-undo-2",
      currentReviewState: initialState,
      checkpoints: makeCheckpoints([true, true, true]),
      nowMs: T0 + 20_000,
    });
    const expired = undoRecentReviewGrade(store, {
      undoToken: graded2.undoToken!,
      nowMs: T0 + 20_000 + REVIEW_UNDO_WINDOW_MS + 1_000,
    });
    expect(expired).toEqual({ undone: false, reason: "WINDOW_EXPIRED" });
  });

  it("rejects exposed skin A after amber on B and prevents stale undo A from clobbering newer grade B", () => {
    const store = createDualLedgerStore();
    const initialState = createInitialState(CARD_ID, new Date(T0));

    // Expose skin A -> earn exam_amber on skin B -> after 24h, submitting exposed skin A MUST be rejected!
    recordExposureHeartbeat(store, {
      userId: USER_ID,
      cardId: CARD_ID,
      familyKey: FAMILY_KEY,
      sessionId: "sess-a",
      surface: "bilingual",
      dwellMs: 6_000,
      variantSkinId: "skin-A",
      nowMs: T0,
    });
    const amberOnB = gradeVariantAttempt(store, {
      userId: USER_ID,
      cardId: CARD_ID,
      familyKey: FAMILY_KEY,
      variantSkinId: "skin-B",
      sessionId: "sess-b",
      currentReviewState: initialState,
      checkpoints: makeCheckpoints([true, true, true]),
      exam48hEmergencyMode: true,
      interleavedDistinctAtoms: 2,
      nowMs: T0 + 45 * 60 * 1_000,
    });
    expect(amberOnB.sealState).toBe("exam_amber");

    const replayExposedA = gradeVariantAttempt(store, {
      userId: USER_ID,
      cardId: CARD_ID,
      familyKey: FAMILY_KEY,
      variantSkinId: "skin-A",
      sessionId: "sess-cold-a",
      currentReviewState: initialState,
      checkpoints: makeCheckpoints([true, true, true]),
      nowMs: T0 + COLD_VARIANT_UNLOCK_WINDOW_MS + 10_000,
    });
    expect(replayExposedA.sealState).toBe("assisted_hollow");
    expect(replayExposedA.sameSkinBlocked).toBe(true);

    // Stale undo guard: grade A, then grade B on same card -> undoing A must fail with SUPERSEDED_BY_NEWER_GRADE!
    const undoStore = createDualLedgerStore();
    const gradeA = gradeVariantAttempt(undoStore, {
      userId: USER_ID,
      cardId: CARD_ID,
      familyKey: FAMILY_KEY,
      variantSkinId: "skin-1",
      sessionId: "sess-1",
      currentReviewState: initialState,
      checkpoints: makeCheckpoints([true, true, true]),
      nowMs: T0 + 1_000,
    });
    const gradeB = gradeVariantAttempt(undoStore, {
      userId: USER_ID,
      cardId: CARD_ID,
      familyKey: FAMILY_KEY,
      variantSkinId: "skin-2",
      sessionId: "sess-2",
      currentReviewState: gradeA.nextReviewState,
      checkpoints: makeCheckpoints([true, true, true]),
      nowMs: T0 + 3_000,
    });
    const staleUndoA = undoRecentReviewGrade(undoStore, {
      undoToken: gradeA.undoToken!,
      nowMs: T0 + 5_000,
    });
    expect(staleUndoA).toEqual({ undone: false, reason: "SUPERSEDED_BY_NEWER_GRADE" });
    expect(undoStore.getReviewState(USER_ID, CARD_ID)).toEqual(gradeB.nextReviewState);
  });
});
