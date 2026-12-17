"use client";

import { createContext, useContext } from "react";
import { LearningProse } from "../../assistant/learning-prose";
import { TransitionLink } from "../../v3/motion/view-transition";
import type { WorkbenchEntryMode } from "../workbench-contract";

export const TutorEntryMode = createContext<WorkbenchEntryMode | null>(null);

export type TutorReply = {
  reply: string;
  source?: string;
  rateLimited?: boolean;
  blockedReason?: string | null;
};

const quotaReasons = new Set(["rate_limited", "monthly_cap", "monthly_firewall", "daily_budget"]);

export function Math1TutorReply({ data }: { data: TutorReply }) {
  const entryMode = useContext(TutorEntryMode);
  const isTry = entryMode === "try" || (!entryMode && typeof window !== "undefined" && window.location.pathname === "/try");
  const atQuota = data.rateLimited || data.source === "rate_limited_deterministic"
    || quotaReasons.has(data.source ?? "") || quotaReasons.has(data.blockedReason ?? "");

  return (
    <>
      <LearningProse text={data.reply} />
      {atQuota && (
        <p role="status" className="mt-2 border-t border-line-hair pt-2 text-xs leading-relaxed text-text-2">
          免费深度排错额度已满 · 可前往
          <TransitionLink className="font-medium text-studio-pine underline underline-offset-2"
            href={isTry ? "/register" : "/opening/settings/ai#sprint-pass"}>
            激活期末冲刺卡密
          </TransitionLink>
          （买断零自动续费 · 3 天内判题有数学错误凭截图全退）
        </p>
      )}
    </>
  );
}
