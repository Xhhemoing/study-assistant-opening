// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { selectedReaderExcerpt } from "../inbox/source-reader-selection";
import {
  BilingualReadingGrid,
  shouldDisablePyodidePreload,
} from "./bilingual-reading-grid";
import type { ReadingSegmentBlock, SymbolPerspectiveAnchor } from "./stage-types";

const SRC_ID = "22222222-2222-4222-8222-222222222222";

let host: HTMLDivElement;
let root: Root;
let observerCallback: IntersectionObserverCallback | null = null;
let observedOptions: IntersectionObserverInit | undefined;
const observedElements = new Set<Element>();

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  observedElements.clear();
  observerCallback = null;
  observedOptions = undefined;

  vi.stubGlobal(
    "IntersectionObserver",
    class MockIntersectionObserver {
      constructor(cb: IntersectionObserverCallback, options?: IntersectionObserverInit) {
        observerCallback = cb;
        observedOptions = options;
      }
      observe(el: Element) {
        observedElements.add(el);
      }
      unobserve(el: Element) {
        observedElements.delete(el);
      }
      disconnect() {
        observedElements.clear();
      }
    },
  );

  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function build40Page200EquationBlocks(): ReadingSegmentBlock[] {
  const blocks: ReadingSegmentBlock[] = [];
  let eqCount = 0;
  for (let page = 1; page <= 40; page += 1) {
    blocks.push({
      segId: `p${page}-h1`,
      page,
      kind: "heading",
      sourceText: `Section ${page}: Variational Scaling`,
      translatedText: `第 ${page} 节：变分缩放机制`,
    });
    blocks.push({
      segId: `p${page}-p1`,
      page,
      kind: "paragraph",
      sourceText:
        page === 40
          ? "Final page 40 tail paragraph confirming native Ctrl+F reachability across the full paper."
          : `Page ${page} prose discussing λ scaling and attention variance.`,
      translatedText:
        page === 40
          ? "第 40 页尾段，验证浏览器原生 Ctrl+F 全文直达。"
          : `第 ${page} 页中文对照，讨论 λ 缩放与注意力方差。`,
      lowConfidenceOcr: page === 2,
    });
    for (let e = 1; e <= 5; e += 1) {
      eqCount += 1;
      blocks.push({
        segId: `p${page}-eq-${e}`,
        page,
        kind: "display_equation",
        eqHash: eqCount.toString(16).padStart(8, "0"),
        sourceText: `Equation ${eqCount}: Attention(Q, K, V) = softmax(Q K^T / sqrt(d_k)) V`,
        latex: `\\mathrm{Attention}_{${eqCount}}(Q,K,V)=\\mathrm{softmax}(\\frac{QK^T}{\\sqrt{d_k}})V`,
      });
    }
  }
  return blocks;
}

describe("BilingualReadingGrid (E2E-04)", () => {
  it("mounts all 40 pages and 200 display equations in one pass (<2.5MB DOM, zero content-visibility, zero inline styles) for 100% native Ctrl+F", async () => {
    const blocks = build40Page200EquationBlocks();
    const symbols: SymbolPerspectiveAnchor[] = [
      {
        id: "sym-1",
        symbol: "λ",
        definition: "Regularization scaling coefficient",
        latex: "\\lambda",
        anchor: { srcId: SRC_ID, page: 1, segId: "p1-p1" },
      },
    ];

    await act(async () =>
      root.render(
        createElement(BilingualReadingGrid, {
          sourceId: SRC_ID,
          version: 3,
          blocks,
          bilingual: true,
          symbolAnchors: symbols,
          onOpenPortal: vi.fn(),
        }),
      ),
    );

    // Zero inline style attributes anywhere
    expect(host.querySelectorAll("[style]").length).toBe(0);

    // Page 40 tail paragraph & equation #200 exist in live active DOM on first frame
    const p40 = host.querySelector<HTMLElement>('[data-seg-id="p40-p1"]');
    expect(p40).not.toBeNull();
    expect(p40!.textContent).toContain("Final page 40 tail paragraph");
    expect(p40!.closest("[hidden]")).toBeNull();

    const eq200 = host.querySelector<HTMLElement>('[data-seg-id="p40-eq-5"]');
    expect(eq200).not.toBeNull();
    expect(eq200!.textContent).toContain("Equation 200");
    expect(eq200!.className).toContain("col-span-full");
    expect(eq200!.getAttribute("data-equation-hydrated")).toBe("false");

    // Zero content-visibility anywhere in rendered markup & DOM size < 2.5MB
    const serialized = host.innerHTML;
    expect(serialized).not.toContain("content-visibility");
    expect(Buffer.byteLength(serialized, "utf8")).toBeLessThan(2.5 * 1024 * 1024);

    // Bilingual grid uses md:grid-cols-2 and line-locks source + translation
    const page1Section = host.querySelector<HTMLElement>('section[data-source-page="1"]')!;
    expect(page1Section.className).toContain("md:grid-cols-2");
    expect(page1Section.dataset.studyReadingText).toBe("true");
    expect(page1Section.dataset.sourceId).toBe(SRC_ID);
    expect(page1Section.dataset.sourceVersion).toBe("3");
    expect(page1Section.dataset.pageKind).toBe("physical");

    // Shared IntersectionObserver uses 1200px rootMargin and hydrates equation on intersection
    expect(observedOptions?.rootMargin).toBe("1200px 0px");
    expect(observedElements.size).toBe(200);

    await act(async () => {
      observerCallback?.(
        [{ isIntersecting: true, target: eq200! } as unknown as IntersectionObserverEntry],
        {} as IntersectionObserver,
      );
    });
    expect(eq200!.getAttribute("data-equation-hydrated")).toBe("true");
    expect(eq200!.querySelector('[data-equation-rendered="true"]')).not.toBeNull();
  });

  it("supports selectedReaderExcerpt(), accessible low-confidence OCR badges, and mobile/low-RAM Pyodide gate", async () => {
    const blocks: ReadingSegmentBlock[] = [
      {
        segId: "p2-ocr",
        page: 2,
        kind: "paragraph",
        sourceText: "Blurred formula segment needing check.",
        translatedText: "模糊公式段落待核对。",
        lowConfidenceOcr: true,
      },
    ];
    const onOpenPortal = vi.fn();

    await act(async () =>
      root.render(
        createElement(BilingualReadingGrid, {
          sourceId: SRC_ID,
          version: 5,
          blocks,
          bilingual: false,
          symbolAnchors: [],
          onOpenPortal,
        }),
      ),
    );

    const pNode = host.querySelector<HTMLElement>('[data-seg-id="p2-ocr"]')!;
    const textNode = pNode.firstChild!;
    const excerpt = selectedReaderExcerpt(host, SRC_ID, 5, {
      anchorNode: textNode,
      focusNode: textNode,
      isCollapsed: false,
      toString: () => "Blurred formula segment",
    });
    expect(excerpt).toEqual({
      sourceId: SRC_ID,
      version: 5,
      page: 2,
      text: "Blurred formula segment",
    });

    // Low-confidence OCR badge has explicit text + aria-label
    const badge = host.querySelector<HTMLButtonElement>('[data-ocr-suspect-badge="p2-ocr"]')!;
    expect(badge).not.toBeNull();
    expect(badge.textContent).toContain("待校");
    expect(badge.getAttribute("aria-label")).toBe("识别待校对");

    await act(async () => badge.click());
    expect(onOpenPortal).toHaveBeenCalledWith(
      badge,
      expect.objectContaining({ kind: "ocr_suspect", segId: "p2-ocr" }),
    );

    // Hardware gate for Pyodide preload
    expect(shouldDisablePyodidePreload({ innerWidth: 390, deviceMemory: 8 })).toBe(true);
    expect(shouldDisablePyodidePreload({ innerWidth: 1280, deviceMemory: 2 })).toBe(true);
    expect(shouldDisablePyodidePreload({ innerWidth: 1280, deviceMemory: 8 })).toBe(false);
  });
});
