"use client";

import { useEffect, useMemo, useRef, useState, type FormEvent, type PointerEvent as ReactPointerEvent } from "react";
import {
  ArrowRight,
  BookOpen,
  Bookmark,
  BookmarkPlus,
  Camera,
  Check,
  Columns2,
  GripHorizontal,
  HelpCircle,
  MessageSquare,
  NotebookPen,
  Pin,
  Plus,
  Search,
  Send,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import { FREE_EXPLORE_MODULES } from "./free-explore-curriculum";
import type { StudioExplainReply } from "./studio-agent-service";
import type { StudioDogearPin, StudioNoteBlock } from "./studio-local-store";
import type { WorkbenchSubject } from "./workbench-contract";

export type StudioViewKey = "agent" | "today" | "explore" | "mindmap" | "workbench" | "review" | "library";

/* ============================================================================
 * 1. Universal Free Selection Float Bar (Registered [data-studio-selectable] only)
 * ============================================================================ */
export function UniversalSelectionToolbar({
  onExplain,
  onSendToAgent,
  onSaveNote,
  onParkQuestion,
  onPinDogear,
}: {
  onExplain: (text: string, sourceView: string) => void;
  onSendToAgent: (text: string) => void;
  onSaveNote: (text: string, sourceView: string) => void;
  onParkQuestion?: (text: string, sourceView: string) => void;
  onPinDogear: (text: string, sourceView: string) => void;
}) {
  const [sel, setSel] = useState<{ text: string; sourceView: string; x: number; y: number } | null>(null);

  useEffect(() => {
    function readSelection() {
      const s = window.getSelection();
      if (!s || s.isCollapsed || s.rangeCount === 0) {
        setSel(null);
        return;
      }
      const text = s.toString().trim();
      if (text.length < 2 || text.length > 360) {
        setSel(null);
        return;
      }
      const anchor = s.anchorNode;
      const el = anchor instanceof HTMLElement ? anchor : anchor?.parentElement ?? null;
      if (!el) {
        setSel(null);
        return;
      }
      // Never hijack text selection inside editable inputs / textareas / contentEditable
      if (el.closest("input, textarea, [contenteditable='true']")) {
        setSel(null);
        return;
      }
      const root = el.closest<HTMLElement>("[data-studio-selectable]");
      if (!root) {
        setSel(null);
        return;
      }
      const range = s.getRangeAt(0);
      const rect = range.getBoundingClientRect();
      if (!rect || (rect.width === 0 && rect.height === 0)) {
        setSel(null);
        return;
      }
      const clampedX = Math.max(150, Math.min(window.innerWidth - 150, rect.left + rect.width / 2));
      const clampedY = Math.max(64, rect.top - 10);
      setSel({
        text,
        sourceView: root.getAttribute("data-studio-selectable") ?? "explore",
        x: clampedX,
        y: clampedY,
      });
    }

    const onPointerUp = () => window.setTimeout(readSelection, 16);
    const onKeyUp = () => window.setTimeout(readSelection, 16);
    const onScroll = () => setSel(null);

    document.addEventListener("mouseup", onPointerUp);
    document.addEventListener("keyup", onKeyUp);
    window.addEventListener("scroll", onScroll, true);
    return () => {
      document.removeEventListener("mouseup", onPointerUp);
      document.removeEventListener("keyup", onKeyUp);
      window.removeEventListener("scroll", onScroll, true);
    };
  }, []);

  if (!sel) return null;

  return (
    <div
      role="toolbar"
      aria-label="全域划词工具条"
      data-testid="selection-float-bar"
      style={{ left: sel.x, top: sel.y }}
      className="studio-v11-float fixed z-50 flex -translate-x-1/2 -translate-y-full items-center gap-1 rounded-pill border border-line-strong px-2 py-1 shadow-float"
    >
      <button
        type="button"
        onMouseDown={e => e.preventDefault()}
        onClick={() => {
          onExplain(sel.text, sel.sourceView);
          setSel(null);
        }}
        className="inline-flex min-h-8 items-center gap-1 rounded-pill bg-studio-pine-soft px-2.5 text-cap font-semibold text-studio-pine hover:opacity-90"
      >
        <Sparkles size={12} aria-hidden="true" />
        <span>单独解释</span>
      </button>
      <button
        type="button"
        onMouseDown={e => e.preventDefault()}
        onClick={() => {
          onSendToAgent(`请针对我划选的这段话做深度拆解，并举一个反例：「${sel.text}」`);
          setSel(null);
        }}
        className="inline-flex min-h-8 items-center gap-1 rounded-pill px-2 text-cap font-medium text-text hover:bg-studio-well"
      >
        <MessageSquare size={12} aria-hidden="true" />
        <span>送 Agent</span>
      </button>
      <button
        type="button"
        onMouseDown={e => e.preventDefault()}
        onClick={() => {
          onSaveNote(sel.text, sel.sourceView);
          setSel(null);
        }}
        className="inline-flex min-h-8 items-center gap-1 rounded-pill px-2 text-cap font-medium text-text hover:bg-studio-well"
      >
        <BookmarkPlus size={12} aria-hidden="true" />
        <span>收笔记</span>
      </button>
      {onParkQuestion ? (
        <button
          type="button"
          data-testid="selection-park-doubt-btn"
          onMouseDown={e => e.preventDefault()}
          onClick={() => {
            onParkQuestion(sel.text, sel.sourceView);
            setSel(null);
          }}
          className="inline-flex min-h-8 items-center gap-1 rounded-pill px-2 text-cap font-medium text-ocr-uncertain hover:bg-ocr-uncertain-soft"
        >
          <HelpCircle size={12} aria-hidden="true" />
          <span>记疑</span>
        </button>
      ) : null}
      <button
        type="button"
        onMouseDown={e => e.preventDefault()}
        onClick={() => {
          onPinDogear(sel.text, sel.sourceView);
          setSel(null);
        }}
        className="inline-flex min-h-8 items-center gap-1 rounded-pill px-2 text-cap font-medium text-text hover:bg-studio-well"
      >
        <Pin size={12} aria-hidden="true" />
        <span>折耳</span>
      </button>
    </div>
  );
}

/* ============================================================================
 * 2. Draggable 4-Perspective Explainer Card (白话 | 类比 | 拆步 | 反例)
 * ============================================================================ */
export function ExplainPassageCard({
  loading,
  data,
  sourceQuote,
  onClose,
  onFollowUp,
  onSendToAgent,
  onSaveNote,
  onPinDogear,
}: {
  loading: boolean;
  data: StudioExplainReply | null;
  sourceQuote: string;
  onClose: () => void;
  onFollowUp: (question: string) => void;
  onSendToAgent: (prompt: string) => void;
  onSaveNote: (cue: string, body: string) => void;
  onPinDogear: (title: string, excerpt: string) => void;
}) {
  const [dim, setDim] = useState<"plain" | "analogy" | "steps" | "counter">("plain");
  const [followInput, setFollowInput] = useState("");
  const [pos, setPos] = useState({ x: 24, y: 78 });
  const dragRef = useRef<{ startX: number; startY: number; origX: number; origY: number } | null>(null);

  useEffect(() => {
    setDim("plain");
    if (typeof window !== "undefined") {
      setPos({
        x: Math.max(12, Math.min(window.innerWidth - 384, window.innerWidth - 404)),
        y: 78,
      });
    }
  }, [sourceQuote]);

  if (!loading && !data) return null;

  function onDragStart(e: ReactPointerEvent<HTMLDivElement>) {
    if ((e.target as HTMLElement).closest("button")) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    dragRef.current = { startX: e.clientX, startY: e.clientY, origX: pos.x, origY: pos.y };
  }

  function onDragMove(e: ReactPointerEvent<HTMLDivElement>) {
    if (!dragRef.current) return;
    const dx = e.clientX - dragRef.current.startX;
    const dy = e.clientY - dragRef.current.startY;
    setPos({
      x: Math.max(8, Math.min(window.innerWidth - 340, dragRef.current.origX + dx)),
      y: Math.max(58, Math.min(window.innerHeight - 160, dragRef.current.origY + dy)),
    });
  }

  function onDragEnd() {
    dragRef.current = null;
  }

  function handleFollowSubmit(e: FormEvent) {
    e.preventDefault();
    const q = followInput.trim();
    if (!q || loading) return;
    setFollowInput("");
    onFollowUp(q);
  }

  return (
    <aside
      data-testid="explain-passage-card"
      role="region"
      aria-label="四维独立解释卡"
      style={{ left: pos.x, top: pos.y }}
      className="studio-v11-float fixed z-50 flex w-[min(372px,calc(100vw-24px))] max-h-[78dvh] flex-col overflow-hidden rounded-panel"
    >
      {/* Draggable Handle Header */}
      <div
        onPointerDown={onDragStart}
        onPointerMove={onDragMove}
        onPointerUp={onDragEnd}
        onPointerCancel={onDragEnd}
        className="flex cursor-move select-none items-center justify-between gap-2 border-b border-line px-4 py-2.5 touch-none"
      >
        <span className="inline-flex min-w-0 items-center gap-1.5 text-ui font-semibold text-text">
          <GripHorizontal size={14} aria-hidden="true" className="shrink-0 text-text-3" />
          <span className="truncate">{data?.term ?? "四维解释中…"}</span>
        </span>
        <button
          type="button"
          onClick={onClose}
          aria-label="关闭解释卡"
          className="inline-flex min-h-7 min-w-7 items-center justify-center rounded-pill text-text-2 hover:bg-studio-well hover:text-text"
        >
          <X size={14} aria-hidden="true" />
        </button>
      </div>

      {/* 4 Perspective Switcher */}
      <div className="border-b border-line px-3 py-2">
        <div role="tablist" aria-label="解释视角" className="studio-v11-lens grid grid-cols-4 gap-1 rounded-pill p-0.5">
          {(
            [
              { id: "plain", label: "白话" },
              { id: "analogy", label: "类比" },
              { id: "steps", label: "拆步" },
              { id: "counter", label: "反例" },
            ] as const
          ).map(t => (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={dim === t.id}
              onClick={() => setDim(t.id)}
              className={`min-h-8 rounded-pill text-cap font-medium ${
                dim === t.id
                  ? "studio-v11-lens-active font-semibold text-studio-pine"
                  : "text-text-2 hover:text-text"
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
      </div>

      {/* Content */}
      <div className="flex-1 space-y-2.5 overflow-y-auto px-4 py-3 font-serif text-read leading-[1.72] text-text">
        {loading && !data ? (
          <p className="font-sans text-ui-lg text-text-2">正在按四种视角拆解这段内容…</p>
        ) : data ? (
          <>
            <p className="whitespace-pre-line">{data.perspectives[dim]}</p>
            {data.citations && data.citations.length > 0 ? (
              <div
                data-testid="explain-citations"
                className="studio-v16-fold space-y-1 border-l-2 border-l-studio-pine p-2.5 font-sans text-cap text-text"
              >
                {data.citations.map((cit, idx) => (
                  <p key={`${cit.sourceTitle}-${idx}`} className="leading-relaxed">
                    <strong className="font-semibold text-studio-pine">
                      {cit.origin === "textbook" ? "引自课程原典" : "引自你上传的"}《{cit.sourceTitle}》：
                    </strong>
                    <span className="text-text-2">{cit.excerpt}</span>
                  </p>
                ))}
              </div>
            ) : null}
            {data.followUpAnswer ? (
              <div className="studio-v16-fold border-l-2 border-l-studio-pine p-2.5 font-sans text-ui-lg leading-relaxed text-text">
                <strong className="block text-cap font-semibold text-studio-pine">追问回复</strong>
                <p className="mt-1">{data.followUpAnswer}</p>
              </div>
            ) : null}
          </>
        ) : null}
      </div>

      {/* Micro Follow-Up & Actions */}
      {data ? (
        <div className="space-y-2 border-t border-line px-3.5 py-2.5">
          <form onSubmit={handleFollowSubmit} className="flex items-center gap-1.5">
            <input
              type="text"
              value={followInput}
              onChange={e => setFollowInput(e.target.value)}
              placeholder="针对这张卡再追问一句…"
              aria-label="解释卡追问"
              className="min-h-8 flex-1 rounded-pill border border-line bg-surface px-3 text-ui text-text focus-visible:outline-2 focus-visible:outline-focus-ring"
            />
            <button
              type="submit"
              disabled={loading || !followInput.trim()}
              aria-label="发送解释卡追问"
              className="keycap-ink inline-flex min-h-8 min-w-8 items-center justify-center rounded-pill disabled:opacity-45"
            >
              <Send size={13} aria-hidden="true" />
            </button>
          </form>
          <div className="flex flex-wrap items-center justify-between gap-1.5">
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => {
                  onSendToAgent(`继续深入聊一下「${data.term}」：${data.perspectives.plain}`);
                  onClose();
                }}
                className="studio-v11-keycap rounded-pill px-2.5 py-1 text-cap font-medium text-text hover:text-studio-pine"
              >
                送 Agent
              </button>
              <button
                type="button"
                onClick={() => onSaveNote(data.term, data.perspectives[dim])}
                className="studio-v11-keycap rounded-pill px-2.5 py-1 text-cap font-medium text-text hover:text-studio-pine"
              >
                收笔记
              </button>
              <button
                type="button"
                onClick={() => onPinDogear(data.term, data.perspectives.plain)}
                className="studio-v11-keycap rounded-pill px-2.5 py-1 text-cap font-medium text-text hover:text-studio-pine"
              >
                贴折耳
              </button>
            </div>
            <span className="text-cap text-text-3">可拖动顶条</span>
          </div>
        </div>
      ) : null}
    </aside>
  );
}

/* ============================================================================
 * 3. Quiet Right-Edge Dog-Ear Reference Rail (Desktop >= 1280px)
 * ============================================================================ */
export function StudioDogearRail({
  pins,
  notesCount,
  onOpenNotes,
  onJumpToModule,
  onSendPinToAgent,
  onRemovePin,
}: {
  pins: readonly StudioDogearPin[];
  notesCount: number;
  onOpenNotes: () => void;
  onJumpToModule: (moduleId: string) => void;
  onSendPinToAgent: (pin: StudioDogearPin) => void;
  onRemovePin: (id: string) => void;
}) {
  const [openPinId, setOpenPinId] = useState<string | null>(null);
  const activePin = pins.find(p => p.id === openPinId) ?? null;

  return (
    <aside
      aria-label="右缘参考折耳与自由笔记"
      className="pointer-events-none fixed right-0 top-[96px] z-20 hidden flex-col items-end gap-1.5 2xl:flex"
    >
      <button
        type="button"
        data-testid="dogear-notes-trigger"
        onClick={onOpenNotes}
        className="pointer-events-auto inline-flex min-h-9 items-center gap-1.5 rounded-l-ctl border border-r-0 border-line bg-surface/95 px-2.5 text-cap font-medium text-text shadow-studio-card transition-transform hover:-translate-x-0.5 hover:border-studio-pine-border hover:text-studio-pine focus-visible:outline-2 focus-visible:outline-focus-ring"
      >
        <NotebookPen size={13} aria-hidden="true" />
        <span>笔记</span>
        <span className="font-mono text-[11px] tabular-nums text-text-3">{notesCount}</span>
      </button>

      {pins.slice(0, 4).map(pin => {
        const active = openPinId === pin.id;
        return (
          <button
            key={pin.id}
            type="button"
            onClick={() => setOpenPinId(active ? null : pin.id)}
            title={pin.title}
            className={`pointer-events-auto inline-flex min-h-8 max-w-[112px] items-center gap-1 rounded-l-ctl border border-r-0 px-2.5 text-cap font-medium shadow-card transition-transform hover:-translate-x-0.5 focus-visible:outline-2 focus-visible:outline-focus-ring ${
              active
                ? "border-studio-pine-border bg-studio-pine-soft text-studio-pine"
                : "border-line bg-surface/90 text-text-2 hover:text-text"
            }`}
          >
            <Bookmark size={11} aria-hidden="true" className="shrink-0" />
            <span className="truncate">{pin.title}</span>
          </button>
        );
      })}

      {activePin ? (
        <div
          role="region"
          aria-label={`折耳详情：${activePin.title}`}
          className="studio-v11-float pointer-events-auto mr-2 mt-1 w-72 rounded-panel p-4"
        >
          <div className="flex items-center justify-between gap-2">
            <strong className="text-ui-lg font-semibold text-text">{activePin.title}</strong>
            <button
              type="button"
              aria-label="关闭折耳"
              onClick={() => setOpenPinId(null)}
              className="rounded-pill p-1 text-text-2 hover:bg-studio-well"
            >
              <X size={13} aria-hidden="true" />
            </button>
          </div>
          <p className="mt-1.5 font-serif text-ui-lg leading-relaxed text-text-2">{activePin.excerpt}</p>
          <div className="mt-3 flex flex-wrap items-center justify-between gap-1.5 border-t border-line pt-2.5">
            <div className="flex items-center gap-1.5">
              {activePin.moduleId ? (
                <button
                  type="button"
                  onClick={() => {
                    onJumpToModule(activePin.moduleId!);
                    setOpenPinId(null);
                  }}
                  className="studio-v11-keycap rounded-pill px-2.5 py-1 text-cap font-medium text-text hover:text-studio-pine"
                >
                  回原讲义
                </button>
              ) : null}
              <button
                type="button"
                onClick={() => {
                  onSendPinToAgent(activePin);
                  setOpenPinId(null);
                }}
                className="rounded-pill bg-studio-pine-soft px-2.5 py-1 text-cap font-medium text-studio-pine"
              >
                问 Agent
              </button>
            </div>
            <button
              type="button"
              aria-label="移除折耳"
              onClick={() => {
                onRemovePin(activePin.id);
                setOpenPinId(null);
              }}
              className="rounded-pill p-1 text-text-3 hover:bg-studio-well hover:text-text"
            >
              <Trash2 size={13} aria-hidden="true" />
            </button>
          </div>
        </div>
      ) : null}
    </aside>
  );
}

/* ============================================================================
 * 4. Multi-Persona Free Notes Drawer (Outline / Cornell + Dual-Ink Sovereignty)
 * ============================================================================ */
export function StudioNotesDrawer({
  open,
  layout,
  notes,
  onClose,
  onChangeLayout,
  onOpenSketchStudio,
  onAddNote,
  onInternalizeNote,
  onDeleteNote,
}: {
  open: boolean;
  layout: "outline" | "cornell" | "sketch";
  notes: readonly StudioNoteBlock[];
  onClose: () => void;
  onChangeLayout: (layout: "outline" | "cornell" | "sketch") => void;
  onOpenSketchStudio?: () => void;
  onAddNote: (cue: string, body: string) => void;
  onInternalizeNote: (id: string) => void;
  onDeleteNote: (id: string) => void;
}) {
  const [cue, setCue] = useState("");
  const [body, setBody] = useState("");

  if (!open) return null;

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!body.trim()) return;
    onAddNote(cue.trim() || "随手笔记", body.trim());
    setCue("");
    setBody("");
  }

  return (
    <div
      data-testid="studio-notes-drawer"
      role="dialog"
      aria-modal="true"
      aria-labelledby="studio-notes-title"
      className="fixed inset-0 z-50 flex justify-end"
    >
      <button
        type="button"
        aria-label="关闭自由笔记"
        onClick={onClose}
        className="fixed inset-0 border-0 bg-ink/25"
      />
      <div className="relative z-10 flex h-full w-full max-w-[460px] flex-col border-l border-line bg-studio-paper shadow-overlay">
        <div className="flex items-center justify-between gap-2 border-b border-line bg-surface px-5 py-3.5">
          <div>
            <h2 id="studio-notes-title" className="font-serif text-[19px] font-semibold text-text">
              自由笔记 · 双墨主权
            </h2>
            <p className="text-cap text-text-3">深墨是你自己的表达 · 青墨是 AI 摘录（可一键内化）</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭笔记抽屉"
            className="inline-flex min-h-9 min-w-9 items-center justify-center rounded-md text-text-2 hover:bg-studio-well hover:text-text"
          >
            <X size={16} aria-hidden="true" />
          </button>
        </div>

        {/* Layout Switcher */}
        <div className="flex items-center justify-between gap-2 border-b border-line px-5 py-2.5">
          <div role="group" aria-label="笔记排版风格" className="studio-v11-lens inline-flex gap-1 rounded-pill p-0.5">
            {(
              [
                { id: "outline", label: "大纲流" },
                { id: "cornell", label: "康奈尔问答" },
              ] as const
            ).map(opt => (
              <button
                key={opt.id}
                type="button"
                aria-pressed={layout === opt.id}
                onClick={() => onChangeLayout(opt.id)}
                className={`min-h-8 rounded-pill px-3 text-cap font-medium ${
                  layout === opt.id ? "studio-v11-lens-active text-studio-pine font-semibold" : "text-text-2 hover:text-text"
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
          <div className="flex items-center gap-2">
            {onOpenSketchStudio ? (
              <button
                type="button"
                onClick={() => {
                  onChangeLayout("sketch");
                  onOpenSketchStudio();
                  onClose();
                }}
                className="rounded-pill bg-studio-pine-soft px-3 py-1 text-cap font-medium text-studio-pine hover:opacity-90"
              >
                打开矢量画板 →
              </button>
            ) : null}
            <span className="font-mono text-cap tabular-nums text-text-3">{notes.length} 条</span>
          </div>
        </div>

        {/* Notes List */}
        <div className="flex-1 space-y-3 overflow-y-auto p-5">
          {notes.map(note => (
            <article
              key={note.id}
              className={`rounded-ctl p-3.5 ${
                note.author === "ai"
                  ? "studio-v16-fold border-l-2 border-l-studio-pine"
                  : "studio-v11-sheet"
              }`}
            >
              {layout === "cornell" ? (
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-[118px_minmax(0,1fr)]">
                  <div className="border-b border-line pb-1.5 text-ui font-semibold text-studio-pine sm:border-b-0 sm:border-r sm:pb-0 sm:pr-2.5">
                    {note.cue}
                  </div>
                  <p className="font-serif text-read leading-relaxed text-text">{note.body}</p>
                </div>
              ) : (
                <>
                  <div className="flex items-center justify-between gap-2">
                    <strong className="text-ui-lg font-semibold text-text">{note.cue}</strong>
                    <span className="text-cap text-text-3">
                      {note.author === "ai" ? "AI 摘录" : "我的表达"}
                    </span>
                  </div>
                  <p className="mt-1.5 font-serif text-read leading-relaxed text-text">{note.body}</p>
                </>
              )}
              <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 border-t border-line pt-2 text-cap text-text-3">
                <span>{note.sourceLabel ?? "自由研学"}</span>
                <div className="flex items-center gap-2">
                  {note.author === "ai" ? (
                    <button
                      type="button"
                      onClick={() => onInternalizeNote(note.id)}
                      className="studio-v11-keycap inline-flex items-center gap-1 rounded-pill px-2.5 py-0.5 text-cap font-medium text-studio-pine"
                    >
                      <Check size={11} aria-hidden="true" />
                      <span>转为我的表达</span>
                    </button>
                  ) : null}
                  <button
                    type="button"
                    aria-label="删除这条笔记"
                    onClick={() => onDeleteNote(note.id)}
                    className="rounded-pill p-1 hover:bg-studio-well hover:text-text"
                  >
                    <Trash2 size={12} aria-hidden="true" />
                  </button>
                </div>
              </div>
            </article>
          ))}
        </div>

        {/* Add Note Form */}
        <form onSubmit={handleSubmit} className="space-y-2 border-t border-line bg-surface p-4">
          <input
            type="text"
            value={cue}
            onChange={e => setCue(e.target.value)}
            placeholder="关键词 / 康奈尔提示线索（可选）"
            aria-label="笔记关键词"
            className="min-h-9 w-full rounded-ctl border border-line bg-studio-paper px-3 text-ui text-text focus-visible:outline-2 focus-visible:outline-focus-ring"
          />
          <textarea
            rows={2}
            value={body}
            onChange={e => setBody(e.target.value)}
            placeholder="用自己的话记下这一步的关键条件或易错点…"
            aria-label="新笔记正文"
            className="w-full resize-none rounded-ctl border border-line bg-studio-paper p-2.5 font-serif text-read text-text focus-visible:outline-2 focus-visible:outline-focus-ring"
          />
          <div className="flex justify-end">
            <button
              type="submit"
              disabled={!body.trim()}
              className="keycap-ink inline-flex min-h-9 items-center gap-1.5 rounded-pill px-4 text-ui font-medium disabled:opacity-45"
            >
              <Plus size={14} aria-hidden="true" />
              <span>记为我的笔记</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

/* ============================================================================
 * 5. Command Palette (⌘K / Ctrl+K) — Zero-Friction Studio Navigation
 * ============================================================================ */
export type CommandPaletteItem = Readonly<{
  id: string;
  group: string;
  label: string;
  hint: string;
  run: () => void;
}>;

export function StudioCommandPalette({
  open,
  onClose,
  onNavigate,
  onOpenExploreModule,
  onOpenExploreSubview,
  onLaunchSubject,
  onOpenSplitPreset,
  onOpenCapture,
  onOpenNotes,
}: {
  open: boolean;
  onClose: () => void;
  onNavigate: (view: StudioViewKey) => void;
  onOpenExploreModule: (moduleId: string) => void;
  onOpenExploreSubview?: (subview: "read" | "mindmap" | "media" | "notes") => void;
  onLaunchSubject: (subject: WorkbenchSubject) => void;
  onOpenSplitPreset: (left: StudioViewKey, right: StudioViewKey) => void;
  onOpenCapture: () => void;
  onOpenNotes: () => void;
}) {
  const [query, setQuery] = useState("");
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (open) {
      setQuery("");
      window.requestAnimationFrame(() => inputRef.current?.focus());
    }
  }, [open]);

  const items: CommandPaletteItem[] = useMemo(
    () => [
      { id: "v-agent", group: "日常学习流", label: "回到日常 · Agent 主流（跨课温故 · 今日主线 · 随手问验）", hint: "日常流", run: () => onNavigate("agent") },
      { id: "v-review", group: "日常学习流", label: "展开日常温故轻辨卡（3 分钟不催促）", hint: "温故热身", run: () => onNavigate("review") },
      { id: "v-mindmap", group: "专门学习", label: "专门学习 · 脉络（交互导图 / 因果架构）", hint: "脉络", run: () => onNavigate("mindmap") },
      { id: "v-explore", group: "专门学习", label: "专门学习 · 精学（互动讲义 · 任意主题 · 网课录音）", hint: "精学", run: () => onNavigate("explore") },
      ...(onOpenExploreSubview
        ? [
            { id: "ex-media", group: "专门学习", label: "专门学习 · 网课板书精析与课堂现场录音", hint: "网课录音", run: () => onOpenExploreSubview("media") },
            { id: "ex-sketch", group: "专门学习", label: "专门学习 · 双墨笔记与矢量手写画板", hint: "资料手记", run: () => onOpenExploreSubview("notes") },
          ]
        : []),
      { id: "v-workbench", group: "专门学习", label: "专门学习 · 做题台（284 题真实规则核对）", hint: "做题", run: () => onNavigate("workbench") },
      { id: "v-library", group: "专门学习", label: "专门学习 · 资料手记（原题讲义 + 双墨画板）", hint: "资料手记", run: () => onNavigate("library") },

      { id: "sp-ex-wb", group: "自由双槽分栏", label: "分栏：左精学讲义 × 右做题台", hint: "边读边练", run: () => onOpenSplitPreset("explore", "workbench") },
      { id: "sp-wb-ag", group: "自由双槽分栏", label: "分栏：左做题台 × 右伴学 Agent", hint: "防剧透伴学", run: () => onOpenSplitPreset("workbench", "agent") },
      { id: "sp-ex-ag", group: "自由双槽分栏", label: "分栏：左精学讲义 × 右伴学 Agent", hint: "深挖原理", run: () => onOpenSplitPreset("explore", "agent") },
      { id: "sp-lib-wb", group: "自由双槽分栏", label: "分栏：左资料手记 × 右做题台", hint: "对照真题", run: () => onOpenSplitPreset("library", "workbench") },

      { id: "sub-lf1", group: "直接抽真题（284 题库）", label: "高数 · 有理分式去心约分极限（176 变式）", hint: "LF1", run: () => onLaunchSubject("math_lf1") },
      { id: "sub-lf2", group: "直接抽真题（284 题库）", label: "高数 · 洛必达条件判别与二阶极限（48 变式）", hint: "LF2", run: () => onLaunchSubject("math_lf2") },
      { id: "sub-lf3", group: "直接抽真题（284 题库）", label: "高数 · 根式有理化 0/0 极限（36 变式）", hint: "LF3", run: () => onLaunchSubject("math_lf3") },
      { id: "sub-408p", group: "直接抽真题（284 题库）", label: "408 · 两级页表与快表 LRU 轨迹（12 变式）", hint: "OS", run: () => onLaunchSubject("cs408_pages") },
      { id: "sub-408t", group: "直接抽真题（284 题库）", label: "408 · TCP Reno / NewReno 拥塞控制（12 变式）", hint: "Net", run: () => onLaunchSubject("cs408_tcp") },

      ...FREE_EXPLORE_MODULES.map(m => ({
        id: `mod-${m.id}`,
        group: "专门学习精读专题",
        label: `${m.courseLabel} · ${m.title}`,
        hint: "讲义 + 探针",
        run: () => onOpenExploreModule(m.id),
      })),

      { id: "tool-cap", group: "常用工具", label: "拍题 / 粘贴题目进入做题台", hint: "Ctrl+V", run: onOpenCapture },
      { id: "tool-notes", group: "常用工具", label: "打开随手笔记抽屉（大纲 / 康奈尔）", hint: "双墨手记", run: onOpenNotes },
    ],
    [onNavigate, onOpenExploreModule, onOpenExploreSubview, onLaunchSubject, onOpenSplitPreset, onOpenCapture, onOpenNotes],
  );

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return items;
    return items.filter(
      it => it.label.toLowerCase().includes(q) || it.group.toLowerCase().includes(q) || it.hint.toLowerCase().includes(q),
    );
  }, [items, query]);

  if (!open) return null;

  return (
    <div
      data-testid="studio-command-palette"
      role="dialog"
      aria-modal="true"
      aria-label="快捷跳转与命令面板"
      className="fixed inset-0 z-50 flex items-start justify-center px-4 pt-[10vh]"
    >
      <button
        type="button"
        aria-label="关闭命令面板"
        onClick={onClose}
        className="fixed inset-0 border-0 bg-ink/25"
      />
      <div className="studio-v11-float relative z-10 w-full max-w-[560px] overflow-hidden rounded-panel">
        <div className="flex items-center gap-2.5 border-b border-line px-4 py-3">
          <Search size={16} aria-hidden="true" className="shrink-0 text-text-3" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={e => setQuery(e.target.value)}
            onKeyDown={e => {
              if (e.key === "Escape") {
                e.preventDefault();
                onClose();
              } else if (e.key === "Enter" && filtered[0]) {
                e.preventDefault();
                filtered[0].run();
                onClose();
              }
            }}
            placeholder="搜页面、分栏组合、高数 / 408 题型或讲义专题…"
            aria-label="搜索命令或学习专题"
            className="w-full rounded-ctl bg-transparent px-1 py-0.5 text-read text-text placeholder:text-text-3 focus-visible:outline-2 focus-visible:outline-focus-ring"
          />
          <button
            type="button"
            onClick={onClose}
            className="studio-v11-keycap rounded-pill px-2.5 py-0.5 font-mono text-cap text-text-2 hover:text-text"
          >
            Esc
          </button>
        </div>

        <div className="max-h-[56vh] overflow-y-auto p-2">
          {filtered.length === 0 ? (
            <p className="px-3 py-6 text-center text-ui-lg text-text-2">没有找到匹配项，试试输入“分栏”“洛必达”或“408”。</p>
          ) : (
            filtered.map(item => (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  item.run();
                  onClose();
                }}
                className="flex min-h-10 w-full items-center justify-between gap-3 rounded-ctl px-3 py-2 text-left transition-colors hover:bg-studio-well focus-visible:outline-2 focus-visible:outline-focus-ring"
              >
                <span className="inline-flex min-w-0 items-center gap-2">
                  {item.group === "自由双槽分栏" ? (
                    <Columns2 size={14} aria-hidden="true" className="shrink-0 text-studio-pine" />
                  ) : item.id === "tool-cap" ? (
                    <Camera size={14} aria-hidden="true" className="shrink-0 text-text-2" />
                  ) : item.group === "专门学习精读专题" ? (
                    <BookOpen size={14} aria-hidden="true" className="shrink-0 text-studio-pine" />
                  ) : (
                    <ArrowRight size={14} aria-hidden="true" className="shrink-0 text-text-3" />
                  )}
                  <span className="truncate text-ui-lg font-medium text-text">{item.label}</span>
                </span>
                <span className="shrink-0 rounded-pill bg-studio-well px-2.5 py-0.5 text-cap text-text-2">
                  {item.hint}
                </span>
              </button>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
