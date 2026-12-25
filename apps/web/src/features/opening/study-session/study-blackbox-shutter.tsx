"use client";

import { useState } from "react";

type ShutterStatus = "ready" | "uploading" | "sent" | "expired" | "error";

const MAX_DATA_URL_LEN = 960_000;
const MAX_DIMENSION = 1600;

async function readFileAsBoundedImage(file: File): Promise<{ dataUrl: string; width: number; height: number }> {
  const rawUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(typeof reader.result === "string" ? reader.result : "");
    reader.onerror = () => reject(new Error("无法读取所选照片"));
    reader.readAsDataURL(file);
  });

  if (typeof Image === "undefined" || typeof document === "undefined") {
    return { dataUrl: rawUrl, width: 1200, height: 1600 };
  }

  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error("图片解码失败"));
      el.src = rawUrl;
    });
    const naturalW = img.naturalWidth || 1200;
    const naturalH = img.naturalHeight || 1600;
    const scale = Math.min(1, MAX_DIMENSION / Math.max(naturalW, naturalH));
    const width = Math.max(16, Math.round(naturalW * scale));
    const height = Math.max(16, Math.round(naturalH * scale));
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) {
      return { dataUrl: rawUrl, width, height };
    }
    ctx.drawImage(img, 0, 0, width, height);
    let dataUrl = canvas.toDataURL("image/jpeg", 0.82);
    if (dataUrl.length > MAX_DATA_URL_LEN) {
      dataUrl = canvas.toDataURL("image/jpeg", 0.62);
    }
    canvas.width = 0;
    canvas.height = 0;
    return { dataUrl, width, height };
  } catch {
    return { dataUrl: rawUrl, width: 1200, height: 1600 };
  }
}

/**
 * Write-only distraction-free mobile blackbox camera shutter.
 * Never shows solutions, scores, or hints on the phone so the learner stays focused on paper work.
 */
export function StudyBlackboxShutter({ token }: { token: string }) {
  const [status, setStatus] = useState<ShutterStatus>("ready");
  const [message, setMessage] = useState<string>("");

  async function handleCapture(file: File) {
    setStatus("uploading");
    setMessage("正在直传草稿到桌面端…");
    try {
      const prepared = await readFileAsBoundedImage(file);
      if (!/^data:image\/(?:jpeg|png|webp);base64,/i.test(prepared.dataUrl) || prepared.dataUrl.length > 1_000_000) {
        setStatus("error");
        setMessage("请拍摄清晰的 PNG/JPG/WebP 纸面照片，若体积过大请靠近纸面重拍。");
        return;
      }
      const uploadRequestId =
        typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
          ? crypto.randomUUID()
          : `req-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
      const response = await fetch("/api/opening/practice/workbench/qr", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          token,
          uploadRequestId,
          imageDataUrl: prepared.dataUrl,
          imageWidth: prepared.width,
          imageHeight: prepared.height,
        }),
      });
      const body = (await response.json().catch(() => null)) as { status?: string; error?: string } | null;
      if (response.ok && body?.status === "ready") {
        setStatus("sent");
        setMessage("草稿已直传桌面端。手机端不显示对错与解析，现在可以锁屏继续做纸面套题。");
        if (typeof navigator !== "undefined" && typeof navigator.vibrate === "function") {
          navigator.vibrate(40);
        }
        return;
      }
      if (body?.status === "expired" || body?.status === "stale") {
        setStatus("expired");
        setMessage("本次直传连接已失效或已被使用，请在桌面学习台重新发起扫码。");
        return;
      }
      setStatus("error");
      setMessage(body?.error ?? "上传未成功，请检查网络后重试。");
    } catch {
      setStatus("error");
      setMessage("照片未能送达桌面端，请重试或改在桌面端选图。");
    }
  }

  return (
    <main className="flex min-h-screen flex-col items-center justify-center bg-ink px-6 py-10 text-on-ink">
      <div className="w-full max-w-sm space-y-6 text-center" data-testid="study-blackbox-shutter">
        <p className="text-meta tracking-wide opacity-75">AIstudy · 自习室只写暗箱</p>
        <h1 className="font-serif text-2xl font-semibold">拍下纸面草稿，直传桌面学习台</h1>
        <p className="text-sm leading-relaxed opacity-80">
          手机仅负责拍照入队，不会弹出答案、批改或多余信息，避免打断纸笔思考。
        </p>

        {status === "sent" ? (
          <div role="status" className="rounded-card border border-line bg-surface/10 p-5 text-sm leading-relaxed">
            <p className="font-semibold">已送达桌面端</p>
            <p className="mt-2 opacity-85">{message}</p>
          </div>
        ) : (
          <label className="flex min-h-14 w-full cursor-pointer items-center justify-center rounded-ctl border border-line bg-surface px-5 py-4 text-base font-semibold text-ink transition-opacity hover:opacity-90">
            {status === "uploading" ? "正在直传草稿…" : "打开相机拍下草稿"}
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

        {message && status !== "sent" ? (
          <p role="status" className="text-xs leading-relaxed opacity-85">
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
