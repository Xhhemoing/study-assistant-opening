import { serializeFrontmatter } from "./frontmatter";
import type { PortableBlock, PortableDocument, PortableLink } from "./types";
import { blockMarker, GENERATED_FOOTNOTES_MARKER } from "./types";

export function serializeBlock(block: PortableBlock, references = ""): string {
  const marker = `<!-- ${blockMarker(block.id)} -->`;
  const separate = block.kind === "code" || block.kind === "math" || block.kind === "table" || block.kind === "unsupported";
  return `${marker}\n${serializeBlockBody(block)}${references && separate ? "\n\n" : ""}${references}`;
}

export function serializePortableDocument(document: PortableDocument): string {
  return serializePortableDocuments([document]);
}

export function serializePortableDocuments(documents: PortableDocument[]): string {
  const usedLabels = new Set<string>();
  if (documents.some((doc) => doc.footnotes?.length || doc.blocks.some((block) => block.footnotes?.length))) {
    for (const doc of documents) {
      for (const block of doc.blocks) {
        for (const match of serializeBlockBody(block).matchAll(/\[\^(\d+)\]/gu)) usedLabels.add(match[1]!);
      }
    }
  }
  const definitions: string[] = [];
  let number = 0;
  const reference = (notes: readonly string[] = []) => [...new Set(notes.map(footnoteText).filter(Boolean))].map((text) => {
    do { number += 1; } while (usedLabels.has(String(number)));
    const label = `[^${number}]`;
    definitions.push(`${label}: ${text}`);
    return label;
  }).join("");
  const markdown = documents.map((doc) => serializeDocumentBody(doc, reference)).join("\n");
  return definitions.length ? `${markdown}\n${GENERATED_FOOTNOTES_MARKER}\n\n${definitions.join("\n")}\n` : markdown;
}

function footnoteText(note: string) {
  return note.replace(/\s+/gu, " ").trim().replace(/[\\[\]<>*_`&~]/gu, "\\$&");
}

function serializeDocumentBody(
  document: PortableDocument,
  reference: (notes?: readonly string[]) => string,
): string {
  const references = reference(document.footnotes);
  return [
    serializeFrontmatter(document),
    "",
    ...(references ? [`来源${references}`, ""] : []),
    document.blocks.map((block) => serializeBlock(block, reference(block.footnotes))).join("\n\n"),
    "",
  ].join("\n");
}

function serializeBlockBody(block: PortableBlock): string {
  switch (block.kind) {
    case "heading":
      return `${"#".repeat(block.level)} ${block.text}`;
    case "paragraph":
      return injectLinks(block.text, block.links);
    case "list-item":
      return block.ordered ? `1. ${block.text}` : `- ${block.text}`;
    case "code":
      return `\`\`\`${block.language}\n${block.text}\n\`\`\``;
    case "math":
      return `$$\n${block.text}\n$$`;
    case "table":
      return serializeTable(block.headers, block.rows);
    case "attachment":
      return `![${block.alt}](${block.href})`;
    case "unsupported":
      return `<!-- aistudy-unsupported:${block.feature} -->`;
  }
}

function serializeTable(headers: string[], rows: string[][]): string {
  const line = (cells: string[]) => `| ${cells.join(" | ")} |`;
  const separator = `| ${headers.map(() => "---").join(" | ")} |`;
  return [line(headers), separator, ...rows.map(line)].join("\n");
}

function injectLinks(text: string, links: PortableLink[]): string {
  let next = text;
  for (const link of links) {
    const already = `[${link.label}](${link.href})`;
    if (next.includes(already)) continue;
    const index = next.indexOf(link.label);
    if (index >= 0) {
      next = `${next.slice(0, index)}[${link.label}](${link.href})${next.slice(index + link.label.length)}`;
      continue;
    }
    next = `${next} [${link.label}](${link.href})`.trim();
  }
  return next;
}
