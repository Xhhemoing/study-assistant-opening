"use client";
import { TransitionLink as Link } from "../v3/motion/view-transition";
import { useCallback, useEffect, useMemo, useRef, useState, type ClipboardEvent, type DragEvent } from "react";
import { TaskQueueRefreshContext } from "./task-status-control";
import { buttonClass, EmptyState, ui } from "../design/ui";
import type { OpeningApi } from "../client/api";
import { createOpeningApi, OpeningApiError } from "../client/api";
import { useDueReviewCount } from "../shell/review-count";
import { TodayProgress } from "./today-progress";
import { LongTermLearningCard } from "./long-term-learning-card";
import { currentTodayCourse, hasNoTodayCourses, type TodayResumeState } from "./today-read";
import { TodayNoCourses, TodayResumeBody } from "./today-resume-view";
import { localDateKey, resolveTodayTimeZone, TodayPlanView } from "./today-view";
import type { StudyTask } from "./study-task";
import { CourseStudyContextTools } from "../courses/course-study-context-tools";
import { TodayLearningContext } from "./today-overview";
import type { ActivitySpecClientInit, LearningResume, TeachingActivity } from "@aistudy/contracts";
import {
  buildStartLearningCreateInput,
  pickCurrentTeachingActivity,
  resolveWritingActivityTarget,
  todayActivityCtaLabel,
} from "../teaching/today-activity";
import {
  isTeachingWorkspaceContentUsable,
  TeachingContinueEntry,
} from "../teaching/teaching-workspace";
import { useOpeningCapabilities } from "../capabilities/capabilities-provider";
import { TeachingLoopTrialEmpty } from "../teaching/teaching-loop-trial-empty";
import { TaskLearningActionContext } from "./task-row-actions";
import { useNextStepMetrics } from "./use-next-step-metrics";
import { PageHeader as V3PageHeader } from "../v3/shell/page-header";
import { openAssistantDrawer } from "../assistant/assistant-entry";
import { extractClipboardFiles, useGlobalIntake } from "../inbox/global-intake-provider";
import { TodayCourseList } from "./today-course-list";
import { Send, Sparkles, Upload, Zap } from "lucide-react";
import { ThinkingLine } from "../v3/motion/feedback";
import { FileDropOverlay } from "../v3/motion/file-drop-overlay";
import { finishedTodayActivity } from "./today-finished";
import { userFacingMessage } from "../../../lib/user-facing-error";

/** 一键学习会话入口：连续复习 → 当前学习单元。 */
export function todaySessionHref(next: { href: string; label: string }): string {
  return `/opening/review?${new URLSearchParams({ tab: "session", next: next.href, nextLabel: next.label.slice(0, 60) })}`;
}

/** 「10月23日 周五」：比 ISO 日期更易读；时区与今日计划一致。 */
export function friendlyTodayLabel(date: Date, timeZone?: string): string {
  try {
    return new Intl.DateTimeFormat("zh-CN", { month: "long", day: "numeric", weekday: "short", timeZone }).format(date).replace(/\s+/g, " ");
  } catch {
    return localDateKey(date, timeZone);
  }
}

const TODAY_QUICK_INTENTS = [
  "梳理这章核心概念",
  "出一道变式题自测",
  "今晚只有 15 分钟怎么学",
] as const;

function hasDragFiles(dataTransfer: DataTransfer | null | undefined): boolean {
  if (!dataTransfer) return false;
  if (dataTransfer.files && dataTransfer.files.length > 0) return true;
  if (dataTransfer.types) return Array.from(dataTransfer.types).includes("Files");
  return false;
}

/** 用户在学习页直发提问、拖入讲义或 Ctrl+V 贴图。 */
export function TodayAskBar() {
  const { intakeFiles } = useGlobalIntake();
  const [draft, setDraft] = useState("");
  const [dragging, setDragging] = useState(false);
  const composing = useRef(false);
  const inputRef = useRef<HTMLInputElement | null>(null);
  // dragDepth：内部文字/图标也会触发 dragleave，计数才不会被单次冒泡误判为“拖出”。
  const dragDepth = useRef(0);

  const onDragEnter = (event: DragEvent<HTMLDivElement>) => {
    if (!hasDragFiles(event.dataTransfer)) return;
    event.preventDefault();
    event.stopPropagation();
    dragDepth.current += 1;
    setDragging(true);
  };

  const onDragOver = (event: DragEvent<HTMLDivElement>) => {
    if (!hasDragFiles(event.dataTransfer)) return;
    event.preventDefault();
    event.stopPropagation();
  };

  const onDragLeave = (event: DragEvent<HTMLDivElement>) => {
    if (!hasDragFiles(event.dataTransfer)) return;
    event.preventDefault();
    event.stopPropagation();
    dragDepth.current = Math.max(0, dragDepth.current - 1);
    if (dragDepth.current === 0) setDragging(false);
  };

  const onDrop = (event: DragEvent<HTMLDivElement>) => {
    if (!hasDragFiles(event.dataTransfer)) return;
    event.preventDefault();
    event.stopPropagation();
    dragDepth.current = 0;
    setDragging(false);
    const dropped = Array.from(event.dataTransfer.files ?? []);
    if (dropped.length) void intakeFiles(dropped);
  };

  const onPaste = (event: ClipboardEvent<HTMLDivElement>) => {
    const pasted = extractClipboardFiles(event.clipboardData);
    if (!pasted.length) return;
    event.preventDefault();
    event.stopPropagation();
    void intakeFiles(pasted);
  };

  return <div
    className="desk-mat space-y-2 group-data-[focus=true]/workspace:hidden"
    data-today-ask="true"
    onDragEnter={onDragEnter}
    onDragOver={onDragOver}
    onDragLeave={onDragLeave}
    onDrop={onDrop}
    onPaste={onPaste}
  >
    <form className={`group/ask desk-sheet flex flex-wrap items-center gap-2.5 p-2 pl-3 transition-[border-color,background-color,box-shadow] duration-200 ease-out-strong focus-within:border-accent/60 focus-within:ring-2 focus-within:ring-accent/20 ${dragging ? "border-accent bg-accent-soft/50 ring-2 ring-accent/20" : ""}`} onSubmit={event => {
      event.preventDefault();
      const text = draft.trim();
      if (!text || composing.current) return;
      openAssistantDrawer("/opening/assistant", text);
      setDraft("");
    }}>
      <span className="flex size-8 shrink-0 items-center justify-center rounded-[11px] bg-ai-2/14 text-ai-2 ring-1 ring-inset ring-ai-2/25 shadow-[inset_0_1px_0_var(--specular-top)] transition-transform duration-300 ease-spring group-focus-within/ask:scale-105 group-focus-within/ask:rotate-6 motion-reduce:transition-none" aria-hidden="true">
        {dragging ? <Upload aria-hidden="true" size={15} /> : <Sparkles aria-hidden="true" size={15} />}
      </span>
      <input ref={inputRef} aria-label="向 AI 提问" placeholder={dragging ? "松开即可上传讲义或截图…" : "直接提问、拖入讲义或 Ctrl+V 贴图…"} value={draft} onChange={event => setDraft(event.target.value)} onCompositionStart={() => { composing.current = true; }} onCompositionEnd={() => { composing.current = false; }} onKeyDown={event => {
        if (event.key === "Enter" && (event.nativeEvent.isComposing || event.keyCode === 229)) event.preventDefault();
      }} className="min-h-10 min-w-0 flex-1 bg-transparent text-ui text-text placeholder:text-text-3 focus-visible:outline-none" />
      <kbd aria-hidden="true" className="kbd-cap hidden sm:inline-flex">⌘J</kbd>
      <button type="submit" className={ui.secondary} disabled={!draft.trim()}><Send aria-hidden="true" size={13} />发送</button>
    </form>
    <div className="flex flex-wrap items-center gap-1.5 px-2 pb-1 pt-0.5" aria-label="快捷提问灵感">
      <span aria-hidden="true" className="mr-0.5 text-[11px] font-medium text-text-3">试试问：</span>
      {TODAY_QUICK_INTENTS.map(prompt => (
        <button key={prompt} type="button" onClick={() => { setDraft(prompt); inputRef.current?.focus(); }}
          className="inline-flex min-h-7 items-center rounded-pill keycap px-2.5 text-xs text-text-2 hover:text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/40">
          {prompt}
        </button>
      ))}
    </div>
    <FileDropOverlay label="松开即可上传讲义、课件或截图" open={dragging} variant="compact" />
  </div>;
}



/** Visible outcome when the Today primary CTA runs with/without an existing activity. */
export type TodayPrimaryCtaPlan =
  | { kind: "create" }
  | { kind: "setup" }
  | {
      kind: "focus-existing";
      activityId: string;
      /** Open workspace immediately when clientInit is already usable. */
      preferWorkspace: boolean;
    };

export function planTodayPrimaryCta(
  existing: TeachingActivity | null,
  clientInit: ActivitySpecClientInit | null | undefined,
  hasLearningContext = true,
): TodayPrimaryCtaPlan {
  if (!existing) return { kind: hasLearningContext ? "create" : "setup" };
  const preferWorkspace = Boolean(
    clientInit && isTeachingWorkspaceContentUsable(existing, clientInit),
  );
  return { kind: "focus-existing", activityId: existing.id, preferWorkspace };
}

export function shouldOpenTodayQueue(focusTaskId?: string): boolean {
  return Boolean(focusTaskId);
}

export function TodayDashboard({
  state,
  api: apiProp,
  focusTaskId,
  planning = false,
  teachingWorkspaceEnabled: teachingWorkspaceEnabledProp,
  teachingLoopEnabled: teachingLoopEnabledProp,
  teachingLoopTrialEnabled: teachingLoopTrialEnabledProp,
  teachingCompileEnabled = true,
  timeZone: workspaceTimeZone,
}: {
  state: TodayResumeState;
  /** Workspace business IANA zone resolved on the server (planning_settings.timeZone). */
  timeZone?: string;
  api?: OpeningApi;
  focusTaskId?: string;
  /** Scheduling lives in Settings; Today mounts only learning and progress. */
  planning?: boolean;
  /** Override for tests; default = server capabilities teachingLoop.ui. */
  teachingWorkspaceEnabled?: boolean;
  /** Override for tests; default = server capabilities teachingLoop.api. */
  teachingLoopEnabled?: boolean;
  /**
   * Override dual trial gate for tests.
   * Default = loop && workspace (V2-16 UI trial; both flags required).
   */
  teachingLoopTrialEnabled?: boolean;
  /** Server-resolved OPENING_TEACHING_COMPILER_ENABLED — hide compile CTA when false. */
  teachingCompileEnabled?: boolean;
}) {
  const api = useMemo(() => apiProp ?? createOpeningApi(), [apiProp]);
  // PR-H: UI visibility comes from GET /api/opening/capabilities (server switches),
  // never from process.env in this client component. The API re-checks anyway.
  const capabilities = useOpeningCapabilities();
  const teachingWorkspaceEnabled =
    teachingWorkspaceEnabledProp ?? capabilities.teachingLoop.ui;
  const teachingLoopEnabled =
    teachingLoopEnabledProp ?? capabilities.teachingLoop.api;
  const teachingLoopTrialEnabled =
    teachingLoopTrialEnabledProp ??
    (teachingLoopEnabledProp !== undefined ||
    teachingWorkspaceEnabledProp !== undefined
      ? teachingLoopEnabled && teachingWorkspaceEnabled
      : capabilities.teachingLoop.api && capabilities.teachingLoop.ui);
  const [task, setTask] = useState<StudyTask | null>(null);
  const [activityEstimate, setActivityEstimate] = useState<{ activityId: string; minutes: number | null } | null>(null);
  const [queueOpen, setQueueOpen] = useState(() => planning || shouldOpenTodayQueue(focusTaskId));
  const [reloadToken, setReloadToken] = useState(0);
  const dueCardCount = useDueReviewCount(planning ? "/opening/settings/planning" : "/opening/today") ?? 0;
  const [activities, setActivities] = useState<TeachingActivity[]>([]);
  const [activityLoad, setActivityLoad] = useState<"loading" | "ready" | "error">("loading");
  const [selectedActivity, setSelectedActivity] = useState<TeachingActivity | null>(null);
  const [ctaBusy, setCtaBusy] = useState(false);
  const [ctaError, setCtaError] = useState<string | null>(null);
  /** Bumped on 「继续学习」 so an already-selected activity still produces a visible focus. */
  const [ctaFocusNonce, setCtaFocusNonce] = useState(0);
  const [ctaPreferWorkspace, setCtaPreferWorkspace] = useState(false);
  const teachingPaneRef = useRef<HTMLDivElement | null>(null);
  const [clientInit, setClientInit] = useState<ActivitySpecClientInit | null>(null);
  const [clientInitLoad, setClientInitLoad] = useState<"idle" | "loading" | "ready" | "error">("idle");
  const [learningResume, setLearningResume] = useState<LearningResume | null>(null);
  const [resumeLoad, setResumeLoad] = useState<"idle" | "loading" | "ready" | "error">("idle");
  const timeZone = useMemo(() => resolveTodayTimeZone(workspaceTimeZone), [workspaceTimeZone]);
  const rereadQueue = useCallback(() => { setReloadToken((value) => value + 1); }, []);
  const currentActivity = selectedActivity ?? pickCurrentTeachingActivity(activities);
  const writingTarget = resolveWritingActivityTarget(currentActivity);
  const estimateActivityId = currentActivity?.id, estimateCourseId = currentActivity?.courseId;
  useEffect(() => {
    if (!estimateActivityId || !estimateCourseId) return;
    let cancelled = false;
    setActivityEstimate(null);
    void api.listTasks().then(({ tasks }) => {
      const bound = tasks.find(row => row.courseId === estimateCourseId && row.teachingTarget?.courseId === estimateCourseId && row.teachingTarget.activityId === estimateActivityId);
      if (!cancelled) setActivityEstimate({ activityId: estimateActivityId, minutes: bound?.estimateMinutes ?? null });
    }).catch(() => { if (!cancelled) setActivityEstimate(null); });
    return () => { cancelled = true; };
  }, [api, estimateActivityId, estimateCourseId, reloadToken]);
  const noCourses = hasNoTodayCourses(state);
  const currentCourse = currentTodayCourse(state, currentActivity);
  const activeSprintCourse =
    (currentCourse && !currentCourse.archivedAt ? currentCourse : null) ??
    (state.courses?.status === "ready"
      ? state.courses.items.find((course) => !course.archivedAt) ?? null
      : null);
  const nextStepMetrics = useNextStepMetrics(currentActivity ? { targetType: "activity", targetId: currentActivity.id }
    : state.kind === "ready" && state.continueItem ? { targetType: "conversation", targetId: state.continueItem.conversationId }
      : currentCourse ? { targetType: "course", targetId: currentCourse.id } : null);
  const courseTitle = currentCourse?.title;
  const ctaLabel = todayActivityCtaLabel(currentActivity ?? pickCurrentTeachingActivity(activities));
  const assistantHref = state.continueItem
    ? `/opening/assistant?conversation=${encodeURIComponent(state.continueItem.conversationId)}`
    : "/opening/assistant";

  useEffect(() => {
    if (focusTaskId) setQueueOpen(true);
  }, [focusTaskId]);
  useEffect(() => {
    const showSuggestions = () => window.location.assign("/opening/suggestions");
    const openSuggestions = () => { if (window.location.hash === "#suggestions") window.location.replace("/opening/suggestions"); };
    openSuggestions(); window.addEventListener("hashchange", openSuggestions);
    window.addEventListener("opening:show-suggestions", showSuggestions);
    return () => { window.removeEventListener("hashchange", openSuggestions); window.removeEventListener("opening:show-suggestions", showSuggestions); };
  }, []);

  useEffect(() => {
    if (state.kind !== "ready" && state.kind !== "empty") return;
    const controller = new AbortController();
    setActivityLoad("loading");
    api.listTeachingActivities()
      .then((rows) => {
        if (controller.signal.aborted) return;
        setActivities(rows);
        setActivityLoad("ready");
        setSelectedActivity((prev) => prev ?? pickCurrentTeachingActivity(rows));
      })
      .catch(() => {
        if (controller.signal.aborted) return;
        setActivities([]);
        setActivityLoad("error");
      });
    return () => controller.abort();
  }, [api, reloadToken, state.kind]);

  // V2-14: prefer LearningResume package for continue; clientInit may be null (fail-soft).
  useEffect(() => {
    if (!teachingLoopTrialEnabled || !currentActivity || writingTarget) {
      setClientInit(null);
      setClientInitLoad("idle");
      setLearningResume(null);
      setResumeLoad("idle");
      return;
    }
    const controller = new AbortController();
    setResumeLoad("loading");
    api
      .getTeachingResume(currentActivity.id)
      .then((resume) => {
        if (controller.signal.aborted) return;
        setLearningResume(resume);
        setResumeLoad("ready");
        if (resume.clientInit) {
          setClientInit(resume.clientInit);
          setClientInitLoad("ready");
        } else if (currentActivity.generateStatus === "ready") {
          // Prefer resume.clientInit; fall back to dedicated client-init when resume null.
          setClientInitLoad("loading");
          return api
            .getTeachingClientInit(currentActivity.id)
            .then((init) => {
              if (controller.signal.aborted) return;
              setClientInit(init);
              setClientInitLoad("ready");
            })
            .catch(() => {
              if (controller.signal.aborted) return;
              setClientInit(null);
              setClientInitLoad("error");
            });
        } else {
          setClientInit(null);
          setClientInitLoad("idle");
        }
      })
      .catch(() => {
        if (controller.signal.aborted) return;
        setLearningResume(null);
        setResumeLoad("error");
        // Fail-soft: keep prior V2-10 path via client-init when generate ready.
        if (currentActivity.generateStatus === "ready") {
          setClientInitLoad("loading");
          return api
            .getTeachingClientInit(currentActivity.id)
            .then((init) => {
              if (controller.signal.aborted) return;
              setClientInit(init);
              setClientInitLoad("ready");
            })
            .catch(() => {
              if (controller.signal.aborted) return;
              setClientInit(null);
              setClientInitLoad("error");
            });
        } else {
          setClientInit(null);
          setClientInitLoad("idle");
        }
      });
    return () => controller.abort();
  }, [api, currentActivity, teachingLoopTrialEnabled, reloadToken]);

  const clearSelection = useCallback(() => setTask(null), []);
  const select = useCallback((next: StudyTask) => {
    setTask(next);
  }, []);
  const taskStartInFlight = useRef(false);

  const runPrimaryCta = useCallback(async () => {
    if (taskStartInFlight.current) return;
    setCtaError(null);
    const existing = selectedActivity ?? pickCurrentTeachingActivity(activities);
    const existingWriting = resolveWritingActivityTarget(existing);
    if (existingWriting) {
      window.location.assign(existingWriting.href);
      return;
    }
    const plan = planTodayPrimaryCta(existing, clientInit, Boolean(state.continueItem));
    if (plan.kind === "setup") {
      window.location.assign("/onboarding");
      return;
    }
    if (plan.kind === "focus-existing") {
      setSelectedActivity(existing);
      setCtaPreferWorkspace(plan.preferWorkspace);
      setCtaFocusNonce((n) => n + 1);
      return;
    }
    taskStartInFlight.current = true;
    setCtaBusy(true);
    try {
      const continueSources = Object.keys(state.continueItem?.sourceVersions ?? {});
      const input = buildStartLearningCreateInput({
        localDate: localDateKey(new Date(), timeZone),
        continueTitle: state.continueItem?.title,
        continueConversationId: state.continueItem?.conversationId,
        continueSourceIds: continueSources,
        courseId: state.continueItem?.courseId,
        // Conversation title is the best available label when starting from continue context.
        courseTitle: state.continueItem?.title,
        sourceIds: continueSources,
      });
      const created = await api.createTeachingActivity(input);
      setActivities((rows) => {
        const without = rows.filter((row) => row.id !== created.id);
        return [created, ...without];
      });
      setSelectedActivity(created);
      setActivityLoad("ready");
      setCtaFocusNonce((n) => n + 1);
    } catch (error) {
      const message =
        error instanceof OpeningApiError ? error.message : "创建教学活动失败";
      setCtaError(message);
    } finally {
      taskStartInFlight.current = false;
      setCtaBusy(false);
    }
  }, [activities, api, clientInit, selectedActivity, state.continueItem, timeZone]);

  const startTaskLearning = useCallback(async (selected: StudyTask) => {
    if (taskStartInFlight.current || !teachingLoopTrialEnabled) return;
    taskStartInFlight.current = true; setCtaBusy(true); setCtaError(null);
    try {
      const created = await api.createTeachingActivity(buildStartLearningCreateInput({
        localDate: localDateKey(new Date(), timeZone), taskId: selected.id,
        courseId: selected.courseId, courseTitle: selected.title,
      }));
      setTask(selected);
      setActivities((rows) => [created, ...rows.filter((row) => row.id !== created.id)]);
      setSelectedActivity(created); setActivityLoad("ready");
      setCtaPreferWorkspace(true); setCtaFocusNonce((n) => n + 1); setQueueOpen(false);
      if (planning && created.courseId) window.location.assign(`/opening/courses/${encodeURIComponent(created.courseId)}/study?activity=${encodeURIComponent(created.id)}`);
    } catch (reason) { setCtaError(userFacingMessage(reason, "任务主讲创建未确认，请用同一任务重新读取。")); }
    finally { taskStartInFlight.current = false; setCtaBusy(false); }
  }, [api, planning, teachingLoopTrialEnabled, timeZone]);


  useEffect(() => {
    if (ctaFocusNonce === 0) return;
    const reducedMotion = document.documentElement.dataset.motion === "reduce" || window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    teachingPaneRef.current?.scrollIntoView({ behavior: reducedMotion ? "auto" : "smooth", block: "start" });
  }, [ctaFocusNonce]);

  if (state.kind === "loggedOut" || state.kind === "error") {
    return <TodayResumeBody state={state} />;
  }
  // 今天已学完一节且没有进行中的小节：卡片说清楚已学完，主按钮改为接着学下一节。
  const finishedToday = !currentActivity && currentCourse && !state.continueItem ? finishedTodayActivity(activities, currentCourse.id, timeZone) : null;
  const courseStudyHref = currentCourse ? `/opening/courses/${encodeURIComponent(currentCourse.id)}/study${finishedToday ? `?after=${encodeURIComponent(finishedToday.id)}` : ""}` : "";
  // F1 一键学习会话：有到期卡片时，主按钮先进入连续复习，完成后直接接到当前学习单元。
  const sessionStudy = !writingTarget && currentActivity?.courseId
    ? { href: `/opening/courses/${encodeURIComponent(currentActivity.courseId)}/study?activity=${encodeURIComponent(currentActivity.id)}`, label: currentActivity.intentSummary }
    : !writingTarget && !currentActivity && currentCourse ? { href: courseStudyHref, label: currentCourse.title } : null;
  const sessionPrimary = sessionStudy && dueCardCount > 0
    ? <Link className={buttonClass} data-today-primary-cta="true" data-today-session="true" href={todaySessionHref(sessionStudy)}>{finishedToday ? `先复习 ${dueCardCount} 张卡，再学下一节` : `开始学习 · 先复习 ${dueCardCount} 张卡`}</Link>
    : null;
  const heading = <div className="group-data-[focus=true]/workspace:hidden"><V3PageHeader title={planning ? "学习安排" : "今日学习"} fact={<time className="font-mono text-xs tabular-nums" dateTime={localDateKey(new Date(), timeZone)}>{friendlyTodayLabel(new Date(), timeZone)}</time>} /></div>;
  if (noCourses && !planning && !writingTarget) {
    return (
      <div className="min-h-full bg-bg text-text">
        {heading}
        <div className="mx-auto flex w-full max-w-[1120px] flex-col gap-6 px-4 py-6 sm:px-6">
          <TodayNoCourses />
          <TodayAskBar />
          <TodayCourseList courses={[]} />
          <nav aria-label="今日其他安排" className="flex flex-wrap items-center gap-2"><Link href="/opening/review" className={ui.quiet}>复习</Link></nav>
        </div>
      </div>
    );
  }

  return (
    <TaskQueueRefreshContext.Provider value={rereadQueue}>
      <TaskLearningActionContext.Provider value={teachingLoopTrialEnabled ? { start: (selected) => { void startTaskLearning(selected); }, busy: ctaBusy } : null}>
      <div className="flex min-h-full flex-col bg-bg text-text">
        {heading}
        {!planning ? (
          <div className="mx-auto grid w-full max-w-[1120px] shrink-0 gap-6 px-4 py-5 sm:px-6 lg:grid-cols-[minmax(0,1.52fr)_minmax(300px,0.95fr)] lg:items-start">
            <div className="flex min-w-0 flex-col gap-6">
              {state.courses?.status === "error" ? <p role="status" className="text-xs text-warn">课程暂时无法读取。<Link className={ui.quiet} href="/opening/today">重新读取</Link></p> : null}
              <div ref={nextStepMetrics.ref} onClickCapture={event => {
                if ((event.target as Element).closest('[data-today-primary-cta="true"]')) nextStepMetrics.clicked();
              }} className={`flex flex-col gap-4 ${ctaFocusNonce > 0 && !currentActivity?.courseId ? "group-data-[focus=true]/workspace:hidden" : ""}`}>
                {currentActivity || state.continueItem || currentCourse ? <TodayLearningContext
                  estimateMinutes={activityEstimate?.activityId === currentActivity?.id ? activityEstimate?.minutes : null}
                  item={state.continueItem}
                  courseTitle={courseTitle}
                  course={currentCourse}
                  timeZone={timeZone}
                  finished={finishedToday}
                  activity={currentActivity ? { title: currentActivity.intentSummary, courseId: currentActivity.courseId, id: currentActivity.id, contentVersion: currentActivity.contentVersion } : null}
                  resume={learningResume}
                  primaryAction={writingTarget ? (
                    <button
                      type="button"
                      className={buttonClass}
                      data-today-primary-cta="true"
                      onClick={() => void runPrimaryCta()}
                      disabled={ctaBusy || activityLoad === "loading"}
                    >
                      {ctaLabel}
                    </button>
                  ) : sessionPrimary ?? (currentActivity?.courseId ? <Link className={buttonClass} href={`/opening/courses/${encodeURIComponent(currentActivity.courseId)}/study?activity=${encodeURIComponent(currentActivity.id)}`} data-today-primary-cta="true">继续：{currentActivity.intentSummary}</Link> : currentActivity ? (
                    <button
                      type="button"
                      className={buttonClass}
                      data-today-primary-cta="true"
                      onClick={() => void runPrimaryCta()}
                      disabled={ctaBusy || activityLoad === "loading"}
                    >
                      {ctaBusy ? "处理中…" : ctaLabel}
                    </button>
                  ) : state.continueItem ? <button type="button" className={buttonClass} data-today-primary-cta="true" disabled={ctaBusy || activityLoad === "loading"} onClick={() => void runPrimaryCta()}>{ctaBusy ? "处理中…" : "开始学习"}</button> : currentCourse ? <Link className={buttonClass} href={courseStudyHref} data-today-primary-cta="true">{finishedToday ? "学下一节" : "开始学习"}</Link> : null)}
                  secondaryAction={
                    <>
                      {activeSprintCourse ? (
                        <Link
                          href={`/opening/sprint?courseId=${encodeURIComponent(activeSprintCourse.id)}&minutes=30`}
                          className={ui.secondary}
                        >
                          <Zap size={14} aria-hidden="true" />
                          30 分钟突击
                        </Link>
                      ) : null}
                      <Link href={assistantHref} className={ui.secondary}>
                        自由对话
                      </Link>
                    </>
                  }
                /> : activityLoad === "loading" ? <div className="desk-mat"><div className="desk-sheet px-5 py-6"><ThinkingLine label="正在读取今日学习…" /></div></div> : activityLoad === "ready" ? <EmptyState title="从课程继续学习" description="选择一门课程，开始阅读或练习。" action={<Link className={buttonClass} href="/opening/courses">选择课程</Link>} /> : null}
                <TodayAskBar />
                {ctaError ? (
                  <p className="text-xs text-danger" role="alert">{ctaError}</p>
                ) : null}
                {activityLoad === "error" ? (
                  <p className="text-xs text-warn" role="status">
                    学习记录暂时无法读取。<button type="button" className={ui.quiet} onClick={rereadQueue}>重新读取</button>
                  </p>
                ) : null}
              </div>
              {state.courses?.status === "ready" ? <TodayCourseList courses={state.courses.items} /> : null}
            </div>

            <aside aria-label="今日学习概览与预算" className="flex min-w-0 flex-col gap-4 group-data-[focus=true]/workspace:hidden lg:sticky lg:top-15">
              <TodayProgress api={api} timeZone={timeZone} reloadToken={reloadToken} />
              <LongTermLearningCard date={localDateKey(new Date(), timeZone)} onChanged={rereadQueue} />
              <nav aria-label="今日其他安排" className="glass flex flex-wrap items-center justify-between gap-2 rounded-ctl px-3 py-1.5">
                <Link href="/opening/settings/planning" className={ui.quiet}>学习安排</Link>
                {(state.pendingReviews?.count ?? 0) > 0 && state.pendingReviews?.href ? (
                  <Link href={state.pendingReviews.href} className={`${ui.quiet} tabular-nums text-accent`}>待审核建议 · {state.pendingReviews.count}</Link>
                ) : null}
              </nav>
            </aside>
          </div>
        ) : (
          <>
            {state.courses?.status === "error" ? <p role="status" className="px-5 pt-3 text-xs text-warn">课程暂时无法读取。<Link className={ui.quiet} href="/opening/today">重新读取</Link></p> : null}
            {ctaError ? <p role="alert" className="px-5 pt-3 text-sm text-danger">{ctaError}</p> : null}
          </>
        )}
        <div className="flex min-h-0 flex-1 flex-col">
          {planning ? <nav aria-label="今日其他安排" className={`flex flex-wrap items-center gap-2 px-5 py-3 ${queueOpen ? "" : "group-data-[focus=true]/workspace:hidden"}`}>
            <button type="button" className={ui.quiet} aria-expanded={queueOpen} aria-controls="today-queue" onClick={() => setQueueOpen(open => !open)}>{queueOpen ? "收起任务列表" : "查看任务列表"}</button>
            <Link href="/opening/today" className={ui.quiet}>返回今天</Link>
            <Link href="/opening/review" className={ui.quiet}>复习</Link>
          </nav> : null}
          {planning ? <div
            id="today-queue"
            hidden={!queueOpen}
            className={`${queueOpen ? "flex" : "hidden"} min-h-0 shrink-0 flex-col border-b border-line bg-surface`}
          >
            <TodayPlanView
              api={api}
              focusTaskId={focusTaskId}
              selectedId={task?.id}
              onSelect={select}
              onClearSelection={clearSelection}
              reloadToken={reloadToken}
              timeZone={timeZone}
            />
          </div> : null}
          <div
            ref={teachingPaneRef}
            className={`min-h-0 min-w-0 flex-1 ${currentActivity && ctaFocusNonce > 0 && !currentActivity.courseId ? "bg-surface" : ""}`}
            data-today-teaching-pane="true"
            data-today-cta-focus={ctaFocusNonce > 0 ? String(ctaFocusNonce) : undefined}
          >
            {currentActivity && ctaFocusNonce > 0 ? (
              currentActivity.courseId ? null : teachingLoopTrialEnabled ? (
                <TeachingContinueEntry
                  key={`${currentActivity.id}:${ctaFocusNonce}`}
                  activity={currentActivity}
                  contextualTools={context => <CourseStudyContextTools context={context} />}
                  resume={learningResume}
                  assistantHref={assistantHref}
                  timeZone={timeZone}
                  api={api}
                  initialClientInit={clientInit}
                  teachingCompileEnabled={teachingCompileEnabled}
                  startInWorkspace={ctaPreferWorkspace && ctaFocusNonce > 0}
                  onActivityUpdated={(next) => {
                    setSelectedActivity(next);
                    setActivities((rows) =>
                      rows.map((row) => (row.id === next.id ? next : row)),
                    );
                  }}
                />
              ) : (
                <TeachingLoopTrialEmpty
                  assistantHref={assistantHref}
                  loopEnabled={teachingLoopEnabled}
                  workspaceEnabled={teachingWorkspaceEnabled}
                />
              )
            ) : null}
            {teachingLoopTrialEnabled &&
            currentActivity &&
            resumeLoad === "error" &&
            clientInitLoad === "error" ? (
              <p className="px-5 pb-4 text-xs text-warn" role="status">
                学习内容暂时无法读取。<button type="button" className={ui.quiet} onClick={rereadQueue}>重新读取</button>
              </p>
            ) : null}
          </div>
        </div>
      </div>
      </TaskLearningActionContext.Provider>
    </TaskQueueRefreshContext.Provider>
  );
}
