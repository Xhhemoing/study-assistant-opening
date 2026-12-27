import { describe, expect, it } from "vitest";
import { legacyOpeningRedirectPath } from "../../../middleware";
import { navigationIsActive, openingNavigation } from "./navigation";

describe("workspace navigation", () => {
  it("has the five equal top-level destinations in order", () => {
    expect(openingNavigation().map(item => [item.href, item.label, item.icon, item.group])).toEqual([
      ["/opening/today", "今日", "start", "core"],
      ["/opening/courses", "课程", "courses", "core"],
      ["/opening/agent", "AI 助手", "assistant", "core"],
      ["/opening/library", "资料库", "library", "core"],
      ["/opening/review", "复习", "review", "core"],
    ]);
    expect(openingNavigation({ locale: "en" }).map(item => [item.href, item.label, item.icon, item.group])).toEqual([
      ["/opening/today", "Today", "start", "core"],
      ["/opening/courses", "Courses", "courses", "core"],
      ["/opening/agent", "Assistant", "assistant", "core"],
      ["/opening/library", "Library", "library", "core"],
      ["/opening/review", "Review", "review", "core"],
    ]);
  });
  it.each([
    ["/opening/today", "/opening/today"],
    ["/opening/courses", "/opening/courses"],
    ["/opening/courses/course-a/study", "/opening/courses"],
    ["/opening/courses/course-a?mode=sprint", "/opening/courses"],
    ["/opening/review", "/opening/review"],
    ["/opening/review?tab=cards", "/opening/review"],
    ["/opening/cards", "/opening/review"],
    ["/opening/cards/session", "/opening/review"],
    ["/opening/sprint", "/opening/today"],
    ["/opening/practice", "/opening/today"],
    ["/opening/practice/item-1", "/opening/today"],
    ["/opening/agent", "/opening/agent"],
    ["/opening/agent/thread", "/opening/agent"],
    ["/opening/assistant", "/opening/agent"],
    ["/opening/suggestions", "/opening/agent"],
    ["/opening/library", "/opening/library"],
    ["/opening/library/doc-1", "/opening/library"],
    ["/opening/map", "/opening/library"],
    ["/opening/map?context=course&id=course/10000000-0000-4000-8000-000000000001", "/opening/library"],
    ["/opening/search", "/opening/library"],
  ])("keeps one owner for %s", (pathname, expected) => {
    expect(openingNavigation().filter(item => navigationIsActive(item.href, pathname)).map(item => item.href)).toEqual([expected]);
  });
  it("keeps route boundaries and settings activation intact", () => {
    expect(navigationIsActive("/opening/courses", "/opening/coursesx")).toBe(false);
    expect(navigationIsActive("/opening/review", "/opening/cardsx")).toBe(false);
    expect(navigationIsActive("/opening/library", "/opening/mapx")).toBe(false);
    expect(navigationIsActive("/opening/review", "/opening/cards")).toBe(true);
    expect(navigationIsActive("/opening/today", "/learn/courses/123")).toBe(false);
    expect(navigationIsActive("/opening/settings/connections", "/opening/settings/connections")).toBe(true);
  });
  it("redirects legacy explore and nested preview pages", () => {
    expect(legacyOpeningRedirectPath("/explore")).toBe("/opening/agent");
    expect(legacyOpeningRedirectPath("/explore/thread-1")).toBe("/opening/agent");
    expect(legacyOpeningRedirectPath("/preview/notion-import")).toBe("/opening/today");
    expect(legacyOpeningRedirectPath("/preview/notion-import/detail")).toBe("/opening/today");
    expect(legacyOpeningRedirectPath("/preview-old")).toBeNull();
    expect(legacyOpeningRedirectPath("/learn/courses/123")).toBe("/opening/courses/123");
  });
  it("redirects nested mock learning entries and preserves legacy course identities", () => {
    expect(legacyOpeningRedirectPath("/learn/review")).toBe("/opening/review");
    expect(legacyOpeningRedirectPath("/learn/review/abc")).toBe("/opening/review");
    expect(legacyOpeningRedirectPath("/learn/practice/123")).toBe("/opening/practice");
    expect(legacyOpeningRedirectPath("/learn/goals/new")).toBe("/opening/today");
    expect(legacyOpeningRedirectPath("/learn/exams")).toBe("/opening/today");
    expect(legacyOpeningRedirectPath("/learn/marketplace")).toBe("/opening/today");
    expect(legacyOpeningRedirectPath("/learn/courses/123")).toBe("/opening/courses/123");
  });
});
