"use client";

import { useEffect, useRef, useState, type FormEvent, type PointerEvent as ReactPointerEvent } from "react";
import {
  BookmarkPlus,
  Check,
  Eraser,
  PenTool,
  Plus,
  Trash2,
  Undo2,
} from "lucide-react";
import type { StudioNoteBlock } from "./studio-local-store";

type StrokePoint = Readonly<{ x: number; y: number }>;
type InkChoiceId = "ink" | "pine" | "ochre";
type VectorStroke = Readonly<{
  color: InkChoiceId;
  width: number;
  points: readonly StrokePoint[];
}>;

const INK_CHOICES: readonly { id: InkChoiceId; label: string; tokenVar: string }[] = [
  { id: "ink", label: "深墨", tokenVar: "--color-ink" },
  { id: "pine", label: "青墨", tokenVar: "--color-studio-pine" },
  { id: "ochre", label: "批注赭", tokenVar: "--color-ocr-uncertain" },
];

function resolveCanvasToken(el: HTMLElement, tokenVar: string, fallback: string): string {
  if (typeof window === "undefined") return fallback;
  const val = window.getComputedStyle(el).getPropertyValue(tokenVar).trim();
  return val || fallback;
}

export type StudioSketchNotesProps = {
  layout: "outline" | "cornell" | "sketch";
  notes: readonly StudioNoteBlock[];
  onChangeLayout: (layout: "outline" | "cornell" | "sketch") => void;
  onAddNote: (cue: string, body: string) => void;
  onInternalizeNote: (id: string) => void;
  onDeleteNote: (id: string) => void;
};

/**
 * Full-Page Multi-Persona Free Notes & Vector Sketchpad Studio (V10.9 elevated to V11 Ceramic Paper).
 * - Outline Flow | Cornell Cue-Answer | HiDPI Pointer-Capture Vector Sketchpad.
 * - Preserves Dual-Ink Sovereignty: Human dark ink vs AI pine-teal excerpt with 1-click internalization.
 */
export function StudioSketchNotes({
  layout,
  notes,
  onChangeLayout,
  onAddNote,
  onInternalizeNote,
  onDeleteNote,
}: StudioSketchNotesProps) {
  const [cue, setCue] = useState("");
  const [body, setBody] = useState("");
  const [filter, setFilter] = useState("");

  // Vector Sketchpad state
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [inkColor, setInkColor] = useState<InkChoiceId>("ink");
  const [strokeWidth, setStrokeWidth] = useState<2 | 4>(2);
  const [strokes, setStrokes] = useState<VectorStroke[]>([]);
  const activeStrokeRef = useRef<StrokePoint[] | null>(null);
  const [sketchCaption, setSketchCaption] = useState("");

  useEffect(() => {
    if (layout !== "sketch") return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const w = canvas.clientWidth || 720;
    const h = canvas.clientHeight || 360;
    if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);

    // Theme-aware subtle dot-grid inside canvas (adapts cleanly to Light & Dark modes)
    const dotBase = resolveCanvasToken(canvas, "--color-line-strong", "#8C867B");
    ctx.save();
    ctx.globalAlpha = 0.28;
    ctx.fillStyle = dotBase;
    for (let y = 20; y < h; y += 22) {
      for (let x = 20; x < w; x += 22) {
        ctx.fillRect(x, y, 1.3, 1.3);
      }
    }
    ctx.restore();

    for (const s of strokes) {
      if (s.points.length < 2) continue;
      const spec = INK_CHOICES.find(c => c.id === s.color) ?? INK_CHOICES[0]!;
      ctx.beginPath();
      ctx.strokeStyle = resolveCanvasToken(canvas, spec.tokenVar, "#1F1E1B");
      ctx.lineWidth = s.width;
      ctx.lineCap = "round";
      ctx.lineJoin = "round";
      ctx.moveTo(s.points[0]!.x, s.points[0]!.y);
      for (let i = 1; i < s.points.length; i++) {
        ctx.lineTo(s.points[i]!.x, s.points[i]!.y);
      }
      ctx.stroke();
    }
  }, [layout, strokes]);

  function canvasPoint(e: ReactPointerEvent<HTMLCanvasElement>): StrokePoint {
    const rect = e.currentTarget.getBoundingClientRect();
    return { x: e.clientX - rect.left, y: e.clientY - rect.top };
  }

  function handlePointerDown(e: ReactPointerEvent<HTMLCanvasElement>) {
    e.currentTarget.setPointerCapture(e.pointerId);
    const pt = canvasPoint(e);
    activeStrokeRef.current = [pt];
  }

  function handlePointerMove(e: ReactPointerEvent<HTMLCanvasElement>) {
    if (!activeStrokeRef.current) return;
    const pt = canvasPoint(e);
    const pts = activeStrokeRef.current;
    const prev = pts[pts.length - 1]!;
    pts.push(pt);
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");
    if (canvas && ctx) {
      const spec = INK_CHOICES.find(c => c.id === inkColor) ?? INK_CHOICES[0]!;
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.beginPath();
      ctx.strokeStyle = resolveCanvasToken(canvas, spec.tokenVar, "#1F1E1B");
      ctx.lineWidth = strokeWidth;
      ctx.lineCap = "round";
      ctx.lineJoin = "round";
      ctx.moveTo(prev.x, prev.y);
      ctx.lineTo(pt.x, pt.y);
      ctx.stroke();
    }
  }

  function handlePointerUp() {
    if (activeStrokeRef.current && activeStrokeRef.current.length >= 2) {
      const finished: VectorStroke = {
        color: inkColor,
        width: strokeWidth,
        points: [...activeStrokeRef.current],
      };
      setStrokes(prev => [...prev, finished]);
    }
    activeStrokeRef.current = null;
  }

  function handleAddSubmit(e: FormEvent) {
    e.preventDefault();
    if (!body.trim()) return;
    onAddNote(cue.trim() || "自由研学笔记", body.trim());
    setCue("");
    setBody("");
  }

  const visibleNotes = notes.filter(n => {
    const q = filter.trim().toLowerCase();
    if (!q) return true;
    return n.cue.toLowerCase().includes(q) || n.body.toLowerCase().includes(q);
  });

  return (
    <div data-testid="studio-sketch-notes" className="space-y-4">
      {/* Mode bar */}
      <div className="studio-v11-sheet flex flex-wrap items-center justify-between gap-2 rounded-panel px-4 py-3">
        <div role="tablist" aria-label="自由笔记形态" className="studio-v11-lens inline-flex gap-1 rounded-pill p-1">
          {(
            [
              { id: "outline", label: "大纲流" },
              { id: "cornell", label: "康奈尔问答" },
              { id: "sketch", label: "矢量手写画板" },
            ] as const
          ).map(opt => (
            <button
              key={opt.id}
              type="button"
              role="tab"
              aria-selected={layout === opt.id}
              onClick={() => onChangeLayout(opt.id)}
              className={`min-h-8 rounded-pill px-3.5 text-ui font-medium ${
                layout === opt.id ? "studio-v11-lens-active font-semibold text-studio-pine" : "text-text-2 hover:text-text"
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2 text-cap text-text-2">
          <span>深墨是你的理解 · 青墨是 AI 摘录</span>
          <span className="font-mono tabular-nums text-text-3">{notes.length} 条</span>
        </div>
      </div>

      {layout === "sketch" ? (
        <div className="desk-mat">
        <article className="studio-v11-sheet space-y-3 rounded-[17px] p-4 sm:p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 text-ui-lg font-semibold text-text">
                <PenTool size={14} aria-hidden="true" className="text-studio-pine" />
                <span>纸感矢量草稿画板</span>
              </span>
              <div className="studio-v11-lens inline-flex items-center gap-1 rounded-pill p-1">
                {INK_CHOICES.map(ch => (
                  <button
                    key={ch.id}
                    type="button"
                    aria-pressed={inkColor === ch.id}
                    onClick={() => setInkColor(ch.id)}
                    className={`min-h-7 rounded-pill px-2.5 text-cap font-medium ${
                      inkColor === ch.id ? "studio-v11-lens-active font-semibold text-text" : "text-text-2"
                    }`}
                  >
                    {ch.label}
                  </button>
                ))}
              </div>
              <button
                type="button"
                onClick={() => setStrokeWidth(w => (w === 2 ? 4 : 2))}
                className="studio-v11-keycap min-h-8 rounded-pill px-3 text-cap font-medium text-text-2 hover:text-text"
              >
                笔锋：{strokeWidth === 2 ? "细" : "中"}
              </button>
            </div>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                disabled={strokes.length === 0}
                onClick={() => setStrokes(prev => prev.slice(0, -1))}
                className="studio-v11-keycap inline-flex min-h-8 items-center gap-1 rounded-pill px-3 text-cap font-medium text-text-2 hover:text-text disabled:opacity-40"
              >
                <Undo2 size={13} aria-hidden="true" />
                <span>撤销一笔</span>
              </button>
              <button
                type="button"
                disabled={strokes.length === 0}
                onClick={() => setStrokes([])}
                className="studio-v11-keycap inline-flex min-h-8 items-center gap-1 rounded-pill px-3 text-cap font-medium text-text-2 hover:text-text disabled:opacity-40"
              >
                <Eraser size={13} aria-hidden="true" />
                <span>清空</span>
              </button>
            </div>
          </div>

          <canvas
            ref={canvasRef}
            data-testid="vector-sketch-canvas"
            aria-label="自由手写推演画板"
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            onPointerCancel={handlePointerUp}
            className="block h-[300px] w-full cursor-crosshair touch-none rounded-ctl bg-studio-paper shadow-[var(--well-shadow)] sm:h-[360px]"
          />

          <div className="flex flex-wrap items-center gap-2 border-t border-line pt-3">
            <input
              type="text"
              value={sketchCaption}
              onChange={e => setSketchCaption(e.target.value)}
              placeholder="给这张手写推演加一句文字结论，便于日后检索…"
              aria-label="手写草稿文字说明"
              className="min-h-10 flex-1 rounded-pill border border-line bg-studio-paper px-3.5 text-ui text-text focus-visible:outline-2 focus-visible:outline-focus-ring"
            />
            <button
              type="button"
              onClick={() => {
                const desc = sketchCaption.trim() || `纸面手写推导草稿（共 ${strokes.length} 笔）`;
                onAddNote("手写画板推演", `${desc}（共绘 ${strokes.length} 笔）`);
                setSketchCaption("");
              }}
              className="keycap-ink inline-flex min-h-10 items-center gap-1.5 rounded-pill px-4 text-ui font-medium"
            >
              <BookmarkPlus size={14} aria-hidden="true" />
              <span>记入双墨笔记</span>
            </button>
          </div>
        </article>
        </div>
      ) : (
        <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-[minmax(0,1.25fr)_336px]">
          <div className="space-y-3">
            <input
              type="search"
              value={filter}
              onChange={e => setFilter(e.target.value)}
              placeholder="按关键词检索笔记…"
              aria-label="检索自由笔记"
              className="studio-v11-sheet min-h-10 w-full rounded-pill px-4 text-ui text-text focus-visible:outline-2 focus-visible:outline-focus-ring"
            />
            {visibleNotes.map(note => (
              <article
                key={note.id}
                className={`rounded-panel p-4 ${
                  note.author === "ai"
                    ? "studio-v16-fold border-l-2 border-l-studio-pine"
                    : "studio-v11-sheet"
                }`}
              >
                {layout === "cornell" ? (
                  <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-[148px_minmax(0,1fr)]">
                    <div className="border-b border-line pb-2 text-ui-lg font-semibold text-studio-pine sm:border-b-0 sm:border-r sm:pb-0 sm:pr-3">
                      {note.cue}
                    </div>
                    <p className="font-serif text-read leading-[1.78] text-text">{note.body}</p>
                  </div>
                ) : (
                  <>
                    <div className="flex items-center justify-between gap-2">
                      <strong className="text-read font-semibold text-text">{note.cue}</strong>
                      <span className="rounded-pill bg-studio-well px-2.5 py-0.5 text-cap text-text-2">
                        {note.author === "ai" ? "AI 青墨摘录" : "我的浓墨表达"}
                      </span>
                    </div>
                    <p className="mt-1.5 font-serif text-read leading-[1.78] text-text">{note.body}</p>
                  </>
                )}
                <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-line pt-2 text-cap text-text-3">
                  <span>{note.sourceLabel ?? "自由研学"}</span>
                  <div className="flex items-center gap-2">
                    {note.author === "ai" ? (
                      <button
                        type="button"
                        onClick={() => onInternalizeNote(note.id)}
                        className="studio-v11-keycap inline-flex min-h-7 items-center gap-1 rounded-pill px-2.5 text-cap font-medium text-studio-pine"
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

          <form
            onSubmit={handleAddSubmit}
            className="studio-v11-sheet space-y-2.5 rounded-panel p-4"
          >
            <strong className="block font-serif text-[17px] font-semibold text-text">新增我的浓墨笔记</strong>
            <input
              type="text"
              value={cue}
              onChange={e => setCue(e.target.value)}
              placeholder="关键词 / 康奈尔提问线索"
              aria-label="笔记关键词"
              className="min-h-9 w-full rounded-ctl border border-line bg-studio-paper px-3 text-ui text-text focus-visible:outline-2 focus-visible:outline-focus-ring"
            />
            <textarea
              rows={4}
              value={body}
              onChange={e => setBody(e.target.value)}
              placeholder="用大白话写下这个知识点的成立前提，以及去掉哪个条件就会失效…"
              aria-label="笔记正文"
              className="w-full resize-none rounded-ctl border border-line bg-studio-paper p-3 font-serif text-read leading-relaxed text-text focus-visible:outline-2 focus-visible:outline-focus-ring"
            />
            <button
              type="submit"
              disabled={!body.trim()}
              className="keycap-ink inline-flex min-h-10 w-full items-center justify-center gap-1.5 rounded-pill px-4 text-ui font-medium disabled:opacity-45"
            >
              <Plus size={14} aria-hidden="true" />
              <span>记为我的笔记</span>
            </button>
          </form>
        </div>
      )}
    </div>
  );
}
