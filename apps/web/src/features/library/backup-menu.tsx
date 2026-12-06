"use client";

import { FileDown, FolderInput, LoaderCircle, RefreshCw } from "lucide-react";
import { useState } from "react";
import type { BackupRestoreResponse, NativeBackupPackage } from "@aistudy/contracts";
import {
  backupCopy,
  buildBackupExportRequest,
  buildBackupRestoreRequest,
} from "./backup-menu-model";

type Pending = "export" | "restore" | null;
type BackupError = { message: string; retry: { kind: "export" } | { kind: "restore"; file: File } };

export function BackupMenu() {
  const [pending, setPending] = useState<Pending>(null);
  const [error, setError] = useState<BackupError | null>(null);
  const [policy, setPolicy] = useState<"reject" | "skip">("reject");
  const [result, setResult] = useState<BackupRestoreResponse | null>(null);
  const copy = backupCopy(result?.warnings.length ?? 0);

  async function runExport() {
    setPending("export");
    setError(null);
    try {
      const response = await fetch("/api/backups/export", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(buildBackupExportRequest()),
      });
      if (!response.ok) throw new Error();
      const body = await response.json() as { package: NativeBackupPackage };
      downloadFile(JSON.stringify(body.package, null, 2), "aistudy-backup.json", "application/json");
    } catch {
      setError({ message: "暂时无法导出原生内容备份，请稍后重试。", retry: { kind: "export" } });
    } finally {
      setPending(null);
    }
  }

  async function runRestore(file: File) {
    setPending("restore");
    setError(null);
    setResult(null);
    try {
      const packed = JSON.parse(await file.text()) as NativeBackupPackage;
      const response = await fetch("/api/backups/restore", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(buildBackupRestoreRequest(packed, policy)),
      });
      if (!response.ok) throw new Error();
      setResult(await response.json() as BackupRestoreResponse);
    } catch {
      setError({ message: "暂时无法恢复备份。冲突记录不会被覆盖，请检查文件后重试。", retry: { kind: "restore", file } });
    } finally {
      setPending(null);
    }
  }

  return (
    <section className="space-y-4 border-t border-zinc-200 pt-8" aria-labelledby="backup-heading">
      <div className="space-y-1">
        <h2 className="text-base font-semibold text-zinc-800" id="backup-heading">{copy.headline}</h2>
        <p className="text-sm leading-6 text-zinc-500">{copy.disclaimer}</p>
        <p className="text-sm leading-6 text-zinc-500">{copy.restoreHint}</p>
      </div>
      <p id="measurement-backup-limit" role="note" className="rounded-md border border-amber-200 bg-amber-50 p-3 text-sm leading-6 text-amber-900">
        学习测试记录不在本页原生内容备份或 Opening 备份中，恢复这些备份也无法恢复测试进度、作答与延迟复测状态。学习测试页的 JSON 仅供分析；恢复这些记录需要站点管理员的完整数据库备份。
      </p>
      <div className="flex flex-wrap gap-3">
        <button
          className="inline-flex min-h-10 items-center gap-2 rounded-md bg-zinc-900 px-3 text-sm font-semibold text-white hover:bg-zinc-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-700 disabled:cursor-not-allowed disabled:opacity-60"
          aria-describedby="measurement-backup-limit"
          disabled={pending !== null}
          onClick={() => void runExport()}
          type="button"
        >
          {pending === "export" ? <LoaderCircle aria-hidden="true" className="animate-spin" size={16} /> : <FileDown aria-hidden="true" size={16} />}
          导出原生内容备份
        </button>
      </div>
      <fieldset className="space-y-2">
        <legend className="text-sm font-medium text-zinc-800">冲突策略</legend>
        <label className="flex items-center gap-2 text-sm text-zinc-800">
          <input checked={policy === "reject"} className="accent-emerald-700" name="backup-conflict" onChange={() => setPolicy("reject")} type="radio" />
          拒绝（发现已存在 ID 时整体失败）
        </label>
        <label className="flex items-center gap-2 text-sm text-zinc-800">
          <input checked={policy === "skip"} className="accent-emerald-700" name="backup-conflict" onChange={() => setPolicy("skip")} type="radio" />
          跳过（保留现有记录，不覆盖）
        </label>
      </fieldset>
      <label className="inline-flex min-h-10 cursor-pointer items-center gap-2 rounded-md border border-zinc-200 px-3 text-sm text-zinc-800 hover:bg-zinc-50 focus-within:ring-2 focus-within:ring-emerald-700">
        {pending === "restore" ? <LoaderCircle aria-hidden="true" className="animate-spin" size={16} /> : <FolderInput aria-hidden="true" size={16} />}
        恢复备份
        <input
          accept="application/json,.json"
          aria-describedby="measurement-backup-limit"
          className="sr-only"
          disabled={pending !== null}
          onChange={(event) => {
            const file = event.target.files?.[0];
            event.target.value = "";
            if (file) void runRestore(file);
          }}
          type="file"
        />
      </label>
      {error ? (
        <div className="flex flex-wrap items-center gap-3" role="alert">
          <p className="text-sm text-red-700">{error.message}</p>
          <button className="inline-flex min-h-9 items-center gap-2 rounded-md border border-zinc-200 px-3 text-xs text-zinc-800 hover:bg-zinc-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-700" disabled={pending !== null} onClick={() => void (error.retry.kind === "restore" ? runRestore(error.retry.file) : runExport())} type="button">
            <RefreshCw aria-hidden="true" size={14} />{error.retry.kind === "restore" ? "重试恢复" : "重试导出"}
          </button>
        </div>
      ) : null}
      {result ? <p className="text-sm leading-6 text-zinc-500" role="status">{copy.resultSummary}</p> : null}
    </section>
  );
}

function downloadFile(content: string, filename: string, type: string) {
  if (typeof document === "undefined") return;
  const url = URL.createObjectURL(new Blob([content], { type }));
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
