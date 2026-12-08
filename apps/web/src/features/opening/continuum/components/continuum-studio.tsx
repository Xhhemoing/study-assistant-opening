"use client";

import { TransitionLink } from "../../v3/motion/view-transition";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowLeftRight,
  Bookmark,
  BookmarkPlus,
  BookOpen,
  ChevronDown,
  Columns2,
  Compass,
  FolderPlus,
  GitBranch,
  Layers,
  LayoutGrid,
  Moon,
  PanelRight,
  Sparkles,
  Sun,
  Target,
  X,
} from "lucide-react";
import { Group, Panel, Separator } from "react-resizable-panels";
import {
  listSplitCandidatePanes,
  paneIdFromScale,
  type ContinuumPaneId,
} from "../extensions/pane-registry";
import { GlobalSelectionDock } from "./global-selection-dock";
import { useAppearancePreferences } from "../../settings/appearance-preferences";
import { EscapePriority, useEscapeLayer, useShortcut } from "../../v3/input/keyboard-system";
import {
  fetchCourseAssembly,
  fetchOpeningTasks,
  fetchTodayPlan,
  fetchWorkspaceBootstrap,
  patchCourseState,
  type ContinuumTaskSummary,
  type FetchLike,
  type TodayPlanSnapshot,
} from "../client";
import type {
  ContinuumCourseAssembly,
  ContinuumDogEar,
  ContinuumScale,
  ContinuumWorkspaceBootstrap,
  ContinuumWorkspaceStatePatch,
} from "../types";
import {
  ContinuumCompanionPane,
  type PendingCompanionPrompt,
} from "./continuum-companion-pane";
import { ScaleFivePreview } from "./scale-five-preview";
import { ScaleOneDesk } from "./scale-one-desk";
import { ScaleThreeFourStudy, type CompanionAskContext } from "./scale-three-four-study";
import { ScaleTwoMindmap } from "./scale-two-mindmap";

export type ContinuumStudioProps = {
  fetcher?: FetchLike;
};

type ScaleMeta = {
  scale: ContinuumScale;
  label: string;
  shortLabel: string;
};

const SCALES: ScaleMeta[] = [
  { scale: 1, label: "1 全景", shortLabel: "全景" },
  { scale: 2, label: "2 脉络", shortLabel: "脉络" },
  { scale: 3, label: "3 骨架", shortLabel: "骨架" },
  { scale: 4, label: "4 精学", shortLabel: "精学" },
  { scale: 5, label: "5 原书", shortLabel: "原书" },
];

function parseScaleParam(raw: string | null): ContinuumScale {
  const num = Number(raw);
  if (num === 1 || num === 2 || num === 3 || num === 4 || num === 5) return num;
  return 1;
}

function todayDateIso(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

/**
 * Preserves focal reading position across Scale 3 <-> 4 transitions using
 * getBoundingClientRect() before and after DOM update, with zero inline styles.
 */
export function preserveFocalPosition(
  nodeId: string | null,
  scrollHost: HTMLElement | null,
  mutate: () => void,
): void {
  if (!nodeId || !scrollHost || typeof document === "undefined") {
    mutate();
    return;
  }
  const selector = `[data-node-card="${CSS?.escape ? CSS.escape(nodeId) : nodeId}"]`;
  const beforeEl = scrollHost.querySelector<HTMLElement>(selector);
  const beforeTop = beforeEl ? beforeEl.getBoundingClientRect().top : null;
  mutate();
  if (beforeTop === null) return;
  requestAnimationFrame(() => {
    const afterEl = scrollHost.querySelector<HTMLElement>(selector);
    if (!afterEl) return;
    const afterTop = afterEl.getBoundingClientRect().top;
    scrollHost.scrollTop += afterTop - beforeTop;
  });
}

function ScaleIcon({ scale }: { scale: ContinuumScale }) {
  switch (scale) {
    case 1:
      return <Compass className="size-4" aria-hidden="true" />;
    case 2:
      return <GitBranch className="size-4" aria-hidden="true" />;
    case 3:
      return <Layers className="size-4" aria-hidden="true" />;
    case 4:
      return <BookOpen className="size-4" aria-hidden="true" />;
    case 5:
      return <LayoutGrid className="size-4" aria-hidden="true" />;
  }
}

export function ContinuumStudio({ fetcher = fetch }: ContinuumStudioProps) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const appearance = useAppearancePreferences();

  const [scale, setScale] = useState<ContinuumScale>(() =>
    parseScaleParam(searchParams.get("scale")),
  );
  const [courseId, setCourseId] = useState<string | null>(() => searchParams.get("course"));
  const [nodeId, setNodeId] = useState<string | null>(() => searchParams.get("node"));
  const [sourceId, setSourceId] = useState<string | null>(() => searchParams.get("source"));
  const [splitActive, setSplitActive] = useState<boolean>(() => searchParams.get("split") === "1");
  const [secondaryPaneId, setSecondaryPaneId] = useState<ContinuumPaneId>("source");
  const [courseMenuOpen, setCourseMenuOpen] = useState(false);
  const [zoomDir, setZoomDir] = useState<"in" | "out" | "none">("none");

  const [workspace, setWorkspace] = useState<ContinuumWorkspaceBootstrap | null>(null);
  const [todayPlan, setTodayPlan] = useState<TodayPlanSnapshot | null>(null);
  const [tasks, setTasks] = useState<ContinuumTaskSummary[]>([]);
  const [workspaceLoading, setWorkspaceLoading] = useState(true);
  const [workspaceError, setWorkspaceError] = useState<string | null>(null);

  const [courseAssembly, setCourseAssembly] = useState<ContinuumCourseAssembly | null>(null);
  const [courseLoading, setCourseLoading] = useState(false);
  const [courseError, setCourseError] = useState<string | null>(null);
  const [saveStatus, setSaveStatus] = useState<"idle" | "saving" | "saved" | "error">("idle");

  const [companionOpen, setCompanionOpen] = useState(false);
  const [pendingPrompt, setPendingPrompt] = useState<PendingCompanionPrompt | null>(null);
  const [activeDogEarId, setActiveDogEarId] = useState<string | null>(null);
  const [localThemeFallback, setLocalThemeFallback] = useState<"light" | "dark">("light");

  const studioRootRef = useRef<HTMLDivElement | null>(null);
  const primaryScrollRef = useRef<HTMLDivElement | null>(null);
  const promptCounterRef = useRef(0);
  const patchSeqRef = useRef(0);
  const activeCourseIdRef = useRef<string | null>(courseId);
  activeCourseIdRef.current = courseId;

  const matchedCourseAssembly =
    courseAssembly && courseAssembly.course.id === courseId ? courseAssembly : null;

  const resolvedTheme = appearance.hydrated ? appearance.resolvedTheme : localThemeFallback;

  const toggleTheme = useCallback(() => {
    const next: "light" | "dark" = resolvedTheme === "dark" ? "light" : "dark";
    if (appearance.hydrated) {
      appearance.updatePreferences({ theme: next });
    } else {
      setLocalThemeFallback(next);
      if (typeof document !== "undefined") {
        document.documentElement.setAttribute("data-theme", next);
      }
    }
  }, [appearance, resolvedTheme]);

  // Sync URL query params whenever studio navigation state changes.
  const syncUrl = useCallback(
    (next: {
      course: string | null;
      scale: ContinuumScale;
      node: string | null;
      split: boolean;
      source: string | null;
    }) => {
      const params = new URLSearchParams();
      if (next.course) params.set("course", next.course);
      params.set("scale", String(next.scale));
      if (next.node) params.set("node", next.node);
      if (next.split) params.set("split", "1");
      if (next.source) params.set("source", next.source);
      const query = params.toString();
      const target = query ? `${pathname}?${query}` : pathname;
      router.replace(target, { scroll: false });
    },
    [pathname, router],
  );

  // Load workspace bootstrap + today plan + tasks.
  const loadWorkspace = useCallback(async () => {
    setWorkspaceLoading(true);
    setWorkspaceError(null);
    try {
      const [ws, planResult, tasksResult] = await Promise.all([
        fetchWorkspaceBootstrap(fetcher),
        fetchTodayPlan(todayDateIso(), fetcher).catch(() => null),
        fetchOpeningTasks(fetcher).catch(() => [] as ContinuumTaskSummary[]),
      ]);
      setWorkspace(ws);
      setTodayPlan(planResult);
      setTasks(tasksResult);

      setCourseId((current) => {
        if (current) return current;
        return ws.recentResume?.courseId ?? ws.courses[0]?.id ?? null;
      });
    } catch (error) {
      setWorkspaceError(error instanceof Error ? error.message : "加载工作区失败，请稍后重试。");
    } finally {
      setWorkspaceLoading(false);
    }
  }, [fetcher]);

  useEffect(() => {
    void loadWorkspace();
  }, [loadWorkspace]);

  // Load course assembly when active course changes.
  useEffect(() => {
    setActiveDogEarId(null);
    if (!courseId) {
      setCourseAssembly(null);
      return;
    }
    const targetCourseId = courseId;
    const controller = new AbortController();
    setCourseAssembly((prev) => (prev && prev.course.id === targetCourseId ? prev : null));
    setCourseLoading(true);
    setCourseError(null);
    setSaveStatus("idle");
    fetchCourseAssembly(targetCourseId, fetcher, controller.signal)
      .then((assembly) => {
        if (controller.signal.aborted || activeCourseIdRef.current !== targetCourseId) return;
        setCourseAssembly(assembly);
        setNodeId((prev) => {
          if (prev && assembly.knowledge.nodes.some((n) => n.id === prev)) return prev;
          if (
            assembly.state.lastNodeId &&
            assembly.knowledge.nodes.some((n) => n.id === assembly.state.lastNodeId)
          ) {
            return assembly.state.lastNodeId;
          }
          return assembly.knowledge.nodes[0]?.id ?? null;
        });
        setSourceId((prev) => {
          if (prev && assembly.sources.some((s) => s.id === prev)) return prev;
          return assembly.sources[0]?.id ?? null;
        });
      })
      .catch((error) => {
        if (controller.signal.aborted) return;
        setCourseError(error instanceof Error ? error.message : "课程详情加载失败。");
      })
      .finally(() => {
        if (!controller.signal.aborted) setCourseLoading(false);
      });
    return () => controller.abort();
  }, [courseId, fetcher]);

  const navigateStudio = useCallback(
    (patch: {
      course?: string | null;
      scale?: ContinuumScale;
      node?: string | null;
      split?: boolean;
      source?: string | null;
    }) => {
      const nextCourse = patch.course !== undefined ? patch.course : courseId;
      const nextScale = patch.scale !== undefined ? patch.scale : scale;
      const nextNode = patch.node !== undefined ? patch.node : nodeId;
      const nextSplit = patch.split !== undefined ? patch.split : splitActive;
      const nextSource = patch.source !== undefined ? patch.source : sourceId;

      const isThreeFourToggle =
        (scale === 3 && nextScale === 4) || (scale === 4 && nextScale === 3);

      const applyState = () => {
        if (nextScale !== scale) {
          setZoomDir(nextScale > scale ? "in" : "out");
        }
        setCourseId(nextCourse);
        setScale(nextScale);
        setNodeId(nextNode);
        setSplitActive(nextSplit);
        setSourceId(nextSource);
        syncUrl({
          course: nextCourse,
          scale: nextScale,
          node: nextNode,
          split: nextSplit,
          source: nextSource,
        });
      };

      if (isThreeFourToggle) {
        preserveFocalPosition(nextNode ?? nodeId, primaryScrollRef.current, applyState);
      } else {
        applyState();
      }
    },
    [courseId, nodeId, scale, sourceId, splitActive, syncUrl],
  );

  const handlePatchState = useCallback(
    async (patch: ContinuumWorkspaceStatePatch) => {
      const targetCourseId = matchedCourseAssembly?.course.id;
      if (!targetCourseId || targetCourseId !== courseId) return;
      const reqSeq = ++patchSeqRef.current;
      setSaveStatus("saving");
      setCourseAssembly((prev) =>
        prev && prev.course.id === targetCourseId
          ? {
              ...prev,
              state: {
                ...prev.state,
                ...(patch.notesByNode
                  ? { notesByNode: { ...prev.state.notesByNode, ...patch.notesByNode } }
                  : {}),
                ...(patch.highlights ? { highlights: patch.highlights } : {}),
                ...(patch.dogEars ? { dogEars: patch.dogEars } : {}),
                ...(patch.openQuestions ? { openQuestions: patch.openQuestions } : {}),
                ...(patch.readHorizonBySource
                  ? {
                      readHorizonBySource: {
                        ...prev.state.readHorizonBySource,
                        ...patch.readHorizonBySource,
                      },
                    }
                  : {}),
                ...(patch.lastNodeId !== undefined ? { lastNodeId: patch.lastNodeId } : {}),
                ...(patch.lastScale !== undefined ? { lastScale: patch.lastScale } : {}),
              },
            }
          : prev,
      );
      try {
        const persisted = await patchCourseState(targetCourseId, patch, fetcher);
        if (activeCourseIdRef.current !== targetCourseId || reqSeq !== patchSeqRef.current) return;
        setCourseAssembly((prev) =>
          prev && prev.course.id === targetCourseId ? { ...prev, state: persisted } : prev,
        );
        setSaveStatus("saved");
      } catch {
        if (activeCourseIdRef.current !== targetCourseId || reqSeq !== patchSeqRef.current) return;
        setSaveStatus("error");
      }
    },
    [courseId, fetcher, matchedCourseAssembly],
  );

  // Keyboard shortcuts: 1-5 zoom scales, ] toggles Companion.
  useShortcut({
    id: "continuum-scale-1",
    combo: "1",
    scope: "workbench",
    handler: () => navigateStudio({ scale: 1 }),
  });
  useShortcut({
    id: "continuum-scale-2",
    combo: "2",
    scope: "workbench",
    handler: () => navigateStudio({ scale: 2 }),
  });
  useShortcut({
    id: "continuum-scale-3",
    combo: "3",
    scope: "workbench",
    handler: () => navigateStudio({ scale: 3 }),
  });
  useShortcut({
    id: "continuum-scale-4",
    combo: "4",
    scope: "workbench",
    handler: () => navigateStudio({ scale: 4 }),
  });
  useShortcut({
    id: "continuum-scale-5",
    combo: "5",
    scope: "workbench",
    handler: () => navigateStudio({ scale: 5 }),
  });
  useShortcut({
    id: "continuum-toggle-companion",
    combo: "]",
    scope: "workbench",
    handler: () => setCompanionOpen((prev) => !prev),
  });

  useEscapeLayer(EscapePriority.INLINE_POPOVER_OR_MENU, activeDogEarId !== null, () => {
    setActiveDogEarId(null);
    return true;
  });

  const activeNode = useMemo(
    () => matchedCourseAssembly?.knowledge.nodes.find((n) => n.id === nodeId) ?? null,
    [matchedCourseAssembly, nodeId],
  );

  const dogEars = matchedCourseAssembly?.state.dogEars ?? [];
  const activeDogEar = useMemo(
    () => dogEars.find((d) => d.id === activeDogEarId) ?? null,
    [activeDogEarId, dogEars],
  );

  const handleAskCompanion = useCallback((prompt: string, context?: CompanionAskContext) => {
    promptCounterRef.current += 1;
    setCompanionOpen(true);
    setPendingPrompt({
      id: promptCounterRef.current,
      text: prompt,
      activityId: context?.activityId,
      attemptId: context?.attemptId,
      ensureAttempt: context?.ensureAttempt,
    });
  }, []);

  const handlePinCurrentDogEar = useCallback(() => {
    if (!matchedCourseAssembly) return;
    const label = activeNode?.label ?? matchedCourseAssembly.course.title;
    const entry: ContinuumDogEar = {
      id: `de-${Date.now()}`,
      label: label.slice(0, 120),
      scale,
      nodeId: activeNode?.id ?? null,
      sourceId: scale === 5 ? sourceId : null,
      createdAt: new Date().toISOString(),
    };
    const next = [...matchedCourseAssembly.state.dogEars, entry].slice(-40);
    void handlePatchState({ dogEars: next });
  }, [activeNode, handlePatchState, matchedCourseAssembly, scale, sourceId]);

  const handleRemoveDogEar = useCallback(
    (dogEarId: string) => {
      if (!matchedCourseAssembly) return;
      const next = matchedCourseAssembly.state.dogEars.filter((item) => item.id !== dogEarId);
      setActiveDogEarId(null);
      void handlePatchState({ dogEars: next });
    },
    [handlePatchState, matchedCourseAssembly],
  );

  const appendNoteToTargetNode = useCallback(
    (addition: string, targetNodeId: string | null) => {
      if (!matchedCourseAssembly) return;
      const resolvedId = targetNodeId ?? activeNode?.id ?? matchedCourseAssembly.knowledge.nodes[0]?.id;
      if (!resolvedId) return;
      const cur = (matchedCourseAssembly.state.notesByNode[resolvedId] ?? "").trimEnd();
      const next = cur ? `${cur}\n${addition.trim()}` : addition.trim();
      void handlePatchState({ notesByNode: { [resolvedId]: next } });
    },
    [activeNode, handlePatchState, matchedCourseAssembly],
  );

  const handleGlobalHighlight = useCallback(
    (text: string, color: "yellow" | "mint", targetNodeId: string | null) => {
      if (!matchedCourseAssembly) return;
      const resolvedId = targetNodeId ?? activeNode?.id ?? matchedCourseAssembly.knowledge.nodes[0]?.id ?? "general";
      const entry = {
        id: `hl-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
        nodeId: resolvedId,
        text: text.slice(0, 1000),
        color,
        createdAt: new Date().toISOString(),
      };
      void handlePatchState({
        highlights: [...matchedCourseAssembly.state.highlights, entry].slice(-200),
      });
    },
    [activeNode, handlePatchState, matchedCourseAssembly],
  );

  const handleGlobalParkQuestion = useCallback(
    (text: string, quote: string, targetNodeId: string | null) => {
      if (!matchedCourseAssembly) return;
      const resolvedId = targetNodeId ?? activeNode?.id ?? null;
      const entry = {
        id: `oq-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
        nodeId: resolvedId,
        text: text.slice(0, 2000),
        quote: quote.slice(0, 1000),
        resolved: false,
        createdAt: new Date().toISOString(),
      };
      void handlePatchState({
        openQuestions: [...matchedCourseAssembly.state.openQuestions, entry].slice(-100),
      });
    },
    [activeNode, handlePatchState, matchedCourseAssembly],
  );

  const handleGlobalPinDogEar = useCallback(
    (label: string, excerpt: string, targetNodeId: string | null) => {
      if (!matchedCourseAssembly) return;
      const entry: ContinuumDogEar = {
        id: `de-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
        label: label.slice(0, 120),
        scale,
        nodeId: targetNodeId ?? activeNode?.id ?? null,
        sourceId: scale === 5 ? sourceId : null,
        excerpt: excerpt.slice(0, 400),
        createdAt: new Date().toISOString(),
      };
      void handlePatchState({
        dogEars: [...matchedCourseAssembly.state.dogEars, entry].slice(-40),
      });
    },
    [activeNode, handlePatchState, matchedCourseAssembly, scale, sourceId],
  );

  const renderPaneContent = (paneId: ContinuumPaneId) => {
    if (paneId === "agent") {
      return (
        <ContinuumCompanionPane
          open
          variant="workbench"
          onOpenChange={setCompanionOpen}
          courseId={courseId}
          courseTitle={matchedCourseAssembly?.course.title ?? null}
          nodeId={nodeId}
          nodeLabel={activeNode?.label ?? null}
          sourceId={scale === 5 ? sourceId : null}
          pendingPrompt={pendingPrompt}
          onConsumePendingPrompt={() => setPendingPrompt(null)}
          onSaveReplyToNote={(reply) => appendNoteToTargetNode(reply, activeNode?.id ?? null)}
          fetcher={fetcher}
        />
      );
    }

    if (paneId === "desk" || paneId === "insights") {
      return (
        <ScaleOneDesk
          workspace={workspace}
          activeCourse={matchedCourseAssembly}
          initialTab={paneId === "insights" ? "insights" : "today"}
          todayPlan={todayPlan}
          tasks={tasks}
          loading={workspaceLoading}
          error={workspaceError}
          onRetry={() => void loadWorkspace()}
          fetcher={fetcher}
          onSelectCourse={(nextCourseId, nextScale, nextNodeId) =>
            navigateStudio({
              course: nextCourseId,
              scale: nextScale,
              node: nextNodeId ?? null,
            })
          }
        />
      );
    }

    if (courseLoading && !matchedCourseAssembly) {
      return (
        <div className="mx-auto max-w-4xl px-5 py-10 md:px-10">
          <div className="space-y-4">
            <div className="h-7 w-56 animate-pulse rounded-lg bg-vellum-recess" />
            <div className="h-36 animate-pulse rounded-2xl border border-vellum-hairline bg-vellum-recess/60" />
          </div>
        </div>
      );
    }

    if (courseError && !matchedCourseAssembly) {
      return (
        <div className="mx-auto max-w-3xl px-5 py-10 md:px-10">
          <div className="rounded-2xl border border-vellum-hairline bg-vellum-float p-6 text-sm text-vellum-ink-2">
            {courseError}
          </div>
        </div>
      );
    }

    if (paneId === "mindmap") {
      return (
        <ScaleTwoMindmap
          course={matchedCourseAssembly}
          selectedNodeId={nodeId}
          fetcher={fetcher}
          onZoomNode={(nextNode, nextScale) =>
            navigateStudio({ node: nextNode, scale: nextScale })
          }
        />
      );
    }

    if (paneId === "outline" || paneId === "study") {
      return (
        <ScaleThreeFourStudy
          course={matchedCourseAssembly}
          scale={paneId === "study" ? 4 : 3}
          selectedNodeId={nodeId}
          saveStatus={saveStatus}
          fetcher={fetcher}
          onFocusNode={(nextNode, nextScale) =>
            navigateStudio({ node: nextNode, scale: nextScale })
          }
          onOpenSource={(nextSourceId) => {
            if (typeof window !== "undefined" && window.innerWidth >= 1024) {
              setSecondaryPaneId("source");
              navigateStudio({ source: nextSourceId, split: true });
            } else {
              navigateStudio({ source: nextSourceId, scale: 5 });
            }
          }}
          onPatchState={handlePatchState}
          onAskCompanion={handleAskCompanion}
        />
      );
    }

    return (
      <ScaleFivePreview
        course={matchedCourseAssembly}
        selectedSourceId={sourceId}
        onSelectSource={(nextSourceId) => navigateStudio({ source: nextSourceId })}
      />
    );
  };

  const primaryPaneId = paneIdFromScale(scale);
  const splitCandidates = useMemo(() => listSplitCandidatePanes(), []);
  const activeCourseTitle =
    workspace?.courses.find((c) => c.id === courseId)?.title ??
    matchedCourseAssembly?.course.title ??
    "暂无课程";

  const zoomAnimationClass =
    zoomDir === "in"
      ? "animate-vellum-zoom-in"
      : zoomDir === "out"
        ? "animate-vellum-zoom-out"
        : "";

  return (
    <div
      ref={studioRootRef}
      data-continuum-studio="true"
      className="flex h-dvh w-full flex-col overflow-hidden bg-vellum-paper text-vellum-ink-1 antialiased vellum-grain"
    >
      {/* 52px Calm Kyoto Vellum Topbar */}
      <header className="z-20 flex h-[52px] shrink-0 items-center justify-between gap-2 border-b border-vellum-hairline-faint bg-vellum-float px-3 backdrop-blur-md md:px-4">
        {/* Left: Warm Custom Course Popover + Sprint / Classic Links */}
        <div className="relative flex min-w-0 items-center gap-1.5">
          <button
            type="button"
            aria-label="选择课程"
            aria-expanded={courseMenuOpen}
            aria-haspopup="menu"
            onClick={() => setCourseMenuOpen((prev) => !prev)}
            className="inline-flex max-w-48 items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-semibold text-vellum-ink-1 transition hover:bg-vellum-hover md:max-w-64"
          >
            <span className="size-2 shrink-0 rounded-full bg-vellum-pine" aria-hidden="true" />
            <span className="truncate font-serif text-[13.5px]">{activeCourseTitle}</span>
            <ChevronDown className="size-3.5 shrink-0 text-vellum-ink-3" aria-hidden="true" />
          </button>

          {courseMenuOpen ? (
            <>
              <button
                type="button"
                aria-label="关闭课程菜单"
                onClick={() => setCourseMenuOpen(false)}
                className="fixed inset-0 z-30 cursor-default bg-transparent"
              />
              <div
                role="menu"
                aria-label="课程列表"
                className="absolute left-0 top-11 z-40 w-72 rounded-2xl border border-vellum-hairline bg-vellum-float p-2 shadow-xl backdrop-blur-md"
              >
                <div className="px-2.5 py-1 text-[10.5px] font-medium tracking-wider text-vellum-ink-3">
                  切换学习课程
                </div>
                <div className="mt-1 max-h-64 space-y-0.5 overflow-y-auto vellum-scroll">
                  {workspace && workspace.courses.length > 0 ? (
                    workspace.courses.map((c) => {
                      const isCurrent = c.id === courseId;
                      return (
                        <button
                          key={c.id}
                          type="button"
                          role="menuitem"
                          onClick={() => {
                            setCourseMenuOpen(false);
                            navigateStudio({ course: c.id, node: null, source: null });
                          }}
                          className={`flex w-full items-center justify-between gap-2 rounded-xl px-2.5 py-2 text-left text-xs transition ${
                            isCurrent
                              ? "bg-vellum-pine-wash font-medium text-vellum-pine"
                              : "text-vellum-ink-1 hover:bg-vellum-hover"
                          }`}
                        >
                          <span className="truncate font-serif">{c.title}</span>
                          <span className="shrink-0 text-[10.5px] tabular-nums text-vellum-ink-3">
                            {c.nodeCount} 节点
                          </span>
                        </button>
                      );
                    })
                  ) : (
                    <div className="px-2.5 py-3 text-xs text-vellum-ink-3">暂无课程</div>
                  )}
                </div>
                <div className="mt-1.5 flex items-center justify-between border-t border-vellum-hairline-faint pt-1.5 text-xs">
                  <TransitionLink
                    href="/opening/courses/new"
                    onClick={() => setCourseMenuOpen(false)}
                    className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-vellum-pine hover:bg-vellum-pine-wash/60"
                  >
                    <FolderPlus className="size-3.5" aria-hidden="true" />
                    新建课程
                  </TransitionLink>
                  <TransitionLink
                    href="/opening/sprint"
                    onClick={() => setCourseMenuOpen(false)}
                    className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-vellum-ochre hover:bg-vellum-ochre-wash/70"
                  >
                    <Target className="size-3.5" aria-hidden="true" />
                    考前冲刺
                  </TransitionLink>
                </div>
              </div>
            </>
          ) : null}

          <TransitionLink
            href="/opening/today"
            className="hidden rounded-lg px-2 py-1 text-[11.5px] text-vellum-ink-3 transition hover:bg-vellum-hover hover:text-vellum-ink-1 sm:inline-flex"
          >
            经典视图
          </TransitionLink>
        </div>

        {/* Center: 5-Level Optical Zoom Lens Ruler */}
        <nav
          aria-label="五级连续缩放切换"
          className="hidden items-center gap-0.5 rounded-full border border-vellum-hairline bg-vellum-recess/80 p-0.5 md:flex"
        >
          {SCALES.map((item) => {
            const active = scale === item.scale;
            return (
              <button
                key={item.scale}
                type="button"
                aria-pressed={active}
                title={`${item.label} · 快捷键 ${item.scale}`}
                onClick={() => navigateStudio({ scale: item.scale })}
                className={`rounded-full px-3 py-1 text-xs font-medium transition ${
                  active
                    ? "bg-vellum-paper text-vellum-pine shadow-xs"
                    : "text-vellum-ink-2 hover:text-vellum-ink-1"
                }`}
              >
                {item.label}
              </button>
            );
          })}
        </nav>

        {/* Right: Free Dual-Pane Split Toggle, Theme Toggle, Agent Workbench Toggle */}
        <div className="flex items-center gap-1">
          <button
            type="button"
            aria-pressed={splitActive}
            aria-label="切换双栏对照"
            title="自由双栏对照（任意模块可拖拽调宽）"
            onClick={() => {
              const nextSplit = !splitActive;
              if (nextSplit) {
                setSecondaryPaneId(scale === 5 ? "study" : "source");
              }
              navigateStudio({ split: nextSplit });
            }}
            className={`hidden items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-medium transition lg:inline-flex ${
              splitActive
                ? "bg-vellum-pine-wash text-vellum-pine"
                : "text-vellum-ink-2 hover:bg-vellum-hover hover:text-vellum-ink-1"
            }`}
          >
            <Columns2 className="size-3.5" aria-hidden="true" />
            <span>自由分栏</span>
          </button>

          <button
            type="button"
            onClick={toggleTheme}
            aria-label={resolvedTheme === "dark" ? "切换为暖纸浅色" : "切换为松烟深色"}
            title="切换明暗纸面"
            className="inline-flex size-8 items-center justify-center rounded-lg text-vellum-ink-2 transition hover:bg-vellum-hover hover:text-vellum-ink-1"
          >
            {resolvedTheme === "dark" ? (
              <Sun className="size-4" aria-hidden="true" />
            ) : (
              <Moon className="size-4" aria-hidden="true" />
            )}
          </button>

          <button
            type="button"
            aria-pressed={companionOpen}
            aria-label="切换右侧伴学抽屉"
            title="伴学 / 主 Agent · 快捷键 ]"
            onClick={() => setCompanionOpen((prev) => !prev)}
            className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium transition ${
              companionOpen
                ? "bg-vellum-pine text-vellum-paper"
                : "border border-vellum-hairline bg-vellum-paper text-vellum-ink-1 hover:bg-vellum-hover"
            }`}
          >
            <PanelRight className="size-3.5" aria-hidden="true" />
            <span className="hidden sm:inline">伴学</span>
          </button>
        </div>
      </header>

      {/* Main Workspace Stage (Free Resizable Split) + Right-Push Companion + 24px Dog-Ear Rail */}
      <div className="flex min-h-0 flex-1 overflow-hidden">
        <main className="flex min-w-0 flex-1 overflow-hidden">
          {splitActive ? (
            <Group orientation="horizontal" className="min-w-0 flex-1">
              <Panel defaultSize={54} minSize={28} className="flex min-w-0 flex-col overflow-hidden">
                <div
                  ref={primaryScrollRef}
                  data-scale-pane="primary"
                  className={`min-h-0 flex-1 overflow-y-auto vellum-scroll ${zoomAnimationClass}`}
                >
                  {renderPaneContent(primaryPaneId)}
                </div>
              </Panel>
              <Separator
                aria-label="拖动调整左右分栏宽度"
                className="group relative hidden w-1.5 shrink-0 cursor-col-resize items-center justify-center bg-vellum-hairline-faint transition hover:bg-vellum-pine/30 lg:flex"
              >
                <span className="h-10 w-0.5 rounded-full bg-vellum-hairline-strong transition group-hover:bg-vellum-pine" />
              </Separator>
              <Panel defaultSize={46} minSize={24} className="hidden min-w-0 flex-col bg-vellum-paper lg:flex">
                <section aria-label="对照副视窗" className="flex min-h-0 flex-1 flex-col">
                  <div className="flex items-center justify-between gap-2 border-b border-vellum-hairline-faint bg-vellum-recess/50 px-3 py-1.5 text-xs">
                    <div className="flex flex-wrap items-center gap-0.5">
                      {splitCandidates.map((item) => (
                        <button
                          key={item.id}
                          type="button"
                          onClick={() => setSecondaryPaneId(item.id)}
                          title={item.description}
                          className={`rounded-md px-2 py-0.5 text-[11px] transition ${
                            secondaryPaneId === item.id
                              ? "bg-vellum-paper font-medium text-vellum-pine shadow-xs"
                              : "text-vellum-ink-3 hover:text-vellum-ink-1"
                          }`}
                        >
                          {item.shortLabel}
                        </button>
                      ))}
                    </div>
                    <button
                      type="button"
                      title="对调左右视窗"
                      aria-label="对调左右视窗"
                      onClick={() => {
                        const prevSecondary = secondaryPaneId;
                        const prevPrimary = primaryPaneId;
                        const targetScale = splitCandidates.find((p) => p.id === prevSecondary)?.scale;
                        if (targetScale) {
                          setSecondaryPaneId(prevPrimary);
                          navigateStudio({ scale: targetScale });
                        }
                      }}
                      className="rounded-md p-1 text-vellum-ink-3 transition hover:bg-vellum-hover hover:text-vellum-ink-1"
                    >
                      <ArrowLeftRight className="size-3.5" aria-hidden="true" />
                    </button>
                  </div>
                  <div className="min-h-0 flex-1 overflow-y-auto vellum-scroll">
                    {renderPaneContent(secondaryPaneId)}
                  </div>
                </section>
              </Panel>
            </Group>
          ) : (
            <div
              ref={primaryScrollRef}
              data-scale-pane="primary"
              className={`min-w-0 flex-1 overflow-y-auto vellum-scroll ${zoomAnimationClass}`}
            >
              {renderPaneContent(primaryPaneId)}
            </div>
          )}
        </main>

        {!(splitActive && secondaryPaneId === "agent") ? (
          <ContinuumCompanionPane
            open={companionOpen}
            onOpenChange={setCompanionOpen}
            courseId={courseId}
            courseTitle={matchedCourseAssembly?.course.title ?? null}
            nodeId={nodeId}
            nodeLabel={activeNode?.label ?? null}
            sourceId={scale === 5 ? sourceId : null}
            pendingPrompt={pendingPrompt}
            onConsumePendingPrompt={() => setPendingPrompt(null)}
            onSaveReplyToNote={(reply) => appendNoteToTargetNode(reply, activeNode?.id ?? null)}
            fetcher={fetcher}
          />
        ) : null}

        {/* Workspace-Wide Text Selection Floating Bar & Independent Deep-Explain Card */}
        <GlobalSelectionDock
          containerRef={studioRootRef}
          activeNodeId={activeNode?.id ?? null}
          activeNodeLabel={activeNode?.label ?? null}
          onHighlight={handleGlobalHighlight}
          onAskCompanion={(promptText) => handleAskCompanion(promptText)}
          onParkQuestion={handleGlobalParkQuestion}
          onPinDogEar={handleGlobalPinDogEar}
          onAppendNote={appendNoteToTargetNode}
        />

        {/* 24px Right-Edge Dog-Ear Rail */}
        <aside
          aria-label="右缘折耳书签栏"
          className="flex w-6 shrink-0 flex-col items-center gap-2 border-l border-vellum-hairline-faint bg-vellum-recess/70 py-3"
        >
          <button
            type="button"
            disabled={!matchedCourseAssembly}
            onClick={handlePinCurrentDogEar}
            aria-label="将当前页面钉为折耳"
            title="钉为右缘折耳"
            className="flex size-5 items-center justify-center rounded text-vellum-ink-2 transition hover:bg-vellum-hover hover:text-vellum-pine disabled:opacity-40"
          >
            <BookmarkPlus className="size-3.5" aria-hidden="true" />
          </button>

          <div className="flex flex-1 flex-col items-center gap-1.5 overflow-y-auto py-1">
            {dogEars.map((ear) => {
              const selected = ear.id === activeDogEarId;
              return (
                <button
                  key={ear.id}
                  type="button"
                  onClick={() => setActiveDogEarId(selected ? null : ear.id)}
                  aria-label={`打开折耳：${ear.label}`}
                  title={ear.label}
                  className={`flex w-5 flex-col items-center justify-center rounded-l-md border-y border-l py-2 text-[10px] font-medium leading-none transition ${
                    selected
                      ? "border-vellum-pine bg-vellum-pine text-vellum-paper"
                      : "border-vellum-hairline bg-vellum-paper text-vellum-ink-2 hover:border-vellum-pine/50 hover:text-vellum-pine"
                  }`}
                >
                  <Bookmark className="mb-1 size-2.5 shrink-0" aria-hidden="true" />
                  <span className="[writing-mode:vertical-rl] max-h-16 truncate">
                    {ear.label.slice(0, 6)}
                  </span>
                </button>
              );
            })}
          </div>
        </aside>
      </div>

      {/* Dog-Ear Detail Popover (Zero inline style) */}
      {activeDogEar ? (
        <div
          role="dialog"
          aria-label="折耳书签详情"
          className="fixed right-8 top-16 z-40 w-64 rounded-2xl border border-vellum-hairline-strong bg-vellum-float p-3.5 text-xs shadow-lg backdrop-blur-md"
        >
          <div className="flex items-start justify-between gap-2">
            <div className="font-serif font-semibold text-vellum-ink-1">{activeDogEar.label}</div>
            <button
              type="button"
              aria-label="关闭折耳详情"
              onClick={() => setActiveDogEarId(null)}
              className="rounded p-0.5 text-vellum-ink-3 hover:bg-vellum-hover hover:text-vellum-ink-1"
            >
              <X className="size-3.5" aria-hidden="true" />
            </button>
          </div>
          {activeDogEar.excerpt ? (
            <p className="mt-2 line-clamp-3 rounded-lg bg-vellum-recess/60 px-2.5 py-1.5 text-[11px] leading-relaxed text-vellum-ink-2">
              {activeDogEar.excerpt}
            </p>
          ) : null}
          <div className="mt-3 flex items-center justify-between">
            <button
              type="button"
              onClick={() => {
                navigateStudio({
                  scale: activeDogEar.scale,
                  node: activeDogEar.nodeId ?? null,
                  source: activeDogEar.sourceId ?? null,
                });
                setActiveDogEarId(null);
              }}
              className="rounded-lg bg-vellum-pine px-2.5 py-1 font-medium text-vellum-paper transition hover:opacity-90"
            >
              定位到此处
            </button>
            <button
              type="button"
              onClick={() => handleRemoveDogEar(activeDogEar.id)}
              className="rounded-lg px-2 py-1 text-vellum-crimson hover:bg-vellum-crimson-wash"
            >
              移除折耳
            </button>
          </div>
        </div>
      ) : null}

      {/* 56px Mobile One-Hand Bottom Dock */}
      <nav
        aria-label="移动端单手底栏"
        className="z-30 flex h-14 shrink-0 items-center justify-around border-t border-vellum-hairline bg-vellum-float px-1 backdrop-blur-md md:hidden"
      >
        {SCALES.map((item) => {
          const active = scale === item.scale;
          return (
            <button
              key={item.scale}
              type="button"
              aria-pressed={active}
              onClick={() => navigateStudio({ scale: item.scale })}
              className={`flex min-w-12 flex-col items-center justify-center gap-0.5 rounded-xl px-2 py-1 text-[11px] font-medium transition ${
                active ? "bg-vellum-pine-wash text-vellum-pine" : "text-vellum-ink-2"
              }`}
            >
              <ScaleIcon scale={item.scale} />
              <span>{item.shortLabel}</span>
            </button>
          );
        })}
        <button
          type="button"
          aria-pressed={companionOpen}
          onClick={() => setCompanionOpen((prev) => !prev)}
          className={`flex min-w-12 flex-col items-center justify-center gap-0.5 rounded-xl px-2 py-1 text-[11px] font-medium transition ${
            companionOpen ? "bg-vellum-pine text-vellum-paper" : "text-vellum-ink-2"
          }`}
        >
          <Sparkles className="size-4" aria-hidden="true" />
          <span>伴学</span>
        </button>
      </nav>
    </div>
  );
}
