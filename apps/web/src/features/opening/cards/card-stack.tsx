"use client";

import type { ReviewGrade } from "@aistudy/contracts";
import { Eye, RotateCcw } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { LearningProse } from "../assistant/learning-prose";
import { cardKeyboardBlocked, resolveCardShortcut } from "./card-shortcuts";

const faceClass = "card-face pointer-events-none [grid-area:1/1] grid min-w-0 gap-4 [&_a]:pointer-events-auto [&_pre]:pointer-events-auto [&_.katex-display]:pointer-events-auto";
const proseClass = "min-w-0 self-center text-sm font-medium leading-7 text-text [overflow-wrap:anywhere] [&_p]:whitespace-pre-wrap";

export function CardStack({ front, back, flipped, disabled, remaining, exiting = false, entering = false, exitDirection = "good", onFlip, onGrade }: { front: string; back: string; flipped: boolean; disabled: boolean; remaining: number; exiting?: boolean; entering?: boolean; exitDirection?: "again" | "good"; onFlip: () => void; onGrade: (grade: ReviewGrade) => void }) {
  const helpId = useId();
  const card = useRef<HTMLButtonElement>(null);
  // 背面只在真正翻开过之后才挂载：未揭示的答案不进入 DOM，避免直接查看或复制。
  // 换到下一张卡（front 变化）时自动复位，不会提前露出下一张的背面。
  const identity = `${front}\u0000${back}`;
  const [revealedFor, setRevealedFor] = useState(flipped ? identity : "");
  useEffect(() => { if (flipped) setRevealedFor(identity); }, [flipped, identity]);
  const revealed = flipped || revealedFor === identity;
  // 全局快捷键（Space 翻面、1-4 评分）：无需先点聚焦卡片，输入框/弹窗内由 cardKeyboardBlocked 自动屏蔽。
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || !card.current) return;
      const action = resolveCardShortcut(event, {
        flipped,
        disabled,
        blocked: cardKeyboardBlocked(card.current, event.target),
      });
      if (!action) return;
      event.preventDefault();
      if (action.kind === "flip") onFlip();
      else onGrade(action.grade);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [flipped, disabled, onFlip, onGrade]);
  // 4 档评分里只有「重来」走归堆抖动，其余按记得/困难/轻松向右上方掠出。
  const exitClass = exiting ? exitDirection === "again" ? "motion-safe:card-exit-again" : "motion-safe:card-exit-good" : "translate-x-0 opacity-100";
  return <div className="min-w-0 space-y-3">
    <div data-card-transition={exiting ? "exit" : entering ? "enter" : "idle"} data-exit-direction={exiting ? exitDirection : undefined} className="relative pb-2.5">
      {remaining > 1 ? <div aria-hidden="true" className={`glass pointer-events-none absolute inset-x-2.5 bottom-0 top-3 rounded-card opacity-75 ${exiting ? "motion-safe:deck-rise" : ""}`} /> : null}
      <div className={`card-flip-stage relative ${exitClass} ${entering && !exiting ? "motion-safe:animate-enter" : ""}`}>
        <div className={`card-flip glass relative grid min-h-[18rem] min-w-0 w-full gap-4 rounded-card p-6 text-left shadow-float transition-[border-color,box-shadow,transform] duration-200 hover:border-line-strong active:scale-[0.99] motion-reduce:active:scale-100 sm:p-7 ${flipped ? "rotate-y-180" : "rotate-y-0"}`}>
          <button ref={card} type="button" disabled={disabled} aria-label={flipped ? "显示卡片正面" : "显示卡片背面"} aria-pressed={flipped} aria-keyshortcuts={flipped ? "Space 1 2 3 4" : "Space"} aria-describedby={helpId} className="absolute inset-0 rounded-card focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:cursor-wait"
            onClick={event => { if (!disabled && !cardKeyboardBlocked(event.currentTarget, event.target)) onFlip(); }} />
          <div aria-hidden={flipped} inert={flipped} className={faceClass}>
            <span className="text-xs font-semibold text-accent">正面</span>
            <div className={proseClass}><LearningProse text={front} /></div>
            <span className="inline-flex items-center gap-2 text-xs text-text-2"><Eye size={15} aria-hidden />显示背面</span>
          </div>
          {revealed ? <div aria-hidden={!flipped} inert={!flipped} className={`${faceClass} rotate-y-180`}>
            <span className="text-xs font-semibold text-accent">背面</span>
            <div className={proseClass}><LearningProse text={back} /></div>
            <span className="inline-flex items-center gap-2 text-xs text-text-2"><RotateCcw size={15} aria-hidden />查看正面</span>
          </div> : null}
        </div>
      </div>
    </div>
    <p id={helpId} className="text-xs leading-6 text-text-3">空格翻面；揭示后按 1 重来、2 困难、3 记得、4 轻松。</p>
  </div>;
}
