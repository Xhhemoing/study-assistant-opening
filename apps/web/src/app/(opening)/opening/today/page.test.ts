import { beforeEach, describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import OpeningTodayPage from "./page";
import TodayLoading from "./loading";
import { assistantEntry } from "../../../../features/opening/assistant/assistant-entry";
import { PracticeWorkbenchHost } from "../../../../features/opening/practice/practice-workbench-host";

const mocks = vi.hoisted(() => ({
  redirect: vi.fn(),
  cookies: vi.fn(),
}));
vi.mock("next/navigation", () => ({ redirect: mocks.redirect }));
vi.mock("next/headers", () => ({
  cookies: mocks.cookies,
  headers: async () => new Headers(),
}));

beforeEach(() => {
  vi.resetAllMocks();
  mocks.cookies.mockResolvedValue({ get: () => undefined });
});

describe("Today unified studio entry", () => {
  it.each([
    { conversation: "conversation-a", ai: "1", extra: ["first", "second"] },
    { source: "11111111-1111-4111-8111-111111111111", version: "0", page: "3", fragment: "α + β", returnTo: "/opening/library" },
    { courseId: "11111111-1111-4111-8111-111111111111" },
    { version: "2" },
    { attemptId: "bad" },
    { context: "none", conversation: "ignored" },
    { conversation: ["conversation-a", "conversation-b"], label: ["保留首项", "次项"] },
  ])("canonicalizes legacy assistant intent without mounting studio: %j", async query => {
    mocks.redirect.mockImplementation(() => { throw new Error("redirect"); });
    const params = new URLSearchParams();
    for (const [key, value] of Object.entries(query)) {
      if (Array.isArray(value)) value.forEach(item => params.append(key, item));
      else if (value !== undefined) params.append(key, value);
    }
    const expectedHref = `/opening/assistant?${params}`;
    const originalEntry = assistantEntry(expectedHref);
    expect(Boolean(originalEntry.conversation || originalEntry.context || originalEntry.error || originalEntry.fresh)).toBe(true);
    await expect(OpeningTodayPage({ searchParams: Promise.resolve(query) })).rejects.toThrow("redirect");
    expect(mocks.redirect).toHaveBeenCalledExactlyOnceWith(expectedHref);
    expect(assistantEntry(mocks.redirect.mock.calls[0][0])).toEqual(originalEntry);
    if (query.version === "2" || query.attemptId === "bad") expect(originalEntry.error).toContain("已停止发送");
  });

  it.each(["task", "focusTask"])("redirects %s ahead of assistant intent", async key => {
    mocks.redirect.mockImplementation(() => { throw new Error("redirect"); });
    await expect(OpeningTodayPage({ searchParams: Promise.resolve({ [key]: "task /1", conversation: "old" }) })).rejects.toThrow("redirect");
    expect(mocks.redirect).toHaveBeenCalledExactlyOnceWith("/opening/settings/planning?task=task%20%2F1");
  });

  it.each([{}, { ai: "1" }, { unrelated: "value" }])("mounts the unified PracticeWorkbenchHost for ordinary Today queries: %j", async query => {
    const result = await OpeningTodayPage({ searchParams: Promise.resolve(query) });
    expect(result.type).toBe(PracticeWorkbenchHost);
    expect(result.props).toMatchObject({
      entryMode: "today_task",
      initialNav: "today",
      initialStageMode: "study",
      initialCourseScope: "all",
    });
    expect(result.props.math1Curriculum).toBeDefined();
    expect(mocks.redirect).not.toHaveBeenCalled();
  });

  it("opens native sprint mode inside unified studio for ?mode=math1 and ?mode=cs408", async () => {
    const mathRes = await OpeningTodayPage({ searchParams: Promise.resolve({ mode: "math1" }) });
    expect(mathRes.type).toBe(PracticeWorkbenchHost);
    expect(mathRes.props).toMatchObject({
      initialStageMode: "sprint",
      initialCourseScope: "math",
    });

    const csRes = await OpeningTodayPage({ searchParams: Promise.resolve({ mode: "cs408" }) });
    expect(csRes.type).toBe(PracticeWorkbenchHost);
    expect(csRes.props).toMatchObject({
      initialStageMode: "sprint",
      initialCourseScope: "cs408",
    });
  });

  it("renders the pending start-page shell before the shared delayed loading announcement mounts", () => {
    const html = renderToStaticMarkup(createElement(TodayLoading));
    expect(html).toContain('aria-busy="true"');
    expect(html).toContain('aria-labelledby="today-loading-title"');
    expect(html).toMatch(/<h1\b[^>]*id="today-loading-title"[^>]*>开始<\/h1>/);
    expect(html).not.toContain('role="status"');
  });
});
