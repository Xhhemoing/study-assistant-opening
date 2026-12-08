"use client";

import { cardReviewKind, type GradeReviewResponse, type ReviewGrade, type ReviewQueueItem } from "@aistudy/contracts";
import { Check, CircleHelp, RefreshCw, RotateCcw, Sparkles } from "lucide-react";
import { TransitionLink as Link } from "../v3/motion/view-transition";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { LearnerStateCard } from "../teaching/learner-state-card";
import { openAssistantDrawer } from "../assistant/assistant-entry";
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
const gradeOptions = cardGradeOptions.map(option => ({ ...option, icon: gradeIcons[option.grade] }));

function createIdempotencyKey(): string {
  return globalThis.crypto?.randomUUID?.() ?? `review-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

type ReadState =
  | { kind: "loading" }
  | { kind: "ready"; items: ReviewQueueItem[]; index: number; flipped: boolean }
  | { kind: "error"; message: string }
  | { kind: "loggedOut" };

export function cardEvidenceNotice(evidence: GradeReviewResponse["evidence"]): string {
  return evidence === "skipped_source_unavailable" ? "关联材料暂不可用，这次复习未计入学习记录。" : "";
}

export function advanceGradedCard(state: ReadState, cardId: string, queueRequest: number, activeQueueRequest: number): ReadState {
  if (state.kind !== "ready" || queueRequest !== activeQueueRequest || state.items[state.index]?.card.id !== cardId) return state;
  return { ...state, index: state.index + 1, flipped: false };
}

export function CardReviewView({ client: supplied, embedded = false, compact = false, requireGradeReceipt = false, onRemainingChange, onGraded, onBusyChange, returnTo = "/opening/review?tab=cards" }: { client?: OpeningCardsClient; embedded?: boolean; compact?: boolean; requireGradeReceipt?: boolean; onRemainingChange?: (remaining: number | null) => void; onGraded?: (cardId: string, result: GradeReviewResponse) => void; onBusyChange?: (busy: boolean) => void; returnTo?: string }) {
  const client = useMemo(() => supplied ?? createOpeningCardsClient(), [supplied]);
  const { studySessionV2 } = useOpeningCapabilities();
  const waitForReceipt = studySessionV2 || requireGradeReceipt;
  const [selectedGrade, setSelectedGrade] = useState<ReviewGrade | null>(null);
  const [lastReceipt, setLastReceipt] = useState<{ grade: ReviewGrade; evidence: GradeReviewResponse["evidence"] } | null>(null);
  const [state, setState] = useState<ReadState>({ kind: "loading" });
  const [grading, setGrading] = useState(false);
  // 「重来」走归堆抖动，其余三档向右上方掠出：退场方向由本次评分决定。
  const [exitDirection, setExitDirection] = useState<"again" | "good">("good");
  const [gradeError, setGradeError] = useState("");
  const [againItems, setAgainItems] = useState<ReviewQueueItem[]>([]);
  const [retryToken, setRetryToken] = useState(0);
  const gradeIdentities = useRef<Map<string, CardGradeIdentity>>(new Map());
  const inFlightCards = useRef<Set<string>>(new Set());
  const gradeInFlight = useRef(false);
  // Guards against a late response from a superseded load overwriting newer state.
  const requestId = useRef(0);

  const refresh = useCallback(async () => {
    const request = ++requestId.current;
    setState({ kind: "loading" });
    setGrading(false);
    gradeInFlight.current = false;
    setGradeError("");
    setAgainItems([]);
    gradeIdentities.current.clear();
    inFlightCards.current.clear();
    setSelectedGrade(null);
    setLastReceipt(null);
    try {
      const items = await client.listDue("auto");
      if (request !== requestId.current) return;
      setState({ kind: "ready", items, index: 0, flipped: false });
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
  const current = state.kind === "ready" ? state.items[state.index] ?? null : null;
  useEffect(() => {
    onRemainingChange?.(state.kind === "ready" ? Math.max(0, state.items.length - state.index) : null);
  }, [onRemainingChange, state]);

  const gradeCard = useCallback(async (grade: ReviewGrade) => {
    if (state.kind !== "ready" || !current || !state.flipped || gradeInFlight.current) return;
    const cardItem = current;
    const cardId = cardItem.card.id;
    if (inFlightCards.current.has(cardId)) return;
    inFlightCards.current.add(cardId);
    const queueRequest = requestId.current;
    setGradeError("");
    const identity = resolveCardGradeIdentity(
      gradeIdentities.current.get(cardId) ?? null,
      cardId,
      grade,
      createIdempotencyKey,
    );
    gradeIdentities.current.set(cardId, identity);

    function advance() {
      if (!interactionMotionReduced()) {
        successfulInteractionHaptic();
        setExitDirection(grade === "again" ? "again" : "good");
      }
      setSelectedGrade(null);
      if (grade === "again") {
        setAgainItems(prev => prev.some(item => item.card.id === cardId) ? prev : [...prev, cardItem]);
      }
      setState(currentState => advanceGradedCard(currentState, cardId, queueRequest, requestId.current));
    }

    if (waitForReceipt) {
      gradeInFlight.current = true;
      setGrading(true);
    } else {
      advance();
    }
    onBusyChange?.(true);
    try {
      const result = await client.grade({ cardId, grade, idempotencyKey: identity.key });
      if (queueRequest !== requestId.current) return;
      gradeIdentities.current.delete(cardId);
      if (waitForReceipt) {
        setLastReceipt({ grade, evidence: result.evidence });
        advance();
      }
      onGraded?.(cardId, result);
    } catch (error) {
      if (queueRequest !== requestId.current) return;
      if (waitForReceipt) {
        setGradeError(userFacingMessage(error, "评分保存失败，请重试。"));
        return;
      }
      setGradeError(userFacingMessage(error, "上一张评分保存失败，已放回队尾等待重试。"));
      setState(currentState => {
        if (currentState.kind !== "ready" || queueRequest !== requestId.current) return currentState;
        const alreadyAhead = currentState.items.slice(currentState.index).some(item => item.card.id === cardId);
        if (alreadyAhead) return currentState;
        return { ...currentState, items: [...currentState.items, cardItem] };
      });
    } finally {
      if (queueRequest === requestId.current) {
        inFlightCards.current.delete(cardId);
        if (waitForReceipt) {
          gradeInFlight.current = false;
          setGrading(false);
        }
        if (inFlightCards.current.size === 0) onBusyChange?.(false);
      }
    }
  }, [client, current, state, waitForReceipt, onGraded, onBusyChange]);

  const practiceAgainCards = useCallback(() => {
    if (!againItems.length) return;
    const replay = [...againItems];
    setAgainItems([]);
    setGradeError("");
    setSelectedGrade(null);
    setState({ kind: "ready", items: replay, index: 0, flipped: false });
  }, [againItems]);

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
  const flipped = state.kind === "ready" && state.flipped;
  const assistantHref = current ? studyConversationHref({
    courseId: current.card.courseId ?? undefined,
    purpose: "card_answer",
    label: current.card.skillLabel ?? "当前记忆卡片",
    fragment: `${current.card.front}${flipped ? `\n参考内容：${current.card.back}` : ""}`.slice(0, 4000),
    returnTo,
  }) : "";

  return (
    <section aria-label={compact ? "当前记忆卡片" : undefined} className={embedded ? compact ? "space-y-3" : "space-y-5" : "flex h-full min-h-0 w-full flex-col bg-bg"}>
      {embedded ? !compact ? <header className="space-y-1"><div className="flex items-center justify-between gap-3"><h2 className="text-lg font-semibold">记忆卡片</h2>{headerActions}</div></header> : null : <PageHeader
        title="记忆卡片"
        action={headerActions}
      />}
      <div className={embedded ? "space-y-4" : "min-h-0 flex-1 overflow-y-auto px-5 py-5 sm:px-7"}>
        {studySessionV2 && lastReceipt ? <p role="status" className="text-sm text-text-2">上一张回忆情况已保存：{cardGradeOptions.find(option => option.grade === lastReceipt.grade)?.label}。{cardEvidenceNotice(lastReceipt.evidence)}</p> : null}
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
        {state.kind === "ready" && state.items.length > 0 && state.index >= state.items.length ? (
          <EmptyState
            title="这组记忆卡片已经处理完毕"
            description={againItems.length > 0 ? `本次完成 ${state.items.length} 张，其中 ${againItems.length} 张标为重来，趁热再过一遍效果最好。` : `本次完成 ${state.items.length} 张。`}
            action={
              <div className="flex flex-wrap items-center gap-2">
                {againItems.length > 0 ? (
                  <button type="button" className={ui.primary} onClick={practiceAgainCards}>
                    巩固本次重来卡（{againItems.length}）
                  </button>
                ) : null}
                <Link href="/opening/today" className={secondaryButtonClass}>
                  返回开始
                </Link>
              </div>
            }
          />
        ) : null}
        {state.kind === "ready" && current ? (
          <ContentBlock width="wide"><div className={`flex w-full min-w-0 flex-col ${compact ? "gap-2" : "gap-5"}`}>
            <progress value={state.index} max={state.items.length} aria-label="本组卡片已完成" className="h-[3px] w-full overflow-hidden rounded-full border-0 bg-surface-2 text-accent [&::-webkit-progress-bar]:bg-surface-2 [&::-webkit-progress-value]:bg-accent [&::-moz-progress-bar]:bg-accent" />
            <div className="flex items-end justify-between gap-3">
              <p className="text-xs text-text-3">{cardReviewKind(current.card) === "question" ? "做一道新变式" : "回忆这个知识点"}</p>
              <span className="text-sm tabular-nums text-text-3">
                第 {Math.min(state.index + 1, state.items.length)}/{state.items.length} 张
              </span>
            </div>
            {gradeError && !(studySessionV2 && cardReviewKind(current.card) === "concept") ? (
              <p className="text-sm text-danger" role="alert">
                {gradeError}
              </p>
            ) : null}
            {cardReviewKind(current.card) === "question" ? <CardVariantReview key={current.card.id} cardId={current.card.id} client={client} onBusyChange={busy => {
                if (variantQueueRequest !== requestId.current) return;
                gradeInFlight.current = busy; setGrading(busy); onBusyChange?.(busy);
              }}
              onComplete={result => {
                if (variantQueueRequest !== requestId.current) return;
                setState(value => advanceGradedCard(value, current.card.id, variantQueueRequest, requestId.current));
                onGraded?.(current.card.id, result);
              }} /> : cardReviewKind(current.card) === null ? <div className="space-y-3 rounded-lg border border-line p-4">
                <p className="text-sm">这张旧卡片适合怎样复习？</p><p className="text-sm text-text-2">{current.card.front}</p>
                <div className="flex flex-wrap gap-2"><button type="button" className={ui.primary} disabled={grading} onClick={() => void classify("question")}>题目：做新变式</button>
                <button type="button" className={ui.secondary} disabled={grading} onClick={() => void classify("concept")}>定义或术语：翻卡回忆</button></div>
              </div> : <>
            {studySessionV2 ? <StudySessionShell
              view={cardStudySessionView(current, { index: state.index, total: state.items.length }, state.flipped, selectedGrade)}
              pending={grading} error={gradeError}
              onPrimary={() => {
                if (gradeInFlight.current) return;
                if (!state.flipped) setState(value => value.kind === "ready" ? { ...value, flipped: true } : value);
                else if (selectedGrade) void gradeCard(selectedGrade);
              }}
              onSelectGrade={grade => { if (!gradeInFlight.current) setSelectedGrade(grade); }}
              onReload={() => { if (!gradeInFlight.current) setRetryToken(value => value + 1); }}
              onPause={() => {}} onHelp={() => {}} onEdit={() => {}} onChoosePhoto={() => {}} onRemovePhoto={() => {}}
            /> : <>
            <CardStack front={current.card.front} back={current.card.back} flipped={state.flipped} disabled={grading} remaining={state.items.length - state.index} exiting={false} entering={state.index > 0} exitDirection={exitDirection}
              onFlip={() => setState(currentState => currentState.kind === "ready" ? { ...currentState, flipped: !currentState.flipped } : currentState)}
              onGrade={gradeCard} />
            </>}
            {current.card.originObservationRootId ? <CardObservationOrigin key={current.card.id} observationId={current.card.originObservationRootId} onChanged={() => void refresh()} /> : null}
            <Link className={ui.quiet} href={assistantHref} onClick={event => {
              if (!flipped || event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
              event.preventDefault();
              openAssistantDrawer(assistantHref, "请用一句话点破这张卡片的关键。");
            }}>{flipped ? "1句话点破" : "围绕这张卡片提问"}</Link>
            {!studySessionV2 ? <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              {gradeOptions.map(({ grade, label, icon: Icon }) => (
                <button
                  key={grade}
                  type="button"
                  className={ui.secondary}
                  disabled={!state.flipped || grading}
                  onClick={() => void gradeCard(grade)}
                >
                  <Icon size={16} aria-hidden />
                  {label}
                </button>
              ))}
            </div> : null}
            </>}
          </div></ContentBlock>
        ) : null}
        {state.kind === "ready" && !compact && cardReviewKind(current?.card ?? { tags: [] }) === "concept" ? <ContentBlock width="wide"><details className="text-xs text-text-2"><summary className="cursor-pointer py-2">复习安排</summary><p className="py-2 leading-5">根据这次回忆的情况安排下一次复习，逐步记牢这个知识点。</p><LearnerStateCard courseId={current?.card.courseId ?? undefined} revision={state.index} /></details></ContentBlock> : null}
      </div>
    </section>
  );
}
