"use client";

import { useMemo, useState, type PointerEvent } from "react";
import { ArrowLeftRight, Maximize2, ZoomIn, ZoomOut } from "lucide-react";
import { resolveAtomMastery } from "../math1-exam-store";
import type {
  Math1CurriculumPayload,
  Math1KnowledgeAtom,
  Math1LedgerRecord,
} from "../math1-exam-types";

export type Math1ConstellationGraphProps = {
  curriculum: Math1CurriculumPayload;
  activeAtomId: string;
  compareAtomId: string | null;
  ledger: Readonly<Record<string, Math1LedgerRecord>>;
  weakAtomIds: ReadonlySet<string>;
  strongAtomIds: ReadonlySet<string>;
  verified: ReadonlySet<string>;
  onSelectAtom: (atomId: string) => void;
  onSetCompareAtom: (atomId: string | null) => void;
};

type NodePos = Readonly<{ x: number; y: number; depth: number; atom: Math1KnowledgeAtom }>;

function computeTopology(atoms: readonly Math1KnowledgeAtom[], activeId: string) {
  const byId = new Map(atoms.map((a) => [a.id, a]));
  const outMap = new Map<string, string[]>();
  const inMap = new Map<string, string[]>();
  for (const a of atoms) {
    outMap.set(a.id, []);
    inMap.set(a.id, []);
  }
  const edges: Array<{ from: string; to: string }> = [];
  for (const a of atoms) {
    for (const pre of a.prerequisites) {
      if (!byId.has(pre)) continue;
      edges.push({ from: pre, to: a.id });
      outMap.get(pre)!.push(a.id);
      inMap.get(a.id)!.push(pre);
    }
  }

  // Topological depth (longest path from roots, capped 0..4)
  const depth = new Map<string, number>();
  function getDepth(id: string, visiting = new Set<string>()): number {
    if (depth.has(id)) return depth.get(id)!;
    if (visiting.has(id)) return 0;
    visiting.add(id);
    const pres = inMap.get(id) ?? [];
    const d = pres.length === 0 ? 0 : Math.min(4, Math.max(...pres.map((p) => getDepth(p, visiting))) + 1);
    depth.set(id, d);
    return d;
  }
  for (const a of atoms) getDepth(a.id);

  // Upstream & downstream chains from activeId
  const upstream = new Set<string>();
  const qUp = [...(inMap.get(activeId) ?? [])];
  while (qUp.length > 0) {
    const cur = qUp.shift()!;
    if (upstream.has(cur)) continue;
    upstream.add(cur);
    for (const p of inMap.get(cur) ?? []) qUp.push(p);
  }

  const downstream = new Set<string>();
  const qDown = [...(outMap.get(activeId) ?? [])];
  while (qDown.length > 0) {
    const cur = qDown.shift()!;
    if (downstream.has(cur)) continue;
    downstream.add(cur);
    for (const n of outMap.get(cur) ?? []) qDown.push(n);
  }

  const columns = new Map<number, Math1KnowledgeAtom[]>();
  for (const a of atoms) {
    const col = depth.get(a.id) ?? 0;
    const list = columns.get(col) ?? [];
    list.push(a);
    columns.set(col, list);
  }

  const maxCol = Math.max(3, ...columns.keys());
  const maxRows = Math.max(3, ...[...columns.values()].map((c) => c.length));
  const width = Math.max(820, (maxCol + 1) * 195 + 60);
  const height = Math.max(320, maxRows * 78 + 56);

  const coords = new Map<string, NodePos>();
  for (const [col, list] of columns.entries()) {
    const x = 105 + col * ((width - 210) / Math.max(1, maxCol));
    const stepY = (height - 56) / Math.max(1, list.length);
    list.forEach((atom, idx) => {
      coords.set(atom.id, { x, y: 28 + stepY * (idx + 0.5), depth: col, atom });
    });
  }

  return { coords, edges, upstream, downstream, width, height };
}

export function Math1ConstellationGraph({
  curriculum,
  activeAtomId,
  compareAtomId,
  ledger,
  weakAtomIds,
  strongAtomIds,
  verified,
  onSelectAtom,
  onSetCompareAtom,
}: Math1ConstellationGraphProps) {
  const [scale, setScale] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [drag, setDrag] = useState<{ x: number; y: number; px: number; py: number } | null>(null);
  const [compareLatch, setCompareLatch] = useState(false);

  const topo = useMemo(
    () => computeTopology(curriculum.atoms, activeAtomId),
    [curriculum.atoms, activeAtomId],
  );

  function onPointerDown(e: PointerEvent<SVGSVGElement>) {
    if ((e.target as HTMLElement).closest("[data-math1-node]")) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    setDrag({ x: e.clientX, y: e.clientY, px: pan.x, py: pan.y });
  }
  function onPointerMove(e: PointerEvent<SVGSVGElement>) {
    if (!drag) return;
    setPan({ x: drag.px + (e.clientX - drag.x), y: drag.py + (e.clientY - drag.y) });
  }
  function onPointerUp() {
    setDrag(null);
  }

  function handleNodeClick(atomId: string, shiftKey: boolean) {
    if (shiftKey || compareLatch) {
      if (atomId !== activeAtomId) {
        onSetCompareAtom(compareAtomId === atomId ? null : atomId);
        setCompareLatch(false);
        return;
      }
    }
    onSelectAtom(atomId);
  }

  const stageLabels = ["基础前置", "核心概念", "重积分与工具", "三大定理压轴"];

  return (
    <section
      data-testid="math1-constellation-graph"
      className="rounded-card border border-line bg-studio-panel p-4 shadow-studio-card"
    >
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2 border-b border-line-hair pb-2.5">
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className="font-serif text-[15px] font-semibold text-text">
            Units 7–12 知识拓扑星图
          </span>
          <span className="rounded-pill bg-indigo-soft px-2 py-0.5 text-[11px] font-medium text-indigo">
            上游先修 {topo.upstream.size}
          </span>
          <span className="rounded-pill bg-warn-soft px-2 py-0.5 text-[11px] font-medium text-warn">
            下游解锁 {topo.downstream.size}
          </span>
          <span className="hidden text-[11px] text-text-3 md:inline">
            点击节点聚焦关联链 · Shift+点击或点右侧按钮双节点并排对比
          </span>
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => {
              if (compareAtomId) {
                onSetCompareAtom(null);
                setCompareLatch(false);
              } else {
                setCompareLatch((v) => !v);
              }
            }}
            className={`inline-flex min-h-8 items-center gap-1 rounded-pill border px-2.5 py-1 text-[11px] font-medium ${
              compareLatch || compareAtomId
                ? "border-indigo bg-indigo-soft text-indigo"
                : "border-line bg-studio-paper text-text-2 hover:text-text"
            }`}
          >
            <ArrowLeftRight className="h-3 w-3" />
            {compareAtomId ? "退出对比" : compareLatch ? "请点第二个节点..." : "双节点对比"}
          </button>
          <button
            type="button"
            aria-label="缩小星图"
            onClick={() => setScale((s) => Math.max(0.75, Number((s - 0.12).toFixed(2))))}
            className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-line bg-studio-paper text-text-2 hover:text-text"
          >
            <ZoomOut className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            aria-label="放大星图"
            onClick={() => setScale((s) => Math.min(1.45, Number((s + 0.12).toFixed(2))))}
            className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-line bg-studio-paper text-text-2 hover:text-text"
          >
            <ZoomIn className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            aria-label="重置视图"
            onClick={() => {
              setScale(1);
              setPan({ x: 0, y: 0 });
            }}
            className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-line bg-studio-paper text-text-2 hover:text-text"
          >
            <Maximize2 className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {/* Desktop interactive SVG constellation */}
      <div className="relative hidden overflow-hidden rounded-md border border-line-hair bg-studio-well md:block">
        <svg
          viewBox={`0 0 ${topo.width} ${topo.height}`}
          className="h-[340px] w-full touch-none cursor-grab select-none active:cursor-grabbing"
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerUp}
        >
          <defs>
            <marker id="arrow-muted" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
              <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--color-line-strong)" opacity="0.55" />
            </marker>
            <marker id="arrow-up" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6.5" markerHeight="6.5" orient="auto-start-reverse">
              <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--color-indigo)" />
            </marker>
            <marker id="arrow-down" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6.5" markerHeight="6.5" orient="auto-start-reverse">
              <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--color-warn)" />
            </marker>
          </defs>

          <g transform={`translate(${pan.x} ${pan.y}) scale(${scale})`}>
            {/* Subtle column stage labels */}
            {stageLabels.map((lbl, idx) => (
              <text
                key={lbl}
                x={105 + idx * ((topo.width - 210) / 3)}
                y={16}
                textAnchor="middle"
                fill="var(--color-text-3)"
                fontSize="10"
                opacity="0.72"
              >
                {lbl}
              </text>
            ))}

            {/* Directed prerequisite cubic Bezier edges */}
            {topo.edges.map((e) => {
              const p1 = topo.coords.get(e.from);
              const p2 = topo.coords.get(e.to);
              if (!p1 || !p2) return null;
              const isUp =
                (e.to === activeAtomId || topo.upstream.has(e.to)) &&
                (topo.upstream.has(e.from) || e.from === activeAtomId);
              const isDown =
                (e.from === activeAtomId || topo.downstream.has(e.from)) &&
                topo.downstream.has(e.to);

              const x1 = p1.x + 74;
              const y1 = p1.y;
              const x2 = p2.x - 76;
              const y2 = p2.y;
              const midX = (x1 + x2) / 2;
              const d = `M ${x1} ${y1} C ${midX} ${y1}, ${midX} ${y2}, ${x2} ${y2}`;

              const stroke = isUp
                ? "var(--color-indigo)"
                : isDown
                  ? "var(--color-warn)"
                  : "var(--color-line-strong)";
              const opacity = isUp || isDown ? 0.92 : 0.2;
              const marker = isUp
                ? "url(#arrow-up)"
                : isDown
                  ? "url(#arrow-down)"
                  : "url(#arrow-muted)";

              return (
                <path
                  key={`${e.from}-${e.to}`}
                  d={d}
                  fill="none"
                  stroke={stroke}
                  strokeWidth={isUp || isDown ? 2 : 1.15}
                  strokeDasharray={isUp ? "5 3" : undefined}
                  opacity={opacity}
                  markerEnd={marker}
                />
              );
            })}

            {/* Interactive atom nodes */}
            {[...topo.coords.values()].map(({ x, y, atom }) => {
              const isFocal = atom.id === activeAtomId;
              const isCompare = atom.id === compareAtomId;
              const isRelated = isFocal || isCompare || topo.upstream.has(atom.id) || topo.downstream.has(atom.id);
              const status = resolveAtomMastery(atom.id, ledger, weakAtomIds, strongAtomIds, verified);

              const ringStroke = isFocal
                ? "var(--color-studio-pine)"
                : isCompare
                  ? "var(--color-indigo)"
                  : status === "weak"
                    ? "var(--color-vermilion)"
                    : status === "solid"
                      ? "var(--color-verified)"
                      : "var(--color-line-strong)";

              const fill = isFocal
                ? "var(--color-studio-pine-soft)"
                : isCompare
                  ? "var(--color-indigo-soft)"
                  : status === "weak"
                    ? "var(--color-vermilion-soft)"
                    : "var(--color-studio-panel)";

              const statusSymbol =
                status === "solid" ? "●" : status === "hollow" ? "○" : status === "weak" ? "!" : "·";
              const statusColor =
                status === "solid"
                  ? "var(--color-verified)"
                  : status === "hollow"
                    ? "var(--color-warn)"
                    : status === "weak"
                      ? "var(--color-vermilion)"
                      : "var(--color-text-3)";

              return (
                <g
                  key={atom.id}
                  data-math1-node={atom.id}
                  transform={`translate(${x - 74}, ${y - 24})`}
                  opacity={isRelated ? 1 : 0.42}
                  className="cursor-pointer"
                  onClick={(ev) => handleNodeClick(atom.id, ev.shiftKey)}
                >
                  {isFocal && (
                    <rect
                      x={-4}
                      y={-4}
                      width={156}
                      height={56}
                      rx={11}
                      fill="none"
                      stroke="var(--color-studio-pine)"
                      strokeWidth={1.5}
                      opacity={0.35}
                    />
                  )}
                  <rect
                    width={148}
                    height={48}
                    rx={8}
                    fill={fill}
                    stroke={ringStroke}
                    strokeWidth={isFocal || isCompare ? 2 : 1.1}
                  />
                  <text
                    x={10}
                    y={17}
                    fill="var(--color-text-3)"
                    fontSize="9.5"
                    fontFamily="var(--font-mono)"
                  >
                    {atom.id} · {atom.unit}
                  </text>
                  <text
                    x={136}
                    y={18}
                    textAnchor="end"
                    fill={statusColor}
                    fontSize="12"
                    fontWeight="700"
                  >
                    {statusSymbol}
                  </text>
                  <text
                    x={10}
                    y={35}
                    fill="var(--color-text)"
                    fontSize="11.5"
                    fontWeight={isFocal ? "700" : "600"}
                  >
                    {atom.titleZh.length > 10 ? `${atom.titleZh.slice(0, 10)}…` : atom.titleZh}
                  </text>
                </g>
              );
            })}
          </g>
        </svg>
      </div>

      {/* Mobile 390px vertical causal metro spine */}
      <div className="grid gap-1.5 md:hidden">
        {curriculum.atoms.map((atom) => {
          const isFocal = atom.id === activeAtomId;
          const status = resolveAtomMastery(atom.id, ledger, weakAtomIds, strongAtomIds, verified);
          return (
            <button
              key={atom.id}
              type="button"
              onClick={() => handleNodeClick(atom.id, false)}
              className={`flex min-h-11 items-center justify-between rounded-md border px-3 py-2 text-left text-xs ${
                isFocal
                  ? "border-studio-pine bg-studio-pine-soft font-semibold text-studio-pine"
                  : "border-line bg-studio-paper text-text"
              }`}
            >
              <span>
                <span className="mr-1.5 font-mono text-[10px] text-text-3">{atom.id}</span>
                {atom.titleZh}
              </span>
              <span className="font-mono text-xs font-bold">
                {status === "solid" ? "●" : status === "hollow" ? "○" : status === "weak" ? "!" : "·"}
              </span>
            </button>
          );
        })}
      </div>

      {/* Quick preset comparisons for high-frequency exam confusions */}
      <div className="mt-2.5 flex flex-wrap items-center gap-1.5 text-[11px] text-text-3">
        <span>一键对比易混考点：</span>
        {(
          [
            ["A09", "A11", "Green vs Stokes"],
            ["A11", "A12", "Stokes vs Gauss"],
            ["A03", "A04", "Hessian vs Lagrange"],
            ["A05", "A06", "Lebesgue vs Fubini"],
          ] as const
        ).map(([left, right, label]) => (
          <button
            key={label}
            type="button"
            onClick={() => {
              onSelectAtom(left);
              onSetCompareAtom(right);
            }}
            className="rounded-pill border border-line bg-studio-paper px-2.5 py-0.5 text-text-2 hover:border-indigo hover:text-indigo"
          >
            {label}
          </button>
        ))}
      </div>
    </section>
  );
}
