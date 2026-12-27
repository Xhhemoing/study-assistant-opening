import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { compile } from "tailwindcss";
import { describe, expect, it } from "vitest";
import { Button } from "./button";
import { ErrorState } from "./error-state";
import { Card, Drawer, EmptyState, Field, StatusBadge } from "./primitives";
import { fieldClass, focusRing, tone, ui } from "./styles";

const fixedPalettePattern = /(?<![\w-])(?:text|bg|border|ring|fill|stroke|shadow|from|via|to)-(?:black|white|(?:slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose)-(?:50|[1-9]00|950))(?![\w-])/;
const rawColorPattern = /#[0-9a-fA-F]{3,8}\b|\b(?:rgb|rgba|hsl|hsla|oklch)\(/;

describe("shared UI primitives", () => {
  it("renders status words with an icon and accessible label", () => {
    const html = renderToStaticMarkup(createElement(StatusBadge, { status: "weak" }));
    expect(html).toContain("薄弱");
    expect(html).toContain('aria-label="状态：薄弱"');
    expect(html).toContain("svg");
    expect(html).toContain("bg-warn-soft");
  });

  it("does not expose closed portal content during server rendering", () => {
    expect(renderToStaticMarkup(createElement(Drawer, { open: false, onClose: () => undefined }, "内容"))).toBe("");
  });

  it("provides reusable card, empty, and field structure", () => {
    const html = renderToStaticMarkup(createElement(
      "section",
      null,
      createElement(Card, { as: "article" }, "内容"),
      createElement(EmptyState, { title: "没有结果", description: "换一个关键词" }),
      createElement(Field, { label: "标题", htmlFor: "title", error: "标题不能为空" }, createElement("input", { id: "title" })),
    ));
    expect(html).toContain("内容");
    expect(html).toContain("没有结果");
    expect(html).toContain('for="title"');
    expect(html).toContain('role="alert"');
    expect(html).toContain("标题不能为空");
  });
});


describe("form and error primitives", () => {
  it("links a direct field to its description and error without losing existing help", () => {
    const html = renderToStaticMarkup(createElement(Field, { label: "标题", htmlFor: "title", description: "写一句话", error: "还没有填写标题" }, createElement("input", { id: "title", "aria-describedby": "existing-help" })));
    expect(html).toContain('aria-describedby="existing-help title-description title-error"');
    expect(html).toContain('aria-invalid="true"');
    expect(html).toContain('id="title-description"');
    expect(html).toContain('id="title-error"');
  });

  it("defaults buttons to non-submit and keeps explicit submit/disabled semantics", () => {
    const html = renderToStaticMarkup(createElement("form", null, createElement(Button, null, "返回"), createElement(Button, { type: "submit", disabled: true }, "提交")));
    expect(html).toContain('type="button"');
    expect(html).toContain('type="submit"');
    expect(html).toContain('disabled=""');
  });

  it("only offers retry when a retry action is available", () => {
    const withoutRetry = renderToStaticMarkup(createElement(ErrorState, { message: "没能保存这次作答" }));
    expect(withoutRetry).toContain('role="alert"');
    expect(withoutRetry).not.toContain("button");
    const retry = renderToStaticMarkup(createElement(ErrorState, { message: "没能保存这次作答", onRetry: () => undefined, retryLabel: "重试保存" }));
    expect(retry).toContain("重试保存");
    expect(retry).toContain("border-danger/25");
    expect(retry).toContain("bg-danger-soft");
  });

  it("exports frosted study tokens with reduced-motion guards and zero hardcoded colors", () => {
    expect(Object.keys(ui)).toEqual(["primary", "secondary", "quiet", "danger", "icon", "input", "panel", "label", "badge", "segment", "segmentItem"]);
    expect(Object.keys(tone)).toEqual(["neutral", "success", "warning", "danger"]);
    expect(ui.input).toBe(fieldClass);
    expect(ui.primary).toContain("keycap-ink");
    expect(ui.primary).toContain("reduced-transparency:hover:bg-ink");
    expect(ui.primary).toContain("motion-reduce:transition-none");
    expect(ui.secondary).toContain("keycap");
    expect(ui.secondary).toContain("motion-reduce:transition-none");
    expect(ui.danger).toContain("backdrop-blur-md");
    expect(ui.danger).toContain("reduced-transparency:bg-surface");
    expect(ui.danger).toContain("reduced-transparency:hover:bg-danger-soft");
    expect(ui.danger).toContain("reduced-transparency:backdrop-none");
    expect(ui.danger).toContain("motion-reduce:hover:translate-y-0");
    expect(ui.danger).toContain("motion-reduce:active:scale-100");
    expect(ui.danger).toContain("[[data-motion=reduce]_&]:active:scale-100");
    expect(ui.quiet).toContain("reduced-transparency:hover:bg-surface-2");
    expect(ui.quiet).toContain("reduced-transparency:hover:backdrop-none");
    expect(ui.icon).toContain("reduced-transparency:hover:bg-surface-2");
    expect(ui.icon).toContain("reduced-transparency:hover:backdrop-none");
    expect(ui.panel).toContain("bg-surface/75");
    expect(ui.panel).toContain("backdrop-blur-xl");
    expect(ui.panel).toContain("reduced-transparency:bg-surface");
    expect(ui.panel).toContain("reduced-transparency:backdrop-none");
    expect(ui.segment).toContain("well-recessed");
    expect(fieldClass).toContain("bg-surface/80");
    expect(fieldClass).toContain("backdrop-blur-sm");
    expect(fieldClass).toContain("reduced-transparency:bg-surface");
    expect(fieldClass).toContain("reduced-transparency:backdrop-none");
    expect(fieldClass).toContain("motion-reduce:transition-none");

    const allStyleTokens = [focusRing, fieldClass, ...Object.values(ui), ...Object.values(tone)];
    for (const token of allStyleTokens) {
      expect(token).not.toMatch(fixedPalettePattern);
      expect(token).not.toMatch(rawColorPattern);
    }

    const html = renderToStaticMarkup(createElement(
      "div",
      null,
      createElement(Button, { variant: "primary" }, "继续"),
      createElement(Button, { variant: "secondary" }, "取消"),
      createElement(Button, { variant: "danger" }, "删除"),
      createElement(Card, null, "卡片"),
      createElement(EmptyState, { title: "暂无资料", description: "拖入文档开始学习" }),
      createElement(ErrorState, { title: "读取失败", message: "请稍后重试", onRetry: () => undefined }),
      createElement(StatusBadge, { status: "stable" }),
      createElement(Field, { label: "名称", htmlFor: "name" }, createElement("input", { id: "name", className: ui.input })),
    ));
    expect(html).toContain("well-recessed");
    expect(html).not.toContain("style=");
    expect(html).not.toMatch(fixedPalettePattern);
    expect(html).not.toMatch(rawColorPattern);
  });

  it("compiles reduced-transparency hover fallbacks and aria-pressed:keycap backdrop resets with winning cascade order", async () => {
    const here = path.dirname(fileURLToPath(import.meta.url));
    const tailwindCssPath = path.resolve(here, "../../../apps/web/src/app/tailwind.css");
    const require = createRequire(import.meta.url);
    const tailwindIndexPath = require.resolve("tailwindcss/index.css");
    const cssSource = readFileSync(tailwindCssPath, "utf8");
    const compiled = await compile(cssSource, {
      base: path.dirname(tailwindCssPath),
      loadStylesheet: async (id, base) => {
        if (id === "tailwindcss") {
          return { path: tailwindIndexPath, base: path.dirname(tailwindIndexPath), content: readFileSync(tailwindIndexPath, "utf8") };
        }
        const resolved = path.resolve(base, id);
        return { path: resolved, base: path.dirname(resolved), content: readFileSync(resolved, "utf8") };
      },
    });

    const candidates = [...new Set([
      ...ui.primary.split(/\s+/),
      ...ui.quiet.split(/\s+/),
      ...ui.danger.split(/\s+/),
      ...ui.icon.split(/\s+/),
      ...ui.segmentItem.split(/\s+/),
      "hover:kbd-cap",
      "hover:glass",
    ])].filter(Boolean);
    const css = compiled.build(candidates);

    const dangerHoverIdx = css.indexOf(".hover\\:bg-danger-soft\\/75:hover");
    const dangerReducedIdx = css.indexOf(".reduced-transparency\\:hover\\:bg-danger-soft:hover");
    expect(dangerHoverIdx).toBeGreaterThan(-1);
    expect(dangerReducedIdx).toBeGreaterThan(dangerHoverIdx);

    const primaryHoverIdx = css.indexOf(".hover\\:bg-ink\\/94:hover");
    const primaryReducedIdx = css.indexOf(".reduced-transparency\\:hover\\:bg-ink:hover");
    expect(primaryHoverIdx).toBeGreaterThan(-1);
    expect(primaryReducedIdx).toBeGreaterThan(primaryHoverIdx);

    const quietHoverIdx = css.indexOf(".hover\\:bg-text\\/\\[0\\.065\\]:hover");
    const iconHoverIdx = css.indexOf(".hover\\:bg-text\\/\\[0\\.07\\]:hover");
    const surface2ReducedIdx = css.indexOf(".reduced-transparency\\:hover\\:bg-surface-2:hover");
    expect(quietHoverIdx).toBeGreaterThan(-1);
    expect(iconHoverIdx).toBeGreaterThan(-1);
    expect(surface2ReducedIdx).toBeGreaterThan(Math.max(quietHoverIdx, iconHoverIdx));

    const extractCssBlock = (source: string, needle: string, fromIndex = 0) => {
      const start = source.indexOf(needle, fromIndex);
      if (start === -1) return "";
      const open = source.indexOf("{", start);
      if (open === -1) return "";
      let depth = 0;
      for (let i = open; i < source.length; i += 1) {
        if (source[i] === "{") depth += 1;
        else if (source[i] === "}") {
          depth -= 1;
          if (depth === 0) return source.slice(start, i + 1);
        }
      }
      return "";
    };

    const pressedKeycapBlock = extractCssBlock(css, '.aria-pressed\\:keycap[aria-pressed="true"]');
    expect(pressedKeycapBlock).not.toBe("");
    const pressedBlurIdx = pressedKeycapBlock.indexOf("backdrop-filter: blur(");
    const pressedReducedMediaIdx = pressedKeycapBlock.indexOf("@media (prefers-reduced-transparency: reduce)");
    const pressedNoneIdx = pressedKeycapBlock.indexOf("backdrop-filter: none;", pressedReducedMediaIdx);
    expect(pressedBlurIdx).toBeGreaterThan(-1);
    expect(pressedReducedMediaIdx).toBeGreaterThan(pressedBlurIdx);
    expect(pressedNoneIdx).toBeGreaterThan(pressedReducedMediaIdx);

    for (const selector of [".hover\\:kbd-cap:hover", ".hover\\:glass:hover"]) {
      const baseStart = css.indexOf(selector);
      expect(baseStart).toBeGreaterThan(-1);
      const baseBlock = extractCssBlock(css, selector, baseStart);
      expect(baseBlock).toContain("backdrop-filter: blur(");
      const reducedMediaStart = css.indexOf("@media (prefers-reduced-transparency: reduce)", baseStart + baseBlock.length);
      expect(reducedMediaStart).toBeGreaterThan(baseStart);
      const reducedBlock = extractCssBlock(css, "@media (prefers-reduced-transparency: reduce)", reducedMediaStart);
      expect(reducedBlock).toContain(selector);
      expect(reducedBlock).toContain("backdrop-filter: none;");
    }

    const reducedStart = css.lastIndexOf("@media (prefers-reduced-transparency: reduce)");
    expect(reducedStart).toBeGreaterThan(-1);
    const reduced = extractCssBlock(css, "@media (prefers-reduced-transparency: reduce)", reducedStart);
    // The shared shell supports explicit dark mode and the OS fallback before hydration.
    const glass = reduced.match(/:root,\s*\[data-theme="dark"\]\s*\{([^}]*)\}/);
    expect(glass?.[1]).toContain("--glass-blur: 0px;");
    expect(glass?.[1]).toContain("--glass-blur-ctl: 0px;");
    const rootSoftMatch = reduced.match(/:root\s*\{([^}]*)\}/);
    const darkSoftMatch = reduced.match(/\[data-theme="dark"\]\s*\{([^}]*--color-danger-soft:[^}]*)\}/);
    const systemDark = extractCssBlock(reduced, "@media (prefers-color-scheme: dark)");
    const systemSoftMatch = systemDark.match(/:root:not\(\[data-theme="light"\]\)\s*\{([^}]*)\}/);
    expect(systemSoftMatch).not.toBeNull();
    expect(rootSoftMatch).not.toBeNull();
    expect(darkSoftMatch).not.toBeNull();
    expect(darkSoftMatch!.index!).toBeGreaterThan(rootSoftMatch!.index!);
    expect(reduced.indexOf(systemDark)).toBeGreaterThan(rootSoftMatch!.index!);

    const readToken = (body: string, name: string) => {
      const match = body.match(new RegExp(`${name}:\\s*([^;]+);`));
      return match ? match[1].trim() : "";
    };

    for (const tokenName of ["--color-danger-soft", "--color-accent-soft", "--color-warn-soft"]) {
      const lightVal = readToken(rootSoftMatch![1], tokenName);
      const darkVal = readToken(darkSoftMatch![1], tokenName);
      expect(readToken(systemSoftMatch![1], tokenName)).toBe(darkVal);
      expect(darkVal).not.toBe(lightVal);
      expect(lightVal).toMatch(/^#[0-9a-f]{6}$/i);
      expect(darkVal).toMatch(/^#[0-9a-f]{6}$/i);
      expect(lightVal).not.toMatch(/\/|rgba|hsla|transparent|color-mix/i);
      expect(darkVal).not.toMatch(/\/|rgba|hsla|transparent|color-mix/i);
    }
  });
});
