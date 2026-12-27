import { describe, expect, it } from "vitest";
import type { TeachingActivity } from "@aistudy/contracts";
import type { TodayResumeState } from "../planning/today-read";
import { deriveTodayActionCards, todaySessionHref } from "./action-cards";

const COURSE_1 = "11111111-1111-4111-8111-111111111111";
const COURSE_2 = "22222222-2222-4222-8222-222222222222";
const COURSE_3 = "33333333-3333-4333-8333-333333333333";
const COURSE_4 = "44444444-4444-4444-8444-444444444444";
const ACT_ACTIVE = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1";
const ACT_FINISHED = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2";

function makeActivity(overrides: Partial<TeachingActivity> = {}): TeachingActivity {
  return {
    id: ACT_ACTIVE,
    workspaceId: "55555555-5555-4555-8555-555555555555",
    ownerUserId: "66666666-6666-4666-8666-666666666666",
    courseId: COURSE_1,
    intentKind: "topic",
    intentSummary: "特征值与对角化",
    status: "active",
    generateStatus: "ready",
    contentVersion: 1,
    activeBlockIndex: 0,
    checkpointJson: {},
    sourceIds: [],
    clientKey: "test-act",
    createdAt: "2026-12-01T08:00:00.000Z",
    updatedAt: "2026-12-01T09:00:00.000Z",
    ...overrides,
  };
}

describe("deriveTodayActionCards", () => {
  it("returns empty array when no courses exist or session is logged out / errored", () => {
    expect(deriveTodayActionCards({ kind: "loggedOut" }, 5)).toEqual([]);
    expect(deriveTodayActionCards({ kind: "error" }, 5)).toEqual([]);
    expect(
      deriveTodayActionCards(
        { kind: "empty", courses: { status: "ready", items: [] } },
        0,
      ),
    ).toEqual([]);
  });

  it("caps real action cards strictly at 3 and wires one-click review-to-study session continuation when due cards exist", () => {
    const state: TodayResumeState = {
      kind: "ready",
      pendingReviews: { count: 2, href: "/opening/agent?panel=suggestions" },
      courses: {
        status: "ready",
        items: [
          {
            id: COURSE_1,
            title: "线性代数",
            archivedAt: null,
            targetDate: "2026-12-20",
            weeklyMinutes: 210,
          },
          {
            id: COURSE_2,
            title: "概率论",
            archivedAt: null,
            targetDate: "2026-12-28",
          },
          {
            id: COURSE_3,
            title: "数据结构",
            archivedAt: null,
          },
          {
            id: COURSE_4,
            title: "操作系统",
            archivedAt: null,
          },
        ],
      },
    };

    const expectedSession = todaySessionHref({
      href: `/opening/courses/${COURSE_1}/study`,
      label: "线性代数",
    });

    const cards = deriveTodayActionCards(state, 6);
    expect(cards).toHaveLength(3);
    expect(cards[0]).toMatchObject({
      isPrimary: true,
      isSession: true,
      articleLabel: "继续学习",
      title: "线性代数",
      ctaLabel: "开始学习 · 先复习 6 张卡",
      href: expectedSession,
      minutes: 30,
    });
    expect(cards[1]).toMatchObject({
      kind: "review",
      isSession: false,
      href: "/opening/review?tab=cards",
    });
    expect(cards[2]).toMatchObject({
      kind: "suggestions",
      href: "/opening/agent?panel=suggestions",
    });
  });

  it("preserves direct course study href when dueCardCount is 0 and links active teaching activity with ?activity=", () => {
    const state: TodayResumeState = {
      kind: "ready",
      courses: {
        status: "ready",
        items: [{ id: COURSE_1, title: "线性代数", archivedAt: null, weeklyMinutes: 210 }],
      },
    };

    const directCards = deriveTodayActionCards(state, 0);
    expect(directCards[0]).toMatchObject({
      isPrimary: true,
      isSession: false,
      ctaLabel: "开始学习",
      href: `/opening/courses/${COURSE_1}/study`,
    });

    const activeActivity = makeActivity();
    const activityCards = deriveTodayActionCards(state, 0, { activities: [activeActivity] });
    expect(activityCards[0]).toMatchObject({
      isPrimary: true,
      isSession: false,
      title: "特征值与对角化",
      ctaLabel: "继续：特征值与对角化",
      href: `/opening/courses/${COURSE_1}/study?activity=${ACT_ACTIVE}`,
    });

    const activitySessionCards = deriveTodayActionCards(state, 3, { activities: [activeActivity] });
    const expectedActivitySession = todaySessionHref({
      href: `/opening/courses/${COURSE_1}/study?activity=${ACT_ACTIVE}`,
      label: "特征值与对角化",
    });
    expect(activitySessionCards[0]).toMatchObject({
      isPrimary: true,
      isSession: true,
      ctaLabel: "开始学习 · 先复习 3 张卡",
      href: expectedActivitySession,
    });
    expect(activitySessionCards[1]).toMatchObject({
      kind: "review",
      isSession: false,
      href: "/opening/review?tab=cards",
    });
  });

  it("links finished-today courses with ?after= and combines review-to-next-lesson continuation when due cards exist", () => {
    const state: TodayResumeState = {
      kind: "ready",
      courses: {
        status: "ready",
        items: [{ id: COURSE_1, title: "线性代数", archivedAt: null }],
      },
    };
    const finished = makeActivity({
      id: ACT_FINISHED,
      status: "completed",
      intentSummary: "矩阵乘法基础",
      updatedAt: "2026-12-01T02:00:00.000Z",
    });
    const now = new Date("2026-12-01T06:00:00.000Z");

    const nextLessonCards = deriveTodayActionCards(state, 0, {
      activities: [finished, { ...finished, id: "card", clientKey: "card-session:review", updatedAt: "2026-12-01T04:00:00.000Z" }],
      timeZone: "Asia/Shanghai",
      now,
    });
    expect(nextLessonCards[0]).toMatchObject({
      isPrimary: true,
      isSession: false,
      ctaLabel: "学下一节",
      href: `/opening/courses/${COURSE_1}/study?after=${ACT_FINISHED}`,
      meta: "今天已学完「矩阵乘法基础」",
    });

    const reviewThenNextCards = deriveTodayActionCards(state, 5, {
      activities: [finished],
      timeZone: "Asia/Shanghai",
      now,
    });
    const expectedSession = todaySessionHref({
      href: `/opening/courses/${COURSE_1}/study?after=${ACT_FINISHED}`,
      label: "线性代数",
    });
    expect(reviewThenNextCards[0]).toMatchObject({
      isPrimary: true,
      isSession: true,
      ctaLabel: "先复习 5 张卡，再学下一节",
      href: expectedSession,
    });
    expect(reviewThenNextCards[1]).toMatchObject({
      kind: "review",
      isSession: false,
      href: "/opening/review?tab=cards",
    });
  });

  it("includes sprint card for an upcoming exam when no pending reviews exist", () => {
    const state: TodayResumeState = {
      kind: "ready",
      courses: {
        status: "ready",
        items: [
          {
            id: COURSE_1,
            title: "线性代数",
            archivedAt: null,
            weeklyMinutes: 180,
          },
          {
            id: COURSE_2,
            title: "微积分冲刺",
            archivedAt: null,
            learningMode: "exam", targetDate: "2026-12-15",
          },
        ],
      },
    };

    const cards = deriveTodayActionCards(state, 0, { now: new Date("2026-12-10T10:00Z") });
    expect(cards).toHaveLength(2);
    expect(cards[1]).toMatchObject({
      kind: "sprint",
      title: "微积分冲刺",
      href: `/opening/courses/${COURSE_2}/exam`,
    });
  });

  it.each(["auto", "understand", undefined] as const)("keeps %s deadlines out of the nearest open exam, in the workspace time zone", learningMode => {
    const courses = [
      { id: "later", title: "微积分", archivedAt: null, targetDate: "2026-12-02", learningMode: "exam" },
      { id: "deadline", title: "读讲义", archivedAt: null, targetDate: "2026-10-22", learningMode },
      { id: "archived", title: "旧考试", archivedAt: "2026-10-01", targetDate: "2026-10-23", learningMode: "exam" },
      { id: "past", title: "过去考试", archivedAt: null, targetDate: "2026-10-21", learningMode: "exam" },
      { id: "next", title: "线性代数", archivedAt: null, targetDate: "2026-10-23", learningMode: "exam" },
    ] as const;
    const state: TodayResumeState = { kind: "ready", courses: { status: "ready", items: [...courses] } };
    const sprints = (now: string) => deriveTodayActionCards(state, 0, { now: new Date(now), timeZone: "Asia/Shanghai" })
      .filter(card => card.kind === "sprint").map(card => card.href);
    expect(sprints("2026-10-22T08:00Z")).toEqual(["/opening/courses/next/exam"]);
    expect(sprints("2026-10-23T15:59Z")).toEqual(["/opening/courses/next/exam"]);
    expect(sprints("2026-10-23T16:00Z")).toEqual(["/opening/courses/later/exam"]);
    expect(sprints("2026-12-02T16:00Z")).toEqual([]);
  });

  it("keeps the saved page when courses are unavailable and never invents a due count", () => {
    expect(deriveTodayActionCards({ kind: "empty", courses: { status: "error" } })).toEqual([]);
    const state: TodayResumeState = { kind: "ready", continueItem: { conversationId: "chat", title: "向量张成", currentPage: 3 } };
    expect(deriveTodayActionCards(state)).toMatchObject([{ kind: "conversation", href: "/opening/agent?conversation=chat", meta: "读到第 3 页" }]);
    const activity = makeActivity({ courseId: COURSE_1 });
    expect(deriveTodayActionCards(state, 0, { activities: [activity] })[0]?.href).toBe(`/opening/courses/${COURSE_1}/study?activity=${activity.id}`);
  });

  it("keeps standalone course-free teaching activities (courseId: null) resumable even when the learner has zero courses", () => {
    const standalone = makeActivity({
      courseId: null,
      intentSummary: "今日主题学习",
    });

    const emptyCourseCards = deriveTodayActionCards(
      { kind: "empty", courses: { status: "ready", items: [] } },
      0,
      { activities: [standalone] },
    );
    expect(emptyCourseCards).toHaveLength(1);
    expect(emptyCourseCards[0]).toMatchObject({
      id: `activity-${standalone.id}`,
      kind: "course",
      title: "今日主题学习",
      ctaLabel: "继续学习",
      href: "/opening/today",
      standaloneActivityId: standalone.id,
      isPrimary: true,
      articleLabel: "继续学习",
    });

    const pausedWithCourses = deriveTodayActionCards(
      {
        kind: "ready",
        courses: {
          status: "ready",
          items: [{ id: COURSE_1, title: "线性代数", archivedAt: null }],
        },
      },
      0,
      { activities: [{ ...standalone, status: "paused" }] },
    );
    expect(pausedWithCourses[0]).toMatchObject({
      standaloneActivityId: standalone.id,
      ctaLabel: "继续学习",
      isPrimary: true,
    });
  });

  it("surfaces due 48h blind retests and <=8min skip-verified fast card within the 3-card cap", () => {
    const now = new Date("2026-12-13T12:00:00.000Z");
    const state: TodayResumeState = {
      kind: "ready",
      courses: { status: "ready", items: [{ id: COURSE_1, title: "考研高数", archivedAt: null }] },
    };
    const cards = deriveTodayActionCards(state, 10, {
      now,
      remainingMinutesToday: 8,
      redundantVerifiedCount: 3,
      dueRetests: [
        { id: "r-future", title: "未到期题", href: "/opening/practice?id=future", dueAtMs: now.getTime() + 60_000 },
        { id: "r-due", title: "408 快表淘汰", href: "/opening/practice?discipline=cs408", dueAtMs: now.getTime() - 1000 },
      ],
    });
    expect(cards).toHaveLength(3);
    expect(cards[0]?.isSession).toBe(false); // <=8min suppresses long review-first session chain
    expect(cards[1]).toMatchObject({ id: "due-blind-retest", title: "48h 盲测到期：408 快表淘汰", href: "/opening/practice?discipline=cs408" });
    expect(cards[2]).toMatchObject({ id: "time-save-skip-verified", kind: "suggestions", minutes: 8 });
  });
});
