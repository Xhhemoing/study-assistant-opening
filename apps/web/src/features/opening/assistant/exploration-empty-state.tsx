"use client";

import { BookOpenCheck, Upload } from "lucide-react";
import { COLD_START_SAMPLES } from "./agent-intake";

/**
 * Zero-Funnel 60s Cold-Start Empty State for /opening/agent (v4.6 §5.3):
 * - 1 calm positioning line + 3 authentic dual-flagship starter cards
 * - Quiet secondary triggers for material upload / external explanation import
 * - Zero mode-split "switch to super-agent" buttons
 */
export function ExplorationEmptyState({
  disabled = false,
  onPrompt,
  onOpenReference,
  onOpenImport,
}: {
  disabled?: boolean;
  onPrompt?: (text: string) => void;
  onOpenReference?: () => void;
  onOpenImport?: () => void;
  /** Kept optional for backwards-compatible prop typing; unified canvas no longer splits modes. */
  onSwitchToSuper?: () => void;
}) {
  return (
    <div className="mx-auto flex w-full max-w-[760px] flex-1 flex-col justify-center py-8 sm:py-12">
      <h2 className="text-xl font-semibold tracking-tight text-text">
        放进你的题、课件或草稿，直接开始。
      </h2>
      <p className="mt-1.5 max-w-[56ch] text-sm leading-6 text-text-2">
        可以直接提问、拖入 PDF 或手写题照片，也可以点击下方任意真实样本立刻体验。
      </p>

      <div className="mt-5 grid grid-cols-1 gap-2.5 sm:grid-cols-3">
        {COLD_START_SAMPLES.map(sample => (
          <button
            key={sample.id}
            type="button"
            disabled={disabled}
            data-cold-start-sample={sample.id}
            onClick={() => onPrompt?.(sample.prompt)}
            className="flex min-h-[82px] flex-col items-start justify-between rounded-tile border border-line bg-surface p-3.5 text-left transition-colors duration-(--duration-micro) hover:border-line-strong hover:bg-surface-2/60 disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring motion-reduce:transition-none"
          >
            <span className="text-[11px] font-medium text-text-3">{sample.domain}</span>
            <span className="mt-1 text-sm font-medium leading-5 text-text">{sample.title}</span>
          </button>
        ))}
      </div>

      {onOpenReference || onOpenImport ? (
        <div className="mt-4 flex flex-wrap items-center gap-2">
          {onOpenReference ? (
            <button
              type="button"
              disabled={disabled}
              onClick={onOpenReference}
              className="inline-flex min-h-[36px] items-center gap-1.5 rounded-pill border border-line bg-bg px-3 text-xs text-text-2 transition-colors hover:border-line-strong hover:text-text disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
            >
              <Upload size={13} aria-hidden="true" />
              <span>传资料 / 拍题</span>
            </button>
          ) : null}
          {onOpenImport ? (
            <button
              type="button"
              disabled={disabled}
              onClick={onOpenImport}
              className="inline-flex min-h-[36px] items-center gap-1.5 rounded-pill border border-line bg-bg px-3 text-xs text-text-2 transition-colors hover:border-line-strong hover:text-text disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
            >
              <BookOpenCheck size={13} aria-hidden="true" />
              <span>导入外部 AI 讲解复述</span>
            </button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
