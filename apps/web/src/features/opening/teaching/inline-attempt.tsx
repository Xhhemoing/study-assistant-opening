"use client";

import { safeRandomUUID } from "../../../lib/client-crypto";
import { useEffect, useId, useMemo, useRef, useState, type FormEvent } from "react";
import type { LearningAttempt, LearningObservation, SourceRecord, TeachingActivity, TeachingAnswerKey, TeachingHintLevel, TeachingHintResponse, TeachingQuestionInteraction } from "@aistudy/contracts";
import { createOpeningApi, OpeningApiError } from "../client/api";
import { createOpeningLearningClient } from "../client/learning-client";
import { buildSelfCompareRevision, referenceCheckFailure, selfCompareRevisionIntentKey } from "../learning/reference-check";
import { collectSkillLabelOptions, findSkillLabelReuseHint } from "../learning/skill-label-options";
import { LearningProse } from "../assistant/learning-prose";
import { ui } from "../design/ui";
import { successfulInteractionHaptic } from "../design/haptics";
import { createTeachingActivityClient } from "./activity-client";
import { createInlineAttemptSubmission, readInlineAttemptObservationHead, type InlineAttemptSubmissionCheckpoint } from "./inline-attempt-submission";
import { createInlineAttemptDrafts, inlineAttemptDraftConflict, inlineAttemptIdentityKey, type InlineAttemptDraft } from "./inline-attempt-drafts";
import { defaultInlineAttemptSkill } from "./inline-attempt-skill";
import { LessonFlow, type LessonPhase } from "./lesson-flow";
import { InlineAnswerInput } from "./inline-answer-input";
import { FeedbackPanel } from "./feedback-panel";
import { AiGradingResult, canGradeObservation } from "../learning/ai-grading-card";
import { AiGradingPhotoFields, emptyGradingPhoto, isWorkSourceRejection, workSourceCapacityReached, type GradingPhotoSelection } from "../learning/ai-grading-photo";
import { ObservationRevisionCard } from "../learning/observation-revision-card";
import { LearnerStatePanel } from "./learner-state-panel";
import { createInlineAttemptPreparation, type InlineAttemptPreparationCheckpoint } from "./inline-attempt-prepare";
import { HintLadder } from "./hint-ladder";
import { readReleasedTeachingHints, requestTeachingHint, TEACHING_HINT_LABELS } from "./teaching-hint-client";
import { acknowledgeStudyExposure } from "../assistant/study-exposure-ack";
import { useDiagnosticsEnabled } from "../settings/appearance-preferences";
import { studentCopy } from "./student-copy";
import { canCompleteObservation, observationStage, StageActionBar, type AttemptPrimaryAction } from "../learning/stage-action-bar";
import { userFacingMessage } from "../../../lib/user-facing-error";
import { ExplicitRegradeControl } from "./explicit-regrade-control";
import { ExplicitRegradeHttpOwner } from "./explicit-regrade-owner";
import type { ExplicitRegradeOwner } from "./explicit-regrade-client";

export type InlineAttemptContext = Pick<TeachingActivity, "id" | "courseId" | "sourceIds" | "contentVersion" | "intentSummary" | "status"> & {
  learnerFocus?: TeachingActivity["learnerFocus"];
  questionSkillLabel?: string;
  interaction?: TeachingQuestionInteraction;
  outlineTitle?: string;
  stage?: LessonPhase;
  onCourseAssociated: (activity: TeachingActivity) => void;
  /** Available after the server creates or restores the canonical question identity. */
  onAttemptReady?: (blockId: string, attempt: LearningAttempt) => void;
  /** Called only for a durably saved observation, including restored work. */
  onObservationReady?: (blockId: string, observation: LearningObservation) => void;
  completionAction?: AttemptPrimaryAction;
  /** HTTP owner must inject a stable authenticated tab session and current server snapshot. */
  explicitRegrade?: ExplicitRegradeOwner;
};

/** Full reference content is fetched only by an explicit action after the original is saved. */
export function InlineAttempt({ blockId, prompt, context }: { blockId: string; prompt: string; context: InlineAttemptContext }) {
  const drafts = useRef<ReturnType<typeof createInlineAttemptDrafts> | null>(null);
  const identity = inlineAttemptIdentityKey(context.id, blockId, context.contentVersion);
  const [restored, setRestored] = useState<{ identity: string; draft?: InlineAttemptDraft; previous: ReadonlyArray<readonly [string, InlineAttemptDraft]>; unavailable: boolean } | null>(null);
  useEffect(() => {
    drafts.current ??= createInlineAttemptDrafts();
    const draft = drafts.current.get(identity);
    const previous = drafts.current.previous(context.id, blockId, context.contentVersion);
    setRestored({ identity, draft, previous, unavailable: drafts.current.unavailable });
  }, [identity, context.id, blockId, context.contentVersion]);
  const ready = restored?.identity === identity;
  const previous = ready ? restored.previous : [];
  function saveDraft(draft: InlineAttemptDraft | null) {
    drafts.current?.set(identity, draft);
    setRestored(value => value?.identity === identity ? { ...value, draft: draft ?? undefined, unavailable: Boolean(drafts.current?.unavailable) } : value);
  }
  return <>
    <InlineAttemptForm key={`${identity}:${ready}`} blockId={blockId} prompt={prompt} context={context} ready={ready} initialDraft={ready ? restored.draft : undefined} onDraftChange={saveDraft} />
    {!ready ? <p role="status" className="mt-2 text-xs text-text-3">正在恢复本页未完成的作答…</p> : null}
    {ready && restored.unavailable ? <p role="status" className="mt-2 text-xs text-warn">浏览器无法保存答案；本页内跳转仍会保留，刷新或关闭页面后会丢失。请先复制答案。</p> : null}
    {previous.length ? <details className="mt-2 rounded-lg bg-surface-2 p-3 text-xs text-text-2"><summary className="cursor-pointer">查看之前尚未确认保存的答案</summary>{previous.map(([key, draft]) => <div key={key} className="mt-2 space-y-1"><p>{draft.prompt}</p><p className="whitespace-pre-wrap">{draft.answer}</p>{draft.submission ? <p>此答案已发起提交，保存结果请到学习记录确认。</p> : null}</div>)}</details> : null}
  </>;
}

type InlineDraftFields = Pick<InlineAttemptDraft, "answer" | "skillLabel" | "prompt"> & { photo: GradingPhotoSelection };

function photoSelection(workSource: InlineAttemptDraft["workSource"]): GradingPhotoSelection {
  return workSource ? { workSourceId: workSource.id, workSourceVersion: workSource.version, physicalPage: workSource.physicalPage } : emptyGradingPhoto;
}

function photoWorkSource(photo: GradingPhotoSelection): Pick<InlineAttemptDraft, "workSource"> {
  return photo.workSourceId ? { workSource: { id: photo.workSourceId, version: photo.workSourceVersion, physicalPage: photo.physicalPage } } : {};
}

function draftFields({ photo, ...fields }: InlineDraftFields): InlineAttemptDraft {
  return { ...fields, ...photoWorkSource(photo) };
}

function submissionDraft(checkpoint: InlineAttemptSubmissionCheckpoint): InlineAttemptDraft {
  const { answer, skillLabel, prompt, workSource } = checkpoint.input;
  return { answer, skillLabel, prompt, ...(workSource ? { workSource } : {}), submission: checkpoint };
}

export function InlineAttemptForm({ blockId, prompt, context, ready, initialDraft, onDraftChange }: { blockId: string; prompt: string; context: InlineAttemptContext; ready: boolean; initialDraft?: InlineAttemptDraft; onDraftChange: (draft: InlineAttemptDraft | null) => void }) {
  const diagnostics = useDiagnosticsEnabled();
  const client = useMemo(() => createOpeningLearningClient(), []);
  const api = useMemo(() => createOpeningApi(), []);
  const teaching = useMemo(() => createTeachingActivityClient(), []);
  const draftConflict = inlineAttemptDraftConflict(initialDraft, { courseId: context.courseId, prompt });
  const currentScope = useRef({ courseId: context.courseId, prompt });
  currentScope.current = { courseId: context.courseId, prompt };
  const [answer, setAnswer] = useState(initialDraft?.answer ?? "");
  const [photo, setPhoto] = useState(() => photoSelection(initialDraft?.workSource));
  const [sources, setSources] = useState<SourceRecord[]>([]);
  const [sourcesUnavailable, setSourcesUnavailable] = useState(false);
  const [skillLabel, setSkillLabel] = useState(() => defaultInlineAttemptSkill({
    draftSkillLabel: initialDraft?.skillLabel, questionSkillLabel: context.questionSkillLabel,
    learnerSkillLabel: context.learnerFocus?.skillLabel, outlineTitle: context.outlineTitle,
  }));
  const [skillEditorOpen, setSkillEditorOpen] = useState(() => !skillLabel.trim());
  // Delayed optional reads must never replace an edited (including cleared) skill.
  const skillEdited = useRef(initialDraft !== undefined);
  const [skillOptions, setSkillOptions] = useState<string[]>([]);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [recorded, setRecorded] = useState<LearningObservation | null>(null);
  const [autoGrade, setAutoGrade] = useState(false);
  const currentRecordId = useRef<string | null>(null);
  currentRecordId.current = recorded?.id ?? null;
  const revisionReturnedHead = useRef(false);
  const [answerKey, setAnswerKey] = useState<TeachingAnswerKey | null>(null);
  const [checked, setChecked] = useState(false);
  const [rereadNeeded, setRereadNeeded] = useState(false);
  const [unavailable, setUnavailable] = useState(false);
  const autoBound = useRef(false);
  const [attempt, setAttempt] = useState<LearningAttempt | null>(null);
  const [hints, setHints] = useState<TeachingHintResponse[]>([]);
  const [hintPending, setHintPending] = useState(false);
  const [hintUnavailable, setHintUnavailable] = useState(false);
  const [hintRestoring, setHintRestoring] = useState(false);
  const [hintRestoreError, setHintRestoreError] = useState("");
  const [hintRestoreRetry, setHintRestoreRetry] = useState(0);
  const [restoring, setRestoring] = useState(true);
  const [restoreFailed, setRestoreFailed] = useState(false);
  const [restoreRetry, setRestoreRetry] = useState(0);
  const restoredSubmission = useRef(Boolean(initialDraft?.submission));
  const submission = useRef<ReturnType<typeof createInlineAttemptSubmission> | null>(null);
  const preparation = useRef<ReturnType<typeof createInlineAttemptPreparation> | null>(null);
  const preparedCheckpoint = useRef<InlineAttemptPreparationCheckpoint | undefined>(initialDraft?.preparation);
  const autoPrepared = useRef(false);
  const latestDraft = useRef<InlineDraftFields>({ answer, skillLabel, prompt, photo });
  latestDraft.current = { answer, skillLabel, prompt, photo };
  function persistDraft(value: InlineDraftFields) {
    onDraftChange({ ...draftFields(value), ...(preparedCheckpoint.current ? { preparation: preparedCheckpoint.current } : {}) });
  }
  function prepared(checkpoint: InlineAttemptPreparationCheckpoint) {
    preparedCheckpoint.current = checkpoint;
    setSkillLabel(checkpoint.input.skillLabel);
    onDraftChange({ ...draftFields(latestDraft.current), skillLabel: checkpoint.input.skillLabel, preparation: checkpoint });
  }
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  function publishSubmission(checkpoint: InlineAttemptSubmissionCheckpoint) {
    if (currentScope.current.courseId === context.courseId && currentScope.current.prompt === prompt) onDraftChange(submissionDraft(checkpoint));
  }
  if (!submission.current && restoredSubmission.current && initialDraft?.submission) submission.current = createInlineAttemptSubmission(initialDraft.submission.input, client, {
    checkpoint: initialDraft.submission, onCheckpoint: publishSubmission,
  });
  const inFlight = useRef(false);
  const revision = useRef<{ intent: string; clientKey: string } | null>(null);
  const onAttemptReady = useRef(context.onAttemptReady);
  onAttemptReady.current = context.onAttemptReady;

  useEffect(() => {
    if (!ready) return;
    let active = true;
    setRestoring(true); setRestoreFailed(false); setError("");
    void teaching.getSubmittedAttempt(context.id, blockId, context.contentVersion).then(async saved => {
      if (!active) return;
      if (!saved) {
        if (!initialDraft?.preparation || draftConflict) return;
        preparation.current ??= createInlineAttemptPreparation(initialDraft.preparation.input, client, { checkpoint: initialDraft.preparation, onCheckpoint: prepared });
        const canonical = await preparation.current.prepare();
        if (!active) return;
        setAttempt(canonical); onAttemptReady.current?.(blockId, canonical);
        return;
      }
      if (!saved.observation) {
        setUnavailable(true); setError("这条作答记录已撤回或不可用，无法继续核对。"); return;
      }
      setRecorded(saved.observation); setAttempt(saved.attempt);
      context.onObservationReady?.(blockId, saved.observation);
      setChecked(Boolean(saved.observation.referenceCheck));
      onAttemptReady.current?.(blockId, saved.attempt);
    }).catch((reason: unknown) => {
      if (active) { setRestoreFailed(true); setError(userFacingMessage(reason, "无法恢复已保存的作答，请重试。")); }
    }).finally(() => { if (active) setRestoring(false); });
    return () => { active = false; };
  // initialDraft is the form's fixed restoration checkpoint; edits must not replay recovery.
  }, [ready, teaching, context.id, context.courseId, blockId, context.contentVersion, prompt, restoreRetry]);

  useEffect(() => {
    if (!ready || restoring || restoreFailed || draftConflict || !attempt) {
      setHintRestoring(false);
      return;
    }
    let active = true;
    setHintRestoring(true); setHintRestoreError("");
    void readReleasedTeachingHints(attempt, { activityId: context.id, blockId, contentVersion: context.contentVersion }).then(released => {
      if (!active) return;
      setHints(previous => [...new Map([...released, ...previous].map(hint => [hint.level, hint])).values()].sort((a, b) => a.level - b.level));
      const full = released.find(hint => hint.level === 4);
      if (full) setAnswerKey({ answer: full.text, referenceSourceId: full.referenceSourceId });
    }).catch((reason: unknown) => {
      if (active) setHintRestoreError(userFacingMessage(reason, "已读提示暂时无法恢复，原答案保留。"));
    }).finally(() => { if (active) setHintRestoring(false); });
    return () => { active = false; setHintRestoring(false); };
  }, [ready, restoring, restoreFailed, draftConflict, attempt?.id, context.id, context.courseId, blockId, context.contentVersion, hintRestoreRetry]);

  useEffect(() => {
    if (!ready || restoring || restoreFailed || context.courseId || context.status === "completed"
      || recorded || initialDraft?.submission || initialDraft?.preparation || draftConflict || autoBound.current) return;
    autoBound.current = true;
    void bindCourse();
  }, [ready, restoring, restoreFailed, context.courseId, context.status, recorded, draftConflict]);

  useEffect(() => {
    if (!ready || !context.courseId || context.status === "completed") return;
    let active = true;
    void Promise.all([
      client.getSummary(context.courseId).then(collectSkillLabelOptions).catch(() => [] as string[]),
      api.getCourseKnowledge(context.courseId).then(value => value.snapshot).catch(() => null),
    ]).then(([options, knowledge]) => {
      if (!active) return;
      setSkillOptions(options);
      if (!skillEdited.current && !submission.current && !preparation.current) setSkillLabel(defaultInlineAttemptSkill({
        questionSkillLabel: context.questionSkillLabel, learnerSkillLabel: context.learnerFocus?.skillLabel, outlineTitle: context.outlineTitle,
        skillOptions: options, knowledge,
      }));
    });
    return () => { active = false; };
  }, [api, client, ready, context.courseId, context.status, context.questionSkillLabel, context.learnerFocus?.skillLabel, context.outlineTitle]);

  const skillReuseHint = findSkillLabelReuseHint(skillLabel, skillOptions);
  const skillListId = useId();

  useEffect(() => {
    if (!ready || restoring || restoreFailed || draftConflict || recorded || attempt || submission.current
      || !context.courseId || !skillLabel.trim() || context.status === "completed" || autoPrepared.current) return;
    autoPrepared.current = true;
    void prepare();
  }, [ready, restoring, restoreFailed, draftConflict, recorded, attempt, context.courseId, context.status, skillLabel]);

  const photoCapacityReached = Boolean(attempt && workSourceCapacityReached(attempt));
  const photoVisible = !photoCapacityReached && ready && !restoring && !restoreFailed && !recorded && context.status !== "completed" && Boolean(attempt || photo.workSourceId);
  // The server rejects the materials sealed into this question's attempt as answer photos.
  const photoSources = attempt ? sources.filter(source => !attempt.sourceIds.includes(source.id)) : sources;
  async function loadSources(isCurrent: () => boolean) {
    try {
      const rows = await api.listSources();
      if (isCurrent()) { setSources(rows.filter(source => source.uploadState === "uploaded")); setSourcesUnavailable(false); }
    } catch { if (isCurrent()) setSourcesUnavailable(true); }
  }
  useEffect(() => {
    if (!photoVisible) return;
    let active = true;
    void loadSources(() => active);
    return () => { active = false; };
  }, [api, photoVisible]);

  async function bindCourse() {
    if (context.courseId || inFlight.current) return;
    inFlight.current = true; setPending(true); setError("");
    try {
      const activity = await api.associateTeachingActivityCourse(context.id, { auto: true });
      if (mounted.current && currentScope.current.courseId === context.courseId) context.onCourseAssociated(activity);
    } catch (reason) { setError(userFacingMessage(reason, "课程关联未确认，请重新读取活动。")); }
    finally { inFlight.current = false; setPending(false); }
  }

  async function prepare() {
    if (!ready || restoring || restoreFailed || draftConflict || !context.courseId || !skillLabel.trim() || inFlight.current || context.status === "completed") return;
    inFlight.current = true; setPending(true); setError("");
    preparation.current ??= createInlineAttemptPreparation({ activityId: context.id, courseId: context.courseId, blockId, contentVersion: context.contentVersion, sourceIds: context.sourceIds, prompt, skillLabel: skillLabel.trim() }, client, { onCheckpoint: prepared });
    try {
      const canonical = await preparation.current.prepare();
      if (!mounted.current || currentScope.current.courseId !== context.courseId || currentScope.current.prompt !== prompt) return;
      setAttempt(canonical); context.onAttemptReady?.(blockId, canonical);
    } catch (reason) { if (mounted.current) setError(userFacingMessage(reason, "这道题还没准备好，再试一次不会重复出题。")); }
    finally { inFlight.current = false; setPending(false); }
  }
  async function readHint(level: TeachingHintLevel) {
    if (!attempt || inFlight.current || hintRestoring || hintRestoreError || draftConflict || restoring || restoreFailed || level === 4 && !recorded || !recorded && submission.current) return;
    inFlight.current = true; setPending(true); setHintPending(true); setError("");
    try {
      const hint = await requestTeachingHint(attempt, { activityId: context.id, blockId, contentVersion: context.contentVersion }, level);
      if (!mounted.current || currentScope.current.courseId !== context.courseId || currentScope.current.prompt !== prompt) return;
      setHints(previous => [...previous.filter(value => value.level !== hint.level), hint]);
      if (hint.level === 4) setAnswerKey({ answer: hint.text, referenceSourceId: hint.referenceSourceId });
      void acknowledgeStudyExposure(hint.exposureReceipt).catch(() => undefined);
    } catch (reason) {
      if (mounted.current) { setError(userFacingMessage(reason, "提示暂不可读取，原答案保留。")); if (reason instanceof OpeningApiError && reason.status === 409 && level < 4) setHintUnavailable(true); }
    } finally { inFlight.current = false; setPending(false); setHintPending(false); }
  }
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!ready || restoring || restoreFailed || draftConflict || !context.courseId || inFlight.current || context.status === "completed") return;
    inFlight.current = true; setPending(true); setError("");
    submission.current ??= createInlineAttemptSubmission({ activityId: context.id, courseId: context.courseId, blockId, contentVersion: context.contentVersion, sourceIds: context.sourceIds, prompt, skillLabel: skillLabel.trim(), answer, ...(photoCapacityReached ? {} : photoWorkSource(photo)) }, client, { preparation: preparedCheckpoint.current, onCheckpoint: publishSubmission });
    try {
      const result = await submission.current.submit();
      if (!mounted.current || currentScope.current.courseId !== context.courseId || currentScope.current.prompt !== prompt) return;
      const observation = restoredSubmission.current ? await readInlineAttemptObservationHead(result.observation.id, client) : result.observation;
      if (!mounted.current || currentScope.current.courseId !== context.courseId || currentScope.current.prompt !== prompt) return;
      if (!observation) { setUnavailable(true); setError("这条作答记录已撤回，无法继续核对。"); return; }
      successfulInteractionHaptic();
      setRecorded(observation); setAttempt(result.attempt); setChecked(Boolean(observation.referenceCheck));
      setAutoGrade(!restoredSubmission.current && !observation.aiEvaluation);
      context.onObservationReady?.(blockId, observation);
      context.onAttemptReady?.(blockId, result.attempt);
    } catch (reason) {
      if (!mounted.current || currentScope.current.courseId !== context.courseId || currentScope.current.prompt !== prompt) return;
      if (isWorkSourceRejection(reason)) {
        const released = submission.current!.release();
        submission.current = null;
        restoredSubmission.current = false;
        preparedCheckpoint.current = released.preparation;
        preparation.current = createInlineAttemptPreparation(released.preparation.input, client, { checkpoint: released.preparation, onCheckpoint: prepared });
        if (released.attempt) setAttempt(released.attempt);
        onDraftChange({ ...draftFields(latestDraft.current), preparation: released.preparation });
        setError(`${reason instanceof Error ? reason.message : "照片未通过检查。"} 可以改页码、换照片或移除照片后再提交。`);
      } else setError(reason instanceof OpeningApiError && reason.status === 409 ? "学习内容或记录已更新，原答案和提交请求已保留。请重新读取活动或原课程学习记录后再确认。" : userFacingMessage(reason, "答案保存未确认，可用相同请求重新确认。"));
    }
    finally { inFlight.current = false; setPending(false); }
  }
  async function compare(choice: "match" | "mismatch") {
    if (context.status === "completed" || !recorded || recorded.aiEvaluation || !answerKey?.referenceSourceId || inFlight.current || checked || rereadNeeded) return;
    const targetRecordId = recorded.id;
    const intent = selfCompareRevisionIntentKey(targetRecordId, choice, null);
    if (revision.current?.intent !== intent) revision.current = { intent, clientKey: `teaching-compare:${safeRandomUUID()}` };
    const input = buildSelfCompareRevision({ observation: recorded, referenceSourceId: answerKey.referenceSourceId, choice, clientKey: revision.current.clientKey });
    if (!input) return;
    inFlight.current = true; setPending(true); setError("");
    try {
      const result = await client.reviseObservation(input);
      if (!mounted.current || currentRecordId.current !== targetRecordId) return;
      if (result.observation) {
        updatedObservation(result.observation);
        setChecked(true);
      } else {
        setError("核对结果尚未确认，请重新读取核对记录。");
        setRereadNeeded(true);
      }
    } catch (reason) {
      if (!mounted.current || currentRecordId.current !== targetRecordId) return;
      const failure = referenceCheckFailure(reason);
      setError(failure.message); setRereadNeeded(true);
      if (failure.kind === "unavailable") setUnavailable(true);
    }
    finally { inFlight.current = false; if (mounted.current) setPending(false); }
  }
  function updatedObservation(observation: LearningObservation) {
    currentRecordId.current = observation.id;
    setAutoGrade(false); setRecorded(observation); setChecked(Boolean(observation.referenceCheck));
    context.onObservationReady?.(blockId, observation);
  }
  async function rereadComparison() {
    if (!recorded || inFlight.current) return;
    inFlight.current = true; setPending(true); setError("");
    try {
      const head = await readInlineAttemptObservationHead(recorded.id, client);
      if (!mounted.current || currentRecordId.current !== recorded.id) return;
      if (!head) { setUnavailable(true); setError("这条作答记录已撤回，无法继续核对。"); return; }
      updatedObservation(head);
      setRereadNeeded(false); revision.current = null;
    } catch (reason) {
      const failure = referenceCheckFailure(reason); setError(failure.message);
      if (failure.kind === "unavailable") setUnavailable(true);
    } finally { inFlight.current = false; setPending(false); }
  }

  if (unavailable) return <p role="alert" className="mt-3 text-xs text-danger">{error || "本条作答记录已不可用，请重新读取活动。"}</p>;
  // A learner-initiated level-one receipt with no ladder stage records a voluntary exit.
  const verificationExit = hints.find(({ level, exposureReceipt }) => level === 1
    && exposureReceipt.hintStage === null && exposureReceipt.initiatedBy === "user");
  const reserved = attempt?.reservedRetestQualification != null;
  const nextHint = answerKey || (recorded ? reserved : verificationExit) ? null
    : recorded ? 4 : Math.min(4, 1 + hints.reduce((level, hint) => Math.max(level, hint.level), 0)) as TeachingHintLevel;
  const stage = hintPending ? "hint" : recorded ? checked ? "next" : "feedback"
    : pending && submission.current ? "submit" : hints.length ? "hint" : context.stage ?? "attempt";
  const assessed = Boolean(recorded?.aiEvaluation || recorded?.serverEvaluation);
  const feedbackVerdict = assessed ? recorded!.outcome : "unverified";
  const answerLocked = !ready || Boolean(draftConflict) || pending || Boolean(submission.current) || context.status === "completed";
  return <div className="mt-3 space-y-3 border-t border-line pt-3" data-inline-attempt={blockId}>
    <LessonFlow phase={stage}>
    {attempt?.reservedRetestQualification && !attempt.reservedRetestQualification.eligible ? <div role="status" className="space-y-1 rounded-lg bg-surface-2 p-3 text-xs text-text-2">
      <p>本题仅作教学练习，暂不能计作独立复测；判对也不代表已掌握。</p>
      <details><summary className="cursor-pointer">为什么不能独立复测？</summary><ul className="mt-2 list-disc space-y-1 pl-4">
        {attempt.reservedRetestQualification.reasons.map(reason => <li key={reason.code}>{reason.message}</li>)}
      </ul></details>
      {hints.length || answerKey ? <p>已查看的提示或答案也不能作为独立作答的证据。</p> : null}
    </div> : null}
    {!context.courseId && context.status !== "completed" ? <div className="space-y-2"><p role="status" className="text-xs text-text-2">正在准备本次学习…</p>{error ? <button type="button" className={ui.secondary} disabled={pending} onClick={() => void bindCourse()}>{studentCopy.retry}</button> : null}</div> : null}
    {ready && restoring ? <p role="status" className="text-xs text-text-2">正在恢复已保存的作答…</p> : restoreFailed ? <button type="button" className={ui.secondary} onClick={() => setRestoreRetry(value => value + 1)}>重新读取已保存的作答</button> : !recorded && context.status === "completed" ? <p className="text-xs text-text-2">本题没有可恢复的已提交作答。{initialDraft?.answer ? "本页保留的答案尚未确认保存：" : ""}{initialDraft?.answer ? <span className="block whitespace-pre-wrap">{initialDraft.answer}</span> : null}</p> : !recorded ? <form className="space-y-2" onKeyDown={event => {
      if (event.key !== "Enter") return;
      if (event.nativeEvent.isComposing || event.keyCode === 229) return;
      if ((event.ctrlKey || event.metaKey) && event.target instanceof HTMLTextAreaElement) {
        event.preventDefault(); event.currentTarget.requestSubmit();
      }
    }} onSubmit={(event) => { void submit(event); }}>
      {draftConflict ? <div role="status" className="space-y-1 text-xs text-warn"><p>{draftConflict === "course_changed" ? "此答案提交时所属课程已改变。原答案和提交请求已保留为只读，请到原课程的学习记录核实保存结果。" : "当前题目与之前作答的题目不一致。原答案已保留为只读，请重新读取活动，再继续作答。"}</p><p className="whitespace-pre-wrap">原题目：{initialDraft?.prompt}</p></div> : null}
      {restoredSubmission.current && !draftConflict ? <p role="status" className="text-xs text-text-2">已恢复上次提交的原答案。请重新确认保存结果，再继续查看参考；会沿用原来的作答记录。</p> : null}
      {diagnostics || !skillLabel.trim() || skillEditorOpen ? <details open={skillEditorOpen || !skillLabel.trim()} onToggle={event => setSkillEditorOpen(event.currentTarget.open)}>
        <summary className="cursor-pointer py-1 text-xs text-text-3 focus-visible:ring-2 focus-visible:ring-focus-ring">{skillLabel.trim() ? "修正记录的技能" : "选择记录的技能"}</summary>
        <div className="space-y-2 pt-2">
          <label className="block text-xs text-text-2">记录的技能<input className={`mt-1 ${ui.input}`} list={skillListId} placeholder={prompt.trim()} value={skillLabel} maxLength={200} disabled={!ready || Boolean(draftConflict) || pending || Boolean(submission.current) || Boolean(preparation.current)} onChange={(event) => { skillEdited.current = true; setSkillLabel(event.target.value); persistDraft({ answer, skillLabel: event.target.value, prompt, photo }); }} /></label>
          <datalist id={skillListId}>{skillOptions.map((label) => <option key={label} value={label} />)}</datalist>
          {skillReuseHint ? <p className="text-xs leading-6 text-warn" role="status">与已有技能「{skillReuseHint}」仅空白/全半角/大小写不同。建议复用该名称以便摘要归并；不会自动改写你的输入。<button type="button" className="ml-2 font-medium text-accent underline" disabled={!ready || Boolean(draftConflict) || pending || Boolean(submission.current) || Boolean(preparation.current)} onClick={() => { skillEdited.current = true; setSkillLabel(skillReuseHint); persistDraft({ answer, skillLabel: skillReuseHint, prompt, photo }); }}>使用「{skillReuseHint}」</button></p> : null}
        </div>
      </details> : null}
      <div className="flex items-center justify-between gap-2">
        <p className="text-xs font-medium text-text-2">我的解答</p>
        <span className="hidden items-center gap-1 text-xs text-text-3 sm:inline-flex">
          <kbd aria-hidden="true" className="kbd-cap">Ctrl</kbd>
          <kbd aria-hidden="true" className="kbd-cap">↵</kbd>
          <span>提交</span>
        </span>
      </div>
      <InlineAnswerInput interaction={context.interaction} value={answer} disabled={answerLocked} onChange={value => { setAnswer(value); persistDraft({ answer: value, skillLabel, prompt, photo }); }} />
      {photoCapacityReached && !recorded ? <p role="status" className="text-xs text-text-3">这道题关联的资料已达上限，暂时不能附照片，可以用文字作答。</p> : null}
      {photoVisible ? <>
        <AiGradingPhotoFields sources={photoSources} value={photo} disabled={answerLocked} onRefresh={() => void loadSources(() => mounted.current)}
          onChange={next => { setPhoto(next); persistDraft({ answer, skillLabel, prompt, photo: next }); }} />
        {sourcesUnavailable && !submission.current ? <p role="status" className="text-xs text-warn">暂时读不到作答照片列表，可以稍后点“刷新文件”再试；文字答案照常可以提交。</p> : null}
      </> : null}
      <StageActionBar stage={pending && submission.current ? "processing" : error ? "failed" : "draft"}
        message={pending && submission.current ? "正在保存原答案…" : undefined}
        primary={{ type: "submit", label: draftConflict ? "原答案已保留（只读）" : submission.current ? "重新确认原答案已保存" : studentCopy.submit,
          disabled: !ready || Boolean(draftConflict) || pending || !context.courseId || !skillLabel.trim() || (!answer.trim() && (!photo.workSourceId || photoCapacityReached)) || context.status === "completed" }} />
    </form> : <FeedbackPanel
      verdict={feedbackVerdict}
      title={feedbackVerdict === "correct" ? "这道题答对了" : feedbackVerdict === "incorrect" ? "这一步还可以改进" : studentCopy.saved}
      evidence={recorded.aiEvaluation ? "批改结果已记录，可以查看评分要点，或纠正不准确的判断。" : canGradeObservation(recorded) ? "答案保存后可自动批改，也可以手动记录自己的判断。" : checked ? "已保留你的核对结果，尚未经独立评分。" : "先对照参考，再记录自己的判断。"}
    >
      <LearnerStatePanel observation={recorded} />
      {context.status !== "completed" && (canGradeObservation(recorded) || recorded.aiEvaluation) ? <ObservationRevisionCard explicitRegradeHandled record={recorded} autoGrade={autoGrade} gradingPhoto={submission.current && !photoCapacityReached && photo.workSourceId ? photo : undefined} completionAction={context.completionAction}
        onUpdated={observation => { revisionReturnedHead.current = true; updatedObservation(observation); }} onChanged={() => {
          // Successful edits already returned the current head. Only withdrawal or
          // unavailability needs a read; a second read could overwrite a later edit.
          if (revisionReturnedHead.current) { revisionReturnedHead.current = false; return; }
          void rereadComparison();
        }} />
        : <>
          <div className="space-y-1.5 rounded-ctl border border-line bg-surface/85 p-3.5 shadow-card reduced-transparency:bg-surface">
            <p className="text-xs font-medium text-text-2">{studentCopy.originalAnswer}</p>
            <p className="whitespace-pre-wrap text-sm leading-7 text-text">{recorded.answer}</p>
          </div>
          <AiGradingResult record={recorded} />
        </>}
      {context.status !== "completed" && context.explicitRegrade
        && context.explicitRegrade.snapshot.expectedHead === recorded.id
        && context.explicitRegrade.snapshot.rootObservationId === (recorded.rootObservationId ?? recorded.id)
        ? <ExplicitRegradeControl owner={context.explicitRegrade} disabled={pending || rereadNeeded} />
        : context.status !== "completed" && !context.explicitRegrade
          ? <ExplicitRegradeHttpOwner key={recorded.id} observationId={recorded.id} disabled={pending || rereadNeeded} onSettled={() => void rereadComparison()} /> : null}
      {context.status !== "completed" && !canGradeObservation(recorded) && !recorded.aiEvaluation && canCompleteObservation(recorded) ? <StageActionBar stage={observationStage(recorded)} primary={context.completionAction} /> : null}
      {answerKey ? <div className="rounded-card border border-line-strong bg-surface/90 p-4 shadow-card reduced-transparency:bg-surface motion-safe:animate-enter motion-reduce:animate-none"><p className="mb-2 text-xs font-medium text-text-2">参考答案 · 请自行核对</p>{answerKey.answer ? <LearningProse text={answerKey.answer} /> : <p className="text-xs text-text-3">这道题没有紧接的参考答案，已保留未核对记录。</p>}</div> : reserved ? null : <p className="text-xs text-text-2">{studentCopy.referenceAvailable}</p>}
      {context.status !== "completed" && !assessed && !checked && !rereadNeeded && answerKey?.answer && answerKey.referenceSourceId ? <div className="flex flex-wrap gap-2"><button type="button" className={`${ui.secondary} hover:border-accent/45 hover:bg-accent-soft/75 reduced-transparency:hover:bg-accent-soft hover:text-accent`} disabled={pending} onClick={() => { void compare("match"); }}>我答对了</button><button type="button" className={`${ui.secondary} hover:border-danger/45 hover:bg-danger-soft/75 reduced-transparency:hover:bg-danger-soft hover:text-danger`} disabled={pending} onClick={() => { void compare("mismatch"); }}>我答错了</button><button type="button" className={ui.quiet} disabled={pending} onClick={() => setChecked(true)}>暂不核对，保留未核对记录</button></div> : null}
      {rereadNeeded ? <button type="button" className={ui.secondary} disabled={pending} onClick={() => { void rereadComparison(); }}>重新读取核对记录</button> : null}
      {!assessed && answerKey?.answer && !answerKey.referenceSourceId ? <p className="text-xs text-text-2">参考答案缺少出处，暂时无法判断对错。你的原答案已保留。</p> : null}
      {checked && !assessed ? <p role="status" className="rounded-ctl border border-line bg-surface/75 px-3 py-2 text-xs leading-6 text-text-2 reduced-transparency:bg-surface">{recorded.outcome === "correct" ? "已保存你自对照后的正确判断，仍未经独立评分。" : recorded.outcome === "incorrect" ? "已记录需要复查，后续可安排复测。" : "已保留未核对记录。"}</p> : null}
    </FeedbackPanel>}
    {verificationExit ? <p role="status" className="rounded-lg bg-surface-2 p-3 text-xs leading-6 text-text-2">{verificationExit.text}</p> : null}
    {!restoring && !restoreFailed && !draftConflict && !unavailable ? attempt ? <HintLadder
      stage={stage}
      scaffoldMode={context.learnerFocus?.scaffoldPolicy?.mode}
      scaffoldReinstated={context.learnerFocus?.scaffoldPolicy?.reinstatedByRecentErrors}
      delivered={hints.filter(hint => hint.level < 4 && hint !== verificationExit).map(hint => ({ id: hint.exposureReceipt.id, label: TEACHING_HINT_LABELS[hint.level], text: hint.text }))}
      next={nextHint ? { label: TEACHING_HINT_LABELS[nextHint], pending: hintPending,
        disabled: pending || hintRestoring || Boolean(hintRestoreError) || !recorded && (nextHint === 4 || Boolean(submission.current) || hintUnavailable || context.status === "completed"),
        blockedReason: !recorded && submission.current ? "先确认原答案的保存结果，再继续查看提示。" : !recorded && nextHint === 4 ? studentCopy.referenceGate : hintUnavailable && !recorded ? "此版提示不可用；仍可提交作答。" : undefined,
        request: () => { void readHint(nextHint); } } : undefined} />
      : context.status !== "completed" && !submission.current ? <button type="button" className={ui.secondary} disabled={!ready || pending || !context.courseId || !skillLabel.trim()} onClick={() => { void prepare(); }}>{pending ? "正在准备本题…" : preparation.current ? studentCopy.retry : studentCopy.prepare}</button> : null : null}
    {hintRestoring ? <p role="status" className="text-xs text-text-2">正在读取已查看的提示…</p> : hintRestoreError ? <div className="space-y-1"><p role="status" className="text-xs text-warn">{hintRestoreError}</p><button type="button" className={ui.quiet} onClick={() => setHintRestoreRetry(value => value + 1)}>重新读取已查看的提示</button></div> : null}
    {error ? <p role="alert" className="rounded-ctl border border-danger/30 bg-danger-soft/75 px-3 py-2 text-xs font-medium leading-6 text-danger reduced-transparency:bg-danger-soft motion-safe:animate-shake motion-reduce:animate-none">{error}</p> : null}
    </LessonFlow>
  </div>;
}
