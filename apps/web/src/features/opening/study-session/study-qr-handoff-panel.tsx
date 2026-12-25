"use client";

import { useEffect, useRef, useState } from "react";
import { buildQrSvgDataUri } from "@aistudy/ui";
import { createSessionFetch } from "../../auth/session-expiry";
import { ui } from "../design/ui";
import type { QrUploadStatus } from "../practice/workbench-contract";

type IssuedTicket = {
  token: string;
  readToken: string;
  expiresAt: string;
  mobilePath: string;
};

const RASTER_EXT: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
};

function dataUrlToImageFile(dataUrl: string, baseName: string): File | null {
  const comma = dataUrl.indexOf(",");
  if (comma < 0) return null;
  const header = dataUrl.slice(0, comma);
  const mimeMatch = /^data:(image\/(?:jpeg|png|webp));base64$/i.exec(header);
  if (!mimeMatch) return null;
  const mime = mimeMatch[1]!.toLowerCase();
  const ext = RASTER_EXT[mime];
  if (!ext) return null;
  try {
    const binary = atob(dataUrl.slice(comma + 1));
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }
    return new File([bytes], `${baseName}.${ext}`, { type: mime });
  } catch {
    return null;
  }
}

export function StudyQrHandoffPanel({
  locked,
  onReceiveFile,
  onClose,
}: {
  locked: boolean;
  onReceiveFile: (file: File) => void;
  onClose: () => void;
}) {
  const [ticket, setTicket] = useState<IssuedTicket | null>(null);
  const [statusText, setStatusText] = useState("正在生成手机直传链接…");
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [nonce, setNonce] = useState(0);
  const onReceiveRef = useRef(onReceiveFile);
  const onCloseRef = useRef(onClose);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const mountedRef = useRef(true);
  onReceiveRef.current = onReceiveFile;
  onCloseRef.current = onClose;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    };
  }, []);

  useEffect(() => {
    if (locked) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | null = null;
    const authedFetch = createSessionFetch();

    async function start() {
      setError(null);
      setTicket(null);
      setStatusText("正在生成手机直传链接…");
      try {
        const res = await authedFetch("/api/opening/study/qr-handoff", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({}),
          signal: controller.signal,
        });
        const body = (await res.json().catch(() => null)) as (IssuedTicket & { error?: string }) | null;
        if (!res.ok || !body?.token || !body?.readToken) {
          if (!controller.signal.aborted) setError(body?.error ?? "暂时无法发起手机拍草稿，请稍后重试。");
          return;
        }
        if (controller.signal.aborted) return;
        setTicket(body);
        setStatusText("等待手机拍下草稿（手机端不回显解析，拍完自动回传到这里）…");

        let consecutiveFailures = 0;
        const poll = async () => {
          if (controller.signal.aborted) return;
          try {
            const pollRes = await authedFetch(
              `/api/opening/study/qr-handoff?token=${encodeURIComponent(body.token)}`,
              {
                method: "GET",
                cache: "no-store",
                headers: { "x-qr-read-token": body.readToken },
                signal: controller.signal,
              },
            );
            if (pollRes.status === 401 || pollRes.status === 403) {
              if (!controller.signal.aborted) setError("登录状态已变化，请重新登录后再发起手机直传。");
              return;
            }
            if (!pollRes.ok) {
              consecutiveFailures += 1;
              if (consecutiveFailures >= 5) {
                if (!controller.signal.aborted) setError("暂时无法读取手机回传，请点击刷新连接重试。");
                return;
              }
            } else {
              consecutiveFailures = 0;
              const state = (await pollRes.json().catch(() => null)) as QrUploadStatus | null;
              if (controller.signal.aborted) return;
              if (state?.status === "ready") {
                if (!state.imageDataUrl) {
                  setError("本次直传凭证未匹配，请点击刷新连接重新扫码。");
                  return;
                }
                const file = dataUrlToImageFile(state.imageDataUrl, `paper-draft-${Date.now()}`);
                if (file) {
                  onReceiveRef.current(file);
                  onCloseRef.current();
                  return;
                }
                setError("收到的草稿图片格式不受支持，请刷新连接后重新拍摄。");
                return;
              }
              if (state?.status === "expired" || state?.status === "stale") {
                setError("本次直传连接已过期或重启失效，请点击刷新重发。");
                return;
              }
            }
          } catch {
            consecutiveFailures += 1;
            if (consecutiveFailures >= 5) {
              if (!controller.signal.aborted) setError("网络连接中断，请点击刷新连接重试。");
              return;
            }
          }
          if (!controller.signal.aborted) {
            timer = setTimeout(() => void poll(), 2000);
          }
        };
        timer = setTimeout(() => void poll(), 1800);
      } catch {
        if (!controller.signal.aborted) setError("暂时无法发起手机拍草稿，请改用本地选图。");
      }
    }

    void start();
    return () => {
      controller.abort();
      if (timer) clearTimeout(timer);
    };
  }, [locked, nonce]);

  const mobileUrl =
    ticket && typeof window !== "undefined" ? `${window.location.origin}${ticket.mobilePath}` : ticket?.mobilePath ?? "";

  async function copyLink() {
    if (!mobileUrl) return;
    try {
      await navigator.clipboard.writeText(mobileUrl);
      if (!mountedRef.current) return;
      setCopied(true);
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
      copyTimerRef.current = setTimeout(() => {
        if (mountedRef.current) setCopied(false);
      }, 1800);
    } catch {
      setCopied(false);
    }
  }

  return (
    <div
      data-testid="study-qr-handoff-panel"
      className="space-y-2 rounded-tile border border-line bg-surface-2 p-3 text-xs text-text-2"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="font-medium text-text">手机黑屏暗箱直传</span>
        <div className="flex items-center gap-2">
          <button type="button" className={ui.quiet} onClick={() => setNonce(v => v + 1)}>
            刷新连接
          </button>
          <button type="button" className={ui.quiet} onClick={onClose}>
            收起
          </button>
        </div>
      </div>

      {error ? (
        <p role="alert" className="text-danger">{error}</p>
      ) : (
        <>
          <p role="status">{statusText}</p>
          {mobileUrl ? (
            <div className="flex flex-wrap items-center gap-3">
              <img
                src={buildQrSvgDataUri(mobileUrl)}
                width={108}
                height={108}
                alt="手机拍草稿直传二维码"
                className="shrink-0 rounded border border-line bg-surface p-1"
              />
              <div className="min-w-0 flex-1 space-y-2">
                <code className="block max-w-full truncate rounded border border-line bg-surface px-2 py-1 font-mono text-[11px] text-text">
                  {mobileUrl}
                </code>
                <button type="button" className={ui.secondary} onClick={() => void copyLink()}>
                  {copied ? "已复制" : "复制给手机"}
                </button>
              </div>
            </div>
          ) : null}
          <p className="text-[11px] text-text-3">
            连接 2 分钟内有效，拍完后暂存约 5 分钟；仅当前账号桌面端可领取，服务重启会清空暂存。
          </p>
        </>
      )}
    </div>
  );
}
