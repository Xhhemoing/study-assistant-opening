"use client";

import { useMemo, useState } from "react";
import { Check, Copy, ExternalLink, Share2 } from "lucide-react";
import { listShareablePitfalls, type ShareablePitfallEntry } from "@aistudy/domain";
import { selectClass, ui } from "../design/ui";
import { userFacingMessage } from "../../../lib/user-facing-error";

type MintedShare = {
  pitfallId: string;
  token: string;
  sharePath: string;
  expiresAt: string;
};

function pickInitialPitfallId(
  catalog: readonly ShareablePitfallEntry[],
  defaultPitfallId?: string,
  topicHint?: string,
): string {
  if (defaultPitfallId && catalog.some((item) => item.pitfallId === defaultPitfallId)) {
    return defaultPitfallId;
  }
  const hint = topicHint?.trim().toLowerCase();
  if (hint) {
    const matched = catalog.find(
      (item) =>
        item.subjectLabel.toLowerCase().includes(hint) ||
        item.pitfallTitle.toLowerCase().includes(hint) ||
        hint.includes(item.subjectLabel.toLowerCase()),
    );
    if (matched) return matched.pitfallId;
  }
  return catalog[0]?.pitfallId ?? "";
}

function parseMintedShare(value: unknown): MintedShare | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  if (
    typeof record.pitfallId !== "string" ||
    typeof record.token !== "string" ||
    typeof record.sharePath !== "string" ||
    !record.sharePath.startsWith("/s/") ||
    typeof record.expiresAt !== "string"
  ) {
    return null;
  }
  return {
    pitfallId: record.pitfallId,
    token: record.token,
    sharePath: record.sharePath,
    expiresAt: record.expiresAt,
  };
}

function readApiError(status: number, body: unknown): string {
  const record =
    body && typeof body === "object" && !Array.isArray(body)
      ? (body as Record<string, unknown>)
      : null;
  const code = typeof record?.code === "string" ? record.code : "";
  const message = typeof record?.message === "string" ? record.message : "";

  if (status === 503 || code === "CONFIGURATION") {
    return "分享签名服务未配置（AUTH_SECRET 缺失或不符合要求），暂无法生成海报链接。";
  }
  if (status === 401) {
    return "请先登录后再生成易错点分享海报。";
  }
  if (status === 404) {
    return "未找到对应的易错点条目，请重新选择后再试。";
  }
  if (message) {
    return userFacingMessage(new Error(message), "生成易错点分享海报失败，请稍后重试。");
  }
  return "生成易错点分享海报失败，请稍后重试。";
}

export function SharePitfallButton({
  defaultPitfallId,
  topicHint,
}: {
  defaultPitfallId?: string;
  topicHint?: string;
}) {
  const catalog = useMemo(() => listShareablePitfalls(), []);
  const [pitfallId, setPitfallId] = useState(() =>
    pickInitialPitfallId(catalog, defaultPitfallId, topicHint),
  );
  const [submitting, setSubmitting] = useState(false);
  const [result, setResult] = useState<MintedShare | null>(null);
  const [error, setError] = useState("");
  const [copied, setCopied] = useState(false);
  const [copyError, setCopyError] = useState("");

  async function handleMint() {
    if (!pitfallId || submitting) return;
    setSubmitting(true);
    setError("");
    setCopyError("");
    setCopied(false);

    try {
      const response = await fetch("/api/opening/share", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ pitfallId }),
      });
      let body: unknown = null;
      try {
        body = await response.json();
      } catch {
        body = null;
      }

      if (!response.ok) {
        setResult(null);
        setError(readApiError(response.status, body));
        return;
      }

      const minted = parseMintedShare(body);
      if (!minted) {
        setResult(null);
        setError("服务器返回的分享链接格式异常，请稍后重试。");
        return;
      }

      setResult(minted);
    } catch {
      setResult(null);
      setError("网络请求失败，暂无法生成易错点分享海报。");
    } finally {
      setSubmitting(false);
    }
  }

  async function handleCopy() {
    if (!result) return;
    setCopyError("");
    const fullUrl =
      typeof window !== "undefined"
        ? new URL(result.sharePath, window.location.origin).toString()
        : result.sharePath;
    try {
      await navigator.clipboard.writeText(fullUrl);
      setCopied(true);
    } catch {
      setCopied(false);
      setCopyError("无法自动复制，请直接打开或手动复制链接。");
    }
  }

  return (
    <div
      aria-label="易错点分享海报"
      className="space-y-2.5 rounded-card border border-line bg-surface px-4 py-3.5 shadow-card"
    >
      <div className="flex flex-wrap items-center gap-2">
        <select
          aria-label="选择易错点"
          value={pitfallId}
          disabled={submitting}
          onChange={(event) => {
            setPitfallId(event.target.value);
            setResult(null);
            setError("");
            setCopied(false);
            setCopyError("");
          }}
          className={`${selectClass} min-w-52 flex-1 text-xs`}
        >
          {catalog.map((entry) => (
            <option key={entry.pitfallId} value={entry.pitfallId}>
              {entry.subjectLabel} · {entry.pitfallTitle}
            </option>
          ))}
        </select>

        <button
          type="button"
          className={ui.secondary}
          disabled={submitting || !pitfallId}
          onClick={() => void handleMint()}
        >
          <Share2 size={14} aria-hidden="true" />
          {submitting ? "正在生成…" : "生成易错点分享海报"}
        </button>
      </div>

      {error ? (
        <p role="alert" className="text-xs leading-5 text-danger">
          {error}
        </p>
      ) : null}

      {result ? (
        <div
          role="status"
          className="space-y-2 rounded-xl border border-line bg-bg px-3 py-2.5 text-xs"
        >
          <p className="font-medium text-text">已生成匿名易错点海报链接（不含个人信息与成绩）：</p>
          <div className="flex flex-wrap items-center gap-2">
            <code className="min-w-0 flex-1 truncate rounded-lg border border-line bg-surface px-2.5 py-1 font-mono text-text-2">
              {result.sharePath}
            </code>
            <a
              href={result.sharePath}
              target="_blank"
              rel="noreferrer"
              className={ui.secondary}
            >
              <ExternalLink size={13} aria-hidden="true" />
              打开海报
            </a>
            <button type="button" className={ui.secondary} onClick={() => void handleCopy()}>
              {copied ? (
                <Check size={13} aria-hidden="true" />
              ) : (
                <Copy size={13} aria-hidden="true" />
              )}
              {copied ? "已复制" : "复制链接"}
            </button>
          </div>
          {copyError ? <p className="text-danger">{copyError}</p> : null}
        </div>
      ) : null}
    </div>
  );
}
