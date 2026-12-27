import { beforeEach, describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

const mocks = vi.hoisted(() => ({
  redirect: vi.fn((url: string) => {
    throw new Error(`REDIRECT:${url}`);
  }),
  loadTodayPage: vi.fn(),
  isTeachingCompilerEnabled: vi.fn(() => true),
}));

vi.mock("next/navigation", () => ({ redirect: mocks.redirect }));
vi.mock("@aistudy/ai", () => ({ isTeachingCompilerEnabled: mocks.isTeachingCompilerEnabled }));
vi.mock("../../../../features/opening/planning/load-today-page", () => ({
  loadTodayPage: mocks.loadTodayPage,
}));

import OpeningTodayPage from "./page";
import TodayLoading from "./loading";
import { assistantEntry } from "../../../../features/opening/assistant/assistant-entry";
import { TodayDashboard } from "../../../../features/opening/planning/today-dashboard";

beforeEach(() => {
  vi.clearAllMocks();
  mocks.loadTodayPage.mockResolvedValue({
    state: {
      kind: "ready",
      courses: {
        status: "ready",
        items: [
          {
            id: "11111111-1111-4111-8111-111111111111",
            title: "操作系统原理与实践",
            slug: "os",
            description: "",
            createdAt: "2026-12-01",
            updatedAt: "2026-12-16",
          },
        ],
      },
    },
    timeZone: "Asia/Shanghai",
  });
});

describe("Today general-purpose home entry", () => {
  it.each([
    { conversation: "conversation-a", ai: "1", extra: ["first", "second"] },
    { source: "11111111-1111-4111-8111-111111111111", version: "0", page: "3", fragment: "α + β", returnTo: "/opening/library" },
    { courseId: "11111111-1111-4111-8111-111111111111" },
    { version: "2" },
    { attemptId: "bad" },
    { context: "none", conversation: "ignored" },
    { conversation: ["conversation-a", "conversation-b"], label: ["保留首项", "次项"] },
  ])("canonicalizes legacy assistant intent without mounting dashboard: %j", async query => {
    const params = new URLSearchParams();
    for (const [key, value] of Object.entries(query)) {
      if (Array.isArray(value)) value.forEach(item => params.append(key, item));
      else if (value !== undefined) params.append(key, value);
    }
    const expectedHref = `/opening/agent?${params}`;
    const originalEntry = assistantEntry(expectedHref);
    expect(Boolean(originalEntry.conversation || originalEntry.context || originalEntry.error || originalEntry.fresh)).toBe(true);
    await expect(OpeningTodayPage({ searchParams: Promise.resolve(query) })).rejects.toThrow(`REDIRECT:${expectedHref}`);
    expect(mocks.redirect).toHaveBeenCalledExactlyOnceWith(expectedHref);
    expect(assistantEntry(mocks.redirect.mock.calls[0]![0])).toEqual(originalEntry);
    if (query.version === "2" || query.attemptId === "bad") expect(originalEntry.error).toContain("已停止发送");
  });

  it.each(["task", "focusTask"])("redirects %s ahead of assistant intent", async key => {
    await expect(OpeningTodayPage({ searchParams: Promise.resolve({ [key]: "task /1", conversation: "old" }) })).rejects.toThrow(
      "REDIRECT:/opening/settings/learning?planning=1&task=task%20%2F1",
    );
    expect(mocks.redirect).toHaveBeenCalledExactlyOnceWith("/opening/settings/learning?planning=1&task=task%20%2F1");
  });

  it.each([{}, { unrelated: "value" }])(
    "mounts TodayDashboard with the learner's real custom courses instead of hardcoded Math/408 studio: %j",
    async query => {
      const result = await OpeningTodayPage({ searchParams: Promise.resolve(query) });
      expect(result.type).toBe(TodayDashboard);
      const html = renderToStaticMarkup(result);
      expect(html).toContain("操作系统原理与实践");
      expect(html).toContain('href="/opening/practice"');
      expect(html).toContain('href="/opening/practice?discipline=math"');
      expect(html).toContain('href="/opening/practice?discipline=cs408"');
      expect(html).not.toContain("专项闭卷排错演武台");
      expect(html).not.toContain('data-testid="course-scope-switcher"');
      expect(mocks.redirect).not.toHaveBeenCalled();
    },
  );

  it.each([
    [{ ai: "1" }, "/opening/agent?ai=1"],
    [{ mode: "math1", lang: "en", sync: "course-22" }, "/opening/practice?lang=en&sync=course-22"],
    [{ mode: "math1" }, "/opening/practice?discipline=math"],
    [{ mode: "sprint" }, "/opening/practice?discipline=math"],
    [{ mode: "cs408" }, "/opening/practice?discipline=cs408"],
  ])("redirects legacy sprint deep-link %j cleanly to %s", async (query, expected) => {
    await expect(OpeningTodayPage({ searchParams: Promise.resolve(query) })).rejects.toThrow(`REDIRECT:${expected}`);
    expect(mocks.redirect).toHaveBeenCalledExactlyOnceWith(expected);
  });

  it("renders the pending start-page shell before the shared delayed loading announcement mounts", () => {
    const html = renderToStaticMarkup(createElement(TodayLoading));
    expect(html).toContain('aria-busy="true"');
    expect(html).toContain('aria-labelledby="today-loading-title"');
    expect(html).toMatch(/<h1\b[^>]*id="today-loading-title"[^>]*>开始<\/h1>/);
    expect(html).not.toContain('role="status"');
  });
});
