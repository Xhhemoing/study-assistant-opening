"use client";

import type { ReactNode } from "react";
import { CircleHelp, RotateCcw } from "lucide-react";
import { SuccessCheck, useReplay } from "../v3/motion/feedback";

/**
 * 本题反馈：答对时用描边勾号（`animate` 只由「刚提交并确认」的路径打开，
 * 恢复的历史结果默认静默，不重放动画）；`replayKey` 变化时答错轻抖一次，把视线拉回下一步。
 */
export function FeedbackPanel({ verdict, title, evidence, animate = false, replayKey = 0, children }: { verdict: "correct" | "incorrect" | "unverified"; title: string; evidence: string; animate?: boolean; replayKey?: number; children?: ReactNode }) {
  const shaking = useReplay(replayKey);
  const Icon = verdict === "incorrect" ? RotateCcw : CircleHelp;
  return <section aria-label="本题反馈" data-feedback-verdict={verdict} className={`space-y-3 rounded-card border border-line bg-surface-2 p-4 ${verdict === "incorrect" && shaking ? "motion-safe:animate-shake" : ""}`}>
    <div role="status" className="space-y-1">
      <h4 className="flex items-start gap-2 text-base font-semibold leading-7 text-text">{verdict === "correct" ? <span className="mt-1 inline-flex"><SuccessCheck play={animate} size={20} label="" /></span> : <Icon className="mt-1 shrink-0 text-text-2" size={20} aria-hidden="true" />}{title}</h4>
      <p className="text-sm leading-6 text-text-2">{evidence}</p>
    </div>
    {children}
  </section>;
}
