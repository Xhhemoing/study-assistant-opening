"use client";

import { useState } from "react";
import { Check, Cloud, Copy, Download, RefreshCw, Upload, X } from "lucide-react";
import {
  generateMath1SyncCode,
  normalizeMath1SyncCode,
  type Math1SprintPersistedState,
} from "../math1-exam-store";

export type CloudSyncStatus = "local_only" | "syncing" | "synced" | "error";

export type Math1CloudSyncModalProps = {
  open: boolean;
  syncCode: string | null;
  syncMode: "account" | "sync_code" | "none";
  status: CloudSyncStatus;
  lastSyncedAt: number | null;
  errorMessage: string | null;
  currentState: Math1SprintPersistedState;
  onClose: () => void;
  onApplySyncCode: (code: string) => Promise<void>;
  onClearSyncCode: () => void;
  onForceSyncNow: () => Promise<void>;
  onImportJson: (state: Math1SprintPersistedState) => void;
};

export function Math1CloudSyncModal({
  open,
  syncCode,
  syncMode,
  status,
  lastSyncedAt,
  errorMessage,
  currentState,
  onClose,
  onApplySyncCode,
  onClearSyncCode,
  onForceSyncNow,
  onImportJson,
}: Math1CloudSyncModalProps) {
  const [draftCode, setDraftCode] = useState(syncCode ?? "");
  const [copiedKey, setCopiedKey] = useState<"code" | "link" | null>(null);
  const [importError, setImportError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  if (!open) return null;

  const normalizedDraft = normalizeMath1SyncCode(draftCode);
  const activeCode = syncCode;

  async function handleGenerateAndBind() {
    const fresh = generateMath1SyncCode();
    setDraftCode(fresh);
    setBusy(true);
    try {
      await onApplySyncCode(fresh);
    } finally {
      setBusy(false);
    }
  }

  async function handleBindEntered() {
    if (!normalizedDraft) return;
    setBusy(true);
    try {
      await onApplySyncCode(normalizedDraft);
    } finally {
      setBusy(false);
    }
  }

  async function handleCopy(kind: "code" | "link") {
    if (!activeCode || typeof window === "undefined") return;
    const text =
      kind === "code"
        ? activeCode
        : `${window.location.origin}/try?mode=math1&sync=${encodeURIComponent(activeCode)}`;
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(kind);
      setTimeout(() => setCopiedKey(null), 2000);
    } catch {
      // Clipboard may be blocked on insecure origins
    }
  }

  function handleExportJson() {
    const blob = new Blob([JSON.stringify(currentState, null, 2)], {
      type: "application/json",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `math1-sprint-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
  }

  async function handleFileImport(event: React.ChangeEvent<HTMLInputElement>) {
    setImportError(null);
    const file = event.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = JSON.parse(text) as Partial<Math1SprintPersistedState>;
      if (parsed.version !== 1 || typeof parsed.ledger !== "object") {
        setImportError("备份文件格式不匹配（需 v1 Math I 冲刺导出 JSON）。");
        return;
      }
      onImportJson(parsed as Math1SprintPersistedState);
      onClose();
    } catch {
      setImportError("读取备份 JSON 失败，请确认文件完整。");
    } finally {
      event.target.value = "";
    }
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Math I 云端进度同步"
      className="fixed inset-0 z-50 flex items-center justify-center bg-bg/75 p-4 backdrop-blur-sm"
    >
      <div className="w-full max-w-lg rounded-card border border-line bg-studio-panel p-5 shadow-studio-card">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-2">
            <span className="inline-flex h-8 w-8 items-center justify-center rounded-md bg-studio-pine-soft text-studio-pine">
              <Cloud className="h-4 w-4" />
            </span>
            <div>
              <h2 className="font-serif text-base font-semibold text-text">
                云端进度同步 · 跨设备随时作答
              </h2>
              <p className="text-xs text-text-3">
                {syncMode === "account"
                  ? "已绑定登录账号，每次作答自动同步至云端"
                  : syncMode === "sync_code"
                    ? "已启用个人同步码，手机/iPad/电脑打开直达链接即可续答"
                    : "当前仅存本机浏览器；生成同步码或登录账号即可云端漫游"}
              </p>
            </div>
          </div>
          <button
            type="button"
            aria-label="关闭云端同步面板"
            onClick={onClose}
            className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-line text-text-2 hover:text-text"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="mt-4 space-y-4 text-xs">
          <div className="rounded-md border border-line-hair bg-studio-well p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-text-2">
                同步状态：
                <strong className="ml-1 text-text">
                  {status === "synced"
                    ? "云端已同步"
                    : status === "syncing"
                      ? "同步中…"
                      : status === "error"
                        ? "同步受阻（本机已保全）"
                        : "仅本机缓存"}
                </strong>
                {lastSyncedAt && (
                  <span className="ml-2 font-mono text-[11px] text-text-3">
                    {new Date(lastSyncedAt).toLocaleTimeString()}
                  </span>
                )}
              </span>
              {syncMode !== "none" && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void onForceSyncNow()}
                  className="inline-flex items-center gap-1 rounded-pill border border-line bg-studio-panel px-2.5 py-1 text-[11px] font-medium text-text hover:opacity-85 disabled:opacity-50"
                >
                  <RefreshCw className="h-3 w-3" />
                  立即同步
                </button>
              )}
            </div>
            {errorMessage && <p className="mt-1.5 text-vermilion">{errorMessage}</p>}
          </div>

          <div className="space-y-2">
            <label htmlFor="math1-sync-code-input" className="block font-medium text-text">
              个人云端同步码（6–48 位字母/数字/短横线）
            </label>
            <div className="flex gap-2">
              <input
                id="math1-sync-code-input"
                type="text"
                value={draftCode}
                onChange={(e) => setDraftCode(e.target.value)}
                placeholder="例如 m1-7k4p2-9x8qa，或输入已有同步码"
                className="min-w-0 flex-1 rounded-md border border-line bg-studio-paper px-3 py-2 font-mono text-xs text-text focus:border-studio-pine focus:outline-none"
              />
              <button
                type="button"
                disabled={!normalizedDraft || busy}
                onClick={() => void handleBindEntered()}
                className="rounded-md bg-studio-pine px-3 py-2 font-medium text-studio-on-pine hover:opacity-90 disabled:opacity-45"
              >
                绑定并合并
              </button>
            </div>
            <div className="flex flex-wrap items-center gap-2 pt-1">
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleGenerateAndBind()}
                className="rounded-pill border border-studio-pine-border bg-studio-pine-soft px-3 py-1.5 font-medium text-studio-pine hover:opacity-85 disabled:opacity-50"
              >
                一键生成新同步码
              </button>
              {activeCode && (
                <>
                  <button
                    type="button"
                    onClick={() => void handleCopy("link")}
                    className="inline-flex items-center gap-1 rounded-pill border border-line bg-studio-paper px-3 py-1.5 font-medium text-text hover:opacity-85"
                  >
                    {copiedKey === "link" ? <Check className="h-3.5 w-3.5 text-verified" /> : <Copy className="h-3.5 w-3.5" />}
                    {copiedKey === "link" ? "已复制跨设备直达链接" : "复制跨设备直达链接"}
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleCopy("code")}
                    className="inline-flex items-center gap-1 rounded-pill border border-line bg-studio-paper px-2.5 py-1.5 text-text-2 hover:text-text"
                  >
                    {copiedKey === "code" ? "已复制同步码" : "复制同步码"}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setDraftCode("");
                      onClearSyncCode();
                    }}
                    className="text-text-3 underline hover:text-text"
                  >
                    解绑同步码
                  </button>
                </>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line-hair pt-3">
            <span className="text-text-3">离线双保险（JSON 备份）</span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleExportJson}
                className="inline-flex items-center gap-1 rounded-md border border-line bg-studio-paper px-2.5 py-1.5 text-text-2 hover:text-text"
              >
                <Download className="h-3.5 w-3.5" />
                导出备份
              </button>
              <label className="inline-flex cursor-pointer items-center gap-1 rounded-md border border-line bg-studio-paper px-2.5 py-1.5 text-text-2 hover:text-text">
                <Upload className="h-3.5 w-3.5" />
                导入合并
                <input
                  type="file"
                  accept="application/json,.json"
                  onChange={(e) => void handleFileImport(e)}
                  className="hidden"
                />
              </label>
            </div>
          </div>
          {importError && <p className="text-vermilion">{importError}</p>}
        </div>
      </div>
    </div>
  );
}
