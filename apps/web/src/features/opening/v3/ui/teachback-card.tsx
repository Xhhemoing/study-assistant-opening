"use client";

import { useState } from "react";
import { BookOpen, CheckCircle2, HelpCircle, Lock, Send } from "lucide-react";

export type TeachBackMode = "closed_book" | "open_book";

export type TeachBackSubmission = {
  turn: number;
  mode: TeachBackMode;
  explanation: string;
  usedHint: boolean;
};

export type TeachBackCardProps = {
  conceptTitle: string;
  promptQuestion: string;
  hintText?: string;
  maxTurns?: number;
  onSubmitTurn?: (submission: TeachBackSubmission) => void;
};

/**
 * v4.6 Inline Feynman Teach-Back Card (max 3 turns):
 * - Distinguishes closed-book independent recall vs open-book assisted practice honestly.
 * - Asking for a hint never wipes the learner's prior explanation text.
 */
export function TeachBackCard({
  conceptTitle,
  promptQuestion,
  hintText = "试着先说清楚核心条件，再举一个日常或题目里的例子。",
  maxTurns = 3,
  onSubmitTurn,
}: TeachBackCardProps) {
  const [mode, setMode] = useState<TeachBackMode>("closed_book");
  const [draft, setDraft] = useState("");
  const [usedHint, setUsedHint] = useState(false);
  const [history, setHistory] = useState<TeachBackSubmission[]>([]);

  const cappedMax = Math.max(1, Math.min(3, maxTurns));
  const currentTurn = history.length + 1;
  const completed = history.length >= cappedMax;

  function submit() {
    const trimmed = draft.trim();
    if (!trimmed || completed) return;
    const entry: TeachBackSubmission = {
      turn: currentTurn,
      mode,
      explanation: trimmed,
      usedHint,
    };
    setHistory(prev => [...prev, entry]);
    setDraft("");
    onSubmitTurn?.(entry);
  }

  const independentEligible = mode === "closed_book" && !usedHint;

  return (
    <section
      aria-labelledby="teachback-card-heading"
      data-testid="teachback-card"
      className="space-y-3 rounded-card border border-line bg-surface p-4 shadow-card sm:p-5"
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="space-y-0.5">
          <h3 id="teachback-card-heading" className="text-sm font-semibold text-text">
            用自己的话讲一遍：{conceptTitle}
          </h3>
          <p className="text-xs leading-6 text-text-2">{promptQuestion}</p>
        </div>
        <div role="group" aria-label="复述模式" className="inline-flex rounded-pill border border-line bg-surface-2 p-0.5 text-xs">
          <button
            type="button"
            aria-pressed={mode === "closed_book"}
            onClick={() => setMode("closed_book")}
            className={`inline-flex items-center gap-1 rounded-pill px-2.5 py-1 transition-colors ${
              mode === "closed_book" ? "bg-ink font-medium text-on-ink" : "text-text-2 hover:text-text"
            }`}
          >
            <Lock size={11} aria-hidden="true" />
            闭卷独立
          </button>
          <button
            type="button"
            aria-pressed={mode === "open_book"}
            onClick={() => setMode("open_book")}
            className={`inline-flex items-center gap-1 rounded-pill px-2.5 py-1 transition-colors ${
              mode === "open_book" ? "bg-ink font-medium text-on-ink" : "text-text-2 hover:text-text"
            }`}
          >
            <BookOpen size={11} aria-hidden="true" />
            开卷参考
          </button>
        </div>
      </div>

      <p
        data-testid="teachback-honest-receipt"
        className="rounded-ctl border border-line bg-surface-2/60 px-3 py-1.5 text-xs text-text-2"
      >
        {independentEligible
          ? "当前为闭卷独立复述：完成后可作为掌握记录参考（最多 3 轮）。"
          : "当前为辅助练习模式（开卷或已看提示）：仍可扎实理解，但不计为闭卷独立通过。"}
      </p>

      {history.length > 0 ? (
        <ol className="space-y-2">
          {history.map(item => (
            <li
              key={item.turn}
              className="rounded-panel border border-line bg-bg px-3 py-2 text-xs leading-6 text-text"
            >
              <span className="font-medium text-text-3">第 {item.turn} 轮 · </span>
              <span>{item.explanation}</span>
            </li>
          ))}
        </ol>
      ) : null}

      {usedHint ? (
        <p data-testid="teachback-hint-box" className="rounded-panel border border-warn/40 bg-warn-soft/50 px-3 py-2 text-xs leading-6 text-text-2">
          提示：{hintText}
        </p>
      ) : null}

      {completed ? (
        <p className="inline-flex items-center gap-1.5 text-xs font-medium text-accent">
          <CheckCircle2 size={14} aria-hidden="true" />
          已完成本次 {cappedMax} 轮费曼复述。
        </p>
      ) : (
        <div className="space-y-2">
          <textarea
            value={draft}
            onChange={event => setDraft(event.target.value)}
            rows={3}
            placeholder="假设面前坐着一位刚学到这里的朋友，用 2–3 句话讲清思路…"
            aria-label="你的复述内容"
            className="w-full resize-none rounded-panel border border-line bg-bg px-3 py-2 text-sm leading-6 text-text placeholder:text-text-3 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
          />
          <div className="flex flex-wrap items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => setUsedHint(true)}
              disabled={usedHint}
              className="inline-flex min-h-8 items-center gap-1 rounded-ctl px-2.5 text-xs text-text-2 hover:bg-surface-2 hover:text-text disabled:opacity-50"
            >
              <HelpCircle size={13} aria-hidden="true" />
              {usedHint ? "已显示提示（已保留你的草稿）" : "卡住了，给一点提示"}
            </button>
            <button
              type="button"
              disabled={!draft.trim()}
              onClick={submit}
              className="inline-flex min-h-8 items-center gap-1.5 rounded-ctl bg-ink px-3.5 text-xs font-medium text-on-ink transition-opacity hover:opacity-90 disabled:opacity-40"
            >
              <Send size={12} aria-hidden="true" />
              提交第 {currentTurn}/{cappedMax} 轮
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
