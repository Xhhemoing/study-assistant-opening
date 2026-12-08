"use client";

import {
  AlertTriangle,
  BookOpen,
  FileText,
  Files,
  LoaderCircle,
  RefreshCw,
  Sparkles,
  Upload,
  X,
} from "lucide-react";
import {
  useCallback,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type ClipboardEvent,
  type DragEvent,
  type KeyboardEvent,
} from "react";
import type { SourceRecord } from "@aistudy/contracts";
import { createOpeningApi, resolveUploadPutUrl, type OpeningApi } from "../client/api";
import { openAssistantDrawer } from "../assistant/assistant-entry";
import { ui as v3ui } from "../v3/ui/controls";
import { TransitionLink as Link } from "../v3/motion/view-transition";
import {
  extractClipboardFiles,
  useGlobalIntake,
} from "../inbox/global-intake-provider";
import { putPrivateBytes } from "../inbox/put-private";
import { sourceViewerHref } from "../inbox/source-viewer";
import { createUploadClient } from "../inbox/upload-client";
import { uploadErrorMessage } from "../inbox/upload-error";
import {
  openingUploadAccept,
  uploadBatchRejection,
  uploadFileRejection,
} from "../inbox/upload-preflight";
import { createUploadQueue, type UploadQueueItem } from "../inbox/upload-queue";
import {
  CourseSourcePurposeError,
  createCourseSourcePurposeClient,
  type CourseSourcePurposeClient,
} from "./course-source-purpose-client";
import {
  inferSourcePurposeSuggestion,
  purposeToDefaultRole,
  QUICK_PURPOSE_PILLS,
  type ConfirmedCourseSourcePurpose,
} from "./quick-purpose-classify";

type PendingLocalSource = {
  source: SourceRecord;
  error?: string;
};

type Props = {
  courseId: string;
  onAttached: () => void;
  api?: OpeningApi;
  purposeClient?: CourseSourcePurposeClient;
  disabled?: boolean;
};

function hasFiles(dataTransfer: DataTransfer | null | undefined): boolean {
  if (!dataTransfer) return false;
  if (dataTransfer.files && dataTransfer.files.length > 0) return true;
  if (dataTransfer.types) return Array.from(dataTransfer.types).includes("Files");
  return false;
}

export function CourseInlineIntakeBar({
  courseId,
  onAttached,
  api: providedApi,
  purposeClient: providedPurposeClient,
  disabled = false,
}: Props) {
  const globalIntake = useGlobalIntake();
  const inputRef = useRef<HTMLInputElement>(null);
  const promotedIdsRef = useRef(new Set<string>());

  const api = useMemo(() => providedApi ?? createOpeningApi(), [providedApi]);
  const purposeClient = useMemo(
    () => providedPurposeClient ?? createCourseSourcePurposeClient(),
    [providedPurposeClient],
  );

  const uploadClient = useMemo(
    () =>
      createUploadClient({
        begin: (input, identity, signal) => api.beginUpload(input, identity, signal),
        complete: (id, identity) => api.completeUpload(id, identity),
        put: (url, body, onProgress, mime, identity, signal) =>
          putPrivateBytes(url, body, mime, (loaded) => onProgress(loaded), undefined, identity, signal),
        resolvePutUrl: resolveUploadPutUrl,
        refreshTicket: (id, identity, signal) => api.refreshUploadTicket(id, identity, signal),
      }),
    [api],
  );

  const queue = useMemo(
    () =>
      createUploadQueue((file, onBytes, resume, operation) =>
        uploadClient.uploadFile(file, {
          uploadId: operation?.uploadId,
          signal: operation?.signal,
          expectedIdentity: operation?.expectedIdentity,
          onBytes,
          ...(resume
            ? {
                resumeSourceId: resume.sourceId,
                ticket: resume.ticket,
                completionPending: resume.completionPending,
              }
            : {}),
        }),
      ),
    [uploadClient],
  );

  const [queueItems, setQueueItems] = useState<UploadQueueItem[]>([]);
  const [localPending, setLocalPending] = useState<PendingLocalSource[]>([]);
  const [rowErrors, setRowErrors] = useState<Record<string, string>>({});
  const [attachingIds, setAttachingIds] = useState<Record<string, ConfirmedCourseSourcePurpose>>({});
  const [dragging, setDragging] = useState(false);
  const [rejection, setRejection] = useState<string>("");

  const syncQueue = useCallback((snapshot: UploadQueueItem[]) => {
    setQueueItems(snapshot);
    const newlySaved: SourceRecord[] = [];
    for (const item of snapshot) {
      if (item.state === "saved" && item.source && !promotedIdsRef.current.has(item.id)) {
        promotedIdsRef.current.add(item.id);
        newlySaved.push(item.source);
      }
    }
    if (!newlySaved.length) return;
    setLocalPending((current) => {
      const seen = new Set(current.map((entry) => entry.source.id));
      const additions = newlySaved
        .filter((source) => !seen.has(source.id))
        .map((source) => ({ source }));
      return additions.length ? [...current, ...additions] : current;
    });
  }, []);

  const uploadFiles = useCallback(
    async (files: File[]) => {
      if (disabled || !files.length) return;
      const batchError = uploadBatchRejection(files);
      if (batchError) {
        setRejection(batchError);
        return;
      }
      const accepted: File[] = [];
      const rejected: string[] = [];
      for (const file of files) {
        const reason = uploadFileRejection(file, openingUploadAccept);
        if (reason) rejected.push(reason);
        else accepted.push(file);
      }
      setRejection(rejected.length ? rejected.join(" ") : "");
      if (!accepted.length) return;

      try {
        queue.addFiles(accepted);
        syncQueue(queue.snapshot());
        await queue.start(syncQueue);
        syncQueue(queue.snapshot());
      } catch (reason) {
        setRejection(uploadErrorMessage(reason, "文件上传未完成，请重试。"));
      }
    },
    [disabled, queue, syncQueue],
  );

  const handleRetryQueueItem = async (id: string) => {
    setRejection("");
    try {
      await queue.retry(id, syncQueue);
      syncQueue(queue.snapshot());
    } catch (reason) {
      setRejection(uploadErrorMessage(reason, "重试上传失败，请稍后再试。"));
    }
  };

  const handleDismissQueueItem = (id: string) => {
    queue.dismiss(id, syncQueue);
  };

  // Merge locally uploaded pending files and globally dropped files for this courseId, deduplicated by source.id.
  const unifiedPending = useMemo(() => {
    const map = new Map<string, { source: SourceRecord; error?: string }>();
    for (const entry of globalIntake.pendingForCourse(courseId)) {
      map.set(entry.source.id, { source: entry.source, error: rowErrors[entry.source.id] ?? entry.error });
    }
    for (const entry of localPending) {
      if (!map.has(entry.source.id)) {
        map.set(entry.source.id, { source: entry.source, error: rowErrors[entry.source.id] ?? entry.error });
      }
    }
    return Array.from(map.values());
  }, [courseId, globalIntake, localPending, rowErrors]);

  const activeQueueItems = queueItems.filter((item) => item.state !== "saved");

  const handleChoosePurpose = async (source: SourceRecord, purpose: ConfirmedCourseSourcePurpose) => {
    if (attachingIds[source.id]) return;
    setAttachingIds((current) => ({ ...current, [source.id]: purpose }));
    setRowErrors((current) => {
      if (!(source.id in current)) return current;
      const next = { ...current };
      delete next[source.id];
      return next;
    });
    try {
      await purposeClient.add(courseId, source.id, purposeToDefaultRole(purpose), purpose);
      setLocalPending((current) => current.filter((entry) => entry.source.id !== source.id));
      globalIntake.removePendingItem(source.id);
      onAttached();
    } catch (reason) {
      const message =
        reason instanceof CourseSourcePurposeError
          ? reason.message
          : "归入课程未完成，请直接点击用途重试；无需重新上传。";
      setRowErrors((current) => ({ ...current, [source.id]: message }));
    } finally {
      setAttachingIds((current) => {
        const next = { ...current };
        delete next[source.id];
        return next;
      });
    }
  };

  const openPicker = () => {
    if (!disabled) inputRef.current?.click();
  };

  const onInputChange = (event: ChangeEvent<HTMLInputElement>) => {
    const selected = event.target.files ? Array.from(event.target.files) : [];
    event.target.value = "";
    if (selected.length) void uploadFiles(selected);
  };

  const onDropzoneKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      openPicker();
    }
  };

  const onDragEnter = (event: DragEvent<HTMLDivElement>) => {
    if (!hasFiles(event.dataTransfer)) return;
    event.preventDefault();
    event.stopPropagation();
    if (!disabled) setDragging(true);
  };

  const onDragOver = (event: DragEvent<HTMLDivElement>) => {
    if (!hasFiles(event.dataTransfer)) return;
    event.preventDefault();
    event.stopPropagation();
    if (!disabled) setDragging(true);
  };

  const onDragLeave = (event: DragEvent<HTMLDivElement>) => {
    if (!hasFiles(event.dataTransfer)) return;
    event.preventDefault();
    event.stopPropagation();
    setDragging(false);
  };

  const onDrop = (event: DragEvent<HTMLDivElement>) => {
    if (!hasFiles(event.dataTransfer)) return;
    event.preventDefault();
    event.stopPropagation();
    setDragging(false);
    const dropped = Array.from(event.dataTransfer.files ?? []);
    if (dropped.length) void uploadFiles(dropped);
  };

  const onPaste = (event: ClipboardEvent<HTMLDivElement>) => {
    const pasted = extractClipboardFiles(event.clipboardData);
    if (!pasted.length) return;
    event.preventDefault();
    event.stopPropagation();
    void uploadFiles(pasted);
  };

  return (
    <section
      aria-label="课程原地上传与快速定性"
      className="space-y-2.5"
      onDragEnter={onDragEnter}
      onDragOver={onDragOver}
      onDragLeave={onDragLeave}
      onDrop={onDrop}
      onPaste={onPaste}
    >
      <div
        role="button"
        tabIndex={disabled ? -1 : 0}
        aria-disabled={disabled}
        aria-label="拖入、粘贴或点击选择文件上传到本课"
        onClick={openPicker}
        onKeyDown={onDropzoneKeyDown}
        className={`flex flex-wrap items-center justify-between gap-2 rounded-tile border border-dashed px-3.5 py-2.5 text-xs transition-[border-color,background-color,box-shadow] duration-150 motion-reduce:transition-none ${
          disabled
            ? "cursor-not-allowed border-line bg-bg opacity-60"
            : dragging
              ? "cursor-copy border-accent bg-accent-soft/60 ring-2 ring-accent/20"
              : "cursor-pointer border-line-strong bg-surface hover:border-accent/50 hover:bg-surface-2/40"
        }`}
      >
        <span className="inline-flex items-center gap-2 font-medium text-text">
          {dragging ? (
            <Files size={15} aria-hidden="true" className="text-accent" />
          ) : (
            <Upload size={15} aria-hidden="true" className="text-text-2" />
          )}
          {dragging ? "松开即可原地上传到本课" : "拖入、粘贴或点击选择文件，原地上传并快速定性"}
        </span>
        <span className="text-text-3">不跳离课程页 · 仅保存原件，点用途胶囊后挂课</span>
      </div>

      <input
        ref={inputRef}
        type="file"
        multiple
        accept={openingUploadAccept}
        disabled={disabled}
        onChange={onInputChange}
        className="sr-only"
      />

      {rejection ? (
        <p className="text-xs text-danger" role="alert">
          {rejection}
        </p>
      ) : null}

      {/* Active / failed local upload queue rows */}
      {activeQueueItems.length > 0 ? (
        <ul aria-label="本课上传进度" className="space-y-1.5">
          {activeQueueItems.map((item) => (
            <li
              key={item.id}
              className="flex flex-wrap items-center justify-between gap-2 rounded-ctl border border-line bg-surface px-3 py-2 text-xs"
            >
              <span className="inline-flex min-w-0 flex-1 items-center gap-2">
                {item.state === "uploading" || item.state === "idle" ? (
                  <LoaderCircle size={14} aria-hidden="true" className="shrink-0 animate-spin text-accent motion-reduce:animate-none" />
                ) : (
                  <FileText size={14} aria-hidden="true" className="shrink-0 text-danger" />
                )}
                <span className="truncate font-medium text-text">{item.file.name}</span>
              </span>
              <span className="tabular-nums text-text-2" role="status">
                {item.state === "uploading"
                  ? `上传中 ${item.progress}%`
                  : item.state === "idle"
                    ? "等待上传"
                    : item.message ?? "上传未完成"}
              </span>
              <div className="flex items-center gap-1">
                {item.state === "failed" ? (
                  <button
                    type="button"
                    className={v3ui.chip}
                    onClick={() => void handleRetryQueueItem(item.id)}
                  >
                    <RefreshCw size={12} aria-hidden="true" />
                    重试
                  </button>
                ) : null}
                <button
                  type="button"
                  className={v3ui.iconSm}
                  aria-label={`移除 ${item.file.name}`}
                  onClick={() => handleDismissQueueItem(item.id)}
                >
                  <X size={13} aria-hidden="true" />
                </button>
              </div>
            </li>
          ))}
        </ul>
      ) : null}

      {/* Unified pending-purpose rows (local + globally dropped on this course) */}
      {unifiedPending.length > 0 ? (
        <ul aria-label="待定性课程资料" className="space-y-2">
          {unifiedPending.map(({ source, error }) => {
            const suggestion = inferSourcePurposeSuggestion(source.name);
            const busyPurpose = attachingIds[source.id];
            const isBusy = Boolean(busyPurpose);
            return (
              <li
                key={source.id}
                className="space-y-2 rounded-tile border border-accent/30 bg-surface px-3.5 py-2.5 shadow-card"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex min-w-0 flex-1 items-center gap-2">
                    <FileText size={15} aria-hidden="true" className="shrink-0 text-accent" />
                    <span title={source.name} className="min-w-0 truncate text-xs font-medium text-text">
                      {source.name}
                    </span>
                    <span className="shrink-0 rounded-pill bg-surface-2 px-2 py-0.5 text-[11px] text-text-3">
                      待选用途
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <Link
                      href={sourceViewerHref(source.id, source.version)}
                      className={v3ui.quiet}
                    >
                      <BookOpen size={13} aria-hidden="true" />
                      阅读
                    </Link>
                    <button
                      type="button"
                      className={v3ui.quiet}
                      onClick={() =>
                        openAssistantDrawer(
                          `/opening/assistant?source=${encodeURIComponent(source.id)}&version=${source.version}&courseId=${encodeURIComponent(courseId)}`,
                        )
                      }
                    >
                      <Sparkles size={13} aria-hidden="true" />
                      问 AI
                    </button>
                  </div>
                </div>

                <div
                  role="group"
                  aria-label={`选择 ${source.name} 的本课程用途`}
                  className="flex flex-wrap items-center gap-1.5"
                >
                  {QUICK_PURPOSE_PILLS.map((pill) => {
                    const isSuggested = pill.purpose === suggestion.suggested;
                    const isSubmittingThis = busyPurpose === pill.purpose;
                    return (
                      <button
                        key={pill.purpose}
                        type="button"
                        disabled={isBusy}
                        data-suggested={isSuggested ? "true" : undefined}
                        title={pill.hint}
                        onClick={() => void handleChoosePurpose(source, pill.purpose)}
                        className={
                          isSuggested
                            ? pill.purpose === "mock_exam"
                              ? "inline-flex min-h-8 items-center gap-1 rounded-pill border border-warn bg-warn-soft px-3 text-xs font-medium text-warn transition-colors hover:bg-warn/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:opacity-50"
                              : "inline-flex min-h-8 items-center gap-1 rounded-pill border border-accent bg-accent-soft px-3 text-xs font-medium text-accent transition-colors hover:bg-accent/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:opacity-50"
                            : "inline-flex min-h-8 items-center gap-1 rounded-pill border border-line bg-surface-2/40 px-3 text-xs font-medium text-text-2 transition-colors hover:border-accent/45 hover:text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:opacity-50"
                        }
                      >
                        {isSubmittingThis ? (
                          <LoaderCircle size={12} aria-hidden="true" className="animate-spin motion-reduce:animate-none" />
                        ) : null}
                        {pill.label}
                      </button>
                    );
                  })}
                </div>

                {suggestion.isExamLike ? (
                  <p className="inline-flex items-center gap-1.5 text-xs text-warn">
                    <AlertTriangle size={13} aria-hidden="true" className="shrink-0" />
                    真题建议隔离，不进入教学图
                  </p>
                ) : null}
                {error ? (
                  <p className="text-xs text-danger" role="alert">
                    {error}
                  </p>
                ) : null}
              </li>
            );
          })}
        </ul>
      ) : null}
    </section>
  );
}
