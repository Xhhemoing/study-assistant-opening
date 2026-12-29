"use client";

import { useCallback, useRef, useState } from "react";
import { workbenchHeaders } from "../workbench-identity";
import {
  currentRetestHooks,
  enqueueRetestHookFromLookup,
  enqueueReviewFromWorkbench,
  hasActiveAssistLock,
  markReviewedDraft,
  recordActiveAssistLock,
  recordMasteryResult,
  type PersistedDraftSnapshot,
  type PersistedRetestHook,
  type WorkbenchLoopState,
} from "../workbench-local-store";
import type {
  CompanionReplyResponse,
  Cs408PageOutcome,
  Cs408TcpClaim,
  FormulaPeekCard,
  FormulaPeekResponse,
  HintPublicState,
  LF1Finding,
  ProblemEnvelope,
  VerifyWorkbenchResponse,
  WorkbenchAssistKind,
  WorkbenchDraftMode,
  WorkbenchSubject,
} from "../workbench-contract";

export const FETCH_TIMEOUT_MS = 10_000;

export async function fetchJsonWithTimeout<T>(
  url: string,
  init: RequestInit,
  timeoutMs = FETCH_TIMEOUT_MS,
): Promise<{ ok: true; data: T } | { ok: false; status: number; offline: boolean }> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { ...init, headers: workbenchHeaders(init.headers), signal: controller.signal });
    if (!res.ok) return { ok: false, status: res.status, offline: false };
    const data = (await res.json()) as T;
    return { ok: true, data };
  } catch (err) {
    const offline = (typeof navigator !== "undefined" && navigator.onLine === false) || err instanceof TypeError;
    return { ok: false, status: 0, offline };
  } finally {
    window.clearTimeout(timer);
  }
}

export type LoadProblemOptions = {
  quickCheck?: boolean;
  subject?: WorkbenchSubject;
  problemId?: string;
  capturedText?: string;
  extraExcludeIds?: readonly string[];
  // Carry the booking through a retry. Only a successful, still-current load may change it.
  replaceRetest?: PersistedRetestHook;
  restoreSnapshot?: PersistedDraftSnapshot | null;
  preserveDraft?: boolean;
  preservePracticeCap?: boolean;
  activateClosedBook?: boolean;
  syncFocal?: boolean;
};

export type UseWorkbenchAttemptInput = {
  initialProblem?: ProblemEnvelope;
  fastForward48h?: boolean;
  loopStateRef: React.MutableRefObject<WorkbenchLoopState>;
  learnerKeyRef: React.MutableRefObject<string | null>;
  commitLoopUpdate: (updater: (prev: WorkbenchLoopState) => WorkbenchLoopState) => void;
  onHydrateDraft: (env: ProblemEnvelope, snap?: PersistedDraftSnapshot | null) => void;
  onSyncFocalIfRequested: (subject: WorkbenchSubject) => void;
  onClearDraftDirty: () => void;
  showToast: (msg: string) => void;
};

/**
 * V20 Serialized Closed-Book Attempt, Token Reconciliation & Atomic Server-First Peek Hook:
 * - Single synchronous `attemptBusyRef` serializes verify / hint / peek so competing token revisions never race.
 * - Companion NEVER mutates `sessionToken` (prevents delayed companion replies from erasing assisted state).
 * - Problem switch (`loadProblem`) immediately clears busy flags and reserves all cooling +48h retest hooks
 *   out of normal rotation, while remembering failed load options so Retry always replays the exact target load.
 */
export function useWorkbenchAttempt({
  initialProblem,
  fastForward48h = false,
  loopStateRef,
  learnerKeyRef,
  commitLoopUpdate,
  onHydrateDraft,
  onSyncFocalIfRequested,
  onClearDraftDirty,
  showToast,
}: UseWorkbenchAttemptInput) {
  const [problem, setProblem] = useState<ProblemEnvelope | null>(initialProblem ?? null);
  const [loadingProblem, setLoadingProblem] = useState(!initialProblem);
  const [quickCheck, setQuickCheck] = useState(false);
  const [isOffline, setIsOffline] = useState(false);
  const [systemError, setSystemError] = useState<string | null>(null);
  const [lastFailedAction, setLastFailedAction] = useState<"load" | "verify" | null>(null);
  const [verifiedByRules, setVerifiedByRules] = useState(initialProblem?.verifiedByRules ?? true);
  const [submitting, setSubmitting] = useState(false);
  const [finding, setFinding] = useState<LF1Finding | null>(null);
  const [canEarnSolid, setCanEarnSolid] = useState(initialProblem?.verifiedByRules ?? true);
  const [assistKind, setAssistKind] = useState<WorkbenchAssistKind>("none");
  const [hintState, setHintState] = useState<HintPublicState>({
    unlockedLevel: 0,
    earliestNextUnlockAt: null,
    dwellMs: 0,
    hints: [],
  });
  const [hintBusy, setHintBusy] = useState(false);
  const [hintBlockedReason, setHintBlockedReason] = useState<string | null>(null);
  const [cornerPeeling, setCornerPeeling] = useState(false);
  const [peekCard, setPeekCard] = useState<FormulaPeekCard | null>(null);
  const [pendingFollowUpProblemId, setPendingFollowUpProblemId] = useState<string | null>(null);
  const [companionFeedback, setCompanionFeedback] = useState<string | null>(null);
  const [lastErrorSignature, setLastErrorSignature] = useState<string | undefined>(undefined);

  const seenBySubjectRef = useRef<Partial<Record<WorkbenchSubject, string[]>>>(
    initialProblem ? { [initialProblem.subject]: [initialProblem.problemId] } : {},
  );
  const problemEpochRef = useRef(0);
  const attemptOpIdRef = useRef(0);
  const loadingProblemRef = useRef(!initialProblem);
  const attemptBusyRef = useRef(false);
  const peelBusyRef = useRef(false);
  const lastFailedLoadOptsRef = useRef<LoadProblemOptions | null>(null);

  const commitTokenSafely = useCallback((expectedProblemId: string, nextToken: string) => {
    setProblem(prev => (prev && prev.problemId === expectedProblemId ? { ...prev, sessionToken: nextToken } : prev));
  }, []);

  const loadProblem = useCallback(
    async (opts: LoadProblemOptions = {}): Promise<ProblemEnvelope | null> => {
      const nextEpoch = ++problemEpochRef.current;
      attemptOpIdRef.current += 1;
      // Clear any superseded verify/hint/peek locks immediately so switching problems never strands disabled controls.
      loadingProblemRef.current = true;
      attemptBusyRef.current = false;
      peelBusyRef.current = false;
      setSubmitting(false);
      setHintBusy(false);
      setSystemError(null);
      setLoadingProblem(true);

      const activeLock = opts.problemId ? hasActiveAssistLock(loopStateRef.current, opts.problemId) : null;
      const reviewed = opts.restoreSnapshot?.problemId === opts.problemId && opts.restoreSnapshot?.practiceOnly;
      const shouldCapPractice = Boolean(opts.preservePracticeCap || activeLock || reviewed);

      const targetSubj = opts.subject ?? "math_lf1";
      const poolSize = targetSubj === "cs408_pages" || targetSubj === "cs408_tcp" ? 12 : 36;
      const reservedCoolingIds = (loopStateRef.current.retestHooks ?? [])
        .filter(h => !h.completedAt)
        .map(h => h.followUpProblemId);
      const subjSeen = seenBySubjectRef.current[targetSubj] ?? [];
      // Visit EVERY eligible non-reserved variant in the subject pool before wrapping around!
      const maxSeenCap = Math.max(1, poolSize - reservedCoolingIds.length - 1);
      const activeSeen = subjSeen.length >= maxSeenCap ? subjSeen.slice(-1) : subjSeen;
      if (subjSeen.length >= maxSeenCap) {
        seenBySubjectRef.current[targetSubj] = activeSeen;
      }
      const excludeProblemIds =
        opts.problemId || opts.capturedText
          ? undefined
          : [...new Set([...reservedCoolingIds, ...(opts.extraExcludeIds ?? []), ...activeSeen])].slice(0, 64);

      const res = await fetchJsonWithTimeout<ProblemEnvelope>("/api/opening/practice/workbench/problem", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          learnerKey: learnerKeyRef.current ?? undefined,
          subject: opts.subject ?? "math_lf1",
          problemId: opts.problemId,
          capturedText: opts.capturedText,
          excludeProblemIds,
          verifiedByRules: true,
          preservePracticeCap: shouldCapPractice,
          activateClosedBook: opts.activateClosedBook,
        }),
      });

      if (nextEpoch !== problemEpochRef.current) return null;
      loadingProblemRef.current = false;
      setLoadingProblem(false);

      if (!res.ok) {
        lastFailedLoadOptsRef.current = opts;
        setIsOffline(res.offline);
        setLastFailedAction("load");
        setSystemError(res.status === 404 ? "这道题已失效，请返回选择其他练习。原草稿已保留。"
          : "暂时没连上题库服务，已有草稿保留在本机，请点重试。");
        return null;
      }

      lastFailedLoadOptsRef.current = null;
      const env = res.data;
      const prevSubjSeen = seenBySubjectRef.current[env.subject] ?? [];
      seenBySubjectRef.current[env.subject] = [...new Set([...prevSubjSeen, env.problemId])].slice(-48);
      setProblem(env);
      if (opts.syncFocal) onSyncFocalIfRequested(env.subject);
      setIsOffline(false);
      setLastFailedAction(null);

      if (opts.preserveDraft) {
        if (shouldCapPractice) setCanEarnSolid(false);
        return env;
      }

      const envLock = hasActiveAssistLock(loopStateRef.current, env.problemId);
      setQuickCheck(Boolean(opts.quickCheck && env.mathPrompt && env.verifiedByRules && !envLock && !shouldCapPractice));
      setVerifiedByRules(env.verifiedByRules);
      setFinding(null);
      setLastErrorSignature(undefined);
      setCanEarnSolid(env.verifiedByRules && !shouldCapPractice && !envLock);
      setAssistKind(envLock?.assistKind ?? "none");
      setHintState({ unlockedLevel: 0, earliestNextUnlockAt: null, dwellMs: 0, hints: [] });
      setHintBlockedReason(null);
      setCornerPeeling(false);
      setPeekCard(null);
      setPendingFollowUpProblemId(null);
      setCompanionFeedback(null);
      onHydrateDraft(env, opts.restoreSnapshot);
      const booking = opts.replaceRetest;
      if (booking) {
        if (envLock || !env.verifiedByRules || env.subject !== booking.subject ||
            opts.extraExcludeIds?.includes(env.problemId) || excludeProblemIds?.includes(env.problemId)) {
          showToast("暂时没有合适的新题。这次作答不会结清原预约。");
        } else {
          commitLoopUpdate(prev => ({
            ...prev,
            retestHooks: currentRetestHooks(prev).map(h =>
              h.id === booking.id && h.createdAt === booking.createdAt && !h.completedAt &&
              h.followUpProblemId === booking.followUpProblemId ? { ...h, followUpProblemId: env.problemId } : h),
          }));
          showToast("原定的题已看过提示或批改，换一道同考点的题复测。");
        }
      }
      return env;
    },
    [loopStateRef, learnerKeyRef, onHydrateDraft, onSyncFocalIfRequested, commitLoopUpdate, showToast],
  );

  /** Persists a 24h anti-laundering ○ lock AND re-issues a server-capped sessionToken immediately (seals same-session & F5 laundering!). */
  const lockSampleDemo = useCallback(
    (targetProblemId?: string) => {
      const pid = targetProblemId ?? problem?.problemId;
      if (!pid) return;
      setCanEarnSolid(false);
      setAssistKind(prev => (prev === "none" ? "hint" : prev));
      commitLoopUpdate(prev => recordActiveAssistLock(prev, pid, "hint"));
      if (problem && problem.problemId === pid) {
        void loadProblem({
          subject: problem.subject,
          problemId: pid,
          preserveDraft: true,
          preservePracticeCap: true,
          syncFocal: false,
        });
      }
    },
    [problem, commitLoopUpdate, loadProblem],
  );

  const retryLastLoad = useCallback(() => {
    const failed = lastFailedLoadOptsRef.current;
    if (failed) return loadProblem(failed);
    return loadProblem({
      subject: problem?.subject ?? "math_lf1",
      problemId: problem?.problemId,
      preserveDraft: Boolean(problem),
      preservePracticeCap: !canEarnSolid,
    });
  }, [loadProblem, problem, canEarnSolid]);

  const runServerVerify = useCallback(
    async (args: {
      draftMode: WorkbenchDraftMode;
      ipadInkMode: boolean;
      ocrSign: "-" | "+";
      customPhotoHash?: string;
      firstRead?: { originalToken: string; token: string };
      steps: readonly string[];
      limitValue: string;
      cs408Claims: readonly Cs408PageOutcome[];
      cs408TcpClaims: readonly Cs408TcpClaim[];
      isOcrMetadataEdit?: boolean;
      signOverride?: "-" | "+";
    }) => {
      if (!problem || loadingProblemRef.current || attemptBusyRef.current) return;
      attemptBusyRef.current = true;
      setSubmitting(true);
      setSystemError(null);
      const reqEpoch = problemEpochRef.current;
      const opId = ++attemptOpIdRef.current;
      const targetProblemId = problem.problemId;
      const targetSubject = problem.subject;
      const submittedAt = Date.now();
      const submissionId = `sub_${submittedAt.toString(36)}`;

      const draft = loopStateRef.current.draftSnapshot;
      try {
        const res = await fetchJsonWithTimeout<VerifyWorkbenchResponse>("/api/opening/practice/workbench/verify", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            sessionToken: args.firstRead?.originalToken === problem.sessionToken ? args.firstRead.token : problem.sessionToken,
            submissionId,
            learnerKey: learnerKeyRef.current ?? undefined,
            preservePracticeCap: draft?.problemId === targetProblemId ? draft.practiceOnly : undefined,
            draftMode: args.ipadInkMode ? "ipad_ink" : args.draftMode,
            verifiedByRules,
            isOcrMetadataEdit: args.isOcrMetadataEdit ?? false,
            ocrSign: args.signOverride ?? args.ocrSign,
            customPhotoHash: args.customPhotoHash,
            steps: args.steps,
            limitValue: args.limitValue,
            cs408Claims: targetSubject === "cs408_pages" ? args.cs408Claims : undefined,
            cs408TcpClaims: targetSubject === "cs408_tcp" ? args.cs408TcpClaims : undefined,
          }),
        });

        if (opId !== attemptOpIdRef.current || reqEpoch !== problemEpochRef.current) return;

        if (!res.ok) {
          setIsOffline(res.offline);
          setLastFailedAction("verify");
          setSystemError("核对服务暂时繁忙，草稿保留在本机，请点重试。");
          return;
        }

        const data = res.data;
        setIsOffline(false);
        setLastFailedAction(null);
        commitTokenSafely(targetProblemId, data.sessionToken);
        setHintState(data.hintState);
        setCanEarnSolid(data.canEarnSolidMastery);
        setFinding(data.finding);

        const { finding, retest } = data;
        if (finding.kind === "valid" || finding.kind === "first-error") {
          if (finding.kind === "valid") onClearDraftDirty();
          else setLastErrorSignature(finding.errorSignature);
          const attemptedAt = data.submittedAtMs ?? submittedAt;
          commitLoopUpdate(prev => {
            let next: WorkbenchLoopState = { ...prev, retestHooks: currentRetestHooks(prev) };
            if (finding.kind === "valid") {
              next = recordMasteryResult(
                next, targetProblemId, targetSubject, finding.mark, assistKind,
                attemptedAt, fastForward48h, submissionId,
              );
              if (finding.devDetail.includes("sampleDemo=true")) {
                next = recordActiveAssistLock(next, targetProblemId, "hint");
              }
            }
            if (retest) {
              next = enqueueRetestHookFromLookup(next, {
                ...retest,
                originalProblemId: targetProblemId,
                subject: targetSubject,
                nowMs: attemptedAt,
                assistKind,
                errorSignature: finding.kind === "first-error" ? finding.errorSignature : lastErrorSignature,
              });
            }
            const helped = finding.kind === "first-error" || finding.mark === "○";
            if (helped) {
              next = enqueueReviewFromWorkbench(next, {
                problemId: targetProblemId,
                subject: targetSubject,
                approachPoint: problem.mathPrompt?.approachPoint,
                numeratorPretty: problem.mathPrompt?.numeratorPretty,
                denominatorPretty: problem.mathPrompt?.denominatorPretty,
              });
            }
            next = markReviewedDraft(next, targetProblemId, helped ? attemptedAt : undefined);
            return finding.kind === "valid" ? { ...next, draftSnapshot: null } : next;
          });
        }
      } finally {
        if (opId === attemptOpIdRef.current && reqEpoch === problemEpochRef.current) {
          attemptBusyRef.current = false;
          setSubmitting(false);
        }
      }
    },
    [
      problem,
      learnerKeyRef,
      loopStateRef,
      verifiedByRules,
      assistKind,
      lastErrorSignature,
      fastForward48h,
      commitTokenSafely,
      onClearDraftDirty,
      commitLoopUpdate,
    ],
  );

  const handleRequestHint = useCallback(
    async (voluntaryNoIdea = false, confirmedFull = false) => {
      if (!problem || loadingProblemRef.current || attemptBusyRef.current) return;
      attemptBusyRef.current = true;
      setHintBusy(true);
      setHintBlockedReason(null);
      const reqEpoch = problemEpochRef.current;
      const opId = ++attemptOpIdRef.current;
      const targetProblemId = problem.problemId;

      try {
        const res = await fetchJsonWithTimeout<{
          hintState: HintPublicState;
          canEarnSolidMastery: boolean;
          blockedReason?: string;
          sessionToken: string;
        }>("/api/opening/practice/workbench/hint", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            sessionToken: problem.sessionToken,
            learnerKey: learnerKeyRef.current ?? undefined,
            voluntaryNoIdea,
            confirmFullSolution: confirmedFull,
          }),
        });

        if (opId !== attemptOpIdRef.current || reqEpoch !== problemEpochRef.current) return;

        if (!res.ok) {
          setHintBlockedReason("暂时没取到提示，草稿已保留。");
          return;
        }

        const data = res.data;
        commitTokenSafely(targetProblemId, data.sessionToken);
        setHintState(data.hintState);
        setCanEarnSolid(data.canEarnSolidMastery);
        if (data.hintState.unlockedLevel > 0) {
          setAssistKind("hint");
          commitLoopUpdate(prev => recordActiveAssistLock(prev, targetProblemId, "hint"));
        }
        if (data.blockedReason) setHintBlockedReason(data.blockedReason);
      } finally {
        if (opId === attemptOpIdRef.current && reqEpoch === problemEpochRef.current) {
          attemptBusyRef.current = false;
          setHintBusy(false);
        }
      }
    },
    [problem, learnerKeyRef, commitTokenSafely, commitLoopUpdate],
  );

  const handleConfirmPeel = useCallback(async () => {
    if (!problem || loadingProblemRef.current || attemptBusyRef.current || peelBusyRef.current) return;
    attemptBusyRef.current = true;
    peelBusyRef.current = true;
    const reqEpoch = problemEpochRef.current;
    const opId = ++attemptOpIdRef.current;
    const targetProblemId = problem.problemId;
    const targetSubject = problem.subject;

    try {
      const res = await fetchJsonWithTimeout<FormulaPeekResponse>("/api/opening/practice/workbench/hint", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "formula_peek",
          sessionToken: problem.sessionToken,
          learnerKey: learnerKeyRef.current ?? undefined,
        }),
      });

      if (opId !== attemptOpIdRef.current || reqEpoch !== problemEpochRef.current) return;

      if (!res.ok) {
        if (res.offline) setIsOffline(true);
        showToast("未连上服务，未掀开且保留 ● 机会");
        return;
      }

      const data = res.data;
      commitTokenSafely(targetProblemId, data.sessionToken);
      setCanEarnSolid(data.canEarnSolidMastery);
      setAssistKind(data.assistKind);
      setPeekCard(data.card);
      setPendingFollowUpProblemId(data.followUpProblemId);
      setCornerPeeling(true);

      // ATOMIC ON HTTP 200: persist +48h retest hook & 24h anti-laundering lock immediately (zero Escape loophole!)
      commitLoopUpdate(prev => {
        let next = recordActiveAssistLock(prev, targetProblemId, data.assistKind === "hint" ? "hint" : "formula_lookup");
        next = enqueueRetestHookFromLookup(next, {
          originalProblemId: targetProblemId,
          followUpProblemId: data.followUpProblemId,
          subject: targetSubject,
          nodeId: data.card.nodeId,
          conceptTitle: data.card.title,
          dueAtMs: data.dueAtMs,
          assistKind: data.assistKind,
          errorSignature: lastErrorSignature,
        });
        return next;
      });
    } finally {
      if (opId === attemptOpIdRef.current && reqEpoch === problemEpochRef.current) {
        attemptBusyRef.current = false;
        peelBusyRef.current = false;
      }
    }
  }, [problem, learnerKeyRef, showToast, commitTokenSafely, commitLoopUpdate, lastErrorSignature]);

  const handleClosePeel = useCallback(() => {
    setCornerPeeling(false);
    if (pendingFollowUpProblemId) {
      showToast("已合页续写，48h 冷却后将推送 90 秒换数同款题追 ●");
    }
  }, [pendingFollowUpProblemId, showToast]);

  const askClosedBookCompanion = useCallback(
    async (question: string, claimedExpression?: string): Promise<{ subtitle: string } | null> => {
      if (!problem) return null;
      const reqEpoch = problemEpochRef.current;
      const res = await fetchJsonWithTimeout<CompanionReplyResponse>("/api/opening/practice/workbench/companion", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sessionToken: problem.sessionToken,
          question,
          ...(claimedExpression ? { claimedExpression } : {}),
        }),
      });
      if (reqEpoch !== problemEpochRef.current) return null;
      if (!res.ok) return { subtitle: "伴学服务暂未连通，草稿已保留。" };
      // Read-only companion NEVER overwrites sessionToken so concurrent peek/hint/verify assistance can never be erased!
      setCompanionFeedback(res.data.text);
      return {
        subtitle: res.data.blockedSpoiler
          ? "闭卷保护：已拦答案泄露，只给前提与反例方向。"
          : "已按规则复核你的提问。",
      };
    },
    [problem],
  );

  return {
    problem,
    quickCheck,
    loadingProblem,
    isOffline,
    systemError,
    lastFailedAction,
    verifiedByRules,
    submitting,
    finding,
    setFinding,
    canEarnSolid,
    assistKind,
    hintState,
    hintBusy,
    hintBlockedReason,
    cornerPeeling,
    setCornerPeeling,
    peekCard,
    pendingFollowUpProblemId,
    companionFeedback,
    lastErrorSignature,
    loadProblem,
    retryLastLoad,
    lockSampleDemo,
    runServerVerify,
    handleRequestHint,
    handleConfirmPeel,
    handleClosePeel,
    askClosedBookCompanion,
  };
}
