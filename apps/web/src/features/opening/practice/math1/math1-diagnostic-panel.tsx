"use client";

import { ArrowRight, CheckCircle2, Compass, RotateCcw, Target, AlertTriangle } from "lucide-react";
import type {
  Math1CurriculumPayload,
  Math1DiagnosticReport,
} from "../math1-exam-types";
import { MathProse } from "./math1-formula-text";

export type Math1DiagnosticPanelProps = {
  curriculum: Math1CurriculumPayload;
  answers: Readonly<Record<string, "a" | "b" | "c" | "d">>;
  submitted: boolean;
  report: Math1DiagnosticReport | null;
  onSelectAnswer: (questionId: string, option: "a" | "b" | "c" | "d") => void;
  onSubmit: () => void;
  onReset: () => void;
  onJumpToAtom: (atomId: string) => void;
  onJumpToLearn: (atomId: string) => void;
  onJumpToProblem: (problemId: string) => void;
};

export function Math1DiagnosticPanel({
  curriculum,
  answers,
  submitted,
  report,
  onSelectAnswer,
  onSubmit,
  onReset,
  onJumpToAtom,
  onJumpToLearn,
  onJumpToProblem,
}: Math1DiagnosticPanelProps) {
  const answeredCount = Object.keys(answers).length;
  const total = curriculum.diagnosticQuestions.length;

  return (
    <div className="mx-auto flex w-full max-w-4xl flex-col gap-6 pb-10">
      <section className="rounded-card border border-line bg-studio-panel p-5 shadow-studio-card sm:p-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="max-w-[64ch] space-y-1.5">
            <p className="text-xs font-medium tracking-wider text-studio-pine uppercase">
              STEP 1 · 10 分钟考前快速能力定位
            </p>
            <h2 className="font-serif text-xl font-semibold text-text">
              Units 7–12 全考点诊断雷达（原模拟选择 10 题 + 2 道致命前提坑）
            </h2>
            <p className="text-sm text-text-2">
              先别盲目重头翻书。花 5–10 分钟做完这 12 题，立刻精准定位三大板块薄弱点，按提分 ROI 生成你的考前冲刺路径。
            </p>
          </div>
          <div className="flex items-center gap-2">
            <span className="rounded-pill border border-line bg-studio-well px-3 py-1 text-xs font-medium tabular-nums text-text-2">
              已作答 {answeredCount} / {total}
            </span>
            {submitted ? (
              <button
                type="button"
                onClick={onReset}
                className="inline-flex min-h-10 items-center gap-1.5 rounded-md border border-line bg-studio-paper px-3 py-1.5 text-xs font-medium text-text transition-opacity hover:opacity-85"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                重测诊断
              </button>
            ) : (
              <button
                type="button"
                onClick={onSubmit}
                disabled={answeredCount === 0}
                className="inline-flex min-h-10 items-center gap-1.5 rounded-md bg-studio-pine px-4 py-1.5 text-xs font-semibold text-studio-on-pine transition-opacity hover:opacity-90 disabled:opacity-40"
              >
                <Target className="h-3.5 w-3.5" />
                生成能力诊断报告
              </button>
            )}
          </div>
        </div>
      </section>

      {submitted && report && (
        <section
          data-testid="math1-diagnostic-report"
          className="rounded-card border border-studio-pine-border bg-studio-panel p-5 shadow-studio-card sm:p-6"
        >
          <div className="grid gap-5 md:grid-cols-[200px_1fr]">
            <div className="flex flex-col justify-center rounded-md bg-studio-well p-4">
              <span className="text-xs text-text-3">预计小卷能力分</span>
              <div className="mt-1 flex items-baseline gap-1.5">
                <span className="font-serif text-3xl font-bold tabular-nums text-studio-pine">
                  {report.estimatedMcqScore}
                </span>
                <span className="text-xs text-text-3">/ 10.0</span>
              </div>
              <span className="mt-2 text-xs tabular-nums text-text-2">
                命中 {report.correctCount} / {report.totalQuestions} 题
              </span>
            </div>

            <div className="space-y-3">
              <p className="text-xs font-semibold tracking-wide text-text-3 uppercase">
                三大板块掌握度分布
              </p>
              <div className="space-y-2.5">
                {report.topicBreakdown.map((item) => (
                  <div key={item.topicId} className="space-y-1">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-medium text-text">{item.titleZh}</span>
                      <span className="tabular-nums text-text-2">
                        {item.correct}/{item.total} ({item.accuracyPct}%)
                      </span>
                    </div>
                    <div className="h-2 w-full overflow-hidden rounded-pill bg-studio-well">
                      <div
                        className="h-full rounded-pill bg-studio-pine transition-transform"
                        style={{ width: `${Math.max(4, item.accuracyPct)}%` }}
                      />
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>

          {report.sprintPlan.length > 0 ? (
            <div className="mt-5 border-t border-line pt-4">
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <p className="flex items-center gap-1.5 text-xs font-semibold text-vermilion">
                  <AlertTriangle className="h-3.5 w-3.5" />
                  按先修拓扑与分值 ROI 排序 · 考前优先补足清单
                </p>
                <button
                  type="button"
                  onClick={() => onJumpToAtom(report.sprintPlan[0]!.atomId)}
                  className="inline-flex items-center gap-1 rounded-pill border border-studio-pine-border bg-studio-pine-soft px-3 py-1 text-[11px] font-semibold text-studio-pine hover:opacity-85"
                >
                  <Compass className="h-3 w-3" />
                  在 SVG 星座图上点亮全部薄弱链 →
                </button>
              </div>
              <div className="grid gap-2.5 sm:grid-cols-2">
                {report.sprintPlan.map((step) => (
                  <div
                    key={step.atomId}
                    className="flex flex-col justify-between gap-2 rounded-md border border-line bg-studio-paper p-3"
                  >
                    <div>
                      <span className="text-[11px] font-semibold text-vermilion tabular-nums">
                        优先级 P{step.priority}
                      </span>
                      <p className="mt-0.5 text-sm font-semibold text-text">{step.titleZh}</p>
                      <p className="mt-0.5 text-xs text-text-3">{step.reasonZh}</p>
                    </div>
                    <div className="flex flex-wrap gap-2 pt-1">
                      <button
                        type="button"
                        onClick={() => onJumpToLearn(step.atomId)}
                        className="inline-flex items-center gap-1 rounded-sm bg-studio-pine px-2.5 py-1 text-xs font-semibold text-studio-on-pine hover:opacity-90"
                      >
                        先 5 分钟学懂
                        <ArrowRight className="h-3 w-3" />
                      </button>
                      <button
                        type="button"
                        onClick={() => onJumpToAtom(step.atomId)}
                        className="inline-flex items-center gap-1 rounded-sm border border-line bg-studio-panel px-2.5 py-1 text-xs font-medium text-text hover:border-studio-pine-border"
                      >
                        看星图
                      </button>
                      <button
                        type="button"
                        onClick={() => onJumpToProblem(step.recommendedProblemId)}
                        className="inline-flex items-center gap-1 rounded-sm bg-studio-pine-soft px-2.5 py-1 text-xs font-medium text-studio-pine hover:opacity-85"
                      >
                        练对应大题
                        <ArrowRight className="h-3 w-3" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          ) : (
            <div className="mt-5 flex items-center justify-between gap-3 rounded-md bg-verified-soft px-4 py-3 text-xs text-verified">
              <span className="flex items-center gap-2 font-medium">
                <CheckCircle2 className="h-4 w-4" />
                12 道快速定位题全部命中！直接进入大题证明前提（Justify）与 10 道高分变式冲刺满分。
              </span>
              <button
                type="button"
                onClick={() => onJumpToProblem("p1")}
                className="rounded-sm bg-studio-pine px-3 py-1 font-semibold text-studio-on-pine"
              >
                去刷大题与变式
              </button>
            </div>
          )}
        </section>
      )}

      <div className="space-y-4">
        {curriculum.diagnosticQuestions.map((q, index) => {
          const picked = answers[q.id];
          const isCorrect = submitted && picked === q.correctOption;
          const isWrong = submitted && picked !== q.correctOption;
          return (
            <article
              key={q.id}
              className="rounded-card border border-line bg-studio-panel p-4 shadow-studio-card sm:p-5"
            >
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-text-3">
                <span className="font-mono font-medium">
                  Q{index + 1} · {q.sourceLabel}
                </span>
                {submitted && (
                  <span
                    className={`rounded-pill px-2.5 py-0.5 font-semibold ${
                      isCorrect
                        ? "bg-verified-soft text-verified"
                        : "bg-vermilion-soft text-vermilion"
                    }`}
                  >
                    {isCorrect ? "● 命中" : `✗ 错题（正解 ${q.correctOption.toUpperCase()}）`}
                  </span>
                )}
              </div>

              <p className="mt-2 text-[15px] leading-relaxed text-text">
                <MathProse text={q.promptEn} />
              </p>
              <p className="mt-1 text-xs text-text-3">
                <MathProse text={q.promptZh} />
              </p>

              <div className="mt-3 grid gap-2 sm:grid-cols-2">
                {q.options.map((opt) => {
                  const selected = picked === opt.key;
                  const showRight = submitted && opt.key === q.correctOption;
                  const showWrong = submitted && selected && opt.key !== q.correctOption;
                  let style = "border-line bg-studio-paper text-text hover:border-line-strong";
                  if (showRight) {
                    style = "border-studio-pine-border bg-verified-soft text-verified font-medium";
                  } else if (showWrong) {
                    style = "border-vermilion bg-vermilion-soft text-vermilion";
                  } else if (selected) {
                    style = "border-studio-pine bg-studio-pine-soft text-studio-pine font-medium";
                  }
                  return (
                    <button
                      key={opt.key}
                      type="button"
                      onClick={() => onSelectAnswer(q.id, opt.key)}
                      className={`flex min-h-11 items-start gap-2.5 rounded-md border px-3 py-2 text-left text-xs transition-opacity ${style}`}
                    >
                      <span className="mt-0.5 inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-sm border border-current font-mono text-[11px] uppercase">
                        {opt.key}
                      </span>
                      <span className="text-[13px] leading-snug">
                        <MathProse text={opt.text} />
                      </span>
                    </button>
                  );
                })}
              </div>

              {submitted && (
                <div
                  className={`mt-3 rounded-md border-l-2 px-3.5 py-2.5 text-xs leading-relaxed ${
                    isWrong
                      ? "border-vermilion bg-vermilion-wash text-text"
                      : "border-studio-pine bg-studio-well text-text-2"
                  }`}
                >
                  <p className="font-medium text-text">解析：{q.explanationZh}</p>
                  <p className="mt-1 text-text-3">考场防坑：{q.trapNote}</p>
                </div>
              )}
            </article>
          );
        })}
      </div>

      {!submitted && (
        <div className="flex justify-end">
          <button
            type="button"
            onClick={onSubmit}
            disabled={answeredCount === 0}
            className="inline-flex min-h-11 items-center gap-2 rounded-md bg-studio-pine px-5 py-2.5 text-sm font-semibold text-studio-on-pine shadow-studio-card transition-opacity hover:opacity-90 disabled:opacity-40"
          >
            <Target className="h-4 w-4" />
            提交诊断并生成提分路径（{answeredCount}/{total}）
          </button>
        </div>
      )}
    </div>
  );
}
