import type { ReactNode } from "react";
import { Check } from "lucide-react";

export type LessonPhase = "attempt" | "hint" | "submit" | "feedback" | "next";
const phases: Array<[LessonPhase, string]> = [["attempt", "先尝试"], ["hint", "按需提示"], ["submit", "提交"], ["feedback", "核对反馈"], ["next", "下一步"]];

/**
 * 步骤轨：已走过的步骤压成浅色勾点，当前步骤是有键帽抬升的胶囊，未到步骤保持安静灰。
 * 只描述「这一步在哪」，不推断已掌握；aria-current 仍只落在当前步骤上。
 */
export function LessonFlow({ phase, children, hasHints = true }: { phase: LessonPhase; children: ReactNode; hasHints?: boolean }) {
  const visible = phases.filter(([key]) => hasHints || key !== "hint");
  const currentIndex = visible.findIndex(([key]) => key === phase);
  return <div className="space-y-4" data-lesson-phase={phase}>
    <ol aria-label="本题学习流程" className="flex flex-wrap items-center gap-1.5 text-xs text-text-2">
      {visible.map(([key, label], index) => {
        const current = index === currentIndex;
        const done = currentIndex >= 0 && index < currentIndex;
        return <li key={key} aria-current={current ? "step" : undefined} className={`inline-flex items-center gap-1.5 rounded-pill px-2.5 py-1 transition-[color,background-color,box-shadow] duration-(--duration-micro) ${current ? "keycap font-semibold text-text" : done ? "text-text-2" : "text-text-3"}`}>
          <span aria-hidden="true" className={`inline-grid size-4 shrink-0 place-items-center rounded-pill text-[10px] font-semibold leading-none tabular-nums ${current ? "bg-accent text-on-accent" : done ? "bg-accent-soft text-accent" : "bg-surface-2 text-text-3"}`}>{done ? <Check size={9} strokeWidth={3} aria-hidden="true" /> : index + 1}</span>{label}
        </li>;
      })}
    </ol>
    {children}
  </div>;
}
