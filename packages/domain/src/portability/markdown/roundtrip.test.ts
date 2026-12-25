import { describe, expect, it } from "vitest";
import { buildImplicitAiMetadata } from "../../opening/ai-content-label";
import { exportMarkdown, exportMarkdownBundle } from "./export";
import { importMarkdown } from "./import";
import { serializePortableDocument } from "./serialize";
import { A_ID, C_ID, H_ID, L_ID, M_ID, P_ID, T_ID, U_ID, sampleDocument } from "./fixtures";

describe("markdown round-trip", () => {
  it("puts numbered source notes outside block syntax and keeps bundle numbers unique", () => {
    const first = sampleDocument({
      footnotes: ["高数讲义"],
      blocks: [{ id: C_ID, kind: "code", language: "ts", text: "const x = 1;", footnotes: ["高数讲义，第 11 页"] }],
    });
    const second = sampleDocument({
      blocks: [{ id: P_ID, kind: "paragraph", text: "极限", links: [], footnotes: ["另一份讲义\n[原文]"] }],
    });
    expect(exportMarkdown(first).markdown).toContain("```ts\nconst x = 1;\n```\n\n[^2]");
    const { markdown } = exportMarkdownBundle([first, second]);
    expect(markdown).toContain("来源[^1]");
    expect(markdown).toContain("极限[^3]");
    expect(markdown).toMatch(/\[\^1\]: 高数讲义\n\[\^2\]: 高数讲义，第 11 页\n\[\^3\]: 另一份讲义 \\\[原文\\\]\n$/u);
  });

  it("keeps existing numeric references apart from the generated footnotes", () => {
    const document = sampleDocument({
      footnotes: ["高数讲义"],
      blocks: [{ id: P_ID, kind: "paragraph", text: "原注[^1]\n\n[^1]: 保留这条原注", links: [] }],
    });
    expect(serializePortableDocument(document)).toContain("来源[^2]");
    expect(exportMarkdown(document).markdown).toContain("[^1]: 保留这条原注\n\n<!-- aistudy:footnotes -->\n\n[^2]: 高数讲义");
    expect(importMarkdown(exportMarkdown(document).markdown).document.blocks).toEqual(document.blocks);
  });

  it("preserves a hand-written trailing footnote when the document has no generated footnotes", () => {
    const document = sampleDocument({
      blocks: [{ id: P_ID, kind: "paragraph", text: "Body[^1]\n\n[^1]: User-written source", links: [] }],
    });
    const { markdown } = exportMarkdown(document);
    expect(markdown).not.toContain("<!-- aistudy:footnotes -->");
    expect(importMarkdown(markdown).document.blocks).toEqual(document.blocks);
  });

  it("imports a final paragraph without generated source and relation footnotes", () => {
    const block = { id: P_ID, kind: "paragraph", text: "保留末段正文", links: [] } as const;
    const document = sampleDocument({
      footnotes: ["引用笔记《极限》"],
      blocks: [{ ...block, links: [], footnotes: ["高数讲义，第 11 页"] }],
    });
    const { markdown } = exportMarkdown(document);
    expect(markdown).toContain("<!-- aistudy:footnotes -->");
    expect(importMarkdown(markdown).document.blocks).toEqual([block]);
  });

  it("preserves the final code language and literal footnote-like code lines", () => {
    const block = { id: C_ID, kind: "code", language: "ts", text: "const x = 1;\n\n[^1]: literal inside the fence" } as const;
    const document = sampleDocument({
      footnotes: ["引用笔记《极限》"],
      blocks: [{ ...block, footnotes: ["高数讲义，第 11 页"] }],
    });
    expect(importMarkdown(exportMarkdown(document).markdown).document.blocks).toEqual([block]);
    expect(importMarkdown(exportMarkdown(sampleDocument({ blocks: [block] })).markdown).document.blocks).toEqual([block]);
  });

  it("preserves headings, lists, code, math, tables, attachments, links, tags, and block ids", () => {
    const original = sampleDocument();
    const exported = exportMarkdown(original);
    const imported = importMarkdown(exported.markdown);

    expect(exported.lossReport.claimedLossless).toBe(false);
    expect(imported.lossReport.claimedLossless).toBe(false);
    expect(imported.document.id).toBe(original.id);
    expect(imported.document.title).toBe(original.title);
    expect(imported.document.tags).toEqual(original.tags);
    expect(imported.document.sourceFiles).toEqual(original.sourceFiles);
    expect(imported.document.blocks).toEqual(original.blocks);
    expect(exported.manifest.blockIdentities.map((item) => item.blockId)).toEqual(
      original.blocks.map((block) => block.id),
    );
    expect(exported.manifest.attachments).toEqual([
      {
        id: A_ID,
        filename: "graph.png",
        mediaType: "application/octet-stream",
        href: "attachments/graph.png",
      },
    ]);
    expect(exported.markdown).toContain(`<!-- aistudy-block:${H_ID} -->`);
    expect(exported.markdown).toContain("# 导数");
    expect(exported.markdown).toContain("[定义](https://example.com/def)");
    expect(exported.markdown).toContain("- 先求极限");
    expect(exported.markdown).toContain("```ts");
    expect(exported.markdown).toContain("$$");
    expect(exported.markdown).toContain("| 项 | 值 |");
    expect(exported.markdown).toContain(`![图像](attachments/graph.png)`);
    expect(imported.identityMap.find((item) => item.blockId === P_ID)?.marker).toBe(
      `aistudy-block:${P_ID}`,
    );
    expect(imported.identityMap.map((item) => item.blockId)).toEqual(
      [H_ID, P_ID, L_ID, C_ID, M_ID, T_ID, A_ID],
    );
    for (const title of ["第一行\n---\n第二行", "第一行\u2028第二行\u2029末段", "'原文'", "Euler's formula: \"proof\""]) {
      expect(importMarkdown(exportMarkdown(sampleDocument({ title })).markdown).document.title).toBe(title);
    }
    expect(importMarkdown("---\ntitle: 'Euler''s notes\\new'\n---\n").document.title).toBe("Euler's notes\\new");
  });

  it("records unsupported features in a structured loss report and still does not claim lossless", () => {
    const original = sampleDocument({
      blocks: [
        { id: U_ID, kind: "unsupported", feature: "callout", detail: "TIP: remember" },
      ],
    });
    const exported = exportMarkdown(original);
    expect(exported.lossReport.claimedLossless).toBe(false);
    expect(exported.lossReport.losses).toEqual([
      {
        code: "unsupported-block",
        feature: "callout",
        message: "Callout blocks are not expressible in Markdown.",
        blockId: U_ID,
        documentId: original.id,
      },
    ]);
    expect(exported.markdown).toContain(`<!-- aistudy-unsupported:callout -->`);

    const imported = importMarkdown(exported.markdown);
    expect(imported.lossReport.claimedLossless).toBe(false);
    expect(imported.document.blocks).toEqual([
      { id: U_ID, kind: "unsupported", feature: "callout", detail: "" },
    ]);
    expect(imported.lossReport.losses.some((loss) => loss.feature === "callout")).toBe(true);
  });

  it("reports wiki transclusion syntax as an unsupported markdown feature", () => {
    const imported = importMarkdown(`---
id: ${sampleDocument().id}
title: Wiki
tags: []
---

<!-- aistudy-block:${P_ID} -->
See ![[other-note]] for context.
`);
    expect(imported.lossReport.claimedLossless).toBe(false);
    expect(imported.lossReport.losses.some((loss) => loss.code === "wiki-transclusion")).toBe(
      true,
    );
  });

  it("embeds GB 45438-2025 implicit metadata after frontmatter without breaking round-trip or footnotes", () => {
    const aiMetadata = buildImplicitAiMetadata({
      kind: "export",
      generatedAt: "2026-12-01T08:00:00.000Z",
      contentId: sampleDocument().id,
    });
    const original = sampleDocument({
      footnotes: ["高数讲义"],
    });
    const exported = exportMarkdown(original, { aiMetadata });
    expect(exported.markdown.startsWith("---\n")).toBe(true);
    expect(exported.markdown).toContain("<!-- aistudy-ai-label: ");
    expect(exported.markdown).toContain('"standard":"GB-45438-2025"');
    expect(exported.markdown).toContain("<!-- aistudy:footnotes -->");

    const imported = importMarkdown(exported.markdown);
    expect(imported.document.id).toBe(original.id);
    expect(imported.document.title).toBe(original.title);
    expect(imported.document.tags).toEqual(original.tags);
    expect(imported.document.sourceFiles).toEqual(original.sourceFiles);
    expect(imported.document.blocks).toEqual(original.blocks);
  });
});
