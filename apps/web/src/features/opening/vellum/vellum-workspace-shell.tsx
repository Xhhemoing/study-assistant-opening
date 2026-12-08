"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useReducer,
  useState,
  type ReactNode,
} from "react";
import {
  BookOpenCheck,
  CalendarCheck2,
  FlaskConical,
  FolderOpen,
  Maximize2,
  Minimize2,
  Moon,
  PanelLeft,
  PanelRight,
  Puzzle,
  ShieldAlert,
  Sparkles,
  Sun,
  Timer,
  Users,
  X,
} from "lucide-react";
import {
  computeShellViewportMetrics,
  createInitialShellViewportState,
  isSoftKeyboardLikelyOpen,
  shellViewportReducer,
  VELLUM_DEFAULT_SCROLLBAR_GUTTER_PX,
  type LeftRailTab,
  type WorkspaceMode,
} from "./shell-viewport-reducer";
import {
  useVellumSingleKeyShortcuts,
  type VellumSingleKey,
} from "./vellum-ime-guard";
import {
  getVellumCopy,
  isDevToolsEnabled,
  type DevSearchParamsInput,
  type VellumLocale,
} from "./vellum-copy";

export type VellumTheme = "light" | "dark";

export type VellumCourseOption = {
  id: string;
  title: string;
};

export type VellumMasterySegment = "solid" | "hollow" | "unverified" | "trap";

export type VellumParagraph = {
  id: string;
  text: string;
  /** Number of resolved misconception revisions (>0 renders 1 kintsugi 1.5px amber seam + badge). */
  kintsugiCount?: number;
  /** Human-confirmed sovereign note styling (2px primary ink left border + float card). */
  humanSovereign?: boolean;
};

export type VellumWorkspaceShellProps = {
  children?: ReactNode;
  locale?: VellumLocale;
  initialTheme?: VellumTheme;
  initialMode?: WorkspaceMode;
  initialViewportWidth?: number;
  scrollbarGutterPx?: number;
  initialImmersive?: boolean;
  initialRightCompanionOpen?: boolean;
  initialPortalOpen?: boolean;
  initialSealDrawerOpen?: boolean;
  initialSingleDocumentStage?: boolean;
  courses?: VellumCourseOption[];
  selectedCourseId?: string;
  onSelectCourse?: (courseId: string) => void;
  dueReviewCount?: number;
  sectionTitle?: string;
  readingProgressPct?: number;
  paragraphs?: VellumParagraph[];
  masteryHeatmap?: VellumMasterySegment[];
  pendingProposalCount?: number;
  isMockExamSealed?: boolean;
  searchParams?: DevSearchParamsInput;
  mobileTabBar?: ReactNode;
  renderLeftPanel?: (tab: LeftRailTab) => ReactNode;
  renderCompanion?: () => ReactNode;
  renderPortal?: (close: () => void) => ReactNode;
  renderSealDrawer?: (close: () => void) => ReactNode;
  onModeChange?: (mode: WorkspaceMode) => void;
  onThemeChange?: (theme: VellumTheme) => void;
  onDueReviewClick?: () => void;
  onOpenPendingProposals?: () => void;
  onOpenSandbox?: () => void;
};

const MODE_GLYPHS: Record<WorkspaceMode, string> = {
  assistant: "✦",
  split: "◫",
  library: "◈",
};

const LEFT_RAIL_TABS: readonly {
  id: LeftRailTab;
  icon: typeof Users;
}[] = [
  { id: "collab", icon: Users },
  { id: "files", icon: FolderOpen },
  { id: "extensions", icon: Puzzle },
  { id: "plan", icon: CalendarCheck2 },
] as const;

const DEFAULT_HEATMAP: VellumMasterySegment[] = [
  "solid",
  "solid",
  "hollow",
  "unverified",
  "trap",
  "hollow",
  "unverified",
];

function heatmapSegmentClass(segment: VellumMasterySegment): string {
  switch (segment) {
    case "solid":
      return "bg-(--vellum-celadon)";
    case "hollow":
      return "bg-(--vellum-amber)";
    case "trap":
      return "bg-(--vellum-vermilion)";
    case "unverified":
    default:
      return "bg-(--vellum-hairline-strong)";
  }
}

export function VellumWorkspaceShell({
  children,
  locale = "zh-CN",
  initialTheme = "light",
  initialMode = "assistant",
  initialViewportWidth,
  scrollbarGutterPx = VELLUM_DEFAULT_SCROLLBAR_GUTTER_PX,
  initialImmersive = false,
  initialRightCompanionOpen = false,
  initialPortalOpen = false,
  initialSealDrawerOpen = false,
  initialSingleDocumentStage,
  courses = [{ id: "default", title: "数学与机器学习精读" }],
  selectedCourseId,
  onSelectCourse,
  dueReviewCount = 0,
  sectionTitle = "§ 1 · 核心机制精读",
  readingProgressPct = 36,
  paragraphs,
  masteryHeatmap = DEFAULT_HEATMAP,
  pendingProposalCount = 0,
  isMockExamSealed = false,
  searchParams,
  mobileTabBar,
  renderLeftPanel,
  renderCompanion,
  renderPortal,
  renderSealDrawer,
  onModeChange,
  onThemeChange,
  onDueReviewClick,
  onOpenPendingProposals,
  onOpenSandbox,
}: VellumWorkspaceShellProps) {
  const copy = getVellumCopy(locale);
  const devToolsEnabled = useMemo(
    () => isDevToolsEnabled(searchParams),
    [searchParams],
  );

  const [theme, setTheme] = useState<VellumTheme>(initialTheme);
  const [internalCourseId, setInternalCourseId] = useState<string>(
    selectedCourseId ?? courses[0]?.id ?? "default",
  );
  const activeCourseId = selectedCourseId ?? internalCourseId;

  const [state, dispatch] = useReducer(
    shellViewportReducer,
    undefined,
    () =>
      createInitialShellViewportState({
        mode: initialMode,
        viewportWidth:
          initialViewportWidth ??
          (typeof window !== "undefined" ? window.innerWidth : 1280),
        scrollbarGutterPx,
        immersive: initialImmersive,
        rightCompanionOpen: initialRightCompanionOpen,
        portalOpen: initialPortalOpen,
        sealDrawerOpen: initialSealDrawerOpen,
        inSingleDocumentStage:
          initialSingleDocumentStage ??
          (initialMode === "split" || initialImmersive),
      }),
  );

  const metrics = useMemo(() => computeShellViewportMetrics(state), [state]);
  const companionLocked = isMockExamSealed || state.sealDrawerOpen;
  const paragraphCount = paragraphs?.length ?? 0;
  const clampedProgress = Math.min(100, Math.max(0, Math.round(readingProgressPct)));

  // Sync window resize and visualViewport soft-keyboard shrink (390px mobile zero-occlusion).
  useEffect(() => {
    if (typeof window === "undefined") return;

    const handleResize = () => {
      if (initialViewportWidth === undefined) {
        dispatch({ type: "SET_VIEWPORT", viewportWidth: window.innerWidth });
      }
      const vv = window.visualViewport;
      if (vv) {
        dispatch({
          type: "SET_SOFT_KEYBOARD",
          open: isSoftKeyboardLikelyOpen(window.innerHeight, vv.height),
        });
      }
    };

    const vv = window.visualViewport;
    window.addEventListener("resize", handleResize);
    vv?.addEventListener("resize", handleResize);
    vv?.addEventListener("scroll", handleResize);

    return () => {
      window.removeEventListener("resize", handleResize);
      vv?.removeEventListener("resize", handleResize);
      vv?.removeEventListener("scroll", handleResize);
    };
  }, [initialViewportWidth]);

  const handleModeChange = useCallback(
    (nextMode: WorkspaceMode) => {
      dispatch({ type: "SET_MODE", mode: nextMode });
      onModeChange?.(nextMode);
    },
    [onModeChange],
  );

  const handleThemeToggle = useCallback(() => {
    setTheme((prev) => {
      const next: VellumTheme = prev === "light" ? "dark" : "light";
      onThemeChange?.(next);
      return next;
    });
  }, [onThemeChange]);

  const handleShortcut = useCallback(
    (key: VellumSingleKey) => {
      switch (key) {
        case "F":
          dispatch({ type: "TOGGLE_IMMERSIVE" });
          break;
        case "L":
          dispatch({ type: "TOGGLE_SPOTLIGHT" });
          break;
        case "J":
          dispatch({
            type: "STEP_PARAGRAPH",
            delta: 1,
            totalParagraphs: paragraphCount,
          });
          break;
        case "K":
          dispatch({
            type: "STEP_PARAGRAPH",
            delta: -1,
            totalParagraphs: paragraphCount,
          });
          break;
        case "B":
          dispatch({ type: "TOGGLE_LEFT_RAIL" });
          break;
        case "E":
          if (!companionLocked) {
            dispatch({ type: "TOGGLE_RIGHT_COMPANION" });
          }
          break;
        case "R":
          dispatch({ type: "TOGGLE_SEAL_DRAWER" });
          break;
        case "A":
          if (pendingProposalCount > 0) {
            onOpenPendingProposals?.();
          }
          break;
      }
    },
    [companionLocked, onOpenPendingProposals, paragraphCount, pendingProposalCount],
  );

  const handleEscape = useCallback(() => {
    dispatch({ type: "PRESS_ESCAPE" });
  }, []);

  useVellumSingleKeyShortcuts({
    enabled: true,
    onShortcut: handleShortcut,
    onEscape: handleEscape,
  });

  const leftPanelBody = renderLeftPanel ? (
    renderLeftPanel(state.activeLeftTab)
  ) : (
    <div className="space-y-3 p-3 text-ui text-(--vellum-ink-secondary)">
      <p className="font-medium text-(--vellum-ink-primary)">
        {copy.railTabs[state.activeLeftTab]}
      </p>
      <p className="text-meta leading-relaxed">{copy.micro.coldStartNote}</p>
    </div>
  );

  return (
    <div
      data-vellum-shell
      data-skin="vellum"
      data-theme={theme}
      data-mode={state.mode}
      data-immersive={state.immersive}
      data-sealed={companionLocked}
      data-soft-keyboard={state.softKeyboardOpen}
      data-last-escape-layer={state.lastEscapeClosedLayer ?? ""}
      className="vellum-washi-surface relative flex h-dvh w-full flex-col overflow-x-clip bg-(--vellum-paper) text-(--vellum-ink-primary) antialiased selection:bg-(--color-selection)"
    >
      {/* 48px Single Topbar (hidden in Zen Immersive mode) */}
      {metrics.showTopbar ? (
        <header
          data-vellum-topbar
          className="flex h-12 shrink-0 items-center justify-between gap-2 border-b border-(--vellum-hairline) bg-(--vellum-rail) px-3"
        >
          {/* Left: rail toggle + seal emblem + course selector */}
          <div className="flex min-w-0 items-center gap-2">
            <button
              type="button"
              onClick={() => dispatch({ type: "TOGGLE_LEFT_RAIL" })}
              aria-label={
                state.leftRailMode === "expanded" || state.leftDrawerOpen
                  ? copy.topbar.collapseRail
                  : copy.topbar.expandRail
              }
              aria-expanded={
                state.leftRailMode === "expanded" || state.leftDrawerOpen
              }
              aria-controls="vellum-left-rail"
              className="inline-flex size-8 shrink-0 items-center justify-center rounded-md text-(--vellum-ink-secondary) transition-colors hover:bg-(--vellum-float) hover:text-(--vellum-ink-primary) focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-(--vellum-indigo)"
            >
              <PanelLeft size={17} aria-hidden="true" />
            </button>

            <span
              aria-label={copy.topbar.sealEmblemLabel}
              className="inline-flex size-7 shrink-0 items-center justify-center rounded-sm border border-(--vellum-celadon) bg-(--vellum-celadon-soft) font-serif text-meta font-semibold text-(--vellum-celadon)"
            >
              印
            </span>

            <select
              aria-label={copy.topbar.courseSelectorLabel}
              value={activeCourseId}
              onChange={(event) => {
                setInternalCourseId(event.target.value);
                onSelectCourse?.(event.target.value);
              }}
              className="h-8 max-w-44 truncate rounded-md border border-(--vellum-hairline) bg-(--vellum-float) px-2 text-ui text-(--vellum-ink-primary) focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-(--vellum-indigo)"
            >
              {courses.map((course) => (
                <option key={course.id} value={course.id}>
                  {course.title}
                </option>
              ))}
            </select>
          </div>

          {/* Center: 3-mode segmented switcher */}
          <div
            role="tablist"
            aria-label={copy.modes.switcherAriaLabel}
            className="hidden items-center gap-0.5 rounded-full border border-(--vellum-hairline) bg-(--vellum-paper) p-0.5 sm:flex"
          >
            {(["assistant", "split", "library"] as const).map((modeKey) => {
              const selected = state.mode === modeKey;
              return (
                <button
                  key={modeKey}
                  type="button"
                  role="tab"
                  aria-selected={selected}
                  data-mode-tab={modeKey}
                  onClick={() => handleModeChange(modeKey)}
                  className={`inline-flex h-8 items-center gap-1.5 rounded-full px-3 text-ui transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-(--vellum-indigo) ${
                    selected
                      ? "bg-(--vellum-float) font-medium text-(--vellum-ink-primary) shadow-xs"
                      : "text-(--vellum-ink-secondary) hover:text-(--vellum-ink-primary)"
                  }`}
                >
                  <span aria-hidden="true">{MODE_GLYPHS[modeKey]}</span>
                  <span>{copy.modes[modeKey]}</span>
                </button>
              );
            })}
          </div>

          {/* Right: due review pulse pill + immersive F + day/night toggle */}
          <div className="flex shrink-0 items-center gap-1.5">
            {devToolsEnabled ? (
              <span
                data-vellum-dev-badge
                className="hidden rounded-full border border-(--vellum-amber) bg-(--vellum-amber-soft) px-2 py-0.5 text-micro font-medium text-(--vellum-amber) md:inline-flex"
              >
                {copy.topbar.devModeBadge}
              </span>
            ) : null}

            <button
              type="button"
              data-due-review-pill
              onClick={onDueReviewClick}
              className="inline-flex h-8 items-center gap-1.5 rounded-full border border-(--vellum-hairline) bg-(--vellum-float) px-2.5 text-meta text-(--vellum-ink-primary) transition-colors hover:border-(--vellum-hairline-strong) focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-(--vellum-indigo)"
            >
              <span
                aria-hidden="true"
                className={`size-2 rounded-full ${
                  dueReviewCount > 0
                    ? "bg-(--vellum-vermilion) motion-safe:animate-pulse"
                    : "bg-(--vellum-celadon)"
                }`}
              />
              <span className="tabular-nums">
                {dueReviewCount > 0
                  ? `${copy.topbar.dueReviewPrefix} ${dueReviewCount}`
                  : copy.topbar.dueReviewZero}
              </span>
            </button>

            <button
              type="button"
              data-immersive-toggle
              aria-pressed={state.immersive}
              onClick={() => dispatch({ type: "TOGGLE_IMMERSIVE" })}
              className="inline-flex h-8 items-center gap-1.5 rounded-full border border-(--vellum-hairline) bg-(--vellum-float) px-2.5 text-meta font-medium text-(--vellum-ink-primary) transition-colors hover:border-(--vellum-celadon) hover:text-(--vellum-celadon) focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-(--vellum-indigo)"
            >
              <Maximize2 size={14} aria-hidden="true" />
              <span className="hidden sm:inline">{copy.topbar.immersiveButton}</span>
              <kbd className="rounded-xs border border-(--vellum-hairline) bg-(--vellum-code) px-1 font-mono text-micro text-(--vellum-ink-secondary)">
                F
              </kbd>
            </button>

            <button
              type="button"
              data-right-companion-toggle
              disabled={companionLocked}
              aria-pressed={state.rightCompanionOpen}
              aria-label={
                state.rightCompanionOpen
                  ? copy.companion.closeButton
                  : copy.companion.openButton
              }
              onClick={() => dispatch({ type: "TOGGLE_RIGHT_COMPANION" })}
              className="hidden size-8 items-center justify-center rounded-md text-(--vellum-ink-secondary) transition-colors hover:bg-(--vellum-float) hover:text-(--vellum-ink-primary) focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-(--vellum-indigo) disabled:cursor-not-allowed disabled:opacity-40 sm:inline-flex"
            >
              <PanelRight size={16} aria-hidden="true" />
            </button>

            <button
              type="button"
              data-theme-toggle
              aria-label={
                theme === "light"
                  ? copy.topbar.switchToNight
                  : copy.topbar.switchToDay
              }
              onClick={handleThemeToggle}
              className="inline-flex size-8 items-center justify-center rounded-md text-(--vellum-ink-secondary) transition-colors hover:bg-(--vellum-float) hover:text-(--vellum-ink-primary) focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-(--vellum-indigo)"
            >
              {theme === "light" ? (
                <Moon size={16} aria-hidden="true" />
              ) : (
                <Sun size={16} aria-hidden="true" />
              )}
            </button>
          </div>
        </header>
      ) : (
        /* Zen Immersive Top Progress Ribbon (3px celadon) + Minimal Zen Strip */
        <header data-zen-header className="shrink-0 bg-(--vellum-paper)">
          <progress
            data-zen-progress
            aria-label={copy.zen.progressAriaLabel}
            value={clampedProgress}
            max={100}
            className="block h-[3px] w-full appearance-none overflow-hidden bg-(--vellum-hairline) [&::-moz-progress-bar]:bg-(--vellum-celadon) [&::-webkit-progress-bar]:bg-transparent [&::-webkit-progress-value]:bg-(--vellum-celadon)"
          />
          <div
            data-zen-strip
            className="flex h-11 items-center justify-between gap-3 border-b border-(--vellum-hairline) px-4"
          >
            <div className="flex min-w-0 items-center gap-2">
              <span
                aria-label={copy.topbar.sealEmblemLabel}
                className="inline-flex size-6 shrink-0 items-center justify-center rounded-sm border border-(--vellum-celadon) bg-(--vellum-celadon-soft) font-serif text-micro font-semibold text-(--vellum-celadon)"
              >
                印
              </span>
              <span className="truncate font-serif text-ui text-(--vellum-ink-primary)">
                {sectionTitle}
              </span>
            </div>

            <div className="flex shrink-0 items-center gap-1.5">
              {state.pomodoroVisible ? (
                <span
                  data-zen-pomodoro
                  className="inline-flex h-7 items-center gap-1 rounded-full border border-(--vellum-hairline) bg-(--vellum-float) px-2.5 font-mono text-micro tabular-nums text-(--vellum-ink-secondary)"
                >
                  <Timer size={13} aria-hidden="true" />
                  <span>{copy.zen.pomodoroStart}</span>
                </span>
              ) : null}

              <button
                type="button"
                data-zen-pomodoro-toggle
                aria-pressed={state.pomodoroVisible}
                aria-label={copy.zen.pomodoroLabel}
                onClick={() => dispatch({ type: "TOGGLE_POMODORO" })}
                className="inline-flex size-7 items-center justify-center rounded-full text-(--vellum-ink-secondary) transition-colors hover:bg-(--vellum-float) hover:text-(--vellum-ink-primary) focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-(--vellum-indigo)"
              >
                <Timer size={14} aria-hidden="true" />
              </button>

              <button
                type="button"
                data-zen-spotlight-toggle
                aria-pressed={state.spotlightEnabled}
                onClick={() => dispatch({ type: "TOGGLE_SPOTLIGHT" })}
                className={`inline-flex h-7 items-center gap-1 rounded-full border px-2.5 text-meta transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-(--vellum-indigo) ${
                  state.spotlightEnabled
                    ? "border-(--vellum-celadon) bg-(--vellum-celadon-soft) text-(--vellum-celadon)"
                    : "border-(--vellum-hairline) bg-(--vellum-float) text-(--vellum-ink-secondary) hover:text-(--vellum-ink-primary)"
                }`}
              >
                <Sparkles size={13} aria-hidden="true" />
                <span>{copy.zen.spotlightLabel}</span>
                <kbd className="font-mono text-micro">L</kbd>
              </button>

              <button
                type="button"
                data-zen-exit
                onClick={() => dispatch({ type: "PRESS_ESCAPE" })}
                className="inline-flex h-7 items-center gap-1 rounded-full border border-(--vellum-hairline) bg-(--vellum-float) px-2.5 text-meta text-(--vellum-ink-secondary) transition-colors hover:text-(--vellum-ink-primary) focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-(--vellum-indigo)"
              >
                <Minimize2 size={13} aria-hidden="true" />
                <span>{copy.zen.exitLabel}</span>
                <kbd className="font-mono text-micro">Esc</kbd>
              </button>
            </div>
          </div>
        </header>
      )}

      {/* Main Workspace Body */}
      <div className="relative flex min-h-0 flex-1 overflow-x-clip">
        {/* Single Left Rail (desktop only; hidden in immersive mode) */}
        {metrics.showLeftRail ? (
          <aside
            id="vellum-left-rail"
            data-vellum-left-rail
            data-rail-mode={state.leftRailMode}
            aria-label={copy.railTabs.navAriaLabel}
            className={`flex shrink-0 flex-col border-r border-(--vellum-hairline) bg-(--vellum-rail) ${
              state.leftRailMode === "expanded" && state.mode !== "split"
                ? "w-[268px]"
                : "w-12 items-center"
            }`}
          >
            {state.leftRailMode === "expanded" && state.mode !== "split" ? (
              <>
                <div
                  role="tablist"
                  aria-label={copy.railTabs.navAriaLabel}
                  className="grid grid-cols-4 gap-0.5 border-b border-(--vellum-hairline) p-1.5"
                >
                  {LEFT_RAIL_TABS.map(({ id, icon: Icon }) => {
                    const active = state.activeLeftTab === id;
                    return (
                      <button
                        key={id}
                        type="button"
                        role="tab"
                        aria-selected={active}
                        data-rail-tab={id}
                        onClick={() =>
                          dispatch({ type: "SELECT_LEFT_TAB", tab: id })
                        }
                        className={`flex flex-col items-center justify-center gap-0.5 rounded-md py-1.5 text-micro transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-(--vellum-indigo) ${
                          active
                            ? "bg-(--vellum-float) font-medium text-(--vellum-ink-primary)"
                            : "text-(--vellum-ink-secondary) hover:text-(--vellum-ink-primary)"
                        }`}
                      >
                        <Icon size={15} aria-hidden="true" />
                        <span>{copy.railTabs[id]}</span>
                      </button>
                    );
                  })}
                </div>
                <div className="min-h-0 flex-1 overflow-y-auto">
                  {leftPanelBody}
                </div>
              </>
            ) : (
              /* 48px Icon Spine + 4px Mastery Heatmap Minimap at Bottom */
              <div className="flex h-full w-full flex-col items-center justify-between py-2">
                <div className="flex flex-col items-center gap-1">
                  {LEFT_RAIL_TABS.map(({ id, icon: Icon }) => {
                    const active =
                      state.leftDrawerOpen && state.activeLeftTab === id;
                    return (
                      <button
                        key={id}
                        type="button"
                        data-spine-tab={id}
                        aria-label={copy.railTabs[id]}
                        aria-pressed={active}
                        onClick={() =>
                          dispatch({ type: "SELECT_LEFT_TAB", tab: id })
                        }
                        className={`inline-flex size-9 items-center justify-center rounded-md transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-(--vellum-indigo) ${
                          active
                            ? "bg-(--vellum-float) text-(--vellum-celadon)"
                            : "text-(--vellum-ink-secondary) hover:bg-(--vellum-float) hover:text-(--vellum-ink-primary)"
                        }`}
                      >
                        <Icon size={17} aria-hidden="true" />
                      </button>
                    );
                  })}
                </div>

                {/* 4px Mastery Heatmap Minimap */}
                <div
                  data-mastery-minimap
                  role="img"
                  aria-label={copy.railTabs.minimapAriaLabel}
                  className="flex h-24 w-1 flex-col gap-0.5 overflow-hidden rounded-full bg-(--vellum-hairline)"
                >
                  {masteryHeatmap.map((segment, index) => (
                    <span
                      key={`${segment}-${index}`}
                      data-mastery-segment={segment}
                      className={`w-full flex-1 ${heatmapSegmentClass(segment)}`}
                    />
                  ))}
                </div>
              </div>
            )}
          </aside>
        ) : null}

        {/* 268px Left Drawer Overlay (in split/spine mode or mobile sheet) */}
        {metrics.leftDrawerPresentation === "overlay" ||
        metrics.leftDrawerPresentation === "sheet" ? (
          <aside
            data-vellum-left-drawer
            data-presentation={metrics.leftDrawerPresentation}
            aria-label={copy.railTabs[state.activeLeftTab]}
            className={`absolute inset-y-0 z-30 flex flex-col border-r border-(--vellum-hairline) bg-(--vellum-float) shadow-float ${
              metrics.leftDrawerPresentation === "sheet"
                ? "left-0 w-full max-w-[268px]"
                : "left-12 w-[268px]"
            }`}
          >
            <div className="flex h-10 shrink-0 items-center justify-between border-b border-(--vellum-hairline) px-3">
              <span className="text-ui font-medium text-(--vellum-ink-primary)">
                {copy.railTabs[state.activeLeftTab]}
              </span>
              <button
                type="button"
                aria-label={copy.topbar.collapseRail}
                onClick={() => dispatch({ type: "CLOSE_LEFT_DRAWER" })}
                className="inline-flex size-7 items-center justify-center rounded-md text-(--vellum-ink-secondary) hover:bg-(--vellum-rail) hover:text-(--vellum-ink-primary) focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-(--vellum-indigo)"
              >
                <X size={15} aria-hidden="true" />
              </button>
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto">{leftPanelBody}</div>
          </aside>
        ) : null}

        {/* Main Paper / Workspace Stage */}
        <main
          id="vellum-main-stage"
          data-vellum-main-stage
          data-paper-net-width={metrics.mainPaperNetWidthPx}
          data-left-flow-width={metrics.leftFlowWidthPx}
          data-right-companion-placement={metrics.rightCompanionPresentation}
          data-sealed-backdrop={state.sealDrawerOpen}
          className={`relative min-w-0 flex-1 overflow-y-auto overflow-x-clip [scrollbar-gutter:stable] transition-opacity ${
            state.sealDrawerOpen ? "opacity-[0.12]" : "opacity-100"
          }`}
        >
          {/* Sealed recall banner when mock_exam or active seal drawer locks companion/sandbox */}
          {companionLocked ? (
            <div
              data-sealed-notice
              role="status"
              className="mx-auto mt-3 flex max-w-2xl items-center justify-between gap-2 rounded-md border border-(--vellum-vermilion) bg-(--vellum-vermilion-soft) px-3 py-2 text-meta text-(--vellum-vermilion)"
            >
              <span className="flex items-center gap-1.5">
                <ShieldAlert size={15} aria-hidden="true" />
                <span>{copy.micro.sealedCompanionDisabled}</span>
              </span>
              <button
                type="button"
                data-sandbox-button
                disabled
                aria-disabled="true"
                className="inline-flex items-center gap-1 rounded-sm border border-(--vellum-hairline) bg-(--vellum-float) px-2 py-0.5 text-micro text-(--vellum-ink-secondary) opacity-50"
              >
                <FlaskConical size={12} aria-hidden="true" />
                <span>{copy.companion.sandboxButton}</span>
              </button>
            </div>
          ) : null}

          <div className="mx-auto w-full max-w-[740px] px-5 py-6">
            {paragraphs && paragraphs.length > 0 ? (
              <article
                data-vellum-paragraphs
                className="space-y-5 font-serif text-[16.5px] leading-[1.72]"
              >
                {paragraphs.map((paragraph, index) => {
                  const isFocused = index === state.focusedParagraphIndex;
                  const dimInactive = state.immersive || state.spotlightEnabled;
                  const hasKintsugi = (paragraph.kintsugiCount ?? 0) > 0;
                  return (
                    <section
                      key={paragraph.id}
                      data-paragraph-index={index}
                      data-paragraph-focused={isFocused}
                      onClick={() =>
                        dispatch({
                          type: "SET_FOCUSED_PARAGRAPH",
                          index,
                          totalParagraphs: paragraphs.length,
                        })
                      }
                      className={`relative rounded-md px-3 py-2 transition-opacity ${
                        dimInactive
                          ? isFocused
                            ? "opacity-100"
                            : "opacity-35"
                          : "opacity-100"
                      } ${
                        paragraph.humanSovereign ? "vellum-sovereign" : ""
                      } ${hasKintsugi ? "vellum-kintsugi" : ""}`}
                    >
                      <p>{paragraph.text}</p>
                      {hasKintsugi ? (
                        <span
                          data-kintsugi-badge
                          aria-label={`${copy.zen.kintsugiBadgeLabel}: ${paragraph.kintsugiCount}`}
                          className="mt-1 inline-flex items-center gap-1 rounded-full bg-(--vellum-amber-soft) px-2 py-0.5 font-sans text-micro font-medium tabular-nums text-(--vellum-amber)"
                        >
                          <span>{paragraph.kintsugiCount}</span>
                        </span>
                      ) : null}
                    </section>
                  );
                })}
              </article>
            ) : null}
            {children}
          </div>

          {/* Zen Immersive Non-Blocking Footer Strip (Sealed Recall R + Pending Proposals A) */}
          {state.immersive ? (
            <footer
              data-zen-footer
              className="sticky bottom-3 mx-auto flex w-fit items-center gap-2 rounded-full border border-(--vellum-hairline) bg-(--vellum-float) px-3 py-1.5 shadow-card"
            >
              <button
                type="button"
                data-zen-seal-trigger
                onClick={() => dispatch({ type: "OPEN_SEAL_DRAWER" })}
                className="inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-meta font-medium text-(--vellum-ink-primary) hover:text-(--vellum-celadon) focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-(--vellum-indigo)"
              >
                <BookOpenCheck size={14} aria-hidden="true" />
                <span>{copy.zen.sealedRecallButton}</span>
                <kbd className="rounded-xs border border-(--vellum-hairline) bg-(--vellum-code) px-1 font-mono text-micro text-(--vellum-ink-secondary)">
                  R
                </kbd>
              </button>

              {pendingProposalCount > 0 ? (
                <button
                  type="button"
                  data-zen-proposal-capsule
                  onClick={onOpenPendingProposals}
                  className="inline-flex items-center gap-1 rounded-full border border-(--vellum-amber) bg-(--vellum-amber-soft) px-2.5 py-0.5 text-micro font-medium text-(--vellum-amber) focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-(--vellum-indigo)"
                >
                  <span>
                    {copy.zen.pendingProposalsLabel} ({pendingProposalCount})
                  </span>
                  <kbd className="font-mono text-micro">A</kbd>
                </button>
              ) : null}
            </footer>
          ) : null}
        </main>

        {/* 340px Right Companion Drawer */}
        {metrics.rightCompanionPresentation !== "none" ? (
          <aside
            data-vellum-right-companion
            data-presentation={metrics.rightCompanionPresentation}
            aria-label={copy.companion.title}
            className={`flex flex-col border-l border-(--vellum-hairline) bg-(--vellum-float) ${
              metrics.rightCompanionPresentation === "docked"
                ? "w-[340px] shrink-0"
                : metrics.rightCompanionPresentation === "overlay"
                  ? "absolute inset-y-0 right-0 z-30 w-[340px] shadow-float"
                  : "absolute inset-y-0 right-0 z-30 w-full max-w-[340px] shadow-float"
            }`}
          >
            <div className="flex h-10 shrink-0 items-center justify-between border-b border-(--vellum-hairline) px-3">
              <span className="text-ui font-medium text-(--vellum-ink-primary)">
                {copy.companion.title}
              </span>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  data-companion-sandbox-button
                  disabled={companionLocked}
                  onClick={onOpenSandbox}
                  className="inline-flex h-7 items-center gap-1 rounded-md border border-(--vellum-hairline) px-2 text-micro text-(--vellum-ink-secondary) hover:text-(--vellum-ink-primary) focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-(--vellum-indigo) disabled:cursor-not-allowed disabled:opacity-40"
                >
                  <FlaskConical size={13} aria-hidden="true" />
                  <span>{copy.companion.sandboxButton}</span>
                </button>
                <button
                  type="button"
                  aria-label={copy.companion.closeButton}
                  onClick={() => dispatch({ type: "CLOSE_RIGHT_COMPANION" })}
                  className="inline-flex size-7 items-center justify-center rounded-md text-(--vellum-ink-secondary) hover:bg-(--vellum-rail) hover:text-(--vellum-ink-primary) focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-(--vellum-indigo)"
                >
                  <X size={15} aria-hidden="true" />
                </button>
              </div>
            </div>

            <div className="min-h-0 flex-1 overflow-y-auto p-3">
              {companionLocked ? (
                <p className="rounded-md bg-(--vellum-vermilion-soft) p-2.5 text-meta text-(--vellum-vermilion)">
                  {copy.micro.sealedCompanionDisabled}
                </p>
              ) : renderCompanion ? (
                renderCompanion()
              ) : (
                <p className="text-meta text-(--vellum-ink-secondary)">
                  {copy.micro.uploadIcebreaker90s}
                </p>
              )}
            </div>

            <div
              data-gb45438-disclosure
              aria-label={copy.disclosure.gb45438AriaLabel}
              className="border-t border-(--vellum-hairline) bg-(--vellum-rail) px-3 py-2 text-micro text-(--vellum-ink-secondary)"
            >
              <span className="font-medium text-(--vellum-ink-primary)">
                {copy.disclosure.gb45438Badge}
              </span>
              <span className="mx-1.5" aria-hidden="true">
                ·
              </span>
              <span>{copy.disclosure.gb45438Detail}</span>
            </div>
          </aside>
        ) : null}

        {/* Esc Layer 2: SealVerifyDrawer */}
        {state.sealDrawerOpen ? (
          <section
            data-vellum-seal-drawer
            role="dialog"
            aria-label={copy.escape.sealDrawerTitle}
            className="absolute inset-x-4 bottom-4 z-40 mx-auto max-w-xl rounded-xl border border-(--vellum-vermilion) bg-(--vellum-float) p-4 shadow-overlay"
          >
            <div className="mb-2 flex items-center justify-between">
              <h2 className="font-serif text-title font-semibold text-(--vellum-ink-primary)">
                {copy.escape.sealDrawerTitle}
              </h2>
              <button
                type="button"
                aria-label={copy.escape.sealDrawerClose}
                onClick={() => dispatch({ type: "CLOSE_SEAL_DRAWER" })}
                className="inline-flex size-7 items-center justify-center rounded-md text-(--vellum-ink-secondary) hover:bg-(--vellum-rail) hover:text-(--vellum-ink-primary) focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-(--vellum-indigo)"
              >
                <X size={15} aria-hidden="true" />
              </button>
            </div>
            {renderSealDrawer ? (
              renderSealDrawer(() => dispatch({ type: "CLOSE_SEAL_DRAWER" }))
            ) : (
              <p className="text-meta text-(--vellum-ink-secondary)">
                {copy.micro.hollowRingHint}
              </p>
            )}
          </section>
        ) : null}

        {/* Esc Layer 1 (Innermost): InplacePortal Card */}
        {state.portalOpen ? (
          <section
            data-vellum-portal
            role="dialog"
            aria-label={copy.escape.portalClose}
            className="absolute right-6 top-6 z-50 w-full max-w-md rounded-xl border border-(--vellum-indigo) bg-(--vellum-float) p-4 shadow-overlay"
          >
            <div className="mb-2 flex items-center justify-end">
              <button
                type="button"
                aria-label={copy.escape.portalClose}
                onClick={() => dispatch({ type: "CLOSE_PORTAL" })}
                className="inline-flex size-7 items-center justify-center rounded-md text-(--vellum-ink-secondary) hover:bg-(--vellum-rail) hover:text-(--vellum-ink-primary) focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-(--vellum-indigo)"
              >
                <X size={15} aria-hidden="true" />
              </button>
            </div>
            {renderPortal ? (
              renderPortal(() => dispatch({ type: "CLOSE_PORTAL" }))
            ) : (
              <p className="text-meta text-(--vellum-ink-secondary)">
                {copy.micro.uploadIcebreaker90s}
              </p>
            )}
          </section>
        ) : null}
      </div>

      {/* Mobile Global TabBar (only outside single-document stage & when keyboard closed) */}
      {metrics.showGlobalMobileTabBar && mobileTabBar ? (
        <div
          data-vellum-mobile-tabbar
          className="shrink-0 border-t border-(--vellum-hairline) bg-(--vellum-rail) pb-[env(safe-area-inset-bottom)]"
        >
          {mobileTabBar}
        </div>
      ) : null}

      {/* Mobile 390px Sole 48px Thumb Capsule (in single-document/immersive stage; auto-hides on soft keyboard) */}
      {metrics.showMobileThumbCapsule ? (
        <nav
          data-mobile-thumb-capsule
          aria-label={copy.mobile.thumbCapsuleAriaLabel}
          className="mx-auto mb-[calc(8px+env(safe-area-inset-bottom))] mt-1 flex h-12 shrink-0 items-center gap-1 rounded-full border border-(--vellum-hairline-strong) bg-(--vellum-float) px-2 shadow-float"
        >
          <button
            type="button"
            onClick={() => dispatch({ type: "TOGGLE_LEFT_RAIL" })}
            className="inline-flex h-9 items-center gap-1 rounded-full px-3 text-meta text-(--vellum-ink-primary) hover:bg-(--vellum-rail) focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-(--vellum-indigo)"
          >
            <PanelLeft size={15} aria-hidden="true" />
            <span>{copy.mobile.railAction}</span>
          </button>

          <button
            type="button"
            disabled={companionLocked}
            onClick={() => dispatch({ type: "TOGGLE_RIGHT_COMPANION" })}
            className="inline-flex h-9 items-center gap-1 rounded-full px-3 text-meta text-(--vellum-ink-primary) hover:bg-(--vellum-rail) focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-(--vellum-indigo) disabled:opacity-40"
          >
            <PanelRight size={15} aria-hidden="true" />
            <span>{copy.mobile.companionAction}</span>
          </button>

          <button
            type="button"
            onClick={() => dispatch({ type: "TOGGLE_SEAL_DRAWER" })}
            className="inline-flex h-9 items-center gap-1 rounded-full px-3 text-meta text-(--vellum-celadon) hover:bg-(--vellum-celadon-soft) focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-(--vellum-indigo)"
          >
            <BookOpenCheck size={15} aria-hidden="true" />
            <span>{copy.mobile.sealAction}</span>
          </button>

          <button
            type="button"
            onClick={() => dispatch({ type: "TOGGLE_IMMERSIVE" })}
            className="inline-flex h-9 items-center gap-1 rounded-full px-3 text-meta text-(--vellum-ink-primary) hover:bg-(--vellum-rail) focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-(--vellum-indigo)"
          >
            <Maximize2 size={15} aria-hidden="true" />
            <span>{copy.mobile.immersiveAction}</span>
          </button>
        </nav>
      ) : null}
    </div>
  );
}
