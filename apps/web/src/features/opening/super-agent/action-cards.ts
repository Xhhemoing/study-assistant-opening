import type { TeachingActivity } from "@aistudy/contracts";
import { localDateKey } from "../planning/today-view";
import { finishedTodayActivity } from "../planning/today-finished";
import {
  currentTodayCourse,
  type TodayCourse,
  type TodayResumeState,
} from "../planning/today-read";
import {
  isTeachingActivityPlaceholder,
  pickCurrentTeachingActivity,
  resolveWritingActivityTarget,
  todayActivityCtaLabel,
} from "../teaching/today-activity";

export type TodayActionCard = {
  id: string;
  kind: "course" | "conversation" | "review" | "sprint" | "suggestions";
  title: string;
  ctaLabel: string;
  href: string;
  standaloneActivityId?: string;
  meta?: string;
  minutes?: number;
  isPrimary?: boolean;
  isSession?: boolean;
  articleLabel?: string;
};

export type DueBlindRetestInput = Readonly<{
  id: string;
  title: string;
  href: string;
  dueAtMs: number;
  estimatedMinutes?: number;
}>;

export type DeriveTodayActionCardsOptions = {
  activities?: readonly TeachingActivity[];
  timeZone?: string;
  now?: Date;
  maxCards?: number;
  dueRetests?: readonly DueBlindRetestInput[];
  remainingMinutesToday?: number;
  redundantVerifiedCount?: number;
  fastSkipHref?: string;
};

const MAX_ACTION_CARDS = 3;

export function todaySessionHref(next: { href: string; label: string }): string {
  return `/opening/review?${new URLSearchParams({
    tab: "session",
    next: next.href,
    nextLabel: next.label.slice(0, 60),
  })}`;
}

export function todayStudyLinks(
  state: TodayResumeState, currentActivity: TeachingActivity | undefined | null,
  activities: readonly TeachingActivity[], timeZone?: string, now?: Date,
) {
  const primaryCourse = currentTodayCourse(state, currentActivity);
  const writingTarget = resolveWritingActivityTarget(currentActivity);
  const finishedToday =
    !currentActivity && primaryCourse && !state.continueItem
      ? finishedTodayActivity(activities.filter(row => !isTeachingActivityPlaceholder(row)), primaryCourse.id, timeZone, now)
      : null;

  const courseStudyHref = primaryCourse
    ? `/opening/courses/${encodeURIComponent(primaryCourse.id)}/study${
        finishedToday ? `?after=${encodeURIComponent(finishedToday.id)}` : ""
      }`
    : "";
  const activityHref = currentActivity?.courseId
    ? `/opening/courses/${encodeURIComponent(currentActivity.courseId)}/study?activity=${encodeURIComponent(currentActivity.id)}`
    : "";
  const sessionStudy =
    !writingTarget && currentActivity?.courseId
      ? { href: activityHref, label: currentActivity.intentSummary }
      : !writingTarget && !currentActivity && primaryCourse
        ? { href: courseStudyHref, label: primaryCourse.title }
        : null;
  const sessionHref = sessionStudy ? todaySessionHref(sessionStudy) : null;
  return { finishedToday, courseStudyHref, activityHref, sessionHref };
}

function estimateDailyMinutes(course: TodayCourse): number | undefined {
  if (!course.weeklyMinutes || course.weeklyMinutes <= 0) return undefined;
  return Math.min(60, Math.max(15, Math.round(course.weeklyMinutes / 7)));
}

function formatCourseMeta(course: TodayCourse): string | undefined {
  if (course.targetDate) return `目标日期 ${course.targetDate}`;
  if (course.weeklyMinutes && course.weeklyMinutes > 0) return `每周 ${course.weeklyMinutes} 分钟`;
  return undefined;
}

/**
 * Derive at most 3 real, server-backed action cards for the minimalist Today canvas.
 * Preserves active teaching activity / finished-today lesson destinations and one-click
 * review-to-study session continuation without fabricating courses or mastery figures.
 */
export function deriveTodayActionCards(
  state: TodayResumeState,
  dueCardCount = 0,
  options: DeriveTodayActionCardsOptions = {},
): TodayActionCard[] {
  if (state.kind !== "ready" && state.kind !== "empty") return [];

  const activities = options.activities ?? [];
  const limit = options.maxCards ?? MAX_ACTION_CARDS;
  const now = options.now ?? new Date();
  const nowMs = now.getTime();
  const dueRetests = (options.dueRetests ?? [])
    .filter((item) => item.dueAtMs <= nowMs)
    .sort((a, b) => a.dueAtMs - b.dueAtMs || a.id.localeCompare(b.id));
  const remMin = options.remainingMinutesToday;
  const tightSkip =
    remMin !== undefined && remMin > 0 && remMin <= 8 && (options.redundantVerifiedCount ?? 0) > 0;
  const currentActivity = pickCurrentTeachingActivity(activities);
  const writingTarget = resolveWritingActivityTarget(currentActivity);

  const cards: TodayActionCard[] = [];
  const activeCourses = state.courses?.status === "ready"
    ? state.courses.items.filter(course => !course.archivedAt)
    : [];
  const primaryCourse = currentTodayCourse(state, currentActivity);
  const { finishedToday, courseStudyHref, activityHref, sessionHref } =
    todayStudyLinks(state, currentActivity, activities, options.timeZone, now);
  const useSessionPrimary = Boolean(dueCardCount > 0 && sessionHref && !tightSkip);

  if (writingTarget) {
    cards.push({
      id: `writing-${writingTarget.activityId}`,
      kind: "course",
      title: currentActivity?.intentSummary || writingTarget.variantLabel,
      ctaLabel: `继续写作：${writingTarget.variantLabel}`,
      href: writingTarget.href,
      meta: primaryCourse?.title,
      isPrimary: true,
      articleLabel: "继续学习",
    });
  } else if (currentActivity?.courseId) {
    const courseTitle = primaryCourse?.title;
    cards.push({
      id: `activity-${currentActivity.id}`,
      kind: "course",
      title: currentActivity.intentSummary || courseTitle || "继续学习",
      ctaLabel: useSessionPrimary
        ? `开始学习 · 先复习 ${dueCardCount} 张卡`
        : `继续：${currentActivity.intentSummary}`,
      href: useSessionPrimary && sessionHref ? sessionHref : activityHref,
      meta: courseTitle ?? (primaryCourse ? formatCourseMeta(primaryCourse) : undefined),
      minutes: primaryCourse ? estimateDailyMinutes(primaryCourse) : undefined,
      isPrimary: true,
      isSession: useSessionPrimary,
      articleLabel: "继续学习",
    });
  } else if (currentActivity) {
    cards.push({
      id: `activity-${currentActivity.id}`,
      kind: "course",
      title: currentActivity.intentSummary || "继续学习",
      ctaLabel: todayActivityCtaLabel(currentActivity),
      href: "/opening/today",
      standaloneActivityId: currentActivity.id,
      isPrimary: true,
      articleLabel: "继续学习",
    });
  } else if (primaryCourse) {
    cards.push({
      id: `course-${primaryCourse.id}`,
      kind: "course",
      title: primaryCourse.title,
      ctaLabel: useSessionPrimary
        ? finishedToday
          ? `先复习 ${dueCardCount} 张卡，再学下一节`
          : `开始学习 · 先复习 ${dueCardCount} 张卡`
        : finishedToday
          ? "学下一节"
          : "开始学习",
      href: useSessionPrimary && sessionHref ? sessionHref : courseStudyHref,
      meta: finishedToday
        ? `今天已学完「${finishedToday.title}」`
        : formatCourseMeta(primaryCourse),
      minutes: estimateDailyMinutes(primaryCourse),
      isPrimary: true,
      isSession: useSessionPrimary,
      articleLabel: "继续学习",
    });
  } else if (state.continueItem) {
    cards.push({
      id: `conversation-${state.continueItem.conversationId}`,
      kind: "conversation",
      title: state.continueItem.title,
      ctaLabel: "开始学习",
      href: `/opening/agent?conversation=${encodeURIComponent(state.continueItem.conversationId)}`,
      meta: state.continueItem.currentPage
        ? `读到第 ${state.continueItem.currentPage} 页`
        : undefined,
      isPrimary: true,
      articleLabel: "继续学习",
    });
  }

  if (dueRetests.length > 0 && cards.length < limit) {
    const first = dueRetests[0]!;
    cards.push({
      id: "due-blind-retest",
      kind: "review",
      title: dueRetests.length === 1 ? `48h 盲测到期：${first.title}` : `${dueRetests.length} 项 48h 盲测到期`,
      ctaLabel: "开始闭卷复测",
      href: first.href,
      minutes: Math.min(8, Math.max(3, first.estimatedMinutes ?? dueRetests.length * 3)),
      meta: "满 48h 独立变式验算 · 通过即点亮实心章",
      isPrimary: cards.length === 0,
      ...(cards.length === 0 ? { articleLabel: "继续学习" } : {}),
    });
  }

  if (tightSkip && cards.length < limit) {
    cards.push({
      id: "time-save-skip-verified",
      kind: "suggestions",
      title: `仅剩 ${remMin} 分钟 · 跳过 ${options.redundantVerifiedCount} 项已验算内容`,
      ctaLabel: "直达高杠杆薄弱点",
      href:
        options.fastSkipHref ??
        (primaryCourse
          ? `/opening/courses/${encodeURIComponent(primaryCourse.id)}/exam?skipVerified=1`
          : "/opening/practice?skipVerified=1"),
      minutes: Math.max(2, remMin!),
      meta: "自动折叠已掌握稳固项，省时保分",
      isPrimary: cards.length === 0,
    });
  }

  if (dueCardCount > 0 && cards.length < limit) {
    cards.push({
      id: "due-reviews",
      kind: "review",
      title: "到期复习",
      ctaLabel: "去复习",
      href: "/opening/review?tab=cards",
      meta: `${dueCardCount} 张卡片待复习`,
      minutes: Math.max(5, Math.min(25, Math.ceil(dueCardCount * 1.5))),
      isSession: false,
    });
  }

  if ((state.pendingReviews?.count ?? 0) > 0 && cards.length < limit) {
    cards.push({
      id: "pending-suggestions",
      kind: "suggestions",
      title: "待确认建议",
      ctaLabel: "查看建议",
      href: state.pendingReviews?.href ?? "/opening/agent?panel=suggestions",
      meta: `${state.pendingReviews!.count} 项等待决定`,
    });
  }

  const primaryCourseId = primaryCourse?.id ?? currentActivity?.courseId ?? null;
  const remainingCourses = activeCourses.filter(course => course.id !== primaryCourseId);
  const today = localDateKey(now, options.timeZone);
  const sprintCourse = activeCourses
    .filter((course): course is TodayCourse & { targetDate: string } =>
      course.learningMode === "exam" && !!course.targetDate && course.targetDate >= today)
    .sort((left, right) => left.targetDate.localeCompare(right.targetDate))[0];
  if (sprintCourse && cards.length < limit) {
    cards.push({
      id: `sprint-${sprintCourse.id}`,
      kind: "sprint",
      title: sprintCourse.title,
      ctaLabel: "考前冲刺",
      href: `/opening/courses/${encodeURIComponent(sprintCourse.id)}/exam`,
      meta: `目标日期 ${sprintCourse.targetDate}`,
      minutes: estimateDailyMinutes(sprintCourse),
    });
  }

  for (const course of remainingCourses) {
    if (cards.length >= limit) break;
    if (cards.some(card => card.id === `sprint-${course.id}`)) continue;
    cards.push({
      id: `course-${course.id}`,
      kind: "course",
      title: course.title,
      ctaLabel: "进入课程",
      href: `/opening/courses/${encodeURIComponent(course.id)}/study`,
      meta: formatCourseMeta(course),
      minutes: estimateDailyMinutes(course),
    });
  }

  return cards.slice(0, limit);
}
