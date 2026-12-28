import { TransitionLink as Link } from "../v3/motion/view-transition";
import { BookOpen } from "lucide-react";
import type { ReactNode } from "react";
import type { LearningResume, TeachingActivity } from "@aistudy/contracts";
import { teachingActivityGenerateStatusLabel } from "../teaching/today-activity";
import { unitProgress } from "../teaching/unit-progress";
import type { TodayCourse, TodayResumeState } from "./today-read";
import { todayCourseGoalSummary } from "./today-course-goal";
import { continueMathObject, ContinueMathPreview } from "./continue-math-preview";

export type ActivityContext = { title: string; courseId: string | null; id?: string; contentVersion?: number; generateStatus?: TeachingActivity["generateStatus"] };

/** Position is a reading checkpoint, never an inferred completion/mastery score. */
export function continuePosition(activity: ActivityContext | null | undefined, resume?: LearningResume | null) {
  if (typeof resume?.clientInit?.checkpointJson?.currentBlockId !== "string") return null;
  return unitProgress(activity, resume);
}

const FEATURE_ART = (
  <svg
    aria-hidden="true"
    viewBox="0 0 320 208"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.35"
    strokeLinecap="round"
    className="pointer-events-none hidden w-full max-w-[270px] justify-self-center text-studio-pine md:block"
  >
    <g transform="rotate(-9,160,100)" opacity=".28" strokeWidth=".85">
      <path d="M66 180l55-152M87 180l55-152M108 180l55-152M129 180l55-152M150 180l55-152M171 180l55-152M192 180l55-152M213 180l55-152M234 180l55-152" />
      <path d="M68 23l179-25M68 41l179-25M68 59l179-25M68 77l179-25M68 95l179-25M68 113l179-25M68 131l179-25M68 149l179-25M68 167l179-25" />
    </g>
    <path fill="currentColor" opacity=".09" d="M71 161l83-114 126 22-86 106Z" />
    <g strokeWidth="2.1">
      <path d="M71 161l83-114m-12 6 12-6-1 14M71 161l209-92-16-2m16 2-8 13" />
      <circle cx="71" cy="161" r="4" fill="currentColor" />
    </g>
    <path d="M154 47l126 22M71 161l123 14 86-106" strokeDasharray="4 6" />
    <g fill="currentColor" stroke="none" className="font-serif italic" fontSize="20">
      <text x="132" y="37">v</text>
      <text x="259" y="53">Av</text>
    </g>
  </svg>
);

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
  return <article
    aria-label="继续学习"
    className="relative grid items-center gap-6 overflow-hidden rounded-[20px] bg-studio-pine-soft px-6 py-6 sm:px-9 sm:py-8 md:grid-cols-[1fr_250px]"
    data-continue-card="true"
  >
    <div className="min-w-0">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[13px] font-medium text-studio-pine">
        <BookOpen size={15} aria-hidden="true" className="shrink-0" />
        <span className="tabular-nums">{activity ? "继续这一节" : done ? (done.count > 1 ? `今天已学完 ${done.count} 节` : "今天已学完一节") : item ? "上次保存的对话" : "你的学习起点"}</span>
        {courseId && title ? <><span aria-hidden="true">·</span><span>{title}</span></> : null}
        {estimateMinutes != null ? <><span aria-hidden="true">·</span><span className="tabular-nums opacity-80">预计 {estimateMinutes} 分钟</span></> : null}
      </div>
      <h2 className="mt-2.5 break-words font-serif text-[23px] font-semibold leading-[1.35] tracking-[-0.01em] text-studio-pine sm:text-[29px]">
        {activity ? `继续学习：${activity.title}` : done ? `已学完：${done.title}` : item ? `上次对话：${item.title}` : currentCourse ? "今天先学一个小节" : "从一个问题、一次练习或一篇笔记开始"}
      </h2>
      {activity?.generateStatus && (activity.generateStatus !== "ready" || activity.contentVersion === 0) ? (
        <p role="status" className="mt-1.5 text-xs leading-5 text-text-2">{teachingActivityGenerateStatusLabel(activity.generateStatus, activity)}</p>
      ) : null}
      {!activity && item?.lastUserText && item.title !== item.lastUserText ? (
        <p className="mt-2.5 line-clamp-2 break-words text-[15px] leading-[1.8] text-text">{item.lastUserText}</p>
      ) : null}
      {done ? <p className="mt-2.5 text-[15px] leading-[1.8] text-text">可以接着学下一节，或者先复习刚学的内容。</p> : null}
      {goalSummary ? <p className="mt-2.5 text-[15px] leading-[1.8] text-text">{goalSummary}</p> : null}
      {position ? <div className="mt-4 space-y-2"><p className="text-xs font-medium tabular-nums text-studio-pine">上次停在第 {position.current} / {position.total} 单元</p><progress className="h-1.5 w-full max-w-80 overflow-hidden rounded-full accent-studio-pine [&::-webkit-progress-bar]:bg-surface/75 [&::-webkit-progress-value]:rounded-full [&::-webkit-progress-value]:bg-studio-pine [&::-moz-progress-bar]:bg-studio-pine" aria-label="上次阅读位置" value={position.current} max={position.total} /></div> : null}
      {!activity && item ? <p className="mt-2 text-xs leading-6 tabular-nums text-text-2">{item.currentPage ? `上次读到第 ${item.currentPage} 页` : "可继续上次保存的对话"}{sourceCount ? ` · 可恢复 ${sourceCount} 份材料` : ""}</p> : null}
      {!activity && item?.manualSourceCount ? <p className="mt-1 text-xs leading-5 tabular-nums text-text-2">{item.manualSourceCount} 份材料仅供手工阅读，已停止供 AI 使用；可在材料页查看。</p> : null}
      {math ? <ContinueMathPreview object={math} /> : null}
      <div className="mt-6 flex flex-wrap items-center gap-2.5">
        {primaryAction}
        {secondaryAction}
        <Link href={courseId ? `/opening/courses/${encodeURIComponent(courseId)}` : "/opening/courses"} className="inline-flex min-h-10 items-center rounded-[10px] px-2.5 text-sm font-medium text-studio-pine transition-colors hover:bg-surface/60">
          {courseId ? "回到关联课程" : "课程与自主练习"}
        </Link>
      </div>
    </div>
    {FEATURE_ART}
  </article>;
}
