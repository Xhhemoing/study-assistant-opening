"use client";

import { safeRandomUUID } from "../../../lib/client-crypto";
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import type { LearningAttempt, LearningObservation, MatrixExerciseInput, MatrixExerciseSpec, SourceRecord } from "@aistudy/contracts";
import { matrixExerciseSkillLabel, matrixExerciseStem } from "@aistudy/domain";
import { createOpeningLearningClient } from "../client/learning-client";
import { useDiagnosticsEnabled } from "../settings/appearance-preferences";
import { LearningEvidenceEligibilityDetails } from "./eligibility-details";
import { PracticeDraftRecovery, PracticeDraftShelf } from "./practice-draft-recovery";
import { assertPracticeAttempt, practiceScope, readPracticeDraft, readPracticeRecord, restoredPracticeAssistance, runPracticeRequest, usePracticeDraft, type PracticeContinuity, type PracticeDraft } from "./practice-draft";
import { raiseAssistanceOnly, isAssistanceAllowed } from "./reference-check";
import { userFacingMessage } from "../../../lib/user-facing-error";

type Key = MatrixExerciseSpec["exerciseKey"];
const KEYS: Key[] = ["dimensions", "addition", "scalar", "multiplication"];
const reasonText: Record<string, string> = {
  ambiguous_input: "答案格式无法识别，请按示例使用数组格式。",
  unsupported_number: "只支持整数或带引号的分数；分母不能为零。",
  resource_limit: "答案超出本题可处理范围。",
  missing_or_unsupported_spec: "这道题暂时不能自动批改，可以在课程历史里自己对照。",
  version_changed: "材料或题目已更新，请重新读取后作答。",
  spec_identity_mismatch: "这道题已更新，这次没有自动批改。",
};

/** Built-in deterministic questions use the same session/attempt/observation history as ordinary work. */
type Props = { courseId: string; initialKey?: Key; initialVariant?: number; syncVariantInUrl?: boolean; onRecorded: () => void } & (
  | { sources: SourceRecord[]; onBack: () => void; boundExercise?: undefined; boundSourceAvailable?: undefined }
  | { boundExercise: MatrixExerciseInput; boundSourceAvailable: boolean; sources?: undefined; onBack?: undefined }
);
export function MatrixExerciseForm(props: Props) {
  const scope = matrixScope(props.courseId, props.boundExercise);
  if (props.boundExercise) return <BoundMatrixEntry key={scope} {...props} />;
  return <MatrixController key={scope} scope={scope} {...props} />;
}

function matrixScope(courseId: string, exercise?: MatrixExerciseInput) {
  return practiceScope(courseId, "matrix", undefined, undefined, undefined, exercise);
}

function replaceMatrixVariant(variant: number) {
  const url = new URL(window.location.href);
  const value = String(variant);
  if (url.searchParams.get("variant") === value) return;
  url.searchParams.set("variant", value);
  window.history.replaceState(null, "", url);
}

function BoundMatrixEntry(props: Extract<Props, { boundExercise: MatrixExerciseInput }>) {
  const [variant, setVariant] = useState(props.boundExercise.variant);
  const exercise = useMemo(() => ({ ...props.boundExercise, variant }), [props.boundExercise, variant]);
  const scope = matrixScope(props.courseId, exercise);
  function switchVariant(nextVariant: number) {
    replaceMatrixVariant(nextVariant);
    setVariant(nextVariant);
  }
  return <MatrixController key={scope} {...props} boundExercise={exercise} scope={scope} onSwitchVariant={switchVariant} />;
}

type ControllerProps = Props & { scope: string; onSwitchVariant?: (variant: number) => void };

function MatrixController(props: ControllerProps) {
  const { boundExercise, courseId, scope } = props;
  const targetScopeFor = useCallback((saved: PracticeDraft) => boundExercise
    ? matrixScope(courseId, { ...boundExercise, variant: saved.fields.matrixVariant })
    : scope, [boundExercise, courseId, scope]);
  const continuity = usePracticeDraft(scope, {
    matrixKey: props.boundExercise?.exerciseKey ?? props.initialKey ?? "multiplication",
    matrixVariant: props.boundExercise?.variant ?? props.initialVariant ?? 0,
    sourceId: props.boundExercise?.sourceId ?? "",
  }, undefined, boundExercise ? targetScopeFor : undefined);
  const checkedLinkedDraft = useRef(false);
  useEffect(() => {
    if (!props.boundExercise || !continuity.ready || checkedLinkedDraft.current) return;
    checkedLinkedDraft.current = true;
    const variant = props.boundExercise.variant;
    if (continuity.draft.fields.matrixVariant === variant) return;
    // Older linked collections kept follow-up variants alongside the original.
    const linked = continuity.drafts.find(draft => draft.fields.matrixVariant === variant);
    if (linked) continuity.restore(linked.id);
  }, [props.boundExercise, continuity]);
  function restoreDraft(saved: PracticeDraft) {
    const { matrixVariant } = saved.fields;
    if (!continuity.restore(saved.id, targetScopeFor(saved))) return;
    if (props.onSwitchVariant) props.onSwitchVariant(matrixVariant);
    else if (props.syncVariantInUrl || props.initialVariant !== undefined) replaceMatrixVariant(matrixVariant);
  }
  return <div className="space-y-3"><MatrixForm key={continuity.draft.id} {...props} continuity={continuity} />
    <PracticeDraftShelf continuity={continuity} allowAnother={!props.boundExercise} onRestore={restoreDraft} />
  </div>;
}
function MatrixForm({ courseId, sources, onRecorded, onBack, initialKey, initialVariant, boundExercise, boundSourceAvailable, scope, continuity, onSwitchVariant }: ControllerProps & { continuity: PracticeContinuity }) {
  const diagnostics = useDiagnosticsEnabled();
  const client = useMemo(() => createOpeningLearningClient(), []);
  const { draft, patch, ready, storageWarning, requireSaved } = continuity;
  const [restored, setRestored] = useState(Boolean(draft.start || draft.attemptId || draft.submission));
  const { matrixKey: key, matrixVariant: variant, sourceId, answer, assistance, deliveredAssistance } = draft.fields;
  const setKey = (matrixKey: Key) => patch({ fields: { matrixKey } });
  const setSourceId = (value: string) => patch({ fields: { sourceId: value } });
  const setAnswer = (value: string) => patch({ fields: { answer: value } });
  const setAssistance = (value: LearningObservation["assistance"]) => patch({ fields: { assistance: raiseAssistanceOnly(value, deliveredAssistance) } });
  const [attempt, setAttempt] = useState<LearningAttempt | null>(null);
  const [record, setRecord] = useState<LearningObservation | null>(null);
  const [pending, setPending] = useState(false);
  const pendingRef = useRef(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const sourceUnavailable = boundExercise !== undefined && !boundSourceAvailable;

  async function acceptAttempt(next: LearningAttempt, expectedRequestKey: string) {
    if (!next.matrixExercise) throw new Error("矩阵题目暂不可用，答案已保留。");
    const checkpoint = readPracticeDraft(scope, null, draft.id) ?? draft;
    assertPracticeAttempt(checkpoint, next, expectedRequestKey);
    patch({ attemptId: next.id });
    const state = await readPracticeRecord(client, courseId, next, checkpoint.observationId);
    if (readPracticeDraft(scope, null, draft.id)?.attemptId !== next.id || readPracticeDraft(scope, null, draft.id)?.start?.clientKey !== expectedRequestKey) return;
    setAttempt(next); setRecord(state.observation); setRestored(false);
    patch(current => ({ observationId: state.observation?.id ?? null, fields: {
      ...restoredPracticeAssistance(current.fields, state.deliveredAssistance),
    } }));
  }
  async function start(event?: FormEvent) {
    event?.preventDefault();
    if (pendingRef.current || !ready || sourceUnavailable || (!draft.start && !sourceId)) return;
    pendingRef.current = true;
    const request = patch(current => ({ start: current.start ?? { sessionId: null, clientKey: `matrix-start:${safeRandomUUID()}`, createInput: null,
      sessionInput: { courseId, sourceIds: [sourceId], skillLabel: matrixExerciseSkillLabel(key) } } })).start!;
    setPending(true); setError("");
    try {
      requireSaved();
      const next = await runPracticeRequest(`${scope}:start:${request.clientKey}`, async () => {
        if (!request.sessionId) {
          if (!request.sessionInput) throw new Error("练习暂时无法读取，答案已保留。");
          request.sessionId = (await client.createSession(request.sessionInput)).id;
          patch({ start: request });
          requireSaved();
        }
        request.createInput ??= { sessionId: request.sessionId, clientKey: request.clientKey, matrixExercise: { sourceId, exerciseKey: key, variant } };
        patch({ start: request });
        requireSaved();
        const created = await client.createAttempt(request.createInput);
        assertPracticeAttempt(readPracticeDraft(scope, null, draft.id) ?? draft, created, request.clientKey);
        patch({ attemptId: created.id });
        return created;
      });
      await acceptAttempt(next, request.clientKey);
    } catch (reason) { setRestored(true); setError(userFacingMessage(reason, "暂时无法恢复练习，答案已保留")); }
    finally { pendingRef.current = false; setPending(false); }
  }
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!attempt || pendingRef.current) return;
    pendingRef.current = true;
    const submission = patch(current => ({ submission: current.submission ?? { attemptId: attempt.id, input: { clientKey: `matrix-answer:${safeRandomUUID()}`, answer,
      assistance: raiseAssistanceOnly(assistance, deliveredAssistance), outcome: "unverified" as const, verdictSource: "self_report" as const } } })).submission!;
    setPending(true); setError("");
    try {
      if (draft.submission) {
        const existing = await readPracticeRecord(client, courseId, attempt, draft.observationId);
        if (existing.observation) { setRecord(existing.observation); onRecorded(); return; }
      }
      requireSaved();
      const next = await runPracticeRequest(`${scope}:submit:${submission.input.clientKey}`, () => client.submitAttempt(submission.attemptId, submission.input));
      if (readPracticeDraft(scope, null, draft.id)?.attemptId !== submission.attemptId) { onRecorded(); return; }
      patch({ observationId: next.id });
      const state = await readPracticeRecord(client, courseId, { ...attempt, observationId: next.id });
      if (readPracticeDraft(scope, null, draft.id)?.attemptId !== submission.attemptId) { onRecorded(); return; }
      if (!state.observation) throw new Error("答案已保存，暂时无法读取结果，请保留答案后重试。");
      setRecord(state.observation); onRecorded();
    } catch (reason) { setError(userFacingMessage(reason, "保存失败，原答案已锁定，请重试同一次保存")); }
    finally { pendingRef.current = false; setPending(false); }
  }
  async function dispute() {
    if (!record || pendingRef.current) return;
    pendingRef.current = true;
    const disputeKey = draft.disputeKey ?? `matrix-dispute:${safeRandomUUID()}`;
    patch({ disputeKey });
    setPending(true); setError("");
    try {
      requireSaved();
      const next = await client.reviseObservation({ rootObservationId: record.rootObservationId ?? record.id,
        revisesObservationId: record.id, expectedHead: record.id, clientKey: disputeKey, revisionKind: "replace",
        reason: "学生对内置矩阵题自动评价有异议，请重新评分。",
        replacement: { answer: record.answer, outcome: "unverified", assistance: record.assistance, verdictSource: "self_report", referenceSourceId: null } });
      if (next.observation) {
        if (readPracticeDraft(scope, null, draft.id)?.attemptId !== record.attemptId) { onRecorded(); return; }
        patch({ observationId: next.observation.id });
        const history = await client.getObservationHistory(next.observation.id);
        const head = history.revisions.find(row => row.id === history.headObservationId);
        if (!head || head.revisionKind === "retract") throw new Error("记录已更新，请到课程历史核对。");
        setRecord(head);
      }
      setMessage("已记录你的异议，可在课程历史中更正结果。"); onRecorded();
    } catch (reason) { setError(userFacingMessage(reason, "无法保存异议，请刷新课程历史核对")); }
    finally { pendingRef.current = false; setPending(false); }
  }
  function nextQuestion() {
    const nextVariant = (variant + 1) % 9;
    if (!onSwitchVariant) {
      continuity.startAnother({ sourceId, matrixKey: key, matrixVariant: nextVariant });
      return;
    }
    try { requireSaved(); onSwitchVariant(nextVariant); }
    catch (reason) { setError(userFacingMessage(reason, "草稿未切换，原答案已保留")); }
  }
  return <fieldset disabled={!ready} aria-busy={!ready} className="space-y-3 border-t border-line pt-4">
    {!ready ? <p className="text-sm text-text-3" role="status">正在恢复矩阵练习…</p> : null}
    <div className="flex flex-wrap items-center justify-between gap-2"><h3 className="text-sm font-semibold text-text">内置矩阵练习</h3>
      {onBack ? <button type="button" disabled={pending} onClick={onBack} className="rounded border border-line px-3 py-2 text-sm">返回普通练习</button> : null}</div>
    {ready && ((initialKey && key !== initialKey) || (initialVariant !== undefined && variant !== initialVariant)) ? <p className="text-xs text-text-2" role="status">已恢复此前的{matrixExerciseSkillLabel(key)}第 {variant + 1} 组练习，可以接着作答。</p> : null}
    <p className="text-xs text-text-3">本次题组：{variant + 1}</p>
    <p className="text-xs leading-6 text-text-3">这是内置矩阵练习，提交后会自动计算并批改。</p>
    {storageWarning ? <p className="text-xs text-warn" role="status">答案暂时只在当前页面保留，刷新前请先复制。</p> : null}
    {sourceUnavailable ? <p className="text-sm text-danger" role="alert">原课程材料暂不可用。可以返回课程核对材料，已有答案仍保留。</p> : null}
    {restored ? <PracticeDraftRecovery courseId={courseId} answer={answer} pending={pending} resumeDisabled={sourceUnavailable} onResume={() => void start()} /> : !attempt ? <form onSubmit={start} className="space-y-3">
      {boundExercise ? <p className="text-sm text-text-2">{matrixExerciseSkillLabel(key)}</p> : <>
        <label className="block text-sm">题型<select value={key} disabled={pending} onChange={event => setKey(event.target.value as Key)} className="ml-2 rounded border border-line bg-surface px-3 py-2">
        {KEYS.map(value => <option key={value} value={value}>{matrixExerciseSkillLabel(value)}</option>)}</select></label>
        <label className="block text-sm">关联材料<select required value={sourceId} disabled={pending} onChange={event => setSourceId(event.target.value)} className="ml-2 max-w-full rounded border border-line bg-surface px-3 py-2">
          <option value="">选择可用课程材料</option>{sources?.map(source => <option key={source.id} value={source.id}>{source.name}</option>)}</select></label>
        {sources?.length === 0 ? <p className="text-xs text-warn">请先添加并完成解析一份材料，再开始内置练习。</p> : null}
      </>}
      <button disabled={pending || sourceUnavailable || !sourceId} className="rounded bg-ink px-3 py-2 text-sm text-on-ink disabled:opacity-50">{pending ? "正在开始…" : "开始矩阵练习"}</button>
    </form> : record ? <div className="space-y-3" role="status">
      <p className="text-sm font-medium">{record.serverEvaluation
        ? record.serverEvaluation.decision === "correct" ? "精确核算：本次答案正确" : record.serverEvaluation.decision === "incorrect" ? "精确核算：本次答案有误" : "本次未能自动判定"
        : "本次作答尚未评分"}</p>
      {record.serverEvaluation?.decision === "abstain" ? <p className="text-xs text-warn">{reasonText[record.serverEvaluation.reasonCodes[0] ?? ""] ?? "请保留答案并到课程历史中手动核对。"}</p> : null}
      <p className="whitespace-pre-wrap break-words text-sm text-text-2">原答案：{record.answer}</p>
      <p className="text-xs text-text-3">本次结果只覆盖这道题；重复同题的已知反馈也会计入帮助，不代表掌握或延迟学习效果。</p>
      {diagnostics && record.eligibility ? <LearningEvidenceEligibilityDetails eligibility={record.eligibility} /> : null}
      {message ? <p className="text-xs text-text-2">{message}</p> : null}
      <div className="flex flex-wrap gap-2">{record.serverEvaluation ? <button type="button" disabled={pending} onClick={() => void dispute()} className="rounded border border-line px-3 py-2 text-sm">判错了</button> : null}
        <button type="button" disabled={pending} onClick={nextQuestion} className="rounded bg-ink px-3 py-2 text-sm text-on-ink">换一道题</button></div>
    </div> : <form onSubmit={submit} className="space-y-3">
      <p className="whitespace-pre-wrap break-words rounded border border-line bg-bg px-3 py-3 text-sm leading-7">{matrixExerciseStem(attempt.matrixExercise!)}</p>
      <label className="block text-sm">我的答案<textarea required maxLength={2000} rows={3} value={answer} disabled={pending || Boolean(draft.submission)} onChange={event => setAnswer(event.target.value)} className="mt-1 w-full rounded border border-line bg-surface px-3 py-2" /></label>
      <label className="block text-sm">本次帮助<select required value={assistance} disabled={pending || Boolean(draft.submission)} onChange={event => setAssistance(event.target.value as LearningObservation["assistance"])} className="ml-2 rounded border border-line bg-surface px-3 py-2">
        <option value="unknown" disabled={!isAssistanceAllowed("unknown", deliveredAssistance)}>尚未确认</option><option value="independent" disabled={!isAssistanceAllowed("independent", deliveredAssistance)}>独立作答</option><option value="hinted" disabled={!isAssistanceAllowed("hinted", deliveredAssistance)}>使用了提示</option><option value="revealed">看过答案或解析</option></select></label>
      <button disabled={pending || !answer.trim()} className="rounded bg-ink px-3 py-2 text-sm text-on-ink disabled:opacity-50">{pending ? "正在保存…" : draft.submission ? "重试保存同一答案" : "保存并核算"}</button>
    </form>}
    {error ? <p role="alert" className="text-sm text-danger">{error}</p> : null}
  </fieldset>;
}
