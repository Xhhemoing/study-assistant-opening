"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import type { SourceRecord } from "@aistudy/contracts";
import { sourceStatusLabel } from "../inbox/upload-state";
import type { OpeningApi } from "../client/api";
import { resolveUploadPutUrl } from "../client/api";
import { putPrivateBytes } from "../inbox/put-private";
import { createUploadClient } from "../inbox/upload-client";
import { UploadUserError, uploadErrorMessage } from "../inbox/upload-error";
import { createUploadQueue, type UploadQueueItem } from "../inbox/upload-queue";
import { UploadDropzone } from "../inbox/upload-dropzone";
import { AudioRecordButton } from "./audio-record-button";
import { ui } from "../design/ui";
import { createMaterialOrganizationClient } from "../library/material-organization-client";

type CourseRole = "core" | "optional" | "reference";

type Props = {
  api: OpeningApi;
  /** Called after upload/retry; receives newly saved source ids for auto-select (Package B). */
  onUploaded: (savedSourceIds?: string[], sources?: SourceRecord[]) => void | Promise<void>;
  sources?: readonly SourceRecord[];
  disabled?: boolean;
  /** When set, successful uploads are attached to this course once (Package D). */
  courseId?: string | null;
  courseRole?: CourseRole;
  /** Keep an enclosing session while uploads or publication still need attention. */
  onRetainStateChange?: (retain: boolean) => void;
};

function savedSourceIds(rows: UploadQueueItem[]): string[] {
  return rows.filter((item) => item.state === "saved" && item.source).map((item) => item.source!.id);
}

export function uploadStripItemStatus(item: UploadQueueItem, sources: readonly SourceRecord[]): string {
  if (item.state === "idle") return "等待上传";
  if (item.state === "uploading") return `上传中 ${item.progress}%`;
  if (item.state === "failed") return item.message ?? "上传失败";
  const current = sources.find(source => source.id === item.source?.id);
  return current ? sourceStatusLabel(current) : "原件已保存，处理状态待核实";
}

export function UploadStrip({ api, onUploaded, sources = [], disabled, courseId = null, courseRole = "reference", onRetainStateChange }: Props) {
  const [items, setItems] = useState<UploadQueueItem[]>([]);
  const [notice, setNotice] = useState("");
  const [working, setWorking] = useState(false);
  const [recording, setRecording] = useState(false);
  const [pendingRecordedCount, setPendingRecordedCount] = useState(0);
  const mounted = useRef(true);
  const locked = useRef(false);
  const disabledRef = useRef(Boolean(disabled));
  disabledRef.current = Boolean(disabled);
  const onUploadedRef = useRef(onUploaded);
  onUploadedRef.current = onUploaded;
  const courseIdRef = useRef(courseId);
  courseIdRef.current = courseId;
  const courseRoleRef = useRef(courseRole);
  courseRoleRef.current = courseRole;
  const pendingPublication = useRef(new Map<string, UploadQueueItem>());
  const pendingRecordedFiles = useRef<File[]>([]);
  const client = useMemo(() => createUploadClient({
    begin: (input, identity, signal) => api.beginUpload(input, identity, signal),
    complete: (id, identity) => api.completeUpload(id, identity),
    put: (url, body, onProgress, mime, identity, signal) => putPrivateBytes(url, body, mime, (loaded) => onProgress(loaded), undefined, identity, signal),
    resolvePutUrl: resolveUploadPutUrl,
    refreshTicket: (id, identity, signal) => api.refreshUploadTicket(id, identity, signal),
  }), [api]);
  const queue = useMemo(() => createUploadQueue((file, onBytes, resume, operation) => client.uploadFile(file, {
    uploadId: operation?.uploadId,
    signal: operation?.signal,
    expectedIdentity: operation?.expectedIdentity,
    onBytes,
    ...(resume ? { resumeSourceId: resume.sourceId, ticket: resume.ticket, completionPending: resume.completionPending } : {}),
  })), [client]);
  const busy = disabled || working || pendingRecordedCount > 0 || items.some((item) => item.state === "idle" || item.state === "uploading");
  useEffect(() => {
    onRetainStateChange?.(
      working || recording || pendingRecordedCount > 0 || items.some(item => item.state !== "saved") || pendingPublication.current.size > 0,
    );
  }, [working, recording, pendingRecordedCount, items, onRetainStateChange]);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      pendingRecordedFiles.current = [];
      onRetainStateChange?.(false);
    };
  }, [onRetainStateChange]);

  const safeSetItems = (next: UploadQueueItem[]) => {
    if (mounted.current) setItems(next);
  };

  async function attachSaved(rows: UploadQueueItem[]) {
    const activeCourseId = courseIdRef.current;
    if (!activeCourseId) return;
    const ids = savedSourceIds(rows);
    if (!ids.length) return;
    const result = await createMaterialOrganizationClient().addToCourse(activeCourseId, ids, courseRoleRef.current);
    if (result.failed.length) throw new UploadUserError("原件已保存，但归入课程未完成，请重试；无需重新上传。");
  }

  async function publishSaved() {
    const rows = [...pendingPublication.current.values()];
    if (!rows.length) return;
    await attachSaved(rows);
    await onUploadedRef.current(savedSourceIds(rows), rows.flatMap(item => item.source ? [item.source] : []));
    rows.forEach(item => pendingPublication.current.delete(item.id));
  }

  async function performUploadFiles(files: File[]) {
    const added = queue.addFiles(files);
    const addedIds = new Set(added.map(item => item.id));
    safeSetItems(queue.snapshot());
    await queue.start(safeSetItems);
    const saved = queue.snapshot().filter(item => addedIds.has(item.id) && item.state === "saved");
    saved.forEach(item => pendingPublication.current.set(item.id, item));
    if (!saved.length) await onUploadedRef.current([], []);
  }

  async function run(operation: () => Promise<void>) {
    if (locked.current || disabledRef.current || !mounted.current) return;
    locked.current = true;
    setWorking(true);
    setNotice("");
    let hadError = false;
    try {
      try {
        await operation();
        await publishSaved();
      } catch (reason) {
        hadError = true;
        if (mounted.current) {
          setNotice(uploadErrorMessage(reason, "文件添加未完成，已上传的材料仍保留，请重试。"));
        }
      }
      while (mounted.current && !disabledRef.current && pendingRecordedFiles.current.length > 0) {
        const nextFiles = pendingRecordedFiles.current.splice(0);
        if (mounted.current) setPendingRecordedCount(0);
        if (!hadError && mounted.current) setNotice("");
        try {
          await performUploadFiles(nextFiles);
          await publishSaved();
        } catch (reason) {
          hadError = true;
          if (mounted.current) {
            setNotice(uploadErrorMessage(reason, "文件添加未完成，已上传的材料仍保留，请重试。"));
          }
        }
      }
    } finally {
      locked.current = false;
      if (mounted.current) setWorking(false);
    }
  }

  async function uploadFiles(files: File[]) {
    await run(async () => {
      await performUploadFiles(files);
    });
  }

  function enqueueRecordedFile(file: File) {
    if (!mounted.current) return;
    pendingRecordedFiles.current.push(file);
    setPendingRecordedCount(pendingRecordedFiles.current.length);
    if (!locked.current && !disabledRef.current) {
      void run(async () => undefined);
    }
  }

  useEffect(() => {
    if (!disabled && !locked.current && pendingRecordedFiles.current.length > 0) {
      void run(async () => undefined);
    }
  }, [disabled, pendingRecordedCount]);

  async function retry(id: string) {
    await run(async () => {
      await queue.retry(id, safeSetItems);
      const item = queue.snapshot().find(row => row.id === id);
      if (item?.state === "saved") pendingPublication.current.set(item.id, item);
      else await onUploadedRef.current([], []);
    });
  }

  function dismiss(id: string) {
    pendingPublication.current.delete(id);
    queue.dismiss(id, safeSetItems);
  }

  return (
    <div className="space-y-2 border-b border-line px-3 py-3">
      {notice ? <p role="alert" className="text-xs text-danger">{notice}{pendingPublication.current.size ? <button type="button" disabled={busy} className={ui.secondary} onClick={() => void run(async () => undefined)}>重试保存材料信息</button> : null}</p> : null}
      <UploadDropzone disabled={busy} onFiles={(files) => void uploadFiles(files)} />
      <AudioRecordButton
        disabled={busy}
        onRecorded={enqueueRecordedFile}
        onRecordingStateChange={setRecording}
      />
      {items.length ? (
        <ul className="space-y-1.5" aria-label="助手上传队列">
          {items.map((item) => (
            <li key={item.id} className="flex flex-wrap items-center gap-2 text-xs">
              <span className="min-w-0 flex-1 break-words text-text-2">{item.file.name}</span>
              <span className="text-text-3" role="status">
                {uploadStripItemStatus(item, sources)}
              </span>
              {item.state === "failed" ? <>
                <button className={ui.secondary} disabled={busy} onClick={() => void retry(item.id)} type="button">重试</button>
                <button className={ui.quiet} onClick={() => dismiss(item.id)} type="button">清除</button>
              </> : item.state === "idle" || item.state === "uploading" ? (
                <button className={ui.quiet} onClick={() => dismiss(item.id)} type="button">取消</button>
              ) : item.state === "saved" ? <button className={ui.quiet} onClick={() => dismiss(item.id)} type="button">清除任务</button> : null}
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
