import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import type { DualMasteryAttemptSubmission, DualMasteryHelpRelease } from "@aistudy/domain";
import {
  buildZeroAnswerEnvelope,
  pickNextCs408PagesVariant,
  pickNextCs408TcpVariant,
  pickNextLF1Variant,
  pickNextLF2Variant,
  pickNextLF3Variant,
  resolveCs408PagesById,
  resolveCs408TcpById,
  resolveLF1ById,
  resolveLF2ById,
  resolveLF3ById,
} from "./lf1-generator";
import type { HintTier, ProblemEnvelope, WorkbenchAssistKind, WorkbenchSubject } from "./workbench-contract";

export type CustomRationalLimitSpec = Readonly<{
  sourceAscii: string;
  approachPoint: number;
  numeratorPretty: string;
  denominatorPretty: string;
  isZeroOverZero: boolean;
}>;

export type CustomRadicalLimitSpec = Readonly<{
  sourceAscii: string;
  approachPoint: number;
  numeratorPretty: string;
  denominatorPretty: string;
  radicandAscii: string;
  radicandPretty: string;
  k: number;
  b: number;
  c: number;
  m: number;
}>;

export type SignedWorkbenchState = {
  v: 1;
  sessionId?: string;
  ledgerOwner?: string;
  blindTranscript?: string;
  problemId: string;
  subject: WorkbenchSubject;
  verifiedByRules: boolean;
  attemptRevision: number;
  lastDraftFingerprint: string;
  hasSubmitted: boolean;
  unlockedHint: 0 | HintTier;
  firstHintFocus?: { kind: "denominator" | "mapping" | "residency"; step: number };
  earliestNextUnlockAt: string | null;
  priorSubmissions: DualMasteryAttemptSubmission[];
  helpReleases: DualMasteryHelpRelease[];
  librarySpoilerRevealed: boolean;
  assistKind?: WorkbenchAssistKind;
  formulaLookupCount?: number;
  seenProblemIds: string[];
  lastValidStepExpr?: string;
  capturedPromptText?: string;
  customRationalLimit?: CustomRationalLimitSpec;
  customRadicalLimit?: CustomRadicalLimitSpec;
};

export function transcriptFingerprint(workspaceId: string, image: string, steps: readonly string[], finalAnswer: string) {
  return createHash("sha256").update(JSON.stringify([workspaceId, image, steps, finalAnswer])).digest("hex");
}

const globalForWorkbench = globalThis as typeof globalThis & {
  __aistudyWorkbenchFallbackSecret?: string;
};

function signingSecret(): string {
  const configured = process.env.AUTH_SECRET?.trim();
  if (configured) return configured;
  if (!globalForWorkbench.__aistudyWorkbenchFallbackSecret) {
    globalForWorkbench.__aistudyWorkbenchFallbackSecret = randomBytes(32).toString("hex");
  }
  return globalForWorkbench.__aistudyWorkbenchFallbackSecret;
}

export function signWorkbenchState(state: SignedWorkbenchState): string {
  const payload = Buffer.from(JSON.stringify(state), "utf8").toString("base64url");
  const sig = createHmac("sha256", signingSecret()).update(payload).digest("base64url");
  return `${payload}.${sig}`;
}

export function verifyWorkbenchState(token: string): SignedWorkbenchState {
  const dot = token.indexOf(".");
  if (dot <= 0) throw new Error("INVALID_WORKBENCH_TOKEN");
  const payload = token.slice(0, dot);
  const sig = token.slice(dot + 1);
  const expected = createHmac("sha256", signingSecret()).update(payload).digest("base64url");
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !timingSafeEqual(a, b)) {
    throw new Error("INVALID_WORKBENCH_TOKEN");
  }
  const parsed = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as SignedWorkbenchState;
  if (parsed?.v !== 1 || !parsed.problemId) throw new Error("INVALID_WORKBENCH_TOKEN");
  return parsed;
}

/**
 * SSR-safe zero-answer initial ProblemEnvelope factory:
 * Lets Server Components (/try, /opening/practice) stream the first LF1 problem
 * on frame 0 with zero loading skeleton flash while keeping answer keys off the client.
 */
export function createInitialWorkbenchEnvelope(input: {
  ledgerOwner?: string;
  subject?: WorkbenchSubject;
  problemId?: string;
  excludeProblemIds?: readonly string[];
  verifiedByRules?: boolean;
  librarySpoilerRevealed?: boolean;
} = {}): ProblemEnvelope {
  const subject: WorkbenchSubject = input.subject ?? "math_lf1";
  const verifiedByRules = input.verifiedByRules ?? true;
  const problemId =
    subject === "cs408_tcp"
      ? input.problemId
        ? resolveCs408TcpById(input.problemId).problemId
        : pickNextCs408TcpVariant(input.excludeProblemIds ?? []).problemId
      : subject === "cs408_pages"
        ? input.problemId
          ? resolveCs408PagesById(input.problemId).problemId
          : pickNextCs408PagesVariant(input.excludeProblemIds ?? []).problemId
        : subject === "math_lf3"
          ? input.problemId
            ? resolveLF3ById(input.problemId).problemId
            : pickNextLF3Variant(input.excludeProblemIds ?? []).problemId
          : subject === "math_lf2"
            ? input.problemId
              ? resolveLF2ById(input.problemId).problemId
              : pickNextLF2Variant(input.excludeProblemIds ?? []).problemId
            : input.problemId
              ? resolveLF1ById(input.problemId).problemId
              : pickNextLF1Variant(input.excludeProblemIds ?? []).problemId;

  const spoilerExposed = Boolean(input.librarySpoilerRevealed);
  const state: SignedWorkbenchState = {
    v: 1,
    sessionId: randomBytes(8).toString("hex"),
    ledgerOwner: input.ledgerOwner,
    problemId,
    subject,
    verifiedByRules,
    attemptRevision: 0,
    lastDraftFingerprint: "",
    hasSubmitted: false,
    unlockedHint: 0,
    earliestNextUnlockAt: null,
    priorSubmissions: [],
    helpReleases: spoilerExposed
      ? [
          {
            id: "ssr-exposed-cap",
            learnerId: "workbench-learner",
            problemId,
            releasedAt: new Date(Date.now() - 1000).toISOString(),
            kind: "hint",
            level: "hinted",
          },
        ]
      : [],
    librarySpoilerRevealed: spoilerExposed,
    seenProblemIds: [...(input.excludeProblemIds ?? []).slice(-12), problemId],
  };

  return buildZeroAnswerEnvelope(subject, problemId, signWorkbenchState(state), verifiedByRules);
}
