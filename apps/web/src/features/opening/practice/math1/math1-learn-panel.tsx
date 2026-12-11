"use client";

import { useState } from "react";
import {
  ArrowRight,
  BookOpen,
  CheckCircle2,
  ChevronDown,
  Clock,
  Send,
  Sparkles,
} from "lucide-react";
import { resolveAtomMastery } from "../math1-exam-store";
import type { Math1CurriculumPayload, Math1LedgerRecord } from "../math1-exam-types";
import { MathFormulaBlock, MathProse } from "./math1-formula-text";
import { MATH1_ATOM_LESSONS } from "./math1-lessons-data";

export type Math1LearnPanelProps = {
  curriculum: Math1CurriculumPayload;
  activeAtomId: string;
  ledger: Readonly<Record<string, Math1LedgerRecord>>;
  weakAtomIds: ReadonlySet<string>;
  strongAtomIds: ReadonlySet<string>;
  completedLessonIds: readonly string[];
  liveModelReady: boolean;
  onSelectAtom: (atomId: string) => void;
  onMarkLessonComplete: (atomId: string) => void;
  onJumpToProblem: (problemId: string) => void;
};

export function Math1LearnPanel({
  curriculum,
  activeAtomId,
  ledger,
  weakAtomIds,
  strongAtomIds,
  completedLessonIds,
  liveModelReady,
  onSelectAtom,
  onMarkLessonComplete,
  onJumpToProblem,
}: Math1LearnPanelProps) {
  const activeAtom =
    curriculum.atoms.find((a) => a.id === activeAtomId) ?? curriculum.atoms[0]!;
  const lesson = MATH1_ATOM_LESSONS[activeAtom.id] ?? MATH1_ATOM_LESSONS.A01!;

  const [revealedSteps, setRevealedSteps] = useState<Record<string, number>>({});
  const [quickPick, setQuickPick] = useState<Record<string, "a" | "b" | "c">>({});
  const [question, setQuestion] = useState("");
  const [tutorReply, setTutorReply] = useState<{ text: string; source: string } | null>(null);
  const [tutorLoading, setTutorLoading] = useState(false);

  const visibleStepCount = revealedSteps[activeAtom.id] ?? 1;
  const picked = quickPick[activeAtom.id];
  const quickRight = picked === lesson.quickCheck.correctKey;
  const isLessonDone = completedLessonIds.includes(activeAtom.id);

  async function askTutor(promptText: string) {
    const q = promptText.trim();
    if (!q) return;
    setTutorLoading(true);
    try {
      const res = await fetch("/api/opening/practice/math1-exam", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "ask_lesson_tutor",
          atomId: activeAtom.id,
          question: q,
        }),
      });
      const data = (await res.json()) as { reply?: string; source?: string };
      if (data.reply) {
        setTutorReply({ text: data.reply, source: data.source ?? "deterministic" });
      }
      setQuestion("");
    } finally {
      setTutorLoading(false);
    }
  }

  return (
    <div
      data-testid="math1-learn-panel"
      className="mx-auto grid w-full max-w-6xl gap-5 pb-10 lg:grid-cols-[270px_1fr]"
    >
      {/* Left Curriculum Outline */}
      <aside className="rounded-card border border-line bg-studio-panel p-4 shadow-studio-card">
        <div className="mb-3 flex items-center justify-between border-b border-line-hair pb-2.5">
          <span className="font-serif text-sm font-semibold text-text">Units 7–12 精讲课目录</span>
          <span className="font-mono text-[11px] tabular-nums text-text-3">
            已学 {completedLessonIds.length}/{curriculum.atoms.length}
          </span>
        </div>

        <div className="space-y-3.5">
          {curriculum.topics.map((topic) => {
            const topicAtoms = curriculum.atoms.filter((a) => a.topicId === topic.id);
            return (
              <div key={topic.id} className="space-y-1">
                <p className="text-[11px] font-semibold tracking-wide text-text-3 uppercase">
                  {topic.units} · {topic.titleZh}
                </p>
                {topicAtoms.map((atom) => {
                  const selected = atom.id === activeAtom.id;
                  const done = completedLessonIds.includes(atom.id);
                  const st = resolveAtomMastery(atom.id, ledger, weakAtomIds, strongAtomIds);
                  return (
                    <button
                      key={atom.id}
                      type="button"
                      onClick={() => {
                        onSelectAtom(atom.id);
                        setTutorReply(null);
                      }}
                      className={`flex w-full items-center justify-between gap-2 rounded-md border px-2.5 py-2 text-left text-xs ${
                        selected
                          ? "border-studio-pine-border bg-studio-pine-soft font-semibold text-studio-pine"
                          : "border-transparent bg-studio-paper text-text hover:border-line"
                      }`}
                    >
                      <span className="truncate">
                        <span className="mr-1 font-mono text-[10px] text-text-3">{atom.id}</span>
                        {atom.titleZh}
                      </span>
                      <span className="shrink-0 font-mono text-[11px]">
                        {st === "solid" ? "●" : st === "weak" ? "!" : done ? "✓" : "·"}
                      </span>
                    </button>
                  );
                })}
              </div>
            );
          })}
        </div>
      </aside>

      {/* Main 64ch Kyoto Xuan Immersive Lesson */}
      <article className="flex flex-col gap-5 rounded-card border border-line bg-studio-panel p-5 shadow-studio-card sm:p-7">
        <header className="flex flex-wrap items-start justify-between gap-3 border-b border-line pb-4">
          <div className="max-w-[64ch]">
            <div className="flex flex-wrap items-center gap-2 text-xs text-text-3">
              <span className="inline-flex items-center gap-1 rounded-pill bg-studio-pine-soft px-2.5 py-0.5 font-mono font-semibold text-studio-pine">
                <BookOpen className="h-3 w-3" />
                {activeAtom.id} · {activeAtom.unit}
              </span>
              <span className="inline-flex items-center gap-1">
                <Clock className="h-3 w-3" />约 {lesson.readingMinutes} 分钟学透
              </span>
              {isLessonDone && (
                <span className="rounded-pill bg-verified-soft px-2 py-0.5 text-[11px] font-semibold text-verified">
                  ✓ 已读通
                </span>
              )}
            </div>
            <h2 className="mt-2 font-serif text-xl font-semibold text-text">
              {activeAtom.titleZh}
            </h2>
            <p className="text-xs text-text-3">
              {activeAtom.titleEn} · {activeAtom.examPointsHint}
            </p>
          </div>

          {activeAtom.prerequisites.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5 text-xs">
              <span className="text-text-3">听不懂先补前置：</span>
              {activeAtom.prerequisites.map((preId) => {
                const pre = curriculum.atoms.find((a) => a.id === preId);
                if (!pre) return null;
                return (
                  <button
                    key={pre.id}
                    type="button"
                    onClick={() => {
                      onSelectAtom(pre.id);
                      setTutorReply(null);
                    }}
                    className="rounded-pill border border-line bg-studio-paper px-2.5 py-0.5 text-[11px] text-indigo hover:border-indigo"
                  >
                    ← {pre.id} {pre.titleZh}
                  </button>
                );
              })}
            </div>
          )}
        </header>

        {/* 1. Zero-barrier Geometric / Physical Intuition */}
        <section className="max-w-[64ch] rounded-md border-l-2 border-studio-pine bg-studio-well px-4 py-3.5">
          <p className="text-[11px] font-semibold text-studio-pine uppercase">
            01 · 30 秒直觉破冰（先看懂画面，再背公式）
          </p>
          <p className="mt-1.5 text-sm leading-relaxed text-text">
            <MathProse text={lesson.hookIntuitionZh} />
          </p>
        </section>

        {/* 2. Core Formula Building Blocks */}
        <section className="space-y-2.5">
          <p className="text-xs font-semibold text-text-2">02 · 本节必备积木公式（KaTeX 精排）</p>
          <div className="grid gap-3">
            {lesson.coreBlocks.map((blk, i) => (
              <div
                key={i}
                className="rounded-md border border-line bg-studio-paper p-3.5"
              >
                <p className="text-xs font-semibold text-indigo">{blk.label}</p>
                <div className="mt-1.5 overflow-x-auto text-[15px] text-text">
                  <MathFormulaBlock formula={blk.formula} />
                </div>
                <p className="mt-1.5 text-xs leading-relaxed text-text-2">
                  <MathProse text={blk.noteZh} />
                </p>
              </div>
            ))}
          </div>
        </section>

        {/* 3. Progressive Step-by-Step Worked Example */}
        <section className="space-y-3 rounded-md border border-line bg-studio-paper p-4 sm:p-5">
          <div className="flex flex-wrap items-start justify-between gap-2 border-b border-line-hair pb-3">
            <div className="max-w-[64ch]">
              <p className="text-[11px] font-semibold text-studio-pine uppercase">
                03 · 手把手经典例题拆解（跟着走一遍就会做）
              </p>
              <h3 className="mt-0.5 font-serif text-base font-semibold text-text">
                <MathProse text={lesson.workedExampleTitle} />
              </h3>
              <p className="mt-1 text-xs text-text-2">
                <MathProse text={lesson.workedExampleStem} />
              </p>
            </div>
            <button
              type="button"
              onClick={() =>
                setRevealedSteps((prev) => ({
                  ...prev,
                  [activeAtom.id]:
                    visibleStepCount >= lesson.steps.length ? 1 : lesson.steps.length,
                }))
              }
              className="rounded-sm border border-line bg-studio-panel px-2.5 py-1 text-[11px] text-text-2 hover:text-text"
            >
              {visibleStepCount >= lesson.steps.length ? "折叠回第 1 步" : "展开全部步骤"}
            </button>
          </div>

          <div className="space-y-2.5">
            {lesson.steps.slice(0, visibleStepCount).map((st, idx) => (
              <div
                key={idx}
                className="rounded-md border-l-2 border-indigo bg-studio-well px-3.5 py-3 text-xs leading-relaxed"
              >
                <p className="font-semibold text-text">{st.title}</p>
                {st.formula && (
                  <div className="mt-1.5 overflow-x-auto text-sm text-text">
                    <MathFormulaBlock formula={st.formula} />
                  </div>
                )}
                <p className="mt-1.5 text-text-2">
                  <MathProse text={st.explainZh} />
                </p>
                {st.examTipZh && (
                  <p className="mt-1 text-vermilion">
                    <strong>考场提醒：</strong>
                    <MathProse text={st.examTipZh} />
                  </p>
                )}
              </div>
            ))}
          </div>

          {visibleStepCount < lesson.steps.length && (
            <button
              type="button"
              onClick={() =>
                setRevealedSteps((prev) => ({
                  ...prev,
                  [activeAtom.id]: visibleStepCount + 1,
                }))
              }
              className="inline-flex min-h-9 items-center gap-1.5 rounded-md border border-studio-pine-border bg-studio-pine-soft px-3.5 py-1.5 text-xs font-semibold text-studio-pine hover:opacity-85"
            >
              <ChevronDown className="h-3.5 w-3.5" />
              我看懂这步了，展开下一步（{visibleStepCount}/{lesson.steps.length}）
            </button>
          )}
        </section>

        {/* 4. 15-Second Anti-Illusion Micro-Check */}
        <section className="space-y-3 rounded-md border border-line bg-studio-paper p-4">
          <p className="text-xs font-semibold text-text">
            04 · 15 秒微检测（确认真懂了，再去做模拟大题）
          </p>
          <p className="text-sm text-text">
            <MathProse text={lesson.quickCheck.questionZh} />
          </p>
          <div className="grid gap-2 sm:grid-cols-3">
            {lesson.quickCheck.options.map((opt) => {
              const selected = picked === opt.key;
              const isRight = picked && opt.key === lesson.quickCheck.correctKey;
              const isWrong = selected && opt.key !== lesson.quickCheck.correctKey;
              let cls = "border-line bg-studio-panel text-text hover:border-line-strong";
              if (isRight) cls = "border-studio-pine bg-verified-soft text-verified font-medium";
              else if (isWrong) cls = "border-vermilion bg-vermilion-soft text-vermilion";
              return (
                <button
                  key={opt.key}
                  type="button"
                  onClick={() => {
                    setQuickPick((prev) => ({ ...prev, [activeAtom.id]: opt.key }));
                    if (opt.key === lesson.quickCheck.correctKey) {
                      onMarkLessonComplete(activeAtom.id);
                    }
                  }}
                  className={`flex min-h-11 items-start gap-2 rounded-md border p-2.5 text-left text-xs ${cls}`}
                >
                  <span className="font-mono font-bold uppercase">{opt.key}.</span>
                  <span>
                    <MathProse text={opt.text} />
                  </span>
                </button>
              );
            })}
          </div>
          {picked && (
            <div
              className={`flex flex-wrap items-center justify-between gap-2 rounded-md px-3.5 py-2.5 text-xs ${
                quickRight
                  ? "bg-verified-soft text-verified"
                  : "bg-vermilion-soft text-vermilion"
              }`}
            >
              <span className="flex items-center gap-1.5 font-medium">
                <CheckCircle2 className="h-4 w-4 shrink-0" />
                <MathProse text={lesson.quickCheck.feedbackZh} />
              </span>
              {activeAtom.linkedProblemIds[0] && (
                <button
                  type="button"
                  onClick={() => onJumpToProblem(activeAtom.linkedProblemIds[0]!)}
                  className="inline-flex items-center gap-1 rounded-sm bg-studio-pine px-3 py-1 font-semibold text-studio-on-pine"
                >
                  趁热去练对应大题
                  <ArrowRight className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
          )}
        </section>

        {/* 5. Ask Live AI Math Tutor Anytime */}
        <section className="space-y-2.5 rounded-md border border-line bg-studio-well p-4">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="flex items-center gap-1.5 font-semibold text-text">
              <Sparkles className="h-3.5 w-3.5 text-studio-pine" />
              这节还有哪步没懂？直接问 AI 数学导师
            </span>
            <span className="text-[11px] text-text-3">
              {liveModelReady ? "真大模型导师已连通" : "离线精讲问答就绪"}
            </span>
          </div>

          <div className="flex flex-wrap gap-1.5">
            {lesson.tutorChips.map((chip) => (
              <button
                key={chip}
                type="button"
                onClick={() => void askTutor(chip)}
                disabled={tutorLoading}
                className="rounded-pill border border-line bg-studio-panel px-2.5 py-1 text-[11px] text-text-2 hover:border-studio-pine-border hover:text-studio-pine disabled:opacity-40"
              >
                {chip}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-2 rounded-md border border-line bg-studio-panel px-3 py-2">
            <input
              type="text"
              value={question}
              onChange={(e) => setQuestion(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.nativeEvent.isComposing) void askTutor(question);
              }}
              placeholder="输入你没听懂的地方，比如：为什么这一步要除以 √2？"
              className="min-w-0 flex-1 bg-transparent text-xs text-text placeholder:text-text-3 focus:outline-none"
            />
            <button
              type="button"
              onClick={() => void askTutor(question)}
              disabled={tutorLoading || !question.trim()}
              className="inline-flex min-h-8 items-center gap-1 rounded-sm bg-ink px-3 py-1 text-xs font-medium text-on-ink disabled:opacity-40"
            >
              <Send className="h-3 w-3" />
              {tutorLoading ? "讲解中" : "提问"}
            </button>
          </div>

          {tutorReply && (
            <div className="rounded-md border-l-2 border-studio-pine bg-studio-panel px-3.5 py-3 text-xs leading-relaxed text-text">
              <div className="whitespace-pre-wrap">
                <MathProse text={tutorReply.text} />
              </div>
            </div>
          )}
        </section>
      </article>
    </div>
  );
}
