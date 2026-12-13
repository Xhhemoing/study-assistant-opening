/**
 * Zero-DB, client-only URL-Hash codec for `/try#duel=<base64url>` challenge sharing.
 * Pure browser-safe TypeScript: strictly validates whitelist IDs & numeric bounds,
 * forbids arbitrary free-text fields (XSS-safe), and never encodes fake cohort statistics.
 */

export const TRY_DUEL_HASH_PREFIX = "#duel=";
export const TRY_DUEL_MAX_HASH_CHARS = 256;

const SAFE_CHALLENGE_ID_RE = /^[a-z0-9][a-z0-9_-]{1,47}$/;
const SAFE_BASE64URL_RE = /^[A-Za-z0-9_-]+$/;

export type TryDuelChallengePayload = Readonly<{
  v: 1;
  challengeId: string;
  failedLine: number;
  elapsedSec: number;
}>;

function toBase64UrlUtf8(raw: string): string {
  if (typeof Buffer !== "undefined") {
    return Buffer.from(raw, "utf8").toString("base64url");
  }
  const bytes = new TextEncoder().encode(raw);
  let binary = "";
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]!);
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function fromBase64UrlUtf8(encoded: string): string | null {
  if (!encoded || !SAFE_BASE64URL_RE.test(encoded)) return null;
  try {
    if (typeof Buffer !== "undefined") {
      return Buffer.from(encoded, "base64url").toString("utf8");
    }
    const padded = encoded.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (encoded.length % 4)) % 4);
    const binary = atob(padded);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }
    return new TextDecoder().decode(bytes);
  } catch {
    return null;
  }
}

function isValidPayload(
  value: unknown,
  allowedChallengeIds?: ReadonlySet<string>,
): value is TryDuelChallengePayload {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj);
  if (keys.length !== 4) return false;
  if (obj.v !== 1) return false;
  if (typeof obj.challengeId !== "string" || !SAFE_CHALLENGE_ID_RE.test(obj.challengeId)) return false;
  if (allowedChallengeIds && !allowedChallengeIds.has(obj.challengeId)) return false;
  if (
    typeof obj.failedLine !== "number" ||
    !Number.isInteger(obj.failedLine) ||
    obj.failedLine < 1 ||
    obj.failedLine > 99
  ) {
    return false;
  }
  if (
    typeof obj.elapsedSec !== "number" ||
    !Number.isInteger(obj.elapsedSec) ||
    obj.elapsedSec < 1 ||
    obj.elapsedSec > 600
  ) {
    return false;
  }
  return true;
}

export function encodeTryDuelHash(
  input: Readonly<{ challengeId: string; failedLine: number; elapsedSec: number }>,
  options?: Readonly<{ allowedChallengeIds?: ReadonlySet<string> }>,
): string | null {
  const payload: TryDuelChallengePayload = {
    v: 1,
    challengeId: input.challengeId,
    failedLine: input.failedLine,
    elapsedSec: input.elapsedSec,
  };
  if (!isValidPayload(payload, options?.allowedChallengeIds)) return null;
  const hash = `${TRY_DUEL_HASH_PREFIX}${toBase64UrlUtf8(JSON.stringify(payload))}`;
  return hash.length <= TRY_DUEL_MAX_HASH_CHARS ? hash : null;
}

export function parseTryDuelHash(
  rawHash: string,
  options?: Readonly<{ allowedChallengeIds?: ReadonlySet<string> }>,
): TryDuelChallengePayload | null {
  const trimmed = rawHash.trim();
  if (trimmed.length === 0 || trimmed.length > TRY_DUEL_MAX_HASH_CHARS) return null;
  if (!trimmed.startsWith(TRY_DUEL_HASH_PREFIX)) return null;
  const encoded = trimmed.slice(TRY_DUEL_HASH_PREFIX.length);
  const decoded = fromBase64UrlUtf8(encoded);
  if (!decoded) return null;
  try {
    const parsed: unknown = JSON.parse(decoded);
    if (!isValidPayload(parsed, options?.allowedChallengeIds)) return null;
    return Object.freeze({
      v: 1 as const,
      challengeId: parsed.challengeId,
      failedLine: parsed.failedLine,
      elapsedSec: parsed.elapsedSec,
    });
  } catch {
    return null;
  }
}
