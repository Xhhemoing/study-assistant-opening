"use client";

import { TransitionLink as Link } from "../../v3/motion/view-transition";
import { conversationObjectHref } from "../../assistant/conversation-links";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { LearningAttempt, LearningObservation, SpanHintLevel, SpanTeachingMode, StudySessionIntent, SpanLessonSnapshot } from "@aistudy/contracts";
import { spanModeForIntent } from "@aistudy/domain";
import { ContentGrid, ui } from "../../design/ui";
import { LearnerStateCard } from "../learner-state-card";
import { SpanFeedback } from "./span-feedback";
import { SpanFeedbackPractice } from "./span-feedback-practice";
import { LearningEvidenceEligibilityDetails } from "../../learning/eligibility-details";
import { SpanDelayedRetestControl } from "./delayed-retest-control";
import { SpanWorkedExample, SpanOverviewLinks } from "./worked-example";
import { SpanExplorer } from "./span-explorer";
import { StudyIntentControls } from "../study-intent-controls";
import { useOpeningCapabilities } from "../../capabilities/capabilities-provider";
import type { StudySessionView } from "../../study-session/model";
import { useStudyAssistantContext } from "../../assistant/current-study-context";
import { spanAssistantContext } from "../lesson-assistant-context";
import { SelectionAsk } from "../selection-ask";
import { LessonCompanionWorkspace } from "../lesson-companion-workspace";
import { useLessonArrowKeys } from "../lesson-shortcuts";
import { useDiagnosticsEnabled } from "../../settings/appearance-preferences";
import { SpanTutorControl } from "./span-tutor-control";
import { SpanNextActionControl, currentSpanObservationId } from "./span-next-action-control";
import { isSpanReservedProblemId } from "./span-answer";
import type { SpanExecutionPhase, SpanLessonDetails } from "./span-session-client";
import { createSpanStudySession } from "../../study-session/adapters/span";
import { StudySession } from "../../study-session/study-session-shell";
import { SpanTargetedFocus } from "./targeted-focus";
import { spanLessonMoves } from "./span-lesson-moves";

const modeLabels = { self_study: "自学 · 例题到独立新题", overview: "串讲 · 连接方程与几何", challenge: "拔高 · 预设迁移" };
const modeProcess: Record<SpanTeachingMode, string> = {
  self_study: "自学：看例题 → 补全步骤 → 独立新题。目标是自己列出并检查线性组合。",
  overview: "串讲：连接方程与几何 → 对比关系 → 迁移练习。目标是知道不同表示怎样互相转换。",
  challenge: "挑战：先预测 → 探索变化 → 独立迁移。目标是在新结构下解释并检验自己的判断。",
};
const defaultIntent: StudySessionIntent = { purpose: "self_study", timeBudgetMinutes: 20, language: "zh", pace: "normal", continuous: true, selfReportedFatigue: "unknown" };
/** Identity only: never import the server generator into the lesson runtime. */
export function isSpanReservedAttempt(attempt: LearningAttempt): boolean {
  return isSpanReservedProblemId(attempt.spanExercise?.id);
}
type SpanLessonProps = { originalConversationId?: string | null; courseId: string; sourceIds: string[]; sourceLoadError: boolean; delayedRetestId?: string; initialIntent?: StudySessionIntent; initialMoveId?: string; initialNewEvidenceEventId?: string;
  session?: SpanLessonSnapshot; details?: SpanLessonDetails; targetedFocus?: string; executionPhase?: SpanExecutionPhase; restoredAttempts?: LearningAttempt[]; restoredObservations?: LearningObservation[]; restoredHintLevels?: Record<string, SpanHintLevel[]>; savingProgress?: boolean;
  onProgress?: (intent: StudySessionIntent, moveId: string, status: "active" | "paused" | "completed") => Promise<boolean>; onSummary?: () => void; onReload?: () => void };
/** 步骤短标签；同名步骤（如两道独立新题）第二个起改为「迁移新题」以便区分。 */
export function stepLabels(moves: readonly { presentation: { kind: string } }[]): string[] {
  const base = moves.map(move => move.presentation.kind === "worked_example" ? "逐步看例题" : move.presentation.kind === "faded_example" ? "补全步骤" : move.presentation.kind === "contrast" ? "结构对比" : move.presentation.kind === "predict_then_explore" ? "预测与探索" : "独立新题");
  return base.map((label, index) => label === "独立新题" && base.indexOf(label) < index ? "迁移新题" : label);
}

/** Legacy repair reuses V2's adapter/renderer instead of mounting the generic lesson tree. */
export function SpanRepairLesson({ details, save, pending, onReload }: {
  details: SpanLessonDetails; save: Parameters<typeof createSpanStudySession>[1]; pending: boolean; onReload: () => void;
}) {
  const progress = useRef(save);
  progress.current = save;
  const { studySessionV2PhotoAnswer: photoEnabled } = useOpeningCapabilities();
  const port = useMemo(() => createSpanStudySession(details, (...args) => progress.current(...args), { photoEnabled }), [details, photoEnabled]);
  return <>
    <div className="mx-auto max-w-4xl px-5 py-2">
      <SpanTutorControl courseId={details.session!.courseId} />
      <button type="button" className={ui.quiet} disabled={pending} onClick={onReload}>重新读取本节</button>
    </div>
    <StudySession port={port} />
  </>;
}

type LessonPort = ReturnType<typeof createSpanStudySession>;
type Work = { port: LessonPort; ready: boolean; pending: boolean; active: ReturnType<LessonPort["currentWork"]> };

export function SpanLesson({ courseId, sourceIds, sourceLoadError, delayedRetestId, initialIntent, initialMoveId,
  initialNewEvidenceEventId, session, details, targetedFocus, restoredAttempts = [], restoredObservations = [],
  onProgress, savingProgress, onSummary, onReload, originalConversationId }: SpanLessonProps) {
  const diagnostics = useDiagnosticsEnabled();
  const lessonRoot = useRef<HTMLElement>(null);
  const { studySessionV2PhotoAnswer: photoEnabled } = useOpeningCapabilities();
  const [intent, setIntent] = useState(initialIntent ?? session?.intent ?? defaultIntent);
  const [evidenceId, setEvidenceId] = useState(initialNewEvidenceEventId);
  const [explore, setExplore] = useState(false);
  const [work, setWork] = useState<Work | null>(null);
  const [intentRevision, setIntentRevision] = useState(0);
  const mode = spanModeForIntent(session?.intent ?? intent);
  const moves = spanLessonMoves(mode);
  const retest = Boolean(delayedRetestId || session?.retestId);
  const step = retest || (!initialMoveId && evidenceId) ? moves.length - 1
    : Math.max(0, moves.findIndex(move => move.id === (session?.moveId ?? initialMoveId)));
  const current = moves[step]!;
  const isPresentation = step === 0;
  const missingQuestion = !isPresentation && restoredAttempts.some(attempt => !attempt.spanExercise);
  const unavailable = sourceLoadError || !sourceIds.length || missingQuestion;
  const progress = useRef({ onProgress, intent });
  progress.current = { onProgress, intent };
  // Rebuild the adapter only after a server receipt, never while the learner edits.
  const port = useMemo(() => !details?.session || unavailable ? null : createSpanStudySession(details,
    async (requested, move, status) => {
      const save = progress.current.onProgress;
      if (!save) return false;
      const next = requested === details.session!.intent ? progress.current.intent : requested;
      return save(next, move, status);
    }, { photoEnabled, newEvidenceEventId: evidenceId }), [details, unavailable, photoEnabled, evidenceId]);
  useEffect(() => {
    if (initialIntent) setIntent(initialIntent);
  }, [initialIntent]);
  const bind = useCallback((view: StudySessionView | null, pending: boolean) => {
    if (!port) return;
    const work = view?.step.kind === "question" && !view.blocked ? port.currentWork() : null;
    const active = work && view?.step.id === work.attempt.id ? work : null;
    const ready = Boolean(view && !view.blocked);
    setWork(last => last?.port === port && last.ready === ready && last.pending === pending
      && last.active?.attempt === active?.attempt && last.active?.record === active?.record
      ? last : { port, ready, pending, active });
  }, [port]);
  const shown = work?.port === port ? work : null;
  const busy = Boolean(savingProgress || shown?.pending);
  const currentRecord = shown?.active?.record;
  const activeAttempt = shown?.active?.attempt ?? null;
  const holdHelp = retest && !currentRecord;
  const assistantContext = useMemo(() => {
    const binding = spanAssistantContext(courseId, isPresentation, holdHelp ? null : activeAttempt, unavailable);
    if (holdHelp) binding.blockedReason = "先独立提交复测，之后再围绕这道题提问。";
    if (session?.activityId) {
      const search = new URLSearchParams({ lesson: session.activityId });
      if (delayedRetestId) search.set("retest", delayedRetestId);
      binding.context.returnTo = `${binding.context.returnTo}?${search}`;
    }
    return binding;
  }, [courseId, isPresentation, holdHelp, activeAttempt, unavailable, session?.activityId, delayedRetestId]);
  useStudyAssistantContext(assistantContext);
  async function goToStep(index: number, next = intent, eventId?: string) {
    const target = spanLessonMoves(spanModeForIntent(next))[index];
    if (!target || !onProgress || !await onProgress(next, target.id, "active")) return false;
    setIntent(next);
    if (eventId) setEvidenceId(eventId);
    return true;
  }
  const previous = !retest && step > 0 ? () => void goToStep(step - 1) : undefined;
  const next = !retest && shown?.ready && (isPresentation || currentRecord)
    ? () => lessonRoot.current?.querySelector<HTMLButtonElement>("[data-primary-action]")?.click() : undefined;
  useLessonArrowKeys(lessonRoot, { previous, next, busy: () => busy });
  const courseRecords = conversationObjectHref(`/opening/courses/${courseId}#course-learning-records`, originalConversationId);
  const labels = stepLabels(moves);
  return <section ref={lessonRoot} data-lesson-shortcuts="true" className="flex h-full min-h-0 flex-col overflow-hidden bg-surface text-text">
    <LessonCompanionWorkspace title="线性组合与 span" returnHref={conversationObjectHref(`/opening/courses/${courseId}`, originalConversationId)}
      progress={{ current: step + 1, total: moves.length }} originalConversationId={originalConversationId} binding={assistantContext}
      outline={<nav aria-label="span 学习目录" className="space-y-1">{moves.map((move, index) => (
        <button key={move.id} type="button" className={`${ui.quiet} w-full justify-start whitespace-normal text-left`}
          aria-current={step === index ? "step" : undefined} disabled={busy || retest || index >= step}
          onClick={() => void goToStep(index)}>{index + 1}. {labels[index]}</button>
      ))}</nav>}>
    <ContentGrid className="space-y-4 px-5 py-4 sm:px-8">
      <p className="sr-only">{retest ? "复习，试试你还记得怎样解这道题。" : modeProcess[mode]}</p>
      {!holdHelp && <SpanTutorControl key={courseId} courseId={courseId} />}
      {retest ? <p role="status" className="text-sm leading-7 text-text-2">先独立试一遍，提交后再看提示和讲解。</p> : null}
      {!retest ? <fieldset disabled={busy} aria-label="本次学习意图" className="flex flex-wrap items-center gap-2 text-ui text-text-2">
        <label className="min-w-0"><span className="sr-only">我想怎样学</span><select className={`${ui.input} h-9 w-auto py-0`} value={intent.purpose} onChange={event => { const purpose = event.target.value as StudySessionIntent["purpose"]; void goToStep(0, { ...intent, purpose }); }}>{Object.entries(modeLabels).map(([value, label]) => <option value={value} key={value}>{label}</option>)}<option value="confused">看不懂 · 先补最小关系</option><option value="review">复习 · 再用新题检查</option><option value="exam_sprint">冲刺 · 聚焦关键步骤</option></select></label>
        <span className="inline-flex items-center gap-1.5"><label><span className="sr-only">时间预算（分钟）</span><input className={`${ui.input} h-9 w-16 py-0 text-center tabular-nums`} type="number" min={1} max={240} value={intent.timeBudgetMinutes} onChange={event => { const value = Number(event.target.value); if (value >= 1 && value <= 240) setIntent(current => ({ ...current, timeBudgetMinutes: value })); }} /></label><span aria-hidden="true">分钟</span></span>
        <details className="group relative"><summary className="flex h-9 cursor-pointer list-none items-center rounded-lg px-2.5 text-ui text-text-2 hover:bg-surface-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent">更多偏好</summary>
          <div className="absolute left-0 z-20 mt-1 grid w-72 gap-3 rounded-xl border border-line bg-surface p-3 shadow-lg">
            <label className="block text-xs">讲解语言<select className={`${ui.input} mt-1`} value={intent.language} onChange={event => setIntent(current => ({ ...current, language: event.target.value as StudySessionIntent["language"] }))}><option value="zh">中文</option><option value="en">English（题意术语）</option><option value="bilingual">中英对照</option></select></label>
            <label className="block text-xs">节奏<select className={`${ui.input} mt-1`} value={intent.pace} onChange={event => setIntent(current => ({ ...current, pace: event.target.value as StudySessionIntent["pace"] }))}><option value="slow">慢一点</option><option value="normal">正常</option><option value="fast">直接给关键步骤</option></select></label>
            <label className="block text-xs">当前精力<select className={`${ui.input} mt-1`} value={intent.selfReportedFatigue} onChange={event => setIntent(current => ({ ...current, selfReportedFatigue: event.target.value as StudySessionIntent["selfReportedFatigue"] }))}><option value="unknown">未说明</option><option value="low">精力尚可</option><option value="high">有些疲劳</option></select></label>
            <label className="flex items-center gap-2 text-xs"><input type="checkbox" checked={intent.continuous} onChange={event => setIntent(current => ({ ...current, continuous: event.target.checked }))} className="accent-accent" />连续推进（仍由我决定何时下一步）</label>
          </div>
        </details>
      </fieldset> : null}
      {session && !holdHelp ? <fieldset disabled={busy} className="min-w-0">
        <StudyIntentControls key={session.sessionId} attempt={activeAttempt ?? { sessionId: session.sessionId, courseId }}
          currentIntent={session.intent} desiredIntent={activeAttempt ? intent : undefined} onApplied={(nextIntent, action, eventId) => {
            setIntentRevision(value => value + 1);
            // The first attempt confirms the existing preferences after the form is editable.
            // Saving that same move again would recreate the session port under the learner.
            if (activeAttempt && !eventId && action === "continue" && JSON.stringify(nextIntent) === JSON.stringify(session.intent)) return;
            const nextMode = spanModeForIntent(nextIntent);
            if (eventId && !retest) {
              void goToStep(spanLessonMoves(nextMode).length - 1, nextIntent, eventId);
            } else if (!retest && (action === "diagnose" || action === "increase_challenge" || nextMode !== mode)) {
              void goToStep(0, nextIntent);
            } else {
              void goToStep(step, nextIntent);
            }
          }} />
      </fieldset> : null}
      {intent.selfReportedFatigue === "high" || intent.timeBudgetMinutes < 10 ? <p role="status" className="text-xs leading-6 text-text-2">这次先完成一个短步骤即可，你已写下的答案会保留。</p> : null}
      {intent.language !== "zh" ? <p className="text-sm leading-7">Span = all linear combinations（所有线性组合）; coefficient = 系数; consistent system = 相容方程组。Language support translates the question; it does not solve it. 深入英文解释可在本题提问中选择语言支持。</p> : null}
      <SelectionAsk binding={assistantContext}>
        {port ? <StudySession port={port} onViewChange={bind} />
          : <div className="space-y-3">
            <h2 className="text-lg font-semibold">{current.presentation.instructions}</h2>
            {isPresentation && <SpanTargetedFocus text={targetedFocus} />}
            {missingQuestion ? <p role="alert" className="text-sm leading-7 text-warn">刚才的题目还未恢复。请到<Link className={ui.quiet} href={courseRecords}>课程学习记录</Link>查看原题和答案，再继续学习。</p>
              : <p role="alert" className="text-sm leading-7 text-warn">课程材料暂时无法读取。请返回课程添加或恢复一份可用材料，你已写下的答案仍保留。</p>}
            {isPresentation && <button type="button" disabled className={ui.primary}>开始补全新题</button>}
            {session && <SpanNextActionControl session={session} observationId={currentSpanObservationId(restoredObservations, session)} onReload={onReload}
              disabled={savingProgress} onChangeExplanation={!retest && onProgress ? () => goToStep(0, { ...intent, purpose: "overview" }) : undefined}
              onPause={onProgress ? () => onProgress(intent, current.id, "paused") : undefined} />}
          </div>}
      </SelectionAsk>
      {isPresentation && port && shown?.ready && <details onToggle={event => setExplore(event.currentTarget.open)}>
        <summary className="cursor-pointer text-sm font-semibold">展开推导与向量图</summary>
        {explore && <div className="space-y-4 pt-3">
          {mode !== "challenge" && <SpanWorkedExample courseId={courseId} sourceId={sourceIds[0]} sessionId={session?.sessionId} fast={intent.pace === "fast"} />}
          {mode === "overview" && <SpanOverviewLinks courseId={courseId} sourceId={sourceIds[0]} sessionId={session?.sessionId} />}
          <SpanExplorer courseId={courseId} sourceId={sourceIds[0]} sessionId={session?.sessionId} />
        </div>}
      </details>}
      {currentRecord && activeAttempt && <>
        <details key={currentRecord.id} className="space-y-3 text-sm">
          <summary className="cursor-pointer font-semibold">核对原题与练习</summary>
          <SpanFeedback attemptId={activeAttempt.id} />
          <SpanFeedbackPractice record={currentRecord} />
          {currentRecord.eligibility && <LearningEvidenceEligibilityDetails eligibility={currentRecord.eligibility} />}
        </details>
        {!retest && <SpanDelayedRetestControl key={currentRecord.id} record={currentRecord} />}
      </>}
      {!holdHelp && <LearnerStateCard courseId={courseId} revision={restoredObservations.length + intentRevision + (currentRecord ? 1 : 0)} proactive />}
      {diagnostics ? <details className="text-xs leading-6 text-text-3"><summary className="cursor-pointer">本步骤期待观察什么</summary><p>{current.expectedObservation}</p><p>继续或停止：{current.continuation.stopWhen}</p><p>覆盖知识点：{current.targetKnowledgeComponents.join("、")}</p></details> : null}
      {session && <div className="flex flex-wrap gap-3 border-t border-line pt-4">
        {previous && <button type="button" className={ui.quiet} disabled={busy} onClick={previous}>回看上一步</button>}
        {onReload && <button type="button" className={ui.quiet} disabled={busy} onClick={onReload}>重新读取本节</button>}
        {!shown?.ready && <button type="button" className={ui.secondary} disabled={busy} onClick={() => void onProgress?.(intent, current.id, "paused")}>暂停并保存</button>}
        <button type="button" className={ui.secondary} disabled={busy} onClick={() => void onProgress?.(intent, current.id, "completed")}>结束并看小结</button>
        <button type="button" className={ui.quiet} disabled={busy} onClick={onSummary}>查看本次小结</button>
        <Link className={ui.quiet} href={courseRecords}>回到课程记录，安排后续复测</Link>
        <p role="status" className="w-full text-xs text-text-3">{savingProgress ? "正在保存本次步骤…" : "未提交的答案保留在当前浏览器标签页。"}</p>
      </div>}
    </ContentGrid></LessonCompanionWorkspace>
  </section>;
}
