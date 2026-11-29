import { JSDOM } from "jsdom";
import { describe, expect, it } from "vitest";
import { appearanceBootstrap, THEME_COLOR_META_ATTR, THEME_COLORS } from "./appearance-bootstrap";

describe("appearance before hydration", () => {
  it.each([
    ["dark", false, "dark"], ["light", true, "light"], ["system", true, "dark"],
    ["system", false, "light"], ["invalid", true, "dark"],
  ])("uses stored %s and system dark=%s", (theme, dark, expected) => {
    const dom = new JSDOM(
      '<!doctype html><html><head><meta name="theme-color" media="(prefers-color-scheme: light)" content="#faf9f5"><meta name="theme-color" media="(prefers-color-scheme: dark)" content="#1f1e1c"></head></html>',
      { url: "https://study.test", runScripts: "outside-only" },
    );
    dom.window.localStorage.setItem("aistudy.appearance.v1", JSON.stringify({ version: 1, preferences: { theme, readingFont: "sans" } }));
    Object.defineProperty(dom.window, "matchMedia", { value: (query: string) => ({ matches: query.includes("dark") && dark }) });
    dom.window.eval(appearanceBootstrap);
    expect(dom.window.document.documentElement.dataset.theme).toBe(expected);
    expect(dom.window.document.documentElement.dataset.readingFont).toBe("sans");
    const firstThemeMeta = dom.window.document.head.querySelector('meta[name="theme-color"]');
    expect(firstThemeMeta?.getAttribute(THEME_COLOR_META_ATTR)).toBe("true");
    expect(firstThemeMeta?.getAttribute("media")).toBeNull();
    expect(firstThemeMeta?.getAttribute("content")).toBe(expected === "dark" ? THEME_COLORS.dark : THEME_COLORS.light);
    dom.window.close();
  });

  it("still follows the system when storage is unavailable", () => {
    const dom = new JSDOM("<!doctype html><html></html>", { runScripts: "outside-only" });
    Object.defineProperty(dom.window, "matchMedia", { value: () => ({ matches: true }) });
    dom.window.eval(appearanceBootstrap);
    expect(dom.window.document.documentElement.dataset.theme).toBe("dark");
    expect(dom.window.document.documentElement.dataset.motion).toBe("reduce");
    expect(dom.window.document.head.querySelector(`meta[name="theme-color"][${THEME_COLOR_META_ATTR}]`)?.getAttribute("content")).toBe(THEME_COLORS.dark);
    dom.window.close();
  });
});
