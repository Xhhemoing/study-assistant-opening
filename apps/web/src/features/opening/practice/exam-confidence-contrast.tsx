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
    if (finding.mark === "○") {
      return {
        actualScore: 12,
        rootCauseNote: "这次用了辅助。48 小时后换一道题，独立做对再记 ●。",
      };
    }
    return {
      actualScore: 12,
      rootCauseNote: "这次独立做对了，推导和结果都通过了核对。",
    };
  }
  if (finding.kind === "first-error") {
    const step = finding.firstStepNumber;
    const actualScore = step <= 1 ? 2 : step === 2 ? 4 : 6;
    return {
      actualScore,
      rootCauseNote: `第 ${step} 步最先出错。先从这里改起，48 小时后换题再试。`,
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
    const estimate = input.estimatedScore === null ? "" : `答题前我估了 ${input.estimatedScore}/12 分。`;
    const outcome = input.finding.kind === "first-error"
      ? `第 ${input.finding.firstStepNumber} 步最先出错，练习估分 ${actualScore}/12。`
      : input.finding.mark === "○"
        ? "这次借助提示做完了，48 小时后再换题独立试一次。"
        : `这次独立做对了，练习得分 ${actualScore}/12。`;
    return `刚在学页做了一道推导题。${estimate}${outcome} ${origin}/try?ref=share_contrast`;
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
  const isAssistedValid = finding.kind === "valid" && finding.mark === "○";
  const gap = hasEst ? estimatedScore - actualScore : 0;
  const scoreLabel = finding.kind === "first-error" ? "练习估分" : "本次练习";

  function handleBuildPoster() {
    const png = buildWechatPosterPngDataUrl({
      brandTitle: "AIstudy · 考场把握度体检单",
      subjectLabel: "推导练习",
      headline: isAssistedValid
        ? "受助推导走通，待独立复测"
        : `${hasEst ? `自评 ${estimatedScore}/12 分 → ` : ""}${scoreLabel} ${actualScore}/12 分`,
      scoreBadge: isAssistedValid ? "○ 待复测" : `${scoreLabel} ${actualScore}/12 分`,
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
        {isAssistedValid ? (
          <p className="font-semibold text-text">
            {hasEst && `自评 ${estimatedScore} / 12 分 · `}受助推导走通 ○，暂不评闭卷分数
          </p>
        ) : hasEst ? (
          <p className="font-semibold text-text">
            自评 <span className="font-mono">{estimatedScore} / 12</span> 分 → {scoreLabel}{" "}
            <span className={`font-mono ${actualScore < estimatedScore ? "text-vermilion" : "text-verified"}`}>
              {actualScore} / 12
            </span>{" "}
            分
            {gap > 0 ? `（高估 ${gap} 分）` : gap < 0 ? `（低估 ${-gap} 分）` : "（与自评一致）"}
          </p>
        ) : (
          <p className="font-semibold text-text">
            {scoreLabel}{" "}
            <span className="font-mono">{actualScore} / 12</span> 分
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
