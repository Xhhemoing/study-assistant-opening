"use client";

import { useEffect, useState, type ReactNode } from "react";
import { useSearchParams } from "next/navigation";
import { Camera, ChevronDown, GraduationCap, Lock, Moon, MoreHorizontal, PanelRightClose, PanelRightOpen, Sparkles, Sun } from "lucide-react";
import { useOpeningLocale } from "../../opening-copy";
import { publicTryMainMenuItems, type PublicTryMenuTabId } from "../../public-try/public-top-bar";
import { useOpeningAccount } from "../../shell/opening-account-context";
import { useWorkspaceLayout } from "../../shell/workspace-layout-context";
import { TransitionLink as Link } from "../../v3/motion/view-transition";
import type { KnowledgeAtomNode } from "../knowledge-atom-graph";
import type { StudioC408ProgramId } from "../studio-c408-programs";
import { COURSE_CATALOG, courseTitleForScope, type CourseScope } from "../studio-course-scope";
import type { WorkbenchEntryMode, WorkbenchSubject } from "../workbench-contract";
import { AmbientDirectorBar } from "./ambient-director-bar";
import { OpticalVernierZoomBar } from "./optical-vernier-zoom";
import type { SprintTopbarBinding, StageShutter, ZoomLens } from "./stage-types";

export type UnifiedStudioShellProps = {
  entryMode: WorkbenchEntryMode;
  authEntry?: "/login" | "/register";
  isDarkTheme: boolean;
  onToggleTheme: () => void;
  courseScope: CourseScope;
  onChangeCourseScope: (scope: CourseScope) => void;
  focal: KnowledgeAtomNode;
  zoom: number;
  lens: ZoomLens;
  stageRev: number;
  shutter: StageShutter;
  activeSessionToken?: string;
  solidCount: number;
  practicedCount: number;
  directorSubtitle: string;
  directorBusy: boolean;
  systemStrip: ReactNode;
  onUserSetZoom: (zoom: number) => void;
  onEnterClosedBook: (subject: WorkbenchSubject, problemId?: string) => void;
  onExitClosedBook: () => void;
  onOpenMicroCheck?: () => void;
  onOpenCapture: () => void;
  onOpenCommandPalette: () => void;
  onDirectorSubmit: (prompt: string) => void;
  companionOpen?: boolean;
  companionBadgeCount?: number;
  onToggleCompanion?: () => void;
  onOpenVmScratch?: (programId: StudioC408ProgramId) => void;
  onQuickCompare?: () => void;
  onOpenScratchWithExpr?: (left: string, right: string) => void;
  sprintMode?: boolean;
  sprintHeader?: SprintTopbarBinding;
  onToggleSprint?: () => void;
  embedded?: boolean;
  activeTryTab?: PublicTryMenuTabId;
  tryLocale?: "zh" | "en";
  companionSlot?: ReactNode;
  children: ReactNode;
};

function shortCourseLabel(scope: CourseScope): string {
  if (scope === "math") return "高数";
  if (scope === "cs408") return "408";
  return "全科";
}

/**
 * V20 Single Frameless Unified Optical Studio Shell:
 * - Zero ghost `data-ui="v3" data-skin="frost"` attributes!
 * - Single 44px topbar on BOTH 1440px desktop & 390px mobile (deleted the 34px mobile second topbar!).
 * - 390px mobile keeps focal title, ●/○ mastery tally, closed-book toggle & theme visible with >=40-44px hit targets
 *   and moves Camera to the bottom thumb dock (eliminating accidental 10 PM light-mode blinding mis-taps!).
 * - Closed-book mode hides course switcher on narrow screens to prevent 5-element collision & strictly masks concept name.
 */
export function UnifiedStudioShell({
  entryMode,
  authEntry,
  isDarkTheme,
  onToggleTheme,
  courseScope,
  onChangeCourseScope,
  focal,
  zoom,
  lens,
  stageRev,
  shutter,
  activeSessionToken,
  solidCount,
  practicedCount,
  directorSubtitle,
  directorBusy,
  systemStrip,
  onUserSetZoom,
  onEnterClosedBook,
  onExitClosedBook,
  onOpenMicroCheck,
  onOpenCapture,
  onOpenCommandPalette,
  onDirectorSubmit,
  companionOpen = false,
  companionBadgeCount = 0,
  onToggleCompanion,
  onOpenVmScratch,
  onQuickCompare,
  onOpenScratchWithExpr,
  sprintMode = false,
  sprintHeader,
  onToggleSprint,
  embedded = false,
  activeTryTab,
  tryLocale,
  companionSlot,
  children,
}: UnifiedStudioShellProps) {
  const [scopeOpen, setScopeOpen] = useState(false);
  const [legendOpen, setLegendOpen] = useState(false);
  const [sprintToolsOpen, setSprintToolsOpen] = useState(false);
  const account = useOpeningAccount();
  const { setFocusMode } = useWorkspaceLayout();
  const searchParams = useSearchParams();
  const [detectedTryTab, setDetectedTryTab] = useState<PublicTryMenuTabId | undefined>(activeTryTab);
  const [detectedUrlLang, setDetectedUrlLang] = useState<"zh" | "en" | undefined>(undefined);
  const { locale, copy } = useOpeningLocale();
  const isClosed = shutter.mode === "CLOSED_BOOK";
  const urlTabRaw = searchParams?.get("tab") ?? null;
  const parsedUrlTab: PublicTryMenuTabId | undefined =
    urlTabRaw === "today" || urlTabRaw === "explore" || urlTabRaw === "review" || urlTabRaw === "library" || urlTabRaw === "agent"
      ? urlTabRaw
      : urlTabRaw === "mindmap"
        ? "explore"
        : undefined;
  const resolvedTryTab = parsedUrlTab ?? activeTryTab ?? detectedTryTab;
  const urlLangRaw = searchParams?.get("lang") ?? null;
  const effectiveTryLocale: "zh" | "en" =
    urlLangRaw === "en"
      ? "en"
      : urlLangRaw === "zh"
        ? "zh"
        : detectedUrlLang ?? (tryLocale === "en" || locale === "en" ? "en" : "zh");

  useEffect(() => {
    if (entryMode !== "try" || searchParams !== null || typeof window === "undefined") return;
    const params = new URLSearchParams(window.location.search);
    const raw = params.get("tab");
    if (raw === "today" || raw === "explore" || raw === "review" || raw === "library" || raw === "agent") {
      setDetectedTryTab(raw);
    } else if (raw === "mindmap") {
      setDetectedTryTab("explore");
    } else if (!activeTryTab) {
      setDetectedTryTab(undefined);
    }
    const lang = params.get("lang");
    setDetectedUrlLang(lang === "en" ? "en" : lang === "zh" ? "zh" : undefined);
  }, [entryMode, activeTryTab, searchParams]);

  useEffect(() => {
    if (!embedded) return;
    setFocusMode(isClosed);
    return () => {
      if (isClosed) setFocusMode(false);
    };
  }, [embedded, isClosed, setFocusMode]);

  useEffect(() => {
    if (!scopeOpen && !legendOpen && !sprintToolsOpen) return;
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") {
        e.stopPropagation();
        setScopeOpen(false);
        setLegendOpen(false);
        setSprintToolsOpen(false);
      }
    }
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [scopeOpen, legendOpen, sprintToolsOpen]);

  const shortFocal = focal.title.split("·")[0]?.trim() || focal.title;

  return (
    <div
      data-stage-version="v20"
      data-testid="unified-studio-shell"
      data-embedded={embedded ? "true" : "false"}
      data-optical-lens={lens}
      data-focal-node={focal.id}
      data-shutter-mode={shutter.mode}
      data-stage-rev={stageRev}
      className={`v19-paper flex flex-col overflow-x-clip ${embedded ? "min-h-full flex-1" : "min-h-[100dvh]"}`}
    >
      {/* 1. Single Permanent 44px Top Celestial Coordinate & Leica Vernier Bar */}
      <header
        aria-label={embedded ? "演武台工具栏" : "学习导航"}
        data-testid="celestial-zoom-bar"
        className="v19-bar-top sticky top-0 z-20"
      >
        <div className="mx-auto flex h-[44px] max-w-[1260px] items-center justify-between gap-1 px-2 sm:gap-2 sm:px-6">
          {/* Left: Course Switcher (hidden on mobile during CLOSED_BOOK to prevent 5-item collision) + Focal Title */}
          <div className="relative flex min-w-0 items-center gap-1 sm:gap-2">
            <button
              type="button"
              data-testid="course-scope-switcher"
              aria-haspopup="menu"
              aria-expanded={scopeOpen}
              onClick={() => setScopeOpen(v => !v)}
              className={`${
                isClosed ? "hidden md:inline-flex" : "inline-flex"
              } min-h-11 shrink-0 items-center gap-1 rounded-pill px-2.5 text-cap font-medium text-text hover:bg-studio-well hover:text-studio-pine focus-visible:outline-2 focus-visible:outline-focus-ring md:min-h-8`}
            >
              <span className="sm:hidden">{shortCourseLabel(courseScope)}</span>
              <span className="hidden sm:inline">{courseTitleForScope(courseScope)}</span>
              <ChevronDown size={12} aria-hidden="true" />
            </button>

            {scopeOpen ? (
              <>
                <button
                  type="button"
                  aria-label="关闭课程菜单"
                  onClick={() => setScopeOpen(false)}
                  className="fixed inset-0 z-40 bg-transparent"
                />
                <div
                  role="menu"
                  data-testid="course-scope-menu"
                  className="v19-elevated absolute left-0 top-[calc(100%+6px)] z-50 w-[220px] space-y-0.5 rounded-[12px] p-1.5"
                >
                  {(
                    [
                      { id: "all", label: "全部课程（高数 + 408）" },
                      { id: "math", label: COURSE_CATALOG.math.title },
                      { id: "cs408", label: COURSE_CATALOG.cs408.title },
                    ] as const
                  ).map(item => (
                    <button
                      key={item.id}
                      type="button"
                      role="menuitem"
                      data-testid={`switch-course-${item.id}`}
                      onClick={() => {
                        setScopeOpen(false);
                        onChangeCourseScope(item.id);
                      }}
                      className={`flex min-h-11 w-full items-center rounded-md px-2.5 text-left text-cap ${
                        courseScope === item.id
                          ? "bg-studio-pine-soft font-semibold text-studio-pine"
                          : "text-text hover:bg-studio-well"
                      }`}
                    >
                      {item.label}
                    </button>
                  ))}
                </div>
              </>
            ) : null}

            {isClosed ? (
              <span
                data-testid="closed-book-masked-label"
                className="inline-flex min-w-0 items-center gap-1.5 truncate text-cap font-medium text-warn"
              >
                <Lock size={12} aria-hidden="true" className="shrink-0" />
                <span className="truncate sm:hidden">闭卷自测</span>
                <span className="hidden truncate sm:inline">闭卷自测中 · 考点名与讲义已封存</span>
              </span>
            ) : sprintMode && sprintHeader ? (
              <span
                data-testid="sprint-topbar-focal"
                title={sprintHeader.focalLabel}
                className="hidden min-w-0 max-w-[160px] items-center gap-1.5 truncate px-1 text-cap font-medium text-text-2 sm:inline-flex lg:max-w-[210px]"
              >
                <span className="truncate">{sprintHeader.focalLabel}</span>
              </span>
            ) : (
              <button
                type="button"
                data-testid="celestial-focal-title"
                onClick={onOpenCommandPalette}
                title={`当前焦点：${focal.title}（点击或按 ⌘K 自由直达 / 双栏对比）`}
                className="inline-flex min-h-11 min-w-0 max-w-[120px] items-center gap-1 rounded-pill px-1 text-cap font-medium text-text-2 transition-colors hover:bg-studio-well hover:text-studio-pine focus-visible:outline-2 focus-visible:outline-focus-ring sm:max-w-[155px] sm:px-2 xl:max-w-[190px]"
              >
                <span className="truncate">{shortFocal}</span>
                <kbd className="hidden shrink-0 rounded bg-studio-well px-1 font-mono text-[10px] text-text-3 lg:inline">
                  ⌘K
                </kbd>
              </button>
            )}
          </div>

          {/* Center: Single Active Navigation (Sprint tabs OR General Studio views — NEVER stacked!) */}
          {isClosed ? (
            <button
              type="button"
              data-testid="exit-closed-book-btn"
              onClick={onExitClosedBook}
              className="inline-flex min-h-11 shrink-0 items-center rounded-pill bg-studio-well px-3.5 text-cap font-medium text-text hover:text-studio-pine md:min-h-8"
            >
              <span className="sm:hidden">回学习</span>
              <span className="hidden sm:inline">退出自测 · 回到刚才页面</span>
            </button>
          ) : sprintMode && sprintHeader ? (
            <div className="flex items-center gap-1 sm:gap-2">
              {sprintHeader.tabs.length > 0 ? (
                <nav
                  aria-label="考前冲刺视图切换"
                  data-testid="sprint-topbar-nav"
                  className="hidden shrink-0 items-center gap-0.5 md:flex"
                >
                  {sprintHeader.tabs.map(tab => {
                    const active = sprintHeader.activeTabId === tab.id;
                    return (
                      <button
                        key={tab.id}
                        type="button"
                        data-testid={`sprint-tab-${tab.id}`}
                        aria-current={active ? "page" : undefined}
                        onClick={() => sprintHeader.onSelectTab(tab.id)}
                        className={`min-h-8 shrink-0 whitespace-nowrap px-2 text-cap transition-colors focus-visible:outline-2 focus-visible:outline-focus-ring lg:px-2.5 ${
                          active
                            ? "border-b-2 border-b-studio-pine font-semibold text-studio-pine"
                            : "border-b-2 border-b-transparent text-text-2 hover:text-text"
                        }`}
                      >
                        <span className="hidden lg:inline">{tab.label}</span>
                        <span className="lg:hidden">{tab.shortLabel}</span>
                      </button>
                    );
                  })}
                </nav>
              ) : (
                <span className="hidden text-cap font-medium text-studio-pine md:inline">
                  {sprintHeader.disciplineLabel}
                </span>
              )}
              {onToggleSprint ? (
                <button
                  type="button"
                  data-testid="topbar-sprint-toggle-btn"
                  aria-pressed={true}
                  title="返回深学活书工作台"
                  onClick={onToggleSprint}
                  className="inline-flex min-h-11 shrink-0 items-center gap-1 rounded-pill bg-studio-pine-soft px-2.5 text-cap font-semibold text-studio-pine transition-colors hover:opacity-85 focus-visible:outline-2 focus-visible:outline-focus-ring md:min-h-8"
                >
                  <GraduationCap size={14} aria-hidden="true" />
                  <span>考冲</span>
                </button>
              ) : null}
            </div>
          ) : (
            <div className="flex items-center gap-1 sm:gap-2">
              <OpticalVernierZoomBar zoom={zoom} lens={lens} onUserSetZoom={onUserSetZoom} />
              {onToggleSprint ? (
                <button
                  type="button"
                  data-testid="topbar-sprint-toggle-btn"
                  aria-pressed={sprintMode}
                  title={sprintMode ? "返回深学活书工作台" : "切入高数 / 408 考前冲刺台"}
                  onClick={onToggleSprint}
                  className={`inline-flex min-h-11 shrink-0 items-center gap-1 rounded-pill px-2.5 text-cap font-medium transition-colors focus-visible:outline-2 focus-visible:outline-focus-ring md:min-h-8 ${
                    sprintMode
                      ? "bg-studio-pine-soft font-semibold text-studio-pine"
                      : "text-text-2 hover:bg-studio-well hover:text-text"
                  }`}
                >
                  <GraduationCap size={14} aria-hidden="true" />
                  <span>考冲</span>
                </button>
              ) : null}
            </div>
          )}

          {/* Right: Context-Matched Progress Tally + Matched Primary Action + Capture + Theme */}
          <div className="relative flex shrink-0 items-center gap-0.5 sm:gap-2 lg:gap-2.5">
            {sprintMode && sprintHeader ? (
              <>
                {sprintHeader.progressLabel ? (
                  <span
                    data-testid="sprint-topbar-progress"
                    title={sprintHeader.progressTitle}
                    className="hidden min-h-8 shrink-0 whitespace-nowrap items-center rounded-pill px-2 font-mono text-micro tabular-nums text-text-2 sm:inline-flex"
                  >
                    {sprintHeader.progressLabel}
                  </span>
                ) : null}
                {sprintHeader.extraActions && sprintHeader.extraActions.length > 0 ? (
                  <div className="relative">
                    <button
                      type="button"
                      data-testid="sprint-tools-menu-btn"
                      aria-label="更多冲刺工具"
                      aria-haspopup="menu"
                      aria-expanded={sprintToolsOpen}
                      onClick={() => {
                        setScopeOpen(false);
                        setLegendOpen(false);
                        setSprintToolsOpen(v => !v);
                      }}
                      className="inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center gap-1 rounded-pill px-2 text-cap font-medium text-text-2 hover:bg-studio-well hover:text-text focus-visible:outline-2 focus-visible:outline-focus-ring md:min-h-8 md:min-w-0"
                    >
                      <MoreHorizontal size={15} aria-hidden="true" />
                      <span className="hidden lg:inline">工具</span>
                    </button>
                    {sprintToolsOpen ? (
                      <>
                        <button
                          type="button"
                          aria-label="关闭冲刺工具菜单"
                          onClick={() => setSprintToolsOpen(false)}
                          className="fixed inset-0 z-40 bg-transparent"
                        />
                        <div
                          role="menu"
                          data-testid="sprint-tools-menu"
                          className="v19-elevated absolute right-0 top-[calc(100%+6px)] z-50 w-[216px] space-y-0.5 rounded-[12px] p-1.5"
                        >
                          {sprintHeader.progressLabel ? (
                            <p className="border-b border-line-hair px-2.5 py-1.5 font-mono text-micro tabular-nums text-text-2 sm:hidden">
                              {sprintHeader.progressLabel}
                            </p>
                          ) : null}
                          {sprintHeader.extraActions.map(action => (
                            <button
                              key={action.id}
                              type="button"
                              role="menuitem"
                              data-testid={`sprint-tool-${action.id}`}
                              onClick={() => {
                                setSprintToolsOpen(false);
                                action.onClick();
                              }}
                              className="flex min-h-11 w-full items-center rounded-md px-2.5 text-left text-cap text-text hover:bg-studio-well md:min-h-9"
                            >
                              {action.label}
                            </button>
                          ))}
                        </div>
                      </>
                    ) : null}
                  </div>
                ) : null}
              </>
            ) : (
              <>
                <button
                  type="button"
                  data-testid="topbar-mastery-pill"
                  aria-expanded={legendOpen}
                  title="点击查看 ●（真会）和 ○（练过）的含义"
                  aria-label={`真会 ${solidCount} 题，练过待巩固 ${practicedCount} 题，点击查看说明`}
                  onClick={() => {
                    setScopeOpen(false);
                    setLegendOpen(v => !v);
                  }}
                  className="inline-flex min-h-11 items-center rounded-pill px-2 font-mono text-micro tabular-nums text-text-2 transition-colors hover:bg-studio-well hover:text-text focus-visible:outline-2 focus-visible:outline-focus-ring"
                >
                  ●{solidCount} ○{practicedCount}
                </button>

                {legendOpen ? (
                  <>
                    <button
                      type="button"
                      aria-label="关闭掌握度说明"
                      onClick={() => setLegendOpen(false)}
                      className="fixed inset-0 z-40 bg-transparent"
                    />
                    <div
                      role="dialog"
                      aria-label="掌握度记号说明"
                      data-testid="mastery-legend-popover"
                      className="v19-elevated absolute right-0 top-[calc(100%+6px)] z-50 w-[min(290px,calc(100vw-1rem))] space-y-2 rounded-[12px] p-3.5 text-cap leading-relaxed"
                    >
                      <p className="font-semibold text-text">为什么把做题记录分成 ● 和 ○？</p>
                      <p className="text-text-2">
                        <strong className="block text-studio-pine">● 真会了（{solidCount} 题）</strong>
                        闭卷时第一次提交就答对了。
                      </p>
                      <p className="text-text-2">
                        <strong className="block text-warn">○ 练过了（{practicedCount} 题）</strong>
                        看过提示、查过公式或订正后做对，可再用新题检验。
                      </p>
                      <p className="border-t border-line-hair pt-1.5 text-micro text-text-3">
                        注：演武台草稿与随手记保存在当前设备本地，自建课程与全局资料库位于顶部主导航。
                      </p>
                    </div>
                  </>
                ) : null}
              </>
            )}

            {!isClosed && !sprintMode && onToggleCompanion ? (
              <button
                type="button"
                data-testid="topbar-companion-toggle-btn"
                aria-pressed={companionOpen}
                title="展开或收起右侧活工作舱（活草稿 / 原典 / 手记 / 拆解，快捷键 ⌘\）"
                onClick={onToggleCompanion}
                className={`hidden min-h-8 items-center gap-1.5 rounded-pill px-2.5 text-cap font-medium transition-colors focus-visible:outline-2 focus-visible:outline-focus-ring lg:inline-flex ${
                  companionOpen
                    ? "bg-studio-pine-soft font-semibold text-studio-pine"
                    : "text-text-2 hover:bg-studio-well hover:text-text"
                }`}
              >
                {companionOpen ? <PanelRightClose size={14} aria-hidden="true" /> : <PanelRightOpen size={14} aria-hidden="true" />}
                <span>活工作舱</span>
                {companionBadgeCount > 0 ? (
                  <span className="font-mono text-micro tabular-nums text-studio-pine">{companionBadgeCount}</span>
                ) : null}
              </button>
            ) : null}

            {!isClosed ? (
              sprintMode && sprintHeader ? (
                sprintHeader.primaryActionLabel && sprintHeader.onPrimaryAction ? (
                  <button
                    type="button"
                    data-testid="topbar-sprint-primary-btn"
                    onClick={sprintHeader.onPrimaryAction}
                    className="inline-flex min-h-11 shrink-0 whitespace-nowrap items-center rounded-pill px-2.5 text-cap font-semibold text-studio-pine hover:bg-studio-pine-soft md:min-h-8"
                  >
                    {sprintHeader.primaryActionLabel}
                  </button>
                ) : null
              ) : focal.masteryScope === "study_only" && focal.c408ProgramId && (onOpenVmScratch || onToggleCompanion) ? (
                <button
                  type="button"
                  data-testid="topbar-vm-study-btn"
                  onClick={() =>
                    onOpenVmScratch
                      ? onOpenVmScratch(focal.c408ProgramId!)
                      : onToggleCompanion?.()
                  }
                  className="inline-flex min-h-11 shrink-0 whitespace-nowrap items-center rounded-pill px-2.5 text-cap font-semibold text-studio-pine hover:bg-studio-pine-soft md:min-h-8"
                >
                  <span className="sm:hidden">虚拟机</span>
                  <span className="hidden sm:inline">408 内存实跑</span>
                </button>
              ) : focal.masteryScope === "study_only" && onOpenMicroCheck ? (
                <button
                  type="button"
                  data-testid="topbar-micro-check-btn"
                  onClick={onOpenMicroCheck}
                  className="inline-flex min-h-11 shrink-0 whitespace-nowrap items-center rounded-pill px-2.5 text-cap font-semibold text-studio-pine hover:bg-studio-pine-soft md:min-h-8"
                >
                  <span className="sm:hidden">微测</span>
                  <span className="hidden sm:inline">本节微测</span>
                </button>
              ) : (
                <button
                  type="button"
                  data-testid="topbar-closed-book-btn"
                  onClick={() =>
                    onEnterClosedBook(
                      focal.linkedSubject,
                      focal.masteryScope === "study_only" ? undefined : focal.linkedProblemId,
                    )
                  }
                  className="inline-flex min-h-11 shrink-0 whitespace-nowrap items-center rounded-pill px-2.5 text-cap font-semibold text-studio-pine hover:bg-studio-pine-soft md:min-h-8"
                >
                  <span className="sm:hidden">自测</span>
                  <span className="hidden sm:inline">闭卷自测</span>
                </button>
              )
            ) : null}

            {/* Desktop-only Camera button (on 390px mobile, Camera lives safely inside bottom dock away from Theme toggle!) */}
            <button
              type="button"
              data-testid="topbar-capture-btn"
              aria-label="拍题或粘贴公式"
              onClick={onOpenCapture}
              className="hidden size-9 items-center justify-center rounded-pill text-text-2 hover:bg-studio-well hover:text-text md:inline-flex"
            >
              <Camera size={15} aria-hidden="true" />
            </button>

            {!embedded ? (
              <button
                type="button"
                data-testid="theme-toggle-btn"
                aria-label={isDarkTheme ? "切换为浅色模式" : "切换为深色模式"}
                onClick={onToggleTheme}
                className="inline-flex size-11 items-center justify-center rounded-pill text-text-2 hover:bg-studio-well hover:text-text md:size-9"
              >
                {isDarkTheme ? <Sun size={15} aria-hidden="true" /> : <Moon size={15} aria-hidden="true" />}
              </button>
            ) : null}

            {!embedded && account ? (
              <>
                <Link
                  href="/opening/agent"
                  data-testid="topbar-agent-link"
                  title={locale === "en" ? "Switch to the standalone assistant & materials page" : "切换到独立的整理与答疑助手页"}
                  className="hidden min-h-8 items-center gap-1 rounded-pill px-2.5 text-cap font-medium text-text-2 transition-colors hover:bg-studio-well hover:text-studio-pine focus-visible:outline-2 focus-visible:outline-focus-ring md:inline-flex"
                >
                  <Sparkles size={13} aria-hidden="true" />
                  <span>{locale === "en" ? "Assistant" : "助手"}</span>
                </Link>
                <button
                  type="button"
                  data-testid="studio-account-menu-btn"
                  aria-label={copy.accountMenu.more}
                  aria-haspopup="dialog"
                  onClick={account.openAccountMenu}
                  className="inline-flex min-h-11 items-center gap-1 rounded-pill px-2 text-cap font-medium text-text-2 hover:bg-studio-well hover:text-text focus-visible:outline-2 focus-visible:outline-focus-ring md:min-h-8"
                >
                  {account.userLabel ? (
                    <span className="hidden max-w-[96px] truncate xl:inline">{account.userLabel}</span>
                  ) : null}
                  <MoreHorizontal size={16} aria-hidden="true" />
                </button>
              </>
            ) : !embedded && entryMode === "try" && authEntry ? (
              <div className="flex shrink-0 items-center gap-1">
                <Link
                  href="/try"
                  className="hidden min-h-8 shrink-0 whitespace-nowrap items-center rounded-pill px-2.5 text-cap font-medium text-text-2 hover:bg-studio-well hover:text-text md:inline-flex"
                >
                  3 题秒测
                </Link>
                <Link
                  href={authEntry}
                  data-testid="try-studio-auth-link"
                  className="inline-flex min-h-11 shrink-0 whitespace-nowrap items-center rounded-pill bg-ink px-3 text-cap font-medium text-on-ink hover:opacity-90 md:min-h-8"
                >
                  <span className="sm:hidden">登录</span>
                  <span className="hidden sm:inline">登录保存</span>
                </Link>
              </div>
            ) : null}
          </div>
        </div>
      </header>

      {/* Persistent 5-item Main Menu on unauthenticated /try?studio=1 */}
      {!embedded && entryMode === "try" && !isClosed ? (
        <nav
          aria-label={effectiveTryLocale === "en" ? "Public study main menu" : "公开学习主导航"}
          data-testid="try-studio-main-menu"
          className="v19-bar-top sticky top-[44px] z-[19] border-t border-line-hair"
        >
          <div className="mx-auto grid max-w-[1260px] grid-cols-5 items-center gap-1 px-2 md:flex md:h-9 md:justify-start md:px-6">
            {publicTryMainMenuItems(effectiveTryLocale).map(item => {
              const active = resolvedTryTab === item.id;
              return (
                <Link
                  key={item.id}
                  href={item.href}
                  data-testid={`try-menu-${item.id}`}
                  aria-current={active ? "page" : undefined}
                  className={`inline-flex min-h-11 items-center justify-center whitespace-nowrap rounded-pill px-2 text-xs transition-colors focus-visible:outline-2 focus-visible:outline-focus-ring md:min-h-7 md:px-2.5 md:text-cap ${
                    active
                      ? "bg-studio-pine-soft font-semibold text-studio-pine"
                      : "font-medium text-text-2 hover:bg-studio-well hover:text-text"
                  }`}
                >
                  <span className="truncate">{item.label}</span>
                </Link>
              );
            })}
          </div>
        </nav>
      ) : null}

      {/* Optional Calm SingleSystemStrip (Offline / 503 Recovery) */}
      {systemStrip}

      {/* 2. Primary In-Place Frameless Stage + Dockable Freeform Companion Rail (auto-unmounted in CLOSED_BOOK or Sprint!) */}
      <div className="flex min-w-0 flex-1 items-start">
        <main
          data-testid="unified-stage-viewport"
          className={`min-w-0 flex-1 ${
            sprintMode
              ? sprintHeader && sprintHeader.tabs.length > 0
                ? "pb-[calc(68px+env(safe-area-inset-bottom))] md:pb-10"
                : "pb-10"
              : "pb-[calc(68px+env(safe-area-inset-bottom))]"
          }`}
        >
          {children}
        </main>
        {!isClosed && !sprintMode ? companionSlot : null}
      </div>

      {/* 3. De-Chatified Spatial Command & Direct Symbolic Dock (Desktop) + Safe-Area Thumb Optical Dock (390px) */}
      {!sprintMode ? (
        <AmbientDirectorBar
          focal={focal}
          zoom={zoom}
          lens={lens}
          shutter={shutter}
          activeSessionToken={activeSessionToken}
          subtitle={directorSubtitle}
          busy={directorBusy}
          companionOpen={companionOpen}
          companionBadgeCount={companionBadgeCount}
          onUserSetZoom={onUserSetZoom}
          onOpenCapture={onOpenCapture}
          onOpenCommandPalette={onOpenCommandPalette}
          onToggleCompanion={onToggleCompanion}
          onQuickCompare={onQuickCompare}
          onOpenScratchWithExpr={onOpenScratchWithExpr}
          onSubmitPrompt={onDirectorSubmit}
        />
      ) : sprintHeader && sprintHeader.tabs.length > 0 ? (
        <nav
          aria-label="移动端考前冲刺视图切换"
          data-testid="mobile-sprint-tab-bar"
          className="v19-bar-bottom fixed inset-x-0 bottom-0 z-30 flex items-center justify-around gap-1 px-2 py-1.5 pb-[calc(6px+env(safe-area-inset-bottom))] md:hidden"
        >
          {sprintHeader.tabs.map(tab => {
            const active = sprintHeader.activeTabId === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                data-testid={`mobile-sprint-tab-${tab.id}`}
                aria-current={active ? "page" : undefined}
                onClick={() => sprintHeader.onSelectTab(tab.id)}
                className={`min-h-11 flex-1 rounded-pill px-2 text-cap font-medium transition-colors ${
                  active
                    ? "bg-studio-pine font-semibold text-studio-on-pine"
                    : "text-text-2 hover:text-text"
                }`}
              >
                {tab.shortLabel}
              </button>
            );
          })}
        </nav>
      ) : null}
    </div>
  );
}
