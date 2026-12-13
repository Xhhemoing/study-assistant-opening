import { describe, expect, it } from "vitest";
import { computeSelfOptimizationDirectives } from "./adaptive-template-engine";
import {
  assessBlindEligibility,
  BLIND_DELAY_MS,
  decideBlindMark,
  generateStructuralVariant,
  mintTrustedServerUtcMs,
  projectBlindClientView,
  projectUnifiedBlindTransferSlot,
  verifyStructuralVariant,
  type BlindEvidenceFacts,
  type LockedBlindReservation,
  type StructuralIdentity,
} from "./structural-variant-blind-test";
import { evaluateStoredVariantOracle, type StoredVariantRecord } from "./structural-variant-families";

const T0 = mintTrustedServerUtcMs(1_797_000_000_000);
const T_JUST_SHORT = mintTrustedServerUtcMs(1_797_000_000_000 + BLIND_DELAY_MS - 1);
const T_EXACT_48H = mintTrustedServerUtcMs(1_797_000_000_000 + BLIND_DELAY_MS);

const BASE_IDENTITY: StructuralIdentity = {
  skillId: "calc.lhopital",
  exactContentHash: "base_hash_01",
  shapeKey: "lhopital:zero_zero_valid",
  decisions: ["check_indeterminate_form:0_over_0", "derivative_limit_requirement:zero_zero_valid"],
};

function makeFacts(overrides: Partial<BlindEvidenceFacts> = {}): BlindEvidenceFacts {
  return {
    scope: {
      workspaceId: "ws-1",
      ownerUserId: "u-1",
      courseId: "c-1",
      skillId: "calc.lhopital",
      requirementRevision: 1,
      sourceVersionsDigest: "src:v1",
    },
    lastRelevantLearningAt: T0,
    currentHistoryRevision: "rev-10",
    exposure: {
      complete: true,
      invalidated: false,
      historyRevision: "rev-10",
      priorIdentityHashes: ["base_hash_01"],
      priorExactContentHashes: ["base_hash_01"],
    },
    ...overrides,
  };
}

describe("V23.2 structural-variant 48h blind transfer engine", () => {
  it("forbids fastForward clock overrides and enforces exact 48:00:00.000 millisecond gate", () => {
    expect(() => mintTrustedServerUtcMs(1_797_000_000_000, { fastForwardFlag: true })).toThrow(RangeError);

    const gen = generateStructuralVariant({
      family: "lhopital",
      seedHex: "seed_alpha_2026",
      baseline: BASE_IDENTITY,
      priorExactContentHashes: ["base_hash_01"],
    });
    expect(gen.kind).toBe("generated");
    if (gen.kind !== "generated") return;

    // 47h 59m 59.999s -> waiting (remainingMs = 1)
    expect(assessBlindEligibility(makeFacts(), gen.sealed.record.identity, BASE_IDENTITY, T_JUST_SHORT)).toEqual({
      kind: "waiting",
      eligibleAt: T_EXACT_48H,
      remainingMs: 1,
    });

    // Exact 48h 00m 00.000s -> ready
    expect(assessBlindEligibility(makeFacts(), gen.sealed.record.identity, BASE_IDENTITY, T_EXACT_48H)).toEqual({
      kind: "ready",
      eligibleAt: T_EXACT_48H,
    });
  });

  it("blocks constant-only scaling (no structural DOF perturbation) and incomplete exposure ledgers", () => {
    const constantScaledOnly: StructuralIdentity = {
      skillId: "calc.lhopital",
      exactContentHash: "different_constants_only",
      shapeKey: BASE_IDENTITY.shapeKey,
      decisions: [...BASE_IDENTITY.decisions],
    };
    expect(assessBlindEligibility(makeFacts(), constantScaledOnly, BASE_IDENTITY, T_EXACT_48H)).toEqual({
      kind: "blocked",
      reason: "not_structural_transfer",
    });

    const gen = generateStructuralVariant({
      family: "lhopital",
      seedHex: "seed_alpha_2026",
      baseline: BASE_IDENTITY,
    });
    if (gen.kind !== "generated") throw new Error("expected variant");
    expect(
      assessBlindEligibility(
        makeFacts({
          exposure: {
            complete: false,
            invalidated: false,
            historyRevision: "rev-10",
            priorIdentityHashes: [],
            priorExactContentHashes: [],
          },
        }),
        gen.sealed.record.identity,
        BASE_IDENTITY,
        T_EXACT_48H,
      ),
    ).toEqual({ kind: "blocked", reason: "coverage_incomplete" });
  });

  it("blocks E2 promotion on ANY pending/hinted/revealed/unknown assistance and keeps sprint <-> deep slot sealed", () => {
    const gen = generateStructuralVariant({
      family: "lhopital",
      seedHex: "seed_slot_check",
      baseline: BASE_IDENTITY,
    });
    if (gen.kind !== "generated") throw new Error("expected variant");

    const reservation: LockedBlindReservation = {
      retestId: "ret-1",
      attemptId: "att-1",
      itemVersionId: "iv-1",
      identity: gen.sealed.record.identity,
      historyRevisionAtIssue: "rev-10",
      issuedAt: T_EXACT_48H,
      eligibleAt: T_EXACT_48H,
    };

    for (const assisted of ["pending", "hinted", "revealed", "unknown"] as const) {
      expect(
        decideBlindMark(
          reservation,
          {
            scopeMatches: true,
            reservationMatches: true,
            firstCommittedSubmit: true,
            submittedAt: T_EXACT_48H,
            assistance: assisted,
            interveningLearningOrOtherExposure: false,
          },
          { outcome: "correct" },
        ),
      ).toBe("assisted_current");
    }

    // Causal timestamp inversion (submittedAt < issuedAt) MUST be rejected as unverified
    const futureIssued: LockedBlindReservation = {
      ...reservation,
      issuedAt: mintTrustedServerUtcMs(T_EXACT_48H + 5_000),
    };
    expect(
      decideBlindMark(
        futureIssued,
        {
          scopeMatches: true,
          reservationMatches: true,
          firstCommittedSubmit: true,
          submittedAt: T_EXACT_48H,
          assistance: "independent",
          interveningLearningOrOtherExposure: false,
        },
        { outcome: "correct" },
      ),
    ).toBe("unverified");

    expect(
      decideBlindMark(
        reservation,
        {
          scopeMatches: true,
          reservationMatches: true,
          firstCommittedSubmit: true,
          submittedAt: T_EXACT_48H,
          assistance: "independent",
          interveningLearningOrOtherExposure: false,
        },
        { outcome: "correct" },
      ),
    ).toBe("E2");

    // Zero-leak DTO check + sprint <-> deep mode switch invariance
    const clientView = projectBlindClientView(gen.sealed, "item-public-1");
    const serialized = JSON.stringify(clientView);
    expect(serialized).not.toContain("seed_slot_check");
    expect("instance" in clientView).toBe(false);
    expect("identity" in clientView).toBe(false);

    const sprintSlot = projectUnifiedBlindTransferSlot({
      mode: "sprint_exam",
      phase: "closed_book_active",
      sealed: gen.sealed,
      issuedItemId: "item-public-1",
      settledMark: null,
    });
    const deepSlot = projectUnifiedBlindTransferSlot({
      mode: "deep_atelier",
      phase: "closed_book_active",
      sealed: gen.sealed,
      issuedItemId: "item-public-1",
      settledMark: null,
    });
    expect(sprintSlot.hintsLockedClosed).toBe(true);
    expect(deepSlot.hintsLockedClosed).toBe(true);
    expect(sprintSlot.publicProblem).toEqual(deepSlot.publicProblem);
  });

  it("verifies all 6 Math & CS 408 exact TS oracles and catches canonical考研 trap answers", () => {
    // 1) L'Hopital non-0/0 trap: lim_{x->0} 3x / (4 + x) = 0, NOT 3/1 = 3!
    const lhopTrap: StoredVariantRecord = {
      family: "lhopital",
      skillId: "calc.lhopital",
      instance: { branch: "finite_nonzero_den_trap", numScale: 3, denConst: 4 },
      identity: BASE_IDENTITY,
      promptBlocks: [],
      inputSpec: { kind: "rational_or_tag", allowedTags: [], placeholder: "" },
      generatorVersion: "sv1",
      oracleVersion: "sv1",
    };
    expect(evaluateStoredVariantOracle(lhopTrap, "3")).toEqual({
      outcome: "incorrect",
      failedCheck: "lhopital_non_indeterminate_form",
    });
    expect(evaluateStoredVariantOracle(lhopTrap, "0")).toEqual({ outcome: "correct" });
    const lhopOsc: StoredVariantRecord = {
      ...lhopTrap,
      instance: { branch: "oscillating_derivative_trap", numScale: 2, denConst: 3 },
    };
    expect(evaluateStoredVariantOracle(lhopOsc, "DIVERGENT")).toEqual({
      outcome: "incorrect",
      failedCheck: "lhopital_oscillating_derivative_fallacy",
    });
    expect(evaluateStoredVariantOracle(lhopOsc, { lhopitalApplicable: true, value: "2/3" })).toEqual({
      outcome: "incorrect",
      failedCheck: "false_lhopital_applicability_claim",
    });
    expect(evaluateStoredVariantOracle(lhopOsc, { lhopitalApplicable: false, value: "2/3" })).toEqual({
      outcome: "correct",
    });

    // 2) Substitution cross-origin [-2, 3] of |2x| dx: 4 + 9 = 13, NOT 9 - 4 = 5!
    const subTrap: StoredVariantRecord = {
      family: "substitution",
      skillId: "calc.sub",
      instance: { branch: "cross_origin_split", lo: -2, hi: 3, kernelPower: 0 },
      identity: BASE_IDENTITY,
      promptBlocks: [],
      inputSpec: { kind: "rational_or_tag", allowedTags: [], placeholder: "" },
      generatorVersion: "sv1",
      oracleVersion: "sv1",
    };
    expect(evaluateStoredVariantOracle(subTrap, "5")).toEqual({
      outcome: "incorrect",
      failedCheck: "missing_origin_branch_split",
    });
    expect(evaluateStoredVariantOracle(subTrap, "13")).toEqual({ outcome: "correct" });

    // 3) Improper integral interior pole [-1, 1] of 1/x dx: DIVERGENT, NOT Cauchy principal value 0!
    const impTrap: StoredVariantRecord = {
      family: "improper",
      skillId: "calc.improper",
      instance: { branch: "interior_pole_divergent", pole: 0, spanLeft: 1, spanRight: 4 },
      identity: BASE_IDENTITY,
      promptBlocks: [],
      inputSpec: { kind: "rational_or_tag", allowedTags: ["DIVERGENT"], placeholder: "" },
      generatorVersion: "sv1",
      oracleVersion: "sv1",
    };
    expect(evaluateStoredVariantOracle(impTrap, "0")).toEqual({
      outcome: "incorrect",
      failedCheck: "cauchy_principal_value_fallacy",
    });
    expect(evaluateStoredVariantOracle(impTrap, "DIVERGENT")).toEqual({ outcome: "correct" });

    // 4) CS 408 32-bit unsigned VA 0xFEDCBA98 (high bit set!) + PFN 0x00123 -> PA 0x00123A98; present=false -> PAGE_FAULT
    const pageHit: StoredVariantRecord = {
      family: "page_bits",
      skillId: "cs408.vm",
      instance: { branch: "single_level_hit", vaUnsigned32: 0xfedcba98, pfn: 0x00123, present: true },
      identity: BASE_IDENTITY,
      promptBlocks: [],
      inputSpec: { kind: "hex_or_fault", faultToken: "PAGE_FAULT", placeholder: "" },
      generatorVersion: "sv1",
      oracleVersion: "sv1",
    };
    expect(evaluateStoredVariantOracle(pageHit, "0x00123A98")).toEqual({ outcome: "correct" });
    const pageFault: StoredVariantRecord = {
      ...pageHit,
      instance: { ...pageHit.instance, branch: "page_fault_trap", present: false },
    };
    expect(evaluateStoredVariantOracle(pageFault, "0x00123A98")).toEqual({
      outcome: "incorrect",
      failedCheck: "unhandled_page_fault",
    });
    expect(evaluateStoredVariantOracle(pageFault, "PAGE_FAULT")).toEqual({ outcome: "correct" });

    // 5) CS 408 linked-list unlink B from A->B->C: clobbering q.next=null BEFORE p.next=q.next loses C!
    const listRec: StoredVariantRecord = {
      family: "list_unlink",
      skillId: "cs408.list",
      instance: { branch: "unlink_middle_keep_tail", nodes: ["A", "B", "C"], target: "B" },
      identity: BASE_IDENTITY,
      promptBlocks: [],
      inputSpec: { kind: "statement_seq", allowedOps: [] },
      generatorVersion: "sv1",
      oracleVersion: "sv1",
    };
    expect(evaluateStoredVariantOracle(listRec, ["q = p.next", "q.next = null", "p.next = q.next"])).toEqual({
      outcome: "incorrect",
      failedCheck: "premature_link_clobber",
    });
    expect(evaluateStoredVariantOracle(listRec, ["q = p.next", "p.next = q.next", "q.next = null"])).toEqual({
      outcome: "correct",
    });

    // 6) CS 408 PV FIFO handoff: S=0 -> P1:P (blocks P1, S=0) -> P2:V (wakes P1 directly, S stays 0!) -> P2:P (blocks P2, S=0)
    const pvRec: StoredVariantRecord = {
      family: "pv",
      skillId: "cs408.pv",
      instance: {
        branch: "zero_init_direct_handoff",
        initialPermits: 0,
        schedule: [
          { pid: "P1", op: "P" },
          { pid: "P2", op: "V" },
          { pid: "P2", op: "P" },
        ],
      },
      identity: BASE_IDENTITY,
      promptBlocks: [],
      inputSpec: { kind: "pv_state", fields: ["semValue", "blockedIds", "completedIds"] },
      generatorVersion: "sv1",
      oracleVersion: "sv1",
    };
    expect(evaluateStoredVariantOracle(pvRec, { semValue: 0, blockedIds: ["P2"] })).toEqual({ outcome: "correct" });
    expect(verifyStructuralVariant({ record: pvRec, seedHex: "s" }, { semValue: 1, blockedIds: [] })).toEqual({
      outcome: "incorrect",
      failedCheck: "pv_fifo_handoff_state_mismatch",
    });
  });

  it("enforces distinct server observationIds for V23.2 E2 scaffold withdrawal in adaptive-template-engine", () => {
    const baseEvent = {
      itemId: "i1",
      atomId: "a1",
      mathCorrect: true,
      justifyComplete: true,
      usedHint: false,
      masteryOutcome: "solid" as const,
      timestamp: 1000,
    };
    // Legacy solid without verifiedMark=E2 does NOT withdraw scaffolds when requireServerVerifiedE2=true
    const strictBlocked = computeSelfOptimizationDirectives({
      events: [baseEvent, { ...baseEvent, itemId: "i2" }],
      atoms: [],
      solidAtomIds: new Set(),
      theoremPeekCount: 0,
      requireServerVerifiedE2: true,
    });
    expect(strictBlocked.scaffoldWithdrawn).toBe(false);

    // Duplicate replay of same observationId does NOT count as 2 consecutive E2s
    const dupReplay = computeSelfOptimizationDirectives({
      events: [
        { ...baseEvent, verifiedMark: "E2", observationId: "obs-1" },
        { ...baseEvent, verifiedMark: "E2", observationId: "obs-1" },
      ],
      atoms: [],
      solidAtomIds: new Set(),
      theoremPeekCount: 0,
      requireServerVerifiedE2: true,
    });
    expect(dupReplay.scaffoldWithdrawn).toBe(false);

    // Two distinct server E2 observations withdraw scaffolds cleanly
    const twoRealE2 = computeSelfOptimizationDirectives({
      events: [
        { ...baseEvent, verifiedMark: "E2", observationId: "obs-1" },
        { ...baseEvent, itemId: "i2", verifiedMark: "E2", observationId: "obs-2" },
      ],
      atoms: [],
      solidAtomIds: new Set(),
      theoremPeekCount: 0,
      requireServerVerifiedE2: true,
    });
    expect(twoRealE2.scaffoldWithdrawn).toBe(true);
  });
});
