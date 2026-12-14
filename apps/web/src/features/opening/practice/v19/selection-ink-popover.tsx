"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { BookmarkPlus, Check, HelpCircle, Sigma, Sparkles, X } from "lucide-react";
import type { StudioExplainReply, StudioGroundedSourceChunk } from "../studio-agent-service";
import { LearningProse } from "../../assistant/learning-prose";
import { fetchJsonWithTimeout } from "./use-workbench-attempt";

export type SelectionInkPopoverProps = {
  /** Strictly true when closed-book or micro-shutter veil is active -> completely disarms selection tools! */
  disabled?: boolean;
  sourceView?: string;
  activeSessionToken?: string;
  groundedSources?: readonly StudioGroundedSourceChunk[];
  onSaveNote: (selectedText: string) => void;
  onParkDoubt: (selectedText: string) => void;
  onSendToScratch?: (selectedText: string) => void;
  children: ReactNode;
};

type SelectionAnchor = Readonly<{
  text: string;
  top: number;
  left: number;
  isTouch: boolean;
}>;

type PerspectiveAngle = "plain" | "analogy" | "steps" | "counter";

/**
 * V22 In-Place Anchored Selection Card + 3-Channel Epistemic Ink:
 * - Resting footprint = 0px! Appears ONLY when highlighting 2..220 chars inside Z2/Z3 prose.
 * - Clicking "讲透这句" calls real `explain_passage` and expands an anchored 4-angle card RIGHT AT THE
 *   SELECTION (never silently burying a template response in a distant corner!).
 * - Hard anti-spoiler fuse: completely unmounted & disarmed in CLOSED_BOOK or veiled micro-drill mode.
 */
export function SelectionInkPopover({
  disabled = false,
  sourceView = "explore",
  activeSessionToken,
  groundedSources,
  onSaveNote,
  onParkDoubt,
  onSendToScratch,
  children,
}: SelectionInkPopoverProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const lastPointerTypeRef = useRef<string>("mouse");
  const reqSeqRef = useRef(0);

  const [anchor, setAnchor] = useState<SelectionAnchor | null>(null);
  const [doneLabel, setDoneLabel] = useState<string | null>(null);
  const [explaining, setExplaining] = useState(false);
  const [explainReply, setExplainReply] = useState<StudioExplainReply | null>(null);
  const [angle, setAngle] = useState<PerspectiveAngle>("plain");

  const cardOpen = Boolean(explaining || explainReply);

  useEffect(() => {
    if (disabled) {
      reqSeqRef.current += 1;
      setAnchor(null);
      setDoneLabel(null);
      setExplaining(false);
      setExplainReply(null);
      return;
    }

    let timer: number | null = null;

    function measureSelection() {
      const root = containerRef.current;
      const sel = window.getSelection();
      if (!root || !sel || sel.isCollapsed || sel.rangeCount === 0) {
        if (!cardOpen) setAnchor(null);
        return;
      }
      const range = sel.getRangeAt(0);
      const common = range.commonAncestorContainer;
      if (!root.contains(common)) {
        if (!cardOpen) setAnchor(null);
        return;
      }
      const el = common.nodeType === Node.ELEMENT_NODE ? (common as Element) : common.parentElement;
      if (el?.closest("input, textarea, [contenteditable='true']")) {
        if (!cardOpen) setAnchor(null);
        return;
      }
      const clean = sel.toString().replace(/\s+/g, " ").trim();
      if (clean.length < 2 || clean.length > 220) {
        if (!cardOpen) setAnchor(null);
        return;
      }
      const rect = range.getBoundingClientRect();
      if (rect.width === 0 && rect.height === 0) {
        if (!cardOpen) setAnchor(null);
        return;
      }
      const isTouch = lastPointerTypeRef.current === "touch";
      const safeLeft = Math.max(150, Math.min(window.innerWidth - 150, rect.left + rect.width / 2));
      const safeTop = rect.top > 120 ? rect.top - 48 : rect.bottom + 10;
      setDoneLabel(null);
      setExplainReply(null);
      setExplaining(false);
      setAnchor({ text: clean, top: safeTop, left: safeLeft, isTouch });
    }

    function scheduleMeasure() {
      if (timer) window.clearTimeout(timer);
      timer = window.setTimeout(measureSelection, 110);
    }

    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") {
        reqSeqRef.current += 1;
        setAnchor(null);
        setExplainReply(null);
        setExplaining(false);
      }
    }

    function onViewportMove() {
      // Only auto-dismiss the tiny floating toolbar on scroll; keep an expanded explanation card readable!
      if (!cardOpen) setAnchor(null);
    }

    document.addEventListener("selectionchange", scheduleMeasure);
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("scroll", onViewportMove, true);
    window.addEventListener("resize", onViewportMove);
    return () => {
      if (timer) window.clearTimeout(timer);
      document.removeEventListener("selectionchange", scheduleMeasure);
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("scroll", onViewportMove, true);
      window.removeEventListener("resize", onViewportMove);
    };
  }, [disabled, cardOpen]);

  function closeAll() {
    reqSeqRef.current += 1;
    setAnchor(null);
    setDoneLabel(null);
    setExplaining(false);
    setExplainReply(null);
    window.getSelection()?.removeAllRanges();
  }

  function finishWithToast(label: string) {
    setDoneLabel(label);
    setExplainReply(null);
    setExplaining(false);
    window.getSelection()?.removeAllRanges();
    window.setTimeout(() => {
      setAnchor(null);
      setDoneLabel(null);
    }, 650);
  }

  async function handleExplainInPlace(selectedText: string) {
    const seq = ++reqSeqRef.current;
    setExplaining(true);
    setExplainReply(null);
    setAngle("plain");
    const res = await fetchJsonWithTimeout<StudioExplainReply>("/api/opening/practice/workbench/studio", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "explain_passage",
        selectionText: selectedText,
        sourceView,
        activeSessionToken,
        closedBookMode: false,
        groundedSources,
      }),
    });
    if (seq !== reqSeqRef.current) return;
    setExplaining(false);
    if (res.ok) {
      setExplainReply(res.data);
    } else {
      setExplainReply({
        term: selectedText.slice(0, 24),
        epistemic: "unverified_note",
        blockedSpoiler: false,
        perspectives: {
          plain: "暂时未能连上讲解接口，已保留当前选句，可直接收进手记或稍后重试。",
          analogy: "本地手记与疑问保存不依赖网络。",
          steps: "点下方「收进手记」留痕。",
          counter: "无。",
        },
      });
    }
  }

  const epistemicBadge =
    explainReply?.epistemic === "rule_verified"
      ? "规则已核"
      : explainReply?.epistemic === "source_quoted"
        ? "原文可查"
        : explainReply?.epistemic === "closed_book_locked"
          ? "闭卷已收起"
          : "未命中规则 · 待核";

  const clampedCardTop = anchor ? Math.max(56, Math.min(window.innerHeight - 300, anchor.top)) : 80;
  const clampedCardLeft = anchor ? Math.max(220, Math.min(window.innerWidth - 220, anchor.left)) : 240;

  const portalTarget = typeof document !== "undefined" ? document.body : null;

  const overlays = (
    <>
      {!disabled && anchor && !cardOpen ? (
        <div
          role="toolbar"
          aria-label="划词快捷操作"
          data-testid="selection-ink-popover"
          onMouseDown={e => e.preventDefault()}
          style={
            anchor.isTouch
              ? undefined
              : { top: `${anchor.top}px`, left: `${anchor.left}px`, transform: "translateX(-50%)" }
          }
          className={`v19-elevated v20-ink-settle fixed z-40 inline-flex items-center gap-1 rounded-pill px-2 py-1 text-cap ${
            anchor.isTouch
              ? "inset-x-4 bottom-[calc(58px+env(safe-area-inset-bottom))] justify-around"
              : ""
          }`}
        >
          {doneLabel ? (
            <span className="inline-flex min-h-8 items-center gap-1 px-2.5 font-medium text-studio-pine">
              <Check size={13} aria-hidden="true" />
              <span>{doneLabel}</span>
            </span>
          ) : (
            <>
              <button
                type="button"
                data-testid="selection-ask-btn"
                onClick={() => void handleExplainInPlace(anchor.text)}
                className="inline-flex min-h-9 items-center gap-1 rounded-pill px-2.5 font-semibold text-studio-pine transition-colors hover:bg-studio-pine-soft"
              >
                <Sparkles size={13} aria-hidden="true" />
                <span>讲透这句</span>
              </button>
              {onSendToScratch ? (
                <button
                  type="button"
                  data-testid="selection-scratch-btn"
                  onClick={() => {
                    onSendToScratch(anchor.text);
                    finishWithToast("已送入活草稿");
                  }}
                  className="inline-flex min-h-9 items-center gap-1 rounded-pill px-2 font-medium text-text-2 transition-colors hover:bg-studio-well hover:text-text"
                >
                  <Sigma size={12} aria-hidden="true" />
                  <span>送活草稿</span>
                </button>
              ) : null}
              <button
                type="button"
                data-testid="selection-note-btn"
                onClick={() => {
                  onSaveNote(anchor.text);
                  finishWithToast("已收进手记（右侧立见）");
                }}
                className="inline-flex min-h-9 items-center gap-1 rounded-pill px-2.5 font-medium text-text-2 transition-colors hover:bg-studio-well hover:text-text"
              >
                <BookmarkPlus size={13} aria-hidden="true" />
                <span>收进手记</span>
              </button>
              <button
                type="button"
                data-testid="selection-doubt-btn"
                onClick={() => {
                  onParkDoubt(anchor.text);
                  finishWithToast("已记为本课疑问");
                }}
                className="inline-flex min-h-9 items-center gap-1 rounded-pill px-2 font-medium text-text-2 transition-colors hover:bg-studio-well hover:text-text"
              >
                <HelpCircle size={13} aria-hidden="true" />
                <span>记疑问</span>
              </button>
            </>
          )}
        </div>
      ) : null}

      {/* In-Place Anchored 4-Angle Explanation Card (ZERO silent corner dumping!) */}
      {!disabled && anchor && cardOpen ? (
        <div
          role="dialog"
          aria-label="原地划词拆解卡片"
          data-testid="selection-explain-card"
          style={
            anchor.isTouch
              ? undefined
              : { top: `${clampedCardTop}px`, left: `${clampedCardLeft}px`, transform: "translateX(-50%)" }
          }
          className={`v19-elevated v20-ink-settle fixed z-50 max-h-[min(420px,calc(100dvh-120px))] w-[min(430px,calc(100vw-24px))] space-y-3 overflow-y-auto rounded-[14px] p-4 text-cap ${
            anchor.isTouch ? "inset-x-3 bottom-[calc(58px+env(safe-area-inset-bottom))]" : ""
          }`}
        >
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <strong className="font-serif text-ui text-text">
                  {explainReply?.term ?? `正在拆解「${anchor.text.slice(0, 16)}」…`}
                </strong>
                {explainReply ? (
                  <span className="rounded-pill bg-studio-well px-2 py-0.5 font-mono text-micro text-studio-pine">
                    {epistemicBadge}
                  </span>
                ) : null}
              </div>
              <p className="mt-0.5 truncate text-micro text-text-3">选句：{anchor.text}</p>
            </div>
            <button
              type="button"
              aria-label="关闭划词卡片"
              onClick={closeAll}
              className="inline-flex size-9 shrink-0 items-center justify-center rounded-pill text-text-3 hover:bg-studio-well hover:text-text max-sm:size-10"
            >
              <X size={14} aria-hidden="true" />
            </button>
          </div>

          {explaining ? (
            <div className="space-y-2 py-2">
              <div className="h-3.5 w-3/4 rounded bg-studio-well" />
              <div className="h-3.5 w-full rounded bg-studio-well" />
            </div>
          ) : explainReply ? (
            <>
              {explainReply.symbolicCheck ? (
                <p
                  data-epistemic="rule_verified"
                  className={`rounded-md px-2.5 py-1.5 font-mono text-micro ${
                    explainReply.symbolicCheck.status === "valid"
                      ? "bg-verified-soft text-verified"
                      : "bg-vermilion-wash text-vermilion"
                  }`}
                >
                  {explainReply.symbolicCheck.summary}
                </p>
              ) : null}

              <div role="tablist" aria-label="四维拆解视角" className="flex items-center gap-1">
                {(
                  [
                    { id: "plain", label: "白话" },
                    { id: "analogy", label: "类比" },
                    { id: "steps", label: "拆步" },
                    { id: "counter", label: "反例" },
                  ] as const
                ).map(item => (
                  <button
                    key={item.id}
                    type="button"
                    role="tab"
                    aria-selected={angle === item.id}
                    onClick={() => setAngle(item.id)}
                    className={`min-h-7 rounded-pill px-2.5 text-micro font-medium transition-colors ${
                      angle === item.id
                        ? "bg-studio-pine text-studio-on-pine"
                        : "bg-studio-well text-text-2 hover:text-text"
                    }`}
                  >
                    {item.label}
                  </button>
                ))}
              </div>

              <div
                data-epistemic={angle === "analogy" ? "speculative" : explainReply.epistemic}
                className="pl-3 font-serif text-ui leading-relaxed text-text"
              >
                <LearningProse text={explainReply.perspectives[angle]} />
              </div>

              {explainReply.citations && explainReply.citations.length > 0 ? (
                <p className="rounded bg-studio-well px-2.5 py-1.5 text-micro text-text-2">
                  出处：《{explainReply.citations[0]!.sourceTitle} · {explainReply.citations[0]!.heading}》
                </p>
              ) : null}

              <div className="v19-hair-t flex flex-wrap items-center justify-between gap-2 pt-2.5">
                {onSendToScratch ? (
                  <button
                    type="button"
                    onClick={() => {
                      onSendToScratch(anchor.text);
                      closeAll();
                    }}
                    className="inline-flex min-h-8 items-center gap-1 font-medium text-studio-pine hover:underline"
                  >
                    <Sigma size={12} aria-hidden="true" />
                    <span>送进活草稿验算 →</span>
                  </button>
                ) : (
                  <span />
                )}
                <div className="flex items-center gap-3">
                  <button
                    type="button"
                    onClick={() => {
                      onSaveNote(`【${explainReply.term}】${explainReply.perspectives.plain}`);
                      closeAll();
                    }}
                    className="font-semibold text-studio-pine hover:underline"
                  >
                    收进手记（工作舱立见）
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      onParkDoubt(anchor.text);
                      closeAll();
                    }}
                    className="text-text-3 hover:text-text"
                  >
                    记疑问
                  </button>
                </div>
              </div>
            </>
          ) : null}
        </div>
      ) : null}
    </>
  );

  return (
    <div
      ref={containerRef}
      onPointerDown={e => {
        lastPointerTypeRef.current = e.pointerType || "mouse";
      }}
    >
      {children}
      {portalTarget ? createPortal(overlays, portalTarget) : overlays}
    </div>
  );
}
