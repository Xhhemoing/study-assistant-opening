"use client";

import { Network, X } from "lucide-react";
import { useEffect } from "react";
import { ui } from "../../v3/ui/controls";
import type { ExplorableTerm, MindMapGraph, MindMapNode } from "./exploration-parser";

type Props = {
  open: boolean;
  graph: MindMapGraph;
  onClose: () => void;
  onSelectNode: (node: MindMapNode) => void;
};

/**
 * Automatic read-only MindScape overview generated from the live conversation.
 * Zero manual layout tax: clicking any question or concept jumps right back in.
 */
export function MindScapeModal({ open, graph, onClose, onSelectNode }: Props) {
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const questions = graph.nodes.filter(node => node.kind === "question");
  const concepts = graph.nodes.filter(node => node.kind === "concept");
  const visualQuestions = questions.slice(0, 4);
  const visualConcepts = concepts.slice(0, 6);
  const svgWidth = 600;
  const svgHeight = visualConcepts.length > 0 ? 186 : 92;
  const nodePositions = new Map<string, { x: number; y: number }>();
  visualQuestions.forEach((node, index) => {
    const x = ((index + 1) / (visualQuestions.length + 1)) * svgWidth;
    nodePositions.set(node.id, { x, y: 38 });
  });
  visualConcepts.forEach((node, index) => {
    const x = ((index + 1) / (visualConcepts.length + 1)) * svgWidth;
    nodePositions.set(node.id, { x, y: 142 });
  });
  const visualEdges = graph.edges.filter(edge => nodePositions.has(edge.from) && nodePositions.has(edge.to));

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="本次探索知识脉络"
      className="fixed inset-0 z-50 flex items-center justify-center bg-bg/70 p-4 backdrop-blur-sm"
      onClick={event => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div className="flex max-h-[82dvh] w-full max-w-2xl flex-col overflow-hidden rounded-panel border border-line bg-surface shadow-card">
        <div className="flex items-center justify-between gap-3 border-b border-line px-4 py-3">
          <div className="flex items-center gap-2">
            <Network size={16} aria-hidden="true" className="text-accent" />
            <h2 className="text-ui-lg font-semibold text-text">探索脉络图</h2>
          </div>
          <button type="button" className={ui.iconSm} aria-label="关闭脉络图" onClick={onClose}>
            <X size={15} aria-hidden="true" />
          </button>
        </div>

        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-4">
          {!graph.nodes.length ? (
            <p className="py-8 text-center text-meta text-text-2">
              开始提问并得到回答后，这里会自动梳理你的主线问题与关键概念，无需手动排版。
            </p>
          ) : (
            <>
              <div className="overflow-hidden rounded-panel border border-line bg-surface-2/40 p-2">
                <svg
                  viewBox={`0 0 ${svgWidth} ${svgHeight}`}
                  className="h-auto w-full"
                  role="img"
                  aria-label="问题与概念关联脉络预览"
                >
                  {visualEdges.map(edge => {
                    const from = nodePositions.get(edge.from)!;
                    const to = nodePositions.get(edge.to)!;
                    const midY = (from.y + to.y) / 2;
                    return (
                      <path
                        key={`${edge.from}->${edge.to}`}
                        d={`M ${from.x} ${from.y + 14} C ${from.x} ${midY}, ${to.x} ${midY}, ${to.x} ${to.y - 14}`}
                        fill="none"
                        strokeWidth="1.5"
                        className="stroke-line-strong"
                      />
                    );
                  })}
                  {visualQuestions.map(node => {
                    const pos = nodePositions.get(node.id)!;
                    const short = node.label.length > 9 ? `${node.label.slice(0, 8)}…` : node.label;
                    return (
                      <g
                        key={node.id}
                        className="cursor-pointer"
                        onClick={() => {
                          onSelectNode(node);
                          onClose();
                        }}
                      >
                        <rect
                          x={pos.x - 62}
                          y={pos.y - 14}
                          width={124}
                          height={28}
                          rx={14}
                          className="fill-surface stroke-line-strong"
                          strokeWidth="1.2"
                        />
                        <text
                          x={pos.x}
                          y={pos.y + 4}
                          textAnchor="middle"
                          className="fill-text text-[11px] font-medium"
                        >
                          {short}
                        </text>
                      </g>
                    );
                  })}
                  {visualConcepts.map(node => {
                    const pos = nodePositions.get(node.id)!;
                    const short = node.label.length > 8 ? `${node.label.slice(0, 7)}…` : node.label;
                    return (
                      <g
                        key={node.id}
                        className="cursor-pointer"
                        onClick={() => {
                          onSelectNode(node);
                          onClose();
                        }}
                      >
                        <rect
                          x={pos.x - 44}
                          y={pos.y - 13}
                          width={88}
                          height={26}
                          rx={13}
                          className="fill-accent-soft stroke-accent/50"
                          strokeWidth="1.2"
                        />
                        <text
                          x={pos.x}
                          y={pos.y + 4}
                          textAnchor="middle"
                          className="fill-accent text-[11px] font-medium"
                        >
                          {short}
                        </text>
                      </g>
                    );
                  })}
                </svg>
              </div>

              <div className="space-y-2">
                <p className="text-cap font-medium text-text-3">主线提问（点击回看）</p>
                <div className="flex flex-wrap items-center gap-2">
                  {questions.map((node, index) => (
                    <button
                      key={node.id}
                      type="button"
                      onClick={() => {
                        onSelectNode(node);
                        onClose();
                      }}
                      className="inline-flex items-center gap-2 rounded-panel border border-line bg-surface-2/70 px-3 py-2 text-left text-meta font-medium text-text transition-colors hover:border-accent/50 hover:bg-surface"
                    >
                      <span className="inline-flex size-5 items-center justify-center rounded-full bg-accent-soft text-cap text-accent tabular-nums">
                        {index + 1}
                      </span>
                      <span className="max-w-[220px] truncate">{node.label}</span>
                    </button>
                  ))}
                </div>
              </div>

              {concepts.length > 0 ? (
                <div className="space-y-2 border-t border-line/70 pt-3">
                  <p className="text-cap font-medium text-text-3">已触达概念（点击右侧下钻）</p>
                  <div className="flex flex-wrap gap-2">
                    {concepts.map(node => (
                      <button
                        key={node.id}
                        type="button"
                        onClick={() => {
                          onSelectNode(node);
                          onClose();
                        }}
                        className="inline-flex items-center gap-1.5 rounded-pill border border-accent/30 bg-accent-soft/50 px-3 py-1.5 text-meta font-medium text-accent transition-colors hover:bg-accent-soft"
                      >
                        <span>{node.label}</span>
                      </button>
                    ))}
                  </div>
                </div>
              ) : null}
            </>
          )}
        </div>
      </div>
    </div>
  );
}

export type MindScapeTermSelector = (term: ExplorableTerm) => void;
