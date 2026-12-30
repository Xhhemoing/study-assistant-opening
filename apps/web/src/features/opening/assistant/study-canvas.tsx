"use client";

import { ArrowLeft, Download, Eraser, Hand, MoveUpRight, ScanLine, Square, Maximize2, Minus, PenLine, Plus, Redo2, RefreshCw, Undo2, Upload } from "lucide-react";
import { useEffect, useId, useRef, useState, type PointerEvent } from "react";
import { cropInk, InkSelection, paperBox, type PaperPoint } from "./ink-selection";
import { LearningProse } from "./learning-prose";
import { blankSheet, parseSheet, type CanvasSheet } from "./canvas-storage";
import { connectCanvas, type CanvasView } from "./canvas-sync";

const tool = "inline-flex size-11 shrink-0 items-center justify-center rounded-ctl text-text-2 hover:bg-studio-well focus-visible:outline-2 focus-visible:outline-focus-ring disabled:opacity-40 aria-pressed:bg-studio-pine-soft aria-pressed:text-studio-pine";
type DrawingTool = "pen" | "pan" | "box" | "arrow" | "erase" | "select";
type Gesture = { id: number; tool: DrawingTool; start: PaperPoint; path: string; strokes: string[]; origin: PaperPoint };
const tools = [
  ["pen", "画笔", PenLine], ["erase", "橡皮擦", Eraser], ["box", "矩形", Square],
  ["arrow", "箭头", MoveUpRight], ["pan", "移动画布", Hand], ["select", "框选问 AI", ScanLine],
] as const;

const coords = ({ x, y }: PaperPoint) => Math.round(x) + " " + Math.round(y);
function shape(drag: Gesture, end: PaperPoint) {
  const { start } = drag;
  const first = "M" + coords(start) + "l0.1 0";
  if (drag.tool === "box") return first + "L" + coords({ x: end.x, y: start.y }) + "L" + coords(end)
    + "L" + coords({ x: start.x, y: end.y }) + "L" + coords(start);
  if (drag.tool === "arrow") {
    const angle = Math.atan2(end.y - start.y, end.x - start.x);
    const tip = (a: number) => coords({ x: end.x - 24 * Math.cos(a), y: end.y - 24 * Math.sin(a) });
    return first + "L" + coords(end) + "L" + tip(angle + .45) + "L" + coords(end) + "L" + tip(angle - .45);
  }
  return drag.path + "L" + coords(end);
}

function InkPaper({ value, change, onUse, disabled }: {
  value: CanvasSheet; change: (next: CanvasSheet) => void; onUse: (text: string) => void; disabled: boolean;
}) {
  const pattern = useId();
  const preview = useRef<SVGPathElement>(null);
  const active = useRef<Gesture | null>(null);
  const { strokes, count } = value;
  const [mode, setMode] = useState<DrawingTool>("pen");
  const [zoom, setZoom] = useState(1);
  const [origin, setOrigin] = useState({ x: 0, y: 0 });
  const [box, setBox] = useState<ReturnType<typeof paperBox>>();
  const [image, setImage] = useState("");
  const [notice, setNotice] = useState("");
  type Snapshot = Pick<CanvasSheet, "strokes" | "count">;
  const [history, setHistory] = useState<{ past: Snapshot[]; next: Snapshot[]; current?: Snapshot }>({ past: [], next: [] });
  const { past, next } = history.current?.strokes === strokes && history.current.count === count ? history : { past: [], next: [] };
  const now = { strokes, count };
  function apply(current: Snapshot, undo: Snapshot[], redo: Snapshot[]) {
    setHistory({ past: undo, next: redo, current });
    change({ ...value, ...current });
  }
  function draw(paths: string[]) {
    apply({ strokes: paths, count: paths.length }, [...past.slice(-49), now], []);
  }
  function undo() {
    apply(past.at(-1) ?? { strokes, count: count - 1 }, past.slice(0, -1), [...next, now]);
  }
  function redo() {
    apply(next.at(-1) ?? { strokes, count: count + 1 }, [...past, now], next.slice(0, -1));
  }
  function point(event: PointerEvent<SVGSVGElement>, base = origin) {
    const bounds = event.currentTarget.getBoundingClientRect();
    const factor = Math.max(1200 / bounds.width, 900 / bounds.height) / zoom;
    return { x: base.x + (event.clientX - bounds.left - bounds.width / 2) * factor + 600 / zoom,
      y: base.y + (event.clientY - bounds.top - bounds.height / 2) * factor + 450 / zoom };
  }
  function start(event: PointerEvent<SVGSVGElement>) {
    if (active.current || event.button !== 0 || image) return;
    setNotice("");
    if (mode === "erase") {
      const i = Number((event.target as Element).getAttribute("data-stroke") ?? -1);
      if (i < 0) return;
      draw(strokes.slice(0, count).filter((_, index) => index !== i));
      return;
    }
    event.currentTarget.setPointerCapture(event.pointerId);
    const start = point(event);
    active.current = { id: event.pointerId, tool: mode, origin, start, strokes, path: "M" + coords(start) + "l0.1 0" };
  }
  function move(event: PointerEvent<SVGSVGElement>) {
    const drag = active.current;
    if (!drag || drag.id !== event.pointerId) return;
    const end = point(event, drag.origin);
    if (drag.tool === "pan") {
      setOrigin({ x: drag.origin.x + drag.start.x - end.x, y: drag.origin.y + drag.start.y - end.y });
    } else if (drag.tool === "select") setBox(paperBox(drag.start, end));
    else {
      drag.path = shape(drag, end);
      preview.current?.setAttribute("d", drag.path);
    }
  }
  function finish(event: PointerEvent<SVGSVGElement>, commit: boolean) {
    const drag = active.current;
    if (!drag || drag.id !== event.pointerId) return;
    active.current = null;
    preview.current?.removeAttribute("d");
    setBox(undefined);
    if (!commit || drag.strokes !== strokes) { setOrigin(drag.origin); return; }
    const end = point(event, drag.origin);
    if (drag.tool === "select") {
      try {
        const png = cropInk(strokes, count, paperBox(drag.start, end));
        if (png) setImage(png);
        else setNotice("请框住一段笔迹。");
      } catch { setNotice("选区预览失败，请重新框选。"); }
    } else if (drag.tool !== "pan") {
      draw([...strokes.slice(0, count), shape(drag, end)]);
    }
  }
  function magnify(factor: number) {
    if (active.current) return;
    const next = Math.max(.25, Math.min(6, zoom * factor));
    setOrigin({ x: origin.x + 600 / zoom - 600 / next, y: origin.y + 450 / zoom - 450 / next });
    setZoom(next);
  }

  return <section className="relative flex min-h-0 min-w-0 flex-1 flex-col" aria-label="手写草稿">
    <div role="group" aria-label="画布工具" className="flex shrink-0 items-center gap-0.5 overflow-x-auto px-2 py-1">
      {tools.map(([key, label, Icon]) => <button key={key} type="button" className={tool + (key === "select" ? " w-auto gap-1 px-3 text-sm" : "")}
        aria-label={label} title={label} aria-pressed={mode === key} onClick={() => { setMode(key); setNotice(""); }}>
        <Icon size={17} />{key === "select" && label}</button>)}
      <button type="button" className={tool} aria-label="撤销笔迹" disabled={!count && !past.length} onClick={undo}><Undo2 size={17} /></button>
      <button type="button" className={tool} aria-label="恢复笔迹" disabled={count === strokes.length && !next.length} onClick={redo}><Redo2 size={17} /></button>
      <button type="button" className={tool} aria-label="缩小" disabled={zoom <= .25} onClick={() => magnify(.8)}><Minus size={16} /></button>
      <button type="button" className={tool + " text-xs tabular-nums"} title="回到原点" onClick={() => { setZoom(1); setOrigin({ x: 0, y: 0 }); }}>{Math.round(zoom * 100)}%</button>
      <button type="button" className={tool} aria-label="放大" disabled={zoom >= 6} onClick={() => magnify(1.25)}><Plus size={16} /></button>
    </div>
    {mode === "select" && !image && <p className="px-3 pb-1 text-xs text-text-2" role="status">{notice || "拖出一个框，先预览再决定是否识别。"}</p>}
    <svg viewBox={[origin.x, origin.y, 1200 / zoom, 900 / zoom].join(" ")} aria-label="手写区" role="img"
      className={"block min-h-0 w-full flex-1 touch-none select-none border-y border-line bg-studio-panel text-text " + (mode === "pan" ? "cursor-grab" : "cursor-crosshair")}
      onPointerDown={start} onPointerMove={move} onPointerUp={event => finish(event, true)}
      onPointerCancel={event => finish(event, false)} onLostPointerCapture={event => finish(event, false)}>
      <defs><pattern id={pattern} width="30" height="30" patternUnits="userSpaceOnUse">
        <circle cx="15" cy="15" r="1.35" fill="currentColor" opacity=".2" />
      </pattern></defs>
      <rect x={origin.x - 6000 / zoom} y={origin.y - 6000 / zoom} width={13200 / zoom} height={12900 / zoom} fill={`url(#${pattern})`} />
      <g fill="none" stroke="currentColor" strokeWidth="3.5" strokeLinecap="round" strokeLinejoin="round">
        {strokes.slice(0, count).map((path, i) => <g key={i}><path data-stroke={i} d={path} />
          {mode === "erase" && <path data-stroke={i} stroke="transparent" strokeWidth={20 / zoom} d={path} />}</g>)}
        <path ref={preview} />
      </g>
      {box && <rect {...box} fill="currentColor" fillOpacity=".06" stroke="currentColor" strokeDasharray="8 4" strokeWidth={2 / zoom} />}
    </svg>
    {image && <InkSelection image={image} disabled={disabled} onDismiss={() => setImage("")} onUse={onUse} />}
  </section>;
}

export function StudyCanvas({ scope, material, original, question, sources, disabled, onAppend, onCreate, reopen, suggestion }: {
  scope: string | null;
  onCreate?: () => Promise<string>; reopen?: boolean; suggestion?: string;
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
          {opened && suggestion && <details className="border-l-2 border-dashed border-line pl-3 text-sm" data-ink-owner="ai">
            <summary className="min-h-11 cursor-pointer py-3">AI 上一条讲解</summary>
            <LearningProse text={suggestion} />
            <button type="button" className="min-h-11 text-studio-pine" onClick={() => change({ ...value, note: [note, "AI 讲解 · " + suggestion].filter(Boolean).join("\n") })}>
              追加到画布笔记
            </button>
          </details>}
          {opened ? <label className="flex flex-col gap-2 text-sm font-medium text-studio-pine">画布笔记
            <textarea aria-label="画布笔记" rows={3} value={note} onChange={event => change({ ...value, note: event.target.value })}
              placeholder="记下你的推导或疑问" className="min-h-20 resize-y rounded-ctl border border-line bg-bg p-3 text-base font-normal leading-6 text-text focus-visible:outline-2 focus-visible:outline-focus-ring md:min-h-44" />
          </label> : null}
        </div>
        {opened && <InkPaper value={value} change={change} disabled={disabled}
          onUse={text => { dialog.current?.close(); onAppend("我的手写步骤\n" + text); }} />}
      </div>
      <footer className="flex shrink-0 flex-wrap items-center justify-between gap-x-3 bg-studio-panel px-4 pt-2 pb-[calc(8px+env(safe-area-inset-bottom))] sm:px-6">
        <div className="flex flex-wrap items-center gap-x-3 text-xs leading-5 text-text-2">
          <p><span role="status">{status}</span>。仅在你确认识别时发送选区。</p>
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
