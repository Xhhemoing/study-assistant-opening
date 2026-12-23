"use client";
import { TransitionLink as Link } from "../v3/motion/view-transition";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { TaskQueueRefreshContext } from "./task-status-control";
import { buttonClass, EmptyState, ui } from "../design/ui";
import type { OpeningApi } from "../client/api";
import { createOpeningApi, OpeningApiError } from "../client/api";
import { useDueReviewCount } from "../shell/review-count";
import { TodayProgress } from "./today-progress";
import { LongTermLearningCard } from "./long-term-learning-card";
import { TodayDayAdjustment } from "./today-day-adjustment";
import { ActionDigest } from "./action-digest";
import { CoachPlanControl } from "./coach-plan-control";
import { LocalReplanCard } from "./local-replan-card";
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
import { TodayCourseList } from "./today-course-list";
import { TodayPracticeEntry } from "./today-practice-entry";
import { ChevronDown, Sparkles, Upload } from "lucide-react";
import { ThinkingLine } from "../v3/motion/feedback";
import { motion } from "../v3/motion";
import { finishedTodayActivity } from "./today-finished";
import { userFacingMessage } from "../../../lib/user-facing-error";
import { openingUploadAccept, uploadBatchRejection, uploadFileRejection } from "../inbox/upload-preflight";
import { createSuperAgentApi } from "../super-agent/api";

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

/** 用户在学习页起草或直接拖拽/粘贴/上传资料，1 步直达深度分析或继续到助手确认。 */
export function TodayAskBar() {
  const [draft, setDraft] = useState("");
  const [dragActive, setDragActive] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [uploadStatus, setUploadStatus] = useState<string | null>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const composing = useRef(false);
  const uploadInFlight = useRef(false);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const launchFilesAnalysis = useCallback(async (rawFiles: File[]) => {
    if (rawFiles.length === 0 || uploadInFlight.current) return;
    const batchError = uploadBatchRejection(rawFiles);
    if (batchError) {
      setUploadError(batchError);
      setUploadStatus(null);
      return;
    }
    for (const file of rawFiles) {
      const fileError = uploadFileRejection(file, openingUploadAccept);
      if (fileError) {
        setUploadError(fileError);
        setUploadStatus(null);
        return;
      }
    }
    uploadInFlight.current = true;
    setUploading(true);
    setUploadError(null);
    const firstFileName = rawFiles[0]?.name ?? "资料";
    setUploadStatus(
      rawFiles.length === 1
        ? `已识别「${firstFileName}」，正在上传并拆解考点、盲测与闪卡…`
        : `已识别 ${rawFiles.length} 份资料（${firstFileName} 等），正在上传并拆解考点、盲测与闪卡…`,
    );
    try {
      const superAgent = createSuperAgentApi();
      const uploaded = await Promise.all(rawFiles.map(file => superAgent.uploadAttachment(file)));
      setUploadStatus("资料已就绪，正在展开深度分析工作台…");
      const created = await superAgent.dispatchRun({
        text: draft.trim() || "请结合上传的题目或材料进行解析与讲解",
        sourceIds: uploaded.map(source => source.id),
      });
      setDraft("");
      window.location.assign(`/opening/agent?run=${encodeURIComponent(created.run.id)}`);
    } catch (error) {
      setUploadStatus(null);
      setUploadError(userFacingMessage(error, "上传或启动深度分析失败，请重试。"));
    } finally {
      uploadInFlight.current = false;
      setUploading(false);
    }
  }, [draft]);

  return <div className="space-y-2 group-data-[focus=true]/workspace:hidden" data-today-ask="true">
    <form
      className={`flex flex-wrap items-center gap-2 rounded-panel border p-2 pl-3 shadow-card transition-[border-color,background-color,box-shadow] duration-150 ease-out-strong focus-within:border-accent focus-within:ring-2 focus-within:ring-accent/20 ${
        dragActive ? "border-accent bg-accent-soft/40 ring-2 ring-accent/20" : "border-line bg-surface"
      }`}
      aria-busy={uploading}
      onDragOver={event => {
        if (!event.dataTransfer?.types?.includes("Files")) return;
        event.preventDefault();
        if (!dragActive) setDragActive(true);
      }}
      onDragLeave={event => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDragActive(false);
      }}
      onDrop={event => {
        event.preventDefault();
        setDragActive(false);
        const files = Array.from(event.dataTransfer?.files ?? []);
        if (files.length > 0) void launchFilesAnalysis(files);
      }}
      onPaste={event => {
        const files = Array.from(event.clipboardData?.files ?? []);
        if (files.length === 0) return;
        event.preventDefault();
        void launchFilesAnalysis(files);
      }}
      onSubmit={event => {
        event.preventDefault();
        const text = draft.trim();
        if (!text || composing.current || uploading) return;
        openAssistantDrawer("/opening/assistant", text);
        setDraft("");
      }}
    >
      <input
        ref={fileInputRef}
        type="file"
        multiple
        accept={openingUploadAccept}
        className="sr-only"
        disabled={uploading}
        aria-label="选择上传资料"
        onChange={event => {
          const files = Array.from(event.currentTarget.files ?? []);
          event.currentTarget.value = "";
          if (files.length > 0) void launchFilesAnalysis(files);
        }}
      />
      <span className="flex size-8 shrink-0 items-center justify-center rounded-xl bg-accent-soft text-ai-2 shadow-[inset_0_1px_0_rgb(255_255_255/0.35)]" aria-hidden="true">
        <Sparkles aria-hidden="true" size={16} />
      </span>
      <input ref={inputRef} aria-label="向 AI 提问" placeholder={dragActive ? "松开即可上传资料并启动深度分析…" : "说一句想法、拖入资料/粘贴截图，或直接问任何一段…"} value={draft} disabled={uploading} onChange={event => setDraft(event.target.value)} onCompositionStart={() => { composing.current = true; }} onCompositionEnd={() => { composing.current = false; }} onKeyDown={event => {
        if (event.key === "Enter" && (event.nativeEvent.isComposing || event.keyCode === 229)) event.preventDefault();
      }} className="min-h-10 min-w-0 flex-1 bg-transparent text-ui text-text placeholder:text-text-3 focus-visible:outline-none disabled:opacity-60" />
      <kbd aria-hidden="true" className="kbd-cap hidden sm:inline-flex">⌘J</kbd>
      <button type="button" className={`${ui.secondary} border-accent/30 bg-accent-soft text-accent hover:border-accent/60`} disabled={uploading} onClick={() => fileInputRef.current?.click()}>
        <Upload size={14} aria-hidden="true" />上传资料即分析
      </button>
      <button type="submit" className={ui.secondary} disabled={!draft.trim() || uploading}>继续提问</button>
    </form>
    {uploadStatus ? <p role="status" className="px-1 text-xs text-accent">{uploadStatus}</p> : null}
    {uploadError ? <p role="alert" className="px-1 text-xs text-danger">{uploadError}</p> : null}
    <div className="flex flex-wrap items-center justify-between gap-2 px-1">
      <div className="flex flex-wrap items-center gap-1.5" aria-label="快捷提问灵感">
        {TODAY_QUICK_INTENTS.map(prompt => (
          <button key={prompt} type="button" disabled={uploading} onClick={() => { setDraft(prompt); inputRef.current?.focus(); }}
            className={`inline-flex min-h-8 items-center rounded-pill border border-line bg-surface/80 px-3 text-xs text-text-2 transition-colors hover:border-line-strong hover:bg-surface hover:text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/40 disabled:opacity-50 ${motion.press}`}>
            {prompt}
          </button>
        ))}
      </div>
      <Link href="/opening/settings/connections" className={ui.quiet}>外部资料源</Link>
    </div>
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
  const heading = <div className="group-data-[focus=true]/workspace:hidden"><V3PageHeader title={planning ? "学习安排" : "今日学习"} fact={<time dateTime={localDateKey(new Date(), timeZone)}>{friendlyTodayLabel(new Date(), timeZone)}</time>} /></div>;
  if (noCourses && !planning && !writingTarget) {
    return (
      <div className="min-h-full bg-bg text-text">
        {heading}
        <div className="mx-auto flex w-full max-w-[1040px] flex-col gap-6 px-4 py-6 sm:px-6">
          <TodayNoCourses />
          <TodayAskBar />
          <TodayPracticeEntry />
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
          <div className="mx-auto flex w-full max-w-[1040px] shrink-0 flex-col gap-6 px-4 py-6 sm:px-6">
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
                  <Link href={assistantHref} className={ui.quiet}>
                    自由对话
                  </Link>
                }
              /> : activityLoad === "loading" ? <div className="py-5"><ThinkingLine label="正在读取今日学习…" /></div> : activityLoad === "ready" ? <EmptyState title="从课程继续学习" description="选择一门课程，开始阅读或练习。" action={<Link className={buttonClass} href="/opening/courses">选择课程</Link>} /> : null}
              <TodayAskBar />
              <TodayPracticeEntry />
              {ctaError ? (
                <p className="text-xs text-danger" role="alert">{ctaError}</p>
              ) : null}
              {activityLoad === "error" ? (
                <p className="text-xs text-warn" role="status">
                  学习记录暂时无法读取。<button type="button" className={ui.quiet} onClick={rereadQueue}>重新读取</button>
                </p>
              ) : null}
            </div>
            <TodayProgress api={api} timeZone={timeZone} reloadToken={reloadToken} decision={capabilities.adaptivePlanning ? (plan, tasks) => (
              <div className="space-y-3 group-data-[focus=true]/workspace:hidden">
                {plan.replanOffer?.offer ? <LocalReplanCard key={plan.replanOffer.dismissalKey} api={api} date={plan.date}
                  acceptedVersion={plan.acceptedVersion} blocks={plan.blocks} tasks={tasks} reason={plan.replanOffer.reason}
                  dismissalKey={plan.replanOffer.dismissalKey} timeZone={timeZone} onChanged={rereadQueue} />
                  : <ActionDigest api={api} onChanged={rereadQueue} onAdjust={() => window.location.assign("/opening/settings/learning?planning=1#planning")} />}
                <CoachPlanControl key={plan.date} api={api} date={plan.date} draft={plan.dailyDraft ?? null} onChanged={rereadQueue}
                  onPrepare={!plan.acceptedVersion && !plan.dailyDraft && !plan.dailyDraftSkippedReason ? async () => {
                    const prepared = await api.getToday(plan.date, { prepareDraft: true });
                    if (prepared.dailyDraftSkippedReason === "no_settings") throw new Error("请先在学习安排中设置可用时间。");
                    rereadQueue();
                  } : undefined} />
              </div>
            ) : undefined} />
            {state.courses?.status === "ready" ? <TodayCourseList courses={state.courses.items} /> : null}
            <details className="group rounded-card border border-line bg-surface px-4 py-3 shadow-card group-data-[focus=true]/workspace:hidden">
              <summary className="flex cursor-pointer list-none items-center justify-between gap-2 text-sm font-medium text-text focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent [&::-webkit-details-marker]:hidden">
                <span>调整今日负荷与长期排程</span>
                <ChevronDown size={16} aria-hidden="true" className="shrink-0 text-text-3 transition-transform duration-150 group-open:rotate-180" />
              </summary>
              <div className="mt-4 space-y-4">
                <TodayDayAdjustment date={localDateKey(new Date(), timeZone)} timeZone={timeZone} onChanged={rereadQueue} />
                <LongTermLearningCard date={localDateKey(new Date(), timeZone)} onChanged={rereadQueue} />
                <nav aria-label="今日其他安排" className="flex flex-wrap items-center gap-2 border-t border-line/60 pt-2">
                  <Link href="/opening/settings/planning" className={ui.quiet}>学习安排</Link>
                  {(state.pendingReviews?.count ?? 0) > 0 && state.pendingReviews?.href ? (
                    <Link href={state.pendingReviews.href} className={ui.quiet}>待审核建议</Link>
                  ) : null}
                </nav>
              </div>
            </details>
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
