"use client";

import { useMemo, useState } from "react";
import { Check, Copy, ExternalLink, Share2 } from "lucide-react";
import { listShareablePitfalls, type ShareablePitfallEntry } from "@aistudy/domain";
import { OpeningApiError, requestOpeningJson } from "../client/api";
import { selectClass, ui } from "../design/ui";
import { copyTextToClipboard } from "../../../lib/clipboard";
import { userFacingMessage } from "../../../lib/user-facing-error";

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

function readSharePath(value: unknown): string | null {
  if (!value || typeof value !== "object" || !("sharePath" in value)) return null;
  const sharePath = (value as { sharePath?: unknown }).sharePath;
  return typeof sharePath === "string" && sharePath.startsWith("/s/") ? sharePath : null;
}

function readShareApiError(error: OpeningApiError): string {
  if (error.code === "CONFIGURATION") {
    return "分享签名服务尚未完成配置，暂无法生成海报链接。";
  }
  if (error.status === 503) {
    return "分享服务暂不可用，请稍后重试。";
  }
  if (error.status === 401) {
    return "请先登录后再生成易错点分享海报。";
  }
  if (error.status === 404) {
    return "未找到对应的易错点条目，请重新选择后再试。";
  }
  return userFacingMessage(error, "生成易错点分享海报失败，请稍后重试。");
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
  const [sharePath, setSharePath] = useState<string | null>(null);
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
      const body = await requestOpeningJson("/api/opening/share", {
        method: "POST",
        body: JSON.stringify({ pitfallId }),
      });
      const mintedPath = readSharePath(body);
      if (!mintedPath) {
        setSharePath(null);
        setError("服务器返回的分享链接格式异常，请稍后重试。");
        return;
      }
      setSharePath(mintedPath);
    } catch (reason) {
      setSharePath(null);
      setError(
        reason instanceof OpeningApiError
          ? readShareApiError(reason)
          : "网络请求失败，暂无法生成易错点分享海报。",
      );
    } finally {
      setSubmitting(false);
    }
  }

  async function handleCopy() {
    if (!sharePath) return;
    setCopyError("");
    const fullUrl = new URL(sharePath, window.location.origin).toString();
    const ok = await copyTextToClipboard(fullUrl);
    if (ok) {
      setCopied(true);
    } else {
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
            setSharePath(null);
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

      {sharePath ? (
        <div
          role="status"
          className="space-y-2 rounded-xl border border-line bg-bg px-3 py-2.5 text-xs"
        >
          <p className="font-medium text-text">已生成匿名易错点海报链接（不含个人信息与成绩）：</p>
          <div className="flex flex-wrap items-center gap-2">
            <code className="min-w-0 flex-1 truncate rounded-lg border border-line bg-surface px-2.5 py-1 font-mono text-text-2">
              {sharePath}
            </code>
            <a
              href={sharePath}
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
          {copyError ? (
            <div className="space-y-1.5">
              <p className="text-danger">{copyError}</p>
              <input
                type="text"
                readOnly
                aria-label="完整分享链接"
                value={typeof window !== "undefined" ? new URL(sharePath, window.location.origin).toString() : sharePath}
                onFocus={(event) => event.currentTarget.select()}
                className="w-full rounded-lg border border-line bg-surface px-2.5 py-1.5 font-mono text-xs text-text select-all"
              />
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
