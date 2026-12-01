import { describe, expect, it } from "vitest";
import type { TodayResumeState } from "../planning/today-read";
import { deriveTodayActionCards } from "./action-cards";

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

  it("caps real action cards strictly at 3 and preserves primary course study href", () => {
    const state: TodayResumeState = {
      kind: "ready",
      pendingReviews: { count: 2, href: "/opening/suggestions" },
      courses: {
        status: "ready",
        items: [
          {
            id: "11111111-1111-4111-8111-111111111111",
            title: "线性代数",
            archivedAt: null,
            targetDate: "2026-12-20",
            weeklyMinutes: 210,
          },
          {
            id: "22222222-2222-4222-8222-222222222222",
            title: "概率论",
            archivedAt: null,
            targetDate: "2026-12-28",
          },
          {
            id: "33333333-3333-4333-8333-333333333333",
            title: "数据结构",
            archivedAt: null,
          },
          {
            id: "44444444-4444-4444-8444-444444444444",
            title: "操作系统",
            archivedAt: null,
          },
        ],
      },
    };

    const cards = deriveTodayActionCards(state, 6);
    expect(cards).toHaveLength(3);
    expect(cards[0]).toMatchObject({
      isPrimary: true,
      articleLabel: "继续学习",
      title: "线性代数",
      ctaLabel: "开始学习",
      href: "/opening/courses/11111111-1111-4111-8111-111111111111/study",
      minutes: 30,
    });
    expect(cards[1]).toMatchObject({
      kind: "review",
      href: "/opening/review",
    });
    expect(cards[2]).toMatchObject({
      kind: "suggestions",
      href: "/opening/suggestions",
    });
  });

  it("includes sprint card for another dated course when no pending reviews exist", () => {
    const state: TodayResumeState = {
      kind: "ready",
      courses: {
        status: "ready",
        items: [
          {
            id: "11111111-1111-4111-8111-111111111111",
            title: "线性代数",
            archivedAt: null,
            weeklyMinutes: 180,
          },
          {
            id: "22222222-2222-4222-8222-222222222222",
            title: "微积分冲刺",
            archivedAt: null,
            targetDate: "2026-12-15",
          },
        ],
      },
    };

    const cards = deriveTodayActionCards(state, 0);
    expect(cards).toHaveLength(2);
    expect(cards[1]).toMatchObject({
      kind: "sprint",
      title: "微积分冲刺",
      href: "/opening/courses/22222222-2222-4222-8222-222222222222/exam",
    });
  });
});
