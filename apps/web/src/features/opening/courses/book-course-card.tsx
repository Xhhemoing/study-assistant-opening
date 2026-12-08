import { CourseCover, type CourseCoverProps } from "@aistudy/ui";
import { ArrowUpRight } from "lucide-react";
import type { ReactNode } from "react";
import { TransitionLink as Link } from "../v3/motion/view-transition";

export function courseHue(id: string): CourseCoverProps["hue"] {
  const hues = ["blue", "amber", "green"] as const;
  const hash = Array.from(id).reduce((value, character) => value + character.codePointAt(0)!, 0);
  return hues[hash % hues.length];
}

const spineRibbon: Record<NonNullable<CourseCoverProps["hue"]>, string> = {
  blue: "bg-obj-1/75",
  amber: "bg-obj-2/75",
  green: "bg-obj-3/75",
};

export function BookCourseCard({
  id,
  title,
  href,
  description,
  meta,
  badge,
  archived = false,
  footer,
  compact = false,
  vtTitle = false,
}: {
  id: string;
  title: string;
  href: string;
  description?: string | null;
  meta?: ReactNode;
  badge?: ReactNode;
  archived?: boolean;
  footer?: ReactNode;
  compact?: boolean;
  vtTitle?: boolean;
}) {
  const hue = courseHue(id) ?? "green";
  const initial = Array.from(title.trim())[0]?.toLocaleUpperCase() ?? "课";
  return (
    <div className="book-card h-full">
      <span aria-hidden="true" className="book-shadow-rest" />
      <span aria-hidden="true" className="book-shadow-open" />
      <div className="book-stage flex flex-col">
        <span aria-hidden="true" className="book-backboard" />
        <span aria-hidden="true" className="book-leaf" data-leaf="3" />
        <span aria-hidden="true" className="book-leaf" data-leaf="2" />
        <span aria-hidden="true" className="book-leaf" data-leaf="1" />
        <div className="book-cover flex flex-1 flex-col justify-between overflow-hidden">
          <span aria-hidden="true" className={`pointer-events-none absolute bottom-3.5 left-[5px] top-3.5 w-[3px] rounded-full ${spineRibbon[hue]}`} />
          <Link
            href={href}
            vtSource={vtTitle ? "object-title" : undefined}
            direction="forward"
            className={`group flex min-w-0 flex-1 flex-col justify-between pl-5 pr-4 transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent ${compact ? "gap-3 py-3.5" : "min-h-38 gap-4 py-4"}`}
          >
            <div className="flex w-full items-start justify-between gap-2.5">
              <CourseCover initial={initial} hue={hue} className={compact ? "size-9 rounded-lg text-lg" : "size-11 rounded-xl text-xl"} />
              <span className="flex items-center gap-1.5 text-xs tabular-nums text-text-3">
                {badge}
                {meta}
                <ArrowUpRight size={14} aria-hidden="true" className="shrink-0 text-text-3 transition-transform duration-150 ease-out-strong group-hover:translate-x-0.5 group-hover:-translate-y-0.5 group-hover:text-text" />
              </span>
            </div>
            <div className="min-w-0">
              <strong data-vt-title={vtTitle || undefined} className={`block font-serif font-semibold tracking-[-0.015em] text-text ${compact ? "line-clamp-2 text-[15px] leading-snug" : "line-clamp-2 text-[17px] leading-snug"}`}>
                {title}
              </strong>
              {archived ? <span className="mt-1 block text-xs text-text-3">已归档 · 可恢复</span> : null}
              {description !== undefined ? (
                <span className="mt-1.5 block line-clamp-2 text-xs leading-5 text-text-2">
                  {description || "尚未添加课程简介"}
                </span>
              ) : null}
            </div>
          </Link>
          {footer ? (
            <div className="flex items-center justify-between gap-2 border-t border-line/80 bg-surface-2/35 pl-5 pr-3.5 py-2">
              {footer}
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}
