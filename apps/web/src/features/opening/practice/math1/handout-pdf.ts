import { createPdfWorker, loadPdfRuntime } from "../../inbox/native-pdf-runtime";
import type { PDFPageProxy } from "pdfjs-dist";

type PdfTextItem = { str: string; hasEOL?: boolean; transform?: number[]; width?: number; height?: number };
export type HandoutPdfResult =
  | { text: string; pageCount: number; page?: number; image?: File; error?: undefined }
  | { error: string; pageCount?: number; needsPage?: boolean; text?: undefined };

const isTextItem = (v: unknown): v is PdfTextItem => typeof v === "object" && v !== null && "str" in v && typeof v.str === "string";
const itemH = (item: PdfTextItem) => item.height && item.height > 0 ? item.height : Math.abs(item.transform?.[3] ?? 0);
const isSupBase = (s: string) => /(?:^|[^A-Za-z])[A-Za-z]$|\)$|\b(?:sin|cos|tan|cot|sec|csc|log|ln|d[txyz]|xy|xz|yz)$/.test(s);
const isDropLine = (s: string) =>
  /^(?:(?:\d+(?:\.\d+)*\s+)?review\s+exercises?(?:\s+\d+(?:\.\d+)*)?|exercises?)\s*[:.]?$/i.test(s)
  || /^(?:page\s+\d+(?:\s+of\s+\d+)?|p\.\s*\d+|[-–—]\s*\d+\s*[-–—])$/i.test(s);

// An isolated page number may be the first text object even when printed in the footer.
// An adjacent number or fraction can be the rest of an equation.
function pageMark(mark: PdfTextItem, neighbor: PdfTextItem, page?: number, count?: number) {
  const number = /^(\d{1,4})(?:\s*\/\s*(\d{1,4}))?$/.exec(mark.str.trim());
  if (!number || (page && Number(number[1]) !== page) || (number[2] && Number(number[2]) !== count)) return false;
  const gap = Math.abs((mark.transform?.[5] ?? 0) - (neighbor.transform?.[5] ?? 0));
  return gap > 2 * Math.max(itemH(mark), itemH(neighbor));
}

/** Preserve adjacent math superscripts from PDF.js geometry and strip standalone headings/page numbers. */
export function formatHandoutPdfPage(items: readonly unknown[], page?: number, count?: number): string {
  const ink = items.filter(isTextItem).filter(item => item.str.trim());
  const head = ink.length > 1 && pageMark(ink[0]!, ink[1]!, page, count) && ink[0];
  const tail = ink.length > 1 && pageMark(ink.at(-1)!, ink.at(-2)!, page, count) && ink.at(-1);
  let out = "", inSup = false;
  let base: { text: string; h: number; x: number; y: number; right: number; tilted: boolean } | undefined;
  for (const raw of items) {
    if (!isTextItem(raw) || raw === head || raw === tail) continue;
    const { str, hasEOL, transform, width = 0 } = raw;
    const t = str.trim();
    if (!t) { out += str + (hasEOL ? "\n" : ""); if (hasEOL || str.length) { base = undefined; inSup = false; } continue; }
    const h = itemH(raw), x = transform?.[4] ?? 0, y = transform?.[5] ?? 0, tilted = Math.abs(transform?.[1] ?? 0) > 0.01;
    const sup = !inSup && !!base && !tilted && !base.tilted && base.h > 0 && h > 0 && base.right > base.x
      && h / base.h >= 0.4 && h / base.h <= 0.85 && y - base.y >= 0.18 * base.h && y - base.y <= 0.9 * base.h
      && x - base.right >= -0.25 * base.h && x - base.right <= 0.4 * base.h && isSupBase(base.text) && /^[+\-\u2212]?\d+$/.test(t);
    out += (sup ? (t.length === 1 ? "^" + t : "^{" + t + "}") : str) + (hasEOL ? "\n" : "");
    if (sup) inSup = true;
    else { base = { text: str, h, x, y, right: x + width, tilted }; inSup = false; }
    if (hasEOL) { base = undefined; inSup = false; }
  }
  const lines = out.split(/\r?\n/).map(s => s.trim()).filter(s => s && !isDropLine(s));
  return lines.join("\n").trim();
}

// Keep the selected diagram beside the transcription. Only an explicit photo save can upload it.
async function renderSheet(page: PDFPageProxy) {
  const { width, height } = page.getViewport({ scale: 1 });
  const viewport = page.getViewport({ scale: 1800 / Math.max(width, height) });
  const canvas = document.createElement("canvas");
  canvas.width = Math.ceil(viewport.width);
  canvas.height = Math.ceil(viewport.height);
  await page.render({ canvas, viewport }).promise;
  const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, "image/jpeg", 0.94));
  if (!blob) throw new Error("PDF page image unavailable");
  return new File([blob], "page-" + page.pageNumber + ".jpg", { type: blob.type });
}

/** Extract selectable text locally. An incomplete scan must not look like a complete paper. */
export async function readHandoutPdf(file: File, en: boolean, page?: number): Promise<HandoutPdfResult> {
  const runtime = await loadPdfRuntime();
  const owner = createPdfWorker(runtime);
  let task: ReturnType<typeof runtime.getDocument> | undefined;
  const timer = window.setTimeout(() => { void task?.destroy().catch(() => {}); }, 15_000);
  try {
    const assets = new URL("/api/opening/pdfjs-assets/5.4.624/", window.location.origin).href;
    task = runtime.getDocument({
      data: new Uint8Array(await file.arrayBuffer()), worker: owner.worker, isEvalSupported: false,
      cMapUrl: assets + "cmaps/", cMapPacked: true, standardFontDataUrl: assets + "standard_fonts/",
      wasmUrl: assets + "wasm/", useWorkerFetch: true,
    });
    const pdf = await task.promise;
    const pageCount = pdf.numPages;
    if (page === undefined && pageCount > 50) return { pageCount, needsPage: true, error: "" };
    if (page !== undefined && (!Number.isInteger(page) || page < 1 || page > pageCount)) return { pageCount, needsPage: true,
      error: en ? `Choose a page from 1 to ${pageCount}.` : `请选择第 1 到 ${pageCount} 页。` };
    const pages: string[] = [];
    let length = 0;
    for (let n = page ?? 1, end = page ?? pageCount; n <= end; n++) {
      const pdfPage = await pdf.getPage(n);
      const text = formatHandoutPdfPage((await pdfPage.getTextContent()).items, n, pageCount);
      const readable = !text.includes("\0") && !text.includes("\uFFFD");
      if (page !== undefined || pageCount === 1) {
        const image = await renderSheet(pdfPage);
        pdfPage.cleanup();
        return { text: readable && text.length <= 20_000 ? text : "", image, page: n, pageCount };
      }
      pdfPage.cleanup();
      if (!text || !readable) return { pageCount, needsPage: true,
        error: en ? `Page ${n} needs transcription. Select a page to view it.` : `第 ${n} 页需要对照原图输入，请选择要练的页码。` };
      length += text.length + (pages.length ? 1 : 0);
      if (length > 20_000) return { pageCount, needsPage: true,
        error: en ? "Over 20,000 characters. Select a page to practice." : "全文超过 2 万字，请选择要练的页码。" };
      pages.push(text);
    }
    return { text: pages.join("\n"), pageCount, ...(page !== undefined && { page }) };
  } finally {
    window.clearTimeout(timer);
    try { await task?.destroy(); } finally { owner.destroy(); }
  }
}
