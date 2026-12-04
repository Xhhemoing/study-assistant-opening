"use client";

import { useEffect, useId, useRef, useState } from "react";
import { DisclosureChevron, formatElapsed } from "../v3/motion/feedback";

export type ThinkingProcessPanelProps = {
  /** True while the assistant turn is still running. */
  active: boolean;
  /** True once visible answer text has started arriving. */
  hasAnswerText: boolean;
  /** Dynamic phase label emitted by the worker. */
  phase?: string;
  /** Fallback pending copy when no worker phase has arrived yet. */
  fallbackLabel?: string;
  /** Live or retained reasoning/thinking text. */
  thinking?: string;
  /** Preserved elapsed duration in seconds when rendering a finished turn. */
  initialElapsedSeconds?: number;
  /** Reports elapsed seconds so the parent list can retain duration after completion. */
  onElapsedChange?: (seconds: number) => void;
  /** Optional handler to stop a slow/stalled turn after 15s wait without wiping partial output. */
  onStop?: () => void;
};

function phaseLabel(
  phase: string | undefined,
  hasAnswerText: boolean,
  hasThinking: boolean,
  fallbackLabel?: string,
): string {
  if (phase === "thinking") return hasThinking ? "正在深度思考…" : (fallbackLabel ?? "正在思考与组织回答…");
  if (phase === "answering") return "正在输出回答…";
  if (phase) return phase;
  return hasAnswerText ? "正在回答…" : (fallbackLabel ?? "正在思考…");
}

export function ThinkingProcessPanel({
  active,
  hasAnswerText,
  phase,
  fallbackLabel,
  thinking,
  initialElapsedSeconds = 0,
  onElapsedChange,
  onStop,
}: ThinkingProcessPanelProps) {
  const contentId = useId();
  const bodyRef = useRef<HTMLDivElement>(null);
  const stickToBottom = useRef(true);
  const startedAtRef = useRef<number | null>(active ? Date.now() - initialElapsedSeconds * 1000 : null);
  const elapsedRef = useRef(initialElapsedSeconds);
  const onElapsedChangeRef = useRef(onElapsedChange);
  onElapsedChangeRef.current = onElapsedChange;
  const prevHasAnswerRef = useRef(hasAnswerText);
  const prevActiveRef = useRef(active);

  const [elapsedSeconds, setElapsedSeconds] = useState(initialElapsedSeconds);
  const [thinkingSeconds, setThinkingSeconds] = useState<number | null>(
    active && !hasAnswerText ? null : initialElapsedSeconds,
  );
  const [userOverride, setUserOverride] = useState<"open" | "closed" | null>(null);

  const hasThinking = Boolean(thinking?.trim());

  useEffect(() => {
    if (!active) {
      startedAtRef.current = null;
      return;
    }
    if (startedAtRef.current === null) {
      startedAtRef.current = Date.now() - elapsedRef.current * 1000;
    }
    const tick = () => {
      if (startedAtRef.current === null) return;
      const next = Math.max(0, (Date.now() - startedAtRef.current) / 1000);
      elapsedRef.current = next;
      setElapsedSeconds(next);
      onElapsedChangeRef.current?.(next);
    };
    const timer = window.setInterval(tick, 200);
    return () => window.clearInterval(timer);
  }, [active]);

  useEffect(() => {
    const answerJustStarted = !prevHasAnswerRef.current && hasAnswerText;
    const justFinished = prevActiveRef.current && !active;
    if (answerJustStarted || justFinished) {
      setThinkingSeconds(previous => previous ?? elapsedSeconds);
      setUserOverride(null);
    }
    prevHasAnswerRef.current = hasAnswerText;
    prevActiveRef.current = active;
  }, [active, hasAnswerText, elapsedSeconds]);

  const defaultExpanded = active && !hasAnswerText && hasThinking;
  const isExpanded = hasThinking
    ? userOverride === "open"
      ? true
      : userOverride === "closed"
        ? false
        : defaultExpanded
    : false;

  useEffect(() => {
    if (!isExpanded || !active || !stickToBottom.current) return;
    const node = bodyRef.current;
    if (node) node.scrollTop = node.scrollHeight;
  }, [thinking, isExpanded, active]);

  if (!active && !hasThinking) return null;

  const livePhaseLabel = phaseLabel(phase, hasAnswerText, hasThinking, fallbackLabel);
  const isStalled = active && elapsedSeconds >= 15;

  if (!hasThinking) {
    return (
      <div className="mb-2.5 space-y-1.5">
        <div
          role="status"
          data-thinking-panel="true"
          data-thinking-state={hasAnswerText ? "answering" : "phase"}
          className="inline-flex h-9 max-h-9 max-w-full items-center gap-2 rounded-pill border border-line bg-surface-2/70 px-3 text-xs leading-5 text-text-2"
        >
          <span
            aria-hidden="true"
            className="size-2 shrink-0 rounded-full bg-ai-2 motion-safe:animate-pulse motion-reduce:animate-none"
          />
          <span className="truncate font-medium text-text-2">{livePhaseLabel}</span>
          <span aria-hidden="true" className="shrink-0 tabular-nums text-text-3">
            {formatElapsed(elapsedSeconds)}
          </span>
        </div>
        {isStalled ? (
          <div
            data-testid="thinking-stalled-choice"
            className="flex flex-wrap items-center gap-2 rounded-ctl border border-warn/40 bg-warn-soft/50 px-3 py-1.5 text-xs text-text-2"
          >
            <span>当前连接响应较慢，仍在等待回复…</span>
            {onStop ? (
              <button
                type="button"
                onClick={onStop}
                className="rounded-ctl border border-line bg-surface px-2 py-0.5 font-medium text-text hover:bg-surface-2"
              >
                停止等待
              </button>
            ) : null}
          </div>
        ) : null}
      </div>
    );
  }

  const collapsedSummaryMode = !active || hasAnswerText;
  const displaySeconds = collapsedSummaryMode ? (thinkingSeconds ?? elapsedSeconds) : elapsedSeconds;
  const durationText = formatElapsed(displaySeconds);
  const toggleTitle = collapsedSummaryMode
    ? `思考过程 · 已用 ${durationText}`
    : livePhaseLabel;

  return (
    <section
      aria-label="思考过程"
      data-thinking-panel="true"
      data-thinking-state={active ? (hasAnswerText ? "answering" : "thinking") : "complete"}
      className="mb-2.5 rounded-card border border-line bg-surface-2/60 text-xs text-text-2"
    >
      <span className="sr-only" role="status">{active ? livePhaseLabel : ""}</span>
      <button
        type="button"
        aria-expanded={isExpanded}
        aria-controls={contentId}
        onClick={() => setUserOverride(isExpanded ? "closed" : "open")}
        className="flex h-9 max-h-9 w-full items-center justify-between gap-3 rounded-card px-3 text-left transition-colors duration-150 hover:bg-surface-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring motion-reduce:transition-none"
      >
        <span className="flex min-w-0 items-center gap-2">
          <span
            aria-hidden="true"
            className={
              active
                ? "size-2 shrink-0 rounded-full bg-ai-2 motion-safe:animate-pulse motion-reduce:animate-none"
                : "size-2 shrink-0 rounded-full bg-text-3/60"
            }
          />
          <span className="truncate font-medium text-text-2">{toggleTitle}</span>
          {!collapsedSummaryMode ? (
            <span aria-hidden="true" className="shrink-0 tabular-nums text-text-3">
              {durationText}
            </span>
          ) : active && hasAnswerText ? (
            <span className="shrink-0 text-text-3">{`· ${livePhaseLabel}`}</span>
          ) : null}
        </span>
        <span className="flex shrink-0 items-center gap-1 text-text-3">
          <span>{isExpanded ? "收起" : "展开"}</span>
          <DisclosureChevron open={isExpanded} />
        </span>
      </button>
      {isExpanded ? (
        <div
          id={contentId}
          ref={bodyRef}
          data-thinking-content="true"
          onScroll={(event) => {
            const node = event.currentTarget;
            stickToBottom.current = node.scrollHeight - node.scrollTop - node.clientHeight < 32;
          }}
          className="max-h-48 overflow-y-auto overscroll-contain border-t border-line/70 px-3 py-2.5 whitespace-pre-wrap break-words text-xs leading-6 text-text-2"
        >
          {thinking}
        </div>
      ) : null}
      {isStalled ? (
        <div
          data-testid="thinking-stalled-choice"
          className="flex flex-wrap items-center justify-between gap-2 border-t border-warn/30 bg-warn-soft/40 px-3 py-1.5 text-xs text-text-2"
        >
          <span>当前连接响应较慢，仍在等待回复…</span>
          {onStop ? (
            <button
              type="button"
              onClick={onStop}
              className="rounded-ctl border border-line bg-surface px-2 py-0.5 font-medium text-text hover:bg-surface-2"
            >
              停止等待
            </button>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
