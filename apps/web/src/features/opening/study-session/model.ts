/**
 * Study session view model. Components read only these types; adapters own every API shape.
 * A new activity adds one `kind`, one adapter and one renderer; the shell does not change.
 */
import type { LearningAttemptSubmitInput, ReviewGrade } from "@aistudy/contracts";
import type { SpanDraftAnswer } from "../teaching/span/span-answer";

export type StudyStepKind = "learn" | "question" | "photo_practice" | "card";
/** Ordinal self-report sealed with the first answer; never evidence or a probability. */
export type PreAnswerConfidence = NonNullable<LearningAttemptSubmitInput["preAnswerConfidence"]>;

/** Rich text uses the shared LearningProse renderer (Markdown + `$…$` math). */
export type LearnStep = { kind: "learn"; id: string; title: string; body: string; focus?: string; estimateMinutes: number | null };
/** `answer` is the structured span answer; the adapter serializes it the same way as the legacy form. */
export type QuestionStep = {
  kind: "question"; id: string; title: string; prompt: string; purpose: "practice" | "retest";
  estimateMinutes: number | null; photo: boolean;
  /** Number of coordinates in the problem (for the no-solution proof fields). */
  coordinates: number;
};
/** Free-form work remains controlled by the original practice owner. */
export type PhotoPracticeStep = {
  kind: "photo_practice"; id: string; title: string; prompt: string; estimateMinutes: null;
  canSubmit: boolean; recorded: boolean;
};
export type CardStep = {
  kind: "card"; id: string; title: string; front: string;
  /** Omitted entirely until the owner reveals the card. */
  back?: string; flipped: boolean; grade: ReviewGrade | null; estimateMinutes: null;
};
export type StudyStep = LearnStep | QuestionStep | PhotoPracticeStep | CardStep;

export type HelpState = {
  /** Strongest help actually delivered for this question. */
  level: "none" | "hinted" | "revealed";
  hints: { level: number; label: string; text: string }[];
  /** null: no further help is available right now. */
  next: { level: number; label: string } | null;
  /** Why the next help is held back (e.g. full solution only after the first answer). */
  blockedReason?: string;
};

export type ResultOutcome = "correct" | "incorrect" | "pending" | "needs_manual" | "unknown";
export type ResultAssistance = "independent" | "hinted" | "revealed" | "unknown";
export type StepResult = { outcome: ResultOutcome; assistance: ResultAssistance; detail?: string; nextStep?: { label: string; action: string } };

export type PhotoWorkSource = { id: string; version: number; physicalPage: number };
export type PhotoState = { status: "none" | "uploading" | "preparing" | "ready" | "pending" | "unavailable" | "failed"; name?: string; workSource?: PhotoWorkSource; message?: string };

/** `notice` asks the learner to choose and stays visible; `reason` only explains the step and is folded. */
export type NextAction = { href: string; label: string; reason?: string; notice?: string; choiceReason?: string; alternatives: { href: string; label: string }[] };

export type StudySessionView = {
  step: StudyStep;
  /** Ordered position inside this activity, for the progress segments. */
  position: { index: number; total: number };
  help: HelpState;
  answer: Partial<SpanDraftAnswer>;
  /** The first answer is sealed (submitted or being replayed); editing is closed. */
  sealed: boolean;
  /** The session must not submit; a reason is shown instead of the primary action. */
  blocked?: string;
  result: StepResult | null;
  canRedo?: boolean;
  canPracticeVariant?: boolean;
  primaryActionLabel?: string;
  assistance?: ResultAssistance;
  next: NextAction | null;
  photo: PhotoState | null;
  /** Optional choice beside the submit action; activities that omit it render no control. */
  confidence?: { value: PreAnswerConfidence | null; locked: boolean };
  /** The learner's session time, shown only when the step has no estimate. */
  budgetMinutes?: number;
  /** Short read-only summary of the sealed first answer; only the span adapter fills it. */
  answerSummary?: string;
};

/** An earlier step kept in this page's conversation; React state only, never persisted. */
export type ConversationEntry = { stepId: string; title: string; body?: string; answerSummary?: string; resultLabel?: string };
export const CONVERSATION_HISTORY_LIMIT = 20;
export function conversationEntry(view: StudySessionView): ConversationEntry {
  const body = view.step.kind === "learn" ? view.step.body : view.step.kind === "question" ? view.step.prompt : undefined;
  const title = view.step.kind === "question" ? `第 ${view.position.index + 1} 步：${view.step.title}` : view.step.title;
  return { stepId: view.step.id, title, body: body || undefined, answerSummary: view.sealed || view.result ? view.answerSummary : undefined,
    resultLabel: view.result ? resultLabel(view.result) : undefined };
}
/** A revisited step replaces its older entry; the oldest entries drop past the limit. */
export function appendConversationEntry(history: ConversationEntry[], entry: ConversationEntry): ConversationEntry[] {
  return [...history.filter(row => row.stepId !== entry.stepId), entry].slice(-CONVERSATION_HISTORY_LIMIT);
}

export type StudySessionPort = {
  load(): Promise<StudySessionView>;
  edit(change: Partial<SpanDraftAnswer>): StudySessionView;
  /** Local only; throws once the first answer is sealed, like `edit`. */
  setAssistance?(value: ResultAssistance): StudySessionView;
  setConfidence?(value: PreAnswerConfidence | null): StudySessionView;
  primary(): Promise<StudySessionView>;
  redo?(): Promise<StudySessionView>;
  /** Span only: change the original lesson's explanation through its progress owner. */
  changeExplanation?(): Promise<StudySessionView>;
  help(): Promise<StudySessionView>;
  choosePhoto(file: File): Promise<StudySessionView>;
  removePhoto(): StudySessionView;
  pause(): Promise<void>;
  /** After a failed operation the shell reads the adapter's current view back with this; null keeps the screen as it was. */
  current?(): StudySessionView | null;
};

const correctLabels: Record<ResultAssistance, string> = {
  independent: "独立答对", hinted: "用提示后答对", revealed: "看过完整示范后答对", unknown: "答对了，帮助情况待确认",
};
const statusLabels: Record<Exclude<ResultOutcome, "correct">, string> = {
  incorrect: "还没对，原答案已保留", pending: "已提交，正在核对", needs_manual: "已保存，需要自己核对", unknown: "已保存，暂时无法判定",
};
export function resultLabel(result: StepResult): string {
  return result.outcome === "correct" ? correctLabels[result.assistance] : statusLabels[result.outcome];
}

/** Exactly one primary action per state. The shell renders it; adapters never name buttons. */
export type PrimaryAction = { kind: "submit" | "continue" | "next" | "none" | "flip" | "redo"; label: string; disabled: boolean };
export function primaryAction(view: StudySessionView, pending: boolean): PrimaryAction {
  if (view.step.kind === "photo_practice") return view.step.recorded
    ? { kind: "none", label: "", disabled: true }
    : { kind: "submit", label: view.sealed ? "重试保存同一答案" : "保存并批改", disabled: pending || !view.step.canSubmit };
  if (view.blocked) return { kind: "none", label: "暂时不能继续", disabled: true };
  if (view.step.kind === "card") return view.step.flipped
    ? { kind: "submit", label: "保存回忆情况", disabled: pending || !view.step.grade }
    : { kind: "flip", label: "翻面核对", disabled: pending };
  if (view.step.kind === "learn") return { kind: "continue", label: "开始做题", disabled: pending };
  if (view.result?.outcome === "incorrect" && view.canRedo) return { kind: "redo", label: "改这道题", disabled: pending };
  if (view.next) return { kind: "next", label: view.next.label, disabled: pending };
  if (view.canPracticeVariant) return { kind: "next", label: "同族新题，独立做一次", disabled: pending };
  if (view.result) return { kind: "next", label: view.primaryActionLabel ?? "看下一步安排", disabled: pending };
  if (view.sealed) return { kind: "submit", label: "重新确认提交", disabled: pending };
  const photoBusy = view.photo && ["uploading", "preparing"].includes(view.photo.status);
  // A photo attaches work. The membership judgement is still required.
  return { kind: "submit", label: view.primaryActionLabel ?? "提交", disabled: pending || Boolean(photoBusy) || !view.answer.membership };
}
