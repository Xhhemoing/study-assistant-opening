import { z } from "zod";
import { ApiError, jsonError, mapDomainError } from "../../../../../features/auth/service";
import { readOpeningJsonBody } from "../../../../../features/opening/request-body";
import { requireOpeningScope } from "../../../../../features/opening/runtime";
import {
  bakeStaticShareCardOnce,
  createStaticShareBakeCache,
  verifyStaticBakedShareChallenge,
  type StaticBakedShareCardPayload,
} from "../../../../../features/opening/share/vellum-share-card-4x5";

const NO_STORE = { "Cache-Control": "no-store" } as const;
const bakedCache = createStaticShareBakeCache();

const bakeRequestSchema = z
  .object({
    atomId: z.string().trim().min(1).max(160),
    familyKey: z.string().trim().min(1).max(160),
    subjectLabel: z.string().trim().min(1).max(40).default("精读印证"),
    pitfallTitle: z.string().trim().min(1).max(80),
    trapSummary: z.string().trim().min(1).max(180),
    takeawayRule: z.string().trim().min(1).max(180),
    prompt: z.string().trim().min(1).max(500),
    acceptedAnswers: z.array(z.string().trim().min(1).max(200)).min(1).max(8),
    variantSkinId: z.string().trim().min(1).max(120).default("skin-1"),
    locale: z.enum(["zh", "en"]).default("zh"),
  })
  .strict();

const verifyRequestSchema = z
  .object({
    bakedCard: z.custom<StaticBakedShareCardPayload>(
      (v) => Boolean(v && typeof v === "object" && "challengeEnvelope" in v && "atomId" in v),
      "Invalid baked share card payload",
    ),
    submittedAnswer: z.string().trim().min(1).max(400),
  })
  .strict();

function resolveShareSigningSecret(): string {
  const secret = process.env.SHARE_CARD_HMAC_SECRET?.trim() || process.env.AUTH_SECRET?.trim();
  if (!secret) {
    if (process.env.NODE_ENV === "production") {
      throw new ApiError("SERVICE_UNAVAILABLE", "Share card signing secret is not configured.", 503);
    }
    return "dev-only-vellum-share-4x5-secret-32chars!";
  }
  return secret;
}

/**
 * Authenticated bake-once 4:5 portrait share card endpoint (10 dCU first bake -> 0 dCU cache hit).
 */
export async function POST(request: Request): Promise<Response> {
  try {
    const { scope } = await requireOpeningScope(request);
    const body = bakeRequestSchema.parse(await readOpeningJsonBody(request, 32 * 1024));
    const secret = resolveShareSigningSecret();

    const baked = bakeStaticShareCardOnce({
      userId: scope.ownerUserId,
      atomId: body.atomId,
      familyKey: body.familyKey,
      card: {
        atomId: body.atomId,
        familyKey: body.familyKey,
        subjectLabel: body.subjectLabel,
        pitfallTitle: body.pitfallTitle,
        trapSummary: body.trapSummary,
        takeawayRule: body.takeawayRule,
        cohortSampleSize: 0,
        cohortTrapRate: null,
      },
      challenge: {
        variantSkinId: body.variantSkinId,
        prompt: body.prompt,
        acceptedAnswers: body.acceptedAnswers,
      },
      locale: body.locale,
      secret,
      cache: bakedCache,
    });

    return Response.json(baked, {
      status: baked.cacheHit ? 200 : 201,
      headers: NO_STORE,
    });
  } catch (error) {
    return jsonError(mapDomainError(error));
  }
}

/**
 * Unauthenticated Edge-compatible stateless verification for baked 4:5 share cards:
 * 0 LLM tokens, 0 PostgreSQL writes (E2E-12).
 */
export async function PUT(request: Request): Promise<Response> {
  try {
    const body = verifyRequestSchema.parse(await readOpeningJsonBody(request, 32 * 1024));
    const secret = resolveShareSigningSecret();
    const verdict = verifyStaticBakedShareChallenge({
      bakedCard: body.bakedCard,
      submittedAnswer: body.submittedAnswer,
      secret,
    });
    return Response.json(verdict, { status: verdict.hmacVerified ? 200 : 400, headers: NO_STORE });
  } catch (error) {
    return jsonError(mapDomainError(error));
  }
}
