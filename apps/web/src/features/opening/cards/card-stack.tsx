"use client";

import type { ReviewGrade } from "@aistudy/contracts";
import { Eye, Lightbulb, RotateCcw } from "lucide-react";
import { useCallback, useEffect, useId, useRef } from "react";
import { cardKeyboardBlocked, resolveCardShortcut, type CardShortcutEvent } from "./card-shortcuts";
import { MathProse } from "../practice/math1/math1-formula-text";

export function CardStack({
  front,
  back,
  flipped,
  disabled,
  remaining,
  exiting = false,
  exitGrade = null,
  entering = false,
  hint,
  hintVisible = false,
  canGrade = true,
  canPrev = false,
  canNext = false,
  announcement = "",
  onFlip,
  onGrade,
  onToggleHint,
  onNavigate,
}: {
  front: string;
  back: string;
  flipped: boolean;
  disabled: boolean;
  remaining: number;
  exiting?: boolean;
  exitGrade?: ReviewGrade | null;
  entering?: boolean;
  hint?: string | null;
  hintVisible?: boolean;
  canGrade?: boolean;
  canPrev?: boolean;
  canNext?: boolean;
  announcement?: string;
  onFlip: () => void;
  onGrade: (grade: ReviewGrade) => void;
  onToggleHint?: () => void;
  onNavigate?: (direction: "next" | "prev") => void;
}) {
  const helpId = useId();
  const hintId = useId();
  const card = useRef<HTMLButtonElement>(null);
  const restoreKeyboardFocus = useRef(false);
  const gradeEnabled = Boolean(flipped && canGrade);
  const hintEnabled = Boolean(!flipped && hint && onToggleHint);
  const nextEnabled = Boolean(canNext && onNavigate);
  const prevEnabled = Boolean(canPrev && onNavigate);

  useEffect(() => {
    if (disabled || !restoreKeyboardFocus.current) return;
    restoreKeyboardFocus.current = false;
    if (document.activeElement === document.body || document.activeElement === card.current) card.current?.focus();
  }, [disabled]);

  const dispatchShortcut = useCallback((native: CardShortcutEvent, target: EventTarget | null): boolean => {
    const element = card.current;
    if (!element || disabled) return false;
    const blocked = cardKeyboardBlocked(element, target, { key: native.key });
    const action = resolveCardShortcut(native, {
      flipped,
      disabled,
      blocked,
      hasHint: hintEnabled,
      canNext: nextEnabled,
      canPrev: prevEnabled,
    });
    if (!action) return false;
    if (action.kind === "flip") onFlip();
    else if (action.kind === "grade") {
      if (!canGrade) return false;
      restoreKeyboardFocus.current = true;
      onGrade(action.grade);
    }
    else if (action.kind === "hint") onToggleHint?.();
    else onNavigate?.(action.direction);
    return true;
  }, [canGrade, disabled, flipped, hintEnabled, nextEnabled, prevEnabled, onFlip, onGrade, onToggleHint, onNavigate]);

  useEffect(() => {
    const onWindowKeyDown = (event: KeyboardEvent) => {
      const element = card.current;
      if (!element) return;
      // Card-targeted events are handled in React onKeyDown to prevent duplicate dispatch.
      if (event.target instanceof Node && element.contains(event.target)) return;
      if (dispatchShortcut(event, event.target)) event.preventDefault();
    };
    window.addEventListener("keydown", onWindowKeyDown);
    return () => window.removeEventListener("keydown", onWindowKeyDown);
  }, [dispatchShortcut]);

  const keyShortcuts = [
    "Space",
    "Enter",
    ...(gradeEnabled ? ["1", "2", "3", "4"] : []),
    ...(hintEnabled ? ["H"] : []),
    ...(nextEnabled ? ["J"] : []),
    ...(prevEnabled ? ["K"] : []),
  ].join(" ");

  const exitClass = exiting
    ? exitGrade === "again"
      ? "motion-safe:card-exit-again opacity-0"
      : "motion-safe:card-exit-good -translate-x-12 opacity-0"
    : "translate-x-0 opacity-100";

  return <div className="min-w-0 space-y-3">
    <div className="card-flip-stage">
      <div
        data-card-transition={exiting ? "exit" : entering ? "enter" : "idle"}
        data-card-face={flipped ? "back" : "front"}
        className={`relative pb-2 transition-[transform,opacity] duration-200 motion-reduce:transition-none motion-reduce:animate-none ${remaining > 1 ? "stacked-deck" : ""} ${exitClass} ${entering && !exiting ? "motion-safe:deck-rise" : ""}`}
      >
        <button
          ref={card}
          type="button"
          disabled={disabled}
          aria-label={flipped ? "显示卡片正面" : "显示卡片背面"}
          aria-pressed={flipped}
          aria-keyshortcuts={keyShortcuts}
          aria-describedby={helpId}
          className={`card-flip relative grid min-h-[18rem] min-w-0 w-full gap-5 rounded-card border p-6 text-left shadow-card transition-[background-color,border-color,box-shadow,transform] duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:ring-offset-2 focus-visible:ring-offset-surface disabled:cursor-wait motion-reduce:transition-none ${flipped
            ? "border-accent/40 bg-accent-soft/45 backdrop-blur-md reduced-transparency:bg-surface reduced-transparency:backdrop-none hover:border-accent/60"
            : "desk-sheet border-line-strong hover:border-text-3/60"}`}
          onClick={event => { if (!disabled && !cardKeyboardBlocked(event.currentTarget, event.target)) onFlip(); }}
          onKeyDown={event => {
            const native = event.nativeEvent;
            if (event.key === " " || ((native.isComposing || native.keyCode === 229) && event.key === "Enter")) event.preventDefault();
            if (dispatchShortcut(native, event.target)) event.preventDefault();
          }}
        >
          <span className="flex items-center justify-between gap-2">
            <span className={`inline-flex items-center rounded-pill px-2.5 py-0.5 text-xs font-semibold ${flipped ? "bg-accent-soft text-accent ring-1 ring-inset ring-accent/25" : "bg-surface-2 text-text-2 ring-1 ring-inset ring-line-strong"}`}>
              {flipped ? "背面" : "正面"}
            </span>
            <span className="inline-flex items-center gap-1.5 text-xs text-text-2">
              {flipped ? <RotateCcw size={14} aria-hidden="true" /> : <Eye size={14} aria-hidden="true" />}
              <span>{flipped ? "查看正面" : "显示背面"}</span>
              <kbd aria-hidden="true" className="kbd-cap hidden sm:inline-flex">Space</kbd>
            </span>
          </span>
          <span key={flipped ? "back" : "front"} className="min-w-0 self-center whitespace-pre-wrap text-base font-medium leading-7 text-text [overflow-wrap:anywhere] motion-safe:animate-text-in motion-reduce:animate-none">
            <MathProse text={flipped ? back : front} />
          </span>
          <span className="text-xs text-text-3">
            {flipped ? (canGrade ? "核对完成后选择下方回忆程度" : "这张卡片本次已记录回忆情况") : "先在心里回忆，再翻面核对"}
          </span>
        </button>
      </div>
    </div>
    {hintEnabled ? (
      <div className="space-y-2">
        <button
          type="button"
          disabled={disabled}
          aria-expanded={hintVisible}
          aria-controls={hintVisible ? hintId : undefined}
          aria-keyshortcuts="H"
          onClick={onToggleHint}
          className="keycap inline-flex min-h-9 items-center gap-1.5 rounded-ctl px-3 text-xs font-medium text-text-2 hover:text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:ring-offset-2 focus-visible:ring-offset-surface disabled:pointer-events-none disabled:opacity-50 motion-reduce:transition-none"
        >
          <Lightbulb size={14} aria-hidden="true" className={hintVisible ? "text-warn" : "text-text-2"} />
          <span>{hintVisible ? "收起线索" : "看一点线索"}</span>
          <kbd aria-hidden="true" className="kbd-cap hidden sm:inline-flex">H</kbd>
        </button>
        {hintVisible ? (
          <p id={hintId} className="rounded-ctl border border-warn/30 bg-warn-soft/75 px-3.5 py-2.5 text-xs leading-6 text-text reduced-transparency:bg-warn-soft motion-safe:animate-enter motion-reduce:animate-none">
            {hint}
          </p>
        ) : null}
      </div>
    ) : null}
    <p id={helpId} className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-xs leading-6 text-text-3">
      <span className="inline-flex items-center gap-1"><kbd aria-hidden="true" className="kbd-cap">Space</kbd>/<kbd aria-hidden="true" className="kbd-cap">↵</kbd>翻面</span>
      {canGrade ? <span className="inline-flex items-center gap-1"><kbd aria-hidden="true" className="kbd-cap">1</kbd>–<kbd aria-hidden="true" className="kbd-cap">4</kbd>翻面后选择，确认后保存</span> : null}
      {hintEnabled ? <span className="inline-flex items-center gap-1"><kbd aria-hidden="true" className="kbd-cap">H</kbd>线索</span> : null}
      {nextEnabled || prevEnabled ? <span className="inline-flex items-center gap-1"><kbd aria-hidden="true" className="kbd-cap">K</kbd>/<kbd aria-hidden="true" className="kbd-cap">J</kbd>切换卡片</span> : null}
    </p>
    <p className="sr-only" role="status" aria-live="polite" aria-atomic="true">{announcement}</p>
  </div>;
}
