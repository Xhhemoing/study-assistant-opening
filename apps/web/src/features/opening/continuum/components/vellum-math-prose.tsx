"use client";

import { LearningProse } from "../../assistant/learning-prose";

export type VellumMathProseProps = {
  text: string;
  compact?: boolean;
};

/**
 * Kyoto Vellum editorial prose renderer backed by the repo's real KaTeX + GFM LearningProse.
 * Preserves serif book cadence and cleanly typesets inline/block formulas.
 */
export function VellumMathProse({ text, compact = false }: VellumMathProseProps) {
  return (
    <div
      className={`font-serif text-vellum-ink-1/90 [&_p]:my-2 [&_ul]:my-2 [&_ol]:my-2 [&_li]:my-0.5 [&_strong]:font-semibold [&_strong]:text-vellum-ink-1 [&_code]:rounded [&_code]:bg-vellum-recess [&_code]:px-1 [&_code]:py-0.5 [&_code]:font-mono [&_code]:text-[0.88em] ${
        compact ? "line-clamp-3 text-sm leading-relaxed" : "text-[15.5px] leading-[1.82]"
      }`}
    >
      <LearningProse text={text} />
    </div>
  );
}
