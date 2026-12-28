"use client";

import { type CourseCoverProps } from "@aistudy/ui";
import { Layers, LayoutGrid, List, Plus, Search } from "lucide-react";
import { TransitionLink as Link } from "../v3/motion/view-transition";
import { useMemo, useState } from "react";
import { BookCourseCard } from "./book-course-card";
import { coursePath, type CourseSummary } from "./course-model";
import { filterCourses } from "./course-state-model";
import { EmptyState, LoadError, LoadingRows, PageHeader } from "../design/ui";
import { displayDate, hasStringFields, useJsonList } from "../design/use-json-list";
import { useOpeningLocale } from "../opening-copy";

const isCourse = (value: unknown): value is CourseSummary => hasStringFields(value, ["id", "title", "slug", "description", "createdAt", "updatedAt"]);
function courseHue(id: string): CourseCoverProps["hue"] {
  const hues = ["blue", "amber", "green"] as const;
  const hash = Array.from(id).reduce((value, character) => value + character.codePointAt(0)!, 0);
  return hues[hash % hues.length];
}
export function CourseListLoadError({ message, onRetry }: { message: string; onRetry: () => void }) { return <LoadError message={message} onRetry={onRetry} />; }

export function CourseList() {
  const { locale, copy } = useOpeningLocale();
  const t = copy.courseList;
  const { rows, loading, error, reload } = useJsonList<CourseSummary>("/api/courses?includeArchived=true", "courses", isCourse);
  const [query, setQuery] = useState("");
  const [grid, setGrid] = useState(true);
  const [state, setState] = useState<"active" | "archived">("active");
  const courses = useMemo(() => filterCourses(rows, query, state), [rows, query, state]);
  const createHref = "/opening/courses/new";
  const pinePrimary = "inline-flex min-h-10 items-center gap-1.5 rounded-[10px] bg-studio-pine px-4 text-sm font-medium text-studio-on-pine transition-opacity hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-studio-pine";
  const cleanSecondary = "inline-flex min-h-10 items-center gap-1.5 rounded-[10px] border border-line bg-surface px-3.5 text-sm font-medium text-text transition-colors hover:border-studio-pine/45 hover:bg-studio-pine-soft/40 hover:text-studio-pine focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-studio-pine";
  return <section className="flex min-h-full flex-col bg-bg text-text">
    <PageHeader
      title={t.title}
      action={
        <div className="flex items-center gap-2">
          <Link className={cleanSecondary} href="/opening/courses/cartridges">
            <Layers size={14} aria-hidden="true" />
            {copy.terms.practiceSets}
          </Link>
          <Link className={pinePrimary} href={createHref}>
            <Plus size={14} aria-hidden="true" />
            {t.newCourse}
          </Link>
        </div>
      }
    />
    <div className="flex-1">
      <div className="mx-auto w-full max-w-[1040px] px-4 pb-12 pt-2 sm:px-6">
        <div className="mb-6 flex flex-wrap items-center gap-2.5 border-b border-line pb-4">
          <div role="group" aria-label={t.stateGroupLabel} className="inline-flex items-center gap-0.5 rounded-[12px] border border-line bg-surface p-1">
            {([{ value: "active", label: t.active }, { value: "archived", label: t.archived }] as const).map((item) => (
              <button className="min-h-8 whitespace-nowrap rounded-[9px] px-3 text-xs font-medium text-text-2 transition-colors hover:text-studio-pine aria-pressed:bg-studio-pine aria-pressed:font-semibold aria-pressed:text-studio-on-pine" type="button" key={item.value} aria-pressed={state === item.value} onClick={() => setState(item.value)}>{item.label}</button>
            ))}
          </div>
          <label className="relative min-w-48 flex-1 sm:max-w-xs">
            <Search size={14} aria-hidden="true" className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-text-3" />
            <input aria-label={t.searchLabel} placeholder={t.searchPlaceholder} className="h-10 w-full rounded-[12px] border border-line bg-surface pl-9 pr-3 text-sm text-text placeholder:text-text-3 focus:border-studio-pine focus:outline-none focus:ring-2 focus:ring-studio-pine-soft" value={query} onChange={(event) => setQuery(event.target.value)} />
          </label>
          <div role="group" aria-label={t.viewGroupLabel} className="ml-auto inline-flex items-center gap-0.5 rounded-[12px] border border-line bg-surface p-1">
            <button type="button" aria-label={t.listViewLabel} aria-pressed={!grid} onClick={() => setGrid(false)} className="inline-flex size-8 items-center justify-center rounded-[9px] text-text-2 transition-colors hover:text-studio-pine aria-pressed:bg-studio-pine-soft aria-pressed:text-studio-pine"><List size={15} aria-hidden="true" /></button>
            <button type="button" aria-label={t.gridViewLabel} aria-pressed={grid} onClick={() => setGrid(true)} className="inline-flex size-8 items-center justify-center rounded-[9px] text-text-2 transition-colors hover:text-studio-pine aria-pressed:bg-studio-pine-soft aria-pressed:text-studio-pine"><LayoutGrid size={15} aria-hidden="true" /></button>
          </div>
        </div>
        {loading ? <LoadingRows label={t.loading} /> : error ? <CourseListLoadError message={error} onRetry={reload} /> : !rows.length ? <EmptyState
          title={t.emptyTitle}
          description={t.emptyDescription}
          action={
            <div className="flex flex-col items-center gap-3">
              <Link className={pinePrimary} href={createHref}>{t.createFirstCourse}</Link>
              <div className="flex flex-wrap items-center justify-center gap-2">
                <Link className={cleanSecondary} href="/opening/courses/cartridges/stack-408">
                  {locale === "en" ? "408 Interactive Lab" : "408 交互工作台"}
                </Link>
                <Link className={cleanSecondary} href="/opening/practice">
                  {locale === "en" ? "Practice with my questions" : "用自己的题练习"}
                </Link>
                <Link className={cleanSecondary} href={locale === "en" ? "/opening/practice?view=warmup&lang=en" : "/opening/practice?view=warmup"}>
                  {locale === "en" ? "Three-question warmup" : "三题热身"}
                </Link>
              </div>
            </div>
          }
        /> : !courses.length ? <EmptyState title={query.trim() ? t.noMatchTitle : state === "archived" ? t.noArchivedTitle : t.noActiveTitle} description={query.trim() ? t.noMatchDescription : state === "archived" ? t.noArchivedDescription : t.noActiveDescription} action={query.trim() ? <button className={cleanSecondary} type="button" onClick={() => setQuery("")}>{t.clearSearch}</button> : undefined} /> : <ul aria-label={t.listAriaLabel} className={grid ? "grid gap-6 sm:grid-cols-2 lg:grid-cols-3" : "divide-y divide-line border-t border-line"}>{courses.map(course => (
          <BookCourseCard
            key={course.id}
            course={course}
            href={coursePath(course.id)}
            initial={Array.from(course.title.trim())[0]?.toLocaleUpperCase() ?? t.fallbackInitial}
            hue={courseHue(course.id)}
            updatedLabel={displayDate(course.updatedAt)}
            emptyDescriptionLabel={t.noDescription}
            archivedLabel={t.archivedRestorable}
            sprintHref={!course.archivedAt ? `/opening/sprint?courseId=${encodeURIComponent(course.id)}` : null}
            sprintLabel={t.examSprint}
            layout={grid ? "grid" : "list"}
          />
        ))}</ul>}
      </div>
    </div>
  </section>;
}
