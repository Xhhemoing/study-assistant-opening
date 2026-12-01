import type { AttachmentManifestEntry, LossEntry, PortabilityManifest } from "@aistudy/contracts";
import { formatMarkdownAiMetadataComment, type ImplicitAiMetadata } from "../../opening/ai-content-label";
import { emptyLossReport, unsupportedBlockLoss } from "./loss";
import { serializePortableDocuments } from "./serialize";
import type { PortableDocument } from "./types";
import { blockMarker } from "./types";

export type MarkdownDocumentExport = {
  markdown: string;
  manifest: PortabilityManifest;
  lossReport: ReturnType<typeof emptyLossReport>;
};

export function exportMarkdown(
  document: PortableDocument,
  options: { extraLosses?: LossEntry[]; aiMetadata?: ImplicitAiMetadata } = {},
): MarkdownDocumentExport {
  return exportDocuments([document], options.extraLosses, options.aiMetadata);
}

export function exportMarkdownBundle(
  documents: PortableDocument[],
  options: { aiMetadata?: ImplicitAiMetadata } = {},
): MarkdownDocumentExport {
  return exportDocuments(documents, [], options.aiMetadata);
}

function attachMarkdownAiMetadata(markdown: string, aiMetadata?: ImplicitAiMetadata): string {
  if (!aiMetadata || !markdown) return markdown;
  const comment = formatMarkdownAiMetadataComment(aiMetadata);
  const frontmatterMatch = markdown.match(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/);
  if (frontmatterMatch) {
    const prefix = frontmatterMatch[0];
    const rest = markdown.slice(prefix.length).replace(/^\r?\n/, "");
    return rest ? `${prefix}\n${comment}\n\n${rest}` : `${prefix}\n${comment}\n`;
  }
  return `${comment}\n\n${markdown}`;
}

function exportDocuments(
  documents: PortableDocument[],
  extraLosses: LossEntry[] = [],
  aiMetadata?: ImplicitAiMetadata,
): MarkdownDocumentExport {
  const losses = [...extraLosses];
  const attachments: AttachmentManifestEntry[] = [];
  const blockIdentities = documents.flatMap((document) => document.blocks.map((block) => {
    if (block.kind === "unsupported") {
      losses.push(unsupportedBlockLoss(document.id, block.id, block.feature));
    }
    if (block.kind === "attachment") {
      attachments.push({
        id: block.id,
        filename: block.filename,
        mediaType: block.mediaType ?? "application/octet-stream",
        href: block.href,
      });
    }
    return { blockId: block.id, marker: blockMarker(block.id) };
  }));
  return {
    markdown: attachMarkdownAiMetadata(serializePortableDocuments(documents), aiMetadata),
    manifest: {
      attachments,
      blockIdentities,
      sourceFiles: documents.flatMap((document) => document.sourceFiles),
    },
    lossReport: emptyLossReport(losses),
  };
}
