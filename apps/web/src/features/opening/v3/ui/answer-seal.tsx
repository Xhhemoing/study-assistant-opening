"use client";

import { useEffect, useRef, useState } from "react";
import { Eye, EyeOff, Lock, Plus } from "lucide-react";
import { LearningProse } from "../../assistant/learning-prose";

export type AnswerSealBlockProps = {
  /** Ordered hints / steps; revealed gradually via hold-to-peek or +1 step. */
  steps: readonly string[];
  /** Full final answer, hidden behind double-confirm seal. */
  finalAnswer: string;
  /** Hold duration in ms before revealing the first hint (default 600ms). */
  holdMs?: number;
  /** Optional callback when learner crosses into assisted mode (peek/reveal). */
  onRevealLevelChange?: (level: "sealed" | "hint" | "full") => void;
};

/**
 * v4.6 Frosted Answer Seal (RT-04 / D11):
 * - Single click NEVER opens the answer (prevents accidental spoilers).
 * - Long-press 600ms peels open the 1st hint.
 * - "+1 步" reveals one reasoning step at a time.
 * - Full answer requires an explicit second confirmation.
 */
export function AnswerSealBlock({
  steps,
  finalAnswer,
  holdMs = 600,
  onRevealLevelChange,
}: AnswerSealBlockProps) {
  const [revealedSteps, setRevealedSteps] = useState(0);
  const [confirmingFull, setConfirmingFull] = useState(false);
  const [fullOpen, setFullOpen] = useState(false);
  const [holding, setHolding] = useState(false);
  const holdTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (holdTimerRef.current) clearTimeout(holdTimerRef.current);
    };
  }, []);

  function startHold() {
    if (revealedSteps > 0 || fullOpen) return;
    setHolding(true);
    holdTimerRef.current = setTimeout(() => {
      setHolding(false);
      setRevealedSteps(1);
      onRevealLevelChange?.("hint");
    }, holdMs);
  }

  function cancelHold() {
    setHolding(false);
    if (holdTimerRef.current) {
      clearTimeout(holdTimerRef.current);
      holdTimerRef.current = null;
    }
  }

  function revealNextStep() {
    const next = Math.min(steps.length, revealedSteps + 1);
    setRevealedSteps(next);
    if (next > 0) onRevealLevelChange?.("hint");
  }

  function openFullAnswer() {
    setFullOpen(true);
    setConfirmingFull(false);
    onRevealLevelChange?.("full");
  }

  function reseal() {
    setRevealedSteps(0);
    setConfirmingFull(false);
    setFullOpen(false);
    onRevealLevelChange?.("sealed");
  }

  return (
    <section
      aria-label="答案遮罩区"
      data-testid="answer-seal-block"
      data-seal-state={fullOpen ? "full" : revealedSteps > 0 ? "hint" : "sealed"}
      className="space-y-3 rounded-card border border-line bg-surface p-4 shadow-card"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-text-2">
          <Lock size={13} aria-hidden="true" />
          {fullOpen
            ? "已展开完整参考答案（本轮计为非独立辅助练习）"
            : revealedSteps > 0
              ? `已展开 ${revealedSteps} / ${Math.max(1, steps.length)} 步提示`
              : "参考解析已封印 · 单击不会误触打开"}
        </span>
        {revealedSteps > 0 || fullOpen ? (
          <button
            type="button"
            onClick={reseal}
            className="inline-flex min-h-7 items-center gap-1 rounded-ctl px-2 text-xs text-text-3 hover:bg-surface-2 hover:text-text"
          >
            <EyeOff size={12} aria-hidden="true" />
            重新盖住
          </button>
        ) : null}
      </div>

      {revealedSteps === 0 && !fullOpen ? (
        <div className="rounded-panel border border-dashed border-line-strong bg-surface-2/80 px-4 py-5 text-center">
          <p className="select-none text-xs text-text-2">
            先自己试着推一步，再按住下方按钮 0.6 秒偷看第 1 条提示。
          </p>
          <div className="mt-3 flex flex-wrap items-center justify-center gap-2">
            <button
              type="button"
              data-testid="answer-seal-hold-btn"
              onPointerDown={startHold}
              onPointerUp={cancelHold}
              onPointerLeave={cancelHold}
              onPointerCancel={cancelHold}
              onKeyDown={event => {
                if ((event.key === " " || event.key === "Enter") && !event.repeat) {
                  event.preventDefault();
                  startHold();
                }
              }}
              onKeyUp={event => {
                if (event.key === " " || event.key === "Enter") {
                  cancelHold();
                }
              }}
              className={`inline-flex min-h-9 select-none items-center gap-1.5 rounded-ctl border px-3.5 text-xs font-medium transition-colors ${
                holding
                  ? "border-accent bg-accent-soft text-accent"
                  : "border-line-strong bg-surface text-text hover:bg-surface-2"
              }`}
            >
              <Eye size={13} aria-hidden="true" />
              {holding ? "继续按住…" : "长按 0.6 秒看第 1 条提示"}
            </button>
          </div>
        </div>
      ) : null}

      {revealedSteps > 0 && !fullOpen ? (
        <ol className="space-y-2 rounded-panel border border-line bg-surface-2/50 p-3 text-sm leading-6 text-text">
          {steps.slice(0, revealedSteps).map((step, index) => (
            <li key={index} className="flex gap-2">
              <span className="shrink-0 font-mono text-xs text-text-3">{index + 1}.</span>
              <div className="min-w-0 flex-1">
                <LearningProse text={step} />
              </div>
            </li>
          ))}
        </ol>
      ) : null}

      {fullOpen ? (
        <div
          data-testid="answer-seal-full-content"
          className="rounded-panel border border-line bg-bg p-3.5 text-sm leading-7 text-text"
        >
          <LearningProse text={finalAnswer} />
        </div>
      ) : null}

      {!fullOpen ? (
        <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
          {revealedSteps > 0 && revealedSteps < steps.length ? (
            <button
              type="button"
              data-testid="answer-seal-next-step"
              onClick={revealNextStep}
              className="inline-flex min-h-8 items-center gap-1 rounded-ctl border border-line bg-surface px-3 text-xs font-medium text-text hover:bg-surface-2"
            >
              <Plus size={12} aria-hidden="true" />
              再看 1 步
            </button>
          ) : <span />}

          {!confirmingFull ? (
            <button
              type="button"
              data-testid="answer-seal-request-full"
              onClick={() => setConfirmingFull(true)}
              className="inline-flex min-h-8 items-center gap-1 rounded-ctl px-2.5 text-xs text-text-3 hover:bg-surface-2 hover:text-text"
            >
              查看完整参考答案
            </button>
          ) : (
            <div className="flex flex-wrap items-center gap-2 rounded-ctl border border-warn/40 bg-warn-soft/50 px-3 py-1.5 text-xs">
              <span className="text-text-2">展开后本次作答将记为辅助练习，确认打开？</span>
              <button
                type="button"
                data-testid="answer-seal-confirm-full"
                onClick={openFullAnswer}
                className="rounded-ctl bg-ink px-2.5 py-1 font-medium text-on-ink"
              >
                确认展开
              </button>
              <button
                type="button"
                onClick={() => setConfirmingFull(false)}
                className="rounded-ctl px-2 py-1 text-text-2 hover:bg-surface-2"
              >
                先自己想
              </button>
            </div>
          )}
        </div>
      ) : null}
    </section>
  );
}
