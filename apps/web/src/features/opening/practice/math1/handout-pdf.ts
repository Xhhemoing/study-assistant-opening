import { createPdfWorker, loadPdfRuntime } from "../../inbox/native-pdf-runtime";

/** Extract selectable text locally. An incomplete scan must not look like a complete paper. */
export async function readHandoutPdf(file: File, en: boolean) {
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
    if (pdf.numPages > 50) return { error: en ? "Choose up to 50 pages at once." : "请分段导入，每次最多 50 页。" };
    const pages: string[] = [];
    let length = 0;
    for (let n = 1; n <= pdf.numPages; n++) {
      const page = await pdf.getPage(n);
      const content = await page.getTextContent();
      const text = content.items.map(item => "str" in item ? item.str + (item.hasEOL ? "\n" : "") : "").join("").trim();
      page.cleanup();
      if (!text || text.includes("\0") || text.includes("\uFFFD")) {
        return { error: en ? `Page ${n} has no readable text. Paste a screenshot of the question instead.`
          : `第 ${n} 页没读到可用文字。可截取题目，直接粘贴图片。` };
      }
      length += text.length + (n > 1 ? 1 : 0);
      if (length > 20_000) return { error: en ? "Split the PDF into parts of up to 20,000 characters." : "文字超过 2 万字，请分段导入。" };
      pages.push(text);
    }
    return { text: pages.join("\n") };
  } finally {
    window.clearTimeout(timer);
    try { await task?.destroy(); } finally { owner.destroy(); }
  }
}
