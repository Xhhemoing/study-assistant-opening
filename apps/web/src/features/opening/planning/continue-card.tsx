import { TransitionLink as Link } from "../v3/motion/view-transition";
import { BookOpen } from "lucide-react";
import type { ReactNode } from "react";
import type { LearningResume } from "@aistudy/contracts";
import { unitProgress } from "../teaching/unit-progress";
import { ui } from "../design/ui";
import type { TodayCourse, TodayResumeState } from "./today-read";
import { todayCourseGoalSummary } from "./today-course-goal";
import { continueMathObject, ContinueMathPreview } from "./continue-math-preview";

type ActivityContext = { title: string; courseId: string | null; id?: string; contentVersion?: number };

/** Position is a reading checkpoint, never an inferred completion/mastery score. */
export function continuePosition(activity: ActivityContext | null | undefined, resume?: LearningResume | null) {
  if (typeof resume?.clientInit?.checkpointJson?.currentBlockId !== "string") return null;
  return unitProgress(activity, resume);
}

export function ContinueCard({ item, activity, courseTitle, course, timeZone, resume, primaryAction, secondaryAction, finished, estimateMinutes }: {
  estimateMinutes?: number | null;
  /** 今天在当前课程里已学完的最近一节（没有进行中的小节时才展示）。 */
  finished?: { title: string; count: number } | null;
  item?: TodayResumeState["continueItem"];
  activity?: ActivityContext | null;
  resume?: LearningResume | null;
  courseTitle?: string | null;
  course?: TodayCourse | null;
  timeZone?: string;
  primaryAction?: ReactNode;
  secondaryAction?: ReactNode;
}) {
  const courseId = activity ? activity.courseId : item ? item.courseId : course?.id;
  const currentCourse = course?.id === courseId ? course : null;
  const goalSummary = todayCourseGoalSummary(currentCourse, timeZone);
  const title = currentCourse?.title ?? courseTitle;
  const position = continuePosition(activity, resume);
  const math = continueMathObject(activity, resume);
  const sourceCount = Object.keys(item?.sourceVersions ?? {}).length;
  const done = !activity && currentCourse && finished ? finished : null;
  return (
    <article aria-label="继续学习" className="desk-mat transition-transform duration-200 ease-out-strong" data-continue-card="true">
      <div className="desk-sheet relative overflow-hidden p-5 hover:border-line-strong sm:p-6">
        <span aria-hidden="true" className="ambient-glow pointer-events-none absolute -right-12 -top-12 h-44 w-72 rounded-full bg-accent-soft/80 blur-2xl" />
        <div className="relative flex flex-col gap-4">
          <div className="flex items-start justify-between gap-3">
            <div className="flex flex-wrap items-center gap-1.5 text-xs text-text-2">
              <span className="inline-flex items-center gap-1.5 rounded-pill border border-line bg-surface-2/65 px-2.5 py-1 font-medium tabular-nums text-text-2 backdrop-blur-sm">
                <BookOpen size={13} aria-hidden="true" className="text-accent" />
                {activity ? "继续这一节" : done ? (done.count > 1 ? `今天已学完 ${done.count} 节` : "今天已学完一节") : item ? "上次保存的对话" : "你的学习起点"}
              </span>
              {courseId && title ? (
                <span className="inline-flex max-w-full items-center gap-1 rounded-pill bg-accent-soft px-2.5 py-1 font-medium text-accent ring-1 ring-inset ring-accent/15">
                  <span aria-hidden="true" className="sr-only">·</span>
                  <span className="truncate">{title}</span>
                </span>
              ) : null}
              {estimateMinutes != null ? (
                <span className="inline-flex items-center rounded-pill border border-line bg-surface px-2.5 py-1 tabular-nums text-text-2">
                  <span aria-hidden="true" className="sr-only">·</span>
                  预计 {estimateMinutes} 分钟
                </span>
              ) : null}
            </div>
          </div>

          <div className="min-w-0">
            <h2 className="break-words font-serif text-[22px] leading-[1.36] font-semibold tracking-[-0.02em] text-text sm:text-[26px]">
              {activity ? `继续学习：${activity.title}` : done ? `已学完：${done.title}` : item ? `上次对话：${item.title}` : currentCourse ? "今天先学一个小节" : "从一个问题、一次练习或一篇笔记开始"}
            </h2>
            {done ? <p className="mt-2 text-sm leading-6 text-text-2">可以接着学下一节，或者先复习刚学的内容。</p> : null}
            {goalSummary ? <p className="mt-2 inline-flex items-center rounded-md bg-surface-2/75 px-2.5 py-1 text-xs font-medium tabular-nums text-text-2">{goalSummary}</p> : null}
            {position ? (
              <div className="mt-4 rounded-ctl bg-surface-2/65 p-3">
                <div className="flex items-center justify-between gap-2 text-xs tabular-nums text-text-2">
                  <span>上次停在第 {position.current} / {position.total} 单元</span>
                  <span className="font-mono text-[11px] text-text-3">{Math.round((position.current / Math.max(position.total, 1)) * 100)}%</span>
                </div>
                <progress className="well-recessed mt-2 h-2 w-full overflow-hidden rounded-full accent-accent [&::-webkit-progress-bar]:bg-transparent [&::-webkit-progress-value]:rounded-full [&::-webkit-progress-value]:bg-accent [&::-moz-progress-bar]:bg-accent" aria-label="上次阅读位置" value={position.current} max={position.total} />
              </div>
            ) : null}
            {!activity && item ? <p className="mt-2.5 text-xs leading-6 tabular-nums text-text-2">{item.currentPage ? `上次读到第 ${item.currentPage} 页` : "可继续上次保存的对话"}{sourceCount ? ` · 可恢复 ${sourceCount} 份材料` : ""}</p> : null}
            {!activity && item?.manualSourceCount ? <p className="mt-1 text-xs leading-5 tabular-nums text-text-3">{item.manualSourceCount} 份材料仅供手工阅读，已停止供 AI 使用；可在材料页查看。</p> : null}
            {math ? <ContinueMathPreview object={math} /> : null}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2.5 border-t border-line/80 pt-4">
            <div className="flex flex-wrap items-center gap-2">
              {primaryAction}
              {secondaryAction}
            </div>
            <Link href={courseId ? `/opening/courses/${encodeURIComponent(courseId)}` : "/opening/courses"} className={ui.quiet}>
              {courseId ? "回到关联课程" : "课程与自主练习"}
            </Link>
          </div>
        </div>
      </div>
    </article>
  );
}
