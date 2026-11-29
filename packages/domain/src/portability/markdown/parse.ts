import type { LossEntry } from "@aistudy/contracts";
import { wikiTransclusionLoss } from "./loss";
import type { PortableBlock, PortableLink } from "./types";
import { blockMarker, GENERATED_FOOTNOTES_MARKER } from "./types";

const BLOCK_RE = /<!--\s*aistudy-block:([^\s>]+)\s*-->/g;
const WIKI_RE = /!\[\[[^\]]+\]\]/;
const FOOTNOTE_DEFINITIONS_RE = /^(?:\[\^[1-9]\d*\]: [^\r\n]+(?:\r?\n|$))+\s*$/u;
const FOOTNOTE_REF_RE = /\[\^([1-9]\d*)\]/gu;

export type ParsedBlockChunk = {
  block: PortableBlock;
  losses: LossEntry[];
  identity: { blockId: string; marker: string };
};

export function parseBlocks(body: string, documentId: string): ParsedBlockChunk[] {
  const chunks: ParsedBlockChunk[] = [];
  const [contentBody, footnoteLabels] = splitFootnoteTail(body);
  const matches = [...contentBody.matchAll(BLOCK_RE)];
  for (let index = 0; index < matches.length; index += 1) {
    const match = matches[index];
    if (!match || match.index === undefined) continue;
    const blockId = match[1] ?? `imported-block-${index + 1}`;
    const start = match.index + match[0].length;
    const end = matches[index + 1]?.index ?? contentBody.length;
    const content = stripFootnoteReferences(contentBody.slice(start, end).trim(), footnoteLabels);
    chunks.push(parseChunk(blockId, content, documentId));
  }
  return chunks;
}

function splitFootnoteTail(body: string): [string, ReadonlySet<string>] {
  const markerIndex = body.lastIndexOf(`\n${GENERATED_FOOTNOTES_MARKER}`);
  if (markerIndex < 0) return [body, new Set()];
  const content = body.slice(0, markerIndex);
  const tail = body.slice(markerIndex + GENERATED_FOOTNOTES_MARKER.length + 1);
  const separator = /^\r?\n\r?\n/.exec(tail);
  if (!separator) return [body, new Set()];
  const definitions = tail.slice(separator[0].length);
  if (!FOOTNOTE_DEFINITIONS_RE.test(definitions)) return [body, new Set()];
  const labels = new Set([...definitions.matchAll(/^\[\^([1-9]\d*)\]: /gmu)].map((match) => match[1]!));
  const referenced = new Set([...content.matchAll(FOOTNOTE_REF_RE)].map((match) => match[1]!));
  if (hasOpenFence(content) || [...labels].some((label) => !referenced.has(label))) return [body, new Set()];
  return [content, labels];
}

function stripFootnoteReferences(content: string, labels: ReadonlySet<string>): string {
  if (!labels.size) return content;
  const suffix = /(?:\[\^[1-9]\d*\])+$/u.exec(content);
  if (!suffix || hasOpenFence(content)) return content;
  const remaining = suffix[0].replace(FOOTNOTE_REF_RE, (reference: string, label: string) =>
    labels.has(label) ? "" : reference,
  );
  return (content.slice(0, suffix.index) + remaining).trimEnd();
}

function hasOpenFence(content: string): boolean {
  let fence: string | undefined;
  for (const match of content.matchAll(/^ {0,3}(\x60{3,}|~{3,})([^\r\n]*)/gmu)) {
    const delimiter = match[1]!;
    const rest = match[2]!;
    if (fence) {
      if (delimiter[0] === fence[0] && delimiter.length >= fence.length && !rest.trim()) fence = undefined;
    } else if (delimiter[0] !== "\x60" || !rest.includes("\x60")) {
      fence = delimiter;
    }
  }
  return fence !== undefined;
}

function parseChunk(blockId: string, content: string, documentId: string): ParsedBlockChunk {
  const identity = { blockId, marker: blockMarker(blockId) };
  const unsupported = content.match(/^<!--\s*aistudy-unsupported:([^\s>]+)\s*-->/);
  if (unsupported) {
    const feature = unsupported[1] ?? "unknown";
    return {
      identity,
      losses: [{
        code: "unsupported-block",
        feature,
        message: "Unsupported Markdown feature was preserved only as a marker.",
        blockId,
        documentId,
      }],
      block: { id: blockId, kind: "unsupported", feature, detail: "" },
    };
  }
  if (content.startsWith("```")) return { identity, losses: [], block: parseCode(blockId, content) };
  if (content.startsWith("$$")) {
    const math = content.replace(/^\$\$\s*/, "").replace(/\s*\$\$$/, "");
    return { identity, losses: [], block: { id: blockId, kind: "math", text: math.trim() } };
  }
  if (content.startsWith("|")) return { identity, losses: [], block: parseTable(blockId, content) };
  if (content.startsWith("![")) return { identity, losses: [], block: parseAttachment(blockId, content) };
  const heading = content.match(/^(#{1,6})\s+(.*)$/);
  if (heading) {
    const level = Math.min(heading[1]?.length ?? 1, 6) as 1 | 2 | 3 | 4 | 5 | 6;
    return { identity, losses: [], block: { id: blockId, kind: "heading", level, text: heading[2] ?? "" } };
  }
  const ordered = content.match(/^\d+\.\s+(.*)$/);
  if (ordered) {
    return { identity, losses: [], block: { id: blockId, kind: "list-item", ordered: true, text: ordered[1] ?? "" } };
  }
  const bullet = content.match(/^[-*]\s+(.*)$/);
  if (bullet) {
    return { identity, losses: [], block: { id: blockId, kind: "list-item", ordered: false, text: bullet[1] ?? "" } };
  }
  return parseParagraph(blockId, content, documentId, identity);
}

function parseParagraph(
  blockId: string,
  content: string,
  documentId: string,
  identity: ParsedBlockChunk["identity"],
): ParsedBlockChunk {
  const { text, links } = extractLinks(content);
  const losses: LossEntry[] = [];
  if (WIKI_RE.test(text) || WIKI_RE.test(content)) {
    losses.push(wikiTransclusionLoss(documentId, blockId));
  }
  return { identity, losses, block: { id: blockId, kind: "paragraph", text, links } };
}

function extractLinks(markdown: string): { text: string; links: PortableLink[] } {
  const links: PortableLink[] = [];
  const text = markdown.replace(/\[([^\]]+)\]\(([^)]+)\)/g, (_, label: string, href: string) => {
    links.push({ label, href });
    return label;
  });
  return { text, links };
}

function parseCode(blockId: string, content: string): PortableBlock {
  const match = content.match(/^```([^\r\n]*)\r?\n([\s\S]*?)\r?\n```$/);
  return {
    id: blockId,
    kind: "code",
    language: (match?.[1] ?? "").trim(),
    text: match?.[2] ?? content.replace(/^```[^\n]*\n?/, "").replace(/\n?```$/, ""),
  };
}

function parseTable(blockId: string, content: string): PortableBlock {
  const lines = content.split(/\r?\n/).filter((line) => line.trim().startsWith("|"));
  const cells = (line: string) => line.split("|").slice(1, -1).map((cell) => cell.trim());
  const headers = cells(lines[0] ?? "");
  const rows = lines.slice(1).filter((line) => !/^\|[\s:|-]+\|$/.test(line.trim())).map(cells);
  return { id: blockId, kind: "table", headers, rows };
}

function parseAttachment(blockId: string, content: string): PortableBlock {
  const match = content.match(/^!\[([^\]]*)\]\(([^)]+)\)/);
  const href = match?.[2] ?? "";
  const filename = href.split("/").at(-1) || "attachment";
  return { id: blockId, kind: "attachment", filename, href, alt: match?.[1] ?? "" };
}
