import { ArrowUpRight, BookOpen, MoreHorizontal } from "lucide-react";
import { TransitionLink as Link } from "../v3/motion/view-transition";
import { ui } from "../design/ui";
import type { TodayCourse } from "./today-read";

export function TodayCourseList({ courses }: { courses: TodayCourse[] }) {
  return <section aria-label="我的课程" className="group-data-[focus=true]/workspace:hidden">
    <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
      <h2 className="font-serif text-[20px] font-semibold text-text">我的课程</h2>
      <Link href="/opening/courses" className="text-[13px] font-medium text-studio-pine hover:underline">全部课程</Link>
    </div>
    {courses.length ? <ul className="divide-y divide-line border-t border-line">
      {courses.map(course => <li key={course.id} className="flex items-center gap-2 py-1">
        <Link href={`/opening/courses/${encodeURIComponent(course.id)}`} className="group flex min-h-14 min-w-0 flex-1 items-center justify-between gap-3 rounded-[10px] px-1 py-2.5 text-sm transition-colors duration-150 ease-out-strong hover:bg-studio-well/65 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-studio-pine">
          <span className="flex min-w-0 items-center gap-3">
            <span className="grid size-10 shrink-0 place-items-center rounded-[11px] bg-studio-pine-soft text-studio-pine" aria-hidden="true">
              <BookOpen size={18} />
            </span>
            <span className="min-w-0">
              <span className="block truncate text-[15px] font-medium text-text group-hover:text-studio-pine">{course.title}</span>
              {course.archivedAt ? <span className="text-xs text-text-3">已归档 · 可恢复</span> : null}
            </span>
          </span>
          <ArrowUpRight size={15} aria-hidden="true" className="shrink-0 text-text-3 transition-transform duration-150 ease-out-strong group-hover:translate-x-0.5 group-hover:-translate-y-0.5 group-hover:text-studio-pine" />
        </Link>
        {!course.archivedAt && course.learningMode === "exam" && course.targetDate ? <details className="relative shrink-0">
          <summary aria-label={`${course.title}更多操作`} className="flex min-h-10 min-w-10 cursor-pointer list-none items-center justify-center rounded-[9px] text-text-2 transition-colors duration-150 hover:bg-studio-well hover:text-studio-pine focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-studio-pine [&::-webkit-details-marker]:hidden"><MoreHorizontal size={18} aria-hidden="true" /></summary>
          <div className="absolute right-0 top-full z-10 mt-1 min-w-32 rounded-[12px] border border-line bg-surface p-1 shadow-float"><Link href={`/opening/sprint?courseId=${encodeURIComponent(course.id)}`} className={`${ui.quiet} w-full whitespace-nowrap`}>考前冲刺</Link></div>
        </details> : null}
      </li>)}
    </ul> : null}
  </section>;
}
