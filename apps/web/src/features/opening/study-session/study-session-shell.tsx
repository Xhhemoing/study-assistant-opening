"use client";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { LearningProse } from "../assistant/learning-prose";
import { SuccessCheck } from "../v3/motion/feedback";
import { useTransitionRouter } from "../v3/motion/view-transition";
import { ui } from "../design/ui";
import { ConfidenceChoice } from "./confidence-choice";
import { ConversationThread } from "./conversation-thread";
import { appendConversationEntry, conversationEntry, primaryAction, resultLabel, type ConversationEntry, type PreAnswerConfidence, type ResultAssistance, type StudySessionPort, type StudySessionView } from "./model";
import { StepRenderer } from "./step-renderers";

type Handlers = {
  onPrimary: () => void; onHelp: () => void; onPause: () => void; onReload: () => void;
  onEdit: Parameters<typeof StepRenderer>[0]["onEdit"]; onChoosePhoto: (file: File) => void; onRemovePhoto: () => void;
  onSelectGrade?: Parameters<typeof StepRenderer>[0]["onSelectGrade"];
  onRedo?: () => void;
  onChangeExplanation?: () => void;
  onContinue?: () => void;
  onAssistance?: (value: ResultAssistance) => void;
  onConfidence?: (value: PreAnswerConfidence | null) => void;
};

/**
 * One session screen: top bar, the current step, one primary action. Help and "more" open on demand.
 * With `conversation` the main area is the chronological thread and a successor card carries the primary action.
 */
export function StudySessionShell({ view, pending = false, error = "", content, conversation, ...on }: {
  view: StudySessionView; pending?: boolean; error?: string; content?: ReactNode; conversation?: { history: ConversationEntry[]; scrollCursor?: { current: string | null } };
} & Handlers) {
  const [helpOpen, setHelpOpen] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const helpId = useId(), moreId = useId();
  const helpButton = useRef<HTMLButtonElement>(null);
  const remediation = view.next?.choiceReason === "remediation_limit";
  const primary = remediation ? { kind: "next" as const, label: on.onChangeExplanation ? "换个讲法" : view.next!.label, disabled: pending } : primaryAction(view, pending);
  const locked = pending || view.sealed || Boolean(view.result);
  const card = view.step.kind === "card";
  const StepBody = card ? "div" : "main";
  const questionStep = view.step.kind === "question" ? view.step : null;
  const helpAllowed = questionStep !== null && !(questionStep.purpose === "retest" && !view.result);
  const time = view.step.estimateMinutes != null ? `约 ${view.step.estimateMinutes} 分钟` : view.budgetMinutes != null ? `本次时长 ${view.budgetMinutes} 分钟` : null;
  const hasReasons = Boolean(view.result?.detail || view.result?.nextStep || view.next?.reason);
  useEffect(() => { setHelpOpen(false); setMoreOpen(false); }, [view.step.id]);
  useEffect(() => { if (!helpAllowed) setHelpOpen(false); }, [helpAllowed]);
  useEffect(() => {
    if (!helpOpen && !moreOpen) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      if (helpOpen) { setHelpOpen(false); helpButton.current?.focus(); } else setMoreOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [helpOpen, moreOpen]);
  const primaryButton = remediation && !on.onChangeExplanation ? <a data-primary-action className={ui.primary} href={view.next!.href} aria-disabled={pending || undefined} onClick={event => { if (pending) event.preventDefault(); }}>{view.next!.label}</a> : <button type="button" data-primary-action className={ui.primary} disabled={primary.disabled} aria-busy={pending || undefined} onClick={remediation ? on.onChangeExplanation : on.onPrimary}>
    {pending ? "正在保存…" : primary.label}
  </button>;
  const continueButton = primary.kind === "redo" && on.onContinue
    ? <button type="button" className={ui.secondary} disabled={primary.disabled} aria-busy={pending || undefined} onClick={on.onContinue}>看下一步安排</button> : null;
  const successorCard = Boolean(conversation && (view.next || primary.kind === "next"));
  const primaryInThread = successorCard && primary.kind === "next";
  const remediationActions = remediation ? <div className="flex flex-wrap gap-2">
    {primaryButton}
    {view.next!.alternatives.map(link => <a key={link.href} className={ui.quiet} href={link.href} aria-disabled={pending || undefined} onClick={event => { if (pending) event.preventDefault(); }}>到课程路线重新选择</a>)}
    <button type="button" className={ui.secondary} disabled={pending} onClick={on.onPause}>暂缓并保存</button>
  </div> : null;

  return <section className="mx-auto flex min-h-full max-w-(--layout-prose) flex-col text-text" aria-label="学习会话">
    {!card ? <header className="sticky top-0 z-10 flex items-center gap-3 border-b border-line bg-bg/95 px-4 py-2 backdrop-blur">
      <div className="min-w-0 flex-1">
        <h1 className="truncate text-sm font-semibold">{view.step.title}</h1>
        <ol className="mt-1.5 flex max-w-64 gap-1" aria-label={`第 ${view.position.index + 1} 步，共 ${view.position.total} 步`}>
          {Array.from({ length: view.position.total }, (_, index) => <li key={index}
            className={`h-1 flex-1 rounded-pill transition-colors duration-(--duration-state) ${index < view.position.index ? "bg-text-3" : index === view.position.index ? "bg-text" : "bg-line"}`} />)}
        </ol>
      </div>
      {time ? <span className="shrink-0 text-xs tabular-nums text-text-2">{time}</span> : null}
      {view.step.kind !== "photo_practice" ? <div className="relative">
        <button type="button" className={ui.icon} aria-label="更多" aria-haspopup="menu" aria-expanded={moreOpen} aria-controls={moreId} onClick={() => setMoreOpen(value => !value)}>⋯</button>
        {moreOpen ? <div id={moreId} role="menu" className="absolute right-0 top-10 z-20 grid min-w-40 rounded-tile border border-line bg-popover p-1 shadow-float motion-safe:animate-pop">
          <button type="button" role="menuitem" className={`${ui.quiet} justify-start`} disabled={pending} onClick={() => { setMoreOpen(false); on.onPause(); }}>暂停并保存</button>
          <button type="button" role="menuitem" className={`${ui.quiet} justify-start`} disabled={pending} onClick={() => { setMoreOpen(false); on.onReload(); }}>重新读取</button>
        </div> : null}
      </div> : null}
    </header> : null}

    {conversation ? <main className="flex-1 space-y-6 px-4 py-6">
      <ConversationThread history={conversation.history} scrollCursor={conversation.scrollCursor} view={remediation ? { ...view, next: { ...view.next!, alternatives: [] } } : view}
        step={<StepRenderer step={view.step} answer={view.answer} locked={locked} photo={view.photo}
          onEdit={on.onEdit} onSelectGrade={on.onSelectGrade} onChoosePhoto={on.onChoosePhoto} onRemovePhoto={on.onRemovePhoto} content={content} />}
        feedbackActions={<>
          {!remediation && view.canRedo && on.onRedo && primary.kind !== "redo" ? <button type="button" className={ui.secondary} disabled={pending} onClick={on.onRedo}>改这道题</button> : null}
          {successorCard ? null : continueButton}
        </>}
        successor={successorCard ? { action: remediationActions ?? (primaryInThread ? primaryButton : continueButton) } : null} />
      {view.blocked ? <p role="alert" className="text-sm text-warn">{view.blocked}</p> : null}
      {error ? <p role="alert" className="text-sm text-danger">{error}</p> : null}
    </main> : <StepBody key={card ? "card" : view.step.id} className="flex-1 space-y-6 px-4 py-6 motion-safe:animate-text-in">
      <StepRenderer step={view.step} answer={view.answer} locked={locked} photo={view.photo}
        onEdit={on.onEdit} onSelectGrade={on.onSelectGrade} onChoosePhoto={on.onChoosePhoto} onRemovePhoto={on.onRemovePhoto} content={content} />
      {view.result ? <section aria-live="polite" aria-label="作答结果" className="space-y-2 rounded-tile border border-line bg-surface p-4 motion-safe:animate-pop">
        <p className="flex items-center gap-2 font-medium">
          {view.result.outcome === "correct" ? <SuccessCheck play label="" /> : null}{resultLabel(view.result)}
        </p>
        {view.next?.notice ? <p className="text-sm leading-7">{view.next.notice}</p> : null}
        {hasReasons ? <details className="text-sm leading-7 text-text-2">
          <summary className="cursor-pointer">为什么</summary>
          <div className="mt-2 space-y-2">
            {view.result.detail ? <p>{view.result.detail}</p> : null}
            {view.result.nextStep ? <div className="rounded-tile border border-line bg-accent-soft p-3 text-text"><p className="font-medium">下一步：{view.result.nextStep.label}</p><p>{view.result.nextStep.action}</p></div> : null}
            {view.next?.reason ? <p>{view.next.reason}</p> : null}
          </div>
        </details> : null}
        {!remediation && view.canRedo && on.onRedo && primary.kind !== "redo" ? <button type="button" className={ui.secondary} disabled={pending} onClick={on.onRedo}>改这道题</button> : null}
        {primary.kind === "redo" && on.onContinue ? <button type="button" className={ui.secondary} disabled={primary.disabled} aria-busy={pending || undefined} onClick={on.onContinue}>看下一步安排</button> : null}
      </section> : null}
      {!remediation && view.next?.alternatives.length ? <div className="flex flex-wrap gap-2">{view.next.alternatives.map(link =>
        <a key={link.href} className={ui.quiet} href={link.href}>{link.label}</a>)}</div> : null}
      {view.blocked ? <p role="alert" className="text-sm text-warn">{view.blocked}</p> : null}
      {error ? <p role="alert" className="text-sm text-danger">{error}</p> : null}
    </StepBody>}

    {view.assistance && on.onAssistance && !view.blocked && <label className="flex items-center gap-2 px-4 py-2 text-xs text-text-2">
      本题用过的帮助
      <select className={`${ui.input} h-9 w-auto text-sm`} disabled={locked} value={view.assistance}
        onChange={event => on.onAssistance!(event.currentTarget.value as ResultAssistance)}>
        <option value="independent" disabled={view.help.level !== "none"}>未使用数学帮助</option>
        <option value="hinted" disabled={view.help.level === "revealed"}>用过数学提示</option>
        <option value="revealed">看过本题解答</option>
        <option value="unknown" disabled={view.help.level !== "none"}>尚未确认</option>
      </select>
    </label>}
    {view.step.kind !== "photo_practice" || primary.kind !== "none" ? <footer className="sticky bottom-0 flex flex-wrap items-center justify-between gap-3 border-t border-line bg-bg/95 px-4 py-3 backdrop-blur">
      {helpAllowed ? <button ref={helpButton} type="button" className={ui.quiet} aria-expanded={helpOpen} aria-controls={helpId}
        onClick={() => setHelpOpen(value => !value)}>{view.help.hints.length ? `提示 · 已看 ${view.help.hints.length}` : "提示"}</button> : <span />}
      {view.confidence && on.onConfidence ? <ConfidenceChoice value={view.confidence.value} disabled={pending || view.confidence.locked} onChange={on.onConfidence}
        className="order-first w-full sm:order-none sm:ml-auto sm:w-auto" /> : null}
      {primaryInThread ? null : remediationActions ?? primaryButton}
    </footer> : null}

    {helpAllowed && helpOpen ? <aside id={helpId} aria-label="提示" className="fixed inset-x-0 bottom-0 z-30 max-h-[70dvh] space-y-3 overflow-auto rounded-t-(--radius-sheet) border border-line bg-popover p-4 shadow-overlay motion-safe:animate-sheet-in lg:inset-y-0 lg:left-auto lg:w-(--layout-companion) lg:max-h-none lg:rounded-none lg:motion-safe:animate-panel-in">
      <div className="flex items-center justify-between"><h2 className="font-medium">提示</h2>
        <button type="button" className={ui.quiet} onClick={() => { setHelpOpen(false); helpButton.current?.focus(); }}>收起</button></div>
      {view.help.hints.length ? <ol className="space-y-2">{view.help.hints.map(hint => <li key={hint.level} className="rounded-tile bg-surface-2 p-3 motion-safe:animate-text-in">
        <p className="text-xs text-text-3">{hint.level}. {hint.label}</p>
        <div className="prose-reading text-sm leading-7"><LearningProse text={hint.text} /></div>
      </li>)}</ol> : <p className="text-sm text-text-2">提示一次给一点，你的答案会保留。用过提示，这题会如实记为「用提示后答对」。</p>}
      {view.help.next ? <button type="button" className={ui.secondary} disabled={pending} onClick={on.onHelp}>看第 {view.help.next.level} 步：{view.help.next.label}</button>
        : view.help.blockedReason ? <p className="text-sm text-text-2">{view.help.blockedReason}</p> : null}
    </aside> : null}
  </section>;
}

/** State owner. It only talks to the port; every API detail lives in the adapter. */
export function StudySession({ port, onViewChange }: {
  port: StudySessionPort;
  onViewChange?: (view: StudySessionView | null, pending: boolean) => void;
}) {
  const [view, setView] = useState<StudySessionView | null>(null);
  const [history, setHistory] = useState<ConversationEntry[]>([]);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const busy = useRef(false), generation = useRef(0);
  // Survives a port change (the lesson owner rebuilds the port after each saved move) for this page load only.
  const lastShown = useRef<StudySessionView | null>(null);
  const scrollCursor = useRef<string | null>(null);
  const router = useTransitionRouter(true);
  function show(next: StudySessionView) {
    const previous = lastShown.current;
    if (previous && !previous.blocked && previous.step.id !== next.step.id) setHistory(entries => appendConversationEntry(entries, conversationEntry(previous)));
    lastShown.current = next;
    setView(next);
  }
  async function run(operation: () => Promise<StudySessionView | void>) {
    if (busy.current) return;
    busy.current = true; const current = generation.current; setPending(true); setError("");
    try { const next = await operation(); if (current === generation.current && next) show(next); }
    catch (reason) {
      if (current === generation.current) {
        setError(reason instanceof Error ? reason.message : "这一步还没确认，答案已保留，请重新读取。");
        try { const shown = port.current?.(); if (shown) show(shown); } catch { /* a failed read-back keeps the screen and the error above */ }
      }
    }
    finally { if (current === generation.current) { busy.current = false; setPending(false); } }
  }
  function sync(operation: () => StudySessionView) {
    try { show(operation()); setError(""); } catch (reason) { setError(reason instanceof Error ? reason.message : "答案还没保存。"); }
  }
  useEffect(() => {
    generation.current++; busy.current = false; setView(null);
    void run(port.load);
    return () => { generation.current++; };
  }, [port]);
  useEffect(() => { onViewChange?.(view, pending); }, [onViewChange, view, pending]);
  if (!view) return <section className="space-y-3 p-5" aria-label="学习会话">
    <p role="status" className="text-sm text-text-2">正在准备这一步…</p>
    {error ? <><p role="alert" className="text-sm text-danger">{error}</p><button type="button" className={ui.secondary} disabled={pending} onClick={() => void run(port.load)}>重新读取</button></> : null}
  </section>;
  const go = (href: string) => { if (router) router.push(href); else window.location.assign(href); };
  const continueSession = () => {
    if (pending || view.blocked) return;
    if (view.next?.choiceReason === "remediation_limit" && port.changeExplanation) void run(port.changeExplanation);
    else if (view.next) go(view.next.href);
    else void run(port.primary);
  };
  return <StudySessionShell view={view} pending={pending} error={error} conversation={{ history, scrollCursor }}
    onPrimary={() => {
      if (view.next?.choiceReason !== "remediation_limit" && primaryAction(view, pending).kind === "redo" && port.redo) void run(port.redo);
      else continueSession();
    }}
    onContinue={continueSession}
    onChangeExplanation={port.changeExplanation ? () => void run(port.changeExplanation!) : undefined}
    onHelp={() => void run(port.help)} onPause={() => void run(port.pause)} onReload={() => void run(port.load)}
    onRedo={port.redo ? () => void run(port.redo!) : undefined}
    onEdit={change => sync(() => port.edit(change))} onChoosePhoto={file => void run(() => port.choosePhoto(file))} onRemovePhoto={() => sync(port.removePhoto)}
    onAssistance={port.setAssistance ? value => sync(() => port.setAssistance!(value)) : undefined}
    onConfidence={port.setConfidence ? value => sync(() => port.setConfidence!(value)) : undefined} />;
}
