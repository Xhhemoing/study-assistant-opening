"use client";

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from "react";
import type { SourceRecord } from "@aistudy/contracts";
import { BookOpen, Crop, Languages, Network, Sparkles, X } from "lucide-react";
import { captureReaderReturnPoint, type ReaderReturnPoint } from "../inbox/reader-return-point";
import { sourcePreviewHref } from "../inbox/source-viewer";
import { MediaReader } from "../sources/media-reader";
import { normalizeSourceMime, sourcePreviewKind } from "../sources/preview-mime";
import {
  captureViewportAnchorOffset,
  jumpToSourceAnchorSync,
  type AnchorJumpResult,
} from "./anchor-jump";
import { BilingualReadingGrid } from "./bilingual-reading-grid";
import { InplacePortal } from "./inplace-portal";
import type {
  IcebreakerPack,
  NormalizedCropRect,
  PortalPayload,
  ReadingSegmentBlock,
  StageSubMode,
  VellumAnchorV1,
} from "./stage-types";
import { getVellumCopy, type VellumLocale } from "./vellum-copy";
import { VellumPdfCanvasStage } from "./vellum-pdf-canvas-stage";

export const BILINGUAL_EXPOSURE_DWELL_MS = 5000;

export type BilingualExposureEvent = {
  sourceId: string;
  version: number;
  page: number;
  dwellMs: number;
};

export type MediumStageProps = {
  source: SourceRecord;
  requestedVersion?: number;
  subMode: StageSubMode;
  bilingual: boolean;
  anchor: VellumAnchorV1;
  blocks: readonly ReadingSegmentBlock[];
  icebreaker?: IcebreakerPack | null;
  immersive?: boolean;
  nightMode?: boolean;
  locale?: VellumLocale;
  focusedSegId?: string | null;
  /** When true (e.g. bulk prefetch with x-vellum-prefetch: 1), bilingual exposure ack is strictly skipped. */
  prefetchMode?: boolean;
  onSubModeChange: (next: StageSubMode) => void;
  onBilingualChange: (next: boolean) => void;
  onAnchorChange: (next: VellumAnchorV1) => void;
  onCropSolve?: (cropFile: File, rect: NormalizedCropRect) => Promise<void>;
  onStartStarterBlindCard?: (card: NonNullable<IcebreakerPack["starterBlindCard"]>) => void;
  onBilingualExposureHeartbeat?: (event: BilingualExposureEvent) => void;
  onAnchorJumpResult?: (result: AnchorJumpResult) => void;
};

type ActivePortalState = {
  segId: string;
  payload: PortalPayload;
  returnPoint: ReaderReturnPoint;
};

type ImageDragState = {
  startX: number;
  startY: number;
  currentX: number;
  currentY: number;
};

function clampNorm(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(1000, Math.max(0, Math.round(value)));
}

function resolveStageMediaKind(mime: string): "pdf" | "text" | "image" | "media" {
  const normalized = normalizeSourceMime(mime);
  if (normalized.startsWith("audio/") || normalized.startsWith("video/")) {
    return "media";
  }
  const kind = sourcePreviewKind(normalized);
  if (kind === "pdf" || kind === "image" || kind === "text") {
    return kind;
  }
  return "text";
}

/**
 * Unified Kyoto Vellum paper stage:
 * - Constant `h-9` (36px) embedded header (`[ 原页 | 精读 | 图谱 ]` + `双语对照` + 90s icebreaker micro-pill)
 * - In-place MIME switching (`pdf / text / image / audio|video -> MediaReader`)
 * - Synchronous cross-mode anchor jump (`driftPx <= 12`)
 * - `5000ms` bilingual dwell exposure heartbeat (strictly suppressed during bulk prefetch)
 */
export function MediumStage({
  source,
  requestedVersion,
  subMode,
  bilingual,
  anchor,
  blocks,
  icebreaker = null,
  immersive = false,
  nightMode = false,
  locale = "zh-CN",
  focusedSegId = null,
  prefetchMode = false,
  onSubModeChange,
  onBilingualChange,
  onAnchorChange,
  onCropSolve,
  onStartStarterBlindCard,
  onBilingualExposureHeartbeat,
  onAnchorJumpResult,
}: MediumStageProps) {
  const copy = getVellumCopy(locale);
  const isEn = locale === "en";
  const effectiveVersion = requestedVersion ?? source.version;
  const mediaKind = useMemo(() => resolveStageMediaKind(source.mime), [source.mime]);

  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const pendingOffsetRef = useRef<number | null>(null);
  const [activePortal, setActivePortal] = useState<ActivePortalState | null>(null);

  // Image crop-to-solve state (reuses identical 0..1000 SVG overlay pattern)
  const [imageCropEnabled, setImageCropEnabled] = useState(false);
  const [imageDrag, setImageDrag] = useState<ImageDragState | null>(null);
  const [imageCropRect, setImageCropRect] = useState<NormalizedCropRect | null>(null);
  const [imageCropSolving, setImageCropSolving] = useState(false);

  const captureBeforeSwitch = useCallback(() => {
    if (!scrollContainerRef.current) return;
    pendingOffsetRef.current = captureViewportAnchorOffset(scrollContainerRef.current, anchor);
  }, [anchor]);

  const handleSelectSubMode = useCallback(
    (next: StageSubMode) => {
      if (next === subMode) return;
      captureBeforeSwitch();
      setActivePortal(null);
      onSubModeChange(next);
    },
    [captureBeforeSwitch, onSubModeChange, subMode],
  );

  const handleToggleBilingual = useCallback(() => {
    captureBeforeSwitch();
    onBilingualChange(!bilingual);
  }, [bilingual, captureBeforeSwitch, onBilingualChange]);

  // Synchronous anchor jump with offset compensation after subMode/bilingual/anchor change.
  useLayoutEffect(() => {
    const container = scrollContainerRef.current;
    if (!container) return;
    const prevOffset = pendingOffsetRef.current ?? 0;
    pendingOffsetRef.current = null;
    const result = jumpToSourceAnchorSync(container, anchor, prevOffset);
    onAnchorJumpResult?.(result);
  }, [
    anchor.eqHash,
    anchor.page,
    anchor.segId,
    anchor.srcId,
    bilingual,
    onAnchorJumpResult,
    subMode,
  ]);

  // 5000ms bilingual dwell exposure heartbeat (never fires on bulk prefetch or hidden tab).
  useEffect(() => {
    if (!onBilingualExposureHeartbeat) return;
    if (prefetchMode) return;
    const isReadingVisible =
      (mediaKind === "pdf" && subMode === "reading") ||
      (mediaKind === "text" && subMode !== "graph");
    if (!isReadingVisible || !bilingual) return;
    if (typeof document !== "undefined" && document.visibilityState === "hidden") return;

    let cancelled = false;
    const timer = setTimeout(() => {
      if (cancelled) return;
      if (typeof document !== "undefined" && document.visibilityState === "hidden") return;
      onBilingualExposureHeartbeat({
        sourceId: source.id,
        version: effectiveVersion,
        page: anchor.page,
        dwellMs: BILINGUAL_EXPOSURE_DWELL_MS,
      });
    }, BILINGUAL_EXPOSURE_DWELL_MS);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [
    anchor.page,
    bilingual,
    effectiveVersion,
    mediaKind,
    onBilingualExposureHeartbeat,
    prefetchMode,
    source.id,
    subMode,
  ]);

  const handleOpenPortal = useCallback(
    (triggerEl: HTMLElement, payload: PortalPayload) => {
      const returnPoint = captureReaderReturnPoint(triggerEl);
      const segId =
        payload.kind === "symbol"
          ? payload.item.anchor.segId ?? triggerEl.closest<HTMLElement>("[data-seg-id]")?.dataset.segId ?? ""
          : payload.kind === "equation"
            ? payload.anchor.segId ?? payload.eqHash
            : payload.kind === "ocr_suspect"
              ? payload.segId
              : payload.anchor.segId ?? "";
      setActivePortal({ segId, payload, returnPoint });
    },
    [],
  );

  const handleClosePortal = useCallback(() => {
    setActivePortal(null);
  }, []);

  const handleJumpToDefinition = useCallback(
    (targetAnchor: VellumAnchorV1) => {
      captureBeforeSwitch();
      setActivePortal(null);
      onAnchorChange(targetAnchor);
    },
    [captureBeforeSwitch, onAnchorChange],
  );

  const handleImagePointerDown = useCallback(
    (event: ReactPointerEvent<SVGSVGElement>) => {
      if (!imageCropEnabled) return;
      const bounds = event.currentTarget.getBoundingClientRect();
      if (bounds.width <= 0 || bounds.height <= 0) return;
      const x = clampNorm(((event.clientX - bounds.left) / bounds.width) * 1000);
      const y = clampNorm(((event.clientY - bounds.top) / bounds.height) * 1000);
      setImageCropRect(null);
      setImageDrag({ startX: x, startY: y, currentX: x, currentY: y });
    },
    [imageCropEnabled],
  );

  const handleImagePointerMove = useCallback((event: ReactPointerEvent<SVGSVGElement>) => {
    const bounds = event.currentTarget.getBoundingClientRect();
    if (bounds.width <= 0 || bounds.height <= 0) return;
    const x = clampNorm(((event.clientX - bounds.left) / bounds.width) * 1000);
    const y = clampNorm(((event.clientY - bounds.top) / bounds.height) * 1000);
    setImageDrag((current) => {
      if (!current) return null;
      return { ...current, currentX: x, currentY: y };
    });
  }, []);

  const handleImagePointerUp = useCallback(
    (event: ReactPointerEvent<SVGSVGElement>) => {
      const bounds = event.currentTarget.getBoundingClientRect();
      const hasBounds = bounds.width > 0 && bounds.height > 0;
      const pointerX = hasBounds
        ? clampNorm(((event.clientX - bounds.left) / bounds.width) * 1000)
        : null;
      const pointerY = hasBounds
        ? clampNorm(((event.clientY - bounds.top) / bounds.height) * 1000)
        : null;
      setImageDrag((current) => {
        if (!current) return null;
        const endX = pointerX ?? current.currentX;
        const endY = pointerY ?? current.currentY;
        const x1 = Math.min(current.startX, endX);
        const y1 = Math.min(current.startY, endY);
        const w = Math.abs(endX - current.startX);
        const h = Math.abs(endY - current.startY);
        if (w >= 10 && h >= 10) {
          setImageCropRect({ page: anchor.page || 1, x: x1, y: y1, w, h });
        }
        return null;
      });
    },
    [anchor.page],
  );

  const handleImageCropSolve = useCallback(async () => {
    if (!imageCropRect || !onCropSolve || imageCropSolving) return;
    setImageCropSolving(true);
    try {
      const file = new File(
        [new Uint8Array([0])],
        `image-crop-p${imageCropRect.page}.webp`,
        { type: "image/webp" },
      );
      await onCropSolve(file, imageCropRect);
    } finally {
      setImageCropSolving(false);
    }
  }, [imageCropRect, imageCropSolving, onCropSolve]);

  const previewHref = useMemo(
    () => sourcePreviewHref(source.id, effectiveVersion, anchor.page),
    [anchor.page, effectiveVersion, source.id],
  );

  const symbolAnchors = icebreaker?.status === "ready" ? icebreaker.symbols : [];
  const isScanWithoutTextLayer =
    mediaKind === "pdf" &&
    blocks.length === 0 &&
    (source.parseState === "ready" || source.parseState === "unsupported");

  const activeImageBox = imageDrag
    ? {
        x: Math.min(imageDrag.startX, imageDrag.currentX),
        y: Math.min(imageDrag.startY, imageDrag.currentY),
        w: Math.abs(imageDrag.currentX - imageDrag.startX),
        h: Math.abs(imageDrag.currentY - imageDrag.startY),
      }
    : imageCropRect;

  const subModeTabs: readonly { id: StageSubMode; label: string }[] = [
    { id: "original", label: isEn ? "Original" : "原页" },
    { id: "reading", label: isEn ? "Reading" : "精读" },
    { id: "graph", label: isEn ? "Graph" : "图谱" },
  ];

  return (
    <div
      data-medium-stage="true"
      data-media-kind={mediaKind}
      data-stage-submode={subMode}
      data-immersive={immersive ? "true" : "false"}
      className="flex h-full min-h-0 flex-1 flex-col bg-(--vellum-paper) text-(--vellum-ink-primary)"
    >
      {/* Constant 36px (h-9) embedded paper stage header */}
      <div
        data-medium-stage-header="true"
        className="flex h-9 shrink-0 items-center justify-between gap-2 border-b border-(--vellum-hairline) bg-(--vellum-rail) px-3"
      >
        <div
          role="tablist"
          aria-label={isEn ? "Paper stage view" : "纸面子形态切换"}
          className="inline-flex items-center gap-0.5 rounded-pill border border-(--vellum-hairline) bg-(--vellum-paper) p-0.5"
        >
          {subModeTabs.map((tab) => {
            const selected = subMode === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={selected}
                data-stage-submode-tab={tab.id}
                onClick={() => handleSelectSubMode(tab.id)}
                className={`inline-flex h-6 items-center gap-1 rounded-pill px-2.5 text-cap font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-(--vellum-indigo) ${
                  selected
                    ? "bg-(--vellum-float) text-(--vellum-ink-primary) shadow-xs"
                    : "text-(--vellum-ink-secondary) hover:text-(--vellum-ink-primary)"
                }`}
              >
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>

        <div className="flex items-center gap-2">
          {icebreaker?.status === "ready" ? (
            <span
              data-icebreaker-pill="ready"
              className="hidden items-center gap-1 rounded-pill border border-(--vellum-celadon) bg-(--vellum-celadon-soft) px-2 py-0.5 text-cap font-medium text-(--vellum-celadon) sm:inline-flex"
            >
              <Sparkles size={11} aria-hidden="true" />
              <span>{isEn ? `${icebreaker.symbols.length} symbols linked` : `已织 ${icebreaker.symbols.length} 枚符号锚点`}</span>
            </span>
          ) : icebreaker?.status === "pending" ? (
            <span
              data-icebreaker-pill="pending"
              className="hidden items-center gap-1 rounded-pill border border-(--vellum-hairline) bg-(--vellum-float) px-2 py-0.5 text-cap text-(--vellum-ink-secondary) sm:inline-flex"
            >
              <span>{isEn ? "Weaving symbols…" : "正在织入前 3 页符号…"}</span>
            </span>
          ) : null}

          <button
            type="button"
            data-bilingual-toggle="true"
            aria-pressed={bilingual}
            onClick={handleToggleBilingual}
            className={`inline-flex h-6 items-center gap-1 rounded-pill border px-2.5 text-cap font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-(--vellum-indigo) ${
              bilingual
                ? "border-(--vellum-celadon) bg-(--vellum-celadon-soft) text-(--vellum-celadon)"
                : "border-(--vellum-hairline) bg-(--vellum-float) text-(--vellum-ink-secondary) hover:text-(--vellum-ink-primary)"
            }`}
          >
            <Languages size={12} aria-hidden="true" />
            <span>{isEn ? "Bilingual" : "双语对照"}</span>
          </button>
        </div>
      </div>

      {/* 90-second PDF icebreaker warm-paper banner */}
      {icebreaker?.status === "ready" ? (
        <div
          data-icebreaker-banner="true"
          role="region"
          aria-label={isEn ? "90-second symbol icebreaker" : "90 秒符号破冰提示"}
          className="flex flex-wrap items-center justify-between gap-2 border-b border-(--vellum-hairline) bg-(--vellum-float) px-3.5 py-2 text-meta text-(--vellum-ink-secondary)"
        >
          <div className="flex items-center gap-2">
            <BookOpen size={14} aria-hidden="true" className="shrink-0 text-(--vellum-celadon)" />
            <span className="text-(--vellum-ink-primary)">{copy.micro.uploadIcebreaker90s}</span>
          </div>
          {icebreaker.starterBlindCard && onStartStarterBlindCard ? (
            <button
              type="button"
              data-starter-blind-card-button="true"
              onClick={() => onStartStarterBlindCard(icebreaker.starterBlindCard!)}
              className="inline-flex h-7 shrink-0 items-center gap-1.5 rounded-pill border border-(--vellum-celadon) bg-(--vellum-celadon-soft) px-3 text-cap font-medium text-(--vellum-celadon) transition-colors hover:bg-(--vellum-celadon) hover:text-(--vellum-float) focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-(--vellum-indigo)"
            >
              <Sparkles size={12} aria-hidden="true" />
              <span>{isEn ? "Try 1 premise check" : "试做 1 道前提盲测"}</span>
            </button>
          ) : null}
        </div>
      ) : null}

      {/* Main scrolling paper surface */}
      <div
        ref={scrollContainerRef}
        data-medium-stage-scroll="true"
        className="min-h-0 flex-1 overflow-y-auto overscroll-contain [scrollbar-gutter:stable]"
      >
        {subMode === "graph" ? (
          <div
            data-stage-graph-notice="true"
            className="mx-auto my-12 max-w-lg space-y-3 rounded-tile border border-(--vellum-hairline) bg-(--vellum-float) p-6 text-center shadow-card"
          >
            <Network size={22} aria-hidden="true" className="mx-auto text-(--vellum-indigo)" />
            <p className="font-serif text-base font-medium text-(--vellum-ink-primary)">
              {isEn ? "Full 5-lane paper graph opens in V1.1" : "V1.1 开放全量泳道"}
            </p>
            <p className="text-meta text-(--vellum-ink-secondary)">
              {isEn
                ? "Switch back to Original or Reading anytime without losing your place."
                : "当前可随时切回「原页」或「精读」，保持锚点位置零偏移。"}
            </p>
            <div className="flex items-center justify-center gap-2 pt-1">
              <button
                type="button"
                onClick={() => handleSelectSubMode("reading")}
                className="inline-flex h-8 items-center rounded-pill bg-(--vellum-celadon) px-3.5 text-cap font-medium text-(--vellum-float)"
              >
                {isEn ? "Back to Reading" : "返回精读"}
              </button>
              <button
                type="button"
                onClick={() => handleSelectSubMode("original")}
                className="inline-flex h-8 items-center rounded-pill border border-(--vellum-hairline-strong) bg-(--vellum-paper) px-3.5 text-cap font-medium text-(--vellum-ink-primary)"
              >
                {isEn ? "View Original" : "查看原页"}
              </button>
            </div>
          </div>
        ) : mediaKind === "media" ? (
          <div className="mx-auto max-w-3xl p-6">
            <MediaReader sourceId={source.id} source={source} />
          </div>
        ) : mediaKind === "image" ? (
          <div data-image-stage="true" className="mx-auto flex max-w-4xl flex-col gap-3 p-4">
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-tile border border-(--vellum-hairline) bg-(--vellum-float) px-3 py-2 text-meta">
              <span className="text-(--vellum-ink-secondary)">{source.name}</span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  data-image-crop-toggle="true"
                  aria-pressed={imageCropEnabled}
                  onClick={() => {
                    setImageCropEnabled((v) => !v);
                    setImageCropRect(null);
                    setImageDrag(null);
                  }}
                  className="inline-flex h-7 items-center gap-1.5 rounded-pill border border-(--vellum-hairline-strong) bg-(--vellum-paper) px-3 text-cap font-medium text-(--vellum-ink-primary)"
                >
                  <Crop size={13} aria-hidden="true" />
                  <span>{imageCropEnabled ? "退出框选" : "随框随解"}</span>
                </button>
                {imageCropRect ? (
                  <>
                    <button
                      type="button"
                      data-image-crop-submit="true"
                      disabled={imageCropSolving}
                      onClick={() => void handleImageCropSolve()}
                      className="inline-flex h-7 items-center gap-1.5 rounded-pill bg-(--vellum-celadon) px-3 text-cap font-medium text-(--vellum-float)"
                    >
                      <Sparkles size={13} aria-hidden="true" />
                      <span>{imageCropSolving ? "拆解中…" : "拆解此题"}</span>
                    </button>
                    <button
                      type="button"
                      aria-label="清除框选"
                      onClick={() => setImageCropRect(null)}
                      className="inline-flex size-7 items-center justify-center rounded-pill border border-(--vellum-hairline) bg-(--vellum-paper)"
                    >
                      <X size={13} aria-hidden="true" />
                    </button>
                  </>
                ) : null}
              </div>
            </div>
            <div
              data-page={anchor.page || 1}
              data-source-page={anchor.page || 1}
              className="relative mx-auto w-full overflow-hidden rounded-sm border border-(--vellum-hairline) bg-(--vellum-float) shadow-card dark:brightness-90 dark:contrast-95"
            >
              <img
                src={previewHref}
                alt={`${source.name} 原图预览`}
                className="block h-auto w-full object-contain"
              />
              {imageCropEnabled ? (
                <svg
                  data-vellum-pdf-overlay="crop"
                  viewBox="0 0 1000 1000"
                  preserveAspectRatio="none"
                  onPointerDown={handleImagePointerDown}
                  onPointerMove={handleImagePointerMove}
                  onPointerUp={handleImagePointerUp}
                  className="absolute inset-0 z-20 h-full w-full cursor-crosshair touch-none"
                >
                  {activeImageBox && activeImageBox.w > 0 && activeImageBox.h > 0 ? (
                    <rect
                      x={activeImageBox.x}
                      y={activeImageBox.y}
                      width={activeImageBox.w}
                      height={activeImageBox.h}
                      className="fill-(--vellum-celadon-soft) stroke-(--vellum-celadon) stroke-2"
                    />
                  ) : null}
                </svg>
              ) : null}
            </div>
          </div>
        ) : mediaKind === "pdf" && subMode === "original" ? (
          <VellumPdfCanvasStage
            sourceId={source.id}
            version={effectiveVersion}
            name={source.name}
            href={previewHref}
            activeAnchor={anchor}
            nightMode={nightMode}
            isScanWithoutTextLayer={isScanWithoutTextLayer}
            onAnchorVisibleChange={onAnchorChange}
            onCropSolve={onCropSolve}
          />
        ) : (
          <BilingualReadingGrid
            sourceId={source.id}
            version={effectiveVersion}
            blocks={blocks}
            bilingual={bilingual}
            focusedSegId={focusedSegId}
            symbolAnchors={symbolAnchors}
            onOpenPortal={handleOpenPortal}
            renderActivePortal={(segId) =>
              activePortal && activePortal.segId === segId ? (
                <InplacePortal
                  payload={activePortal.payload}
                  returnPoint={activePortal.returnPoint}
                  locale={locale}
                  onClose={handleClosePortal}
                  onJumpToDefinition={handleJumpToDefinition}
                />
              ) : null
            }
          />
        )}
      </div>
    </div>
  );
}
