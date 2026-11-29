"use client";

import { CourseCover, type CourseCoverProps } from "@aistudy/ui";
import { ArrowUpRight, Layers, LayoutGrid, List, Plus, Search } from "lucide-react";
import { TransitionLink as Link } from "../v3/motion/view-transition";
import { useMemo, useState } from "react";
import { coursePath, type CourseSummary } from "./course-model";
import { filterCourses } from "./course-state-model";
import { EmptyState, LoadError, LoadingRows, PageHeader, ui } from "../design/ui";
import { displayDate, hasStringFields, useJsonList } from "../design/use-json-list";
import { useOpeningLocale } from "../opening-copy";

const isCourse = (value: unknown): value is CourseSummary => hasStringFields(value, ["id", "title", "slug", "description", "createdAt", "updatedAt"]);
function courseHue(id: string): CourseCoverProps["hue"] {
  const hues = ["blue", "amber", "green"] as const;
  const hash = Array.from(id).reduce((value, character) => value + character.codePointAt(0)!, 0);
  return hues[hash % hues.length];
}
export function CourseListLoadError({ message, onRetry }: { message: string; onRetry: () => void }) { return <LoadError message={message} onRetry={onRetry} />; }

export function CourseList({ opening = false }: { opening?: boolean }) {
  const { copy } = useOpeningLocale();
  const t = copy.courseList;
  const { rows, loading, error, reload } = useJsonList<CourseSummary>("/api/courses?includeArchived=true", "courses", isCourse);
  const [query, setQuery] = useState("");
  const [grid, setGrid] = useState(false);
  const [state, setState] = useState<"active" | "archived">("active");
  const courses = useMemo(() => filterCourses(rows, query, state), [rows, query, state]);
  const createHref = opening ? "/opening/courses/new" : "/learn/courses/new";
  return <section className="flex min-h-full flex-col bg-bg text-text">
    <PageHeader
      title={t.title}
      action={
        <div className="flex items-center gap-2">
          {opening ? (
            <Link className={ui.secondary} href="/opening/courses/cartridges">
              <Layers size={14} aria-hidden="true" />
              {copy.terms.practiceSets}
            </Link>
          ) : null}
          <Link className={ui.primary} href={createHref}>
            <Plus size={14} aria-hidden="true" />
            {t.newCourse}
          </Link>
        </div>
      }
    />
    <div className="flex-1">
      <div className="mx-auto w-full max-w-[1040px] px-4 py-5 sm:px-6">
        <div className="mb-5 flex flex-wrap items-center gap-2.5">
          <div role="group" aria-label={t.stateGroupLabel} className={ui.segment}>
            {([{ value: "active", label: t.active }, { value: "archived", label: t.archived }] as const).map((item) => (
              <button className={ui.segmentItem} type="button" key={item.value} aria-pressed={state === item.value} onClick={() => setState(item.value)}>{item.label}</button>
            ))}
          </div>
          <label className="relative min-w-48 flex-1 sm:max-w-xs">
            <Search size={14} aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-text-3" />
            <input aria-label={t.searchLabel} placeholder={t.searchPlaceholder} className={`${ui.input} pl-9`} value={query} onChange={(event) => setQuery(event.target.value)} />
          </label>
          <div role="group" aria-label={t.viewGroupLabel} className={`${ui.segment} ml-auto`}>
            <button type="button" aria-label={t.listViewLabel} aria-pressed={!grid} onClick={() => setGrid(false)} className={`${ui.segmentItem} px-2.5`}><List size={15} aria-hidden="true" /></button>
            <button type="button" aria-label={t.gridViewLabel} aria-pressed={grid} onClick={() => setGrid(true)} className={`${ui.segmentItem} px-2.5`}><LayoutGrid size={15} aria-hidden="true" /></button>
          </div>
        </div>
        {loading ? <LoadingRows label={t.loading} /> : error ? <CourseListLoadError message={error} onRetry={reload} /> : !rows.length ? <EmptyState title={t.emptyTitle} description={t.emptyDescription} action={<Link className={ui.primary} href={createHref}>{t.createFirstCourse}</Link>} /> : !courses.length ? <EmptyState title={query.trim() ? t.noMatchTitle : state === "archived" ? t.noArchivedTitle : t.noActiveTitle} description={query.trim() ? t.noMatchDescription : state === "archived" ? t.noArchivedDescription : t.noActiveDescription} action={query.trim() ? <button className={ui.secondary} type="button" onClick={() => setQuery("")}>{t.clearSearch}</button> : undefined} /> : <ul aria-label={t.listAriaLabel} className={grid ? "grid gap-4 sm:grid-cols-2 lg:grid-cols-3" : "divide-y divide-line overflow-hidden rounded-card border border-line bg-surface shadow-card"}>{courses.map(course => {
          const hasSprint = opening && !course.archivedAt;
          return <li key={course.id} className={grid ? "flex flex-col justify-between overflow-hidden rounded-card border border-line bg-surface shadow-card transition-[border-color,box-shadow] duration-150 ease-out-strong hover:border-line-strong" : "flex flex-wrap items-center gap-2 bg-surface sm:flex-nowrap"}>
            <Link href={opening ? `/opening/courses/${encodeURIComponent(course.id)}` : coursePath(course.id)} vtSource="object-title" direction="forward" className={`group flex min-w-0 flex-1 gap-3.5 px-4 py-4 transition-colors duration-150 ease-out-strong hover:bg-surface-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent motion-reduce:transition-none ${grid ? "min-h-36 flex-col items-start" : "items-center"}`}>
              <div className={grid ? "flex w-full items-center justify-between gap-2" : "shrink-0"}>
                <CourseCover initial={Array.from(course.title.trim())[0]?.toLocaleUpperCase() ?? t.fallbackInitial} hue={courseHue(course.id)} />
                {grid ? <span className="flex items-center gap-1.5 text-xs tabular-nums text-text-3"><span>{displayDate(course.updatedAt)}</span><ArrowUpRight size={14} aria-hidden="true" className="transition-transform duration-150 ease-out-strong group-hover:translate-x-0.5 group-hover:-translate-y-0.5 group-hover:text-text" /></span> : null}
              </div>
              <span className="min-w-0 flex-1">
                <strong data-vt-title className="block truncate font-serif text-base font-semibold text-text">{course.title}</strong>
                {course.archivedAt ? <span className="mt-1 block text-xs text-text-3">{t.archivedRestorable}</span> : null}
                <span className="mt-1 block line-clamp-2 text-xs leading-5 text-text-3">{course.description || t.noDescription}</span>
              </span>
              {!grid ? <>
                <span className="hidden shrink-0 text-xs tabular-nums text-text-3 sm:block">{displayDate(course.updatedAt)}</span>
                <ArrowUpRight size={14} aria-hidden="true" className="shrink-0 text-text-3 transition-transform duration-150 ease-out-strong group-hover:translate-x-0.5 group-hover:-translate-y-0.5 group-hover:text-text" />
              </> : null}
            </Link>
            {hasSprint ? <div className={grid ? "flex items-center justify-end border-t border-line bg-surface-2/35 px-3.5 py-2" : "shrink-0 pb-3 pl-4 pr-3 sm:py-2 sm:pl-0"}><Link href={`/opening/sprint?courseId=${encodeURIComponent(course.id)}`} className={ui.secondary}>{t.examSprint}</Link></div> : null}
          </li>;
        })}</ul>}
      </div>
    </div>
  </section>;
}
