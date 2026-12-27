"use client";

import { safeRandomUUID } from "../../../lib/client-crypto";
import { TransitionLink as Link } from "../v3/motion/view-transition";
import { createCourseRouteClient } from "../courses/course-route-client";
import { useCallback, useEffect, useId, useMemo, useRef, useState, type FormEvent } from "react";
import type { LearningAttempt, LearningObservation, MatrixExerciseInput, MatrixExerciseSpec, SourceRecord } from "@aistudy/contracts";
import { coordinateReview, coordinateReviewQuestion, matrixExerciseSkillLabel, matrixExerciseStem, readPointCoordinates } from "@aistudy/domain";
import { createOpeningLearningClient } from "../client/learning-client";
import { PracticeStudyBinding } from "../assistant/current-study-context";
import { useDiagnosticsEnabled } from "../settings/appearance-preferences";
import { LearningEvidenceEligibilityDetails } from "./eligibility-details";
import { expectedMatrixShape, parseDisplayMatrix, parseMatrixInput } from "./matrix-input";
import { MatrixGrid, MatrixStemView } from "./matrix-math";
import { PracticeDraftRecovery, PracticeDraftShelf } from "./practice-draft-recovery";
import { assertPracticeAttempt, practiceScope, readPracticeDraft, readPracticeRecord, restoredPracticeAssistance, runPracticeRequest, usePracticeDraft, type PracticeContinuity, type PracticeDraft } from "./practice-draft";
import { raiseAssistanceOnly, isAssistanceAllowed } from "./reference-check";
import { userFacingMessage } from "../../../lib/user-facing-error";

type Key = MatrixExerciseSpec["exerciseKey"];
const KEYS: Key[] = ["dimensions", "addition", "scalar", "multiplication", "nearest"];
const reasonText: Record<string, string> = {
  ambiguous_input: "没能读出矩阵。请用空格分隔同一行的数字，每行写完后换行。",
  unsupported_number: "只支持整数、小数或分数（如 1/2）；分母不能为零。",
  matrix_shape_mismatch: "行列数与题目要求的结果不一致。",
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
  const task = exercise?.retestId ? {retestId:exercise.retestId, skillLabel:matrixExerciseSkillLabel(exercise.exerciseKey), prompt:""} : undefined;
  return practiceScope(courseId, "matrix", task, undefined, undefined, exercise);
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
  const setKey = (matrixKey: Key) => patch({ fields: { matrixKey, ...(matrixKey === "nearest" ? { matrixVariant: 0 } : {}) } });
  const setSourceId = (value: string) => patch({ fields: { sourceId: value } });
  const setAnswer = (value: string) => {
    patch({ fields: { answer: value } });
    setError("");
  };
  const setAssistance = (value: LearningObservation["assistance"]) => patch({ fields: { assistance: raiseAssistanceOnly(value, deliveredAssistance) } });
  const effectiveAssistance = raiseAssistanceOnly(assistance, deliveredAssistance);
  const answerId = useId();
  const answerHelpId = useId();
  const assistanceId = useId();
  const assistanceHelpId = useId();
  const [attempt, setAttempt] = useState<LearningAttempt | null>(null);
  const [record, setRecord] = useState<LearningObservation | null>(null);
  const review = record ? coordinateReview(record) : undefined;
  const work = review?.work;
  const issue = work?.issue;
  const [pending, setPending] = useState(false);
  const pendingRef = useRef(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const sourceUnavailable = boundExercise !== undefined && !boundSourceAvailable;
  const retestId = boundExercise?.retestId;
  const [scheduled, setScheduled] = useState("");
  async function schedule(observationId: string) {
    if (pendingRef.current) return;
    pendingRef.current = true;
    setPending(true); setError("");
    try {
      const receipt = await createCourseRouteClient().scheduleRetest(courseId, {kind:"matrix", observationId});
      setScheduled(receipt.taskStatus === "pending" && ["accepted","in_progress"].includes(receipt.retestStatus)
        ? "新题将在 " + new Date(receipt.notBeforeAt).toLocaleString("zh-CN", {month:"long",day:"numeric",hour:"2-digit",minute:"2-digit"}) + " 开放。"
        : "这次复习已结束，未重复安排。");
    } catch (reason) { setError(userFacingMessage(reason,"没有安排成功，请检查复习设置。")); }
    finally { pendingRef.current=false; setPending(false); }
  }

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
        request.createInput ??= { sessionId: request.sessionId, clientKey: request.clientKey, matrixExercise: boundExercise ?? { sourceId, exerciseKey: key, variant } };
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
    if (key === "nearest" && !readPointCoordinates(answer)) {
      setError("请在最后一行写一个结果，例如“结果：(x, y)”。分数用斜线表示，分母不能为零。前面的推导可以保留。");
      return;
    }
    let submitAnswer = answer;
    if (key !== "nearest" && !draft.submission) {
      const parsed = parseMatrixInput(key, answer);
      if (!parsed.ok) {
        setError(parsed.error);
        return;
      }
      submitAnswer = parsed.canonical;
    }
    pendingRef.current = true;
    setPending(true); setError("");
    try {
      // Freeze one canonical value in both places so recovery retries the exact same request.
      const submission = patch(current => current.submission ? {} : {
        fields: { answer: submitAnswer },
        submission: {
          attemptId: attempt.id,
          input: {
            clientKey: `matrix-answer:${safeRandomUUID()}`, answer: submitAnswer,
            ...(retestId ? { retestId } : {}), assistance: effectiveAssistance,
            outcome: "unverified" as const, verdictSource: "self_report" as const,
          },
        },
      }).submission!;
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
    const nextVariant = (variant + (key === "nearest" ? 3 : 1)) % 9;
    if (!onSwitchVariant) {
      continuity.startAnother({ sourceId, matrixKey: key, matrixVariant: nextVariant });
      return;
    }
    try { requireSaved(); onSwitchVariant(nextVariant); }
    catch (reason) { setError(userFacingMessage(reason, "草稿未切换，原答案已保留")); }
  }
  const resumeQuery = new URLSearchParams(retestId ? { retest: retestId } : { mode: "matrix", exercise: key, variant: String(variant) });
  if (boundExercise && !retestId) {
    resumeQuery.set("sourceId", boundExercise.sourceId);
    if (boundExercise.sourceVersion !== undefined) resumeQuery.set("sourceVersion", String(boundExercise.sourceVersion));
  }
  const expectedShape = attempt?.matrixExercise ? expectedMatrixShape(attempt.matrixExercise) : null;
  const parsedPreview = key !== "nearest" && answer.trim() ? parseMatrixInput(key, answer) : null;
  const resultMatrix = record && key !== "nearest" ? parseDisplayMatrix(key, record.answer) : null;
  const displayedAnswer = draft.submission && parsedPreview?.ok && parsedPreview.cells
    ? parsedPreview.cells.map(row => row.join(" ")).join("\n") : answer;
  const shapeMismatch = Boolean(expectedShape && record?.serverEvaluation?.reasonCodes[0] === "matrix_shape_mismatch");
  const answerHelpText = key === "dimensions"
    ? "先写行数，再写列数，中间留一个空格。"
    : "同一行的数字用空格隔开，写完一行按回车。分数可写成 1/2。";
  const assistanceHelpText = {
    revealed: "看过答案或解析，这次只记为练习。",
    hinted: "看过提示，这次只记为练习。",
    independent: "如果看过这道题的反馈，请按实际情况选择。",
    unknown: "不确定也能交卷，这次不会自动算作独立完成。",
  }[effectiveAssistance];
  return <fieldset disabled={!ready} aria-busy={!ready} className="min-w-0 max-w-full space-y-3 border-t border-line pt-4">
    <PracticeStudyBinding courseId={courseId} attempt={attempt} observationId={record?.id}
      returnTo={`/opening/courses/${courseId}/study?${resumeQuery}`} retest={Boolean(retestId && !record)} />
    {!ready ? <p className="text-sm text-text-3" role="status">正在恢复矩阵练习…</p> : null}
    <div className="flex flex-wrap items-center justify-between gap-2"><h3 className="text-sm font-semibold text-text">{key === "nearest" ? "平面上的最近点" : "内置矩阵练习"}</h3>
      {onBack ? <button type="button" disabled={pending} onClick={onBack} className="rounded border border-line px-3 py-2 text-sm">返回普通练习</button> : null}</div>
    {ready && ((initialKey && key !== initialKey) || (initialVariant !== undefined && variant !== initialVariant)) ? <p className="text-xs text-text-2" role="status">已恢复此前的{matrixExerciseSkillLabel(key)}第 {variant + 1} 组练习，可以接着作答。</p> : null}
    {key === "nearest" ? <p className="text-sm leading-6 text-text-2">可以先写推导，最后一行单独写 (x, y)。有多个坐标时，用“结果：”标出最终一组。每行写一步，提交后会核对坐标和能识别的等式。想重新推导，可以另起一行写“重算”，再从头写起。</p> : <>
      <p className="text-xs text-text-3">本次题组：{variant + 1}</p>
      <p className="text-xs leading-6 text-text-3">这是内置矩阵练习，提交后会自动计算并批改。</p></>}
    {storageWarning ? <p className="text-xs text-warn" role="status">答案暂时只在当前页面保留，刷新前请先复制。</p> : null}
    {sourceUnavailable ? <p className="text-sm text-danger" role="alert">原课程材料暂不可用。可以返回课程核对材料，已有答案仍保留。</p> : null}
    {restored ? <PracticeDraftRecovery courseId={courseId} answer={answer} recorded={Boolean(draft.observationId)} pending={pending} resumeDisabled={sourceUnavailable} onResume={() => void start()} /> : !attempt ? <form onSubmit={start} className="space-y-3">
      {boundExercise ? key !== "nearest" && <p className="text-sm text-text-2">{matrixExerciseSkillLabel(key)}</p> : <>
        <label className="flex flex-col gap-1 text-sm sm:flex-row sm:items-center sm:gap-2">题型<select value={key} disabled={pending} onChange={event => setKey(event.target.value as Key)} className="w-full min-w-0 max-w-full rounded border border-line bg-surface px-3 py-2 sm:w-auto">
        {KEYS.map(value => <option key={value} value={value}>{matrixExerciseSkillLabel(value)}</option>)}</select></label>
        <label className="flex flex-col gap-1 text-sm sm:flex-row sm:items-center sm:gap-2">关联材料<select required value={sourceId} disabled={pending} onChange={event => setSourceId(event.target.value)} className="w-full min-w-0 max-w-full rounded border border-line bg-surface px-3 py-2 sm:w-auto">
          <option value="">选择可用课程材料</option>{sources?.map(source => <option key={source.id} value={source.id}>{source.name}</option>)}</select></label>
        {sources?.length === 0 ? <p className="text-xs text-warn">请先添加并完成解析一份材料，再开始内置练习。</p> : null}
      </>}
      <button disabled={pending || sourceUnavailable || !sourceId} className="rounded bg-ink px-3 py-2 text-sm text-on-ink disabled:opacity-50">{pending ? "正在开始…" : key === "nearest" ? "开始作答" : "开始矩阵练习"}</button>
    </form> : record ? <div className="space-y-3" role="status">
      <p className="text-sm font-medium">{issue ? (work?.coordinatesCorrect ? "坐标正确，推导中有一处需要先改" : "坐标有误，先看推导里的一步")
        : record.serverEvaluation
        ? record.serverEvaluation.decision === "correct" ? "精确核算：本次答案正确" : record.serverEvaluation.decision === "incorrect" ? "精确核算：本次答案有误" : "本次未能自动判定"
        : "本次作答尚未评分"}</p>
      {record.serverEvaluation?.decision === "abstain" ? <p className="text-xs text-warn">{reasonText[record.serverEvaluation.reasonCodes[0] ?? ""] ?? "请保留答案并到课程历史中手动核对。"}</p> : null}
      {shapeMismatch && expectedShape ? <p className="text-xs text-danger">行列数不正确，本题结果应为 {expectedShape.rows} 行 × {expectedShape.cols} 列。</p> : null}
      {issue ? <div className="space-y-1">
        <p className="text-sm">我的原稿</p>
        <ol className="list-decimal space-y-1 pl-7 text-sm leading-6 marker:text-text-3">
          {record.answer.split(/\r\n?|\n/u).map((line, index) => <li key={index} className="whitespace-pre-wrap break-words">
            {index + 1 === issue.line ? <mark className="rounded bg-warn/15 px-1 font-semibold text-text">{line}</mark> : line}
          </li>)}
        </ol>
        <p className="text-sm leading-6">{work?.checked ? "前面有 " + work.checked + " 行等式算对了。" : ""}
          {review && coordinateReviewQuestion(review.finding, work)}</p>
        {!retestId && <button type="button" disabled={pending} className="rounded bg-ink px-3 py-2 text-sm text-on-ink"
          onClick={() => continuity.startAnother({ sourceId, matrixKey: key, matrixVariant: variant, answer: record.answer,
            assistance: raiseAssistanceOnly(record.assistance, "hinted"), deliveredAssistance: record.assistance === "revealed" ? "revealed" : "hinted" })}>
          保留原稿，重新修改</button>}
      </div> : resultMatrix ? <div className="space-y-1.5">
        {key === "dimensions" ? <p>你的答案是 {resultMatrix[0]![0]} 行 {resultMatrix[0]![1]} 列。</p>
          : <div className="max-w-full overflow-x-auto"><MatrixGrid rows={resultMatrix} caption={`已提交的 ${resultMatrix.length} 行 ${resultMatrix[0]?.length ?? 0} 列矩阵答案`} /></div>}
        <details className="text-xs text-text-2"><summary className="cursor-pointer py-2">查看提交内容</summary>
          <p className="whitespace-pre-wrap break-words">原答案：{record.answer}</p></details>
      </div> : <p className="whitespace-pre-wrap break-words text-sm text-text-2">原答案：{record.answer}</p>}
      <p className="text-sm text-text-2">{record.eligibility?.independentAttempt === "yes" ? "这次是独立作答。" : record.eligibility?.independentAttempt === "no"
        ? "这次有过帮助或看过同题反馈，不计为独立完成。" : "这次是否独立完成还不能确认。"}
        {!issue && work ? "核对了 " + work.checked + " 行等式，计算一致。" + review?.finding + "。" :
          record.serverEvaluation?.decision === "correct" ? key === "nearest" ? "坐标正确。推导过程没有自动评分。" : "结果正确，单凭答案还看不出用了什么方法。" : ""}
        <Link href={`/opening/courses/${courseId}?tab=records#course-learning-records`} className="ml-2 underline">查看作答记录</Link></p>
      {!issue && key === "nearest" && record.serverEvaluation?.decision === "incorrect" ? <p className="text-sm leading-6">
        {(review && coordinateReviewQuestion(review.finding)) ?? "先把你写的点代回路线，再检查有没有更近的点。"}</p> : null}
      {key === "nearest" && variant % 3 !== 2 && record.serverEvaluation && record.serverEvaluation.decision !== "abstain" && !message ?
        scheduled ? <p className="text-sm">{scheduled}<Link className="underline" href="/opening/review?tab=retests">查看复习安排</Link></p>
        : <button type="button" disabled={pending} onClick={() => void schedule(record.id)} className="rounded bg-ink px-3 py-2 text-sm text-on-ink">
          {retestId ? "5 天后再换个条件" : "2 天后独立做一道新题"}</button> : null}
      {diagnostics && record.eligibility ? <LearningEvidenceEligibilityDetails eligibility={record.eligibility} /> : null}
      {message ? <p className="text-xs text-text-2">{message}</p> : null}
      <div className="flex flex-wrap gap-2">{record.serverEvaluation ? <button type="button" disabled={pending} onClick={() => void dispute()} className="rounded border border-line px-3 py-2 text-sm">判错了</button> : null}
        {!retestId && <button type="button" disabled={pending} onClick={nextQuestion} className="rounded border border-line px-3 py-2 text-sm">换一道题</button>}</div>
    </div> : <form onSubmit={submit} className="min-w-0 max-w-full space-y-3">
      {key === "nearest"
        ? <p className="whitespace-pre-wrap break-words rounded border border-line bg-bg px-3 py-3 text-sm leading-7">{matrixExerciseStem(attempt.matrixExercise!)}</p>
        : <MatrixStemView spec={attempt.matrixExercise!} />}
      {key === "nearest" && deliveredAssistance !== "none" && <p className="text-sm text-text-2">原稿已保存。你可以接着改，这次会记为用过帮助。</p>}
      <div className="space-y-1.5">
        <label htmlFor={answerId} className="block text-sm">{key === "nearest" ? "我的思路和答案" : "我的答案"}</label>
        {key !== "nearest" ? <p id={answerHelpId} className="text-xs leading-5 text-text-3">{answerHelpText}</p> : null}
        <textarea id={answerId} required maxLength={2000} rows={key === "nearest" ? 5 : 3} value={displayedAnswer} spellCheck={false}
          aria-describedby={key !== "nearest" ? answerHelpId : undefined}
          aria-invalid={parsedPreview !== null && !parsedPreview.ok ? true : undefined}
          placeholder={key === "dimensions" ? "行数 列数" : key === "nearest" ? undefined : "1 -2\n3/2 4"}
          disabled={pending || Boolean(draft.submission)} onChange={event => setAnswer(event.target.value)}
          className={`w-full rounded border border-line bg-surface px-3 py-2 text-base sm:text-sm ${key === "nearest" ? "" : "font-mono tabular-nums"}`} />
        {parsedPreview ? <div aria-live="polite" className="min-w-0 max-w-full text-xs">
          {!parsedPreview.ok ? error === parsedPreview.error ? null : <p className="text-danger">{parsedPreview.error}</p>
            : parsedPreview.cells && parsedPreview.rows && parsedPreview.cols ? <div className="flex flex-wrap items-center gap-3 overflow-x-auto rounded border border-line/70 bg-bg/60 px-2.5 py-2">
              {key === "dimensions"
                ? <span className="text-text-2">识别为：{parsedPreview.cells[0]?.[0]} 行 {parsedPreview.cells[0]?.[1]} 列</span>
                : <>
                    <MatrixGrid rows={parsedPreview.cells} caption={`答案预览，${parsedPreview.rows} 行 ${parsedPreview.cols} 列`} />
                    <span className={expectedShape && (parsedPreview.rows !== expectedShape.rows || parsedPreview.cols !== expectedShape.cols) ? "text-warn" : "text-text-3"}>
                      {expectedShape && (parsedPreview.rows !== expectedShape.rows || parsedPreview.cols !== expectedShape.cols)
                        ? `当前为 ${parsedPreview.rows}×${parsedPreview.cols}，本题结果应为 ${expectedShape.rows}×${expectedShape.cols}`
                        : `识别为 ${parsedPreview.rows}×${parsedPreview.cols}`}
                    </span>
                  </>}
            </div> : null}
        </div> : null}
      </div>
      <div className="space-y-1">
        <div className="flex flex-col gap-1 text-sm sm:flex-row sm:items-center sm:gap-2">
          <label htmlFor={assistanceId}>这道题看过提示或答案吗？</label>
          <select id={assistanceId} required value={effectiveAssistance} aria-describedby={assistanceHelpId} disabled={pending || Boolean(draft.submission)} onChange={event => setAssistance(event.target.value as LearningObservation["assistance"])} className="min-h-11 w-full min-w-0 max-w-full rounded border border-line bg-surface px-3 py-2 text-base sm:w-auto sm:text-sm">
            <option value="unknown" disabled={!isAssistanceAllowed("unknown", deliveredAssistance)}>不确定</option>
            <option value="independent" disabled={!isAssistanceAllowed("independent", deliveredAssistance)}>没看过，独立作答</option>
            <option value="hinted" disabled={!isAssistanceAllowed("hinted", deliveredAssistance)}>看过提示</option>
            <option value="revealed">看过答案或解析</option>
          </select>
        </div>
        <p id={assistanceHelpId} className="text-xs leading-5 text-text-3">{assistanceHelpText}</p>
      </div>
      <button disabled={pending || !answer.trim()} className="min-h-11 rounded bg-ink px-3 py-2 text-sm text-on-ink disabled:opacity-50">{pending ? "正在保存…" : draft.submission ? "重试保存同一答案" : "保存并核算"}</button>
    </form>}
    {error ? <p role="alert" className="text-sm text-danger">{error}
      {record && key === "nearest" ? <Link className="ml-2 underline" href="/opening/settings">查看账号的补测建议设置</Link> : null}</p> : null}
  </fieldset>;
}
