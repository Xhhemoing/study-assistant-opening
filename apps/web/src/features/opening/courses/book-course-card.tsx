"use client";

import { CourseCover, type CourseCoverProps } from "@aistudy/ui";
import { ArrowUpRight } from "lucide-react";
import { TransitionLink as Link } from "../v3/motion/view-transition";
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

function coverToneClass(hue: CourseCoverProps["hue"]): string {
  if (hue === "amber") return "bg-warn text-studio-on-pine";
  if (hue === "blue") return "bg-ink text-on-ink";
  return "bg-studio-pine text-studio-on-pine";
}

function CoverArt({ hue }: { hue: CourseCoverProps["hue"] }) {
  if (hue === "amber") {
    return (
      <svg aria-hidden="true" viewBox="0 0 320 208" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" className="pointer-events-none absolute -bottom-3 -right-3 w-[78%] opacity-35">
        <path d="M12 180h290M68 200V14" />
        <path d="M12 104Q120 260 245 19" strokeWidth="2.4" />
        <path d="M95 196 259 46" strokeWidth="1.9" />
        <circle cx="179" cy="119" r="4" fill="currentColor" />
        <path d="M179 119v61" strokeDasharray="4 4" />
      </svg>
    );
  }
  if (hue === "blue") {
    return (
      <svg aria-hidden="true" viewBox="0 0 320 208" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" className="pointer-events-none absolute -bottom-3 -right-3 w-[78%] opacity-35">
        <path d="M25 170H300L25 30Z" fill="currentColor" fillOpacity=".08" />
        <path d="M90 66l20-41 55 27-20 41Z" fill="currentColor" fillOpacity=".14" strokeWidth="2" />
        <path d="M127 59V171m-5-12 5 12 5-12M127 59l37-52m-11 6 11-6-1 12M127 59l69 34-12 1m12-1-6-10" strokeWidth="2.2" />
      </svg>
    );
  }
  return (
    <svg aria-hidden="true" viewBox="0 0 320 208" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" className="pointer-events-none absolute -bottom-3 -right-3 w-[78%] opacity-35">
      <path fill="currentColor" opacity=".12" d="M71 161l83-114 126 22-86 106Z" />
      <path d="M71 161l83-114m-12 6 12-6-1 14M71 161l209-92-16-2m16 2-8 13" strokeWidth="2.2" />
      <circle cx="71" cy="161" r="4" fill="currentColor" />
      <path d="M154 47l126 22M71 161l123 14 86-106" strokeDasharray="4 6" />
    </svg>
  );
}

/** Hardcover course card modeled directly after xueye-studio.html `.book` / `.cover`. */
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
  const sprintLinkClass = "inline-flex min-h-8 items-center rounded-[9px] border border-line bg-surface px-3 text-xs font-medium text-text-2 transition-colors hover:border-studio-pine/45 hover:bg-studio-pine-soft/45 hover:text-studio-pine";

  if (layout === "list") {
    return (
      <li data-book-course-card={course.id} data-card-layout="list" className="flex flex-wrap items-center gap-2 py-1 sm:flex-nowrap">
        <Link
          href={href}
          vtSource="object-title"
          direction="forward"
          className="group flex min-w-0 flex-1 items-center gap-3.5 rounded-[10px] px-1.5 py-3 transition-colors duration-150 ease-out-strong can-hover:hover:bg-studio-well/65 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-studio-pine motion-reduce:transition-none"
        >
          <span className="shrink-0">
            <CourseCover initial={initial} hue={hue} />
          </span>
          <span className="min-w-0 flex-1">
            <strong data-vt-title className="block truncate font-serif text-base font-semibold text-text group-hover:text-studio-pine">{course.title}</strong>
            {course.archivedAt || progressLabel ? (
              <span className="mt-1 flex flex-wrap items-center gap-1.5">
                {course.archivedAt ? <span className="text-xs text-text-3">{archivedLabel}</span> : null}
                {progressLabel ? (
                  <span data-course-progress="true" className="inline-flex items-center rounded-pill bg-studio-pine-soft px-2 py-0.5 text-xs tabular-nums text-studio-pine">
                    {progressLabel}
                  </span>
                ) : null}
              </span>
            ) : null}
            <span className="mt-1 block line-clamp-2 text-xs leading-5 text-text-2">{description}</span>
          </span>
          <span className="hidden shrink-0 text-xs tabular-nums text-text-3 sm:block">{updatedLabel}</span>
          <ArrowUpRight
            size={15}
            aria-hidden="true"
            className="shrink-0 text-text-3 transition-transform duration-150 ease-out-strong can-hover:group-hover:translate-x-0.5 can-hover:group-hover:-translate-y-0.5 can-hover:group-hover:text-studio-pine motion-reduce:transition-none"
          />
        </Link>
        {sprintHref && sprintLabel ? (
          <div className="shrink-0 pb-2 pl-2 sm:py-0">
            <Link href={sprintHref} className={sprintLinkClass}>{sprintLabel}</Link>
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
        <article className="book-cover flex flex-1 flex-col justify-between overflow-hidden rounded-l-[6px] rounded-r-[14px] bg-surface">
          <Link
            href={href}
            vtSource="object-title"
            direction="forward"
            className="group flex min-w-0 flex-1 flex-col focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-studio-pine"
          >
            <span
              className={`relative block aspect-[1.28/1] w-full overflow-hidden ${coverToneClass(hue)}`}
            >
              <span aria-hidden="true" className="pointer-events-none absolute inset-y-0 left-2 w-1 border-x border-current opacity-20" />
              <strong
                data-vt-title
                className="relative z-10 block max-w-[78%] px-6 pt-5 font-serif text-[21px] font-semibold leading-snug tracking-[0.04em] line-clamp-2"
              >
                {course.title}
              </strong>
              <span aria-hidden="true" className="absolute right-4 top-4 font-serif text-sm italic opacity-75">
                {initial}
              </span>
              <CoverArt hue={hue} />
            </span>
            <span className="flex flex-1 flex-col justify-between gap-2 px-4 py-3.5">
              <span className="block line-clamp-2 text-[14px] font-medium leading-6 text-text group-hover:text-studio-pine">
                {description}
              </span>
              <span className="flex flex-wrap items-center gap-2 text-xs tabular-nums text-text-2">
                <span>{updatedLabel}</span>
                {course.archivedAt ? <span>· {archivedLabel}</span> : null}
                {progressLabel ? (
                  <span data-course-progress="true" className="rounded-[6px] bg-studio-pine-soft px-2 py-0.5 text-xs font-medium text-studio-pine">
                    {progressLabel}
                  </span>
                ) : null}
              </span>
            </span>
          </Link>
          {sprintHref && sprintLabel ? (
            <div className="flex items-center justify-end border-t border-line bg-surface px-4 py-2.5">
              <Link href={sprintHref} className={sprintLinkClass}>{sprintLabel}</Link>
            </div>
          ) : null}
        </article>
      </div>
    </li>
  );
}
