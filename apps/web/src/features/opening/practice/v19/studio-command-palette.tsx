"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeftRight, BookOpen, Cpu, FileText, Search, ShieldCheck, X } from "lucide-react";
import { FREE_EXPLORE_MODULES } from "../free-explore-curriculum";
import { resolveAtomMasteryStatus, type KnowledgeAtomGraph, type KnowledgeAtomNode } from "../knowledge-atom-graph";
import type { StudioC408ProgramId } from "../studio-c408-programs";
import { STUDIO_PRIMARY_SOURCES } from "../studio-primary-sources";
import type { CourseScope } from "../studio-course-scope";
import type { StudioUploadedMaterial } from "../studio-local-store";
import type { WorkbenchSubject } from "../workbench-contract";

export type StudioCommandPaletteProps = {
  open: boolean;
  graph: KnowledgeAtomGraph;
  focalNodeId: string;
  courseScope: CourseScope;
  subjectMasteryMap: Partial<Record<WorkbenchSubject, "solid" | "practiced">>;
  uploadedMaterials: readonly StudioUploadedMaterial[];
  onClose: () => void;
  onSelectFocal: (nodeId: string, nextZoom?: number) => void;
  onCompareNodes: (leftNodeId: string, rightNodeId: string) => void;
  onEnterClosedBook: (subject: WorkbenchSubject, problemId?: string) => void;
  onOpenVmScratch?: (nodeId: string, programId: StudioC408ProgramId) => void;
  onChangeCourseScope: (scope: CourseScope) => void;
};

type PaletteResult =
  | { kind: "node"; node: KnowledgeAtomNode; mastery: "solid" | "practiced" | "unseen" }
  | { kind: "section"; id: string; title: string; subtitle: string; moduleId: string; nodeId: string }
  | { kind: "material"; id: string; title: string; snippet: string; nodeId: string };

/**
 * V21 Freeform Instant Command Palette (`⌘K` / Click Topbar Focal Title, <=215 LOC):
 * - Replaces static 12-pill navigation walls with zero-resting-clutter instant jump across:
 *   1) All curriculum nodes (jump, ⇄ compare side-by-side with current focal, or launch closed-book)
 *   2) Full OpenStax / OSTEP textbook sections & theorems (-> Z3 原书)
 *   3) User's uploaded handout chunks (-> Z3 原书)
 * - Strictly disarmed during CLOSED_BOOK mode so learners cannot peek materials mid-exam.
 */
export function StudioCommandPalette({
  open,
  graph,
  focalNodeId,
  courseScope,
  subjectMasteryMap,
  uploadedMaterials,
  onClose,
  onSelectFocal,
  onCompareNodes,
  onEnterClosedBook,
  onOpenVmScratch,
  onChangeCourseScope,
}: StudioCommandPaletteProps) {
  const [query, setQuery] = useState("");
  const [activeIdx, setActiveIdx] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const results = useMemo<PaletteResult[]>(() => {
    const q = query.trim().toLowerCase();
    const out: PaletteResult[] = [];

    for (const node of graph.nodes) {
      if (courseScope !== "all" && node.courseId !== courseScope) continue;
      const hay = `${node.title} ${node.skeleton} ${node.generalFormula ?? ""} ${node.courseId}`.toLowerCase();
      if (!q || hay.includes(q)) {
        const st = resolveAtomMasteryStatus(node, subjectMasteryMap);
        out.push({
          kind: "node",
          node,
          mastery: st === "solid" ? "solid" : st === "practiced" ? "practiced" : "unseen",
        });
      }
    }

    if (q.length > 0) {
      for (const src of STUDIO_PRIMARY_SOURCES) {
        if (courseScope !== "all" && src.courseId !== courseScope) continue;
        const hay = `${src.sourceTitle} ${src.locator} ${src.archivalPassage} ${src.glossZh.join(" ")}`.toLowerCase();
        if (hay.includes(q)) {
          out.push({
            kind: "section",
            id: src.id,
            title: `${src.sourceTitle} · ${src.locator}`,
            subtitle: src.archivalPassage.slice(0, 72),
            moduleId: src.id,
            nodeId: src.atomIds[0] ?? focalNodeId,
          });
        }
      }
      for (const mod of FREE_EXPLORE_MODULES) {
        if (courseScope !== "all" && mod.courseId !== courseScope) continue;
        const linkedNode = graph.nodes.find(n => n.moduleId === mod.id);
        const nodeId = linkedNode?.id ?? focalNodeId;
        for (const sec of mod.sections) {
          const hay = `${mod.title} ${sec.heading} ${sec.theoremBox?.statement ?? ""} ${sec.paragraphs[0] ?? ""}`.toLowerCase();
          if (hay.includes(q)) {
            out.push({
              kind: "section",
              id: `${mod.id}-${sec.id}`,
              title: sec.heading,
              subtitle: `${mod.sourceCitation ?? mod.title}`,
              moduleId: mod.id,
              nodeId,
            });
          }
        }
      }

      for (const mat of uploadedMaterials) {
        if (!mat.enabled) continue;
        if (courseScope !== "all" && mat.courseId !== courseScope) continue;
        const fallbackNode = graph.nodes.find(n => n.courseId === mat.courseId)?.id ?? focalNodeId;
        for (const ch of mat.chunks) {
          const hay = `${mat.title} ${ch.heading} ${ch.text}`.toLowerCase();
          if (hay.includes(q)) {
            out.push({
              kind: "material",
              id: `${mat.id}-${ch.id}`,
              title: `${mat.title} · ${ch.heading}`,
              snippet: ch.text.slice(0, 72),
              nodeId: fallbackNode,
            });
          }
        }
      }
    }

    return out.slice(0, 14);
  }, [query, courseScope, graph.nodes, subjectMasteryMap, uploadedMaterials, focalNodeId]);

  useEffect(() => {
    setActiveIdx(0);
  }, [query, courseScope, open]);

  useEffect(() => {
    if (!open) return;
    setQuery("");
    setActiveIdx(0);
    const t = window.setTimeout(() => inputRef.current?.focus(), 20);
    function onKey(e: KeyboardEvent) {
      if (e.isComposing || e.keyCode === 229) return;
      if (e.key === "Escape") {
        e.stopPropagation();
        onClose();
      } else if (e.key === "ArrowDown") {
        e.preventDefault();
        setActiveIdx(i => (results.length > 0 ? (i + 1) % results.length : 0));
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        setActiveIdx(i => (results.length > 0 ? (i - 1 + results.length) % results.length : 0));
      } else if (e.key === "Enter" && results[activeIdx]) {
        e.preventDefault();
        const item = results[activeIdx]!;
        if (item.kind === "node") {
          onSelectFocal(item.node.id, 0.72);
        } else {
          onSelectFocal(item.nodeId, 0.95);
        }
        onClose();
      }
    }
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.clearTimeout(t);
      window.removeEventListener("keydown", onKey, true);
    };
  }, [open, onClose, results, activeIdx, onSelectFocal]);

  if (!open) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="自由直达与双栏对比"
      data-testid="studio-command-palette"
      className="fixed inset-0 z-50 flex items-start justify-center px-3 pt-[10vh] sm:px-6"
    >
      <button
        type="button"
        aria-label="关闭快速跳转面板"
        onClick={onClose}
        className="fixed inset-0 bg-ink/35"
      />
      <div className="v19-elevated v20-ink-settle relative z-10 w-full max-w-[580px] overflow-hidden rounded-[16px]">
        <div className="v19-hair-b flex items-center gap-2.5 px-4 py-3">
          <Search size={16} aria-hidden="true" className="shrink-0 text-studio-pine" />
          <input
            ref={inputRef}
            type="text"
            data-testid="command-palette-input"
            value={query}
            onChange={e => setQuery(e.target.value)}
            placeholder="搜任意知识点、原书定理、自传讲义，或选一个与当前并排对比…"
            aria-label="搜索知识点、原书章节或讲义"
            className="min-h-8 flex-1 rounded-ctl bg-transparent px-1 text-ui text-text placeholder:text-text-3 focus-visible:outline-2 focus-visible:outline-focus-ring max-sm:text-[16px]"
          />
          <button
            type="button"
            aria-label="关闭快速跳转"
            onClick={onClose}
            className="inline-flex size-8 items-center justify-center rounded-pill text-text-3 hover:bg-studio-well hover:text-text"
          >
            <X size={15} aria-hidden="true" />
          </button>
        </div>

        {/* Quick Course Scope Row */}
        <div className="v19-hair-b flex flex-wrap items-center gap-1.5 px-4 py-2 text-micro">
          <span className="text-text-3">范围：</span>
          {(
            [
              { id: "all", label: "全部课程" },
              { id: "math", label: "高等数学" },
              { id: "cs408", label: "计算机 408" },
            ] as const
          ).map(sc => (
            <button
              key={sc.id}
              type="button"
              onClick={() => onChangeCourseScope(sc.id)}
              className={`min-h-7 rounded-pill px-2.5 font-medium transition-colors ${
                courseScope === sc.id
                  ? "bg-studio-pine-soft text-studio-pine"
                  : "text-text-2 hover:bg-studio-well hover:text-text"
              }`}
            >
              {sc.label}
            </button>
          ))}
        </div>

        <div className="max-h-[56dvh] divide-y divide-line-hair overflow-y-auto px-2 py-1.5">
          {results.length === 0 ? (
            <p className="px-3 py-6 text-center text-cap text-text-3">
              没有匹配到内容，试试搜“洛必达”“去心”“Belady”“TCP”或你导入的讲义关键词。
            </p>
          ) : (
            results.map((item, idx) => {
              const highlighted = idx === activeIdx;
              if (item.kind === "node") {
                const isCurrent = item.node.id === focalNodeId;
                return (
                  <div
                    key={item.node.id}
                    className={`flex items-center justify-between gap-2 rounded-[10px] px-2.5 py-2 ${
                      highlighted ? "bg-studio-well/80" : "hover:bg-studio-well/65"
                    }`}
                  >
                    <button
                      type="button"
                      data-testid={`palette-node-${item.node.id}`}
                      onClick={() => {
                        onSelectFocal(item.node.id, 0.72);
                        onClose();
                      }}
                      className="min-w-0 flex-1 text-left"
                    >
                      <div className="flex items-center gap-2 text-ui font-medium text-text">
                        <span aria-hidden="true" className="font-mono text-cap text-studio-pine">
                          {item.mastery === "solid" ? "●" : item.mastery === "practiced" ? "○" : "·"}
                        </span>
                        <span className="truncate">{item.node.title}</span>
                        {isCurrent ? (
                          <span className="shrink-0 rounded-pill bg-studio-pine-soft px-2 py-0.5 text-micro text-studio-pine">
                            当前
                          </span>
                        ) : null}
                      </div>
                      <p className="mt-0.5 truncate pl-4 text-cap text-text-3">{item.node.skeleton}</p>
                    </button>

                    <div className="flex shrink-0 items-center gap-1">
                      {!isCurrent ? (
                        <button
                          type="button"
                          data-testid={`palette-compare-${item.node.id}`}
                          onClick={() => {
                            onCompareNodes(focalNodeId, item.node.id);
                            onClose();
                          }}
                          title="与当前焦点并排对比"
                          className="inline-flex min-h-8 items-center gap-1 rounded-pill px-2.5 text-micro font-medium text-text-2 hover:bg-studio-paper hover:text-studio-pine"
                        >
                          <ArrowLeftRight size={12} aria-hidden="true" />
                          <span>对比</span>
                        </button>
                      ) : null}
                      {item.node.masteryScope === "study_only" && item.node.c408ProgramId && onOpenVmScratch ? (
                        <button
                          type="button"
                          data-testid={`palette-vm-${item.node.id}`}
                          onClick={() => {
                            onOpenVmScratch(item.node.id, item.node.c408ProgramId!);
                            onClose();
                          }}
                          className="inline-flex min-h-8 items-center gap-1 rounded-pill px-2.5 text-micro font-semibold text-studio-pine hover:bg-studio-pine-soft"
                        >
                          <Cpu size={12} aria-hidden="true" />
                          <span>虚拟机</span>
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => {
                            onEnterClosedBook(
                              item.node.linkedSubject,
                              item.node.masteryScope === "study_only" ? undefined : item.node.linkedProblemId,
                            );
                            onClose();
                          }}
                          className="inline-flex min-h-8 items-center gap-1 rounded-pill px-2.5 text-micro font-semibold text-studio-pine hover:bg-studio-pine-soft"
                        >
                          <ShieldCheck size={12} aria-hidden="true" />
                          <span>自测</span>
                        </button>
                      )}
                    </div>
                  </div>
                );
              }

              if (item.kind === "section") {
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      onSelectFocal(item.nodeId, 0.95);
                      onClose();
                    }}
                    className={`flex w-full items-center gap-2.5 rounded-[10px] px-2.5 py-2 text-left ${
                      highlighted ? "bg-studio-well/80" : "hover:bg-studio-well/65"
                    }`}
                  >
                    <BookOpen size={14} aria-hidden="true" className="shrink-0 text-studio-pine" />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-ui font-medium text-text">{item.title}</p>
                      <p className="truncate text-cap text-text-3">原书 · {item.subtitle}</p>
                    </div>
                  </button>
                );
              }

              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    onSelectFocal(item.nodeId, 0.95);
                    onClose();
                  }}
                  className={`flex w-full items-center gap-2.5 rounded-[10px] px-2.5 py-2 text-left ${
                    highlighted ? "bg-studio-well/80" : "hover:bg-studio-well/65"
                  }`}
                >
                  <FileText size={14} aria-hidden="true" className="shrink-0 text-studio-pine" />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-ui font-medium text-text">{item.title}</p>
                    <p className="truncate text-cap text-text-3">{item.snippet}</p>
                  </div>
                </button>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}
