/**
 * span adapter for the v2 study session. It owns every span API shape and durable request identity,
 * and reuses the legacy span helpers so both UIs submit the same answer and pick the same problem.
 */
import { safeRandomUUID } from "../../../../lib/client-crypto";
import { z } from "zod";
import { successfulInteractionHaptic } from "../../design/haptics";
import { learningAttemptSchema, type LearningAttempt, type LearningObservation, type SpanHintLevel, type SpanLessonSnapshot } from "@aistudy/contracts";
import { spanModeForIntent } from "@aistudy/domain";
import { createOpeningLearningClient } from "../../client/learning-client";
import { createOpeningApi, resolveUploadPutUrl } from "../../client/api";
import { createUploadClient } from "../../inbox/upload-client";
import { putPrivateBytes } from "../../inbox/put-private";
import { getVerifiedSessionIdentity } from "../../../auth/session-identity";
import { verifyUploadIdentity } from "../../inbox/upload-identity";
import { SpanLessonRequestError, spanLessonRequest, type SpanLessonDetails } from "../../teaching/span/span-session-client";
import { nextSpanHintLevel, requestSpanHint, SPAN_HINT_LABELS } from "../../teaching/span/span-hint-client";
import { spanProblemText } from "../../teaching/span/span-problem-text";
import { isSpanReservedProblemId, readSpanDraftAnswer, SPAN_FEEDBACK_LABELS, updateSpanDraftAnswer, type SpanDraftAnswer } from "../../teaching/span/span-answer";
import { readSpanNextResult, readSpanPrerequisiteReturnResult } from "../../teaching/span/span-next-action-control";
import { spanPracticeScope, spanScaffoldPolicyFromObservations, spanStartsWithHint } from "../../teaching/span/span-practice";
import { spanPresentationSchema } from "../../teaching/span/use-span-presentation";
import { spanTargetedExplanationText, spanPrerequisiteExplanationText } from "../../teaching/span/span-targeted-explanation";
import { spanLessonMoves, spanLessonProblemId, spanPracticeMoveId, spanRepairStage } from "../../teaching/span/span-lesson-moves";
import { spanDiagnosticNextStep } from "../../teaching/span/span-diagnostic";
import { acknowledgeStudyExposure } from "../../assistant/study-exposure-ack";
import { emptyPracticeDraft, initializePracticeDraft, patchPracticeDraft, readPracticeDraft, assertPracticeDraftSaved, switchPracticeDraft } from "../../learning/practice-draft-storage";
import { assertPracticeAttempt, readPracticeRecord } from "../../learning/practice-draft";
import type { HelpState, NextAction, PhotoState, PreAnswerConfidence, StepResult, StudySessionPort, StudySessionView, StudyStep } from "../model";

const SKILL = "线性组合与 span";
type Move = ReturnType<typeof spanLessonMoves>[number];

type Save = (intent: SpanLessonSnapshot["intent"], move: string, status: "active" | "paused" | "completed") => Promise<boolean>;

const presentationSchema = spanPresentationSchema;
export function adaptSpanLearn(raw: unknown, move: Move, estimateMinutes: number | null, focus?: string): StudyStep {
  const { problem, solution } = presentationSchema.parse(raw);
  const [v, w] = problem.vectors, u = problem.target;
  const vec = (values: string[]) => `\\begin{pmatrix}${values.join("\\\\")}\\end{pmatrix}`;
  const body = [
    spanProblemText(problem).chinese,
    "span 是所有 $\\alpha v+\\beta w$ 的集合。先写出向量等式，再让每一个坐标同时成立：",
    `$$\\alpha${vec(v)}+\\beta${vec(w)}=${vec(u)}$$`,
    solution.kind === "unique" ? `本例 $\\alpha=${solution.coefficients[0]}$，$\\beta=${solution.coefficients[1]}$。把系数代回每个坐标逐一核对。` : "",
  ].filter(Boolean).join("\n\n");
  return { kind: "learn", id: move.id, title: move.presentation.instructions, body, focus, estimateMinutes };
}

export function adaptSpanResult(record: LearningObservation, grading?: string): StepResult {
  const decision = record.serverEvaluation?.decision;
  const outcome = decision === "correct" || decision === "incorrect" ? decision
    : grading === "queued" || grading === "grading" ? "pending" : grading === "needs_manual" ? "needs_manual" : "unknown";
  const reason = record.serverEvaluation?.reasonCodes[0];
  return { outcome, assistance: record.assistance, detail: reason ? SPAN_FEEDBACK_LABELS[reason] : undefined };
}

export function adaptSpanDiagnosticResult(record: LearningObservation, attempt: LearningAttempt): StepResult {
  return { ...adaptSpanResult(record), nextStep: spanDiagnosticNextStep(record, attempt) ?? undefined };
}

/** Hints shown are only those the server already released; the next level follows the legacy ladder. */
export function adaptSpanHelp(level: HelpState["level"], hints: { level: SpanHintLevel; text: string }[], answered: boolean, sealed: boolean): HelpState {
  const next = nextSpanHintLevel(hints);
  const blockedReason = next === 4 && !answered ? "先提交自己的答案，再看完整示范。" : sealed && !answered ? "先确认原答案已保存，再继续看提示。" : undefined;
  return {
    level,
    hints: hints.map(hint => ({ level: hint.level, label: SPAN_HINT_LABELS[hint.level], text: hint.text })),
    next: next && !blockedReason ? { level: next, label: SPAN_HINT_LABELS[next] } : null,
    blockedReason,
  };
}

export function adaptSpanNext(raw: unknown, courseId: string): NextAction {
  const next = readSpanNextResult(raw, courseId);
  return next.kind === "ready" ? { href: next.href, label: next.label, alternatives: [] }
    : { href: next.primary.href, label: next.primary.label, notice: next.message, choiceReason: next.reason, alternatives: next.secondary ? [next.secondary] : [] };
}

/** Membership plus the key fields the learner filled, at most 200 characters. */
export function spanAnswerSummary(answer: Partial<SpanDraftAnswer>): string | undefined {
  const [alpha, beta] = answer.coefficients ?? ["", ""];
  const text = [answer.membership === "in_span" ? "属于 span" : answer.membership === "not_in_span" ? "不属于 span" : "",
    alpha || beta ? `α = ${alpha || "未填"}，β = ${beta || "未填"}` : "",
    answer.coordinateChecks?.some(Boolean) ? `代回后各坐标 ${answer.coordinateChecks.map(value => value || "未填").join(", ")}` : "",
    answer.membership === "not_in_span" && answer.noSolutionWitness?.some(Boolean)
      ? `矛盾坐标 ${answer.noSolutionWitness.map(value => value || "未填").join(", ")}` : ""].filter(Boolean).join("；");
  const characters = Array.from(text);
  return !text ? undefined : characters.length > 200 ? `${characters.slice(0, 199).join("")}…` : text;
}

function strongest(...levels: (HelpState["level"] | undefined)[]): HelpState["level"] {
  return levels.includes("revealed") ? "revealed" : levels.includes("hinted") ? "hinted" : "none";
}

export function createSpanStudySession(details: SpanLessonDetails, save: Save, options: { photoEnabled?: boolean; newEvidenceEventId?: string } = {}): StudySessionPort & {
  currentWork(): { attempt: LearningAttempt; record: LearningObservation | null } | null;
} {
  if (details.executionUnavailable || details.originChange || details.repair && details.prerequisiteRepair) throw new Error("当前学习仅可回看历史或暂停。");
  const session = details.session!;
  const sourceId = session.sourceIds[0];
  const mode = spanModeForIntent(session.intent);
  const repair = details.repair;
  const prerequisite = details.prerequisiteRepair;
  const bounded = Boolean(repair || prerequisite);
  const protocol = prerequisite ? { prerequisiteRepairVersion: prerequisite.version } : repair ? { repairVersion: repair.version } : {};
  const namespace = prerequisite ? `span-prerequisite:${session.activityId}:v${prerequisite.version}` : repair ? `span-repair:${session.activityId}:v${repair.version}` : "";
  const repairStage = bounded ? spanRepairStage(session.moveId) : null;
  const moves = spanLessonMoves(mode, bounded);
  const retestId = session.retestId ? details.continuityRetestId ?? session.retestId : undefined;
  const index = session.retestId ? moves.length - 1 : moves.findIndex(move => move.id === session.moveId);
  const move = moves[index];
  // Repair scopes are stage identities, never client-selected problem identities.
  const problemId = bounded ? `${prerequisite ? "span-prerequisite" : "span-repair"}:v${prerequisite?.version ?? repair!.version}:${repairStage ?? "unavailable"}` : move && index > 0 ? spanLessonProblemId(mode, index, moves.length) : null;
  const position = { index: Math.max(0, index), total: moves.length };
  const budgetMinutes = session.intent.timeBudgetMinutes;
  const client = createOpeningLearningClient();
  const evidence = details.intentEvent?.signals.some(signal => signal === "guessed" || signal === "copied_answer") ? details.intentEvent : null;
  const evidenceId = problemId === "reserved:auto" && !retestId ? options.newEvidenceEventId ?? evidence?.id : undefined;
  const scope = spanPracticeScope(session.courseId, retestId, evidenceId, session.activityId, problemId ?? undefined);
  const storage = () => window.sessionStorage;
  const draft = () => readPracticeDraft(scope, storage());
  const update = (change: Parameters<typeof patchPracticeDraft>[2]) => {
    const next = patchPracticeDraft(scope, {}, change, storage()).draft; assertPracticeDraftSaved(scope); return next;
  };

  let view: StudySessionView;
  let attempt: LearningAttempt | null = null;
  let record: LearningObservation | null = null;
  let originalAnswer: string | undefined;
  let hints: { level: SpanHintLevel; text: string }[] = [];
  let delivered: HelpState["level"] = "none";
  let photo: PhotoState | null = options.photoEnabled ? { status: "none" } : null;
  // Kept out of the shared draft schema: an unsent choice is lost on refresh and never follows a redo or variant.
  let confidence: { attemptId: string; value: PreAnswerConfidence } | null = null;
  const chosenConfidence = () => confidence && confidence.attemptId === attempt?.id ? confidence.value : null;
  const variantOrigin = () => draft()?.start?.clientKey.startsWith("span-variant:") ? draft()!.start!.clientKey.slice("span-variant:".length) : null;
  const correctedRedo = () => Boolean(!bounded && record && attempt && adaptSpanResult(record).outcome === "correct"
    && session.intent.purpose === "self_study" && !retestId && !variantOrigin()
    && (draft()?.start?.clientKey.startsWith("span-redo:") || details.attempts.some(row => row.id !== attempt!.id
      && row.itemVersionId === attempt!.itemVersionId && details.observations.some(observation => observation.attemptId === row.id && observation.serverEvaluation?.decision === "incorrect"))));

  const blockedView = (step: StudyStep, blocked: string): StudySessionView =>
    (view = { step, position, help: adaptSpanHelp("none", [], false, false), answer: {}, sealed: false, blocked, result: null, next: null, photo: null, budgetMinutes });
  function refresh(next: NextAction | null = view?.next ?? null): StudySessionView {
    const current = draft();
    const sealed = Boolean(current?.submission);
    const help = retestId && !record ? { level: delivered, hints: [], next: null } : adaptSpanHelp(delivered, hints, Boolean(record), sealed);
    // After the first answer this tab's sealed request is shown, otherwise the value the server saved; a skipped choice shows nothing.
    const savedConfidence = sealed ? current?.submission?.input.preAnswerConfidence : attempt?.preAnswerConfidence;
    const answer = readSpanDraftAnswer(current?.fields.answer ?? "");
    const result = record ? (attempt ? adaptSpanDiagnosticResult(record, attempt) : adaptSpanResult(record)) : null;
    if (bounded && result && record && attempt) {
      // Help is an actual delivered fact, not a claim that this or an external prerequisite is mastered.
      const evaluation = record.serverEvaluation;
      const exact = evaluation?.evaluatorVersion === "span-exact-v1" && evaluation.attemptId === attempt.id
        && evaluation.itemVersionId === attempt.itemVersionId && evaluation.problemId === attempt.problemId;
      if (!exact || result.outcome === "correct" && !evaluation.coreEvidenceComplete) result.outcome = "unknown";
      result.assistance = delivered === "revealed" || record.assistance === "revealed" ? "revealed"
        : delivered === "hinted" || record.assistance === "hinted" ? "hinted" : record.assistance;
      const helpFact = result.assistance === "independent" ? "未使用帮助" : result.assistance === "hinted" ? "使用过提示" : result.assistance === "revealed" ? "看过完整示范" : "帮助情况待确认";
      if (prerequisite && repairStage === "confirmation") delete result.nextStep;
      const boundary = prerequisite ? repairStage === "confirmation"
        ? "本块到此为止，可在确认结果后返回原要求；尚未正确仍如实保留，不代表先修已修复或已经掌握。"
        : "只记录本次变式结果；完整正确后才可明确发放新题确认，不代表先修已修复或已经掌握。"
        : "只记录本题结果，不代表已掌握或外部先修已修复。";
      result.detail = `${repairStage === "confirmation" ? "本次新题确认" : "本次变式"}：${result.outcome === "correct" ? "答案正确" : result.outcome === "incorrect" ? "尚未正确" : "证据不足，待核对"}；${helpFact}。${boundary}`;
    }
    const original = originalAnswer ?? current?.submission?.input.answer ?? record?.answer;
    view = { ...view, help, answer,
      answerSummary: original ? spanAnswerSummary(readSpanDraftAnswer(original)) ?? Array.from(original).slice(0, 200).join("") : undefined,
      assistance: bounded || sealed || record ? undefined : current?.fields.assistance,
      sealed, result, next, photo,
      confidence: sealed || record ? savedConfidence ? { value: savedConfidence, locked: true } : undefined
        : { value: chosenConfidence(), locked: false },
      canPracticeVariant: correctedRedo(),
      primaryActionLabel: !record && attempt?.spanValidation?.reasonCode === "restored_identity_unverified" ? "提交答案（稍后核对）"
        : prerequisite && record ? repairStage === "variant" && result?.outcome === "correct" ? "发放新题确认"
        : prerequisite && repairStage === "confirmation" && (result?.outcome === "correct" || result?.outcome === "incorrect") ? "返回原要求" : undefined : undefined,
      blocked: prerequisite && repairStage === "confirmation" && record && result?.outcome !== "correct" && result?.outcome !== "incorrect" ? "本次评价尚未确认，原答案与位置保留；请重新读取或核对课程记录。" : view?.blocked,
      canRedo: !view.blocked && (!next || Boolean(next.choiceReason)) && Boolean(bounded ? repairStage === "variant" && record && result?.outcome !== "correct"
        : record && adaptSpanResult(record).outcome !== "correct" && !retestId && !photo?.workSource
          && !current?.submission?.input.workSource && !current?.start?.clientKey.startsWith("span-redo:")) };
    return view;
  }

  async function requestNext(): Promise<StudySessionView> {
    try {
      const raw = await spanLessonRequest("/api/opening/teaching/span/next", z.unknown(), { method: "POST", body: JSON.stringify({ activityId: session.activityId,
        expectedRevision: session.revision, observationId: record!.id, clientKey: `span-next:${session.activityId}:${session.revision}:${record!.id}` }) });
      return refresh(adaptSpanNext(raw, session.courseId));
    } catch (reason) {
      if (!(reason instanceof SpanLessonRequestError) || reason.status !== 409) throw reason;
      view = { ...view, blocked: reason.message, next: null, canRedo: false, help: { ...view.help, next: null } };
      return view;
    }
  }

  const attemptSourceFor = (current: LearningAttempt) => current.contextAnchor?.sourceId ?? current.sourceIds[0];
  async function loadQuestion(): Promise<StudySessionView> {
    const step: StudyStep = { kind: "question", id: session.activityId, title: SKILL, prompt: "", purpose: retestId ? "retest" : "practice", estimateMinutes: details.estimateMinutes ?? null, photo: Boolean(options.photoEnabled), coordinates: 0 };
    if (!sourceId) return blockedView(step, "这节课的资料暂时不可用，请先到课程页恢复资料。");
    const scaffoldMode = spanScaffoldPolicyFromObservations(details.observations).mode;
    if (!readPracticeDraft(scope, storage())) {
      initializePracticeDraft(emptyPracticeDraft(scope, { sourceId, spanProblemId: problemId!, skillLabel: SKILL,
        assistance: !bounded && !retestId && spanStartsWithHint(problemId!, session.intent, details.executionPhase ?? undefined, scaffoldMode) ? "hinted" : "independent" }));
    }
    const restored = bounded ? undefined : [...details.attempts]
      .filter(row => !evidenceId || !isSpanReservedProblemId(row.spanExercise?.id) || (evidence && evidence.id === evidenceId && row.startedAt >= evidence.createdAt))
      .sort((a, b) => b.historyRevision - a.historyRevision || b.startedAt.localeCompare(a.startedAt))
      .find(row => problemId === "reserved:auto" ? isSpanReservedProblemId(row.spanExercise?.id) && !row.spanPracticeOriginAttemptId : row.spanExercise?.id === problemId);
    const known = draft()!.attemptId;
    const issuedVariant = !retestId && problemId !== "reserved:auto" && restored && !known && !draft()?.start ? restored.spanPracticeOriginAttemptId ? restored : details.attempts
      .filter(row => row.sessionId === session.sessionId && row.spanPracticeOriginAttemptId === restored.id)
      .sort((a, b) => b.historyRevision - a.historyRevision)[0] : undefined;
    if (issuedVariant) update({ start: { clientKey: `span-variant:${issuedVariant.spanPracticeOriginAttemptId}`, sessionId: session.sessionId,
      sessionInput: { courseId: session.courseId, activityId: session.activityId, sourceIds: [sourceId], skillLabel: SKILL }, createInput: null } });
    let created = false;
    if (bounded) {
      if ((prerequisite ?? repair)!.status !== "ready" || repairStage !== "variant" && repairStage !== "confirmation") throw new Error("本题步骤暂不可发题，原草稿保留。");
      // Re-read the semantic issuer even on refresh: it restores exactly the server-bound stage attempt.
      // Never guess the stage from a generated problem name or accept a local draft as authority.
      attempt = await spanLessonRequest("/api/opening/teaching/span/reserved", learningAttemptSchema, { method: "POST", body: JSON.stringify({
        activityId: session.activityId, ...protocol, expectedRevision: session.revision, stage: repairStage,
        clientKey: `${namespace}:${repairStage}` }) });
    }
    else if (known) attempt = (await client.getAttemptContext(known)).attempt;
    else if (issuedVariant) attempt = issuedVariant;
    else if (restored && !draft()?.start?.clientKey.startsWith("span-redo:") && !variantOrigin()) attempt = restored;
    else {
      created = true;
      const start = update(current => ({ start: current.start ?? { clientKey: `span-start:${safeRandomUUID()}`, sessionId: session.sessionId,
        sessionInput: { courseId: session.courseId, activityId: session.activityId, sourceIds: [sourceId], skillLabel: SKILL }, createInput: null } })).start!;
      if (!start.clientKey.startsWith("span-redo:") && !variantOrigin()) await spanLessonRequest("/api/opening/teaching/span/session", z.unknown(), { method: "POST",
        body: JSON.stringify({ sessionId: session.sessionId, intent: session.intent, clientKey: start.clientKey, moveId: spanPracticeMoveId(session.intent.purpose, problemId!), ...(session.retestId ? { retestId: session.retestId } : {}) }) });
      attempt = variantOrigin()
        ? await spanLessonRequest("/api/opening/teaching/span/reserved", learningAttemptSchema, { method: "POST", body: JSON.stringify({ sessionId: session.sessionId, sourceId, clientKey: start.clientKey, mode, afterAttemptId: variantOrigin() }) })
        : start.clientKey.startsWith("span-redo:") ? await client.createAttempt(start.createInput!) : problemId === "reserved:auto"
        ? await spanLessonRequest("/api/opening/teaching/span/reserved", learningAttemptSchema, { method: "POST", body: JSON.stringify({ sessionId: session.sessionId, sourceId, clientKey: start.clientKey, mode }) })
        : await client.createAttempt({ sessionId: session.sessionId, clientKey: start.clientKey, spanExercise: { sourceId, problemId: problemId!, version: 1 } });
    }
    const current = attempt;
    if (current.courseId !== session.courseId || current.sessionId !== session.sessionId || !current.spanExercise) throw new Error("原题身份已变化，请重新读取。");
    if (bounded && known && known !== current.id) {
      // Another tab may have explicitly authorized a retry. Preserve the old sealed draft;
      // adopt only the current server-issued attempt, never transplant its submission.
      const previous = draft()!;
      const next = emptyPracticeDraft(scope, { sourceId: attemptSourceFor(current), spanProblemId: current.spanExercise.id, skillLabel: SKILL, assistance: "independent" });
      switchPracticeDraft(scope, previous.id, next, storage());
    } else if (known) assertPracticeAttempt(draft()!, current);
    const attemptSource = current.contextAnchor?.sourceId ?? current.sourceIds[0];
    if (!attemptSource || !current.sourceIds.includes(attemptSource)) throw new Error("原题关联资料暂时无法核实。");
    update(previous => ({ attemptId: current.id,
      start: previous.start?.createInput ? previous.start : { clientKey: previous.start?.clientKey ?? `span-restored:${current.id}`, sessionId: session.sessionId,
        sessionInput: { courseId: session.courseId, activityId: session.activityId, sourceIds: [attemptSource], skillLabel: SKILL },
        createInput: { sessionId: session.sessionId, clientKey: previous.start?.clientKey ?? `span-restored:${current.id}`,
          spanExercise: { sourceId: attemptSource, problemId: current.spanExercise!.id, version: Number(current.spanExercise!.version) } } },
      fields: { spanProblemId: current.spanExercise!.id, spanVersion: Number(current.spanExercise!.version), sourceId: attemptSource } }));

    const state = await readPracticeRecord(client, session.courseId, current, draft()!.observationId);
    record = state.observation;
    originalAnswer = state.originalObservation?.answer;
    if (record?.answer && !draft()!.fields.answer) update({ fields: { answer: record.answer } });
    // Only replay levels the server already released for this attempt (legacy rule). Faded examples
    // open with hint 1 unless the learner is consolidating.
    const levels = [...new Set(details.hintLevels[current.id] ?? [])].sort();
    if (!bounded && created && !variantOrigin() && !draft()!.start?.clientKey.startsWith("span-redo:") && !retestId && spanStartsWithHint(current.spanExercise.id, session.intent, details.executionPhase ?? undefined, scaffoldMode)) levels.push(1);
    // Re-reading a released level is idempotent on the server (same release key), so this never adds help.
    hints = await Promise.all((retestId && !record ? [] : levels).map(async level => {
      const hint = await requestSpanHint(current, level);
      void acknowledgeStudyExposure(hint.exposureReceipt).catch(() => undefined);
      return { level, text: hint.text };
    }));
    delivered = strongest(state.deliveredAssistance, details.assistance[current.id], draft()!.fields.deliveredAssistance,
      draft()!.fields.assistance === "revealed" ? "revealed" : draft()!.fields.assistance === "hinted" ? "hinted" : "none",
      levels.includes(4) ? "revealed" : levels.length ? "hinted" : "none");
    if (delivered !== "none" && draft()!.fields.deliveredAssistance !== delivered) {
      update({ fields: { deliveredAssistance: delivered, assistance: delivered } });
    }

    const saved = draft()!.fields;
    if (photo && saved.workSourceId) {
      const candidate = { id: saved.workSourceId, version: saved.workSourceVersion, physicalPage: saved.workPhysicalPage };
      photo = await checkPhoto(current, candidate, "作答照片");
    }
    const prompt = spanProblemText(current.spanExercise).chinese;
    view = { step: { ...step, id: current.id, prompt, coordinates: current.spanExercise.target.length },
      position, help: adaptSpanHelp(delivered, hints, Boolean(record), false), answer: {}, sealed: false, result: null, next: null, photo, budgetMinutes };
    return refresh(null);
  }

  async function checkPhoto(current: LearningAttempt, candidate: { id: string; version: number; physicalPage: number }, name: string): Promise<PhotoState> {
    try {
      const checked = await client.preparePhotoWorkSource(current.id, { sourceId: candidate.id, sourceVersion: candidate.version, physicalPage: candidate.physicalPage });
      if (checked.state === "ready") update({ fields: { workSourceId: checked.workSource.id, workSourceVersion: checked.workSource.version, workPhysicalPage: checked.workSource.physicalPage } });
      return { status: checked.state, name, workSource: checked.workSource,
        message: checked.state === "pending" ? "照片已保存，还在读取。" : checked.state === "unavailable" ? "这张照片暂时不能用于本题，可以改用文字作答。" : undefined };
    } catch (reason) {
      return { status: "unavailable", name, workSource: candidate, message: reason instanceof Error ? reason.message : "照片暂时无法核实，可以改用文字作答。" };
    }
  }

  return {
    currentWork() {
      return attempt && view?.step.kind === "question" && view.step.id === attempt.id && !view.blocked
        ? { attempt, record } : null;
    },
    async load() {
      if (repair?.status === "needs_clarification") return blockedView({ kind: "learn", id: session.moveId, title: "先核对本题步骤", body: repair.message, estimateMinutes: details.estimateMinutes ?? null },
        `${repair.message} 请回课程记录补写或核对原题步骤；尚未定位可信的最早依赖步骤，也未识别外部先修。原活动、答案和学习位置保留，可暂停后再核对。`);
      if (!move || bounded && (!repairStage || mode !== "self_study" || retestId)) return blockedView({ kind: "learn", id: session.moveId, title: SKILL, body: "", estimateMinutes: null }, "学习位置已变化，请重新读取本节。");
      if (index === 0) {
        if (!sourceId) return blockedView({ kind: "learn", id: move.id, title: SKILL, body: "", estimateMinutes: null }, "这节课的资料暂时不可用，请先到课程页恢复资料。");
        const kind = mode === "overview" ? "overview" : mode === "challenge" ? "simulation" : "worked";
        let raw: z.infer<typeof presentationSchema>;
        try {
          raw = await spanLessonRequest("/api/opening/teaching/span/presentation", presentationSchema, { method: "POST",
            body: JSON.stringify(bounded ? { activityId: session.activityId, ...protocol, stage: "example", clientKey: `${namespace}:example` }
              : { courseId: session.courseId, sourceId, sessionId: session.sessionId, kind, clientKey: `span-demo:${session.sessionId}:${sourceId}:${kind}:v1` }) });
          await acknowledgeStudyExposure(raw.exposureReceipt);
          if (bounded && (!raw.targetedExplanation || raw.targetedExplanation.targetSkill !== (prerequisite ?? repair)!.targetSkill)) throw new Error("本题步骤短讲缺失或不匹配，未回退通用讲解。");
        } catch (reason) {
          if (!bounded && !(reason instanceof SpanLessonRequestError && reason.status === 409)) throw reason;
          return blockedView({ kind: "learn", id: move.id, title: bounded ? "本题步骤短讲暂不可用" : "本节示范暂不可用", body: "原活动与答案保留，可暂停或重新读取。", estimateMinutes: null }, reason instanceof Error ? reason.message : "短讲暂不可用，未回退通用讲解。");
        }
        view = { step: bounded ? { kind: "learn", id: move.id, title: prerequisite ? "先修步骤短讲" : "本题步骤短讲", body: prerequisite ? spanPrerequisiteExplanationText(prerequisite, raw.targetedExplanation!) : spanTargetedExplanationText(repair!, raw.targetedExplanation!), estimateMinutes: details.estimateMinutes ?? null }
          : adaptSpanLearn(raw, move, details.estimateMinutes ?? null, details.targetedFocus), position,
          help: adaptSpanHelp("none", [], false, false), answer: {}, sealed: false, result: null, next: null, photo: null, budgetMinutes };
        return view;
      }
      try { return await loadQuestion(); }
      catch (reason) {
        if (!bounded && !(reason instanceof SpanLessonRequestError && reason.status === 409)) throw reason;
        return blockedView({ kind: "question", id: session.moveId, title: bounded ? "本题步骤练习暂不可用" : "本题暂不可用", prompt: "原题、草稿与帮助记录保留，未改发通用题。", purpose: "practice", estimateMinutes: null, photo: false, coordinates: 0 }, reason instanceof Error ? reason.message : "当前题暂不可用，请重新读取。");
      }
    },
    current() {
      return view?.step.kind === "question" && attempt && view.step.id === attempt.id && draft()?.submission?.attemptId === attempt.id ? refresh() : null;
    },
    edit(change: Partial<SpanDraftAnswer>) {
      const current = draft();
      if (!current || view.step.kind !== "question" || bounded && view.blocked) return view;
      if (current.submission) throw new Error("答案已提交，不能再修改。");
      update({ fields: { answer: updateSpanDraftAnswer(current.fields.answer, change) } });
      return refresh();
    },
    setAssistance(value) {
      const current = draft();
      if (!current || !attempt || view.blocked || bounded || record || current.submission) throw new Error("当前作答不能再修改帮助记录。");
      if (delivered !== "none" && value !== "revealed" && value !== delivered) throw new Error("已看过提示或解答，不能改成独立作答。");
      update({ fields: { assistance: value } });
      return refresh();
    },
    setConfidence(value: PreAnswerConfidence | null) {
      const current = draft();
      if (!current || !attempt || view.step.kind !== "question" || bounded && view.blocked) return view;
      if (current.submission) throw new Error("答案已提交，作答前的把握不能再修改。");
      confidence = value ? { attemptId: attempt.id, value } : null;
      return refresh();
    },
    async redo() {
      if (bounded && view.blocked) return view;
      if (bounded) {
        if (!view.canRedo || !attempt || repairStage !== "variant") return view;
        const previous = draft()!;
        const retried = await spanLessonRequest("/api/opening/teaching/span/reserved", learningAttemptSchema, { method: "POST", body: JSON.stringify({
          activityId: session.activityId, ...protocol, expectedRevision: session.revision, stage: "variant",
          clientKey: `${namespace}:retry:${attempt.id}`, retryAfterAttemptId: attempt.id }) });
        if (retried.sessionId !== session.sessionId || retried.itemVersionId !== attempt.itemVersionId || retried.id === attempt.id) throw new Error("同题重答身份未确认，原答案保留。");
        const next = emptyPracticeDraft(scope, { sourceId: previous.fields.sourceId, spanProblemId: previous.fields.spanProblemId, skillLabel: SKILL,
          answer: record?.answer ?? previous.fields.answer, assistance: delivered === "revealed" ? "revealed" : "hinted", deliveredAssistance: delivered === "revealed" ? "revealed" : "hinted" });
        switchPracticeDraft(scope, previous.id, next, storage());
        photo = options.photoEnabled ? { status: "none" } : null;
        return loadQuestion();
      }
      if (draft()?.start?.clientKey.startsWith("span-redo:") && !draft()?.attemptId) return loadQuestion();
      if (!view.canRedo || !record || !attempt?.spanExercise) return view;
      const previous = draft()!;
      const clientKey = `span-redo:${safeRandomUUID()}`;
      const next = emptyPracticeDraft(scope, { ...previous.fields, answer: record.answer,
        assistance: delivered === "revealed" ? "revealed" : "hinted",
        deliveredAssistance: delivered === "revealed" ? "revealed" : "hinted" });
      next.start = { clientKey, sessionId: session.sessionId, sessionInput: previous.start!.sessionInput,
        createInput: { sessionId: session.sessionId, clientKey, spanExercise: { sourceId: previous.fields.sourceId,
          problemId: attempt.spanExercise.id, version: Number(attempt.spanExercise.version) } } };
      switchPracticeDraft(scope, previous.id, next, storage());
      return loadQuestion();
    },
    async primary() {
      if (view.blocked) return view;
      if (variantOrigin() && !draft()?.attemptId) return loadQuestion();
      if (view.step.kind === "learn") {
        if (!await save(session.intent, moves[index + 1]!.id, "active")) throw new Error("学习进度还没保存，请再试一次。");
        return view;
      }
      // Navigation to the successor belongs to the shell (router + transition), not the adapter.
      if (view.next) return view;
      const current = attempt!;
      if (record) {
        // Explicitly asking for the next arrangement after a trusted exact error
        // must use the existing tutor admission/execute owner, not a generic move.
        // The server rechecks the effective head, grant, budget and earliest skill.
        const evaluation = record.serverEvaluation;
        const exactWrong = !bounded && evaluation?.evaluatorVersion === "span-exact-v1" && evaluation.decision === "incorrect"
          && evaluation.attemptId === current.id && evaluation.itemVersionId === current.itemVersionId && evaluation.problemId === current.problemId;
        if (exactWrong) return requestNext();
        if (correctedRedo()) {
          const previous = draft()!;
          const variantSourceId = previous.fields.sourceId;
          if (!variantSourceId || !current.sourceIds.includes(variantSourceId)) throw new Error("原题关联资料暂时无法核实。");
          const next = emptyPracticeDraft(scope, { sourceId: variantSourceId, spanProblemId: problemId!, skillLabel: SKILL, assistance: "independent" });
          next.start = { clientKey: `span-variant:${current.id}`, sessionId: session.sessionId,
            sessionInput: { courseId: session.courseId, activityId: session.activityId, sourceIds: [variantSourceId], skillLabel: SKILL }, createInput: null };
          switchPracticeDraft(scope, previous.id, next, storage());
          photo = options.photoEnabled ? { status: "none" } : null;
          return loadQuestion();
        }
        // Ordinary self-study advances within this lesson via its existing progress owner.
        // Adaptive follow-up (including the final/reserved step and retests) keeps /next admission.
        const nextMove = moves[index + 1];
        if (repairStage === "variant" && view.result?.outcome !== "correct") throw new Error("请显式选择改这道题，或暂停后核对；未跳过变式发放确认题。");
        if (session.intent.purpose === "self_study" && !retestId && nextMove) {
          if (!await save(session.intent, nextMove.id, "active")) throw new Error("学习进度还没保存，请再试一次。");
          return view;
        }
        if (!prerequisite) return requestNext();
        if (repairStage !== "confirmation" || view.result?.outcome !== "correct" && view.result?.outcome !== "incorrect") throw new Error("还不能确认这次作答结果，暂未返回原要求。");
        const raw = await spanLessonRequest("/api/opening/teaching/span/next", z.unknown(), { method: "POST", body: JSON.stringify({ activityId: session.activityId,
          ...protocol, expectedRevision: session.revision, observationId: record.id,
          clientKey: `span-prerequisite-return:${session.activityId}:${record.id}` }) });
        const next = readSpanPrerequisiteReturnResult(raw, session.courseId);
        return refresh(next.kind === "ready" ? { href: next.href, label: next.label, alternatives: [] }
          : { href: next.primary.href, label: next.primary.label, notice: next.message, choiceReason: next.reason, alternatives: next.secondary ? [next.secondary] : [] });
      }
      // Replay a sealed request first; only a fresh submission reads the current photo candidate.
      const sealed = draft()!.submission;
      const readyPhoto = photo?.status === "ready" && photo.workSource ? photo.workSource : null;
      if (!sealed && photo && photo.status !== "none" && !readyPhoto) throw new Error("照片还没准备好。可以移除照片后用文字作答，或重新选择照片。");
      // Skipping omits the key rather than sending null, so the request keeps the shape it had before this field existed.
      const chosen = chosenConfidence();
      const submission = sealed ?? update(previous => ({ submission: { attemptId: current.id, input: {
        clientKey: `span-first-answer:${safeRandomUUID()}`, answer: previous.fields.answer, ...(retestId ? { retestId } : {}),
        assistance: previous.fields.assistance === "revealed" || delivered === "none" ? previous.fields.assistance : delivered, outcome: "unverified", verdictSource: "self_report",
        ...(readyPhoto ? { workSource: readyPhoto } : {}), ...(chosen ? { preAnswerConfidence: chosen } : {}) } } })).submission!;
      const saved = await client.submitAttempt(current.id, submission.input);
      update({ observationId: saved.id });
      const state = await readPracticeRecord(client, session.courseId, current, saved.id);
      record = state.observation;
      originalAnswer = state.originalObservation?.answer;
      if (!record) throw new Error("结果还没读到，答案已保留，请重新读取。");
      successfulInteractionHaptic();
      return refresh(null);
    },
    async help() {
      const current = attempt;
      if (!current || view.blocked || !view.help.next) return view;
      const level = view.help.next.level as SpanHintLevel;
      const hint = await requestSpanHint(current, level);
      await acknowledgeStudyExposure(hint.exposureReceipt);
      hints = [...hints, { level, text: hint.text }];
      delivered = strongest(delivered, level === 4 ? "revealed" : "hinted");
      update({ fields: { deliveredAssistance: delivered, assistance: delivered === "revealed" || draft()?.fields.assistance === "revealed" ? "revealed" : "hinted" } });
      return refresh();
    },
    async choosePhoto(file: File) {
      const current = attempt;
      if (!photo || !current || bounded && view.blocked) return view;
      if (draft()?.submission) throw new Error("答案已提交，不能更换照片。");
      // Detach the old candidate before any remote work, so a failed replacement never submits the old photo.
      update({ fields: { workSourceId: "", workSourceVersion: 0, workPhysicalPage: 1 } });
      photo = { status: "uploading", name: file.name };
      const api = createOpeningApi();
      const identity = getVerifiedSessionIdentity();
      const upload = createUploadClient({ begin: (input, expectedIdentity, signal) => api.beginUpload(input, expectedIdentity, signal),
        complete: (id, expectedIdentity) => api.completeUpload(id, expectedIdentity),
        put: (url, body, onProgress, mime, expectedIdentity, signal) => putPrivateBytes(url, body, mime, loaded => onProgress(loaded), undefined, expectedIdentity, signal),
        resolvePutUrl: resolveUploadPutUrl, refreshTicket: (id, expectedIdentity, signal) => api.refreshUploadTicket(id, expectedIdentity, signal) });
      try {
        await verifyUploadIdentity(identity);
        const result = await upload.uploadFile({ name: file.name, type: file.type, bytes: new Uint8Array(await file.arrayBuffer()) }, { expectedIdentity: identity });
        if ("phase" in result) { photo = { status: "failed", name: file.name, message: result.message }; return refresh(); }
        // The photo stays a private upload; it is attached to this answer only, never to the course materials.
        update({ fields: { workSourceId: result.id, workSourceVersion: result.version, workPhysicalPage: 1 } });
        photo = await checkPhoto(current, { id: result.id, version: result.version, physicalPage: 1 }, file.name);
      } catch (reason) {
        photo = { status: "unavailable", name: file.name, message: reason instanceof Error ? reason.message : "照片暂时不能用，可以改用文字作答。" };
      }
      return refresh();
    },
    removePhoto() {
      if (bounded && view.blocked) return view;
      if (draft()?.submission) throw new Error("答案已提交，不能移除照片。");
      update({ fields: { workSourceId: "", workSourceVersion: 0, workPhysicalPage: 1 } });
      photo = options.photoEnabled ? { status: "none" } : null;
      return refresh();
    },
    changeExplanation: bounded ? undefined : async () => {
      if (view.next?.choiceReason !== "remediation_limit") return view;
      if (!await save({ ...session.intent, purpose: "overview" }, spanLessonMoves("overview")[0]!.id, "active")) throw new Error("讲法还没切换，原学习位置保留，请再试一次。");
      // The owner rebuilds this port with the saved snapshot, including its revision.
      return view;
    },
    async pause() {
      if (!await save(session.intent, session.moveId, "paused")) throw new Error("暂停还没保存，请再试一次。");
    },
  };
}
