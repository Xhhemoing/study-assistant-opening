"use client";
import { Copy, FilePlus2, Layers2 } from "lucide-react";
import { useEffect, useState } from "react";
import { CheckDrawIcon } from "../v3/motion/check-draw-icon";
import { ExplanationActions, explanationActionPrompt, type ExplanationAction } from "../teaching/explanation-actions";

/** 轻量 ghost 动作：不常驻描边，悬停/聚焦才给底色，读正文时视觉噪音更低。 */
const ghostButtonClass = "inline-flex min-h-8 items-center gap-1.5 rounded-lg px-2 text-xs text-text-2 transition-colors duration-150 ease-standard hover:bg-surface-2 hover:text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent motion-reduce:transition-none disabled:pointer-events-none disabled:opacity-50";
export function MessageActions({ text, onPrompt, onReplyMode, onSave, onCreateCard, missingProvenance = false, querySaveUnsupported = false, revealOnHover = false }: {
  text: string; onPrompt?: (text: string) => void; onReplyMode?: (mode: "hint" | "explain") => void; onSave?: () => void; onCreateCard?: () => void; missingProvenance?: boolean; querySaveUnsupported?: boolean;
  /** 历史消息上的动作条只在指针悬停或键盘聚焦时显现（只改透明度，占位不变，故零布局抖动）；触屏常显。 */
  revealOnHover?: boolean;
}) {
  const [copiedText, setCopiedText] = useState<string | null>(null), [error, setError] = useState("");
  const copied = copiedText === text;
  const actions: ExplanationAction[] = [
    ...(onReplyMode ? ["confused" as const] : []),
    ...(onPrompt ? ["example" as const, "faster" as const] : []),
    ...(onReplyMode ? ["deeper" as const] : []),
  ];
  useEffect(() => {
    if (copiedText === null) return;
    const timer = window.setTimeout(() => setCopiedText(null), 2_000);
    return () => window.clearTimeout(timer);
  }, [copiedText]);
  async function copy() {
    try { await navigator.clipboard.writeText(text); setCopiedText(text); setError(""); }
    catch { setError("复制失败，请选中回答文字复制。"); }
  }
  return <div className={`mt-3 flex flex-wrap items-center gap-2 transition-opacity duration-150 ease-standard motion-reduce:transition-none ${revealOnHover ? "can-hover:opacity-0 can-hover:group-hover:opacity-100 can-hover:group-focus-within:opacity-100" : ""}`}>
    <span className="sr-only" role="status">{copied ? "回答已复制" : ""}</span>
    <button className={ghostButtonClass} type="button" onClick={() => void copy()}>{copied ? <><CheckDrawIcon className="text-accent" size={13} />已复制</> : <><Copy size={13} aria-hidden />复制</>}</button>
    <ExplanationActions availableActions={actions} onAction={action => {
      if (action === "confused") onReplyMode?.("hint");
      else if (action === "deeper") onReplyMode?.("explain");
      else onPrompt?.(explanationActionPrompt(action));
    }} />
    {onSave || missingProvenance || querySaveUnsupported ? <button className={ghostButtonClass} type="button" disabled={missingProvenance || querySaveUnsupported || !onSave} onPointerDown={(event) => event.preventDefault()} onClick={onSave}><FilePlus2 size={13} aria-hidden />保存</button> : null}
    {onCreateCard || missingProvenance || querySaveUnsupported ? <button className={ghostButtonClass} type="button" disabled={missingProvenance || querySaveUnsupported || !onCreateCard} onPointerDown={(event) => event.preventDefault()} onClick={onCreateCard}><Layers2 size={13} aria-hidden />制成卡片</button> : null}
    {querySaveUnsupported ? <p className="w-full text-xs leading-5 text-warn">临时系统查询暂不支持存为笔记或制成卡片；可复制结果，或使用保存会话保留本次查询结果。</p> : null}
    {missingProvenance ? <p className="w-full text-xs leading-5 text-warn">这条内容缺少可验证的来源上下文，无法保存为关联笔记或制成记忆卡片。请重新提问后保存新的片段。</p> : null}
    {error ? <p role="status" className="text-xs text-danger">{error}</p> : null}
  </div>;
}
