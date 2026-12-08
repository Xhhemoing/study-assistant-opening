import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import {
  ANON_SEAL_CLAIM_TICKET_TTL_MS,
  anonSealClaimTicketSchema,
  type AnonSealClaimTicket,
} from "@aistudy/contracts";
import type { AiContentLabelLocale } from "@aistudy/domain";
import {
  buildVellumSharePosterSvg4x5,
  VELLUM_SHARE_CARD_FOOTER_EN,
  VELLUM_SHARE_CARD_FOOTER_ZH,
  type VellumSharePoster4x5Input,
  type VellumSharePoster4x5Options,
} from "./poster";

export {
  buildVellumSharePosterSvg4x5,
  VELLUM_SHARE_CARD_FOOTER_EN,
  VELLUM_SHARE_CARD_FOOTER_ZH,
  type VellumSharePoster4x5Input,
  type VellumSharePoster4x5Options,
};

export const SHARE_CARD_FIRST_BAKE_DCU = 10 as const;
export const SHARE_CARD_CDN_CACHE_CONTROL =
  "public, max-age=31536000, immutable" as const;

const ENVELOPE_HMAC_NAMESPACE = "opening:share-card-4x5:envelope:v1";
const ANSWER_HMAC_NAMESPACE = "opening:share-card-4x5:answer:v1";
const TICKET_HMAC_NAMESPACE = "opening:anon-seal-ticket:v1";

export type StaticShareChallengeDefinition = {
  exampleId?: string;
  variantSkinId: string;
  prompt: string;
  acceptedAnswers: readonly string[];
};

export type StaticBakedChallengeEnvelope = {
  v: 1;
  exampleId: string;
  atomId: string;
  familyKey: string;
  variantSkinId: string;
  prompt: string;
  /** Keyed HMAC-SHA256 digests of normalized accepted answers (never plaintext answers). */
  acceptedAnswerDigests: string[];
  bakedAt: string;
  /** Integrity HMAC-SHA256 signature over the canonical envelope fields. */
  envelopeSignature: string;
};

export type StaticBakedShareCardPayload = {
  v: 1;
  cacheKey: string;
  atomId: string;
  familyKey: string;
  cdnCacheControl: typeof SHARE_CARD_CDN_CACHE_CONTROL;
  bakedAt: string;
  svg4x5: string;
  challengeEnvelope: StaticBakedChallengeEnvelope;
};

export type BakeStaticShareCardInput = {
  userId: string;
  atomId: string;
  familyKey: string;
  card: VellumSharePoster4x5Input;
  challenge: StaticShareChallengeDefinition;
  secret: string;
  locale?: AiContentLabelLocale;
  bilingualFooter?: boolean;
  generatedAt?: string;
  cache?: Map<string, StaticBakedShareCardPayload>;
};

export type BakeStaticShareCardResult = {
  payload: StaticBakedShareCardPayload;
  cacheHit: boolean;
  dcuCharged: 0 | typeof SHARE_CARD_FIRST_BAKE_DCU;
  llmTokens: 0;
  pgWrites: 0;
};

export type VerifyStaticBakedShareChallengeInput = {
  bakedCard: StaticBakedShareCardPayload;
  submittedAnswer: string;
  secret: string;
  clientBindHash?: string;
  nowMs?: number;
};

export type VerifyStaticBakedShareChallengeResult =
  | {
      ok: true;
      passed: true;
      hmacVerified: true;
      sealState: "verified_celadon";
      claimToken: string;
      claimTicket: AnonSealClaimTicket;
      llmTokens: 0;
      pgWrites: 0;
    }
  | {
      ok: true;
      passed: false;
      hmacVerified: true;
      sealState: "unverified";
      claimToken: null;
      claimTicket: null;
      llmTokens: 0;
      pgWrites: 0;
    }
  | {
      ok: false;
      passed: false;
      hmacVerified: false;
      reason: "INVALID_SIGNATURE" | "INVALID_SECRET";
      sealState: "unverified";
      claimToken: null;
      claimTicket: null;
      llmTokens: 0;
      pgWrites: 0;
    };

function requireStrongSecret(secret: string): void {
  if (typeof secret !== "string" || secret.trim().length < 32) {
    throw new Error("Share card HMAC secret must be at least 32 characters");
  }
}

export function normalizeShareChallengeAnswer(answer: string): string {
  return answer
    .normalize("NFKC")
    .trim()
    .replace(/\s+/g, " ")
    .toLowerCase();
}

function digestChallengeAnswer(
  atomId: string,
  variantSkinId: string,
  normalizedAnswer: string,
  secret: string,
): string {
  return createHmac("sha256", secret)
    .update(`${ANSWER_HMAC_NAMESPACE}:${atomId}:${variantSkinId}:${normalizedAnswer}`)
    .digest("hex");
}

function signEnvelopeFields(
  fields: Omit<StaticBakedChallengeEnvelope, "envelopeSignature">,
  secret: string,
): string {
  const canonical = JSON.stringify({
    v: fields.v,
    exampleId: fields.exampleId,
    atomId: fields.atomId,
    familyKey: fields.familyKey,
    variantSkinId: fields.variantSkinId,
    prompt: fields.prompt,
    acceptedAnswerDigests: fields.acceptedAnswerDigests,
    bakedAt: fields.bakedAt,
  });
  return createHmac("sha256", secret)
    .update(`${ENVELOPE_HMAC_NAMESPACE}.${canonical}`)
    .digest("base64url");
}

function constantTimeHexEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  return timingSafeEqual(Buffer.from(a, "ascii"), Buffer.from(b, "ascii"));
}

function sanitizeIdentifier(value: string, fallback: string, maxLen: number): string {
  const cleaned = value.trim().toLowerCase().replace(/[^a-z0-9_:-]+/g, "-").slice(0, maxLen);
  return /^[a-z][a-z0-9_:-]{1,}$/.test(cleaned) ? cleaned : fallback;
}

const defaultBakeOnceCache = new Map<string, StaticBakedShareCardPayload>();

export function createStaticShareBakeCache(): Map<string, StaticBakedShareCardPayload> {
  return new Map<string, StaticBakedShareCardPayload>();
}

/**
 * Per-`(userId, atomId)` bake-once static CDN payload generator (Master Bible v3.0 Ch. 7):
 * - First bake produces deterministic 900x1125 (4:5) Kyoto Vellum SVG + signed stateless challenge JSON
 *   (charges 10 dCU once; zero LLM tokens, zero PG writes).
 * - Repeat requests for the same `(userId, atomId)` return the cached immutable CDN payload at `0 dCU`.
 */
export function bakeStaticShareCardOnce(
  input: BakeStaticShareCardInput,
): BakeStaticShareCardResult {
  requireStrongSecret(input.secret);

  const cache = input.cache ?? defaultBakeOnceCache;
  const cacheKey = `${input.userId}:${input.atomId}`;
  const cached = cache.get(cacheKey);
  if (cached) {
    return {
      payload: cached,
      cacheHit: true,
      dcuCharged: 0,
      llmTokens: 0,
      pgWrites: 0,
    };
  }

  if (input.challenge.acceptedAnswers.length === 0) {
    throw new Error("At least one accepted answer is required to bake a static share challenge");
  }

  const bakedAt = input.generatedAt ?? "2026-12-01T00:00:00.000Z";
  const exampleId = sanitizeIdentifier(
    input.challenge.exampleId ?? "share-card-4x5",
    "share-card-4x5",
    63,
  );
  const atomId = sanitizeIdentifier(input.atomId, "atom:share-card", 95);

  const acceptedAnswerDigests = Array.from(
    new Set(
      input.challenge.acceptedAnswers
        .map(normalizeShareChallengeAnswer)
        .filter((ans) => ans.length > 0)
        .map((ans) =>
          digestChallengeAnswer(atomId, input.challenge.variantSkinId, ans, input.secret),
        ),
    ),
  );

  if (acceptedAnswerDigests.length === 0) {
    throw new Error("Accepted answers cannot be empty after normalization");
  }

  const unsignedEnvelope: Omit<StaticBakedChallengeEnvelope, "envelopeSignature"> = {
    v: 1,
    exampleId,
    atomId,
    familyKey: input.familyKey,
    variantSkinId: input.challenge.variantSkinId,
    prompt: input.challenge.prompt.trim(),
    acceptedAnswerDigests,
    bakedAt,
  };

  const envelopeSignature = signEnvelopeFields(unsignedEnvelope, input.secret);
  const svg4x5 = buildVellumSharePosterSvg4x5(
    {
      ...input.card,
      atomId,
      familyKey: input.familyKey,
      sealState: input.card.sealState ?? "verified_celadon",
    },
    {
      locale: input.locale ?? "zh",
      bilingualFooter: input.bilingualFooter ?? true,
      generatedAt: bakedAt,
      contentId: atomId,
    },
  );

  const payload: StaticBakedShareCardPayload = {
    v: 1,
    cacheKey,
    atomId,
    familyKey: input.familyKey,
    cdnCacheControl: SHARE_CARD_CDN_CACHE_CONTROL,
    bakedAt,
    svg4x5,
    challengeEnvelope: {
      ...unsignedEnvelope,
      envelopeSignature,
    },
  };

  cache.set(cacheKey, payload);

  return {
    payload,
    cacheHit: false,
    dcuCharged: SHARE_CARD_FIRST_BAKE_DCU,
    llmTokens: 0,
    pgWrites: 0,
  };
}

/**
 * Edge HMAC-SHA256 stateless blind-variant verifier for 4:5 static-baked share cards:
 * - Zero LLM tokens (`llmTokens === 0`) and zero PostgreSQL writes (`pgWrites === 0`)
 *   even under 10,000+ unauthenticated hits (Master Bible v3.0 E2E-12).
 * - Verifies envelope HMAC-SHA256 integrity, checks normalized answer digest via
 *   `timingSafeEqual`, and mints a single-use `AnonSealClaimTicket` on blind pass.
 */
export function verifyStaticBakedShareChallenge(
  input: VerifyStaticBakedShareChallengeInput,
): VerifyStaticBakedShareChallengeResult {
  if (typeof input.secret !== "string" || input.secret.trim().length < 32) {
    return {
      ok: false,
      passed: false,
      hmacVerified: false,
      reason: "INVALID_SECRET",
      sealState: "unverified",
      claimToken: null,
      claimTicket: null,
      llmTokens: 0,
      pgWrites: 0,
    };
  }

  const env = input.bakedCard.challengeEnvelope;
  const expectedSig = signEnvelopeFields(
    {
      v: env.v,
      exampleId: env.exampleId,
      atomId: env.atomId,
      familyKey: env.familyKey,
      variantSkinId: env.variantSkinId,
      prompt: env.prompt,
      acceptedAnswerDigests: env.acceptedAnswerDigests,
      bakedAt: env.bakedAt,
    },
    input.secret,
  );

  if (!constantTimeHexEqual(env.envelopeSignature, expectedSig)) {
    return {
      ok: false,
      passed: false,
      hmacVerified: false,
      reason: "INVALID_SIGNATURE",
      sealState: "unverified",
      claimToken: null,
      claimTicket: null,
      llmTokens: 0,
      pgWrites: 0,
    };
  }

  const normalized = normalizeShareChallengeAnswer(input.submittedAnswer);
  if (!normalized) {
    return {
      ok: true,
      passed: false,
      hmacVerified: true,
      sealState: "unverified",
      claimToken: null,
      claimTicket: null,
      llmTokens: 0,
      pgWrites: 0,
    };
  }

  const candidateDigest = digestChallengeAnswer(
    env.atomId,
    env.variantSkinId,
    normalized,
    input.secret,
  );
  let matched = false;
  for (const allowedDigest of env.acceptedAnswerDigests) {
    if (constantTimeHexEqual(candidateDigest, allowedDigest)) {
      matched = true;
    }
  }

  if (!matched) {
    return {
      ok: true,
      passed: false,
      hmacVerified: true,
      sealState: "unverified",
      claimToken: null,
      claimTicket: null,
      llmTokens: 0,
      pgWrites: 0,
    };
  }

  const issuedAt = input.nowMs ?? Date.now();
  const bindHash =
    input.clientBindHash && /^[a-f0-9]{16,64}$/i.test(input.clientBindHash)
      ? input.clientBindHash.toLowerCase()
      : "00000000000000000000000000000000";

  const claimTicket = anonSealClaimTicketSchema.parse({
    v: 1,
    jti: randomUUID(),
    exampleId: env.exampleId,
    atomId: env.atomId,
    sealState: "verified_celadon",
    issuedAt,
    expiresAt: issuedAt + ANON_SEAL_CLAIM_TICKET_TTL_MS,
    clientBindHash: bindHash,
  });

  const encodedPayload = Buffer.from(JSON.stringify(claimTicket), "utf8").toString("base64url");
  const ticketSig = createHmac("sha256", input.secret)
    .update(`${TICKET_HMAC_NAMESPACE}.${encodedPayload}`)
    .digest("base64url");

  return {
    ok: true,
    passed: true,
    hmacVerified: true,
    sealState: "verified_celadon",
    claimToken: `${encodedPayload}.${ticketSig}`,
    claimTicket,
    llmTokens: 0,
    pgWrites: 0,
  };
}
