// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  computeResidentPages,
  VellumPdfCanvasStage,
} from "./vellum-pdf-canvas-stage";

const pdfMock = vi.hoisted(() => ({
  getDocument: vi.fn(),
  createWorker: vi.fn(),
  render: vi.fn(),
  getTextContent: vi.fn(),
  destroy: vi.fn(),
  cancel: vi.fn(),
  workers: [] as Array<{ worker: object; destroy: ReturnType<typeof vi.fn> }>,
}));

vi.mock("../inbox/native-pdf-runtime", () => ({
  createPdfWorker: pdfMock.createWorker,
  loadPdfRuntime: async () => ({
    getDocument: pdfMock.getDocument,
  }),
}));

const SRC_ID = "33333333-3333-4333-8333-333333333333";
const SMALL_WEBP_DATA_URL = "data:image/webp;base64,UklGRh4AAABXRUJQVlA4TBEAAAAvAAAAAAfQ//73v/+BiOh/AAA=";

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  pdfMock.workers.length = 0;
  pdfMock.createWorker.mockImplementation(() => {
    const owned = { worker: {}, destroy: vi.fn() };
    pdfMock.workers.push(owned);
    return owned;
  });
  pdfMock.destroy.mockResolvedValue(undefined);
  pdfMock.render.mockImplementation(() => ({
    promise: Promise.resolve(),
    cancel: pdfMock.cancel,
  }));
  pdfMock.getTextContent.mockResolvedValue({ items: [{ str: "Sample text" }] });

  const mockCtx = {
    fillStyle: "",
    fillRect: vi.fn(),
    drawImage: vi.fn(),
  } as unknown as CanvasRenderingContext2D;

  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(mockCtx);
  vi.spyOn(HTMLCanvasElement.prototype, "toDataURL").mockReturnValue(SMALL_WEBP_DATA_URL);
  vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation((cb) => {
    cb(new Blob([new Uint8Array([1, 2, 3, 4])], { type: "image/webp" }));
  });

  const makePage = () => ({
    getViewport: ({ scale }: { scale: number }) => ({
      width: 600 * scale,
      height: 800 * scale,
      scale,
      userUnit: 1,
    }),
    getTextContent: pdfMock.getTextContent,
    render: pdfMock.render,
  });

  pdfMock.getDocument.mockReturnValue({
    promise: Promise.resolve({
      numPages: 40,
      getPage: async () => makePage(),
    }),
    destroy: pdfMock.destroy,
  });

  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

describe("VellumPdfCanvasStage (E2E-04 & E2E-05)", () => {
  it("computes strict +-3 resident sliding window (<= 7 pages)", () => {
    expect(Array.from(computeResidentPages(1, 40, 3))).toEqual([1, 2, 3, 4]);
    expect(Array.from(computeResidentPages(20, 40, 3))).toEqual([17, 18, 19, 20, 21, 22, 23]);
    expect(Array.from(computeResidentPages(40, 40, 3))).toEqual([37, 38, 39, 40]);
    expect(computeResidentPages(20, 40, 3).size).toBeLessThanOrEqual(7);
  });

  it("evicts departing pages only after <20KB WebP thumbnail onLoad settles, keeps <=7 active canvases, and has zero inline styles", async () => {
    await act(async () =>
      root.render(
        createElement(VellumPdfCanvasStage, {
          sourceId: SRC_ID,
          version: 1,
          name: "attention.pdf",
          href: "/api/opening/sources/test/download?version=1&disposition=inline#page=1",
          activeAnchor: { srcId: SRC_ID, page: 1 },
          isScanWithoutTextLayer: false,
        }),
      ),
    );

    // Zero inline style attributes across entire 40-page stage
    expect(host.querySelectorAll("[style]").length).toBe(0);

    const activeCanvasesPage1 = Array.from(host.querySelectorAll<HTMLCanvasElement>("canvas")).filter(
      (c) => c.width > 0,
    );
    expect(activeCanvasesPage1.length).toBeLessThanOrEqual(7);
    expect(activeCanvasesPage1.length).toBeGreaterThan(0);

    // Jump to page 20 (pages 1..4 leave resident window, pages 17..23 enter)
    await act(async () =>
      root.render(
        createElement(VellumPdfCanvasStage, {
          sourceId: SRC_ID,
          version: 1,
          name: "attention.pdf",
          href: "/api/opening/sources/test/download?version=1&disposition=inline#page=1",
          activeAnchor: { srcId: SRC_ID, page: 20 },
          isScanWithoutTextLayer: false,
        }),
      ),
    );

    // Departing pages 1..4 mount <20KB 0.25x WebP placeholder <img> BEFORE canvas.width resets to 0
    const thumb1 = host.querySelector<HTMLImageElement>('img[data-vellum-pdf-thumb="1"]');
    expect(thumb1).not.toBeNull();
    expect(thumb1!.getAttribute("src")).toContain("data:image/webp");
    expect(thumb1!.getAttribute("src")!.length).toBeLessThan(20 * 1024);

    // Canvas 1 is NOT cleared before thumbnail load settles (anti-gray-flash invariant)
    const canvas1 = host.querySelector<HTMLCanvasElement>('canvas[data-vellum-pdf-canvas="1"]')!;
    expect(canvas1.width).toBeGreaterThan(0);

    // Fire onLoad on all mounted thumbnails (simulating browser decode settle)
    const thumbs = host.querySelectorAll<HTMLImageElement>("img[data-vellum-pdf-thumb]");
    await act(async () => {
      for (const img of thumbs) {
        img.dispatchEvent(new Event("load"));
      }
    });

    // Now canvas 1..16 are strictly released (width === 0) and only 17..23 (<= 7) remain active
    expect(canvas1.width).toBe(0);
    expect(canvas1.height).toBe(0);
    const activeAfterEvict = Array.from(host.querySelectorAll<HTMLCanvasElement>("canvas")).filter(
      (c) => c.width > 0,
    );
    expect(activeAfterEvict.length).toBeLessThanOrEqual(7);
    for (const c of activeAfterEvict) {
      const p = Number(c.dataset.vellumPdfCanvas);
      expect(p).toBeGreaterThanOrEqual(17);
      expect(p).toBeLessThanOrEqual(23);
    }
    expect(host.querySelectorAll("[style]").length).toBe(0);
  });

  it("activates scan rescue strip when page 1 has empty text layer and dispatches cropped WebP File on SVG drag", async () => {
    pdfMock.getTextContent.mockResolvedValue({ items: [] });
    const onCropSolve = vi.fn(async () => undefined);

    await act(async () =>
      root.render(
        createElement(VellumPdfCanvasStage, {
          sourceId: SRC_ID,
          version: 1,
          name: "scanned-exam-50mb.pdf",
          href: "/api/opening/sources/scan/download?version=1&disposition=inline#page=1",
          activeAnchor: { srcId: SRC_ID, page: 1 },
          isScanWithoutTextLayer: false,
          onCropSolve,
        }),
      ),
    );

    // Scan rescue strip appears immediately upon page 1 text probe
    const strip = host.querySelector('[data-scan-rescue-strip="true"]');
    expect(strip).not.toBeNull();
    expect(strip!.textContent).toContain("未检出文字层 · 开启随框随解");

    // Enable crop mode
    const toggleBtn = host.querySelector<HTMLButtonElement>('[data-crop-mode-toggle="true"]')!;
    await act(async () => toggleBtn.click());

    // Drag across SVG overlay on page 1 from (100,200) to (600,500) on a 1000x1000 box
    const overlay = host.querySelector<SVGSVGElement>('svg[data-crop-page="1"]')!;
    expect(overlay).not.toBeNull();
    overlay.getBoundingClientRect = () =>
      ({
        left: 0,
        top: 0,
        width: 1000,
        height: 1000,
        right: 1000,
        bottom: 1000,
        x: 0,
        y: 0,
        toJSON: () => ({}),
      }) as DOMRect;

    await act(async () => {
      overlay.dispatchEvent(
        new MouseEvent("pointerdown", { clientX: 100, clientY: 200, bubbles: true }),
      );
      overlay.dispatchEvent(
        new MouseEvent("pointermove", { clientX: 600, clientY: 500, bubbles: true }),
      );
      overlay.dispatchEvent(
        new MouseEvent("pointerup", { clientX: 600, clientY: 500, bubbles: true }),
      );
    });

    const rectEl = overlay.querySelector('[data-crop-rect="true"]');
    expect(rectEl).not.toBeNull();
    expect(rectEl!.getAttribute("x")).toBe("100");
    expect(rectEl!.getAttribute("y")).toBe("200");
    expect(rectEl!.getAttribute("width")).toBe("500");
    expect(rectEl!.getAttribute("height")).toBe("300");

    // Submit crop-to-solve -> emits WebP File & exact normalized rect
    const solveBtn = host.querySelector<HTMLButtonElement>('[data-crop-solve-submit="true"]')!;
    await act(async () => solveBtn.click());

    expect(onCropSolve).toHaveBeenCalledTimes(1);
    const [cropFile, cropRect] = onCropSolve.mock.calls[0]! as unknown as [
      File,
      { page: number; x: number; y: number; w: number; h: number },
    ];
    expect(cropFile).toBeInstanceOf(File);
    expect(cropFile.type).toBe("image/webp");
    expect(cropRect).toEqual({ page: 1, x: 100, y: 200, w: 500, h: 300 });
    expect(host.querySelectorAll("[style]").length).toBe(0);
  });

  it("awaits task.destroy() strictly before calling ownedWorker.destroy()", async () => {
    let resolveDestroy!: () => void;
    pdfMock.destroy.mockImplementationOnce(
      () => new Promise<void>((resolve) => { resolveDestroy = resolve; }),
    );

    await act(async () =>
      root.render(
        createElement(VellumPdfCanvasStage, {
          sourceId: SRC_ID,
          version: 1,
          name: "paper.pdf",
          href: "/api/opening/sources/a/download?version=1",
          activeAnchor: { srcId: SRC_ID, page: 1 },
          isScanWithoutTextLayer: false,
        }),
      ),
    );

    const firstWorker = pdfMock.workers[0]!;
    await act(async () => root.unmount());
    expect(pdfMock.destroy).toHaveBeenCalledTimes(1);
    expect(firstWorker.destroy).not.toHaveBeenCalled();

    await act(async () => resolveDestroy());
    expect(firstWorker.destroy).toHaveBeenCalledTimes(1);

    root = createRoot(host);
  });
});
