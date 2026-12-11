"use client";

import { useCallback, useEffect, useRef, useState } from "react";

type InkStroke =
  | { kind: "ink"; pts: Array<{ x: number; y: number; w: number }> }
  | { kind: "divider"; y: number };

export type IpadInkCanvasProps = {
  leftHand: boolean;
  onToggleLeftHand: () => void;
  onToggleAsk: () => void;
  onExitIpadMode?: () => void;
  hasFirstErrorOverlay?: boolean;
  firstErrorStepNumber?: number | null;
  /** Optional revision-bound normalized [0..1000] bbox; vermilion arc is ONLY drawn when inkRevision matches. */
  firstErrorBbox?: Readonly<{ x0: number; y0: number; x1: number; y1: number; inkRevision: number }> | null;
};

/**
 * iPad Right-Slot HiDPI Web PointerEvents Handwriting Canvas (Conclusion #9 + Wave 9):
 * - Device-pixel-ratio sharp rendering with Apple Pencil pressure-sensitive stroke width.
 * - Pointer-ID-locked active stroke prevents palm/secondary touch from corrupting active pencil stroke.
 * - Full Undo/Redo stroke stacks + clean exit; never draws a fabricated red arc without bound coordinates.
 */
export function IpadInkCanvas({
  leftHand,
  onToggleLeftHand,
  onToggleAsk,
  onExitIpadMode,
  hasFirstErrorOverlay = false,
  firstErrorStepNumber = null,
  firstErrorBbox = null,
}: IpadInkCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const strokesRef = useRef<InkStroke[]>([]);
  const redoRef = useRef<InkStroke[]>([]);
  const activeStrokeRef = useRef<InkStroke | null>(null);
  const activePointerIdRef = useRef<number | null>(null);
  const activePointerTypeRef = useRef<string | null>(null);
  const [inkRevision, setInkRevision] = useState(0);
  const [strokeCount, setStrokeCount] = useState(0);
  const [redoCount, setRedoCount] = useState(0);
  const [fingerAllowed, setFingerAllowed] = useState(true);
  const [overlayDismissed, setOverlayDismissed] = useState(false);

  useEffect(() => {
    setOverlayDismissed(false);
  }, [hasFirstErrorOverlay]);

  const redraw = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    let ctx: CanvasRenderingContext2D | null = null;
    try {
      ctx = canvas.getContext("2d");
    } catch {
      return;
    }
    if (!ctx) return;
    const dpr = Math.min(2, typeof window !== "undefined" ? window.devicePixelRatio || 1 : 1);
    const cssW = Math.max(260, canvas.clientWidth || 520);
    const cssH = 340;
    const targetW = Math.round(cssW * dpr);
    const targetH = Math.round(cssH * dpr);
    if (canvas.width !== targetW || canvas.height !== targetH) {
      canvas.width = targetW;
      canvas.height = targetH;
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, cssW, cssH);

    // Subtle ruled porcelain paper lines using resolved semantic tokens (zero hardcoded color literals)
    const computed = typeof window !== "undefined" ? window.getComputedStyle(canvas) : null;
    const resolvedFallback = computed?.color || "";
    const inkColor = computed?.getPropertyValue("--color-ink").trim() || resolvedFallback;
    const lineColor = computed?.getPropertyValue("--color-line").trim() || resolvedFallback;
    const mutedColor = computed?.getPropertyValue("--color-text-3").trim() || resolvedFallback;

    ctx.save();
    ctx.strokeStyle = lineColor;
    ctx.lineWidth = 1;
    for (let y = 40; y < cssH; y += 40) {
      ctx.beginPath();
      ctx.moveTo(0, y + 0.5);
      ctx.lineTo(cssW, y + 0.5);
      ctx.stroke();
    }
    ctx.restore();

    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    for (const s of strokesRef.current) {
      if (s.kind === "divider") {
        ctx.save();
        ctx.strokeStyle = mutedColor;
        ctx.setLineDash([6, 6]);
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(16, s.y * cssH);
        ctx.lineTo(cssW - 16, s.y * cssH);
        ctx.stroke();
        ctx.restore();
        continue;
      }
      if (s.pts.length === 0) continue;
      ctx.strokeStyle = inkColor;
      if (s.pts.length === 1) {
        ctx.fillStyle = inkColor;
        ctx.beginPath();
        ctx.arc(s.pts[0]!.x * cssW, s.pts[0]!.y * cssH, s.pts[0]!.w * 0.5, 0, Math.PI * 2);
        ctx.fill();
        continue;
      }
      for (let i = 1; i < s.pts.length; i++) {
        const prev = s.pts[i - 1]!;
        const curr = s.pts[i]!;
        ctx.lineWidth = curr.w;
        ctx.beginPath();
        ctx.moveTo(prev.x * cssW, prev.y * cssH);
        ctx.lineTo(curr.x * cssW, curr.y * cssH);
        ctx.stroke();
      }
    }
    setStrokeCount(strokesRef.current.length);
    setRedoCount(redoRef.current.length);
  }, []);

  useEffect(() => {
    redraw();
    if (typeof window === "undefined") return;
    const onResize = () => redraw();
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, [redraw]);

  function normPt(e: React.PointerEvent<HTMLCanvasElement>) {
    const r = e.currentTarget.getBoundingClientRect();
    const penWidth =
      e.pointerType === "pen" && e.pressure > 0 ? Math.min(4.2, 1.4 + e.pressure * 2.4) : 2.3;
    return {
      x: Math.min(1, Math.max(0, (e.clientX - r.left) / Math.max(1, r.width))),
      y: Math.min(1, Math.max(0, (e.clientY - r.top) / Math.max(1, r.height))),
      w: penWidth,
    };
  }

  // Dot Wave 9 R2 P1 #3/#4: Apple Pencil preempts accidental active palm touch; every mutation bumps inkRevision.
  function bumpInkRevision() {
    setInkRevision(r => r + 1);
    setOverlayDismissed(true);
  }

  function handlePointerDown(e: React.PointerEvent<HTMLCanvasElement>) {
    if (!fingerAllowed && e.pointerType === "touch") return;
    if (activePointerIdRef.current !== null) {
      if (e.pointerType === "pen" && activePointerTypeRef.current === "touch") {
        // Preempt resting palm touch and roll back its accidental stroke immediately
        if (activeStrokeRef.current) {
          const idx = strokesRef.current.indexOf(activeStrokeRef.current);
          if (idx >= 0) strokesRef.current.splice(idx, 1);
        }
        activeStrokeRef.current = null;
      } else {
        return;
      }
    }
    activePointerIdRef.current = e.pointerId;
    activePointerTypeRef.current = e.pointerType;
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // ignore synthetic pointer events
    }
    bumpInkRevision();
    redoRef.current = [];
    const stroke: InkStroke = { kind: "ink", pts: [normPt(e)] };
    activeStrokeRef.current = stroke;
    strokesRef.current.push(stroke);
    redraw();
  }

  function handlePointerMove(e: React.PointerEvent<HTMLCanvasElement>) {
    if (e.pointerId !== activePointerIdRef.current) return;
    if (!activeStrokeRef.current || activeStrokeRef.current.kind !== "ink") return;
    activeStrokeRef.current.pts.push(normPt(e));
    redraw();
  }

  function finishStroke(e: React.PointerEvent<HTMLCanvasElement>, rollback: boolean) {
    if (e.pointerId !== activePointerIdRef.current) return;
    activePointerIdRef.current = null;
    activePointerTypeRef.current = null;
    if (rollback && activeStrokeRef.current) {
      const idx = strokesRef.current.indexOf(activeStrokeRef.current);
      if (idx >= 0) strokesRef.current.splice(idx, 1);
    }
    activeStrokeRef.current = null;
    redraw();
  }

  return (
    <div data-testid="ipad-ink-canvas" className="space-y-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <strong className="text-read font-semibold text-text">iPad 手写草稿区</strong>
        <div className="flex flex-wrap gap-1.5">
          <button
            type="button"
            aria-pressed={leftHand}
            onClick={onToggleLeftHand}
            className={`min-h-9 rounded-[8px] border px-2.5 text-ui font-medium focus-visible:outline-2 focus-visible:outline-focus-ring ${
              leftHand ? "border-indigo bg-indigo-soft text-indigo" : "border-line-strong bg-surface text-text hover:bg-surface-2"
            }`}
          >
            左手镜像
          </button>
          <button
            type="button"
            onClick={onToggleAsk}
            className="min-h-9 rounded-[8px] border border-line-strong bg-surface px-2.5 text-ui font-medium text-text hover:bg-surface-2 focus-visible:outline-2 focus-visible:outline-focus-ring"
          >
            问这道题
          </button>
          {onExitIpadMode ? (
            <button
              type="button"
              onClick={onExitIpadMode}
              className="min-h-9 rounded-[8px] border border-line bg-surface px-2.5 text-ui font-medium text-text-2 hover:bg-surface-2 hover:text-text focus-visible:outline-2 focus-visible:outline-focus-ring"
            >
              退出手写
            </button>
          ) : null}
        </div>
      </div>

      <div className="overflow-hidden rounded-[8px] border border-line-strong bg-surface">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line bg-surface-2 px-2.5 py-2">
          <button
            type="button"
            aria-pressed={!fingerAllowed}
            onClick={() => setFingerAllowed(v => !v)}
            className="min-h-9 rounded-[6px] border border-line-strong bg-surface px-2.5 text-ui text-text-2 hover:text-text focus-visible:outline-2 focus-visible:outline-focus-ring"
          >
            {fingerAllowed ? "笔/触控均可写" : "仅 Apple Pencil 落笔"}
          </button>
          <div className="flex flex-wrap gap-1.5">
            <button
              type="button"
              disabled={strokeCount === 0}
              onClick={() => {
                const popped = strokesRef.current.pop();
                if (popped) {
                  redoRef.current.push(popped);
                  bumpInkRevision();
                }
                redraw();
              }}
              className="min-h-9 rounded-[6px] border border-line-strong bg-surface px-2.5 text-ui font-medium text-text hover:bg-surface-2 disabled:opacity-45 focus-visible:outline-2 focus-visible:outline-focus-ring"
            >
              撤一笔
            </button>
            <button
              type="button"
              disabled={redoCount === 0}
              onClick={() => {
                const next = redoRef.current.pop();
                if (next) {
                  strokesRef.current.push(next);
                  bumpInkRevision();
                }
                redraw();
              }}
              className="min-h-9 rounded-[6px] border border-line-strong bg-surface px-2.5 text-ui font-medium text-text hover:bg-surface-2 disabled:opacity-45 focus-visible:outline-2 focus-visible:outline-focus-ring"
            >
              重做
            </button>
            <button
              type="button"
              onClick={() => {
                redoRef.current = [];
                const count = strokesRef.current.filter(s => s.kind === "divider").length;
                strokesRef.current.push({ kind: "divider", y: 0.25 + ((count * 0.22) % 0.65) });
                bumpInkRevision();
                redraw();
              }}
              className="min-h-9 rounded-[6px] border border-line-strong bg-surface px-2.5 text-ui font-medium text-text hover:bg-surface-2 focus-visible:outline-2 focus-visible:outline-focus-ring"
            >
              分步线
            </button>
            <button
              type="button"
              disabled={strokeCount === 0}
              onClick={() => {
                strokesRef.current = [];
                redoRef.current = [];
                bumpInkRevision();
                redraw();
              }}
              className="min-h-9 rounded-[6px] px-2 text-ui text-text-2 underline decoration-line-strong underline-offset-4 hover:text-text disabled:opacity-45 focus-visible:outline-2 focus-visible:outline-focus-ring"
            >
              清空
            </button>
          </div>
        </div>

        <div className="relative bg-surface">
          {hasFirstErrorOverlay && !overlayDismissed && !firstErrorBbox && typeof firstErrorStepNumber === "number" ? (
            <div
              role="status"
              data-testid="ipad-step-only-notice"
              className="border-b border-line bg-bg px-3 py-1.5 text-ui font-medium text-vermilion"
            >
              核对定位到第 {firstErrorStepNumber} 步有误（未绑定手写坐标前不在画布上强画红圈）
            </div>
          ) : null}
          <canvas
            ref={canvasRef}
            width={520}
            height={340}
            aria-label="手写草稿画布"
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={e => finishStroke(e, false)}
            onPointerCancel={e => finishStroke(e, true)}
            className="block h-[340px] w-full cursor-crosshair touch-none"
          />
          {hasFirstErrorOverlay && !overlayDismissed && firstErrorBbox && firstErrorBbox.inkRevision === inkRevision ? (
            <svg
              viewBox="0 0 1000 1000"
              preserveAspectRatio="none"
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 h-full w-full"
            >
              <rect
                x={Math.max(12, firstErrorBbox.x0)}
                y={Math.max(12, firstErrorBbox.y0)}
                width={Math.max(60, firstErrorBbox.x1 - firstErrorBbox.x0)}
                height={Math.max(48, firstErrorBbox.y1 - firstErrorBbox.y0)}
                rx={28}
                fill="var(--color-vermilion-wash)"
                stroke="var(--color-vermilion)"
                strokeWidth="7"
                className="vermilion-arc-draw"
              />
            </svg>
          ) : null}
        </div>
      </div>

      <p className="text-ui text-text-3">
        已记录 {strokeCount} 笔（支持压感与高清屏；切去「问这道题」再回来笔迹不会丢失；误触自动防掌压回滚）
      </p>
    </div>
  );
}
