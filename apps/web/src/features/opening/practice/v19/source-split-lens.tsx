"use client";

import { useEffect, useMemo, useState, type ChangeEvent, type FormEvent } from "react";
import { ArrowLeftRight, ArrowRight, ChevronDown, ExternalLink, PanelRightOpen, Search, Trash2, Upload, X } from "lucide-react";
import { findAtomById, type KnowledgeAtomGraph } from "../knowledge-atom-graph";
import type { StudioGroundedSourceChunk } from "../studio-agent-service";
import type { StudioC408ProgramId } from "../studio-c408-programs";
import { compileHandoutStudyPack, type StudioUploadedMaterial } from "../studio-local-store";
import { getPrimarySourcesForAtom, STUDIO_PRIMARY_SOURCES } from "../studio-primary-sources";
import type { WorkbenchSubject } from "../workbench-contract";
import { ParametricProbeRegistry } from "./parametric-probe-registry";
import { SelectionInkPopover } from "./selection-ink-popover";
import type { CompanionToolTab, ProbePresetOverride, StageSplit } from "./stage-types";

export type SourceSplitLensProps = {
  graph: KnowledgeAtomGraph;
  focalNodeId: string;
  split: StageSplit;
  highlightedRefId?: string | null;
  activeSessionToken?: string;
  uploadedMaterials: readonly StudioUploadedMaterial[];
  groundedSources: readonly StudioGroundedSourceChunk[];
  probeOverride?: ProbePresetOverride | null;
  onExitCompare: () => void;
  onCompareNodes: (leftNodeId: string, rightNodeId: string) => void;
  onOpenCompanion: (tab: CompanionToolTab) => void;
  onOpenVmScratch?: (programId: StudioC408ProgramId) => void;
  onSendSelectionToScratch: (selectedText: string) => void;
  onParkDoubt: (text: string) => void;
  onAddMaterial: (title: string, rawText: string, kind: "text" | "markdown" | "pdf_text") => void;
  onToggleMaterial: (id: string) => void;
  onDeleteMaterial: (id: string) => void;
  onAddNote: (cue: string, body: string) => void;
  onSelectFocal: (nodeId: string, nextZoom?: number) => void;
  onEnterClosedBook: (
    subject: WorkbenchSubject,
    problemId?: string,
    extraExcludeIds?: readonly string[],
    capturedText?: string,
  ) => void;
};

function highlightMatch(text: string, query: string) {
  if (!query) return text;
  const idx = text.toLowerCase().indexOf(query.toLowerCase());
  if (idx < 0) return text;
  return (
    <>
      {text.slice(0, idx)}
      <mark className="rounded bg-studio-pine-soft px-0.5 text-text">{text.slice(idx, idx + query.length)}</mark>
      {text.slice(idx + query.length)}
    </>
  );
}

/**
 * V22 Archival Primary-Source Edition (Z3 原书) & Free Swappable 50/50 Compare:
 * - 0% duplication with Z2 `LivingBookLens`! Never re-renders `matchedModule.sections` or `workedExample.steps`.
 * - Renders authentic archival quotations / section anchor entries (`STUDIO_PRIMARY_SOURCES`) inside a
 *   distinct document folio (`.v22-archival-folio`) with monospace locator gutter, edition, rights notice,
 *   line-by-line Kaoyan Chinese gloss, and full-text searchable uploaded handout folio!
 */
export function SourceSplitLens({
  graph,
  focalNodeId,
  split,
  highlightedRefId,
  activeSessionToken,
  uploadedMaterials,
  groundedSources,
  probeOverride,
  onExitCompare,
  onCompareNodes,
  onOpenCompanion,
  onOpenVmScratch,
  onSendSelectionToScratch,
  onParkDoubt,
  onAddMaterial,
  onToggleMaterial,
  onDeleteMaterial,
  onAddNote,
  onSelectFocal,
  onEnterClosedBook,
}: SourceSplitLensProps) {
  const [uploadOpen, setUploadOpen] = useState(false);
  const [matTitle, setMatTitle] = useState("");
  const [matBody, setMatBody] = useState("");
  const [searchQuery, setSearchQuery] = useState("");
  const [mobileTab, setMobileTab] = useState<"book" | "materials">("book");
  const [expandedMatId, setExpandedMatId] = useState<string | null>(null);
  const [revealedClozeIds, setRevealedClozeIds] = useState<Record<string, boolean>>({});
  const [pickerSide, setPickerSide] = useState<"left" | "right" | null>(null);

  useEffect(() => {
    if (!pickerSide) return;
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        setPickerSide(null);
      }
    }
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [pickerSide]);

  // Unconditional Hooks BEFORE any mode early return (prevents React hook-order crash!)
  const focal = findAtomById(graph, focalNodeId);
  const shortTitle = focal.title.split("·")[0]?.trim() || focal.title;
  const q = searchQuery.trim().toLowerCase();

  const archivalSources = useMemo(() => {
    const base = q
      ? STUDIO_PRIMARY_SOURCES.filter(src => {
          const hay = `${src.sourceTitle} ${src.locator} ${src.archivalPassage} ${src.glossZh.join(" ")} ${src.examLinkage}`.toLowerCase();
          return hay.includes(q);
        })
      : getPrimarySourcesForAtom(focal.id);
    return base;
  }, [focal.id, q]);

  const relatedArchivalCount = STUDIO_PRIMARY_SOURCES.filter(s => s.courseId === focal.courseId).length;

  // ===== Mode 1: Free Swappable 50/50 Side-by-Side Concept Comparison =====
  if (split.kind === "COMPARE_NODES") {
    const leftNode = findAtomById(graph, split.leftNodeId);
    const rightNode = findAtomById(graph, split.rightNodeId);
    const leftShort = leftNode.title.split("·")[0]?.trim() || leftNode.title;
    const rightShort = rightNode.title.split("·")[0]?.trim() || rightNode.title;

    return (
      <section
        aria-label="双概念自由并排对比"
        data-testid="director-compare-split"
        className="mx-auto w-full max-w-[1220px] px-4 py-6 sm:px-8"
      >
        <div className="v19-hair-b mb-5 flex flex-wrap items-center justify-between gap-3 pb-3.5">
          <div className="space-y-1">
            <p className="text-cap font-medium text-studio-pine">
              自由双栏对比 · 点击任意一侧标题可随时互换 18 个知识点
            </p>
            <div className="relative flex flex-wrap items-center gap-2">
              <button
                type="button"
                data-testid="compare-pick-left"
                onClick={() => setPickerSide(s => (s === "left" ? null : "left"))}
                className="inline-flex min-h-9 items-center gap-1 rounded-pill bg-studio-well px-3 font-serif text-read font-semibold text-text hover:text-studio-pine"
              >
                <span>{leftShort}</span>
                <ChevronDown size={14} aria-hidden="true" />
              </button>
              <ArrowLeftRight size={15} aria-hidden="true" className="text-studio-pine" />
              <button
                type="button"
                data-testid="compare-pick-right"
                onClick={() => setPickerSide(s => (s === "right" ? null : "right"))}
                className="inline-flex min-h-9 items-center gap-1 rounded-pill bg-studio-well px-3 font-serif text-read font-semibold text-text hover:text-studio-pine"
              >
                <span>{rightShort}</span>
                <ChevronDown size={14} aria-hidden="true" />
              </button>

              {pickerSide ? (
                <>
                  <button
                    type="button"
                    aria-label="关闭节点对比菜单"
                    onClick={() => setPickerSide(null)}
                    className="fixed inset-0 z-20 cursor-default"
                  />
                  <div
                    role="menu"
                    data-testid="compare-node-picker-menu"
                    className="v19-elevated absolute left-0 top-[calc(100%+6px)] z-30 max-h-[280px] w-[280px] space-y-0.5 overflow-y-auto rounded-[12px] p-1.5"
                  >
                    {graph.nodes.map(n => (
                      <button
                        key={n.id}
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          if (pickerSide === "left") onCompareNodes(n.id, rightNode.id);
                          else onCompareNodes(leftNode.id, n.id);
                          setPickerSide(null);
                        }}
                        className="flex min-h-9 w-full items-center justify-between rounded-md px-2.5 text-left text-cap text-text hover:bg-studio-well hover:text-studio-pine"
                      >
                        <span className="truncate">{n.title}</span>
                      </button>
                    ))}
                  </div>
                </>
              ) : null}
            </div>
          </div>
          <button
            type="button"
            data-testid="exit-compare-split-btn"
            onClick={onExitCompare}
            className="inline-flex min-h-9 items-center gap-1 rounded-pill bg-studio-well px-3 text-cap font-medium text-text hover:text-studio-pine"
          >
            <X size={13} aria-hidden="true" />
            <span>关闭对比</span>
          </button>
        </div>

        <div className="v19-well mb-6 grid grid-cols-1 gap-3 px-4 py-3 text-cap sm:grid-cols-2">
          <p className="text-text-2">
            <strong className="text-studio-pine">{leftShort} 易错红线：</strong>
            {leftNode.pitfall ?? leftNode.skeleton}
          </p>
          <p className="text-text-2 sm:border-l sm:border-l-line-hair sm:pl-4">
            <strong className="text-studio-pine">{rightShort} 易错红线：</strong>
            {rightNode.pitfall ?? rightNode.skeleton}
          </p>
        </div>

        <div className="grid grid-cols-1 gap-8 lg:grid-cols-2">
          {[leftNode, rightNode].map((node, idx) => (
            <div key={`${node.id}-${idx}`} className={idx === 1 ? "v19-hair-l space-y-4 lg:pl-8" : "space-y-4"}>
              <div className="flex items-center justify-between gap-2">
                <h2 className="font-serif text-[20px] font-semibold text-text">{node.title}</h2>
                <button
                  type="button"
                  onClick={() => {
                    onExitCompare();
                    onSelectFocal(node.id, 0.72);
                  }}
                  className="shrink-0 text-cap font-medium text-studio-pine hover:underline"
                >
                  去精学 →
                </button>
              </div>
              <p className="font-serif text-read leading-relaxed text-text-2">{node.skeleton}</p>
              {node.generalFormula ? (
                <div className="v19-well overflow-x-auto px-4 py-2.5 font-[family-name:var(--font-math)] text-ui text-text">
                  {node.generalFormula}
                </div>
              ) : null}
              <ParametricProbeRegistry node={node} compact presetOverride={probeOverride} />
              {node.refs[0] ? (
                <p className="text-cap text-text-3">
                  出处：{node.refs[0].sourceTitle} · {node.refs[0].locator}
                </p>
              ) : null}
            </div>
          ))}
        </div>
      </section>
    );
  }

  // ===== Mode 2: V22 Authentic Archival Primary-Source Reader (0% Z2 Duplication!) =====
  function handleSaveUpload(e: FormEvent) {
    e.preventDefault();
    if (!matBody.trim()) return;
    onAddMaterial(matTitle.trim() || "本课自传讲义", matBody.trim(), "markdown");
    setMatTitle("");
    setMatBody("");
    setUploadOpen(false);
  }

  function handleFileImport(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string" && reader.result.trim()) {
        onAddMaterial(file.name.replace(/\.(md|txt)$/i, ""), reader.result, "markdown");
        setUploadOpen(false);
      }
    };
    reader.readAsText(file, "utf-8");
  }

  return (
    <SelectionInkPopover
      sourceView="source"
      activeSessionToken={activeSessionToken}
      groundedSources={groundedSources}
      onSaveNote={sel => onAddNote(shortTitle.slice(0, 14), sel)}
      onParkDoubt={sel => onParkDoubt(`[原书·${shortTitle}] ${sel}`)}
      onSendToScratch={onSendSelectionToScratch}
    >
      <section
        aria-label="原典出处与自有讲义档案"
        data-testid="lens-z3-source-proof"
        data-surface="document"
        className="mx-auto w-full max-w-[1160px] space-y-5 px-4 py-6 sm:px-8"
      >
        {/* Top Archival Search & Actions */}
        <div className="v19-hair-b flex flex-wrap items-center justify-between gap-3 pb-3.5">
          <div className="flex min-w-[200px] flex-1 items-center gap-2 rounded-pill bg-studio-well px-3.5 py-1.5">
            <Search size={14} aria-hidden="true" className="shrink-0 text-text-3" />
            <input
              type="text"
              data-testid="z3-source-search-input"
              value={searchQuery}
              onChange={e => setSearchQuery(e.target.value)}
              placeholder={`检索 OpenStax / OSTEP / RFC / ODS 原典（本课 ${relatedArchivalCount} 份档案）与自传讲义…`}
              aria-label="在原典档案与讲义中检索"
              className="min-h-7 flex-1 rounded-ctl bg-transparent text-cap text-text placeholder:text-text-3 focus-visible:outline-2 focus-visible:outline-focus-ring max-sm:text-[16px]"
            />
            {searchQuery ? (
              <button
                type="button"
                aria-label="清空检索"
                onClick={() => setSearchQuery("")}
                className="text-text-3 hover:text-text"
              >
                <X size={13} aria-hidden="true" />
              </button>
            ) : null}
          </div>

          <div className="flex flex-wrap items-center gap-3 text-cap">
            <button
              type="button"
              data-testid="z3-toggle-upload-btn"
              onClick={() => setUploadOpen(v => !v)}
              className="inline-flex min-h-9 items-center gap-1 font-medium text-studio-pine hover:underline"
            >
              <Upload size={13} aria-hidden="true" />
              <span>{uploadOpen ? "收起导入" : "+ 导入讲义"}</span>
            </button>
            <button
              type="button"
              onClick={() => onOpenCompanion("notes")}
              className="inline-flex min-h-9 items-center gap-1 font-medium text-text-2 hover:text-studio-pine"
            >
              <PanelRightOpen size={13} aria-hidden="true" />
              <span>打开手记舱</span>
            </button>
            <button
              type="button"
              onClick={() => onSelectFocal(focal.id, 0.72)}
              className="font-medium text-text-3 hover:text-text"
            >
              ← 回精学
            </button>
          </div>
        </div>

        {/* Mobile Segmented Switcher */}
        <div className="flex items-center gap-2 lg:hidden">
          <button
            type="button"
            onClick={() => setMobileTab("book")}
            className={`min-h-9 flex-1 rounded-pill text-cap font-medium ${
              mobileTab === "book" ? "bg-studio-pine text-studio-on-pine" : "bg-studio-well text-text-2"
            }`}
          >
            公开原典档案 ({archivalSources.length})
          </button>
          <button
            type="button"
            onClick={() => setMobileTab("materials")}
            className={`min-h-9 flex-1 rounded-pill text-cap font-medium ${
              mobileTab === "materials" ? "bg-studio-pine text-studio-on-pine" : "bg-studio-well text-text-2"
            }`}
          >
            我的讲义 ({uploadedMaterials.length})
          </button>
        </div>

        {uploadOpen ? (
          <form onSubmit={handleSaveUpload} className="v19-well space-y-2.5 p-4 animate-enter">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <input
                type="text"
                data-testid="material-title-input"
                value={matTitle}
                onChange={e => setMatTitle(e.target.value)}
                placeholder="讲义名称（如：张宇高数第 1 章讲义）"
                aria-label="资料名称"
                className="min-h-9 flex-1 rounded-ctl bg-studio-paper px-3 text-ui text-text placeholder:text-text-3 max-sm:text-[16px]"
              />
              <label className="inline-flex min-h-9 cursor-pointer items-center gap-1 rounded-pill bg-studio-paper px-3 text-cap font-medium text-studio-pine">
                <Upload size={12} aria-hidden="true" />
                <span>导入 .md / .txt</span>
                <input type="file" accept=".md,.txt,text/plain,text/markdown" onChange={handleFileImport} className="sr-only" />
              </label>
            </div>
            <textarea
              data-testid="material-body-input"
              rows={4}
              value={matBody}
              onChange={e => setMatBody(e.target.value)}
              placeholder="粘贴你的课程 PDF 摘录、网课笔记或讲义正文，保存后将按章节分块挂入星图并参与划词定位…"
              aria-label="讲义正文内容"
              className="w-full rounded-ctl bg-studio-paper p-3 text-ui leading-relaxed text-text placeholder:text-text-3 max-sm:text-[16px]"
            />
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setUploadOpen(false)} className="px-3 text-cap text-text-3 hover:text-text">
                取消
              </button>
              <button
                type="submit"
                data-testid="material-save-btn"
                disabled={!matBody.trim()}
                className="min-h-9 rounded-pill bg-studio-pine px-4 text-cap font-semibold text-studio-on-pine disabled:opacity-40"
              >
                保存并挂入知识图谱
              </button>
            </div>
          </form>
        ) : null}

        <div className="grid grid-cols-1 gap-8 lg:grid-cols-[1.45fr_0.95fr]">
          {/* Left Column: Genuine Archival Primary-Source Folio (Strictly distinct from Z2!) */}
          <div className={`space-y-5 ${mobileTab === "materials" ? "hidden lg:block" : ""}`}>
            <header className="space-y-1">
              <p className="text-cap font-medium text-studio-pine">
                公开原典原文档案 · 逐句对照版本、节次与授权来源（划选任意原文可原地讲透）
              </p>
              <h1 data-testid="stage-focal-heading" className="font-serif text-[23px] font-semibold text-text sm:text-[26px]">
                {focal.title} · 原典出处
              </h1>
            </header>

            {archivalSources.length === 0 ? (
              <p className="v19-well p-4 text-ui text-text-2">
                原典档案里没有找到包含「{searchQuery}」的段落，请换个关键词或查看右侧自传讲义。
              </p>
            ) : (
              archivalSources.map((src, srcIdx) => {
                const isHl = srcIdx === 0 && Boolean(highlightedRefId && src.atomIds.includes(focal.id));
                return (
                  <article
                    key={src.id}
                    data-testid={`archival-source-${src.id}`}
                    data-epistemic="source_quoted"
                    className={`v22-archival-folio space-y-3.5 p-5 ${isHl ? "ring-1 ring-studio-pine" : ""}`}
                  >
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="space-y-0.5">
                        <p className="font-serif text-[17.5px] font-semibold text-text">{src.sourceTitle}</p>
                        <p className="font-mono text-micro text-studio-pine">{src.locator}</p>
                        <p className="text-micro text-text-3">{src.edition}</p>
                      </div>
                      <a
                        href={src.url}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex min-h-8 shrink-0 items-center gap-1 rounded-pill bg-studio-well px-3 text-micro font-medium text-studio-pine hover:opacity-85"
                      >
                        <span>直达官方原页</span>
                        <ExternalLink size={11} aria-hidden="true" />
                      </a>
                    </div>

                    <blockquote className="rounded-[10px] bg-studio-well/70 p-4 font-serif text-[15.5px] leading-[1.78] text-text">
                      <span className="mb-1.5 block font-mono text-micro text-text-3">
                        {src.isVerbatim ? "原文摘录（Verbatim Excerpt）" : "官方章节定位摘注"}
                      </span>
                      {highlightMatch(src.archivalPassage, searchQuery.trim())}
                    </blockquote>

                    <div className="space-y-2">
                      <p className="text-micro font-semibold text-text-3">逐句考研译注与边界核对</p>
                      {src.glossZh.map((g, idx) => (
                        <p key={idx} className="font-serif text-ui leading-[1.76] text-text-2">
                          {idx + 1}. {highlightMatch(g, searchQuery.trim())}
                        </p>
                      ))}
                    </div>

                    <div className="v19-hair-t flex flex-wrap items-center justify-between gap-2 pt-3 text-micro text-text-3">
                      <span>考法衔接：{src.examLinkage}</span>
                      <span className="font-mono">{src.rights}</span>
                    </div>
                  </article>
                );
              })
            )}

            <div className="v19-hair-t flex flex-wrap items-center justify-between gap-3 pt-4">
              {focal.masteryScope === "study_only" && focal.c408ProgramId ? (
                <>
                  <span className="text-cap text-text-3">
                    本节为 408 数据结构指针专题（独立于页表真题库），建议打开 408 内存虚拟机逐行追踪堆与指针。
                  </span>
                  <button
                    type="button"
                    data-testid="z3-open-vm-btn"
                    onClick={() =>
                      onOpenVmScratch
                        ? onOpenVmScratch(focal.c408ProgramId!)
                        : onOpenCompanion("scratch")
                    }
                    className="inline-flex min-h-10 items-center gap-1.5 rounded-pill bg-studio-pine px-4 text-cap font-semibold text-studio-on-pine transition-opacity hover:opacity-90"
                  >
                    <span>在活工作舱实跑 408 虚拟机</span>
                    <ArrowRight size={14} aria-hidden="true" />
                  </button>
                </>
              ) : (
                <>
                  <span className="text-cap text-text-3">
                    核对完原典前提？立即抽一道全新换数变式闭卷检验（自动排除本节已曝光例题）。
                  </span>
                  <button
                    type="button"
                    data-testid="z3-enter-closed-book-btn"
                    onClick={() => onEnterClosedBook(focal.linkedSubject, undefined, [focal.linkedProblemId])}
                    className="inline-flex min-h-10 items-center gap-1.5 rounded-pill bg-studio-pine px-4 text-cap font-semibold text-studio-on-pine transition-opacity hover:opacity-90"
                  >
                    <span>做一道全新闭卷真题（冲 ●）</span>
                    <ArrowRight size={14} aria-hidden="true" />
                  </button>
                </>
              )}
            </div>
          </div>

          {/* Right Column: User Uploaded Handouts Folio (Independent full-chunk reader!) */}
          <aside className={`v19-hair-l space-y-5 lg:pl-7 ${mobileTab === "book" ? "hidden lg:block" : ""}`}>
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="text-cap font-semibold text-text-3">你导入的课程讲义 ({uploadedMaterials.length})</h2>
                {!uploadOpen ? (
                  <button
                    type="button"
                    onClick={() => setUploadOpen(true)}
                    className="text-micro font-medium text-studio-pine hover:underline"
                  >
                    + 导入新讲义
                  </button>
                ) : null}
              </div>

              {uploadedMaterials.length === 0 ? (
                <div className="v19-well space-y-2 p-4 text-cap text-text-2">
                  <p>还没有导入自己的资料。点上方「+ 导入讲义」可粘贴或上传 .md/.txt，系统会自动分块并挂入知识星图。</p>
                </div>
              ) : (
                uploadedMaterials.map(mat => {
                  const expanded = expandedMatId === mat.id;
                  const pack = compileHandoutStudyPack(mat.title, mat.chunks);
                  const hasPack =
                    pack.verbatimFormulas.length > 0 ||
                    pack.premiseTraps.length > 0 ||
                    pack.clozeProbes.length > 0 ||
                    pack.executableProblems.length > 0;
                  const matchingChunks = q
                    ? mat.chunks.filter(c => `${c.heading} ${c.text}`.toLowerCase().includes(q))
                    : mat.chunks;
                  const shownChunks = expanded || q ? matchingChunks : matchingChunks.slice(0, 2);
                  return (
                    <div
                      key={mat.id}
                      data-testid={`uploaded-material-${mat.id}`}
                      className="v19-well space-y-2.5 p-3.5 text-cap"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <label className="flex min-w-0 items-center gap-2 font-semibold text-text">
                          <input
                            type="checkbox"
                            checked={mat.enabled}
                            onChange={() => onToggleMaterial(mat.id)}
                            className="size-4 accent-studio-pine"
                          />
                          <span className="truncate">{mat.title}</span>
                          <span className="shrink-0 font-mono text-micro text-text-3">({mat.chunks.length} 块)</span>
                        </label>
                        <button
                          type="button"
                          aria-label={`删除资料 ${mat.title}`}
                          onClick={() => onDeleteMaterial(mat.id)}
                          className="text-text-3 hover:text-vermilion"
                        >
                          <Trash2 size={13} aria-hidden="true" />
                        </button>
                      </div>

                      {hasPack && !q ? (
                        <div data-testid={`handout-study-pack-${mat.id}`} className="space-y-2.5 rounded-md bg-studio-paper p-3 text-micro">
                          {pack.verbatimFormulas.length > 0 ? (
                            <div className="space-y-1">
                              <p className="font-semibold text-studio-pine">原样提取公式（零改写）</p>
                              <div className="flex flex-wrap gap-1.5">
                                {pack.verbatimFormulas.map(f => (
                                  <code key={f.id} className="rounded bg-studio-well px-2 py-0.5 font-mono text-text">{f.formula}</code>
                                ))}
                              </div>
                            </div>
                          ) : null}
                          {pack.premiseTraps.length > 0 ? (
                            <div className="space-y-1">
                              <p className="font-semibold text-vermilion">前提与易错边界</p>
                              {pack.premiseTraps.map(t => (
                                <p key={t.id} className="border-l-2 border-l-vermilion pl-2 leading-relaxed text-text-2">{t.text}</p>
                              ))}
                            </div>
                          ) : null}
                          {pack.clozeProbes.length > 0 ? (
                            <div className="space-y-1.5">
                              <p className="font-semibold text-text-2">闭卷遮盖自测（先心算再掀开）</p>
                              {pack.clozeProbes.map(probe => {
                                const key = `${mat.id}:${probe.id}`;
                                const open = Boolean(revealedClozeIds[key]);
                                return (
                                  <div key={probe.id} className="flex flex-wrap items-center gap-1.5 rounded bg-studio-well/75 px-2.5 py-1.5">
                                    <span className="font-mono text-text">{probe.promptBefore}</span>
                                    <button type="button" data-testid={`handout-cloze-toggle-${probe.id}`} onClick={() => setRevealedClozeIds(prev => ({ ...prev, [key]: !open }))} className="min-h-8 rounded-pill border border-line-strong bg-surface px-2.5 font-medium text-studio-pine hover:bg-studio-pine-soft">{open ? "收起遮盖" : "掀开核对"}</button>
                                    {open ? (
                                      <>
                                        <code data-testid={`handout-cloze-answer-${probe.id}`} className="font-mono font-semibold text-studio-pine">{probe.hiddenTarget}</code>
                                        <button type="button" onClick={() => onParkDoubt(`[讲义遮盖卡点·${mat.title}] ${probe.promptBefore}${probe.hiddenTarget}`)} className="min-h-8 px-1.5 text-text-3 underline underline-offset-2 hover:text-text">没答稳记疑问</button>
                                      </>
                                    ) : null}
                                  </div>
                                );
                              })}
                            </div>
                          ) : null}
                          {pack.executableProblems.length > 0 ? (
                            <div className="space-y-1.5">
                              <p className="font-semibold text-studio-pine">讲义例题（已自动剥离答案剧透）</p>
                              {pack.executableProblems.map(prob => (
                                <div key={prob.id} className="flex flex-wrap items-center justify-between gap-2 rounded bg-studio-well/75 px-2.5 py-1.5">
                                  <span className="font-mono text-text">{prob.cleanPrompt}</span>
                                  <button type="button" data-testid={`handout-launch-problem-${prob.id}`} onClick={() => onEnterClosedBook(prob.subjectHint, undefined, undefined, prob.cleanPrompt)} className="inline-flex min-h-8 items-center gap-1 rounded-pill bg-studio-pine px-3 font-semibold text-studio-on-pine transition-opacity hover:opacity-90"><span>送进闭卷纸验算</span><ArrowRight size={11} aria-hidden="true" /></button>
                                </div>
                              ))}
                            </div>
                          ) : null}
                        </div>
                      ) : null}

                      {shownChunks.map((ch, cIdx) => (
                        <div key={ch.id} className="v19-hair-t space-y-1 pt-2">
                          <p className="font-mono text-micro font-medium text-studio-pine">
                            #{cIdx + 1} {ch.heading}
                          </p>
                          <p className="whitespace-pre-wrap leading-relaxed text-text-2">
                            {highlightMatch(ch.text, searchQuery.trim())}
                          </p>
                        </div>
                      ))}

                      {!q && matchingChunks.length > 2 ? (
                        <button
                          type="button"
                          onClick={() => setExpandedMatId(expanded ? null : mat.id)}
                          className="text-micro font-medium text-studio-pine hover:underline"
                        >
                          {expanded ? "收起多余章节" : `展开其余 ${matchingChunks.length - 2} 块完整原文 →`}
                        </button>
                      ) : null}
                    </div>
                  );
                })
              )}
            </div>
          </aside>
        </div>
      </section>
    </SelectionInkPopover>
  );
}
