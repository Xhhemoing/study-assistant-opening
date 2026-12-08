"use client";

import { CourseCover } from "@aistudy/ui";
import { ArrowUpRight, LayoutGrid, List, Plus, Search } from "lucide-react";
import { TransitionLink as Link } from "../v3/motion/view-transition";
import { useMemo, useState } from "react";
import { BookCourseCard, courseHue } from "./book-course-card";
import { coursePath, type CourseSummary } from "./course-model";
import { filterCourses } from "./course-state-model";
import { EmptyState, LoadError, LoadingRows, PageHeader, ui } from "../design/ui";
import { displayDate, hasStringFields, useJsonList } from "../design/use-json-list";

const isCourse = (value: unknown): value is CourseSummary => hasStringFields(value, ["id", "title", "slug", "description", "createdAt", "updatedAt"]);
export function CourseListLoadError({ message, onRetry }: { message: string; onRetry: () => void }) { return <LoadError message={message} onRetry={onRetry} />; }

export function CourseList({ opening = false }: { opening?: boolean }) {
  const { rows, loading, error, reload } = useJsonList<CourseSummary>("/api/courses?includeArchived=true", "courses", isCourse);
  const [query, setQuery] = useState("");
  const [grid, setGrid] = useState(true);
  const [state, setState] = useState<"active" | "archived">("active");
  const courses = useMemo(() => filterCourses(rows, query, state), [rows, query, state]);
  const createHref = opening ? "/opening/courses/new" : "/learn/courses/new";
  return <section className="flex min-h-full flex-col text-text">
    <PageHeader title="课程" action={<Link className={ui.primary} href={createHref}><Plus size={14} aria-hidden="true" />新建课程</Link>} />
    <div className="flex-1">
      <div className="mx-auto w-full max-w-[1120px] px-4 pb-12 pt-5 sm:px-6 lg:px-8">
        <div className="mb-6 flex flex-wrap items-center gap-2.5">
          <div role="group" aria-label="课程状态" className={ui.segment}>
            {([{ value: "active", label: "进行中" }, { value: "archived", label: "已归档" }] as const).map((item) => (
              <button className={ui.segmentItem} type="button" key={item.value} aria-pressed={state === item.value} onClick={() => setState(item.value)}>{item.label}</button>
            ))}
          </div>
          <label className="relative min-w-48 flex-1 sm:max-w-xs">
            <Search size={14} aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-text-3" />
            <input aria-label="搜索课程" placeholder="搜索课程或描述…" className={`${ui.input} pl-9`} value={query} onChange={(event) => setQuery(event.target.value)} />
          </label>
          <div className="ml-auto flex items-center gap-2.5">
            {!loading && !error && rows.length > 0 ? <span className="hidden text-xs tabular-nums text-text-3 sm:inline">{courses.length} 门课程</span> : null}
            <div role="group" aria-label="视图切换" className={ui.segment}>
              <button type="button" aria-label="列表视图" aria-pressed={!grid} onClick={() => setGrid(false)} className={`${ui.segmentItem} px-2.5`}><List size={15} aria-hidden="true" /></button>
              <button type="button" aria-label="卡片视图" aria-pressed={grid} onClick={() => setGrid(true)} className={`${ui.segmentItem} px-2.5`}><LayoutGrid size={15} aria-hidden="true" /></button>
            </div>
          </div>
        </div>
        {loading ? <LoadingRows label="正在读取课程…" /> : error ? <CourseListLoadError message={error} onRetry={reload} /> : !rows.length ? <EmptyState title="还没有课程" description="课程是可选的长期容器。你也可以直接探索或写笔记。" action={<Link className={ui.primary} href={createHref}>创建第一门课程</Link>} /> : !courses.length ? <EmptyState title={query.trim() ? "没有匹配的课程" : state === "archived" ? "还没有归档课程" : "没有进行中的课程"} description={query.trim() ? "试试更短的关键词，或清空后查看当前分类。" : state === "archived" ? "归档后课程会出现在这里，随时可以恢复。" : "你可以切换到已归档课程，或创建一门新课程。"} action={query.trim() ? <button className={ui.secondary} type="button" onClick={() => setQuery("")}>清空搜索</button> : undefined} /> : grid ? (
          <ul aria-label="课程列表" className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
            {courses.map((course) => {
              const hasSprint = opening && !course.archivedAt;
              const href = opening ? `/opening/courses/${encodeURIComponent(course.id)}` : coursePath(course.id);
              return (
                <li key={course.id} className="min-w-0">
                  <BookCourseCard
                    id={course.id}
                    title={course.title}
                    href={href}
                    description={course.description}
                    meta={displayDate(course.updatedAt)}
                    archived={Boolean(course.archivedAt)}
                    vtTitle
                    footer={hasSprint ? (
                      <>
                        <span className="text-[11px] font-medium tracking-wider text-text-3">专项冲刺</span>
                        <Link href={`/opening/sprint?courseId=${encodeURIComponent(course.id)}`} className={ui.secondary}>考前冲刺</Link>
                      </>
                    ) : undefined}
                  />
                </li>
              );
            })}
          </ul>
        ) : (
          <div className="desk-mat">
            <ul aria-label="课程列表" className="desk-sheet divide-y divide-line/80 overflow-hidden">
              {courses.map((course, index) => {
                const hasSprint = opening && !course.archivedAt;
                const href = opening ? `/opening/courses/${encodeURIComponent(course.id)}` : coursePath(course.id);
                return (
                  <li key={course.id} className="flex flex-wrap items-center gap-2 sm:flex-nowrap">
                    <Link href={href} vtSource="object-title" direction="forward" className="group flex min-w-0 flex-1 items-center gap-3.5 px-4 py-3.5 transition-colors duration-150 ease-out-strong hover:bg-surface-2/55 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent motion-reduce:transition-none sm:px-5">
                      <span aria-hidden="true" className="hidden w-6 shrink-0 font-mono text-xs tabular-nums text-text-3 sm:inline">{String(index + 1).padStart(2, "0")}</span>
                      <CourseCover initial={Array.from(course.title.trim())[0]?.toLocaleUpperCase() ?? "课"} hue={courseHue(course.id)} className="shrink-0" />
                      <span className="min-w-0 flex-1">
                        <strong data-vt-title className="block truncate font-serif text-base font-semibold text-text">{course.title}</strong>
                        {course.archivedAt ? <span className="mt-0.5 block text-xs text-text-3">已归档 · 可恢复</span> : null}
                        <span className="mt-0.5 block line-clamp-1 text-xs leading-5 text-text-2">{course.description || "尚未添加课程简介"}</span>
                      </span>
                      <span className="hidden shrink-0 text-xs tabular-nums text-text-3 sm:block">{displayDate(course.updatedAt)}</span>
                      <ArrowUpRight size={14} aria-hidden="true" className="shrink-0 text-text-3 transition-transform duration-150 ease-out-strong group-hover:translate-x-0.5 group-hover:-translate-y-0.5 group-hover:text-text" />
                    </Link>
                    {hasSprint ? <div className="shrink-0 pb-3 pl-4 pr-4 sm:py-2 sm:pl-0"><Link href={`/opening/sprint?courseId=${encodeURIComponent(course.id)}`} className={ui.secondary}>考前冲刺</Link></div> : null}
                  </li>
                );
              })}
            </ul>
          </div>
        )}
      </div>
    </div>
  </section>;
}
