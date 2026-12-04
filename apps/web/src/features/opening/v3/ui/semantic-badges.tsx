"use client";

import {
  AlertTriangle,
  Check,
  CircleDashed,
  CircleDot,
  Sparkles,
  SquareCheck,
  TriangleAlert,
} from "lucide-react";

/**
 * Layer 1 strictly locked 4 mastery states (v4.6 FRONTEND_UX_STANDARD_V46.md §4.2).
 * Colorblind-safe: each state pairs a unique geometric Lucide icon, fixed Chinese word,
 * WCAG AA/AAA light+dark classes, and explicit aria-label.
 */
export type MasteryStatus = "solid" | "usable" | "weak" | "untested";

export type MasteryVisualSpec = {
  label: string;
  ariaLabel: string;
  className: string;
};

export const MASTERY_SPECS: Record<MasteryStatus, MasteryVisualSpec> = {
  solid: {
    label: "稳固",
    ariaLabel: "掌握状态：稳固，已通过跨周期独立验证",
    className: "border-accent/35 bg-accent-soft text-accent",
  },
  usable: {
    label: "可用",
    ariaLabel: "掌握状态：可用，建议安排延迟独立复测",
    className: "border-obj-1/35 bg-obj-1/10 text-obj-1",
  },
  weak: {
    label: "薄弱",
    ariaLabel: "掌握状态：薄弱，存在待闭环缺口",
    className: "border-warn/35 bg-warn-soft text-warn",
  },
  untested: {
    label: "未测",
    ariaLabel: "掌握状态：未测，尚无独立验证记录",
    className: "border-line-strong bg-surface-2 text-text-2",
  },
};

function MasteryIcon({ status }: { status: MasteryStatus }) {
  switch (status) {
    case "solid":
      return <SquareCheck size={13} aria-hidden="true" className="shrink-0" />;
    case "usable":
      return <CircleDot size={13} aria-hidden="true" className="shrink-0" />;
    case "weak":
      return <TriangleAlert size={13} aria-hidden="true" className="shrink-0" />;
    case "untested":
      return <CircleDashed size={13} aria-hidden="true" className="shrink-0" />;
  }
}

export function MasteryBadge({
  status,
  onClick,
  className = "",
}: {
  status: MasteryStatus;
  onClick?: () => void;
  className?: string;
}) {
  const spec = MASTERY_SPECS[status];
  const base = `inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-xs font-medium transition-colors duration-(--duration-micro) motion-reduce:transition-none ${spec.className} ${className}`;
  if (onClick) {
    return (
      <button
        type="button"
        onClick={onClick}
        aria-label={spec.ariaLabel}
        className={`${base} cursor-pointer hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring`}
      >
        <MasteryIcon status={status} />
        <span>{spec.label}</span>
      </button>
    );
  }
  return (
    <span aria-label={spec.ariaLabel} className={base}>
      <MasteryIcon status={status} />
      <span>{spec.label}</span>
    </span>
  );
}

/**
 * 3-state Evidence Honesty Badge (v4.6 §5.1 / §7.1):
 * Visually separates deterministic verification from AI commentary and unverified/timed-out states.
 */
export type EvidenceState = "verified" | "ai_unverified" | "unverified";

const EVIDENCE_SPECS: Record<
  EvidenceState,
  { label: string; className: string }
> = {
  verified: {
    label: "已验算",
    className: "border-solid border-accent/40 bg-accent-soft text-accent",
  },
  ai_unverified: {
    label: "AI 辅助评语·未验算",
    className: "border-dashed border-ai-2/45 bg-ai-2/10 text-text",
  },
  unverified: {
    label: "待确认",
    className: "border-solid border-warn/40 bg-warn-soft text-warn",
  },
};

export function EvidenceBadge({
  state,
  detail,
  className = "",
}: {
  state: EvidenceState;
  detail?: string;
  className?: string;
}) {
  const spec = EVIDENCE_SPECS[state];
  const Icon =
    state === "verified" ? Check : state === "ai_unverified" ? Sparkles : AlertTriangle;
  return (
    <span
      data-evidence-state={state}
      className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-xs font-medium ${spec.className} ${className}`}
    >
      <Icon size={12} aria-hidden="true" className="shrink-0" />
      <span>{detail ?? spec.label}</span>
    </span>
  );
}

/**
 * GB 45438-2025 Visual Tri-Separation Tag (low visual noise, front-hall compliant).
 */
export type ProvenanceKind = "ai_generated" | "ai_curated" | "user_original";

export function AiProvenanceTag({
  kind = "ai_generated",
  className = "",
}: {
  kind?: ProvenanceKind;
  className?: string;
}) {
  if (kind === "user_original") {
    return (
      <span className={`select-none text-[11px] font-medium text-text-2 ${className}`}>
        个人原创
      </span>
    );
  }
  if (kind === "ai_curated") {
    return (
      <span
        data-ai-provenance="curated"
        className={`inline-flex select-none items-center rounded border border-dashed border-line-strong px-1.5 py-0.5 text-[11px] text-text-3 ${className}`}
      >
        AI 生成·整理
      </span>
    );
  }
  return (
    <span
      data-ai-provenance="generated"
      className={`select-none text-[11px] text-text-3 ${className}`}
    >
      AI 生成
    </span>
  );
}

/**
 * Dual-mode explicit study banner (Learning Help Mode vs Independent Verification/Withdrawal Mode).
 * Non-punitive, low-anxiety visual boundary (2px slate hairline in independent mode, zero red proctor alert).
 */
export type StudyMode = "help" | "independent";

export function StudyModeBanner({
  mode,
  withdrawalTriggered = false,
  onRequestHelp,
  onExitIndependent,
  className = "",
}: {
  mode: StudyMode;
  withdrawalTriggered?: boolean;
  onRequestHelp?: () => void;
  onExitIndependent?: () => void;
  className?: string;
}) {
  const isIndependent = mode === "independent";
  return (
    <div
      data-study-mode={mode}
      className={`flex flex-wrap items-center justify-between gap-2 border-t-2 px-4 py-2 text-xs transition-colors duration-(--duration-micro) motion-reduce:transition-none ${
        isIndependent
          ? "border-t-ink bg-surface text-text"
          : "border-t-transparent bg-bg text-text-2"
      } ${className}`}
    >
      <div className="flex min-w-0 items-center gap-2">
        <span
          className={`inline-flex shrink-0 items-center rounded-pill border px-2.5 py-0.5 text-xs font-medium ${
            isIndependent
              ? "border-ink bg-ink text-on-ink"
              : "border-line bg-surface text-text-2"
          }`}
        >
          {isIndependent ? "独立验证中 · 辅助提示已收起" : "练习中 · 可要提示"}
        </span>
        <span className="truncate text-text-3">
          {isIndependent
            ? withdrawalTriggered
              ? "近期独立表现稳定，本题默认独立作答，通过后计入掌握记录。"
              : "独立提交结果将如实记入你的掌握记录。"
            : "当前为学习辅助态，随时可展开提示，不计入独立掌握度。"}
        </span>
      </div>
      {isIndependent && (onRequestHelp || onExitIndependent) ? (
        <div className="flex shrink-0 items-center gap-2">
          {onRequestHelp ? (
            <button
              type="button"
              onClick={onRequestHelp}
              className="rounded-pill px-2.5 py-1 text-xs font-medium text-text-2 transition-colors hover:bg-surface-2 hover:text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
            >
              卡住了，要提示
            </button>
          ) : null}
          {onExitIndependent ? (
            <button
              type="button"
              onClick={onExitIndependent}
              className="rounded-pill px-2.5 py-1 text-xs text-text-3 transition-colors hover:bg-surface-2 hover:text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
            >
              再练一会
            </button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
