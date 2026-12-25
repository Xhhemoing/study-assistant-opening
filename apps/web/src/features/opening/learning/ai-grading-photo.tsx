"use client";

import { Camera, QrCode, Upload } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { LEARNING_OBSERVATION_SOURCE_LIMIT, type LearningAttempt, type SourceRecord } from "@aistudy/contracts";
import { getVerifiedSessionIdentity } from "../../auth/session-identity";
import { createOpeningApi, OpeningApiError, resolveUploadPutUrl } from "../client/api";
import { putPrivateBytes } from "../inbox/put-private";
import { createUploadClient, type LocalUploadFile, type UploadByteProgress, type UploadRejected } from "../inbox/upload-client";
import { uploadErrorMessage } from "../inbox/upload-error";
import { uploadFileRejection } from "../inbox/upload-preflight";
import { StudyQrHandoffPanel } from "../study-session/study-qr-handoff-panel";
import { TransitionLink as Link } from "../v3/motion/view-transition";

const GRADING_PHOTO_ACCEPT = ".png,.jpg,.jpeg,.webp";

export type DirectPhotoUploadClient = {
  uploadFile: (file: LocalUploadFile, progress?: UploadByteProgress) => Promise<SourceRecord | UploadRejected>;
};

export function isWorkSourceRejection(error: unknown): boolean {
  return error instanceof OpeningApiError && error.reason === "work_source_rejected";
}

export function workSourceCapacityReached(attempt: LearningAttempt): boolean {
  return new Set([...attempt.sourceIds, ...Object.keys(attempt.sourceVersions)]).size >= LEARNING_OBSERVATION_SOURCE_LIMIT;
}

export type GradingPhotoSelection = { workSourceId: string; workSourceVersion: number; physicalPage: number };
export const emptyGradingPhoto: GradingPhotoSelection = { workSourceId: "", workSourceVersion: 0, physicalPage: 1 };

/** Uploaded images can be read directly; document pages still need parsing. */
export function gradingPhotoSources(sources: SourceRecord[]) {
  return sources.filter(source => source.uploadState === "uploaded" && (["image/jpeg", "image/png", "image/webp"].includes(source.mime) || source.mime === "application/pdf" && source.parseState === "ready"));
}

export function mergeGradingPhotoSources(
  externalSources: readonly SourceRecord[],
  localUploaded: readonly SourceRecord[],
): SourceRecord[] {
  if (localUploaded.length === 0) return [...externalSources];
  const byId = new Map<string, SourceRecord>();
  for (const item of externalSources) byId.set(item.id, item);
  for (const item of localUploaded) {
    const existing = byId.get(item.id);
    if (!existing || item.version >= existing.version) {
      byId.set(item.id, item);
    }
  }
  return [...byId.values()];
}

export function AiGradingPhotoFields({
  sources,
  value,
  onChange,
  disabled = false,
  onRefresh,
  uploadClient,
}: {
  sources: SourceRecord[];
  value: GradingPhotoSelection;
  onChange: (value: GradingPhotoSelection) => void;
  disabled?: boolean;
  onRefresh?: () => void;
  uploadClient?: DirectPhotoUploadClient;
}) {
  const [expanded, setExpanded] = useState(() => Boolean(value.workSourceId));
  const [localUploaded, setLocalUploaded] = useState<SourceRecord[]>([]);
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState("");
  const [qrOpen, setQrOpen] = useState(false);
  const cameraRef = useRef<HTMLInputElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const mountedRef = useRef(true);
  const onChangeRef = useRef(onChange);
  const onRefreshRef = useRef(onRefresh);
  const defaultClientRef = useRef<DirectPhotoUploadClient | null>(null);
  onChangeRef.current = onChange;
  onRefreshRef.current = onRefresh;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const mergedSources = useMemo(
    () => mergeGradingPhotoSources(sources, localUploaded),
    [localUploaded, sources],
  );
  const options = useMemo(() => gradingPhotoSources(mergedSources), [mergedSources]);
  const selected = options.find(source => source.id === value.workSourceId && source.version === value.workSourceVersion);
  const busy = disabled || uploading;

  function resolveClient(): DirectPhotoUploadClient {
    if (uploadClient) return uploadClient;
    if (!defaultClientRef.current) {
      const api = createOpeningApi();
      defaultClientRef.current = createUploadClient({
        begin: (input, identity, signal) => api.beginUpload(input, identity, signal),
        complete: (id, identity) => api.completeUpload(id, identity),
        put: (url, body, progress, mime, identity, signal) =>
          putPrivateBytes(url, body, mime, loaded => progress(loaded), undefined, identity, signal),
        resolvePutUrl: resolveUploadPutUrl,
        refreshTicket: (id, identity, signal) => api.refreshUploadTicket(id, identity, signal),
      });
    }
    return defaultClientRef.current;
  }

  async function handleDirectPhoto(file: File) {
    if (busy) return;
    setExpanded(true);
    const rejection = uploadFileRejection(file, GRADING_PHOTO_ACCEPT);
    if (rejection) {
      setUploadError(rejection);
      return;
    }
    setUploading(true);
    setUploadError("");
    try {
      const buffer = typeof file.arrayBuffer === "function" ? await file.arrayBuffer() : await new Response(file).arrayBuffer();
      const bytes = new Uint8Array(buffer);
      const result = await resolveClient().uploadFile(
        { name: file.name, type: file.type, bytes },
        { expectedIdentity: getVerifiedSessionIdentity() },
      );
      if (!mountedRef.current) return;
      if ("phase" in result) {
        setUploadError(result.message);
        return;
      }
      setLocalUploaded(current => [result, ...current.filter(item => item.id !== result.id)]);
      onChangeRef.current({ workSourceId: result.id, workSourceVersion: result.version, physicalPage: 1 });
      setQrOpen(false);
      onRefreshRef.current?.();
    } catch (reason) {
      if (mountedRef.current) {
        setUploadError(uploadErrorMessage(reason, "作答照片上传未完成，请重试或先提交文字答案。"));
      }
    } finally {
      if (mountedRef.current) setUploading(false);
    }
  }

  const actionButtonClass =
    "inline-flex min-h-9 items-center gap-1.5 rounded-ctl border border-line bg-surface px-2.5 py-1.5 text-xs font-medium text-text hover:border-line-strong hover:bg-surface-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring disabled:opacity-50";

  return (
    <details
      className="rounded-lg border border-line px-3 py-2"
      open={expanded || Boolean(value.workSourceId) || qrOpen || uploading || Boolean(uploadError)}
      onToggle={event => setExpanded(event.currentTarget.open)}
    >
      <summary className="min-h-9 cursor-pointer py-1 text-sm text-text-2">
        {value.workSourceId ? "已附作答照片" : "添加作答照片（可选）"}
      </summary>
      <div className="mt-2 space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          <input
            ref={cameraRef}
            type="file"
            accept="image/jpeg,image/png,image/webp"
            capture="environment"
            hidden
            onChange={event => {
              const picked = event.target.files?.[0];
              event.target.value = "";
              if (picked) void handleDirectPhoto(picked);
            }}
          />
          <input
            ref={fileRef}
            type="file"
            accept="image/jpeg,image/png,image/webp"
            hidden
            onChange={event => {
              const picked = event.target.files?.[0];
              event.target.value = "";
              if (picked) void handleDirectPhoto(picked);
            }}
          />
          <button type="button" className={actionButtonClass} disabled={busy} onClick={() => cameraRef.current?.click()}>
            <Camera size={14} aria-hidden="true" />
            拍照直传
          </button>
          <button type="button" className={actionButtonClass} disabled={busy} onClick={() => fileRef.current?.click()}>
            <Upload size={14} aria-hidden="true" />
            上传作答照片
          </button>
          <button
            type="button"
            className={actionButtonClass}
            aria-expanded={qrOpen}
            disabled={busy}
            onClick={() => {
              setUploadError("");
              setQrOpen(current => !current);
            }}
          >
            <QrCode size={14} aria-hidden="true" />
            {qrOpen ? "收起扫码直传" : "手机扫码拍草稿"}
          </button>
        </div>
        {uploading ? (
          <p role="status" className="text-xs text-text-2">
            正在上传作答照片并自动附到本题…
          </p>
        ) : null}
        {uploadError ? (
          <p role="alert" className="text-xs text-danger">
            {uploadError}
          </p>
        ) : null}
        {qrOpen ? (
          <StudyQrHandoffPanel
            locked={busy}
            onReceiveFile={file => {
              void handleDirectPhoto(file);
            }}
            onClose={() => setQrOpen(false)}
          />
        ) : null}
        <label className="block text-sm text-text">
          作答图片或文档
          <select
            className="mt-1 min-h-11 w-full rounded border border-line bg-surface px-3 py-2"
            value={selected ? `${selected.id}:${selected.version}` : value.workSourceId ? "unavailable" : ""}
            disabled={busy}
            onChange={event => {
              const source = options.find(item => `${item.id}:${item.version}` === event.target.value);
              onChange(source ? { workSourceId: source.id, workSourceVersion: source.version, physicalPage: 1 } : emptyGradingPhoto);
            }}
          >
            <option value="">仅批改文字答案</option>
            {value.workSourceId && !selected ? <option value="unavailable">原选文件暂不可用，请刷新或重新选择</option> : null}
            {options.map(source => (
              <option key={source.id} value={`${source.id}:${source.version}`}>
                {source.name}
              </option>
            ))}
          </select>
        </label>
        {selected?.mime === "application/pdf" ? (
          <label className="block text-sm text-text">
            作答所在页
            <input
              type="number"
              min={1}
              step={1}
              value={value.physicalPage}
              disabled={busy}
              onChange={event =>
                onChange({ ...value, physicalPage: Math.max(1, Math.trunc(Number(event.target.value)) || 1) })
              }
              className="ml-2 min-h-10 w-20 rounded border border-line bg-surface px-2"
            />
          </label>
        ) : null}
        <div className="flex flex-wrap items-center gap-4 text-xs text-accent">
          {onRefresh ? (
            <button
              type="button"
              className="min-h-10 py-2 underline underline-offset-4 disabled:opacity-50"
              disabled={busy}
              onClick={onRefresh}
            >
              刷新文件
            </button>
          ) : null}
          <Link href="/opening/library?tab=materials#upload" className="min-h-10 py-2 underline underline-offset-4">
            资料库管理
          </Link>
        </div>
      </div>
    </details>
  );
}
