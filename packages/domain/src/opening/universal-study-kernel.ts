/**
 * Universal Study Kernel — Four-Layer Invariant Microkernel & Discipline Cartridge Registry
 *
 * Separates universal learning invariants from discipline-specific plugins (Open-Closed Principle):
 *   1. Orthogonal Verification Tier (V1 exact formal / V2 premise+conclusion dual-lock / V3 open rubric)
 *      vs Epistemic Evidence Class ("advisory" vs "incorrect" vs "verified_current") — V3 NEVER mints E1/E2 seals.
 *   2. Versioned Discipline & Verifier Cartridge Registry (adding Linear Algebra, CS408, Law, English, Medicine
 *      requires registering a cartridge object with ZERO edits to kernel or shell).
 *   3. Three-state Security Boundary ("open" | "locked" | "sealed") preventing null-prompt open fallback.
 *   4. Cross-modality Session Draft & Semantic Focus Bus (preserves in-progress drafts across Deep/Sprint/OR/Commute
 *      views and protects newer unsaved edits from stale save ACKs).
 */

import {
  evaluateStoredVariantOracle,
  type StoredVariantRecord,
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

/**
 * V (Verification Method) and E (Epistemic Mastery) are orthogonal:
 * V3 open-ended rubric feedback is ALWAYS "advisory" and can never mint formal E1/E2 mastery seals.
 */
export function classifyVerificationEvidence(
  result: KernelVerification,
  serverCertificateTrusted: boolean,
): EpistemicVerificationClass {
  if (!serverCertificateTrusted || result.tier === "V3" || result.tier === "unverified") {
    return "advisory";
  }
  if (result.verdict === "fail") return "incorrect";
  if (result.tier === "V2" && !(result.conclusionValid && result.requiredPremisesValid)) {
    return "incorrect";
  }
  return "verified_current";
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
    if (disciplinesByKey.has(dKey)) {
      throw new Error(`Duplicate discipline cartridge: ${dKey}`);
    }
    disciplinesByKey.set(dKey, Object.freeze({ ...card, verifiers: [...card.verifiers] }));
    for (const v of card.verifiers) {
      const vKey = `${card.id}@${card.version}::${v.id}@${v.version}`;
      if (verifiersByKey.has(vKey)) {
        throw new Error(`Duplicate verifier cartridge: ${vKey}`);
      }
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
  conflict: boolean;
}>;

export type DraftBusEvent =
  | Readonly<{ kind: "edit"; key: DraftScopeKey; draft: StructuredDraft }>
  | Readonly<{ kind: "focus"; key: DraftScopeKey; focus: SemanticFocusAnchor | null }>
  | Readonly<{ kind: "queue_save"; key: DraftScopeKey; mutationId: string }>
  | Readonly<{ kind: "saved"; key: DraftScopeKey; receipt: DraftSaveReceipt }>
  | Readonly<{ kind: "conflict"; key: DraftScopeKey; mutationId: string }>;

function sameScopeKey(a: DraftScopeKey, b: DraftScopeKey): boolean {
  return a.scope === b.scope && a.epoch === b.epoch;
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
    conflict: false,
  };
}

export function reduceDraftBus(state: SessionDraftBusState, event: DraftBusEvent): SessionDraftBusState {
  if (!sameScopeKey(state.key, event.key)) return state;
  switch (event.kind) {
    case "edit":
      if (event.draft.schema !== state.draft.schema) return state;
      return { ...state, draft: event.draft, editSeq: state.editSeq + 1 };
    case "focus":
      return { ...state, focus: event.focus };
    case "queue_save":
      if (state.pending || state.conflict || state.editSeq === state.savedSeq) return state;
      return {
        ...state,
        pending: {
          key: state.key,
          mutationId: event.mutationId,
          expectedVersion: state.version,
          editSeq: state.editSeq,
          draft: state.draft,
        },
      };
    case "saved": {
      const p = state.pending;
      const r = event.receipt;
      if (
        !p
        || !sameScopeKey(p.key, r.key)
        || p.mutationId !== r.mutationId
        || p.expectedVersion !== r.expectedVersion
        || r.committedVersion !== state.version + 1
      ) {
        return state;
      }
      // Advance savedSeq only to p.editSeq; NEVER overwrite newer unsaved draft edits made while ACK was in flight!
      return { ...state, pending: null, version: r.committedVersion, savedSeq: p.editSeq };
    }
    case "conflict":
      if (state.pending?.mutationId !== event.mutationId) return state;
      return { ...state, pending: null, conflict: true };
  }
}

/** First-party Cartridge #1: Graduate Calculus (wraps exact rational/branch oracles as a standard plugin). */
export const BUILTIN_MATH_CALC_CARTRIDGE: DisciplineCartridge = {
  id: "math.calculus",
  version: "1.0.0",
  titleZh: "考研高等数学与微积分",
  recommendedSurfaces: ["deep_atelier", "sprint_exam", "single_shot_or", "commute_recall"],
  verifiers: [
    {
      id: "exact-structural-oracle",
      version: "sv1",
      acceptedInputSchema: "math.rational_or_premise.v1",
      tier: "V1",
      verify: ({ input, privateSpec }) => {
        const rec = privateSpec as StoredVariantRecord;
        const res = evaluateStoredVariantOracle(rec, input);
        if (res.outcome === "unverified") return { tier: "unverified", reason: res.reason };
        return {
          tier: "V1",
          verdict: res.outcome === "correct" ? "pass" : "fail",
          proofRef: `sv1:${rec.family}:${rec.identity.exactContentHash}`,
          ...(res.outcome === "incorrect" ? { failedCheck: res.failedCheck } : {}),
        };
      },
    },
  ],
};

/** First-party Cartridge #2: CS 408 Systems (wraps unsigned 32-bit VM, pointer graph & PV state interpreters). */
export const BUILTIN_CS408_SYSTEMS_CARTRIDGE: DisciplineCartridge = {
  id: "cs.408",
  version: "1.0.0",
  titleZh: "计算机 408 统考（组成/OS/数据结构/计网）",
  recommendedSurfaces: ["sprint_exam", "deep_atelier", "single_shot_or"],
  verifiers: [
    {
      id: "systems-state-interpreter",
      version: "sv1",
      acceptedInputSchema: "cs408.state_or_ops.v1",
      tier: "V1",
      verify: ({ input, privateSpec }) => {
        const rec = privateSpec as StoredVariantRecord;
        const res = evaluateStoredVariantOracle(rec, input);
        if (res.outcome === "unverified") return { tier: "unverified", reason: res.reason };
        return {
          tier: "V1",
          verdict: res.outcome === "correct" ? "pass" : "fail",
          proofRef: `sv1:${rec.family}:${rec.identity.exactContentHash}`,
          ...(res.outcome === "incorrect" ? { failedCheck: res.failedCheck } : {}),
        };
      },
    },
  ],
};
