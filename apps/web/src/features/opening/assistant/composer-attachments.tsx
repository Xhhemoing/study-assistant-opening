"use client";

import { FileText, RotateCcw, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import type { UploadQueueItem } from "../inbox/upload-queue";
import type { UploadStripController } from "./upload-strip";

const statusText = (item: UploadQueueItem) =>
  item.state === "idle" ? "等待上传"
    : item.state === "uploading" ? `上传中 ${item.progress}%`
    : item.state === "failed" ? (item.message ?? "上传失败")
    : "已添加";
const isImageMime = (mime: string) => mime.startsWith("image/");
const previewKey = (name: string, type: string) => `${name}\u0000${type}`;

export function extractClipboardFiles(data: DataTransfer | null | undefined): File[] {
  if (!data) return [];
  if (data.files?.length) return Array.from(data.files);
  return Array.from(data.items ?? []).flatMap(item => {
    const file = item.kind === "file" ? item.getAsFile() : null;
    return file ? [file] : [];
  });
}

/** Keeps thumbnail object URLs alive across upload states (the queue clears bytes on `saved`). */
export function useComposerAttachmentPreviews(upload?: UploadStripController) {
  const pendingUrls = useRef(new Map<string, string[]>());
  const itemUrls = useRef(new Map<string, string>());
  const [, bump] = useState(0);

  const uploadFiles = useCallback((files: File[]) => {
    if (!upload || !files.length) return;
    if (typeof URL !== "undefined" && typeof URL.createObjectURL === "function") {
      let added = false;
      for (const file of files) {
        if (!isImageMime(file.type)) continue;
        const key = previewKey(file.name, file.type);
        const list = pendingUrls.current.get(key) ?? [];
        list.push(URL.createObjectURL(file));
        pendingUrls.current.set(key, list);
        added = true;
      }
      if (added) bump(v => v + 1);
    }
    void upload.uploadFiles(files);
  }, [upload]);

  const items = upload?.items ?? [];
  const activeIds = new Set<string>();
  for (const item of items) {
    activeIds.add(item.id);
    if (!isImageMime(item.file.type) || itemUrls.current.has(item.id)) continue;
    const key = previewKey(item.file.name, item.file.type);
    const queued = pendingUrls.current.get(key);
    const matched = queued?.shift();
    if (queued && !queued.length) pendingUrls.current.delete(key);
    if (matched) itemUrls.current.set(item.id, matched);
    else if (typeof URL !== "undefined" && typeof URL.createObjectURL === "function") {
      if (item.file instanceof Blob) itemUrls.current.set(item.id, URL.createObjectURL(item.file));
      else if (item.file.bytes.byteLength > 0) {
        const copy = new Uint8Array(item.file.bytes.byteLength);
        copy.set(item.file.bytes);
        itemUrls.current.set(item.id, URL.createObjectURL(new Blob([copy], { type: item.file.type })));
      }
    }
  }

  useEffect(() => {
    if (typeof URL === "undefined" || typeof URL.revokeObjectURL !== "function") return;
    for (const [id, url] of itemUrls.current) {
      if (!activeIds.has(id)) { URL.revokeObjectURL(url); itemUrls.current.delete(id); }
    }
  });
  useEffect(() => () => {
    if (typeof URL === "undefined" || typeof URL.revokeObjectURL !== "function") return;
    for (const url of itemUrls.current.values()) URL.revokeObjectURL(url);
    itemUrls.current.clear();
    for (const list of pendingUrls.current.values()) list.forEach(url => URL.revokeObjectURL(url));
    pendingUrls.current.clear();
  }, []);

  return { uploadFiles, getPreviewUrl: (id: string) => itemUrls.current.get(id) ?? null };
}

export function ComposerAttachments({ upload, items, onRemoveContext, getPreviewUrl, disabled = false }: {
  items: UploadQueueItem[]; onRemoveContext?: (id: string) => void;
  upload: UploadStripController; getPreviewUrl: (id: string) => string | null; disabled?: boolean;
}) {
  if (!items.length && !upload.notice) return null;
  return (
    <div className="space-y-1.5 px-3 pb-1.5" data-composer-attachments="true">
      {items.length ? (
        <ul aria-label="已添加附件" className="flex flex-wrap gap-2">
          {items.map(item => {
            const thumbUrl = isImageMime(item.file.type) ? getPreviewUrl(item.id) : null;
            const failed = item.state === "failed";
            const busy = item.state === "idle" || item.state === "uploading";
            return (
              <li key={item.id} data-attachment-state={item.state} className={`inline-flex max-w-full items-center gap-2 rounded-xl border px-1.5 py-1 text-xs ${failed ? "border-danger/40 bg-danger/10 text-danger" : "border-line bg-surface-2 text-text-2"}`}>
                {thumbUrl ? <img src={thumbUrl} alt={item.file.name} className="size-9 shrink-0 rounded-lg border border-line/70 object-cover" />
                  : <span className="grid size-9 shrink-0 place-items-center rounded-lg border border-line/70 bg-surface text-text-3"><FileText size={14} aria-hidden="true" /></span>}
                <span className="min-w-0 max-w-[140px]">
                  <span className="block truncate font-medium text-text">{item.file.name}</span>
                  <span className={`block truncate text-cap ${failed ? "text-danger" : "text-text-3"}`} role="status">{statusText(item)}</span>
                </span>
                {failed ? (
                  <button type="button" disabled={disabled || upload.uploadBusy} aria-label={`重试上传 ${item.file.name}`} onClick={() => void upload.retry(item.id)}
                    className="inline-flex min-h-7 shrink-0 items-center gap-1 rounded-pill border border-danger/30 bg-surface px-2 text-cap font-medium text-danger hover:bg-danger/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring disabled:opacity-50">
                    <RotateCcw size={11} aria-hidden="true" />重试
                  </button>
                ) : null}
                <button type="button" disabled={disabled || (item.state === "saved" && (!onRemoveContext || upload.busy))} aria-label={`${busy ? "取消上传" : "移除附件"} ${item.file.name}`} onClick={() => {
                    if (item.state === "saved" && item.source) onRemoveContext?.(item.source.id);
                    upload.dismiss(item.id);
                  }}
                  className="grid size-7 shrink-0 place-items-center rounded-full text-text-3 hover:bg-surface hover:text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring disabled:opacity-50">
                  <X size={12} aria-hidden="true" />
                </button>
              </li>
            );
          })}
        </ul>
      ) : null}
      {upload.notice ? <p role="alert" className="text-xs leading-5 text-danger">{upload.notice}</p> : null}
    </div>
  );
}
