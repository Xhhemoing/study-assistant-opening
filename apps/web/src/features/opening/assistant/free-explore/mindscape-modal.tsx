"use client";

import { Network, X } from "lucide-react";
import { useEffect, useId, useRef } from "react";
import { ui } from "../../v3/ui/controls";
import type { ExplorableTerm, MindMapGraph, MindMapNode } from "./exploration-parser";

type Props = {
  open: boolean;
  graph: MindMapGraph;
  onClose: () => void;
  onSelectNode: (node: MindMapNode) => void;
  onExploreTerm?: MindScapeTermSelector;
};

/**
 * Automatic read-only MindScape overview generated from the live conversation.
 * Zero manual layout tax: clicking any question or concept jumps right back in.
 */
export function MindScapeModal({ open, graph, onClose, onSelectNode, onExploreTerm }: Props) {
  const arrowId = useId();
  const dialogRef = useRef<HTMLDivElement>(null);
  const closeButtonRef = useRef<HTMLButtonElement>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (!open) return;
    previousFocusRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const frame = window.requestAnimationFrame(() => closeButtonRef.current?.focus({ preventScroll: true }));
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.isComposing || event.keyCode === 229) return;
      if (event.key === "Escape") {
        if (event.defaultPrevented) return;
        event.preventDefault();
        event.stopPropagation();
        onCloseRef.current();
      } else if (event.key === "Tab" && dialogRef.current) {
        const focusable = Array.from(
          dialogRef.current.querySelectorAll<HTMLElement>(
            'button:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])',
          ),
        );
        if (focusable.length === 0) return;
        const first = focusable[0]!;
        const last = focusable[focusable.length - 1]!;
        if (event.shiftKey && document.activeElement === first) {
          event.preventDefault();
          last.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault();
          first.focus();
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.cancelAnimationFrame(frame);
      window.removeEventListener("keydown", onKeyDown);
      if (previousFocusRef.current?.isConnected) {
        previousFocusRef.current.focus({ preventScroll: true });
      }
      previousFocusRef.current = null;
    };
  }, [open]);

  if (!open) return null;

  const questions = graph.nodes.filter(node => node.kind === "question");
  const concepts = graph.nodes.filter(node => node.kind === "concept");
  const questionNumber = new Map(questions.map((node, i) => [node.id, i + 1]));
  const parent = new Map(graph.edges.map(edge => [edge.to, edge.from]));
  const visualQuestions = questions.slice(-4);
  const visualConcepts = concepts.filter(node =>
    !questions.length || visualQuestions.some(question => question.id === parent.get(node.id)),
  ).slice(-6);
  // Horizontal centres must be more than one 124px question apart to leave space for the arrow.
  const svgWidth = Math.max(360, (visualQuestions.length + 1) * 158, (visualConcepts.length + 1) * 102);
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
      ref={dialogRef}
      role="dialog"
      aria-modal="true"
      data-state="open"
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
          <button ref={closeButtonRef} type="button" className={ui.iconSm} aria-label="关闭脉络图" onClick={onClose}>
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
              <div className="overflow-x-auto rounded-panel border border-line bg-surface-2/40 p-2">
                <svg
                  viewBox={`0 0 ${svgWidth} ${svgHeight}`}
                  className="h-auto w-full"
                  style={{ minWidth: svgWidth * 0.86 }}
                  role="img"
                  aria-label="最近的提问与概念，箭头指向下一问或回答中出现的概念"
                >
                  <defs>
                    <marker id={arrowId} viewBox="0 0 8 8" refX="8" refY="4" markerWidth="6" markerHeight="6" orient="auto">
                      <path d="M0 0 L8 4 L0 8 Z" className="fill-accent" />
                    </marker>
                  </defs>
                  {visualEdges.map(edge => {
                    const from = nodePositions.get(edge.from)!;
                    const to = nodePositions.get(edge.to)!;
                    const sameRow = from.y === to.y;
                    const d = sameRow
                      ? `M ${from.x + (to.x >= from.x ? 62 : -62)} ${from.y} L ${to.x + (to.x >= from.x ? -62 : 62)} ${to.y}`
                      : `M ${from.x} ${from.y + 14} C ${from.x} ${(from.y + to.y) / 2}, ${to.x} ${(from.y + to.y) / 2}, ${to.x} ${to.y - 14}`;
                    return (
                      <path
                        key={`${edge.from}->${edge.to}`}
                        d={d}
                        fill="none"
                        strokeWidth="1.5"
                        markerEnd={`url(#${arrowId})`}
                        className="stroke-accent"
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
                  <p className="text-cap font-medium text-text-3">点概念回看原回答，或接着追问</p>
                  <div className="flex flex-wrap gap-2">
                    {concepts.map(node => {
                      const number = questionNumber.get(parent.get(node.id) ?? "");
                      const term = node.term;
                      const label = number ? `第 ${number} 问 · ${node.label}` : node.label;
                      return (
                        <div key={node.id} className="inline-flex max-w-full items-center rounded-panel border border-accent/30 text-meta text-accent">
                          <button type="button" aria-label={`回看原回答，${label}`} className="min-w-0 break-words px-3 py-2 text-left hover:bg-accent-soft"
                            onClick={() => { onSelectNode(node); onClose(); }}>{label}</button>
                          {term && onExploreTerm ? (
                            <button type="button" aria-label={`追问，${label}`} className="shrink-0 border-l border-accent/30 px-3 py-2 hover:bg-accent-soft"
                              onClick={() => { onExploreTerm(term); onClose(); }}>追问</button>
                          ) : null}
                        </div>
                      );
                    })}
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
