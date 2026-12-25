import "server-only";

import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import type { QrUploadStatus } from "./workbench-contract";

/**
 * Single-use capability QR mobile-to-desktop paper draft handoff (03 §1.2 + Dot P1 #6):
 * - Zero SQL migrations (D16): short-lived capability tokens live in strictly bounded server memory
 *   (<= 48 tickets, <= 12 MB total bytes, <= 1 MB per image).
 * - Separates write-only mobile `token` (single-use upload, consumed once committed; explicit re-shoot mints a fresh token)
 *   from desktop-only `readToken` required to fetch the uploaded image (prevents upload token from reading back images).
 * - Two-phase idempotency (pending -> uploading -> ready): retrying the SAME `uploadRequestId` returns ready cleanly.
 */

const INITIAL_TTL_MS = 120_000;
const READY_READ_TTL_MS = 5 * 60_000;
const MAX_ACTIVE_TICKETS = 48;
const MAX_TICKETS_PER_OWNER = 4;
const MAX_IMAGE_DATA_URL_LEN = 1_000_000;
const MAX_TOTAL_IMAGE_BYTES = 12_000_000;
const ALLOWED_IMAGE_MIME_RE = /^data:image\/(?:png|jpeg|webp|svg\+xml);/i;
const ALLOWED_RASTER_IMAGE_MIME_RE = /^data:image\/(?:png|jpeg|webp);base64,/i;
const VALID_QR_TOKEN_RE = /^[A-Za-z0-9_-]{16,96}$/;

export function isValidQrUploadToken(raw: string): boolean {
  return VALID_QR_TOKEN_RE.test(raw);
}

type QrTicketRecord = {
  token: string;
  readToken: string;
  ownerScopeKey?: string;
  attemptId: string;
  revision: number;
  status: "pending" | "uploading" | "ready";
  expiresAtMs: number;
  lastUploadRequestId?: string;
  imageDataUrl?: string;
  imageWidth?: number;
  imageHeight?: number;
  imageHash?: string;
};

const globalForQr = globalThis as typeof globalThis & {
  __aistudyQrPublicTickets?: Map<string, QrTicketRecord>;
  __aistudyQrScopedTickets?: Map<string, QrTicketRecord>;
};
const publicTickets = (globalForQr.__aistudyQrPublicTickets ??= new Map<string, QrTicketRecord>());
const scopedTickets = (globalForQr.__aistudyQrScopedTickets ??= new Map<string, QrTicketRecord>());

function poolFor(ownerScopeKey?: string): Map<string, QrTicketRecord> {
  return ownerScopeKey ? scopedTickets : publicTickets;
}

function totalImageBytes(pool: Map<string, QrTicketRecord>): number {
  let bytes = 0;
  for (const rec of pool.values()) {
    bytes += rec.imageDataUrl?.length ?? 0;
  }
  return bytes;
}

function pruneExpired(pool: Map<string, QrTicketRecord>, nowMs: number): void {
  for (const [key, rec] of pool.entries()) {
    if (nowMs >= rec.expiresAtMs) pool.delete(key);
  }
  while (pool.size > MAX_ACTIVE_TICKETS || totalImageBytes(pool) > MAX_TOTAL_IMAGE_BYTES) {
    const oldest = pool.keys().next().value;
    if (!oldest) break;
    pool.delete(oldest);
  }
}

function pruneOwnerCap(ownerScopeKey: string): void {
  const ownedKeys: string[] = [];
  for (const [key, rec] of scopedTickets.entries()) {
    if (rec.ownerScopeKey && safeEqual(rec.ownerScopeKey, ownerScopeKey)) {
      ownedKeys.push(key);
    }
  }
  while (ownedKeys.length >= MAX_TICKETS_PER_OWNER) {
    const oldest = ownedKeys.shift();
    if (oldest) scopedTickets.delete(oldest);
  }
}

function safeEqual(a: string, b: string): boolean {
  const ba = Buffer.from(a);
  const bb = Buffer.from(b);
  return ba.length === bb.length && timingSafeEqual(ba, bb);
}

export function issueQrUploadTicket(input: {
  attemptId: string;
  revision: number;
  ownerScopeKey?: string;
  nowMs?: number;
}): Readonly<{ token: string; readToken: string; attemptId: string; revision: number; expiresAt: string }> {
  const now = input.nowMs ?? Date.now();
  const pool = poolFor(input.ownerScopeKey);
  pruneExpired(pool, now);
  if (input.ownerScopeKey) {
    pruneOwnerCap(input.ownerScopeKey);
  }
  const token = randomBytes(24).toString("base64url");
  const readToken = randomBytes(24).toString("base64url");
  const expiresAtMs = now + INITIAL_TTL_MS;
  pool.set(token, {
    token,
    readToken,
    ...(input.ownerScopeKey ? { ownerScopeKey: input.ownerScopeKey } : {}),
    attemptId: input.attemptId,
    revision: input.revision,
    status: "pending",
    expiresAtMs,
  });
  return {
    token,
    readToken,
    attemptId: input.attemptId,
    revision: input.revision,
    expiresAt: new Date(expiresAtMs).toISOString(),
  };
}

/**
 * GET preview NEVER consumes the ticket (protects against WeChat link pre-fetch).
 * Returns full `imageDataUrl` ONLY when desktop provides matching `readToken` (Dot P1 #6).
 */
export function inspectQrUploadTicket(input: {
  token: string;
  readToken?: string;
  ownerScopeKey?: string;
  expectedAttemptId?: string;
  expectedRevision?: number;
  nowMs?: number;
}): QrUploadStatus {
  const now = input.nowMs ?? Date.now();
  const pool = poolFor(input.ownerScopeKey);
  pruneExpired(pool, now);
  const rec = pool.get(input.token);
  if (!rec || now >= rec.expiresAtMs) return { status: "expired" };
  if (rec.ownerScopeKey && (!input.ownerScopeKey || !safeEqual(input.ownerScopeKey, rec.ownerScopeKey))) {
    return { status: "expired" };
  }
  if (
    (input.expectedAttemptId && rec.attemptId !== input.expectedAttemptId) ||
    (typeof input.expectedRevision === "number" && rec.revision < input.expectedRevision)
  ) {
    return { status: "stale" };
  }
  if (rec.status === "ready" && rec.imageDataUrl && rec.imageWidth && rec.imageHeight && rec.imageHash) {
    const canReadImage = Boolean(input.readToken && safeEqual(input.readToken, rec.readToken));
    return {
      status: "ready",
      expiresAt: new Date(rec.expiresAtMs).toISOString(),
      attemptId: rec.attemptId,
      revision: rec.revision,
      imageDataUrl: canReadImage ? rec.imageDataUrl : "",
      imageWidth: rec.imageWidth,
      imageHeight: rec.imageHeight,
      imageHash: rec.imageHash,
    };
  }
  return {
    status: rec.status === "uploading" ? "uploading" : "pending",
    expiresAt: new Date(rec.expiresAtMs).toISOString(),
    attemptId: rec.attemptId,
    revision: rec.revision,
  };
}

/**
 * Single-use idempotent commit (Dot P1 #6):
 * - Retrying with the EXACT same `uploadRequestId` returns the committed metadata cleanly.
 * - Once committed, any DIFFERENT `uploadRequestId` is rejected as `stale` (explicit re-shoot mints a new ticket).
 * - Never returns the uploaded image back to the write-only mobile uploader.
 */
export function commitQrUploadImage(input: {
  token: string;
  uploadRequestId: string;
  imageDataUrl: string;
  imageWidth: number;
  imageHeight: number;
  nowMs?: number;
}): QrUploadStatus {
  const now = input.nowMs ?? Date.now();
  pruneExpired(scopedTickets, now);
  pruneExpired(publicTickets, now);
  const pool = scopedTickets.has(input.token) ? scopedTickets : publicTickets;
  const rec = pool.get(input.token);
  if (!rec || now >= rec.expiresAtMs) return { status: "expired" };

  if (rec.status === "ready") {
    if (rec.lastUploadRequestId === input.uploadRequestId) {
      return inspectQrUploadTicket({ token: input.token, ownerScopeKey: rec.ownerScopeKey, nowMs: now });
    }
    return { status: "stale" };
  }
  const mimeRegex = rec.ownerScopeKey ? ALLOWED_RASTER_IMAGE_MIME_RE : ALLOWED_IMAGE_MIME_RE;
  if (
    !mimeRegex.test(input.imageDataUrl) ||
    input.imageDataUrl.length > MAX_IMAGE_DATA_URL_LEN ||
    !Number.isFinite(input.imageWidth) ||
    !Number.isFinite(input.imageHeight) ||
    input.imageWidth < 16 ||
    input.imageHeight < 16 ||
    input.imageWidth > 8000 ||
    input.imageHeight > 8000
  ) {
    return { status: "stale" };
  }

  rec.status = "uploading";
  const imageHash = createHash("sha256").update(input.imageDataUrl).digest("hex").slice(0, 32);
  rec.lastUploadRequestId = input.uploadRequestId;
  rec.imageDataUrl = input.imageDataUrl;
  rec.imageWidth = Math.round(input.imageWidth);
  rec.imageHeight = Math.round(input.imageHeight);
  rec.imageHash = imageHash;
  rec.status = "ready";
  // Short bounded desktop pickup window; ticket is now write-consumed.
  // Re-insert at tail so pruning oldest entries never self-evicts this freshly committed draft.
  rec.expiresAtMs = Math.min(rec.expiresAtMs + READY_READ_TTL_MS, now + READY_READ_TTL_MS);
  pool.delete(input.token);
  pool.set(input.token, rec);
  pruneExpired(pool, now);

  return inspectQrUploadTicket({ token: input.token, ownerScopeKey: rec.ownerScopeKey, nowMs: now });
}
