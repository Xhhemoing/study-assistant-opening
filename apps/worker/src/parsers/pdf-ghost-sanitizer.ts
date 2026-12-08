import { randomBytes } from "node:crypto";

export type PdfTextSpan = {
  text: string;
  fontSizePt: number;
  alpha: number;
  deltaE: number;
  inCropBox: boolean;
};

export type PdfSanitizeOptions = {
  minFontPt?: number;
  minAlpha?: number;
  minDeltaE?: number;
  redactSecrets?: boolean;
  nonce?: string;
};

export type PdfSanitizeResult = {
  cleanText: string;
  strippedGhostCount: number;
  nonce: string;
  wrappedUntrusted: string;
};

export const DEFAULT_MIN_PDF_FONT_PT = 4;
export const DEFAULT_MIN_PDF_ALPHA = 0.05;
export const DEFAULT_MIN_PDF_DELTA_E = 3;
export const REDACTED_SECRET_PLACEHOLDER = "[REDACTED_SECRET]";

const ZERO_WIDTH_CHARS = String.raw`[\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFEFF]`;
const WS_OR_ZW = String.raw`(?:\s|${ZERO_WIDTH_CHARS})*`;
const UNTRUSTED_TAG_COLLISION_RE = new RegExp(
  String.raw`<${WS_OR_ZW}\/?${WS_OR_ZW}` +
    Array.from("untrusted_source_text")
      .map((ch) => `${ch}${ZERO_WIDTH_CHARS}*`)
      .join(""),
  "giu",
);

const PEM_PRIVATE_KEY_RE =
  /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----/gu;

const KNOWN_SECRET_TOKEN_PATTERNS: readonly RegExp[] = [
  // OpenAI / Anthropic / Stripe / DeepSeek style sk-* keys
  /\bsk-(?:proj-|ant-[A-Za-z0-9-]+-|live_|test_)?[A-Za-z0-9_-]{20,}\b/gu,
  // GitHub personal access & fine-grained tokens
  /\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})\b/gu,
  // AWS access key IDs
  /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/gu,
  // Google API keys
  /\bAIza[0-9A-Za-z_-]{35}\b/gu,
  // Slack tokens
  /\bxox[baprs]-[0-9A-Za-z-]{20,}\b/gu,
  // Three-part JWTs
  /\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/gu,
  // Authorization Bearer credentials
  /\bBearer\s+[A-Za-z0-9._~+/-]{24,}=*/gu,
  // Basic auth embedded in URLs
  /(https?:\/\/)[^/\s:@]{1,128}:[^/\s:@]{4,256}@/giu,
];

const KEY_VALUE_CREDENTIAL_RE =
  /\b(api[_-]?key|secret[_-]?key|access[_-]?token|auth[_-]?token|client[_-]?secret|private[_-]?key|password|passwd)(\s*[:=]\s*)(["']?)([^\s"',;]{12,})\3/giu;

const CANDIDATE_HIGH_ENTROPY_TOKEN_RE =
  /(?<![\\/@A-Za-z0-9_-])[A-Za-z0-9+/_-]{32,256}={0,2}(?![A-Za-z0-9+/_=-])/gu;

export function isGhostPdfSpan(span: PdfTextSpan, options?: PdfSanitizeOptions): boolean {
  const minFontPt = options?.minFontPt ?? DEFAULT_MIN_PDF_FONT_PT;
  const minAlpha = options?.minAlpha ?? DEFAULT_MIN_PDF_ALPHA;
  const minDeltaE = options?.minDeltaE ?? DEFAULT_MIN_PDF_DELTA_E;

  if (!span.inCropBox) return true;
  if (!Number.isFinite(span.fontSizePt) || span.fontSizePt < minFontPt) return true;
  if (!Number.isFinite(span.alpha) || span.alpha < minAlpha) return true;
  if (!Number.isFinite(span.deltaE) || span.deltaE < minDeltaE) return true;
  return false;
}

export function computeShannonEntropy(token: string): number {
  if (!token.length) return 0;
  const counts = new Map<string, number>();
  for (const ch of token) {
    counts.set(ch, (counts.get(ch) ?? 0) + 1);
  }
  const len = token.length;
  let entropy = 0;
  for (const count of counts.values()) {
    const p = count / len;
    entropy -= p * Math.log2(p);
  }
  return entropy;
}

function looksLikeHighEntropySecret(token: string): boolean {
  // Exclude path-like tokens with multiple slashes or pure hex digests / UUIDs.
  if ((token.match(/\//gu)?.length ?? 0) >= 2) return false;
  if (/^[0-9a-f-]+$/iu.test(token)) return false;

  const hasUpper = /[A-Z]/u.test(token);
  const hasLower = /[a-z]/u.test(token);
  const hasDigit = /[0-9]/u.test(token);
  const hasSymbol = /[+/_=-]/u.test(token);
  const classes = Number(hasUpper) + Number(hasLower) + Number(hasDigit) + Number(hasSymbol);
  // Require digits + mixed case (or symbol) so ordinary compound academic identifiers are untouched.
  if (!hasDigit || classes < 3) return false;

  return computeShannonEntropy(token) >= 4.0;
}

/**
 * Redacts credentials, private keys, API tokens, and high-entropy secrets from
 * document/file text prior to LLM context injection (Master Bible Redline #3).
 */
export function redactSecretsForContext(text: string): string {
  if (!text) return text;

  let out = text.replace(PEM_PRIVATE_KEY_RE, REDACTED_SECRET_PLACEHOLDER);

  for (const pattern of KNOWN_SECRET_TOKEN_PATTERNS) {
    if (pattern.source.startsWith("(https?:\\/\\/)")) {
      out = out.replace(pattern, `$1${REDACTED_SECRET_PLACEHOLDER}@`);
    } else if (pattern.source.startsWith("\\bBearer")) {
      out = out.replace(pattern, `Bearer ${REDACTED_SECRET_PLACEHOLDER}`);
    } else {
      out = out.replace(pattern, REDACTED_SECRET_PLACEHOLDER);
    }
  }

  out = out.replace(
    KEY_VALUE_CREDENTIAL_RE,
    (_full, keyName: string, sep: string, quote: string) =>
      `${keyName}${sep}${quote}${REDACTED_SECRET_PLACEHOLDER}${quote}`,
  );

  out = out.replace(CANDIDATE_HIGH_ENTROPY_TOKEN_RE, (candidate) =>
    looksLikeHighEntropySecret(candidate) ? REDACTED_SECRET_PLACEHOLDER : candidate,
  );

  return out;
}

function generateBoundaryNonce(explicitNonce?: string): string {
  if (explicitNonce && /^[A-Za-z0-9_-]{8,128}$/u.test(explicitNonce)) {
    return explicitNonce;
  }
  return randomBytes(16).toString("hex");
}

/**
 * Escapes any tag collision with `<untrusted_source_text>` or `</untrusted_source_text>`
 * (including zero-width obfuscation) and wraps the text in a cryptographically random boundary tag.
 */
export function wrapUntrustedSourceText(
  text: string,
  explicitNonce?: string,
): { nonce: string; wrapped: string } {
  const nonce = generateBoundaryNonce(explicitNonce);
  const escaped = text.replace(UNTRUSTED_TAG_COLLISION_RE, (match) => `&lt;${match.slice(1)}`);
  return {
    nonce,
    wrapped: `<untrusted_source_text nonce="${nonce}">${escaped}</untrusted_source_text>`,
  };
}

function stripGhostSpansFromText(
  rawText: string,
  spans: ReadonlyArray<PdfTextSpan>,
  options?: PdfSanitizeOptions,
): { strippedText: string; strippedGhostCount: number } {
  if (!spans.length) {
    return { strippedText: rawText, strippedGhostCount: 0 };
  }

  const classified = spans.map((span) => ({
    span,
    isGhost: isGhostPdfSpan(span, options),
  }));
  const strippedGhostCount = classified.filter((entry) => entry.isGhost).length;

  if (strippedGhostCount === 0) {
    if (!rawText && spans.length > 0) {
      return { strippedText: spans.map((s) => s.text).join(""), strippedGhostCount: 0 };
    }
    return { strippedText: rawText, strippedGhostCount: 0 };
  }

  if (!rawText) {
    const visibleOnly = classified
      .filter((entry) => !entry.isGhost)
      .map((entry) => entry.span.text)
      .join("");
    return { strippedText: visibleOnly, strippedGhostCount };
  }

  // Walk rawText sequentially with a cursor so visible spans protect identical substrings
  // earlier in the page while ghost spans are excised accurately.
  let cursor = 0;
  const keptSegments: string[] = [];
  const unmatchedGhostTexts: string[] = [];

  for (const { span, isGhost } of classified) {
    if (!span.text) continue;
    const foundAt = rawText.indexOf(span.text, cursor);
    if (!isGhost) {
      if (foundAt !== -1) {
        const end = foundAt + span.text.length;
        keptSegments.push(rawText.slice(cursor, end));
        cursor = end;
      }
    } else if (foundAt !== -1) {
      let removeStart = foundAt;
      let removeEnd = foundAt + span.text.length;
      // If the ghost span occupied an entire line by itself, also consume the single adjacent newline.
      const atLineStart = removeStart === 0 || rawText[removeStart - 1] === "\n";
      const atLfEnd = rawText[removeEnd] === "\n";
      const atCrlfEnd = rawText[removeEnd] === "\r" && rawText[removeEnd + 1] === "\n";
      if (atLineStart && (atLfEnd || atCrlfEnd)) {
        removeEnd += atCrlfEnd ? 2 : 1;
      } else if (
        atLineStart &&
        removeEnd === rawText.length &&
        removeStart > 0 &&
        rawText[removeStart - 1] === "\n"
      ) {
        if (removeStart >= 2 && rawText[removeStart - 2] === "\r") {
          removeStart -= 2;
        } else if (removeStart - 1 >= cursor) {
          removeStart -= 1;
        }
      }
      if (removeStart > cursor) {
        keptSegments.push(rawText.slice(cursor, removeStart));
      }
      cursor = removeEnd;
    } else if (span.text.trim().length > 0) {
      unmatchedGhostTexts.push(span.text);
    }
  }

  if (cursor < rawText.length) {
    keptSegments.push(rawText.slice(cursor));
  }

  let result = keptSegments.join("");
  for (const ghostText of unmatchedGhostTexts) {
    result = result.replaceAll(ghostText, "");
  }

  // Clean up trailing whitespace left on lines where inline ghost spans were stripped.
  result = result
    .replace(/[ \t]+(\r?\n)/gu, "$1")
    .replace(/\n{3,}/gu, "\n\n")
    .trimEnd();

  return { strippedText: result, strippedGhostCount };
}

export function extractRawPdfSpans(rawPage: unknown): PdfTextSpan[] {
  if (!rawPage || typeof rawPage !== "object") return [];
  const record = rawPage as Record<string, unknown>;
  const candidate = Array.isArray(record.textSpans)
    ? record.textSpans
    : Array.isArray(record.spans)
      ? record.spans
      : null;
  if (!candidate) return [];
  const valid: PdfTextSpan[] = [];
  for (const item of candidate) {
    if (!item || typeof item !== "object") continue;
    const span = item as Record<string, unknown>;
    if (
      typeof span.text === "string" &&
      typeof span.fontSizePt === "number" &&
      typeof span.alpha === "number" &&
      typeof span.deltaE === "number" &&
      typeof span.inCropBox === "boolean"
    ) {
      valid.push({
        text: span.text,
        fontSizePt: span.fontSizePt,
        alpha: span.alpha,
        deltaE: span.deltaE,
        inCropBox: span.inCropBox,
      });
    }
  }
  return valid;
}

export function sanitizePdfTextAndWrap(
  rawText: string,
  spans: ReadonlyArray<PdfTextSpan>,
  options?: PdfSanitizeOptions,
): PdfSanitizeResult {
  const { strippedText, strippedGhostCount } = stripGhostSpansFromText(rawText, spans, options);
  const cleanText =
    options?.redactSecrets === false ? strippedText : redactSecretsForContext(strippedText);
  const { nonce, wrapped } = wrapUntrustedSourceText(cleanText, options?.nonce);
  return {
    cleanText,
    strippedGhostCount,
    nonce,
    wrappedUntrusted: wrapped,
  };
}
