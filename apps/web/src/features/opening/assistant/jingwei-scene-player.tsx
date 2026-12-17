"use client";

import {
  buildSafeCurveSvgPath,
  evalSafeCurve,
  simulatePageReplacement,
  type JingweiScene,
} from "@aistudy/jingwei";
import { ChevronLeft, ChevronRight, FileText, Pause, Play, RotateCcw } from "lucide-react";
import { useEffect, useId, useMemo, useState } from "react";

const PLOT = { x: 56, y: 26, w: 472, h: 232 };
const TRANSITION_STYLE = {
  transition: "opacity 320ms cubic-bezier(0.22, 1, 0.36, 1), transform 320ms cubic-bezier(0.22, 1, 0.36, 1), stroke-dashoffset 320ms cubic-bezier(0.22, 1, 0.36, 1)",
} as const;

function estimateCharWidth(ch: string, fontSize: number): number {
  return /[\u2e80-\uffff]/.test(ch) ? fontSize : fontSize * 0.58;
}

/** Deterministic width-aware SVG text wrapper (max 2 lines) so labels never overflow 144px boxes. */
function wrapSvgLabel(text: string, maxWidthPx: number, fontSize: number): string[] {
  const lines: string[] = [];
  let buf = "";
  let w = 0;
  for (const ch of text) {
    const cw = estimateCharWidth(ch, fontSize);
    if (w + cw > maxWidthPx && buf.length > 0) {
      lines.push(buf);
      if (lines.length === 2) {
        const prev = lines[1]!;
        lines[1] = prev.length > 1 ? `${prev.slice(0, -1)}…` : "…";
        return lines;
      }
      buf = ch;
      w = cw;
    } else {
      buf += ch;
      w += cw;
    }
  }
  if (buf) lines.push(buf);
  return lines.length ? lines : [text];
}

type FrameInfo = { caption: string; label?: string };

function deriveFrames(scene: JingweiScene): FrameInfo[] {
  if (scene.kind === "memory_frames") {
    const sim = simulatePageReplacement({
      capacity: scene.capacity,
      policy: scene.policy,
      sequence: scene.sequence,
      captions: scene.captions,
    });
    if (scene.steps?.length) {
      return scene.steps.map((s) => {
        const matched = sim[Math.min(s.cursor, sim.length - 1)]!;
        return { caption: s.caption || matched.caption, label: `访问 ${matched.page} · ${matched.status}` };
      });
    }
    return sim.map((s) => ({ caption: s.caption, label: `访问 ${s.page} · ${s.status}` }));
  }
  return scene.steps.map((s) => ({ caption: s.caption }));
}

function GridCancelStage({ scene, stepIdx }: { scene: Extract<JingweiScene, { kind: "grid_cancel" }>; stepIdx: number }) {
  const phase = scene.steps[stepIdx]?.phase ?? "subdivide";
  const n = scene.grid_n;
  const size = 220;
  const ox = 170;
  const oy = 36;
  const cell = size / n;

  const showInner = phase === "subdivide" || phase === "pair_highlight" || phase === "cancel_inner";
  const innerCancelled = phase === "cancel_inner" || phase === "boundary_only";
  const outerFocus = phase === "boundary_only";

  const cells: Array<{ r: number; c: number; cx: number; cy: number }> = [];
  for (let r = 0; r < n; r += 1) {
    for (let c = 0; c < n; c += 1) {
      cells.push({ r, c, cx: ox + c * cell + cell / 2, cy: oy + r * cell + cell / 2 });
    }
  }

  return (
    <g>
      {/* Outer boundary loop */}
      <rect
        x={ox}
        y={oy}
        width={size}
        height={size}
        rx={6}
        fill="none"
        stroke="var(--color-accent, currentColor)"
        strokeWidth={outerFocus ? 3.2 : 1.8}
        opacity={outerFocus ? 1 : 0.45}
        style={TRANSITION_STYLE}
      />
      {/* Internal grid edges */}
      {Array.from({ length: n - 1 }, (_, i) => {
        const pos = (i + 1) * cell;
        const isPair = phase === "pair_highlight" && i === 0;
        const op = phase === "boundary_only" ? 0.1 : innerCancelled ? 0.24 : isPair ? 1 : 0.45;
        return (
          <g key={i} style={TRANSITION_STYLE} opacity={op}>
            <line
              x1={ox + pos}
              y1={oy}
              x2={ox + pos}
              y2={oy + size}
              stroke={innerCancelled || isPair ? "var(--color-warn, #b45309)" : "currentColor"}
              strokeWidth={isPair ? 2.6 : 1.5}
              strokeDasharray={innerCancelled ? "5 4" : undefined}
            />
            <line
              x1={ox}
              y1={oy + pos}
              x2={ox + size}
              y2={oy + pos}
              stroke={innerCancelled ? "var(--color-warn, #b45309)" : "currentColor"}
              strokeWidth={1.5}
              strokeDasharray={innerCancelled ? "5 4" : undefined}
            />
          </g>
        );
      })}
      {/* Cell counter-clockwise circulation arcs */}
      {cells.map(({ r, c, cx, cy }) => {
        const rArc = cell * 0.26;
        const highlightPair = phase === "pair_highlight" && r === 0 && (c === 0 || c === 1);
        const op = phase === "boundary_only" ? 0.14 : highlightPair ? 1 : showInner ? 0.72 : 0.2;
        return (
          <g key={`${r}-${c}`} opacity={op} style={TRANSITION_STYLE}>
            <circle
              cx={cx}
              cy={cy}
              r={rArc}
              fill="none"
              stroke="var(--color-accent, currentColor)"
              strokeWidth={highlightPair ? 2.2 : 1.5}
              strokeDasharray={`${(rArc * 4.7).toFixed(1)} ${(rArc * 1.6).toFixed(1)}`}
            />
            <polygon
              points={`${cx + rArc - 3},${cy - 4} ${cx + rArc + 4},${cy - 1} ${cx + rArc - 2},${cy + 4}`}
              fill="var(--color-accent, currentColor)"
            />
          </g>
        );
      })}
      {/* Opposing arrow indicator on highlighted shared edge */}
      {phase === "pair_highlight" || phase === "cancel_inner" ? (
        <g opacity={phase === "cancel_inner" ? 0.35 : 1} style={TRANSITION_STYLE}>
          <line x1={ox + cell - 6} y1={oy + cell * 0.72} x2={ox + cell - 6} y2={oy + cell * 0.28} stroke="var(--color-warn, #b45309)" strokeWidth={2.2} />
          <line x1={ox + cell + 6} y1={oy + cell * 0.28} x2={ox + cell + 6} y2={oy + cell * 0.72} stroke="var(--color-accent, #2563eb)" strokeWidth={2.2} />
        </g>
      ) : null}
      {/* Legend on right safe margin */}
      <g fontSize="15" fill="currentColor" opacity={0.78}>
        <text x={412} y={76} fontWeight="600">外边界：保留</text>
        <text x={412} y={108} opacity={innerCancelled ? 0.9 : 0.55}>内共享边：抵消</text>
        <text x={412} y={140} opacity={0.6}>{`${n}x${n} 微元剖分`}</text>
      </g>
    </g>
  );
}

function CurveProbeStage({ scene, stepIdx }: { scene: Extract<JingweiScene, { kind: "curve_probe" }>; stepIdx: number }) {
  const clipId = useId();
  const step = scene.steps[stepIdx] ?? scene.steps[0]!;
  const activeSet = new Set(step.active_ids);
  const contextSet = new Set(step.context_ids);
  const [xMin, xMax] = scene.domain;
  const [yMin, yMax] = scene.y_range;
  const toX = (x: number) => PLOT.x + ((x - xMin) / (xMax - xMin)) * PLOT.w;
  const toY = (y: number) => PLOT.y + ((yMax - y) / (yMax - yMin)) * PLOT.h;
  const axisY = Math.min(PLOT.y + PLOT.h, Math.max(PLOT.y, toY(0)));
  const axisX = Math.min(PLOT.x + PLOT.w, Math.max(PLOT.x, toX(0)));

  return (
    <g>
      <defs>
        <clipPath id={clipId}>
          <rect x={PLOT.x} y={PLOT.y} width={PLOT.w} height={PLOT.h} />
        </clipPath>
      </defs>
      {/* Axes */}
      <g stroke="currentColor" opacity={0.22} strokeWidth={1}>
        <line x1={PLOT.x} y1={axisY} x2={PLOT.x + PLOT.w} y2={axisY} />
        <line x1={axisX} y1={PLOT.y} x2={axisX} y2={PLOT.y + PLOT.h} />
      </g>
      <g fontSize="15" fill="currentColor" opacity={0.55}>
        <text x={PLOT.x + PLOT.w - 4} y={axisY - 6} textAnchor="end">x</text>
        <text x={axisX + 8} y={PLOT.y + 14}>y</text>
      </g>
      {/* Curves */}
      <g clipPath={`url(#${clipId})`}>
        {scene.curves.map((curve) => {
          const isActive = activeSet.has(curve.id);
          const isContext = contextSet.has(curve.id);
          const op = isActive ? 1 : isContext ? 0.35 : 0.1;
          const d = buildSafeCurveSvgPath(curve, scene.domain, scene.y_range, PLOT);
          const stroke =
            curve.role === "overlay_accent"
              ? "var(--color-accent, #2563eb)"
              : curve.role === "overlay_dashed"
                ? "var(--color-warn, #b45309)"
                : "currentColor";
          return (
            <path
              key={curve.id}
              d={d}
              fill="none"
              stroke={stroke}
              strokeWidth={isActive ? 2.6 : 1.7}
              strokeDasharray={curve.role === "overlay_dashed" ? "6 4" : undefined}
              opacity={op}
              style={TRANSITION_STYLE}
            />
          );
        })}
      </g>
      {/* Probes */}
      {scene.probes.map((probe, idx) => {
        const curve = scene.curves.find((c) => c.id === probe.curve_id);
        if (!curve) return null;
        const y = evalSafeCurve(curve, probe.at_x);
        if (!Number.isFinite(y) || y < yMin || y > yMax) return null;
        const px = toX(probe.at_x);
        const py = toY(y);
        const isActive = activeSet.has(probe.id);
        const isContext = contextSet.has(probe.id);
        const op = isActive ? 1 : isContext ? 0.38 : 0;
        const labelY = Math.max(PLOT.y + 18, py - 14 - (idx % 2) * 20);
        return (
          <g key={probe.id} opacity={op} style={TRANSITION_STYLE}>
            {probe.type === "vertical_gap" && probe.compare_id ? (() => {
              const other = scene.curves.find((c) => c.id === probe.compare_id);
              const oy = other ? evalSafeCurve(other, probe.at_x) : Number.NaN;
              if (!Number.isFinite(oy) || oy < yMin || oy > yMax) return null;
              return (
                <line
                  x1={px}
                  y1={py}
                  x2={px}
                  y2={toY(oy)}
                  stroke="var(--color-warn, #b45309)"
                  strokeWidth={2.2}
                  strokeDasharray="4 3"
                />
              );
            })() : null}
            <circle
              cx={px}
              cy={py}
              r={5.5}
              fill={probe.type === "hole" ? "var(--color-surface, transparent)" : "var(--color-accent, currentColor)"}
              stroke="var(--color-accent, currentColor)"
              strokeWidth={2}
            />
            {probe.label ? (
              <text x={Math.min(PLOT.x + PLOT.w - 8, Math.max(PLOT.x + 8, px))} y={labelY} textAnchor="middle" fontSize="15" fontWeight="600" fill="currentColor">
                {probe.label}
              </text>
            ) : null}
          </g>
        );
      })}
    </g>
  );
}

function MemoryFramesStage({ scene, stepIdx }: { scene: Extract<JingweiScene, { kind: "memory_frames" }>; stepIdx: number }) {
  const sim = useMemo(
    () => simulatePageReplacement({ capacity: scene.capacity, policy: scene.policy, sequence: scene.sequence, captions: scene.captions }),
    [scene.capacity, scene.policy, scene.sequence, scene.captions],
  );
  const targetCursor = scene.steps?.length
    ? Math.min(scene.steps[stepIdx]?.cursor ?? 0, sim.length - 1)
    : Math.min(stepIdx, sim.length - 1);
  const frame = sim[targetCursor] ?? sim[0]!;

  const seqW = Math.min(38, 500 / Math.max(scene.sequence.length, 1));
  const seqStartX = 280 - (scene.sequence.length * seqW) / 2;
  const gap = 14;
  const slotW = (460 - (scene.capacity - 1) * gap) / scene.capacity;
  const slotStartX = 50;

  return (
    <g>
      {/* Access sequence ribbon */}
      {scene.sequence.map((tok, i) => {
        const active = i === targetCursor;
        const past = i < targetCursor;
        return (
          <g key={`${i}-${tok}`} opacity={active ? 1 : past ? 0.42 : 0.2} style={TRANSITION_STYLE}>
            <rect
              x={seqStartX + i * seqW + 2}
              y={active ? 22 : 26}
              width={seqW - 4}
              height={active ? 38 : 32}
              rx={6}
              fill={active ? "var(--color-accent, currentColor)" : "var(--color-surface-2, transparent)"}
              fillOpacity={active ? 0.16 : 1}
              stroke={active ? "var(--color-accent, #2563eb)" : "currentColor"}
              strokeOpacity={active ? 1 : 0.25}
              strokeWidth={active ? 2 : 1}
            />
            <text
              x={seqStartX + i * seqW + seqW / 2}
              y={active ? 47 : 47}
              textAnchor="middle"
              fontSize="16"
              fontWeight={active ? "700" : "500"}
              fill="currentColor"
            >
              {tok}
            </text>
          </g>
        );
      })}
      {/* Physical frame slots */}
      {frame.slots.map((val, idx) => {
        const isFocus = idx === frame.focusSlot;
        const sx = slotStartX + idx * (slotW + gap);
        const stroke = isFocus
          ? frame.status === "HIT"
            ? "var(--color-accent, #16a34a)"
            : frame.status === "EVICT"
              ? "var(--color-warn, #b45309)"
              : "var(--color-accent, #2563eb)"
          : "currentColor";
        return (
          <g key={idx} style={TRANSITION_STYLE}>
            <rect
              x={sx}
              y={104}
              width={slotW}
              height={102}
              rx={10}
              fill="var(--color-surface-2, transparent)"
              stroke={stroke}
              strokeOpacity={isFocus ? 1 : 0.28}
              strokeWidth={isFocus ? 2.6 : 1.2}
            />
            <text x={sx + slotW / 2} y={128} textAnchor="middle" fontSize="14" fill="currentColor" opacity={0.55}>
              {`框 ${idx + 1}`}
            </text>
            <text x={sx + slotW / 2} y={176} textAnchor="middle" fontSize="26" fontWeight="700" fill="currentColor" opacity={val ? 1 : 0.22}>
              {val ?? "空"}
            </text>
          </g>
        );
      })}
      {/* Status line */}
      <g fontSize="16" fontWeight="600" fill="currentColor">
        <text x={50} y={248}>
          {`${scene.policy} · 第 ${targetCursor + 1} 步：访问 ${frame.page} (${frame.status})`}
        </text>
        {frame.evicted ? (
          <text x={510} y={248} textAnchor="end" fill="var(--color-warn, #b45309)">
            {`淘汰页：${frame.evicted}`}
          </text>
        ) : null}
      </g>
    </g>
  );
}

function WaveTraceStage({ scene, stepIdx }: { scene: Extract<JingweiScene, { kind: "wave_trace" }>; stepIdx: number }) {
  const step = scene.steps[stepIdx] ?? scene.steps[0]!;
  const toX = (x: number) => PLOT.x + (x / scene.axes.x_max) * PLOT.w;
  const toY = (y: number) => PLOT.y + (1 - y / scene.axes.y_max) * PLOT.h;

  return (
    <g>
      <g stroke="currentColor" opacity={0.22} strokeWidth={1}>
        <line x1={PLOT.x} y1={PLOT.y + PLOT.h} x2={PLOT.x + PLOT.w} y2={PLOT.y + PLOT.h} />
        <line x1={PLOT.x} y1={PLOT.y} x2={PLOT.x} y2={PLOT.y + PLOT.h} />
      </g>
      <g fontSize="15" fill="currentColor" opacity={0.6}>
        <text x={PLOT.x + PLOT.w} y={PLOT.y + PLOT.h + 24} textAnchor="end">{scene.axes.x_label}</text>
        <text x={PLOT.x + 8} y={PLOT.y + 14}>{scene.axes.y_label}</text>
      </g>
      {scene.thresholds.map((th, idx) => {
        const ty = toY(th.y);
        return (
          <g key={idx} opacity={0.6}>
            <line x1={PLOT.x} y1={ty} x2={PLOT.x + PLOT.w} y2={ty} stroke="var(--color-warn, #b45309)" strokeDasharray="5 4" strokeWidth={1.3} />
            <text x={PLOT.x + PLOT.w - 4} y={ty - 6} textAnchor="end" fontSize="14" fill="var(--color-warn, #b45309)">{th.label}</text>
          </g>
        );
      })}
      {scene.series.map((s, sIdx) => {
        const visible = s.points.filter(([px]) => px <= step.reveal_to_x);
        if (visible.length < 2) return null;
        const d = visible
          .map(([px, py], i) => {
            const sx = toX(px);
            const sy = toY(py);
            if (i === 0) return `M${sx.toFixed(1)},${sy.toFixed(1)}`;
            if (scene.mode === "digital_pulse") {
              const prevY = toY(visible[i - 1]![1]);
              return `L${sx.toFixed(1)},${prevY.toFixed(1)} L${sx.toFixed(1)},${sy.toFixed(1)}`;
            }
            return `L${sx.toFixed(1)},${sy.toFixed(1)}`;
          })
          .join(" ");
        const lastPt = visible.at(-1)!;
        const stroke = sIdx === 0 ? "var(--color-accent, #2563eb)" : "var(--color-warn, #b45309)";
        return (
          <g key={s.id} style={TRANSITION_STYLE}>
            <path d={d} fill="none" stroke={stroke} strokeWidth={2.6} />
            <circle cx={toX(lastPt[0])} cy={toY(lastPt[1])} r={5} fill={stroke} />
          </g>
        );
      })}
    </g>
  );
}

function ConceptStageCanvas({ scene, stepIdx }: { scene: Extract<JingweiScene, { kind: "concept_stage" }>; stepIdx: number }) {
  const step = scene.steps[stepIdx] ?? scene.steps[0]!;
  const focusSet = new Set(step.focus_ids);
  const cancelSet = new Set(step.cancel_ids);
  const items = scene.items;

  // Deterministic zero-overlap layout (snake 2-row when pipeline_chain has 4..6 items)
  const positions = new Map<string, { x: number; y: number; w: number; h: number }>();
  if (scene.skeleton === "layered_stack") {
    const h = 40;
    const gap = 10;
    const startY = 150 - ((items.length * (h + gap) - gap) / 2);
    items.forEach((item, i) => positions.set(item.id, { x: 110, y: startY + i * (h + gap), w: 340, h }));
  } else if (scene.skeleton === "dual_compare") {
    const lefts = items.filter((it, idx) => (it.side ? it.side === "left" : idx % 2 === 0));
    const rights = items.filter((it, idx) => (it.side ? it.side === "right" : idx % 2 === 1));
    lefts.forEach((it, i) => positions.set(it.id, { x: 34, y: 46 + i * 74, w: 214, h: 54 }));
    rights.forEach((it, i) => positions.set(it.id, { x: 312, y: 46 + i * 74, w: 214, h: 54 }));
  } else {
    const boxW = 144;
    const boxH = 56;
    const cols = items.length <= 3 ? items.length : 3;
    const gapX = cols === 2 ? 96 : 36;
    const totalW = cols * boxW + (cols - 1) * gapX;
    const ox = (560 - totalW) / 2;
    const twoRows = items.length > 3;
    items.forEach((item, i) => {
      const row = twoRows && i >= 3 ? 1 : 0;
      const col = row === 0 ? i : 2 - (i - 3);
      positions.set(item.id, { x: ox + col * (boxW + gapX), y: twoRows ? (row === 0 ? 58 : 182) : 122, w: boxW, h: boxH });
    });
  }

  return (
    <g>
      {scene.links.map((link) => {
        const a = positions.get(link.from);
        const b = positions.get(link.to);
        if (!a || !b) return null;
        const isCancel = cancelSet.has(link.id);
        const isFocus = focusSet.has(link.id);
        const op = isFocus ? 1 : isCancel ? 0.24 : 0.35;
        return (
          <g key={link.id} opacity={op} style={TRANSITION_STYLE}>
            <line
              x1={a.x + a.w / 2}
              y1={a.y + a.h / 2}
              x2={b.x + b.w / 2}
              y2={b.y + b.h / 2}
              stroke={isCancel ? "var(--color-warn, #b45309)" : isFocus ? "var(--color-accent, #2563eb)" : "currentColor"}
              strokeWidth={isFocus ? 2.4 : 1.4}
              strokeDasharray={isCancel ? "5 4" : undefined}
            />
          </g>
        );
      })}
      {items.map((item) => {
        const pos = positions.get(item.id)!;
        const isFocus = focusSet.has(item.id);
        const isCancel = cancelSet.has(item.id);
        const op = isFocus ? 1 : isCancel ? 0.25 : 0.42;
        const wrapped = wrapSvgLabel(item.label, pos.w - 16, 15);
        const twoLine = wrapped.length > 1;
        return (
          <g key={item.id} opacity={op} style={TRANSITION_STYLE}>
            <rect
              x={pos.x}
              y={pos.y}
              width={pos.w}
              height={pos.h}
              rx={8}
              fill="var(--color-surface-2, transparent)"
              stroke={isCancel ? "var(--color-warn, #b45309)" : isFocus ? "var(--color-accent, #2563eb)" : "currentColor"}
              strokeOpacity={isFocus || isCancel ? 1 : 0.35}
              strokeWidth={isFocus ? 2.4 : 1.2}
              strokeDasharray={isCancel ? "5 4" : undefined}
            />
            <text
              x={pos.x + pos.w / 2}
              y={pos.y + (twoLine ? 22 : item.sub ? 25 : 33)}
              textAnchor="middle"
              fontSize="15"
              fontWeight="600"
              fill="currentColor"
            >
              {wrapped.map((line, li) => (
                <tspan key={li} x={pos.x + pos.w / 2} dy={li === 0 ? 0 : 19}>
                  {line}
                </tspan>
              ))}
            </text>
            {item.sub && !twoLine ? (
              <text x={pos.x + pos.w / 2} y={pos.y + 45} textAnchor="middle" fontSize="13" fill="currentColor" opacity={0.68}>
                {wrapSvgLabel(item.sub, pos.w - 16, 13)[0]}
              </text>
            ) : null}
          </g>
        );
      })}
    </g>
  );
}

/**
 * Zero-dependency Kyoto-paper lightweight stepped animation player.
 * Renders all 5 deterministic `jingwei-scene` primitives with synced whiteboard captions,
 * 4-control footer, keyboard Left/Right stepping, and prefers-reduced-motion compliance.
 */
export function JingweiScenePlayer({ scene }: { scene: JingweiScene }) {
  const frames = useMemo(() => deriveFrames(scene), [scene]);
  const [stepIdx, setStepIdx] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [textMode, setTextMode] = useState(false);

  const safeIdx = Math.min(stepIdx, Math.max(frames.length - 1, 0));
  const currentFrame = frames[safeIdx] ?? { caption: "" };
  const isLast = safeIdx >= frames.length - 1;

  useEffect(() => {
    if (!playing) return;
    if (isLast) {
      setPlaying(false);
      return;
    }
    const dwellMs = Math.min(3800, Math.max(2200, 1400 + currentFrame.caption.length * 45));
    const timer = window.setTimeout(() => {
      setStepIdx((prev) => Math.min(prev + 1, frames.length - 1));
    }, dwellMs);
    return () => window.clearTimeout(timer);
  }, [playing, isLast, safeIdx, currentFrame.caption.length, frames.length]);

  const pad = (n: number) => String(n + 1).padStart(2, "0");

  return (
    <figure
      tabIndex={0}
      data-jingwei-scene={scene.kind}
      onKeyDown={(e) => {
        if (e.key === "ArrowLeft") {
          e.preventDefault();
          setPlaying(false);
          setStepIdx((p) => Math.max(0, p - 1));
        } else if (e.key === "ArrowRight") {
          e.preventDefault();
          setPlaying(false);
          setStepIdx((p) => Math.min(frames.length - 1, p + 1));
        }
      }}
      className="my-3 overflow-hidden rounded-ctl border border-line bg-surface focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
    >
      {/* Top bar: title + hairline progress + monospace step counter */}
      <div className="flex h-9 items-center justify-between gap-3 border-b border-line px-3.5">
        <span className="truncate font-sans text-xs font-semibold text-text">{scene.title}</span>
        <div className="flex shrink-0 items-center gap-2">
          {frames.length > 6 ? (
            <div className="h-1 w-20 overflow-hidden rounded-full bg-line-strong/40" aria-hidden="true">
              <div
                className="h-full w-full origin-left rounded-full bg-accent transition-transform duration-200"
                style={{ transform: `scaleX(${(safeIdx + 1) / Math.max(frames.length, 1)})` }}
              />
            </div>
          ) : (
            <div className="flex items-center gap-1" aria-hidden="true">
              {frames.map((_, i) => (
                <button
                  key={i}
                  type="button"
                  tabIndex={-1}
                  onClick={() => {
                    setPlaying(false);
                    setStepIdx(i);
                  }}
                  className={`h-1 w-4 rounded-full transition-colors ${i === safeIdx ? "bg-accent" : "bg-line-strong/50"}`}
                />
              ))}
            </div>
          )}
          <span className="font-mono text-xs tabular-nums text-text-3">
            {`${pad(safeIdx)} / ${String(frames.length).padStart(2, "0")}`}
          </span>
        </div>
      </div>

      {/* Stage or Text Overview */}
      {textMode ? (
        <ol className="space-y-2 px-4 py-3.5 text-sm leading-6 text-text">
          {frames.map((frame, i) => (
            <li key={i} className="flex items-baseline gap-2.5">
              <span className="font-mono text-xs tabular-nums text-text-3">{pad(i)}</span>
              <span>{frame.caption}</span>
            </li>
          ))}
        </ol>
      ) : (
        <>
          <div className="mx-auto w-full max-w-[600px] px-2 pt-2">
            <svg
              viewBox="0 0 560 300"
              role="img"
              aria-label={`${scene.title}：${currentFrame.caption}`}
              className="aspect-[28/15] w-full text-text"
            >
              {scene.kind === "grid_cancel" ? <GridCancelStage scene={scene} stepIdx={safeIdx} /> : null}
              {scene.kind === "curve_probe" ? <CurveProbeStage scene={scene} stepIdx={safeIdx} /> : null}
              {scene.kind === "memory_frames" ? <MemoryFramesStage scene={scene} stepIdx={safeIdx} /> : null}
              {scene.kind === "wave_trace" ? <WaveTraceStage scene={scene} stepIdx={safeIdx} /> : null}
              {scene.kind === "concept_stage" ? <ConceptStageCanvas scene={scene} stepIdx={safeIdx} /> : null}
            </svg>
          </div>
          {/* Fixed 2-line synced whiteboard caption (Zero-CLS) */}
          <figcaption
            aria-live="polite"
            aria-atomic="true"
            className="flex min-h-[3.25rem] items-center gap-2.5 border-t border-line/60 bg-surface-2/40 px-3.5 py-2 font-reading text-sm leading-6 text-text"
          >
            <span className="shrink-0 font-mono text-xs font-semibold tabular-nums text-accent">{pad(safeIdx)}</span>
            <span>{currentFrame.caption}</span>
          </figcaption>
        </>
      )}

      {/* Quiet 4-control footer */}
      <div className="flex h-10 items-center justify-between gap-1 border-t border-line px-2 font-sans text-xs text-text-2">
        <div className="flex items-center gap-1">
          <button
            type="button"
            disabled={safeIdx === 0 || textMode}
            onClick={() => {
              setPlaying(false);
              setStepIdx((p) => Math.max(0, p - 1));
            }}
            className="inline-flex min-h-9 min-w-11 items-center justify-center gap-1 rounded-ctl px-2 hover:bg-surface-2 hover:text-text disabled:opacity-40"
          >
            <ChevronLeft size={14} aria-hidden="true" />
            <span>上一步</span>
          </button>
          <button
            type="button"
            disabled={textMode}
            onClick={() => {
              if (isLast && !playing) {
                setStepIdx(0);
                setPlaying(true);
              } else {
                setPlaying((v) => !v);
              }
            }}
            className="inline-flex min-h-9 min-w-11 items-center justify-center gap-1 rounded-ctl px-2.5 font-medium text-text hover:bg-surface-2 disabled:opacity-40"
          >
            {playing ? <Pause size={13} aria-hidden="true" /> : isLast ? <RotateCcw size={13} aria-hidden="true" /> : <Play size={13} aria-hidden="true" />}
            <span>{playing ? "暂停" : isLast ? "重播" : "播放"}</span>
          </button>
          <button
            type="button"
            disabled={isLast || textMode}
            onClick={() => {
              setPlaying(false);
              setStepIdx((p) => Math.min(frames.length - 1, p + 1));
            }}
            className="inline-flex min-h-9 min-w-11 items-center justify-center gap-1 rounded-ctl px-2 hover:bg-surface-2 hover:text-text disabled:opacity-40"
          >
            <span>下一步</span>
            <ChevronRight size={14} aria-hidden="true" />
          </button>
        </div>
        <button
          type="button"
          onClick={() => {
            setPlaying(false);
            setTextMode((v) => !v);
          }}
          className="inline-flex min-h-9 items-center gap-1 rounded-ctl px-2.5 text-text-3 hover:bg-surface-2 hover:text-text"
        >
          <FileText size={13} aria-hidden="true" />
          <span>{textMode ? "回图解" : "看文字总览"}</span>
        </button>
      </div>
    </figure>
  );
}
