"use client";

import { useEffect, useRef, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import { X } from "lucide-react";
import { MOTION_TIMING, resolveAdaptiveDuration } from "./motion-tokens";
import { focusRing } from "./styles";

export interface ShojiRailProps {
  open: boolean;
  onOpenChange?: (nextOpen: boolean) => void;
  main: ReactNode;
  aside: ReactNode;
  asideTitle: string;
  mainLang?: string;
  mainClassName?: string;
  shiftMainOnOpen?: boolean;
  className?: string;
}

function rubberBand(distance: number): number {
  return Math.sign(distance) * (1 - 1 / (Math.abs(distance) / 120 + 1)) * 44;
}

/**
 * Zero-reflow Shoji companion rail:
 * - Main reading column stays locked at max-w-[64ch] with overflow-anchor:auto & compositor-only shift.
 * - Aside panel stays mounted with data-state + inert for C1 mid-flight reversal.
 * - Restores trigger focus on close (zero Task Resumption Lag), isolates scroll (overscroll-y-contain),
 *   grounds surfaces with Contact+Ambient shadow + 1px Beveled Edge, and supports mobile Hysteresis drag-dismiss.
 */
export function ShojiRail({
  open,
  onOpenChange,
  main,
  aside,
  asideTitle,
  mainLang,
  mainClassName = "max-w-[64ch]",
  shiftMainOnOpen = true,
  className = "",
}: ShojiRailProps) {
  const asideRef = useRef<HTMLElement | null>(null);
  const closeBtnRef = useRef<HTMLButtonElement | null>(null);
  const triggerRef = useRef<HTMLElement | null>(null);
  const lastToggleRef = useRef(0);
  const prevOpenRenderRef = useRef(open);
  const prevOpenEffectRef = useRef(open);
  const durationRef = useRef<number>(MOTION_TIMING.shojiEnterMs);
  const dragRef = useRef({ active: false, pointerId: -1, startY: 0, startTime: 0, lastDy: 0 });

  if (prevOpenRenderRef.current !== open) {
    prevOpenRenderRef.current = open;
    const now = Date.now();
    if (!open) {
      // Closing / mid-flight reversal always preserves a smooth symmetrical exit curve
      durationRef.current = MOTION_TIMING.shojiEnterMs;
    } else {
      durationRef.current = resolveAdaptiveDuration(lastToggleRef, MOTION_TIMING.shojiEnterMs, now);
    }
  }

  useEffect(() => {
    let rafId = 0;
    if (!prevOpenEffectRef.current && open) {
      triggerRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      rafId = window.setTimeout(() => closeBtnRef.current?.focus({ preventScroll: true }), 260);
    } else if (prevOpenEffectRef.current && !open) {
      const target = triggerRef.current;
      triggerRef.current = null;
      if (target?.isConnected) {
        target.focus({ preventScroll: true });
      }
    }
    prevOpenEffectRef.current = open;
    return () => {
      if (rafId) window.clearTimeout(rafId);
    };
  }, [open]);

  useEffect(() => {
    if (!open || !onOpenChange) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onOpenChange(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onOpenChange]);

  const onHeaderPointerDown = (event: ReactPointerEvent<HTMLElement>) => {
    if (!open || (typeof window !== "undefined" && window.innerWidth >= 768)) return;
    if ((event.target as HTMLElement)?.closest("button")) return;
    dragRef.current = { active: true, pointerId: event.pointerId, startY: event.clientY, startTime: performance.now(), lastDy: 0 };
    event.currentTarget.setPointerCapture?.(event.pointerId);
    if (asideRef.current) asideRef.current.style.transitionDuration = "0ms";
  };

  const onHeaderPointerMove = (event: ReactPointerEvent<HTMLElement>) => {
    const drag = dragRef.current;
    if (!drag.active || event.pointerId !== drag.pointerId || !asideRef.current) return;
    const dy = event.clientY - drag.startY;
    drag.lastDy = dy;
    const visualY = dy < 0 ? rubberBand(dy) : dy;
    asideRef.current.style.transform = `translate3d(0, ${visualY}px, 0)`;
  };

  const finishHeaderDrag = (event: ReactPointerEvent<HTMLElement>, cancelled: boolean) => {
    const drag = dragRef.current;
    if (!drag.active || event.pointerId !== drag.pointerId) return;
    drag.active = false;
    if (event.currentTarget.hasPointerCapture?.(drag.pointerId)) {
      event.currentTarget.releasePointerCapture(drag.pointerId);
    }
    if (asideRef.current) {
      asideRef.current.style.transform = "";
      asideRef.current.style.transitionDuration = `${durationRef.current}ms`;
    }
    if (!cancelled) {
      const dt = Math.max(performance.now() - drag.startTime, 16);
      const velocity = drag.lastDy / dt;
      if (drag.lastDy > 80 || velocity > 0.4) {
        onOpenChange?.(false);
      }
    }
  };

  const timingStyle = {
    transitionDuration: `${durationRef.current}ms`,
    transitionTimingFunction: "cubic-bezier(0.22, 1, 0.36, 1)",
  };

  return (
    <div className={`relative w-full overflow-x-clip bg-bg text-text ${className}`}>
      <main
        lang={mainLang}
        data-reading-anchor=""
        style={timingStyle}
        className={`mx-auto w-full ${mainClassName} [overflow-anchor:auto] px-4 py-6 will-change-transform transition-transform motion-reduce:transition-none ${
          open && shiftMainOnOpen ? "lg:[transform:translate3d(-148px,0,0)]" : "[transform:translate3d(0,0,0)]"
        }`}
      >
        {main}
      </main>

      <button
        type="button"
        tabIndex={-1}
        aria-hidden="true"
        onClick={() => onOpenChange?.(false)}
        className={`fixed inset-0 z-20 cursor-default border-0 bg-ink/12 p-0 will-change-[opacity] transition-opacity duration-200 motion-reduce:transition-none ${
          open ? "opacity-100 pointer-events-auto" : "opacity-0 pointer-events-none"
        }`}
      />

      <aside
        ref={asideRef}
        data-shoji-panel=""
        data-craft-panel=""
        data-state={open ? "open" : "closed"}
        aria-label={asideTitle}
        aria-hidden={!open}
        inert={!open ? true : undefined}
        style={timingStyle}
        className={[
          "fixed z-30 flex flex-col bg-surface text-text border-line [contain:layout_style_paint] will-change-[transform,opacity]",
          "shadow-[0_4px_14px_-4px_rgb(24_26_25/.14)]",
          "transition-[transform,opacity] motion-reduce:transition-none",
          "md:inset-y-4 md:right-4 md:w-[312px] md:rounded-card md:border md:border-line-strong",
          "max-md:inset-x-0 max-md:bottom-0 max-md:max-h-[62dvh] max-md:rounded-t-panel max-md:border-t",
          open
            ? "[transform:translate3d(0,0,0)] opacity-100 pointer-events-auto"
            : "md:[transform:translate3d(106%,0,0)] max-md:[transform:translate3d(0,104%,0)] opacity-0 pointer-events-none",
        ].join(" ")}
      >
        <header
          onPointerDown={onHeaderPointerDown}
          onPointerMove={onHeaderPointerMove}
          onPointerUp={(e) => finishHeaderDrag(e, false)}
          onPointerCancel={(e) => finishHeaderDrag(e, true)}
          className="flex items-center justify-between border-b border-line px-4 py-3 max-md:touch-none"
        >
          <h2 className="text-sm font-semibold tracking-tight text-text">{asideTitle}</h2>
          <button
            ref={closeBtnRef}
            type="button"
            data-shoji-close=""
            data-craft-close=""
            aria-label={`收起${asideTitle}`}
            onClick={() => onOpenChange?.(false)}
            className={`inline-flex min-h-11 min-w-11 items-center justify-center rounded-ctl text-text-2 transition-colors [@media(hover:hover)_and_(pointer:fine)]:hover:bg-surface-2 [@media(hover:hover)_and_(pointer:fine)]:hover:text-text motion-reduce:transition-none ${focusRing}`}
          >
            <X size={18} strokeWidth={1.75} aria-hidden="true" />
          </button>
        </header>
        <div
          style={{ transitionDelay: open ? `${MOTION_TIMING.contentDelayMs}ms` : "0ms" }}
          className={`min-h-0 flex-1 overflow-y-auto overscroll-y-contain px-4 py-4 transition-opacity duration-150 motion-reduce:transition-none ${
            open ? "opacity-100" : "opacity-0"
          }`}
        >
          {aside}
        </div>
      </aside>
    </div>
  );
}
