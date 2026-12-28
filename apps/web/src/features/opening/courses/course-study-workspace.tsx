"use client";

import { TransitionLink as Link } from "../v3/motion/view-transition";
import { ArrowLeft, ChevronDown, FolderOpen, NotebookPen, Sparkles } from "lucide-react";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import type { LearningResume, MatrixExerciseInput, MatrixExerciseSpec } from "@aistudy/contracts";
import { createOpeningApi, type OpeningApi } from "../client/api";
import { LearningAttemptForm } from "../learning/attempt-form";
import { MatrixExerciseForm } from "../learning/matrix-exercise-form";
import { retestPrefillFromProjection } from "../learning/retest-attempt";
import { ContentBlock, LoadError, ui } from "../design/ui";
import { StudyEntryState } from "./study-entry-state";
import { TeachingContinueEntry } from "../teaching/teaching-workspace";
import { ActivitySummaryCard } from "../teaching/activity-summary-card";
import { openCourseStudy, type CompletedRetestTask, type CourseStudyEntry } from "./course-study-entry";
import { useCourseBundle } from "./course-detail";
import { CourseStudyMaterials } from "./course-study-materials";
import { conversationObjectHref } from "../assistant/conversation-links";
import { CourseStudyContextTools } from "./course-study-context-tools";
import { builtInLessonsForCourse } from "./built-in-lessons";
import { TopBar, TopBarTools } from "../v3/shell/top-bar";
import { ui as v3ui } from "../v3/ui/controls";
import { SplitControls, SplitView, type SplitPanes } from "../v3/workspace/split-view";
import { AssistantSession } from "../assistant/assistant-session";
import { DepthScalePopover } from "../assistant/depth-scale-control";
import { useLayoutPref } from "../v3/shell/use-layout-pref";
import { StudyContextActive, useActiveStudy } from "../assistant/current-study-context";
import { assistantEntry } from "../assistant/assistant-entry";
import { ConversationCompanionTabs } from "../teaching/conversation-companion-tabs";
import { StudyNotePanel } from "../teaching/study-context-tools";
import { MaterialLibrary } from "../library/material-library";
import { userFacingMessage } from "../../../lib/user-facing-error";
import { CourseRouteNextControl } from "./course-route-next-control";
import { createCourseRouteClient } from "./course-route-client";

/** Static lessons use their own server-admitted resume route, never the compiled teaching UI. */
export function navigateCourseStaticLesson(entry: CourseStudyEntry, navigate: (href: string) => void, originalConversationId?: string | null): boolean {
  if (entry.kind !== "static-lesson") return false;
  navigate(conversationObjectHref(entry.href, originalConversationId));
  return true;
}

export function CourseRetestReview({ courseId, task, originalConversationId }: { courseId: string; task: CompletedRetestTask; originalConversationId?: string | null }) {
  return <section className="space-y-3 px-5 py-6" aria-labelledby="course-retest-review-heading">
    <h2 className="text-sm font-semibold" id="course-retest-review-heading">补测已完成 · 只读回顾</h2>
    <p className="break-words text-sm font-medium text-text">{task.title}</p>
    <p className="text-xs text-text-3">补测主题：{task.retest.skillLabel}</p>
    <p className="whitespace-pre-wrap break-words text-sm leading-7 text-text-2">{task.retest.prompt}</p>

    <Link className={ui.primary} href={conversationObjectHref(`/opening/courses/${encodeURIComponent(courseId)}#course-learning-records`, originalConversationId)}>查看学习记录</Link>
  </section>;
}

function CourseConversation({ courseId, originalConversationId, request }: {
  courseId: string; originalConversationId?: string | null; request: number;
}) {
  const pathname = usePathname() ?? "";
  const active = useActiveStudy(pathname);
  // Compiled lessons host their own tutor. A suspended course pane keeps its original session.
  const study = active?.context.activityId ? null : active;
  const entry = assistantEntry(study?.entryHref ?? `/opening/agent?courseId=${encodeURIComponent(courseId)}`, pathname);
  const error = study?.error || entry.error || (study?.context.courseId !== undefined && study.context.courseId !== courseId
    ? "当前题目的课程已变化，请重新打开本题。" : undefined);
  return <div className="flex h-full min-h-0 flex-col">
    <ConversationCompanionTabs conversationId={originalConversationId} tutorLabel={study?.learningAttempt ? "本题辅导" : "本课对话"} tutorRequestKey={request}>
      {error ? <p className="p-4 text-sm leading-7 text-text-2" role="status">{error}</p>
        : <AssistantSession key={entry.key} entry={{ ...entry, learningAttempt: study?.learningAttempt ?? undefined }} />}
    </ConversationCompanionTabs>
  </div>;
}

export function CourseStudyWorkspace({ courseId, activityId, after, taskId, retestId, teachingEnabled, teachingCompileEnabled, sourceIds, sourceLoadError = false, timeZone, api: suppliedApi, initialMode, initialMatrixKey, initialMatrixVariant, initialMatrixExercise, boundPracticeSourceAvailable = false, practiceEntryError, initialFocus, historicalAnchor, historicalAnchorError, originalConversationId }: {
  historicalAnchor?: { blockId: string; contentVersion: number }; historicalAnchorError?: string; originalConversationId?: string | null;
  courseId: string; activityId?: string; after?: string; taskId?: string; retestId?: string; teachingEnabled: boolean; teachingCompileEnabled: boolean;
  sourceIds: string[]; sourceLoadError?: boolean; timeZone: string; api?: OpeningApi;
  initialFocus?: { skillLabel: string; requirementKey: string | null };
  initialMode?: "practice" | "matrix"; initialMatrixKey?: MatrixExerciseSpec["exerciseKey"]; initialMatrixVariant?: number;
  initialMatrixExercise?: MatrixExerciseInput; boundPracticeSourceAvailable?: boolean; practiceEntryError?: string;
}) {
  const { course, loading, error, reload } = useCourseBundle(courseId, { includeAssets: false });
  const router = useRouter();
  const api = useMemo(() => suppliedApi ?? createOpeningApi(), [suppliedApi]);
  const routeApi = useMemo(() => createCourseRouteClient(), []);
  const [allowCurrentAnchor, setAllowCurrentAnchor] = useState(false);
  const [entry, setEntry] = useState<CourseStudyEntry | null>(null);
  const [resume, setResume] = useState<LearningResume | null>(null);
  const [entryError, setEntryError] = useState("");
  const [resumeError, setResumeError] = useState("");
  const [busy, setBusy] = useState(true);
  const [revision, setRevision] = useState(0);
  const [continuationTail, setContinuationTail] = useState<string>();
  const [workspaceReady, setWorkspaceReady] = useState(false);
  const [previousToolsAvailable, setPreviousToolsAvailable] = useState(false);
  const [restoringPreviousTools, setRestoringPreviousTools] = useState(false);
  useEffect(() => setRestoringPreviousTools(false), [activityId, workspaceReady]);
  const [practice, setPractice] = useState(!teachingEnabled || Boolean(initialMode));
  const [practiceVisited, setPracticeVisited] = useState(!teachingEnabled || Boolean(initialMode));
  const openPractice = () => { setPracticeVisited(true); setPractice(true); };
  const courseHref = conversationObjectHref(`/opening/courses/${encodeURIComponent(courseId)}`, originalConversationId);
  const archived = Boolean(course?.archivedAt);
  const spanLesson = builtInLessonsForCourse(courseId, course).find(lesson => lesson.id === "span");
  useEffect(() => {
    setAllowCurrentAnchor(false);
    setContinuationTail(undefined);
  }, [courseId, activityId, historicalAnchor?.blockId]);
  useEffect(() => {
    if (loading || !course || course.id !== courseId) { setBusy(false); return; }
    if (practiceEntryError) { setBusy(false); setEntryError(practiceEntryError); return; }
    if (initialMode) { setPracticeVisited(true); setPractice(true); setEntry({ kind: "practice" }); setBusy(false); return; }
    let active = true;
    setBusy(true); setEntryError(""); setResumeError(""); setEntry(null); setResume(null);
    void openCourseStudy(api, { courseId, courseTitle: course.title, activityId, after, taskId, retestId, archived, teachingEnabled,
      compilerEnabled: teachingCompileEnabled && !sourceLoadError, sourceIds, confirmContinuation: continuationTail }, routeApi).then(async next => {
      if (!active) return;
      setEntry(next);
      if (navigateCourseStaticLesson(next, href => router.replace(href), originalConversationId)) return;
      if (next.kind === "exam-sprint") { router.replace(conversationObjectHref(next.href, originalConversationId)); return; }
      if (next.kind === "activity") {
        setPractice(false);
        try {
          const restored = await api.getTeachingResume(next.activity.id);
          if (restored.activityId !== next.activity.id) throw new Error("学习断点不匹配，请重新读取。");
          if (active) { setResume(restored); setEntry({ kind: "activity", activity: { ...next.activity, status: restored.status, generateStatus: restored.generateStatus, contentVersion: restored.contentVersion, pathVersion: restored.pathVersion } }); }
        } catch (reason) { if (active) setResumeError(userFacingMessage(reason, "学习位置暂时无法读取，请重试。")); }
      } else if (next.kind === "practice") { setPracticeVisited(true); setPractice(true); }
    }).catch(reason => { if (active) setEntryError(userFacingMessage(reason, "学习活动暂时无法读取，请重试。")); })
      .finally(() => { if (active) setBusy(false); });
    return () => { active = false; };
  }, [activityId, after, api, routeApi, archived, course, courseId, loading, revision, sourceIds, sourceLoadError, taskId, retestId, teachingCompileEnabled, teachingEnabled, initialMode, practiceEntryError, router, originalConversationId, continuationTail]);

  const [, setLayout] = useLayoutPref();
  const [tutorRequest, setTutorRequest] = useState(0);
  function openTutor() {
    setLayout({ split: ["assistant"] });
    setTutorRequest(value => value + 1);
  }
  const courseTitle = course?.title ?? "本课";
  const panes = useMemo<SplitPanes>(() => ({
    assistant: {
      label: "对话",
      icon: <Sparkles size={14} />,
      render: () => <CourseConversation courseId={courseId} originalConversationId={originalConversationId} request={tutorRequest} />,
    },
    notes: { label: "笔记", icon: <NotebookPen size={14} />, render: () => <div className="px-4 pb-4"><StudyNotePanel key={courseId} context={{ courseId, label: courseTitle }} /></div> },
    sources: { label: "资料", icon: <FolderOpen size={14} />, render: () => <div className="px-4 pb-4"><MaterialLibrary api={api} courseId={courseId} /></div> },
  }), [api, courseId, courseTitle, tutorRequest, originalConversationId]);
  if (loading) return <StudyEntryState state="loading" title="正在读取课程…" />;
  if (error || !course) return <div className="p-5"><Link className={ui.quiet} href={courseHref}>返回课程</Link><LoadError message={error || "找不到这门课程。"} onRetry={reload} /></div>;
  const retest = entry?.kind === "practice" ? entry.task?.retest : null;
  const retestPrefill = retest ? retestPrefillFromProjection(retest) : null;
  const activity = entry?.kind === "activity" ? entry.activity : null;
  const practiceFocus = initialFocus ?? (activity?.learnerFocus
    ? { skillLabel: activity.learnerFocus.skillLabel, requirementKey: activity.learnerFocus.requirementKey ?? null }
    : undefined);

  const anchorProblem = historicalAnchorError || (historicalAnchor && resume && (historicalAnchor.contentVersion !== resume.contentVersion || resume.clientInit?.checkpointJson?.currentBlockId !== historicalAnchor.blockId) ? "这条笔记对应的是这节课的旧内容或别的位置。笔记仍保留；可以回到笔记看看，或继续当前位置学习。" : "");
  const readyTeaching = workspaceReady && !practice && !busy && !archived && !resumeError
    && (!anchorProblem || allowCurrentAnchor) && (resume?.gates.materials === "available" || resume?.gates.materials === "partial");
  return <section aria-label="课程学习台" data-density="comfortable" className="flex h-full min-h-0 flex-col bg-bg text-text" data-course-study={courseId}>
    {!readyTeaching ? <TopBar label="课程学习顶栏"
      leading={<Link className={v3ui.icon} href={courseHref} aria-label="返回课程"><ArrowLeft aria-hidden="true" size={18} /></Link>}
      title={<h1 className="truncate text-title font-semibold tracking-[-0.01em]">{course.title}</h1>}
      actions={<TopBarTools label="学习工具">
        <DepthScalePopover />
        {!resume?.clientInit && teachingEnabled && spanLesson ? <Link className={`${v3ui.toolbarButton} max-sm:px-2`} href={conversationObjectHref(spanLesson.href, originalConversationId)}>
          <span className="sm:hidden">学习模式</span><span className="hidden sm:inline">自学 / 串讲 / 挑战</span>
        </Link> : null}
        <SplitControls panes={panes} />
      </TopBarTools>} /> : null}
    <div className="min-h-0 flex-1"><SplitView panes={panes} suspended={readyTeaching} restoring={readyTeaching && restoringPreviousTools} onSuspendedPaneAvailable={setPreviousToolsAvailable} onRestoreClose={() => setRestoringPreviousTools(false)}><div className={`h-full min-h-0 ${readyTeaching ? "flex flex-col overflow-hidden" : "overflow-y-auto [scrollbar-gutter:stable]"}`}><div className={readyTeaching ? "flex min-h-0 w-full flex-1 flex-col" : "w-full pb-10"}>
      {archived ? <div className="space-y-3 px-5 pt-4"><p className="text-sm leading-6 text-text-2">课程已归档。</p><Link className={ui.secondary} href={conversationObjectHref(`/opening/courses/${encodeURIComponent(courseId)}?tab=materials#course-settings-heading`, originalConversationId)}>返回课程设置以恢复</Link></div> : null}
      {sourceLoadError ? <p className="px-5 pt-4 text-xs leading-6 text-warn" role="status">课程材料暂时无法核实，暂不创建新讲解。可独立练习，或重新进入本页。</p> : null}
      {busy ? <StudyEntryState state="loading" title="正在恢复本课程的学习位置…" detail="正在读取学习位置及已有记录。请稍候，暂不需要重新答题。" /> : null}
      {entryError ? <div className="p-5"><LoadError message={entryError} onRetry={() => setRevision(value => value + 1)} /><button className={`${ui.secondary} mt-3`} onClick={openPractice} type="button">先独立练习</button></div> : null}
      {!busy && activity && !archived ? <div hidden={practice} className={practice ? "hidden" : "flex min-h-0 flex-1 flex-col"}>
        {anchorProblem && !allowCurrentAnchor ? <div className="space-y-3 p-5" role="status"><p className="text-sm leading-7 text-warn">{anchorProblem}</p><button type="button" className={ui.secondary} onClick={() => setAllowCurrentAnchor(true)}>继续当前断点</button></div> : resumeError ? <div className="p-5"><LoadError message={resumeError} onRetry={() => setRevision(value => value + 1)} /></div> : <CourseStudyMaterials gate={resume?.gates.materials ?? "unavailable"} materialsHref={conversationObjectHref(`/opening/library?tab=materials&courseId=${encodeURIComponent(courseId)}`, originalConversationId)} onRetry={() => setRevision(value => value + 1)}><StudyContextActive.Provider value={!practice}><TeachingContinueEntry key={`${activity.id}:${revision}`} activity={activity} resume={resume} initialClientInit={resume?.clientInit} startInWorkspace={Boolean(resume?.clientInit)} teachingCompileEnabled={teachingCompileEnabled && !archived} api={api} timeZone={timeZone} originalConversationId={originalConversationId} onWorkspaceVisibilityChange={setWorkspaceReady} previousToolsAction={previousToolsAvailable ? <button type="button" className={ui.secondary} onClick={() => setRestoringPreviousTools(true)}>返回课前工具</button> : null} headerLeading={<Link className={v3ui.icon} href={courseHref} aria-label="返回课程"><ArrowLeft aria-hidden="true" size={18} /></Link>} contextualTools={context => <CourseStudyContextTools key={`${context.activity.id}:${context.contentVersion}:${context.blockId}`} context={context} />} onActivityUpdated={updated => setEntry({ kind: "activity", activity: updated })} onResumeUpdated={setResume} /></StudyContextActive.Provider></CourseStudyMaterials>}
        {activity.status === "completed" && (resumeError || resume?.gates.materials === "unavailable") ? <div className="px-5 py-4">
          <ActivitySummaryCard activityId={activity.id} activity={activity} api={api} originalConversationId={originalConversationId} />
        </div> : null}
        {activity.status !== "completed" && activity.routeManaged ? <div className="shrink-0 px-5 pb-4"><CourseRouteNextControl activity={activity} originalConversationId={originalConversationId} /></div>
          : !activity.routeManaged && (activity.status === "completed" || activity.status === "skipped") ? <div className="shrink-0 px-5 pb-4"><Link className={ui.secondary} href={conversationObjectHref(`/opening/courses/${encodeURIComponent(courseId)}/study?after=${encodeURIComponent(activity.id)}`, originalConversationId)}>开始下一次学习</Link></div> : null}
      </div> : null}
      {!busy && entry?.kind === "continuation-choice" && !archived ? <section className="space-y-3 p-5"><p className="text-sm text-text-2">上一节已完成，任务仍保留。确认后开始新一节。</p><button type="button" className={ui.primary} disabled={!teachingCompileEnabled || sourceLoadError} onClick={() => setContinuationTail(entry.tailActivityId)}>开始新一节</button></section> : null}
      {!busy && entry?.kind === "static-lesson" && !archived ? <p className="p-5 text-sm text-text-2" role="status">正在恢复原学习会话…<Link className={ui.quiet} href={conversationObjectHref(entry.href, originalConversationId)}>继续原课程学习</Link></p> : null}
      {!busy && entry?.kind === "exam-sprint" && !archived ? <p className="p-5 text-sm text-text-2" role="status">正在返回本课程的题包训练…<Link className={ui.quiet} href={conversationObjectHref(entry.href, originalConversationId)}>继续题包训练</Link></p> : null}
      {!busy && entry?.kind === "cards" && !archived ? <div className="space-y-3 p-5"><h2 className="text-sm font-semibold">{entry.task.title}</h2><Link className={ui.primary} href={conversationObjectHref("/opening/review?tab=cards", originalConversationId)}>开始卡片复习</Link></div> : null}
      {!busy && entry?.kind === "retest-review" ? <CourseRetestReview courseId={courseId} task={entry.task} originalConversationId={originalConversationId} /> : null}
      {!busy && entry?.kind === "route-choice" ? <div className="space-y-3 p-5"><p role="status" className="text-sm text-text-2">{entry.choice.message}</p><Link className={ui.secondary} href={conversationObjectHref(entry.choice.href, originalConversationId)}>核对课程路线</Link></div> : null}

      {!busy && !archived && entry?.kind !== "retest-review" && practiceVisited ? (
        <section hidden={!practice && teachingEnabled} id="course-practice" className={!practice && teachingEnabled ? "hidden" : "space-y-4 px-5 py-6"} aria-labelledby="course-practice-heading">
          <ContentBlock width={initialMode === "matrix" ? "wide" : "prose"}>
            <div className="flex items-center justify-between gap-3">
              <h2 className="text-ui-lg font-semibold" id="course-practice-heading">{retestPrefill ? "独立补测" : "独立练习"}</h2>
              {activity ? <button type="button" className={ui.quiet} onClick={() => setPractice(false)}>返回讲解</button> : null}
            </div>
            <StudyContextActive.Provider value={practice || !teachingEnabled}>
            {retest?.requirementKey === "span:linear-combination:v1" ? (
              <Link className={ui.primary} href={conversationObjectHref(`/opening/courses/${courseId}/study/span?retest=${retest.candidateId}`, originalConversationId)}>开始 span 正式延迟复测</Link>
            ) : retest?.matrixPractice === null ? (
              <p className="text-sm text-text-2">这道新题还没开放。<Link className="underline" href="/opening/review?tab=retests">查看复习安排</Link></p>
            ) : retest?.matrixPractice ? (
              <MatrixExerciseForm courseId={courseId} boundExercise={retest.matrixPractice}
                boundSourceAvailable={!sourceLoadError} onRecorded={() => undefined} />
            ) : initialMatrixExercise ? (
              <MatrixExerciseForm courseId={courseId} boundExercise={initialMatrixExercise}
                boundSourceAvailable={boundPracticeSourceAvailable}
                onRecorded={() => undefined} />
            ) : (
              <LearningAttemptForm key={retestPrefill?.retestId ?? courseId} courseId={courseId} retest={retestPrefill}
                initialFocus={practiceFocus} initialMode={initialMode} initialMatrixKey={initialMatrixKey}
                initialMatrixVariant={initialMatrixVariant} onAskAttempt={openTutor} onRecorded={() => undefined} />
            )}
            </StudyContextActive.Provider>
          </ContentBlock>
        </section>
      ) : null}
      {!practice && teachingEnabled && !archived && entry?.kind !== "retest-review" && entry?.kind !== "static-lesson" && entry?.kind !== "exam-sprint" && entry?.kind !== "continuation-choice" && entry?.kind !== "route-choice" && entry?.kind !== "cards" && activity?.status !== "completed" && activity?.status !== "skipped" ? (() => {
        // 讲解还没准备好（排队、生成中、未开启或失败）时，不让学习者对着状态卡干等：把能马上开始的事直接摆出来，并区分状态。
        const waiting = !busy && !entryError && !resumeError && !resume?.clientInit && !workspaceReady;
        if (!waiting) return null;
        const compileDisabled = !teachingCompileEnabled || sourceLoadError;
        const compileFailed = activity?.generateStatus === "failed" || activity?.generateStatus === "cancelled" || activity?.generateStatus === "stale";
        const compileInFlight = activity?.generateStatus === "queued" || activity?.generateStatus === "generating" || resume?.gates.job === "in_flight";
        const alternativeState = compileInFlight ? "waiting" : compileFailed ? "failed" : compileDisabled ? "disabled" : "ready";
        const summaryCopy = compileInFlight
          ? "讲解准备好之前，可以先做这些"
          : compileFailed
            ? "本次讲解生成未完成，可以先做这些"
            : compileDisabled
              ? "当前未开启自动生成讲解，可以先做这些"
              : "尚未生成讲解，也可以先做这些";
        return <details key="waiting" open className="group mx-5 mt-3 shrink-0 rounded-[14px] bg-studio-pine-soft/55 p-4" data-study-alternatives={alternativeState}><summary className="flex cursor-pointer list-none items-center justify-between gap-2 py-0.5 text-xs font-medium text-studio-pine focus-visible:ring-2 focus-visible:ring-focus-ring [&::-webkit-details-marker]:hidden"><span>{summaryCopy}</span><ChevronDown size={14} aria-hidden="true" className="shrink-0 text-studio-pine transition-transform duration-200 ease-out-strong group-open:rotate-180" /></summary><div className="mt-3 flex flex-wrap gap-2">{spanLesson ? <Link className="inline-flex min-h-9 items-center rounded-[10px] bg-studio-pine px-3.5 text-xs font-medium text-studio-on-pine hover:opacity-90" href={conversationObjectHref(spanLesson.href, originalConversationId)}>学现成的一节：{spanLesson.label}</Link> : <Link className="inline-flex min-h-9 items-center rounded-[10px] bg-studio-pine px-3.5 text-xs font-medium text-studio-on-pine hover:opacity-90" href={conversationObjectHref(`/opening/library?tab=materials&courseId=${encodeURIComponent(courseId)}`, originalConversationId)}>先读课程材料</Link>}<button type="button" className={ui.secondary} onClick={openPractice}>独立练习</button><Link className={ui.quiet} href={conversationObjectHref(`/opening/agent?courseId=${encodeURIComponent(courseId)}`, originalConversationId)}>问 AI</Link></div></details>;
      })() : null}
    </div></div></SplitView></div>
  </section>;
}
