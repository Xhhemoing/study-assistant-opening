import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import LoginPage from "../../app/login/page";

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
  it("renders the frosted v3 auth shell with accessible landmarks and no inline styles", async () => {
    vi.stubEnv("OPENING_RELEASE", "0");
    const html = renderToStaticMarkup(await LoginPage({ searchParams: Promise.resolve({}) }));
    expect(html).toContain('data-ui="v3"');
    expect(html).toContain('data-skin="frost"');
    expect(html).toContain("app-backdrop");
    expect(html).toContain("desk-mat");
    expect(html).toContain("desk-sheet");
    expect(html).toContain('aria-labelledby="login-title"');
    expect(html).toContain('id="login-title"');
    expect(html).not.toContain("style=");
  });
});
