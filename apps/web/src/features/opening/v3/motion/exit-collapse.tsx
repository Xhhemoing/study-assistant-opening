"use client";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { interactionMotionReduced } from "../../design/haptics";

type Phase = "in" | "leaving" | "collapsing" | "gone";

/** 两段式退场：先 150ms 左移微缩淡出（动作确认感），再 220ms 把行高折叠到 0，最后卸载。 */
const LEAVE_MS = 150;
const COLLAPSE_MS = 220;

/**
 * 待办完成 / 提案忽略等列表项的两段式离场（vibedesign.tips 014）。
 * 第一段 150ms 轻微左移 + 微缩 + 淡出，第二段 220ms `grid-rows-[1fr] → [0fr]` 折叠行高，
 * 下方内容随之平滑上移而不是瞬间跳变；减少动效时立即卸载，不排队。
 */
export function ExitCollapse({ open, children, className = "", onExited }: { open: boolean; children: ReactNode; className?: string; onExited?: () => void }) {
  const [phase, setPhase] = useState<Phase>(open ? "in" : "gone");
  const wasOpen = useRef(open);
  // 回调只在退场结束时触发一次：用 ref 避免不稳定的内联回调重启计时器。
  const exited = useRef(onExited);
  exited.current = onExited;
  useEffect(() => {
    if (open) { wasOpen.current = true; setPhase("in"); return; }
    if (!wasOpen.current) return;
    wasOpen.current = false;
    if (interactionMotionReduced()) { setPhase("gone"); exited.current?.(); return; }
    setPhase("leaving");
    const collapse = window.setTimeout(() => setPhase("collapsing"), LEAVE_MS);
    const done = window.setTimeout(() => { setPhase("gone"); exited.current?.(); }, LEAVE_MS + COLLAPSE_MS);
    return () => { window.clearTimeout(collapse); window.clearTimeout(done); };
  }, [open]);
  if (phase === "gone") return null;
  return (
    <div
      data-exit-phase={phase}
      className={`grid grid-rows-[1fr] transition-[grid-template-rows] duration-[220ms] ease-out-expo motion-reduce:transition-none data-[exit-phase=collapsing]:grid-rows-[0fr] ${className}`}
    >
      <div className="min-h-0 overflow-hidden">
        <div className={`transition-[opacity,transform] duration-150 ease-in motion-reduce:transition-none ${phase === "leaving" ? "pointer-events-none -translate-x-1.5 scale-[0.99] opacity-0" : "opacity-100"}`}>
          {children}
        </div>
      </div>
    </div>
  );
}
