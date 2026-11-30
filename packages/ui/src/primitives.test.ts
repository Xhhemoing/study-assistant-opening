import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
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
    expect(ui.primary).toContain("motion-reduce:transition-none");
    expect(ui.secondary).toContain("keycap");
    expect(ui.secondary).toContain("motion-reduce:transition-none");
    expect(ui.danger).toContain("backdrop-blur-md");
    expect(ui.danger).toContain("reduced-transparency:bg-surface");
    expect(ui.danger).toContain("reduced-transparency:backdrop-none");
    expect(ui.danger).toContain("motion-reduce:hover:translate-y-0");
    expect(ui.danger).toContain("motion-reduce:active:scale-100");
    expect(ui.danger).toContain("[[data-motion=reduce]_&]:active:scale-100");
    expect(ui.quiet).toContain("reduced-transparency:hover:backdrop-none");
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
});
