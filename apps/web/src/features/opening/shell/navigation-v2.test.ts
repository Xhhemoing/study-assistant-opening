import { describe, expect, it } from "vitest";
import { navigationIsActive, openingNavigation } from "./navigation";

const options = { studySessionV2: true };

describe("study session V2 navigation decoupling", () => {
  it("keeps the constant five equal entries regardless of studySessionV2", () => {
    const expected = [
      ["/opening/today", "今日", "start", "core"],
      ["/opening/courses", "课程", "courses", "core"],
      ["/opening/review", "复习", "review", "core"],
      ["/opening/library", "资料库", "library", "core"],
      ["/opening/agent", "AI 助手", "assistant", "core"],
    ];
    expect(openingNavigation(options).map(item => [item.href, item.label, item.icon, item.group])).toEqual(expected);
    expect(openingNavigation({ studySessionV2: false }).map(item => [item.href, item.label, item.icon, item.group])).toEqual(expected);
  });

  it.each([
    ["/opening/today", "/opening/today"],
    ["/opening/review", "/opening/review"],
    ["/opening/review/session?tab=cards", "/opening/review"],
    ["/opening/cards", "/opening/review"],
    ["/opening/cards/session", "/opening/review"],
    ["/opening/practice", "/opening/today"],
    ["/opening/sprint", "/opening/today"],
    ["/opening/courses", "/opening/courses"],
    ["/opening/courses/course-a", "/opening/courses"],
    ["/opening/courses/course-a/study?mode=sprint", "/opening/courses"],
    ["/opening/agent", "/opening/agent"],
    ["/opening/assistant", "/opening/agent"],
    ["/opening/suggestions", "/opening/agent"],
    ["/opening/library", "/opening/library"],
    ["/opening/library/doc-a", "/opening/library"],
    ["/opening/map", "/opening/library"],
    ["/opening/map?context=course&id=course/10000000-0000-4000-8000-000000000001", "/opening/library"],
    ["/opening/search", "/opening/library"],
  ])("selects one owner for %s", (pathname, expected) => {
    expect(openingNavigation(options).filter(item => navigationIsActive(item.href, pathname, "", options)).map(item => item.href)).toEqual([expected]);
  });

  it.each(["/opening/coursesx", "/opening/reviewx", "/opening/cardsx", "/opening/practicex", "/opening/searchx", "/opening/mapx", "/opening/settings"])("does not select a core destination for %s", pathname => {
    expect(openingNavigation(options).filter(item => navigationIsActive(item.href, pathname, "", options))).toEqual([]);
  });

  it("produces identical navigation and activation with studySessionV2 true or false", () => {
    expect(openingNavigation({ studySessionV2: true })).toEqual(openingNavigation({ studySessionV2: false }));
    for (const pathname of ["/opening/courses/course-a", "/opening/review", "/opening/cards", "/opening/practice", "/opening/agent", "/opening/assistant", "/opening/suggestions", "/opening/search"]) {
      for (const item of openingNavigation()) {
        expect(navigationIsActive(item.href, pathname, "", { studySessionV2: true })).toBe(navigationIsActive(item.href, pathname, "", { studySessionV2: false }));
      }
    }
  });
});
