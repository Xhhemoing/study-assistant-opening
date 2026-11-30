"use client";

import { ChevronRight, Compass, Lightbulb } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { TEACHING_NEUTRAL_METACOGNITIVE_PROMPT } from "@aistudy/contracts";
import { LearningProse } from "../assistant/learning-prose";
import { ui } from "../design/ui";
import type { LessonPhase } from "./lesson-flow";
import { studentCopy } from "./student-copy";

const PROGRESSIVE_STAGES = [
  { code: "L1", roleLabel: "定位线索" },
  { code: "L2", roleLabel: "方法支架" },
  { code: "L3", roleLabel: "局部示范" },
] as const;

export type HintLadderStageCode = (typeof PROGRESSIVE_STAGES)[number]["code"];

export type HintLadderDeliveredItem = {
  id: string;
  label: string;
  text: string;
  stageCode?: HintLadderStageCode;
};

export type HintLadderNextAction = {
  label: string;
  pending: boolean;
  disabled?: boolean;
  blockedReason?: string;
  request: () => void;
};

/**
 * 「卡住了」三层渐进提示阶梯（L1 -> L2 -> L3）：只渲染已实际发放的提示，缺失的级别不提前剧透。
 * 开启提示后透明展示 E1 过程练习说明，并在诊断不确定或回退时提供中性元认知提问。
 */
export function HintLadder({
  delivered,
  next,
  stage,
  neutralFallbackPrompt,
  showNeutralFallback,
}: {
  delivered: ReadonlyArray<HintLadderDeliveredItem>;
  next?: HintLadderNextAction;
  stage?: LessonPhase;
  neutralFallbackPrompt?: string | null;
  showNeutralFallback?: boolean;
}) {
  const ladder = useRef<HTMLElement>(null);
  const [inIndependentPhase, setInIndependentPhase] = useState(false);
  // Older callers can still inherit the phase from their wrapper after mount.
  useEffect(() => {
    if (stage === undefined) setInIndependentPhase(ladder.current?.closest("[data-lesson-phase]")?.getAttribute("data-lesson-phase") === "attempt");
  });
  const exitsVerification = (stage === undefined ? inIndependentPhase : stage === "attempt") && delivered.length === 0 && next?.label === "方向提示";
  const explicitNeutralPrompt = typeof neutralFallbackPrompt === "string" ? neutralFallbackPrompt.trim() : "";
  const activeNeutralPrompt = explicitNeutralPrompt || (showNeutralFallback ? TEACHING_NEUTRAL_METACOGNITIVE_PROMPT : "");
  if (!delivered.length && !next && !activeNeutralPrompt) return null;

  const unlockedCount = Math.min(PROGRESSIVE_STAGES.length, delivered.length);

  return (
    <section ref={ladder} className="space-y-3 rounded-tile border border-line bg-surface-2 p-4" aria-label="已收到的提示" data-hint-ladder="true">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h4 className="flex items-center gap-2 text-ui-lg font-medium text-text">
          <Lightbulb size={16} aria-hidden="true" className="text-ai-2" />
          {delivered.length ? "已收到的提示" : "卡住了？"}
        </h4>
        <div className="flex items-center gap-1.5" aria-label={`已用 ${delivered.length} 级提示`} role="img" data-hint-stage-ladder="L1-L2-L3">
          {PROGRESSIVE_STAGES.map((item, idx) => {
            const isUnlocked = idx < unlockedCount;
            const isCurrentNext = idx === unlockedCount && Boolean(next) && !exitsVerification;
            return (
              <span key={item.code} className="inline-flex items-center gap-1">
                {idx > 0 ? <ChevronRight size={12} aria-hidden="true" className="text-text-3" /> : null}
                <span
                  aria-hidden="true"
                  className={`inline-flex items-center gap-1 rounded-pill border px-2 py-0.5 text-micro font-medium tabular-nums ${
                    isUnlocked
                      ? "border-ai-2/40 bg-surface text-ai-2"
                      : isCurrentNext
                        ? "border-line-strong bg-surface text-text-2"
                        : "border-line bg-surface-2 text-text-3"
                  }`}
                >
                  <span>{item.code}</span>
                  <span className="hidden sm:inline">{item.roleLabel}</span>
                </span>
              </span>
            );
          })}
        </div>
      </div>

      {delivered.length ? (
        <ol className="space-y-3">
          {delivered.map((hint, idx) => {
            const stageMeta = idx < PROGRESSIVE_STAGES.length ? PROGRESSIVE_STAGES[idx] : undefined;
            const badgeCode = hint.stageCode ?? stageMeta?.code;
            return (
              <li key={hint.id} className="motion-safe:animate-enter rounded-ctl border border-line bg-surface p-3">
                <p className="mb-1 flex items-center gap-2 text-meta font-medium text-text-2">
                  {badgeCode ? (
                    <span className="rounded-pill border border-ai-2/35 bg-surface-2 px-1.5 py-0.5 text-micro font-semibold text-ai-2 tabular-nums">
                      {badgeCode}
                    </span>
                  ) : null}
                  <span>{hint.label}</span>
                </p>
                <LearningProse text={hint.text} />
              </li>
            );
          })}
        </ol>
      ) : null}

      {delivered.length ? (
        <p role="status" data-mastery-track="E1" className="rounded-ctl border border-line bg-surface px-3 py-2 text-meta leading-5 text-text-2">
          本题已开启分步提示，作答将记入过程练习（E1）；后续完成无提示新题即可进入独立掌握。
        </p>
      ) : null}

      {activeNeutralPrompt || (delivered.length > 0 && showNeutralFallback !== false) ? (
        <div data-diagnosis-fallback="neutral" className="flex items-start gap-2 rounded-ctl border border-line bg-surface px-3 py-2 text-meta leading-5 text-text">
          <Compass size={14} aria-hidden="true" className="mt-0.5 shrink-0 text-ai-1" />
          <p>{activeNeutralPrompt || TEACHING_NEUTRAL_METACOGNITIVE_PROMPT}</p>
        </div>
      ) : null}

      {next ? (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <button className={ui.secondary} type="button" disabled={next.pending || next.disabled} onClick={next.request}>
            {next.pending ? "正在读取提示…" : exitsVerification ? "结束本次验证，查看提示" : `查看${next.label}`}
          </button>
          <span className="text-meta text-text-3">{exitsVerification ? "本题会转为练习，已写的答案会保留。" : "提示会记入本题帮助"}</span>
          {next.blockedReason ? <p className="w-full text-xs leading-5 text-text-2">{next.blockedReason}</p> : null}
        </div>
      ) : null}

      <p className="text-meta leading-5 text-text-2">{studentCopy.hintEncouragement}</p>
    </section>
  );
}
