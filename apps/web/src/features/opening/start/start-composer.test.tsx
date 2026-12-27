import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { Composer } from "../assistant/composer";

describe("question composer", () => {
  it("labels removable context and accepts an explicit attachment-only question", () => {
    const html = renderToStaticMarkup(createElement(Composer, { questionMode: true, draft: "", emptyText: "请帮我读题", contextChips: [{ id: "source", label: "题目照片" }], onRemoveContext() {}, onDraftChange() {}, onSubmit() {} }));
    expect(html).toContain('aria-label="不使用 题目照片"');
    expect(html.match(/<button[^>]*aria-label="发送"[^>]*>/)?.[0]).not.toMatch(/\sdisabled=/);
    expect(html).toContain("Shift + Enter 换行");
  });
});
