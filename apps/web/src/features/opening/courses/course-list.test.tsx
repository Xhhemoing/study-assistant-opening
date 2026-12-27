// @vitest-environment jsdom
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { DEFAULT_OPENING_ADAPTIVE_PREFS, type CourseGoal } from "@aistudy/contracts";
import type { CourseSummary } from "./course-model";
vi.mock("../v3/motion/view-transition", () => ({ TransitionLink: ({ href, children, className }: { href: string; children: ReactNode; className?: string }) => <a href={href} className={className}>{children}</a> }));
import { CourseList } from "./course-list";
import { legacyOpeningRedirectPath } from "../../../middleware";
import { resetOpeningLocale, setOpeningLocale } from "../opening-copy";

const id = "11111111-1111-4111-8111-111111111111";
const archivedId = "22222222-2222-4222-8222-222222222222";
const course: CourseSummary = { id, title: "进行中数学", slug: "math", description: "", createdAt: "2026-10-15", updatedAt: "2026-10-15" };
const archived = { ...course, id: archivedId, title: "归档物理", archivedAt: "2026-10-15" };
const exam: CourseGoal = { targetDate: "2026-11-01", weeklyMinutes: 120, learningMode: "exam" };
const prefs = (goal: CourseGoal | null = exam, invalidStoredPrefs = false) => ({ prefs: { ...DEFAULT_OPENING_ADAPTIVE_PREFS, courseGoals: goal ? { [id]: goal, [archivedId]: goal } : {} }, saved: true, invalidStoredPrefs });
let host: HTMLDivElement, root: Root;
let courses: CourseSummary[];
let readPrefs: () => Promise<Response>;
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  courses = [course, archived]; readPrefs = async () => Response.json(prefs());
  vi.stubGlobal("fetch", vi.fn(async (url: string) => url === "/api/opening/adaptive-planning" ? readPrefs() : Response.json({ courses })));
  host = document.createElement("div"); document.body.append(host); root = createRoot(host);
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); resetOpeningLocale(); vi.unstubAllGlobals(); });
const render = async () => { await act(async () => root.render(<CourseList />)); };
const button = (text: string) => [...host.querySelectorAll<HTMLButtonElement>("button")].find(item => item.textContent === text)!;
const sprint = () => host.querySelector<HTMLAnchorElement>('a[href^="/opening/sprint?"]');
const prefReads = () => vi.mocked(fetch).mock.calls.filter(call => call[0] === "/api/opening/adaptive-planning");

it("keeps course creation and cartridges workbench inside the Opening route", async () => {
  await render();
  expect(host.querySelector('a[href="/opening/courses/new"]')).not.toBeNull();
  expect(host.querySelector('a[href="/opening/courses/cartridges"]')?.textContent).toContain("专项练习");
  expect(host.querySelector('a[href="/learn/courses/new"]')).toBeNull();
});

it("clears an unmatched search and restores courses in the current category", async () => {
  await render();
  await act(async () => button("已归档").click());
  const input = host.querySelector<HTMLInputElement>('[aria-label="搜索课程"]')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "没有这个课程");
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  expect(host.textContent).toContain("没有匹配的课程");
  await act(async () => button("清空搜索").click());
  expect(host.textContent).toContain("归档物理");
  expect(host.textContent).not.toContain("进行中数学");
  expect(sprint()).toBeNull();
});

it("keeps the first-course action and zero-upload starter shortcuts for an empty Opening workspace", async () => {
  courses = [];
  await render();
  expect(host.textContent).toContain("创建第一门课程");
  expect(host.textContent).not.toContain("清空搜索");
  expect(host.querySelector('a[href="/opening/courses/cartridges/stack-408"]')?.textContent).toBe("408 交互工作台");
  expect(
    Array.from(host.querySelectorAll<HTMLAnchorElement>('a[href="/opening/practice"]')).some(
      link => link.textContent === "用自己的题练习",
    ),
  ).toBe(true);
  expect(host.querySelector('a[href^="/try"]')).toBeNull();
  expect(host.querySelector('a[href="/opening/practice?view=warmup"]')?.textContent).toBe("三题热身");

  await act(async () => { setOpeningLocale("en"); });
  expect(host.querySelector('a[href="/opening/courses/cartridges/stack-408"]')?.textContent).toBe("408 Interactive Lab");
  expect(
    Array.from(host.querySelectorAll<HTMLAnchorElement>('a[href="/opening/practice"]')).some(
      link => link.textContent === "Practice with my questions",
    ),
  ).toBe(true);
  expect(host.querySelector('a[href="/opening/practice?view=warmup&lang=en"]')?.textContent).toBe("Three-question warmup");
});

it("opens the same new course action from an old empty library of courses", async () => {
  courses = [];
  await render();
  const target = legacyOpeningRedirectPath("/learn/courses/new");
  expect(target).toBe("/opening/courses/new");
  expect(host.querySelectorAll(`a[href="${target}"]`)).toHaveLength(2);
  expect(host.querySelector('a[href^="/learn/"]')).toBeNull();
});

it("offers a directly visible canonical sprint link in both layouts", async () => {
  await render();
  expect(sprint()?.getAttribute("href")).toBe(`/opening/sprint?courseId=${id}`);
  expect(sprint()?.textContent).toBe("考前冲刺");
  expect(sprint()?.parentElement?.closest("a")).toBeNull();
  expect(sprint()?.closest("details, [hidden]")).toBeNull();
  await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="卡片视图"]')!.click());
  expect(sprint()?.getAttribute("href")).toBe(`/opening/sprint?courseId=${id}`);
  expect(sprint()?.closest("details, [hidden]")).toBeNull();
});

it.each([
  { ...exam, learningMode: "auto" as const },
  { ...exam, learningMode: "understand" as const },
  { targetDate: exam.targetDate, weeklyMinutes: 120 },
  { ...exam, targetDate: null },
  null,
])("keeps sprint reachable regardless of course goal mode or date", async goal => {
  readPrefs = async () => Response.json(prefs(goal));
  await render();
  expect(sprint()?.getAttribute("href")).toBe(`/opening/sprint?courseId=${id}`);
  expect(sprint()?.closest("details, [hidden]")).toBeNull();
  expect(host.querySelector('a[href="/opening/courses/' + id + '"]')).not.toBeNull();
});

it.each(["pending", "invalid", "failure", "malformed"])("keeps sprint reachable when goal preferences are %s", async kind => {
  readPrefs = kind === "pending" ? () => new Promise(() => {}) : kind === "failure" ? async () => { throw new Error("offline"); }
    : async () => Response.json(kind === "invalid" ? prefs(exam, true) : { prefs: "broken" });
  await render();
  expect(sprint()?.getAttribute("href")).toBe(`/opening/sprint?courseId=${id}`);
  expect(sprint()?.closest("details, [hidden]")).toBeNull();
  expect(host.textContent).toContain("进行中数学");
});

it("uses the same course and sprint destination as an old bookmark, without a preference lookup", async () => {
  await render();
  expect(prefReads()).toHaveLength(0);
  expect(sprint()?.getAttribute("href")).toBe(`/opening/sprint?courseId=${id}`);
  const target = legacyOpeningRedirectPath(`/learn/courses/${id}`);
  expect(target).toBe(`/opening/courses/${id}`);
  expect(host.querySelector(`a[href="${target}"]`)).not.toBeNull();
  expect(host.querySelector('a[href^="/learn/"]')).toBeNull();
});

it("removes sprint actions for archived courses and restores them when returning", async () => {
  await render();
  expect(sprint()).not.toBeNull();
  await act(async () => button("已归档").click());
  expect(sprint()).toBeNull();
  await act(async () => button("进行中").click());
  expect(sprint()?.getAttribute("href")).toBe(`/opening/sprint?courseId=${id}`);
});

it("updates course list header and Practice sets action in English", async () => {
  await render();
  await act(async () => { setOpeningLocale("en"); });
  expect(host.querySelector("h1")?.textContent).toBe("Courses");
  expect(host.querySelector('a[href="/opening/courses/cartridges"]')?.textContent).toContain("Practice sets");
  expect(host.querySelector('a[href="/opening/courses/new"]')?.textContent).toContain("New course");
});
