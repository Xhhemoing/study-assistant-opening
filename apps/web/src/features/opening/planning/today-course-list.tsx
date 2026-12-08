"use client";

import { useEffect, useRef } from "react";
import { MoreHorizontal } from "lucide-react";
import { TransitionLink as Link } from "../v3/motion/view-transition";
import { BookCourseCard } from "../courses/book-course-card";
import { ui } from "../design/ui";
import { todayCourseGoalSummary } from "./today-course-goal";
import type { TodayCourse } from "./today-read";

/**
 * 课程卡的「更多」菜单：原生 <details> 保留无脚本退化路径，
 * 额外补上点空白处与 Esc 关闭，避免菜单打开后卡在展开状态挡住下一张卡。
 */
function CourseMoreMenu({ label, href }: { label: string; href: string }) {
  const menu = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    const close = (restoreFocus: boolean) => {
      const element = menu.current;
      if (!element?.open) return;
      element.open = false;
      if (restoreFocus) element.querySelector("summary")?.focus();
    };
    const onPointerDown = (event: PointerEvent) => {
      const element = menu.current;
      if (!element?.open || !(event.target instanceof Node) || element.contains(event.target)) return;
      close(false);
    };
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (!menu.current?.open || event.key !== "Escape" || event.defaultPrevented || event.isComposing || event.keyCode === 229) return;
      close(true);
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown, true);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, []);
  return <details ref={menu} className="relative shrink-0">
    <summary aria-label={label} className="flex min-h-8 min-w-8 cursor-pointer list-none items-center justify-center rounded-lg text-text-2 transition-colors duration-150 hover:bg-surface-2 hover:text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent [&::-webkit-details-marker]:hidden"><MoreHorizontal size={16} aria-hidden="true" /></summary>
    <div className="absolute bottom-full right-0 z-20 mb-1 min-w-32 rounded-xl border border-line bg-popover p-1 shadow-float"><Link href={href} className={`${ui.quiet} w-full whitespace-nowrap`}>考前冲刺</Link></div>
  </details>;
}

export function TodayCourseList({ courses }: { courses: TodayCourse[] }) {
  return (
    <section aria-label="我的课程" className="group-data-[focus=true]/workspace:hidden">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-baseline gap-2">
          <h2 className="text-sm font-semibold text-text">我的课程</h2>
          {courses.length > 0 ? <span className="font-mono text-xs tabular-nums text-text-3">{courses.length} 册</span> : null}
        </div>
        <Link href="/opening/courses" className={ui.quiet}>全部课程</Link>
      </div>
      {courses.length ? (
        <ul className="grid gap-4 sm:grid-cols-2">
          {courses.map(course => {
            const hasExamSprint = !course.archivedAt && course.learningMode === "exam" && Boolean(course.targetDate);
            const summary = todayCourseGoalSummary(course);
            return (
              <li key={course.id} className="min-w-0">
                <BookCourseCard
                  id={course.id}
                  title={course.title}
                  href={`/opening/courses/${encodeURIComponent(course.id)}`}
                  archived={Boolean(course.archivedAt)}
                  compact
                  badge={summary ? <span className="rounded-pill bg-surface-2 px-2 py-0.5 text-[11px] text-text-2">{summary}</span> : null}
                  footer={hasExamSprint ? (
                    <div className="ml-auto flex items-center">
                      <CourseMoreMenu label={`${course.title}更多操作`} href={`/opening/sprint?courseId=${encodeURIComponent(course.id)}`} />
                    </div>
                  ) : undefined}
                />
              </li>
            );
          })}
        </ul>
      ) : null}
    </section>
  );
}
