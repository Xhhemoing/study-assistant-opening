"use client";

import { STUDY_DEPTH_OPTIONS, type StudyDepth } from "./stage-types";

export type StudyDepthToggleProps = {
  depth: StudyDepth;
  onChange: (next: StudyDepth) => void;
  topicLabel?: string;
  compact?: boolean;
};

/**
 * Unified 3-level Study Depth segmented switch (`浅 · 直觉要点` | `中 · 标准推导` | `深 · 严谨拔高`):
 * - Strictly modulates the depth & difficulty of the CURRENT topic in-place.
 * - Never switches courses or kicks the learner out of their active workspace.
 * - Auto-abbreviates to `浅 | 中 | 深` on 390px mobile to keep >=44px touch targets with zero crowding.
 */
export function StudyDepthToggle({
  depth,
  onChange,
  topicLabel,
  compact = false,
}: StudyDepthToggleProps) {
  const activeMeta = STUDY_DEPTH_OPTIONS.find(opt => opt.id === depth) ?? STUDY_DEPTH_OPTIONS[1]!;
  return (
    <div
      data-testid="study-depth-toggle"
      data-study-depth={depth}
      className="flex flex-wrap items-center gap-2"
    >
      <div
        role="group"
        aria-label={topicLabel ? `调节「${topicLabel}」的深浅难度` : "调节当前知识点的深浅难度"}
        className="inline-flex items-center gap-0.5 rounded-pill border border-line bg-studio-well p-0.5"
      >
        {STUDY_DEPTH_OPTIONS.map(opt => {
          const active = opt.id === depth;
          return (
            <button
              key={opt.id}
              type="button"
              data-testid={`study-depth-${opt.id}`}
              aria-pressed={active}
              title={opt.hint}
              onClick={() => onChange(opt.id)}
              className={`min-h-11 rounded-pill px-2.5 text-cap font-medium transition-colors focus-visible:outline-2 focus-visible:outline-focus-ring md:min-h-8 ${
                active
                  ? "bg-studio-panel font-semibold text-studio-pine shadow-studio-pill"
                  : "text-text-2 hover:text-text"
              }`}
            >
              {compact ? (
                <span>{opt.shortLabel}</span>
              ) : (
                <>
                  <span className="sm:hidden">{opt.shortLabel}</span>
                  <span className="hidden sm:inline">{opt.label}</span>
                </>
              )}
            </button>
          );
        })}
      </div>
      {!compact ? (
        <span className="hidden text-micro text-text-2 xl:inline">
          {activeMeta.hint}
        </span>
      ) : null}
    </div>
  );
}
