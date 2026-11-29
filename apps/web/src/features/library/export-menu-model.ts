import type { LossReport } from "@aistudy/contracts";

export const markdownExportDescription = "保留来源与页码脚注，自动过滤受保护答案、已撤回资料及其相关内容。";

export function buildMarkdownExportRequest(documentId?: string): { documentId?: string } {
  return documentId ? { documentId } : {};
}

export function buildAnkiExportRequest(cardId?: string): { cardId?: string } {
  return cardId ? { cardId } : {};
}

export function markdownExportCopy(lossReport: Pick<LossReport, "claimedLossless" | "losses">): {
  headline: string;
  lossSummary: string;
  disclaimer: string;
} {
  return projectionCopy("Markdown", lossReport);
}

export function ankiExportCopy(lossReport: Pick<LossReport, "claimedLossless" | "losses">): {
  headline: string;
  lossSummary: string;
  disclaimer: string;
} {
  return projectionCopy("Anki", lossReport);
}

function projectionCopy(
  kind: string,
  lossReport: Pick<LossReport, "claimedLossless" | "losses">,
): { headline: string; lossSummary: string; disclaimer: string } {
  const count = lossReport.losses.length;
  return {
    headline: `${kind} 导出`,
    lossSummary: count === 0
      ? `本次没有列出额外损失项，但 ${kind} 仍不是完整备份。`
      : `有 ${count} 项信息未能随 ${kind} 导出。`,
    disclaimer: `${kind} 只是便于在别处使用的导出，不是完整备份。`,
  };
}
