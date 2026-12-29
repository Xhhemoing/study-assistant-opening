"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Camera, Paperclip, X, ZoomIn, ZoomOut } from "lucide-react";
import { z } from "zod";
import { getVerifiedSessionIdentity } from "../../../auth/session-identity";
import { isAiReadinessChecklistHardBlocker } from "../../assistant/ai-readiness-model";
import { createOpeningApi, resolveUploadPutUrl } from "../../client/api";
import { putPrivateBytes } from "../../inbox/put-private";
import { createUploadClient, type LocalUploadFile, type UploadRejected } from "../../inbox/upload-client";
import { uploadFileRejection } from "../../inbox/upload-preflight";
import { resolveUploadMime } from "../../inbox/upload-state";
import { PhotoRecognitionEditor } from "../../learning/photo-recognition-editor";
import { TransitionLink } from "../../v3/motion/view-transition";
import { MAX_RAW_HANDWRITING_BYTES, prepareHandwritingImage } from "../../v3/storage/safe-storage";

const imageTypes = ".jpg,.jpeg,.png,.webp";
const previewLimit = 8 * 1024 * 1024;
const accept = ".pdf,.txt,.tsv," + imageTypes;
const checklist = z.object({ items: z.array(z.object({
  key: z.string(), ok: z.boolean(), severity: z.enum(["hard", "soft"]).optional(),
  detail: z.string(), fixHint: z.string(),
})) });

export type HandoutOriginal = { file: File; label: string };

type Props = {
  en: boolean;
  guest: boolean;
  value: string;
  fileName: string;
  busy: boolean;
  onEdit: (text: string) => void;
  onFile: (name: string, text: string) => void;
  onImage?: (image?: HandoutOriginal) => void;
  onPicking: (picking: boolean) => void;
  onReading: (busy: boolean) => void;
  onError: (error: string | null) => void;
};

export function HandoutImage({ file, en, label }: { file: File | string; en: boolean; label?: string }) {
  const [image, setImage] = useState<{ file: File; url: string }>();
  const [zoom, setZoom] = useState(false);
  useEffect(() => {
    setZoom(false);
    if (typeof file === "string") return;
    const url = URL.createObjectURL(file);
    setImage({ file, url });
    return () => URL.revokeObjectURL(url);
  }, [file]);
  const url = typeof file === "string" ? file : image?.file === file ? image.url : null;
  if (!url) return null;
  return <figure className="min-w-0">
    <figcaption className="flex items-center justify-between gap-2 text-sm text-text-2">
      <span className="min-w-0 break-all">{label ?? (en ? "Original image" : "题目原图")}</span>
      <button type="button" aria-pressed={zoom} onClick={() => setZoom(!zoom)}
        className="inline-flex min-h-11 items-center gap-1.5 px-2 text-studio-pine">
        {zoom ? <ZoomOut size={16} /> : <ZoomIn size={16} />}
        {zoom ? (en ? "Fit" : "适宽") : (en ? "Zoom in" : "放大")}
      </button>
    </figcaption>
    <div className="max-h-[42dvh] overflow-auto overscroll-contain rounded-ctl bg-studio-well" tabIndex={0}>
      <img src={url} alt={en ? "Question image" : "题目原图"} className={zoom ? "w-[200%] max-w-none" : "mx-auto max-h-[40dvh] w-full object-contain"} />
    </div>
  </figure>;
}

function PhotoImport({ file, guest, en, onUse, disabled }: {
  file: File; guest: boolean; en: boolean; onUse: (text: string) => void; disabled: boolean;
}) {
  const [error, setError] = useState("");
  const [source, setSource] = useState<{ id: string; version: number }>();
  const [uploading, setUploading] = useState(false);
  const [recognition, setRecognition] = useState<"checking" | "ready" | "unavailable" | "unknown">("checking");
  const [check, setCheck] = useState(0);
  const running = useRef<AbortController | null>(null);
  const retry = useRef<UploadRejected | undefined>(undefined);
  const input = useRef<LocalUploadFile | undefined>(undefined);
  const client = useMemo(() => {
    const api = createOpeningApi();
    return createUploadClient({
      begin: (request, identity, signal) => api.beginUpload(request, identity, signal),
      complete: (id, identity) => api.completeUpload(id, identity),
      put: (href, body, progress, mime, identity, signal) => putPrivateBytes(href, body, mime, progress, undefined, identity, signal),
      resolvePutUrl: resolveUploadPutUrl,
      refreshTicket: (id, identity, signal) => api.refreshUploadTicket(id, identity, signal),
    });
  }, []);
  useEffect(() => () => running.current?.abort(), [file]);
  useEffect(() => {
    if (guest) return;
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 6000);
    let active = true;
    setRecognition("checking");
    void (async () => {
      try {
        const response = await fetch("/api/opening/ai-readiness", { cache: "no-store", signal: controller.signal });
        if (!response.ok) throw new Error();
        const { items } = checklist.parse(await response.json());
        if (active) setRecognition(items.some(item => item.key === "vision_model" && item.ok)
          && !items.some(isAiReadinessChecklistHardBlocker) ? "ready" : "unavailable");
      } catch { if (active) setRecognition("unknown"); }
      finally { window.clearTimeout(timer); }
    })();
    return () => { active = false; controller.abort(); window.clearTimeout(timer); };
  }, [guest, check]);

  async function savePhoto() {
    if (running.current || guest || disabled) return;
    const identity = getVerifiedSessionIdentity();
    if (!identity) { setError(en ? "Sign in again to save this photo." : "请重新登录后再保存图片。"); return; }
    const controller = new AbortController();
    running.current = controller;
    setUploading(true); setError("");
    try {
      input.current ??= { name: file.name, type: file.type, bytes: new Uint8Array(await file.arrayBuffer()) };
      const previous = retry.current;
      const result = await client.uploadFile(input.current, {
        expectedIdentity: identity, signal: controller.signal,
        resumeSourceId: previous?.sourceId, ticket: previous?.ticket, completionPending: previous?.completionPending,
      });
      if (controller.signal.aborted) return;
      if ("phase" in result) {
        retry.current = result;
        setError(result.message);
      } else setSource(result);
    } catch {
      setError(en ? "Upload failed. You can still type the question." : "上传未完成，可以重试或直接对照图片输入题目。");
    } finally {
      running.current = null;
      if (!controller.signal.aborted) setUploading(false);
    }
  }

  return <div className="space-y-2 px-4 pt-3 text-sm">
    <HandoutImage file={file} en={en} />
    {!guest && (recognition === "unavailable" || recognition === "unknown") &&
      <div className="flex flex-wrap items-center gap-x-2 text-text-2">
        <span role="status">{recognition === "unavailable"
          ? (en ? "Image recognition is unavailable. Type the question below." : "当前无法自动识别，请对照图片输入题目。")
          : (en ? "Could not check recognition. You can still type below." : "暂时无法确认识别服务状态，可以先手动输入。")}</span>
        <button type="button" className="min-h-11 text-studio-pine underline" onClick={() => setCheck(n => n + 1)}>
          {en ? "Check again" : "重新检查"}</button>
      </div>}
    {source ? <>
      <p role="status" className="text-text-2">{en ? "Image saved to your library." : "图片已存入资料库。"}</p>
      {recognition === "ready" && <PhotoRecognitionEditor sourceId={source.id} sourceVersion={source.version} disabled={disabled}
        onUse={proposal => onUse(proposal.stem)} />}
    </> :
      <div className="flex flex-wrap items-center justify-between gap-x-3 text-text-2">
        <span>{recognition === "ready"
          ? (en ? "Save the image to enable optional recognition." : "存入资料库后，可选择识别题干。")
          : (en ? "The image stays on this device until you save it." : "保存前，图片只在本页显示。")}</span>
        {guest ? <TransitionLink className="inline-flex min-h-11 items-center font-medium text-studio-pine underline"
          href="/login?returnTo=%2Fopening%2Fpractice%3Fimport%3D1">
          {en ? "Sign in and add the image again to save it" : "登录后重新添加图片，即可保存"}
        </TransitionLink> :
        <button type="button" className="min-h-11 font-medium text-studio-pine underline" disabled={uploading || disabled} onClick={() => void savePhoto()}>
          {uploading ? (en ? "Saving…" : "正在保存…") : (en ? "Save image to library" : "将图片存入资料库")}
        </button>}
      </div>}
    {error && <p role="alert" className="break-words text-danger">{error}</p>}
  </div>;
}

function FileChoice({ camera = false, en, disabled, onPick }: {
  camera?: boolean;
  en: boolean;
  disabled: boolean;
  onPick: (files: FileList) => Promise<void>;
}) {
  const input = useRef<HTMLInputElement>(null);
  const Icon = camera ? Camera : Paperclip;
  const text = camera ? (en ? "Take photo" : "拍题") : (en ? "Choose file" : "选择文件");

  function takeSelection(field: HTMLInputElement) {
    if (!field.files?.length) return;
    void onPick(field.files);
    field.value = "";
  }

  // The native label works before hydration. A file chosen then has already fired change.
  useEffect(() => {
    if (input.current) takeSelection(input.current);
  }, []);

  return <label className={"inline-flex min-h-11 items-center gap-1.5 rounded-ctl px-2 font-medium text-studio-pine " +
    "has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-focus-ring " +
    (disabled ? "cursor-default opacity-60" : "cursor-pointer hover:bg-studio-well") +
    (camera ? " md:pointer-fine:hidden" : "")}>
    <Icon size={17} aria-hidden />{text}
    <input ref={input} type="file" className="sr-only" disabled={disabled}
      accept={camera ? "image/jpeg,image/png,image/webp" : accept}
      capture={camera ? "environment" : undefined}
      onChange={event => { event.stopPropagation(); takeSelection(event.currentTarget); }} />
  </label>;
}

export function HandoutSource({ en, guest, value, fileName, busy, onEdit, onFile, onImage, onPicking, onReading, onError }: Props) {
  const field = useRef<HTMLTextAreaElement>(null);
  const pageNumber = useRef<HTMLInputElement>(null);
  const [editTable, setEditTable] = useState(false);
  const table = /\.tsv$/i.test(fileName);
  const seq = useRef(0);
  const [photo, setPhoto] = useState<{ file: File; compressed: boolean }>();
  const [pdfPick, setPdfPick] = useState<{ file: File; pageCount: number; draft: string; page?: number; image?: File; scan?: boolean }>();
  const pageEdits = useRef(new Map<number, string>());
  const [editingPage, setEditingPage] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [reading, setReading] = useState(false);
  const noteId = guest ? "try-handout-attachment" : "practice-handout-attachment";
  const attached = photo?.file.name ?? fileName;
  const selectedImage = photo?.file ?? pdfPick?.image;
  const label = attached + (pdfPick?.page
    ? (en ? ` · p. ${pdfPick.page} of ${pdfPick.pageCount}` : ` · 第 ${pdfPick.page} 页（共 ${pdfPick.pageCount} 页）`) : "");
  useEffect(() => { onImage?.(selectedImage && { file: selectedImage, label }); }, [onImage, selectedImage, label]);
  useEffect(() => {
    onPicking(editingPage);
    if (editingPage) { pageNumber.current?.focus(); pageNumber.current?.select(); }
  }, [editingPage, onPicking]);
  useEffect(() => () => { seq.current++; }, []);

  async function loadPdf(file: File, page?: number) {
    const id = ++seq.current;
    onError(null); setReading(true); onReading(true);
    try {
      const res = await (await import("./handout-pdf")).readHandoutPdf(file, en, page);
      if (seq.current !== id) return;
      if (res.error !== undefined) {
        if (res.needsPage && res.pageCount) {
          const count = res.pageCount;
          setPdfPick(p => p?.file === file ? { ...p, pageCount: count, draft: page ? String(page) : p.draft } : { file, pageCount: count, draft: String(page ?? 1) });
          setEditingPage(true);
        }
        onError(res.error || null); return;
      }
      setPdfPick({ file, pageCount: res.pageCount, draft: String(res.page ?? 1), page: res.page,
        image: res.image, scan: !res.text });
      setEditingPage(false);
      onFile(file.name, pageEdits.current.get(res.page ?? 0) ?? res.text);
    } catch {
      if (seq.current === id) onError(en ? "Can't read this PDF. Paste a screenshot or its text." : "没能读取这份 PDF，请粘贴文字或题目截图。");
    } finally { if (seq.current === id) { setReading(false); onReading(false); } }
  }
  async function submitPage() {
    if (!pdfPick || busy || reading) return;
    const n = Number(pdfPick.draft.trim());
    if (!Number.isInteger(n) || n < 1 || n > pdfPick.pageCount) { onError(en ? `Choose a page from 1 to ${pdfPick.pageCount}.` : `请选择第 1 到 ${pdfPick.pageCount} 页。`); return; }
    if (attached) pageEdits.current.set(pdfPick.page ?? 0, value);
    await loadPdf(pdfPick.file, n);
  }

  async function add(files: FileList) {
    const file = files[0];
    if (!file || busy || reading) return;
    if (files.length !== 1) { onError(en ? "Choose one file at a time." : "一次请放入一份资料。"); return; }
    if (attached) { onError(en ? "Remove the current file before adding another." : "请先移除当前文件，再添加另一份。"); return; }
    onError(null);
    const pdf = /\.pdf$/i.test(file.name);
    const image = /\.(png|jpe?g|webp)$/i.test(file.name) || /^image\/(png|jpeg|webp)$/i.test(file.type);
    if (!image && !pdf && !/\.(txt|tsv)$/i.test(file.name)) {
      onError(en ? "Use a PDF, TXT, TSV, JPG, PNG or WebP file." : "支持 PDF、TXT、TSV 和 JPG、PNG、WebP 图片。"); return;
    }
    const jpeg = resolveUploadMime(file) === "image/jpeg";
    if (!file.size || file.size > (image ? (jpeg ? MAX_RAW_HANDWRITING_BYTES : previewLimit) : pdf ? 20 * 1024 * 1024 : 80_000)) {
      onError(en ? "Choose a nonempty file. JPG and PDF up to 20 MB, PNG and WebP up to 8 MB, text up to 20,000 characters."
        : "请选择非空文件。JPG 和 PDF 最多 20 MB，PNG 和 WebP 最多 8 MB，文本最多 2 万字。"); return;
    }
    pageEdits.current.clear(); setPdfPick(undefined); setEditingPage(false); setEditTable(false);
    if (pdf) { await loadPdf(file); return; }
    const id = ++seq.current;
    setReading(true); onReading(true);
    try {
      if (image) {
        const problem = uploadFileRejection(file, imageTypes);
        if (problem) { onError(en ? "Choose a valid JPG, PNG or WebP." : problem); return; }
        let selected = file;
        if (file.size > previewLimit) {
          const raw = file.type === "image/jpeg" ? file : new File([file], file.name, { type: "image/jpeg", lastModified: file.lastModified });
          const prepared = await prepareHandwritingImage(raw);
          if (!prepared.ok || prepared.file.size > previewLimit) {
            onError(en ? "Couldn't resize the photo. Crop it to 8 MB or less and try again."
              : "没能压缩这张照片，请裁剪到 8 MB 以内后重试。"); return;
          }
          selected = prepared.file;
        }
        const preview = new Image();
        preview.src = URL.createObjectURL(selected);
        try { await preview.decode(); } finally { URL.revokeObjectURL(preview.src); }
        if (seq.current === id) setPhoto({ file: selected, compressed: selected !== file });
        return;
      }
      const text = await file.text();
      if (seq.current !== id) return;
      if (text.includes("\0") || text.includes("\uFFFD") || !text.trim()) throw new Error();
      if (text.length > 20_000) { onError(en ? "Split the text into sections of up to 20,000 characters." : "请将原文分段，每次最多 2 万字。"); return; }
      if (/\.tsv$/i.test(file.name) && !/^\s*(?:题面|题干|问题|question)\s*\t/i.test(text)) {
        onError(en ? "Start with Question and Answer columns. Explanation is optional." : "请在首行写「题面」「答案」，可加一列「解析」。"); return;
      }
      onFile(file.name, text);
    } catch {
      if (seq.current === id) onError(image ? (en ? "Can't open this image. Try another." : "没能打开这张图，请换一张。")
        : (en ? "Choose a readable UTF-8 text file." : "没能读取题目，请检查文件是否为 UTF-8 文本。"));
    } finally { if (seq.current === id) { setReading(false); onReading(false); } }
  }

  return <div onDragOver={event => {
    if (event.dataTransfer.types.includes("Files")) { event.preventDefault(); setDragging(true); }
  }} onDragLeave={event => { if (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget)) setDragging(false); }}
    onDrop={event => {
      setDragging(false);
      if (event.dataTransfer.files.length) { event.preventDefault(); void add(event.dataTransfer.files); }
    }} onPaste={event => {
      if (event.clipboardData.files.length) { event.preventDefault(); void add(event.clipboardData.files); }
    }}
    className={"min-w-0 rounded-card border bg-studio-panel text-text focus-within:border-studio-pine " +
      (dragging ? "border-studio-pine ring-2 ring-studio-pine/30" : "border-line")}>
    {photo?.compressed && <p role="status" className="px-4 pt-3 text-sm text-text-2">
      {en ? "Resized on this device. Saving keeps the copy shown below." : "照片已在本机压缩，保存时会使用下方预览图。"}
    </p>}
    {pdfPick?.image && !pdfPick.scan && <div className="px-3"><HandoutImage file={pdfPick.image} en={en} /></div>}
    {pdfPick?.scan && <p role="status" className="px-4 pt-3 text-sm leading-6 text-text-2">
      {en ? "This page needs transcription. Copy the question below, including labels from the figure."
        : "这页需要手动核对。请在下方补写题目，包括图中的已知量。"}
    </p>}
    {selectedImage && (photo || pdfPick?.scan) && <PhotoImport key={pdfPick?.page ?? attached} file={selectedImage} guest={guest} en={en} disabled={busy}
      onUse={stem => { onEdit(value.trim() ? value.trimEnd() + "\n" + stem : stem); field.current?.focus(); }} />}
    {table && <div className="flex flex-wrap items-center justify-between gap-x-2 px-4 py-2 text-sm">
      <span className="text-text-2">{editTable ? (en ? "Answers visible" : "原表包含答案和解析")
        : (en ? "Answer key hidden. Preview the questions below." : "已遮住答案列，可直接预览题目。")}</span>
      <button type="button" className="min-h-11 text-studio-pine underline underline-offset-2" aria-expanded={editTable}
        onClick={() => setEditTable(!editTable)}>
        {editTable ? (en ? "Hide table" : "收起原表") : (en ? "Edit table with answers" : "编辑原表（含答案）")}
      </button>
    </div>}
    <div className="mx-3 flex min-h-14 flex-wrap items-center gap-x-3 border-b border-line py-1 text-sm">
      {attached ? <>
        <span id={noteId} className="min-w-0 flex-1 break-all text-text-2">{attached}
          {pdfPick && (pdfPick.page
            ? (en ? ` · p. ${pdfPick.page} / ${pdfPick.pageCount}` : ` · 第 ${pdfPick.page} / ${pdfPick.pageCount} 页`)
            : pdfPick.pageCount > 1 ? (en ? ` · ${pdfPick.pageCount} pages` : ` · 共 ${pdfPick.pageCount} 页`) : "")}
          {pdfPick && (en ? " · Check formulas and figures." : " · 请核对公式和图中条件")}</span>
        {pdfPick && pdfPick.pageCount > 1 && <button type="button" disabled={busy || reading}
          onClick={() => { setPdfPick(p => p && { ...p, draft: String(p.page ?? 1) }); setEditingPage(v => !v); onError(null); }}
          className="inline-flex min-h-11 items-center text-studio-pine underline underline-offset-2">
          {pdfPick.page ? (en ? "Change page" : "改页码") : (en ? "Pick page" : "选页")}</button>}
        <button type="button" disabled={busy || reading} onClick={() => { seq.current++; setPhoto(undefined); setPdfPick(undefined); setEditingPage(false); if (fileName) onFile("", ""); onError(null); field.current?.focus(); }}
          className="inline-flex min-h-11 items-center gap-1 text-studio-pine"><X size={16} aria-hidden />
          {en ? "Remove file" : "移除文件"}</button>
      </> : pdfPick ? <>
        <span id={noteId} className="min-w-0 flex-1 break-all text-text-2 tabular-nums">
          {pdfPick.file.name} · {en ? `${pdfPick.pageCount} pages` : `共 ${pdfPick.pageCount} 页`}
        </span>
      </> : <>
        <FileChoice en={en} disabled={busy || reading} onPick={add} />
        <FileChoice camera en={en} disabled={busy || reading} onPick={add} />
        <span id={noteId} role="status" className="min-w-32 flex-1 text-sm leading-5 text-text-2">
          {reading ? (en ? "Reading file…" : "正在读取文件…") :
            dragging ? (en ? "Drop to add" : "松开即可添加") : <>
              <span className="md:hidden">{en ? "PDF, image or text" : "PDF、图片或文本"}</span>
              <span className="hidden md:inline">{en ? "Drop a PDF, image or text file here" : "拖入 PDF、图片或文本"}</span>
            </>}
        </span>
      </>}
    </div>
    {pdfPick && (editingPage || !attached) && (
      <div className="mx-3 flex flex-wrap items-center gap-2 border-t border-line py-2 text-sm text-text-2">
        <label className="inline-flex items-center gap-2">
          <span>{en ? "Page" : "页码"}</span>
          <input ref={pageNumber} type="number" min={1} max={pdfPick.pageCount} inputMode="numeric" disabled={busy || reading}
            aria-label={en ? "PDF page number" : "PDF 页码"} value={pdfPick.draft}
            onChange={e => { e.stopPropagation(); const draft = e.currentTarget.value; setPdfPick(p => p && { ...p, draft }); }}
            onKeyDown={e => { if (e.key === "Enter") { e.preventDefault(); void submitPage(); } }}
            className="min-h-11 w-20 rounded-ctl border border-line bg-studio-paper px-2.5 text-base tabular-nums text-text focus:border-studio-pine focus:outline-none" />
          <span className="tabular-nums">/ {pdfPick.pageCount}</span>
        </label>
        <button type="button" disabled={busy || reading} onClick={() => void submitPage()}
          className="inline-flex min-h-11 items-center rounded-ctl bg-studio-pine px-3 font-medium text-studio-on-pine disabled:opacity-50">
          {reading ? (en ? "Reading…" : "读取中…") : (en ? "Read page" : "读取此页")}</button>
        <button type="button" disabled={busy || reading} onClick={() => {
          seq.current++; setEditingPage(false); if (!attached) setPdfPick(undefined); onError(null); field.current?.focus();
        }} className="inline-flex min-h-11 items-center px-2 text-text-2 hover:text-text">
          {en ? "Cancel" : "取消"}</button>
      </div>
    )}
    {(!table || editTable) && <textarea ref={field} rows={selectedImage ? 3 : 4} aria-label={en ? "Questions or handout" : "题目或讲义原文"}
      aria-describedby={noteId} value={value} onChange={e => onEdit(e.target.value)}
      placeholder={en ? "Paste a question or screenshot, or check the text from your file." : "在这里贴题、粘贴截图，或核对从讲义读出的原文。"}
      className="block w-full resize-y rounded-card bg-transparent px-4 py-3 text-base leading-relaxed text-text placeholder:text-text-2 focus:outline-none" />}
  </div>;
}
