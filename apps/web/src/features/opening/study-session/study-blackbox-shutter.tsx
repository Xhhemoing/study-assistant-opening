"use client";

import { useState } from "react";

type ShutterStatus = "ready" | "uploading" | "sent" | "expired" | "error";

const MAX_DATA_URL_LEN = 960_000;
const MAX_DIMENSION = 1600;
const COMPACT_MAX_DIMENSION = 1200;

function createUploadRequestId(): string {
  return typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
    ? crypto.randomUUID()
    : `req-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

function encodeScaledJpeg(
  img: HTMLImageElement,
  maxDimension: number,
  quality: number,
): { dataUrl: string; width: number; height: number } | null {
  const naturalW = img.naturalWidth || 1200;
  const naturalH = img.naturalHeight || 1600;
  const scale = Math.min(1, maxDimension / Math.max(naturalW, naturalH));
  const width = Math.max(16, Math.round(naturalW * scale));
  const height = Math.max(16, Math.round(naturalH * scale));
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  ctx.drawImage(img, 0, 0, width, height);
  const dataUrl = canvas.toDataURL("image/jpeg", quality);
  canvas.width = 0;
  canvas.height = 0;
  return { dataUrl, width, height };
}

export async function readFileAsBoundedImage(file: File): Promise<{ dataUrl: string; width: number; height: number }> {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      const timer = window.setTimeout(() => reject(new Error("图片解码超时")), 2500);
      el.onload = () => {
        window.clearTimeout(timer);
        resolve(el);
      };
      el.onerror = () => {
        window.clearTimeout(timer);
        reject(new Error("图片解码失败"));
      };
      el.src = url;
    });
    const firstPass = encodeScaledJpeg(img, MAX_DIMENSION, 0.82);
    if (!firstPass) throw new Error("无法处理照片");
    if (firstPass.dataUrl.length <= MAX_DATA_URL_LEN) return firstPass;
    const secondPass = encodeScaledJpeg(img, MAX_DIMENSION, 0.62);
    if (secondPass && secondPass.dataUrl.length <= MAX_DATA_URL_LEN) return secondPass;
    const compactPass = encodeScaledJpeg(img, COMPACT_MAX_DIMENSION, 0.55);
    return compactPass ?? secondPass ?? firstPass;
  } finally {
    URL.revokeObjectURL(url);
  }
}

/**
 * Write-only distraction-free mobile blackbox camera shutter.
 * Never shows solutions, scores, or hints on the phone so the learner stays focused on paper work.
 */
export function StudyBlackboxShutter({ token }: { token: string }) {
  const [status, setStatus] = useState<ShutterStatus>("ready");
  const [message, setMessage] = useState<string>("");
  const [lastAttempt, setLastAttempt] = useState<{
    token: string; uploadRequestId: string; imageDataUrl: string; imageWidth: number; imageHeight: number;
  } | null>(null);

  async function handleCapture(file?: File) {
    setStatus("uploading");
    setMessage("正在发送草稿…");
    let attempt = lastAttempt;
    if (file) {
      setLastAttempt(null);
      try {
        const { dataUrl, width, height } = await readFileAsBoundedImage(file);
        if (!dataUrl.startsWith("data:image/jpeg;base64,") || dataUrl.length > MAX_DATA_URL_LEN) {
          setStatus("error");
          setMessage("照片太大，请靠近纸面重拍。");
          return;
        }
        if (attempt?.token !== token || attempt.imageDataUrl !== dataUrl) {
          attempt = { token, uploadRequestId: createUploadRequestId(), imageDataUrl: dataUrl, imageWidth: width, imageHeight: height };
        }
        setLastAttempt(attempt);
      } catch {
        setStatus("error");
        setMessage("读不出这张照片，请重新拍照或选择 JPG、PNG、WebP 图片。");
        return;
      }
    }
    if (!attempt || attempt.token !== token) { setStatus("ready"); setMessage(""); return; }
    // A lost response may follow a successful upload. Retrying must send the same
    // request ID and bytes, without requiring another trip through the camera.
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 25_000);
    try {
      const response = await fetch("/api/opening/practice/workbench/qr", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        signal: controller.signal,
        body: JSON.stringify(attempt),
      });
      const body = (await response.json().catch(() => null)) as { status?: string; error?: string } | null;
      if (response.ok && body?.status === "ready") {
        setLastAttempt(null);
        setStatus("sent");
        setMessage("手机端不显示对错与解析。回到电脑就能看到这张照片。");
        if (typeof navigator !== "undefined" && typeof navigator.vibrate === "function") {
          navigator.vibrate(40);
        }
        return;
      }
      if (body?.status === "expired" || body?.status === "stale") {
        setLastAttempt(null);
        setStatus("expired");
        setMessage("本次直传连接已失效或已被使用，请在桌面学习台重新发起扫码。");
        return;
      }
      setStatus("error");
      setMessage(body?.error ?? "上传未成功，请检查网络后重试。");
    } catch {
      setStatus("error");
      setMessage("还没有收到桌面端的确认，检查网络后可以重传这张照片。");
    } finally {
      window.clearTimeout(timeout);
    }
  }

  return (
    <main className="flex min-h-screen flex-col items-center justify-center bg-ink px-6 py-10 text-on-ink">
      <div className="w-full max-w-sm space-y-6 text-center" data-testid="study-blackbox-shutter">
        <p className="text-meta tracking-wide opacity-75">学页 · 纸面草稿</p>
        <h1 className="font-serif text-2xl font-semibold">拍下纸面草稿，直传桌面学习台</h1>
        <p className="text-sm leading-relaxed opacity-80">
          手机只传照片。回到电脑核对步骤，再交卷。
        </p>

        {status === "sent" ? (
          <div role="status" className="rounded-card border border-line bg-surface/10 p-5 text-sm leading-relaxed">
            <p className="font-semibold">已送达桌面端</p>
            <p className="mt-2 opacity-85">{message}</p>
          </div>
        ) : status === "expired" ? (
          <div role="alert" data-testid="shutter-expired-card" className="rounded-card border border-line bg-surface/10 p-5 text-sm leading-relaxed">
            <p className="font-semibold">连接已失效</p>
            <p className="mt-2 opacity-85">{message}</p>
          </div>
        ) : (
          <label className="flex min-h-14 w-full cursor-pointer items-center justify-center rounded-ctl border border-line bg-surface px-5 py-4 text-base font-semibold text-ink transition-opacity hover:opacity-90">
            {status === "uploading" ? "正在直传草稿…" : status === "error" ? "重新选择并直传草稿" : "打开相机拍下草稿"}
            <input
              type="file"
              accept="image/*"
              capture="environment"
              disabled={status === "uploading"}
              className="sr-only"
              onChange={(event) => {
                const file = event.target.files?.[0];
                event.target.value = "";
                if (file) void handleCapture(file);
              }}
            />
          </label>
        )}

        {status === "error" && lastAttempt?.token === token && (
          <button type="button" className="min-h-12 w-full rounded-ctl border border-line px-4 font-semibold"
            onClick={() => void handleCapture()}>重传这张照片</button>
        )}
        {message && status !== "sent" && status !== "expired" ? (
          <p role="alert" className="text-xs leading-relaxed opacity-85">
            {message}
          </p>
        ) : null}

        <p className="text-xs leading-relaxed opacity-60">
          暂存照片仅保留约 5 分钟；若桌面端暂未领取或遇到重启，重新发起连接即可。
        </p>
      </div>
    </main>
  );
}
