import { describe, expect, it } from "vitest";
import {
  LONG_PAPER_RENDER_CONTRACT,
  SOURCE_ANCHOR_ATTRIBUTE_PRIORITY,
  resolveSourceAnchorSelectorOrder,
  sourceAnchorV1Schema,
} from "./source-anchor.v1";

describe("sourceAnchorV1Schema", () => {
  it("parses the 4-field V1 subset and safely ignores V1.1 optional fields", () => {
    const parsed = sourceAnchorV1Schema.parse({
      srcId: "global-transformer-eq1",
      page: 4,
      segId: "sec-3-2-1",
      eqHash: "eq-scaled-dot-product",
      v: 2,
      bbox: [72, 180, 520, 240],
      t: 18.4,
      sheet: "A4-1",
      TextQuoteSelector: { exact: "Attention(Q, K, V)" },
    });

    expect(parsed).toEqual({
      srcId: "global-transformer-eq1",
      page: 4,
      segId: "sec-3-2-1",
      eqHash: "eq-scaled-dot-product",
    });
  });

  it("supports minimal page-only anchors and rejects invalid page numbers or empty ids", () => {
    expect(sourceAnchorV1Schema.parse({ srcId: "cn-green-theorem", page: 1 })).toEqual({
      srcId: "cn-green-theorem",
      page: 1,
    });
    expect(() => sourceAnchorV1Schema.parse({ srcId: "", page: 1 })).toThrow();
    expect(() => sourceAnchorV1Schema.parse({ srcId: "doc-1", page: 0 })).toThrow();
    expect(() => sourceAnchorV1Schema.parse({ srcId: "doc-1", page: 1.5 })).toThrow();
    expect(() => sourceAnchorV1Schema.parse({ srcId: "doc-1", page: 1, segId: "   " })).toThrow();
  });
});

describe("resolveSourceAnchorSelectorOrder", () => {
  it("prioritizes data-eq-hash -> data-seg-id -> data-page", () => {
    expect(SOURCE_ANCHOR_ATTRIBUTE_PRIORITY).toEqual([
      "data-eq-hash",
      "data-seg-id",
      "data-page",
    ]);

    expect(
      resolveSourceAnchorSelectorOrder({
        srcId: "src-1",
        page: 7,
        segId: "seg-alpha",
        eqHash: "eq-42",
      }),
    ).toEqual([
      '[data-eq-hash="eq-42"]',
      '[data-seg-id="seg-alpha"]',
      '[data-page="7"]',
    ]);
  });

  it("omits missing optional tiers while preserving fallback order and escaping quotes", () => {
    expect(
      resolveSourceAnchorSelectorOrder({
        srcId: "src-1",
        page: 3,
        segId: 'seg-"quoted"',
      }),
    ).toEqual([
      '[data-seg-id="seg-\\"quoted\\""]',
      '[data-page="3"]',
    ]);

    expect(
      resolveSourceAnchorSelectorOrder({
        srcId: "src-1",
        page: 12,
      }),
    ).toEqual(['[data-page="12"]']);
  });
});

describe("LONG_PAPER_RENDER_CONTRACT", () => {
  it("locks the 40-page native Ctrl+F and anti-flash render invariants", () => {
    expect(LONG_PAPER_RENDER_CONTRACT).toEqual({
      semanticTextDomUnload: false,
      mathHydrationRootMarginPx: 1200,
      activePdfCanvasWindowPages: 3,
      lowResPlaceholderScale: 0.25,
      contentVisibilityScope: "offscreen_pdf_canvas_wrapper_only",
      disablePyodideBelowViewportPx: 768,
    });
  });
});
