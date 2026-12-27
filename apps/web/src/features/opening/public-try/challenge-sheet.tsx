"use client";

import { useEffect, useRef, useState } from "react";
import { TransitionLink } from "../v3/motion/view-transition";
import {
  challenges,
  gradeTry,
  localizedChallenge,
  readTryReceipt,
  storageKey,
  type TryChallenge,
  type TryLocale,
  type TryReceipt,
} from "./challenges";
import { useChallengeClock } from "./challenge-clock";
import { materialPracticeHref, tryAuthHref } from "./continuation";
import { clearStoredTryHandoff, requestAndStoreTryHandoff } from "./handoff-client";

type Entry = "/login" | "/register";
const buttonClass = "min-h-11 rounded-ctl px-4 py-2 font-medium focus-visible:outline-2 focus-visible:outline-focus-ring";
const primary = buttonClass + " bg-ink text-on-ink hover:opacity-90 disabled:opacity-45";
const secondary = buttonClass + " border border-line-strong bg-surface hover:bg-surface-2";

const uiCopy = {
  zh: {
    title: "找出推导中的错步",
    subtitle: "选一道题，用 90 秒找出推导里出错的一步，再说说它为什么错。",
    topicLabel: "选择题目",
    toggleAria: "Switch language to English",
    timeLeft: "剩余时间",
    pause: "暂停",
    resume: "继续计时",
    start: "开始计时",
    restart: "重新作答",
    stepHeading: "哪一步出了错？",
    reasonHeading: "为什么这一步错了？",
    stepPrefix: (index: number) => `第 ${index + 1} 步`,
    expiredHeading: "时间到了，可以重新作答。",
    submit: "核对答案",
    diagnosisHeading: "错因诊断预览",
    storageBlocked: "本次诊断仅在当前页面显示。",
    loginCta: "登录并继续跟进这个错因",
    registerCta: "注册并继续跟进这个错因",
    copyButton: "复制诊断卡片",
    copiedButton: "已复制",
    copyFailedButton: "复制失败",
    copyFallbackHint: "当前环境不支持自动复制，请手动选中下方卡片内容。",
    retestHeading: "明日间隔复测预告",
    retestBody: (retest: string) => `24 小时与 7 天后，都可以用一道同类题脱离 AI 检验自己。${retest}`,
    verdict: (stepCorrect: boolean, reasonCorrect: boolean, brokenStep: number) =>
      stepCorrect
        ? (reasonCorrect ? "步骤和原因都找对了。" : "步骤找对了，再看看原因。")
        : (reasonCorrect ? "原因找对了，再看看出错的位置。" : `再看看第 ${brokenStep + 1} 步。`),
    keyPitfall: (brokenStep: number, reason: string) => `第 ${brokenStep + 1} 步 · ${reason}`,
  },
  en: {
    title: "Spot the Broken Step",
    subtitle: "Pick a derivation, find the flawed step in 90 seconds, and explain why it breaks.",
    topicLabel: "Choose a topic",
    toggleAria: "切换为中文",
    timeLeft: "Time left",
    pause: "Pause",
    resume: "Resume",
    start: "Start timer",
    restart: "Restart",
    stepHeading: "Which step is wrong?",
    reasonHeading: "Why is this step wrong?",
    stepPrefix: (index: number) => `Step ${index + 1}`,
    expiredHeading: "Time is up. You can start a fresh attempt.",
    submit: "Check answer",
    diagnosisHeading: "Blind-spot diagnosis",
    storageBlocked: "This diagnosis is shown on this page only.",
    loginCta: "Sign in to continue from this diagnosis",
    registerCta: "Sign up to continue from this diagnosis",
    copyButton: "Copy result card",
    copiedButton: "Copied",
    copyFailedButton: "Copy unavailable",
    copyFallbackHint: "Clipboard access is unavailable here. Select and copy the summary below.",
    retestHeading: "Spaced retest preview",
    retestBody: (retest: string) => `In 24 hours and again in 7 days, test yourself without AI on a sibling problem. ${retest}`,
    verdict: (stepCorrect: boolean, reasonCorrect: boolean, brokenStep: number) =>
      stepCorrect
        ? (reasonCorrect ? "You nailed both the broken step and the reason." : "Right step — now look closer at why it breaks.")
        : (reasonCorrect ? "Right reason — now look closer at which step breaks." : `Look closer at Step ${brokenStep + 1}.`),
    keyPitfall: (brokenStep: number, reason: string) => `Step ${brokenStep + 1} · ${reason}`,
  },
} as const;

export function formatDiagnosisCardText({
  question,
  receipt,
  locale,
  origin,
}: {
  question: TryChallenge;
  receipt: TryReceipt;
  locale: TryLocale;
  origin?: string;
}): string {
  const localized = localizedChallenge(question, locale);
  const { stepCorrect, reasonCorrect } = gradeTry(question, receipt.step, receipt.reason);
  const score = (stepCorrect ? 1 : 0) + (reasonCorrect ? 1 : 0);
  const query = new URLSearchParams();
  if (locale === "en") query.set("lang", "en");
  query.set("challenge", question.id);
  const baseOrigin = origin && /^https?:\/\//.test(origin) ? origin : "";
  const inviteUrl = `${baseOrigin}/try?${query.toString()}`;

  if (locale === "en") {
    const status = score === 2
      ? "2/2 — spotted both the broken step and why it breaks"
      : score === 1
        ? "1/2 — caught half the trap"
        : "0/2 — fell into the derivation trap";
    return [
      `[AIstudy 90-Second Blind-Spot Check] ${localized.topic}`,
      `My result: ${status} (answer kept hidden so it won't spoil you)`,
      `Can you spot the broken step in 90s? ${inviteUrl}`,
    ].join("\n");
  }
  const status = score === 2
    ? "2/2 · 一次揪出错步与原因"
    : score === 1
      ? "1/2 · 抓到一半盲区"
      : "0/2 · 踩进推导陷阱了";
  return [
    `【AIstudy 90秒错步体检】${localized.topic}`,
    `我的成绩：${status}（已隐藏具体答案防剧透）`,
    `来测测你 90 秒能不能一眼揪出错步：${inviteUrl}`,
  ].join("\n");
}

async function copyTextWithFallback(text: string): Promise<boolean> {
  try {
    if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch { /* Fall through to legacy selection copy. */ }

  if (typeof document === "undefined" || typeof document.execCommand !== "function") return false;
  const textarea = document.createElement("textarea");
  textarea.value = text;
  textarea.setAttribute("readonly", "");
  textarea.className = "sr-only";
  document.body.append(textarea);
  try {
    textarea.select();
    return document.execCommand("copy");
  } catch {
    return false;
  } finally {
    textarea.remove();
  }
}

export function ChallengeSheet({
  entry,
  initialLocale = "zh",
  initialChallengeId,
}: {
  entry: Entry;
  initialLocale?: TryLocale;
  initialChallengeId?: TryChallenge["id"];
}) {
  const initialQuestion = (initialChallengeId ? challenges.find(item => item.id === initialChallengeId) : undefined) ?? challenges[0];
  const [locale, setLocale] = useState<TryLocale>(initialLocale);
  const [question, setQuestion] = useState<TryChallenge>(initialQuestion);
  const [previous, setPrevious] = useState<TryReceipt | null>(null);
  const [attempt, setAttempt] = useState({ number: 0, focusStart: false });
  const text = uiCopy[locale];

  useEffect(() => {
    try {
      const saved = readTryReceipt(window.sessionStorage.getItem(storageKey));
      if (saved && (!initialChallengeId || saved.challenge === initialChallengeId)) {
        setQuestion(challenges.find(item => item.id === saved.challenge)!);
        setPrevious(saved);
      }
    } catch { /* Storage can be disabled for this tab. */ }
  }, [initialChallengeId]);

  function restart(next: TryChallenge, focus: boolean) {
    try { window.sessionStorage.removeItem(storageKey); } catch { /* The new attempt also works in memory. */ }
    clearStoredTryHandoff();
    setPrevious(null);
    setQuestion(next);
    setAttempt(value => ({ number: value.number + 1, focusStart: focus }));
  }

  return (
    <main lang={locale} className="mx-auto max-w-3xl px-4 py-8 text-ink sm:px-8 sm:py-14">
      <header className="mb-6 border-b border-line-strong pb-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <h1 className="font-serif text-3xl font-semibold sm:text-4xl">{text.title}</h1>
          <button
            type="button"
            onClick={() => setLocale(current => (current === "zh" ? "en" : "zh"))}
            aria-label={text.toggleAria}
            className="inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-ctl border border-line-strong bg-surface px-3 py-2 text-ui font-medium text-text-2 hover:bg-surface-2 focus-visible:outline-2 focus-visible:outline-focus-ring"
          >
            <span className={locale === "zh" ? "font-semibold text-text" : undefined}>中文</span>
            <span aria-hidden="true" className="text-text-3">/</span>
            <span className={locale === "en" ? "font-semibold text-text" : undefined}>EN</span>
          </button>
        </div>
        <p className="mt-3 text-read-lg text-text-2">{text.subtitle}</p>
      </header>
      <label className="mb-4 flex flex-wrap items-center gap-3 text-ui-lg font-medium">
        {text.topicLabel}
        <select className="min-h-11 rounded-ctl border border-line-strong bg-surface px-3 text-ink focus-visible:outline-focus-ring"
          value={question.id} onChange={event => {
            const next = challenges.find(item => item.id === event.target.value);
            if (next) restart(next, false);
          }}>
          {challenges.map(item => (
            <option key={item.id} value={item.id}>{localizedChallenge(item, locale).topic}</option>
          ))}
        </select>
      </label>
      <Attempt key={attempt.number} question={question} previous={previous} entry={entry} locale={locale}
        focusStart={attempt.focusStart} restart={() => restart(question, true)} />
      <p className="mt-6 text-ui text-text-2">
        <TransitionLink href={materialPracticeHref(locale)} className="font-medium text-accent underline underline-offset-4">
          {locale === "en" ? "Paste your own question or handout →" : "粘贴自己的题目或讲义 →"}
        </TransitionLink>
      </p>
    </main>
  );
}

function Choices({ name, title, choices, selected, onSelect, disabled, stepPrefix }: {
  name: "step" | "reason"; title: string; choices: readonly string[];
  selected: number | null; onSelect: (value: number) => void; disabled: boolean;
  stepPrefix: (index: number) => string;
}) {
  return (
    <fieldset disabled={disabled} className="mt-6 min-w-0">
      <legend className="mb-2 text-read font-semibold">{title}</legend>
      <div className="divide-y divide-line rounded-md border border-line">
        {choices.map((choiceText, index) => (
          <label key={`${name}-${index}`} className="flex min-h-12 items-baseline gap-3 px-3 py-3 has-checked:bg-accent-soft has-focus-visible:outline-2 has-focus-visible:outline-focus-ring has-enabled:cursor-pointer has-enabled:hover:bg-surface-2">
            <input type="radio" name={name} value={index} checked={selected === index}
              onChange={() => onSelect(index)} className="shrink-0 accent-accent" />
            <span className="text-read">
              {name === "step" && <span className="mr-2 whitespace-nowrap font-medium text-text-2">{stepPrefix(index)}</span>}
              {choiceText}
            </span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

function Attempt({ question, previous, entry, locale, restart, focusStart }: {
  question: TryChallenge; previous: TryReceipt | null; entry: Entry; locale: TryLocale; restart: () => void; focusStart: boolean;
}) {
  const clock = useChallengeClock();
  const [started, setStarted] = useState(false);
  const [step, setStep] = useState<number | null>(null);
  const [reason, setReason] = useState<number | null>(null);
  const [answer, setAnswer] = useState<TryReceipt | null>(null);
  const [stored, setStored] = useState(true);
  const [copyState, setCopyState] = useState<"idle" | "copied" | "failed">("idle");
  const receipt = answer ?? previous;
  const startButton = useRef<HTMLButtonElement>(null);
  const resultHeading = useRef<HTMLHeadingElement>(null);
  const copyResetTimer = useRef<number | null>(null);
  const handoffController = useRef<AbortController | null>(null);
  const handoffPending = useRef<Promise<unknown> | null>(null);
  const navigatingToAuth = useRef(false);
  const unmounted = useRef(false);
  const expired = !receipt && clock.seconds === 0;
  const paused = started && !clock.running && !receipt && !expired;
  const localized = localizedChallenge(question, locale);
  const text = uiCopy[locale];

  useEffect(() => { if (focusStart) startButton.current?.focus(); }, [focusStart]);
  useEffect(() => { if (answer || expired) resultHeading.current?.focus(); }, [answer, expired]);
  useEffect(() => {
    const resetAuthNavigation = () => { navigatingToAuth.current = false; };
    window.addEventListener("pageshow", resetAuthNavigation);
    return () => {
      window.removeEventListener("pageshow", resetAuthNavigation);
      unmounted.current = true;
      if (copyResetTimer.current !== null) window.clearTimeout(copyResetTimer.current);
      handoffController.current?.abort();
      handoffController.current = null;
      handoffPending.current = null;
    };
  }, []);

  function ensureStarted() {
    if (!clock.running && !started && !expired && !receipt) {
      setStarted(true);
      clock.start();
    }
  }

  function handleSelectStep(value: number) {
    ensureStarted();
    setStep(value);
  }

  function handleSelectReason(value: number) {
    ensureStarted();
    setReason(value);
  }

  function submit() {
    if (!clock.running || step === null || reason === null || expired || !clock.stop()) return;
    const result = { challenge: question.id, step, reason };
    try {
      window.sessionStorage.setItem(storageKey, JSON.stringify(result));
      // A deep link can start a new question without going through restart().
      // Retire the previous handoff only once the new answer can be recovered.
      clearStoredTryHandoff();
    } catch { setStored(false); }
    handoffController.current?.abort();
    handoffController.current = null;
    handoffPending.current = null;
    const { stepCorrect, reasonCorrect } = gradeTry(question, step, reason);
    if (!stepCorrect || !reasonCorrect) {
      const controller = new AbortController();
      handoffController.current = controller;
      const pending = requestAndStoreTryHandoff(result, undefined, {
        signal: controller.signal,
        shouldCommit: () => handoffController.current === controller && !controller.signal.aborted,
      }).finally(() => {
        if (handoffPending.current === pending) handoffPending.current = null;
      });
      handoffPending.current = pending;
    }
    setAnswer(result);
  }

  function handleAuthClick(event: React.MouseEvent<HTMLAnchorElement>, authHref: string) {
    if (
      event.defaultPrevented
      || event.button !== 0
      || event.metaKey
      || event.ctrlKey
      || event.shiftKey
      || event.altKey
    ) {
      return;
    }
    if (navigatingToAuth.current) {
      event.preventDefault();
      return;
    }
    const pending = handoffPending.current;
    if (!pending) return;
    event.preventDefault();
    navigatingToAuth.current = true;
    const activeController = handoffController.current;
    let timerId: number | null = null;
    const timeout = new Promise<void>(resolve => {
      timerId = window.setTimeout(resolve, 1500);
    });
    void Promise.race([pending, timeout]).finally(() => {
      if (timerId !== null) window.clearTimeout(timerId);
      if (unmounted.current || handoffController.current !== activeController) {
        navigatingToAuth.current = false;
        return;
      }
      window.location.assign(authHref);
    });
  }

  async function handleCopyDiagnosis() {
    if (!receipt) return;
    const origin = typeof window !== "undefined" ? window.location.origin : undefined;
    const cardText = formatDiagnosisCardText({ question, receipt, locale, origin });
    const ok = await copyTextWithFallback(cardText);
    setCopyState(ok ? "copied" : "failed");
    if (copyResetTimer.current !== null) window.clearTimeout(copyResetTimer.current);
    copyResetTimer.current = window.setTimeout(() => setCopyState("idle"), 2500);
  }

  const copyButtonLabel = copyState === "copied"
    ? text.copiedButton
    : copyState === "failed"
      ? text.copyFailedButton
      : text.copyButton;

  return (
    <article className="rounded-card border border-line bg-surface p-4 shadow-card sm:p-8">
      <h2 className="font-serif text-xl font-semibold leading-relaxed sm:text-2xl">{localized.question}</h2>
      {!receipt && (
        <div className="mt-4 flex flex-wrap items-center gap-3 border-y border-line py-2">
          <span className="text-ui-lg text-text-2">{text.timeLeft}</span>
          <span role="timer" aria-label={text.timeLeft} className="mr-auto font-mono text-xl tabular-nums">
            {Math.floor(clock.seconds / 60).toString().padStart(2, "0")}:{(clock.seconds % 60).toString().padStart(2, "0")}
          </span>
          {!expired && <button type="button" className={secondary} ref={startButton} onClick={() => {
            if (clock.running) clock.stop();
            else { setStarted(true); clock.start(); }
          }}>{clock.running ? text.pause : started ? text.resume : text.start}</button>}
          {started && !expired && <button type="button" className={buttonClass} onClick={restart}>{text.restart}</button>}
        </div>
      )}
      <Choices title={text.stepHeading} name="step" choices={localized.steps} selected={receipt?.step ?? step}
        onSelect={handleSelectStep} disabled={!!receipt || expired || paused} stepPrefix={text.stepPrefix} />
      <Choices title={text.reasonHeading} name="reason" choices={localized.reasons} selected={receipt?.reason ?? reason}
        onSelect={handleSelectReason} disabled={!!receipt || expired || paused} stepPrefix={text.stepPrefix} />
      {expired ? (
        <section className="mt-6">
          <h3 ref={resultHeading} tabIndex={-1} className="mb-3 font-semibold">{text.expiredHeading}</h3>
          <button type="button" className={secondary} onClick={restart}>{text.restart}</button>
        </section>
      ) : receipt ? (
        <section aria-labelledby="try-diagnosis" className="mt-8 border-t border-line-strong pt-6">
          <h3 id="try-diagnosis" tabIndex={-1} ref={resultHeading} className="font-serif text-2xl font-semibold">{text.diagnosisHeading}</h3>
          <Diagnosis question={question} receipt={receipt} locale={locale} />
          {!stored && <p className="mt-2 text-ui-lg text-text-2">{text.storageBlocked}</p>}
          <div className="mt-5 flex flex-wrap items-center gap-2">
            {(() => {
              const authHref = tryAuthHref(
                entry,
                locale === "en"
                  ? { challenge: receipt.challenge, step: receipt.step, lang: "en" }
                  : { challenge: receipt.challenge, step: receipt.step },
              );
              return (
                <a className={primary} href={authHref} onClick={event => handleAuthClick(event, authHref)}>
                  {entry === "/login" ? text.loginCta : text.registerCta}
                </a>
              );
            })()}
            <button type="button" className={secondary} onClick={() => { void handleCopyDiagnosis(); }}>
              {copyButtonLabel}
            </button>
            <button type="button" className={secondary} onClick={restart}>{text.restart}</button>
          </div>
          {copyState === "failed" && (
            <div className="mt-3 space-y-1">
              <p className="text-ui text-text-2">{text.copyFallbackHint}</p>
              <textarea
                readOnly
                rows={4}
                aria-label={text.copyButton}
                value={formatDiagnosisCardText({
                  question,
                  receipt,
                  locale,
                  origin: typeof window !== "undefined" ? window.location.origin : undefined,
                })}
                className="w-full rounded-md border border-line bg-surface-2 p-3 font-mono text-ui text-text"
              />
            </div>
          )}
        </section>
      ) : (
        <button type="button" className={primary + " mt-6"} disabled={!clock.running || step === null || reason === null || expired} onClick={submit}>{text.submit}</button>
      )}
    </article>
  );
}

function Diagnosis({ question, receipt, locale }: { question: TryChallenge; receipt: TryReceipt; locale: TryLocale }) {
  const { stepCorrect, reasonCorrect } = gradeTry(question, receipt.step, receipt.reason);
  const localized = localizedChallenge(question, locale);
  const text = uiCopy[locale];
  const verdict = text.verdict(stepCorrect, reasonCorrect, question.brokenStep);
  return (
    <div className="mt-3 space-y-2 text-read">
      <p className="font-semibold">{verdict}</p>
      <p>{text.keyPitfall(question.brokenStep, localized.reasons[question.correctReason])}</p>
      <p>{localized.diagnosis}</p>
      <div className="mt-4 rounded-md bg-surface-2 p-4">
        <h4 className="font-semibold">{text.retestHeading}</h4>
        <p>{text.retestBody(localized.retest)}</p>
      </div>
    </div>
  );
}
