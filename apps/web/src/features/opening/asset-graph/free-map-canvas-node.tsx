"use client";

import type { KeyboardEvent } from "react";
import type { AssetGraphNode } from "@aistudy/contracts";
import { KNOWLEDGE_STATUS_LABELS, LEARNER_STATE_LABELS, NODE_KIND_LABELS, REQUIREMENT_STATUS_LABELS } from "./asset-graph-model";
import type { FreeMapLayout } from "./free-map-canvas-layout";

export const FREE_MAP_COLORS = [
  { stroke: "stroke-emerald-700 dark:stroke-emerald-400", fill: "fill-emerald-800 dark:fill-emerald-300", face: "fill-emerald-50 dark:fill-emerald-950", dot: "fill-emerald-600 dark:fill-emerald-400" },
  { stroke: "stroke-violet-600 dark:stroke-violet-400", fill: "fill-violet-800 dark:fill-violet-300", face: "fill-violet-50 dark:fill-violet-950", dot: "fill-violet-500 dark:fill-violet-400" },
  { stroke: "stroke-amber-700 dark:stroke-amber-400", fill: "fill-amber-900 dark:fill-amber-200", face: "fill-amber-50 dark:fill-amber-950", dot: "fill-amber-600 dark:fill-amber-400" },
];
const evidenceColor = { stroke: "stroke-sky-700 dark:stroke-sky-400", fill: "fill-sky-900 dark:fill-sky-200", face: "fill-sky-50 dark:fill-sky-950", dot: "fill-sky-600 dark:fill-sky-400" };
export function freeMapNodeColor(node: AssetGraphNode, branch: number) {
  return node.kind === "observation" || node.kind === "source" ? evidenceColor : FREE_MAP_COLORS[branch % 3]!;
}

export function freeMapCaption(node: AssetGraphNode, mode: "exam" | "study"): string {
  if (mode === "exam") {
    const statuses = [
      node.summary?.requirementStatus ? REQUIREMENT_STATUS_LABELS[node.summary.requirementStatus] : null,
      node.summary?.learnerState ? LEARNER_STATE_LABELS[node.summary.learnerState] : null,
    ].filter(Boolean);
    if (statuses.length) return statuses.join(" · ");
    if (node.meta?.assistance) return { independent: "独立作答记录", hinted: "已查看提示", revealed: "已查看解析", unknown: "帮助条件未明" }[node.meta.assistance];
  }
  if (node.meta?.knowledgeStatus) return KNOWLEDGE_STATUS_LABELS[node.meta.knowledgeStatus];
  if (node.meta?.version !== undefined) return `第 ${node.meta.version} 版 · ${NODE_KIND_LABELS[node.kind]}`;
  return NODE_KIND_LABELS[node.kind];
}

function labelLines(label: string) {
  const chars = Array.from(label);
  return chars.length <= 12 ? [label] : [chars.slice(0, 12).join(""), `${chars.slice(12, 23).join("")}${chars.length > 23 ? "…" : ""}`];
}

export function FreeMapCanvasNode({ node, layout, selected, folded, hasChildren, mode, onSelect, onToggle, onMove }: {
  node: AssetGraphNode; layout: FreeMapLayout; selected: boolean; folded: boolean; hasChildren: boolean;
  mode: "exam" | "study"; onSelect: () => void; onToggle: () => void;
  onMove: (key: string, alt: boolean, shift: boolean) => void;
}) {
  const point = layout.positions[node.id]!;
  const root = layout.parents[node.id] === null;
  const leaf = (layout.depths[node.id] ?? 0) > 1 && !hasChildren;
  const color = freeMapNodeColor(node, layout.branches[node.id] ?? 0);
  const lines = labelLines(node.label);
  function keyboard(event: KeyboardEvent<SVGGElement>) {
    if (event.key === "Enter" || event.key === " ") { event.preventDefault(); onSelect(); }
    else if (["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"].includes(event.key)) {
      event.preventDefault(); onMove(event.key, event.altKey, event.shiftKey);
    }
  }
  return (
    <g>
      <g transform={`translate(${point.x} ${point.y})`} data-free-map-node={node.id} role="button" tabIndex={0} aria-pressed={selected}
        aria-label={`${NODE_KIND_LABELS[node.kind]}：${node.label}，${freeMapCaption(node, mode)}`}
        className="group cursor-grab outline-none active:cursor-grabbing"
        onKeyDown={keyboard} onClick={event => { if (event.detail === 0) onSelect(); }}>
        <title>{`${node.label} · ${freeMapCaption(node, mode)}。方向键移动分支，Alt 加方向键只移当前节点。`}</title>
        <rect x={-112} y={-48} width={224} height={96} rx={root ? 18 : 14} fill="none" strokeWidth={2}
          className={`${color.stroke} ${selected ? "opacity-100" : "opacity-0 group-hover:opacity-60 group-focus-visible:opacity-100"}`} />
        <rect x={-108} y={-44} width={216} height={88} rx={root ? 15 : 11}
          className={root ? "fill-emerald-900 stroke-emerald-900 dark:fill-emerald-200 dark:stroke-emerald-200" : leaf ? "fill-stone-50 stroke-transparent dark:fill-stone-900" : `${color.face} stroke-stone-300 dark:stroke-stone-700`} />
        {!root && !leaf ? <circle cx={-95} cy={-31} r={3} className={color.dot} /> : null}
        {leaf ? <path d="M -94 39 H 94" strokeWidth={1.5} className={color.stroke} /> : null}
        <text textAnchor="middle" className={root ? "fill-emerald-50 text-[21px] font-semibold dark:fill-emerald-950" : `${color.fill} text-[16px] font-semibold`}>
          {lines.map((line, index) => <tspan key={index} x={0} y={lines.length > 1 ? -10 + index * 22 : 1}>{line}</tspan>)}
        </text>
        <text x={0} y={31} textAnchor="middle" className={root ? "fill-emerald-100 text-[11px] dark:fill-emerald-900" : "fill-stone-600 text-[11px] dark:fill-stone-300"}>
          {freeMapCaption(node, mode)}
        </text>
      </g>
      {hasChildren ? (
        <g data-map-control="fold" role="button" tabIndex={0} aria-expanded={!folded}
          aria-label={`${folded ? "展开" : "收起"}${node.label}分支`}
          transform={`translate(${point.x + 108} ${point.y + 32})`} className={`group cursor-pointer outline-none ${color.stroke}`}
          onClick={event => { event.stopPropagation(); onToggle(); }}
          onKeyDown={event => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); event.stopPropagation(); onToggle(); } }}>
          <circle r={20} className="fill-transparent stroke-transparent group-focus-visible:stroke-accent" />
          <circle r={11} className="fill-stone-50 dark:fill-stone-900" strokeWidth={1.5} />
          <path d={folded ? "M -4 0 H 4 M 0 -4 V 4" : "M -4 0 H 4"} fill="none" strokeWidth={1.5} />
        </g>
      ) : null}
    </g>
  );
}

