"use client";

import { ArrowLeft, Download, Hand, Maximize2, Minus, PenLine, Plus, Redo2, RefreshCw, Undo2, Upload } from "lucide-react";
import { useEffect, useId, useRef, useState, type PointerEvent } from "react";
import { LearningProse } from "./learning-prose";
import { blankSheet, parseSheet, type CanvasSheet } from "./canvas-storage";
import { connectCanvas, type CanvasView } from "./canvas-sync";

const tool = "inline-flex size-11 shrink-0 items-center justify-center rounded-ctl text-text-2 hover:bg-studio-well focus-visible:outline-2 focus-visible:outline-focus-ring disabled:opacity-40 aria-pressed:bg-studio-pine-soft aria-pressed:text-studio-pine";
// The 4:3 sheet covers the viewport in either orientation. Extra paper stays reachable by panning.
const sizes = ["w-[max(100%,133.34cqh)]", "w-[max(150%,200cqh)]", "w-[max(200%,266.67cqh)]", "w-[max(300%,400cqh)]"];

type Gesture = { id: number; x: number; y: number; path: string; left: number; top: number };

function InkPaper({ value, change }: { value: CanvasSheet; change: (next: CanvasSheet) => void }) {
  const pattern = useId();
  const viewport = useRef<HTMLDivElement>(null);
  const preview = useRef<SVGPathElement>(null);
  const active = useRef<Gesture | null>(null);
  const { strokes, count } = value;
  const setCount = (next: number) => change({ ...value, count: next });
  const [zoom, setZoom] = useState(0);
  const [pen, setPen] = useState(true);

  function point(event: PointerEvent<SVGSVGElement>) {
    const bounds = event.currentTarget.getBoundingClientRect();
    return `${Math.round((event.clientX - bounds.left) * 1200 / bounds.width)} ${Math.round((event.clientY - bounds.top) * 900 / bounds.height)}`;
  }
  function start(event: PointerEvent<SVGSVGElement>) {
    if (active.current || event.button !== 0) return;
    const view = viewport.current!;
    event.currentTarget.setPointerCapture(event.pointerId);
    const path = pen ? `M${point(event)}l0.1 0` : "";
    active.current = { id: event.pointerId, x: event.clientX, y: event.clientY, path, left: view.scrollLeft, top: view.scrollTop };
    preview.current?.setAttribute("d", path);
  }
  function move(event: PointerEvent<SVGSVGElement>) {
    const drag = active.current;
    if (!drag || drag.id !== event.pointerId) return;
    if (drag.path) {
      drag.path += `L${point(event)}`;
      preview.current?.setAttribute("d", drag.path);
    } else {
      viewport.current!.scrollLeft = drag.left + drag.x - event.clientX;
      viewport.current!.scrollTop = drag.top + drag.y - event.clientY;
    }
  }
  function finish(event: PointerEvent<SVGSVGElement>, commit: boolean) {
    const drag = active.current;
    if (!drag || drag.id !== event.pointerId) return;
    active.current = null;
    preview.current?.removeAttribute("d");
    if (commit && drag.path) {
      change({ ...value, strokes: [...strokes.slice(0, count), drag.path + `L${point(event)}`], count: count + 1 });
    }
  }

  return <section className="flex min-h-0 min-w-0 flex-1 flex-col" aria-label="手写草稿">
    <div role="group" aria-label="画布工具" className="flex flex-wrap items-center justify-center gap-0.5 py-1">
      <button type="button" className={tool} aria-label="画笔" title="画笔" aria-pressed={pen} onClick={() => setPen(true)}><PenLine size={17} /></button>
      <button type="button" className={tool} aria-label="移动画布" title="移动画布" aria-pressed={!pen} onClick={() => setPen(false)}><Hand size={17} /></button>
      <button type="button" className={tool} aria-label="撤销笔迹" title="撤销笔迹" disabled={!count} onClick={() => setCount(count - 1)}><Undo2 size={17} /></button>
      <button type="button" className={tool} aria-label="恢复笔迹" title="恢复笔迹" disabled={count === strokes.length} onClick={() => setCount(count + 1)}><Redo2 size={17} /></button>
      <button type="button" className={tool} aria-label="缩小" disabled={!zoom} onClick={() => setZoom(zoom - 1)}><Minus size={16} /></button>
      <span className="w-11 text-center text-xs tabular-nums text-text-2">{[100, 150, 200, 300][zoom]}%</span>
      <button type="button" className={tool} aria-label="放大" disabled={zoom === sizes.length - 1} onClick={() => setZoom(zoom + 1)}><Plus size={16} /></button>
    </div>
    <div ref={viewport} className="min-h-0 flex-1 overflow-auto overscroll-contain border-y border-line bg-studio-well [container-type:size]">
      <svg viewBox="0 0 1200 900" aria-label="手写区" role="img"
        className={`block max-w-none touch-none select-none bg-studio-panel text-text ${sizes[zoom]} ${pen ? "cursor-crosshair" : "cursor-grab active:cursor-grabbing"}`}
        onPointerDown={start} onPointerMove={move} onPointerUp={event => finish(event, true)}
        onPointerCancel={event => finish(event, false)} onLostPointerCapture={event => finish(event, false)}>
        <defs><pattern id={pattern} width="30" height="30" patternUnits="userSpaceOnUse">
          <circle cx="15" cy="15" r="1.35" fill="currentColor" opacity=".2" />
        </pattern></defs>
        <rect width="1200" height="900" fill={`url(#${pattern})`} />
        <g fill="none" stroke="currentColor" strokeWidth="3.5" strokeLinecap="round" strokeLinejoin="round">
          {strokes.slice(0, count).map((path, i) => <path key={i} d={path} />)}
          <path ref={preview} />
        </g>
      </svg>
    </div>
  </section>;
}

export function StudyCanvas({ scope, material, original, question, sources, disabled, onAppend, onCreate, reopen }: {
  scope: string | null;
  onCreate?: () => Promise<string>; reopen?: boolean;
  material?: string; original?: string; question: string; sources: string[]; disabled: boolean; onAppend: (note: string) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const storage = useRef<ReturnType<typeof connectCanvas> | null>(null);
  const upload = useRef<HTMLInputElement>(null);
  const [view, setView] = useState<CanvasView>({ value: blankSheet, status: "" });
  const [creating, setCreating] = useState(false);
  const { value, status } = view;
  function setStatus(message: string) { setView(current => ({ ...current, status: message })); }
  const { note } = value;
  // Only the student's typed text travels with the sheet. Course excerpts and source titles stay in the conversation.
  const topic = [material, question].filter(Boolean).join("\n\n").trim();
  const different = value.topic !== undefined && value.topic !== topic;
  const [opened, setOpened] = useState(false);
  useEffect(() => {
    const session = storage.current = connectCanvas(scope, setView);
    const refresh = () => { if (dialog.current?.open && !document.hidden) void session.sync(); else session.flush(); };
    window.addEventListener("online", refresh);
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", refresh);
    session.flush();
    return () => {
      window.removeEventListener("online", refresh);
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", refresh);
      session.dispose();
    };
  }, [scope]);
  function open() {
    setOpened(true);
    dialog.current?.showModal();
    void storage.current?.sync();
  }
  useEffect(() => { if (reopen) open(); }, [reopen]);
  function change(next: CanvasSheet) {
    storage.current?.change(next.topic === undefined ? { ...next, topic } : next);
  }
  async function create() {
    if (!onCreate || creating) return;
    if (!storage.current?.current()) { setStatus("本机画布已变更，请下载备份后刷新"); return; }
    setCreating(true);
    try { await onCreate(); }
    catch { setStatus("已存本机，未能创建云端对话"); }
    finally { setCreating(false); }
  }
  function backup() {
    const link = document.createElement("a");
    link.href = URL.createObjectURL(new Blob([JSON.stringify({ topic, ...value })], { type: "application/json" }));
    link.download = "学页画布-" + new Date().toISOString().slice(0, 10) + ".json";
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  }
  async function restore(file: File) {
    try {
      if (file.size > 16 * 1024 * 1024) { setStatus("文件超过 16 MB，未导入"); return; }
      const next = parseSheet(await file.text());
      if (!dialog.current?.open || !window.confirm("用备份替换这张画布？当前的笔记和笔迹都会被替换。")) return;
      change({ topic: "", ...next });
    } catch { setStatus("备份格式有误，原画布已保留"); }
  }
  return <>
    <button type="button" aria-label="打开全屏画布" aria-haspopup="dialog"
      className="inline-flex min-h-11 items-center gap-1.5 rounded-ctl px-2 text-sm font-medium text-studio-pine hover:bg-studio-pine-soft focus-visible:outline-2 focus-visible:outline-focus-ring"
      onClick={open}>
      <Maximize2 size={15} aria-hidden />画布
    </button>
    <dialog ref={dialog} aria-label="自由画布" onClose={() => { storage.current?.flush(); setOpened(false); }}
      onCancel={event => { if (creating) event.preventDefault(); }} onKeyDown={event => event.stopPropagation()}
      className="fixed inset-0 m-0 h-dvh max-h-none w-full max-w-none overflow-hidden border-0 bg-bg p-0 text-text open:flex open:flex-col">
      <header className="flex shrink-0 items-center justify-between gap-3 border-b border-line bg-studio-panel px-3 py-1 sm:px-6">
        <button type="button" disabled={creating} aria-label="返回对话" className="inline-flex min-h-11 items-center gap-2 rounded-ctl px-2 text-sm hover:bg-studio-well focus-visible:outline-2 focus-visible:outline-focus-ring" onClick={() => dialog.current?.close()}>
          <ArrowLeft size={17} aria-hidden />返回对话
        </button>
        <h2 className="font-serif text-lg font-semibold">自由画布</h2>
        <div className="flex">
          {view.canSync && !view.conflict ? <button type="button" className={tool} aria-label="立即同步画布" title="立即同步画布"
            onClick={() => void storage.current?.sync()}><RefreshCw size={16} /></button> : null}
          <button type="button" className={tool} aria-label="下载画布备份" title="下载画布备份" onClick={backup}><Download size={17} /></button>
          <button type="button" className={tool} aria-label="打开画布备份" title="打开画布备份" onClick={() => upload.current?.click()}><Upload size={17} /></button>
          <input hidden type="file" accept=".json" ref={upload} onChange={event => {
            const file = event.target.files?.[0];
            event.target.value = "";
            if (file) void restore(file);
          }} />
        </div>
      </header>
      <div className="flex min-h-0 flex-1 flex-col md:flex-row">
        <div className="flex max-h-[28dvh] shrink-0 flex-col gap-3 overflow-y-auto overscroll-contain border-line bg-studio-panel px-4 py-3 md:max-h-none md:w-[32%] md:max-w-md md:border-r md:p-6">
          {opened && different ? <section className="space-y-2 text-sm leading-6 [overflow-wrap:anywhere]">
            <h3 className="font-medium text-studio-pine">{value.topic ? "画布原题" : "这张画布没有附题"}</h3>
            {value.topic ? <LearningProse text={value.topic} /> : null}
            {topic ? <button type="button" className="min-h-11 rounded-ctl px-2 text-xs text-studio-pine hover:bg-studio-well focus-visible:outline-2 focus-visible:outline-focus-ring"
              onClick={() => change({ ...value, topic })}>改用当前输入的题目</button> : null}
          </section> : opened && (material || original || question || sources.length) ? <section className="space-y-2 text-sm leading-6 [overflow-wrap:anywhere]">
            <h3 className="font-medium text-studio-pine">当前题目</h3>
            {sources.map((name, index) => <p key={index} className="text-xs text-text-2">{name}</p>)}
            {material || original ? <LearningProse text={material || original!} /> : null}
            {question ? <p className="whitespace-pre-wrap">{question}</p> : null}
          </section> : null}
          {opened ? <label className="flex flex-col gap-2 text-sm font-medium text-studio-pine">画布笔记
            <textarea aria-label="画布笔记" rows={3} value={note} onChange={event => change({ ...value, note: event.target.value })}
              placeholder="记下你的推导或疑问" className="min-h-20 resize-y rounded-ctl border border-line bg-bg p-3 text-base font-normal leading-6 text-text focus-visible:outline-2 focus-visible:outline-focus-ring md:min-h-44" />
          </label> : null}
        </div>
        <InkPaper value={value} change={change} />
      </div>
      <footer className="flex shrink-0 flex-wrap items-center justify-between gap-x-3 bg-studio-panel px-4 pt-2 pb-[calc(8px+env(safe-area-inset-bottom))] sm:px-6">
        <div className="flex flex-wrap items-center gap-x-3 text-xs leading-5 text-text-2">
          <p><span role="status">{status}</span>。笔迹不会发给助手。</p>
          {view.canCreate && onCreate ? <button type="button" className="min-h-11 font-medium text-studio-pine" disabled={disabled || creating}
            onClick={create}>{creating ? "正在创建对话…" : "存到云端"}</button> : null}
          {view.retry ? <button type="button" className="min-h-11 font-medium text-studio-pine" onClick={() => void storage.current?.sync()}>重试同步</button> : null}
          {view.conflict ? <>
            {view.conflict.sheet ? <p className="max-w-64 truncate">云端有 {view.conflict.sheet.count} 笔{view.conflict.sheet.note && " · " + view.conflict.sheet.note}</p> : null}
            <button type="button" className="min-h-11 font-medium text-studio-pine" onClick={() => {
              if (window.confirm("用本机画布替换云端版本？其他设备的修改会被覆盖。")) storage.current?.resolve(false);
            }}>保留本机</button>
            <button type="button" className="min-h-11 font-medium text-studio-pine" onClick={() => {
              if (window.confirm("用云端画布替换本机版本？如需保留本机修改，请先下载备份。")) storage.current?.resolve(true);
            }}>采用云端</button>
          </> : null}
        </div>
        <button type="button" aria-label="把笔记加入提问" disabled={disabled || creating || !note.trim()}
          className="min-h-11 shrink-0 rounded-ctl bg-studio-pine px-4 text-sm font-medium text-studio-on-pine focus-visible:outline-2 focus-visible:outline-focus-ring disabled:opacity-50"
          onClick={() => { dialog.current?.close(); onAppend(note.trim()); }}>把笔记加入提问</button>
      </footer>
    </dialog>
  </>;
}
