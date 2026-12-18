"use client";

import { useEffect, useState } from "react";
import { buildWechatPosterPngDataUrl } from "../share/poster";
import type { LF1Finding } from "./workbench-contract";

export type ExamEstimatedScore = 2 | 6 | 10 | 12;

const SCORE_OPTIONS: ReadonlyArray<{ score: ExamEstimatedScore; label: string }> = [
  { score: 2, label: "2 分 · 没底" },
  { score: 6, label: "6 分 · 一半" },
  { score: 10, label: "10 分 · 挺稳" },
  { score: 12, label: "12 分 · 满分" },
];

export function computeObjectiveExamScore12(finding: LF1Finding): {
  actualScore: number;
  rootCauseNote: string;
} {
  if (finding.kind === "valid") {
    return {
      actualScore: 12,
      rootCauseNote: "全链等式与终值均闭合，考场可稳拿满分。",
    };
  }
  if (finding.kind === "first-error") {
    const step = finding.firstStepNumber;
    const actualScore = step <= 1 ? 2 : step === 2 ? 4 : 6;
    return {
      actualScore,
      rootCauseNote: `唯一根因断在第 ${step} 步（后续步骤属连带推导，思路无误不重复扣分；本题记 ○ 并排入 48 小时同族变式盲测）。`,
    };
  }
  return {
    actualScore: 0,
    rootCauseNote: "请先补充完整关键步骤后再判分。",
  };
}

export function buildContrastShareCopy(input: {
  estimatedScore: ExamEstimatedScore | null;
  finding: LF1Finding | null;
}): string {
  const origin = typeof window !== "undefined" ? window.location.origin : "";
  if (input.finding && (input.finding.kind === "first-error" || input.finding.kind === "valid")) {
    const { actualScore } = computeObjectiveExamScore12(input.finding);
    const stepNote = input.finding.kind === "first-error"
      ? `死因竟在第 ${input.finding.firstStepNumber} 步（后面全白算）`
      : "全链一步没漏拿满 12 分";
    if (input.estimatedScore === null) {
      return `刚在 AIstudy 测了一道高数/408 闭卷推导：无答案盲认+符号判分客观实得 ${actualScore}/12 分，${stepNote}。免登录 2 分钟排雷：${origin}/try?ref=share_contrast`;
    }
    return `刚在 AIstudy 测了一道高数/408 闭卷推导：上考场前我自评能拿 ${input.estimatedScore}/12 分，无答案盲认+符号判分实得 ${actualScore}/12 分，${stepNote}。免登录 2 分钟排雷：${origin}/try?ref=share_contrast`;
  }
  return `高数与 408 最怕看懂答案假学会，免登录 2 分钟闯 3 道必挂错步题：${origin}/try?ref=share_contrast`;
}

export function ExamConfidenceBar({
  selected,
  onSelect,
  transcribing,
}: {
  selected: ExamEstimatedScore | null;
  onSelect: (score: ExamEstimatedScore) => void;
  transcribing?: boolean;
}) {
  return (
    <div
      data-testid="exam-confidence-bar"
      className="v19-well flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 text-cap"
    >
      <p className="font-medium text-text">
        {transcribing
          ? "正在无答案盲认你的手写笔迹… 趁这几秒先预估：若现在闭卷上考场（满分 12 分），这页草稿能拿几分？"
          : "考场把握度自评（满分 12 分，交卷前先预估你能拿几分）："}
      </p>
      <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="考场把握度预估分">
        {SCORE_OPTIONS.map(opt => {
          const active = selected === opt.score;
          return (
            <button
              key={opt.score}
              type="button"
              aria-pressed={active}
              onClick={() => onSelect(opt.score)}
              className={`min-h-8 rounded-pill px-2.5 text-micro font-medium transition-colors ${
                active
                  ? "bg-studio-pine text-studio-on-pine"
                  : "border border-line-strong bg-surface text-text-2 hover:text-text"
              }`}
            >
              {opt.label}
            </button>
          );
        })}
      </div>
    </div>
  );
}

export function ExamConfidenceContrastCard({
  estimatedScore,
  finding,
}: {
  estimatedScore: ExamEstimatedScore | null;
  finding: LF1Finding;
}) {
  const [copied, setCopied] = useState(false);
  const [posterPng, setPosterPng] = useState<string | null>(null);

  useEffect(() => {
    setCopied(false);
    setPosterPng(null);
  }, [estimatedScore, finding]);

  if (finding.kind !== "first-error" && finding.kind !== "valid") {
    return null;
  }
  const { actualScore, rootCauseNote } = computeObjectiveExamScore12(finding);
  const hasEst = estimatedScore !== null;
  const gap = hasEst ? estimatedScore - actualScore : 0;

  function handleBuildPoster() {
    const png = buildWechatPosterPngDataUrl({
      brandTitle: "AIstudy · 考场把握度体检单",
      subjectLabel: "无答案盲认 · 确定性判分",
      headline: hasEst
        ? `考场自评 ${estimatedScore}/12 分 → 客观实判 ${actualScore}/12 分`
        : `闭卷客观实判 ${actualScore} / 12 分`,
      scoreBadge: `${actualScore}/12 分`,
      trapLines: [rootCauseNote],
      ruleLines: ["受助通关记空心环 ○ · 48 小时换参变式独立过关盖实心章 ●"],
      footerCta: "微信打开 /try · 免登录 2 分钟测期末与考研推导盲区",
      wechatBadge: null,
    });
    setPosterPng(png || null);
  }

  return (
    <div
      data-testid={hasEst ? "confidence-contrast-card" : "objective-score-card"}
      className="mt-2.5 rounded-ctl border border-line-strong bg-surface px-3.5 py-2.5 text-cap"
    >
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        {hasEst ? (
          <p className="font-semibold text-text">
            考场把握度反差体检单：自评预估{" "}
            <span className="font-mono">{estimatedScore} / 12</span> 分 → 考场实判{" "}
            <span className={`font-mono ${actualScore < estimatedScore ? "text-vermilion" : "text-verified"}`}>
              {actualScore} / 12
            </span>{" "}
            分
            {gap >= 4 ? `（高估 ${gap} 分 · 典型假会暗坑）` : gap <= 0 ? "（把握极准）" : ""}
          </p>
        ) : (
          <p className="font-semibold text-text">
            考场闭卷客观实判：<span className="font-mono">{actualScore} / 12</span> 分
            <span className="ml-1.5 font-normal text-text-2">（下次交卷前先点上方预估分，可解锁假会反差诊断）</span>
          </p>
        )}
        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            data-testid="build-contrast-poster-btn"
            onClick={handleBuildPoster}
            className="font-medium text-studio-pine underline underline-offset-2 hover:opacity-85 focus-visible:outline-2 focus-visible:outline-focus-ring"
          >
            {posterPng ? "已生成微信海报" : "生成微信长按海报"}
          </button>
          <button
            type="button"
            onClick={() => {
              const copy = buildContrastShareCopy({ estimatedScore, finding });
              void navigator.clipboard?.writeText(copy).then(() => setCopied(true), () => setCopied(false));
            }}
            className="font-medium text-text-2 underline underline-offset-2 hover:text-studio-pine focus-visible:outline-2 focus-visible:outline-focus-ring"
          >
            {copied ? "已复制体检战报" : "复制反差战报发研友"}
          </button>
        </div>
      </div>
      <p className="mt-1 text-micro leading-relaxed text-text-2">{rootCauseNote}</p>
      {posterPng ? (
        <img
          data-testid="contrast-poster-png"
          src={posterPng}
          alt="考场把握度反差体检单微信海报"
          className="mt-2.5 max-h-72 w-auto rounded border border-line"
        />
      ) : null}
    </div>
  );
}
