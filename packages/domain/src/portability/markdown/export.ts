import type { AttachmentManifestEntry, LossEntry, PortabilityManifest } from "@aistudy/contracts";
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
  options: { extraLosses?: LossEntry[] } = {},
): MarkdownDocumentExport {
  return exportDocuments([document], options.extraLosses);
}

export function exportMarkdownBundle(documents: PortableDocument[]): MarkdownDocumentExport {
  return exportDocuments(documents);
}

function exportDocuments(documents: PortableDocument[], extraLosses: LossEntry[] = []): MarkdownDocumentExport {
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
    markdown: serializePortableDocuments(documents),
    manifest: {
      attachments,
      blockIdentities,
      sourceFiles: documents.flatMap((document) => document.sourceFiles),
    },
    lossReport: emptyLossReport(losses),
  };
}
