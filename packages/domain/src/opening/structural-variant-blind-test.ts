/**
 * V23.2 G2+G3 — Structural-Variant 48h Blind Transfer State Machine & Zero-Leak Projection
 *
 * Pure domain authority for:
 *   1. Exact 48.0h (`172_800_000` ms) physical transfer window on server-branded timestamps
 *   2. Structural-DOF perturbation proof (rejects identical content & constant-only scaling)
 *   3. Zero-weight assistance fence (`pending | hinted | revealed | unknown` -> never `E2`)
 *   4. Allowlist-only client DTO (`projectBlindClientView`) stripping seeds, instance keys,
 *      hints, worked solutions, and misconception witnesses
 *   5. Shared `sprint_exam` <-> `deep_atelier` template-shell slot state without free-hint leakage
 */

import type { LearningTemplateId } from "./adaptive-template-engine";
import {
  buildFamilyVariantCandidate,
  evaluateStoredVariantOracle,
  type OracleOutcome,
  type PublicAnswerInputSpec,
  type PublicPromptBlock,
  type StoredVariantRecord,
  type StructuralIdentity,
  type VariantFamily,
} from "./structural-variant-families";

export {
  makeRat,
  parseRatString,
  type OracleOutcome,
  type PublicAnswerInputSpec,
  type PublicPromptBlock,
  type Rat,
  type StoredVariantRecord,
  type StructuralIdentity,
  type VariantFamily,
} from "./structural-variant-families";

declare const trustedServerClockBrand: unique symbol;
export type DbUtcMs = number & { readonly [trustedServerClockBrand]: true };

export const BLIND_DELAY_MS = 172_800_000 as const; // Exact 48 * 3600 * 1000 ms

export function mintTrustedServerUtcMs(
  epochMs: number,
  opts?: Readonly<{ fastForwardFlag?: boolean }>,
): DbUtcMs {
  if (opts?.fastForwardFlag) {
    throw new RangeError("fastForward clock overrides are forbidden in V23 blind transfer");
  }
  if (!Number.isSafeInteger(epochMs) || epochMs <= 0) {
    throw new RangeError("Server UTC timestamp must be a positive safe integer");
  }
  return epochMs as DbUtcMs;
}

export type BlindAssistanceState =
  | "independent"
  | "pending"
  | "hinted"
  | "revealed"
  | "unknown";

export type SkillTransferScope = Readonly<{
  workspaceId: string;
  ownerUserId: string;
  courseId: string;
  skillId: string;
  requirementRevision: number;
  sourceVersionsDigest: string;
}>;

export type ExposureCoverageProof = Readonly<{
  complete: boolean;
  invalidated: boolean;
  historyRevision: string;
  priorIdentityHashes: readonly string[];
  priorExactContentHashes: readonly string[];
}>;

export type BlindEvidenceFacts = Readonly<{
  scope: SkillTransferScope;
  lastRelevantLearningAt: DbUtcMs;
  currentHistoryRevision: string;
  exposure: ExposureCoverageProof;
}>;

export type BlindEligibility =
  | Readonly<{ kind: "waiting"; eligibleAt: DbUtcMs; remainingMs: number }>
  | Readonly<{
      kind: "blocked";
      reason: "coverage_incomplete" | "invalid_clock" | "skill_mismatch" | "already_exposed" | "not_structural_transfer";
    }>
  | Readonly<{ kind: "ready"; eligibleAt: DbUtcMs }>;

export function hasStructuralDofPerturbation(
  candidate: StructuralIdentity,
  baseline: StructuralIdentity,
): boolean {
  if (!candidate.skillId || candidate.skillId !== baseline.skillId) return false;
  if (candidate.exactContentHash === baseline.exactContentHash) return false;
  if (candidate.shapeKey !== baseline.shapeKey) return true;
  const baseDecisions = new Set(baseline.decisions);
  if (candidate.decisions.length !== baseline.decisions.length) return true;
  return candidate.decisions.some((d) => !baseDecisions.has(d));
}

export function assessBlindEligibility(
  facts: BlindEvidenceFacts,
  candidate: StructuralIdentity,
  baseline: StructuralIdentity,
  now: DbUtcMs,
): BlindEligibility {
  if (!Number.isSafeInteger(now) || !Number.isSafeInteger(facts.lastRelevantLearningAt) || now < facts.lastRelevantLearningAt) {
    return { kind: "blocked", reason: "invalid_clock" };
  }
  if (!facts.exposure.complete || facts.exposure.invalidated || facts.exposure.historyRevision !== facts.currentHistoryRevision) {
    return { kind: "blocked", reason: "coverage_incomplete" };
  }
  if (candidate.skillId !== facts.scope.skillId || baseline.skillId !== facts.scope.skillId) {
    return { kind: "blocked", reason: "skill_mismatch" };
  }
  if (
    facts.exposure.priorExactContentHashes.includes(candidate.exactContentHash)
    || facts.exposure.priorIdentityHashes.includes(candidate.exactContentHash)
  ) {
    return { kind: "blocked", reason: "already_exposed" };
  }
  if (!hasStructuralDofPerturbation(candidate, baseline)) {
    return { kind: "blocked", reason: "not_structural_transfer" };
  }
  const eligibleAt = (facts.lastRelevantLearningAt + BLIND_DELAY_MS) as DbUtcMs;
  if (now < eligibleAt) {
    return { kind: "waiting", eligibleAt, remainingMs: eligibleAt - now };
  }
  return { kind: "ready", eligibleAt };
}

export type LockedBlindReservation = Readonly<{
  retestId: string;
  attemptId: string;
  itemVersionId: string;
  identity: StructuralIdentity;
  historyRevisionAtIssue: string;
  issuedAt: DbUtcMs;
  eligibleAt: DbUtcMs;
}>;

export type BlindSubmitFacts = Readonly<{
  scopeMatches: boolean;
  reservationMatches: boolean;
  firstCommittedSubmit: boolean;
  submittedAt: DbUtcMs;
  assistance: BlindAssistanceState;
  interveningLearningOrOtherExposure: boolean;
}>;

export type BlindMasteryMark =
  | "unverified"
  | "retry"
  | "assisted_current"
  | "independent_current"
  | "E2";

export function decideBlindMark(
  reservation: LockedBlindReservation | null,
  submit: BlindSubmitFacts,
  proof: OracleOutcome,
): BlindMasteryMark {
  if (!submit.scopeMatches || !submit.firstCommittedSubmit || !Number.isSafeInteger(submit.submittedAt)) {
    return "unverified";
  }
  if (
    reservation
    && (!Number.isSafeInteger(reservation.issuedAt)
      || !Number.isSafeInteger(reservation.eligibleAt)
      || submit.submittedAt < reservation.issuedAt)
  ) {
    return "unverified";
  }
  if (proof.outcome === "unverified") return "unverified";
  if (proof.outcome === "incorrect") return "retry";

  // Zero-weight assistance fence: ANY pending/hinted/revealed/unknown turn blocks independent credit
  if (submit.assistance !== "independent") {
    return "assisted_current";
  }

  if (
    !reservation
    || !submit.reservationMatches
    || submit.interveningLearningOrOtherExposure
    || submit.submittedAt < reservation.eligibleAt
    || reservation.issuedAt < reservation.eligibleAt
  ) {
    return "independent_current";
  }
  return "E2";
}

export type SeededVariantSpec = Readonly<{
  family: VariantFamily;
  seedHex: string;
  baseline: StructuralIdentity;
  priorExactContentHashes?: readonly string[];
  maxAttempts?: number;
}>;

export type SealedVariant = Readonly<{
  record: StoredVariantRecord;
  seedHex: string;
}>;

export type VariantGenerationResult =
  | Readonly<{ kind: "generated"; sealed: SealedVariant; chosenSlot: number }>
  | Readonly<{ kind: "no_variant"; reason: "pool_exhausted" }>;

/**
 * Deterministically search bounded slots `0..maxAttempts-1` for a candidate whose
 * structural DOF genuinely differs from `baseline` and has never been exposed.
 */
export function generateStructuralVariant(spec: SeededVariantSpec): VariantGenerationResult {
  const cap = Math.min(32, Math.max(1, spec.maxAttempts ?? 16));
  const prior = new Set(spec.priorExactContentHashes ?? []);
  for (let slot = 0; slot < cap; slot += 1) {
    const candidate = buildFamilyVariantCandidate({
      family: spec.family,
      skillId: spec.baseline.skillId,
      seedHex: spec.seedHex,
      variantSlot: slot,
    });
    if (prior.has(candidate.identity.exactContentHash)) continue;
    if (!hasStructuralDofPerturbation(candidate.identity, spec.baseline)) continue;
    return {
      kind: "generated",
      sealed: { record: candidate, seedHex: spec.seedHex },
      chosenSlot: slot,
    };
  }
  return { kind: "no_variant", reason: "pool_exhausted" };
}

export function verifyStructuralVariant(sealed: SealedVariant, rawAnswer: unknown): OracleOutcome {
  return evaluateStoredVariantOracle(sealed.record, rawAnswer);
}

export type BlindClientProblemView = Readonly<{
  itemId: string;
  family: VariantFamily;
  skillId: string;
  promptBlocks: readonly PublicPromptBlock[];
  inputSpec: PublicAnswerInputSpec;
}>;

/**
 * Strict allowlist DTO projection: strips `seedHex`, `instance` internal parameters,
 * `identity`, and never spreads any `StudyPack` hints/worked/witness fields.
 */
export function projectBlindClientView(
  sealed: SealedVariant,
  issuedItemId: string,
): BlindClientProblemView {
  return {
    itemId: issuedItemId,
    family: sealed.record.family,
    skillId: sealed.record.skillId,
    promptBlocks: sealed.record.promptBlocks.map((b) =>
      b.kind === "table"
        ? { kind: "table", headers: [...b.headers], rows: b.rows.map((r) => [...r]) }
        : { ...b },
    ),
    inputSpec:
      sealed.record.inputSpec.kind === "rational_or_tag"
        ? {
            kind: "rational_or_tag",
            allowedTags: [...sealed.record.inputSpec.allowedTags],
            placeholder: sealed.record.inputSpec.placeholder,
          }
        : sealed.record.inputSpec.kind === "statement_seq"
          ? { kind: "statement_seq", allowedOps: [...sealed.record.inputSpec.allowedOps] }
          : sealed.record.inputSpec.kind === "pv_state"
            ? { kind: "pv_state", fields: [...sealed.record.inputSpec.fields] }
            : { ...sealed.record.inputSpec },
  };
}

export type UnifiedBlindTransferSlotView = Readonly<{
  activeTemplate: Extract<LearningTemplateId, "sprint_exam" | "deep_atelier">;
  phase: "waiting" | "closed_book_active" | "settled";
  hintsLockedClosed: boolean;
  companionSpoilerSealed: boolean;
  presentationDensity: "compact_sprint" | "optical_atelier";
  publicProblem: BlindClientProblemView | null;
  settledMark: BlindMasteryMark | null;
}>;

/**
 * Shared projection across `sprint_exam` <-> `deep_atelier` mode switches:
 * switching mode changes presentation density ONLY and never unlocks hints or rotates the sealed item.
 */
export function projectUnifiedBlindTransferSlot(input: {
  mode: Extract<LearningTemplateId, "sprint_exam" | "deep_atelier">;
  phase: "waiting" | "closed_book_active" | "settled";
  sealed: SealedVariant | null;
  issuedItemId: string | null;
  settledMark: BlindMasteryMark | null;
}): UnifiedBlindTransferSlotView {
  const showProblem = input.phase === "closed_book_active" && input.sealed !== null && Boolean(input.issuedItemId);
  return {
    activeTemplate: input.mode,
    phase: input.phase,
    hintsLockedClosed: input.phase === "closed_book_active",
    companionSpoilerSealed: input.phase === "closed_book_active",
    presentationDensity: input.mode === "sprint_exam" ? "compact_sprint" : "optical_atelier",
    publicProblem: showProblem ? projectBlindClientView(input.sealed!, input.issuedItemId!) : null,
    settledMark: input.phase === "settled" ? input.settledMark : null,
  };
}
