// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import {
  captureViewportAnchorOffset,
  jumpToSourceAnchorSync,
  resolveAnchorDomNode,
} from "./anchor-jump";
import type { VellumAnchorV1 } from "./stage-types";

const SRC_ID = "11111111-1111-4111-8111-111111111111";

function attachMockGeometry(
  container: HTMLElement,
  elementTops: Map<HTMLElement, number>,
  containerViewportTop = 100,
) {
  container.getBoundingClientRect = () =>
    ({
      top: containerViewportTop,
      bottom: containerViewportTop + 800,
      left: 0,
      right: 900,
      width: 900,
      height: 800,
      x: 0,
      y: containerViewportTop,
      toJSON: () => ({}),
    }) as DOMRect;

  for (const [el, docTop] of elementTops.entries()) {
    el.getBoundingClientRect = () => {
      const top = containerViewportTop + docTop - container.scrollTop;
      return {
        top,
        bottom: top + 40,
        left: 0,
        right: 800,
        width: 800,
        height: 40,
        x: 0,
        y: top,
        toJSON: () => ({}),
      } as DOMRect;
    };
  }
}

describe("anchor-jump (E2E-04)", () => {
  it("resolves DOM targets strictly in order: data-eq-hash -> data-seg-id -> data-source-page/data-page", () => {
    const container = document.createElement("div");
    const pageEl = document.createElement("section");
    pageEl.dataset.sourcePage = "5";
    const segEl = document.createElement("p");
    segEl.dataset.segId = "p5-seg-2";
    const eqEl = document.createElement("figure");
    eqEl.dataset.eqHash = "abcdef1234";
    pageEl.append(segEl, eqEl);
    container.append(pageEl);

    // All three present -> eqHash wins
    const fullAnchor: VellumAnchorV1 = {
      srcId: SRC_ID,
      page: 5,
      segId: "p5-seg-2",
      eqHash: "abcdef1234",
    };
    expect(resolveAnchorDomNode(container, fullAnchor)).toBe(eqEl);
    expect(jumpToSourceAnchorSync(container, fullAnchor).matchedBy).toBe("eqHash");

    // eqHash missing -> segId wins
    const segAnchor: VellumAnchorV1 = {
      srcId: SRC_ID,
      page: 5,
      segId: "p5-seg-2",
      eqHash: "ffffffff",
    };
    expect(resolveAnchorDomNode(container, segAnchor)).toBe(segEl);
    expect(jumpToSourceAnchorSync(container, segAnchor).matchedBy).toBe("segId");

    // Only page matches -> data-source-page wins
    const pageAnchor: VellumAnchorV1 = {
      srcId: SRC_ID,
      page: 5,
      segId: "missing-seg",
    };
    expect(resolveAnchorDomNode(container, pageAnchor)).toBe(pageEl);
    expect(jumpToSourceAnchorSync(container, pageAnchor).matchedBy).toBe("page");

    // Also supports data-page fallback
    const pageOnlyContainer = document.createElement("div");
    const divPage = document.createElement("div");
    divPage.dataset.page = "12";
    pageOnlyContainer.append(divPage);
    expect(resolveAnchorDomNode(pageOnlyContainer, { srcId: SRC_ID, page: 12 })).toBe(divPage);
  });

  it("maintains <15ms synchronous jump and driftPx <= 12 across 20 round-trip mode switches on a 40-page layout", () => {
    // Build 3 distinct 40-page layouts simulating original / reading / bilingual heights
    const buildLayout = (pageHeightPx: number) => {
      const container = document.createElement("div");
      const tops = new Map<HTMLElement, number>();
      for (let page = 1; page <= 40; page += 1) {
        const section = document.createElement("section");
        section.dataset.sourcePage = String(page);
        const pageTop = (page - 1) * pageHeightPx;
        tops.set(section, pageTop);

        const seg = document.createElement("p");
        seg.dataset.segId = `p${page}-s2`;
        tops.set(seg, pageTop + Math.round(pageHeightPx * 0.45));
        section.append(seg);

        const eq = document.createElement("figure");
        eq.dataset.eqHash = `${page.toString(16).padStart(8, "0")}`;
        tops.set(eq, pageTop + Math.round(pageHeightPx * 0.7));
        section.append(eq);

        container.append(section);
      }
      attachMockGeometry(container, tops);
      return container;
    };

    const layouts = [buildLayout(1000), buildLayout(760), buildLayout(1180)];
    const anchor: VellumAnchorV1 = {
      srcId: SRC_ID,
      page: 23,
      segId: "p23-s2",
      eqHash: (23).toString(16).padStart(8, "0"),
    };

    // Start at page 23 with a realistic visual offset inside viewport
    layouts[0]!.scrollTop = 22 * 1000 + 520;
    let currentIndex = 0;

    for (let step = 0; step < 20; step += 1) {
      const prevContainer = layouts[currentIndex]!;
      const nextIndex = (currentIndex + 1) % layouts.length;
      const nextContainer = layouts[nextIndex]!;

      const t0 = performance.now();
      const offsetBefore = captureViewportAnchorOffset(prevContainer, anchor);
      const result = jumpToSourceAnchorSync(nextContainer, anchor, offsetBefore);
      const elapsedMs = performance.now() - t0;

      expect(result.matchedBy).toBe("eqHash");
      expect(elapsedMs).toBeLessThan(15);
      expect(Math.abs(result.driftPx)).toBeLessThanOrEqual(12);

      currentIndex = nextIndex;
    }
  });
});
