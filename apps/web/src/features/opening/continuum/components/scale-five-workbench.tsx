"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  ArrowUpRight,
  BookOpen,
  Check,
  ChevronLeft,
  ChevronRight,
  Eye,
  EyeOff,
  FileAudio,
  FileImage,
  FileText,
  FileVideo,
  Film,
  FolderOpen,
  HelpCircle,
  Highlighter,
  Lock,
  Mic,
  MicOff,
  PenLine,
  Plus,
  RefreshCw,
  Scissors,
  Shield,
  Sparkles,
  Square,
  Star,
  Trash2,
  Unlock,
  Upload,
} from "lucide-react";
import { TransitionLink } from "../../v3/motion/view-transition";
import type { FetchLike } from "../client";
import {
  LIVE_RECORDER_TIMESLICE_MS,
  adoptDualInkBlock,
  checkRecordingStorageQuota,
  createLiveRecorderChunkStore,
  createSkipCutGuard,
  fetchSourceMediaState,
  mergeDualInkRecording,
  patchSourceMediaState,
  pickPreferredRecordingMimeType,
  type LiveRecorderChunkStore,
} from "../media-client";
import {
  SKIP_CUT_MIN_RANGE_MS,
  SkipCutValidationError,
  normalizeAndValidateSkipCuts,
  type ContinuumMediaKind,
  type ContinuumSourceChunkView,
  type ContinuumSourceMediaState,
  type DualInkBlockRecord,
  type DualInkDocumentSummary,
  type DualInkStamp,
  type DualInkStampKind,
  type MediaSkipCutRange,
  type PdfNvsHighlight,
  type PdfNvsSpoilerZone,
} from "../media-types";
import type { ContinuumCourseAssembly, ContinuumSourceSummary } from "../types";

export type ScaleFiveWorkbenchProps = {
  course: ContinuumCourseAssembly | null;
  selectedSourceId: string | null;
  onSelectSource: (sourceId: string) => void;
  fetcher?: FetchLike;
};

type WorkbenchTab = "pdf" | "video" | "dual_ink" | "reader";

const PLAYBACK_RATES = [1, 1.25, 1.5, 2] as const;

const PURPOSE_LABELS: Record<NonNullable<ContinuumSourceSummary["purpose"]>, string> = {
  teaching: "教学主讲义",
  practice: "练习题集",
  mock_exam: "模拟考卷",
  reference: "参考原著",
};

const STAMP_KIND_LABELS: Record<DualInkStampKind, string> = {
  note: "浓墨速记",
  star_backtrack_15s: "重点回溯15s",
  doubt: "困惑疑问",
  board_photo: "板书配图",
};

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function formatMs(ms: number | null | undefined): string {
  if (typeof ms !== "number" || !Number.isFinite(ms) || ms < 0) return "00:00";
  const totalSec = Math.floor(ms / 1000);
  const hours = Math.floor(totalSec / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  if (hours > 0) {
    return `${hours}:${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
  }
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

function createLocalId(prefix: string): string {
  const suffix =
    typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
      ? crypto.randomUUID().slice(0, 12)
      : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  return `${prefix}-${suffix}`;
}

function parseStateBadge(parseState: string): {
  label: string;
  tone: "ready" | "parsing" | "failed" | "pending";
  className: string;
} {
  const normalized = parseState.trim().toLowerCase();
  if (normalized === "ready" || normalized === "parsed" || normalized === "completed" || normalized === "complete") {
    return {
      label: "就绪",
      tone: "ready",
      className: "bg-vellum-jade-wash text-vellum-jade",
    };
  }
  if (normalized === "failed" || normalized === "error") {
    return {
      label: "解析失败",
      tone: "failed",
      className: "bg-vellum-crimson-wash text-vellum-crimson",
    };
  }
  if (
    normalized === "parsing" ||
    normalized === "processing" ||
    normalized === "queued" ||
    normalized === "running"
  ) {
    return {
      label: "解析中",
      tone: "parsing",
      className: "bg-vellum-ochre-wash text-vellum-ochre",
    };
  }
  return {
    label: "待处理",
    tone: "pending",
    className: "bg-vellum-recess text-vellum-ink-2",
  };
}

function defaultTabForMediaKind(kind: ContinuumMediaKind): WorkbenchTab {
  switch (kind) {
    case "pdf":
      return "pdf";
    case "video":
      return "video";
    case "audio":
      return "dual_ink";
    default:
      return "reader";
  }
}

function SourceKindIcon({ kind }: { kind: ContinuumMediaKind }) {
  switch (kind) {
    case "video":
      return <FileVideo className="size-4 text-vellum-pine" aria-hidden="true" />;
    case "audio":
      return <FileAudio className="size-4 text-vellum-ochre" aria-hidden="true" />;
    case "image":
      return <FileImage className="size-4 text-vellum-jade" aria-hidden="true" />;
    default:
      return <FileText className="size-4 text-vellum-pine" aria-hidden="true" />;
  }
}

function highlightFillClass(color: PdfNvsHighlight["color"]): string {
  switch (color) {
    case "mint":
      return "fill-vellum-hl-mint stroke-vellum-jade/50";
    case "ochre":
      return "fill-vellum-ochre-wash stroke-vellum-ochre/60";
    case "pine":
      return "fill-vellum-pine-wash stroke-vellum-pine/60";
    default:
      return "fill-vellum-hl-yellow stroke-vellum-ochre/45";
  }
}

function isTranscriptChunk(chunk: ContinuumSourceChunkView): boolean {
  const trimmed = chunk.text.trim();
  if (!trimmed) return false;
  if (trimmed.startsWith("[keyframe @ ") || trimmed.startsWith("[no audio track;")) {
    return false;
  }
  return true;
}

function chunkOverlapsSkipCut(
  chunk: ContinuumSourceChunkView,
  ranges: ReadonlyArray<MediaSkipCutRange>,
): boolean {
  if (chunk.startMs === null || chunk.endMs === null) return false;
  return ranges.some((r) => r.startMs < chunk.endMs! && r.endMs > chunk.startMs!);
}

type PdfModeProps = {
  mediaState: ContinuumSourceMediaState;
  saving: boolean;
  onPatchPdfHorizon: (
    next: NonNullable<Parameters<typeof patchSourceMediaState>[1]["pdfReadHorizon"]>,
  ) => Promise<void>;
};

function PdfWorkbenchMode({ mediaState, saving, onPatchPdfHorizon }: PdfModeProps) {
  const horizon = mediaState.pdfReadHorizon;
  const readHorizonPage = horizon?.readHorizonPage ?? 1;
  const highWaterPage = horizon?.highWaterPage ?? readHorizonPage;
  const enforceSpoilerFence = horizon?.enforceSpoilerFence ?? true;
  const highlights = useMemo(() => horizon?.highlights ?? [], [horizon?.highlights]);
  const spoilerZones = useMemo(() => horizon?.spoilerZones ?? [], [horizon?.spoilerZones]);

  const maxChunkPage = useMemo(() => {
    let maxP = 0;
    for (const chunk of mediaState.chunks) {
      if (typeof chunk.page === "number" && chunk.page > maxP) {
        maxP = chunk.page;
      }
    }
    return maxP;
  }, [mediaState.chunks]);

  const totalPages = Math.max(mediaState.source.totalPages, maxChunkPage, highWaterPage, 1);
  const [currentPage, setCurrentPage] = useState<number>(1);
  const [highlightColor, setHighlightColor] = useState<"yellow" | "mint">("yellow");
  const [annotationDraft, setAnnotationDraft] = useState("");

  useEffect(() => {
    setCurrentPage(1);
    setAnnotationDraft("");
  }, [mediaState.source.id]);

  const clampedPage = Math.min(Math.max(1, currentPage), totalPages);
  const isPageLocked = enforceSpoilerFence && clampedPage > readHorizonPage;

  const pageChunks = useMemo(
    () => mediaState.chunks.filter((chunk) => chunk.page === clampedPage),
    [clampedPage, mediaState.chunks],
  );

  const pageHighlights = useMemo(
    () => highlights.filter((item) => item.page === clampedPage),
    [clampedPage, highlights],
  );

  const pageSpoilerZones = useMemo(
    () => spoilerZones.filter((item) => item.page === clampedPage),
    [clampedPage, spoilerZones],
  );

  const pageNumbers = useMemo(() => {
    if (totalPages <= 12) {
      return Array.from({ length: totalPages }, (_, idx) => idx + 1);
    }
    const set = new Set<number>([1, totalPages, readHorizonPage, clampedPage]);
    for (let p = Math.max(1, clampedPage - 2); p <= Math.min(totalPages, clampedPage + 2); p += 1) {
      set.add(p);
    }
    return Array.from(set).sort((a, b) => a - b);
  }, [clampedPage, readHorizonPage, totalPages]);

  const handleAdvanceHorizon = async (targetPage: number) => {
    const nextHorizon = Math.max(readHorizonPage, targetPage);
    await onPatchPdfHorizon({
      readHorizonPage: nextHorizon,
      highWaterPage: Math.max(highWaterPage, nextHorizon),
      enforceSpoilerFence,
      highlights,
      spoilerZones,
    });
  };

  const handleToggleFence = async () => {
    await onPatchPdfHorizon({
      readHorizonPage,
      highWaterPage,
      enforceSpoilerFence: !enforceSpoilerFence,
      highlights,
      spoilerZones,
    });
  };

  const handleAddHighlight = async () => {
    const slot = pageHighlights.length % 5;
    const y = 120 + slot * 160;
    const labelText = annotationDraft.trim() || `第 ${clampedPage} 页重点荧光 #${pageHighlights.length + 1}`;
    const entry: PdfNvsHighlight = {
      id: createLocalId("hl"),
      page: clampedPage,
      rects: [{ x: 80, y, w: 840, h: 110 }],
      color: highlightColor,
      text: labelText.slice(0, 200),
      createdAt: new Date().toISOString(),
    };
    setAnnotationDraft("");
    await onPatchPdfHorizon({
      readHorizonPage,
      highWaterPage,
      enforceSpoilerFence,
      highlights: [...highlights, entry],
      spoilerZones,
    });
  };

  const handleRemoveHighlight = async (id: string) => {
    await onPatchPdfHorizon({
      readHorizonPage,
      highWaterPage,
      enforceSpoilerFence,
      highlights: highlights.filter((item) => item.id !== id),
      spoilerZones,
    });
  };

  const handleAddSpoilerZone = async () => {
    const slot = pageSpoilerZones.length % 4;
    const y = 240 + slot * 170;
    const label = annotationDraft.trim() || `第 ${clampedPage} 页遮挡封条 #${pageSpoilerZones.length + 1}`;
    const entry: PdfNvsSpoilerZone = {
      id: createLocalId("seal"),
      page: clampedPage,
      rect: { x: 100, y, w: 800, h: 130 },
      label: label.slice(0, 120),
      revealed: false,
      createdAt: new Date().toISOString(),
    };
    setAnnotationDraft("");
    await onPatchPdfHorizon({
      readHorizonPage,
      highWaterPage,
      enforceSpoilerFence,
      highlights,
      spoilerZones: [...spoilerZones, entry],
    });
  };

  const handleToggleSealReveal = async (zoneId: string) => {
    await onPatchPdfHorizon({
      readHorizonPage,
      highWaterPage,
      enforceSpoilerFence,
      highlights,
      spoilerZones: spoilerZones.map((zone) =>
        zone.id === zoneId ? { ...zone, revealed: !zone.revealed } : zone,
      ),
    });
  };

  const handleRemoveSpoilerZone = async (zoneId: string) => {
    await onPatchPdfHorizon({
      readHorizonPage,
      highWaterPage,
      enforceSpoilerFence,
      highlights,
      spoilerZones: spoilerZones.filter((zone) => zone.id !== zoneId),
    });
  };

  return (
    <div className="space-y-4" data-testid="scale-five-pdf-mode">
      {/* Horizon & Page Controls */}
      <section className="rounded-2xl border border-vellum-hairline bg-vellum-float p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-vellum-pine-wash px-2.5 py-1 text-xs font-medium text-vellum-pine">
              <Shield className="size-3.5" aria-hidden="true" />
              阅读地平线：第 {readHorizonPage} 页
            </span>
            <span className="text-xs text-vellum-ink-3 tabular-nums">
              共 {totalPages} 页 · 最高已读第 {highWaterPage} 页
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={saving}
              aria-pressed={enforceSpoilerFence}
              onClick={() => void handleToggleFence()}
              className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition disabled:opacity-50 ${
                enforceSpoilerFence
                  ? "border-vellum-pine bg-vellum-pine-wash text-vellum-pine"
                  : "border-vellum-hairline bg-vellum-paper text-vellum-ink-2 hover:bg-vellum-hover"
              }`}
            >
              {enforceSpoilerFence ? (
                <Lock className="size-3.5" aria-hidden="true" />
              ) : (
                <Unlock className="size-3.5" aria-hidden="true" />
              )}
              {enforceSpoilerFence ? "防剧透围栏已开启" : "防剧透围栏已关闭"}
            </button>

            {clampedPage > readHorizonPage ? (
              <button
                type="button"
                disabled={saving}
                onClick={() => void handleAdvanceHorizon(clampedPage)}
                className="inline-flex items-center gap-1.5 rounded-lg bg-vellum-pine px-3 py-1.5 text-xs font-medium text-vellum-paper transition hover:opacity-90 disabled:opacity-50"
              >
                推进阅读地平线至第 {clampedPage} 页
              </button>
            ) : null}
          </div>
        </div>

        {/* Page Switcher */}
        <div className="mt-3 flex flex-wrap items-center gap-1.5 border-t border-vellum-hairline-faint pt-3">
          <button
            type="button"
            disabled={clampedPage <= 1}
            aria-label="上一页"
            onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
            className="inline-flex size-7 items-center justify-center rounded-lg border border-vellum-hairline bg-vellum-paper text-vellum-ink-2 transition hover:bg-vellum-hover disabled:opacity-40"
          >
            <ChevronLeft className="size-4" aria-hidden="true" />
          </button>

          {pageNumbers.map((pageNum) => {
            const active = pageNum === clampedPage;
            const locked = enforceSpoilerFence && pageNum > readHorizonPage;
            return (
              <button
                key={pageNum}
                type="button"
                aria-current={active ? "page" : undefined}
                title={locked ? `未解锁页 (p.${pageNum})` : `第 ${pageNum} 页`}
                onClick={() => setCurrentPage(pageNum)}
                className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-xs font-medium tabular-nums transition ${
                  active
                    ? "border-vellum-pine bg-vellum-pine text-vellum-paper"
                    : locked
                      ? "border-vellum-hairline-faint bg-vellum-recess/80 text-vellum-ink-3 hover:border-vellum-hairline"
                      : "border-vellum-hairline bg-vellum-paper text-vellum-ink-2 hover:bg-vellum-hover hover:text-vellum-ink-1"
                }`}
              >
                {locked ? <Lock className="size-3" aria-hidden="true" /> : null}
                P.{pageNum}
              </button>
            );
          })}

          <button
            type="button"
            disabled={clampedPage >= totalPages}
            aria-label="下一页"
            onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
            className="inline-flex size-7 items-center justify-center rounded-lg border border-vellum-hairline bg-vellum-paper text-vellum-ink-2 transition hover:bg-vellum-hover disabled:opacity-40"
          >
            <ChevronRight className="size-4" aria-hidden="true" />
          </button>
        </div>
      </section>

      {/* Main Page Stage: Spoiler Fence Shutter OR Unlocked NVS Paper Stage */}
      {isPageLocked ? (
        <section
          data-testid="pdf-spoiler-fence-shutter"
          className="relative overflow-hidden rounded-2xl border border-vellum-hairline bg-vellum-float/95 p-8 text-center backdrop-blur-md"
        >
          <div className="mx-auto flex size-12 items-center justify-center rounded-2xl bg-vellum-ochre-wash text-vellum-ochre">
            <Lock className="size-5" aria-hidden="true" />
          </div>
          <h3 className="mt-4 font-serif text-lg font-semibold text-vellum-ink-1">
            未解锁页（第 {clampedPage} 页）
          </h3>
          <p className="mx-auto mt-2 max-w-md text-sm leading-relaxed text-vellum-ink-2">
            当前阅读地平线位于第 {readHorizonPage} 页。为保护独立推导过程，第 {clampedPage} 页正文与标注暂不展开。
          </p>
          <div className="mt-5 flex flex-wrap items-center justify-center gap-2.5">
            <button
              type="button"
              disabled={saving}
              onClick={() => void handleAdvanceHorizon(clampedPage)}
              className="inline-flex items-center gap-1.5 rounded-xl bg-vellum-pine px-4 py-2 text-xs font-medium text-vellum-paper transition hover:opacity-90 disabled:opacity-50"
            >
              <Unlock className="size-3.5" aria-hidden="true" />
              推进阅读地平线至第 {clampedPage} 页
            </button>
            <button
              type="button"
              onClick={() => setCurrentPage(readHorizonPage)}
              className="rounded-xl border border-vellum-hairline bg-vellum-paper px-3.5 py-2 text-xs font-medium text-vellum-ink-2 transition hover:bg-vellum-hover"
            >
              回到第 {readHorizonPage} 页
            </button>
          </div>
        </section>
      ) : (
        <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_280px]">
          {/* Paper Sheet + NVS [0, 1000] x [0, 1000] SVG Overlay */}
          <section
            data-testid="pdf-unlocked-page"
            className="relative min-h-80 overflow-hidden rounded-2xl border border-vellum-hairline bg-vellum-paper p-6 shadow-xs"
          >
            <div className="mb-4 flex items-center justify-between border-b border-vellum-hairline-faint pb-2.5 text-xs text-vellum-ink-3">
              <span className="font-medium text-vellum-ink-2">
                {mediaState.source.name} · 第 {clampedPage} 页
              </span>
              <span className="tabular-nums">
                荧光 {pageHighlights.length} · 封条 {pageSpoilerZones.length}
              </span>
            </div>

            {pageChunks.length > 0 ? (
              <div className="relative z-0 space-y-3 font-serif text-sm leading-7 text-vellum-ink-1">
                {pageChunks.map((chunk) => (
                  <p key={chunk.id} className="whitespace-pre-wrap">
                    {chunk.text}
                  </p>
                ))}
              </div>
            ) : (
              <div className="relative z-0 rounded-xl border border-dashed border-vellum-hairline bg-vellum-recess/40 p-6 text-center text-sm text-vellum-ink-2">
                第 {clampedPage} 页暂未提取出文字片段。可前往完整原书阅读器浏览扫描原页。
              </div>
            )}

            {/* Pure SVG NVS [0,1000] x [0,1000] overlay — ZERO inline styles */}
            <svg
              viewBox="0 0 1000 1000"
              preserveAspectRatio="none"
              aria-label={`第 ${clampedPage} 页标注叠加层`}
              className="pointer-events-none absolute inset-0 z-10 h-full w-full"
            >
              {pageHighlights.map((hl) =>
                hl.rects.map((rect, idx) => (
                  <rect
                    key={`${hl.id}-${idx}`}
                    x={rect.x}
                    y={rect.y}
                    width={rect.w}
                    height={rect.h}
                    rx={8}
                    className={`pointer-events-auto cursor-pointer stroke-1 transition ${highlightFillClass(hl.color)}`}
                  >
                    <title>{hl.text ?? "重点荧光"}</title>
                  </rect>
                )),
              )}

              {pageSpoilerZones.map((zone) => (
                <g
                  key={zone.id}
                  onClick={() => void handleToggleSealReveal(zone.id)}
                  className="pointer-events-auto cursor-pointer"
                >
                  <rect
                    x={zone.rect.x}
                    y={zone.rect.y}
                    width={zone.rect.w}
                    height={zone.rect.h}
                    rx={10}
                    className={
                      zone.revealed
                        ? "fill-vellum-pine-wash/35 stroke-vellum-pine stroke-2"
                        : "fill-vellum-recess stroke-vellum-ochre stroke-2"
                    }
                  >
                    <title>
                      {zone.revealed
                        ? `已揭开：${zone.label ?? "遮挡封条"}`
                        : `点击揭开遮挡封条：${zone.label ?? "答案遮挡区"}`}
                    </title>
                  </rect>
                </g>
              ))}
            </svg>
          </section>

          {/* Right NVS Annotation Rail */}
          <aside className="space-y-3 rounded-2xl border border-vellum-hairline bg-vellum-float p-4">
            <h3 className="font-serif text-sm font-semibold text-vellum-ink-1">
              本页重点与遮挡封条
            </h3>

            <div className="space-y-2">
              <label className="sr-only" htmlFor="pdf-nvs-note-input">
                标注说明
              </label>
              <input
                id="pdf-nvs-note-input"
                type="text"
                value={annotationDraft}
                onChange={(e) => setAnnotationDraft(e.target.value)}
                placeholder="输入重点说明或遮挡标题（可选）"
                className="w-full rounded-lg border border-vellum-hairline bg-vellum-paper px-2.5 py-1.5 text-xs text-vellum-ink-1 placeholder:text-vellum-ink-3 focus-visible:border-vellum-pine focus-visible:outline-none"
              />

              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  aria-pressed={highlightColor === "yellow"}
                  onClick={() => setHighlightColor("yellow")}
                  className={`flex-1 rounded-lg border px-2 py-1 text-xs font-medium transition ${
                    highlightColor === "yellow"
                      ? "border-vellum-ochre bg-vellum-hl-yellow text-vellum-ink-1"
                      : "border-vellum-hairline bg-vellum-paper text-vellum-ink-2"
                  }`}
                >
                  暖黄荧光
                </button>
                <button
                  type="button"
                  aria-pressed={highlightColor === "mint"}
                  onClick={() => setHighlightColor("mint")}
                  className={`flex-1 rounded-lg border px-2 py-1 text-xs font-medium transition ${
                    highlightColor === "mint"
                      ? "border-vellum-jade bg-vellum-hl-mint text-vellum-ink-1"
                      : "border-vellum-hairline bg-vellum-paper text-vellum-ink-2"
                  }`}
                >
                  竹青荧光
                </button>
              </div>

              <div className="grid grid-cols-2 gap-1.5">
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => void handleAddHighlight()}
                  className="inline-flex items-center justify-center gap-1 rounded-lg border border-vellum-hairline bg-vellum-paper px-2.5 py-1.5 text-xs font-medium text-vellum-ink-1 transition hover:bg-vellum-hover disabled:opacity-50"
                >
                  <Highlighter className="size-3.5 text-vellum-ochre" aria-hidden="true" />
                  添加荧光框
                </button>
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => void handleAddSpoilerZone()}
                  className="inline-flex items-center justify-center gap-1 rounded-lg border border-vellum-hairline bg-vellum-paper px-2.5 py-1.5 text-xs font-medium text-vellum-ink-1 transition hover:bg-vellum-hover disabled:opacity-50"
                >
                  <EyeOff className="size-3.5 text-vellum-pine" aria-hidden="true" />
                  添加遮挡封条
                </button>
              </div>
            </div>

            {pageHighlights.length > 0 ? (
              <div className="space-y-1.5 border-t border-vellum-hairline-faint pt-3">
                <div className="text-[11px] font-medium text-vellum-ink-3">荧光标记</div>
                {pageHighlights.map((hl) => (
                  <div
                    key={hl.id}
                    className="flex items-start justify-between gap-2 rounded-lg border border-vellum-hairline-faint bg-vellum-paper p-2 text-xs"
                  >
                    <span className="line-clamp-2 text-vellum-ink-1">
                      {hl.text ?? "重点荧光"}
                    </span>
                    <button
                      type="button"
                      disabled={saving}
                      aria-label={`移除荧光 ${hl.text ?? hl.id}`}
                      onClick={() => void handleRemoveHighlight(hl.id)}
                      className="shrink-0 rounded p-1 text-vellum-ink-3 transition hover:bg-vellum-hover hover:text-vellum-crimson"
                    >
                      <Trash2 className="size-3.5" aria-hidden="true" />
                    </button>
                  </div>
                ))}
              </div>
            ) : null}

            {pageSpoilerZones.length > 0 ? (
              <div className="space-y-1.5 border-t border-vellum-hairline-faint pt-3">
                <div className="text-[11px] font-medium text-vellum-ink-3">答案遮挡封条</div>
                {pageSpoilerZones.map((zone) => (
                  <div
                    key={zone.id}
                    className="flex items-center justify-between gap-2 rounded-lg border border-vellum-hairline-faint bg-vellum-paper p-2 text-xs"
                  >
                    <span className="truncate text-vellum-ink-1">
                      {zone.label ?? "遮挡封条"}
                    </span>
                    <div className="flex shrink-0 items-center gap-1">
                      <button
                        type="button"
                        disabled={saving}
                        aria-label={zone.revealed ? "重新遮挡" : "揭开查看"}
                        onClick={() => void handleToggleSealReveal(zone.id)}
                        className="rounded p-1 text-vellum-ink-2 transition hover:bg-vellum-hover hover:text-vellum-pine"
                      >
                        {zone.revealed ? (
                          <EyeOff className="size-3.5" aria-hidden="true" />
                        ) : (
                          <Eye className="size-3.5" aria-hidden="true" />
                        )}
                      </button>
                      <button
                        type="button"
                        disabled={saving}
                        aria-label={`移除封条 ${zone.label ?? zone.id}`}
                        onClick={() => void handleRemoveSpoilerZone(zone.id)}
                        className="rounded p-1 text-vellum-ink-3 transition hover:bg-vellum-hover hover:text-vellum-crimson"
                      >
                        <Trash2 className="size-3.5" aria-hidden="true" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            ) : null}
          </aside>
        </div>
      )}
    </div>
  );
}

type VideoModeProps = {
  mediaState: ContinuumSourceMediaState;
  saving: boolean;
  onPatchSkipCuts: (
    next: NonNullable<Parameters<typeof patchSourceMediaState>[1]["skipCuts"]>,
  ) => Promise<void>;
};

function VideoWorkbenchMode({ mediaState, saving, onPatchSkipCuts }: VideoModeProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const skipCutGuardRef = useRef(createSkipCutGuard());

  const [playbackRate, setPlaybackRate] = useState<number>(1);
  const [currentTimeSec, setCurrentTimeSec] = useState<number>(0);
  const [detectedDurationMs, setDetectedDurationMs] = useState<number | null>(
    mediaState.source.durationMs,
  );
  const [skipError, setSkipError] = useState<string | null>(null);

  useEffect(() => {
    skipCutGuardRef.current.reset();
    setCurrentTimeSec(0);
    setPlaybackRate(1);
    setDetectedDurationMs(mediaState.source.durationMs);
    setSkipError(null);
  }, [mediaState.source.id, mediaState.source.durationMs]);

  const videoSrc =
    mediaState.source.downloadUrl ||
    `/api/opening/sources/${mediaState.source.id}/download?version=${mediaState.source.version}&disposition=inline`;

  const densityCurve = mediaState.densityCurve;
  const skipCuts = mediaState.skipCuts;
  const skipRanges = useMemo(() => skipCuts?.ranges ?? [], [skipCuts?.ranges]);
  const skipEnabled = skipCuts?.enabled ?? true;

  const frameChunks = useMemo(
    () => mediaState.chunks.filter((chunk) => chunk.hasFrame && chunk.frameUrl !== null),
    [mediaState.chunks],
  );

  const transcriptChunks = useMemo(
    () => mediaState.chunks.filter(isTranscriptChunk),
    [mediaState.chunks],
  );

  const resolvedDurationMs = useMemo(() => {
    if (detectedDurationMs && detectedDurationMs > 0) return detectedDurationMs;
    if (densityCurve && densityCurve.durationMs > 0) return densityCurve.durationMs;
    let maxEnd = 0;
    for (const chunk of mediaState.chunks) {
      if (typeof chunk.endMs === "number" && chunk.endMs > maxEnd) {
        maxEnd = chunk.endMs;
      }
    }
    return maxEnd > 0 ? maxEnd : null;
  }, [densityCurve, detectedDurationMs, mediaState.chunks]);

  const seekVideoTo = useCallback((targetSec: number, isManual: boolean) => {
    const clamped = Math.max(0, targetSec);
    if (isManual) {
      skipCutGuardRef.current.onUserManualSeek(clamped);
    }
    if (videoRef.current) {
      videoRef.current.currentTime = clamped;
    }
    setCurrentTimeSec(clamped);
  }, []);

  const handleSetPlaybackRate = (rate: number) => {
    setPlaybackRate(rate);
    if (videoRef.current) {
      videoRef.current.playbackRate = rate;
    }
  };

  const handleToggleMasterSkipCut = async () => {
    setSkipError(null);
    await onPatchSkipCuts({
      schemaVersion: 1,
      sourceVersion: mediaState.source.version,
      ...(resolvedDurationMs ? { durationMs: resolvedDurationMs } : {}),
      enabled: !skipEnabled,
      ranges: skipRanges,
    });
  };

  const handleToggleChunkSkipCut = async (chunk: ContinuumSourceChunkView) => {
    setSkipError(null);
    if (chunk.startMs === null || chunk.endMs === null) {
      setSkipError("当前字幕片段缺少起止时间，暂不能设为跳过区间。");
      return;
    }
    if (!resolvedDurationMs) {
      setSkipError("尚未获取到视频总时长，暂不能保存跳过区间。");
      return;
    }

    const alreadySkipped = chunkOverlapsSkipCut(chunk, skipRanges);
    let nextRanges: MediaSkipCutRange[];
    if (alreadySkipped) {
      nextRanges = skipRanges.filter(
        (range) => !(range.startMs < chunk.endMs! && range.endMs > chunk.startMs!),
      );
    } else {
      const startMs = Math.max(0, chunk.startMs);
      const endMs = Math.min(resolvedDurationMs, Math.max(chunk.endMs, startMs + SKIP_CUT_MIN_RANGE_MS));
      if (endMs - startMs < SKIP_CUT_MIN_RANGE_MS) {
        setSkipError("单个跳过区间至少需要 1 秒以上。");
        return;
      }
      nextRanges = [
        ...skipRanges,
        {
          id: `cut-${chunk.id.slice(0, 12)}`,
          startMs,
          endMs,
          reason: "manual",
        },
      ];
    }

    try {
      const normalized = normalizeAndValidateSkipCuts(nextRanges, resolvedDurationMs);
      await onPatchSkipCuts({
        schemaVersion: 1,
        sourceVersion: mediaState.source.version,
        durationMs: resolvedDurationMs,
        enabled: true,
        ranges: normalized,
      });
    } catch (error) {
      if (error instanceof SkipCutValidationError) {
        setSkipError("跳过区间总时长过多或不足 1 秒，请保留至少 1.5 秒可播放片段。");
      } else {
        setSkipError(error instanceof Error ? error.message : "保存跳过区间失败，请稍后重试。");
      }
    }
  };

  const currentMs = Math.round(currentTimeSec * 1000);

  return (
    <div className="space-y-4" data-testid="scale-five-video-mode">
      {/* Player & Speed / Skip-Cut Controls */}
      <section className="overflow-hidden rounded-2xl border border-vellum-hairline bg-vellum-float p-4">
        <div className="overflow-hidden rounded-xl border border-vellum-hairline bg-vellum-recess">
          <video
            ref={videoRef}
            controls
            preload="metadata"
            src={videoSrc}
            aria-label={`${mediaState.source.name} 视频播放器`}
            className="max-h-96 w-full bg-vellum-recess"
            onLoadedMetadata={(event) => {
              const duration = event.currentTarget.duration;
              if (Number.isFinite(duration) && duration > 0) {
                setDetectedDurationMs(Math.round(duration * 1000));
              }
            }}
            onTimeUpdate={(event) => {
              setCurrentTimeSec(event.currentTarget.currentTime);
              skipCutGuardRef.current.onTimeUpdate(event.currentTarget, skipCuts);
            }}
            onSeeked={() => {
              skipCutGuardRef.current.onSeeked();
            }}
          />
        </div>

        <div className="mt-3 flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-xs text-vellum-ink-3">倍速</span>
            {PLAYBACK_RATES.map((rate) => (
              <button
                key={rate}
                type="button"
                aria-pressed={playbackRate === rate}
                onClick={() => handleSetPlaybackRate(rate)}
                className={`rounded-lg border px-2.5 py-1 text-xs font-medium tabular-nums transition ${
                  playbackRate === rate
                    ? "border-vellum-pine bg-vellum-pine text-vellum-paper"
                    : "border-vellum-hairline bg-vellum-paper text-vellum-ink-2 hover:bg-vellum-hover"
                }`}
              >
                {rate.toFixed(rate % 1 === 0 ? 1 : 2)}x
              </button>
            ))}
            <span className="ml-2 text-xs text-vellum-ink-3 tabular-nums">
              {formatMs(currentMs)} / {resolvedDurationMs ? formatMs(resolvedDurationMs) : "--:--"}
            </span>
          </div>

          <button
            type="button"
            disabled={saving}
            aria-pressed={skipEnabled}
            onClick={() => void handleToggleMasterSkipCut()}
            className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition disabled:opacity-50 ${
              skipEnabled
                ? "border-vellum-ochre bg-vellum-ochre-wash text-vellum-ochre"
                : "border-vellum-hairline bg-vellum-paper text-vellum-ink-2 hover:bg-vellum-hover"
            }`}
          >
            <Scissors className="size-3.5" aria-hidden="true" />
            Skip-Cut 开关：{skipEnabled ? "开启" : "关闭"}（{skipRanges.length} 段）
          </button>
        </div>

        {skipError ? (
          <p className="mt-2.5 rounded-lg border border-vellum-crimson/30 bg-vellum-crimson-wash px-3 py-2 text-xs text-vellum-crimson">
            {skipError}
          </p>
        ) : null}
      </section>

      {/* Pure SVG Density Curve */}
      <section className="rounded-2xl border border-vellum-hairline bg-vellum-float p-4">
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="font-serif text-sm font-semibold text-vellum-ink-1">推导密度热力条</h3>
            <p className="text-xs text-vellum-ink-3">
              暖赭色柱体代表高推导密度时段，点击任意柱体可立即跳转播放。
            </p>
          </div>
          {densityCurve && densityCurve.bins.length > 0 ? (
            <span className="rounded-full bg-vellum-ochre-wash px-2.5 py-0.5 text-[11px] font-medium text-vellum-ochre tabular-nums">
              高密阈值 {Math.round(densityCurve.highThreshold * 100)}%
            </span>
          ) : null}
        </div>

        {densityCurve && densityCurve.bins.length > 0 ? (
          <svg
            viewBox="0 0 640 80"
            role="img"
            aria-label="推导密度热力条"
            className="h-20 w-full rounded-xl border border-vellum-hairline-faint bg-vellum-paper p-1"
          >
            {densityCurve.bins.map((value, idx) => {
              const count = densityCurve.bins.length;
              const slotW = 640 / count;
              const barW = Math.max(2, slotW - 2);
              const barH = Math.max(5, Math.round(value * 66));
              const x = idx * slotW + 1;
              const y = 74 - barH;
              const isHigh = value >= densityCurve.highThreshold;
              const startSec = (idx * densityCurve.binWidthMs) / 1000;
              return (
                <rect
                  key={idx}
                  x={x}
                  y={y}
                  width={barW}
                  height={barH}
                  rx={2}
                  onClick={() => seekVideoTo(startSec, true)}
                  className={`cursor-pointer transition hover:opacity-85 ${
                    isHigh ? "fill-vellum-ochre" : "fill-vellum-pine/55"
                  }`}
                >
                  <title>{`${formatMs(idx * densityCurve.binWidthMs)} · 密度 ${Math.round(value * 100)}%`}</title>
                </rect>
              );
            })}
          </svg>
        ) : (
          <div className="rounded-xl border border-dashed border-vellum-hairline bg-vellum-recess/40 px-4 py-5 text-center text-xs text-vellum-ink-2">
            当前视频尚未生成推导密度热力条，解析完成后将自动显示。
          </div>
        )}
      </section>

      {/* Authenticated Keyframes Filmstrip */}
      <section className="rounded-2xl border border-vellum-hairline bg-vellum-float p-4">
        <div className="mb-2.5 flex items-center justify-between">
          <h3 className="inline-flex items-center gap-1.5 font-serif text-sm font-semibold text-vellum-ink-1">
            <Film className="size-4 text-vellum-pine" aria-hidden="true" />
            板书关键帧微缩胶片
          </h3>
          <span className="text-xs text-vellum-ink-3 tabular-nums">{frameChunks.length} 帧</span>
        </div>

        {frameChunks.length > 0 ? (
          <div className="flex gap-3 overflow-x-auto pb-2 vellum-scroll">
            {frameChunks.map((chunk) => (
              <button
                key={chunk.id}
                type="button"
                onClick={() => seekVideoTo((chunk.startMs ?? 0) / 1000, true)}
                className="group shrink-0 overflow-hidden rounded-xl border border-vellum-hairline bg-vellum-paper text-left transition hover:border-vellum-pine"
              >
                <img
                  src={chunk.frameUrl!}
                  alt={`板书关键帧 ${formatMs(chunk.startMs)}`}
                  loading="lazy"
                  className="h-20 w-36 bg-vellum-recess object-cover"
                />
                <div className="flex items-center justify-between px-2 py-1 text-[11px] text-vellum-ink-2 tabular-nums">
                  <span>{formatMs(chunk.startMs)}</span>
                  <span className="text-vellum-pine">定位</span>
                </div>
              </button>
            ))}
          </div>
        ) : (
          <div className="rounded-xl border border-dashed border-vellum-hairline bg-vellum-recess/40 px-4 py-4 text-center text-xs text-vellum-ink-2">
            当前视频暂无板书关键帧。
          </div>
        )}
      </section>

      {/* Descript-style Transcript Stream */}
      <section className="rounded-2xl border border-vellum-hairline bg-vellum-float p-4">
        <div className="mb-3 flex items-center justify-between">
          <div>
            <h3 className="font-serif text-sm font-semibold text-vellum-ink-1">
              讲义即播放器 · 时间轴字幕流
            </h3>
            <p className="text-xs text-vellum-ink-3">
              点击字幕跳转视频；标记为 Skip-Cut 跳过后，正常播放将自动越过该段。
            </p>
          </div>
          <span className="text-xs text-vellum-ink-3 tabular-nums">
            {transcriptChunks.length} 段字幕
          </span>
        </div>

        {transcriptChunks.length > 0 ? (
          <ul className="max-h-96 space-y-2 overflow-y-auto pr-1 vellum-scroll">
            {transcriptChunks.map((chunk) => {
              const skipped = chunkOverlapsSkipCut(chunk, skipRanges);
              const active =
                chunk.startMs !== null &&
                chunk.endMs !== null &&
                currentMs >= chunk.startMs &&
                currentMs <= chunk.endMs;
              return (
                <li
                  key={chunk.id}
                  className={`flex flex-wrap items-start justify-between gap-3 rounded-xl border p-3 transition ${
                    active
                      ? "border-vellum-pine bg-vellum-pine-wash/55"
                      : skipped
                        ? "border-vellum-hairline-faint bg-vellum-recess/70 opacity-75"
                        : "border-vellum-hairline bg-vellum-paper hover:bg-vellum-hover/40"
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => seekVideoTo((chunk.startMs ?? 0) / 1000, true)}
                    className="min-w-0 flex-1 text-left"
                  >
                    <div className="mb-1 flex items-center gap-2 text-[11px] text-vellum-ink-3 tabular-nums">
                      <span className="rounded bg-vellum-recess px-1.5 py-0.5 font-mono text-vellum-ink-2">
                        {formatMs(chunk.startMs)} – {formatMs(chunk.endMs)}
                      </span>
                      {skipped ? (
                        <span className="rounded-full bg-vellum-ochre-wash px-2 py-0.5 font-medium text-vellum-ochre">
                          已设跳过
                        </span>
                      ) : null}
                    </div>
                    <p
                      className={`text-sm leading-relaxed ${
                        skipped ? "line-through text-vellum-ink-3" : "text-vellum-ink-1"
                      }`}
                    >
                      {chunk.text}
                    </p>
                  </button>

                  <button
                    type="button"
                    disabled={saving || chunk.startMs === null || chunk.endMs === null}
                    aria-pressed={skipped}
                    onClick={() => void handleToggleChunkSkipCut(chunk)}
                    className={`inline-flex shrink-0 items-center gap-1 rounded-lg border px-2.5 py-1 text-xs font-medium transition disabled:opacity-40 ${
                      skipped
                        ? "border-vellum-ochre bg-vellum-ochre-wash text-vellum-ochre"
                        : "border-vellum-hairline bg-vellum-paper text-vellum-ink-2 hover:border-vellum-ochre hover:text-vellum-ochre"
                    }`}
                  >
                    <Scissors className="size-3" aria-hidden="true" />
                    {skipped ? "取消跳过" : "Skip-Cut 跳过"}
                  </button>
                </li>
              );
            })}
          </ul>
        ) : (
          <div className="rounded-xl border border-dashed border-vellum-hairline bg-vellum-recess/40 px-4 py-6 text-center text-xs text-vellum-ink-2">
            当前视频尚无转写字幕片段。解析完成后可在这里逐句定位与设置跳过。
          </div>
        )}
      </section>
    </div>
  );
}

type DualInkModeProps = {
  courseId: string;
  mediaState: ContinuumSourceMediaState;
  fetcher: FetchLike;
  onDocumentsChanged: (updater: (prev: DualInkDocumentSummary[]) => DualInkDocumentSummary[]) => void;
};

function DualInkWorkbenchMode({
  courseId,
  mediaState,
  fetcher,
  onDocumentsChanged,
}: DualInkModeProps) {
  const chunkStoreRef = useRef<LiveRecorderChunkStore | null>(null);
  if (!chunkStoreRef.current) {
    chunkStoreRef.current = createLiveRecorderChunkStore();
  }

  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const seqRef = useRef(0);
  const timerStartEpochRef = useRef<number | null>(null);
  const isComposingRef = useRef(false);

  const [recordingId, setRecordingId] = useState<string>(() => createLocalId("rec"));
  const [isRecording, setIsRecording] = useState(false);
  const [micMode, setMicMode] = useState<"idle" | "live" | "fallback">("idle");
  const [elapsedMs, setElapsedMs] = useState(0);
  const [savedChunkCount, setSavedChunkCount] = useState(0);
  const [storageWarning, setStorageWarning] = useState<string | null>(null);

  const [inkDraft, setInkDraft] = useState("");
  const [noteTitle, setNoteTitle] = useState(`${mediaState.source.name} · 课堂双墨笔记`);
  const [stamps, setStamps] = useState<DualInkStamp[]>([]);
  const [merging, setMerging] = useState(false);
  const [adoptingBlockId, setAdoptingBlockId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionSuccess, setActionSuccess] = useState<string | null>(null);

  useEffect(() => {
    setNoteTitle(`${mediaState.source.name} · 课堂双墨笔记`);
    setActionError(null);
    setActionSuccess(null);
  }, [mediaState.source.id, mediaState.source.name]);

  // Live timer ticking while recording or fallback-timing.
  useEffect(() => {
    if (!isRecording) return;
    const handle = window.setInterval(() => {
      if (timerStartEpochRef.current !== null) {
        setElapsedMs(Math.max(0, Date.now() - timerStartEpochRef.current));
      }
    }, 250);
    return () => window.clearInterval(handle);
  }, [isRecording]);

  // Flush MediaRecorder buffer before tab backgrounding so crash loss stays < 3s.
  useEffect(() => {
    if (!isRecording) return;
    const handleVisibility = () => {
      if (
        document.visibilityState === "hidden" &&
        mediaRecorderRef.current &&
        mediaRecorderRef.current.state === "recording"
      ) {
        try {
          mediaRecorderRef.current.requestData();
        } catch {
          // Best-effort flush on background transition.
        }
      }
    };
    document.addEventListener("visibilitychange", handleVisibility);
    return () => document.removeEventListener("visibilitychange", handleVisibility);
  }, [isRecording]);

  const mountedRef = useRef(true);
  const startingMicRef = useRef(false);

  // Clean up mic stream on unmount.
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (mediaRecorderRef.current && mediaRecorderRef.current.state !== "inactive") {
        try {
          mediaRecorderRef.current.stop();
        } catch {
          // Ignore teardown errors.
        }
      }
      if (mediaStreamRef.current) {
        mediaStreamRef.current.getTracks().forEach((track) => track.stop());
        mediaStreamRef.current = null;
      }
    };
  }, []);

  const stopRecording = useCallback(() => {
    if (timerStartEpochRef.current !== null) {
      setElapsedMs(Math.max(0, Date.now() - timerStartEpochRef.current));
    }
    setIsRecording(false);
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== "inactive") {
      try {
        mediaRecorderRef.current.stop();
      } catch {
        // Ignore stop errors.
      }
    }
    if (mediaStreamRef.current) {
      mediaStreamRef.current.getTracks().forEach((track) => track.stop());
      mediaStreamRef.current = null;
    }
  }, []);

  const startRecording = useCallback(async () => {
    if (startingMicRef.current || isRecording) return;
    startingMicRef.current = true;
    setActionError(null);
    setActionSuccess(null);
    setStorageWarning(null);

    let acquiredStream: MediaStream | null = null;
    try {
      const quota = await checkRecordingStorageQuota();
      if (!mountedRef.current) return;
      if (!quota.ok) {
        setStorageWarning("设备可用存储空间不足 50 MB，已切换为轻量纯浓墨计时打标模式。");
      }

      const activeRecId = recordingId;
      const startedAt = Date.now();
      timerStartEpochRef.current = startedAt - elapsedMs;
      seqRef.current = 0;

      const store = chunkStoreRef.current!;
      const preferredMime = pickPreferredRecordingMimeType();

      await store.upsertSession({
        recordingId: activeRecId,
        courseId,
        sourceId: mediaState.source.id,
        mimeType: preferredMime || "audio/webm",
        startedAtEpochMs: startedAt,
        status: "recording",
        lastSeq: 0,
        totalBytes: 0,
      });
      if (!mountedRef.current) return;

      const canCaptureMic =
        quota.ok &&
        typeof navigator !== "undefined" &&
        typeof navigator.mediaDevices?.getUserMedia === "function" &&
        typeof MediaRecorder !== "undefined";

      if (!canCaptureMic) {
        setMicMode("fallback");
        setIsRecording(true);
        return;
      }

      try {
        acquiredStream = await navigator.mediaDevices.getUserMedia({ audio: true });
        if (!mountedRef.current) {
          acquiredStream.getTracks().forEach((track) => track.stop());
          return;
        }
        const recorder = preferredMime
          ? new MediaRecorder(acquiredStream, {
              mimeType: preferredMime,
              audioBitsPerSecond: 48_000,
            })
          : new MediaRecorder(acquiredStream);

        recorder.ondataavailable = (event: BlobEvent) => {
          if (!event.data || event.data.size === 0) return;
          const seq = seqRef.current++;
          const offsetEndMs = Math.max(0, Date.now() - (timerStartEpochRef.current ?? Date.now()));
          const offsetStartMs = Math.max(0, offsetEndMs - LIVE_RECORDER_TIMESLICE_MS);
          void store
            .appendAudioChunk({
              recordingId: activeRecId,
              seq,
              offsetStartMs,
              offsetEndMs,
              blob: event.data,
              byteLength: event.data.size,
            })
            .then(() => {
              if (mountedRef.current) setSavedChunkCount((prev) => prev + 1);
            })
            .catch(() => {
              if (mountedRef.current) {
                setStorageWarning("本地音频分段暂存出现异常，当前课堂浓墨标记仍会正常保留。");
              }
            });
        };

        mediaStreamRef.current = acquiredStream;
        mediaRecorderRef.current = recorder;
        recorder.start(LIVE_RECORDER_TIMESLICE_MS);
        setMicMode("live");
        setIsRecording(true);
      } catch {
        if (acquiredStream) {
          acquiredStream.getTracks().forEach((track) => track.stop());
          acquiredStream = null;
        }
        if (mountedRef.current) {
          setMicMode("fallback");
          setIsRecording(true);
        }
      }
    } finally {
      startingMicRef.current = false;
    }
  }, [courseId, elapsedMs, isRecording, mediaState.source.id, recordingId]);

  const recordStamp = useCallback(
    (kind: DualInkStampKind) => {
      setActionError(null);
      const currentElapsed =
        isRecording && timerStartEpochRef.current !== null
          ? Math.max(0, Date.now() - timerStartEpochRef.current)
          : elapsedMs;
      const anchorMs =
        kind === "star_backtrack_15s" ? Math.max(0, currentElapsed - 15_000) : currentElapsed;
      const fallbackText =
        kind === "star_backtrack_15s"
          ? "重点回溯标记"
          : kind === "doubt"
            ? "此处有疑问，课后复盘"
            : "";
      const humanText = inkDraft.trim() || fallbackText;
      if (!humanText) return;

      const stamp: DualInkStamp = {
        stampId: createLocalId("stamp"),
        anchorMs,
        kind,
        humanText,
      };
      setStamps((prev) => [...prev, stamp]);
      setInkDraft("");
      void chunkStoreRef.current?.saveInkStamp({ ...stamp, recordingId });
    },
    [elapsedMs, inkDraft, isRecording, recordingId],
  );

  const handleRemoveStamp = (stampId: string) => {
    setStamps((prev) => prev.filter((item) => item.stampId !== stampId));
  };

  const handleMergeDualInk = async () => {
    setActionError(null);
    setActionSuccess(null);
    setMerging(true);
    try {
      const merged = await mergeDualInkRecording(
        mediaState.source.id,
        {
          recordingId,
          title: noteTitle.trim() || `${mediaState.source.name} · 课堂双墨笔记`,
          courseId,
          stamps,
        },
        fetcher,
      );
      onDocumentsChanged((prev) => [merged, ...prev.filter((doc) => doc.id !== merged.id)]);
      // Preserve locally captured audio chunks until uploaded to an audio source;
      // only clear IndexedDB automatically when no un-uploaded audio chunks exist.
      if (savedChunkCount === 0) {
        await chunkStoreRef.current?.clearRecording(recordingId);
        setRecordingId(createLocalId("rec"));
        setActionSuccess("已融合生成课堂双墨笔记，原样保留你的全部人类浓墨。");
      } else {
        setActionSuccess(
          `已融合生成课堂双墨笔记；本地暂存的 ${savedChunkCount} 段录音仍保留在本机，未丢失。`,
        );
      }
      setStamps([]);
    } catch (error) {
      setActionError(error instanceof Error ? error.message : "融合双墨笔记失败，请稍后重试。");
    } finally {
      setMerging(false);
    }
  };

  const handleToggleAdopt = async (docId: string, block: DualInkBlockRecord) => {
    setActionError(null);
    setAdoptingBlockId(block.id);
    try {
      const updated = await adoptDualInkBlock(
        mediaState.source.id,
        {
          documentId: docId,
          blockId: block.id,
          aiAdopted: !block.content.aiAdopted,
        },
        fetcher,
      );
      onDocumentsChanged((prev) =>
        prev.map((doc) =>
          doc.id !== updated.documentId
            ? doc
            : {
                ...doc,
                blocks: doc.blocks.map((item) =>
                  item.id === updated.block.id ? updated.block : item,
                ),
              },
        ),
      );
    } catch (error) {
      setActionError(error instanceof Error ? error.message : "更新采纳状态失败，请稍后重试。");
    } finally {
      setAdoptingBlockId(null);
    }
  };

  const audioSrc =
    mediaState.source.downloadUrl ||
    `/api/opening/sources/${mediaState.source.id}/download?version=${mediaState.source.version}&disposition=inline`;

  return (
    <div className="space-y-4" data-testid="scale-five-dual-ink-mode">
      {/* Existing Audio Source Playback when source is audio */}
      {mediaState.source.mediaKind === "audio" ? (
        <section className="rounded-2xl border border-vellum-hairline bg-vellum-float p-4">
          <div className="mb-2 flex items-center justify-between text-xs text-vellum-ink-2">
            <span className="font-medium text-vellum-ink-1">课堂原声回放</span>
            <span className="tabular-nums">
              {mediaState.source.durationMs ? formatMs(mediaState.source.durationMs) : "时长待解析"}
            </span>
          </div>
          <audio
            controls
            preload="metadata"
            src={audioSrc}
            aria-label={`${mediaState.source.name} 音频播放器`}
            className="w-full"
          />
        </section>
      ) : null}

      {/* Live / iOS-Safe Recording Strip */}
      <section className="rounded-2xl border border-vellum-hairline bg-vellum-float p-4">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-vellum-hairline-faint pb-3">
          <div>
            <h3 className="font-serif text-sm font-semibold text-vellum-ink-1">
              课堂现场录音 × 浓墨速记台
            </h3>
            <p className="text-xs text-vellum-ink-3">
              每 3 秒自动暂存音频分段；无麦克风时同样支持纯浓墨计时打标与课后合并。
            </p>
          </div>

          <div className="flex items-center gap-2.5">
            <span
              data-testid="dual-ink-timer"
              className="rounded-lg border border-vellum-hairline bg-vellum-paper px-2.5 py-1 font-mono text-xs font-medium text-vellum-ink-1 tabular-nums"
            >
              {formatMs(elapsedMs)}
            </span>
            {savedChunkCount > 0 ? (
              <span className="rounded-full bg-vellum-jade-wash px-2 py-0.5 text-[11px] font-medium text-vellum-jade tabular-nums">
                已保护 {savedChunkCount} 段
              </span>
            ) : null}
            {isRecording ? (
              <button
                type="button"
                onClick={stopRecording}
                className="inline-flex items-center gap-1.5 rounded-lg bg-vellum-crimson px-3 py-1.5 text-xs font-medium text-vellum-paper transition hover:opacity-90"
              >
                <Square className="size-3.5" aria-hidden="true" />
                停止计时
              </button>
            ) : (
              <button
                type="button"
                onClick={() => void startRecording()}
                className="inline-flex items-center gap-1.5 rounded-lg bg-vellum-pine px-3 py-1.5 text-xs font-medium text-vellum-paper transition hover:opacity-90"
              >
                <Mic className="size-3.5" aria-hidden="true" />
                开始课堂录音
              </button>
            )}
          </div>
        </div>

        {micMode === "fallback" ? (
          <div className="mt-3 flex items-start gap-2 rounded-xl border border-vellum-ochre/30 bg-vellum-ochre-wash px-3 py-2 text-xs text-vellum-ochre">
            <MicOff className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
            <span>
              未检测到可用麦克风或权限未开启，已切换为纯浓墨计时打标模式，课后可继续导入录音。
            </span>
          </div>
        ) : null}

        {storageWarning ? (
          <div className="mt-2.5 rounded-xl border border-vellum-ochre/30 bg-vellum-ochre-wash px-3 py-2 text-xs text-vellum-ochre">
            {storageWarning}
          </div>
        ) : null}

        {/* IME-Safe Human Ink Input + Quick Stamp Actions */}
        <div className="mt-3 space-y-2.5">
          <label className="sr-only" htmlFor="dual-ink-human-input">
            课堂人类浓墨速记
          </label>
          <input
            id="dual-ink-human-input"
            type="text"
            value={inkDraft}
            onChange={(e) => setInkDraft(e.target.value)}
            onCompositionStart={() => {
              isComposingRef.current = true;
            }}
            onCompositionEnd={() => {
              isComposingRef.current = false;
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !isComposingRef.current) {
                e.preventDefault();
                recordStamp("note");
              }
            }}
            placeholder="随手记下你的原话（回车保存为人类浓墨，支持中文输入法）"
            className="w-full rounded-xl border border-vellum-hairline bg-vellum-paper px-3 py-2 text-sm text-vellum-ink-1 placeholder:text-vellum-ink-3 focus-visible:border-vellum-pine focus-visible:outline-none"
          />

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => recordStamp("note")}
              disabled={!inkDraft.trim()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-vellum-hairline bg-vellum-paper px-3 py-1.5 text-xs font-medium text-vellum-ink-1 transition hover:bg-vellum-hover disabled:opacity-40"
            >
              <PenLine className="size-3.5 text-vellum-ink-1" aria-hidden="true" />
              记录浓墨
            </button>

            <button
              type="button"
              onClick={() => recordStamp("star_backtrack_15s")}
              className="inline-flex items-center gap-1.5 rounded-lg border border-vellum-ochre/50 bg-vellum-ochre-wash px-3 py-1.5 text-xs font-medium text-vellum-ochre transition hover:opacity-90"
            >
              <Star className="size-3.5" aria-hidden="true" />
              ★ 重点回溯15s
            </button>

            <button
              type="button"
              onClick={() => recordStamp("doubt")}
              className="inline-flex items-center gap-1.5 rounded-lg border border-vellum-pine/40 bg-vellum-pine-wash px-3 py-1.5 text-xs font-medium text-vellum-pine transition hover:opacity-90"
            >
              <HelpCircle className="size-3.5" aria-hidden="true" />
              ? 困惑
            </button>
          </div>
        </div>

        {/* Pending Draft Stamps */}
        {stamps.length > 0 ? (
          <div className="mt-3 space-y-1.5 border-t border-vellum-hairline-faint pt-3">
            <div className="text-[11px] font-medium text-vellum-ink-3">
              待融合浓墨标记（{stamps.length} 条）
            </div>
            <ul className="space-y-1.5">
              {stamps.map((stamp) => (
                <li
                  key={stamp.stampId}
                  className="flex items-start justify-between gap-2 rounded-xl border border-vellum-hairline bg-vellum-paper px-3 py-2 text-xs"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2 text-[11px] text-vellum-ink-3">
                      <span className="font-mono tabular-nums">{formatMs(stamp.anchorMs)}</span>
                      <span className="rounded-full bg-vellum-recess px-2 py-0.5 text-vellum-ink-2">
                        {STAMP_KIND_LABELS[stamp.kind]}
                      </span>
                    </div>
                    <p className="mt-1 font-medium text-vellum-ink-1">{stamp.humanText}</p>
                  </div>
                  <button
                    type="button"
                    aria-label="移除该条速记"
                    onClick={() => handleRemoveStamp(stamp.stampId)}
                    className="rounded p-1 text-vellum-ink-3 transition hover:bg-vellum-hover hover:text-vellum-crimson"
                  >
                    <Trash2 className="size-3.5" aria-hidden="true" />
                  </button>
                </li>
              ))}
            </ul>
          </div>
        ) : null}

        {/* Post-Recording Merge Bar */}
        <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-vellum-hairline-faint pt-3">
          <label className="sr-only" htmlFor="dual-ink-title-input">
            双墨笔记标题
          </label>
          <input
            id="dual-ink-title-input"
            type="text"
            value={noteTitle}
            onChange={(e) => setNoteTitle(e.target.value)}
            placeholder="双墨笔记标题"
            className="min-w-48 flex-1 rounded-lg border border-vellum-hairline bg-vellum-paper px-2.5 py-1.5 text-xs text-vellum-ink-1 focus-visible:border-vellum-pine focus-visible:outline-none"
          />
          <button
            type="button"
            disabled={merging}
            onClick={() => void handleMergeDualInk()}
            className="inline-flex items-center gap-1.5 rounded-lg bg-vellum-pine px-3.5 py-1.5 text-xs font-medium text-vellum-paper transition hover:opacity-90 disabled:opacity-50"
          >
            <Sparkles className="size-3.5" aria-hidden="true" />
            {merging ? "融合中…" : "融合生成双墨笔记"}
          </button>
        </div>

        {actionError ? (
          <p className="mt-2.5 rounded-lg border border-vellum-crimson/30 bg-vellum-crimson-wash px-3 py-2 text-xs text-vellum-crimson">
            {actionError}
          </p>
        ) : null}
        {actionSuccess ? (
          <p className="mt-2.5 rounded-lg border border-vellum-jade/30 bg-vellum-jade-wash px-3 py-2 text-xs text-vellum-jade">
            {actionSuccess}
          </p>
        ) : null}
      </section>

      {/* Merged Dual-Ink Documents */}
      <section className="space-y-3">
        <div className="flex items-center justify-between">
          <h3 className="font-serif text-sm font-semibold text-vellum-ink-1">
            双墨笔记（人类浓墨 × AI 浅墨）
          </h3>
          <span className="text-xs text-vellum-ink-3 tabular-nums">
            共 {mediaState.dualInkDocuments.length} 份
          </span>
        </div>

        {mediaState.dualInkDocuments.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-vellum-hairline bg-vellum-recess/40 px-5 py-7 text-center text-xs text-vellum-ink-2">
            尚未生成双墨笔记。可在上方添加速记标记，或待录音转写完成后点击「融合生成双墨笔记」。
          </div>
        ) : (
          mediaState.dualInkDocuments.map((doc) => (
            <article
              key={doc.id}
              data-testid={`dual-ink-doc-${doc.id}`}
              className="rounded-2xl border border-vellum-hairline bg-vellum-float p-4"
            >
              <header className="mb-3 flex flex-wrap items-center justify-between gap-2 border-b border-vellum-hairline-faint pb-2.5">
                <h4 className="font-serif text-base font-semibold text-vellum-ink-1">
                  {doc.title}
                </h4>
                <span className="text-xs text-vellum-ink-3 tabular-nums">
                  {doc.blocks.length} 个双墨段落
                </span>
              </header>

              <div className="space-y-3">
                {doc.blocks.map((block) => {
                  const adopted = block.content.aiAdopted;
                  const busy = adoptingBlockId === block.id;
                  return (
                    <div
                      key={block.id}
                      data-testid={`dual-ink-block-${block.id}`}
                      className="rounded-xl border border-vellum-hairline bg-vellum-paper p-3.5"
                    >
                      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2 text-[11px] text-vellum-ink-3 tabular-nums">
                          <span className="rounded bg-vellum-recess px-1.5 py-0.5 font-mono text-vellum-ink-2">
                            {formatMs(block.content.startMs)} – {formatMs(block.content.endMs)}
                          </span>
                          {block.content.stampKind ? (
                            <span className="rounded-full bg-vellum-ochre-wash px-2 py-0.5 font-medium text-vellum-ochre">
                              {STAMP_KIND_LABELS[block.content.stampKind]}
                            </span>
                          ) : null}
                        </div>

                        {block.content.aiInk ? (
                          <button
                            type="button"
                            disabled={busy}
                            aria-pressed={adopted}
                            onClick={() => void handleToggleAdopt(doc.id, block)}
                            className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-xs font-medium transition disabled:opacity-50 ${
                              adopted
                                ? "border-vellum-pine bg-vellum-pine text-vellum-paper"
                                : "border-vellum-hairline bg-vellum-float text-vellum-ink-2 hover:border-vellum-pine hover:text-vellum-pine"
                            }`}
                          >
                            <Check className="size-3" aria-hidden="true" />
                            {adopted ? "已采纳转浓墨" : "采纳转浓墨"}
                          </button>
                        ) : null}
                      </div>

                      {block.content.humanInk ? (
                        <div className="mb-2.5 border-l-2 border-vellum-ink-1 pl-3">
                          <div className="text-[11px] font-semibold text-vellum-ink-2">
                            人类浓墨（原样保留）
                          </div>
                          <p className="mt-0.5 font-serif text-sm font-medium leading-relaxed text-vellum-ink-1">
                            {block.content.humanInk}
                          </p>
                        </div>
                      ) : null}

                      {block.content.aiInk ? (
                        <div
                          className={`rounded-lg border px-3 py-2 text-sm leading-relaxed transition ${
                            adopted
                              ? "border-vellum-pine/40 bg-vellum-pine-wash/45 font-serif text-vellum-ink-1"
                              : "border-vellum-hairline-faint bg-vellum-recess/65 text-vellum-ink-3"
                          }`}
                        >
                          <div className="mb-0.5 text-[11px] font-medium text-vellum-ink-3">
                            {adopted ? "已采纳整理稿（转入浓墨）" : "AI 浅墨整理"}
                          </div>
                          <p>{block.content.aiInk}</p>
                        </div>
                      ) : (
                        <p className="text-xs text-vellum-ink-3">
                          该时间段暂无转写整理文本，待录音转写完成后可再次融合补全。
                        </p>
                      )}
                    </div>
                  );
                })}
              </div>
            </article>
          ))
        )}
      </section>
    </div>
  );
}

function FallbackChunkReader({ mediaState }: { mediaState: ContinuumSourceMediaState }) {
  return (
    <section
      data-testid="scale-five-fallback-reader"
      className="space-y-3 rounded-2xl border border-vellum-hairline bg-vellum-float p-5"
    >
      <div className="flex items-center justify-between border-b border-vellum-hairline-faint pb-3">
        <div>
          <h3 className="font-serif text-base font-semibold text-vellum-ink-1">
            {mediaState.source.name}
          </h3>
          <p className="text-xs text-vellum-ink-3">
            {mediaState.chunks.length} 个已提取内容片段
          </p>
        </div>
        <TransitionLink
          href={`/opening/library/${mediaState.source.id}`}
          className="inline-flex items-center gap-1 rounded-lg bg-vellum-pine px-3 py-1.5 text-xs font-medium text-vellum-paper transition hover:opacity-90"
        >
          打开完整阅读器
          <ArrowUpRight className="size-3.5" aria-hidden="true" />
        </TransitionLink>
      </div>

      {mediaState.chunks.length > 0 ? (
        <div className="max-h-96 space-y-2.5 overflow-y-auto pr-1 vellum-scroll">
          {mediaState.chunks.map((chunk, idx) => (
            <div
              key={chunk.id}
              className="rounded-xl border border-vellum-hairline-faint bg-vellum-paper p-3.5 text-sm leading-relaxed text-vellum-ink-1"
            >
              <div className="mb-1 text-[11px] text-vellum-ink-3 tabular-nums">
                {chunk.page !== null
                  ? `第 ${chunk.page} 页`
                  : chunk.startMs !== null
                    ? formatMs(chunk.startMs)
                    : `片段 ${idx + 1}`}
              </div>
              <p className="whitespace-pre-wrap">{chunk.text}</p>
            </div>
          ))}
        </div>
      ) : (
        <div className="rounded-xl border border-dashed border-vellum-hairline bg-vellum-recess/40 px-4 py-8 text-center text-sm text-vellum-ink-2">
          该资料暂未提取可读文本片段，可前往完整阅读器查看原始文件。
        </div>
      )}
    </section>
  );
}

export function ScaleFiveWorkbench({
  course,
  selectedSourceId,
  onSelectSource,
  fetcher = fetch,
}: ScaleFiveWorkbenchProps) {
  const [mediaState, setMediaState] = useState<ContinuumSourceMediaState | null>(null);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<WorkbenchTab>("pdf");

  const sources = useMemo(() => course?.sources ?? [], [course?.sources]);
  const activeSource = useMemo(() => {
    if (sources.length === 0) return null;
    return sources.find((s) => s.id === selectedSourceId) ?? sources[0] ?? null;
  }, [selectedSourceId, sources]);
  const activeSourceIdRef = useRef<string | null>(activeSource?.id ?? null);
  activeSourceIdRef.current = activeSource?.id ?? null;

  const matchedMediaState =
    mediaState && activeSource && mediaState.source.id === activeSource.id ? mediaState : null;

  const loadMediaState = useCallback(
    async (sourceId: string, signal?: AbortSignal) => {
      setMediaState((prev) => (prev && prev.source.id === sourceId ? prev : null));
      setLoading(true);
      setError(null);
      try {
        const next = await fetchSourceMediaState(sourceId, fetcher, signal);
        if (signal?.aborted || activeSourceIdRef.current !== sourceId) return;
        setMediaState(next);
        setActiveTab(defaultTabForMediaKind(next.source.mediaKind));
      } catch (err) {
        if (signal?.aborted || activeSourceIdRef.current !== sourceId) return;
        setMediaState(null);
        setError(err instanceof Error ? err.message : "原书媒体状态加载失败，请稍后重试。");
      } finally {
        if (!signal?.aborted && activeSourceIdRef.current === sourceId) setLoading(false);
      }
    },
    [fetcher],
  );

  useEffect(() => {
    if (!activeSource) {
      setMediaState(null);
      setError(null);
      return;
    }
    const controller = new AbortController();
    void loadMediaState(activeSource.id, controller.signal);
    return () => controller.abort();
  }, [activeSource, loadMediaState]);

  const handlePatchMediaState = useCallback(
    async (patch: Parameters<typeof patchSourceMediaState>[1]) => {
      const targetSourceId = matchedMediaState?.source.id;
      if (!targetSourceId) return;
      setSaving(true);
      setError(null);
      try {
        const updated = await patchSourceMediaState(targetSourceId, patch, fetcher);
        if (activeSourceIdRef.current !== targetSourceId) return;
        setMediaState(updated);
      } catch (err) {
        if (activeSourceIdRef.current !== targetSourceId) return;
        setError(err instanceof Error ? err.message : "保存变更失败，请稍后重试。");
      } finally {
        if (activeSourceIdRef.current === targetSourceId) setSaving(false);
      }
    },
    [fetcher, matchedMediaState],
  );

  if (!course) {
    return (
      <div className="mx-auto max-w-3xl px-5 py-12 text-center md:px-10">
        <FolderOpen className="mx-auto size-7 text-vellum-ink-3" aria-hidden="true" />
        <h2 className="mt-3 font-serif text-lg font-semibold text-vellum-ink-1">
          请先选择一门课程查看原书资料
        </h2>
        <p className="mt-1.5 text-sm text-vellum-ink-2">
          选定课程后，这里会呈现该课程绑定的 PDF 原书、网课视频与课堂双墨录音工作台。
        </p>
      </div>
    );
  }

  if (sources.length === 0) {
    return (
      <div className="mx-auto max-w-3xl px-5 py-12 md:px-10">
        <section className="rounded-2xl border border-dashed border-vellum-hairline-strong bg-vellum-recess/40 p-8 text-center">
          <FolderOpen className="mx-auto size-7 text-vellum-ink-3" aria-hidden="true" />
          <h2 className="mt-3 font-serif text-lg font-semibold text-vellum-ink-1">
            {course.course.title} · 尚未绑定学习原材
          </h2>
          <p className="mt-1.5 text-sm text-vellum-ink-2">
            导入 PDF 讲义、网课视频或课堂录音并关联至本课程后，即可在此进行防剧透精读、视频跳剪与双墨笔记融合。
          </p>
          <TransitionLink
            href="/opening/library"
            className="mt-4 inline-flex items-center gap-1.5 rounded-xl bg-vellum-pine px-4 py-2 text-xs font-medium text-vellum-paper transition hover:opacity-90"
          >
            <Plus className="size-3.5" aria-hidden="true" />
            导入原材
          </TransitionLink>
        </section>
      </div>
    );
  }

  const activeSourceBadge = mediaState ? parseStateBadge(mediaState.source.parseState) : null;
  const primaryTab = mediaState ? defaultTabForMediaKind(mediaState.source.mediaKind) : "pdf";

  return (
    <div
      data-testid="scale-five-workbench"
      className="mx-auto flex max-w-7xl flex-col gap-5 px-4 py-5 pb-24 lg:flex-row lg:px-6"
    >
      {/* Left / Top Kyoto Vellum Source Rail */}
      <aside
        aria-label="课程原材目录"
        className="w-full shrink-0 space-y-3 lg:w-72"
      >
        <div className="flex items-center justify-between gap-2 rounded-2xl border border-vellum-hairline bg-vellum-float p-3.5">
          <div className="min-w-0">
            <h1 className="truncate font-serif text-base font-semibold text-vellum-ink-1">
              {course.course.title}
            </h1>
            <p className="text-xs text-vellum-ink-3 tabular-nums">
              共 {sources.length} 份学习原材
            </p>
          </div>
          <TransitionLink
            href="/opening/library"
            className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-vellum-pine px-2.5 py-1.5 text-xs font-medium text-vellum-paper transition hover:opacity-90"
          >
            <Upload className="size-3" aria-hidden="true" />
            + 导入原材
          </TransitionLink>
        </div>

        <ul className="flex gap-2 overflow-x-auto pb-1 lg:flex-col lg:overflow-visible vellum-scroll">
          {sources.map((source) => {
            const selected = activeSource?.id === source.id;
            const badge = parseStateBadge(source.parseState);
            return (
              <li key={source.id} className="min-w-60 lg:min-w-0">
                <button
                  type="button"
                  aria-current={selected ? "true" : undefined}
                  onClick={() => onSelectSource(source.id)}
                  className={`w-full rounded-2xl border p-3 text-left transition ${
                    selected
                      ? "border-vellum-pine bg-vellum-float shadow-xs"
                      : "border-vellum-hairline bg-vellum-paper hover:bg-vellum-hover/40"
                  }`}
                >
                  <div className="flex items-start gap-2.5">
                    <div className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-xl bg-vellum-recess">
                      <SourceKindIcon kind={source.mediaKind} />
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-1.5">
                        <span className="truncate font-serif text-sm font-semibold text-vellum-ink-1">
                          {source.name}
                        </span>
                        <span
                          className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-medium ${badge.className}`}
                        >
                          {badge.label}
                        </span>
                      </div>
                      <div className="mt-1 flex flex-wrap items-center gap-2 text-[11px] text-vellum-ink-3 tabular-nums">
                        <span>{formatBytes(source.bytes)}</span>
                        <span>{source.chunkCount} 片段</span>
                        {source.purpose ? <span>{PURPOSE_LABELS[source.purpose]}</span> : null}
                      </div>
                    </div>
                  </div>
                </button>
              </li>
            );
          })}
        </ul>
      </aside>

      {/* Main Active Source Workbench Stage */}
      <div className="min-w-0 flex-1 space-y-4">
        {loading && !mediaState ? (
          <div className="space-y-3 rounded-2xl border border-vellum-hairline bg-vellum-float p-6">
            <div className="h-6 w-48 animate-pulse rounded-lg bg-vellum-recess" />
            <div className="h-44 animate-pulse rounded-xl bg-vellum-recess/70" />
          </div>
        ) : null}

        {error ? (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-vellum-crimson/30 bg-vellum-crimson-wash p-4 text-xs text-vellum-crimson">
            <span className="inline-flex items-center gap-1.5">
              <AlertCircle className="size-4 shrink-0" aria-hidden="true" />
              {error}
            </span>
            {activeSource ? (
              <button
                type="button"
                onClick={() => void loadMediaState(activeSource.id)}
                className="inline-flex items-center gap-1 rounded-lg border border-vellum-crimson/40 bg-vellum-paper px-2.5 py-1 font-medium text-vellum-crimson transition hover:opacity-85"
              >
                <RefreshCw className="size-3" aria-hidden="true" />
                重新加载
              </button>
            ) : null}
          </div>
        ) : null}

        {mediaState ? (
          <>
            {/* Active Source Header & Mode Tabs */}
            <header className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-vellum-hairline bg-vellum-float p-4">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="truncate font-serif text-lg font-semibold text-vellum-ink-1">
                    {mediaState.source.name}
                  </h2>
                  {activeSourceBadge ? (
                    <span
                      className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${activeSourceBadge.className}`}
                    >
                      {activeSourceBadge.label}
                    </span>
                  ) : null}
                </div>

                {/* Clean Mode Tabs */}
                <div className="mt-2.5 flex flex-wrap items-center gap-1.5" role="tablist">
                  {primaryTab === "pdf" ? (
                    <button
                      type="button"
                      role="tab"
                      aria-selected={activeTab === "pdf"}
                      onClick={() => setActiveTab("pdf")}
                      className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1 text-xs font-medium transition ${
                        activeTab === "pdf"
                          ? "bg-vellum-pine text-vellum-paper"
                          : "bg-vellum-recess text-vellum-ink-2 hover:text-vellum-ink-1"
                      }`}
                    >
                      <BookOpen className="size-3.5" aria-hidden="true" />
                      PDF 原书现场
                    </button>
                  ) : null}

                  {primaryTab === "video" ? (
                    <button
                      type="button"
                      role="tab"
                      aria-selected={activeTab === "video"}
                      onClick={() => setActiveTab("video")}
                      className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1 text-xs font-medium transition ${
                        activeTab === "video"
                          ? "bg-vellum-pine text-vellum-paper"
                          : "bg-vellum-recess text-vellum-ink-2 hover:text-vellum-ink-1"
                      }`}
                    >
                      <FileVideo className="size-3.5" aria-hidden="true" />
                      网课视频精析台
                    </button>
                  ) : null}

                  {primaryTab === "reader" ? (
                    <button
                      type="button"
                      role="tab"
                      aria-selected={activeTab === "reader"}
                      onClick={() => setActiveTab("reader")}
                      className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1 text-xs font-medium transition ${
                        activeTab === "reader"
                          ? "bg-vellum-pine text-vellum-paper"
                          : "bg-vellum-recess text-vellum-ink-2 hover:text-vellum-ink-1"
                      }`}
                    >
                      <FileText className="size-3.5" aria-hidden="true" />
                      原材精读
                    </button>
                  ) : null}

                  <button
                    type="button"
                    role="tab"
                    aria-selected={activeTab === "dual_ink"}
                    onClick={() => setActiveTab("dual_ink")}
                    className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1 text-xs font-medium transition ${
                      activeTab === "dual_ink"
                        ? "bg-vellum-pine text-vellum-paper"
                        : "bg-vellum-recess text-vellum-ink-2 hover:text-vellum-ink-1"
                    }`}
                  >
                    <Mic className="size-3.5" aria-hidden="true" />
                    课堂双墨录音
                    {mediaState.dualInkDocuments.length > 0 ? (
                      <span className="rounded-full bg-vellum-paper/20 px-1.5 text-[10px] tabular-nums">
                        {mediaState.dualInkDocuments.length}
                      </span>
                    ) : null}
                  </button>
                </div>
              </div>

              <TransitionLink
                href={`/opening/library/${mediaState.source.id}`}
                className="inline-flex shrink-0 items-center gap-1 rounded-xl border border-vellum-hairline bg-vellum-paper px-3 py-1.5 text-xs font-medium text-vellum-ink-1 transition hover:border-vellum-pine hover:text-vellum-pine"
              >
                前往完整阅读器
                <ArrowUpRight className="size-3.5" aria-hidden="true" />
              </TransitionLink>
            </header>

            {/* Honest Parse-State Notice when still processing or failed */}
            {activeSourceBadge && activeSourceBadge.tone === "parsing" ? (
              <div className="rounded-xl border border-vellum-ochre/30 bg-vellum-ochre-wash px-4 py-2.5 text-xs text-vellum-ochre">
                该资料正在后台解析中，已解析出的内容将先呈现；完整字幕、关键帧或分页会随后补齐。
              </div>
            ) : null}

            {activeSourceBadge && activeSourceBadge.tone === "failed" ? (
              <div className="rounded-xl border border-vellum-crimson/30 bg-vellum-crimson-wash px-4 py-2.5 text-xs text-vellum-crimson">
                该资料上次解析未能完成，当前仅展示已有内容。你可以前往资料库重新解析或重新上传。
              </div>
            ) : null}

            {/* Active Mode Panel */}
            {activeTab === "pdf" ? (
              <PdfWorkbenchMode
                key={mediaState.source.id}
                mediaState={mediaState}
                saving={saving}
                onPatchPdfHorizon={(pdfReadHorizon) => handlePatchMediaState({ pdfReadHorizon })}
              />
            ) : activeTab === "video" ? (
              <VideoWorkbenchMode
                key={mediaState.source.id}
                mediaState={mediaState}
                saving={saving}
                onPatchSkipCuts={(skipCuts) => handlePatchMediaState({ skipCuts })}
              />
            ) : activeTab === "dual_ink" ? (
              <DualInkWorkbenchMode
                key={mediaState.source.id}
                courseId={course.course.id}
                mediaState={mediaState}
                fetcher={fetcher}
                onDocumentsChanged={(updater) => {
                  const targetSourceId = mediaState.source.id;
                  setMediaState((prev) =>
                    prev && prev.source.id === targetSourceId
                      ? { ...prev, dualInkDocuments: updater(prev.dualInkDocuments) }
                      : prev,
                  );
                }}
              />
            ) : (
              <FallbackChunkReader mediaState={mediaState} />
            )}
          </>
        ) : null}
      </div>
    </div>
  );
}
