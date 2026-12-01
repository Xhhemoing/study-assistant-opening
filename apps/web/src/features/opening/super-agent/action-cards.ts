import {
  currentTodayCourse,
  hasNoTodayCourses,
  type TodayCourse,
  type TodayResumeState,
} from "../planning/today-read";

export type TodayActionCard = {
  id: string;
  kind: "course" | "conversation" | "review" | "sprint" | "suggestions";
  title: string;
  ctaLabel: string;
  href: string;
  meta?: string;
  minutes?: number;
  isPrimary?: boolean;
  articleLabel?: string;
};

const MAX_ACTION_CARDS = 3;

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
 * Never fabricates courses, resume items, or mastery figures.
 */
export function deriveTodayActionCards(
  state: TodayResumeState,
  dueCardCount = 0,
): TodayActionCard[] {
  if (state.kind !== "ready" && state.kind !== "empty") return [];
  if (hasNoTodayCourses(state)) return [];

  const cards: TodayActionCard[] = [];
  const activeCourses = state.courses?.status === "ready"
    ? state.courses.items.filter(course => !course.archivedAt)
    : [];
  const primaryCourse = currentTodayCourse(state);

  if (primaryCourse) {
    cards.push({
      id: `course-${primaryCourse.id}`,
      kind: "course",
      title: primaryCourse.title,
      ctaLabel: "开始学习",
      href: `/opening/courses/${encodeURIComponent(primaryCourse.id)}/study`,
      meta: formatCourseMeta(primaryCourse),
      minutes: estimateDailyMinutes(primaryCourse),
      isPrimary: true,
      articleLabel: "继续学习",
    });
  } else if (state.continueItem) {
    cards.push({
      id: `conversation-${state.continueItem.conversationId}`,
      kind: "conversation",
      title: state.continueItem.title,
      ctaLabel: "开始学习",
      href: `/opening/assistant?conversation=${encodeURIComponent(state.continueItem.conversationId)}`,
      meta: state.continueItem.currentPage
        ? `读到第 ${state.continueItem.currentPage} 页`
        : undefined,
      isPrimary: true,
      articleLabel: "继续学习",
    });
  }

  if (dueCardCount > 0) {
    cards.push({
      id: "due-reviews",
      kind: "review",
      title: "到期复习",
      ctaLabel: "去复习",
      href: "/opening/review",
      meta: `${dueCardCount} 张卡片待复习`,
      minutes: Math.max(5, Math.min(25, Math.ceil(dueCardCount * 1.5))),
    });
  }

  if ((state.pendingReviews?.count ?? 0) > 0 && cards.length < MAX_ACTION_CARDS) {
    cards.push({
      id: "pending-suggestions",
      kind: "suggestions",
      title: "待确认建议",
      ctaLabel: "查看建议",
      href: state.pendingReviews?.href ?? "/opening/suggestions",
      meta: `${state.pendingReviews!.count} 项等待决定`,
    });
  }

  const remainingCourses = activeCourses.filter(course => course.id !== primaryCourse?.id);
  const sprintCourse = remainingCourses.find(course => Boolean(course.targetDate));
  if (sprintCourse && cards.length < MAX_ACTION_CARDS) {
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
    if (cards.length >= MAX_ACTION_CARDS) break;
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

  return cards.slice(0, MAX_ACTION_CARDS);
}
