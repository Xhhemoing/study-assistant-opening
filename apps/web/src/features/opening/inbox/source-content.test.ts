import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { SourceContentBody, loadSourceContent, sourceContentExplanation } from "./source-content";
const content = { sourceId: "11111111-1111-4111-8111-111111111111", version: 0, currentVersion: 0, page: 2, pages: [1,2], pageKind: "physical" as const, readablePages: 1, characters: 30, text: "<script>alert(1)</script>\nA formula", truncated: true };
describe("parsed source content", () => {
  it("renders extracted text safely with exact page and truncation", () => {
    const html = renderToStaticMarkup(createElement(SourceContentBody, { content }));
    expect(html).toContain("&lt;script&gt;");
    expect(html).not.toContain("<script>");
    expect(html).toContain("物理页 2");
    expect(html).not.toContain("引用版本");
    expect(html).toContain("截断");
  });
  it("does not substitute success copy for an empty physical page", () => {
    const html = renderToStaticMarkup(createElement(SourceContentBody, { content: { ...content, text: "", truncated: false } }));
    expect(html).toContain("未提取到正文");
    expect(html).toContain("OCR");
  });
  it("rejects a same-page substitution even on HTTP 200", async () => {
    const chunkId = "33333333-3333-4333-8333-333333333333";
    await expect(loadSourceContent(content.sourceId,0,2,async () => Response.json(content), chunkId)).rejects.toThrow();
    await expect(loadSourceContent(content.sourceId,0,2,async () => Response.json({ ...content, chunkId, paragraph: 1 }), chunkId, 2)).rejects.toThrow();
    expect((await loadSourceContent(content.sourceId,0,2,async url => {
      expect(String(url)).toContain("chunkId=" + chunkId);
      expect(String(url)).toContain("paragraph=2");
      return Response.json({ ...content, chunkId, paragraph: 2 });
    }, chunkId, 2)).chunkId).toBe(chunkId);
  });
  it("pins requests and propagates unavailable content instead of an empty success", async () => {
    let requested = "";
    const value = await loadSourceContent(content.sourceId, 0, 2, async url => { requested = String(url); return Response.json(content); });
    expect(requested).toBe(`/api/opening/sources/${content.sourceId}/content?version=0&page=2`);
    expect(value.text).toBe(content.text);
    await expect(loadSourceContent(content.sourceId, 0, undefined, async () => new Response(null, { status: 409 }))).rejects.toThrow();
  });
  it.each(["<html>upstream failure</html>", JSON.stringify({ ...content, page: "internal-field-error" })])("does not show response parser or schema details in the source reader", async body => {
    await expect(loadSourceContent(content.sourceId, 0, 2, async () => new Response(body, { status: 200 }))).rejects.toMatchObject({
      name: "OpeningResponseError",
      message: "暂时读不懂服务器返回的内容。请先刷新看看当前状态，再决定是否重试。",
      cause: { name: "ZodError" },
    });
  });
  it.each([
    { sourceId: "22222222-2222-4222-8222-222222222222" },
    { version: 1 }, { page: 1 },
  ])("rejects body identity or locator drift rather than displaying the wrong evidence: %j", async drift => {
    await expect(loadSourceContent(content.sourceId, 0, 2, async () => Response.json({ ...content, ...drift }))).rejects.toThrow("不一致");
  });

  it("names the specified physical page and does not offer current-version analysis for old, empty, or section evidence", () => {
    const explanation = sourceContentExplanation(content);
    expect(explanation?.label).toBe("解释第 2 页");
    expect(Object.fromEntries(new URL(explanation!.href, "https://study.test").searchParams)).toMatchObject({ source: content.sourceId, version: String(content.version), page: "2", purpose: "material_read" });
    expect(sourceContentExplanation({ ...content, currentVersion: 1 })).toBeNull();
    expect(sourceContentExplanation({ ...content, text: "  " })).toBeNull();
    expect(sourceContentExplanation({ ...content, pageKind: "section" })).toBeNull();
    expect(sourceContentExplanation({ ...content, page: null })).toBeNull();
  });

});
