"use client";

import { useEffect, useMemo, useState, type FormEvent } from "react";
import {
  ArrowRight,
  BookOpen,
  BookmarkPlus,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Columns2,
  Compass,
  Eye,
  EyeOff,
  FileText,
  Film,
  GitBranch,
  MessageSquare,
  Network,
  NotebookPen,
  Pause,
  Pin,
  Play,
  SlidersHorizontal,
  Sparkles,
  X,
} from "lucide-react";
import {
  FREE_EXPLORE_CONCEPTS,
  FREE_EXPLORE_MODULES,
  type FreeExploreConcept,
  type FreeExploreMathProbe,
  type FreeExploreModule,
} from "./free-explore-curriculum";
import { StudioMediaStudio } from "./studio-media-studio";
import { StudioMindmapCanvas } from "./studio-mindmap-canvas";
import { StudioSketchNotes } from "./studio-sketch-notes";
import { courseForSubject, type FocusedCourseId } from "./studio-course-scope";
import type { StudioNoteAnchor, StudioNoteBlock } from "./studio-local-store";
import type { WorkbenchSubject } from "./workbench-contract";

export type FreeExploreSubview = "read" | "mindmap" | "media" | "notes";

export type StudioFreeExplorePanelProps = {
  activeModuleId: string;
  onSelectModule: (moduleId: string) => void;
  focusedCourse?: FocusedCourseId;
  embeddedInStudyPlane?: boolean;
  activeSubview?: FreeExploreSubview;
  onChangeSubview?: (subview: FreeExploreSubview) => void;
  isSideMode?: boolean;
  customModules?: readonly FreeExploreModule[];
  onAddCustomModule?: (mod: FreeExploreModule) => void;
  groundedMaterialCount?: number;
  notes?: readonly StudioNoteBlock[];
  notesLayout?: "outline" | "cornell" | "sketch";
  onChangeNotesLayout?: (layout: "outline" | "cornell" | "sketch") => void;
  onInternalizeNote?: (id: string) => void;
  onDeleteNote?: (id: string) => void;
  onLaunchPractice: (subject: WorkbenchSubject, problemId: string) => void;
  onOpenSplitPractice: (subject: WorkbenchSubject, problemId: string) => void;
  onSendToAgent: (prompt: string, mentionTopicId?: string) => void;
  onSaveNote: (cue: string, body: string, sourceLabel: string, anchor?: StudioNoteAnchor) => void;
  onPinDogear: (title: string, excerpt: string, moduleId: string) => void;
  onParkQuestion?: (text: string, contextLabel: string, anchor?: StudioNoteAnchor) => void;
  onActiveMediaChange?: (info: { title: string; timeLabel: string; transcript: string }) => void;
  onRequestExplain: (text: string) => void;
};

/**
 * Renders stacked numerator / denominator math notation when an expression matches `lim(x→a) (num)/(den)`.
 */
function ExploreMathFormula({ text }: { text: string }) {
  const m = /^lim\s*\(\s*x\s*(?:→|->)\s*([^)]+)\)\s*\(([^)]+)\)\s*\/\s*\(([^)]+)\)(.*)$/i.exec(text.trim());
  if (!m) return <span>{text}</span>;
  const [, approach, num, den, tail] = m;
  return (
    <span className="inline-flex flex-wrap items-center gap-2.5 whitespace-nowrap">
      <span className="inline-flex flex-col items-center leading-tight">
        <span>lim</span>
        <span className="text-[12.5px] text-text-2">x → {approach?.trim()}</span>
      </span>
      <span className="inline-flex flex-col items-center leading-tight">
        <span className="border-b-[1.5px] border-ink px-2 pb-0.5">{num?.trim()}</span>
        <span className="px-2 pt-0.5">{den?.trim()}</span>
      </span>
      {tail?.trim() ? <span>{tail.trim()}</span> : null}
    </span>
  );
}

function MathHoleProbeWidget({ probe }: { probe: FreeExploreMathProbe }) {
  const [delta, setDelta] = useState(-0.35);
  const xVal = Number((probe.approachX + delta).toFixed(3));
  const nearHole = Math.abs(delta) < 0.015;

  const yVal = useMemo(() => {
    if (probe.computeY === "x_plus_2") return xVal + 2;
    if (probe.computeY === "non_zero_ratio") return (1 + 2 * xVal) / (2 + xVal);
    return 2 / (Math.sqrt(Math.max(0.1, 2 * xVal + 4)) + 2);
  }, [probe.computeY, xVal]);

  const W = 440;
  const H = 118;
  const xMin = probe.approachX - 1.2;
  const xMax = probe.approachX + 1.2;
  const yMin = probe.limitY - 1.4;
  const yMax = probe.limitY + 1.4;
  const mapX = (x: number) => 46 + ((x - xMin) / (xMax - xMin)) * (W - 68);
  const mapY = (y: number) => H - 26 - ((y - yMin) / (yMax - yMin)) * (H - 40);

  const curvePath = useMemo(() => {
    const pts: string[] = [];
    for (let i = 0; i <= 48; i++) {
      const t = xMin + (i / 48) * (xMax - xMin);
      const y =
        probe.computeY === "x_plus_2"
          ? t + 2
          : probe.computeY === "non_zero_ratio"
            ? (1 + 2 * t) / (2 + t)
            : 2 / (Math.sqrt(Math.max(0.1, 2 * t + 4)) + 2);
      pts.push(`${i === 0 ? "M" : "L"} ${mapX(t).toFixed(1)} ${mapY(y).toFixed(1)}`);
    }
    return pts.join(" ");
  }, [probe.computeY, xMin, xMax, yMin, yMax]);

  const cx = mapX(xVal);
  const cy = mapY(yVal);
  const hx = mapX(probe.approachX);
  const hy = mapY(probe.limitY);
  const isHole = probe.computeY !== "non_zero_ratio";

  return (
    <div
      data-testid="free-explore-math-probe"
      className="space-y-3 rounded-ctl border border-line bg-studio-panel p-4"
    >
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <span className="font-[family-name:var(--font-math)] text-read font-semibold text-text">
          {probe.formulaLabel}
        </span>
        <span className="font-mono text-ui tabular-nums text-studio-pine">
          x = {xVal.toFixed(3)} · {nearHole && isHole ? "空心洞（未定义）→ 逼近 " : "f(x) ≈ "}
          {yVal.toFixed(4)}
        </span>
      </div>

      <svg
        viewBox={`0 0 ${W} ${H}`}
        role="img"
        aria-label={`交互曲线图示：${probe.formulaLabel}`}
        className="block h-auto max-h-[148px] w-full rounded-md border border-line bg-surface"
      >
        <line x1={46} y1={hy} x2={W - 22} y2={hy} stroke="var(--color-line)" strokeDasharray="4 4" />
        <line x1={hx} y1={14} x2={hx} y2={H - 26} stroke="var(--color-line)" strokeDasharray="4 4" />
        <line x1={46} y1={H - 26} x2={W - 20} y2={H - 26} stroke="var(--color-line-strong)" strokeWidth={1.2} />
        <line x1={46} y1={14} x2={46} y2={H - 26} stroke="var(--color-line-strong)" strokeWidth={1.2} />
        <path d={curvePath} fill="none" stroke="var(--color-studio-pine)" strokeWidth={2.2} strokeLinecap="round" />
        <circle
          cx={hx}
          cy={hy}
          r={5.5}
          fill={isHole ? "var(--color-surface)" : "var(--color-studio-pine)"}
          stroke="var(--color-studio-pine)"
          strokeWidth={2.2}
        />
        {!nearHole || !isHole ? (
          <g>
            <line x1={cx} y1={cy} x2={cx} y2={H - 26} stroke="var(--color-indigo)" strokeWidth={1} strokeDasharray="3 3" />
            <circle cx={cx} cy={cy} r={5} fill="var(--color-indigo)" />
          </g>
        ) : null}
        <text x={hx} y={H - 8} textAnchor="middle" fill="var(--color-text-2)" fontSize="13">
          x → {probe.approachX}
        </text>
        <text x={40} y={hy + 4} textAnchor="end" fill="var(--color-text-2)" fontSize="13">
          {probe.limitY}
        </text>
      </svg>

      <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:gap-3">
        <label className="flex min-w-0 flex-1 items-center gap-2.5 text-ui text-text-2">
          <span className="shrink-0 font-medium text-text">拖动逼近点</span>
          <input
            type="range"
            min={-1}
            max={1}
            step={0.01}
            value={delta}
            onChange={e => setDelta(Number(e.target.value))}
            aria-label="拖动 x 逼近趋近点"
            className="h-2 flex-1 cursor-pointer accent-studio-pine"
          />
        </label>
        <div className="grid grid-cols-4 gap-1.5 sm:flex sm:items-center">
          {[-0.25, -0.02, 0.02, 0.25].map(preset => (
            <button
              key={preset}
              type="button"
              onClick={() => setDelta(preset)}
              className="min-h-9 rounded-md border border-line bg-surface px-2.5 font-mono text-cap tabular-nums text-text hover:border-studio-pine-border hover:text-studio-pine sm:min-h-8 sm:px-2"
            >
              {preset > 0 ? `+${preset}` : preset}
            </button>
          ))}
        </div>
      </div>
      <p className="text-ui leading-relaxed text-text-2">
        {probe.reducedLabel}。{probe.caption}
      </p>
    </div>
  );
}

/**
 * V15 Natural Editorial Textbook Study Surface (Fixing D7 + D8):
 * - Zero cluttered 4-button lab toolbar above the reading text!
 * - Reads directly from real authoritative open-access materials (OpenStax Vol. 1, OSTEP Ch. 19, RFC 5681/6582, 408.stack.v1).
 * - Calm desktop 2-column reading spine: quiet left section outline (TOC) + book-grade Kyoto paper sheet.
 * - Theorems, real pseudocode/specs, anti-spoiler worked examples, interactive textbook figures, and inline section notes
 *   live naturally inside the prose reading flow.
 */
export function StudioFreeExplorePanel({
  activeModuleId,
  onSelectModule,
  focusedCourse,
  embeddedInStudyPlane = false,
  activeSubview: controlledSubview,
  onChangeSubview,
  isSideMode = false,
  customModules: controlledCustomModules,
  onAddCustomModule,
  groundedMaterialCount = 0,
  notes = [],
  notesLayout = "outline",
  onChangeNotesLayout,
  onInternalizeNote,
  onDeleteNote,
  onLaunchPractice,
  onOpenSplitPractice,
  onSendToAgent,
  onSaveNote,
  onPinDogear,
  onParkQuestion,
  onActiveMediaChange,
  onRequestExplain: _onRequestExplain,
}: StudioFreeExplorePanelProps) {
  const [internalSubview, setInternalSubview] = useState<FreeExploreSubview>("read");
  const subview = controlledSubview ?? internalSubview;
  const setSubview = (next: FreeExploreSubview) => {
    setInternalSubview(next);
    onChangeSubview?.(next);
  };

  const [localCustomModules, setLocalCustomModules] = useState<FreeExploreModule[]>([]);
  const customModules = controlledCustomModules ?? localCustomModules;
  const [topicQuery, setTopicQuery] = useState("");
  const [generatingTopic, setGeneratingTopic] = useState(false);
  const [chapterMenuOpen, setChapterMenuOpen] = useState(false);
  const [tocJumpOpen, setTocJumpOpen] = useState(false);
  const [customTopicOpen, setCustomTopicOpen] = useState(false);

  const allModules = useMemo(() => {
    const combined = [...customModules, ...FREE_EXPLORE_MODULES];
    if (!focusedCourse) return combined;
    const scoped = combined.filter(
      m => m.id.startsWith("custom-") || (m.courseId ?? courseForSubject(m.linkedSubject)) === focusedCourse,
    );
    return scoped.length > 0 ? scoped : combined;
  }, [customModules, focusedCourse]);
  const activeMod: FreeExploreModule =
    allModules.find(m => m.id === activeModuleId) ?? allModules[0]!;

  // Natural inline interactive study blocks (collapsed cleanly until reader opens them)
  const [lectureOpen, setLectureOpen] = useState(false);
  const [probeOpen, setProbeOpen] = useState(false);
  const [lectureIdx, setLectureIdx] = useState(0);
  const [lecturePlaying, setLecturePlaying] = useState(false);
  const [probeStepIdx, setProbeStepIdx] = useState(0);
  const [revealedClozes, setRevealedClozes] = useState<Record<string, boolean>>({});
  const [sectionDrafts, setSectionDrafts] = useState<Record<string, string>>({});
  const [drillStack, setDrillStack] = useState<FreeExploreConcept[]>([]);
  const [drillDim, setDrillDim] = useState<"plain" | "analogy" | "steps" | "counter">("plain");

  useEffect(() => {
    setLectureIdx(0);
    setLecturePlaying(false);
    setProbeStepIdx(0);
    setRevealedClozes({});
    setSectionDrafts({});
    setDrillStack([]);
    setLectureOpen(false);
    setProbeOpen(false);
  }, [activeMod.id]);

  useEffect(() => {
    if (!lecturePlaying) return;
    const id = window.setInterval(() => {
      setLectureIdx(prev => {
        if (prev < activeMod.lectureBeats.length - 1) return prev + 1;
        setLecturePlaying(false);
        return prev;
      });
    }, 5000);
    return () => window.clearInterval(id);
  }, [lecturePlaying, activeMod.lectureBeats.length]);

  const currentDrill = drillStack[drillStack.length - 1] ?? null;

  function openConceptDrill(conceptId: string) {
    const found = FREE_EXPLORE_CONCEPTS[conceptId];
    if (!found) return;
    setDrillDim("plain");
    setDrillStack(prev => {
      const idx = prev.findIndex(c => c.id === found.id);
      if (idx >= 0) return prev.slice(0, idx + 1);
      return [...prev, found];
    });
  }

  async function handleGenerateTopic(e: FormEvent) {
    e.preventDefault();
    const clean = topicQuery.trim();
    if (!clean || generatingTopic) return;
    setGeneratingTopic(true);
    try {
      const res = await fetch("/api/opening/practice/workbench/studio", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "generate_explore_topic", topicQuery: clean }),
      });
      if (!res.ok) throw new Error("TOPIC_FAIL");
      const created = (await res.json()) as FreeExploreModule;
      if (onAddCustomModule) {
        onAddCustomModule(created);
      } else {
        setLocalCustomModules(prev => [created, ...prev.slice(0, 5)]);
      }
      onSelectModule(created.id);
      setTopicQuery("");
      setCustomTopicOpen(false);
      setSubview("read");
    } catch {
      // keep user query intact for retry
    } finally {
      setGeneratingTopic(false);
    }
  }

  return (
    <section
      data-testid="studio-free-explore-panel"
      data-studio-selectable="explore"
      aria-label="自然精学书页"
      className={isSideMode ? "space-y-4" : "mx-auto max-w-[980px] space-y-4 pb-12 pt-1"}
    >
      {/* Ultra-Calm Minimal Reading Top Strip (only Chapter Pill + Media Toggle at rest!) */}
      {embeddedInStudyPlane ? (
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          {subview === "read" ? (
            <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2.5">
              <div className="relative max-w-full">
                <button
                  type="button"
                  data-testid="explore-module-btn"
                  aria-haspopup="menu"
                  aria-expanded={chapterMenuOpen}
                  onClick={() => setChapterMenuOpen(v => !v)}
                  className="studio-v11-keycap inline-flex min-h-9 max-w-[280px] items-center gap-1.5 rounded-pill px-3.5 text-ui font-medium text-text hover:text-studio-pine focus-visible:outline-2 focus-visible:outline-focus-ring sm:max-w-[360px]"
                >
                  <BookOpen size={13} aria-hidden="true" className="shrink-0 text-studio-pine" />
                  <span className="truncate">{activeMod.title}</span>
                  <ChevronDown
                    size={13}
                    aria-hidden="true"
                    className={`shrink-0 text-text-2 transition-transform duration-150 ${chapterMenuOpen ? "rotate-180" : ""}`}
                  />
                </button>
                {chapterMenuOpen ? (
                  <>
                    <button
                      type="button"
                      aria-label="关闭章节列表"
                      onClick={() => setChapterMenuOpen(false)}
                      className="fixed inset-0 z-30 border-0 bg-transparent"
                    />
                    <div
                      role="menu"
                      data-testid="explore-module-menu"
                      className="studio-v11-float absolute left-0 top-[calc(100%+6px)] z-40 w-[min(380px,calc(100vw-32px))] space-y-0.5 rounded-panel p-1.5"
                    >
                      {allModules.map(mod => {
                        const selected = mod.id === activeMod.id;
                        return (
                          <button
                            key={mod.id}
                            type="button"
                            role="menuitem"
                            onClick={() => {
                              onSelectModule(mod.id);
                              setChapterMenuOpen(false);
                            }}
                            className={`flex min-h-10 w-full items-center justify-between gap-2 rounded-md px-2.5 py-1.5 text-left transition-colors ${
                              selected
                                ? "bg-studio-pine-soft text-studio-pine"
                                : "text-text hover:bg-studio-well"
                            }`}
                          >
                            <span className="min-w-0">
                              <span className="block truncate text-ui font-medium">{mod.title}</span>
                              {mod.syllabusCode ? (
                                <span className="block truncate text-[11px] text-text-3">{mod.syllabusCode}</span>
                              ) : null}
                            </span>
                            {selected ? <Check size={13} aria-hidden="true" className="shrink-0" /> : null}
                          </button>
                        );
                      })}
                    </div>
                  </>
                ) : null}
              </div>

              {groundedMaterialCount > 0 ? (
                <span
                  data-testid="explore-grounded-badge"
                  className="inline-flex items-center gap-1 rounded-pill bg-studio-pine-soft px-2.5 py-1 text-cap font-medium text-studio-pine"
                >
                  <FileText size={11} aria-hidden="true" />
                  <span>正参考 {groundedMaterialCount} 份本课资料</span>
                </span>
              ) : null}
            </div>
          ) : (
            <span className="text-ui font-medium text-text-2">网课视频精析 · 课堂现场双墨录音</span>
          )}

          <button
            type="button"
            data-testid={subview === "media" ? "explore-subview-read" : "explore-subview-media"}
            onClick={() => setSubview(subview === "media" ? "read" : "media")}
            className="studio-v11-keycap inline-flex min-h-9 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-pill px-3.5 text-ui font-medium text-text hover:text-studio-pine focus-visible:outline-2 focus-visible:outline-focus-ring"
          >
            {subview === "media" ? (
              <>
                <BookOpen size={13} aria-hidden="true" />
                <span>回教材精读</span>
              </>
            ) : (
              <>
                <Film size={13} aria-hidden="true" />
                <span>网课录音</span>
              </>
            )}
          </button>
        </div>
      ) : (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div
            role="tablist"
            aria-label="自由学子空间"
            className="studio-v11-lens flex max-w-full flex-nowrap items-center gap-1 overflow-x-auto rounded-[10px] p-1 sm:inline-flex"
          >
            {(
              [
                { id: "read", label: "精读教材", icon: BookOpen },
                { id: "mindmap", label: "知识脉络", icon: Network },
                { id: "media", label: "网课与录音", icon: Film },
                { id: "notes", label: "笔记与画板", icon: NotebookPen },
              ] as const
            ).map(item => {
              const Icon = item.icon;
              const active = subview === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  role="tab"
                  data-testid={`explore-subview-${item.id}`}
                  aria-selected={active}
                  onClick={() => setSubview(item.id)}
                  className={`inline-flex min-h-8 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-[7px] px-3 text-ui font-medium transition-colors ${
                    active ? "studio-v11-lens-active text-studio-pine" : "text-text-2 hover:text-text"
                  }`}
                >
                  <Icon size={13} aria-hidden="true" />
                  <span>{item.label}</span>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Subview 2: Interactive Mindmap */}
      {subview === "mindmap" ? (
        <StudioMindmapCanvas
          focusedCourse={focusedCourse}
          onJumpToModule={modId => {
            onSelectModule(modId);
            setSubview("read");
          }}
          onLaunchPractice={onLaunchPractice}
          onSendToAgent={prompt => onSendToAgent(prompt)}
          onSaveNote={onSaveNote}
        />
      ) : null}

      {/* Subview 3: Real Video / Audio Course & Live Class Recorder */}
      {subview === "media" ? (
        <StudioMediaStudio
          focusedCourse={focusedCourse}
          onLaunchPractice={onLaunchPractice}
          onSendToAgent={prompt => onSendToAgent(prompt)}
          onSaveNote={onSaveNote}
          onPinDogear={onPinDogear}
          onParkQuestion={onParkQuestion}
          onActiveMediaChange={onActiveMediaChange}
        />
      ) : null}

      {/* Subview 4: Free Notes & Vector Sketchpad */}
      {subview === "notes" ? (
        <StudioSketchNotes
          layout={notesLayout}
          notes={notes}
          onChangeLayout={next => onChangeNotesLayout?.(next)}
          onAddNote={(cue, body) => onSaveNote(cue, body, "自由笔记与画板")}
          onInternalizeNote={id => onInternalizeNote?.(id)}
          onDeleteNote={id => onDeleteNote?.(id)}
        />
      ) : null}

      {/* Subview 1: Natural Editorial Textbook Reading Spine */}
      {subview === "read" ? (
        <div
          className={
            isSideMode
              ? "grid grid-cols-1 gap-4"
              : currentDrill
                ? "grid grid-cols-1 items-start gap-5 lg:grid-cols-[minmax(0,1fr)_328px]"
                : "grid grid-cols-1 items-start gap-6 lg:grid-cols-[196px_minmax(0,1fr)]"
          }
        >
          {/* Quiet V10.8 Sticky Reading Spine (Minimal horizontal ink bars + collapsible jump/custom topic) */}
          {!isSideMode && !currentDrill ? (
            <aside aria-label="本章目录" className="hidden space-y-5 pt-4 lg:sticky lg:top-[72px] lg:block">
              <div className="space-y-2.5">
                <p className="px-1 text-[11px] font-medium tracking-wider text-text-3">
                  本章目录 · {activeMod.sections.length} 节
                </p>
                <ol className="space-y-2 px-1 text-cap leading-snug text-text-2">
                  {activeMod.sections.map((sec, idx) => (
                    <li key={sec.id} className="flex items-center gap-2.5">
                      <span
                        aria-hidden="true"
                        className={`h-[2px] shrink-0 rounded-pill ${
                          idx === 0 ? "w-4 bg-studio-pine" : "w-2.5 bg-line-strong"
                        }`}
                      />
                      <span className={`truncate ${idx === 0 ? "font-medium text-text" : ""}`}>
                        {sec.heading}
                      </span>
                    </li>
                  ))}
                </ol>
                <details
                  open={tocJumpOpen}
                  onToggle={e => setTocJumpOpen(e.currentTarget.open)}
                  className="px-1 pt-1"
                >
                  <summary className="cursor-pointer list-none text-cap font-medium text-studio-pine hover:underline focus-visible:outline-2 focus-visible:outline-focus-ring [&::-webkit-details-marker]:hidden">
                    跳转小节 / 互动图示 ▾
                  </summary>
                  {tocJumpOpen ? (
                    <nav aria-label="章节跳转" className="mt-2 space-y-0.5 border-l border-line pl-2.5">
                      {activeMod.sections.map(sec => (
                        <a
                          key={sec.id}
                          href={`#sec-${sec.id}`}
                          onClick={() => setTocJumpOpen(false)}
                          className="block rounded-pill px-2 py-1 text-cap leading-snug text-text-2 hover:bg-studio-well hover:text-text"
                        >
                          {sec.heading}
                        </a>
                      ))}
                      <a
                        href="#sec-interactive-figure"
                        onClick={() => setTocJumpOpen(false)}
                        className="block rounded-pill px-2 py-1 text-cap leading-snug text-studio-pine hover:bg-studio-pine-soft"
                      >
                        图 · 交互推导演示
                      </a>
                      <a
                        href="#sec-chapter-concepts"
                        onClick={() => setTocJumpOpen(false)}
                        className="block rounded-pill px-2 py-1 text-cap leading-snug text-text-2 hover:bg-studio-well hover:text-text"
                      >
                        概念下钻与真题练习
                      </a>
                    </nav>
                  ) : null}
                </details>
              </div>

              {/* Quiet Collapsible Open-Ended Topic Explorer tucked gracefully under Reading Spine */}
              <details
                open={customTopicOpen}
                onToggle={e => setCustomTopicOpen(e.currentTarget.open)}
                className="border-t border-line pt-4"
              >
                <summary className="cursor-pointer list-none px-1 text-cap font-medium text-text-2 hover:text-studio-pine focus-visible:outline-2 focus-visible:outline-focus-ring [&::-webkit-details-marker]:hidden">
                  <span className="inline-flex items-center gap-1.5">
                    <Compass size={12} aria-hidden="true" />
                    <span>自建任意专题 ▾</span>
                  </span>
                </summary>
                {customTopicOpen ? (
                  <form onSubmit={e => void handleGenerateTopic(e)} className="mt-2.5 space-y-2 px-0.5">
                    <input
                      type="text"
                      data-testid="explore-topic-input"
                      value={topicQuery}
                      disabled={generatingTopic}
                      onChange={e => setTopicQuery(e.target.value)}
                      placeholder="输入高数 / 408 任意主题…"
                      aria-label="输入任意想自由学习的主题"
                      className="min-h-8 w-full rounded-pill border border-line-strong bg-surface px-3 text-cap text-text placeholder:text-text-3 focus-visible:outline-2 focus-visible:outline-focus-ring"
                    />
                    <button
                      type="submit"
                      data-testid="explore-topic-submit"
                      disabled={generatingTopic || !topicQuery.trim()}
                      className="min-h-8 w-full rounded-pill bg-studio-pine px-3 text-cap font-medium text-studio-on-pine disabled:bg-studio-well disabled:text-text-2"
                    >
                      {generatingTopic ? "生成讲义中…" : "生成专题讲义"}
                    </button>
                  </form>
                ) : null}
              </details>

              <p className="px-1 text-[11px] leading-relaxed text-text-3">
                划选任意句子即弹四维解释 · <kbd className="kbd-cap">Alt+N</kbd> 原位记笔记
              </p>
            </aside>
          ) : null}

          {/* Main Book-Grade Kyoto Vellum Sheet inside UI v3 Desk-Mat (ZERO nested bordered cards!) */}
          <div className="desk-mat">
          <article className="studio-v11-sheet rounded-[17px] p-6 sm:px-11 sm:py-10">
            <header className="studio-v16-chapter-rule">
              <div className="flex flex-wrap items-center justify-between gap-2 text-cap text-text-3">
                <span className="font-medium text-studio-pine">
                  {activeMod.sourceCitation ?? activeMod.courseLabel}
                </span>
                <span>预计精读 {activeMod.readingMinutes} 分钟</span>
              </div>
              <h1 className="mt-2.5 font-serif text-[25px] font-semibold leading-[1.34] tracking-[-0.02em] text-text sm:text-[30px]">
                {activeMod.title}
              </h1>
              <p className="mt-2.5 max-w-[62ch] font-serif text-read-lg leading-relaxed text-text-2">
                {activeMod.subtitle}
              </p>
              <div className="studio-v16-fold mt-5 overflow-x-auto px-5 py-3.5 font-[family-name:var(--font-math)] text-[17.5px] text-text">
                <ExploreMathFormula text={activeMod.leadFormula} />
              </div>
            </header>

            {/* Full Real Textbook Sections: V10.8 Hairline Rhythm — Zero Box-Inside-Box Clutter */}
            <div className="mt-8 divide-y divide-line">
              {activeMod.sections.map(sec => (
                <section
                  key={sec.id}
                  id={`sec-${sec.id}`}
                  className="space-y-4 py-7 first:pt-0 last:pb-0 scroll-mt-20"
                >
                  <h2 className="font-serif text-[20px] font-semibold leading-snug tracking-[-0.015em] text-text">
                    {sec.heading}
                  </h2>

                  {sec.paragraphs.map((p, idx) => (
                    <p
                      key={idx}
                      className="max-w-[65ch] font-serif text-[16.5px] leading-[1.9] text-text"
                    >
                      {p}
                    </p>
                  ))}

                  {sec.theoremBox ? (
                    <div className="space-y-1.5 border-l-2 border-l-studio-pine pl-4 py-1">
                      <p className="text-cap font-semibold text-studio-pine">{sec.theoremBox.label}</p>
                      <p className="whitespace-pre-line font-serif text-read leading-[1.82] text-text">
                        {sec.theoremBox.statement}
                      </p>
                      {sec.theoremBox.conditions ? (
                        <p className="pt-0.5 text-cap leading-relaxed text-text-2">{sec.theoremBox.conditions}</p>
                      ) : null}
                    </div>
                  ) : null}

                  {sec.codeBlock ? (
                    <div className="studio-v16-fold overflow-x-auto px-5 py-4">
                      <p className="mb-2 text-cap font-semibold text-text-2">{sec.codeBlock.title}</p>
                      <pre className="font-mono text-[12.5px] leading-[1.72] text-text">
                        <code>{sec.codeBlock.code}</code>
                      </pre>
                    </div>
                  ) : null}

                  {sec.formula ? (
                    <div className="studio-v16-fold overflow-x-auto px-5 py-3.5 font-[family-name:var(--font-math)] text-[17px] text-text">
                      <ExploreMathFormula text={sec.formula} />
                    </div>
                  ) : null}

                  {/* Real Worked Example: Borderless Warm Vellum Fold with Anti-Spoiler Disclosure */}
                  {sec.workedExample ? (
                    <div className="studio-v16-fold space-y-2.5 px-5 py-4">
                      <p className="text-cap font-semibold text-studio-pine">{sec.workedExample.label}</p>
                      <p className="font-serif text-read font-medium leading-relaxed text-text">
                        {sec.workedExample.problem}
                      </p>
                      <details className="group/ex">
                        <summary className="cursor-pointer list-none text-ui font-medium text-studio-pine hover:underline focus-visible:outline-2 focus-visible:outline-focus-ring [&::-webkit-details-marker]:hidden">
                          先自己想一步 · 展开完整推导 ▾
                        </summary>
                        <ol className="mt-3 space-y-1.5 border-t border-line pt-3 font-serif text-read leading-[1.78] text-text">
                          {sec.workedExample.steps.map((st, idx) => (
                            <li key={idx}>{st}</li>
                          ))}
                        </ol>
                        <p className="mt-3 border-l-2 border-l-studio-pine/60 pl-3 text-ui leading-relaxed text-text-2">
                          <strong className="font-semibold text-text">要点提炼：</strong>
                          {sec.workedExample.takeaway}
                        </p>
                      </details>
                    </div>
                  ) : null}

                  {sec.pitfallNote ? (
                    <p className="border-l-2 border-l-ocr-uncertain pl-4 py-0.5 text-ui leading-relaxed text-text-2">
                      <strong className="font-semibold text-ocr-uncertain">易错注记：</strong>
                      {sec.pitfallNote}
                    </p>
                  ) : null}

                  {/* V10.8 Inline Pencil-Shaded Cloze Mask (zero ugly dashed box!) */}
                  {sec.cloze ? (
                    <p
                      data-testid="explore-cloze-box"
                      className="max-w-[65ch] pt-1 font-serif text-read leading-[1.9] text-text"
                    >
                      <span className="mr-2 font-sans text-cap font-semibold text-studio-pine">随手自检 ·</span>
                      <span>{sec.cloze.before}</span>
                      <button
                        type="button"
                        data-revealed={revealedClozes[sec.cloze.id] ? "true" : "false"}
                        onClick={() =>
                          setRevealedClozes(prev => ({
                            ...prev,
                            [sec.cloze!.id]: !prev[sec.cloze!.id],
                          }))
                        }
                        className="studio-v16-cloze mx-1.5 inline-flex items-center gap-1 align-baseline focus-visible:outline-2 focus-visible:outline-focus-ring"
                      >
                        {revealedClozes[sec.cloze.id] ? (
                          <>
                            <Eye size={12} aria-hidden="true" />
                            <span>{sec.cloze.blank}</span>
                          </>
                        ) : (
                          <>
                            <EyeOff size={12} aria-hidden="true" />
                            <span>点开自测（{sec.cloze.hint}）</span>
                          </>
                        )}
                      </button>
                      <span>{sec.cloze.after}</span>
                    </p>
                  ) : null}

                  {/* Quiet In-Section Marginalia Disclosure (0 extra resting buttons; anchors straight back to this section) */}
                  <details className="pt-1 text-cap text-text-3">
                    <summary
                      data-testid={`section-marginalia-toggle-${sec.id}`}
                      className="inline-flex cursor-pointer list-none items-center gap-1.5 rounded-pill px-1 py-0.5 text-cap font-medium text-text-3 hover:text-studio-pine focus-visible:outline-2 focus-visible:outline-focus-ring [&::-webkit-details-marker]:hidden"
                    >
                      <NotebookPen size={11} aria-hidden="true" />
                      <span>本节边注 · 随手记 / 记疑 ▾</span>
                    </summary>
                    <div className="studio-v16-fold mt-2 space-y-2 p-3">
                      <textarea
                        rows={2}
                        data-testid={`section-marginalia-input-${sec.id}`}
                        value={sectionDrafts[sec.id] ?? ""}
                        onChange={e =>
                          setSectionDrafts(prev => ({
                            ...prev,
                            [sec.id]: e.target.value,
                          }))
                        }
                        placeholder={`针对「${sec.heading}」用自己的话记一句要点，或留下还没想通的疑问…`}
                        aria-label={`${sec.heading} 边注输入`}
                        className="w-full resize-none rounded-ctl border border-line bg-surface px-3 py-2 font-serif text-ui-lg text-text placeholder:text-text-3 focus-visible:outline-2 focus-visible:outline-focus-ring"
                      />
                      <div className="flex flex-wrap items-center gap-1.5">
                        <button
                          type="button"
                          data-testid={`section-marginalia-save-${sec.id}`}
                          disabled={!(sectionDrafts[sec.id] ?? "").trim()}
                          onClick={() => {
                            const text = (sectionDrafts[sec.id] ?? "").trim();
                            if (!text) return;
                            onSaveNote(sec.heading.slice(0, 18), text, `${activeMod.title} · ${sec.heading}`, {
                              view: "explore",
                              moduleId: activeMod.id,
                              subview: "read",
                            });
                            setSectionDrafts(prev => ({ ...prev, [sec.id]: "" }));
                          }}
                          className="keycap-ink inline-flex min-h-8 items-center gap-1 rounded-pill px-3 text-cap font-medium disabled:opacity-45"
                        >
                          <BookmarkPlus size={11} aria-hidden="true" />
                          <span>存为本节笔记</span>
                        </button>
                        {onParkQuestion ? (
                          <button
                            type="button"
                            data-testid={`section-marginalia-doubt-${sec.id}`}
                            onClick={() => {
                              const text =
                                (sectionDrafts[sec.id] ?? "").trim() ||
                                `精学「${sec.heading}」时此处没完全想通，回头拆反例`;
                              onParkQuestion(text, `${activeMod.title} · ${sec.heading}`, {
                                view: "explore",
                                moduleId: activeMod.id,
                                subview: "read",
                              });
                              setSectionDrafts(prev => ({ ...prev, [sec.id]: "" }));
                            }}
                            className="studio-v11-keycap inline-flex min-h-8 items-center gap-1 rounded-pill px-3 text-cap font-medium text-ocr-uncertain"
                          >
                            <span>? 记疑待拆</span>
                          </button>
                        ) : null}
                        <button
                          type="button"
                          onClick={() => {
                            const q = (sectionDrafts[sec.id] ?? "").trim();
                            onSendToAgent(
                              q
                                ? `我在精学《${activeMod.title}》的「${sec.heading}」时有疑问：${q}`
                                : `请用白话和反例帮我再拆一遍《${activeMod.title}》里的「${sec.heading}」。`,
                            );
                          }}
                          className="studio-v11-keycap inline-flex min-h-8 items-center gap-1 rounded-pill px-3 text-cap font-medium text-text hover:text-studio-pine"
                        >
                          <MessageSquare size={11} aria-hidden="true" />
                          <span>问这一节</span>
                        </button>
                      </div>
                    </div>
                  </details>
                </section>
              ))}
            </div>

            {/* Natural Embedded Interactive Figure & Optional Guided Walkthrough (BELOW prose) */}
            <div id="sec-interactive-figure" className="mt-9 space-y-3 border-t border-line pt-7 scroll-mt-20">
              {activeMod.honestScopeNotice ? (
                <p
                  data-testid="explore-honest-scope-notice"
                  className="studio-v16-fold px-4 py-3 text-ui text-text-2"
                >
                  {activeMod.honestScopeNotice}
                </p>
              ) : null}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-ui font-semibold text-text">
                  {activeMod.probe ? "本节内嵌互动图示与串讲" : "本节自检串讲"}
                </span>
                <div className="flex flex-wrap items-center gap-2">
                  {activeMod.probe ? (
                    <button
                      type="button"
                      data-testid="explore-lab-probe"
                      aria-expanded={probeOpen}
                      onClick={() => setProbeOpen(v => !v)}
                      className={`inline-flex min-h-8 items-center gap-1.5 rounded-pill px-3.5 text-cap font-medium ${
                        probeOpen ? "bg-studio-pine-soft text-studio-pine" : "studio-v11-keycap text-text-2 hover:text-text"
                      }`}
                    >
                      <SlidersHorizontal size={12} aria-hidden="true" />
                      <span>{probeOpen ? "收起动态图示" : "展开动态图示"}</span>
                    </button>
                  ) : null}
                  <button
                    type="button"
                    data-testid="explore-lab-lecture"
                    aria-expanded={lectureOpen}
                    onClick={() => setLectureOpen(v => !v)}
                    className={`inline-flex min-h-8 items-center gap-1.5 rounded-pill px-3.5 text-cap font-medium ${
                      lectureOpen ? "bg-studio-pine-soft text-studio-pine" : "studio-v11-keycap text-text-2 hover:text-text"
                    }`}
                  >
                    <Sparkles size={12} aria-hidden="true" />
                    <span>{lectureOpen ? "收起逐拍串讲" : "听逐拍串讲"}</span>
                  </button>
                </div>
              </div>

              {probeOpen && activeMod.probe ? (
                activeMod.probe.kind === "limit_hole" ? (
                  <MathHoleProbeWidget probe={activeMod.probe} />
                ) : (
                  <div
                    data-testid="free-explore-408-probe"
                    className="studio-v16-fold space-y-3 p-4"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <strong className="text-read font-semibold text-text">{activeMod.probe.title}</strong>
                      <span className="font-mono text-cap tabular-nums text-studio-pine">
                        步骤 {probeStepIdx + 1} / {activeMod.probe.steps.length}
                      </span>
                    </div>
                    <div className="grid gap-2">
                      {activeMod.probe.steps.map((st, idx) => {
                        const active = idx === probeStepIdx;
                        return (
                          <button
                            key={st.label}
                            type="button"
                            onClick={() => setProbeStepIdx(idx)}
                            className={`rounded-ctl px-3.5 py-2.5 text-left transition-colors ${
                              active
                                ? "border-l-[3px] border-l-studio-pine bg-surface shadow-studio-card"
                                : "bg-surface/65 opacity-80 hover:opacity-100"
                            }`}
                          >
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <span className="text-ui font-semibold text-text">
                                {st.label} · {st.event}
                              </span>
                              <span className="font-mono text-ui font-semibold text-studio-pine">{st.result}</span>
                            </div>
                            {active ? (
                              <p className="mt-1.5 text-ui-lg leading-relaxed text-text-2">{st.detail}</p>
                            ) : null}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )
              ) : null}

              {lectureOpen ? (
                <section
                  data-testid="explore-lecture-player"
                  aria-label="互动分步串讲"
                  className="studio-v16-fold space-y-3 p-4"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="inline-flex items-center gap-1 rounded-pill bg-studio-pine-soft px-2.5 py-0.5 text-cap font-medium text-studio-pine">
                        <Sparkles size={12} aria-hidden="true" />
                        {activeMod.lectureBeats[lectureIdx]?.speaker === "peer" ? "同伴追问视角" : "互动主讲"}
                      </span>
                      <span className="font-mono text-cap tabular-nums text-text-2">
                        第 {lectureIdx + 1} / {activeMod.lectureBeats.length} 拍
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setLecturePlaying(false);
                        setLectureOpen(false);
                      }}
                      aria-label="收起互动串讲"
                      className="inline-flex min-h-8 min-w-8 items-center justify-center rounded-pill text-text-2 hover:bg-studio-well hover:text-text"
                    >
                      <X size={15} aria-hidden="true" />
                    </button>
                  </div>

                  <ol className="space-y-2">
                    {activeMod.lectureBeats.map((beat, idx) => {
                      const isCurrent = idx === lectureIdx;
                      return (
                        <li
                          key={beat.id}
                          onClick={() => {
                            setLecturePlaying(false);
                            setLectureIdx(idx);
                          }}
                          className={`cursor-pointer rounded-ctl px-3.5 py-2.5 transition-opacity ${
                            isCurrent
                              ? "border-l-[3px] border-l-studio-pine bg-surface text-text opacity-100 shadow-studio-card"
                              : "bg-transparent text-text-2 opacity-60 hover:opacity-95"
                          }`}
                        >
                          <p className="text-ui-lg font-semibold text-text">{beat.heading}</p>
                          <p className="mt-1 font-serif text-read leading-relaxed">{beat.body}</p>
                        </li>
                      );
                    })}
                  </ol>

                  <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line pt-3">
                    <button
                      type="button"
                      onClick={() => {
                        const beat = activeMod.lectureBeats[lectureIdx];
                        if (beat) {
                          setLecturePlaying(false);
                          onSendToAgent(`我在听「${activeMod.title}」的「${beat.heading}」时举手插话：请换一个角度讲清这一步并举一个边界反例。`);
                        }
                      }}
                      className="studio-v11-keycap inline-flex min-h-9 items-center gap-1.5 rounded-pill px-3.5 text-ui font-medium text-text hover:text-studio-pine"
                    >
                      <MessageSquare size={14} aria-hidden="true" />
                      <span>举手插话问 Agent</span>
                    </button>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        aria-label="上一拍"
                        disabled={lectureIdx === 0}
                        onClick={() => {
                          setLecturePlaying(false);
                          setLectureIdx(i => Math.max(0, i - 1));
                        }}
                        className="studio-v11-keycap inline-flex min-h-9 min-w-9 items-center justify-center rounded-pill text-text disabled:opacity-40"
                      >
                        <ChevronLeft size={15} aria-hidden="true" />
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          if (!lecturePlaying && lectureIdx >= activeMod.lectureBeats.length - 1) {
                            setLectureIdx(0);
                            setLecturePlaying(true);
                          } else {
                            setLecturePlaying(v => !v);
                          }
                        }}
                        className="keycap-ink inline-flex min-h-9 items-center gap-1.5 rounded-pill px-4 text-ui font-medium"
                      >
                        {lecturePlaying ? <Pause size={13} aria-hidden="true" /> : <Play size={13} aria-hidden="true" />}
                        <span>{lecturePlaying ? "暂停" : lectureIdx >= activeMod.lectureBeats.length - 1 ? "重播" : "自动播讲"}</span>
                      </button>
                      <button
                        type="button"
                        aria-label="下一拍"
                        disabled={lectureIdx >= activeMod.lectureBeats.length - 1}
                        onClick={() => {
                          setLecturePlaying(false);
                          setLectureIdx(i => Math.min(activeMod.lectureBeats.length - 1, i + 1));
                        }}
                        className="studio-v11-keycap inline-flex min-h-9 min-w-9 items-center justify-center rounded-pill text-text disabled:opacity-40"
                      >
                        <ChevronRight size={15} aria-hidden="true" />
                      </button>
                    </div>
                  </div>
                </section>
              ) : null}
            </div>

            {/* Concept Drill-Down Row at Sheet Base */}
            <div id="sec-chapter-concepts" className="mt-7 flex flex-wrap items-center gap-2 border-t border-line pt-4 scroll-mt-20">
              <span className="text-cap font-medium text-text-3">本节核心概念下钻：</span>
              {Array.from(new Set(activeMod.sections.flatMap(s => s.conceptIds))).map(cid => {
                const c = FREE_EXPLORE_CONCEPTS[cid];
                if (!c) return null;
                const active = currentDrill?.id === cid;
                return (
                  <button
                    key={cid}
                    type="button"
                    data-testid={`concept-chip-${cid}`}
                    onClick={() => openConceptDrill(cid)}
                    className={`inline-flex min-h-8 items-center gap-1 rounded-pill px-3 text-ui font-medium transition-colors focus-visible:outline-2 focus-visible:outline-focus-ring ${
                      active
                        ? "bg-studio-pine-soft text-studio-pine"
                        : "bg-studio-well/75 text-text hover:bg-studio-pine-soft hover:text-studio-pine"
                    }`}
                  >
                    <GitBranch size={12} aria-hidden="true" />
                    <span>{c.term}</span>
                  </button>
                );
              })}
            </div>

            <footer className="mt-5 flex flex-wrap items-center justify-between gap-3 border-t border-line pt-4">
              {activeMod.hasMatchingPractice === false ? (
                <div className="space-y-0.5" data-testid="explore-no-matching-practice-note">
                  <p className="text-ui-lg font-medium text-text">先完成上方原典例题与挖空闭卷自检</p>
                  <p className="text-cap text-text-2">本节暂无配套做题台逐行核对真题，不展示错配题型入口</p>
                </div>
              ) : (
                <>
                  <div className="space-y-0.5">
                    <p className="text-ui-lg font-medium text-text">读透原典后，用真实规则核对检验自己</p>
                    <p className="text-cap text-text-2">精读不直接记 ●，独立做对一道新变式才能点亮 ●</p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2.5">
                    {!isSideMode ? (
                      <button
                        type="button"
                        onClick={() => onOpenSplitPractice(activeMod.linkedSubject, activeMod.linkedProblemId)}
                        className="studio-v11-keycap inline-flex min-h-10 items-center gap-1.5 rounded-pill px-4 text-ui-lg font-medium text-text hover:text-studio-pine focus-visible:outline-2 focus-visible:outline-focus-ring"
                      >
                        <Columns2 size={15} aria-hidden="true" />
                        <span>左讲义 × 右做题</span>
                      </button>
                    ) : null}
                    <button
                      type="button"
                      data-testid="explore-to-practice-btn"
                      onClick={() => onLaunchPractice(activeMod.linkedSubject, activeMod.linkedProblemId)}
                      className="keycap-ink inline-flex min-h-10 items-center gap-1.5 rounded-pill px-5 text-ui-lg font-medium focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring"
                    >
                      <BookOpen size={15} aria-hidden="true" />
                      <span>练一道对应真题</span>
                      <ArrowRight size={14} aria-hidden="true" />
                    </button>
                  </div>
                </>
              )}
            </footer>
          </article>
          </div>

          {/* Right-Side Concept Drill-Down Drawer (UI v3 frosted glass sheet) */}
          {currentDrill ? (
            <aside
              data-testid="concept-drill-card"
              aria-label={`概念下钻：${currentDrill.term}`}
              className="studio-v11-sheet rounded-panel p-5 lg:sticky lg:top-[72px]"
            >
              <div className="flex items-center justify-between gap-2 border-b border-line pb-2.5">
                <nav aria-label="下钻路径" className="flex flex-wrap items-center gap-1 text-cap text-text-2">
                  <button
                    type="button"
                    onClick={() => setDrillStack([])}
                    className="rounded px-1 py-0.5 hover:bg-studio-well hover:text-text"
                  >
                    教材
                  </button>
                  {drillStack.map((item, idx) => (
                    <span key={item.id} className="inline-flex items-center gap-1">
                      <ChevronRight size={11} aria-hidden="true" />
                      <button
                        type="button"
                        onClick={() => setDrillStack(prev => prev.slice(0, idx + 1))}
                        className={`rounded px-1 py-0.5 ${
                          idx === drillStack.length - 1 ? "font-semibold text-text" : "hover:bg-studio-well"
                        }`}
                      >
                        {item.term}
                      </button>
                    </span>
                  ))}
                </nav>
                <button
                  type="button"
                  aria-label="收起概念下钻"
                  onClick={() => setDrillStack([])}
                  className="inline-flex min-h-8 min-w-8 items-center justify-center rounded-sm text-text-2 hover:bg-studio-well hover:text-text"
                >
                  <X size={15} aria-hidden="true" />
                </button>
              </div>

              <div className="mt-3 space-y-3">
                <div>
                  <h3 className="font-serif text-[18px] font-semibold text-text">{currentDrill.term}</h3>
                  <p className="mt-1 text-ui-lg text-text-2">{currentDrill.summary}</p>
                </div>

                <div role="tablist" aria-label="四维理解视角" className="studio-v11-lens grid grid-cols-4 gap-1 rounded-pill p-1">
                  {(
                    [
                      { id: "plain", label: "白话" },
                      { id: "analogy", label: "类比" },
                      { id: "steps", label: "拆步" },
                      { id: "counter", label: "反例" },
                    ] as const
                  ).map(d => (
                    <button
                      key={d.id}
                      type="button"
                      role="tab"
                      aria-selected={drillDim === d.id}
                      onClick={() => setDrillDim(d.id)}
                      className={`min-h-8 rounded-pill text-cap font-medium ${
                        drillDim === d.id
                          ? "studio-v11-lens-active text-studio-pine font-semibold"
                          : "text-text-2 hover:text-text"
                      }`}
                    >
                      {d.label}
                    </button>
                  ))}
                </div>

                <p className="studio-v16-fold whitespace-pre-line p-3.5 font-serif text-read leading-[1.74] text-text">
                  {currentDrill.perspectives[drillDim]}
                </p>

                <div className="flex flex-wrap gap-1.5">
                  <button
                    type="button"
                    onClick={() =>
                      onSendToAgent(`帮我把「${currentDrill.term}」结合本课教材讲透，并出一条边界反例检验我。`, currentDrill.id)
                    }
                    className="studio-v11-keycap inline-flex min-h-8 items-center gap-1 rounded-pill px-3 text-cap font-medium text-text hover:text-studio-pine"
                  >
                    <MessageSquare size={12} aria-hidden="true" />
                    <span>带去问 Agent</span>
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      onSaveNote(currentDrill.term, currentDrill.perspectives.plain, activeMod.title, {
                        view: "explore",
                        moduleId: activeMod.id,
                        subview: "read",
                      })
                    }
                    className="studio-v11-keycap inline-flex min-h-8 items-center gap-1 rounded-pill px-3 text-cap font-medium text-text-2 hover:text-text"
                  >
                    <BookmarkPlus size={12} aria-hidden="true" />
                    <span>收笔记</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => onPinDogear(currentDrill.term, currentDrill.summary, activeMod.id)}
                    className="studio-v11-keycap inline-flex min-h-8 items-center gap-1 rounded-pill px-3 text-cap font-medium text-text-2 hover:text-text"
                  >
                    <Pin size={12} aria-hidden="true" />
                    <span>贴折耳</span>
                  </button>
                </div>

                {currentDrill.relatedTerms.length > 0 ? (
                  <div className="border-t border-line pt-2.5">
                    <p className="mb-1.5 text-cap font-medium text-text-3">继续下钻相邻概念</p>
                    <div className="flex flex-wrap gap-1.5">
                      {currentDrill.relatedTerms.map(rid => {
                        const rel = FREE_EXPLORE_CONCEPTS[rid];
                        if (!rel) return null;
                        return (
                          <button
                            key={rid}
                            type="button"
                            onClick={() => openConceptDrill(rid)}
                            className="inline-flex min-h-8 items-center gap-1 rounded-pill border border-line bg-surface px-2.5 text-cap font-medium text-text hover:border-studio-pine-border hover:text-studio-pine"
                          >
                            <span>{rel.term}</span>
                            <ArrowRight size={11} aria-hidden="true" />
                          </button>
                        );
                      })}
                    </div>
                  </div>
                ) : null}
              </div>
            </aside>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
