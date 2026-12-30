"use client";

import { useEffect, useRef, useState } from "react";
import { z } from "zod";
import { getVerifiedSessionNamespace } from "../../auth/session-identity";
import { handoutHeaders } from "../practice/math1/handout-client";

export type PaperPoint = { x: number; y: number };
export function paperBox(a: PaperPoint, b: PaperPoint) {
  return { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), width: Math.abs(b.x - a.x), height: Math.abs(b.y - a.y) };
}

// Draw only the current ink. Grid, prompts, the selection border and undone marks never enter the bitmap.
export function cropInk(paths: string[], count: number, box: ReturnType<typeof paperBox>) {
  if (box.width < 4 || box.height < 4) return null;
  const canvas = document.createElement("canvas");
  const scale = Math.min(3, 1600 / Math.max(box.width, box.height));
  canvas.width = Math.ceil(box.width * scale);
  canvas.height = Math.ceil(box.height * scale);
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("无法生成手写预览");
  ctx.fillStyle = "white";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.scale(scale, scale);
  ctx.translate(-box.x, -box.y);
  ctx.lineWidth = 3.5;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  for (const path of paths.slice(0, count)) ctx.stroke(new Path2D(path));
  const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
  if (!pixels.some(channel => channel < 240)) return null;
  return canvas.toDataURL("image/png");
}

const transcript = z.discriminatedUnion("ok", [
  z.object({ ok: z.literal(false), message: z.string() }),
  z.object({ ok: z.literal(true), source: z.enum(["vision_gateway", "manual_confirm_fallback"]),
    steps: z.array(z.string()), finalAnswer: z.string(), uncertainties: z.array(z.string()) }),
]);

export function readInkReply(reply: unknown) {
  const result = transcript.parse(reply);
  if (!result.ok) return { error: result.message };
  if (result.source !== "vision_gateway") return { error: "手写识别暂不可用，可以对照选区手动填写。" };
  const rows = result.steps.map(row => row.trim()).filter(Boolean);
  const last = rows.at(-1);
  const answer = result.finalAnswer.trim();
  if (answer && last !== answer && last?.split("=").at(-1)?.trim() !== answer) rows.push(answer);
  if (!rows.length) return { error: "没有看清笔迹，请重新框选或手动填写。" };
  return { text: rows.join("\n"), doubts: result.uncertainties.join("、") };
}

export function InkSelection({ image, onDismiss, onUse, disabled }: {
  image: string; onDismiss: () => void; onUse: (text: string) => void; disabled: boolean;
}) {
  const [owner] = useState(getVerifiedSessionNamespace);
  const request = useRef<AbortController | null>(null);
  const [busy, setBusy] = useState(false);
  const [text, setText] = useState("");
  const [notice, setNotice] = useState("");
  useEffect(() => () => request.current?.abort(), []);
  async function recognize() {
    if (request.current || !owner || owner !== getVerifiedSessionNamespace()) return;
    const controller = new AbortController();
    request.current = controller;
    setBusy(true);
    setNotice("");
    try {
      const response = await fetch("/api/opening/practice/workbench/blind-photo", {
        method: "POST", headers: handoutHeaders(), signal: controller.signal,
        body: JSON.stringify({ imageDataUrl: image }),
      });
      const data = readInkReply(await response.json());
      if (controller.signal.aborted || owner !== getVerifiedSessionNamespace()) return;
      if (!response.ok || !data.text) setNotice(data.error || "识别失败，请重试。");
      else {
        setText(data.text);
        setNotice(data.doubts ? "请核对 " + data.doubts : "请对照原稿核对符号，确认后加入提问。");
      }
    } catch {
      if (!controller.signal.aborted) setNotice("识别未完成，原稿还在。可以重试或手动填写。");
    } finally {
      request.current = null;
      if (!controller.signal.aborted) setBusy(false);
    }
  }
  return <section aria-label="核对手写选区" className="absolute inset-x-2 bottom-2 z-10 max-h-[90%] space-y-2 overflow-y-auto rounded-panel border border-line bg-surface p-3 shadow-panel sm:inset-x-auto sm:right-4 sm:w-96">
    <div className="flex items-center justify-between gap-2 text-sm font-medium">
      <span>只识别框内笔迹</span>
      <button type="button" className="min-h-11 px-2 text-studio-pine" onClick={onDismiss}>取消</button>
    </div>
    <img className="max-h-36 w-full rounded-ctl bg-studio-panel object-contain" src={image} alt="将要识别的手写区域" />
    <p className="text-xs leading-5 text-text-2">点击识别才会发送上图，按手写识别额度计。题目和其他笔迹不会附带。</p>
    <textarea aria-label="手写转录" rows={2} className="w-full rounded-ctl border border-line bg-bg p-2 text-base" disabled={busy}
      placeholder="可直接填写，或识别后修改" value={text} onChange={event => setText(event.target.value)} />
    <p role="status" className="text-xs text-text-2">{notice}</p>
    <div className="flex items-center justify-between gap-2 text-sm">
      {!text && <button type="button" disabled={!owner || busy || disabled} className="min-h-11 px-2 text-studio-pine disabled:opacity-50" onClick={() => void recognize()}>
        {!owner ? "登录后可识别" : busy ? "正在识别…" : "识别选区"}</button>}
      <button type="button" disabled={busy || disabled || !text.trim()} className="ml-auto min-h-11 rounded-ctl bg-studio-pine px-3 text-studio-on-pine disabled:opacity-50"
        onClick={() => { if (owner === getVerifiedSessionNamespace()) onUse(text.trim()); }}>将这一步加入提问</button>
    </div>
  </section>;
}
