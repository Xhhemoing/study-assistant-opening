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

  const warmup = await PublicTryPage({ searchParams: Promise.resolve({}) });
  expect(warmup.props.authenticated).toBe(true);
});
