"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { calculatedHere, practiceAttemptTime, practiceItems } from "../math1-exam-store";
import type {
  Math1CurriculumPayload, Math1PracticeTarget, Math1ReviewReply, Math1ReviewRequest, Math1SprintPersistedState,
} from "../math1-exam-types";
import { MATH1_ATOM_LESSONS } from "./math1-lessons-data";
import { requestedRetest, saveRetestEvent } from "../workbench-identity";

type Props = {
  curriculum: Math1CurriculumPayload;
  state: Math1SprintPersistedState;
  syncCode: string | null;
  onPractice: (target: Math1PracticeTarget) => void;
  onLearn: (id: string, target?: Math1PracticeTarget) => void;
  onReviews: (reviews: Math1ReviewReply["reviews"]) => void;
};

const formatTime = (ms: number) => new Date(ms).toLocaleString("zh-CN", {
  month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit",
});

export function Math1ReviewPanel({ curriculum, state, syncCode, onPractice, onLearn, onReviews }: Props) {
  const practiced = useMemo(() => practiceItems(curriculum).filter(item => state.ledger[item.id])
    .sort((a, b) => practiceAttemptTime(state.ledger[b.id]!) - practiceAttemptTime(state.ledger[a.id]!)),
    [curriculum, state.ledger]);
  const lessons = Object.entries(state.lessons ?? {}).filter(([id]) => MATH1_ATOM_LESSONS[id])
    .sort((a, b) => b[1].updatedAt - a[1].updatedAt);
  const needsReview = new Set(practiced.map(item => item.atomId));
  for (const [id, lesson] of lessons) if (lesson.picked) needsReview.add(id);
  for (const q of curriculum.diagnosticQuestions) {
    const answer = state.firstAnswers?.[q.id];
    if (answer && answer !== q.correctOption) needsReview.add(q.atomId);
  }
  const topics = curriculum.atoms.filter(a => needsReview.has(a.id)).map(a => a.id).join(",");
  const latestMiss = useMemo(() => {
    const times: Record<string, number> = {};
    for (const item of practiced) {
      const row = state.ledger[item.id]!;
      if (row.outcome === "retry") times[item.atomId] ??= practiceAttemptTime(row);
    }
    return times;
  }, [practiced, state.ledger]);
  const [reply, setReply] = useState<Math1ReviewReply>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [value, setValue] = useState("");
  const [choice, setChoice] = useState<number>();
  const [finished, setFinished] = useState<string>();
  const dialog = useRef<HTMLDialogElement>(null);
  const details = useRef<HTMLDetailsElement>(null);
  const sequence = useRef(0);
  const send = useCallback(async (review: Math1ReviewRequest) => {
    const current = ++sequence.current;
    setBusy(true);
    setError("");
    try {
      const res = await fetch("/api/opening/practice/math1-exam", {
        method: "POST", headers: { "Content-Type": "application/json" },
        keepalive: review.type === "abandon",
        body: JSON.stringify({ action: "review_math1", syncCode: syncCode ?? undefined, review }),
      });
      const data = await res.json() as Math1ReviewReply;
      if (current !== sequence.current) return;
      if (res.status === 422 && data.error) {
        setError(data.error);
        return;
      }
      if (!Array.isArray(data.reviews)) throw new Error("review unavailable");
      setReply(data);
      onReviews(data.reviews);
      if (data.error) setError(data.error);
      if (review.type === "answer") setFinished(review.atomId);
      if (data.question) {
        setChoice(undefined);
        setValue("");
        setFinished(undefined);
      }
    } catch {
      if (current !== sequence.current) return;
      if (review.type === "abandon") setReply(prev => prev && { ...prev, question: undefined });
      setError("复测服务暂时不可用，稍后可重试。");
    } finally {
      if (current === sequence.current) setBusy(false);
    }
  }, [syncCode, onReviews]);

  const schedule = useCallback(() => send({
    type: "schedule", atomIds: topics ? topics.split(",") : [], latestMiss,
  }), [send, topics, latestMiss]);
  useEffect(() => {
    void schedule();
    return () => { sequence.current++; };
  }, [schedule]);
  const question = reply?.question;
  const abandon = useCallback(() => {
    if (!question || busy) return;
    if (question.warmup) {
      setReply(prev => prev && { ...prev, question: undefined });
      setError("");
      return;
    }
    void send({ type: "abandon", atomId: question.atomId, attemptId: question.attemptId });
  }, [question, busy, send]);
  useEffect(() => {
    if (!question || question.warmup) return;
    window.addEventListener("pagehide", abandon);
    return () => window.removeEventListener("pagehide", abandon);
  }, [question, abandon]);
  useEffect(() => {
    if (question) dialog.current?.showModal();
    else if (dialog.current?.open) dialog.current.close();
  }, [question]);
  useEffect(() => {
    if (!reply || question) return;
    if (details.current && reply.reviews.some(row => String(row.dueAt) === requestedRetest())) details.current.open = true;
    const upcoming = reply.reviews.flatMap(r => r.dueAt && r.dueAt > reply.now ? [r.dueAt] : []);
    if (!upcoming.length) return;
    const timer = setTimeout(() => void schedule(), Math.min(...upcoming) - reply.now + 100);
    return () => clearTimeout(timer);
  }, [reply, question, schedule]);

  const appointment = requestedRetest();
  const reviews = [...(reply?.reviews ?? [])].sort((a, b) => Number(String(b.dueAt) === appointment) -
    Number(String(a.dueAt) === appointment) || (a.dueAt ?? Infinity) - (b.dueAt ?? Infinity));
  const missed = practiced.find(item => state.ledger[item.id]?.outcome === "retry" &&
    !reviews.some(r => r.atomId === item.atomId && r.lastPassedAt !== undefined &&
      r.lastPassedAt >= practiceAttemptTime(state.ledger[item.id]!)));
  const due = reviews.filter(r => r.dueAt && r.dueAt <= reply!.now);
  const passed = reviews.filter(r => Boolean(r.longTermMastered)).length;
  const sprintCount = reviews.filter(r => Boolean(r.sprintPassed) && !r.longTermMastered).length;
  const ready = reviews.some(r => r.warmup === "ready" && r.dueAt && r.dueAt > reply!.now);
  const result = reply?.result;
  const retryTarget = practiced.find(item => item.atomId === finished)?.target;
  const written = practiced.filter(item => "problemId" in item.target).length;
  const title = (id: string) => curriculum.atoms.find(a => a.id === id)?.titleZh;
  function leave() {
    if (details.current) details.current.open = false;
  }
  if (!topics && !lessons.length && !reviews.length) return null;
  return (
    <details ref={details} className="mx-auto mb-4 max-w-6xl rounded-card border border-line bg-studio-panel px-4 text-sm">
      <summary className="flex cursor-pointer flex-wrap items-center gap-3 py-3 text-xs text-text-2">
        <strong className="text-sm text-studio-pine">学习记录与复测 ▾</strong>
        <span>书面 {written}/15 · 变式 {practiced.length - written}/10</span>
        {ready && <span className="text-studio-pine">现在可练同考点新题</span>}
        {sprintCount > 0 && <span className="text-studio-pine">○ 考前即练已过 {sprintCount}</span>}
        {passed > 0 && <span className="text-verified">● 48h 长期复测通过 {passed}</span>}
        {due.length > 0 && <strong className="text-vermilion">{due.length} 项可复测</strong>}
        {error && <span className="text-vermilion">复测需重试</span>}
      </summary>
      <div className="space-y-3 border-t border-line py-4">
        {missed && !question && !result && (
          <button className="min-h-10 rounded-md bg-studio-pine-soft px-3 text-left text-studio-pine"
            type="button" onClick={() => { leave(); onLearn(missed.atomId, missed.target); }}>
            先补 {missed.id} · {title(missed.atomId)} →
          </button>
        )}
        {error && !question && <p role="alert">{error} <button type="button" onClick={schedule} className="underline">刷新记录</button></p>}
        {result && finished && (
          <div role="status" className="rounded-md bg-studio-well p-3">
            <strong>{title(finished)} · {result.passed
              ? result.warmup ? "这次答对了，还需闭卷换题" : "● 本考点通过复测"
              : result.concept ? "先核对列式，再重算" : result.calculation ? "数值对了，再看判断依据" : "先看条件，再重新列式"}</strong>
            <p>计算{result.calculation ? "正确" : "有误"} · 判断{result.concept ? "正确" : "有误"}</p>
            <p className="mt-1">{result.explanation}</p>
            {!result.passed && (result.concept && retryTarget
              ? <button type="button" className="min-h-11 text-studio-pine" onClick={() => {
                leave();
                onPractice(retryTarget);
              }}>回原题重算 →</button>
              : <button type="button" className="min-h-11 text-studio-pine" onClick={() => {
                leave();
                onLearn(finished, retryTarget);
              }}>看这个考点的例题 →</button>)}
          </div>
        )}
        {reviews.length > 0 && <section>
          <h3 className="font-semibold">现在练一题 · 48 小时后换题复测</h3>
          <p className="my-1 text-xs text-text-2">即时练习只记录本次表现。闭卷复测会改变题目条件，计算和判断都对才通过。限一次提交，中途退出需等下次换题。</p>
          {reviews.map(r => (
            <div key={r.atomId} className="flex flex-wrap items-center justify-between gap-2 py-1.5 text-xs">
              <span>{String(r.dueAt) === requestedRetest() ? "日历预约的复测" : title(r.atomId)}</span>
              {r.longTermMastered ? <span className="text-verified">● 已通过 48h 长期复测 · {formatTime(r.updatedAt)}</span>
                : r.dueAt === null ? <span className="text-text-3">待排期复测</span>
                : r.dueAt > reply!.now ? <>
                  {r.warmup === "ready" ? <button type="button" disabled={busy}
                    className="min-h-10 rounded-md bg-studio-pine-soft px-3 text-studio-pine"
                    onClick={() => void send({ type: "warmup", atomId: r.atomId })}>现在练 {r.atomId}</button>
                    : r.warmup === "retry" ? <button type="button" className="min-h-10 text-studio-pine"
                      onClick={() => { leave(); onLearn(r.atomId); }}>即时练习有误 · 补这一步 →</button>
                    : r.sprintPassed ? <span className="text-studio-pine">即时练习 · 答对（考前已过，待 48h 长期巩固）</span>
                    : r.warmup && <span>即时练习 · 答对</span>}
                  <span>可复测时间 {formatTime(r.dueAt)}</span>
                  <button type="button" className="min-h-11 text-studio-pine underline underline-offset-4"
                    onClick={() => saveRetestEvent(r.dueAt!, location.pathname === "/try" ? "/try?mode=math1" : "/opening/practice?discipline=math")}>加入日历</button>
                </>
                : <button type="button" className="min-h-10 rounded-md bg-studio-pine px-3 text-studio-on-pine"
                    disabled={busy} onClick={() => void send({ type: "begin", atomId: r.atomId })}>开始复测 {r.atomId}</button>}
            </div>
          ))}
        </section>}
        {practiced.length > 0 && <section>
          <h3 className="font-semibold">最近作答</h3>
          {practiced.map(item => {
            const row = state.ledger[item.id]!;
            const status = row.outcome === "retry" ? "待订正" : !row.mathCorrect ? "待复核"
              : calculatedHere(row) ? "独立算对" : row.usedHint ? "受助算对" : "理由待自检";
            return (
              <div key={item.id} className="border-b border-line-hair py-2 text-xs">
                <button type="button" className="flex min-h-9 w-full flex-wrap items-center justify-between gap-2 text-left"
                  onClick={() => { leave(); onPractice(item.target); }}>
                  <span>{item.id} · {title(item.atomId)} · {formatTime(practiceAttemptTime(row))}</span>
                  <span className="text-studio-pine">{row.submissions && `${row.submissions} 次 · `}
                    {row.firstResult === "wrong" && row.mathCorrect && "已订正 · "}{status} →</span>
                </button>
                {row.lastError && <p className="text-text-2">上次错因 · {row.lastError}</p>}
              </div>
            );
          })}
        </section>}
        {lessons.length > 0 && <section>
          <h3 className="font-semibold">精讲进度</h3>
          {lessons.map(([id, lesson]) => {
            const content = MATH1_ATOM_LESSONS[id]!;
            const key = content.quickCheck.correctKey;
            return <button key={id} type="button" className="block min-h-10 text-left text-xs text-studio-pine"
              onClick={() => { leave(); onLearn(id); }}>
              {title(id)} · 第 {lesson.steps}/{content.steps.length} 步 · {lesson.picked
                ? lesson.picked !== key ? "微测待订正" : lesson.first === key ? "微测首答正确" : "微测已订正"
                : "继续学习"} →
            </button>;
          })}
        </section>}
      </div>
      <dialog ref={dialog} aria-label={question?.warmup ? "即时练习" : "独立复测"} onCancel={e => { e.preventDefault(); abandon(); }}
        className="m-auto w-[min(92vw,32rem)] rounded-card bg-studio-panel p-5 text-text backdrop:bg-ink/30">
        {question && <div className="space-y-4">
          <h2 className="font-semibold">{question.warmup ? "即时练习" : "闭卷复测"} · {title(question.atomId)}</h2>
          <p>{question.prompt}</p>
          <input value={value} maxLength={120} disabled={busy} onChange={e => setValue(e.target.value)} aria-label="计算结果"
            className="w-full rounded-md border border-line bg-studio-paper p-3" placeholder="计算结果，可用分数、pi 或 sqrt" />
          {question.choices.map((label, i) => <button key={label} type="button" disabled={busy} aria-pressed={choice === i}
            className="block w-full rounded-md border border-line p-3 text-left aria-pressed:bg-studio-pine-soft"
            onClick={() => setChoice(i)}>{label}</button>)}
          {error && <p role="alert">{error}</p>}
          <div className="flex flex-wrap justify-between gap-2">
            <button type="button" disabled={busy} onClick={abandon}>{question.warmup ? "稍后再练" : "结束本次复测"}</button>
            <button type="button" disabled={busy || choice === undefined || !value.trim()}
              className="min-h-10 rounded-md bg-studio-pine px-4 text-studio-on-pine disabled:opacity-50"
              onClick={() => choice !== undefined && void send({
                type: "answer", atomId: question.atomId, attemptId: question.attemptId, choice, value,
              })}>{question.warmup ? "提交练习" : "提交复测"}</button>
          </div>
        </div>}
      </dialog>
    </details>
  );
}
