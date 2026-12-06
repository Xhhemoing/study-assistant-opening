"use client";

import { type CourseCoverProps } from "@aistudy/ui";
import { Layers, LayoutGrid, List, Plus, Search } from "lucide-react";
import { TransitionLink as Link } from "../v3/motion/view-transition";
import { useMemo, useState } from "react";
import { BookCourseCard } from "./book-course-card";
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
  const { locale, copy } = useOpeningLocale();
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
        {loading ? <LoadingRows label={t.loading} /> : error ? <CourseListLoadError message={error} onRetry={reload} /> : !rows.length ? <EmptyState
          title={t.emptyTitle}
          description={t.emptyDescription}
          action={
            opening ? (
              <div className="flex flex-col items-center gap-3">
                <Link className={ui.primary} href={createHref}>{t.createFirstCourse}</Link>
                <div className="flex flex-wrap items-center justify-center gap-2">
                  <Link className={ui.secondary} href="/opening/courses/cartridges/stack-408">
                    {locale === "en" ? "408 Interactive Lab" : "408 交互工作台"}
                  </Link>
                  <Link className={ui.secondary} href="/opening/courses/cartridges">
                    {locale === "en" ? "IELTS & Cartridge Studio" : "IELTS 与卡带工坊"}
                  </Link>
                  <Link className={ui.secondary} href={locale === "en" ? "/try?lang=en" : "/try"}>
                    {locale === "en" ? "90s Blind-Spot Check" : "90 秒盲测体验"}
                  </Link>
                </div>
              </div>
            ) : (
              <Link className={ui.primary} href={createHref}>{t.createFirstCourse}</Link>
            )
          }
        /> : !courses.length ? <EmptyState title={query.trim() ? t.noMatchTitle : state === "archived" ? t.noArchivedTitle : t.noActiveTitle} description={query.trim() ? t.noMatchDescription : state === "archived" ? t.noArchivedDescription : t.noActiveDescription} action={query.trim() ? <button className={ui.secondary} type="button" onClick={() => setQuery("")}>{t.clearSearch}</button> : undefined} /> : <ul aria-label={t.listAriaLabel} className={grid ? "grid gap-5 sm:grid-cols-2 lg:grid-cols-3" : "divide-y divide-line overflow-hidden rounded-card border border-line bg-surface shadow-card"}>{courses.map(course => (
          <BookCourseCard
            key={course.id}
            course={course}
            href={opening ? `/opening/courses/${encodeURIComponent(course.id)}` : coursePath(course.id)}
            initial={Array.from(course.title.trim())[0]?.toLocaleUpperCase() ?? t.fallbackInitial}
            hue={courseHue(course.id)}
            updatedLabel={displayDate(course.updatedAt)}
            emptyDescriptionLabel={t.noDescription}
            archivedLabel={t.archivedRestorable}
            sprintHref={opening && !course.archivedAt ? `/opening/sprint?courseId=${encodeURIComponent(course.id)}` : null}
            sprintLabel={t.examSprint}
            layout={grid ? "grid" : "list"}
          />
        ))}</ul>}
      </div>
    </div>
  </section>;
}
