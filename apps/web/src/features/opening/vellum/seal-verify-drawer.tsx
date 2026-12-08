"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type {
  RubricCheckPoint,
  RubricDimension,
  SealVisualState,
} from "@aistudy/contracts";
import {
  AlertTriangle,
  BookOpenCheck,
  CheckCircle2,
  Clock,
  Flame,
  RotateCcw,
  ShieldAlert,
  Sparkles,
  X,
} from "lucide-react";
import type { MicroFollowupDirective } from "../review/opening-card-variant-grade";
import { getVellumCopy, type VellumLocale } from "./vellum-copy";
import { createVellumImeGuard } from "./vellum-ime-guard";

export const SEAL_SESSION_HEADERS = {
  "X-Seal-Session": "1",
} as const;

export const SEAL_DRAWER_UNDO_WINDOW_MS = 10_000 as const;

/**
 * Merges `X-Seal-Session: 1` into any HeadersInit so backend recall/tutor endpoints
 * physically strip answers and suppress companion streaming while the drawer is open.
 */
export function withSealSessionHeaders(headers?: HeadersInit): Headers {
  const merged = new Headers(headers);
  merged.set("X-Seal-Session", SEAL_SESSION_HEADERS["X-Seal-Session"]);
  return merged;
}

export type SealVerifyMode = "blind_recall" | "feynman_30s" | "cold_variant";

export type SealVerifySubmissionPayload = {
  answerText: string;
  isMicroFollowup: boolean;
  exam48hEmergencyMode: boolean;
  headers: typeof SEAL_SESSION_HEADERS;
};

export type SealVerifySubmissionResult = {
  outcome: "sealed" | "micro_followup" | "needs_review";
  sealState: SealVisualState;
  checkpoints: readonly RubricCheckPoint[];
  microFollowup?: MicroFollowupDirective | null;
  undoToken?: string | null;
  nextColdVariantAt?: string | null;
};

export type SealVerifyDrawerProps = {
  open: boolean;
  locale?: VellumLocale;
  mode?: SealVerifyMode;
  promptTitle: string;
  promptBody: string;
  exam48hEmergencyMode?: boolean;
  onToggleExam48hEmergencyMode?: (enabled: boolean) => void;
  /** Invoked immediately upon opening to abort any active companion stream (`AbortController.abort()`). */
  onAbortCompanionStream: () => void;
  onSubmitAnswer: (
    payload: SealVerifySubmissionPayload,
  ) => Promise<SealVerifySubmissionResult> | SealVerifySubmissionResult;
  onUndoGrade?: (
    undoToken: string,
  ) => Promise<{ undone: boolean; reason?: string }> | { undone: boolean; reason?: string };
  onClose: () => void;
  undoWindowMs?: number;
};

const RUBRIC_LABELS: Record<
  VellumLocale,
  Record<RubricDimension, string>
> = {
  "zh-CN": {
    core_mechanism: "核心机制",
    boundary_condition: "边界前提",
    intuitive_explanation: "直觉解释",
  },
  en: {
    core_mechanism: "Core mechanism",
    boundary_condition: "Boundary condition",
    intuitive_explanation: "Intuitive explanation",
  },
};

function sealStampMeta(
  sealState: SealVisualState,
  locale: VellumLocale,
  copy: ReturnType<typeof getVellumCopy>,
): { glyph: string; title: string; detail: string; toneClass: string } {
  const isEn = locale === "en";
  switch (sealState) {
    case "verified_celadon":
      return {
        glyph: "印",
        title: isEn ? "Verified Celadon Seal" : "青瓷实印已落成",
        detail: isEn
          ? "Independently verified with zero hints."
          : "零提示独立印证通过，已记入长期记忆账本。",
        toneClass:
          "border-(--vellum-celadon) bg-(--vellum-celadon-soft) text-(--vellum-celadon)",
      };
    case "exam_amber":
      return {
        glyph: "琥",
        title: isEn ? "Exam-48h Amber Seal" : "考前 48h · 琥珀热印",
        detail: copy.micro.exam48hAmberSeal,
        toneClass:
          "border-(--vellum-amber) bg-(--vellum-amber-soft) text-(--vellum-amber)",
      };
    case "assisted_hollow":
      return {
        glyph: "环",
        title: isEn ? "Assisted Hollow Ring" : "受助速览 · 空心环",
        detail: copy.micro.hollowRingHint,
        toneClass:
          "border-dashed border-(--vellum-celadon) bg-(--vellum-float) text-(--vellum-celadon)",
      };
    case "unverified":
    default:
      return {
        glyph: "待",
        title: isEn ? "Needs Review" : "待进一步复核",
        detail: isEn
          ? "Review the highlighted rubric points and try a fresh variant."
          : "可对照下方踩分点复盘后，再试一道同源变式。",
        toneClass:
          "border-(--vellum-hairline-strong) bg-(--vellum-code) text-(--vellum-ink-secondary)",
      };
  }
}

/**
 * Shared Kyoto Vellum Primitive: `SealVerifyDrawer` (Master Bible v3.0 Ch. 3.2 & Ch. 8.2).
 * - Immediately aborts active companion streams on open & binds `X-Seal-Session: 1`
 * - Transparent 3-point rubric badges with quoted evidence
 * - Single 15s targeted micro-followup input when 2/3 hit
 * - Exam-48h emergency amber toggle/badge
 * - 10s gentle undo toast/bar after submission
 * - 300ms pure-GPU seal animation (`motion-reduce:animate-none`)
 * - Capture-phase `Esc` close respecting `vellum-ime-guard`
 */
export function SealVerifyDrawer({
  open,
  locale = "zh-CN",
  mode = "blind_recall",
  promptTitle,
  promptBody,
  exam48hEmergencyMode,
  onToggleExam48hEmergencyMode,
  onAbortCompanionStream,
  onSubmitAnswer,
  onUndoGrade,
  onClose,
  undoWindowMs = SEAL_DRAWER_UNDO_WINDOW_MS,
}: SealVerifyDrawerProps) {
  const copy = getVellumCopy(locale);
  const isEn = locale === "en";

  const [internalExamMode, setInternalExamMode] = useState(
    Boolean(exam48hEmergencyMode),
  );
  const activeExamMode =
    exam48hEmergencyMode !== undefined ? exam48hEmergencyMode : internalExamMode;

  const [answerText, setAnswerText] = useState("");
  const [followupText, setFollowupText] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [result, setResult] = useState<SealVerifySubmissionResult | null>(null);
  const [undoRemainingSec, setUndoRemainingSec] = useState<number>(0);
  const [undoState, setUndoState] = useState<"idle" | "pending" | "undone" | "expired">("idle");

  const wasOpenRef = useRef(false);
  const abortRef = useRef(onAbortCompanionStream);
  abortRef.current = onAbortCompanionStream;

  // Immediately abort any active companion stream on transition to `open === true`.
  useEffect(() => {
    if (open && !wasOpenRef.current) {
      wasOpenRef.current = true;
      abortRef.current();
    } else if (!open && wasOpenRef.current) {
      wasOpenRef.current = false;
    }
  }, [open]);

  // Capture-phase Escape handler respecting Chinese/Japanese IME composition guard.
  useEffect(() => {
    if (!open) return;
    const guard = createVellumImeGuard();

    const onCompStart = () => guard.onCompositionStart();
    const onCompEnd = () => guard.onCompositionEnd();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented) return;
      if (guard.isComposingOrInGrace(event)) return;
      if (event.key !== "Escape") return;

      event.preventDefault();
      event.stopPropagation();
      event.stopImmediatePropagation();
      onClose();
    };

    document.addEventListener("compositionstart", onCompStart, true);
    document.addEventListener("compositionend", onCompEnd, true);
    document.addEventListener("keydown", onKeyDown, true);

    return () => {
      document.removeEventListener("compositionstart", onCompStart, true);
      document.removeEventListener("compositionend", onCompEnd, true);
      document.removeEventListener("keydown", onKeyDown, true);
    };
  }, [onClose, open]);

  // 10s gentle undo countdown window after submission.
  useEffect(() => {
    if (!result?.undoToken || undoState !== "idle") return;
    const totalSec = Math.max(1, Math.ceil(undoWindowMs / 1_000));
    setUndoRemainingSec(totalSec);

    const interval = setInterval(() => {
      setUndoRemainingSec((prev) => {
        if (prev <= 1) {
          clearInterval(interval);
          setUndoState("expired");
          return 0;
        }
        return prev - 1;
      });
    }, 1_000);

    return () => {
      clearInterval(interval);
    };
  }, [result?.undoToken, undoState, undoWindowMs]);

  const handleToggleExamMode = useCallback(() => {
    const next = !activeExamMode;
    setInternalExamMode(next);
    onToggleExam48hEmergencyMode?.(next);
  }, [activeExamMode, onToggleExam48hEmergencyMode]);

  const handleSubmitPrimary = useCallback(async () => {
    if (submitting || !answerText.trim()) return;
    setSubmitting(true);
    setUndoState("idle");
    try {
      const next = await onSubmitAnswer({
        answerText: answerText.trim(),
        isMicroFollowup: false,
        exam48hEmergencyMode: activeExamMode,
        headers: SEAL_SESSION_HEADERS,
      });
      setResult(next);
      setFollowupText("");
    } finally {
      setSubmitting(false);
    }
  }, [activeExamMode, answerText, onSubmitAnswer, submitting]);

  const handleSubmitFollowup = useCallback(async () => {
    if (submitting || !followupText.trim()) return;
    setSubmitting(true);
    setUndoState("idle");
    try {
      const next = await onSubmitAnswer({
        answerText: followupText.trim(),
        isMicroFollowup: true,
        exam48hEmergencyMode: activeExamMode,
        headers: SEAL_SESSION_HEADERS,
      });
      setResult(next);
    } finally {
      setSubmitting(false);
    }
  }, [activeExamMode, followupText, onSubmitAnswer, submitting]);

  const handleUndo = useCallback(async () => {
    const token = result?.undoToken;
    if (!token || !onUndoGrade || undoState !== "idle") return;
    setUndoState("pending");
    try {
      const outcome = await onUndoGrade(token);
      if (outcome.undone) {
        setUndoState("undone");
        setUndoRemainingSec(0);
      } else {
        setUndoState("expired");
        setUndoRemainingSec(0);
      }
    } catch {
      setUndoState("expired");
    }
  }, [onUndoGrade, result?.undoToken, undoState]);

  if (!open) return null;

  const modeBadgeLabel =
    mode === "feynman_30s"
      ? isEn
        ? "30s Feynman Recall"
        : "30 秒费曼讲回"
      : mode === "cold_variant"
        ? isEn
          ? "24h Cold Variant"
          : "24h 异皮冷变式"
        : isEn
          ? "Sealed Blind Recall"
          : "自愿合卷盲测";

  const stamp = result ? sealStampMeta(result.sealState, locale, copy) : null;

  return (
    <section
      role="dialog"
      aria-modal="true"
      aria-label={copy.escape.sealDrawerTitle}
      data-seal-verify-drawer="true"
      data-seal-session-header={SEAL_SESSION_HEADERS["X-Seal-Session"]}
      data-seal-mode={mode}
      className="fixed inset-x-0 bottom-0 z-50 mx-auto flex max-h-[88dvh] w-full max-w-2xl flex-col overflow-hidden rounded-t-2xl border border-(--vellum-hairline-strong) bg-(--vellum-float) text-(--vellum-ink-primary) shadow-float"
    >
      {/* Header */}
      <header className="flex items-center justify-between gap-3 border-b border-(--vellum-hairline) bg-(--vellum-rail) px-4 py-3">
        <div className="flex min-w-0 items-center gap-2">
          <BookOpenCheck size={17} aria-hidden="true" className="shrink-0 text-(--vellum-celadon)" />
          <h2 className="truncate font-serif text-base font-semibold text-(--vellum-ink-primary)">
            {copy.escape.sealDrawerTitle}
          </h2>
          <span className="rounded-pill border border-(--vellum-hairline) bg-(--vellum-float) px-2 py-0.5 text-cap text-(--vellum-ink-secondary)">
            {modeBadgeLabel}
          </span>
        </div>

        <div className="flex shrink-0 items-center gap-2">
          <button
            type="button"
            data-exam-48h-toggle="true"
            aria-pressed={activeExamMode}
            onClick={handleToggleExamMode}
            className={`inline-flex h-7 items-center gap-1 rounded-pill border px-2.5 text-cap font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-(--vellum-indigo) ${
              activeExamMode
                ? "border-(--vellum-amber) bg-(--vellum-amber-soft) text-(--vellum-amber)"
                : "border-(--vellum-hairline) bg-(--vellum-float) text-(--vellum-ink-secondary) hover:text-(--vellum-ink-primary)"
            }`}
          >
            <Flame size={12} aria-hidden="true" />
            <span>{isEn ? "Exam 48h Amber" : "考前 48h 急救"}</span>
          </button>

          <button
            type="button"
            data-seal-drawer-close="true"
            aria-label={copy.escape.sealDrawerClose}
            onClick={onClose}
            className="inline-flex size-7 items-center justify-center rounded-pill text-(--vellum-ink-secondary) transition-colors hover:bg-(--vellum-code) hover:text-(--vellum-ink-primary) focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-(--vellum-indigo)"
          >
            <X size={15} aria-hidden="true" />
          </button>
        </div>
      </header>

      {/* Body */}
      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-4 py-4">
        {/* Verbatim sealed companion pause notice */}
        <div
          data-seal-companion-paused="true"
          role="status"
          className="flex items-center gap-2 rounded-ctl border border-(--vellum-vermilion) bg-(--vellum-vermilion-soft) px-3 py-2 text-meta text-(--vellum-vermilion)"
        >
          <ShieldAlert size={15} aria-hidden="true" className="shrink-0" />
          <span>{copy.micro.sealedCompanionDisabled}</span>
        </div>

        {/* Exam 48h amber badge explanation when enabled */}
        {activeExamMode ? (
          <div
            data-exam-48h-badge="true"
            className="flex items-start gap-2 rounded-ctl border border-(--vellum-amber) bg-(--vellum-amber-soft) px-3 py-2 text-cap text-(--vellum-amber)"
          >
            <Flame size={14} aria-hidden="true" className="mt-0.5 shrink-0" />
            <span>{copy.micro.exam48hAmberSeal}</span>
          </div>
        ) : null}

        {/* Prompt card */}
        <div className="space-y-1.5 rounded-tile border border-(--vellum-hairline) bg-(--vellum-paper) p-3.5">
          <p className="font-serif text-sm font-semibold text-(--vellum-ink-primary)">
            {promptTitle}
          </p>
          <p className="font-serif text-[15px] leading-relaxed text-(--vellum-ink-secondary)">
            {promptBody}
          </p>
        </div>

        {/* Primary sealed recall input */}
        <div className="space-y-2">
          <label
            htmlFor="seal-verify-answer-input"
            className="block text-cap font-medium text-(--vellum-ink-secondary)"
          >
            {isEn
              ? "Explain the core mechanism, boundary premise, and intuition in your own words:"
              : "请用自己的话写出核心机制、边界前提与直觉理解："}
          </label>
          <textarea
            id="seal-verify-answer-input"
            data-seal-answer-input="true"
            rows={4}
            value={answerText}
            onChange={(event) => setAnswerText(event.target.value)}
            placeholder={
              isEn
                ? "Write your blind recall answer here…"
                : "在此独立作答，提交后立即对照三元评分尺举证…"
            }
            className="w-full rounded-ctl border border-(--vellum-hairline-strong) bg-(--vellum-paper) px-3 py-2 font-serif text-[15px] text-(--vellum-ink-primary) placeholder:text-(--vellum-ink-secondary) focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-(--vellum-indigo)"
          />
          <div className="flex items-center justify-end gap-2">
            <button
              type="button"
              data-seal-submit="true"
              disabled={submitting || !answerText.trim()}
              onClick={() => void handleSubmitPrimary()}
              className="inline-flex h-9 items-center gap-1.5 rounded-pill bg-(--vellum-celadon) px-4 text-meta font-medium text-(--vellum-float) transition-opacity hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-(--vellum-indigo) disabled:cursor-not-allowed disabled:opacity-45"
            >
              <Sparkles size={14} aria-hidden="true" />
              <span>
                {submitting
                  ? isEn
                    ? "Grading…"
                    : "核验中…"
                  : isEn
                    ? "Submit Sealed Answer"
                    : "交卷核验"}
              </span>
            </button>
          </div>
        </div>

        {/* Awarded seal stamp with 300ms pure-GPU animation (`motion-reduce:animate-none`) */}
        {result && stamp && result.outcome !== "micro_followup" ? (
          <div
            data-seal-stamp={result.sealState}
            className={`flex items-center gap-3 rounded-tile border p-3.5 duration-300 ease-out transform-gpu transition-transform motion-reduce:animate-none motion-reduce:transition-none ${stamp.toneClass}`}
          >
            <span
              aria-hidden="true"
              className="inline-flex size-11 shrink-0 items-center justify-center rounded-md border-2 border-current font-serif text-xl font-bold duration-300 transform-gpu motion-reduce:animate-none"
            >
              {stamp.glyph}
            </span>
            <div className="min-w-0 space-y-0.5">
              <p className="font-serif text-sm font-semibold">{stamp.title}</p>
              <p className="text-cap leading-snug">{stamp.detail}</p>
            </div>
          </div>
        ) : null}

        {/* Transparent 3-point rubric badges */}
        {result && result.checkpoints.length > 0 ? (
          <div
            data-rubric-list="true"
            aria-label={isEn ? "Three-point rubric breakdown" : "透明三元评分尺"}
            className="space-y-2"
          >
            <p className="text-cap font-medium text-(--vellum-ink-secondary)">
              {isEn ? "Transparent 3-Point Rubric" : "透明三元评分尺"}
            </p>
            <ul className="space-y-2">
              {result.checkpoints.map((cp) => (
                <li
                  key={cp.id}
                  data-rubric-point={cp.id}
                  data-rubric-passed={cp.passed ? "true" : "false"}
                  className="rounded-ctl border border-(--vellum-hairline) bg-(--vellum-paper) p-2.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="flex items-center gap-1.5 text-meta font-medium text-(--vellum-ink-primary)">
                      {cp.passed ? (
                        <CheckCircle2
                          size={14}
                          aria-hidden="true"
                          className="text-(--vellum-celadon)"
                        />
                      ) : (
                        <AlertTriangle
                          size={14}
                          aria-hidden="true"
                          className="text-(--vellum-amber)"
                        />
                      )}
                      <span>{RUBRIC_LABELS[locale][cp.id]}</span>
                    </span>
                    <span
                      className={`rounded-pill px-2 py-0.5 text-micro font-medium ${
                        cp.passed
                          ? "bg-(--vellum-celadon-soft) text-(--vellum-celadon)"
                          : "bg-(--vellum-amber-soft) text-(--vellum-amber)"
                      }`}
                    >
                      {cp.passed ? (isEn ? "Hit" : "命中") : isEn ? "Missing" : "待补"}
                    </span>
                  </div>
                  <p className="mt-1 text-cap text-(--vellum-ink-secondary)">
                    {cp.explanation}
                  </p>
                  {cp.evidenceQuote ? (
                    <blockquote
                      data-rubric-quote={cp.id}
                      className="mt-1.5 border-l-2 border-(--vellum-hairline-strong) pl-2.5 font-serif text-cap italic text-(--vellum-ink-secondary)"
                    >
                      “{cp.evidenceQuote}”
                    </blockquote>
                  ) : null}
                </li>
              ))}
            </ul>
          </div>
        ) : null}

        {/* 15s targeted micro-followup when 2/3 hit */}
        {result?.outcome === "micro_followup" && result.microFollowup ? (
          <div
            data-micro-followup-box="true"
            className="space-y-2.5 rounded-tile border border-(--vellum-amber) bg-(--vellum-amber-soft) p-3.5"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="flex items-center gap-1.5 text-meta font-semibold text-(--vellum-amber)">
                <Clock size={14} aria-hidden="true" />
                <span>
                  {isEn
                    ? `${result.microFollowup.windowSeconds}s Targeted Micro-Followup`
                    : `${result.microFollowup.windowSeconds} 秒定向微追问`}
                </span>
              </span>
              <span className="rounded-pill border border-(--vellum-amber) bg-(--vellum-float) px-2 py-0.5 text-micro font-medium text-(--vellum-amber)">
                {RUBRIC_LABELS[locale][result.microFollowup.missingPoint]}
              </span>
            </div>

            <p className="font-serif text-sm text-(--vellum-ink-primary)">
              {result.microFollowup.promptHint}
            </p>

            <div className="flex items-center gap-2">
              <input
                type="text"
                data-micro-followup-input="true"
                aria-label={
                  isEn ? "15-second micro-followup answer" : "15 秒定向微追问回答"
                }
                value={followupText}
                onChange={(event) => setFollowupText(event.target.value)}
                placeholder={
                  isEn
                    ? "Fill in the missing boundary condition…"
                    : "补齐这最后一步即可落印…"
                }
                className="h-9 min-w-0 flex-1 rounded-ctl border border-(--vellum-hairline-strong) bg-(--vellum-float) px-3 text-meta text-(--vellum-ink-primary) focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-(--vellum-indigo)"
              />
              <button
                type="button"
                data-micro-followup-submit="true"
                disabled={submitting || !followupText.trim()}
                onClick={() => void handleSubmitFollowup()}
                className="inline-flex h-9 shrink-0 items-center rounded-pill bg-(--vellum-celadon) px-3.5 text-cap font-medium text-(--vellum-float) disabled:cursor-not-allowed disabled:opacity-45"
              >
                {isEn ? "Complete Seal" : "补齐落印"}
              </button>
            </div>
          </div>
        ) : null}

        {/* 10s gentle undo bar after final submission */}
        {result?.undoToken ? (
          <div
            data-seal-undo-bar="true"
            data-undo-state={undoState}
            role="status"
            className="flex items-center justify-between gap-2 rounded-ctl border border-(--vellum-hairline) bg-(--vellum-code) px-3 py-2 text-cap text-(--vellum-ink-secondary)"
          >
            <span>
              {undoState === "undone"
                ? isEn
                  ? "Rating undone — review state restored."
                  : "已撤销本次评级，记忆状态已精确还原。"
                : undoState === "expired"
                  ? isEn
                    ? "10s undo window closed."
                    : "10 秒撤销窗口已结束。"
                  : isEn
                    ? `Misclicked? Undo within ${undoRemainingSec}s`
                    : `手滑误点？${undoRemainingSec} 秒内可温和撤销`}
            </span>

            {undoState === "idle" && onUndoGrade ? (
              <button
                type="button"
                data-seal-undo-button="true"
                onClick={() => void handleUndo()}
                className="inline-flex h-7 items-center gap-1 rounded-pill border border-(--vellum-hairline-strong) bg-(--vellum-float) px-2.5 text-cap font-medium text-(--vellum-ink-primary) transition-colors hover:border-(--vellum-celadon) focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-(--vellum-indigo)"
              >
                <RotateCcw size={12} aria-hidden="true" />
                <span>{isEn ? "Undo" : "撤销评级"}</span>
              </button>
            ) : null}
          </div>
        ) : null}
      </div>
    </section>
  );
}
