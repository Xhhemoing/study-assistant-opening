"use client";

import { useEffect, useRef, type KeyboardEvent } from "react";
import { createRafSignal } from "./motion-tokens";
import { focusRing } from "./styles";

export interface ScrubbableVarProps {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  precision?: number;
  unit?: string;
  onScrub?: (transientValue: number) => void;
  onCommit?: (committedValue: number) => void;
  className?: string;
}

function clampStep(raw: number, min: number, max: number, step: number, precision: number): number {
  const clamped = Math.min(max, Math.max(min, raw));
  const snapped = Math.round((clamped - min) / step) * step + min;
  return Number(Math.min(max, Math.max(min, snapped)).toFixed(precision));
}

/**
 * Direct-manipulation scrubbable variable (KaTeX parameter / 408 step cursor).
 * Enforces Touch Slop (6px touch / 3px mouse), pan-y axis disambiguation,
 * pointercancel/Escape rollback, Shift 3x fine scrub, and 0 React commits mid-drag.
 */
export function ScrubbableVar({
  label,
  value,
  min,
  max,
  step = 1,
  precision = 0,
  unit = "",
  onScrub,
  onCommit,
  className = "",
}: ScrubbableVarProps) {
  const rootRef = useRef<HTMLSpanElement | null>(null);
  const valueRef = useRef<HTMLSpanElement | null>(null);
  const cfgRef = useRef({ min, max, step, precision, unit, onScrub, onCommit });
  cfgRef.current = { min, max, step, precision, unit, onScrub, onCommit };

  const emitScrubRef = useRef(false);
  const signalRef = useRef<ReturnType<typeof createRafSignal<number>> | null>(null);
  if (!signalRef.current) {
    signalRef.current = createRafSignal<number>(value, (next) => {
      const cfg = cfgRef.current;
      if (valueRef.current) valueRef.current.textContent = `${next.toFixed(cfg.precision)}${cfg.unit}`;
      if (rootRef.current) rootRef.current.setAttribute("aria-valuenow", String(next));
      if (emitScrubRef.current) cfg.onScrub?.(next);
    });
  }

  useEffect(() => {
    emitScrubRef.current = false;
    signalRef.current?.set(value);
  }, [value]);

  useEffect(() => {
    const el = rootRef.current;
    if (!el) return;

    let phase: "idle" | "pending" | "dragging" = "idle";
    let startX = 0;
    let startY = 0;
    let startVal = value;
    let lastEmittedVal = value;
    let pointerId = -1;
    let slopPx = 6;

    const cleanupDrag = () => {
      window.removeEventListener("keydown", onKeyDownGlobal);
      if (pointerId !== -1 && el.hasPointerCapture?.(pointerId)) {
        el.releasePointerCapture(pointerId);
      }
      pointerId = -1;
      el.removeAttribute("data-scrubbing");
    };

    const rollback = () => {
      if (phase === "idle") return;
      const wasDragging = phase === "dragging";
      phase = "idle";
      cleanupDrag();
      if (wasDragging) {
        lastEmittedVal = startVal;
        emitScrubRef.current = true;
        signalRef.current?.set(startVal);
      }
    };

    const onKeyDownGlobal = (event: globalThis.KeyboardEvent) => {
      if (event.key === "Escape" && phase === "dragging") {
        event.preventDefault();
        rollback();
      }
    };

    const onDown = (event: PointerEvent) => {
      if (event.pointerType === "mouse" && event.button !== 0) return;
      phase = "pending";
      startX = event.clientX;
      startY = event.clientY;
      startVal = signalRef.current?.get() ?? value;
      lastEmittedVal = startVal;
      pointerId = event.pointerId;
      slopPx = event.pointerType === "mouse" ? 3 : 6;
    };

    const onMove = (event: PointerEvent) => {
      if (phase === "idle" || event.pointerId !== pointerId) return;
      const dx = event.clientX - startX;
      const dy = event.clientY - startY;

      if (phase === "pending") {
        const absX = Math.abs(dx);
        const absY = Math.abs(dy);
        if (Math.hypot(absX, absY) < slopPx) return;
        if (absY > absX / 1.2) {
          phase = "idle";
          pointerId = -1;
          return;
        }
        phase = "dragging";
        el.setAttribute("data-scrubbing", "true");
        el.setPointerCapture?.(pointerId);
        window.addEventListener("keydown", onKeyDownGlobal);
      }

      const cfg = cfgRef.current;
      const pxPerStep = event.shiftKey ? 36 : 12;
      const effectiveDx = dx - Math.sign(dx) * slopPx;
      const stepsMoved = Math.round(effectiveDx / pxPerStep);
      const next = clampStep(startVal + stepsMoved * cfg.step, cfg.min, cfg.max, cfg.step, cfg.precision);
      if (next !== lastEmittedVal) {
        lastEmittedVal = next;
        if (typeof navigator !== "undefined" && typeof navigator.vibrate === "function") {
          navigator.vibrate(4);
        }
        emitScrubRef.current = true;
        signalRef.current?.set(next);
      }
    };

    const onUp = (event: PointerEvent) => {
      if (phase === "idle" || event.pointerId !== pointerId) return;
      const wasDragging = phase === "dragging";
      phase = "idle";
      cleanupDrag();
      if (wasDragging) {
        const committed = signalRef.current?.get() ?? startVal;
        cfgRef.current.onCommit?.(committed);
      }
    };

    const onCancel = (event: PointerEvent) => {
      if (event.pointerId !== pointerId) return;
      rollback();
    };

    el.addEventListener("pointerdown", onDown);
    el.addEventListener("pointermove", onMove, { passive: true });
    el.addEventListener("pointerup", onUp);
    el.addEventListener("pointercancel", onCancel);
    return () => {
      cleanupDrag();
      el.removeEventListener("pointerdown", onDown);
      el.removeEventListener("pointermove", onMove);
      el.removeEventListener("pointerup", onUp);
      el.removeEventListener("pointercancel", onCancel);
      signalRef.current?.cancel();
    };
  }, []);

  const handleKeyDown = (event: KeyboardEvent<HTMLSpanElement>) => {
    const cur = signalRef.current?.get() ?? value;
    const mult = event.shiftKey ? 10 : 1;
    let next: number | null = null;
    if (event.key === "ArrowRight" || event.key === "ArrowUp") next = clampStep(cur + step * mult, min, max, step, precision);
    else if (event.key === "ArrowLeft" || event.key === "ArrowDown") next = clampStep(cur - step * mult, min, max, step, precision);
    else if (event.key === "Home") next = min;
    else if (event.key === "End") next = max;
    if (next === null) return;
    event.preventDefault();
    emitScrubRef.current = false;
    signalRef.current?.set(next);
    onCommit?.(next);
  };

  return (
    <span
      ref={rootRef}
      role="slider"
      tabIndex={0}
      data-scrub-var=""
      aria-label={label}
      aria-valuemin={min}
      aria-valuemax={max}
      aria-valuenow={value}
      onKeyDown={handleKeyDown}
      className={[
        "inline-flex min-h-11 select-none touch-pan-y cursor-ew-resize items-center gap-1.5 rounded-t-sm border-b-2 border-dashed border-accent bg-surface-2 px-2.5 text-sm font-medium text-text tabular-nums transition-colors motion-reduce:transition-none",
        "[@media(hover:hover)_and_(pointer:fine)]:hover:bg-accent-soft data-[scrubbing=true]:border-solid data-[scrubbing=true]:bg-accent-soft",
        "[text-box:trim-both_cap_alphabetic]",
        focusRing,
        className,
      ].join(" ")}
    >
      <span className="text-xs text-text-2">{label}</span>
      <span ref={valueRef} className="font-mono font-semibold text-accent tabular-nums">
        {value.toFixed(precision)}
        {unit}
      </span>
    </span>
  );
}
