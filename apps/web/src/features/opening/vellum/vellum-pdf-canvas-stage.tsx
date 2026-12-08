"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from "react";
import type { PDFDocumentProxy, RenderTask } from "pdfjs-dist";
import { Crop, Loader2, RefreshCw, Sparkles, X } from "lucide-react";
import { createPdfWorker, loadPdfRuntime, type PdfRuntime } from "../inbox/native-pdf-runtime";
import { pdfPreviewLocation } from "../inbox/native-pdf-preview";
import { userFacingMessage } from "../../../lib/user-facing-error";
import type { NormalizedCropRect, VellumAnchorV1 } from "./stage-types";

export const VELLUM_PDF_RESIDENT_RADIUS = 3;
export const VELLUM_PDF_THUMB_MAX_ENTRIES = 40;
export const VELLUM_PDF_THUMB_MAX_BYTES = 20 * 1024;
export const VELLUM_PDF_THUMB_SCALE = 0.25;
const DAY_PAPER_HEX = "#F8F5EE";
const NIGHT_PAPER_HEX = "#1D1F1C";

export type VellumPdfCanvasStageProps = {
  sourceId: string;
  version: number;
  name: string;
  href: string;
  activeAnchor: VellumAnchorV1;
  nightMode?: boolean;
  isScanWithoutTextLayer: boolean;
  onAnchorVisibleChange?: (anchor: VellumAnchorV1) => void;
  onCropSolve?: (cropFile: File, rect: NormalizedCropRect) => Promise<void>;
};

/**
 * Pure sliding-window resident page calculator.
 * With default radius = 3, strictly <= 7 canvases remain active at any moment.
 */
export function computeResidentPages(
  activePage: number,
  numPages: number,
  radius = VELLUM_PDF_RESIDENT_RADIUS,
): ReadonlySet<number> {
  const result = new Set<number>();
  if (numPages <= 0 || !Number.isFinite(numPages)) return result;
  const clampedRadius = Math.max(0, Math.floor(radius));
  const clampedActive = Math.min(numPages, Math.max(1, Math.floor(activePage || 1)));
  const start = Math.max(1, clampedActive - clampedRadius);
  const end = Math.min(numPages, clampedActive + clampedRadius);
  for (let p = start; p <= end; p += 1) {
    result.add(p);
  }
  return result;
}

function estimateDataUrlBytes(dataUrl: string): number {
  const commaIdx = dataUrl.indexOf(",");
  if (commaIdx === -1) return dataUrl.length;
  const base64 = dataUrl.slice(commaIdx + 1);
  return Math.ceil((base64.length * 3) / 4);
}

/**
 * Renders a <20KB 0.25x warm-paper WebP placeholder from an active page canvas
 * so sliding out of the +-3 window never flashes transparent gray.
 */
export function renderWarmPaperThumbnail(
  sourceCanvas: HTMLCanvasElement,
  nightMode = false,
): string | null {
  if (sourceCanvas.width <= 0 || sourceCanvas.height <= 0) return null;
  if (typeof document === "undefined") return null;

  const offscreen = document.createElement("canvas");
  offscreen.width = Math.max(1, Math.round(sourceCanvas.width * VELLUM_PDF_THUMB_SCALE));
  offscreen.height = Math.max(1, Math.round(sourceCanvas.height * VELLUM_PDF_THUMB_SCALE));

  const ctx = offscreen.getContext("2d");
  if (!ctx) return null;

  ctx.fillStyle = nightMode ? NIGHT_PAPER_HEX : DAY_PAPER_HEX;
  ctx.fillRect(0, 0, offscreen.width, offscreen.height);
  try {
    ctx.drawImage(sourceCanvas, 0, 0, offscreen.width, offscreen.height);
  } catch {
    // Some jsdom canvas mocks do not implement drawImage against another canvas.
  }

  let dataUrl = "";
  try {
    dataUrl = offscreen.toDataURL("image/webp", 0.5);
    if (estimateDataUrlBytes(dataUrl) >= VELLUM_PDF_THUMB_MAX_BYTES) {
      dataUrl = offscreen.toDataURL("image/webp", 0.32);
    }
  } catch {
    return null;
  }

  // Release offscreen bitmap immediately
  offscreen.width = 0;
  offscreen.height = 0;

  if (!dataUrl || !dataUrl.startsWith("data:")) return null;
  return dataUrl;
}

function upsertLruThumbnail(
  prev: ReadonlyMap<number, string>,
  page: number,
  url: string,
  maxEntries = VELLUM_PDF_THUMB_MAX_ENTRIES,
): Map<number, string> {
  const next = new Map(prev);
  if (next.has(page)) {
    next.delete(page);
  }
  next.set(page, url);
  while (next.size > maxEntries) {
    const oldestKey = next.keys().next().value;
    if (oldestKey === undefined) break;
    next.delete(oldestKey);
  }
  return next;
}

function dataUrlToBlob(dataUrl: string, fallbackMime = "image/webp"): Blob {
  const parts = dataUrl.split(",");
  const header = parts[0] ?? "";
  const body = parts[1] ?? "";
  const mimeMatch = /data:([^;]+);base64/i.exec(header);
  const mime = mimeMatch?.[1] ?? fallbackMime;
  if (typeof atob === "function" && body) {
    try {
      const binary = atob(body);
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i += 1) {
        bytes[i] = binary.charCodeAt(i);
      }
      return new Blob([bytes], { type: mime });
    } catch {
      // Fallback below
    }
  }
  return new Blob([body], { type: mime });
}

async function extractCroppedWebpFile(
  sourceCanvas: HTMLCanvasElement | undefined,
  rect: NormalizedCropRect,
  nightMode: boolean,
): Promise<File> {
  const filename = `vellum-crop-p${rect.page}.webp`;
  if (typeof document === "undefined") {
    return new File([new Uint8Array([0])], filename, { type: "image/webp" });
  }

  const cropCanvas = document.createElement("canvas");
  const srcW = sourceCanvas && sourceCanvas.width > 0 ? sourceCanvas.width : 1000;
  const srcH = sourceCanvas && sourceCanvas.height > 0 ? sourceCanvas.height : 1000;
  const sx = Math.round((rect.x / 1000) * srcW);
  const sy = Math.round((rect.y / 1000) * srcH);
  const sw = Math.max(1, Math.round((rect.w / 1000) * srcW));
  const sh = Math.max(1, Math.round((rect.h / 1000) * srcH));

  cropCanvas.width = sw;
  cropCanvas.height = sh;
  const ctx = cropCanvas.getContext("2d");
  if (ctx) {
    ctx.fillStyle = nightMode ? NIGHT_PAPER_HEX : DAY_PAPER_HEX;
    ctx.fillRect(0, 0, sw, sh);
    if (sourceCanvas && sourceCanvas.width > 0 && sourceCanvas.height > 0) {
      try {
        ctx.drawImage(sourceCanvas, sx, sy, sw, sh, 0, 0, sw, sh);
      } catch {
        // jsdom mock canvas fallback
      }
    }
  }

  const blob = await new Promise<Blob>((resolve) => {
    if (typeof cropCanvas.toBlob === "function") {
      try {
        cropCanvas.toBlob(
          (result) => {
            if (result) {
              resolve(result);
            } else {
              const fallbackUrl =
                typeof cropCanvas.toDataURL === "function"
                  ? cropCanvas.toDataURL("image/webp", 0.85)
                  : "data:image/webp;base64,AA==";
              resolve(dataUrlToBlob(fallbackUrl, "image/webp"));
            }
          },
          "image/webp",
          0.85,
        );
        return;
      } catch {
        // Fall back to toDataURL
      }
    }
    const url =
      typeof cropCanvas.toDataURL === "function"
        ? cropCanvas.toDataURL("image/webp", 0.85)
        : "data:image/webp;base64,AA==";
    resolve(dataUrlToBlob(url, "image/webp"));
  });

  cropCanvas.width = 0;
  cropCanvas.height = 0;
  return new File([blob], filename, { type: "image/webp" });
}

type PageViewportDim = { width: number; height: number };

type DragState = {
  page: number;
  startX: number;
  startY: number;
  currentX: number;
  currentY: number;
};

function clampNorm(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(1000, Math.max(0, Math.round(value)));
}

function dragToNormalizedRect(drag: DragState): NormalizedCropRect {
  const x1 = clampNorm(Math.min(drag.startX, drag.currentX));
  const y1 = clampNorm(Math.min(drag.startY, drag.currentY));
  const x2 = clampNorm(Math.max(drag.startX, drag.currentX));
  const y2 = clampNorm(Math.max(drag.startY, drag.currentY));
  return {
    page: drag.page,
    x: x1,
    y: y1,
    w: Math.max(0, x2 - x1),
    h: Math.max(0, y2 - y1),
  };
}

/**
 * Multi-page Kyoto Vellum PDF canvas stage:
 * - Strictly <= 7 active canvases via +-3 sliding window (`computeResidentPages`)
 * - Anti-flash <20KB 0.25x warm-paper WebP placeholder cached in LRU(40);
 *   resets `canvas.width = 0; canvas.height = 0` ONLY after `<img onLoad>` / decode settles
 * - Safe PDFWorker teardown (`await task?.destroy()` strictly before `ownedWorker?.destroy()`)
 * - Zero inline `style={...}` or `.style.*` anywhere (SVG viewBox geometry + 0..1000 SVG crop box)
 * - Scan rescue (E2E-05): prioritizes page 1, detects empty text layer, enables crop-to-solve
 */
export function VellumPdfCanvasStage({
  sourceId,
  version,
  name,
  href,
  activeAnchor,
  nightMode = false,
  isScanWithoutTextLayer,
  onAnchorVisibleChange,
  onCropSolve,
}: VellumPdfCanvasStageProps) {
  const [pdfDoc, setPdfDoc] = useState<PDFDocumentProxy | null>(null);
  const [numPages, setNumPages] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [revision, setRevision] = useState(0);
  const [pageDims, setPageDims] = useState<ReadonlyMap<number, PageViewportDim>>(() => new Map());
  const [defaultDim, setDefaultDim] = useState<PageViewportDim>({ width: 612, height: 792 });
  const [detectedScan, setDetectedScan] = useState(false);

  const [thumbMap, setThumbMap] = useState<ReadonlyMap<number, string>>(() => new Map());
  const [cropModeEnabled, setCropModeEnabled] = useState(false);
  const [dragState, setDragState] = useState<DragState | null>(null);
  const [selectedCrop, setSelectedCrop] = useState<NormalizedCropRect | null>(null);
  const [solvingCrop, setSolvingCrop] = useState(false);

  const canvasMapRef = useRef<Map<number, HTMLCanvasElement>>(new Map());
  const pageContainerMapRef = useRef<Map<number, HTMLDivElement>>(new Map());
  const renderedPagesRef = useRef<Set<number>>(new Set());
  const [renderedPages, setRenderedPages] = useState<ReadonlySet<number>>(() => new Set());
  const pendingReleaseRef = useRef<Set<number>>(new Set());
  const renderTasksRef = useRef<Map<number, RenderTask>>(new Map());
  const residentRef = useRef<ReadonlySet<number>>(new Set());

  const parsedHref = useMemo(() => pdfPreviewLocation(href), [href]);
  const docUrl = parsedHref.url;
  const externalActivePage = Math.max(1, activeAnchor.page || parsedHref.page);
  const [scrolledActivePage, setScrolledActivePage] = useState<number>(externalActivePage);
  useEffect(() => {
    setScrolledActivePage(externalActivePage);
  }, [externalActivePage]);

  const activePage = scrolledActivePage;
  const residentPages = useMemo(
    () => computeResidentPages(activePage, numPages, VELLUM_PDF_RESIDENT_RADIUS),
    [activePage, numPages],
  );
  residentRef.current = residentPages;

  // Track visible PDF pages automatically on scroll so scrolling past page 4 advances +-3 window.
  useEffect(() => {
    if (numPages <= 0 || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(
      (entries) => {
        let bestPage: number | null = null;
        let bestRatio = 0;
        for (const entry of entries) {
          if (!entry.isIntersecting) continue;
          const raw = (entry.target as HTMLElement).dataset.vellumPdfPage;
          const p = raw ? Number.parseInt(raw, 10) : NaN;
          if (Number.isFinite(p) && p >= 1 && entry.intersectionRatio >= bestRatio) {
            bestRatio = entry.intersectionRatio;
            bestPage = p;
          }
        }
        if (bestPage !== null) {
          setScrolledActivePage((prev) => {
            if (prev === bestPage) return prev;
            onAnchorVisibleChange?.({ srcId: sourceId, page: bestPage });
            return bestPage;
          });
        }
      },
      { threshold: [0.25, 0.5, 0.75] },
    );
    for (const el of pageContainerMapRef.current.values()) {
      observer.observe(el);
    }
    return () => observer.disconnect();
  }, [numPages, onAnchorVisibleChange, sourceId]);

  const showScanRescue = isScanWithoutTextLayer || detectedScan;

  // Load PDF document with dedicated PDFWorker and safe teardown order.
  useEffect(() => {
    let active = true;
    let task: ReturnType<PdfRuntime["getDocument"]> | undefined;
    let ownedWorker: ReturnType<typeof createPdfWorker> | undefined;
    let disposal: Promise<void> | undefined;

    const dispose = () =>
      (disposal ??= (async () => {
        try {
          await task?.destroy();
        } finally {
          ownedWorker?.destroy();
        }
      })().catch(() => undefined));

    setPdfDoc(null);
    setNumPages(0);
    setError("");
    setLoading(true);
    setDetectedScan(false);
    setThumbMap(new Map());
    renderedPagesRef.current.clear();
    setRenderedPages(new Set());
    pendingReleaseRef.current.clear();

    const url = docUrl;

    void loadPdfRuntime()
      .then(async (runtime) => {
        if (!active) return;
        ownedWorker = createPdfWorker(runtime);
        const origin =
          typeof window !== "undefined" && window.location?.origin
            ? window.location.origin
            : "http://localhost";
        const assets = new URL("/api/opening/pdfjs-assets/5.4.624/", origin).href;
        task = runtime.getDocument({
          url,
          withCredentials: true,
          worker: ownedWorker.worker,
          cMapUrl: `${assets}cmaps/`,
          cMapPacked: true,
          standardFontDataUrl: `${assets}standard_fonts/`,
          wasmUrl: `${assets}wasm/`,
          iccUrl: `${assets}iccs/`,
          useWorkerFetch: true,
          disableAutoFetch: false,
          disableStream: false,
        });
        const documentProxy = await task.promise;
        if (!active) return;

        setPdfDoc(documentProxy);
        setNumPages(documentProxy.numPages);

        // E2E-05 Scan Rescue: prioritize page 1 immediately for geometry & text-layer detection.
        if (documentProxy.numPages >= 1) {
          try {
            const page1 = await documentProxy.getPage(1);
            if (!active) return;
            const vp = page1.getViewport({ scale: 1 });
            const dim = {
              width: Math.max(1, Math.round(vp.width)),
              height: Math.max(1, Math.round(vp.height)),
            };
            setDefaultDim(dim);
            setPageDims((prev) => {
              const next = new Map(prev);
              next.set(1, dim);
              return next;
            });
            const textContent = await page1.getTextContent();
            if (!active) return;
            const items = Array.isArray(textContent?.items) ? textContent.items : [];
            const hasVisibleText = items.some((item) => {
              const str = (item as { str?: unknown }).str;
              return typeof str === "string" && str.trim().length > 0;
            });
            if (items.length === 0 || !hasVisibleText) {
              setDetectedScan(true);
            }
          } catch {
            // Keep document usable even if text extraction probe fails on page 1.
          }
        }
      })
      .catch((reason) => {
        void dispose();
        if (active) {
          setError(userFacingMessage(reason, "PDF 暂不可读取，请重试或打开原件。"));
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
      for (const renderTask of renderTasksRef.current.values()) {
        try {
          renderTask.cancel();
        } catch {
          // Ignore already completed render tasks.
        }
      }
      renderTasksRef.current.clear();
      void dispose();
    };
  }, [docUrl, revision]);

  // Releases backing GPU/bitmap memory strictly after thumbnail <img> load/decode settles.
  const releaseCanvasMemory = useCallback((page: number) => {
    if (residentRef.current.has(page)) {
      pendingReleaseRef.current.delete(page);
      return;
    }
    const canvas = canvasMapRef.current.get(page);
    if (canvas && (canvas.width > 0 || canvas.height > 0)) {
      canvas.width = 0;
      canvas.height = 0;
    }
    renderedPagesRef.current.delete(page);
    setRenderedPages((prev) => {
      if (!prev.has(page)) return prev;
      const next = new Set(prev);
      next.delete(page);
      return next;
    });
    pendingReleaseRef.current.delete(page);
  }, []);

  // Render pages entering the +-3 resident window and snapshot thumbnails for pages leaving it.
  useEffect(() => {
    if (!pdfDoc || numPages <= 0) return;
    let active = true;

    // 1. Pages leaving resident window: snapshot warm-paper WebP placeholder BEFORE releasing canvas.
    const departing: number[] = [];
    for (const renderedPage of renderedPagesRef.current) {
      if (!residentPages.has(renderedPage)) {
        departing.push(renderedPage);
      }
    }

    if (departing.length > 0) {
      const capturedThumbs: Array<{ page: number; url: string }> = [];
      for (const page of departing) {
        const runningTask = renderTasksRef.current.get(page);
        if (runningTask) {
          try {
            runningTask.cancel();
          } catch {
            // Ignore cancel errors.
          }
          renderTasksRef.current.delete(page);
        }
        const canvas = canvasMapRef.current.get(page);
        if (canvas && canvas.width > 0 && canvas.height > 0) {
          const thumbUrl = renderWarmPaperThumbnail(canvas, nightMode);
          if (thumbUrl) {
            pendingReleaseRef.current.add(page);
            capturedThumbs.push({ page, url: thumbUrl });
          } else {
            // No thumbnail possible (e.g. missing 2d context): release immediately.
            releaseCanvasMemory(page);
          }
        }
      }

      if (capturedThumbs.length > 0) {
        setThumbMap((prev) => {
          let next = new Map(prev);
          for (const item of capturedThumbs) {
            next = upsertLruThumbnail(next, item.page, item.url);
          }
          return next;
        });
      }
    }

    // 2. Render pages in the +-3 window, prioritizing activePage (and page 1).
    const orderedPages = Array.from(residentPages).sort((a, b) => {
      if (a === activePage) return -1;
      if (b === activePage) return 1;
      if (a === 1) return -1;
      if (b === 1) return 1;
      return Math.abs(a - activePage) - Math.abs(b - activePage);
    });

    const dpr = typeof window !== "undefined" ? Math.min(window.devicePixelRatio || 1, 2) : 1;

    for (const pageNum of orderedPages) {
      pendingReleaseRef.current.delete(pageNum);
      if (renderedPagesRef.current.has(pageNum)) continue;
      const canvas = canvasMapRef.current.get(pageNum);
      if (!canvas) continue;

      void pdfDoc
        .getPage(pageNum)
        .then(async (pdfPage) => {
          if (!active || !residentRef.current.has(pageNum)) return;
          const viewport = pdfPage.getViewport({ scale: 1 });
          const vpW = Math.max(1, Math.round(viewport.width));
          const vpH = Math.max(1, Math.round(viewport.height));

          setPageDims((prev) => {
            const existing = prev.get(pageNum);
            if (existing && existing.width === vpW && existing.height === vpH) return prev;
            const next = new Map(prev);
            next.set(pageNum, { width: vpW, height: vpH });
            return next;
          });

          const targetCanvas = canvasMapRef.current.get(pageNum);
          if (!targetCanvas || !active || !residentRef.current.has(pageNum)) return;

          targetCanvas.width = Math.ceil(vpW * dpr);
          targetCanvas.height = Math.ceil(vpH * dpr);

          const context = targetCanvas.getContext("2d");
          if (!context) return;

          const renderTask = pdfPage.render({
            canvas: targetCanvas,
            canvasContext: context,
            viewport,
            transform: dpr === 1 ? undefined : [dpr, 0, 0, dpr, 0, 0],
          });
          renderTasksRef.current.set(pageNum, renderTask);
          await renderTask.promise;
          renderTasksRef.current.delete(pageNum);
          if (!active || !residentRef.current.has(pageNum)) return;
          renderedPagesRef.current.add(pageNum);
          setRenderedPages((prev) => {
            if (prev.has(pageNum)) return prev;
            const next = new Set(prev);
            next.add(pageNum);
            return next;
          });
        })
        .catch(() => {
          renderTasksRef.current.delete(pageNum);
        });
    }

    return () => {
      active = false;
    };
  }, [activePage, nightMode, numPages, pdfDoc, releaseCanvasMemory, residentPages]);

  const handlePointerDown = useCallback(
    (page: number, event: ReactPointerEvent<SVGSVGElement>) => {
      if (!cropModeEnabled) return;
      const bounds = event.currentTarget.getBoundingClientRect();
      if (bounds.width <= 0 || bounds.height <= 0) return;
      const x = clampNorm(((event.clientX - bounds.left) / bounds.width) * 1000);
      const y = clampNorm(((event.clientY - bounds.top) / bounds.height) * 1000);
      setSelectedCrop(null);
      setDragState({ page, startX: x, startY: y, currentX: x, currentY: y });
    },
    [cropModeEnabled],
  );

  const handlePointerMove = useCallback(
    (page: number, event: ReactPointerEvent<SVGSVGElement>) => {
      const bounds = event.currentTarget.getBoundingClientRect();
      if (bounds.width <= 0 || bounds.height <= 0) return;
      const x = clampNorm(((event.clientX - bounds.left) / bounds.width) * 1000);
      const y = clampNorm(((event.clientY - bounds.top) / bounds.height) * 1000);
      setDragState((current) => {
        if (!current || current.page !== page) return current;
        return { ...current, currentX: x, currentY: y };
      });
    },
    [],
  );

  const handlePointerUp = useCallback(
    (page: number, event: ReactPointerEvent<SVGSVGElement>) => {
      const bounds = event.currentTarget.getBoundingClientRect();
      const hasBounds = bounds.width > 0 && bounds.height > 0;
      const pointerX = hasBounds
        ? clampNorm(((event.clientX - bounds.left) / bounds.width) * 1000)
        : null;
      const pointerY = hasBounds
        ? clampNorm(((event.clientY - bounds.top) / bounds.height) * 1000)
        : null;
      setDragState((current) => {
        if (!current || current.page !== page) return current;
        const rect = dragToNormalizedRect({
          ...current,
          currentX: pointerX ?? current.currentX,
          currentY: pointerY ?? current.currentY,
        });
        if (rect.w >= 10 && rect.h >= 10) {
          setSelectedCrop(rect);
        }
        return null;
      });
    },
    [],
  );

  const handleCropSolveClick = useCallback(async () => {
    if (!selectedCrop || !onCropSolve || solvingCrop) return;
    const pageCanvas = canvasMapRef.current.get(selectedCrop.page);
    if (
      !renderedPagesRef.current.has(selectedCrop.page) ||
      !pageCanvas ||
      pageCanvas.width <= 0 ||
      pageCanvas.height <= 0
    ) {
      setScrolledActivePage(selectedCrop.page);
      return;
    }
    setSolvingCrop(true);
    try {
      const cropFile = await extractCroppedWebpFile(pageCanvas, selectedCrop, nightMode);
      await onCropSolve(cropFile, selectedCrop);
    } finally {
      setSolvingCrop(false);
    }
  }, [nightMode, onCropSolve, selectedCrop, solvingCrop]);

  const pageNumbers = useMemo(
    () => Array.from({ length: numPages }, (_, i) => i + 1),
    [numPages],
  );

  const activeBox = dragState ? dragToNormalizedRect(dragState) : selectedCrop;

  return (
    <div
      data-vellum-pdf-stage="true"
      data-source-id={sourceId}
      data-source-version={version}
      data-active-page={activePage}
      className="flex min-h-0 flex-1 flex-col gap-3 bg-(--vellum-rail) p-3"
    >
      {showScanRescue ? (
        <div
          data-scan-rescue-strip="true"
          role="region"
          aria-label="扫描件随框随解提示"
          className="flex flex-wrap items-center justify-between gap-2 rounded-tile border border-(--vellum-amber) bg-(--vellum-amber-soft) px-3.5 py-2 text-meta text-(--vellum-ink-primary)"
        >
          <div className="flex items-center gap-2">
            <Crop size={15} aria-hidden="true" className="shrink-0 text-(--vellum-amber)" />
            <span>未检出文字层 · 开启随框随解</span>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              data-crop-mode-toggle="true"
              aria-pressed={cropModeEnabled}
              onClick={() => {
                setCropModeEnabled((prev) => !prev);
                setSelectedCrop(null);
                setDragState(null);
              }}
              className={`inline-flex h-7 items-center gap-1.5 rounded-pill border px-3 text-cap font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-(--vellum-indigo) ${
                cropModeEnabled
                  ? "border-(--vellum-celadon) bg-(--vellum-celadon) text-(--vellum-float)"
                  : "border-(--vellum-hairline-strong) bg-(--vellum-float) text-(--vellum-ink-primary) hover:border-(--vellum-celadon)"
              }`}
            >
              <Crop size={13} aria-hidden="true" />
              <span>{cropModeEnabled ? "退出框选" : "开启随框随解"}</span>
            </button>
            {selectedCrop ? (
              <>
                <button
                  type="button"
                  data-crop-solve-submit="true"
                  disabled={solvingCrop || !renderedPages.has(selectedCrop.page)}
                  onClick={() => void handleCropSolveClick()}
                  className="inline-flex h-7 items-center gap-1.5 rounded-pill bg-(--vellum-celadon) px-3 text-cap font-medium text-(--vellum-float) transition-opacity hover:opacity-90 disabled:opacity-50"
                >
                  <Sparkles size={13} aria-hidden="true" />
                  <span>
                    {solvingCrop
                      ? "拆解中…"
                      : renderedPages.has(selectedCrop.page)
                        ? "拆解此题"
                        : "等待本页渲染…"}
                  </span>
                </button>
                <button
                  type="button"
                  aria-label="清除框选"
                  onClick={() => setSelectedCrop(null)}
                  className="inline-flex size-7 items-center justify-center rounded-pill border border-(--vellum-hairline) bg-(--vellum-float) text-(--vellum-ink-secondary) hover:text-(--vellum-ink-primary)"
                >
                  <X size={13} aria-hidden="true" />
                </button>
              </>
            ) : null}
          </div>
        </div>
      ) : null}

      {loading ? (
        <div
          role="status"
          className="flex items-center gap-2 rounded-tile border border-(--vellum-hairline) bg-(--vellum-float) px-3.5 py-2 text-meta text-(--vellum-ink-secondary)"
        >
          <Loader2 size={14} aria-hidden="true" className="animate-spin" />
          <span>正在铺开原页…</span>
        </div>
      ) : null}

      {error ? (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-2 rounded-tile border border-(--vellum-vermilion) bg-(--vellum-vermilion-soft) px-3.5 py-2.5 text-meta text-(--vellum-vermilion)"
        >
          <span>PDF 读取未完成：{error}</span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setRevision((v) => v + 1)}
              className="inline-flex h-7 items-center gap-1 rounded-pill border border-(--vellum-vermilion) bg-(--vellum-float) px-2.5 text-cap font-medium text-(--vellum-ink-primary)"
            >
              <RefreshCw size={12} aria-hidden="true" />
              <span>重试</span>
            </button>
            <a
              href={pdfPreviewLocation(href).url}
              target="_blank"
              rel="noreferrer"
              className="inline-flex h-7 items-center rounded-pill border border-(--vellum-hairline-strong) bg-(--vellum-float) px-2.5 text-cap font-medium text-(--vellum-ink-primary)"
            >
              打开原件
            </a>
          </div>
        </div>
      ) : null}

      <div className="flex flex-col gap-4">
        {pageNumbers.map((pageNum) => {
          const dim = pageDims.get(pageNum) ?? defaultDim;
          const isResident = residentPages.has(pageNum);
          const thumbUrl = thumbMap.get(pageNum);
          const pageBox = activeBox && activeBox.page === pageNum ? activeBox : null;

          return (
            <div
              key={pageNum}
              ref={(el) => {
                if (el) {
                  pageContainerMapRef.current.set(pageNum, el);
                } else {
                  pageContainerMapRef.current.delete(pageNum);
                }
              }}
              data-vellum-pdf-page={pageNum}
              data-page={pageNum}
              data-source-page={pageNum}
              data-resident={isResident ? "true" : "false"}
              onClick={() => {
                if (!cropModeEnabled && pageNum !== activePage) {
                  onAnchorVisibleChange?.({ srcId: sourceId, page: pageNum });
                }
              }}
              className="relative mx-auto w-full max-w-4xl overflow-hidden rounded-sm bg-(--vellum-float) shadow-card ring-1 ring-(--vellum-hairline) dark:brightness-90 dark:contrast-95"
            >
              {/* Aspect ratio spacer via SVG viewBox: zero inline style */}
              <svg
                viewBox={`0 0 ${dim.width} ${dim.height}`}
                className="pointer-events-none block h-auto w-full"
                aria-hidden="true"
              />

              {/* Warm-paper 0.25x WebP placeholder under canvas to prevent gray flash on eviction */}
              {thumbUrl ? (
                <img
                  src={thumbUrl}
                  alt=""
                  aria-hidden="true"
                  data-vellum-pdf-thumb={pageNum}
                  onLoad={() => {
                    if (pendingReleaseRef.current.has(pageNum) || !residentRef.current.has(pageNum)) {
                      releaseCanvasMemory(pageNum);
                    }
                  }}
                  ref={(imgEl) => {
                    if (
                      imgEl &&
                      pendingReleaseRef.current.has(pageNum) &&
                      !residentRef.current.has(pageNum)
                    ) {
                      if (typeof imgEl.decode === "function") {
                        void imgEl
                          .decode()
                          .then(() => releaseCanvasMemory(pageNum))
                          .catch(() => undefined);
                      } else if (imgEl.complete && imgEl.naturalWidth > 0) {
                        releaseCanvasMemory(pageNum);
                      }
                    }
                  }}
                  className="pointer-events-none absolute inset-0 h-full w-full object-contain"
                />
              ) : null}

              <canvas
                ref={(el) => {
                  if (el) {
                    canvasMapRef.current.set(pageNum, el);
                  } else {
                    canvasMapRef.current.delete(pageNum);
                  }
                }}
                width={0}
                height={0}
                data-vellum-pdf-canvas={pageNum}
                aria-label={`${name} · 第 ${pageNum} 页`}
                className="absolute inset-0 block h-full w-full"
              />

              {/* Scan crop-to-solve SVG overlay (0..1000 normalized, zero inline style) */}
              {cropModeEnabled ? (
                <svg
                  data-vellum-pdf-overlay="crop"
                  data-crop-page={pageNum}
                  viewBox="0 0 1000 1000"
                  preserveAspectRatio="none"
                  role="application"
                  aria-label={`第 ${pageNum} 页随框随解选区`}
                  onPointerDown={(e) => handlePointerDown(pageNum, e)}
                  onPointerMove={(e) => handlePointerMove(pageNum, e)}
                  onPointerUp={(e) => handlePointerUp(pageNum, e)}
                  className="absolute inset-0 z-20 h-full w-full cursor-crosshair touch-none"
                >
                  {pageBox && pageBox.w > 0 && pageBox.h > 0 ? (
                    <rect
                      data-crop-rect="true"
                      x={pageBox.x}
                      y={pageBox.y}
                      width={pageBox.w}
                      height={pageBox.h}
                      className="fill-(--vellum-celadon-soft) stroke-(--vellum-celadon) stroke-2"
                    />
                  ) : null}
                </svg>
              ) : null}
            </div>
          );
        })}
      </div>
    </div>
  );
}
