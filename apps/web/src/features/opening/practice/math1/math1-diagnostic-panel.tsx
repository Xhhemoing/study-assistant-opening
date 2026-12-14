"use client";

import { ArrowRight, CheckCircle2, Compass, RotateCcw, Target, AlertTriangle } from "lucide-react";
import type {
  Math1CurriculumPayload,
  Math1DiagnosticReport,
  Math1PracticeTarget,
  Math1SprintPersistedState,
} from "../math1-exam-types";
import { MathProse } from "./math1-formula-text";

export type Math1DiagnosticPanelProps = {
  curriculum: Math1CurriculumPayload;
  answers: Readonly<Record<string, "a" | "b" | "c" | "d">>;
  submitted: boolean;
  report: Math1DiagnosticReport | null;
  onSelectAnswer: (questionId: string, option: "a" | "b" | "c" | "d") => void;
  submittedPaper?: Math1SprintPersistedState["submittedPaper"];
  onSubmit: (finishPaper: boolean) => void;
  onReset: () => void;
  onJumpToAtom: (atomId: string) => void;
  onJumpToLearn: (atomId: string) => void;
  firstAnswers: Math1DiagnosticPanelProps["answers"];
  onPractice: (target: Math1PracticeTarget) => void;
};

export function Math1DiagnosticPanel({
  curriculum,
  answers,
  submitted,
  submittedPaper,
  report,
  onSelectAnswer,
  onSubmit,
  onReset,
  onJumpToAtom,
  onJumpToLearn,
  firstAnswers,
  onPractice,
}: Math1DiagnosticPanelProps) {
  const answeredCount = Object.keys(answers).length;
  const total = curriculum.diagnosticQuestions.length;
  const official = curriculum.diagnosticQuestions.filter(q => q.official);
  const score = submittedPaper && official.filter(q => submittedPaper.answers[q.id] === q.correctOption).length;

  return (
    <div className="mx-auto flex w-full max-w-4xl flex-col gap-6 pb-10">
      <section className="rounded-card border border-line bg-studio-panel p-5 shadow-studio-card sm:p-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="max-w-[64ch] space-y-1.5">
            <p className="text-xs font-medium tracking-wider text-studio-pine uppercase">
              选择卷 · 原卷限时 60 分钟
            </p>
            <h2 className="font-serif text-xl font-semibold text-text">
              先找出最该补的一步
            </h2>
            <p className="text-sm text-text-2">
              10 题各 1 分，另有两道定理诊断。可先诊断已答题，交卷按首答计分，空题计 0 分。
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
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
                重新练习 · 保留首答
              </button>
            ) : (
              <button
                type="button"
                onClick={() => onSubmit(false)}
                disabled={answeredCount === 0}
                className="inline-flex min-h-10 items-center gap-1.5 rounded-md bg-studio-pine px-4 py-1.5 text-xs font-semibold text-studio-on-pine transition-opacity hover:opacity-90 disabled:opacity-40"
              >
                <Target className="h-3.5 w-3.5" />
                生成能力诊断报告
              </button>
            )}
            {submittedPaper ? (
              <span className="text-sm font-semibold text-studio-pine">原卷交卷得分 {score} / {official.length}</span>
            ) : (
              <button type="button" onClick={() => onSubmit(true)} disabled={!answeredCount}
                className="min-h-10 rounded-md border border-line px-3 text-xs font-medium disabled:opacity-40">
                正式交卷 · 空题计 0 分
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
              <span className="text-xs text-text-3">{submittedPaper ? "含交卷后补答 · 首答命中" : "选择卷首答命中"}</span>
              <div className="mt-1 flex items-baseline gap-1.5">
                <span className="font-serif text-3xl font-bold tabular-nums text-studio-pine">
                  {report.mcqAnswered ? report.mcqCorrect : "待测"}
                </span>
                <span className="text-xs text-text-3">{report.mcqAnswered > 0 && `/ ${report.mcqAnswered}`}</span>
              </div>
              <span className="mt-2 text-xs tabular-nums text-text-2">
                原卷待测 {official.length - report.mcqAnswered} 题
                <br />
                附加题答对 {report.extraCorrect} 题 · 待测 {total - official.length - report.answeredCount + report.mcqAnswered} 题
              </span>
            </div>

            <div className="space-y-3">
              <p className="text-xs font-semibold tracking-wide text-text-3 uppercase">
                首答表现 · 含附加题
              </p>
              <div className="space-y-2.5">
                {report.topicBreakdown.map((item) => (
                  <div key={item.topicId} className="space-y-1">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-medium text-text">{item.titleZh}</span>
                      <span className="tabular-nums text-text-2">
                        {item.total ? `${item.correct}/${item.total}` : "未测"}
                      </span>
                    </div>
                    <progress className="h-1.5 w-full accent-current" value={item.accuracyPct} max={100} />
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
                  优先补这一项
                </p>
                <button
                  type="button"
                  onClick={() => onJumpToAtom(report.sprintPlan[0]!.atomId)}
                  className="inline-flex items-center gap-1 rounded-pill border border-studio-pine-border bg-studio-pine-soft px-3 py-1 text-[11px] font-semibold text-studio-pine hover:opacity-85"
                >
                  <Compass className="h-3 w-3" />
                  看相关考点 →
                </button>
              </div>
              <div className="space-y-2.5">
                {report.sprintPlan.slice(0, 1).map((step) => (
                  <div
                    key={step.atomId}
                    className="flex flex-col justify-between gap-2 rounded-md border border-line bg-studio-paper p-3"
                  >
                    <div>
                      <span className="text-[11px] font-semibold text-vermilion tabular-nums">
                        {report.sprintPlan.length} 项待练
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
                        补课 5 分钟
                        <ArrowRight className="h-3 w-3" />
                      </button>
                      {step.target && (
                        <button
                          type="button"
                          onClick={() => onPractice(step.target!)}
                          className="inline-flex min-h-10 items-center gap-1 rounded-sm bg-studio-pine-soft px-3 text-xs font-semibold text-studio-pine"
                        >
                          练 {"variantId" in step.target ? step.target.variantId : step.target.subpartId}
                          <ArrowRight className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                ))}
                {report.sprintPlan.length > 1 && (
                  <details className="text-xs text-text-2">
                    <summary className="cursor-pointer py-2">其余 {report.sprintPlan.length - 1} 项</summary>
                    {report.sprintPlan.slice(1).map(step => (
                      <button key={step.atomId} type="button"
                        className="block min-h-10 text-left font-medium text-studio-pine"
                        onClick={() => step.target ? onPractice(step.target) : onJumpToLearn(step.atomId)}>
                        {step.titleZh} · {step.reasonZh}
                      </button>
                    ))}
                  </details>
                )}
              </div>
            </div>
          ) : (
            <div className="mt-5 flex flex-wrap items-center justify-between gap-3 rounded-md bg-verified-soft px-4 py-3 text-xs text-verified">
              <span className="flex items-center gap-2 font-medium">
                <CheckCircle2 className="h-4 w-4" />
                {report.answeredCount < total ? "继续补答下面的未测题，或试一道书面题。" : "再检查两个书面得分点：换元与 Stokes 定向。"}
              </span>
              <button
                type="button"
                onClick={() => onPractice({ problemId: "P4", subpartId: "P4b" })}
                className="rounded-sm bg-studio-pine px-3 py-1 font-semibold text-studio-on-pine"
              >
                练 P4b 换元
              </button>
              <button type="button" className="min-h-10 text-xs font-semibold" onClick={() => onPractice({ problemId: "P5", subpartId: "P5b" })}>
                练 P5b 定向
              </button>
            </div>
          )}

          {report.untestedAtomIds.length > 0 && (
            <div data-testid="math1-untested-atoms" className="mt-4 rounded-md border border-line bg-studio-well px-4 py-3 text-xs text-text-2">
              <p className="font-semibold text-text">
                尚未核验的考点（{report.untestedAtomIds.length} 项，选择卷未直接覆盖或未测）：
              </p>
              <div className="mt-2 flex flex-wrap gap-2">
                {report.untestedAtomIds.map((atomId) => {
                  const atom = curriculum.atoms.find((a) => a.id === atomId);
                  return (
                    <button
                      key={atomId}
                      type="button"
                      onClick={() => onJumpToLearn(atomId)}
                      className="inline-flex min-h-8 items-center gap-1 rounded-pill border border-line bg-studio-paper px-2.5 py-1 text-[11px] font-medium text-studio-pine hover:opacity-85"
                    >
                      {atomId} · {atom?.titleZh ?? atomId} →
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </section>
      )}

      <div className="space-y-4">
        {curriculum.diagnosticQuestions.map((q) => {
          const first = firstAnswers[q.id];
          const revealed = submitted && !!first;
          const picked = answers[q.id] ?? (revealed ? first : undefined);
          const isCorrect = revealed && picked === q.correctOption;
          const isWrong = revealed && picked !== q.correctOption;
          return (
            <article
              key={q.id}
              className="rounded-card border border-line bg-studio-panel p-4 shadow-studio-card sm:p-5"
            >
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-text-3">
                <span className="font-mono font-medium">
                  {q.sourceLabel}{submitted && !first && " · 未测"}
                </span>
                {revealed && (
                  <span
                    className={`rounded-pill px-2.5 py-0.5 font-semibold ${
                      isCorrect
                        ? "bg-verified-soft text-verified"
                        : "bg-vermilion-soft text-vermilion"
                    }`}
                  >
                    首答 {first.toUpperCase()} · {isCorrect ? (first === picked ? "答对" : "已订正") : `正确选项 ${q.correctOption.toUpperCase()}`}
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
                  const showRight = revealed && opt.key === q.correctOption;
                  const showWrong = revealed && selected && opt.key !== q.correctOption;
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
                      aria-pressed={selected}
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

              {revealed && (
                <div
                  className={`mt-3 rounded-md border-l-2 px-3.5 py-2.5 text-xs leading-relaxed ${
                    isWrong
                      ? "border-vermilion bg-vermilion-wash text-text"
                      : "border-studio-pine bg-studio-well text-text-2"
                  }`}
                >
                  {q.id === "Q10" && first !== q.correctOption && (
                    <p className="font-medium text-text">
                      {first === "d" ? "先比较一对对称点，向量和外法向同时反向时，点积会变号吗？"
                        : first === "a" ? "先写出散度，再看你选的是体积还是通量。" : "把散度乘以单位球体积，再核一次系数。"}
                    </p>
                  )}
                  {q.distractors[first] && <p className="mt-1 text-text-3">首答错因 · {q.distractors[first]}</p>}
                  <details className="mt-1"><summary className="cursor-pointer">看中文解析</summary>
                    <MathProse text={q.explanationZh} />
                  </details>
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
            onClick={() => onSubmit(false)}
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
