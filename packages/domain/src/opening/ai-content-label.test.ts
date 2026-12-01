import { describe, expect, it } from "vitest";
import {
  AI_CONTENT_LABEL_PROVIDER,
  AI_CONTENT_LABEL_STANDARD,
  buildExplicitAiContentLabel,
  buildImplicitAiMetadata,
  formatMarkdownAiMetadataComment,
  formatSvgAiMetadataBlock,
  type AiContentLabelKind,
} from "./ai-content-label";

describe("GB 45438-2025 AI content label helpers", () => {
  it("builds explicit labels for all supported locales and content kinds", () => {
    const kinds: AiContentLabelKind[] = ["assistant", "feedback", "share_poster", "export"];
    for (const kind of kinds) {
      const zh = buildExplicitAiContentLabel("zh", kind);
      const en = buildExplicitAiContentLabel("en", kind);
      expect(zh).toContain("AI 辅助");
      expect(zh).toContain(AI_CONTENT_LABEL_PROVIDER);
      expect(en).toContain("AI-assisted");
      expect(en).toContain(AI_CONTENT_LABEL_PROVIDER);
    }
    expect(buildExplicitAiContentLabel("zh", "assistant")).toBe("AI 辅助生成 · AIstudy");
    expect(buildExplicitAiContentLabel("en", "assistant")).toBe("AI-assisted · AIstudy");
  });

  it("builds normalized implicit GB-45438-2025 metadata and omits blank optional fields", () => {
    const basic = buildImplicitAiMetadata({
      kind: "assistant",
      generatedAt: "2026-12-01T08:00:00.000Z",
      modelLabel: "   ",
      contentId: "",
    });
    expect(basic).toEqual({
      standard: AI_CONTENT_LABEL_STANDARD,
      provider: AI_CONTENT_LABEL_PROVIDER,
      generatedByAi: true,
      kind: "assistant",
      generatedAt: "2026-12-01T08:00:00.000Z",
    });
    expect("modelLabel" in basic).toBe(false);
    expect("contentId" in basic).toBe(false);

    const rich = buildImplicitAiMetadata({
      kind: "export",
      generatedAt: "2026-12-01T08:00:00.000Z",
      modelLabel: "  tutor-v1\u0000\uFFFF ",
      contentId: " doc-123 ",
    });
    expect(rich).toEqual({
      standard: "GB-45438-2025",
      provider: "AIstudy",
      generatedByAi: true,
      kind: "export",
      generatedAt: "2026-12-01T08:00:00.000Z",
      modelLabel: "tutor-v1",
      contentId: "doc-123",
    });
  });

  it("formats XML-escaped SVG metadata blocks immune to tag/script breakout", () => {
    const loneHigh = String.fromCharCode(0xd800);
    const meta = buildImplicitAiMetadata({
      kind: "share_poster",
      generatedAt: "2026-12-01T08:00:00.000Z",
      modelLabel: `</metadata><script>alert(1)</script>&'${loneHigh}`,
      contentId: "poster-1",
    });
    const block = formatSvgAiMetadataBlock(meta);
    expect(block.startsWith('<metadata id="aistudy-ai-label">')).toBe(true);
    expect(block.endsWith("</metadata>")).toBe(true);
    expect(block).not.toContain("<script");
    expect(block).not.toContain(loneHigh);
    expect(block).toContain("&lt;/metadata&gt;&lt;script&gt;alert(1)&lt;/script&gt;&amp;&#39;");
    expect(block).toContain("GB-45438-2025");
  });

  it("formats HTML-comment-safe Markdown metadata that parses back as valid JSON", () => {
    const meta = buildImplicitAiMetadata({
      kind: "export",
      generatedAt: "2026-12-01T08:00:00.000Z",
      modelLabel: "model--v1 --> <script>",
      contentId: "note--42",
    });
    const comment = formatMarkdownAiMetadataComment(meta);
    expect(comment.startsWith("<!-- aistudy-ai-label: ")).toBe(true);
    expect(comment.endsWith(" -->")).toBe(true);
    const inner = comment.slice("<!-- aistudy-ai-label: ".length, -" -->".length);
    expect(inner).not.toContain("--");
    expect(inner).not.toContain("<");
    expect(inner).not.toContain(">");
    expect(JSON.parse(inner)).toEqual({
      standard: "GB-45438-2025",
      provider: "AIstudy",
      generatedByAi: true,
      kind: "export",
      generatedAt: "2026-12-01T08:00:00.000Z",
      modelLabel: "model--v1 --> <script>",
      contentId: "note--42",
    });
  });
});
