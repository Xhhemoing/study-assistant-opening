"use client";

import { useEffect, useMemo, useState } from "react";
import { Anchor, ArrowRight, ArrowUpRight, ChevronDown, HelpCircle, Search, X } from "lucide-react";
import { PrimaryActionButton, PrimaryActionLayer } from "@aistudy/ui";
import { GentleReviewSurface } from "../gentle-surfaces";
import {
  projectLensForFocal,
  resolveAtomMasteryStatus,
  type KnowledgeAtomGraph,
} from "../knowledge-atom-graph";
import { COURSE_CATALOG, DAILY_FOCUS_QUEUE, type CourseScope } from "../studio-course-scope";
import type { StudioParkedQuestion } from "../studio-local-store";
import type { PersistedRetestHook, PersistedReviewCard } from "../workbench-local-store";
import type { WorkbenchSubject } from "../workbench-contract";
import { ConstellationSvgCanvas } from "./constellation-svg-canvas";
import { PreTensionMicroLab } from "./pre-tension-micro-lab";
import type { LiveScratchSeed, ZoomLens } from "./stage-types";

export type TrailItem = Readonly<{ nodeId: string; title: string; zoom: number }>;

export type CompassConstellationLensProps = {
  lens: Extract<ZoomLens, "Z0_COMPASS" | "Z1_CONSTELLATION">;
  graph: KnowledgeAtomGraph;
  courseScope: CourseScope;
  focalNodeId: string;
  zoom: number;
  activeSessionToken?: string;
  solidCount: number;
  practicedCount: number;
  subjectMasteryMap: Partial<Record<WorkbenchSubject, "solid" | "practiced">>;
  pendingReviewCards: readonly PersistedReviewCard[];
  dueRetestHooks: readonly PersistedRetestHook[];
  coolingRetestCount: number;
  dailyCap: number;
  reviewedTodayCount: number;
  parkedQuestions: readonly StudioParkedQuestion[];
  trail: readonly TrailItem[];
  missionAnchorNodeId?: string | null;
  initialReviewExpanded?: boolean;
  onCompleteReviewCard: (cardId: string) => void;
  onResetReview: () => void;
  onApplyDailyCap: (cap: number) => void;
  onSelectFocal: (nodeId: string, nextZoom?: number) => void;
  onCompareNodes: (leftNodeId: string, rightNodeId: string) => void;
  onOpenCommandPalette: () => void;
  onCarryScratchToStudy: (seed: LiveScratchSeed) => void;
  onEnterClosedBook: (subject: WorkbenchSubject, problemId?: string) => void;
  onOpenCapture: () => void;
  onResolveDoubt: (id: string) => void;
  onAskDirector: (prompt: string) => void;
};

function focalNodeForFocusSubject(subject: WorkbenchSubject): string {
  if (subject === "cs408_tcp") return "408.net.tcp";
  if (subject === "cs408_pages") return "408.os.belady";
  if (subject === "math_lf2") return "math.calc.lhopital";
  if (subject === "math_lf3") return "math.calc.radical";
  return "math.calc.punctured";
}

const GUIDE_STORAGE_KEY = "aistudy.v20.onboarding.dismissed";

/**
 * V22 Zero-Repetition Z0 今日 (OP-9 Pre-Tension Split + Live Bead Strip) & Z1 关联 (Interactive SVG Constellation):
 * - Z0 deletes passive hero bloat and duplicated ParametricProbeRegistry; right stage mounts the live
 *   `@aistudy/ai` symbolic verifier + `@aistudy/domain` `runCSubset408` VM Pre-Tension Micro-Lab!
 * - Z1 replaces the static 3-column text wall with an interactive pan/zoom/click SVG constellation
 *   (and 390px vertical causal metro spine) with exact-atom mastery rings (`study_only` never inherits ●).
 */
export function CompassConstellationLens({
  lens,
  graph,
  courseScope,
  focalNodeId,
  zoom,
  activeSessionToken,
  solidCount,
  practicedCount,
  subjectMasteryMap,
  pendingReviewCards,
  dueRetestHooks,
  coolingRetestCount,
  dailyCap,
  reviewedTodayCount,
  parkedQuestions,
  trail,
  missionAnchorNodeId,
  initialReviewExpanded = false,
  onCompleteReviewCard,
  onResetReview,
  onApplyDailyCap,
  onSelectFocal,
  onCompareNodes,
  onOpenCommandPalette,
  onCarryScratchToStudy,
  onEnterClosedBook,
  onOpenCapture,
  onResolveDoubt,
  onAskDirector,
}: CompassConstellationLensProps) {
  const [reviewOpen, setReviewOpen] = useState(initialReviewExpanded);
  const [guideOpen, setGuideOpen] = useState(false);

  useEffect(() => {
    try {
      const dismissed = window.localStorage.getItem(GUIDE_STORAGE_KEY) === "1";
      if (!dismissed && solidCount === 0 && practicedCount === 0) {
        setGuideOpen(true);
      }
    } catch {
      // ignore private mode
    }
  }, [solidCount, practicedCount]);

  function dismissGuide() {
    setGuideOpen(false);
    try {
      window.localStorage.setItem(GUIDE_STORAGE_KEY, "1");
    } catch {
      // ignore private mode
    }
  }

  const projected = useMemo(
    () => projectLensForFocal(graph, focalNodeId, zoom, courseScope),
    [graph, focalNodeId, zoom, courseScope],
  );
  const { focal } = projected;

  const visibleFocusQueue = useMemo(
    () =>
      courseScope === "all"
        ? DAILY_FOCUS_QUEUE
        : DAILY_FOCUS_QUEUE.filter(item => item.course === courseScope),
    [courseScope],
  );
  const currentFocus = useMemo(() => {
    const matched = visibleFocusQueue.find(
      item => focalNodeForFocusSubject(item.subject) === focal.id || item.subject === focal.linkedSubject,
    );
    return matched ?? visibleFocusQueue[0] ?? DAILY_FOCUS_QUEUE[0]!;
  }, [visibleFocusQueue, focal.id, focal.linkedSubject]);

  const scopedPending = useMemo(() => {
    if (courseScope === "all") return pendingReviewCards;
    return pendingReviewCards.filter(c =>
      courseScope === "cs408" ? c.sourceSubject.startsWith("cs408") : c.sourceSubject.startsWith("math_"),
    );
  }, [pendingReviewCards, courseScope]);

  const scopedDueHooks = useMemo(() => {
    if (courseScope === "all") return dueRetestHooks;
    return dueRetestHooks.filter(h =>
      courseScope === "cs408" ? h.subject.startsWith("cs408") : h.subject.startsWith("math_"),
    );
  }, [dueRetestHooks, courseScope]);

  const openDoubts = useMemo(
    () =>
      parkedQuestions.filter(
        q => !q.resolved && (courseScope === "all" || q.courseId === courseScope),
      ),
    [parkedQuestions, courseScope],
  );

  // Curated interactive readiness beads (shows both Math & 408 live status across 8 flagship atoms)
  const readinessBeads = useMemo(() => {
    const core = graph.nodes.filter(n => !n.id.startsWith("user."));
    const filtered = courseScope === "all" ? core : core.filter(n => n.courseId === courseScope);
    return filtered.slice(0, 10);
  }, [graph.nodes, courseScope]);

  function handleCycleSuggestion() {
    if (visibleFocusQueue.length <= 1) return;
    const curIdx = Math.max(
      0,
      visibleFocusQueue.findIndex(item => item.id === currentFocus.id),
    );
    const nextItem = visibleFocusQueue[(curIdx + 1) % visibleFocusQueue.length]!;
    onSelectFocal(focalNodeForFocusSubject(nextItem.subject));
  }

  // ===== Z1_CONSTELLATION: True Interactive Spatial SVG Constellation =====
  if (lens === "Z1_CONSTELLATION") {
    const focalSt = resolveAtomMasteryStatus(focal, subjectMasteryMap);
    const showGravityReturn = Boolean(missionAnchorNodeId && missionAnchorNodeId !== focal.id);

    return (
      <section
        aria-label="前后关联星图视图"
        data-testid="lens-z1-constellation"
        className="mx-auto w-full max-w-[1120px] space-y-5 px-4 py-6 sm:px-8"
      >
        {trail.length > 1 || showGravityReturn ? (
          <div className="flex flex-wrap items-center justify-between gap-2 text-micro text-text-3">
            <div className="flex flex-wrap items-center gap-1.5">
              <span>足迹：</span>
              {trail.slice(-4).map((t, idx) => (
                <button
                  key={`${t.nodeId}-${idx}`}
                  type="button"
                  onClick={() => onSelectFocal(t.nodeId, t.zoom)}
                  className={t.nodeId === focal.id ? "font-semibold text-studio-pine" : "hover:text-text"}
                >
                  {idx > 0 ? "→ " : ""}
                  {t.title}
                </button>
              ))}
            </div>
            {showGravityReturn ? (
              <button
                type="button"
                data-testid="gravity-anchor-return"
                onClick={() => onSelectFocal(missionAnchorNodeId!, 0.15)}
                className="inline-flex items-center gap-1 rounded-pill bg-studio-well px-2.5 py-1 font-medium text-studio-pine hover:opacity-85"
              >
                <Anchor size={11} aria-hidden="true" />
                <span>回主线 (Shift+H)</span>
              </button>
            ) : null}
          </div>
        ) : null}

        <header className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <p className="text-cap font-medium text-studio-pine">
              知识星图 · 拖拽平移、点击换焦点，Shift+点击或点「对比」任选两节点并排对照
            </p>
            <h1
              data-testid="stage-focal-heading"
              className="mt-1 font-serif text-[23px] font-semibold leading-snug text-text sm:text-[26px]"
            >
              {focal.title}
            </h1>
          </div>
          <div className="flex items-center gap-4 text-ui">
            <button
              type="button"
              data-testid="z1-zoom-to-book"
              onClick={() => onSelectFocal(focal.id, 0.72)}
              className="inline-flex min-h-10 items-center gap-1 font-medium text-studio-pine underline-offset-4 hover:underline"
            >
              <span>进精学推演</span>
              <ArrowUpRight size={15} aria-hidden="true" />
            </button>
            <PrimaryActionButton
              data-testid="z1-enter-closed-book"
              onClick={() =>
                focal.masteryScope === "study_only" && focal.c408ProgramId
                  ? onCarryScratchToStudy({ mode: "c408_vm", programId: focal.c408ProgramId, seedRev: Date.now() })
                  : onEnterClosedBook(focal.linkedSubject, focal.masteryScope === "study_only" ? undefined : focal.linkedProblemId)
              }
            >
              {focal.masteryScope === "study_only" && focal.c408ProgramId
                ? "用 408 虚拟机实跑"
                : "去闭卷自测（拿 ●）"}
            </PrimaryActionButton>
          </div>
        </header>

        {/* True Interactive Layered SVG Constellation (Desktop) + Vertical Causal Metro Spine (390px) */}
        <ConstellationSvgCanvas
          graph={graph}
          courseScope={courseScope}
          focalNodeId={focal.id}
          subjectMasteryMap={subjectMasteryMap}
          onSelectFocal={onSelectFocal}
          onCompareNodes={onCompareNodes}
        />

        {/* Slim Bottom Focal Inspector (Zero repeated full-card dump!) */}
        <div className="v19-hair-t flex flex-wrap items-center justify-between gap-3 pt-4 text-cap">
          <p className="min-w-0 flex-1 text-text-2">
            <span className="mr-2 font-semibold text-studio-pine">
              {focalSt === "solid"
                ? "● 已真会"
                : focalSt === "practiced"
                  ? "○ 练过待巩固"
                  : focalSt === "study_only"
                    ? "精读 / 虚拟机专节"
                    : "待闭卷检验"}
            </span>
            {focal.pitfall ?? focal.skeleton}
          </p>
          <button
            type="button"
            data-testid="z1-open-palette-btn"
            onClick={onOpenCommandPalette}
            className="inline-flex min-h-9 shrink-0 items-center gap-1.5 font-medium text-studio-pine hover:underline"
          >
            <Search size={13} aria-hidden="true" />
            <span>全局搜 18 考点与讲义 (⌘K)</span>
          </button>
        </div>
      </section>
    );
  }

  // ===== Z0_COMPASS: V22 46%/54% Pre-Tension Split (3-Second Real Verification First Impression!) =====
  return (
    <section
      aria-label="今日学习起点"
      data-testid="lens-z0-compass"
      className="mx-auto w-full max-w-[1120px] space-y-5 px-4 py-5 sm:px-8 sm:py-7"
    >
      {/* 1. Quiet Single-Line Orientation + Review / Help Trigger */}
      <div className="flex flex-wrap items-center justify-between gap-2 text-cap">
        <span className="font-medium text-text-3">
          今日焦点 · {COURSE_CATALOG[focal.courseId].title} · 先做 1 步 3 秒实测
        </span>
        <div className="flex items-center gap-3">
          <button
            type="button"
            data-testid="z0-cycle-focus-btn"
            onClick={handleCycleSuggestion}
            className="min-h-8 text-text-3 transition-colors hover:text-text"
          >
            换一个 →
          </button>
          <button
            type="button"
            data-testid="daily-toggle-review-btn"
            onClick={() => setReviewOpen(v => !v)}
            className="inline-flex min-h-8 items-center gap-1 font-medium text-text-2 transition-colors hover:text-studio-pine"
          >
            <span>
              {reviewOpen
                ? "收起复习"
                : scopedPending.length > 0
                  ? `复习 (${scopedPending.length})`
                  : "复习已清"}
            </span>
            <ChevronDown
              size={12}
              aria-hidden="true"
              className={`transition-transform duration-150 ${reviewOpen ? "rotate-180" : ""}`}
            />
          </button>
          <button
            type="button"
            data-testid="toggle-quickstart-guide-btn"
            aria-label="查看怎么用"
            onClick={() => (guideOpen ? dismissGuide() : setGuideOpen(true))}
            className="inline-flex min-h-8 items-center gap-1 text-text-3 hover:text-studio-pine"
          >
            <HelpCircle size={13} aria-hidden="true" />
            <span className="hidden sm:inline">{guideOpen ? "收起" : "怎么用"}</span>
          </button>
        </div>
      </div>

      {guideOpen ? (
        <div
          data-testid="v20-quickstart-guide"
          className="v19-well flex items-center justify-between gap-3 px-3.5 py-2 text-cap text-text-2 animate-enter"
        >
          <p className="leading-snug">
            <span className="hidden md:inline">
              右侧先点 1 下体验真实符号/408 虚拟机验错 · 顶栏「今日 → 关联 → 精学 → 原书」分工零重复 · 按 <strong className="font-mono text-text">⌘\</strong> 随时拉出活工作舱
            </span>
            <span className="md:hidden">
              下方先点 1 下体验真实规则验错 · 点底栏「今日 ▴」切换深度，点「工作舱」随时写草稿查手记
            </span>
          </p>
          <button
            type="button"
            data-testid="dismiss-quickstart-guide-btn"
            onClick={dismissGuide}
            className="inline-flex min-h-8 shrink-0 items-center gap-1 text-micro font-medium text-studio-pine hover:underline"
          >
            <span>知道了</span>
            <X size={12} aria-hidden="true" />
          </button>
        </div>
      ) : null}

      {reviewOpen ? (
        <div className="animate-enter">
          <GentleReviewSurface
            embedded
            pendingCards={scopedPending}
            dailyCap={dailyCap}
            reviewedTodayCount={reviewedTodayCount}
            onCompleteCard={onCompleteReviewCard}
            onResetReview={onResetReview}
            onApplyDailyCap={onApplyDailyCap}
            onReturnToday={() => setReviewOpen(false)}
            onLaunchDesktopVariant={subj => onEnterClosedBook(subj ?? "math_lf1")}
          />
        </div>
      ) : null}

      {scopedDueHooks.length > 0 ? (
        <div
          data-testid="retest-hook-card"
          className="flex flex-wrap items-center justify-between gap-3 border-l-2 border-l-studio-pine pl-4"
        >
          <div>
            <p className="text-cap font-semibold text-studio-pine">
              48 小时重测到期 · 上次看过「{scopedDueHooks[0]!.conceptTitle}」公式
            </p>
            <p className="mt-0.5 text-cap text-text-2">
              已备好 1 道全新换数同款题，独立做对立刻点亮 ●。
            </p>
          </div>
          <button
            type="button"
            data-testid="retest-hook-launch-btn"
            onClick={() => onEnterClosedBook(scopedDueHooks[0]!.subject, scopedDueHooks[0]!.followUpProblemId)}
            className="inline-flex min-h-10 shrink-0 items-center gap-1 rounded-pill bg-studio-pine px-4 text-cap font-semibold text-studio-on-pine transition-opacity hover:opacity-90"
          >
            <span>再做 1 题点亮 ●</span>
            <ArrowRight size={13} aria-hidden="true" />
          </button>
        </div>
      ) : coolingRetestCount > 0 ? (
        <p data-testid="retest-cooling-hint" className="text-cap text-text-3">
          冷却中：已有 {coolingRetestCount} 道查过公式的题排入 48 小时后换题重测。
        </p>
      ) : null}

      {/* 2. Asymmetric 46% / 54% Pre-Tension Split (Zero Poster-Trap on BOTH 1440px & 390px!) */}
      <div className="grid grid-cols-1 items-start gap-8 lg:grid-cols-[0.88fr_1.12fr] lg:gap-11">
        {/* Left 46%: Focal Mission + Single Primary CTA + Interactive Readiness Bead Strip */}
        <PrimaryActionLayer suppressed={reviewOpen}>
          <div className="space-y-5">
            <div className="space-y-3">
              <h1
                data-testid="stage-focal-heading"
                className="font-serif text-[26px] font-semibold leading-[1.28] tracking-[-0.02em] text-text sm:text-[31px]"
              >
                {focal.title}
              </h1>
              <p className="max-w-[46ch] font-serif text-[16px] leading-[1.72] text-text-2">
                {focal.pitfall ?? focal.skeleton}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-4">
              <PrimaryActionButton
                data-testid="z0-enter-closed-book"
                onClick={() =>
                  focal.masteryScope === "study_only" && focal.c408ProgramId
                    ? onCarryScratchToStudy({ mode: "c408_vm", programId: focal.c408ProgramId, seedRev: Date.now() })
                    : onEnterClosedBook(focal.linkedSubject, focal.masteryScope === "study_only" ? undefined : focal.linkedProblemId)
                }
              >
                {focal.masteryScope === "study_only" && focal.c408ProgramId
                  ? "用 408 虚拟机实跑"
                  : "去闭卷自测（拿 ●）"}
              </PrimaryActionButton>

              <button
                type="button"
                data-testid="z0-zoom-to-book"
                onClick={() => onSelectFocal(focal.id, 0.72)}
                className="inline-flex min-h-11 items-center gap-1 text-ui font-medium text-studio-pine underline-offset-4 hover:underline"
              >
                <span>进精学推演</span>
                <ArrowUpRight size={15} aria-hidden="true" />
              </button>

              <button
                type="button"
                onClick={() => onSelectFocal(focal.id, 0.4)}
                className="inline-flex min-h-11 items-center text-ui font-medium text-text-2 transition-colors hover:text-text"
              >
                看知识星图 →
              </button>

              <button
                type="button"
                onClick={onOpenCapture}
                className="hidden min-h-11 items-center text-cap font-medium text-text-3 transition-colors hover:text-text sm:inline-flex"
              >
                拍题导入
              </button>
            </div>

            {/* Interactive Knowledge-Readiness Bead Strip (tap any bead to hot-swap focal & right lab!) */}
            <div className="v19-hair-t space-y-2.5 pt-4">
              <div className="flex items-center justify-between text-micro text-text-3">
                <span>点击切换焦点并热切换右侧实测（共 {graph.nodes.length} 个知识点）</span>
                <button
                  type="button"
                  onClick={onOpenCommandPalette}
                  className="font-medium text-studio-pine hover:underline"
                >
                  全部 ⌘K
                </button>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {readinessBeads.map(n => {
                  const st = resolveAtomMasteryStatus(n, subjectMasteryMap);
                  const active = n.id === focal.id;
                  const short = n.title.split("·")[0]?.trim().slice(0, 9) || n.title.slice(0, 9);
                  return (
                    <button
                      key={n.id}
                      type="button"
                      data-testid={`z0-bead-${n.id}`}
                      aria-pressed={active}
                      onClick={() => onSelectFocal(n.id, 0.15)}
                      className={`inline-flex min-h-9 items-center gap-1.5 rounded-pill px-2.5 text-micro font-medium transition-colors focus-visible:outline-2 focus-visible:outline-focus-ring ${
                        active
                          ? "bg-studio-pine-soft font-semibold text-studio-pine"
                          : "bg-studio-well/70 text-text-2 hover:text-text"
                      }`}
                    >
                      {st === "solid" ? (
                        <span className="size-2 rounded-full bg-studio-pine" aria-hidden="true" />
                      ) : st === "practiced" ? (
                        <span className="size-2 rounded-full border-[1.5px] border-warn" aria-hidden="true" />
                      ) : st === "study_only" ? (
                        <span className="size-1.5 rounded-[2px] border border-text-3" aria-hidden="true" />
                      ) : (
                        <span className="size-1.5 rounded-full bg-line-strong" aria-hidden="true" />
                      )}
                      <span>{short}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            {openDoubts.length > 0 ? (
              <div data-testid="daily-parked-questions" className="v19-hair-t space-y-2 pt-3.5">
                <p className="text-micro font-medium text-text-3">记下的疑问 ({openDoubts.length})</p>
                {openDoubts.slice(0, 2).map(q => (
                  <div key={q.id} className="flex flex-wrap items-center justify-between gap-2 text-cap">
                    <span className="text-text">{q.text}</span>
                    <div className="flex items-center gap-3">
                      <button
                        type="button"
                        onClick={() => onAskDirector(`围绕我的疑问「${q.text}」，帮我讲透前提并对照原书`)}
                        className="font-medium text-studio-pine hover:underline"
                      >
                        拆解
                      </button>
                      <button
                        type="button"
                        onClick={() => onResolveDoubt(q.id)}
                        className="text-text-3 hover:text-text"
                      >
                        已懂
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            ) : null}
          </div>
        </PrimaryActionLayer>

        {/* Right 54%: OP-9 Pre-Tension Live Symbolic & 408 C-Subset VM Micro-Lab */}
        <div data-testid="z0-live-preview">
          <PreTensionMicroLab
            focal={focal}
            activeSessionToken={activeSessionToken}
            onCarryToStudy={onCarryScratchToStudy}
          />
        </div>
      </div>
    </section>
  );
}
