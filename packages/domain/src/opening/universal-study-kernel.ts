/**
 * Universal Study Kernel — Four-Layer Invariant Microkernel & Discipline Cartridge Registry
 *
 * Hardened invariants (post cross-family red-team verification):
 *   1. Fail-closed V/E classification: explicit allowlist for V1/V2 with non-empty proof/certificate refs;
 *      unknown runtime shapes, V3 open rubrics, or missing premises NEVER return "verified_current".
 *   2. Strict per-discipline family & schema ownership: Math cartridge rejects CS408/malformed specs and vice versa,
 *      binding attemptId + itemVersionId into every formal proofRef.
 *   3. Deadlock-free SessionDraftBus: supports explicit `save_failed` retry recovery and `resolve_conflict` rebase
 *      so mismatched ACKs or remote version conflicts never brick the learner's editor.
 */

import {
  evaluateStoredVariantOracle,
  type StoredVariantRecord,
  type VariantFamily,
} from "./structural-variant-families";

export type KernelJson =
  | null
  | boolean
  | number
  | string
  | readonly KernelJson[]
  | { readonly [key: string]: KernelJson };

export type StudyBoundary =
  | Readonly<{ kind: "open"; scope: string; epoch: number }>
  | Readonly<{ kind: "locked"; scope: string; epoch: number; reasonZh?: string }>
  | Readonly<{
      kind: "sealed";
      scope: string;
      epoch: number;
      itemId: string;
      inputSchemaKey: string;
      prompt: KernelJson;
    }>;

export type DraftScopeKey = Readonly<{ scope: string; epoch: number }>;
export type SemanticFocusAnchor = Readonly<{ blockId: string; offset: number }>;
export type StructuredDraft = Readonly<{ schema: string; value: KernelJson }>;

export type KernelVerification =
  | Readonly<{ tier: "V1"; verdict: "pass" | "fail"; proofRef: string; failedCheck?: string }>
  | Readonly<{
      tier: "V2";
      verdict: "pass" | "fail";
      certificateRef: string;
      conclusionValid: boolean;
      requiredPremisesValid: boolean;
      failedCheck?: string;
    }>
  | Readonly<{ tier: "V3"; rubricVersion: string; observations: readonly string[] }>
  | Readonly<{ tier: "unverified"; reason: string }>;

export type EpistemicVerificationClass = "advisory" | "incorrect" | "verified_current";

function hasNonEmptyToken(val: unknown): val is string {
  return typeof val === "string" && val.trim().length > 0;
}

/**
 * Runtime-safe fail-closed classifier:
 * Only an explicitly trusted V1 pass (with non-empty proofRef) or V2 pass (with BOTH conclusion & requiredPremises
 * true and non-empty certificateRef) produces "verified_current". Unknown runtime shapes or V3 ALWAYS fall back to "advisory".
 */
export function classifyVerificationEvidence(
  result: KernelVerification,
  serverCertificateTrusted: boolean,
): EpistemicVerificationClass {
  if (!serverCertificateTrusted || !result || typeof result !== "object") {
    return "advisory";
  }
  if (result.tier === "V1") {
    if (result.verdict === "fail") return "incorrect";
    if (result.verdict === "pass" && hasNonEmptyToken(result.proofRef)) return "verified_current";
    return "advisory";
  }
  if (result.tier === "V2") {
    if (result.verdict === "fail") return "incorrect";
    if (result.verdict === "pass") {
      if (result.conclusionValid === true && result.requiredPremisesValid === true && hasNonEmptyToken(result.certificateRef)) {
        return "verified_current";
      }
      return "incorrect";
    }
    return "advisory";
  }
  return "advisory";
}

export type VerifierAttemptRequest = Readonly<{
  attemptId: string;
  itemVersionId: string;
  input: unknown;
  privateSpec: unknown;
}>;

export type VerifierCartridge = Readonly<{
  id: string;
  version: string;
  acceptedInputSchema: string;
  tier: "V1" | "V2" | "V3";
  verify: (req: VerifierAttemptRequest) => Promise<KernelVerification> | KernelVerification;
}>;

export type DisciplineCartridge = Readonly<{
  id: string;
  version: string;
  titleZh: string;
  recommendedSurfaces: readonly string[];
  verifiers: readonly VerifierCartridge[];
}>;

export function createDisciplineCartridgeRegistry(cartridges: readonly DisciplineCartridge[]) {
  const verifiersByKey = new Map<string, VerifierCartridge>();
  const disciplinesByKey = new Map<string, DisciplineCartridge>();

  for (const card of cartridges) {
    const dKey = `${card.id}@${card.version}`;
    if (disciplinesByKey.has(dKey)) throw new Error(`Duplicate discipline cartridge: ${dKey}`);
    disciplinesByKey.set(dKey, Object.freeze({ ...card, verifiers: [...card.verifiers] }));
    for (const v of card.verifiers) {
      const vKey = `${card.id}@${card.version}::${v.id}@${v.version}`;
      if (verifiersByKey.has(vKey)) throw new Error(`Duplicate verifier cartridge: ${vKey}`);
      verifiersByKey.set(vKey, Object.freeze({ ...v }));
    }
  }

  return Object.freeze({
    listDisciplines: () => [...disciplinesByKey.values()],
    resolveDiscipline: (disciplineId: string, version: string) =>
      disciplinesByKey.get(`${disciplineId}@${version}`),
    resolveVerifier: (disciplineId: string, cardVersion: string, verifierId: string, verifierVersion: string) =>
      verifiersByKey.get(`${disciplineId}@${cardVersion}::${verifierId}@${verifierVersion}`),
  });
}

export type DraftSaveCommand = Readonly<{
  key: DraftScopeKey;
  mutationId: string;
  expectedVersion: number;
  editSeq: number;
  draft: StructuredDraft;
}>;

export type DraftSaveReceipt = Readonly<{
  key: DraftScopeKey;
  mutationId: string;
  expectedVersion: number;
  committedVersion: number;
}>;

export type SessionDraftBusState = Readonly<{
  key: DraftScopeKey;
  draft: StructuredDraft;
  focus: SemanticFocusAnchor | null;
  editSeq: number;
  savedSeq: number;
  version: number;
  pending: DraftSaveCommand | null;
  lastFailedCommand: DraftSaveCommand | null;
  conflict: boolean;
}>;

export type DraftBusEvent =
  | Readonly<{ kind: "edit"; key: DraftScopeKey; draft: StructuredDraft }>
  | Readonly<{ kind: "focus"; key: DraftScopeKey; focus: SemanticFocusAnchor | null }>
  | Readonly<{ kind: "queue_save"; key: DraftScopeKey; mutationId: string }>
  | Readonly<{ kind: "saved"; key: DraftScopeKey; receipt: DraftSaveReceipt }>
  | Readonly<{ kind: "save_failed"; key: DraftScopeKey; mutationId: string }>
  | Readonly<{ kind: "conflict"; key: DraftScopeKey; mutationId: string }>
  | Readonly<{ kind: "resolve_conflict"; key: DraftScopeKey; remoteVersion: number }>;

function sameScopeKey(a: DraftScopeKey, b: DraftScopeKey): boolean {
  return a.scope === b.scope && a.epoch === b.epoch;
}

export function isValidSaveReceiptForPending(pending: DraftSaveCommand, receipt: DraftSaveReceipt): boolean {
  return (
    Boolean(receipt)
    && sameScopeKey(pending.key, receipt.key)
    && pending.mutationId === receipt.mutationId
    && pending.expectedVersion === receipt.expectedVersion
    && receipt.committedVersion === pending.expectedVersion + 1
  );
}

export function createDraftBus(
  key: DraftScopeKey,
  initialDraft: StructuredDraft,
  version = 0,
): SessionDraftBusState {
  if (!Number.isSafeInteger(version) || version < 0) {
    throw new RangeError("Draft version must be a non-negative safe integer");
  }
  return {
    key,
    draft: initialDraft,
    focus: null,
    editSeq: 0,
    savedSeq: 0,
    version,
    pending: null,
    lastFailedCommand: null,
    conflict: false,
  };
}

export function reduceDraftBus(state: SessionDraftBusState, event: DraftBusEvent): SessionDraftBusState {
  if (!sameScopeKey(state.key, event.key)) return state;
  switch (event.kind) {
    case "edit":
      if (event.draft.schema !== state.draft.schema) return state;
      return { ...state, draft: event.draft, editSeq: state.editSeq + 1, lastFailedCommand: null };
    case "focus":
      return { ...state, focus: event.focus };
    case "queue_save": {
      if (state.pending || state.conflict || state.editSeq === state.savedSeq) return state;
      const reuseSameId =
        state.lastFailedCommand
        && state.lastFailedCommand.editSeq === state.editSeq
        && state.lastFailedCommand.expectedVersion === state.version
          ? state.lastFailedCommand.mutationId
          : event.mutationId;
      return {
        ...state,
        lastFailedCommand: null,
        pending: {
          key: state.key,
          mutationId: reuseSameId,
          expectedVersion: state.version,
          editSeq: state.editSeq,
          draft: state.draft,
        },
      };
    }
    case "saved": {
      if (!state.pending || !isValidSaveReceiptForPending(state.pending, event.receipt)) return state;
      return {
        ...state,
        pending: null,
        lastFailedCommand: null,
        version: event.receipt.committedVersion,
        savedSeq: state.pending.editSeq,
      };
    }
    case "save_failed": {
      if (!state.pending || state.pending.mutationId !== event.mutationId) return state;
      return { ...state, pending: null, lastFailedCommand: state.pending };
    }
    case "conflict":
      if (state.pending?.mutationId !== event.mutationId) return state;
      return { ...state, pending: null, lastFailedCommand: null, conflict: true };
    case "resolve_conflict":
      if (!state.conflict || !Number.isSafeInteger(event.remoteVersion) || event.remoteVersion < state.version) {
        return state;
      }
      return { ...state, conflict: false, version: event.remoteVersion, editSeq: state.editSeq + 1 };
  }
}

const MATH_FAMILIES: ReadonlySet<VariantFamily> = new Set(["lhopital", "substitution", "improper"]);
const CS408_FAMILIES: ReadonlySet<VariantFamily> = new Set(["page_bits", "list_unlink", "pv"]);

function parseScopedVariantSpec(
  raw: unknown,
  allowedFamilies: ReadonlySet<VariantFamily>,
): StoredVariantRecord | null {
  if (!raw || typeof raw !== "object") return null;
  const cand = raw as Partial<StoredVariantRecord>;
  if (
    typeof cand.family !== "string"
    || !allowedFamilies.has(cand.family as VariantFamily)
    || !cand.instance
    || typeof cand.instance !== "object"
    || !cand.identity
    || typeof cand.identity.exactContentHash !== "string"
  ) {
    return null;
  }
  return cand as StoredVariantRecord;
}

function makeScopedBuiltinVerifier(
  id: string,
  acceptedInputSchema: string,
  allowedFamilies: ReadonlySet<VariantFamily>,
): VerifierCartridge {
  return {
    id,
    version: "sv1",
    acceptedInputSchema,
    tier: "V1",
    verify: ({ attemptId, itemVersionId, input, privateSpec }) => {
      if (!hasNonEmptyToken(attemptId) || !hasNonEmptyToken(itemVersionId)) {
        return { tier: "unverified", reason: "missing_attempt_or_item_identity" };
      }
      const rec = parseScopedVariantSpec(privateSpec, allowedFamilies);
      if (!rec) {
        return { tier: "unverified", reason: "invalid_or_cross_discipline_spec" };
      }
      const res = evaluateStoredVariantOracle(rec, input);
      if (res.outcome === "unverified") return { tier: "unverified", reason: res.reason };
      return {
        tier: "V1",
        verdict: res.outcome === "correct" ? "pass" : "fail",
        proofRef: `sv1:${rec.family}:${itemVersionId}:${attemptId}:${rec.identity.exactContentHash}`,
        ...(res.outcome === "incorrect" ? { failedCheck: res.failedCheck } : {}),
      };
    },
  };
}

export const BUILTIN_MATH_CALC_CARTRIDGE: DisciplineCartridge = {
  id: "math.calculus",
  version: "1.0.0",
  titleZh: "考研高等数学与微积分",
  recommendedSurfaces: ["deep_atelier", "sprint_exam", "single_shot_or", "commute_recall"],
  verifiers: [makeScopedBuiltinVerifier("exact-structural-oracle", "math.rational_or_premise.v1", MATH_FAMILIES)],
};

export const BUILTIN_CS408_SYSTEMS_CARTRIDGE: DisciplineCartridge = {
  id: "cs.408",
  version: "1.0.0",
  titleZh: "计算机 408 统考（组成/OS/数据结构/计网）",
  recommendedSurfaces: ["sprint_exam", "deep_atelier", "single_shot_or"],
  verifiers: [makeScopedBuiltinVerifier("systems-state-interpreter", "cs408.state_or_ops.v1", CS408_FAMILIES)],
};
