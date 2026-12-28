"use client";

import { ArrowUpRight, BookPlus, Cpu, PenLine, Sigma } from "lucide-react";
import { useOpeningLocale } from "../opening-copy";
import { TransitionLink } from "../v3/motion/view-transition";

export function TodayPracticeEntry() {
  const en = useOpeningLocale().locale === "en";
  const actions = [
    ["math", "/opening/practice", en ? "Practice with my questions" : "用自己的题练习", en ? "Upload or paste a problem" : "上传题目或直接手算", PenLine],
    ["calculus", "/opening/practice?discipline=math", en ? "Calculus" : "高数专项", en ? "Closed-book drill" : "闭卷步骤自测", Sigma],
    ["cs408", "/opening/practice?discipline=cs408", en ? "CS 408" : "计算机 408", en ? "Core CS systems & algorithms" : "计组、操作系统与数据结构", Cpu],
    ["course", "/opening/courses/new", en ? "Create a course" : "导入讲义建课", en ? "Turn PDFs into structured chapters" : "把讲义整理成章节课程", BookPlus],
  ] as const;
  return (
    <section aria-label={en ? "Practice and courses" : "练习与课程"} data-testid="today-practice-entry"
      className="group-data-[focus=true]/workspace:hidden">
      <div className="mb-3 flex items-center justify-between gap-2">
        <h2 className="font-serif text-[20px] font-semibold text-text">{en ? "Quick practice" : "快捷入口"}</h2>
        <TransitionLink href="/opening/library" className="text-[13px] font-medium text-studio-pine hover:underline">
          {en ? "Library" : "资料库"}
        </TransitionLink>
      </div>
      <div className="divide-y divide-line border-t border-line">
        {actions.map(([id, href, label, hint, Icon]) => (
          <TransitionLink key={id} href={href} data-testid={`today-hero-card-${id}`}
            aria-labelledby={`today-card-title-${id}`}
            className="group flex min-h-14 items-center justify-between gap-3 rounded-[10px] px-1 py-2.5 text-sm transition-colors hover:bg-studio-well/65 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-studio-pine">
            <span className="flex min-w-0 items-center gap-3">
              <span className="grid size-10 shrink-0 place-items-center rounded-[11px] bg-studio-well text-studio-pine" aria-hidden="true">
                <Icon size={17} />
              </span>
              <span className="min-w-0">
                <span id={`today-card-title-${id}`} className="block truncate text-[15px] font-medium text-text group-hover:text-studio-pine">{label}</span>
                <span className="block truncate text-xs text-text-2">{hint}</span>
              </span>
            </span>
            <ArrowUpRight size={15} aria-hidden="true" className="shrink-0 text-text-3 transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5 group-hover:text-studio-pine" />
          </TransitionLink>
        ))}
      </div>
    </section>
  );
}
