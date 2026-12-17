"use client";

import { useMemo, useState, type PointerEvent } from "react";
import { ArrowLeftRight, Maximize2, ZoomIn, ZoomOut } from "lucide-react";
import {
  resolveAtomMasteryStatus,
  type KnowledgeAtomEdge,
  type KnowledgeAtomGraph,
  type KnowledgeAtomNode,
} from "../knowledge-atom-graph";
import type { CourseScope } from "../studio-course-scope";
import type { WorkbenchSubject } from "../workbench-contract";

export type ConstellationSvgCanvasProps = {
  graph: KnowledgeAtomGraph;
  courseScope: CourseScope;
  focalNodeId: string;
  subjectMasteryMap: Partial<Record<WorkbenchSubject, "solid" | "practiced">>;
  onSelectFocal: (nodeId: string, nextZoom?: number) => void;
  onCompareNodes: (leftNodeId: string, rightNodeId: string) => void;
};

type NodeCoord = Readonly<{ x: number; y: number; depth: number; node: KnowledgeAtomNode }>;

function computeLayeredLayout(
  nodes: readonly KnowledgeAtomNode[],
  edges: readonly KnowledgeAtomEdge[],
  focalId: string,
): {
  coords: Map<string, NodeCoord>;
  distances: Map<string, number>;
  width: number;
  height: number;
} {
  const nodeIds = new Set(nodes.map(n => n.id));
  const adjUndirected = new Map<string, string[]>();
  const inDegree = new Map<string, number>();
  const outAdj = new Map<string, string[]>();

  for (const n of nodes) {
    adjUndirected.set(n.id, []);
    outAdj.set(n.id, []);
    inDegree.set(n.id, 0);
  }
  for (const e of edges) {
    if (!nodeIds.has(e.from) || !nodeIds.has(e.to)) continue;
    adjUndirected.get(e.from)!.push(e.to);
    adjUndirected.get(e.to)!.push(e.from);
    outAdj.get(e.from)!.push(e.to);
    inDegree.set(e.to, (inDegree.get(e.to) ?? 0) + 1);
  }

  // BFS distance from focal for optical opacity focus (0..1 bright, 2 medium, >=3 subtle)
  const distances = new Map<string, number>();
  if (nodeIds.has(focalId)) {
    distances.set(focalId, 0);
    const q: string[] = [focalId];
    while (q.length > 0) {
      const cur = q.shift()!;
      const d = distances.get(cur)!;
      for (const nxt of adjUndirected.get(cur) ?? []) {
        if (!distances.has(nxt)) {
          distances.set(nxt, d + 1);
          q.push(nxt);
        }
      }
    }
  }

  // Deterministic topological layer assignment (0..3 columns)
  const layer = new Map<string, number>();
  const roots = nodes.filter(n => (inDegree.get(n.id) ?? 0) === 0);
  const queue: string[] = roots.length > 0 ? roots.map(r => r.id) : nodes.slice(0, 1).map(r => r.id);
  for (const id of queue) layer.set(id, 0);

  let guard = 0;
  while (queue.length > 0 && guard < 120) {
    guard += 1;
    const cur = queue.shift()!;
    const curL = layer.get(cur) ?? 0;
    for (const nxt of outAdj.get(cur) ?? []) {
      const nextL = Math.min(3, curL + 1);
      if ((layer.get(nxt) ?? -1) < nextL) {
        layer.set(nxt, nextL);
        queue.push(nxt);
      }
    }
  }
  for (const n of nodes) {
    if (!layer.has(n.id)) layer.set(n.id, n.courseId === "cs408" ? 1 : 0);
  }

  // Group nodes per column, sorting Math above 408 for visual calm
  const columns = new Map<number, KnowledgeAtomNode[]>();
  for (const n of nodes) {
    const col = layer.get(n.id) ?? 0;
    const arr = columns.get(col) ?? [];
    arr.push(n);
    columns.set(col, arr);
  }
  for (const arr of columns.values()) {
    arr.sort((a, b) => {
      if (a.courseId !== b.courseId) return a.courseId === "math" ? -1 : 1;
      return a.id.localeCompare(b.id);
    });
  }

  const colCount = Math.max(2, ...columns.keys()) + 1;
  const maxRows = Math.max(3, ...[...columns.values()].map(a => a.length));
  const width = Math.max(760, colCount * 220 + 80);
  const height = Math.max(360, maxRows * 76 + 64);

  const coords = new Map<string, NodeCoord>();
  for (const [col, arr] of columns.entries()) {
    const x = 110 + col * ((width - 220) / Math.max(1, colCount - 1));
    const stepY = (height - 80) / Math.max(1, arr.length);
    arr.forEach((node, idx) => {
      const y = 44 + stepY * (idx + 0.5);
      coords.set(node.id, { x, y, depth: col, node });
    });
  }

  return { coords, distances, width, height };
}

function shortNodeName(title: string): string {
  const lead = title.split("·")[0]?.trim() || title;
  return lead.length > 12 ? `${lead.slice(0, 11)}…` : lead;
}

/**
 * V22 Interactive Layered SVG Knowledge Constellation (Z1 关联):
 * - Replaces the V21 static 3-column text list with a true pan/zoom/click spatial topology across
 *   all scoped Kaoyan Math + CS 408 atoms (18 built-in + uploaded handout nodes).
 * - Uses strict exact-atom mastery status (`study_only` atoms never falsely inherit another subject's ●).
 * - Supports Shift+Click or `[⇄ 点选对比]` latch for instant 2-node side-by-side comparison.
 * - Adapts cleanly on `<768px` into a Vertical Causal Metro Spine with 44px touch targets.
 */
export function ConstellationSvgCanvas({
  graph,
  courseScope,
  focalNodeId,
  subjectMasteryMap,
  onSelectFocal,
  onCompareNodes,
}: ConstellationSvgCanvasProps) {
  const [compareLatch, setCompareLatch] = useState(false);
  const [hoveredEdgeId, setHoveredEdgeId] = useState<string | null>(null);
  const [scale, setScale] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [dragOrigin, setDragOrigin] = useState<{ x: number; y: number; px: number; py: number } | null>(null);

  const scopedNodes = useMemo(
    () =>
      courseScope === "all"
        ? graph.nodes
        : graph.nodes.filter(n => n.courseId === courseScope || n.id === focalNodeId),
    [graph.nodes, courseScope, focalNodeId],
  );
  const scopedNodeIds = useMemo(() => new Set(scopedNodes.map(n => n.id)), [scopedNodes]);
  const scopedEdges = useMemo(
    () => graph.edges.filter(e => scopedNodeIds.has(e.from) && scopedNodeIds.has(e.to)),
    [graph.edges, scopedNodeIds],
  );

  const layout = useMemo(
    () => computeLayeredLayout(scopedNodes, scopedEdges, focalNodeId),
    [scopedNodes, scopedEdges, focalNodeId],
  );

  const activeEdge = useMemo(
    () =>
      scopedEdges.find(e => e.id === hoveredEdgeId) ??
      scopedEdges.find(e => e.from === focalNodeId || e.to === focalNodeId) ??
      null,
    [scopedEdges, hoveredEdgeId, focalNodeId],
  );

  function handleCanvasPointerDown(e: PointerEvent<HTMLDivElement>) {
    if ((e.target as HTMLElement).closest("button")) return;
    e.currentTarget.setPointerCapture?.(e.pointerId);
    setDragOrigin({ x: e.clientX, y: e.clientY, px: pan.x, py: pan.y });
  }

  function handleCanvasPointerMove(e: PointerEvent<HTMLDivElement>) {
    if (!dragOrigin) return;
    setPan({
      x: Math.max(-220, Math.min(220, dragOrigin.px + (e.clientX - dragOrigin.x))),
      y: Math.max(-140, Math.min(140, dragOrigin.py + (e.clientY - dragOrigin.y))),
    });
  }

  function handleCanvasPointerUp() {
    setDragOrigin(null);
  }

  function handleNodeClick(nodeId: string, shiftKey: boolean) {
    if ((compareLatch || shiftKey) && nodeId !== focalNodeId) {
      setCompareLatch(false);
      onCompareNodes(focalNodeId, nodeId);
      return;
    }
    onSelectFocal(nodeId, 0.4);
  }

  // Mobile vertical metro order: upstream -> focal -> downstream -> remaining scoped atoms
  const mobileNodes = useMemo(() => {
    const ordered: Array<{ node: KnowledgeAtomNode; rel?: string }> = [];
    const seen = new Set<string>();
    for (const e of scopedEdges) {
      if (e.to === focalNodeId && !seen.has(e.from)) {
        const n = scopedNodes.find(x => x.id === e.from);
        if (n) {
          seen.add(n.id);
          ordered.push({ node: n, rel: `先修 · ${e.label}` });
        }
      }
    }
    const focal = scopedNodes.find(x => x.id === focalNodeId);
    if (focal && !seen.has(focal.id)) {
      seen.add(focal.id);
      ordered.push({ node: focal, rel: "当前焦点" });
    }
    for (const e of scopedEdges) {
      if (e.from === focalNodeId && !seen.has(e.to)) {
        const n = scopedNodes.find(x => x.id === e.to);
        if (n) {
          seen.add(n.id);
          ordered.push({ node: n, rel: `后续 · ${e.label}` });
        }
      }
    }
    for (const n of scopedNodes) {
      if (!seen.has(n.id)) ordered.push({ node: n });
    }
    return ordered;
  }, [scopedEdges, scopedNodes, focalNodeId]);

  return (
    <div className="space-y-3">
      {/* Compact Spatial Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2 text-micro text-text-3">
        <div className="flex flex-wrap items-center gap-3">
          <span className="inline-flex items-center gap-1">
            <span className="inline-block size-2 rounded-full bg-studio-pine" aria-hidden="true" />
            <span>● 真会</span>
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="inline-block size-2 rounded-full border-[1.5px] border-warn" aria-hidden="true" />
            <span>○ 练过</span>
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="inline-block size-2 rounded-[2px] border border-text-3" aria-hidden="true" />
            <span>精读/虚拟机专节</span>
          </span>
          {activeEdge ? (
            <span className="hidden font-medium text-studio-pine md:inline">
              连线关系：{activeEdge.label}
            </span>
          ) : null}
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            data-testid="z1-compare-latch-btn"
            aria-pressed={compareLatch}
            onClick={() => setCompareLatch(v => !v)}
            className={`inline-flex min-h-8 items-center gap-1 rounded-pill px-2.5 text-micro font-medium transition-colors ${
              compareLatch
                ? "bg-studio-pine text-studio-on-pine"
                : "bg-studio-well text-text-2 hover:text-studio-pine"
            }`}
          >
            <ArrowLeftRight size={11} aria-hidden="true" />
            <span>{compareLatch ? "请点第 2 个节点对比" : "点选双栏对比"}</span>
          </button>

          <div className="hidden items-center gap-1 md:flex">
            <button
              type="button"
              aria-label="放大星图"
              onClick={() => setScale(s => Math.min(1.4, Number((s + 0.15).toFixed(2))))}
              className="inline-flex size-8 items-center justify-center rounded-pill bg-studio-well text-text-2 hover:text-text"
            >
              <ZoomIn size={13} aria-hidden="true" />
            </button>
            <button
              type="button"
              aria-label="缩小星图"
              onClick={() => setScale(s => Math.max(0.75, Number((s - 0.15).toFixed(2))))}
              className="inline-flex size-8 items-center justify-center rounded-pill bg-studio-well text-text-2 hover:text-text"
            >
              <ZoomOut size={13} aria-hidden="true" />
            </button>
            <button
              type="button"
              aria-label="重置星图视角"
              onClick={() => {
                setScale(1);
                setPan({ x: 0, y: 0 });
              }}
              className="inline-flex size-8 items-center justify-center rounded-pill bg-studio-well text-text-2 hover:text-text"
            >
              <Maximize2 size={12} aria-hidden="true" />
            </button>
          </div>
        </div>
      </div>

      {/* Desktop >=768px Interactive Layered SVG Constellation */}
      <div
        data-testid="z1-svg-constellation"
        onPointerDown={handleCanvasPointerDown}
        onPointerMove={handleCanvasPointerMove}
        onPointerUp={handleCanvasPointerUp}
        onPointerCancel={handleCanvasPointerUp}
        className="v19-well relative hidden overflow-hidden md:block"
        style={{ height: `${Math.min(480, layout.height)}px`, cursor: dragOrigin ? "grabbing" : "grab", touchAction: "none" }}
      >
        <div
          className="relative origin-center transition-transform duration-150"
          style={{
            width: `${layout.width}px`,
            height: `${layout.height}px`,
            transform: `translate(${pan.x}px, ${pan.y}px) scale(${scale})`,
          }}
        >
          <svg
            aria-hidden="true"
            width={layout.width}
            height={layout.height}
            viewBox={`0 0 ${layout.width} ${layout.height}`}
            className="pointer-events-none absolute inset-0"
          >
            <defs>
              <marker id="v22-arrow-pine" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="5" markerHeight="5" orient="auto-start-reverse">
                <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--color-studio-pine)" />
              </marker>
            </defs>
            {scopedEdges.map(edge => {
              const from = layout.coords.get(edge.from);
              const to = layout.coords.get(edge.to);
              if (!from || !to) return null;
              const touchesFocal = edge.from === focalNodeId || edge.to === focalNodeId;
              const cx1 = from.x + (to.x - from.x) * 0.45;
              const cx2 = from.x + (to.x - from.x) * 0.55;
              const stroke =
                edge.kind === "requires"
                  ? "var(--color-studio-pine)"
                  : edge.kind === "contains"
                    ? "var(--color-line-strong)"
                    : "var(--color-text-3)";
              return (
                <path
                  key={edge.id}
                  d={`M ${from.x} ${from.y} C ${cx1} ${from.y}, ${cx2} ${to.y}, ${to.x} ${to.y}`}
                  fill="none"
                  stroke={stroke}
                  strokeWidth={touchesFocal ? 2 : 1.25}
                  strokeDasharray={edge.kind === "applies" ? "5 4" : undefined}
                  markerEnd={edge.kind === "requires" ? "url(#v22-arrow-pine)" : undefined}
                  opacity={touchesFocal ? 0.92 : 0.3}
                />
              );
            })}
          </svg>

          {/* Accessible HTML Node Overlays anchored at exact SVG coordinates */}
          {[...layout.coords.values()].map(({ x, y, node }) => {
            const st = resolveAtomMasteryStatus(node, subjectMasteryMap);
            const dist = layout.distances.get(node.id) ?? 3;
            const isFocal = node.id === focalNodeId;
            const opacityClass = isFocal || dist <= 1 ? "opacity-100" : dist === 2 ? "opacity-65" : "opacity-35";
            const relatedEdge = scopedEdges.find(
              e => (e.from === focalNodeId && e.to === node.id) || (e.to === focalNodeId && e.from === node.id),
            );
            return (
              <button
                key={node.id}
                type="button"
                data-testid={`constellation-node-${node.id}`}
                aria-pressed={isFocal}
                title={`${node.title}${relatedEdge ? `（${relatedEdge.label}）` : ""} · Shift+点击并排对比`}
                onMouseEnter={() => {
                  if (relatedEdge) setHoveredEdgeId(relatedEdge.id);
                }}
                onFocus={() => {
                  if (relatedEdge) setHoveredEdgeId(relatedEdge.id);
                }}
                onClick={e => handleNodeClick(node.id, e.shiftKey)}
                style={{ left: `${x}px`, top: `${y}px`, transform: "translate(-50%, -50%)" }}
                className={`absolute inline-flex min-h-9 max-w-[186px] items-center gap-2 rounded-pill border px-3 py-1.5 text-left text-cap transition-[opacity,color,background-color,border-color,box-shadow] duration-150 focus-visible:outline-2 focus-visible:outline-focus-ring ${opacityClass} ${
                  isFocal
                    ? "z-20 border-studio-pine bg-studio-paper font-semibold text-studio-pine shadow-card"
                    : "z-10 border-line-hair bg-studio-paper/95 font-medium text-text hover:border-studio-pine"
                }`}
              >
                {st === "solid" ? (
                  <span className="size-2.5 shrink-0 rounded-full bg-studio-pine" aria-hidden="true" />
                ) : st === "practiced" ? (
                  <span className="size-2.5 shrink-0 rounded-full border-2 border-warn" aria-hidden="true" />
                ) : st === "study_only" ? (
                  <span className="size-2 shrink-0 rounded-[2px] border border-text-3" aria-hidden="true" />
                ) : (
                  <span className="size-2 shrink-0 rounded-full bg-line-strong" aria-hidden="true" />
                )}
                <span className="truncate">{shortNodeName(node.title)}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Mobile <768px Vertical Causal Metro Spine */}
      <div data-testid="z1-mobile-constellation-spine" className="space-y-1.5 md:hidden">
        {mobileNodes.map(({ node, rel }) => {
          const st = resolveAtomMasteryStatus(node, subjectMasteryMap);
          const isFocal = node.id === focalNodeId;
          return (
            <div
              key={node.id}
              className={`flex items-center justify-between gap-2 rounded-[10px] px-3 py-2 ${
                isFocal ? "border border-studio-pine bg-studio-pine-soft/40" : "bg-studio-well/60"
              }`}
            >
              <button
                type="button"
                onClick={() => handleNodeClick(node.id, false)}
                className="flex min-h-11 min-w-0 flex-1 items-center gap-2.5 text-left"
              >
                {st === "solid" ? (
                  <span className="size-2.5 shrink-0 rounded-full bg-studio-pine" aria-hidden="true" />
                ) : st === "practiced" ? (
                  <span className="size-2.5 shrink-0 rounded-full border-2 border-warn" aria-hidden="true" />
                ) : st === "study_only" ? (
                  <span className="size-2 shrink-0 rounded-[2px] border border-text-3" aria-hidden="true" />
                ) : (
                  <span className="size-2 shrink-0 rounded-full bg-line-strong" aria-hidden="true" />
                )}
                <div className="min-w-0">
                  <p className={`truncate text-ui ${isFocal ? "font-semibold text-studio-pine" : "font-medium text-text"}`}>
                    {node.title}
                  </p>
                  {rel ? <p className="text-micro text-text-3">{rel}</p> : null}
                </div>
              </button>
              {!isFocal ? (
                <button
                  type="button"
                  aria-label={`把 ${node.title} 与当前知识点并排对比`}
                  onClick={() => onCompareNodes(focalNodeId, node.id)}
                  className="inline-flex size-11 shrink-0 items-center justify-center rounded-pill text-text-3 hover:bg-studio-paper hover:text-studio-pine"
                >
                  <ArrowLeftRight size={14} aria-hidden="true" />
                </button>
              ) : null}
            </div>
          );
        })}
      </div>
    </div>
  );
}
