"use client";

import { CourseCover, type CourseCoverProps } from "@aistudy/ui";
import { ArrowUpRight } from "lucide-react";
import { TransitionLink as Link } from "../v3/motion/view-transition";
import { ui } from "../design/ui";
import type { CourseSummary } from "./course-model";

export type BookCourseCardProps = {
  course: CourseSummary;
  href: string;
  initial: string;
  hue: CourseCoverProps["hue"];
  updatedLabel: string;
  emptyDescriptionLabel: string;
  archivedLabel: string;
  progressLabel?: string | null;
  sprintHref?: string | null;
  sprintLabel?: string;
  layout?: "grid" | "list";
};

/** Hardcover course card reusing .book-card / .book-cover / .book-leaf / .book-shadow-* motion primitives. */
export function BookCourseCard({
  course,
  href,
  initial,
  hue,
  updatedLabel,
  emptyDescriptionLabel,
  archivedLabel,
  progressLabel,
  sprintHref,
  sprintLabel,
  layout = "grid",
}: BookCourseCardProps) {
  const description = course.description || emptyDescriptionLabel;
  if (layout === "list") {
    return (
      <li data-book-course-card={course.id} data-card-layout="list" className="flex flex-wrap items-center gap-2 bg-surface sm:flex-nowrap">
        <Link
          href={href}
          vtSource="object-title"
          direction="forward"
          className="group flex min-w-0 flex-1 items-center gap-3.5 px-4 py-4 transition-colors duration-150 ease-out-strong can-hover:hover:bg-surface-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent motion-reduce:transition-none"
        >
          <span className="shrink-0">
            <CourseCover initial={initial} hue={hue} />
          </span>
          <span className="min-w-0 flex-1">
            <strong data-vt-title className="block truncate font-serif text-base font-semibold text-text">{course.title}</strong>
            {course.archivedAt || progressLabel ? (
              <span className="mt-1 flex flex-wrap items-center gap-1.5">
                {course.archivedAt ? <span className="text-xs text-text-3">{archivedLabel}</span> : null}
                {progressLabel ? (
                  <span data-course-progress="true" className="inline-flex items-center rounded-pill bg-surface-2 px-2 py-0.5 text-xs tabular-nums text-text-2">
                    {progressLabel}
                  </span>
                ) : null}
              </span>
            ) : null}
            <span className="mt-1 block line-clamp-2 text-xs leading-5 text-text-3">{description}</span>
          </span>
          <span className="hidden shrink-0 text-xs tabular-nums text-text-3 sm:block">{updatedLabel}</span>
          <ArrowUpRight
            size={14}
            aria-hidden="true"
            className="shrink-0 text-text-3 transition-transform duration-150 ease-out-strong can-hover:group-hover:translate-x-0.5 can-hover:group-hover:-translate-y-0.5 can-hover:group-hover:text-text motion-reduce:transition-none"
          />
        </Link>
        {sprintHref && sprintLabel ? (
          <div className="shrink-0 pb-3 pl-4 pr-3 sm:py-2 sm:pl-0">
            <Link href={sprintHref} className={ui.secondary}>{sprintLabel}</Link>
          </div>
        ) : null}
      </li>
    );
  }

  return (
    <li data-book-course-card={course.id} data-card-layout="grid" className="book-card flex flex-col">
      <span aria-hidden="true" className="book-shadow-rest" />
      <span aria-hidden="true" className="book-shadow-open" />
      <div className="book-stage flex flex-1 flex-col">
        <span aria-hidden="true" className="book-backboard" />
        <span aria-hidden="true" className="book-leaf" data-leaf="3" />
        <span aria-hidden="true" className="book-leaf" data-leaf="2" />
        <span aria-hidden="true" className="book-leaf" data-leaf="1" />
        <article className="book-cover flex flex-1 flex-col justify-between overflow-hidden reduced-transparency:bg-surface reduced-transparency:backdrop-none">
          <Link
            href={href}
            vtSource="object-title"
            direction="forward"
            className="group flex min-h-36 min-w-0 flex-1 flex-col items-start gap-3.5 py-4 pl-5 pr-4 transition-colors duration-150 ease-out-strong can-hover:hover:bg-surface-2/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent motion-reduce:transition-none"
          >
            <div className="flex w-full items-center justify-between gap-2">
              <CourseCover initial={initial} hue={hue} />
              <span className="flex items-center gap-1.5 text-xs tabular-nums text-text-3">
                <span>{updatedLabel}</span>
                <ArrowUpRight
                  size={14}
                  aria-hidden="true"
                  className="transition-transform duration-150 ease-out-strong can-hover:group-hover:translate-x-0.5 can-hover:group-hover:-translate-y-0.5 can-hover:group-hover:text-text motion-reduce:transition-none"
                />
              </span>
            </div>
            <span className="min-w-0 flex-1">
              <strong data-vt-title className="block truncate font-serif text-base font-semibold text-text">{course.title}</strong>
              {course.archivedAt || progressLabel ? (
                <span className="mt-1 flex flex-wrap items-center gap-1.5">
                  {course.archivedAt ? (
                    <span className="inline-flex items-center rounded-pill bg-surface-2 px-2 py-0.5 text-xs text-text-3">
                      {archivedLabel}
                    </span>
                  ) : null}
                  {progressLabel ? (
                    <span data-course-progress="true" className="inline-flex items-center rounded-pill bg-surface-2 px-2 py-0.5 text-xs tabular-nums text-text-2">
                      {progressLabel}
                    </span>
                  ) : null}
                </span>
              ) : null}
              <span className="mt-1.5 block line-clamp-2 text-xs leading-5 text-text-3">{description}</span>
            </span>
          </Link>
          {sprintHref && sprintLabel ? (
            <div className="flex items-center justify-end border-t border-line bg-surface-2/35 px-3.5 py-2">
              <Link href={sprintHref} className={ui.secondary}>{sprintLabel}</Link>
            </div>
          ) : null}
        </article>
      </div>
    </li>
  );
}
