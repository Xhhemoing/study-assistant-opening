"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { usePathname } from "next/navigation";
import { FileText, FileX2, Headphones, Pin, Play, Presentation, X } from "lucide-react";
import { z } from "zod";
import type { SourceRecord } from "@aistudy/contracts";
import { acknowledgeStudyExposureHeaders } from "../assistant/study-exposure-ack";
import { createOpeningApi, type OpeningApi } from "../client/api";
import { ui } from "../design/ui";
import { sourcePreviewKind } from "../sources/preview-mime";
import { captureReaderReturnPoint, restoreReaderReturnPoint, type ReaderReturnPoint } from "./reader-return-point";
import { SourceReader, SourceReaderFrame } from "./source-reader";
import {
  createMediaAnchorPlaybackController,
  formatMediaAnchorRange,
  mediaKindFromMime,
  validateMediaAnchorRange,
  type MediaAnchorPlaybackSnapshot,
} from "./source-reader-media-anchor";
import {
  citationCapsuleIconClass,
  citationKind,
  formatCitationAnchorShort,
  parseSourceViewerSearchParams,
  sourcePreviewHref,
  sourceViewerCopy,
  type SourceViewerTarget,
} from "./source-viewer";
import { userFacingMessage } from "../../../lib/user-facing-error";

type CitationClick = {
  href: string;
  origin: string;
  button: number;
  defaultPrevented?: boolean;
  modified?: boolean;
  target?: string | null;
  download?: boolean;
  withinReader?: boolean;
  inLibrary?: boolean;
};

/** Only intercept the application's pinned material links; ordinary navigation remains native. */
export function citationReaderTarget(click: CitationClick): SourceViewerTarget | null {
  if (click.button !== 0 || click.defaultPrevented || click.modified || click.download || click.withinReader || click.inLibrary) return null;
  if (click.target && click.target !== "_self") return null;
  let url: URL;
  try { url = new URL(click.href, click.origin); } catch { return null; }
  if (url.origin !== click.origin || url.pathname !== "/opening/library" || url.searchParams.get("tab") !== "materials") return null;
  const params = new Map<string, string | string[]>();
  for (const [key, value] of url.searchParams) {
    const previous = params.get(key);
    if (Array.isArray(previous)) previous.push(value);
    else params.set(key, previous === undefined ? value : [previous, value]);
  }
  return parseSourceViewerSearchParams(Object.fromEntries(params));
}

export async function loadCitationReaderRecord(api: Pick<OpeningApi, "listSources">, target: SourceViewerTarget): Promise<SourceRecord> {
  const record = (await api.listSources()).find(source => source.id === target.sourceId);
  if (!record) throw new Error("这份材料已移除或暂时无法访问，原学习内容已保留。");
  if (record.uploadState !== "uploaded") throw new Error("这份材料尚未上传完成，请到资料库处理；原学习内容已保留。");
  if (target.version > record.version) throw new Error("引用时的材料内容暂时无法读取，请刷新资料库后重试。");
  return record;
}

const citationStatusResponseSchema = z.discriminatedUnion("status", [
  z.object({
    status: z.literal("available"),
    sourceId: z.string().uuid(),
    currentVersion: z.number().int().nonnegative(),
    requestedVersion: z.number().int().nonnegative(),
    versionMismatch: z.boolean(),
    uploadState: z.literal("uploaded"),
    parseState: z.string(),
  }),
  z.object({
    status: z.literal("upload_incomplete"),
    sourceId: z.string().uuid(),
    currentVersion: z.number().int().nonnegative(),
    uploadState: z.string(),
  }),
  z.object({
    status: z.literal("version_unavailable"),
    sourceId: z.string().uuid(),
    currentVersion: z.number().int().nonnegative(),
    requestedVersion: z.number().int().nonnegative(),
  }),
  z.object({
    status: z.literal("deleted"),
    sourceId: z.string().uuid(),
    deletedAt: z.string(),
  }),
  z.object({
    status: z.literal("unavailable"),
    sourceId: z.string().uuid(),
  }),
]);

export type CitationReaderState =
  | { kind: "ready"; record: SourceRecord }
  | { kind: "deleted"; sourceId: string; deletedAt: string; message: string }
  | { kind: "upload_incomplete"; message: string }
  | { kind: "version_unavailable"; message: string }
  | { kind: "unavailable"; message: string };

/**
 * Resolve a citation target to either a readable SourceRecord, a workspace-verified
 * deletion tombstone ("来源已删除"), or an accurate non-deleted unavailability reason.
 * Never reports "deleted" unless `/api/opening/sources/[id]/citation-status` explicitly
 * confirms a deletion tombstone in the caller's workspace.
 */
export async function resolveCitationReaderState(
  api: Pick<OpeningApi, "listSources">,
  target: SourceViewerTarget,
  options: { fetchStatus?: typeof fetch; signal?: AbortSignal } = {},
): Promise<CitationReaderState> {
  let sources: SourceRecord[];
  try {
    sources = await api.listSources();
  } catch (reason) {
    return {
      kind: "unavailable",
      message: userFacingMessage(reason, "材料暂时无法读取，原学习内容已保留。"),
    };
  }

  const record = sources.find(source => source.id === target.sourceId);
  if (record) {
    if (record.uploadState !== "uploaded") {
      return {
        kind: "upload_incomplete",
        message: "这份材料尚未上传完成，请到资料库处理；原学习内容已保留。",
      };
    }
    if (target.version > record.version) {
      return {
        kind: "version_unavailable",
        message: "引用时的材料内容暂时无法读取，请刷新资料库后重试。",
      };
    }
    return { kind: "ready", record };
  }

  const fetchImpl = options.fetchStatus ?? (typeof fetch === "function" ? fetch : undefined);
  if (fetchImpl) {
    try {
      const response = await fetchImpl(
        `/api/opening/sources/${encodeURIComponent(target.sourceId)}/citation-status?version=${target.version}`,
        { method: "GET", cache: "no-store", signal: options.signal },
      );
      if (response.ok) {
        const parsed = citationStatusResponseSchema.safeParse(await response.json().catch(() => null));
        if (parsed.success && parsed.data.sourceId.toLowerCase() === target.sourceId.toLowerCase()) {
          if (parsed.data.status === "deleted") {
            return {
              kind: "deleted",
              sourceId: target.sourceId,
              deletedAt: parsed.data.deletedAt,
              message: "来源已删除，原学习内容已保留。",
            };
          }
          if (parsed.data.status === "upload_incomplete") {
            return {
              kind: "upload_incomplete",
              message: "这份材料尚未上传完成，请到资料库处理；原学习内容已保留。",
            };
          }
          if (parsed.data.status === "version_unavailable") {
            return {
              kind: "version_unavailable",
              message: "引用时的材料内容暂时无法读取，请刷新资料库后重试。",
            };
          }
        }
      }
    } catch {
      // Network or abort error while probing deletion status must never misreport "deleted".
    }
  }

  return {
    kind: "unavailable",
    message: "这份材料暂时无法访问，原学习内容已保留。",
  };
}

type CitationRequest = {
  mode: "pinned" | "peek";
  peekTrigger?: "space" | "button";
  autoPlayAnchor?: boolean;
  playNonce?: number;
  target: SourceViewerTarget;
  href: string;
  label?: string;
  returnPoint: ReaderReturnPoint;
  courseId?: string;
  questionProtected: boolean;
};

const peekSourceContentSchema = z.object({
  sourceId: z.string().uuid(),
  version: z.number().int().nonnegative(),
  currentVersion: z.number().int().nonnegative(),
  page: z.number().int().positive().nullable(),
  chunkId: z.string().uuid().optional(),
  paragraph: z.number().int().positive().optional(),
  pageKind: z.enum(["physical", "section"]),
  text: z.string().max(20000),
  truncated: z.boolean(),
});

type PeekSourceContent = z.infer<typeof peekSourceContentSchema>;

type PeekContentLoadState =
  | { kind: "loading" }
  | { kind: "ready"; content: PeekSourceContent }
  | { kind: "fallback" };

function isEditableElement(element: Element | null): boolean {
  if (!element) return false;
  if (element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement || element instanceof HTMLSelectElement) {
    return true;
  }
  return element instanceof HTMLElement && element.isContentEditable;
}

function CitationTombstoneNotice() {
  return (
    <div
      role="status"
      data-citation-tombstone="deleted"
      className="flex items-start gap-3 rounded-xl border border-line bg-surface-2 px-3.5 py-3 text-sm text-text"
    >
      <FileX2 size={18} className="mt-0.5 shrink-0 text-text-3" aria-hidden="true" />
      <div className="space-y-1">
        <p className="font-medium text-text">来源已删除</p>
        <p className="text-xs leading-5 text-text-2">这份引用材料已在当前工作区删除，原学习内容已保留，可继续阅读。</p>
      </div>
    </div>
  );
}

function peekMediaTargetKey(recordId: string, request: CitationRequest): string {
  return `${recordId}:${request.target.version}:${request.target.startMs ?? ""}:${request.target.endMs ?? ""}:${request.target.keyframeChunkId ?? ""}:${request.autoPlayAnchor ? "auto" : "peek"}:${request.playNonce ?? ""}`;
}

function PeekMediaAnchorPlayer({
  record,
  target,
  autoPlayAnchor,
}: {
  record: SourceRecord;
  target: SourceViewerTarget;
  autoPlayAnchor: boolean;
}) {
  const mediaKind = mediaKindFromMime(record.mime);
  const mediaAnchor = useMemo(
    () => validateMediaAnchorRange({ startMs: target.startMs, endMs: target.endMs, keyframeChunkId: target.keyframeChunkId }),
    [target.startMs, target.endMs, target.keyframeChunkId],
  );
  const mediaSrc = mediaKind ? sourcePreviewHref(record.id, target.version) : null;
  const mediaRef = useRef<HTMLMediaElement | null>(null);
  const [mediaNode, setMediaNode] = useState<HTMLMediaElement | null>(null);
  const attachMedia = useCallback((node: HTMLMediaElement | null) => {
    mediaRef.current = node;
    setMediaNode(node);
  }, []);
  const [playback, setPlayback] = useState<MediaAnchorPlaybackSnapshot>(() => ({
    anchor: mediaAnchor,
    phase: mediaAnchor ? "pending_metadata" : "idle",
    boundActive: mediaAnchor?.bounded ?? false,
    autoPausedAtEnd: false,
    userReleasedBound: false,
    rangeHighlightActive: mediaAnchor !== null,
  }));
  const controller = useMemo(
    () => createMediaAnchorPlaybackController(mediaAnchor, setPlayback),
    [mediaAnchor],
  );

  useEffect(() => {
    if (!mediaNode) return;
    setPlayback(controller.snapshot());
    if (mediaKind && mediaAnchor) {
      if (autoPlayAnchor) {
        controller.replay(mediaNode);
      } else {
        controller.activate(mediaNode);
      }
    }
    return () => {
      controller.dispose(mediaNode);
    };
  }, [autoPlayAnchor, controller, mediaAnchor, mediaKind, mediaNode, mediaSrc]);

  useEffect(() => () => {
    const media = mediaRef.current;
    if (media && !media.paused) {
      try { media.pause(); } catch { /* ignore */ }
    }
  }, []);

  if (!mediaKind || !mediaSrc) return null;

  return (
    <div
      className="space-y-2 rounded-xl border border-line bg-surface-2/60 p-2.5"
      data-peek-media-player="true"
      data-media-anchor-phase={playback.phase}
    >
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <span className="inline-flex items-center gap-1.5 font-medium tabular-nums text-text">
          <Headphones size={13} className="text-obj-4" aria-hidden="true" />
          {mediaAnchor ? `引用片段 ${formatMediaAnchorRange(mediaAnchor)}` : "音视频原件"}
        </span>
        {mediaAnchor ? (
          <button
            type="button"
            className={ui.secondary}
            disabled={playback.phase === "media_error"}
            onPointerDown={event => event.preventDefault()}
            onClick={() => controller.replay(mediaRef.current)}
          >
            <Play size={12} aria-hidden="true" />
            {mediaAnchor.bounded ? "点播片段" : "从引用时间点播放"}
          </button>
        ) : null}
      </div>
      {mediaKind === "video" ? (
        <video
          ref={attachMedia}
          controls
          preload="metadata"
          src={mediaSrc}
          aria-label={`${record.name} 暂看媒体播放`}
          className="max-h-48 w-full rounded-lg bg-ink"
          onError={event => controller.handleError(event.currentTarget)}
          onLoadedMetadata={event => controller.handleLoadedMetadata(event.currentTarget)}
          onTimeUpdate={event => controller.handleTimeUpdate(event.currentTarget)}
          onPlay={event => controller.handlePlay(event.currentTarget)}
          onPause={event => controller.handlePause(event.currentTarget)}
          onSeeking={event => controller.handleSeeking(event.currentTarget)}
          onSeeked={event => controller.handleSeeked(event.currentTarget)}
        />
      ) : (
        <audio
          ref={attachMedia}
          controls
          preload="metadata"
          src={mediaSrc}
          aria-label={`${record.name} 暂看媒体播放`}
          className="w-full"
          onError={event => controller.handleError(event.currentTarget)}
          onLoadedMetadata={event => controller.handleLoadedMetadata(event.currentTarget)}
          onTimeUpdate={event => controller.handleTimeUpdate(event.currentTarget)}
          onPlay={event => controller.handlePlay(event.currentTarget)}
          onPause={event => controller.handlePause(event.currentTarget)}
          onSeeking={event => controller.handleSeeking(event.currentTarget)}
          onSeeked={event => controller.handleSeeked(event.currentTarget)}
        />
      )}
    </div>
  );
}

function peekDocumentTargetKey(recordId: string, target: SourceViewerTarget): string {
  return `${recordId}:${target.version}:${target.chunkId ?? ""}:${target.paragraph ?? ""}:${target.page ?? ""}:${target.slideLabel ?? ""}:${target.startMs ?? ""}:${target.endMs ?? ""}:${target.keyframeChunkId ?? ""}`;
}

function PeekDocumentContentPreview({
  record,
  target,
  versionMismatch,
  questionProtected,
  fetchStatus,
}: {
  record: SourceRecord;
  target: SourceViewerTarget;
  versionMismatch: boolean;
  questionProtected: boolean;
  fetchStatus?: typeof fetch;
}) {
  const previewKind = sourcePreviewKind(record.mime);
  const unlocatedSlide = target.page == null && Boolean(target.slideLabel);
  const unlocatedMediaTime = target.page == null && !target.slideLabel && target.startMs != null;
  const unlocatedAnchor = unlocatedSlide || unlocatedMediaTime;
  const [loadState, setLoadState] = useState<PeekContentLoadState>({ kind: "loading" });
  const contentSeq = useRef(0);

  useEffect(() => {
    if (previewKind === "image" || unlocatedAnchor) return;
    const current = ++contentSeq.current;
    const controller = new AbortController();
    const fetchImpl = fetchStatus ?? (typeof fetch === "function" ? fetch : undefined);
    if (!fetchImpl) {
      setLoadState({ kind: "fallback" });
      return () => { contentSeq.current++; controller.abort(); };
    }

    setLoadState({ kind: "loading" });
    const query = new URLSearchParams({ version: String(target.version) });
    if (target.paragraph) query.set("paragraph", String(target.paragraph));
    if (target.chunkId) query.set("chunkId", target.chunkId);
    if (target.page != null) query.set("page", String(target.page));

    void fetchImpl(
      `/api/opening/sources/${encodeURIComponent(record.id)}/content?${query.toString()}`,
      { method: "GET", cache: "no-store", signal: controller.signal },
    )
      .then(async response => {
        if (controller.signal.aborted || current !== contentSeq.current) return;
        if (!response.ok) {
          setLoadState({ kind: "fallback" });
          return;
        }
        const raw = await response.json().catch(() => null);
        if (controller.signal.aborted || current !== contentSeq.current) return;
        const parsed = peekSourceContentSchema.safeParse(raw);
        if (!parsed.success) {
          setLoadState({ kind: "fallback" });
          return;
        }
        const content = parsed.data;
        if (
          content.sourceId !== record.id
          || content.version !== target.version
          || content.chunkId !== target.chunkId || content.paragraph !== target.paragraph
          || (target.page != null && content.page !== target.page)
        ) {
          setLoadState({ kind: "fallback" });
          return;
        }
        acknowledgeStudyExposureHeaders(response, fetchImpl);
        setLoadState({ kind: "ready", content });
      })
      .catch(() => {
        if (!controller.signal.aborted && current === contentSeq.current) {
          setLoadState({ kind: "fallback" });
        }
      });

    return () => {
      contentSeq.current++;
      controller.abort();
    };
  }, [fetchStatus, previewKind, record.id, target.chunkId, target.paragraph, target.page, target.version, unlocatedAnchor]);

  if (previewKind === "image") {
    return (
      <div className="space-y-1.5 rounded-xl border border-line bg-surface-2/60 p-2.5" data-citation-peek-content="true">
        <img
          src={sourcePreviewHref(record.id, target.version)}
          alt={`${record.name} 预览`}
          className="max-h-56 w-full rounded-lg border border-line bg-reader-mat object-contain [color-scheme:light]"
        />
        {questionProtected ? (
          <p className="text-[11px] text-text-3">当前练习参考资料，仅预览原件。</p>
        ) : null}
      </div>
    );
  }

  return (
    <div
      className="space-y-2 rounded-xl border border-line bg-surface-2/60 px-3 py-2.5"
      data-citation-peek-content="true"
      data-source-id={record.id}
      data-source-version={target.version}
      data-source-page={target.page ?? undefined}
      data-source-slide={target.slideLabel ?? undefined}
    >
      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-text-2">
        <span>
          {sourceViewerCopy({
            requestedVersion: target.version,
            currentVersion: record.version,
            versionMismatch,
            page: target.page,
          })}
        </span>
        {target.slideLabel ? (
          <span className="font-medium text-text">{`幻灯片 ${target.slideLabel}`}</span>
        ) : null}
      </div>
      {unlocatedAnchor ? (
        <p
          role="status"
          data-citation-peek-unlocated={unlocatedSlide ? "slide" : "timestamp"}
          className="text-xs leading-5 text-warn"
        >
          {unlocatedSlide
            ? `暂看暂无法仅凭幻灯片标签定位「幻灯片 ${target.slideLabel}」的正文，请点击「固定查看」在原件中核对。`
            : "暂看暂无法仅凭时间位置定位对应正文，请点击「固定查看」在原件中核对。"}
        </p>
      ) : loadState.kind === "loading" ? (
        <p role="status" className="text-xs text-text-3">正在读取原文预览…</p>
      ) : loadState.kind === "ready" ? (
        loadState.content.text.trim() ? (
          <>
            <pre
              data-citation-peek-excerpt="true"
              data-source-id={loadState.content.sourceId}
              data-source-version={loadState.content.version}
              data-source-page={loadState.content.page ?? undefined}
              className="max-h-52 overflow-y-auto overscroll-contain whitespace-pre-wrap break-words rounded-lg border border-line bg-surface px-3 py-2 font-sans text-xs leading-6 text-text"
            >
              {loadState.content.text}
            </pre>
            {loadState.content.truncated ? (
              <p className="text-[11px] text-warn">本页预览已截断，点击「固定查看」核对完整原件。</p>
            ) : null}
          </>
        ) : (
          <p className="text-xs text-warn">本页未提取到正文，请点击「固定查看」核对原件。</p>
        )
      ) : (
        <p className="text-xs text-text-3">
          {target.page != null
            ? "暂未读取到本页提取正文；点击「固定查看」展开完整原件阅读器。"
            : "暂未读取到提取正文；点击「固定查看」展开完整原件阅读器。"}
        </p>
      )}
      {questionProtected ? (
        <p className="text-[11px] text-text-3">当前练习参考资料，仅预览引用原文。</p>
      ) : null}
    </div>
  );
}

function CitationPeekPanel({
  request,
  resolved,
  fetchStatus,
  onPin,
  onClose,
  onRetry,
}: {
  request: CitationRequest;
  resolved: CitationReaderState | null;
  fetchStatus?: typeof fetch;
  onPin: () => void;
  onClose: () => void;
  onRetry: () => void;
}) {
  const kind = citationKind({
    page: request.target.page,
    slideLabel: request.target.slideLabel,
    startMs: request.target.startMs,
    endMs: request.target.endMs,
    mime: resolved?.kind === "ready" ? resolved.record.mime : undefined,
  });
  const anchorText = formatCitationAnchorShort(request.target);
  const title = resolved?.kind === "ready" ? resolved.record.name : request.label ?? "出处暂看";
  const versionMismatch = resolved?.kind === "ready" && resolved.record.version !== request.target.version;
  const mediaKind = resolved?.kind === "ready" ? mediaKindFromMime(resolved.record.mime) : null;

  return (
    <aside
      role="region"
      aria-label="出处暂看"
      data-citation-peek-panel="true"
      data-peek-trigger={request.peekTrigger ?? "button"}
      className="fixed inset-x-4 bottom-4 z-[65] mx-auto max-w-xl rounded-card border border-line-strong bg-popover p-4 text-text shadow-overlay motion-safe:animate-enter sm:inset-x-auto sm:right-6 sm:bottom-6 sm:w-[28rem]"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 space-y-1">
          <div className="flex items-center gap-1.5 text-sm font-semibold text-text">
            {kind === "media" ? (
              <Headphones size={15} className={`shrink-0 ${citationCapsuleIconClass("media")}`} aria-hidden="true" />
            ) : kind === "slide" ? (
              <Presentation size={15} className={`shrink-0 ${citationCapsuleIconClass("slide")}`} aria-hidden="true" />
            ) : (
              <FileText size={15} className={`shrink-0 ${citationCapsuleIconClass("document")}`} aria-hidden="true" />
            )}
            <span className="truncate">{title}</span>
          </div>
          <div className="flex flex-wrap items-center gap-1.5 text-xs tabular-nums text-text-2">
            {anchorText ? (
              <span className="inline-flex items-center rounded-pill bg-surface-2 px-2 py-0.5 font-medium text-text">
                {request.target.page != null ? `第 ${request.target.page} 页` : anchorText}
              </span>
            ) : null}
            <span>{`v${request.target.version}`}</span>
            {versionMismatch ? <span className="text-warn">当前材料已更新</span> : null}
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          {resolved?.kind !== "deleted" ? (
            <button
              type="button"
              data-citation-peek-pin="true"
              onPointerDown={event => event.preventDefault()}
              onClick={onPin}
              className={ui.secondary}
            >
              <Pin size={13} aria-hidden="true" />
              固定查看
            </button>
          ) : null}
          <button
            type="button"
            data-citation-peek-close="true"
            aria-label="关闭暂看"
            onPointerDown={event => event.preventDefault()}
            onClick={onClose}
            className={ui.icon}
          >
            <X size={15} aria-hidden="true" />
          </button>
        </div>
      </div>

      <div className="mt-3 space-y-2.5 text-xs leading-6 text-text-2">
        {!resolved ? (
          <p role="status">正在读取引用材料…</p>
        ) : resolved.kind === "deleted" ? (
          <CitationTombstoneNotice />
        ) : resolved.kind !== "ready" ? (
          <div className="space-y-2.5">
            <p role="alert" className="text-sm text-danger">{resolved.message}</p>
            <div className="flex flex-wrap items-center gap-2">
              <button type="button" className={ui.secondary} onClick={onRetry}>重新读取</button>
              <a href={request.href} className={ui.quiet}>在资料库中打开</a>
            </div>
          </div>
        ) : mediaKind ? (
          <PeekMediaAnchorPlayer
            key={peekMediaTargetKey(resolved.record.id, request)}
            record={resolved.record}
            target={request.target}
            autoPlayAnchor={Boolean(request.autoPlayAnchor)}
          />
        ) : (
          <PeekDocumentContentPreview
            key={peekDocumentTargetKey(resolved.record.id, request.target)}
            record={resolved.record}
            target={request.target}
            versionMismatch={versionMismatch}
            questionProtected={request.questionProtected}
            fetchStatus={fetchStatus}
          />
        )}
        {request.peekTrigger === "space" ? (
          <p className="text-[11px] text-text-3">松开 Space 或按 Esc 关闭暂看；点击「固定查看」保持打开。</p>
        ) : null}
      </div>
    </aside>
  );
}

/** Read citations in place so closing the reader never remounts the current learning unit. */
export function CitationReaderHost({
  api: supplied,
  fetchStatus,
}: {
  api?: OpeningApi;
  fetchStatus?: typeof fetch;
}) {
  const api = useMemo(() => supplied ?? createOpeningApi(), [supplied]);
  const pathname = usePathname();
  const [request, setRequest] = useState<CitationRequest | null>(null);
  const [resolved, setResolved] = useState<CitationReaderState | null>(null);
  const [revision, setRevision] = useState(0);
  const sequence = useRef(0);
  const playNonceRef = useRef(0);
  const requestRef = useRef<CitationRequest | null>(null);
  const resolvedRef = useRef<CitationReaderState | null>(null);
  requestRef.current = request;
  resolvedRef.current = resolved;

  const loadKey = request ? `${request.target.sourceId}:${request.target.version}:${revision}` : null;

  useEffect(() => {
    // The shell persists across routes; a citation belongs to its originating learning view.
    sequence.current++;
    setRequest(null);
    setResolved(null);
  }, [pathname]);

  useEffect(() => {
    function closePeek(restoreFocus: boolean) {
      const active = requestRef.current;
      if (!active || active.mode !== "peek") return;
      const focusInsidePeek = Boolean(document.activeElement?.closest("[data-citation-peek-panel]"));
      sequence.current++;
      setRequest(null);
      setResolved(null);
      if (restoreFocus || focusInsidePeek) restoreReaderReturnPoint(active.returnPoint);
    }

    function openTarget(
      next: Omit<CitationRequest, "courseId" | "questionProtected">,
      originElement: Element,
    ) {
      const current = requestRef.current;
      const sameSource = current
        && current.target.sourceId === next.target.sourceId
        && current.target.version === next.target.version;
      if (!sameSource) {
        setResolved(null);
      } else if (resolvedRef.current && resolvedRef.current.kind !== "ready") {
        setResolved(null);
        setRevision(value => value + 1);
      }
      setRequest({
        ...next,
        courseId: /^\/opening\/courses\/([^/]+)/.exec(window.location.pathname)?.[1],
        questionProtected: Boolean(originElement.closest('[data-study-question="true"]')),
      });
    }

    function onClick(event: MouseEvent) {
      if (!(event.target instanceof Element)) return;
      const peekButton = event.target.closest<HTMLElement>("[data-citation-peek-trigger]");
      if (peekButton) {
        const href = peekButton.getAttribute("data-citation-target") ?? "";
        const target = citationReaderTarget({
          href,
          origin: window.location.origin,
          button: event.button,
          defaultPrevented: event.defaultPrevented,
          modified: event.metaKey || event.ctrlKey || event.shiftKey || event.altKey,
          withinReader: Boolean(peekButton.closest("[data-material-reader], [data-citation-peek-panel]")),
          inLibrary: window.location.pathname === "/opening/library",
        });
        if (!target) return;
        event.preventDefault();
        const autoPlay = peekButton.hasAttribute("data-citation-autoplay");
        openTarget(
          {
            mode: "peek",
            peekTrigger: "button",
            autoPlayAnchor: autoPlay,
            playNonce: autoPlay ? ++playNonceRef.current : undefined,
            target,
            href: new URL(href, window.location.origin).href,
            label: peekButton.getAttribute("data-citation-label") ?? undefined,
            returnPoint: captureReaderReturnPoint(peekButton),
          },
          peekButton,
        );
        return;
      }

      const anchor = event.target.closest<HTMLAnchorElement>("a[href]");
      if (!anchor) return;
      const target = citationReaderTarget({
        href: anchor.href,
        origin: window.location.origin,
        button: event.button,
        defaultPrevented: event.defaultPrevented,
        modified: event.metaKey || event.ctrlKey || event.shiftKey || event.altKey,
        target: anchor.getAttribute("target"),
        download: anchor.hasAttribute("download"),
        withinReader: Boolean(anchor.closest("[data-material-reader], [data-citation-peek-panel]")),
        inLibrary: window.location.pathname === "/opening/library",
      });
      if (!target) return;
      event.preventDefault();
      openTarget(
        {
          mode: "pinned",
          target,
          href: anchor.href,
          label: anchor.getAttribute("aria-label") ?? anchor.textContent?.trim() ?? undefined,
          returnPoint: captureReaderReturnPoint(anchor),
        },
        anchor,
      );
    }

    function onKeyDown(event: KeyboardEvent) {
      const active = requestRef.current;
      if (
        event.key === "Escape"
        && active?.mode === "peek"
        && !event.defaultPrevented
        && !event.isComposing
        && event.keyCode !== 229
        && !document.querySelector('dialog[open],[role="dialog"][data-state="open"],[role="dialog"][aria-modal="true"]')
      ) {
        event.preventDefault();
        closePeek(active.peekTrigger === "button");
        return;
      }

      const isSpace = event.code === "Space" || event.key === " ";
      if (!isSpace) return;
      if (event.isComposing || event.keyCode === 229) return;
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      if (active?.mode === "pinned") return;
      if (active?.mode === "peek" && active.peekTrigger === "space") {
        event.preventDefault();
        return;
      }
      if (event.repeat) return;

      const focused = document.activeElement instanceof Element ? document.activeElement : null;
      if (isEditableElement(focused)) return;
      const anchor = focused instanceof HTMLAnchorElement
        ? focused
        : event.target instanceof Element
          ? event.target.closest<HTMLAnchorElement>("a[href]")
          : null;
      if (!anchor || isEditableElement(anchor)) return;
      const capsuleAttr = anchor.getAttribute("data-citation-capsule");
      if (capsuleAttr === null || capsuleAttr === "false") return;

      const target = citationReaderTarget({
        href: anchor.href,
        origin: window.location.origin,
        button: 0,
        defaultPrevented: event.defaultPrevented,
        modified: false,
        target: anchor.getAttribute("target"),
        download: anchor.hasAttribute("download"),
        withinReader: Boolean(anchor.closest("[data-material-reader], [data-citation-peek-panel]")),
        inLibrary: window.location.pathname === "/opening/library",
      });
      if (!target) return;

      event.preventDefault();
      openTarget(
        {
          mode: "peek",
          peekTrigger: "space",
          target,
          href: anchor.href,
          label: anchor.getAttribute("aria-label") ?? anchor.textContent?.trim() ?? undefined,
          returnPoint: captureReaderReturnPoint(anchor),
        },
        anchor,
      );
    }

    function onKeyUp(event: KeyboardEvent) {
      const active = requestRef.current;
      if (!active || active.mode !== "peek" || active.peekTrigger !== "space") return;
      if (event.code === "Space" || event.key === " ") {
        event.preventDefault();
        closePeek(false);
      }
    }

    function onFocusOut(event: FocusEvent) {
      const active = requestRef.current;
      if (!active || active.mode !== "peek" || active.peekTrigger !== "space") return;
      if (event.relatedTarget instanceof Element && event.relatedTarget.closest("[data-citation-peek-panel]")) {
        return;
      }
      closePeek(false);
    }

    function onWindowBlur() {
      const active = requestRef.current;
      if (active?.mode === "peek" && active.peekTrigger === "space") closePeek(false);
    }

    function onVisibilityChange() {
      if (document.hidden && requestRef.current?.mode === "peek" && requestRef.current.peekTrigger === "space") {
        closePeek(false);
      }
    }

    // TransitionLink handles clicks before document bubbling. Keep the workshop mounted
    // while the reader is open, without changing unrelated navigation or modified clicks.
    function onWorkshopClick(event: MouseEvent) {
      if (event.target instanceof Element && event.target.closest("a[data-workshop-citation]")) onClick(event);
    }
    document.addEventListener("click", onWorkshopClick, true);
    document.addEventListener("click", onClick);
    document.addEventListener("keydown", onKeyDown);
    document.addEventListener("keyup", onKeyUp);
    document.addEventListener("focusout", onFocusOut);
    window.addEventListener("blur", onWindowBlur);
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => {
      document.removeEventListener("click", onWorkshopClick, true);
      document.removeEventListener("click", onClick);
      document.removeEventListener("keydown", onKeyDown);
      document.removeEventListener("keyup", onKeyUp);
      document.removeEventListener("focusout", onFocusOut);
      window.removeEventListener("blur", onWindowBlur);
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, []);

  useEffect(() => {
    const active = requestRef.current;
    if (!loadKey || !active) return;
    const current = ++sequence.current;
    const controller = new AbortController();
    void resolveCitationReaderState(api, active.target, {
      fetchStatus,
      signal: controller.signal,
    }).then(next => {
      if (current === sequence.current) setResolved(next);
    });
    return () => {
      sequence.current++;
      controller.abort();
    };
  }, [api, fetchStatus, loadKey]);

  if (!request) return null;

  const close = () => {
    const active = requestRef.current;
    sequence.current++;
    setRequest(null);
    setResolved(null);
    if (active?.mode === "peek") restoreReaderReturnPoint(active.returnPoint);
  };

  if (request.mode === "peek") {
    return (
      <CitationPeekPanel
        request={request}
        resolved={resolved}
        fetchStatus={fetchStatus}
        onPin={() => {
          setRequest(current => (current ? { ...current, mode: "pinned", peekTrigger: undefined } : null));
        }}
        onClose={close}
        onRetry={() => {
          setResolved(null);
          setRevision(value => value + 1);
        }}
      />
    );
  }

  if (resolved?.kind === "ready") {
    const record = resolved.record;
    return (
      <SourceReader
        record={record}
        requestedVersion={request.target.version}
        page={request.target.page}
        chunkId={request.target.chunkId} paragraph={request.target.paragraph}
        startMs={request.target.startMs}
        endMs={request.target.endMs}
        keyframeChunkId={request.target.keyframeChunkId}
        slideLabel={request.target.slideLabel}
        autoPlayAnchor={request.autoPlayAnchor}
        returnPoint={request.returnPoint}
        courseId={request.courseId}
        originalConversationId={request.target.conversationId}
        questionProtected={request.questionProtected}
        onClose={close}
        onRetry={async () => {
          const current = sequence.current;
          await api.retryParse(record.id);
          const next = await resolveCitationReaderState(api, request.target, { fetchStatus });
          if (current === sequence.current) setResolved(next);
        }}
      />
    );
  }

  return (
    <SourceReaderFrame
      title={resolved?.kind === "deleted" ? "来源已删除" : "查看引用材料"}
      onClose={close}
      returnPoint={request.returnPoint}
    >
      {resolved?.kind === "deleted" ? (
        <CitationTombstoneNotice />
      ) : resolved ? (
        <div className="space-y-3">
          <p role="alert" className="text-sm text-danger">{resolved.message}</p>
          <button
            type="button"
            className={ui.secondary}
            onClick={() => {
              setResolved(null);
              setRevision(value => value + 1);
            }}
          >
            重新读取
          </button>
          <a href={request.href} className={ui.quiet}>在资料库中打开</a>
        </div>
      ) : (
        <p role="status" className="text-sm text-text-2">正在读取引用材料…</p>
      )}
    </SourceReaderFrame>
  );
}
