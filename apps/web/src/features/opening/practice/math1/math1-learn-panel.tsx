"use client";

import { useEffect, useState } from "react";
import {
  ArrowRight,
  BookOpen,
  CheckCircle2,
  ChevronDown,
  Clock,
  Send,
  Sparkles,
} from "lucide-react";
import { practiceForAtom, resolveAtomMastery } from "../math1-exam-store";
import type { Math1CurriculumPayload, Math1LedgerRecord, Math1LessonProgress, Math1PracticeTarget } from "../math1-exam-types";
import { Math1TutorReply, type TutorReply } from "./math1-tutor-reply";
import { MathFormulaBlock, MathProse } from "./math1-formula-text";
import { MATH1_ATOM_LESSONS } from "./math1-lessons-data";
import type { StudyDepth } from "../v19/stage-types";
import { StudyDepthToggle } from "../v19/study-depth-toggle";

export type Math1LearnPanelProps = {
  curriculum: Math1CurriculumPayload;
  activeAtomId: string;
  studyDepth?: StudyDepth;
  onChangeStudyDepth?: (next: StudyDepth) => void;
  ledger: Readonly<Record<string, Math1LedgerRecord>>;
  weakAtomIds: ReadonlySet<string>;
  strongAtomIds: ReadonlySet<string>;
  verified: ReadonlySet<string>;
  completedLessonIds: readonly string[];
  liveModelReady: boolean;
  onSelectAtom: (atomId: string) => void;
  progress?: Math1LessonProgress;
  onProgress: (progress: Math1LessonProgress, completed: boolean) => void;
  onPractice: (target: Math1PracticeTarget) => void;
  resumeItemId?: string;
  onResume: () => void;
};

export function Math1LearnPanel({
  curriculum,
  activeAtomId,
  studyDepth = "standard",
  onChangeStudyDepth,
  ledger,
  weakAtomIds,
  strongAtomIds,
  verified,
  completedLessonIds,
  liveModelReady,
  onSelectAtom,
  progress,
  onProgress,
  onPractice,
  resumeItemId,
  onResume,
}: Math1LearnPanelProps) {
  const activeAtom =
    curriculum.atoms.find((a) => a.id === activeAtomId) ?? curriculum.atoms[0]!;
  const lesson = MATH1_ATOM_LESSONS[activeAtom.id] ?? MATH1_ATOM_LESSONS.A01!;
  const target = practiceForAtom(curriculum, activeAtom.id, ledger) ?? practiceForAtom(curriculum, activeAtom.id);
  const [question, setQuestion] = useState("");
  const [tutorReply, setTutorReply] = useState<TutorReply | null>(null);
  const [tutorLoading, setTutorLoading] = useState(false);
  const [tutorError, setTutorError] = useState(false);
  const [showExplanation, setShowExplanation] = useState(activeAtom.id !== "A12" || !!progress);
  const [showAllShallowBlocks, setShowAllShallowBlocks] = useState(false);
  const rawStepCount = progress?.steps ?? (studyDepth === "deep" ? lesson.steps.length : 1);
  const visibleStepCount =
    studyDepth === "deep"
      ? lesson.steps.length
      : Math.min(lesson.steps.length, Math.max(1, rawStepCount));
  const relatedTheorems = curriculum.theoremVault.filter(th => th.atomId === activeAtom.id);
  const challengeVariants = curriculum.variantProblems.filter(
    v => v.linkedAtomId === activeAtom.id && v.difficulty === "challenge",
  );
  const visibleFormulaBlocks =
    studyDepth === "shallow" && !showAllShallowBlocks
      ? lesson.coreBlocks.slice(0, 1)
      : lesson.coreBlocks;
  const picked = progress?.picked;
  const quickRight = picked === lesson.quickCheck.correctKey;
  const isLessonDone = picked ? quickRight : completedLessonIds.includes(activeAtom.id);

  useEffect(() => {
    if (showExplanation && !progress) onProgress({ steps: 1, furthest: 1, updatedAt: Date.now() }, false);
  }, [showExplanation, progress, onProgress]);

  function saveLesson(steps: number, choice = picked) {
    const updatedAt = Date.now();
    onProgress({
      steps, furthest: Math.max(steps, progress?.furthest ?? 1), updatedAt,
      picked: choice, first: progress?.first ?? choice, firstAt: progress?.firstAt ?? (choice ? updatedAt : undefined),
    }, choice === lesson.quickCheck.correctKey);
  }

  async function askTutor(promptText: string) {
    const q = promptText.trim();
    if (!q || tutorLoading) return;
    setTutorError(false);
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
      const data = (await res.json()) as TutorReply;
      if (!res.ok || !data.reply) throw new Error("tutor unavailable");
      setTutorReply(data);
      setQuestion("");
    } catch {
      setTutorError(true);
    } finally {
      setTutorLoading(false);
    }
  }

  return (
    <div
      data-testid="math1-learn-panel"
      data-study-depth={studyDepth}
      className="mx-auto grid w-full max-w-6xl gap-5 pb-10 lg:grid-cols-[270px_1fr]"
    >
      {/* Left Curriculum Outline */}
      <select
        value={activeAtom.id}
        aria-label="切换精讲课程"
        onChange={(e) => {
          onSelectAtom(e.target.value);
          setTutorReply(null);
        }}
        className="min-h-11 w-full rounded-ctl border border-line bg-studio-panel px-2 text-base lg:hidden"
      >
        {curriculum.atoms.map((a) => (
          <option key={a.id} value={a.id}>
            {completedLessonIds.includes(a.id) ? "✓ " : ""}
            {a.id} · {a.titleZh}
          </option>
        ))}
      </select>
      <aside className="hidden rounded-card border border-line bg-studio-panel p-4 shadow-studio-card lg:block">
        <div className="mb-3 flex items-center justify-between border-b border-line-hair pb-2.5">
          <span className="font-serif text-sm font-semibold text-text">Units 7–12 精讲课目录</span>
          <span className="font-mono text-[11px] tabular-nums text-text-3">
            微测答对 {completedLessonIds.length}/{curriculum.atoms.length}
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
                  const st = resolveAtomMastery(atom.id, ledger, weakAtomIds, strongAtomIds, verified);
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
      <article className="flex min-w-0 flex-col gap-5 rounded-card border border-line bg-studio-panel p-5 shadow-studio-card sm:p-7">
        <header className="flex flex-wrap items-start justify-between gap-3 border-b border-line pb-4">
          <div className="max-w-[64ch]">
            <div className="flex flex-wrap items-center gap-2 text-xs text-text-3">
              <span className="inline-flex items-center gap-1 rounded-pill bg-studio-pine-soft px-2.5 py-0.5 font-mono font-semibold text-studio-pine">
                <BookOpen className="h-3 w-3" />
                {activeAtom.id} · {activeAtom.unit}
              </span>
              <span className="inline-flex items-center gap-1">
                <Clock className="h-3 w-3" />约 {lesson.readingMinutes} 分钟
              </span>
              {isLessonDone && (
                <span className="rounded-pill bg-verified-soft px-2 py-0.5 text-[11px] font-semibold text-verified">
                  {progress?.first && progress.first !== lesson.quickCheck.correctKey ? "微测已订正" : "微测答对"}
                </span>
              )}
            </div>
            <h2 className="mt-2 font-serif text-xl font-semibold text-text">
              {activeAtom.titleZh}
            </h2>
            <p className="text-xs text-text-3">
              {activeAtom.titleEn} · {activeAtom.examPointsHint}
            </p>
            {onChangeStudyDepth ? (
              <div className="mt-3">
                <StudyDepthToggle
                  depth={studyDepth}
                  topicLabel={activeAtom.titleZh}
                  onChange={onChangeStudyDepth}
                />
              </div>
            ) : null}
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
        {resumeItemId && (
          <button type="button" onClick={onResume} className="min-h-10 self-start text-sm font-medium text-studio-pine">
            回到 {resumeItemId} 继续写 →
          </button>
        )}
        {activeAtom.id === "A12" && <FluxCap onPredict={() => setShowExplanation(true)} />}
        {showExplanation && target && !resumeItemId && (
          <button type="button" onClick={() => onPractice(target)}
            className="min-h-10 self-start rounded-md bg-studio-pine px-3 text-sm text-studio-on-pine">
            跟练 {"variantId" in target ? target.variantId : target.subpartId} →
          </button>
        )}
        {!showExplanation ? (
          <button type="button" className="min-h-10 self-start text-sm text-studio-pine"
            onClick={() => setShowExplanation(true)}>直接看原理与英文示范 →</button>
        ) : <>
        {/* 0. In `deep` mode, promote strict English theorem statements, hypotheses & challenge variants ABOVE the fold! */}
        {studyDepth === "deep" && (
          <section
            data-testid="math1-learn-deep-rigorous"
            className="space-y-3 rounded-md border border-studio-pine-border bg-studio-well/60 p-4 sm:p-5 animate-enter"
          >
            <p className="text-[11px] font-semibold text-studio-pine uppercase">
              深 · 原卷严谨定理陈述、必查前提与拔高变式
            </p>
            {relatedTheorems.length > 0 ? (
              <div className="space-y-3">
                {relatedTheorems.map(th => (
                  <div key={th.id} className="rounded-md border border-line bg-studio-panel p-3.5 text-xs leading-relaxed">
                    <p className="font-semibold text-text">{th.nameEn} · {th.nameZh}</p>
                    <p className="mt-1.5 font-serif text-text-2">{th.statementEn}</p>
                    <p className="mt-1.5 text-studio-pine">
                      <strong>中文一句话记住：</strong>{th.memoryHookZh}
                    </p>
                    {th.hypotheses.length > 0 ? (
                      <ul className="mt-1.5 list-disc space-y-0.5 pl-4 text-text-2">
                        {th.hypotheses.map((c, idx) => (
                          <li key={idx}>{c}</li>
                        ))}
                      </ul>
                    ) : null}
                  </div>
                ))}
              </div>
            ) : (
              <p className="text-xs leading-relaxed text-text-2">
                本节重点考查完整书面推导与每步前提声明（{activeAtom.examPointsHint}），做题时务必先检验连续性、可微性与非零梯度条件。
              </p>
            )}
            {challengeVariants.length > 0 ? (
              <div className="flex flex-wrap items-center gap-2 pt-1">
                <span className="text-xs font-medium text-text-2">直达本节冲刺拔高题：</span>
                {challengeVariants.map(v => (
                  <button
                    key={v.id}
                    type="button"
                    onClick={() => onPractice({ variantId: v.id })}
                    className="inline-flex min-h-8 items-center gap-1 rounded-pill bg-studio-pine px-3 py-1 text-xs font-semibold text-studio-on-pine hover:opacity-90"
                  >
                    <span>{v.id} · {v.titleZh}</span>
                    <ArrowRight className="h-3 w-3" />
                  </button>
                ))}
              </div>
            ) : null}
          </section>
        )}

        {/* 1. Zero-barrier Geometric / Physical Intuition (lead in shallow/standard; collapsible in deep) */}
        {studyDepth === "deep" ? (
          <details className="max-w-[64ch] rounded-md border border-line bg-studio-well/50 px-4 py-2.5 text-xs text-text-2">
            <summary className="cursor-pointer font-medium text-studio-pine">展开 30 秒直觉回顾</summary>
            <p className="mt-2 text-sm leading-relaxed text-text">
              <MathProse text={lesson.hookIntuitionZh} />
            </p>
          </details>
        ) : (
          <section className="max-w-[64ch] rounded-md border-l-2 border-studio-pine bg-studio-well px-4 py-3.5">
            <p className="text-[11px] font-semibold text-studio-pine uppercase">
              01 · 30 秒直觉破冰（先看懂画面，再背公式）
            </p>
            <p className="mt-1.5 text-sm leading-relaxed text-text">
              <MathProse text={lesson.hookIntuitionZh} />
            </p>
          </section>
        )}

        {/* 2. Core Formula Building Blocks */}
        <section className="space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs font-semibold text-text-2">
              {studyDepth === "shallow"
                ? `02 · 本节最核心公式（浅档精简，共 ${lesson.coreBlocks.length} 条）`
                : "02 · 本节必备积木公式（KaTeX 精排）"}
            </p>
            {studyDepth === "shallow" && lesson.coreBlocks.length > 1 ? (
              <button
                type="button"
                onClick={() => setShowAllShallowBlocks(v => !v)}
                className="text-xs font-medium text-studio-pine hover:underline"
              >
                {showAllShallowBlocks ? "只看第 1 条核心公式" : `展开其余 ${lesson.coreBlocks.length - 1} 条公式`}
              </button>
            ) : null}
          </div>
          <div className="grid gap-3">
            {visibleFormulaBlocks.map((blk, i) => (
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
                {studyDepth === "shallow"
                  ? "03 · 入门破题思路（浅档先看第一步）"
                  : studyDepth === "deep"
                    ? "03 · 完整严谨推导（深档全步展开）"
                    : "03 · 手把手经典例题拆解（跟着走一遍就会做）"}
              </p>
              <h3 className="mt-0.5 font-serif text-base font-semibold text-text">
                <MathProse text={lesson.workedExampleTitle} />
              </h3>
              <p className="mt-1 text-xs text-text-2">
                <MathProse text={lesson.workedExampleStem} />
              </p>
            </div>
            <div role="group" aria-label="展开推导步骤" className="flex items-center gap-2">
              <span className="font-mono text-[11px] tabular-nums text-text-3">
                步骤 {visibleStepCount}/{lesson.steps.length}
              </span>
              {studyDepth !== "deep" ? (
                <button
                  type="button"
                  onClick={() => saveLesson(visibleStepCount >= lesson.steps.length ? 1 : lesson.steps.length)}
                  className="rounded-sm border border-line bg-studio-panel px-2.5 py-1 text-[11px] text-text-2 hover:text-text"
                >
                  {visibleStepCount >= lesson.steps.length ? "折叠回第 1 步" : "展开全部步骤"}
                </button>
              ) : null}
            </div>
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
                {st.examTipZh && studyDepth !== "shallow" && (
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
              onClick={() => saveLesson(visibleStepCount + 1)}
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
            04 · 随堂微测 {progress?.first && `· 首答 ${progress.first.toUpperCase()}`}
          </p>
          <p className="text-sm text-text">
            <MathProse text={lesson.quickCheck.questionZh} />
          </p>
          <div className="grid gap-2 sm:grid-cols-3">
            {lesson.quickCheck.options.map((opt) => {
              const selected = picked === opt.key;
              const isRight = selected && quickRight;
              const isWrong = selected && opt.key !== lesson.quickCheck.correctKey;
              let cls = "border-line bg-studio-panel text-text hover:border-line-strong";
              if (isRight) cls = "border-studio-pine bg-verified-soft text-verified font-medium";
              else if (isWrong) cls = "border-vermilion bg-vermilion-soft text-vermilion";
              return (
                <button
                  key={opt.key}
                  type="button"
                  aria-pressed={selected}
                  onClick={() => saveLesson(visibleStepCount, opt.key)}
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
                {quickRight && <CheckCircle2 className="h-4 w-4 shrink-0" />}
                <MathProse text={lesson.quickCheck.feedbackZh} />
              </span>
              {!quickRight && <span>对照上面的推导，重新选一次。</span>}
              {quickRight && target && (
                <button
                  type="button"
                  onClick={() => onPractice(target)}
                  className="inline-flex items-center gap-1 rounded-sm bg-studio-pine px-3 py-1 font-semibold text-studio-on-pine"
                >
                  练 {"variantId" in target ? target.variantId : target.subpartId}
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
              maxLength={600}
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

          {tutorError && <p role="alert" className="text-xs text-vermilion">讲解暂时不可用，问题已保留，请重试。</p>}
          {tutorReply && (
            <div className="rounded-md border-l-2 border-studio-pine bg-studio-panel px-3.5 py-3 text-xs leading-relaxed text-text">
              <Math1TutorReply data={tutorReply} />
            </div>
          )}
        </section>
        </>}
      </article>
    </div>
  );
}

function FluxCap({ onPredict }: { onPredict: () => void }) {
  const [gap, setGap] = useState(4);
  const [prediction, setPrediction] = useState<"add" | "subtract">();
  const positions = ["translate-y-0", "translate-y-2", "translate-y-4", "translate-y-6", "translate-y-8"];
  return (
    <section className="flex flex-wrap items-center gap-4 rounded-md bg-studio-well p-4">
      <div aria-hidden="true" className="mx-auto h-32 w-32 pt-1">
        <div className="h-16 rounded-t-full border-2 border-b-0 border-studio-pine bg-studio-pine-soft" />
        <div className="-mt-3 h-6 rounded-[50%] border border-dashed border-studio-pine" />
        <div className={`-mt-6 h-6 rounded-[50%] border-2 border-studio-pine bg-studio-pine-soft text-center ${positions[gap]}`}>↓</div>
      </div>
      <div className="min-w-0 flex-1 basis-56 space-y-2 text-sm">
        <label className="block">上推底盖，试试何时能直接用散度定理
          <input className="block h-8 w-full accent-studio-pine" type="range" min={0} max={4}
            value={4 - gap} onChange={e => setGap(4 - e.target.valueAsNumber)} />
        </label>
        <p aria-live="polite">{gap ? "曲面仍有开口，底盖要贴住边界。" : "已经封闭，底盖的外法向朝下。求曲面通量时，怎样处理底盖通量？"}</p>
        {gap === 0 && (
          <div className="space-y-2">
            <div className="flex gap-2">
              {(["add", "subtract"] as const).map(choice => (
                <button type="button" key={choice} aria-pressed={prediction === choice}
                  className="min-h-10 rounded-sm border border-line px-3 aria-pressed:bg-studio-pine-soft"
                  onClick={() => {
                    setPrediction(choice);
                    onPredict();
                  }}>{choice === "add" ? "加上" : "减去"}</button>
              ))}
            </div>
            {prediction && <p role="status">{prediction === "subtract" ? "对。" : "总通量已经含底盖。"}曲面通量 = 总通量 − 底盖的有向通量。</p>}
          </div>
        )}
      </div>
    </section>
  );
}
