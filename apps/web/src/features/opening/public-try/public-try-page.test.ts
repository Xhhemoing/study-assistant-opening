import { isValidElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, expect, it, vi } from "vitest";

const authMocks = vi.hoisted(() => ({
  authenticated: false,
  redirect: vi.fn((target: string) => {
    throw new Error(`REDIRECT:${target}`);
  }),
}));

vi.mock("next/headers", async importOriginal => {
  const actual = await importOriginal<typeof import("next/headers")>();
  return {
    ...actual,
    headers: async () => {
      if (!authMocks.authenticated) throw new Error("outside request scope");
      return new Headers();
    },
  };
});

vi.mock("next/navigation", async importOriginal => {
  const actual = await importOriginal<typeof import("next/navigation")>();
  return { ...actual, redirect: authMocks.redirect };
});

vi.mock("../../../server/runtime", () => ({ getAuthRuntime: () => ({}) }));
vi.mock("../../auth/service", () => ({
  resolvePrincipal: async () => (authMocks.authenticated ? { userId: "u1", workspaceId: "w1" } : null),
}));

import PublicTryPage, { dynamic as tryDynamic } from "../../../app/try/page";
import { TryContinuationRedeem } from "./try-continuation-redeem";

afterEach(() => {
  authMocks.authenticated = false;
  authMocks.redirect.mockClear();
  vi.unstubAllEnvs();
});

const pageProps = { searchParams: Promise.resolve({}) };

it("serves an anonymous challenge with the controlled account entry", async () => {
  vi.stubEnv("OPENING_PUBLIC_TRY", "1");
  vi.stubEnv("OPENING_RELEASE", "1");
  expect((await PublicTryPage(pageProps)).props.entry).toBe("/login");
  vi.stubEnv("OPENING_RELEASE", "0");
  expect((await PublicTryPage(pageProps)).props.entry).toBe("/register");
});

it("forwards valid ?lang=en&challenge=<id> deep-link params and ignores invalid ones", async () => {
  vi.stubEnv("OPENING_PUBLIC_TRY", "1");
  vi.stubEnv("OPENING_RELEASE", "0");
  const deepLinked = await PublicTryPage({ searchParams: Promise.resolve({ lang: "en", challenge: "os_vm_tlb" }) });
  expect(deepLinked.props).toMatchObject({ entry: "/register", initialLocale: "en", initialChallengeId: "os_vm_tlb" });

  const invalid = await PublicTryPage({ searchParams: Promise.resolve({ lang: "fr", challenge: "unknown" }) });
  expect(invalid.props).toMatchObject({ entry: "/register", initialLocale: "zh", initialChallengeId: undefined });
});

it("preserves the post-auth continuation view for 408 challenges and supports English continuation", async () => {
  vi.stubEnv("OPENING_PUBLIC_TRY", "1");
  const element = await PublicTryPage({
    searchParams: Promise.resolve({ from: "try", challenge: "os_deadlock", step: "1", continued: "register", lang: "en" }),
  });
  const html = renderToStaticMarkup(element);
  expect(html).toContain("Pick up where you left off");
  expect(html).toContain("Available = 2");
  expect(html).toContain("Step 3");
  expect(html).toContain('href="/onboarding"');

  const children = (element.props as { children: ReactNode[] }).children;
  const redeemIndex = children.findIndex(child => isValidElement(child) && child.type === TryContinuationRedeem);
  expect(redeemIndex).toBe(4);
  const redeemNode = children[redeemIndex];
  expect(isValidElement(redeemNode) && redeemNode.props).toEqual({
    challenge: "os_deadlock",
    step: 1,
    locale: "en",
  });
});

it("mounts TryContinuationRedeem on login continuation with Chinese locale", async () => {
  vi.stubEnv("OPENING_PUBLIC_TRY", "1");
  const element = await PublicTryPage({
    searchParams: Promise.resolve({ from: "try", challenge: "limit", step: "0", continued: "login" }),
  });
  const children = (element.props as { children: ReactNode[] }).children;
  const redeemNode = children.find(child => isValidElement(child) && child.type === TryContinuationRedeem);
  expect(isValidElement(redeemNode) && redeemNode.props).toEqual({
    challenge: "limit",
    step: 0,
    locale: "zh",
  });
});

it("renders a calm login fallback page instead of 404 when the challenge is disabled", async () => {
  expect(tryDynamic).toBe("force-dynamic");
  vi.stubEnv("OPENING_PUBLIC_TRY", "0");
  const element = await PublicTryPage(pageProps);
  const html = renderToStaticMarkup(element);

  expect(html).toContain("公开体验挑战暂未开放");
  expect(html).toContain("当前环境已关闭免登录挑战入口，你可以直接登录进入完整学习空间。");
  expect(html).toContain('href="/login"');
  expect(html).toContain("登录进入学习空间");
});

it("redirects logged-in learners away from the guest /try?studio=1 5-tab clone into canonical /opening routes", async () => {
  vi.stubEnv("OPENING_PUBLIC_TRY", "1");
  authMocks.authenticated = true;

  await expect(PublicTryPage({ searchParams: Promise.resolve({ studio: "1", tab: "explore" }) })).rejects.toThrow(
    "REDIRECT:/opening/courses",
  );
  await expect(PublicTryPage({ searchParams: Promise.resolve({ studio: "1" }) })).rejects.toThrow(
    "REDIRECT:/opening/practice",
  );
  await expect(PublicTryPage({ searchParams: Promise.resolve({ studio: "1", import: "1", lang: "en" }) })).rejects.toThrow(
    "REDIRECT:/opening/practice?import=1&lang=en",
  );

  await expect(PublicTryPage(pageProps)).rejects.toThrow("REDIRECT:/opening/practice?import=1");
  await expect(PublicTryPage({ searchParams: Promise.resolve({ view: "warmup" }) }))
    .rejects.toThrow("REDIRECT:/opening/practice?view=warmup");
  authMocks.authenticated = false;
  for (const params of [{}, { lang: "en" }]) {
    const guest = await PublicTryPage({ searchParams: Promise.resolve(params) });
    expect(guest.props).toMatchObject({ gauntletViewMode: "gauntlet", initialStageMode: "study", useHeavyStudio: false });
    expect(renderToStaticMarkup(guest)).toContain('name="gauntlet-step"');
  }
  for (const params of [{ import: "1" }, { studio: "1", import: "1" }, { studio: "1" }]) {
    const guest = await PublicTryPage({ searchParams: Promise.resolve(params) });
    expect(guest.props).toMatchObject({ initialStageMode: "import", useHeavyStudio: false });
    const desk = renderToStaticMarkup(guest);
    expect(desk).toContain('data-testid="handout-desk"');
    expect(desk).toContain("我的书桌");
    expect(desk).toContain('data-testid="try-studio-auth-link"');
    expect(desk).not.toMatch(/今天想练什么|其他学习方式|data-testid="public-top-bar"/);
    expect(desk).toContain("试练两题");
  }
});

it("routes every old menu to the real destination and preserves exercise, source and language", async () => {
  vi.stubEnv("OPENING_PUBLIC_TRY", "1");
  for (const authenticated of [false, true]) {
    authMocks.authenticated = authenticated;
    for (const [tab, path] of Object.entries({ today: "today", explore: "courses", agent: "agent", library: "library", review: "review", mindmap: "map" })) {
      await expect(PublicTryPage({ searchParams: Promise.resolve({ studio: "1", tab, lang: "en" }) }))
        .rejects.toThrow(new RegExp("^REDIRECT:/opening/" + path + "\\?lang=en$"));
    }
  }
  const query = { tab: "agent", source: "source-a", page: "3", version: "2", conversation: "chat" };
  await expect(PublicTryPage({ searchParams: Promise.resolve(query) }))
    .rejects.toThrow("REDIRECT:/opening/agent?source=source-a&page=3&version=2&conversation=chat");
  await expect(PublicTryPage({ searchParams: Promise.resolve({ mode: "math1", lang: "en", sync: "course-22" }) }))
    .rejects.toThrow("REDIRECT:/opening/practice?lang=en&sync=course-22");
  await expect(PublicTryPage({ searchParams: Promise.resolve({ mode: "cs408", lang: "en" }) }))
    .rejects.toThrow("REDIRECT:/opening/practice?discipline=cs408&lang=en");
  await expect(PublicTryPage({ searchParams: Promise.resolve({ mode: "sprint", view: "report" }) }))
    .rejects.toThrow("REDIRECT:/opening/practice");
  authMocks.authenticated = false;
  const practice = await PublicTryPage({ searchParams: Promise.resolve({ mode: "cs408" }) });
  expect(practice.props).toMatchObject({ initialCourseScope: "cs408", initialStageMode: "sprint" });
});

it("opens the same closed-book exercise after following an English guest bookmark into the workspace", async () => {
  vi.stubEnv("OPENING_PUBLIC_TRY", "1");
  const searchParams = Promise.resolve({ tab: "workbench", lang: "en" });
  const guest = await PublicTryPage({ searchParams });
  expect(guest.props.useHeavyStudio).toBe(true);
  authMocks.authenticated = true;
  await expect(PublicTryPage({ searchParams })).rejects.toThrow("REDIRECT:/opening/practice?view=closed-book&lang=en");
  const target = new URL(authMocks.redirect.mock.calls[0]![0], "https://study.invalid");
  const { default: PracticePage } = await import("../../../app/(opening)/opening/practice/page");
  const page = await PracticePage({ searchParams: Promise.resolve(Object.fromEntries(target.searchParams)) });
  expect(page.props).toMatchObject({ initialView: "closed-book", initialStageMode: "study", initialLocale: "en" });
  expect(page.props.initialProblem.problemId).toBe(guest.props.initialProblem.problemId);
  const drill = (problem: string) => PracticePage({ searchParams: Promise.resolve({ view: "closed-book", problem, lang: "en" }) });
  expect((await drill("cs408_tcp_7")).props).toMatchObject({
    initialCourseScope: "cs408", initialProblem: { subject: "cs408_tcp", problemId: "cs408_tcp_7" },
  });
  expect(renderToStaticMarkup(await drill("cs408_tcp_4321"))).toContain("This exercise link is invalid");
  const oldLink = (problem: string) => PublicTryPage({ searchParams: Promise.resolve({ tab: "workbench", lang: "en", problem }) });
  await expect(oldLink("cs408_tcp_7")).rejects.toThrow("REDIRECT:/opening/practice?view=closed-book&problem=cs408_tcp_7&lang=en");
  authMocks.authenticated = false;
  expect((await oldLink("cs408_tcp_7")).props.initialProblem).toMatchObject({ subject: "cs408_tcp", problemId: "cs408_tcp_7" });
  expect(renderToStaticMarkup(await oldLink("cs408_tcp_4321"))).toContain("This exercise link is invalid");
});
