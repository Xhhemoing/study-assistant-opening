import type { AssistanceLevel, ObservationOutcome } from "./assistance";

/**
 * Scaffold withdrawal minimum count of distinct, valid independent first attempts.
 * Withdrawal requires BOTH count >= PUSH_LIMIT (5) AND strict accuracy > 80% (e.g. 5/5 or 5/6; 4/5 = 80% stays active).
 */
export const PUSH_LIMIT = 5 as const;
export const SCAFFOLD_WITHDRAWAL_MIN_ACCURACY_EXCLUSIVE = 0.8 as const;

export type MasteryEvidenceTier = "E0" | "E1" | "E2" | "E3";
export type MasteryLedgerTrack = "process" | "independent_mastery";

export type DualMasteryReasonCode =
  | "missing_learner_or_concept"
  | "missing_problem_identity"
  | "missing_server_submission_timestamp"
  | "pre_submission_help_released"
  | "simultaneous_or_unordered_help_fail_closed"
  | "voluntary_verification_exit"
  | "declared_non_independent"
  | "retry_on_previously_submitted_item"
  | "prior_answer_revealed_on_item"
  | "outcome_not_correct"
  | "correctness_unverified"
  | "usable_independent_verified"
  | "durable_delayed_transfer_verified"
  | "delayed_transfer_same_session"
  | "delayed_transfer_insufficient_delay"
  | "delayed_transfer_item_already_seen";

export type ServerTimestampInput = string | number | Date;

export interface DualMasteryHelpRelease {
  readonly id: string;
  readonly learnerId: string;
  /** Server-committed release timestamp. Null/undefined means background pre-generated only (unreleased). */
  readonly releasedAt: ServerTimestampInput | null | undefined;
  readonly delivered?: boolean | null;
  /** Optional monotonic server revision/sequence tie-breaker when timestamps share the same millisecond. */
  readonly serverSequence?: number | null;
  readonly kind?: "instruction" | "hint" | "solution" | null;
  readonly level?: "hinted" | "revealed" | null;
  readonly supportDomain?: "language" | "math" | "unknown" | null;
  readonly origin?: "assistant" | "history_solution" | string | null;
  /** True when server released this exposure strictly after its bound attempt was already submitted. */
  readonly postSubmissionOnAttempt?: boolean | null;
  readonly sessionId?: string | null;
  readonly attemptId?: string | null;
  readonly problemId?: string | null;
  readonly conceptKey?: string | null;
  readonly windowId?: string | null;
}

export interface DelayedTransferVerificationContext {
  readonly originSessionId: string;
  readonly baselineMasteryAt: ServerTimestampInput;
  /** True only when the transfer item was unseen before this delayed verification attempt. */
  readonly unseenTransferItem: boolean;
  /** Minimum server elapsed milliseconds after baselineMasteryAt (defaults to 1ms; positive delay required). */
  readonly minDelayMs?: number;
}

export interface DualMasteryAttemptSubmission {
  readonly attemptId: string;
  readonly learnerId: string;
  readonly sessionId: string;
  readonly problemId: string | null;
  readonly conceptKey: string;
  readonly windowId?: string | null;
  /** Optional start of the active concept verification window (server timestamp). */
  readonly windowStartedAt?: ServerTimestampInput | null;
  /** Server-committed timestamp of the learner's submission. Client timestamps are never trusted. */
  readonly firstSubmittedAt: ServerTimestampInput | null | undefined;
  /** Optional monotonic server revision/sequence tie-breaker when timestamps share the same millisecond. */
  readonly serverSequence?: number | null;
  readonly outcome: ObservationOutcome;
  readonly verifiedCorrect: boolean;
  /** Client-reported assistance cannot launder server-recorded help into independent mastery. */
  readonly declaredAssistance?: AssistanceLevel;
  readonly assessmentDomain?: "language" | "math" | "unknown";
  readonly voluntaryVerificationExit?: boolean;
  readonly delayedTransfer?: DelayedTransferVerificationContext | null;
}

export interface DualMasteryEvaluation {
  readonly attemptId: string;
  readonly learnerId: string;
  readonly problemId: string | null;
  readonly conceptKey: string;
  readonly tier: MasteryEvidenceTier;
  readonly maxAllowedTier: MasteryEvidenceTier;
  readonly track: MasteryLedgerTrack;
  readonly countsTowardIndependentMastery: boolean;
  readonly cappedByPreSubmissionHelp: boolean;
  readonly postSubmissionHelpIgnored: boolean;
  readonly triggeringHelpIds: readonly string[];
  readonly reasons: readonly DualMasteryReasonCode[];
}

export interface ScaffoldWithdrawalEvaluation {
  readonly learnerId: string;
  readonly conceptKey: string;
  readonly pushLimit: typeof PUSH_LIMIT;
  readonly minAccuracyExclusive: typeof SCAFFOLD_WITHDRAWAL_MIN_ACCURACY_EXCLUSIVE;
  readonly independentFirstAttemptCount: number;
  readonly verifiedCorrectCount: number;
  readonly incorrectOrUnverifiedCount: number;
  readonly excludedAssistedOrDuplicateCount: number;
  readonly accuracy: number;
  readonly withdrawScaffold: boolean;
  readonly countedAttemptIds: readonly string[];
}

export interface DualMasteryLedgerSnapshot {
  readonly learnerId: string;
  readonly conceptKey: string;
  readonly processEntries: readonly DualMasteryEvaluation[];
  readonly independentMasteryEntries: readonly DualMasteryEvaluation[];
  readonly highestTier: MasteryEvidenceTier;
  readonly scaffoldWithdrawal: ScaffoldWithdrawalEvaluation;
}

function parseServerTimestampMs(value: ServerTimestampInput | null | undefined): number | null {
  if (value === null || value === undefined) return null;
  if (typeof value === "number") {
    return Number.isFinite(value) ? value : null;
  }
  if (value instanceof Date) {
    const ms = value.getTime();
    return Number.isFinite(ms) ? ms : null;
  }
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (!trimmed) return null;
    const ms = Date.parse(trimmed);
    return Number.isFinite(ms) ? ms : null;
  }
  return null;
}

function nonEmptyId(value: string | null | undefined): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function exposureAppliesToDomain(
  exposureDomain: DualMasteryHelpRelease["supportDomain"],
  assessmentDomain: DualMasteryAttemptSubmission["assessmentDomain"],
): boolean {
  if (exposureDomain === "language" && assessmentDomain !== "language") {
    return false;
  }
  return true;
}

function isReleasedItemHelp(
  help: DualMasteryHelpRelease,
  assessmentDomain: DualMasteryAttemptSubmission["assessmentDomain"],
): { released: true; releasedAtMs: number } | { released: false } {
  if (help.delivered === false) return { released: false };
  const kind = help.kind ?? "hint";
  if (kind === "instruction") return { released: false };
  if (!exposureAppliesToDomain(help.supportDomain, assessmentDomain)) return { released: false };
  const releasedAtMs = parseServerTimestampMs(help.releasedAt);
  if (releasedAtMs === null) return { released: false };
  return { released: true, releasedAtMs };
}

function isPostSubmissionBoundHelp(
  help: DualMasteryHelpRelease,
  releasedAtMs: number,
  priorSubmissions: ReadonlyArray<DualMasteryAttemptSubmission>,
): boolean {
  if (help.postSubmissionOnAttempt === true || help.origin === "history_solution") {
    return true;
  }
  const helpAttemptId = nonEmptyId(help.attemptId);
  const helpLearnerId = nonEmptyId(help.learnerId);
  if (!helpAttemptId || !helpLearnerId) return false;
  for (const sub of priorSubmissions) {
    if (nonEmptyId(sub.attemptId) !== helpAttemptId) continue;
    if (nonEmptyId(sub.learnerId) !== helpLearnerId) continue;
    const subMs = parseServerTimestampMs(sub.firstSubmittedAt);
    if (subMs === null) continue;
    if (
      compareHelpToSubmissionOrder(
        releasedAtMs,
        help.serverSequence,
        subMs,
        sub.serverSequence,
      ) === "after_submission"
    ) {
      return true;
    }
  }
  return false;
}

function helpMatchesVerificationWindow(
  submission: DualMasteryAttemptSubmission,
  help: DualMasteryHelpRelease,
  releasedAtMs: number,
  windowStartMs: number | null,
  baselineMasteryMs: number | null,
  postSubmissionBound: boolean,
): boolean {
  const learnerId = nonEmptyId(submission.learnerId);
  const helpLearnerId = nonEmptyId(help.learnerId);
  if (!learnerId || !helpLearnerId || learnerId !== helpLearnerId) return false;

  const subAttemptId = nonEmptyId(submission.attemptId);
  const helpAttemptId = nonEmptyId(help.attemptId);
  if (subAttemptId && helpAttemptId && subAttemptId === helpAttemptId) return true;

  const subProblemId = nonEmptyId(submission.problemId);
  const helpProblemId = nonEmptyId(help.problemId);
  if (subProblemId && helpProblemId && subProblemId === helpProblemId) return true;

  // Post-submission review/solution on an already-submitted attempt never leaks onto a different problem.
  if (postSubmissionBound) return false;

  const subWindowId = nonEmptyId(submission.windowId);
  const helpWindowId = nonEmptyId(help.windowId);
  if (subWindowId && helpWindowId && subWindowId === helpWindowId) return true;

  const subConcept = nonEmptyId(submission.conceptKey);
  const helpConcept = nonEmptyId(help.conceptKey);
  if (subConcept && helpConcept && subConcept === helpConcept) {
    if (windowStartMs !== null) {
      return releasedAtMs >= windowStartMs;
    }
    if (baselineMasteryMs !== null) {
      return releasedAtMs > baselineMasteryMs;
    }
    return true;
  }

  return false;
}

function compareHelpToSubmissionOrder(
  releasedAtMs: number,
  helpSeq: number | null | undefined,
  submittedAtMs: number,
  submitSeq: number | null | undefined,
): "before_submission" | "after_submission" | "ambiguous_fail_closed" {
  if (releasedAtMs < submittedAtMs) return "before_submission";
  if (releasedAtMs > submittedAtMs) return "after_submission";
  if (
    typeof helpSeq === "number" &&
    Number.isFinite(helpSeq) &&
    typeof submitSeq === "number" &&
    Number.isFinite(submitSeq) &&
    helpSeq !== submitSeq
  ) {
    return helpSeq < submitSeq ? "before_submission" : "after_submission";
  }
  return "ambiguous_fail_closed";
}

function compareSubmissionsChronologically(
  a: DualMasteryAttemptSubmission,
  b: DualMasteryAttemptSubmission,
): number {
  const aMs = parseServerTimestampMs(a.firstSubmittedAt);
  const bMs = parseServerTimestampMs(b.firstSubmittedAt);
  if (aMs === null && bMs === null) return 0;
  if (aMs === null) return 1;
  if (bMs === null) return -1;
  if (aMs !== bMs) return aMs - bMs;
  const aSeq = typeof a.serverSequence === "number" && Number.isFinite(a.serverSequence) ? a.serverSequence : Number.MAX_SAFE_INTEGER;
  const bSeq = typeof b.serverSequence === "number" && Number.isFinite(b.serverSequence) ? b.serverSequence : Number.MAX_SAFE_INTEGER;
  if (aSeq !== bSeq) return aSeq - bSeq;
  return a.attemptId.localeCompare(b.attemptId);
}

/**
 * Evaluate a single attempt against server-recorded help releases and prior submissions.
 *
 * Key invariants:
 * 1. Any pre-submission released hint/help in the same learner + problem/concept window strictly caps at E1 (process track).
 *    Tab switches, attempt recreation, and client-reported "independent" never launder assisted work into E2/E3.
 * 2. Viewing explanations AFTER the sealed first independent submission does NOT retroactively downgrade E2/E3.
 * 3. E2 requires zero assistance + verified correct first independent attempt; E3 additionally requires cross-session delayed unseen transfer.
 */
export function evaluateDualMasteryAttempt(
  submission: DualMasteryAttemptSubmission,
  helpReleases: ReadonlyArray<DualMasteryHelpRelease> = [],
  priorSubmissions: ReadonlyArray<DualMasteryAttemptSubmission> = [],
): DualMasteryEvaluation {
  const reasons: DualMasteryReasonCode[] = [];
  const triggeringHelpIds: string[] = [];

  const learnerId = nonEmptyId(submission.learnerId) ?? "";
  const conceptKey = nonEmptyId(submission.conceptKey) ?? "";
  const problemId = nonEmptyId(submission.problemId);
  const submittedAtMs = parseServerTimestampMs(submission.firstSubmittedAt);
  const windowStartMs = parseServerTimestampMs(submission.windowStartedAt);
  const baselineMasteryMs = submission.delayedTransfer
    ? parseServerTimestampMs(submission.delayedTransfer.baselineMasteryAt)
    : null;
  const subAttemptId = nonEmptyId(submission.attemptId);

  if (!learnerId || !conceptKey) {
    return Object.freeze({
      attemptId: submission.attemptId,
      learnerId,
      problemId,
      conceptKey,
      tier: "E0",
      maxAllowedTier: "E0",
      track: "process",
      countsTowardIndependentMastery: false,
      cappedByPreSubmissionHelp: false,
      postSubmissionHelpIgnored: false,
      triggeringHelpIds: Object.freeze([]),
      reasons: Object.freeze(["missing_learner_or_concept"] as const),
    });
  }

  if (submittedAtMs === null) {
    return Object.freeze({
      attemptId: submission.attemptId,
      learnerId,
      problemId,
      conceptKey,
      tier: "E0",
      maxAllowedTier: "E0",
      track: "process",
      countsTowardIndependentMastery: false,
      cappedByPreSubmissionHelp: false,
      postSubmissionHelpIgnored: false,
      triggeringHelpIds: Object.freeze([]),
      reasons: Object.freeze(["missing_server_submission_timestamp"] as const),
    });
  }

  let preSubmissionHelp = false;
  let postSubmissionHelpIgnored = false;
  let priorAnswerRevealedOnItem = false;

  for (const help of helpReleases) {
    const releasedCheck = isReleasedItemHelp(help, submission.assessmentDomain);
    if (!releasedCheck.released) continue;
    const postSubmissionBound = isPostSubmissionBoundHelp(
      help,
      releasedCheck.releasedAtMs,
      priorSubmissions,
    );
    if (
      !helpMatchesVerificationWindow(
        submission,
        help,
        releasedCheck.releasedAtMs,
        windowStartMs,
        baselineMasteryMs,
        postSubmissionBound,
      )
    ) {
      continue;
    }

    const helpAttemptId = nonEmptyId(help.attemptId);
    const order =
      subAttemptId &&
      helpAttemptId &&
      subAttemptId === helpAttemptId &&
      (help.postSubmissionOnAttempt === true || help.origin === "history_solution") &&
      releasedCheck.releasedAtMs >= submittedAtMs
        ? "after_submission"
        : compareHelpToSubmissionOrder(
            releasedCheck.releasedAtMs,
            help.serverSequence,
            submittedAtMs,
            submission.serverSequence,
          );

    if (order === "before_submission") {
      preSubmissionHelp = true;
      triggeringHelpIds.push(help.id);
      if (!reasons.includes("pre_submission_help_released")) {
        reasons.push("pre_submission_help_released");
      }
      if (
        problemId &&
        nonEmptyId(help.problemId) === problemId &&
        (help.level === "revealed" || help.kind === "solution")
      ) {
        priorAnswerRevealedOnItem = true;
      }
    } else if (order === "ambiguous_fail_closed") {
      preSubmissionHelp = true;
      triggeringHelpIds.push(help.id);
      if (!reasons.includes("simultaneous_or_unordered_help_fail_closed")) {
        reasons.push("simultaneous_or_unordered_help_fail_closed");
      }
    } else {
      postSubmissionHelpIgnored = true;
    }
  }

  if (priorAnswerRevealedOnItem && !reasons.includes("prior_answer_revealed_on_item")) {
    reasons.push("prior_answer_revealed_on_item");
  }

  let hasEarlierSameItemSubmission = false;
  const seenProblemIdsBefore = new Set<string>();
  for (const other of priorSubmissions) {
    if (other.attemptId === submission.attemptId) continue;
    if (nonEmptyId(other.learnerId) !== learnerId) continue;
    const otherSubmittedMs = parseServerTimestampMs(other.firstSubmittedAt);
    if (otherSubmittedMs === null) continue;
    const earlier =
      otherSubmittedMs < submittedAtMs ||
      (otherSubmittedMs === submittedAtMs &&
        compareSubmissionsChronologically(other, submission) < 0);
    if (!earlier) continue;
    const otherProblemId = nonEmptyId(other.problemId);
    if (otherProblemId) {
      seenProblemIdsBefore.add(otherProblemId);
      if (problemId && otherProblemId === problemId) {
        hasEarlierSameItemSubmission = true;
      }
    }
  }

  if (hasEarlierSameItemSubmission) {
    reasons.push("retry_on_previously_submitted_item");
  }
  if (submission.voluntaryVerificationExit) {
    reasons.push("voluntary_verification_exit");
  }
  const declared = submission.declaredAssistance ?? "independent";
  if (declared !== "independent") {
    reasons.push("declared_non_independent");
  }
  if (!problemId) {
    reasons.push("missing_problem_identity");
  }

  const cappedAtProcess =
    preSubmissionHelp ||
    hasEarlierSameItemSubmission ||
    Boolean(submission.voluntaryVerificationExit) ||
    declared !== "independent" ||
    !problemId;

  if (cappedAtProcess) {
    const maxAllowedTier: MasteryEvidenceTier = !problemId && !preSubmissionHelp && !submission.voluntaryVerificationExit && declared === "independent"
      ? "E0"
      : "E1";
    const isCorrectOrAssistedCompletion =
      submission.outcome === "correct" && submission.verifiedCorrect;
    const tier: MasteryEvidenceTier =
      maxAllowedTier === "E1" &&
      (isCorrectOrAssistedCompletion || preSubmissionHelp || Boolean(submission.voluntaryVerificationExit) || declared === "hinted" || declared === "revealed")
        ? submission.outcome === "incorrect"
          ? "E0"
          : "E1"
        : "E0";

    if (submission.outcome !== "correct") {
      reasons.push("outcome_not_correct");
    } else if (!submission.verifiedCorrect) {
      reasons.push("correctness_unverified");
    }

    return Object.freeze({
      attemptId: submission.attemptId,
      learnerId,
      problemId,
      conceptKey,
      tier,
      maxAllowedTier,
      track: "process",
      countsTowardIndependentMastery: false,
      cappedByPreSubmissionHelp: preSubmissionHelp || Boolean(submission.voluntaryVerificationExit),
      postSubmissionHelpIgnored,
      triggeringHelpIds: Object.freeze([...triggeringHelpIds]),
      reasons: Object.freeze([...reasons]),
    });
  }

  // Independent first submission on a concrete problemId with zero pre-submission help.
  if (submission.outcome !== "correct") {
    reasons.push("outcome_not_correct");
    return Object.freeze({
      attemptId: submission.attemptId,
      learnerId,
      problemId,
      conceptKey,
      tier: "E0",
      maxAllowedTier: "E3",
      track: "process",
      countsTowardIndependentMastery: false,
      cappedByPreSubmissionHelp: false,
      postSubmissionHelpIgnored,
      triggeringHelpIds: Object.freeze([]),
      reasons: Object.freeze([...reasons]),
    });
  }

  if (!submission.verifiedCorrect) {
    reasons.push("correctness_unverified");
    return Object.freeze({
      attemptId: submission.attemptId,
      learnerId,
      problemId,
      conceptKey,
      tier: "E0",
      maxAllowedTier: "E3",
      track: "process",
      countsTowardIndependentMastery: false,
      cappedByPreSubmissionHelp: false,
      postSubmissionHelpIgnored,
      triggeringHelpIds: Object.freeze([]),
      reasons: Object.freeze([...reasons]),
    });
  }

  // Qualified at least for E2 (usable independent mastery). Check E3 (durable delayed unseen transfer).
  const transfer = submission.delayedTransfer;
  if (transfer) {
    const originSessionId = nonEmptyId(transfer.originSessionId);
    const currentSessionId = nonEmptyId(submission.sessionId);
    const baselineMs = parseServerTimestampMs(transfer.baselineMasteryAt);
    const minDelayMs = Math.max(1, transfer.minDelayMs ?? 1);
    const alreadySeen = problemId ? seenProblemIdsBefore.has(problemId) : true;

    const crossSessionOk = Boolean(originSessionId && currentSessionId && originSessionId !== currentSessionId);
    const delayOk = baselineMs !== null && submittedAtMs - baselineMs >= minDelayMs;
    const unseenOk = transfer.unseenTransferItem === true && !alreadySeen;

    if (!crossSessionOk) reasons.push("delayed_transfer_same_session");
    if (!delayOk) reasons.push("delayed_transfer_insufficient_delay");
    if (!unseenOk) reasons.push("delayed_transfer_item_already_seen");

    if (crossSessionOk && delayOk && unseenOk) {
      reasons.push("durable_delayed_transfer_verified");
      return Object.freeze({
        attemptId: submission.attemptId,
        learnerId,
        problemId,
        conceptKey,
        tier: "E3",
        maxAllowedTier: "E3",
        track: "independent_mastery",
        countsTowardIndependentMastery: true,
        cappedByPreSubmissionHelp: false,
        postSubmissionHelpIgnored,
        triggeringHelpIds: Object.freeze([]),
        reasons: Object.freeze([...reasons]),
      });
    }
  }

  reasons.push("usable_independent_verified");
  return Object.freeze({
    attemptId: submission.attemptId,
    learnerId,
    problemId,
    conceptKey,
    tier: "E2",
    maxAllowedTier: "E3",
    track: "independent_mastery",
    countsTowardIndependentMastery: true,
    cappedByPreSubmissionHelp: false,
    postSubmissionHelpIgnored,
    triggeringHelpIds: Object.freeze([]),
    reasons: Object.freeze([...reasons]),
  });
}

/**
 * Evaluate Scaffold Withdrawal (`PUSH_LIMIT = 5`, strict `> 80%` accuracy).
 *
 * Rules:
 * - Only distinct problems' FIRST submissions for `(learnerId, conceptKey)` are considered.
 * - If a problem's first submission was assisted (or lacked a concrete problemId / server timestamp),
 *   that problem does NOT count as an independent first attempt (later retries on that problem are excluded too).
 * - Every valid unassisted first attempt (INCLUDING incorrect attempts!) counts in `independentFirstAttemptCount` (denominator).
 * - Only verified-correct (`outcome === "correct" && verifiedCorrect === true`) unassisted first attempts count in `verifiedCorrectCount` (numerator).
 * - Scaffold withdraws iff `independentFirstAttemptCount >= 5` AND `verifiedCorrectCount / independentFirstAttemptCount > 0.8`
 *   (computed via exact integer comparison `verifiedCorrectCount * 5 > independentFirstAttemptCount * 4` so `4/5 = 80%` -> false, `5/5` -> true, `5/6` -> true).
 */
export function evaluateScaffoldWithdrawal(input: {
  readonly learnerId: string;
  readonly conceptKey: string;
  readonly submissions: ReadonlyArray<DualMasteryAttemptSubmission>;
  readonly helpReleases?: ReadonlyArray<DualMasteryHelpRelease>;
}): ScaffoldWithdrawalEvaluation {
  const learnerId = nonEmptyId(input.learnerId) ?? "";
  const conceptKey = nonEmptyId(input.conceptKey) ?? "";
  const helpReleases = input.helpReleases ?? [];

  const matching = input.submissions
    .filter((sub) => nonEmptyId(sub.learnerId) === learnerId && nonEmptyId(sub.conceptKey) === conceptKey)
    .sort(compareSubmissionsChronologically);

  const unverifiableOrderProblemIds = new Set<string>();
  for (const sub of matching) {
    const pid = nonEmptyId(sub.problemId);
    if (pid && parseServerTimestampMs(sub.firstSubmittedAt) === null) {
      // Fail-closed: if any submission for this problem lacks a valid server timestamp,
      // chronological first-attempt order cannot be established and later retries must never count.
      unverifiableOrderProblemIds.add(pid);
    }
  }

  const firstByProblem = new Map<string, DualMasteryAttemptSubmission>();
  let excludedAssistedOrDuplicateCount = 0;

  for (const sub of matching) {
    const pid = nonEmptyId(sub.problemId);
    const submittedMs = parseServerTimestampMs(sub.firstSubmittedAt);
    if (!pid || submittedMs === null || unverifiableOrderProblemIds.has(pid)) {
      excludedAssistedOrDuplicateCount += 1;
      continue;
    }
    if (firstByProblem.has(pid)) {
      excludedAssistedOrDuplicateCount += 1;
      continue;
    }
    firstByProblem.set(pid, sub);
  }

  let independentFirstAttemptCount = 0;
  let verifiedCorrectCount = 0;
  let incorrectOrUnverifiedCount = 0;
  const countedAttemptIds: string[] = [];

  for (const firstSub of firstByProblem.values()) {
    const evalResult = evaluateDualMasteryAttempt(firstSub, helpReleases, matching);
    const isAssistedOrNonIndependent =
      evalResult.cappedByPreSubmissionHelp ||
      (firstSub.declaredAssistance ?? "independent") !== "independent" ||
      Boolean(firstSub.voluntaryVerificationExit);

    if (isAssistedOrNonIndependent) {
      excludedAssistedOrDuplicateCount += 1;
      continue;
    }

    independentFirstAttemptCount += 1;
    countedAttemptIds.push(firstSub.attemptId);

    if (firstSub.outcome === "correct" && firstSub.verifiedCorrect) {
      verifiedCorrectCount += 1;
    } else {
      incorrectOrUnverifiedCount += 1;
    }
  }

  const accuracy =
    independentFirstAttemptCount > 0 ? verifiedCorrectCount / independentFirstAttemptCount : 0;
  const withdrawScaffold =
    independentFirstAttemptCount >= PUSH_LIMIT &&
    verifiedCorrectCount * 5 > independentFirstAttemptCount * 4;

  return Object.freeze({
    learnerId,
    conceptKey,
    pushLimit: PUSH_LIMIT,
    minAccuracyExclusive: SCAFFOLD_WITHDRAWAL_MIN_ACCURACY_EXCLUSIVE,
    independentFirstAttemptCount,
    verifiedCorrectCount,
    incorrectOrUnverifiedCount,
    excludedAssistedOrDuplicateCount,
    accuracy,
    withdrawScaffold,
    countedAttemptIds: Object.freeze(countedAttemptIds),
  });
}

const TIER_RANK: Readonly<Record<MasteryEvidenceTier, number>> = {
  E0: 0,
  E1: 1,
  E2: 2,
  E3: 3,
};

export function buildDualMasteryLedger(input: {
  readonly learnerId: string;
  readonly conceptKey: string;
  readonly submissions: ReadonlyArray<DualMasteryAttemptSubmission>;
  readonly helpReleases?: ReadonlyArray<DualMasteryHelpRelease>;
}): DualMasteryLedgerSnapshot {
  const learnerId = nonEmptyId(input.learnerId) ?? "";
  const conceptKey = nonEmptyId(input.conceptKey) ?? "";
  const helpReleases = input.helpReleases ?? [];
  const ordered = input.submissions
    .filter((sub) => nonEmptyId(sub.learnerId) === learnerId && nonEmptyId(sub.conceptKey) === conceptKey)
    .sort(compareSubmissionsChronologically);

  const evaluations = ordered.map((sub) => evaluateDualMasteryAttempt(sub, helpReleases, ordered));
  const processEntries = evaluations.filter((entry) => entry.track === "process");
  const independentMasteryEntries = evaluations.filter((entry) => entry.track === "independent_mastery");

  let highestTier: MasteryEvidenceTier = "E0";
  for (const entry of evaluations) {
    if (TIER_RANK[entry.tier] > TIER_RANK[highestTier]) {
      highestTier = entry.tier;
    }
  }

  const scaffoldWithdrawal = evaluateScaffoldWithdrawal({
    learnerId,
    conceptKey,
    submissions: ordered,
    helpReleases,
  });

  return Object.freeze({
    learnerId,
    conceptKey,
    processEntries: Object.freeze(processEntries),
    independentMasteryEntries: Object.freeze(independentMasteryEntries),
    highestTier,
    scaffoldWithdrawal,
  });
}

export interface RuntimeScaffoldObservation {
  readonly id: string;
  readonly problemId: string | null;
  readonly attemptedAt: string;
  /** Explicit server submission timestamp (ISO). Null/undefined fail-closes scaffold withdrawal. */
  readonly submittedAt?: string | null;
  readonly assistance: AssistanceLevel;
  readonly verifiedCorrect: "yes" | "no" | "unknown";
  readonly independentAttempt: "yes" | "no" | "unknown";
  readonly usableForCurrentVersion?: "yes" | "no" | "unknown";
}

export interface RuntimeScaffoldPolicy {
  readonly mode: "standard" | "push_limit";
  readonly pushLimit: typeof PUSH_LIMIT;
  readonly independentFirstAttemptCount: number;
  readonly verifiedCorrectCount: number;
  readonly accuracy: number;
  readonly reinstatedByRecentErrors: boolean;
}

/**
 * Resolve runtime PUSH_LIMIT (>80% expertise-reversal) scaffold policy from
 * version-qualified effective observation heads.
 *
 * - Delegates strict distinct-problem first-attempt counting and `>80%` threshold to `evaluateScaffoldWithdrawal`.
 * - Only `usableForCurrentVersion === "yes"` observations participate; non-independent or unconfirmed-independence
 *   attempts are treated as assisted so they never inflate independent counts.
 * - If the learner triggers two consecutive verified errors (`verifiedCorrect === "no"`) on the latest verified
 *   observations while otherwise meeting PUSH_LIMIT, scaffolds temporarily reinstate to `standard`.
 */
export function resolveRuntimeScaffoldPolicy(input: {
  readonly conceptKey: string;
  readonly observations: ReadonlyArray<RuntimeScaffoldObservation>;
  readonly learnerId?: string;
  readonly decisionReasonCode?: string;
}): RuntimeScaffoldPolicy {
  const learnerId = nonEmptyId(input.learnerId) ?? "runtime-learner";
  const conceptKey = nonEmptyId(input.conceptKey) ?? "skill";
  const usable = input.observations.filter((row) => row.usableForCurrentVersion === "yes");

  const submissions: DualMasteryAttemptSubmission[] = usable.map((row) => {
    const isIndependent = row.independentAttempt === "yes" && row.assistance === "independent";
    return {
      attemptId: row.id,
      learnerId,
      sessionId: row.id,
      problemId: row.problemId,
      conceptKey,
      // Strict fail-closed: only an explicit server submission timestamp may qualify PUSH_LIMIT;
      // never fall back to occurredAt / attemptedAt.
      firstSubmittedAt: row.submittedAt ?? null,
      outcome:
        row.verifiedCorrect === "yes"
          ? "correct"
          : row.verifiedCorrect === "no"
            ? "incorrect"
            : "unverified",
      verifiedCorrect: row.verifiedCorrect === "yes",
      declaredAssistance: isIndependent
        ? "independent"
        : row.assistance === "revealed"
          ? "revealed"
          : "hinted",
    };
  });

  const evaluation = evaluateScaffoldWithdrawal({
    learnerId,
    conceptKey,
    submissions,
  });

  const latestVerified = [...usable]
    .filter((row) => row.verifiedCorrect === "yes" || row.verifiedCorrect === "no")
    .sort((a, b) => {
      const aMs = parseServerTimestampMs(a.submittedAt) ?? parseServerTimestampMs(a.attemptedAt) ?? 0;
      const bMs = parseServerTimestampMs(b.submittedAt) ?? parseServerTimestampMs(b.attemptedAt) ?? 0;
      return bMs - aMs || b.id.localeCompare(a.id);
    });

  const consecutiveRecentErrors =
    latestVerified.length >= 2 &&
    latestVerified[0]!.verifiedCorrect === "no" &&
    latestVerified[1]!.verifiedCorrect === "no";

  const reinstatedByRecentErrors = evaluation.withdrawScaffold && consecutiveRecentErrors;
  const withdrawalAllowedByDecision =
    input.decisionReasonCode === undefined ||
    input.decisionReasonCode === "independent" ||
    input.decisionReasonCode === "observed_independent";
  const mode: RuntimeScaffoldPolicy["mode"] =
    withdrawalAllowedByDecision && evaluation.withdrawScaffold && !reinstatedByRecentErrors
      ? "push_limit"
      : "standard";

  return Object.freeze({
    mode,
    pushLimit: evaluation.pushLimit,
    independentFirstAttemptCount: evaluation.independentFirstAttemptCount,
    verifiedCorrectCount: evaluation.verifiedCorrectCount,
    accuracy: evaluation.accuracy,
    reinstatedByRecentErrors,
  });
}

export function toTeachingScaffoldPolicy(policy: RuntimeScaffoldPolicy):
  | {
      mode: "standard" | "push_limit";
      pushLimit: typeof PUSH_LIMIT;
      independentFirstAttemptCount: number;
      verifiedCorrectCount: number;
      reinstatedByRecentErrors?: boolean;
    }
  | undefined {
  if (policy.mode !== "push_limit" && !policy.reinstatedByRecentErrors) return undefined;
  return {
    mode: policy.mode,
    pushLimit: policy.pushLimit,
    independentFirstAttemptCount: policy.independentFirstAttemptCount,
    verifiedCorrectCount: policy.verifiedCorrectCount,
    ...(policy.reinstatedByRecentErrors ? { reinstatedByRecentErrors: true } : {}),
  };
}
