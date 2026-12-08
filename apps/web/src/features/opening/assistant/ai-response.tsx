"use client";

import { createContext, useId, useLayoutEffect, useRef, type ReactNode } from "react";
import { interactionMotionReduced } from "../design/haptics";
import { DotWave, ElapsedLabel, useElapsedSeconds } from "../v3/motion/feedback";

export const ReplyRevealEnabled = createContext(false);

/** Decoration only: every AI state also has plain text. */
export function AiSpark({ size = 20 }: { size?: number }) {
  const id = useId();
  return <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" className="shrink-0"><defs><linearGradient id={id} x1="0" y1="0" x2="1" y2="1"><stop stopColor="var(--color-ai-1)" /><stop offset=".5" stopColor="var(--color-ai-2)" /><stop offset="1" stopColor="var(--color-ai-3)" /></linearGradient></defs><path fill={`url(#${id})`} d="M12 1C13.5 8.5 15.5 10.5 23 12C15.5 13.5 13.5 15.5 12 23C10.5 15.5 8.5 13.5 1 12C8.5 10.5 10.5 8.5 12 1Z" /></svg>;
}

export function ThinkingText({ children = "正在思考…", elapsed = false }: { children?: ReactNode; elapsed?: boolean }) {
  const seconds = useElapsedSeconds(elapsed);
  return <p role="status" className="flex items-center gap-2 text-sm leading-6 text-text-2"><DotWave className="text-ai-2" /><span className="relative overflow-hidden">{children}<span aria-hidden="true" className="pointer-events-none absolute inset-0 -translate-x-full bg-linear-to-r from-transparent via-ai-2/15 to-transparent motion-safe:animate-shimmer motion-reduce:hidden" /></span>{elapsed ? <ElapsedLabel seconds={seconds} /> : null}</p>;
}

/** Display animation after a reply arrives; this does not simulate token streaming. */
export function StreamText({ children, busy = false, reveal = false }: { children: ReactNode; busy?: boolean; reveal?: boolean }) {
  const host = useRef<HTMLDivElement>(null);
  const finishReveal = useRef<() => void>(() => undefined);
  useLayoutEffect(() => {
    if (!reveal || busy) return;
    const blocks = Array.from(host.current?.querySelectorAll<HTMLElement>("[data-reply-text-group]") ?? []);
    if (!blocks.length) return;
    const clearClasses = () => blocks.forEach(block => block.classList.remove("opacity-0", "opacity-100"));
    if (interactionMotionReduced()) {
      blocks.forEach(block => block.classList.add("opacity-100"));
      return clearClasses;
    }
    // Only opacity classes change. The rendered text and selection stay in the same nodes.
    blocks.forEach(block => block.classList.add("opacity-0"));
    const show = (block: HTMLElement) => block.classList.replace("opacity-0", "opacity-100");
    let next = 0;
    const timer = window.setInterval(() => {
      show(blocks[next++]!);
      if (next === blocks.length) finish();
    }, 80);
    // Long answers never demand a long wait. Any interaction also reveals all.
    const finish = () => {
      window.clearInterval(timer);
      window.clearTimeout(deadline);
      blocks.slice(next).forEach(show);
      next = blocks.length;
    };
    finishReveal.current = finish;
    const deadline = window.setTimeout(finish, 2500);
    const preference = window.matchMedia?.("(prefers-reduced-motion: reduce)");
    const onPreference = () => { if (interactionMotionReduced()) finish(); };
    preference?.addEventListener?.("change", onPreference);
    const observer = new MutationObserver(onPreference);
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ["data-motion"] });
    return () => {
      finish();
      clearClasses();
      finishReveal.current = () => undefined;
      preference?.removeEventListener?.("change", onPreference);
      observer.disconnect();
    };
  }, [busy, reveal]);
  const showAll = () => finishReveal.current();
  return <ReplyRevealEnabled.Provider value={reveal}>
    <div ref={host} aria-busy={busy} onPointerDownCapture={showAll} onFocusCapture={showAll} onKeyDownCapture={showAll} className="prose-reveal font-reading text-[17px] leading-[30px] motion-safe:animate-enter">{children}</div>
  </ReplyRevealEnabled.Provider>;
}

export function ReplyCard({ children }: { children: ReactNode }) {
  return <div className="rounded-card border border-line bg-surface p-4 shadow-card">{children}</div>;
}
