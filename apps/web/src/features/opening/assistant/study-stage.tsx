"use client";

import { Camera, FileText, NotebookPen, Sparkles, Upload } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { openingUploadAccept } from "../inbox/upload-preflight";
import { LearningProse } from "./learning-prose";
import type { UploadStripController } from "./upload-strip";

type Props = {
  compact?: boolean;
  material: string;
  original?: string;
  sources: { id: string; name: string }[];
  upload: UploadStripController;
  disabled: boolean;
  onChange: (material: string) => void;
  onReference: () => void;
  referenceOpen: boolean;
  onAnalyzeSources?: () => void;
};

export function StudyStage({ compact, material, original, sources, upload, disabled, onChange, onReference, referenceOpen, onAnalyzeSources }: Props) {
  const editorId = useId();
  const photo = upload.items.find(item => item.source?.mime.startsWith("image/") && sources.some(source => source.id === item.source?.id))?.file;
  const image = useRef<HTMLImageElement>(null);
  useEffect(() => {
    if (!(photo instanceof Blob) || !image.current) return;
    const url = URL.createObjectURL(photo);
    image.current.src = url;
    return () => URL.revokeObjectURL(url);
  }, [photo]);
  const [preview, setPreview] = useState(false);
  const [editing, setEditing] = useState(false);
  const [dragging, setDragging] = useState(false);
  const files = useRef<HTMLInputElement>(null);
  const camera = useRef<HTMLInputElement>(null);
  const editor = useRef<HTMLTextAreaElement>(null);
  const blocked = disabled || upload.busy;
  const reading = original || (preview && material);
  const add = (items: FileList) => {
    if (!blocked && items.length) void upload.uploadFiles(Array.from(items));
  };
  const button = "inline-flex min-h-11 items-center justify-center gap-2 rounded-lg px-3 text-sm font-medium hover:bg-surface-2 focus-visible:outline-2 focus-visible:outline-focus-ring disabled:opacity-50";
  return (
    <section data-study-stage aria-label="学习材料" data-dragging={dragging}
      className={`relative flex min-w-0 flex-col data-[dragging=true]:ring-2 data-[dragging=true]:ring-inset data-[dragging=true]:ring-studio-pine ${compact ? "mx-auto w-full max-w-[740px] shrink-0 px-3 pb-4 sm:px-4" : "min-h-0 overflow-y-auto overscroll-contain bg-studio-panel px-5 py-3 sm:px-8 lg:px-[5%] lg:py-8"}`}
      onDragOver={event => { event.preventDefault(); if (!blocked) setDragging(true); }}
      onDragLeave={event => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDragging(false); }}
      onDrop={event => {
        event.preventDefault();
        setDragging(false);
        if (blocked) return;
        if (event.dataTransfer.files.length) add(event.dataTransfer.files);
        else if (!original) {
          const text = event.dataTransfer.getData("text/plain");
          if (text) onChange([material, text].filter(Boolean).join("\n"));
        }
      }}
      onPaste={event => {
        if (event.clipboardData.files.length) { event.preventDefault(); add(event.clipboardData.files); }
      }}>
      <div className={compact ? "flex w-full flex-col text-text" : "mx-auto flex min-h-full w-full max-w-[64ch] flex-col text-text"}>
        {!compact || material || sources.length > 0 ? (
        <div className="flex items-center justify-between border-b border-line text-sm text-text-2">
          <h2 className="flex items-center gap-2 font-medium text-studio-pine"><NotebookPen size={17} aria-hidden />{original ? "原题与材料" : "我的学习纸"}</h2>
          {material && !original ? <button type="button" className={button} onClick={() => {
            setPreview(!preview);
            if (preview) requestAnimationFrame(() => editor.current?.focus());
          }}>{preview ? "编辑原文" : "预览原文"}</button> : null}
        </div>) : null}
        {sources.map(({ name, id }) => <button key={id} type="button" className="flex min-h-11 items-center gap-2 border-b border-line text-left text-sm text-text-2 hover:text-text" onClick={onReference}><FileText size={16} aria-hidden /><span className="truncate">{name}</span></button>)}
        {sources.length > 0 && onAnalyzeSources ? (
          <div className="py-2">
            <button
              type="button"
              disabled={blocked}
              onClick={onAnalyzeSources}
              className="inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-lg bg-studio-pine px-4 text-sm font-medium text-studio-on-pine hover:bg-studio-pine/90 focus-visible:outline-2 focus-visible:outline-focus-ring disabled:opacity-50"
            >
              <Sparkles size={16} aria-hidden="true" />
              <span>一键深度分析（提炼考点 · 闭卷快测 · 闪卡）</span>
            </button>
          </div>
        ) : null}
        {photo instanceof Blob ? <img ref={image} className="my-3 max-h-[36dvh] w-full object-contain" alt={photo.name} /> : null}
        {reading ? (
          <article data-ink-owner="user" className="my-4 max-h-full overflow-auto [&_p]:whitespace-pre-wrap border-l-2 border-text pl-4 text-base leading-8 text-text [overflow-wrap:anywhere] lg:my-8 lg:text-lg">
            <LearningProse text={reading} />
          </article>
        ) : (
          <div hidden={compact && !editing && !material} className={compact ? "py-2" : "flex flex-1 flex-col py-3 lg:max-h-[26rem] lg:py-10"}>
            {!compact ? <label htmlFor={editorId} className="mb-2 font-serif text-xl font-semibold tracking-tight text-text lg:mb-5 lg:text-3xl">{sources.length ? "补充一段思路" : "从一道题开始"}</label> : null}
            <textarea id={editorId} ref={editor} aria-label="题目或讲义原文" value={material} disabled={disabled}
              placeholder="在这里粘贴题目、讲义，或写下你的推导…"
              onChange={event => onChange(event.target.value)}
              className={`min-h-16 w-full flex-1 bg-transparent bg-[linear-gradient(to_top,var(--color-line)_1px,transparent_1px)] bg-size-[100%_2.5rem] bg-local text-base leading-10 text-text caret-studio-pine outline-none placeholder:text-text-3 focus-visible:border-l-2 focus-visible:border-studio-pine focus-visible:pl-3 ${compact ? "resize-y" : "resize-none lg:min-h-44 lg:text-lg"}`} />
          </div>
        )}
        <div className={compact ? "pt-1" : "mt-auto pt-2 lg:mt-0 lg:pb-4 lg:pt-4"}>
          <div className={`flex flex-wrap items-center gap-1 ${compact ? "border-t border-line pt-2" : "lg:rounded-xl lg:border lg:border-dashed lg:border-line-strong lg:p-4"}`}>
            <input ref={files} hidden type="file" multiple accept={openingUploadAccept} onChange={e => { if (e.target.files) add(e.target.files); e.target.value = ""; }} />
            <input ref={camera} hidden type="file" accept="image/*" capture="environment" onChange={e => { if (e.target.files) add(e.target.files); e.target.value = ""; }} />
            <button type="button" disabled={blocked} className={button + " bg-studio-pine-soft text-studio-pine"} onClick={() => files.current?.click()}><Upload size={16} aria-hidden />上传材料</button>
            <button type="button" className={button} aria-expanded={referenceOpen} aria-controls="exploration-context" onClick={onReference}>资料库</button>
            <button type="button" disabled={blocked} className={button} onClick={() => camera.current?.click()}><Camera size={16} aria-hidden />拍照</button>
            {compact && !material ? <button type="button" disabled={blocked} className={button} aria-expanded={editing} aria-controls={editorId}
              onClick={() => {
                setEditing(!editing);
                if (!editing) requestAnimationFrame(() => editor.current?.focus());
              }}><NotebookPen size={16} aria-hidden />{editing ? "收起原题" : "贴原题"}</button> : null}
            <span className="ml-auto hidden text-xs text-text-2 @2xl:block">也可以把讲义拖到这里</span>
          </div>
          {upload.working ? <p role="status" className="text-sm text-text-2">正在上传材料…</p> : null}
          {upload.notice || upload.items.some(item => item.state === "failed") ? (
            <button type="button" className="min-h-11 text-sm text-warn underline" onClick={onReference}>{upload.notice || "有材料上传失败"} · 查看上传任务</button>
          ) : null}
        </div>
      </div>
    </section>
  );
}
