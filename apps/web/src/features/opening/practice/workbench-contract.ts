/**
 * Shared PracticeWorkbench v5.0 contracts (pure types, zero server imports).
 * Enforces D-06 zero-answer client boundary: ProblemEnvelope NEVER contains
 * standard solutions, final numeric answers, hidden seeds, or unreleased hints.
 */

export type WorkbenchEntryMode =
  | "try"
  | "today_task"
  | "review_verify"
  | "capture_blind"
  | "material_pack";

export type WorkbenchSubject = "math_lf1" | "math_lf2" | "math_lf3" | "cs408_pages" | "cs408_tcp";

export type WorkbenchDraftMode = "paper" | "typed" | "fallback" | "ipad_ink";

export type WorkbenchPhase =
  | "IDLE_READY"
  | "CAPTURING"
  | "BLIND_CONFIRM"
  | "ATTEMPTING"
  | "VERIFYING"
  | "FIRST_ERROR_MARKED"
  | "HINT_LADDER"
  | "RETRY_OR_FOLLOWUP"
  | "SUSPENDED_RECOVERY"
  | "WRAP_UP";

export type WorkbenchShellPolicy = Readonly<{
  entryMode: WorkbenchEntryMode;
  showReasonAtWrapUp: boolean;
  allowSwapBeforeAttempt: boolean;
  concealConceptTagsUntilWrapUp: true;
  mobileLightCardCap: boolean;
  allowPrefetchEnvelope: boolean;
  returnTo: string;
}>;

export type MasteryMark = "○" | "●";

/** Honest distinction between looking up a pre-vetted general theorem vs unlocking problem-specific L1–L4 hints. */
export type WorkbenchAssistKind = "none" | "formula_lookup" | "hint";

export type FormulaPeekCard = Readonly<{
  nodeId: string;
  title: string;
  generalFormula: string;
  conditions: string;
  pitfall: string;
  citation: string;
  excerpt: string;
}>;

export type FormulaPeekResponse = Readonly<{
  card: FormulaPeekCard;
  assistKind: WorkbenchAssistKind;
  canEarnSolidMastery: boolean;
  followUpProblemId: string;
  /** Server-authoritative earliest +48h retest timestamp (ms epoch). */
  dueAtMs: number;
  sessionToken: string;
}>;

/**
 * Deterministic zero-answer-leak personal microscope seed derived directly from verifier witnesses.
 * D-06 invariant: NEVER includes correct next step, final numeric answer, or future table rows.
 */
export type ErrorProbeSeed =
  | Readonly<{
      kind: "math_bifurcation";
      diagTag: string;
      approachPoint: number;
      prevExprAscii: string;
      studentExprAscii: string;
      witnessX?: string;
      witnessPrevVal?: string;
      witnessStudentVal?: string;
    }>
  | Readonly<{
      kind: "cs408_pages_frame";
      diagTag: string;
      cap: number;
      errStep: number;
      priorTlbState: readonly number[];
      eventLabel: string;
      studentClaim: Cs408PageOutcome;
      violatedRuleHint: string;
    }>
  | Readonly<{
      kind: "cs408_tcp_divergence";
      diagTag: string;
      flavour: "Reno" | "NewReno";
      errStep: number;
      initialCwnd: number;
      initialSsthresh: number;
      priorPoints: readonly Readonly<{ step: number; cwnd: number; ssthresh: number; recovery: boolean }>[];
      eventLabel: string;
      studentClaim: Cs408TcpClaim;
      violatedRuleHint: string;
    }>;

export type MicroDrillOption = Readonly<{
  id: string;
  label: string;
}>;

export type MicroDrillCard = Readonly<{
  drillId: string;
  sourceProblemId: string;
  subject: WorkbenchSubject;
  mode: "math_inline" | "choice";
  prompt: string;
  stemDisplay: string;
  leftExpr?: string;
  approachPoint?: number;
  placeholder?: string;
  /** Zero-spoiler options: correctness and explanation are graded server-side ONLY after submission. */
  options?: readonly MicroDrillOption[];
}>;

export type MicroDrillResponse = Readonly<{
  exhausted: boolean;
  card: MicroDrillCard | null;
  remainingCount: number;
}>;

export type MicroDrillGradeResponse = Readonly<{
  drillId: string;
  ok: boolean;
  microExplain: string;
}>;

export type NormalizedCropRect = Readonly<{
  /** Normalized 0..1000 coordinates, linearly projected into W×H SVG space. */
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}>;

export type SamplePaperDraft = Readonly<{
  imageWidth: number;
  imageHeight: number;
  imageHash: string;
  transformVersion: number;
  lines: readonly string[];
  suspectToken: Readonly<{
    id: string;
    stepIndex: number;
    currentGlyph: string;
    candidates: readonly string[];
    bbox: NormalizedCropRect;
  }>;
  stepBboxes: readonly NormalizedCropRect[];
}>;

export type Cs408PageOutcome = "mapped" | "unmapped" | "walk" | "hit" | "fault";

export type Cs408TraceEventRow = Readonly<{
  stepNumber: number;
  label: string;
  paDisplay: string;
  options: readonly Cs408PageOutcome[];
  defaultSelection: Cs408PageOutcome;
}>;

export type Cs408TcpClaim = Readonly<{
  cwnd: number;
  ssthresh: number;
  recovery: boolean;
}>;

export type Cs408TcpEventRow = Readonly<{
  stepNumber: number;
  label: string;
  defaultClaim: Cs408TcpClaim;
}>;

/** Zero-answer problem payload sent to browser (no answers, no concept tags before wrap-up). */
export type ProblemEnvelope = Readonly<{
  problemId: string;
  subject: WorkbenchSubject;
  blindDomainLabel: string;
  leadText: string;
  verifiedByRules: boolean;
  verificationScopeDetail: string;
  /** Optional external pasted prompt when outside verified deterministic catalogs (honestly capped at ○). */
  capturedPromptText?: string;
  /** Math display tokens (never includes final answer or factored form). */
  mathPrompt?: Readonly<{
    approachPoint: number;
    numeratorPretty: string;
    denominatorPretty: string;
    sourceAscii: string;
    samplePaperDraft: SamplePaperDraft;
  }>;
  /** 408 VM/TLB trace prompt (never includes expected verdicts). */
  cs408Prompt?: Readonly<{
    premiseLine: string;
    sequenceSummary: string;
    rows: readonly Cs408TraceEventRow[];
  }>;
  /** 408 TCP Reno/NewReno congestion-control trace prompt (never includes expected states). */
  cs408TcpPrompt?: Readonly<{
    flavour: "Reno" | "NewReno";
    premiseLine: string;
    sequenceSummary: string;
    initialCwnd: number;
    initialSsthresh: number;
    rows: readonly Cs408TcpEventRow[];
  }>;
  /** Signed opaque server state token; browser treats as opaque string. */
  sessionToken: string;
}>;

export type HintTier = 1 | 2 | 3 | 4;

export type ReleasedHintCard = Readonly<{
  tier: HintTier;
  title: string;
  body: string;
}>;

export type HintPublicState = Readonly<{
  unlockedLevel: 0 | HintTier;
  earliestNextUnlockAt: string | null;
  dwellMs: number;
  hints: readonly ReleasedHintCard[];
}>;

export type EvidenceAnchor =
  | Readonly<{ kind: "paper_bbox"; rowIndex: number; bbox: NormalizedCropRect; imageWidth: number; imageHeight: number; imageHash: string }>
  | Readonly<{ kind: "step_row"; rowIndex: number; tokenSpan?: readonly [number, number] }>
  | Readonly<{ kind: "trace_cell"; rowIndex: number; columnKey: string }>
  | Readonly<{ kind: "code_frame"; lineNumber: number; varName: string }>;

export type StepCheckRow = Readonly<{
  stepNumber: number;
  expression: string;
  state: "valid" | "first-error" | "dependent" | "unknown";
  label: string;
}>;

export type LF1Finding =
  | Readonly<{
      kind: "valid";
      mark: MasteryMark;
      title: string;
      reason: string;
      revealedConceptLabel: string;
      elapsedMs: number;
      rows: readonly StepCheckRow[];
      devDetail: string;
    }>
  | Readonly<{
      kind: "unknown-barrier" | "ambiguous-parallel";
      blocksSolidMastery: true;
      preservesIndependentEligibility: boolean;
      title: string;
      message: string;
      elapsedMs: number;
      rows: readonly StepCheckRow[];
      devDetail: string;
    }>
  | Readonly<{
      kind: "first-error";
      overlayMode: "paper" | "step-list" | "trace-table";
      overlayFallbackReason?: string;
      firstStepNumber: number;
      anchor: EvidenceAnchor;
      dependentStepNumbers: readonly number[];
      additionalErrorCount: number;
      title: string;
      plainReason: string;
      errorSignature?: string;
      errorProbeSeed?: ErrorProbeSeed;
      elapsedMs: number;
      rows: readonly StepCheckRow[];
      devDetail: string;
    }>;

export type VerifyWorkbenchResponse = Readonly<{
  attemptRevision: number;
  /** Server receipt time of the original submission, also on a retry. */
  submittedAtMs?: number;
  retest?: Readonly<{ followUpProblemId: string; dueAtMs: number; nodeId: string; conceptTitle: string }>;
  finding: LF1Finding;
  hintState: HintPublicState;
  canEarnSolidMastery: boolean;
  sessionToken: string;
}>;

export type CompanionReplyResponse = Readonly<{
  role: "ai" | "counterexample";
  text: string;
  blockedSpoiler: boolean;
  edgeReverified?: "held_invalid" | "edge_valid_resubmit_full";
  sessionToken: string;
}>;

export type QrUploadStatus =
  | Readonly<{ status: "pending" | "uploading"; expiresAt: string; attemptId: string; revision: number }>
  | Readonly<{
      status: "ready";
      expiresAt: string;
      attemptId: string;
      revision: number;
      imageDataUrl: string;
      imageWidth: number;
      imageHeight: number;
      imageHash: string;
    }>
  | Readonly<{ status: "expired" | "stale" }>;
