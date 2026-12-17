"use client";

import { Camera, Cpu, FlaskConical, Plus } from "lucide-react";
import { ui } from "../design/ui";
import { useOpeningLocale } from "../opening-copy";
import { TransitionLink as Link } from "../v3/motion/view-transition";

/**
 * Bridges the general-purpose Today workspace (`TodayDashboard`) with the deterministic
 * STEM Closed-Book Verification Lab (`/opening/practice`) and quick custom course creation,
 * keeping photo draft grading 1 click away without hijacking the user's own courses.
 */
export function TodayPracticeEntry() {
  const { locale } = useOpeningLocale();
  const isEn = locale === "en";

  return (
    <section
      aria-label={isEn ? "Closed-book verification lab & quick actions" : "专项闭卷演武台与快捷建课"}
      data-testid="today-practice-entry"
      className="rounded-card border border-line bg-surface p-4 shadow-card sm:p-5 group-data-[focus=true]/workspace:hidden"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex items-center gap-2">
            <FlaskConical size={16} aria-hidden="true" className="shrink-0 text-accent" />
            <h2 className="text-sm font-semibold text-text">
              {isEn ? "Closed-Book Verification Lab (Calculus & CS 408)" : "专项闭卷排错演武台（高数 / 计算机 408）"}
            </h2>
          </div>
          <p className="text-xs leading-5 text-text-2">
            {isEn
              ? "Upload handwritten drafts for blind step-by-step verification or run deterministic symbolic & memory sandbox drills without affecting your custom courses."
              : "独立于自建课程的确定性验算沙盒：支持手写草稿无答案盲批、微积分符号推导排错与 408 内存页表实跑。"}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Link href="/opening/practice" className={ui.secondary}>
            <Camera size={14} aria-hidden="true" />
            {isEn ? "Draft Check & Math Lab" : "拍草稿精批 / 高数演武"}
          </Link>
          <Link href="/opening/practice?discipline=cs408" className={ui.secondary}>
            <Cpu size={14} aria-hidden="true" />
            {isEn ? "CS 408 Lab" : "408 专项精练"}
          </Link>
          <Link href="/opening/courses/new" className={ui.quiet}>
            <Plus size={14} aria-hidden="true" />
            {isEn ? "New custom course" : "新建任意课程"}
          </Link>
        </div>
      </div>
    </section>
  );
}
