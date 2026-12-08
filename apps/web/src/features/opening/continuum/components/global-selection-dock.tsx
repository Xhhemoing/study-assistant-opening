"use client";

import { useEffect, useState } from "react";
import {
  BookmarkPlus,
  HelpCircle,
  Highlighter,
  PenLine,
  Sparkles,
  X,
} from "lucide-react";

export type GlobalSelectionSnippet = {
  text: string;
  nodeId: string | null;
  nodeLabel: string | null;
};

export type GlobalSelectionDockProps = {
  containerRef: React.RefObject<HTMLElement | null>;
  activeNodeId: string | null;
  activeNodeLabel: string | null;
  onHighlight: (text: string, color: "yellow" | "mint", nodeId: string | null) => void;
  onAskCompanion: (prompt: string) => void;
  onParkQuestion: (text: string, quote: string, nodeId: string | null) => void;
  onPinDogEar: (label: string, excerpt: string, nodeId: string | null) => void;
  onAppendNote: (noteAddition: string, nodeId: string | null) => void;
};

function buildLocalQuickExplain(quote: string, nodeLabel: string | null): string[] {
  const clean = quote.trim();
  const hints: string[] = [];
  if (/[=<>≤≥≠∈∀∃∑∫]|lim|sin|cos|tan|ln|log|√|\^/i.test(clean)) {
    hints.push("公式结构拆解：先确认符号定义域、边界条件与变量作用域，再核对变换前后是否等价。");
  }
  if (/收敛|极限|发散|一致|级数|sup|max/i.test(clean)) {
    hints.push("收敛判别视角：先区分「逐点（固定 x）」与「一致（先固定 n 求全区间上确界）」，并单独核查区间端点。");
  }
  if (/积分|导数|taylor|泰勒|余项|极值|拐点/i.test(clean)) {
    hints.push("微积分易错检查：注意链式法则漏导、积分常数/绝对值、变号点拆分区间以及阶乘 k! 系数。");
  }
  if (/复数|共轭|辐角|模|de moivre|根/i.test(clean)) {
    hints.push("复数防漏根提醒：检查 i² = −1、除法上下同乘共轭，以及开 n 次方是否列出全部 n 个等距辐角。");
  }
  if (hints.length === 0) {
    hints.push(
      `围绕「${nodeLabel ?? "当前片段"}」，先用一句自己的话复述其前提条件、核心结论与失效反例。`,
    );
  }
  hints.push("点击下方「送入主 Agent 深度追问」可调起完整上下文推导，或直接一键存入本节手记。");
  return hints;
}

/**
 * Workspace-wide text selection floating bar + independent Deep-Explain Card.
 * Works across prose, lecture chunks, notes, and formulas anywhere inside Continuum Studio.
 */
export function GlobalSelectionDock({
  containerRef,
  activeNodeId,
  activeNodeLabel,
  onHighlight,
  onAskCompanion,
  onParkQuestion,
  onPinDogEar,
  onAppendNote,
}: GlobalSelectionDockProps) {
  const [selection, setSelection] = useState<GlobalSelectionSnippet | null>(null);
  const [deepCard, setDeepCard] = useState<{
    quote: string;
    nodeId: string | null;
    nodeLabel: string | null;
    bullets: string[];
  } | null>(null);

  useEffect(() => {
    const handleSelection = () => {
      if (typeof window === "undefined") return;
      const sel = window.getSelection?.();
      const raw = sel?.toString().trim() ?? "";
      if (raw.length < 2 || !sel || sel.rangeCount === 0) {
        setSelection(null);
        return;
      }
      const root = containerRef.current;
      const anchor = sel.anchorNode;
      if (!root || !anchor || !root.contains(anchor)) {
        setSelection(null);
        return;
      }
      const anchorEl =
        anchor.nodeType === Node.ELEMENT_NODE
          ? (anchor as HTMLElement)
          : anchor.parentElement;
      if (anchorEl?.closest("input, textarea, [data-selection-dock='true']")) {
        return;
      }
      const nodeHolder = anchorEl?.closest<HTMLElement>("[data-node-card]");
      const resolvedNodeId = nodeHolder?.getAttribute("data-node-card") ?? activeNodeId;
      const resolvedNodeLabel =
        nodeHolder?.getAttribute("data-node-label") ?? activeNodeLabel;
      setSelection({
        text: raw.slice(0, 600),
        nodeId: resolvedNodeId,
        nodeLabel: resolvedNodeLabel,
      });
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setSelection(null);
        setDeepCard(null);
      }
    };

    document.addEventListener("mouseup", handleSelection);
    document.addEventListener("keyup", handleSelection);
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mouseup", handleSelection);
      document.removeEventListener("keyup", handleSelection);
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [activeNodeId, activeNodeLabel, containerRef]);

  const clearBrowserSelection = () => {
    setSelection(null);
    window.getSelection?.()?.removeAllRanges();
  };

  return (
    <>
      {selection ? (
        <div
          data-selection-dock="true"
          role="toolbar"
          aria-label="全域划词工具条"
          className="fixed bottom-16 left-1/2 z-40 flex max-w-[94vw] -translate-x-1/2 flex-wrap items-center gap-1 rounded-full border border-vellum-hairline-strong bg-vellum-float px-2.5 py-1.5 text-xs shadow-lg backdrop-blur-md md:bottom-14"
        >
          <span className="hidden max-w-44 truncate px-1.5 text-[11px] text-vellum-ink-3 sm:inline">
            「{selection.text.slice(0, 28)}{selection.text.length > 28 ? "…" : ""}」
          </span>
          <button
            type="button"
            onClick={() => {
              onHighlight(selection.text, "yellow", selection.nodeId);
              clearBrowserSelection();
            }}
            className="inline-flex items-center gap-1 rounded-full bg-vellum-hl-yellow px-2.5 py-1 font-medium text-vellum-ink-1 transition hover:opacity-85"
          >
            <Highlighter className="size-3" aria-hidden="true" />
            暖黄
          </button>
          <button
            type="button"
            onClick={() => {
              onHighlight(selection.text, "mint", selection.nodeId);
              clearBrowserSelection();
            }}
            className="inline-flex items-center gap-1 rounded-full bg-vellum-hl-mint px-2.5 py-1 font-medium text-vellum-ink-1 transition hover:opacity-85"
          >
            青绿
          </button>
          <button
            type="button"
            onClick={() => {
              setDeepCard({
                quote: selection.text,
                nodeId: selection.nodeId,
                nodeLabel: selection.nodeLabel,
                bullets: buildLocalQuickExplain(selection.text, selection.nodeLabel),
              });
              clearBrowserSelection();
            }}
            className="inline-flex items-center gap-1 rounded-full bg-vellum-pine px-2.5 py-1 font-medium text-vellum-paper transition hover:opacity-90"
          >
            <Sparkles className="size-3" aria-hidden="true" />
            独立深解
          </button>
          <button
            type="button"
            onClick={() => {
              onAskCompanion(
                `请帮我补全下面这段内容中省略的推导跳步，并举一个反例验证前提：\n「${selection.text}」`,
              );
              clearBrowserSelection();
            }}
            className="rounded-full px-2 py-1 text-vellum-ink-2 transition hover:bg-vellum-hover hover:text-vellum-ink-1"
          >
            补跳步
          </button>
          <button
            type="button"
            onClick={() => {
              onParkQuestion(`关于划词片段待核查`, selection.text, selection.nodeId);
              clearBrowserSelection();
            }}
            className="inline-flex items-center gap-1 rounded-full px-2 py-1 text-vellum-ink-2 transition hover:bg-vellum-hover hover:text-vellum-ink-1"
          >
            <HelpCircle className="size-3" aria-hidden="true" />
            记疑
          </button>
          <button
            type="button"
            onClick={() => {
              onPinDogEar(
                selection.nodeLabel ?? selection.text.slice(0, 18),
                selection.text.slice(0, 260),
                selection.nodeId,
              );
              clearBrowserSelection();
            }}
            className="inline-flex items-center gap-1 rounded-full px-2 py-1 text-vellum-ink-2 transition hover:bg-vellum-hover hover:text-vellum-ink-1"
          >
            <BookmarkPlus className="size-3" aria-hidden="true" />
            折耳
          </button>
          <button
            type="button"
            onClick={clearBrowserSelection}
            aria-label="关闭划词工具条"
            className="rounded-full p-1 text-vellum-ink-3 hover:bg-vellum-hover hover:text-vellum-ink-1"
          >
            <X className="size-3.5" aria-hidden="true" />
          </button>
        </div>
      ) : null}

      {deepCard ? (
        <aside
          data-selection-dock="true"
          aria-label="全域划词独立解释卡"
          className="fixed bottom-16 right-8 z-40 w-[min(420px,92vw)] rounded-2xl border border-vellum-pine/35 bg-vellum-float p-4 shadow-xl backdrop-blur-md"
        >
          <div className="flex items-start justify-between gap-2">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-vellum-pine">
              <Sparkles className="size-3.5" aria-hidden="true" />
              <span>划词独立深解</span>
              {deepCard.nodeLabel ? (
                <span className="font-normal text-vellum-ink-3">· {deepCard.nodeLabel}</span>
              ) : null}
            </div>
            <button
              type="button"
              onClick={() => setDeepCard(null)}
              aria-label="关闭独立解释卡"
              className="rounded-md p-1 text-vellum-ink-3 hover:bg-vellum-hover hover:text-vellum-ink-1"
            >
              <X className="size-3.5" aria-hidden="true" />
            </button>
          </div>

          <blockquote className="mt-2.5 border-l-2 border-vellum-pine/50 bg-vellum-recess/60 px-3 py-2 font-serif text-xs leading-relaxed text-vellum-ink-1">
            {deepCard.quote}
          </blockquote>

          <ul className="mt-3 space-y-1.5 text-xs leading-relaxed text-vellum-ink-2">
            {deepCard.bullets.map((line, idx) => (
              <li key={idx} className="flex gap-2">
                <span className="mt-1 size-1.5 shrink-0 rounded-full bg-vellum-pine/70" aria-hidden="true" />
                <span>{line}</span>
              </li>
            ))}
          </ul>

          <div className="mt-3.5 flex flex-wrap items-center gap-2 border-t border-vellum-hairline-faint pt-2.5 text-xs">
            <button
              type="button"
              onClick={() => {
                onAskCompanion(
                  `请深度拆解下面这段内容（给出几何/直觉意义、易错前提与 1 道微检验题）：\n「${deepCard.quote}」`,
                );
                setDeepCard(null);
              }}
              className="inline-flex items-center gap-1 rounded-lg bg-vellum-pine px-3 py-1.5 font-medium text-vellum-paper transition hover:opacity-90"
            >
              <Sparkles className="size-3" aria-hidden="true" />
              送入主 Agent 深挖
            </button>
            <button
              type="button"
              onClick={() => {
                onAppendNote(
                  `\n【划词摘注】「${deepCard.quote.slice(0, 140)}」\n→ ${deepCard.bullets[0] ?? ""}`,
                  deepCard.nodeId,
                );
                setDeepCard(null);
              }}
              className="inline-flex items-center gap-1 rounded-lg border border-vellum-hairline px-2.5 py-1.5 text-vellum-ink-1 transition hover:bg-vellum-hover"
            >
              <PenLine className="size-3 text-vellum-pine" aria-hidden="true" />
              存入本节手记
            </button>
          </div>
        </aside>
      ) : null}
    </>
  );
}
