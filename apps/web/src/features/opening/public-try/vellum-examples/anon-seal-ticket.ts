import { createHash, createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import {
  ANON_SEAL_CLAIM_TICKET_TTL_MS,
  ANON_SEAL_CLAIM_TICKET_TTL_SECONDS,
  MAX_ICEBREAKER_SEALS_PER_ACCOUNT,
  anonSealClaimTicketSchema,
  type AnonSealClaimTicket,
  type BuiltinVellumExampleId,
} from "@aistudy/contracts";
import { createInitialState, scheduleReview } from "@aistudy/domain";
import type { Sql } from "postgres";
import { ApiError } from "../../../auth/service";
import { BUILTIN_VELLUM_EXAMPLES, isBuiltinVellumExampleId } from "./builtin-examples";

const TICKET_SIGNING_NAMESPACE = "opening:anon-seal-ticket:v1";
const JTI_KEY_PREFIX = "opening:anon-seal:jti:v1:";
export const ANON_SEAL_TICKET_MAX_LENGTH = 4_096 as const;
export const ICEBREAKER_SEAL_CARD_TAG = "vellum:icebreaker-seal:v1" as const;

export function atomTagForIcebreaker(atomId: string): string {
  return `vellum:atom:${atomId}`;
}

export function exampleTagForIcebreaker(exampleId: string): string {
  return `vellum:example:${exampleId}`;
}

function requireSigningSecret(secret: string | undefined): asserts secret is string {
  if (!secret || secret.trim().length < 32) {
    throw new ApiError("CONFIGURATION", "印记签发服务暂不可用。", 503);
  }
}

function hmacSign(encodedPayload: string, secret: string): string {
  return createHmac("sha256", secret)
    .update(`${TICKET_SIGNING_NAMESPACE}.${encodedPayload}`)
    .digest("base64url");
}

/**
 * Extracts a privacy-preserving IPv4 `/24` or IPv6 `/48` prefix for soft client binding.
 */
export function extractIpPrefixForBind(rawIp: string | null | undefined): string {
  if (!rawIp) return "local/24";
  const first = rawIp.split(",")[0]?.trim().toLowerCase() ?? "";
  if (!first) return "local/24";

  const withoutMappedPrefix = first.startsWith("::ffff:") ? first.slice(7) : first;
  const ipv4Match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})(?::\d+)?$/.exec(
    withoutMappedPrefix,
  );
  if (ipv4Match) {
    const octets = [
      Number(ipv4Match[1]),
      Number(ipv4Match[2]),
      Number(ipv4Match[3]),
      Number(ipv4Match[4]),
    ];
    if (octets.every((n) => Number.isInteger(n) && n >= 0 && n <= 255)) {
      return `${octets[0]}.${octets[1]}.${octets[2]}.0/24`;
    }
  }

  if (first === "::1" || first === "localhost") {
    return "local/24";
  }

  if (first.includes(":")) {
    const clean = first.split("%")[0] ?? first;
    const parts = clean.split(":").slice(0, 3);
    return `${parts.join(":")}::/48`;
  }

  return "local/24";
}

export function normalizeUserAgentForBind(rawUa: string | null | undefined): string {
  if (!rawUa) return "unknown-ua";
  const normalized = rawUa.trim().replace(/\s+/g, " ").toLowerCase().slice(0, 512);
  return normalized.length > 0 ? normalized : "unknown-ua";
}

/**
 * Computes truncated SHA-256 (32 hex chars / 128 bits) of `IP/24 + normalized UA`.
 */
export function computeClientBindHash(input: {
  ip?: string | null;
  userAgent?: string | null;
}): string {
  const prefix = extractIpPrefixForBind(input.ip);
  const ua = normalizeUserAgentForBind(input.userAgent);
  return createHash("sha256")
    .update(`vellum:client-bind:v1:${prefix}|${ua}`)
    .digest("hex")
    .slice(0, 32);
}

export function computeRequestClientBindHash(request: Request): string {
  const ip =
    request.headers.get("x-real-ip") ??
    request.headers.get("x-forwarded-for") ??
    null;
  const userAgent = request.headers.get("user-agent");
  return computeClientBindHash({ ip, userAgent });
}

export function signAnonSealClaimTicket(input: {
  exampleId: string;
  atomId: string;
  clientBindHash: string;
  nowMs?: number;
  jti?: string;
  secret?: string;
}): { token: string; ticket: AnonSealClaimTicket } {
  const secret = input.secret ?? process.env.AUTH_SECRET;
  requireSigningSecret(secret);
  const issuedAt = input.nowMs ?? Date.now();
  const ticket = anonSealClaimTicketSchema.parse({
    v: 1,
    jti: input.jti ?? randomUUID(),
    exampleId: input.exampleId,
    atomId: input.atomId,
    sealState: "verified_celadon",
    issuedAt,
    expiresAt: issuedAt + ANON_SEAL_CLAIM_TICKET_TTL_MS,
    clientBindHash: input.clientBindHash,
  });

  const encodedPayload = Buffer.from(JSON.stringify(ticket), "utf8").toString("base64url");
  const signature = hmacSign(encodedPayload, secret);
  return {
    token: `${encodedPayload}.${signature}`,
    ticket,
  };
}

export function verifyAnonSealClaimTicket(
  token: string,
  options: {
    secret?: string;
    nowMs?: number;
    expectedClientBindHash?: string;
  } = {},
): AnonSealClaimTicket {
  const invalid = (message = "青瓷印记认领票据无效。") =>
    new ApiError("UNAUTHENTICATED", message, 401);

  if (typeof token !== "string" || token.length === 0 || token.length > ANON_SEAL_TICKET_MAX_LENGTH) {
    throw invalid();
  }
  const [encodedPayload, signature, extra] = token.split(".");
  if (
    !encodedPayload ||
    !signature ||
    extra !== undefined ||
    !/^[A-Za-z0-9_-]+$/.test(encodedPayload) ||
    !/^[A-Za-z0-9_-]{43}$/.test(signature)
  ) {
    throw invalid();
  }

  const secret = options.secret ?? process.env.AUTH_SECRET;
  requireSigningSecret(secret);

  const expectedSignature = hmacSign(encodedPayload, secret);
  if (!timingSafeEqual(Buffer.from(signature, "ascii"), Buffer.from(expectedSignature, "ascii"))) {
    throw invalid();
  }

  let parsedPayload: unknown;
  try {
    const decoded = new TextDecoder("utf-8", { fatal: true }).decode(
      Buffer.from(encodedPayload, "base64url"),
    );
    parsedPayload = JSON.parse(decoded);
  } catch {
    throw invalid();
  }

  const validated = anonSealClaimTicketSchema.safeParse(parsedPayload);
  if (!validated.success) {
    throw invalid();
  }

  const ticket = validated.data;
  const nowMs = options.nowMs ?? Date.now();
  if (nowMs >= ticket.expiresAt) {
    throw new ApiError("CONFLICT", "青瓷印记认领票据已超过 24 小时有效期。", 409);
  }
  if (nowMs + 60_000 < ticket.issuedAt) {
    throw invalid();
  }

  if (
    options.expectedClientBindHash !== undefined &&
    ticket.clientBindHash.toLowerCase() !== options.expectedClientBindHash.toLowerCase()
  ) {
    throw invalid("印记票据与当前浏览器环境不匹配。");
  }

  return ticket;
}

/* ============================================================================
 * Single-use JTI replay guard (Redis `SET NX EX 86400` + in-memory fallback)
 * ========================================================================== */

export type RedisSetNxAdapter = {
  set(
    key: string,
    value: string,
    expiryMode: "EX",
    ttlSeconds: number,
    condition: "NX",
  ): Promise<"OK" | null>;
  del?(key: string): Promise<number>;
};

const defaultInMemoryJtiExpiries = new Map<string, number>();

export function createInMemoryJtiStore(): Map<string, number> {
  return new Map<string, number>();
}

export function resetDefaultInMemoryJtiStoreForTests(): void {
  defaultInMemoryJtiExpiries.clear();
}

export async function consumeJtiOnce(
  jti: string,
  options: {
    redis?: RedisSetNxAdapter | null;
    memoryStore?: Map<string, number>;
    ttlSeconds?: number;
    nowMs?: number;
  } = {},
): Promise<{ consumed: boolean; backend: "redis" | "memory"; release: () => Promise<void> }> {
  const ttlSeconds = options.ttlSeconds ?? ANON_SEAL_CLAIM_TICKET_TTL_SECONDS;
  const key = `${JTI_KEY_PREFIX}${jti}`;

  if (options.redis) {
    const redis = options.redis;
    const reply = await redis.set(key, "1", "EX", ttlSeconds, "NX");
    const consumed = reply === "OK";
    return {
      consumed,
      backend: "redis",
      async release() {
        if (consumed && redis.del) {
          await redis.del(key).catch(() => undefined);
        }
      },
    };
  }

  const nowMs = options.nowMs ?? Date.now();
  const store = options.memoryStore ?? defaultInMemoryJtiExpiries;
  for (const [existingKey, expiresAtMs] of store.entries()) {
    if (expiresAtMs <= nowMs) {
      store.delete(existingKey);
    }
  }

  const existingExpiry = store.get(key);
  if (existingExpiry !== undefined && existingExpiry > nowMs) {
    return {
      consumed: false,
      backend: "memory",
      async release() {
        /* did not consume */
      },
    };
  }

  store.set(key, nowMs + ttlSeconds * 1_000);
  return {
    consumed: true,
    backend: "memory",
    async release() {
      store.delete(key);
    },
  };
}

/* ============================================================================
 * High-Watermark Idempotent Claim Coordinator (`claimAnonSealHighWatermark`)
 * ========================================================================== */

export type ClaimAccountScope = {
  workspaceId: string;
  ownerUserId: string;
};

export type AnonSealPersistenceOutcome =
  | {
      status: "claimed";
      cardId: string;
      claimedCount: number;
    }
  | {
      status: "skipped_existing_high_watermark";
      cardId: string | null;
      claimedCount: number;
    }
  | {
      status: "cap_reached";
      cardId: null;
      claimedCount: number;
    };

export type AnonSealPersistenceAdapter = {
  persistIcebreakerSeal(input: {
    scope: ClaimAccountScope;
    ticket: AnonSealClaimTicket;
    now: Date;
  }): Promise<AnonSealPersistenceOutcome>;
};

export type ClaimAnonSealResult =
  | {
      status: "claimed";
      jti: string;
      exampleId: string;
      atomId: string;
      cardId: string;
      claimedCount: number;
      maxIcebreakerSeals: typeof MAX_ICEBREAKER_SEALS_PER_ACCOUNT;
    }
  | {
      status: "already_claimed";
      jti: string;
      exampleId: string;
      atomId: string;
      cardId: null;
      maxIcebreakerSeals: typeof MAX_ICEBREAKER_SEALS_PER_ACCOUNT;
    }
  | {
      status: "skipped_existing_high_watermark";
      jti: string;
      exampleId: string;
      atomId: string;
      cardId: string | null;
      claimedCount: number;
      maxIcebreakerSeals: typeof MAX_ICEBREAKER_SEALS_PER_ACCOUNT;
    }
  | {
      status: "cap_reached";
      jti: string;
      exampleId: string;
      atomId: string;
      cardId: null;
      claimedCount: number;
      maxIcebreakerSeals: typeof MAX_ICEBREAKER_SEALS_PER_ACCOUNT;
    };

/**
 * Deterministically derives a workspace-scoped RFC 4122 UUID for an icebreaker
 * knowledge atom so two users never collide on `cards.id` PK while repeated claims
 * by the same user target the exact same `(owner_user_id, card_id)` row.
 */
export function deterministicIcebreakerCardId(workspaceId: string, atomId: string): string {
  const bytes = createHash("sha256")
    .update(`vellum:icebreaker-card:v1:${workspaceId}:${atomId}`)
    .digest();
  const buf = Uint8Array.from(bytes.subarray(0, 16));
  buf[6] = (buf[6]! & 0x0f) | 0x50;
  buf[8] = (buf[8]! & 0x3f) | 0x80;
  const hex = Buffer.from(buf).toString("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

export async function claimAnonSealHighWatermark(input: {
  token: string;
  scope: ClaimAccountScope;
  persistence: AnonSealPersistenceAdapter;
  expectedClientBindHash?: string;
  secret?: string;
  nowMs?: number;
  redis?: RedisSetNxAdapter | null;
  memoryStore?: Map<string, number>;
}): Promise<ClaimAnonSealResult> {
  const nowMs = input.nowMs ?? Date.now();
  const ticket = verifyAnonSealClaimTicket(input.token, {
    secret: input.secret,
    nowMs,
    expectedClientBindHash: input.expectedClientBindHash,
  });

  const jtiConsumption = await consumeJtiOnce(ticket.jti, {
    redis: input.redis,
    memoryStore: input.memoryStore,
    nowMs,
  });

  if (!jtiConsumption.consumed) {
    return {
      status: "already_claimed",
      jti: ticket.jti,
      exampleId: ticket.exampleId,
      atomId: ticket.atomId,
      cardId: null,
      maxIcebreakerSeals: MAX_ICEBREAKER_SEALS_PER_ACCOUNT,
    };
  }

  let outcome: AnonSealPersistenceOutcome;
  try {
    outcome = await input.persistence.persistIcebreakerSeal({
      scope: input.scope,
      ticket,
      now: new Date(nowMs),
    });
  } catch (error) {
    await jtiConsumption.release();
    throw error;
  }

  return {
    ...outcome,
    jti: ticket.jti,
    exampleId: ticket.exampleId,
    atomId: ticket.atomId,
    maxIcebreakerSeals: MAX_ICEBREAKER_SEALS_PER_ACCOUNT,
  };
}

/**
 * In-memory persistence implementation preserving identical `ON CONFLICT DO NOTHING`
 * high-watermark & `MAX_ICEBREAKER_SEALS_PER_ACCOUNT = 2` invariants for fast tests.
 */
export function createInMemoryAnonSealPersistence(seed?: {
  existingAtomsByUser?: Record<string, readonly string[]>;
}) {
  const userExistingAtoms = new Map<string, Set<string>>();
  const userIcebreakerAtoms = new Map<string, Set<string>>();

  if (seed?.existingAtomsByUser) {
    for (const [userId, atoms] of Object.entries(seed.existingAtomsByUser)) {
      userExistingAtoms.set(userId, new Set(atoms));
    }
  }

  return {
    seedExistingMasteryOrExposure(ownerUserId: string, atomId: string) {
      const set = userExistingAtoms.get(ownerUserId) ?? new Set<string>();
      set.add(atomId);
      userExistingAtoms.set(ownerUserId, set);
    },
    getClaimedIcebreakerAtoms(ownerUserId: string): string[] {
      return [...(userIcebreakerAtoms.get(ownerUserId) ?? new Set<string>())];
    },
    adapter: {
      async persistIcebreakerSeal({ scope, ticket }) {
        const existing = userExistingAtoms.get(scope.ownerUserId) ?? new Set<string>();
        const icebreakers = userIcebreakerAtoms.get(scope.ownerUserId) ?? new Set<string>();
        const cardId = deterministicIcebreakerCardId(scope.workspaceId, ticket.atomId);

        if (existing.has(ticket.atomId) || icebreakers.has(ticket.atomId)) {
          return {
            status: "skipped_existing_high_watermark",
            cardId,
            claimedCount: icebreakers.size,
          };
        }

        if (icebreakers.size >= MAX_ICEBREAKER_SEALS_PER_ACCOUNT) {
          return {
            status: "cap_reached",
            cardId: null,
            claimedCount: icebreakers.size,
          };
        }

        icebreakers.add(ticket.atomId);
        existing.add(ticket.atomId);
        userIcebreakerAtoms.set(scope.ownerUserId, icebreakers);
        userExistingAtoms.set(scope.ownerUserId, existing);

        return {
          status: "claimed",
          cardId,
          claimedCount: icebreakers.size,
        };
      },
    } satisfies AnonSealPersistenceAdapter,
  };
}

function resolveExampleCardContent(exampleId: string, atomId: string): {
  front: string;
  back: string;
} {
  if (isBuiltinVellumExampleId(exampleId)) {
    const def: (typeof BUILTIN_VELLUM_EXAMPLES)[BuiltinVellumExampleId] =
      BUILTIN_VELLUM_EXAMPLES[exampleId];
    return { front: def.cardFront, back: def.cardBack };
  }
  return {
    front: `Icebreaker blind check · ${atomId}`,
    back: `Independently verified celadon seal (${exampleId}).`,
  };
}

/**
 * Production PostgreSQL persistence using existing `cards`, `card_review_states`,
 * and `opening_help_exposures` tables (D16 freeze: zero new DDL tables, zero
 * `SRS_VERSION` changes, strict `ON CONFLICT DO NOTHING` high-watermark protection).
 */
export function createPostgresAnonSealPersistence(sql: Sql): AnonSealPersistenceAdapter {
  return {
    async persistIcebreakerSeal({ scope, ticket, now }) {
      const cardId = deterministicIcebreakerCardId(scope.workspaceId, ticket.atomId);
      const atomTag = atomTagForIcebreaker(ticket.atomId);
      const exampleTag = exampleTagForIcebreaker(ticket.exampleId);

      return sql.begin(async (tx) => {
        const client = tx as unknown as Sql;
        const workspaceRows = await client`
          SELECT id FROM workspaces
          WHERE id = ${scope.workspaceId} AND owner_user_id = ${scope.ownerUserId}
          FOR UPDATE
        `;
        if (!workspaceRows.length) {
          throw new ApiError("NOT_FOUND", "未找到当前学习空间。", 404);
        }

        const countRows = await client<{ claimed_count: number }[]>`
          SELECT count(*)::int AS claimed_count
          FROM cards
          WHERE workspace_id = ${scope.workspaceId}
            AND owner_user_id = ${scope.ownerUserId}
            AND tags @> ARRAY[${ICEBREAKER_SEAL_CARD_TAG}]::text[]
        `;
        const currentClaimedCount = countRows[0]?.claimed_count ?? 0;

        const isUuidAtom =
          /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(ticket.atomId);
        const exposureProblemUuid = isUuidAtom ? ticket.atomId : cardId;

        const existingHighWatermark = await client<{ existing_card_id: string | null }[]>`
          SELECT COALESCE(
            (
              SELECT c.id::text
              FROM cards c
              LEFT JOIN card_review_states s
                ON s.owner_user_id = c.owner_user_id AND s.card_id = c.id
              WHERE c.workspace_id = ${scope.workspaceId}
                AND c.owner_user_id = ${scope.ownerUserId}
                AND (
                  c.id = ${cardId}::uuid
                  OR c.skill_label = ${ticket.atomId}
                  OR c.tags @> ARRAY[${atomTag}]::text[]
                )
              LIMIT 1
            ),
            (
              SELECT h.id::text
              FROM opening_help_exposures h
              WHERE h.workspace_id = ${scope.workspaceId}
                AND h.owner_user_id = ${scope.ownerUserId}
                AND h.problem_id = ${exposureProblemUuid}::uuid
              LIMIT 1
            )
          ) AS existing_card_id
        `;

        if (existingHighWatermark[0]?.existing_card_id) {
          return {
            status: "skipped_existing_high_watermark",
            cardId,
            claimedCount: currentClaimedCount,
          };
        }

        if (currentClaimedCount >= MAX_ICEBREAKER_SEALS_PER_ACCOUNT) {
          return {
            status: "cap_reached",
            cardId: null,
            claimedCount: currentClaimedCount,
          };
        }

        const { front, back } = resolveExampleCardContent(ticket.exampleId, ticket.atomId);
        const tags = [ICEBREAKER_SEAL_CARD_TAG, atomTag, exampleTag, "review:concept"];

        await client`
          INSERT INTO cards (
            id, workspace_id, owner_user_id, front, back, skill_label, tags
          ) VALUES (
            ${cardId}::uuid,
            ${scope.workspaceId}::uuid,
            ${scope.ownerUserId}::uuid,
            ${front},
            ${back},
            ${ticket.atomId},
            ${tags}
          )
          ON CONFLICT (id) DO NOTHING
        `;

        const scheduled = scheduleReview(createInitialState(cardId, now), "good", now);
        const srsVersion = scheduled.srsVersion ?? (scheduled.fsrs ? "fsrs-5.4.2" : "srs-1");
        const insertedState = await client`
          INSERT INTO card_review_states (
            owner_user_id, card_id, workspace_id, ease, interval_days, due_at,
            reps, lapses, last_grade, updated_at, srs_version, fsrs_state
          ) VALUES (
            ${scope.ownerUserId}::uuid,
            ${cardId}::uuid,
            ${scope.workspaceId}::uuid,
            ${scheduled.ease},
            ${scheduled.intervalDays},
            ${scheduled.dueAt},
            ${scheduled.reps},
            ${scheduled.lapses},
            ${scheduled.lastGrade},
            ${scheduled.updatedAt},
            ${srsVersion},
            ${scheduled.fsrs ? client.json(scheduled.fsrs) : null}
          )
          ON CONFLICT (owner_user_id, card_id) DO NOTHING
          RETURNING card_id
        `;

        if (!insertedState.length) {
          return {
            status: "skipped_existing_high_watermark",
            cardId,
            claimedCount: currentClaimedCount,
          };
        }

        return {
          status: "claimed",
          cardId,
          claimedCount: currentClaimedCount + 1,
        };
      });
    },
  };
}
