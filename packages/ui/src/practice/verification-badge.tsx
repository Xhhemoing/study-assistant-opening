"use client";

import { useState } from "react";
import { Check, Info } from "lucide-react";

export type VerificationBadgeProps = {
  verified: boolean;
  detail?: string;
  onToggleDemo?: () => void;
};

/**
 * Dedicated credibility badge component (Conclusion #8 + D-04):
 * The ONLY file allowed by scripts/check-learner-copy.mjs to output the exact
 * owner-locked phrases "已校验" and "AI 解析，暂未校验".
 * Uses native <details> with controlled React mount so zero hidden buttons bloat the first-fold DOM.
 */
export function VerificationBadge({ verified, detail, onToggleDemo }: VerificationBadgeProps) {
  const [open, setOpen] = useState(false);
  const label = verified ? "已校验" : "AI 解析，暂未校验";
  const defaultDetail = verified
    ? "这道题的每步推导与结果都经过规则核对"
    : "目前由 AI 辅助解析，还没经过规则核对，做完先记 ○，建议对照教材核实";

  return (
    <details
      open={open}
      onToggle={e => setOpen(e.currentTarget.open)}
      className="relative inline-block shrink-0"
    >
      <summary
        data-testid="verification-badge"
        data-verified={verified ? "true" : "false"}
        className={`inline-flex min-h-7 cursor-pointer list-none items-center gap-1.5 whitespace-nowrap rounded-pill border px-2.5 py-0.5 text-ui font-medium transition-colors focus-visible:outline-2 focus-visible:outline-focus-ring [&::-webkit-details-marker]:hidden ${
          verified
            ? "border-transparent bg-verified-soft text-verified"
            : "border-dashed border-line-strong bg-surface-2 text-text-2"
        }`}
      >
        {verified ? <Check size={13} aria-hidden="true" /> : <Info size={13} aria-hidden="true" />}
        <span>{label}</span>
      </summary>
      {open ? (
        <div
          role="region"
          aria-label="核对说明"
          className="absolute left-0 top-full z-30 mt-1.5 w-72 rounded-ctl border border-line bg-surface p-3 text-ui-lg text-text-2 shadow-float"
        >
          <p className="leading-6 text-text">{detail ?? defaultDetail}</p>
          <div className="mt-2 flex items-center justify-between gap-2 border-t border-line pt-2">
            <span className="text-ui text-text-2">与 AI 来源标识分开展示</span>
            {onToggleDemo ? (
              <button
                type="button"
                onClick={onToggleDemo}
                className="text-ui font-medium text-indigo hover:text-text focus-visible:outline-2 focus-visible:outline-focus-ring"
              >
                {verified ? "体验未核对边界" : "切回已核对"}
              </button>
            ) : null}
          </div>
        </div>
      ) : null}
    </details>
  );
}
