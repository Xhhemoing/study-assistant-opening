"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Camera, Paperclip, X } from "lucide-react";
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

type Props = {
  en: boolean;
  guest: boolean;
  value: string;
  fileName: string;
  busy: boolean;
  onEdit: (text: string) => void;
  onFile: (name: string, text: string) => void;
  onReading: (busy: boolean) => void;
  onError: (error: string | null) => void;
};

function PhotoImport({ file, guest, en, onUse, disabled }: {
  file: File; guest: boolean; en: boolean; onUse: (text: string) => void; disabled: boolean;
}) {
  const [url, setUrl] = useState("");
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
  useEffect(() => {
    const href = URL.createObjectURL(file);
    setUrl(href);
    return () => { URL.revokeObjectURL(href); running.current?.abort(); };
  }, [file]);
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
    {url && <img src={url} alt={en ? "Question image" : "题目原图"} className="max-h-72 w-full object-contain" />}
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

export function HandoutSource({ en, guest, value, fileName, busy, onEdit, onFile, onReading, onError }: Props) {
  const field = useRef<HTMLTextAreaElement>(null);
  const [photo, setPhoto] = useState<{ file: File; compressed: boolean }>();
  const [dragging, setDragging] = useState(false);
  const [reading, setReading] = useState(false);
  const noteId = guest ? "try-handout-attachment" : "practice-handout-attachment";
  const attached = photo?.file.name ?? fileName;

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
        setPhoto({ file: selected, compressed: selected !== file });
        return;
      }
      let text: string;
      if (pdf) {
        const result = await (await import("./handout-pdf")).readHandoutPdf(file, en);
        if (result.error !== undefined) { onError(result.error); return; }
        text = result.text;
      } else text = await file.text();
      if (text.includes("\0") || text.includes("\uFFFD") || !text.trim()) throw new Error();
      if (text.length > 20_000) { onError(en ? "Split the text into sections of up to 20,000 characters." : "请将原文分段，每次最多 2 万字。"); return; }
      if (/\.tsv$/i.test(file.name) && !/^\s*(?:题面|题干|问题|question)\s*\t/i.test(text)) {
        onError(en ? "Start with Question and Answer columns. Explanation is optional." : "请在首行写「题面」「答案」，可加一列「解析」。"); return;
      }
      onFile(file.name, text);
    } catch {
      onError(image ? (en ? "Can't open this image. Try another." : "没能打开这张图，请换一张。")
        : pdf ? (en ? "Can't read this PDF. Paste a screenshot or its text." : "没能读取这份 PDF，请粘贴文字或题目截图。")
        : (en ? "Choose a readable UTF-8 text file." : "没能读取题目，请检查文件是否为 UTF-8 文本。"));
    } finally { setReading(false); onReading(false); }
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
    {photo && <PhotoImport file={photo.file} guest={guest} en={en} disabled={busy}
      onUse={stem => { onEdit(value.trim() ? value.trimEnd() + "\n" + stem : stem); field.current?.focus(); }} />}
    <textarea ref={field} rows={photo ? 3 : 5} aria-label={en ? "Questions or handout" : "题目或讲义原文"}
      aria-describedby={noteId} value={value} onChange={e => onEdit(e.target.value)}
      placeholder={en ? "Paste text or a screenshot here. Start each question on a new line." : "粘贴题目或截图，每道题另起一行。"}
      className="block w-full resize-y rounded-card bg-transparent px-4 py-3 text-base leading-relaxed text-text placeholder:text-text-2 focus:outline-none" />
    <div className="mx-3 flex min-h-14 flex-wrap items-center gap-x-3 border-t border-line py-1 text-sm">
      {attached ? <>
        <span id={noteId} className="min-w-0 flex-1 break-all text-text-2">{attached}
          {fileName && (en ? " · Check formulas before previewing." : " · 请先核对题目和公式")}</span>
        <button type="button" onClick={() => { setPhoto(undefined); if (fileName) onFile("", ""); onError(null); field.current?.focus(); }}
          className="inline-flex min-h-11 items-center gap-1 text-studio-pine"><X size={16} aria-hidden />
          {en ? "Remove file" : "移除文件"}</button>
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
  </div>;
}
