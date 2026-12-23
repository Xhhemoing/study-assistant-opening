import { inflateRawSync } from "node:zlib";

export const DOCX_MIME = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
export const PPTX_MIME = "application/vnd.openxmlformats-officedocument.presentationml.presentation";
export const FAST_LANE_MAX_BYTES = 5 * 1024 * 1024;
const MAX_ZIP_ENTRIES = 500;
const MAX_ZIP_DECOMPRESSED_BYTES = 32 * 1024 * 1024;
const MARKDOWN_CHUNK = 4_000;
const MAX_MARKDOWN_CHUNK_LENGTH = 100_000;
const MAX_IPYNB_OUTPUT_CHARS = 2_000;

const EOCD_SIG = 0x06054b50;
const CD_SIG = 0x02014b50;
const LFH_SIG = 0x04034b50;

export function isFastLaneMime(mime: string): boolean {
  return mime === "text/markdown" || mime === "text/plain" || mime === "text/html" || mime === DOCX_MIME;
}

function decodeUtf8(bytes: Uint8Array): string {
  return new TextDecoder("utf-8", { fatal: false }).decode(bytes);
}

function decodeXmlEntities(text: string): string {
  if (!text.includes("&")) return text;
  return text.replace(/&(#x[0-9a-f]+|#[0-9]+|amp|lt|gt|quot|apos);/gi, (match, entity: string) => {
    const lower = entity.toLowerCase();
    if (lower === "amp") return "&";
    if (lower === "lt") return "<";
    if (lower === "gt") return ">";
    if (lower === "quot") return '"';
    if (lower === "apos") return "'";
    if (lower.startsWith("#x")) {
      const code = Number.parseInt(lower.slice(2), 16);
      return Number.isFinite(code) && code >= 0 && code <= 0x10ffff ? String.fromCodePoint(code) : match;
    }
    if (lower.startsWith("#")) {
      const code = Number.parseInt(lower.slice(1), 10);
      return Number.isFinite(code) && code >= 0 && code <= 0x10ffff ? String.fromCodePoint(code) : match;
    }
    return match;
  });
}

function findEocdOffset(view: DataView, length: number): number {
  const minOffset = Math.max(0, length - 22 - 0xffff);
  for (let offset = length - 22; offset >= minOffset; offset--) {
    if (view.getUint32(offset, true) === EOCD_SIG) return offset;
  }
  return -1;
}

/** Bounded pure-Node ZIP entry reader (deflate + stored only, zip-bomb safe). */
function readZipEntries(bytes: Uint8Array, filter: (name: string) => boolean): Map<string, string> {
  const buf = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (buf.byteLength < 22) throw new Error("invalid ZIP archive: file too small");
  const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const eocdOffset = findEocdOffset(view, buf.byteLength);
  if (eocdOffset < 0) throw new Error("invalid ZIP archive: missing end of central directory");

  const totalEntries = view.getUint16(eocdOffset + 10, true);
  const cdSize = view.getUint32(eocdOffset + 12, true);
  const cdOffset = view.getUint32(eocdOffset + 16, true);
  if (totalEntries === 0xffff || cdOffset === 0xffffffff) {
    throw new Error("unsupported ZIP64 archive");
  }
  if (totalEntries > MAX_ZIP_ENTRIES) {
    throw new Error(`ZIP entry count ${totalEntries} exceeds cap ${MAX_ZIP_ENTRIES}`);
  }
  if (cdOffset + cdSize > eocdOffset) {
    throw new Error("invalid ZIP archive: central directory out of bounds");
  }

  const entries = new Map<string, string>();
  let totalDecompressed = 0;
  let cursor = cdOffset;
  for (let i = 0; i < totalEntries; i++) {
    if (cursor + 46 > buf.byteLength || view.getUint32(cursor, true) !== CD_SIG) {
      throw new Error("invalid ZIP archive: corrupt central directory entry");
    }
    const method = view.getUint16(cursor + 10, true);
    const compressedSize = view.getUint32(cursor + 20, true);
    const uncompressedSize = view.getUint32(cursor + 24, true);
    const nameLen = view.getUint16(cursor + 28, true);
    const extraLen = view.getUint16(cursor + 30, true);
    const commentLen = view.getUint16(cursor + 32, true);
    const localOffset = view.getUint32(cursor + 42, true);
    const nameStart = cursor + 46;
    const nameEnd = nameStart + nameLen;
    if (nameEnd > buf.byteLength) throw new Error("invalid ZIP archive: truncated entry name");
    const name = buf.subarray(nameStart, nameEnd).toString("utf8");
    cursor = nameEnd + extraLen + commentLen;

    if (!filter(name)) continue;
    if (uncompressedSize > MAX_ZIP_DECOMPRESSED_BYTES - totalDecompressed) {
      throw new Error("ZIP archive exceeds decompressed size limit");
    }
    if (localOffset + 30 > buf.byteLength || view.getUint32(localOffset, true) !== LFH_SIG) {
      throw new Error(`invalid ZIP archive: corrupt local header for ${name}`);
    }
    const localNameLen = view.getUint16(localOffset + 26, true);
    const localExtraLen = view.getUint16(localOffset + 28, true);
    const dataStart = localOffset + 30 + localNameLen + localExtraLen;
    const dataEnd = dataStart + compressedSize;
    if (dataEnd > buf.byteLength) throw new Error(`invalid ZIP archive: truncated entry ${name}`);
    const payload = buf.subarray(dataStart, dataEnd);

    const budget = MAX_ZIP_DECOMPRESSED_BYTES - totalDecompressed;
    let raw: Buffer;
    if (method === 0) {
      if (payload.byteLength > budget) throw new Error("ZIP archive exceeds decompressed size limit");
      raw = payload;
    } else if (method === 8) {
      raw = inflateRawSync(payload, { maxOutputLength: budget });
    } else {
      throw new Error(`unsupported ZIP compression method ${method} for ${name}`);
    }
    totalDecompressed += raw.byteLength;
    entries.set(name, decodeUtf8(raw));
  }
  return entries;
}

function extractTagContent(xml: string, tagName: string): string | null {
  const target = tagName.toLowerCase();
  const tagRe = /<(\/?)([A-Za-z0-9_:-]+)\b[^>]*>/g;
  let start = -1;
  let depth = 0;
  let match: RegExpExecArray | null;
  while ((match = tagRe.exec(xml)) !== null) {
    const token = match[0];
    if (token.endsWith("/>") || token.startsWith("<?") || token.startsWith("<!")) continue;
    const isClose = match[1] === "/";
    const name = match[2]!.toLowerCase();
    if (!isClose) {
      if (depth === 0 && name === target) start = tagRe.lastIndex;
      depth += 1;
    } else if (depth > 0) {
      depth -= 1;
      if (depth === 0 && start >= 0 && name === target) {
        return xml.slice(start, match.index);
      }
    }
  }
  return null;
}

/** Format OOXML Office Math (`<m:oMath>`) into readable STEM text without dropping symbols. */
function extractOmmlMath(xml: string): string {
  const out: string[] = [];
  const tokenRe = /<(m:(?:f|sSup|sSub|sSubSup|rad|t)|w:t)\b[^>]*>/gi;
  // Handle structural math wrappers recursively by finding balanced end tags.
  let pos = 0;
  while (pos < xml.length) {
    tokenRe.lastIndex = pos;
    const match = tokenRe.exec(xml);
    if (!match) break;
    const fullTag = match[1];
    if (!fullTag || match[0].endsWith("/>")) {
      pos = tokenRe.lastIndex;
      continue;
    }
    const innerStart = tokenRe.lastIndex;
    let depth = 1;
    let innerEnd = xml.length;
    let afterEnd = xml.length;
    const pairRe = new RegExp(`<${fullTag}\\b[^>]*>|<\\/${fullTag}>`, "gi");
    pairRe.lastIndex = innerStart;
    let next: RegExpExecArray | null;
    while ((next = pairRe.exec(xml)) !== null) {
      if (next[0].endsWith("/>")) continue;
      if (next[0].startsWith("</")) depth -= 1;
      else depth += 1;
      if (depth === 0) {
        innerEnd = next.index;
        afterEnd = pairRe.lastIndex;
        break;
      }
    }
    const inner = xml.slice(innerStart, innerEnd);
    const kind = fullTag.toLowerCase();
    if (kind === "m:t" || kind === "w:t") {
      out.push(decodeXmlEntities(inner));
    } else if (kind === "m:f") {
      const num = extractTagContent(inner, "m:num");
      const den = extractTagContent(inner, "m:den");
      out.push(`(${num ? extractOmmlMath(num) : ""})/(${den ? extractOmmlMath(den) : ""})`);
    } else if (kind === "m:ssup") {
      const base = extractTagContent(inner, "m:e");
      const sup = extractTagContent(inner, "m:sup");
      out.push(`${base ? extractOmmlMath(base) : ""}^{${sup ? extractOmmlMath(sup) : ""}}`);
    } else if (kind === "m:ssub") {
      const base = extractTagContent(inner, "m:e");
      const sub = extractTagContent(inner, "m:sub");
      out.push(`${base ? extractOmmlMath(base) : ""}_{${sub ? extractOmmlMath(sub) : ""}}`);
    } else if (kind === "m:ssubsup") {
      const base = extractTagContent(inner, "m:e");
      const sub = extractTagContent(inner, "m:sub");
      const sup = extractTagContent(inner, "m:sup");
      out.push(`${base ? extractOmmlMath(base) : ""}_{${sub ? extractOmmlMath(sub) : ""}}^{${sup ? extractOmmlMath(sup) : ""}}`);
    } else if (kind === "m:rad") {
      const base = extractTagContent(inner, "m:e");
      out.push(`sqrt(${base ? extractOmmlMath(base) : ""})`);
    }
    pos = afterEnd;
  }
  return out.join("").trim();
}

function headingPrefixForDocxParagraph(paragraphXml: string): string {
  const styleMatch = /<w:pStyle\b[^>]*w:val="([^"]+)"/i.exec(paragraphXml);
  const style = styleMatch?.[1]?.trim();
  if (!style) return "";
  if (/^title$/i.test(style)) return "# ";
  if (/^subtitle$/i.test(style)) return "## ";
  const headingMatch = /^heading\s*([1-6])$/i.exec(style);
  if (headingMatch) return `${"#".repeat(Number(headingMatch[1]))} `;
  return "";
}

function extractDocxParagraphText(paragraphXml: string): string {
  const parts: string[] = [];
  const tokenRe = /<m:oMath\b[^>]*?(?<!\/)>([\s\S]*?)<\/m:oMath>|<w:t(?:\s[^>]*)?(?<!\/)>([\s\S]*?)<\/w:t>|<w:(?:br|cr)\b[^>]*\/>|<w:tab\b[^>]*\/>/gi;
  let match: RegExpExecArray | null;
  while ((match = tokenRe.exec(paragraphXml)) !== null) {
    if (match[1] !== undefined) {
      const math = extractOmmlMath(match[1]);
      if (math) parts.push(math);
    } else if (match[2] !== undefined) {
      parts.push(decodeXmlEntities(match[2]));
    } else if (/^<w:tab/i.test(match[0])) {
      parts.push("\t");
    } else {
      parts.push("\n");
    }
  }
  const body = parts.join("").replace(/[ \t]+\n/g, "\n").trim();
  if (!body) return "";
  return `${headingPrefixForDocxParagraph(paragraphXml)}${body}`;
}

function extractDocxTableRows(tableXml: string): string[] {
  const rows: string[] = [];
  const rowRe = /<w:tr\b[^>]*>([\s\S]*?)<\/w:tr>/gi;
  let rowMatch: RegExpExecArray | null;
  while ((rowMatch = rowRe.exec(tableXml)) !== null) {
    const cells: string[] = [];
    const cellRe = /<w:tc\b[^>]*>([\s\S]*?)<\/w:tc>/gi;
    let cellMatch: RegExpExecArray | null;
    while ((cellMatch = cellRe.exec(rowMatch[1]!)) !== null) {
      const paras: string[] = [];
      const pRe = /<w:p\b[^>]*>([\s\S]*?)<\/w:p>/gi;
      let pMatch: RegExpExecArray | null;
      while ((pMatch = pRe.exec(cellMatch[1]!)) !== null) {
        const text = extractDocxParagraphText(pMatch[1]!);
        if (text) paras.push(text.replace(/\s+/g, " "));
      }
      cells.push(paras.join(" "));
    }
    if (cells.some((cell) => cell.trim())) rows.push(cells.join(" | "));
  }
  return rows;
}

/** Extract structured Markdown-like text (headings, tables, Office Math) from a `.docx`. */
export function extractDocxText(bytes: Uint8Array): string {
  const entries = readZipEntries(bytes, (name) => name === "word/document.xml");
  const docXml = entries.get("word/document.xml");
  if (!docXml) throw new Error("invalid DOCX archive: missing word/document.xml");
  const bodyXml = extractTagContent(docXml, "w:body") ?? docXml;

  const blocks: string[] = [];
  // Scan top-level paragraphs and tables in document order without duplicating table cell paragraphs.
  const blockRe = /<w:(tbl|p)\b[^>]*?(?<!\/)>/gi;
  let pos = 0;
  while (pos < bodyXml.length) {
    blockRe.lastIndex = pos;
    const match = blockRe.exec(bodyXml);
    if (!match) break;
    const tag = match[1]!.toLowerCase();
    const innerStart = blockRe.lastIndex;
    const closeRe = new RegExp(`<w:${tag}\\b[^>]*>|<\\/w:${tag}>`, "gi");
    closeRe.lastIndex = innerStart;
    let depth = 1;
    let innerEnd = bodyXml.length;
    let afterEnd = bodyXml.length;
    let next: RegExpExecArray | null;
    while ((next = closeRe.exec(bodyXml)) !== null) {
      if (next[0].startsWith("</")) depth -= 1;
      else if (!next[0].endsWith("/>")) depth += 1;
      if (depth === 0) {
        innerEnd = next.index;
        afterEnd = closeRe.lastIndex;
        break;
      }
    }
    const inner = bodyXml.slice(innerStart, innerEnd);
    if (tag === "tbl") {
      const rows = extractDocxTableRows(inner);
      if (rows.length > 0) blocks.push(rows.join("\n"));
    } else {
      const text = extractDocxParagraphText(inner);
      if (text) blocks.push(text);
    }
    pos = afterEnd;
  }
  return blocks.join("\n\n");
}

/** Pure-Node fallback extractor for `.pptx` slides when Docling is unavailable or fails. */
export function extractPptxSlides(bytes: Uint8Array): Array<{ page: number; text: string }> {
  const slideRe = /^ppt\/slides\/slide(\d+)\.xml$/i;
  const entries = readZipEntries(bytes, (name) => slideRe.test(name));
  const sorted = [...entries.entries()]
    .map(([name, xml]) => ({ page: Number(slideRe.exec(name)![1]), xml }))
    .filter((slide) => Number.isInteger(slide.page) && slide.page >= 1)
    .sort((a, b) => a.page - b.page);

  return sorted.map(({ page, xml }) => {
    const paragraphs: string[] = [];
    const pRe = /<a:p\b[^>]*>([\s\S]*?)<\/a:p>/gi;
    let pMatch: RegExpExecArray | null;
    while ((pMatch = pRe.exec(xml)) !== null) {
      const parts: string[] = [];
      const tokenRe = /<a:t\b[^>]*?(?<!\/)>([\s\S]*?)<\/a:t>|<a:br\b[^>]*\/>/gi;
      let match: RegExpExecArray | null;
      while ((match = tokenRe.exec(pMatch[1]!)) !== null) {
        if (match[1] !== undefined) parts.push(decodeXmlEntities(match[1]));
        else parts.push("\n");
      }
      const line = parts.join("").trim();
      if (line) paragraphs.push(line);
    }
    return { page, text: paragraphs.join("\n") };
  });
}

function joinNotebookSource(source: unknown): string {
  if (Array.isArray(source)) return source.map((line) => (typeof line === "string" ? line : "")).join("");
  return typeof source === "string" ? source : "";
}

/** Convert a Jupyter `.ipynb` JSON document to clean Markdown, dropping base64 image blobs. */
export function extractIpynbMarkdown(raw: string): string {
  const normalized = raw.replace(/^\uFEFF/, "");
  const doc = JSON.parse(normalized) as {
    cells?: unknown;
    metadata?: { kernelspec?: { language?: unknown }; language_info?: { name?: unknown } };
  };
  if (!doc || typeof doc !== "object" || !Array.isArray(doc.cells)) {
    throw new Error("invalid Jupyter notebook: missing cells array");
  }
  const rawLang = typeof doc.metadata?.kernelspec?.language === "string"
    ? doc.metadata.kernelspec.language
    : typeof doc.metadata?.language_info?.name === "string"
      ? doc.metadata.language_info.name
      : "python";
  const lang = rawLang.trim().toLowerCase().replace(/[^a-z0-9_+-]/g, "") || "python";

  const blocks: string[] = [];
  for (const rawCell of doc.cells) {
    if (!rawCell || typeof rawCell !== "object") continue;
    const cell = rawCell as { cell_type?: unknown; source?: unknown; outputs?: unknown };
    const source = joinNotebookSource(cell.source).replace(/\r\n/g, "\n").trim();
    if (cell.cell_type === "markdown" || cell.cell_type === "raw") {
      if (source) blocks.push(source);
      continue;
    }
    if (cell.cell_type === "code") {
      if (source) blocks.push(`\`\`\`${lang}\n${source}\n\`\`\``);
      if (Array.isArray(cell.outputs)) {
        for (const rawOut of cell.outputs) {
          if (!rawOut || typeof rawOut !== "object") continue;
          const out = rawOut as { output_type?: unknown; text?: unknown; data?: Record<string, unknown> };
          if (out.output_type === "stream") {
            const text = joinNotebookSource(out.text).trim();
            if (text && text.length <= MAX_IPYNB_OUTPUT_CHARS) {
              blocks.push(`\`\`\`text\n${text}\n\`\`\``);
            }
          } else if (out.data && typeof out.data === "object") {
            // Explicitly ignore base64 images (image/png, image/jpeg, image/svg+xml, etc.).
            const plain = out.data["text/plain"];
            if (plain !== undefined) {
              const text = joinNotebookSource(plain).trim();
              if (text && text.length <= MAX_IPYNB_OUTPUT_CHARS && !/base64,/i.test(text)) {
                blocks.push(`\`\`\`text\n${text}\n\`\`\``);
              }
            }
          }
        }
      }
    }
  }
  return blocks.join("\n\n");
}

const PRESERVED_MATH_ENV =
  "equation\\*?|align\\*?|aligned|gather\\*?|bmatrix|pmatrix|vmatrix|cases|split|multline\\*?";
const LATEX_MATH_RE = new RegExp(
  `(\\\\begin\\{(?:${PRESERVED_MATH_ENV})\\}[\\s\\S]*?\\\\end\\{(?:${PRESERVED_MATH_ENV})\\}|\\$\\$[\\s\\S]*?\\$\\$|\\\\\\[[\\s\\S]*?\\\\\\]|\\\\\\([\\s\\S]*?\\\\\\)|(?<!\\\\)\\$(?!\\$)(?:\\\\.|[^$\\\\])+?\\$)`,
  "g",
);

function readBracedArg(input: string, openBraceIndex: number): { value: string; endIndex: number } | null {
  if (input[openBraceIndex] !== "{") return null;
  let depth = 0;
  for (let i = openBraceIndex; i < input.length; i++) {
    const ch = input[i];
    if (ch === "\\") {
      i += 1;
      continue;
    }
    if (ch === "{") depth += 1;
    else if (ch === "}") {
      depth -= 1;
      if (depth === 0) {
        return { value: input.slice(openBraceIndex + 1, i), endIndex: i + 1 };
      }
    }
  }
  return null;
}

function replaceLatexHeadings(input: string): string {
  const headingCmdRe = /\\(chapter|section|subsection|subsubsection)\*?\s*\{/g;
  const levels: Record<string, string> = {
    chapter: "#",
    section: "##",
    subsection: "###",
    subsubsection: "####",
  };
  let out = "";
  let last = 0;
  let match: RegExpExecArray | null;
  while ((match = headingCmdRe.exec(input)) !== null) {
    const openIdx = match.index + match[0].length - 1;
    const parsed = readBracedArg(input, openIdx);
    if (!parsed) continue;
    out += input.slice(last, match.index);
    out += `\n\n${levels[match[1]!]!} ${parsed.value.trim()}\n\n`;
    last = parsed.endIndex;
    headingCmdRe.lastIndex = last;
  }
  return out + input.slice(last);
}

function stripLatexComments(input: string): string {
  return input
    .split("\n")
    .map((line) => {
      for (let i = 0; i < line.length; i++) {
        if (line[i] === "\\") {
          i += 1;
          continue;
        }
        if (line[i] === "%") return line.slice(0, i).trimEnd();
      }
      return line;
    })
    .join("\n");
}

/** Convert LaTeX structure to Markdown headings while keeping KaTeX math environments intact. */
export function extractLatexMarkdown(raw: string): string {
  let text = raw.replace(/^\uFEFF/, "").replace(/\r\n/g, "\n");
  const beginDoc = text.match(/\\begin\{document\}/);
  const endDoc = text.match(/\\end\{document\}/);
  let titlePrefix = "";
  if (beginDoc?.index !== undefined) {
    const preamble = text.slice(0, beginDoc.index);
    const titleIdx = preamble.search(/\\title\s*\{/);
    if (titleIdx >= 0) {
      const braceIdx = preamble.indexOf("{", titleIdx);
      const parsed = readBracedArg(preamble, braceIdx);
      if (parsed?.value.trim()) titlePrefix = `# ${parsed.value.trim()}\n\n`;
    }
    const bodyStart = beginDoc.index + beginDoc[0].length;
    const bodyEnd = endDoc?.index !== undefined && endDoc.index > bodyStart ? endDoc.index : text.length;
    text = text.slice(bodyStart, bodyEnd);
  }

  let sentinelBase = "__AISTUDY_MATH_TOKEN_";
  while (text.includes(sentinelBase)) sentinelBase += "X";
  const mathSlots: string[] = [];
  const masked = text.replace(LATEX_MATH_RE, (segment) => {
    const id = mathSlots.length;
    mathSlots.push(segment);
    return `${sentinelBase}${id}__`;
  });

  const withoutComments = stripLatexComments(masked);
  const withHeadings = replaceLatexHeadings(withoutComments);
  const restored = withHeadings.replace(
    new RegExp(`${sentinelBase}(\\d+)__`, "g"),
    (_match, id: string) => mathSlots[Number(id)] ?? "",
  );
  return `${titlePrefix}${restored}`.replace(/\n{3,}/g, "\n\n").trim();
}

function safeUtf16SliceEnd(text: string, maxEnd: number): number {
  if (maxEnd >= text.length) return text.length;
  const prev = text.charCodeAt(maxEnd - 1);
  const next = text.charCodeAt(maxEnd);
  if (prev >= 0xd800 && prev <= 0xdbff && next >= 0xdc00 && next <= 0xdfff) return maxEnd - 1;
  return maxEnd;
}

function splitOversizedChunk(text: string): string[] {
  if (text.length <= MAX_MARKDOWN_CHUNK_LENGTH) return [text];
  const parts: string[] = [];
  let offset = 0;
  while (offset < text.length) {
    if (text.length - offset <= MAX_MARKDOWN_CHUNK_LENGTH) {
      parts.push(text.slice(offset));
      break;
    }
    const maxEnd = safeUtf16SliceEnd(text, offset + MAX_MARKDOWN_CHUNK_LENGTH);
    const newlineIdx = text.lastIndexOf("\n", maxEnd - 1);
    const cut = newlineIdx > offset ? newlineIdx + 1 : maxEnd;
    parts.push(text.slice(offset, cut));
    offset = cut;
  }
  return parts;
}

function chunkMarkdownText(text: string): Array<{ page: number; text: string }> {
  const normalized = text.replace(/^\uFEFF/, "").replace(/\r\n/g, "\n");
  if (!normalized.trim()) return [];
  const blocks = normalized.split(/(\n{2,})/).filter(Boolean);
  const rawChunks: string[] = [];
  let current = "";
  for (const block of blocks) {
    const next = current + block;
    if (
      (next.length > MARKDOWN_CHUNK && current.trim() && block.trim())
      || (next.length > MAX_MARKDOWN_CHUNK_LENGTH && current.length > 0)
    ) {
      rawChunks.push(...splitOversizedChunk(current));
      current = block;
    } else {
      current = next;
    }
  }
  if (current) rawChunks.push(...splitOversizedChunk(current));
  return rawChunks.map((chunk, index) => ({ page: index + 1, text: chunk }));
}

function chunkHtmlText(value: string): Array<{ page: number; text: string }> {
  const withoutHidden = value
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ");
  const text = withoutHidden.split(/(<pre\b[^>]*>[\s\S]*?<\/pre\s*>)/gi).map((part) => {
    const preformatted = /^<pre\b/i.test(part);
    const stripped = part
      .replace(/<br\s*\/?>/gi, "\n")
      .replace(/<\/(p|div|h[1-6]|li|tr|section|article)>/gi, "\n")
      .replace(/<[^>]+>/g, preformatted ? "" : " ")
      .replace(/&nbsp;/gi, " ")
      .replace(/&amp;/gi, "&")
      .replace(/&lt;/gi, "<")
      .replace(/&gt;/gi, ">");
    return preformatted ? stripped : stripped
      .replace(/[ \t]+\n/g, "\n")
      .replace(/\n{3,}/g, "\n\n")
      .replace(/[ \t]{2,}/g, " ")
      .trim();
  }).filter((part) => part.trim()).join("\n");
  if (!text) return [];
  const chunks: string[] = [];
  for (let index = 0; index < text.length; index += MARKDOWN_CHUNK) {
    chunks.push(text.slice(index, index + MARKDOWN_CHUNK));
  }
  return chunks.map((chunk, index) => ({ page: index + 1, text: chunk }));
}

/** Extract chunked readable text for natively parseable formats (`.md`, `.txt`, `.html`, `.tex`, `.ipynb`, `.docx`). */
export function extractFastTextChunks(input: {
  mime: string;
  name: string;
  bytes: Uint8Array;
}): Array<{ page: number; text: string }> {
  if (input.mime === DOCX_MIME) return chunkMarkdownText(extractDocxText(input.bytes));
  const text = decodeUtf8(input.bytes);
  if (input.mime === "text/html") return chunkHtmlText(text);
  const lower = input.name.toLowerCase();
  if (lower.endsWith(".ipynb")) return chunkMarkdownText(extractIpynbMarkdown(text));
  if (lower.endsWith(".tex") || lower.endsWith(".latex")) return chunkMarkdownText(extractLatexMarkdown(text));
  return chunkMarkdownText(text);
}
