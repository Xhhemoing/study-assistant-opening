"use client";

import "katex/dist/katex.min.css";
import katex from "katex";
import { Bold, CheckSquare, Code2, Quote, Sigma, X } from "lucide-react";
import { useEffect, useMemo, useState, type RefObject } from "react";
import { ui } from "../design/ui";

function renderPreview(tex: string, displayMode: boolean): { html: string; error: string } {
  const trimmed = tex.trim();
  if (!trimmed) return { html: "", error: "" };
  try {
    return { html: katex.renderToString(trimmed, { displayMode, throwOnError: true, strict: "ignore", trust: false, maxSize: 10, maxExpand: 120 }), error: "" };
  } catch (err) {
    return {
      html: katex.renderToString(trimmed, { displayMode, throwOnError: false, strict: "ignore", trust: false }),
      error: err instanceof Error ? err.message.replace(/^KaTeX parse error:\s*/, "") : "公式语法可能有误",
    };
  }
}

export function EditorTools({
  containerRef,
  onInsertBlock,
  onInsertInlineFormula,
  onWrapSelectionAsFormula,
  onToggleBold,
  onQuoteSelection,
}: {
  containerRef: RefObject<HTMLElement | null>;
  onInsertBlock: (kind: "quote" | "codeBlock" | "checkListItem" | "latex", tex?: string) => void;
  onInsertInlineFormula: (tex: string) => void;
  onWrapSelectionAsFormula: (selected: string) => void;
  onToggleBold: () => void;
  onQuoteSelection: (selected: string) => void;
}) {
  const [formulaOpen, setFormulaOpen] = useState(false);
  const [tex, setTex] = useState("");
  const [displayMode, setDisplayMode] = useState(true);
  const [selectionText, setSelectionText] = useState("");

  useEffect(() => {
    const update = () => {
      const el = containerRef.current, sel = window.getSelection();
      setSelectionText(el && sel && !sel.isCollapsed && el.contains(sel.anchorNode) && el.contains(sel.focusNode) ? sel.toString().trim() : "");
    };
    window.document.addEventListener("selectionchange", update);
    return () => window.document.removeEventListener("selectionchange", update);
  }, [containerRef]);

  const preview = useMemo(() => renderPreview(tex, displayMode), [tex, displayMode]);
  const insertFormula = () => {
    const cleaned = tex.trim();
    if (!cleaned) return;
    if (displayMode) onInsertBlock("latex", cleaned); else onInsertInlineFormula(`$${cleaned}$`);
    setTex("");
    setFormulaOpen(false);
  };

  return (
    <div className="mb-3 space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-line bg-studio-paper/90 px-2.5 py-1.5">
        <div className="flex flex-wrap items-center gap-1" role="toolbar" aria-label="快捷插入工具">
          <button type="button" className={`${ui.quiet} ${formulaOpen ? "bg-studio-pine-soft text-studio-pine" : ""}`} aria-expanded={formulaOpen} onClick={() => setFormulaOpen((o) => !o)}><Sigma size={14} aria-hidden="true" />公式</button>
          <button type="button" className={ui.quiet} onClick={() => onInsertBlock("quote")}><Quote size={14} aria-hidden="true" />引用</button>
          <button type="button" className={ui.quiet} onClick={() => onInsertBlock("codeBlock")}><Code2 size={14} aria-hidden="true" />代码</button>
          <button type="button" className={ui.quiet} onClick={() => onInsertBlock("checkListItem")}><CheckSquare size={14} aria-hidden="true" />待办</button>
        </div>
        <span className="hidden text-xs text-text-3 sm:inline">输入 / 可唤出块菜单</span>
      </div>
      {selectionText ? (
        <div role="toolbar" aria-label="选区快捷工具" className="flex flex-wrap items-center gap-1.5 rounded-xl border border-studio-pine-border bg-studio-pine-soft/70 px-3 py-1.5 text-xs">
          <span className="max-w-44 truncate text-text-2">已选：{selectionText}</span>
          <button type="button" className={ui.quiet} onClick={onToggleBold}><Bold size={13} aria-hidden="true" />加粗</button>
          <button type="button" className={ui.quiet} onClick={() => onWrapSelectionAsFormula(selectionText)}><Sigma size={13} aria-hidden="true" />设为公式</button>
          <button type="button" className={ui.quiet} onClick={() => onQuoteSelection(selectionText)}><Quote size={13} aria-hidden="true" />转为引用</button>
        </div>
      ) : null}
      {formulaOpen ? (
        <section aria-label="公式编辑与预览" className="rounded-card border border-line bg-studio-paper p-3.5 shadow-card">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs">
              <span className="font-semibold text-text">LaTeX 公式</span>
              <button type="button" aria-pressed={displayMode} className={`${ui.quiet} ${displayMode ? "bg-studio-pine-soft text-studio-pine" : ""}`} onClick={() => setDisplayMode(true)}>独立公式块</button>
              <button type="button" aria-pressed={!displayMode} className={`${ui.quiet} ${!displayMode ? "bg-studio-pine-soft text-studio-pine" : ""}`} onClick={() => setDisplayMode(false)}>行内 $…$</button>
            </div>
            <button type="button" className={ui.icon} aria-label="关闭公式编辑" onClick={() => setFormulaOpen(false)}><X size={14} aria-hidden="true" /></button>
          </div>
          <div className="mt-2.5 grid gap-2.5 sm:grid-cols-2">
            <label className="min-w-0"><span className="sr-only">输入 LaTeX 公式</span><textarea aria-label="LaTeX 公式源码" className={`${ui.input} min-h-20 resize-y font-mono text-xs leading-5`} placeholder="例如：\int_0^1 x^2\,dx = \frac{1}{3}" value={tex} onChange={(e) => setTex(e.target.value)} /></label>
            <div className="min-w-0 rounded-xl border border-line bg-surface px-3 py-2.5">
              <p className="text-xs text-text-3">KaTeX 实时预览</p>
              {preview.html ? <div className="mt-1.5 overflow-x-auto py-1 text-text" dangerouslySetInnerHTML={{ __html: preview.html }} /> : <p className="mt-2 text-xs text-text-3">输入公式后在此查看排版效果</p>}
              {preview.error ? <p role="alert" className="mt-1.5 text-xs text-vermilion">{preview.error}</p> : null}
            </div>
          </div>
          <div className="mt-2.5"><button type="button" className={ui.primary} disabled={!tex.trim()} onClick={insertFormula}>插入公式</button></div>
        </section>
      ) : null}
    </div>
  );
}
