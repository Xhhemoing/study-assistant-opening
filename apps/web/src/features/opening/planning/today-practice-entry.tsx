"use client";

import { ArrowUpRight } from "lucide-react";
import { useOpeningLocale } from "../opening-copy";
import { TransitionLink } from "../v3/motion/view-transition";

export function TodayPracticeEntry() {
  const en = useOpeningLocale().locale === "en";
  const actions = [
    ["math", "/opening/practice", en ? "Practice with my questions" : "用自己的题练习"],
    ["calculus", "/opening/practice?discipline=math", en ? "Calculus" : "高数专项"],
    ["cs408", "/opening/practice?discipline=cs408", en ? "CS 408" : "计算机 408"],
    ["course", "/opening/courses/new", en ? "Create a course" : "导入讲义建课"],
  ] as const;
  return (
    <section aria-label={en ? "Practice and courses" : "练习与课程"} data-testid="today-practice-entry"
      className="grid grid-cols-2 gap-x-4 border-t border-line group-data-[focus=true]/workspace:hidden md:grid-cols-4">
      {actions.map(([id, href, label]) => (
        <TransitionLink key={id} href={href} data-testid={`today-hero-card-${id}`}
          aria-labelledby={`today-card-title-${id}`}
          className="flex min-h-12 items-center justify-between gap-1 border-b border-line text-sm text-text-2 hover:text-studio-pine focus-visible:outline-focus-ring">
          <span id={`today-card-title-${id}`}>{label}</span>
          <ArrowUpRight size={15} aria-hidden="true" className="shrink-0" />
        </TransitionLink>
      ))}
    </section>
  );
}
