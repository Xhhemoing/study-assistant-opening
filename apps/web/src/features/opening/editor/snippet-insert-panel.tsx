"use client";

import { useEffect, useState } from "react";
import { ui } from "../design/ui";
import type { PendingSnippetLoad } from "./snippet-insert";

export type SnippetBlockOption = { id: string; text: string };
const blockLabel = (b: SnippetBlockOption, i: number) =>
  b.text.trim() ? `第 ${i + 1} 段 · ${b.text.trim().slice(0, 26)}` : `第 ${i + 1} 段（空白）`;

export function SnippetInsertPanel({
  pending,
  blocks,
  initialBlockId,
  busy,
  error,
  onInsert,
  onCancel,
}: {
  pending: PendingSnippetLoad;
  blocks: SnippetBlockOption[];
  initialBlockId: string;
  busy: boolean;
  error: string;
  onInsert: (input: { targetBlockId: string; text: string }) => void;
  onCancel: () => void;
}) {
  const [text, setText] = useState(pending.status === "ready" ? pending.payload.text : "");
  const [targetBlockId, setTargetBlockId] = useState(initialBlockId);

  useEffect(() => { setText(pending.status === "ready" ? pending.payload.text : ""); }, [pending]);
  useEffect(() => {
    if (targetBlockId && blocks.some((b) => b.id === targetBlockId)) return;
    setTargetBlockId(initialBlockId && blocks.some((b) => b.id === initialBlockId) ? initialBlockId : blocks[blocks.length - 1]?.id ?? "");
  }, [blocks, initialBlockId, targetBlockId]);

  if (pending.status === "none") return null;
  if (pending.status === "error") {
    return (
      <section role="alert" aria-label="无法插入选段" className="mb-4 rounded-card border border-vermilion/35 bg-vermilion-soft px-4 py-3 text-sm text-text">
        <p className="font-medium text-vermilion">未能载入外部选段</p>
        <p className="mt-1 text-xs leading-5 text-text-2">{pending.message}</p>
        <button type="button" className={`${ui.quiet} mt-2`} onClick={onCancel}>关闭提示</button>
      </section>
    );
  }

  const anchorIndex = blocks.findIndex((b) => b.id === targetBlockId);
  const anchorBlock = anchorIndex >= 0 ? blocks[anchorIndex] : null;
  return (
    <section aria-label="外部选段插入预览" className="mb-5 rounded-card border border-line bg-studio-paper p-4 shadow-card">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line pb-2.5">
        <div className="flex items-center gap-2"><span className="h-2 w-2 rounded-full bg-vermilion" aria-hidden="true" /><h2 className="text-sm font-semibold text-text">待插入选段预览</h2></div>
        <span className="text-xs text-text-3">仅插入一次，保留原段内容</span>
      </div>
      <label className="mt-3 block text-xs text-text-2">
        <span className="mb-1 block font-medium">插入位置（插在所选段落之后）</span>
        <select aria-label="选择插入段落" className={ui.input} value={targetBlockId} onChange={(e) => setTargetBlockId(e.target.value)} disabled={busy}>
          {blocks.length === 0 ? <option value="">作为第一段插入</option> : null}
          {blocks.map((b, i) => <option key={b.id} value={b.id}>{blockLabel(b, i)}</option>)}
        </select>
      </label>
      <div className="mt-3 grid gap-3 sm:grid-cols-2">
        <div className="min-w-0 rounded-xl border border-line bg-surface p-3">
          <p className="text-xs font-medium text-text-3">{anchorBlock ? `原稿参考 · 第 ${anchorIndex + 1} 段（保留不动）` : "原稿参考"}</p>
          <p className="mt-1.5 max-h-40 overflow-y-auto whitespace-pre-wrap text-sm leading-6 text-text-2">{anchorBlock?.text.trim() ? anchorBlock.text : "这里是空段。新内容会插在它的下一行。"}</p>
        </div>
        <label className="min-w-0 rounded-xl border border-vermilion/40 bg-vermilion-wash p-3">
          <span className="block text-xs font-medium text-vermilion">本次改动 · 将插入的新段（可编辑）</span>
          <textarea aria-label="编辑待插入选段" className="mt-1.5 min-h-28 w-full resize-y rounded-lg border border-vermilion/30 bg-surface px-2.5 py-2 text-sm leading-6 text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-vermilion/50" value={text} onChange={(e) => setText(e.target.value)} disabled={busy} />
        </label>
      </div>
      {pending.payload.conversationId && <p className="mt-2 text-xs text-text-2">段末将附上「回看原对话」链接。</p>}
      {error ? <p role="alert" className="mt-2.5 text-xs text-vermilion">{error}（待插入选段已保留，可直接重试）</p> : null}
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <button type="button" className={ui.primary} disabled={busy || !text.trim()} onClick={() => onInsert({ targetBlockId, text })}>{busy ? "正在插入…" : "确认插入到此处"}</button>
        <button type="button" className={ui.quiet} disabled={busy} onClick={onCancel}>取消</button>
      </div>
    </section>
  );
}
