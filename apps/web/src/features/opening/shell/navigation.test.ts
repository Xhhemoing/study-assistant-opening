import { describe, expect, it } from "vitest";
import { legacyOpeningRedirectPath } from "../../../middleware";
import { navigationIsActive, openingNavigation } from "./navigation";

describe("workspace navigation", () => {
  it("has exactly the three equal top-level destinations in order", () => {
    expect(openingNavigation().map(item => [item.href, item.label, item.icon, item.group])).toEqual([
      ["/opening/today", "目标学习", "start", "core"],
      ["/opening/agent", "自由探索", "assistant", "core"],
      ["/opening/library", "笔记与知识库", "library", "core"],
    ]);
    expect(openingNavigation({ locale: "en" }).map(item => [item.href, item.label, item.icon, item.group])).toEqual([
      ["/opening/today", "Goal study", "start", "core"],
      ["/opening/agent", "Explore", "assistant", "core"],
      ["/opening/library", "Library", "library", "core"],
    ]);
  });
  it.each([
    ["/opening/today", "/opening/today"],
    ["/opening/courses", "/opening/today"],
    ["/opening/courses/course-a/study", "/opening/today"],
    ["/opening/courses/course-a?mode=sprint", "/opening/today"],
    ["/opening/review", "/opening/today"],
    ["/opening/review?tab=cards", "/opening/today"],
    ["/opening/cards", "/opening/today"],
    ["/opening/cards/session", "/opening/today"],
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
    expect(navigationIsActive("/opening/today", "/opening/coursesx")).toBe(false);
    expect(navigationIsActive("/opening/today", "/opening/cardsx")).toBe(false);
    expect(navigationIsActive("/opening/library", "/opening/mapx")).toBe(false);
    expect(navigationIsActive("/opening/today", "/opening/cards")).toBe(true);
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
    expect(legacyOpeningRedirectPath("/learn/review")).toBe("/opening/cards");
    expect(legacyOpeningRedirectPath("/learn/review/abc")).toBe("/opening/cards");
    expect(legacyOpeningRedirectPath("/learn/practice/123")).toBe("/opening/today");
    expect(legacyOpeningRedirectPath("/learn/goals/new")).toBe("/opening/today");
    expect(legacyOpeningRedirectPath("/learn/exams")).toBe("/opening/today");
    expect(legacyOpeningRedirectPath("/learn/marketplace")).toBe("/opening/today");
    expect(legacyOpeningRedirectPath("/learn/courses/123")).toBe("/opening/courses/123");
  });
});
