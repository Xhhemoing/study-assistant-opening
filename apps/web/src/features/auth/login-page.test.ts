import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import LoginPage from "../../app/login/page";
import RegisterPage from "../../app/register/page";

vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: vi.fn(), refresh: vi.fn() }) }));
afterEach(() => vi.unstubAllEnvs());

describe("login registration availability", () => {
  it("does not offer unavailable registration in opening release", async () => {
    vi.stubEnv("OPENING_RELEASE", "1");
    const html = renderToStaticMarkup(await LoginPage({ searchParams: Promise.resolve({}) }));
    expect(html).not.toContain('href="/register"');
    expect(html).toContain("仅对已有账户开放");
  });
  it("exposes registration link in opening release when pass-code signing key is configured", async () => {
    vi.stubEnv("OPENING_RELEASE", "1");
    vi.stubEnv("OPENING_PASS_SIGNING_PUBLIC_KEY", "MCowBQYDK2VwAyEA1111111111111111111111111111111111111111110=");
    const html = renderToStaticMarkup(await LoginPage({ searchParams: Promise.resolve({}) }));
    expect(html).toContain('href="/register"');
  });
  it("keeps registration reachable outside opening release", async () => {
    vi.stubEnv("OPENING_RELEASE", "0");
    const html = renderToStaticMarkup(await LoginPage({ searchParams: Promise.resolve({}) }));
    expect(html).toContain('href="/register"');
  });
  it.each([
    [LoginPage, "login-title", {}],
    [RegisterPage, "register-title", {}],
    [RegisterPage, "register-title", { from: "try", challenge: "matrix", step: "1" }],
  ] as const)("renders one workspace frame and accessible form for %s", async (page, title, params) => {
    vi.stubEnv("OPENING_RELEASE", "0");
    vi.stubEnv("OPENING_PUBLIC_TRY", "1");
    const html = renderToStaticMarkup(await page({ searchParams: Promise.resolve(params) }));
    expect(html.match(/<main\b/g)).toHaveLength(1);
    expect(html.match(/<form\b/g)).toHaveLength(1);
    expect(html).toContain("v19-paper");
    expect(html).toContain("v19-bar-top");
    expect(html).not.toMatch(/data-skin="frost"|desk-mat|desk-sheet|app-backdrop/);
    expect(html).toContain(`aria-labelledby="${title}"`);
    expect(html).toContain(`id="${title}"`);
    expect(html).not.toContain("style=");
  });
});
