// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import LoginPage from "../../app/login/page";
import RegisterPage from "../../app/register/page";
import { OPENING_LOCALE_STORAGE_KEY, readOpeningLocale, resetOpeningLocale } from "../opening/opening-copy";
import { buildAuthLocaleHref, parseAuthLocale } from "./auth-copy";
import { AuthForm } from "./auth-form";
import {
  ADULT_CONFIRMATION_ERROR,
  authServerErrorMessage,
  validateLoginInput,
  validateRegisterInput,
} from "./auth-form-model";

const { replace, refresh } = vi.hoisted(() => ({ replace: vi.fn(), refresh: vi.fn() }));
vi.mock("next/navigation", async original => ({
  ...await original<typeof import("next/navigation")>(),
  useRouter: () => ({ replace, refresh }),
}));

const CJK_RE = /[\u4e00-\u9fff]/;

function assertNoUnexpectedCjk(text: string) {
  const withoutToggle = text.replaceAll("中文", "");
  expect(withoutToggle).not.toMatch(CJK_RE);
}

describe("auth locale helpers & model localization", () => {
  it("parses auth locale strictly from string or array params", () => {
    expect(parseAuthLocale("en")).toBe("en");
    expect(parseAuthLocale(["en", "zh"])).toBe("en");
    expect(parseAuthLocale("zh")).toBe("zh");
    expect(parseAuthLocale(["zh", "en"])).toBe("zh");
    expect(parseAuthLocale("fr")).toBe("zh");
    expect(parseAuthLocale(undefined)).toBe("zh");
  });

  it("builds clean auth hrefs preserving tryContext or safe returnTo", () => {
    expect(buildAuthLocaleHref("/login", { locale: "zh" })).toBe("/login");
    expect(buildAuthLocaleHref("/register", { locale: "en" })).toBe("/register?lang=en");
    expect(buildAuthLocaleHref("/login", { locale: "zh", includeDefaultZh: true })).toBe("/login?lang=zh");
    expect(buildAuthLocaleHref("/login", { returnTo: "/library?course=c1#note", locale: "en" }))
      .toBe("/login?returnTo=%2Flibrary%3Fcourse%3Dc1%23note&lang=en");
    expect(buildAuthLocaleHref("/login", { returnTo: "https://evil.example", locale: "en" }))
      .toBe("/login?lang=en");
    expect(buildAuthLocaleHref("/register", { tryContext: { challenge: "matrix", step: 1 }, locale: "en" }))
      .toBe("/register?from=try&challenge=matrix&step=1&lang=en");
    expect(buildAuthLocaleHref("/register", { tryContext: { challenge: "matrix", step: 1 }, locale: "zh" }))
      .toBe("/register?from=try&challenge=matrix&step=1");
  });

  it("keeps zh defaults unchanged and localizes validation and server errors in en", () => {
    expect(validateLoginInput({ email: "bad", password: "" })).toEqual({
      email: "请输入有效的邮箱地址",
      password: "请输入密码",
    });
    expect(validateLoginInput({ email: "bad", password: "" }, "en")).toEqual({
      email: "Please enter a valid email address",
      password: "Please enter your password",
    });

    expect(validateRegisterInput({
      displayName: "",
      email: "bad",
      password: "short",
      confirmPassword: "other",
      adultConfirmed: false,
    })).toEqual({
      displayName: "请输入显示名称",
      email: "请输入有效的邮箱地址",
      password: "密码至少需要 8 个字符",
      confirmPassword: "两次输入的密码不一致",
      adultConfirmed: ADULT_CONFIRMATION_ERROR,
    });
    expect(validateRegisterInput({
      displayName: "",
      email: "bad",
      password: "short",
      confirmPassword: "other",
      adultConfirmed: false,
    }, "en")).toEqual({
      displayName: "Please enter a display name",
      email: "Please enter a valid email address",
      password: "Password must be at least 8 characters",
      confirmPassword: "Passwords do not match",
      adultConfirmed: "Please confirm you are 18 or older before creating an account",
    });

    expect(authServerErrorMessage({ error: { code: "INVALID_CREDENTIALS" } })).toBe("邮箱或密码不正确");
    expect(authServerErrorMessage({ error: { code: "INVALID_CREDENTIALS" } }, "en")).toBe("Incorrect email or password");
    expect(authServerErrorMessage({ error: { code: "CONFLICT" } }, "en")).toBe("This email is already registered. Please sign in instead.");
    expect(authServerErrorMessage({ error: { code: "VALIDATION" } }, "en")).toBe("Please check your details and try again.");
    expect(authServerErrorMessage({ error: { code: "FORBIDDEN" } }, "en")).toBe("Untrusted request origin. Please refresh the page and try again.");
    expect(authServerErrorMessage({ error: { code: "RATE_LIMITED", message: "尝试次数过多，请稍后重试。" } }, "en")).not.toMatch(CJK_RE);
    expect(authServerErrorMessage({ error: { code: "INTERNAL", message: "boom" } }, "en")).toBe("Unable to complete your request right now. Please try again shortly.");
    expect(authServerErrorMessage(null, "en")).toBe("Unable to complete your request right now. Please try again shortly.");
  });
});

describe("bilingual /login and /register SSR pages", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.clearAllMocks();
  });

  it("renders /login?lang=en cleanly in open and closed release modes with preserved links", async () => {
    vi.stubEnv("OPENING_RELEASE", "0");
    const openHtml = renderToStaticMarkup(await LoginPage({
      searchParams: Promise.resolve({ lang: "en", returnTo: "/library?course=c1#note" }),
    }));
    expect(openHtml).toContain("Welcome back");
    expect(openHtml).toContain("Continue your learning, exploration, and long-term mastery.");
    expect(openHtml).toContain("New here?");
    expect(openHtml).toContain("Create account");
    expect(openHtml).toContain('href="/register?returnTo=%2Flibrary%3Fcourse%3Dc1%23note&amp;lang=en"');
    expect(openHtml).toContain('href="/login?returnTo=%2Flibrary%3Fcourse%3Dc1%23note&amp;lang=zh"');
    assertNoUnexpectedCjk(openHtml);

    vi.stubEnv("OPENING_RELEASE", "1");
    const closedHtml = renderToStaticMarkup(await LoginPage({
      searchParams: Promise.resolve({ lang: "en" }),
    }));
    expect(closedHtml).toContain("This release is currently open to existing accounts only.");
    expect(closedHtml).not.toContain('href="/register');
    expect(closedHtml).toContain('href="/login?lang=zh"');
    assertNoUnexpectedCjk(closedHtml);
  });

  it("renders /login?lang=en with try continuation preserving try, step, and lang", async () => {
    vi.stubEnv("OPENING_RELEASE", "0");
    vi.stubEnv("OPENING_PUBLIC_TRY", "1");
    const html = renderToStaticMarkup(await LoginPage({
      searchParams: Promise.resolve({ from: "try", challenge: "matrix", step: "1", lang: "en" }),
    }));
    expect(html).toContain("Welcome back");
    expect(html).toContain("Sign in to continue reviewing your blind-spot check.");
    expect(html).toContain('href="/register?from=try&amp;challenge=matrix&amp;step=1&amp;lang=en"');
    expect(html).toContain('href="/login?from=try&amp;challenge=matrix&amp;step=1&amp;lang=zh"');
    assertNoUnexpectedCjk(html);
  });

  it("renders standalone /register?lang=en in open and closed release modes", async () => {
    vi.stubEnv("OPENING_RELEASE", "0");
    const openHtml = renderToStaticMarkup(await RegisterPage({
      searchParams: Promise.resolve({ lang: "en" }),
    }));
    expect(openHtml).toContain("Leave room");
    expect(openHtml).toContain("for curiosity.");
    expect(openHtml).toContain("Create your study space");
    expect(openHtml).toContain("One account to keep your questions, notes, and practice together.");
    expect(openHtml).toContain("This beta is for autonomous adult learners (18+). Date of birth is never collected.");
    expect(openHtml).toContain("Already have an account?");
    expect(openHtml).toContain("Sign in");
    expect(openHtml).toContain('href="/login?lang=en"');
    expect(openHtml).toContain('href="/register?lang=zh"');
    expect(openHtml).toContain('aria-label="Show password"');
    expect(openHtml).toContain('aria-label="Show confirm password"');
    assertNoUnexpectedCjk(openHtml);

    vi.stubEnv("OPENING_RELEASE", "1");
    const closedHtml = renderToStaticMarkup(await RegisterPage({
      searchParams: Promise.resolve({ lang: "en" }),
    }));
    expect(closedHtml).toContain("Registration is currently closed");
    expect(closedHtml).toContain("This release is currently open to existing accounts only.");
    expect(closedHtml).toContain('href="/login?lang=en"');
    assertNoUnexpectedCjk(closedHtml);
  });

  it("renders /register?lang=en with try continuation in open and closed modes", async () => {
    vi.stubEnv("OPENING_PUBLIC_TRY", "1");
    vi.stubEnv("OPENING_RELEASE", "0");
    const openHtml = renderToStaticMarkup(await RegisterPage({
      searchParams: Promise.resolve({ from: "try", challenge: "matrix", step: "1", lang: "en" }),
    }));
    expect(openHtml).toContain("Create account");
    expect(openHtml).toContain("Create an account to continue reviewing your blind-spot check.");
    expect(openHtml).toContain('href="/login?from=try&amp;challenge=matrix&amp;step=1&amp;lang=en"');
    expect(openHtml).toContain('href="/register?from=try&amp;challenge=matrix&amp;step=1&amp;lang=zh"');
    assertNoUnexpectedCjk(openHtml);

    vi.stubEnv("OPENING_RELEASE", "1");
    const closedHtml = renderToStaticMarkup(await RegisterPage({
      searchParams: Promise.resolve({ from: "try", challenge: "matrix", step: "1", lang: "en" }),
    }));
    expect(closedHtml).toContain("Existing accounts can sign in to continue.");
    expect(closedHtml).toContain("Registration is currently closed");
    assertNoUnexpectedCjk(closedHtml);
  });
});

describe("AuthForm bilingual interactive behavior", () => {
  let host: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    vi.stubGlobal("fetch", vi.fn());
    resetOpeningLocale();
    host = document.body.appendChild(document.createElement("div"));
    root = createRoot(host);
    replace.mockReset();
    refresh.mockReset();
  });

  afterEach(() => {
    act(() => root.unmount());
    host.remove();
    resetOpeningLocale();
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    vi.clearAllMocks();
  });

  it("syncs opening locale to en on mount, validates in English, and toggles password aria-labels", async () => {
    await act(async () => {
      root.render(<AuthForm mode="register" locale="en" />);
    });

    expect(readOpeningLocale()).toBe("en");
    expect(window.localStorage.getItem(OPENING_LOCALE_STORAGE_KEY)).toBe("en");
    expect(document.documentElement.lang).toBe("en");

    const toggleButtons = [...host.querySelectorAll<HTMLButtonElement>('button[type="button"]')];
    expect(toggleButtons.map(b => b.getAttribute("aria-label"))).toEqual([
      "Show password",
      "Show confirm password",
    ]);

    await act(async () => {
      toggleButtons[0]!.click();
      toggleButtons[1]!.click();
    });
    expect(toggleButtons.map(b => b.getAttribute("aria-label"))).toEqual([
      "Hide password",
      "Hide confirm password",
    ]);

    await act(async () => {
      host.querySelector("form")!.requestSubmit();
    });
    expect(host.textContent).toContain("Please enter a display name");
    expect(host.textContent).toContain("Please enter a valid email address");
    expect(host.textContent).toContain("Password must be at least 8 characters");
    expect(host.textContent).toContain("Please confirm you are 18 or older before creating an account");
    expect(host.textContent ?? "").not.toMatch(CJK_RE);
  });

  it("maps server error codes to English and carries lang=en on try continuation", async () => {
    vi.mocked(fetch).mockResolvedValueOnce({
      ok: false,
      json: async () => ({ error: { code: "INVALID_CREDENTIALS", message: "Invalid credentials" } }),
    } as Response);

    await act(async () => {
      root.render(<AuthForm mode="login" locale="en" tryContext={{ challenge: "matrix", step: 1 }} />);
    });

    const email = host.querySelector<HTMLInputElement>('input[name="email"]')!;
    const password = host.querySelector<HTMLInputElement>('input[name="password"]')!;
    email.value = "learner@example.com";
    password.value = "wrong-pass";

    await act(async () => {
      host.querySelector("form")!.requestSubmit();
    });
    expect(host.textContent).toContain("Incorrect email or password");
    expect(host.textContent ?? "").not.toMatch(CJK_RE);

    vi.mocked(fetch).mockResolvedValueOnce({ ok: true } as Response);
    await act(async () => {
      host.querySelector("form")!.requestSubmit();
    });
    expect(replace).toHaveBeenCalledWith("/try?from=try&challenge=matrix&step=1&continued=login&lang=en");
    expect(host.textContent).toContain("Returning to your challenge.");
    expect(host.textContent).toContain("Continue");
    expect(host.textContent ?? "").not.toMatch(CJK_RE);
  });

  it("carries explicit lang=zh on the English->Chinese toggle and syncs persisted locale back to zh", async () => {
    vi.stubEnv("OPENING_RELEASE", "0");
    const loginEnHtml = renderToStaticMarkup(
      await LoginPage({ searchParams: Promise.resolve({ lang: "en", returnTo: "/opening/today" }) }),
    );
    expect(loginEnHtml).toContain('href="/login?returnTo=%2Fopening%2Ftoday&amp;lang=zh"');

    const registerEnHtml = renderToStaticMarkup(
      await RegisterPage({ searchParams: Promise.resolve({ lang: "en" }) }),
    );
    expect(registerEnHtml).toContain('href="/register?lang=zh"');

    // Mount English auth form -> persists "en"
    await act(async () => {
      root.render(<AuthForm mode="login" locale="en" syncLocale="en" />);
    });
    expect(window.localStorage.getItem(OPENING_LOCALE_STORAGE_KEY)).toBe("en");
    expect(document.documentElement.lang).toBe("en");

    // Default Chinese visit without ?lang=zh does NOT clobber persisted "en"
    await act(async () => {
      root.render(<AuthForm mode="login" locale="zh" syncLocale={null} />);
    });
    expect(window.localStorage.getItem(OPENING_LOCALE_STORAGE_KEY)).toBe("en");

    // Explicit switch back via ?lang=zh syncs persisted locale and <html lang> back to zh
    await act(async () => {
      root.render(<AuthForm mode="login" locale="zh" syncLocale="zh" />);
    });
    expect(readOpeningLocale()).toBe("zh");
    expect(window.localStorage.getItem(OPENING_LOCALE_STORAGE_KEY)).toBe("zh");
    expect(document.documentElement.lang).toBe("zh-CN");
  });
});
