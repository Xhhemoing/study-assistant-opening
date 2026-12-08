"use client";

import { TransitionLink } from "../../v3/motion/view-transition";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  KeyRound,
  Loader2,
  Lock,
  Send,
  ShieldAlert,
  Sparkles,
  Unlock,
} from "lucide-react";
import type { AiGradingStatus } from "@aistudy/contracts";
import { EscapePriority, useEscapeLayer, useImeSafeComposition } from "../../v3/input/keyboard-system";
import {
  createClientKey,
  createStudyAttempt,
  createStudySession,
  fetchObservationVerdict,
  pollGradingStatus,
  readReleasedHints,
  requestTeachingHint,
  submitStudyAttempt,
  triggerGrading,
  type FetchLike,
  type SubmitStudyAttemptResult,
} from "../client";
import type {
  ContinuumActivitySummary,
  ContinuumNodeSummary,
  ZipperHintStage,
  ZipperReleasedHint,
} from "../types";

export type ResistanceZipperCardProps = {
  courseId: string;
  node: ContinuumNodeSummary;
  activities: ContinuumActivitySummary[];
  initialAttemptId?: string | null;
  fetcher?: FetchLike;
  onAskCompanion?: (
    prompt: string,
    context?: {
      activityId?: string | null;
      attemptId?: string | null;
      ensureAttempt?: () => Promise<string | null>;
    },
  ) => void;
};

const LATCH_THRESHOLD = 55;

const STAGE_META: Record<
  ZipperHintStage,
  { sliderValue: number; label: string; shortLabel: string; ledgerImpact: string }
> = {
  1: { sliderValue: 25, label: "L1 方向定位", shortLabel: "方向", ledgerImpact: "方向提示 · E1" },
  2: { sliderValue: 60, label: "L2 核心方法", shortLabel: "方法", ledgerImpact: "核心方法 · E1" },
  3: { sliderValue: 82, label: "L3 局部示范", shortLabel: "示范", ledgerImpact: "局部示范 · E1" },
  4: { sliderValue: 100, label: "L4 密封解答", shortLabel: "解答", ledgerImpact: "完整解答 · 严格 E1" },
};

function stageForSlider(value: number): ZipperHintStage | 0 {
  if (value >= 96) return 4;
  if (value >= 80) return 3;
  if (value >= LATCH_THRESHOLD) return 2;
  if (value >= 15) return 1;
  return 0;
}

function gradingLabel(status: AiGradingStatus["status"]): string {
  switch (status) {
    case "queued":
      return "已进入批改队列…";
    case "grading":
      return "正在逐条分析推理步骤…";
    case "graded":
      return "已完成智能批改";
    case "needs_manual":
      return "需手动核对或补充草稿";
    case "unknown_cost":
      return "批改额度暂不可用，答案已安全保留";
  }
}

export function ResistanceZipperCard({
  courseId,
  node,
  activities,
  initialAttemptId = null,
  fetcher = fetch,
  onAskCompanion,
}: ResistanceZipperCardProps) {
  const orderedActivities = useMemo(() => {
    const labelLower = node.label.toLowerCase();
    return [...activities].sort((a, b) => {
      const aMatch =
        (a.skillLabel?.toLowerCase().includes(labelLower) ||
          a.title.toLowerCase().includes(labelLower))
          ? 1
          : 0;
      const bMatch =
        (b.skillLabel?.toLowerCase().includes(labelLower) ||
          b.title.toLowerCase().includes(labelLower))
          ? 1
          : 0;
      return bMatch - aMatch;
    });
  }, [activities, node.label]);

  const [selectedActivityId, setSelectedActivityId] = useState<string | null>(
    orderedActivities[0]?.id ?? null,
  );

  const activeActivity = useMemo(
    () =>
      orderedActivities.find((item) => item.id === selectedActivityId) ??
      orderedActivities[0] ??
      null,
    [orderedActivities, selectedActivityId],
  );

  const [attemptId, setAttemptId] = useState<string | null>(initialAttemptId);
  const [answer, setAnswer] = useState("");
  const [zipperValue, setZipperValue] = useState(0);
  const [latchUnlocked, setLatchUnlocked] = useState(false);
  const [latchPromptOpen, setLatchPromptOpen] = useState(false);
  const [pendingStageAfterLatch, setPendingStageAfterLatch] = useState<ZipperHintStage | null>(null);
  const [emergencyConfirmOpen, setEmergencyConfirmOpen] = useState(false);
  const [releasedHints, setReleasedHints] = useState<ZipperReleasedHint[]>([]);
  const [hintLoading, setHintLoading] = useState(false);
  const [hintError, setHintError] = useState<string | null>(null);

  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submission, setSubmission] = useState<SubmitStudyAttemptResult | null>(null);
  const [gradingStatus, setGradingStatus] = useState<AiGradingStatus | null>(null);
  const [gradedVerdict, setGradedVerdict] = useState<{
    outcome: string;
    assistance: string;
    evidenceVerdict?: string;
  } | null>(null);

  const { onCompositionStart, onCompositionEnd } = useImeSafeComposition();
  const pollTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEscapeLayer(
    EscapePriority.INLINE_POPOVER_OR_MENU,
    emergencyConfirmOpen || latchPromptOpen,
    () => {
      if (emergencyConfirmOpen) {
        setEmergencyConfirmOpen(false);
        return true;
      }
      if (latchPromptOpen) {
        setLatchPromptOpen(false);
        setPendingStageAfterLatch(null);
        return true;
      }
      return false;
    },
  );

  const questionKey = activeActivity
    ? `${courseId}:${activeActivity.id}:${activeActivity.teachingBlockId ?? activeActivity.problemId ?? "none"}`
    : `${courseId}:none`;
  const activeQuestionKeyRef = useRef(questionKey);
  activeQuestionKeyRef.current = questionKey;
  const previousQuestionKeyRef = useRef(questionKey);
  const attemptByKeyRef = useRef<Map<string, string>>(
    initialAttemptId ? new Map([[questionKey, initialAttemptId]]) : new Map(),
  );
  const inFlightAttemptRef = useRef<{ key: string; promise: Promise<string> } | null>(null);

  useEffect(() => {
    setSelectedActivityId((prev) =>
      prev && orderedActivities.some((item) => item.id === prev)
        ? prev
        : (orderedActivities[0]?.id ?? null),
    );
  }, [orderedActivities]);

  // Reset per-question draft, hints, submission, and timers when switching questions/courses.
  useEffect(() => {
    if (previousQuestionKeyRef.current === questionKey) return;
    previousQuestionKeyRef.current = questionKey;
    if (pollTimerRef.current) {
      clearTimeout(pollTimerRef.current);
      pollTimerRef.current = null;
    }
    setAttemptId(attemptByKeyRef.current.get(questionKey) ?? null);
    setAnswer("");
    setZipperValue(0);
    setLatchUnlocked(false);
    setLatchPromptOpen(false);
    setPendingStageAfterLatch(null);
    setEmergencyConfirmOpen(false);
    setReleasedHints([]);
    setHintError(null);
    setSubmitError(null);
    setSubmission(null);
    setGradingStatus(null);
    setGradedVerdict(null);
  }, [questionKey]);

  useEffect(() => {
    return () => {
      if (pollTimerRef.current) clearTimeout(pollTimerRef.current);
    };
  }, []);

  // Recover already-released hints without issuing any new exposure when an attemptId exists.
  useEffect(() => {
    if (!attemptId) return;
    const capturedKey = questionKey;
    const controller = new AbortController();
    readReleasedHints(attemptId, fetcher, controller.signal)
      .then((hints) => {
        if (controller.signal.aborted || activeQuestionKeyRef.current !== capturedKey) {
          return;
        }
        setReleasedHints(hints);
        if (hints.length === 0) return;
        const maxStage = hints[hints.length - 1]!.level;
        if (maxStage >= 2) setLatchUnlocked(true);
        setZipperValue((prev) => Math.max(prev, STAGE_META[maxStage].sliderValue));
      })
      .catch(() => undefined);
    return () => controller.abort();
  }, [attemptId, fetcher, questionKey]);

  const ensureAttempt = useCallback(async (): Promise<string> => {
    const capturedKey = activeQuestionKeyRef.current;
    const existing = attemptByKeyRef.current.get(capturedKey) ?? (attemptId && capturedKey === questionKey ? attemptId : null);
    if (existing) return existing;
    if (inFlightAttemptRef.current && inFlightAttemptRef.current.key === capturedKey) {
      return inFlightAttemptRef.current.promise;
    }
    if (!activeActivity) {
      throw new Error("当前课程尚未关联练习题目。");
    }

    const createPromise = (async () => {
      const sourceIds = activeActivity.sourceId ? [activeActivity.sourceId] : [];
      const session = await createStudySession(
        {
          courseId,
          activityId: activeActivity.id,
          skillLabel: activeActivity.skillLabel ?? node.label,
          sourceIds,
        },
        fetcher,
      );
      const hasCanonicalTeachingBlock =
        Boolean(activeActivity.teachingBlockId) &&
        typeof activeActivity.contentVersion === "number" &&
        activeActivity.contentVersion > 0;

      const attempt = await createStudyAttempt(
        {
          sessionId: session.id,
          clientKey: createClientKey("continuum-attempt"),
          ...(hasCanonicalTeachingBlock
            ? {
                teachingBlock: {
                  blockId: activeActivity.teachingBlockId!,
                  contentVersion: activeActivity.contentVersion!,
                },
              }
            : activeActivity.problemId
              ? { problemId: activeActivity.problemId }
              : activeActivity.stemSnapshot
                ? {
                    problem: {
                      stemSnapshot: activeActivity.stemSnapshot,
                      artifactKind: "reference_item",
                      ...(activeActivity.sourceId ? { sourceId: activeActivity.sourceId } : {}),
                      ...(activeActivity.sourceId && activeActivity.physicalPage
                        ? { physicalPage: activeActivity.physicalPage }
                        : {}),
                    },
                  }
                : {}),
        },
        fetcher,
      );
      attemptByKeyRef.current.set(capturedKey, attempt.id);
      if (activeQuestionKeyRef.current === capturedKey) {
        setAttemptId(attempt.id);
      }
      return attempt.id;
    })();

    inFlightAttemptRef.current = { key: capturedKey, promise: createPromise };
    try {
      return await createPromise;
    } finally {
      if (inFlightAttemptRef.current?.promise === createPromise) {
        inFlightAttemptRef.current = null;
      }
    }
  }, [activeActivity, attemptId, courseId, fetcher, node.label, questionKey]);

  const releaseUpToStage = useCallback(
    async (targetStage: ZipperHintStage, options?: { emergencyReveal?: boolean }) => {
      const capturedKey = activeQuestionKeyRef.current;
      setHintError(null);
      setHintLoading(true);
      try {
        const activeAttemptId = await ensureAttempt();
        if (activeQuestionKeyRef.current !== capturedKey) return;
        const existingLevels = new Set(releasedHints.map((h) => h.level));
        const nextHints = [...releasedHints];

        if (targetStage === 4) {
          // Backend requires a submitted attempt before releasing level 4 sealed_solution.
          if (!submission) {
            try {
              const assistedSubmission = await submitStudyAttempt(
                activeAttemptId,
                {
                  clientKey: createClientKey("continuum-emergency"),
                  answer: answer.trim() || "[考前急救直通：直接查看参考解答]",
                  outcome: "unverified",
                  assistance: "revealed",
                },
                fetcher,
              );
              if (activeQuestionKeyRef.current !== capturedKey) return;
              setSubmission(assistedSubmission);
            } catch {
              // If the attempt was already submitted externally or in a unit test stub,
              // continue directly to request level 4 so the server remains the authority.
            }
          }
          if (!existingLevels.has(4)) {
            const sealed = await requestTeachingHint(activeAttemptId, 4, fetcher);
            if (activeQuestionKeyRef.current !== capturedKey) return;
            nextHints.push(sealed);
          }
        } else {
          // Progressive levels 1 -> 2 -> 3 must be released in order to satisfy backend invariants.
          const levelsToFetch: ZipperHintStage[] = ([1, 2, 3] as const).filter(
            (lvl) => lvl <= targetStage && !existingLevels.has(lvl),
          );
          for (const lvl of levelsToFetch) {
            const hint = await requestTeachingHint(activeAttemptId, lvl, fetcher);
            if (activeQuestionKeyRef.current !== capturedKey) return;
            nextHints.push(hint);
          }
        }

        if (activeQuestionKeyRef.current !== capturedKey) return;
        const deduped = Array.from(
          new Map(nextHints.map((item) => [item.level, item])).values(),
        ).sort((a, b) => a.level - b.level);
        setReleasedHints(deduped);
        if (targetStage >= 2 || options?.emergencyReveal) {
          setLatchUnlocked(true);
        }
        setZipperValue(STAGE_META[targetStage].sliderValue);
      } catch (error) {
        if (activeQuestionKeyRef.current !== capturedKey) return;
        setHintError(error instanceof Error ? error.message : "提示暂时未能加载，你的草稿已保留。");
      } finally {
        if (activeQuestionKeyRef.current === capturedKey) {
          setHintLoading(false);
        }
      }
    },
    [answer, ensureAttempt, fetcher, releasedHints, submission],
  );

  const handleZipperTarget = useCallback(
    (rawValue: number) => {
      const clamped = Math.max(0, Math.min(100, Math.round(rawValue)));
      setHintError(null);

      if (clamped >= LATCH_THRESHOLD && !latchUnlocked) {
        // Hard 55% physical latch lock — stop at 55 and require deliberate E1 confirmation.
        // Stage 4 always goes through the explicit emergency reveal confirmation dialog.
        const rawStage = stageForSlider(clamped);
        if (rawStage === 4) {
          setZipperValue(LATCH_THRESHOLD);
          setEmergencyConfirmOpen(true);
          return;
        }
        setZipperValue(LATCH_THRESHOLD);
        setLatchPromptOpen(true);
        setPendingStageAfterLatch(rawStage === 3 ? 3 : 2);
        return;
      }

      setLatchPromptOpen(false);
      setPendingStageAfterLatch(null);
      setZipperValue(clamped);

      const stage = stageForSlider(clamped);
      if (stage !== 0) {
        void releaseUpToStage(stage);
      }
    },
    [latchUnlocked, releaseUpToStage],
  );

  const confirmLatchUnlock = useCallback(() => {
    const target: ZipperHintStage = pendingStageAfterLatch === 3 ? 3 : 2;
    setLatchUnlocked(true);
    setLatchPromptOpen(false);
    setPendingStageAfterLatch(null);
    void releaseUpToStage(target);
  }, [pendingStageAfterLatch, releaseUpToStage]);

  const cancelLatchUnlock = useCallback(() => {
    const maxReleased = releasedHints.at(-1)?.level ?? null;
    setZipperValue(maxReleased !== null ? STAGE_META[maxReleased].sliderValue : 0);
    setLatchPromptOpen(false);
    setPendingStageAfterLatch(null);
  }, [releasedHints]);

  const schedulePollGrading = useCallback(
    (observationId: string, capturedKey: string, remainingAttempts: number) => {
      if (remainingAttempts <= 0) return;
      pollTimerRef.current = setTimeout(async () => {
        if (activeQuestionKeyRef.current !== capturedKey) return;
        try {
          const next = await pollGradingStatus(observationId, fetcher);
          if (activeQuestionKeyRef.current !== capturedKey) return;
          setGradingStatus(next);
          if (next.status === "queued" || next.status === "grading") {
            schedulePollGrading(observationId, capturedKey, remainingAttempts - 1);
          } else if (next.status === "graded") {
            const refreshed = await fetchObservationVerdict(next.headObservationId, fetcher).catch(() => null);
            if (activeQuestionKeyRef.current === capturedKey && refreshed) {
              setGradedVerdict(refreshed);
            }
          }
        } catch {
          // Preserve latest known status silently on transient poll hiccup.
        }
      }, 1600);
    },
    [fetcher],
  );

  const handleSubmitAttempt = useCallback(async () => {
    const capturedKey = activeQuestionKeyRef.current;
    if (!answer.trim()) {
      setSubmitError("请先写下你的闭卷推理或作答思路，再提交批改。");
      return;
    }
    setSubmitError(null);
    setSubmitting(true);
    try {
      const activeAttemptId = await ensureAttempt();
      if (activeQuestionKeyRef.current !== capturedKey) return;
      const maxHint = releasedHints.at(-1)?.level ?? 0;
      const assistance =
        maxHint >= 4 ? "revealed" : maxHint >= 1 ? "hinted" : "independent";
      const result = await submitStudyAttempt(
        activeAttemptId,
        {
          clientKey: createClientKey("continuum-submit"),
          answer: answer.trim(),
          outcome: "unverified",
          assistance,
        },
        fetcher,
      );
      if (activeQuestionKeyRef.current !== capturedKey) return;
      setSubmission(result);
      setGradedVerdict(null);
      try {
        const status = await triggerGrading(result.id, fetcher);
        if (activeQuestionKeyRef.current !== capturedKey) return;
        setGradingStatus(status);
        if (status.status === "queued" || status.status === "grading") {
          schedulePollGrading(result.id, capturedKey, 8);
        } else if (status.status === "graded") {
          const refreshed = await fetchObservationVerdict(status.headObservationId, fetcher).catch(() => null);
          if (activeQuestionKeyRef.current === capturedKey && refreshed) {
            setGradedVerdict(refreshed);
          }
        }
      } catch {
        // Answer is safely saved even if async AI grading is unavailable right now.
      }
    } catch (error) {
      if (activeQuestionKeyRef.current !== capturedKey) return;
      setSubmitError(error instanceof Error ? error.message : "提交失败，你的作答内容仍在输入框中。");
    } finally {
      if (activeQuestionKeyRef.current === capturedKey) {
        setSubmitting(false);
      }
    }
  }, [answer, ensureAttempt, fetcher, releasedHints, schedulePollGrading]);

  if (!activeActivity) {
    return (
      <section
        aria-label="闭卷练习与阻力拉链"
        className="rounded-2xl border border-dashed border-vellum-hairline-strong bg-vellum-recess/40 p-5"
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="font-serif text-base font-semibold text-vellum-ink-1">
              当前概念尚无绑定闭卷习题
            </h3>
            <p className="mt-1 text-xs text-vellum-ink-2">
              前往练习区或课程讲义生成配套题卡后，阻力提示拉链与闭卷批改会自动挂载于此。
            </p>
          </div>
          <TransitionLink
            href="/opening/practice"
            className="rounded-lg border border-vellum-hairline bg-vellum-paper px-3.5 py-1.5 text-xs font-medium text-vellum-pine transition hover:bg-vellum-hover"
          >
            前往练习区
          </TransitionLink>
        </div>
      </section>
    );
  }

  const effectiveAssistance = gradedVerdict?.assistance ?? submission?.assistance ?? null;
  const effectiveOutcome = gradedVerdict?.outcome ?? submission?.outcome ?? null;
  const effectiveVerdict = gradedVerdict?.evidenceVerdict ?? submission?.evidenceVerdict ?? null;
  const hasAssisted =
    releasedHints.length > 0 ||
    (effectiveAssistance !== null && effectiveAssistance !== "independent" && effectiveAssistance !== "none");
  const isIndependentEstablished =
    submission !== null &&
    !hasAssisted &&
    (effectiveVerdict === "MASTERY_ESTABLISHED" ||
      (submission.allowsIndependent && effectiveOutcome === "correct"));
  const receiptBadge = hasAssisted
    ? { label: "受助完成 · E1", pill: "bg-vellum-ochre-wash text-vellum-ochre", icon: "text-vellum-ochre" }
    : isIndependentEstablished
      ? { label: "独立验证 · E2", pill: "bg-vellum-jade-wash text-vellum-jade", icon: "text-vellum-jade" }
      : effectiveOutcome === "incorrect" || effectiveOutcome === "partial"
        ? { label: "独立作答 · 待订正", pill: "bg-vellum-ochre-wash text-vellum-ochre", icon: "text-vellum-ochre" }
        : { label: "独立作答 · 待批改", pill: "bg-vellum-pine-wash text-vellum-pine", icon: "text-vellum-pine" };

  return (
    <section
      aria-label="闭卷作答与阻力提示拉链"
      className="rounded-2xl border border-vellum-hairline bg-vellum-float p-5 shadow-xs"
    >
      {/* Header & Activity Selector */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-vellum-hairline-faint pb-3.5">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1 rounded-full bg-vellum-pine-wash px-2.5 py-0.5 text-[11px] font-medium text-vellum-pine">
              闭卷练兵
            </span>
            {activeActivity.skillLabel ? (
              <span className="text-xs text-vellum-ink-3">{activeActivity.skillLabel}</span>
            ) : null}
            {activeActivity.physicalPage ? (
              <span className="text-xs tabular-nums text-vellum-ink-3">
                P.{activeActivity.physicalPage}
              </span>
            ) : null}
          </div>
          <h3 className="mt-1.5 font-serif text-base font-semibold text-vellum-ink-1">
            {activeActivity.title}
          </h3>
        </div>

        {orderedActivities.length > 1 ? (
          <label className="flex items-center gap-1.5 text-xs text-vellum-ink-3">
            <span>切换题目</span>
            <select
              aria-label="切换当前闭卷练习题"
              value={activeActivity.id}
              onChange={(event) => setSelectedActivityId(event.target.value)}
              className="rounded-lg border border-vellum-hairline bg-vellum-paper px-2 py-1 text-xs text-vellum-ink-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-vellum-pine"
            >
              {orderedActivities.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.title}
                </option>
              ))}
            </select>
          </label>
        ) : null}
      </div>

      {/* Problem Stem (Zero answer plaintext ever present on client) */}
      <div className="mt-4 rounded-xl border border-vellum-hairline-faint bg-vellum-paper p-4">
        {activeActivity.stemSnapshot ? (
          <p className="whitespace-pre-wrap font-serif text-sm leading-relaxed text-vellum-ink-1">
            {activeActivity.stemSnapshot}
          </p>
        ) : (
          <p className="text-xs leading-relaxed text-vellum-ink-2">
            本题干未附带摘要文本，你仍可直接在此记录闭卷思路，或前往讲义页查看完整原题。
          </p>
        )}
      </div>

      {/* Closed-Book Answer Textarea */}
      <div className="mt-4">
        <div className="mb-1.5 flex items-center justify-between text-xs">
          <label htmlFor={`zipper-answer-${activeActivity.id}`} className="font-medium text-vellum-ink-2">
            闭卷演算与作答区
          </label>
          <span className={hasAssisted ? "text-vellum-ochre" : "text-vellum-jade"}>
            {hasAssisted ? "已使用受助提示 · 本次记入 E1" : "未开提示 · 提交可计入独立验证 E2"}
          </span>
        </div>
        <textarea
          id={`zipper-answer-${activeActivity.id}`}
          rows={4}
          value={answer}
          onChange={(event) => setAnswer(event.target.value)}
          onCompositionStart={onCompositionStart}
          onCompositionEnd={onCompositionEnd}
          placeholder="先不看解析，写下你的核心思路、关键步骤或结论…"
          className="w-full rounded-xl border border-vellum-hairline bg-vellum-paper px-3.5 py-2.5 text-sm leading-relaxed text-vellum-ink-1 placeholder:text-vellum-ink-3 focus-visible:border-vellum-pine focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-vellum-pine/30"
        />
        {submitError ? (
          <p role="alert" className="mt-1.5 text-xs text-vellum-crimson">
            {submitError}
          </p>
        ) : null}
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={submitting}
              onClick={() => void handleSubmitAttempt()}
              className="inline-flex items-center gap-1.5 rounded-lg bg-vellum-pine px-4 py-2 text-xs font-medium text-vellum-paper transition hover:opacity-90 disabled:opacity-50"
            >
              {submitting ? (
                <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />
              ) : (
                <Send className="size-3.5" aria-hidden="true" />
              )}
              {submitting ? "正在提交…" : "提交作答并批改"}
            </button>
            {onAskCompanion ? (
              <button
                type="button"
                onClick={() =>
                  onAskCompanion(
                    `我正在闭卷练习「${activeActivity.title}」，请在不剧透最终答案的前提下帮我检查思路：${answer.trim() || "我暂时不知道从哪一步切入。"}`,
                    {
                      activityId: activeActivity.id,
                      attemptId,
                      ensureAttempt: async () => ensureAttempt().catch(() => null),
                    },
                  )
                }
                className="inline-flex items-center gap-1 rounded-lg border border-vellum-hairline bg-vellum-paper px-3 py-2 text-xs font-medium text-vellum-ink-2 transition hover:bg-vellum-hover hover:text-vellum-ink-1"
              >
                <Sparkles className="size-3.5 text-vellum-pine" aria-hidden="true" />
                问伴学思路
              </button>
            ) : null}
          </div>

          <button
            type="button"
            onClick={() => setEmergencyConfirmOpen((open) => !open)}
            className="inline-flex items-center gap-1 rounded-lg border border-vellum-ochre/40 bg-vellum-ochre-wash px-3 py-1.5 text-xs font-medium text-vellum-ochre transition hover:opacity-90"
          >
            <ShieldAlert className="size-3.5" aria-hidden="true" />
            考前急救直通
          </button>
        </div>
      </div>

      {/* Emergency Direct Reveal Warning Box */}
      {emergencyConfirmOpen ? (
        <div
          role="alertdialog"
          aria-label="考前急救直通确认"
          className="mt-3 rounded-xl border border-vellum-ochre/50 bg-vellum-ochre-wash p-3.5 text-xs"
        >
          <p className="font-medium text-vellum-ochre">
            考前急救直通将直接申请密封参考解答（L4）。本次作答将严格记入受助记录 E1，绝不会计入独立掌握 E2/E3。
          </p>
          <div className="mt-2.5 flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={hintLoading}
              onClick={() => {
                setEmergencyConfirmOpen(false);
                void releaseUpToStage(4, { emergencyReveal: true });
              }}
              className="rounded-lg bg-vellum-ochre px-3 py-1.5 font-medium text-vellum-paper transition hover:opacity-90 disabled:opacity-50"
            >
              确认直通 L4 解答（仅记 E1）
            </button>
            <button
              type="button"
              onClick={() => setEmergencyConfirmOpen(false)}
              className="rounded-lg border border-vellum-hairline bg-vellum-paper px-3 py-1.5 text-vellum-ink-2 hover:bg-vellum-hover"
            >
              先自己想想
            </button>
          </div>
        </div>
      ) : null}

      {/* Physical Resistance Zipper */}
      <div className="mt-5 rounded-xl border border-vellum-hairline bg-vellum-recess/60 p-4">
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex items-center gap-1.5 font-medium text-vellum-ink-1">
            {latchUnlocked ? (
              <Unlock className="size-3.5 text-vellum-ochre" aria-hidden="true" />
            ) : (
              <Lock className="size-3.5 text-vellum-pine" aria-hidden="true" />
            )}
            <span>阻力提示拉链</span>
            <span className="text-vellum-ink-3">（55% 处设有物理锁扣）</span>
          </div>
          <span className="tabular-nums text-vellum-ink-2">当前拉度 {zipperValue}%</span>
        </div>

        <div className="mt-3">
          <input
            type="range"
            min={0}
            max={100}
            step={1}
            value={zipperValue}
            aria-label="阻力提示拉链"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={zipperValue}
            onChange={(event) => handleZipperTarget(Number(event.target.value))}
            className={`h-2 w-full cursor-pointer appearance-none rounded-full bg-vellum-paper ${
              latchUnlocked ? "accent-vellum-ochre" : "accent-vellum-pine"
            }`}
          />
          <div className="mt-2 grid grid-cols-4 gap-1.5 text-[11px]">
            {([1, 2, 3, 4] as const).map((stage) => {
              const meta = STAGE_META[stage];
              const isReleased = releasedHints.some((h) => h.level === stage);
              return (
                <button
                  key={stage}
                  type="button"
                  disabled={hintLoading}
                  onClick={() => handleZipperTarget(meta.sliderValue)}
                  className={`rounded-lg border px-2 py-1 text-center transition ${
                    isReleased
                      ? "border-vellum-ochre/40 bg-vellum-ochre-wash font-medium text-vellum-ochre"
                      : stage >= 2 && !latchUnlocked
                        ? "border-vellum-hairline bg-vellum-paper/80 text-vellum-ink-3 hover:border-vellum-ochre/40 hover:text-vellum-ochre"
                        : "border-vellum-hairline bg-vellum-paper text-vellum-ink-2 hover:border-vellum-pine/40 hover:text-vellum-pine"
                  }`}
                >
                  {meta.label}
                </button>
              );
            })}
          </div>
        </div>

        {/* 55% Latch Confirmation Prompt */}
        {latchPromptOpen ? (
          <div
            role="alert"
            data-testid="zipper-latch-prompt"
            className="mt-3 rounded-xl border border-vellum-ochre/50 bg-vellum-ochre-wash p-3.5 text-xs"
          >
            <div className="flex items-start gap-2">
              <AlertTriangle className="mt-0.5 size-4 shrink-0 text-vellum-ochre" aria-hidden="true" />
              <div className="flex-1">
                <p className="font-medium text-vellum-ochre">
                  越过锁扣将释放核心方法，本次作答将记入「受助账本 E1」{/* learner-copy-ignore: V10.8 zipper E1 disclosure copy */}
                </p>
                <div className="mt-2.5 flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={confirmLatchUnlock}
                    className="rounded-lg bg-vellum-ochre px-3 py-1.5 font-medium text-vellum-paper transition hover:opacity-90"
                  >
                    确认越过锁扣 · 记入 E1
                  </button>
                  <button
                    type="button"
                    onClick={cancelLatchUnlock}
                    className="rounded-lg border border-vellum-hairline bg-vellum-paper px-3 py-1.5 text-vellum-ink-2 hover:bg-vellum-hover"
                  >
                    退回闭卷
                  </button>
                </div>
              </div>
            </div>
          </div>
        ) : null}

        {hintLoading ? (
          <div className="mt-3 flex items-center gap-1.5 text-xs text-vellum-ink-2">
            <Loader2 className="size-3.5 animate-spin text-vellum-pine" aria-hidden="true" />
            正在从题库读取分级提示…
          </div>
        ) : null}

        {hintError ? (
          <p role="alert" className="mt-2.5 text-xs text-vellum-crimson">
            {hintError}
          </p>
        ) : null}

        {/* Released Progressive Hints */}
        {releasedHints.length > 0 ? (
          <ol className="mt-3 space-y-2">
            {releasedHints.map((hint) => (
              <li
                key={hint.level}
                className="rounded-xl border border-vellum-hairline bg-vellum-paper p-3 text-xs leading-relaxed text-vellum-ink-1"
              >
                <div className="mb-1 flex items-center justify-between text-[11px] font-medium">
                  <span className="inline-flex items-center gap-1 text-vellum-pine">
                    <KeyRound className="size-3" aria-hidden="true" />
                    {STAGE_META[hint.level].label}
                  </span>
                  <span className="text-vellum-ochre">{STAGE_META[hint.level].ledgerImpact}</span>
                </div>
                <p className="whitespace-pre-wrap">{hint.text}</p>
              </li>
            ))}
          </ol>
        ) : null}
      </div>

      {/* Honest Dual-Ledger Receipt after Submission / Grading */}
      {submission ? (
        <div
          aria-live="polite"
          data-testid="dual-ledger-receipt"
          className="mt-4 rounded-xl border border-vellum-hairline bg-vellum-paper p-4 text-xs"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 font-semibold text-vellum-ink-1">
              <CheckCircle2
                className={`size-4 ${receiptBadge.icon}`}
                aria-hidden="true"
              />
              作答已记录
            </span>
            <span
              className={`rounded-full px-2.5 py-0.5 font-medium ${receiptBadge.pill}`}
            >
              {receiptBadge.label}
            </span>
          </div>
          <p className="mt-2 text-vellum-ink-2">
            {gradingStatus
              ? gradingLabel(gradingStatus.status)
              : "已保存本次作答，随时可继续反思或再练一题。"}
          </p>
        </div>
      ) : null}
    </section>
  );
}
