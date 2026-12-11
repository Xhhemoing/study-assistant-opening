"use client";

import { useRef, useState, type PointerEvent } from "react";
import { CornerUpLeft, Loader2, ShieldAlert, X } from "lucide-react";
import type { FormulaPeekCard, WorkbenchAssistKind } from "../workbench-contract";

export type DogEarTheoremPeekProps = {
  disabled?: boolean;
  canEarnSolid: boolean;
  assistKind: WorkbenchAssistKind;
  peeking: boolean;
  peekCard: FormulaPeekCard | null;
  followUpProblemId: string | null;
  onConfirmPeel: () => Promise<void>;
  onClosePeel: () => void;
};

/**
 * V20 Whole-Paper CLS=0 Physical SVG Dog-Ear Theorem Peek:
 * - Mounted physically at the TOP-RIGHT corner of the closed-book exam paper (strictly away from submit/typing thumbs).
 * - Fixed single activation path (pointer drag >=52px suppresses trailing synthetic click — zero double-toggle!).
 * - Confirmation & Theorem Sheet render as anchored absolute overlays over the fixed paper footprint -> CLS = 0!
 * - ATOMIC SERVER-FIRST INTERLOCK: General theorem text ONLY mounts after HTTP 200 confirms `formula_lookup`
 *   AND atomically persists the +48h retest hook (Escape dismisses overlay only, never escapes ○ or retest!).
 */
export function DogEarTheoremPeek({
  disabled = false,
  canEarnSolid,
  assistKind,
  peeking,
  peekCard,
  followUpProblemId,
  onConfirmPeel,
  onClosePeel,
}: DogEarTheoremPeekProps) {
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [logging, setLogging] = useState(false);
  const [dragPx, setDragPx] = useState(0);
  const dragOriginRef = useRef<{ x: number; y: number } | null>(null);
  const suppressNextClickRef = useRef(false);

  const cornerScale = Math.min(1.65, 1 + dragPx * 0.008);
  const isDragging = dragPx > 2;

  async function triggerServerPeek() {
    if (logging || disabled) return;
    setLogging(true);
    try {
      await onConfirmPeel();
      setConfirmOpen(false);
    } finally {
      setLogging(false);
      setDragPx(0);
    }
  }

  function handleActivateCorner() {
    if (disabled || logging) return;
    if (peekCard && !canEarnSolid) {
      void triggerServerPeek();
    } else {
      setConfirmOpen(v => !v);
    }
  }

  function onPointerDown(e: PointerEvent<HTMLButtonElement>) {
    if (disabled || logging) return;
    dragOriginRef.current = { x: e.clientX, y: e.clientY };
    e.currentTarget.setPointerCapture?.(e.pointerId);
  }

  function onPointerMove(e: PointerEvent<HTMLButtonElement>) {
    if (!dragOriginRef.current) return;
    const dx = Math.max(0, dragOriginRef.current.x - e.clientX);
    const dy = Math.max(0, e.clientY - dragOriginRef.current.y);
    setDragPx(Math.min(110, Math.hypot(dx, dy)));
  }

  function onPointerUp() {
    if (!dragOriginRef.current) return;
    const pulled = dragPx >= 48;
    dragOriginRef.current = null;
    setDragPx(0);
    if (pulled) {
      suppressNextClickRef.current = true;
      handleActivateCorner();
    }
  }

  return (
    <>
      {/* Top-Right Geometric Folded Paper Dog-Ear Trigger */}
      {!peeking ? (
        <div
          data-testid="dog-ear-corner"
          className="absolute right-0 top-0 z-10 flex items-start gap-2"
        >
          <span className="mt-2.5 hidden text-micro text-text-3 sm:inline">
            {assistKind === "formula_lookup" ? "○ 已看公式 · 再掀开" : "卡住了？掀开右上角看公式（记 ○）"}
          </span>
          <button
            type="button"
            disabled={disabled || logging}
            data-testid="corner-peel-lookup-btn"
            aria-label="掀开右上纸角查看通用定理"
            aria-expanded={confirmOpen}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            onPointerCancel={() => {
              dragOriginRef.current = null;
              setDragPx(0);
            }}
            onClick={() => {
              if (suppressNextClickRef.current) {
                suppressNextClickRef.current = false;
                return;
              }
              handleActivateCorner();
            }}
            style={{ transform: `scale(${cornerScale})`, transformOrigin: "top right" }}
            className={`group relative block size-12 cursor-pointer overflow-hidden rounded-bl-[10px] focus-visible:outline-2 focus-visible:outline-focus-ring disabled:opacity-50 ${
              isDragging ? "" : "transition-transform duration-150"
            }`}
          >
            <svg viewBox="0 0 64 64" aria-hidden="true" className="size-full">
              <defs>
                <linearGradient id="v20-flap-grad" x1="0" y1="0" x2="1" y2="1">
                  <stop offset="0%" stopColor="var(--color-studio-elevated)" />
                  <stop offset="55%" stopColor="var(--color-studio-paper)" />
                  <stop offset="100%" stopColor="var(--color-studio-well)" />
                </linearGradient>
              </defs>
              {/* Layer 1: Revealed underside theorem paper corner */}
              <polygon points="0,0 64,0 64,64" fill="var(--color-studio-well)" />
              <line x1="26" y1="14" x2="54" y2="14" stroke="var(--color-studio-pine)" strokeWidth="1.6" strokeOpacity="0.72" />
              <line x1="36" y1="24" x2="54" y2="24" stroke="currentColor" strokeWidth="1.2" strokeOpacity="0.35" />
              {/* Layer 2: Soft crease shadow under folded triangle */}
              <polygon points="0,0 64,64 6,58" fill="rgb(0 0 0 / 0.08)" />
              {/* Layer 3: Geometrically true 45-degree folded corner flap */}
              <polygon
                points="0,0 64,64 0,64"
                fill="url(#v20-flap-grad)"
                stroke="var(--color-line-strong)"
                strokeWidth="0.9"
                strokeOpacity="0.45"
              />
            </svg>
          </button>
        </div>
      ) : null}

      {/* CLS=0 Anchored Overlay Confirmation Popover (ZERO layout displacement of exam paper!) */}
      {confirmOpen && !peeking ? (
        <div
          role="region"
          aria-label="掀角查通用定理确认"
          data-testid="corner-peel-confirm-box"
          className="v19-elevated v20-ink-settle absolute inset-x-4 top-3 z-20 rounded-[14px] p-4 sm:left-auto sm:right-4 sm:w-[430px]"
        >
          <div className="flex items-start gap-2.5">
            <ShieldAlert size={16} aria-hidden="true" className="mt-0.5 shrink-0 text-warn" />
            <div className="min-w-0 flex-1 space-y-2">
              <p className="text-ui font-semibold text-text">
                确认掀开书角，只查看通用定理与适用条件？
              </p>
              <p className="text-cap leading-relaxed text-text-2">
                仅显示原版教材通用定理，绝不含本题代入或答案。确认后会先记为{" "}
                <strong className="text-warn">○ 查过公式</strong>（草稿原地冻结不动），并自动排入 48 小时后的 90 秒闭卷换数重测追回 ●。
              </p>
              <div className="flex flex-wrap items-center gap-3 pt-1">
                <button
                  type="button"
                  disabled={logging}
                  data-testid="corner-peel-confirm-btn"
                  onClick={() => void triggerServerPeek()}
                  className="inline-flex min-h-10 items-center gap-1.5 rounded-pill bg-studio-pine px-4 text-cap font-semibold text-studio-on-pine transition-opacity hover:opacity-90 disabled:opacity-50"
                >
                  {logging ? <Loader2 size={13} className="animate-spin" aria-hidden="true" /> : null}
                  <span>{logging ? "正在记录并翻开…" : "掀开看通用公式（本题记 ○）"}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmOpen(false)}
                  className="min-h-10 px-1 text-cap font-medium text-text-2 underline underline-offset-4 hover:text-text"
                >
                  再自己想想（保 ●）
                </button>
              </div>
            </div>
          </div>
        </div>
      ) : null}

      {/* CLS=0 Back-Page Theorem Sheet Overlay: STRICTLY mounted only after server 200 confirms `peekCard` */}
      {peeking && peekCard ? (
        <aside
          aria-label="题中溯学通用定理页"
          data-testid="corner-peel-sheet"
          className="v19-elevated v20-ink-settle absolute inset-x-4 top-3 z-20 rounded-[14px] p-5 sm:inset-x-8"
        >
          <div className="v19-hair-b flex flex-wrap items-center justify-between gap-2 pb-2.5">
            <div className="flex flex-wrap items-center gap-2">
              <span
                data-testid="formula-lookup-badge"
                className="rounded-pill bg-warn-soft px-2.5 py-0.5 text-cap font-semibold text-warn"
              >
                ○ 查过公式 · 草稿已冻结
              </span>
              <span className="font-serif text-read font-semibold text-text">{peekCard.title}</span>
            </div>
            <button
              type="button"
              aria-label="合页继续做题"
              onClick={onClosePeel}
              className="inline-flex size-10 items-center justify-center rounded-pill text-text-2 hover:bg-studio-well hover:text-text"
            >
              <X size={16} aria-hidden="true" />
            </button>
          </div>

          <div className="mt-3 space-y-2.5">
            <div className="v19-well overflow-x-auto px-4 py-3 font-[family-name:var(--font-math)] text-[16px] font-medium text-text">
              {peekCard.generalFormula}
            </div>
            <p className="text-ui leading-relaxed text-text-2">
              <strong className="text-text">适用前提：</strong>
              {peekCard.conditions}
            </p>
            <p className="border-l-2 border-l-warn pl-3 text-cap leading-relaxed text-text">
              <strong>高频红线：</strong>
              {peekCard.pitfall}
            </p>
            <p className="text-cap leading-relaxed text-text-3">
              出处：{peekCard.citation} — “{peekCard.excerpt}”
            </p>
          </div>

          <div className="v19-hair-t mt-4 flex flex-wrap items-center justify-between gap-2 pt-3">
            <span className="text-cap text-text-2">
              {followUpProblemId
                ? "已记录：48 小时冷却后将推送 1 道 90 秒换数同款题追回 ●。"
                : "仅展示教材通用定理，不含本题具体答案。"}
            </span>
            <button
              type="button"
              data-testid="corner-peel-close-btn"
              onClick={onClosePeel}
              className="inline-flex min-h-10 items-center gap-1.5 rounded-pill bg-studio-pine px-4 text-ui font-semibold text-studio-on-pine transition-opacity hover:opacity-90"
            >
              <CornerUpLeft size={14} aria-hidden="true" />
              <span>收起公式，继续做题</span>
            </button>
          </div>
        </aside>
      ) : null}

      {/* Quiet status strip after closing peel so honest ○ badge stays visible */}
      {!peeking && assistKind === "formula_lookup" ? (
        <div className="mb-3">
          <span
            data-testid="formula-lookup-badge"
            className="inline-flex items-center gap-1.5 text-cap font-medium text-warn"
          >
            <span>○ 已查过通用定理 · 48h 冷却后 90 秒换数同款追回 ●</span>
          </span>
        </div>
      ) : null}
    </>
  );
}
