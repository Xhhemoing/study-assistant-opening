/**
 * Read-only display-layer math delimiter repair for LLM / streaming Markdown output.
 * Never mutates persisted source text, drafts, or grading inputs; guarantees O(n) time
 * and strict idempotence: `repairMathForDisplay(repairMathForDisplay(s).text).repaired === false`.
 */
export type RepairedMathDisplay = { text: string; repaired: boolean };

type Segment = { isCode: boolean; value: string };

const BLOCK_MATH_ENVS = new Set([
  "aligned", "align", "align*", "matrix", "pmatrix", "bmatrix", "Bmatrix",
  "vmatrix", "Vmatrix", "cases", "gathered", "equation", "equation*", "split",
]);
const MAX_ENV_NAME_LEN = 24;

const isDigit = (ch: string | undefined) => ch !== undefined && ch >= "0" && ch <= "9";
const isHSpace = (ch: string | undefined) => ch === " " || ch === "\t";

function isEscaped(s: string, index: number): boolean {
  let n = 0;
  for (let i = index - 1; i >= 0 && s[i] === "\\"; i -= 1) n += 1;
  return (n & 1) === 1;
}

function parseFenceOpen(line: string): { quoteDepth: number; fenceChar: "`" | "~"; fenceLen: number } | null {
  let idx = 0;
  let quoteDepth = 0;
  while (idx < line.length) {
    let p = idx;
    while (p < line.length && isHSpace(line[p])) p += 1;
    if (line[p] === ">") {
      quoteDepth += 1;
      idx = p + 1;
      if (idx < line.length && isHSpace(line[idx])) idx += 1;
      continue;
    }
    idx = p;
    break;
  }
  const ch = line[idx];
  if (ch !== "`" && ch !== "~") return null;
  let end = idx + 1;
  while (end < line.length && line[end] === ch) end += 1;
  const fenceLen = end - idx;
  if (fenceLen < 3) return null;
  if (ch === "`" && line.indexOf("`", end) !== -1) return null;
  return { quoteDepth, fenceChar: ch, fenceLen };
}

function stripQuotePrefix(line: string, depth: number): string | null {
  let idx = 0;
  for (let d = 0; d < depth; d += 1) {
    while (idx < line.length && isHSpace(line[idx])) idx += 1;
    if (line[idx] !== ">") return null;
    idx += 1;
    if (idx < line.length && isHSpace(line[idx])) idx += 1;
  }
  return line.slice(idx);
}

function isFenceClose(trimmed: string, fenceChar: string, fenceLen: number): boolean {
  if (trimmed.length < fenceLen) return false;
  for (let k = 0; k < trimmed.length; k += 1) {
    if (trimmed[k] !== fenceChar) return false;
  }
  return true;
}

function splitInlineCode(chunk: string): Segment[] {
  if (!chunk.includes("`")) return [{ isCode: false, value: chunk }];
  const runsByLen = new Map<number, number[]>();
  for (let i = 0; i < chunk.length; ) {
    if (chunk[i] !== "`") { i += 1; continue; }
    let end = i + 1;
    while (end < chunk.length && chunk[end] === "`") end += 1;
    const list = runsByLen.get(end - i) ?? [];
    list.push(i);
    runsByLen.set(end - i, list);
    i = end;
  }
  const cursorByLen = new Map<number, number>();
  const segments: Segment[] = [];
  let textStart = 0;
  for (let i = 0; i < chunk.length; ) {
    if (chunk[i] !== "`") { i += 1; continue; }
    let end = i + 1;
    while (end < chunk.length && chunk[end] === "`") end += 1;
    const len = end - i;
    if (isEscaped(chunk, i)) { i = end; continue; }
    const list = runsByLen.get(len)!;
    let cursor = cursorByLen.get(len) ?? 0;
    while (cursor < list.length && list[cursor]! <= i) cursor += 1;
    cursorByLen.set(len, cursor);
    if (cursor < list.length) {
      const closePos = list[cursor]!;
      if (i > textStart) segments.push({ isCode: false, value: chunk.slice(textStart, i) });
      segments.push({ isCode: true, value: chunk.slice(i, closePos + len) });
      i = closePos + len;
      textStart = i;
    } else i = end;
  }
  if (textStart < chunk.length) segments.push({ isCode: false, value: chunk.slice(textStart) });
  return segments;
}

function segmentMarkdownCode(text: string): Segment[] {
  const segments: Segment[] = [];
  let plainStart = 0;
  for (let pos = 0; pos < text.length; ) {
    const nl = text.indexOf("\n", pos);
    const lineEnd = nl === -1 ? text.length : nl;
    const nextLine = nl === -1 ? text.length : nl + 1;
    const rawLineEnd = lineEnd > pos && text[lineEnd - 1] === "\r" ? lineEnd - 1 : lineEnd;
    const openFence = parseFenceOpen(text.slice(pos, rawLineEnd));
    if (openFence) {
      if (pos > plainStart) segments.push(...splitInlineCode(text.slice(plainStart, pos)));
      const { quoteDepth, fenceChar, fenceLen } = openFence;
      let scan = nextLine;
      let blockEnd = text.length;
      while (scan < text.length) {
        const cNl = text.indexOf("\n", scan);
        const cEnd = cNl === -1 ? text.length : cNl;
        const after = cNl === -1 ? text.length : cNl + 1;
        const rawCEnd = cEnd > scan && text[cEnd - 1] === "\r" ? cEnd - 1 : cEnd;
        const inner = stripQuotePrefix(text.slice(scan, rawCEnd), quoteDepth);
        if (inner === null) {
          blockEnd = scan;
          break;
        }
        if (isFenceClose(inner.trim(), fenceChar, fenceLen)) {
          blockEnd = after;
          break;
        }
        scan = after;
      }
      segments.push({ isCode: true, value: text.slice(pos, blockEnd) });
      pos = blockEnd;
      plainStart = blockEnd;
      continue;
    }
    pos = nextLine;
  }
  if (plainStart < text.length) segments.push(...splitInlineCode(text.slice(plainStart)));
  return segments;
}

function trimOutTail(out: string[], predicate: (ch: string) => boolean): void {
  while (out.length > 0) {
    const last = out[out.length - 1]!;
    let end = last.length;
    while (end > 0 && predicate(last[end - 1]!)) end -= 1;
    if (end === last.length) return;
    if (end === 0) out.pop();
    else { out[out.length - 1] = last.slice(0, end); return; }
  }
}

function emitDisplayMath(out: string[], body: string, nextChar: string | undefined): void {
  trimOutTail(out, isHSpace);
  const prev = out.length > 0 ? out[out.length - 1]!.at(-1) : undefined;
  if (prev !== undefined && prev !== "\n") out.push("\n");
  out.push(`$$\n${body}\n$$`);
  if (nextChar !== undefined && nextChar !== "\n" && nextChar !== "\r") out.push("\n");
}

function isBlankLineAt(s: string, nl: number): boolean {
  let p = nl + 1;
  while (p < s.length && (isHSpace(s[p]) || s[p] === "\r")) p += 1;
  return p < s.length && s[p] === "\n";
}

function findBlankLine(s: string, from: number): number {
  for (let k = from; k < s.length; k += 1) if (s[k] === "\n" && isBlankLineAt(s, k)) return k;
  return -1;
}

function findEscapedClose(s: string, from: number, closeChar: "]" | ")", stopAtBlank: boolean): { closeIdx: number; stopIdx: number } {
  for (let k = from; k < s.length; ) {
    if (stopAtBlank && s[k] === "\n" && isBlankLineAt(s, k)) return { closeIdx: -1, stopIdx: k };
    if (s[k] === "\\" && k + 1 < s.length) {
      if (s[k + 1] === closeChar) return { closeIdx: k, stopIdx: k };
      k += 2;
      continue;
    }
    k += 1;
  }
  return { closeIdx: -1, stopIdx: s.length };
}

function findDollar(s: string, from: number, double: boolean): number {
  for (let k = from; k < s.length; ) {
    if (s[k] === "\\") { k += 2; continue; }
    if (!double && s[k] === "\n" && isBlankLineAt(s, k)) return -1;
    if (s[k] === "$") {
      if (double) { if (s[k + 1] === "$") return k; }
      else return s[k + 1] === "$" ? -1 : k;
    }
    k += 1;
  }
  return -1;
}

function unwrapRedundantBrackets(trimmed: string): string | null {
  if (!trimmed.startsWith("\\[") || !trimmed.endsWith("\\]")) return null;
  if (findEscapedClose(trimmed, 2, "]", false).closeIdx !== trimmed.length - 2) return null;
  const inner = trimmed.slice(2, -2).trim();
  return inner.length > 0 ? inner : null;
}

function hasUnescapedDollar(s: string): boolean {
  for (let k = 0; k < s.length; ) {
    if (s[k] === "\\") { k += 2; continue; }
    if (s[k] === "$") return true;
    k += 1;
  }
  return false;
}

function endsWithUnescapedDollar(out: string[]): boolean {
  if (out.length === 0) return false;
  const last = out[out.length - 1]!;
  if (!last.endsWith("$")) return false;
  let slashes = 0;
  let idx = out.length - 1;
  let pos = last.length - 2;
  while (idx >= 0) {
    const part = out[idx]!;
    while (pos >= 0 && part[pos] === "\\") {
      slashes += 1;
      pos -= 1;
    }
    if (pos >= 0) break;
    idx -= 1;
    pos = idx >= 0 ? out[idx]!.length - 1 : -1;
  }
  return (slashes & 1) === 0;
}

function findCloseBraceWithin(s: string, from: number, maxLen: number): number {
  const limit = Math.min(s.length, from + maxLen + 1);
  for (let k = from; k < limit; k += 1) {
    if (s[k] === "}") return k;
  }
  return -1;
}

function findMatchingEnvEnd(s: string, from: number, env: string): number {
  const openToken = `\\begin{${env}}`;
  const closeToken = `\\end{${env}}`;
  let depth = 1;
  for (let pos = from; pos < s.length; ) {
    const slash = s.indexOf("\\", pos);
    if (slash === -1) return -1;
    if (s.startsWith(openToken, slash)) {
      depth += 1;
      pos = slash + openToken.length;
    } else if (s.startsWith(closeToken, slash)) {
      if (--depth === 0) return slash + closeToken.length;
      pos = slash + closeToken.length;
    } else {
      pos = slash + 2;
    }
  }
  return -1;
}

function stripHalfClosedDollar(raw: string): string {
  let end = raw.length;
  while (end > 0 && /\s/.test(raw[end - 1]!)) end -= 1;
  return end > 0 && raw[end - 1] === "$" && !isEscaped(raw, end - 1) ? raw.slice(0, end - 1) : raw;
}

function repairTextSegment(s: string): string {
  const out: string[] = [];
  let plainStart = 0;
  let noMoreDoubleDollar = false;
  let noMoreCloseBracket = false;
  let noCloseParenUntil = -1;
  const unclosedEnvs = new Set<string>();
  const flush = (upTo: number) => { if (upTo > plainStart) out.push(s.slice(plainStart, upTo)); };
  const skipHSpace = (pos: number) => { while (pos < s.length && isHSpace(s[pos])) pos += 1; return pos; };

  for (let i = 0; i < s.length; ) {
    const ch = s[i];
    if (ch === "\\" && i + 1 < s.length && (s[i + 1] === "\\" || s[i + 1] === "$")) { i += 2; continue; }

    if (ch === "$" && s[i + 1] === "$") {
      const closeIdx = noMoreDoubleDollar ? -1 : findDollar(s, i + 2, true);
      if (closeIdx !== -1) {
        const inner = s.slice(i + 2, closeIdx);
        const trimmed = inner.trim();
        const unwrapped = unwrapRedundantBrackets(trimmed);
        let ls = i - 1;
        while (ls >= 0 && isHSpace(s[ls])) ls -= 1;
        const cleanMultiline = (ls < 0 || s[ls] === "\n") && /^\r?\n/.test(inner) && /\n[ \t]*$/.test(inner)
          && (closeIdx + 2 === s.length || s[closeIdx + 2] === "\n" || s[closeIdx + 2] === "\r");
        if (unwrapped !== null || (inner.includes("\n") && !cleanMultiline && trimmed.length > 0)) {
          flush(i);
          const next = skipHSpace(closeIdx + 2);
          emitDisplayMath(out, unwrapped ?? trimmed, s[next]);
          i = plainStart = next;
        } else i = closeIdx + 2;
        continue;
      }
      noMoreDoubleDollar = true;
      flush(i);
      const blankIdx = findBlankLine(s, i + 2);
      const endPos = blankIdx === -1 ? s.length : blankIdx;
      const rawBody = stripHalfClosedDollar(s.slice(i + 2, endPos)).trim();
      const body = unwrapRedundantBrackets(rawBody) ?? rawBody;
      if (body.length === 0) { if (endPos === s.length) trimOutTail(out, (c) => /\s/.test(c)); }
      else emitDisplayMath(out, body, s[endPos]);
      i = plainStart = endPos;
      continue;
    }

    if (ch === "$") {
      const closeIdx = findDollar(s, i + 1, false);
      if (closeIdx > i + 1) {
        const isCurrency = isDigit(s[i + 1]) && (isDigit(s[closeIdx + 1]) || isHSpace(s[closeIdx - 1]));
        if (!isCurrency) { i = closeIdx + 1; continue; }
      }
      i += 1;
      continue;
    }

    if (ch === "\\" && s[i + 1] === "[") {
      const closeIdx = noMoreCloseBracket ? -1 : findEscapedClose(s, i + 2, "]", false).closeIdx;
      if (closeIdx !== -1) {
        const body = s.slice(i + 2, closeIdx).trim();
        if (body.length > 0) {
          flush(i);
          const next = skipHSpace(closeIdx + 2);
          emitDisplayMath(out, body, s[next]);
          i = plainStart = next;
        } else i = closeIdx + 2;
        continue;
      }
      noMoreCloseBracket = true;
      const blankIdx = findBlankLine(s, i + 2);
      const endPos = blankIdx === -1 ? s.length : blankIdx;
      const body = s.slice(i + 2, endPos).trim();
      if (body.length > 0) {
        flush(i);
        emitDisplayMath(out, body, s[endPos]);
        i = plainStart = endPos;
      } else i += 2;
      continue;
    }

    if (ch === "\\" && s[i + 1] === "(") {
      if (i >= noCloseParenUntil) {
        const { closeIdx, stopIdx } = findEscapedClose(s, i + 2, ")", true);
        if (closeIdx !== -1) {
          const body = s.slice(i + 2, closeIdx).trim();
          if (body.length > 0 && !hasUnescapedDollar(body)) {
            flush(i);
            const prefix = endsWithUnescapedDollar(out) ? " " : "";
            const suffix = s[closeIdx + 2] === "$" ? " " : "";
            out.push(`${prefix}$${body}$${suffix}`);
            i = plainStart = closeIdx + 2;
            continue;
          }
          i = closeIdx + 2;
          continue;
        }
        noCloseParenUntil = stopIdx;
      }
      i += 2;
      continue;
    }

    if (ch === "\\" && s.startsWith("\\begin{", i)) {
      const closeBrace = findCloseBraceWithin(s, i + 7, MAX_ENV_NAME_LEN);
      const env = closeBrace !== -1 ? s.slice(i + 7, closeBrace) : "";
      if (BLOCK_MATH_ENVS.has(env) && !unclosedEnvs.has(env)) {
        const endPos = findMatchingEnvEnd(s, closeBrace + 1, env);
        if (endPos !== -1) {
          flush(i);
          const next = skipHSpace(endPos);
          emitDisplayMath(out, s.slice(i, endPos).trim(), s[next]);
          i = plainStart = next;
          continue;
        }
        unclosedEnvs.add(env);
      }
    }
    i += 1;
  }

  flush(s.length);
  return out.length === 0 ? s : out.join("");
}

const PUNCT_OR_SYMBOL_RE = /[\p{P}\p{S}]/u;
const WORD_OR_CJK_RE = /[\p{L}\p{N}]/u;

function hasBlankLineBetween(s: string, from: number, to: number): boolean {
  for (let k = from; k < to; k += 1) {
    if (s[k] === "\n" && isBlankLineAt(s, k)) return true;
  }
  return false;
}

/**
 * CommonMark §6.2 flanking rules leave `**...**` unparsed (or invert bold across
 * adjacent spans) whenever a word/CJK char touches `**` next to punctuation/math
 * (e.g. `这叫**「闭集」**`, `必须满足**（闭且有界）**才能`, `求**f(x)**的导数`, `记作**$f(x)$**的值`).
 * Insert a single ASCII space only at exact flanking-failure boundaries, keeping
 * math spans untouched and preserving strict idempotence.
 */
function repairCjkStrongFlanking(s: string): string {
  if (!s.includes("**")) return s;
  const markers: number[] = [];
  for (let i = 0; i < s.length; ) {
    const ch = s[i]!;
    if (ch === "\\" && i + 1 < s.length) { i += 2; continue; }
    if (ch === "$" && s[i + 1] === "$") {
      const closeIdx = findDollar(s, i + 2, true);
      if (closeIdx !== -1) { i = closeIdx + 2; continue; }
      i += 2;
      continue;
    }
    if (ch === "$") {
      const closeIdx = findDollar(s, i + 1, false);
      if (closeIdx > i + 1) {
        const isCurrency = isDigit(s[i + 1]) && (isDigit(s[closeIdx + 1]) || isHSpace(s[closeIdx - 1]));
        if (!isCurrency) { i = closeIdx + 1; continue; }
      }
      i += 1;
      continue;
    }
    if (ch === "*" && s[i + 1] === "*") {
      let end = i + 2;
      while (end < s.length && s[end] === "*") end += 1;
      if (end - i === 2) markers.push(i);
      i = end;
      continue;
    }
    i += 1;
  }
  if (markers.length < 2) return s;

  const insertAt = new Set<number>();
  for (let m = 0; m < markers.length; ) {
    const openPos = markers[m]!;
    const afterOpen = s[openPos + 2];
    if (!afterOpen || /\s/.test(afterOpen)) { m += 1; continue; }
    let closeM = -1;
    for (let n = m + 1; n < markers.length; n += 1) {
      const candidate = markers[n]!;
      if (hasBlankLineBetween(s, openPos + 2, candidate)) break;
      const beforeClose = s[candidate - 1];
      if (beforeClose && !/\s/.test(beforeClose) && candidate > openPos + 2) {
        closeM = n;
        break;
      }
    }
    if (closeM === -1) { m += 1; continue; }
    const closePos = markers[closeM]!;
    const beforeOpen = openPos > 0 ? s[openPos - 1] : undefined;
    const beforeClose = s[closePos - 1];
    const afterClose = s[closePos + 2];
    if (beforeOpen && WORD_OR_CJK_RE.test(beforeOpen) && PUNCT_OR_SYMBOL_RE.test(afterOpen)) {
      insertAt.add(openPos);
    }
    if (beforeClose && PUNCT_OR_SYMBOL_RE.test(beforeClose) && afterClose && WORD_OR_CJK_RE.test(afterClose)) {
      insertAt.add(closePos + 2);
    }
    m = closeM + 1;
  }
  if (insertAt.size === 0) return s;

  const positions = [...insertAt].sort((a, b) => a - b);
  let out = "";
  let prev = 0;
  for (const pos of positions) {
    out += s.slice(prev, pos) + " ";
    prev = pos;
  }
  out += s.slice(prev);
  return out;
}

export function repairMathForDisplay(text: string): RepairedMathDisplay {
  if (!text) return { text, repaired: false };
  const segments = segmentMarkdownCode(text);
  let changed = false;
  const parts = segments.map((seg) => {
    if (seg.isCode) return seg.value;
    const next = repairCjkStrongFlanking(repairTextSegment(seg.value));
    if (next !== seg.value) changed = true;
    return next;
  });
  if (!changed) return { text, repaired: false };
  const output = parts.join("");
  return { text: output, repaired: output !== text };
}
