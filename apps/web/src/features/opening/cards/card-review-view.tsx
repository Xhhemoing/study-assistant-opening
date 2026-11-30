"use client";

import { cardReviewKind, type GradeReviewResponse, type ReviewGrade, type ReviewQueueItem } from "@aistudy/contracts";
import { Check, ChevronLeft, ChevronRight, CircleHelp, RefreshCw, RotateCcw, Sparkles } from "lucide-react";
import { TransitionLink as Link } from "../v3/motion/view-transition";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { LearnerStateCard } from "../teaching/learner-state-card";
import { studyConversationHref } from "../assistant/study-conversation-context";
import { OpeningApiError } from "../client/api";
import { EmptyState, LoadError, LoadingRows, PageHeader, ContentBlock, secondaryButtonClass, ui } from "../design/ui";
import { interactionMotionReduced, successfulInteractionHaptic } from "../design/haptics";
import { CardVariantReview } from "./card-variant-review";
import { CardStack } from "./card-stack";
import { CardObservationOrigin } from "./card-observation-origin";
import {
  createOpeningCardsClient,
  resolveCardGradeIdentity,
  type CardGradeIdentity,
  type OpeningCardsClient,
} from "./cards-client";
import { userFacingMessage } from "../../../lib/user-facing-error";
import { useOpeningCapabilities } from "../capabilities/capabilities-provider";
import { StudySessionShell } from "../study-session/study-session-shell";
import { cardStudySessionView } from "../study-session/adapters/cards";
import { cardGradeOptions } from "../study-session/step-renderers";

const gradeIcons = { again: RotateCcw, hard: CircleHelp, good: Check, easy: Sparkles };
const gradeToneClasses: Record<ReviewGrade, string> = {
  again: "hover:border-danger/45 hover:bg-danger-soft/75 reduced-transparency:hover:bg-danger-soft hover:text-danger aria-pressed:border-danger/50 aria-pressed:bg-danger-soft aria-pressed:text-danger",
  hard: "hover:border-warn/45 hover:bg-warn-soft/75 reduced-transparency:hover:bg-warn-soft hover:text-warn aria-pressed:border-warn/50 aria-pressed:bg-warn-soft aria-pressed:text-warn",
  good: "hover:border-accent/45 hover:bg-accent-soft/75 reduced-transparency:hover:bg-accent-soft hover:text-accent aria-pressed:border-accent/50 aria-pressed:bg-accent-soft aria-pressed:text-accent",
  easy: "hover:border-accent/45 hover:bg-accent-soft/75 reduced-transparency:hover:bg-accent-soft hover:text-accent aria-pressed:border-accent/50 aria-pressed:bg-accent-soft aria-pressed:text-accent",
};
const gradeOptions = cardGradeOptions.map((option, index) => ({
  ...option,
  shortcut: String(index + 1),
  icon: gradeIcons[option.grade],
  toneClass: gradeToneClasses[option.grade],
}));

const CJK_CHAR_RE = /[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]/g;
const NON_CJK_TOKEN_RE = /[\p{L}\p{N}]+/gu;
const FORMULA_SIGNAL_RE = /[=≈≠≤≥∑∫∂√±×÷→⇒^$]/;
const SYSTEM_TAG_PREFIX = "review:";

function normalizeHintComparison(text: string): string {
  return text.normalize("NFKC").toLowerCase();
}

/**
 * Returns true when a free-text context label shares any CJK character, word token,
 * or compacted alphanumeric sequence with the concealed card back.
 */
export function hasLexicalOverlapWithBack(candidate: string, back: string): boolean {
  const normCandidate = normalizeHintComparison(candidate).trim();
  const normBack = normalizeHintComparison(back).trim();
  if (!normCandidate || !normBack) return false;
  if (normBack.includes(normCandidate) || normCandidate.includes(normBack)) return true;

  const backCjk = new Set(normBack.match(CJK_CHAR_RE) ?? []);
  if (backCjk.size > 0) {
    for (const ch of normCandidate.match(CJK_CHAR_RE) ?? []) {
      if (backCjk.has(ch)) return true;
    }
  }

  const candidateNonCjk = normCandidate.replace(CJK_CHAR_RE, " ");
  const backNonCjk = normBack.replace(CJK_CHAR_RE, " ");
  const candidateTokens = candidateNonCjk.match(NON_CJK_TOKEN_RE) ?? [];
  const backTokens = backNonCjk.match(NON_CJK_TOKEN_RE) ?? [];

  const candidateCompact = candidateTokens.join("");
  const backCompact = backTokens.join("");
  if (candidateCompact.length >= 2 && backCompact.length >= 2) {
    if (backCompact.includes(candidateCompact) || candidateCompact.includes(backCompact)) return true;
  }

  for (const token of candidateTokens) {
    for (const backToken of backTokens) {
      if (token === backToken) return true;
      if (token.length >= 2 && backToken.length >= 2 && (backToken.includes(token) || token.includes(backToken))) {
        return true;
      }
    }
  }

  return false;
}

function answerStructureClue(back: string): string {
  const lines = back
    .split(/\r?\n/)
    .map(line => line.trim())
    .filter(Boolean);
  if (lines.length >= 2) return `答案形态：共 ${lines.length} 条要点`;
  if (FORMULA_SIGNAL_RE.test(back)) return "答案形态：包含公式或符号关系";
  const compactLength = back.replace(/\s+/g, "").length;
  if (compactLength <= 12) return "答案形态：简短术语或结论";
  if (compactLength <= 50) return "答案形态：一句话核心定义";
  return "答案形态：多句展开说明";
}

/** Derives a strictly zero-spoiler recall clue from card type, answer structure, and non-overlapping context. */
export function cardRecallHint(item: ReviewQueueItem): string {
  const kind = cardReviewKind(item.card);
  const kindLabel = kind === "question" ? "题型练习" : kind === "concept" ? "概念回忆" : "记忆卡片";

  const rawContext: string[] = [];
  const skill = item.card.skillLabel?.trim();
  if (skill) rawContext.push(skill);
  for (const tag of item.card.tags) {
    const trimmed = tag.trim();
    if (!trimmed || trimmed.startsWith(SYSTEM_TAG_PREFIX) || trimmed === "错题") continue;
    rawContext.push(trimmed);
  }

  const safeContext: string[] = [];
  const seen = new Set<string>();
  for (const label of rawContext) {
    const key = normalizeHintComparison(label);
    if (seen.has(key) || hasLexicalOverlapWithBack(label, item.card.back)) continue;
    seen.add(key);
    safeContext.push(label);
    if (safeContext.length >= 2) break;
  }

  const parts = [
    `线索 · ${kindLabel}`,
    ...(safeContext.length > 0 ? [`范围：${safeContext.join(" / ")}`] : []),
    answerStructureClue(item.card.back),
    item.state.reps > 0 ? `已复习 ${item.state.reps} 次` : "首次复习，先试着自己复述再翻面",
  ];
  return `${parts.join(" · ")}。`;
}

function createIdempotencyKey(): string {
  return globalThis.crypto?.randomUUID?.() ?? `review-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

export type GradedCardMap = Readonly<Record<string, ReviewGrade | "variant">>;

type ReadState =
  | { kind: "loading" }
  | { kind: "ready"; items: ReviewQueueItem[]; index: number; flipped: boolean; gradedByCardId?: GradedCardMap }
  | { kind: "error"; message: string }
  | { kind: "loggedOut" };

export function isCardGraded(gradedByCardId: GradedCardMap | undefined, cardId: string): boolean {
  return Boolean(gradedByCardId && Object.prototype.hasOwnProperty.call(gradedByCardId, cardId));
}

export function countGradedCards(items: readonly ReviewQueueItem[], gradedByCardId: GradedCardMap | undefined): number {
  if (!gradedByCardId) return 0;
  let count = 0;
  for (const item of items) {
    if (isCardGraded(gradedByCardId, item.card.id)) count += 1;
  }
  return count;
}

export function findAdjacentUngradedIndex(
  items: readonly ReviewQueueItem[],
  currentIndex: number,
  gradedByCardId: GradedCardMap | undefined,
  direction: "next" | "prev",
): number {
  const step = direction === "next" ? 1 : -1;
  for (let i = currentIndex + step; i >= 0 && i < items.length; i += step) {
    if (!isCardGraded(gradedByCardId, items[i]!.card.id)) return i;
  }
  return -1;
}

function findNextUngradedAfter(
  items: readonly ReviewQueueItem[],
  currentIndex: number,
  gradedByCardId: GradedCardMap,
): number {
  for (let i = currentIndex + 1; i < items.length; i += 1) {
    if (!isCardGraded(gradedByCardId, items[i]!.card.id)) return i;
  }
  for (let i = 0; i < currentIndex; i += 1) {
    if (!isCardGraded(gradedByCardId, items[i]!.card.id)) return i;
  }
  return items.length;
}

/** The SRS review always saves; say so when it could not also become a learning fact. */
export function cardEvidenceNotice(evidence: GradeReviewResponse["evidence"]): string {
  if (evidence === "skipped_course_archived") return "上一张的复习已保存，但所属课程已归档，没有计入学习记录。";
  if (evidence === "skipped_source_unavailable") return "上一张的复习已保存，但关联材料暂不可用（已删除、排除或正在重新解析），没有计入学习记录。";
  return "";
}

export function advanceGradedCard(
  state: ReadState,
  cardId: string,
  queueRequest: number,
  activeQueueRequest: number,
  grade?: ReviewGrade | "variant",
): ReadState {
  if (state.kind !== "ready" || queueRequest !== activeQueueRequest || state.items[state.index]?.card.id !== cardId) return state;
  if (state.gradedByCardId === undefined && grade === undefined) {
    return { ...state, index: state.index + 1, flipped: false };
  }
  const gradedByCardId: GradedCardMap = { ...(state.gradedByCardId ?? {}), [cardId]: grade ?? "good" };
  const nextIndex = findNextUngradedAfter(state.items, state.index, gradedByCardId);
  return { ...state, index: nextIndex, flipped: false, gradedByCardId };
}

export function CardReviewView({ client: supplied, embedded = false, compact = false, onRemainingChange, onGraded, onBusyChange, returnTo = "/opening/review?tab=cards" }: { client?: OpeningCardsClient; embedded?: boolean; compact?: boolean; onRemainingChange?: (remaining: number | null) => void; onGraded?: (cardId: string, result: GradeReviewResponse) => void; onBusyChange?: (busy: boolean) => void; returnTo?: string }) {
  const client = useMemo(() => supplied ?? createOpeningCardsClient(), [supplied]);
  const { studySessionV2 } = useOpeningCapabilities();
  const [selectedGrade, setSelectedGrade] = useState<ReviewGrade | null>(null);
  const [lastGrade, setLastGrade] = useState<ReviewGrade | null>(null);
  const [state, setState] = useState<ReadState>({ kind: "loading" });
  const [grading, setGrading] = useState(false);
  const [exitingGrade, setExitingGrade] = useState<ReviewGrade | null>(null);
  const [hintCardId, setHintCardId] = useState<string | null>(null);
  const [liveAnnouncement, setLiveAnnouncement] = useState("");
  const [gradeError, setGradeError] = useState("");
  const [evidenceNotice, setEvidenceNotice] = useState("");
  const [retryToken, setRetryToken] = useState(0);
  const gradeIdentities = useRef(new Map<string, CardGradeIdentity>());
  const gradedCardIds = useRef(new Set<string>());
  const gradeInFlight = useRef(false);
  // Guards against a late response from a superseded load overwriting newer state.
  const requestId = useRef(0);

  const refresh = useCallback(async () => {
    const request = ++requestId.current;
    setState({ kind: "loading" });
    setGrading(false);
    setExitingGrade(null);
    setHintCardId(null);
    setLiveAnnouncement("");
    gradeInFlight.current = false;
    setGradeError("");
    gradeIdentities.current.clear();
    gradedCardIds.current.clear();
    setSelectedGrade(null);
    try {
      const items = await client.listDue("auto");
      if (request !== requestId.current) return;
      setState({ kind: "ready", items, index: 0, flipped: false, gradedByCardId: {} });
    } catch (error) {
      if (request !== requestId.current) return;
      if (error instanceof OpeningApiError && error.status === 401) {
        setState({ kind: "loggedOut" });
        return;
      }
      setState({
        kind: "error",
        message: userFacingMessage(error, "暂时无法读取记忆卡片"),
      });
    }
  }, [client]);

  useEffect(() => {
    void refresh();
    return () => { requestId.current++; };
  }, [refresh, retryToken]);

  const variantQueueRequest = requestId.current;
  const gradedCount = state.kind === "ready" ? countGradedCards(state.items, state.gradedByCardId) : 0;
  const remainingCount = state.kind === "ready" ? Math.max(0, state.items.length - gradedCount) : 0;
  const isComplete = state.kind === "ready" && state.items.length > 0 && gradedCount === state.items.length;
  const current = state.kind === "ready" && !isComplete ? state.items[state.index] ?? null : null;
  const currentGraded = Boolean(
    current && state.kind === "ready" && (isCardGraded(state.gradedByCardId, current.card.id) || gradedCardIds.current.has(current.card.id)),
  );
  const canPrev = state.kind === "ready" && !isComplete
    && findAdjacentUngradedIndex(state.items, state.index, state.gradedByCardId, "prev") >= 0;
  const canNext = state.kind === "ready" && !isComplete
    && findAdjacentUngradedIndex(state.items, state.index, state.gradedByCardId, "next") >= 0;
  const hintVisible = Boolean(current && state.kind === "ready" && !state.flipped && hintCardId === current.card.id);

  useEffect(() => {
    onRemainingChange?.(state.kind === "ready" ? remainingCount : null);
  }, [onRemainingChange, remainingCount, state.kind]);

  const flipCard = useCallback(() => {
    if (grading || gradeInFlight.current || state.kind !== "ready" || !current) return;
    const nextFlipped = !state.flipped;
    setState(currentState => currentState.kind === "ready" ? { ...currentState, flipped: nextFlipped } : currentState);
    setLiveAnnouncement(nextFlipped ? "已翻到卡片背面，可按 1 到 4 记录回忆情况。" : "已回到卡片正面。");
  }, [current, grading, state]);

  const toggleHint = useCallback(() => {
    if (grading || gradeInFlight.current || state.kind !== "ready" || !current || state.flipped) return;
    const nextHintCardId = hintCardId === current.card.id ? null : current.card.id;
    setHintCardId(nextHintCardId);
    setLiveAnnouncement(nextHintCardId ? "已展开线索提示。" : "已收起线索提示。");
  }, [current, grading, hintCardId, state]);

  const navigateCard = useCallback((direction: "next" | "prev") => {
    if (grading || gradeInFlight.current || state.kind !== "ready" || isComplete) return;
    const nextIndex = findAdjacentUngradedIndex(state.items, state.index, state.gradedByCardId, direction);
    if (nextIndex < 0) return;
    setSelectedGrade(null);
    setGradeError("");
    setHintCardId(null);
    setState(currentState => currentState.kind === "ready"
      ? { ...currentState, index: nextIndex, flipped: false }
      : currentState);
    setLiveAnnouncement(`已切到第 ${nextIndex + 1}/${state.items.length} 张卡片。`);
  }, [grading, isComplete, state]);

  const gradeCard = useCallback(async (grade: ReviewGrade) => {
    if (
      state.kind !== "ready"
      || !current
      || !state.flipped
      || grading
      || gradeInFlight.current
      || isCardGraded(state.gradedByCardId, current.card.id)
      || gradedCardIds.current.has(current.card.id)
    ) return;
    gradeInFlight.current = true;
    const queueRequest = requestId.current;
    setGrading(true);
    onBusyChange?.(true);
    setGradeError("");
    const identity = resolveCardGradeIdentity(
      gradeIdentities.current.get(current.card.id) ?? null,
      current.card.id,
      grade,
      createIdempotencyKey,
    );
    gradeIdentities.current.set(current.card.id, identity);
    try {
      const result = await client.grade({
        cardId: current.card.id,
        grade,
        idempotencyKey: identity.key,
      });
      if (queueRequest !== requestId.current) return;
      gradedCardIds.current.add(current.card.id);
      gradeIdentities.current.delete(current.card.id);
      successfulInteractionHaptic();
      const notice = cardEvidenceNotice(result.evidence);
      const label = cardGradeOptions.find(option => option.grade === grade)?.label ?? "";
      setEvidenceNotice(notice);
      setLastGrade(grade);
      setHintCardId(null);
      setLiveAnnouncement(`已保存回忆情况：${label}。${notice}`);
      if (!interactionMotionReduced()) {
        setExitingGrade(grade);
        await new Promise<void>(resolve => window.setTimeout(resolve, 200));
        if (queueRequest !== requestId.current) return;
      }
      setState((currentState) => advanceGradedCard(currentState, current.card.id, queueRequest, requestId.current, grade));
      setSelectedGrade(null);
      onGraded?.(current.card.id, result);
    } catch (error) {
      if (queueRequest !== requestId.current) return;
      const message = userFacingMessage(error, "评分保存失败，请保持当前卡片并重试。");
      setGradeError(message);
      setLiveAnnouncement(message);
    } finally {
      gradeInFlight.current = false;
      setExitingGrade(null);
      setGrading(false);
      onBusyChange?.(false);
    }
  }, [client, current, grading, state, onGraded, onBusyChange]);

  async function classify(reviewKind: "question" | "concept") {
    if (!current || grading || gradeInFlight.current) return;
    gradeInFlight.current = true; setGrading(true); setGradeError("");
    try { await client.classify(current.card.id, reviewKind); await refresh(); }
    catch (error) { setGradeError(userFacingMessage(error, "选择未保存，请再试一次。")); }
    finally { gradeInFlight.current = false; setGrading(false); }
  }

  const headerActions = <div className="flex flex-wrap gap-2">
    {state.kind !== "loggedOut" && state.kind !== "loading" ? <button type="button" className={ui.quiet} disabled={grading} onClick={() => setRetryToken(value => value + 1)} aria-label="重新读取" title="重新读取"><RefreshCw size={14} aria-hidden /></button> : null}
  </div>;

  return (
    <section aria-label={compact ? "当前记忆卡片" : undefined} className={embedded ? compact ? "space-y-3" : "space-y-5" : "flex h-full min-h-0 w-full flex-col bg-bg"}>
      {embedded ? !compact ? <header className="space-y-1"><div className="flex items-center justify-between gap-3"><h2 className="text-lg font-semibold">记忆卡片</h2>{headerActions}</div></header> : null : <PageHeader
        title="记忆卡片"
        action={headerActions}
      />}
      <div className={embedded ? "space-y-4" : "min-h-0 flex-1 overflow-y-auto px-5 py-5 sm:px-7"}>
        {studySessionV2 && lastGrade ? <p role="status" className="text-sm text-text-2">上一张回忆情况已保存：{cardGradeOptions.find(option => option.grade === lastGrade)?.label}。{evidenceNotice}</p> : null}
        {state.kind === "loading" ? <LoadingRows label="正在读取到期记忆卡片…" /> : null}
        {state.kind === "loggedOut" ? (
          <>
            <EmptyState title="尚未登录" description="登录后查看属于你的记忆卡片。" />
            <Link href="/login" className={secondaryButtonClass}>
              去登录
            </Link>
          </>
        ) : null}
        {state.kind === "error" ? (
          <LoadError
            message={`记忆卡片暂时无法读取：${state.message}`}
            onRetry={() => setRetryToken((value) => value + 1)}
          />
        ) : null}
        {state.kind === "ready" && state.items.length === 0 ? (
          <EmptyState
            title="今天没有到期的记忆卡片"
            description="错题和你在对话中制作的卡片到期后会出现在这里。"
            action={
              <Link href="/opening/assistant" className={ui.primary}>
                去助理制成卡片
              </Link>
            }
          />
        ) : null}
        {isComplete ? (
          <EmptyState
            title="这组记忆卡片已经处理完毕"
            description={`本次完成 ${gradedCount} 张。`}
            action={
              <Link href="/opening/today" className={secondaryButtonClass}>
                返回开始
              </Link>
            }
          />
        ) : null}
        {state.kind === "ready" && current ? (
          <ContentBlock width="wide"><div className={`flex w-full min-w-0 flex-col ${compact ? "gap-2" : "gap-5"}`}>
            <progress value={gradedCount} max={state.items.length} aria-label="本组卡片已完成" className="h-[3px] w-full overflow-hidden rounded-full border-0 bg-surface-2 text-accent [&::-webkit-progress-bar]:bg-surface-2 [&::-webkit-progress-value]:bg-accent [&::-moz-progress-bar]:bg-accent" />
            <div className="flex items-center justify-between gap-3">
              <p className="text-xs text-text-3">{cardReviewKind(current.card) === "question" ? "做一道新变式" : "回忆这个知识点"}</p>
              <div className="flex items-center gap-2">
                {!studySessionV2 && cardReviewKind(current.card) === "concept" && state.items.length > 1 ? (
                  <div className="inline-flex items-center gap-1" role="group" aria-label="切换卡片">
                    <button
                      type="button"
                      disabled={grading || !canPrev}
                      aria-label="上一张卡片"
                      aria-keyshortcuts="K"
                      title="上一张 (K)"
                      onClick={() => navigateCard("prev")}
                      className="keycap inline-flex size-8 items-center justify-center rounded-ctl text-text-2 hover:text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring disabled:pointer-events-none disabled:opacity-40 motion-reduce:transition-none"
                    >
                      <ChevronLeft size={15} aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      disabled={grading || !canNext}
                      aria-label="下一张卡片"
                      aria-keyshortcuts="J"
                      title="下一张 (J)"
                      onClick={() => navigateCard("next")}
                      className="keycap inline-flex size-8 items-center justify-center rounded-ctl text-text-2 hover:text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring disabled:pointer-events-none disabled:opacity-40 motion-reduce:transition-none"
                    >
                      <ChevronRight size={15} aria-hidden="true" />
                    </button>
                  </div>
                ) : null}
                <span className="text-sm tabular-nums text-text-3">
                  第 {Math.min(state.index + 1, state.items.length)}/{state.items.length} 张
                </span>
              </div>
            </div>
            {grading ? <p role="status" className="text-xs text-text-2">正在保存评分…</p> : null}
            {gradeError && !(studySessionV2 && cardReviewKind(current.card) === "concept") ? (
              <p className="rounded-ctl border border-danger/30 bg-danger-soft/75 px-3 py-2 text-sm text-danger reduced-transparency:bg-danger-soft motion-safe:animate-shake motion-reduce:animate-none" role="alert">
                {gradeError}
              </p>
            ) : null}
            {!studySessionV2 && evidenceNotice ? (
              <p className="rounded-ctl border border-warn/30 bg-warn-soft/75 px-3 py-2 text-xs leading-6 text-warn reduced-transparency:bg-warn-soft" role="status">
                {evidenceNotice}
              </p>
            ) : null}
            {cardReviewKind(current.card) === "question" ? <CardVariantReview key={current.card.id} cardId={current.card.id} client={client} onBusyChange={busy => {
                if (variantQueueRequest !== requestId.current) return;
                gradeInFlight.current = busy; setGrading(busy); onBusyChange?.(busy);
              }}
              onComplete={result => {
                if (variantQueueRequest !== requestId.current || gradedCardIds.current.has(current.card.id)) return;
                gradedCardIds.current.add(current.card.id);
                setState(value => advanceGradedCard(value, current.card.id, variantQueueRequest, requestId.current, "variant"));
                onGraded?.(current.card.id, result);
              }} /> : cardReviewKind(current.card) === null ? <div className="space-y-3 rounded-lg border border-line p-4">
                <p className="text-sm">这张旧卡片适合怎样复习？</p><p className="text-sm text-text-2">{current.card.front}</p>
                <div className="flex flex-wrap gap-2"><button type="button" className={ui.primary} disabled={grading} onClick={() => void classify("question")}>题目：做新变式</button>
                <button type="button" className={ui.secondary} disabled={grading} onClick={() => void classify("concept")}>定义或术语：翻卡回忆</button></div>
              </div> : <>
            {studySessionV2 ? <StudySessionShell
              view={cardStudySessionView(current, { index: gradedCount, total: state.items.length }, state.flipped, selectedGrade)}
              pending={grading} error={gradeError}
              onPrimary={() => {
                if (gradeInFlight.current || currentGraded) return;
                if (!state.flipped) setState(value => value.kind === "ready" ? { ...value, flipped: true } : value);
                else if (selectedGrade) void gradeCard(selectedGrade);
              }}
              onSelectGrade={grade => { if (!gradeInFlight.current && !currentGraded) setSelectedGrade(grade); }}
              onReload={() => { if (!gradeInFlight.current) setRetryToken(value => value + 1); }}
              onPause={() => {}} onHelp={() => {}} onEdit={() => {}} onChoosePhoto={() => {}} onRemovePhoto={() => {}}
            /> : <>
            <CardStack
              front={current.card.front}
              back={current.card.back}
              flipped={state.flipped}
              disabled={grading}
              remaining={remainingCount}
              exiting={exitingGrade !== null}
              exitGrade={exitingGrade}
              entering={gradedCount > 0}
              hint={cardRecallHint(current)}
              hintVisible={hintVisible}
              canGrade={!currentGraded}
              canPrev={canPrev}
              canNext={canNext}
              announcement={liveAnnouncement}
              onFlip={flipCard}
              onGrade={gradeCard}
              onToggleHint={toggleHint}
              onNavigate={navigateCard}
            />
            </>}
            {current.card.originObservationRootId ? <CardObservationOrigin key={current.card.id} observationId={current.card.originObservationRootId} onChanged={() => void refresh()} /> : null}
            <Link className={ui.quiet} href={studyConversationHref({ courseId: current.card.courseId ?? undefined, purpose: "card_answer", label: current.card.skillLabel && (state.flipped || !hasLexicalOverlapWithBack(current.card.skillLabel, current.card.back)) ? current.card.skillLabel : "当前记忆卡片", fragment: `${current.card.front}${state.flipped ? `\n参考内容：${current.card.back}` : ""}`.slice(0, 4000), returnTo })}>围绕这张卡片提问</Link>
            {!studySessionV2 ? <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
              {gradeOptions.map(({ grade, label, shortcut, icon: Icon, toneClass }) => (
                <div key={grade} className="flex flex-col items-center gap-1.5">
                  <button
                    type="button"
                    aria-keyshortcuts={shortcut}
                    aria-pressed={exitingGrade === grade}
                    className={`${ui.secondary} w-full aria-pressed:keycap ${toneClass}`}
                    disabled={!state.flipped || grading || currentGraded}
                    onClick={() => void gradeCard(grade)}
                  >
                    <Icon size={16} aria-hidden="true" />
                    {label}
                  </button>
                  <kbd aria-hidden="true" className="kbd-cap hidden sm:inline-flex">{shortcut}</kbd>
                </div>
              ))}
            </div> : null}
            </>}
          </div></ContentBlock>
        ) : null}
        {state.kind === "ready" && !compact && cardReviewKind(current?.card ?? { tags: [] }) === "concept" ? <ContentBlock width="wide"><details className="text-xs text-text-2"><summary className="cursor-pointer py-2">复习安排</summary><p className="py-2 leading-5">根据这次回忆的情况安排下一次复习，逐步记牢这个知识点。</p><LearnerStateCard courseId={current?.card.courseId ?? undefined} revision={gradedCount} /></details></ContentBlock> : null}
      </div>
    </section>
  );
}
