export const AI_CONTENT_LABEL_STANDARD = "GB-45438-2025" as const;
export const AI_CONTENT_LABEL_PROVIDER = "AIstudy" as const;
export const SVG_AI_METADATA_ID = "aistudy-ai-label" as const;
export const MARKDOWN_AI_METADATA_PREFIX = "aistudy-ai-label:" as const;

export type AiContentLabelLocale = "zh" | "en";
export type AiContentLabelKind = "assistant" | "feedback" | "share_poster" | "export";

export type ImplicitAiMetadataParams = {
  kind: AiContentLabelKind;
  generatedAt: string;
  modelLabel?: string;
  contentId?: string;
};

export type ImplicitAiMetadata = {
  standard: typeof AI_CONTENT_LABEL_STANDARD;
  provider: typeof AI_CONTENT_LABEL_PROVIDER;
  generatedByAi: true;
  kind: AiContentLabelKind;
  generatedAt: string;
  modelLabel?: string;
  contentId?: string;
};

const EXPLICIT_LABELS: Record<AiContentLabelLocale, Record<AiContentLabelKind, string>> = {
  zh: {
    assistant: "AI 辅助生成 · AIstudy",
    feedback: "AI 辅助反馈 · AIstudy",
    share_poster: "AI 辅助生成 · AIstudy",
    export: "AI 辅助生成内容 · AIstudy",
  },
  en: {
    assistant: "AI-assisted · AIstudy",
    feedback: "AI-assisted feedback · AIstudy",
    share_poster: "AI-assisted · AIstudy",
    export: "AI-assisted content · AIstudy",
  },
};

function isDisallowedXmlOrControlCode(code: number): boolean {
  return (
    (code >= 0x00 && code <= 0x08)
    || code === 0x0b
    || code === 0x0c
    || (code >= 0x0e && code <= 0x1f)
    || (code >= 0x7f && code <= 0x9f)
    || code === 0xfffe
    || code === 0xffff
  );
}

/**
 * Strip ASCII/C1 control characters, U+FFFE/U+FFFF, and unpaired UTF-16 surrogates
 * while preserving valid surrogate pairs so metadata is safe in both XML and Markdown.
 */
function sanitizeMetadataString(value: string): string {
  let out = "";
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code >= 0xd800 && code <= 0xdbff) {
      const next = i + 1 < value.length ? value.charCodeAt(i + 1) : 0;
      if (next >= 0xdc00 && next <= 0xdfff) {
        out += value.slice(i, i + 2);
        i += 1;
      }
      continue;
    }
    if (code >= 0xdc00 && code <= 0xdfff) continue;
    if (isDisallowedXmlOrControlCode(code)) continue;
    out += value[i]!;
  }
  return out.replace(/[\r\n\t]+/g, " ").trim();
}

function escapeXmlText(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function normalizeImplicitMetadata(meta: ImplicitAiMetadata): ImplicitAiMetadata {
  const generatedAt = sanitizeMetadataString(meta.generatedAt);
  const modelLabel = meta.modelLabel !== undefined ? sanitizeMetadataString(meta.modelLabel) : "";
  const contentId = meta.contentId !== undefined ? sanitizeMetadataString(meta.contentId) : "";
  return {
    standard: AI_CONTENT_LABEL_STANDARD,
    provider: AI_CONTENT_LABEL_PROVIDER,
    generatedByAi: true,
    kind: meta.kind,
    generatedAt,
    ...(modelLabel ? { modelLabel } : {}),
    ...(contentId ? { contentId } : {}),
  };
}

export function buildExplicitAiContentLabel(
  locale: AiContentLabelLocale,
  kind: AiContentLabelKind,
): string {
  return EXPLICIT_LABELS[locale][kind];
}

export function buildImplicitAiMetadata(params: ImplicitAiMetadataParams): ImplicitAiMetadata {
  return normalizeImplicitMetadata({
    standard: AI_CONTENT_LABEL_STANDARD,
    provider: AI_CONTENT_LABEL_PROVIDER,
    generatedByAi: true,
    kind: params.kind,
    generatedAt: params.generatedAt,
    ...(params.modelLabel !== undefined ? { modelLabel: params.modelLabel } : {}),
    ...(params.contentId !== undefined ? { contentId: params.contentId } : {}),
  });
}

export function formatSvgAiMetadataBlock(meta: ImplicitAiMetadata): string {
  const normalized = normalizeImplicitMetadata(meta);
  const payload = escapeXmlText(JSON.stringify(normalized));
  return `<metadata id="${SVG_AI_METADATA_ID}">${payload}</metadata>`;
}

export function formatMarkdownAiMetadataComment(meta: ImplicitAiMetadata): string {
  const normalized = normalizeImplicitMetadata(meta);
  // Escape "--", "<", and ">" with valid JSON Unicode escapes so the comment can
  // never break HTML/XML comment syntax while remaining strictly JSON.parse-able.
  const payload = JSON.stringify(normalized)
    .replaceAll("--", "\\u002d\\u002d")
    .replaceAll("<", "\\u003c")
    .replaceAll(">", "\\u003e");
  return `<!-- ${MARKDOWN_AI_METADATA_PREFIX} ${payload} -->`;
}
