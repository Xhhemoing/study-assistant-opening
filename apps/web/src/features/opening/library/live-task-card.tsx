import type { ReactNode } from "react";
import { Check, FileText, TriangleAlert } from "lucide-react";

/** Only byte transfer provides a numeric progress value. Parsing exposes stages. */
export function LiveTaskCard({ title, phase, byteProgress, failed = false, children }: {
  title: string;
  phase: string;
  byteProgress?: number;
  failed?: boolean;
  children?: ReactNode;
}) {
  const percent = byteProgress === undefined ? null : Math.min(100, Math.max(0, Math.round(byteProgress)));
  const showStageHint = !failed && percent === null;
  return <article aria-label={`处理材料：${title}`} className="rounded-xl border border-line bg-surface p-4 shadow-sm">
    <div className="flex items-start gap-3"><span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-surface-2 text-text-2"><FileText size={17} aria-hidden="true" /></span><div className="min-w-0 flex-1"><h3 className="break-words text-sm font-medium text-text">{title}</h3><p role="status" className={`mt-1 flex items-center gap-1.5 text-xs leading-5 ${failed ? "text-danger" : "text-text-2"}`}>{failed ? <TriangleAlert size={13} aria-hidden="true" /> : null}{phase}</p></div>{percent !== null ? <span className="text-xs tabular-nums text-text-3">{percent}%</span> : null}</div>
    {percent !== null ? <progress aria-label={`${title} 已传输字节`} max={100} value={percent} className="mt-3 h-1.5 w-full appearance-none overflow-hidden rounded-full accent-ai-1 [&::-webkit-progress-bar]:bg-surface-2 [&::-webkit-progress-value]:bg-linear-to-r [&::-webkit-progress-value]:from-ai-1 [&::-webkit-progress-value]:via-ai-2 [&::-webkit-progress-value]:to-ai-3 [&::-moz-progress-bar]:bg-linear-to-r [&::-moz-progress-bar]:from-ai-1 [&::-moz-progress-bar]:via-ai-2 [&::-moz-progress-bar]:to-ai-3" /> : !failed ? <div aria-hidden="true" className="relative mt-3 h-1.5 overflow-hidden rounded-full bg-surface-2"><span className="absolute inset-0 bg-linear-to-r from-ai-1/40 via-ai-2/50 to-ai-3/40 motion-safe:animate-shimmer" /></div> : null}
    {showStageHint ? (
      <div
        data-testid="live-task-stage-hint"
        className="mt-2.5 flex flex-wrap items-center gap-x-1.5 gap-y-1 rounded-lg border border-line bg-surface-2 px-2.5 py-1.5 text-xs leading-5 text-text-2"
      >
        <span className="inline-flex items-center gap-1 font-medium text-accent">
          <Check size={12} aria-hidden="true" />
          原件已保存
        </span>
        <span aria-hidden="true" className="text-text-3">→</span>
        <span className="font-medium text-text">提取章节与公式结构</span>
        <span aria-hidden="true" className="text-text-3">→</span>
        <span>就绪后可锁版本防剧透提问</span>
        <span className="text-text-3">（切页刷题不中断）</span>
      </div>
    ) : null}
    {children ? <div className="mt-3 flex flex-wrap gap-2">{children}</div> : null}
  </article>;
}
