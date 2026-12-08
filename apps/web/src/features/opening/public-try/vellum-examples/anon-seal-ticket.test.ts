import { describe, expect, it, vi } from "vitest";
import { ANON_SEAL_CLAIM_TICKET_TTL_MS } from "@aistudy/contracts";
import {
  claimAnonSealHighWatermark,
  computeClientBindHash,
  consumeJtiOnce,
  createInMemoryAnonSealPersistence,
  createInMemoryJtiStore,
  deterministicIcebreakerCardId,
  extractIpPrefixForBind,
  signAnonSealClaimTicket,
  verifyAnonSealClaimTicket,
  type RedisSetNxAdapter,
} from "./anon-seal-ticket";

const SECRET = "synthetic-vellum-seal-secret-with-32-chars!";
const SCOPE_A = {
  workspaceId: "11111111-1111-4111-8111-111111111111",
  ownerUserId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
};
const SCOPE_B = {
  workspaceId: "22222222-2222-4222-8222-222222222222",
  ownerUserId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
};

describe("clientBindHash & stateless HMAC ticket sign/verify", () => {
  it("binds IP/24 subnet + normalized UA without leaking exact host octet", () => {
    expect(extractIpPrefixForBind("203.0.113.42")).toBe("203.0.113.0/24");
    expect(extractIpPrefixForBind("203.0.113.199, 10.0.0.1")).toBe("203.0.113.0/24");

    const hashA = computeClientBindHash({
      ip: "203.0.113.15",
      userAgent: "Mozilla/5.0   Chrome/132.0",
    });
    const hashSameSubnet = computeClientBindHash({
      ip: "203.0.113.240",
      userAgent: "mozilla/5.0 chrome/132.0 ",
    });
    const hashDifferentSubnet = computeClientBindHash({
      ip: "198.51.100.15",
      userAgent: "Mozilla/5.0 Chrome/132.0",
    });

    expect(hashA).toHaveLength(32);
    expect(hashA).toBe(hashSameSubnet);
    expect(hashA).not.toBe(hashDifferentSubnet);
  });

  it("signs and verifies a 24h ticket and rejects tampering, expiry, or clientBindHash mismatch", () => {
    const nowMs = 1_765_100_000_000;
    const bindHash = computeClientBindHash({ ip: "192.0.2.12", userAgent: "Safari/18" });
    const { token, ticket } = signAnonSealClaimTicket({
      exampleId: "cn-green-theorem",
      atomId: "calc_vector_green_singularity_hole",
      clientBindHash: bindHash,
      nowMs,
      secret: SECRET,
    });

    expect(ticket.expiresAt - ticket.issuedAt).toBe(ANON_SEAL_CLAIM_TICKET_TTL_MS);

    const verified = verifyAnonSealClaimTicket(token, {
      secret: SECRET,
      nowMs: nowMs + 60_000,
      expectedClientBindHash: bindHash,
    });
    expect(verified).toEqual(ticket);

    // Tampered payload
    const [, sig] = token.split(".");
    const forgedPayload = Buffer.from(
      JSON.stringify({ ...ticket, atomId: "forged_atom" }),
      "utf8",
    ).toString("base64url");
    expect(() =>
      verifyAnonSealClaimTicket(`${forgedPayload}.${sig}`, { secret: SECRET, nowMs }),
    ).toThrow(/无效/);

    // Expired after 24h
    expect(() =>
      verifyAnonSealClaimTicket(token, {
        secret: SECRET,
        nowMs: nowMs + ANON_SEAL_CLAIM_TICKET_TTL_MS,
      }),
    ).toThrow(/24 小时/);

    // Mismatched clientBindHash
    expect(() =>
      verifyAnonSealClaimTicket(token, {
        secret: SECRET,
        nowMs,
        expectedClientBindHash: "ffffffffffffffffffffffffffffffff",
      }),
    ).toThrow(/环境不匹配/);
  });
});

describe("consumeJtiOnce (Redis SET NX EX 86400 + in-memory fallback)", () => {
  it("supports Redis SET NX EX 86400 adapter", async () => {
    const setMock = vi
      .fn<RedisSetNxAdapter["set"]>()
      .mockResolvedValueOnce("OK")
      .mockResolvedValueOnce(null);
    const redis: RedisSetNxAdapter = { set: setMock };
    const jti = "44444444-4444-4444-8444-444444444444";

    const first = await consumeJtiOnce(jti, { redis });
    const second = await consumeJtiOnce(jti, { redis });

    expect(first).toMatchObject({ consumed: true, backend: "redis" });
    expect(second).toMatchObject({ consumed: false, backend: "redis" });
    expect(setMock).toHaveBeenCalledWith(
      `opening:anon-seal:jti:v1:${jti}`,
      "1",
      "EX",
      86_400,
      "NX",
    );
  });

  it("evicts expired entries in the in-memory fallback after 24h TTL", async () => {
    const store = createInMemoryJtiStore();
    const jti = "55555555-5555-4555-8555-555555555555";
    const t0 = 1_765_000_000_000;

    expect((await consumeJtiOnce(jti, { memoryStore: store, nowMs: t0 })).consumed).toBe(true);
    expect((await consumeJtiOnce(jti, { memoryStore: store, nowMs: t0 + 1_000 })).consumed).toBe(
      false,
    );
    expect(
      (await consumeJtiOnce(jti, { memoryStore: store, nowMs: t0 + 86_400_001 })).consumed,
    ).toBe(true);
  });
});

describe("claimAnonSealHighWatermark", () => {
  it("handles replay idempotently, preserves existing high-watermark records, and caps at 2 icebreaker seals per account", async () => {
    const nowMs = 1_765_200_000_000;
    const bindHash = computeClientBindHash({ ip: "198.51.100.8", userAgent: "Firefox/135" });
    const memoryStore = createInMemoryJtiStore();
    const store = createInMemoryAnonSealPersistence();

    // Pre-existing mastery record on another atom must never be overwritten or downgraded
    store.seedExistingMasteryOrExposure(SCOPE_A.ownerUserId, "existing_veteran_atom");

    const existingTicket = signAnonSealClaimTicket({
      exampleId: "cn-green-theorem",
      atomId: "existing_veteran_atom",
      clientBindHash: bindHash,
      nowMs,
      secret: SECRET,
    });
    const skipped = await claimAnonSealHighWatermark({
      token: existingTicket.token,
      scope: SCOPE_A,
      persistence: store.adapter,
      expectedClientBindHash: bindHash,
      secret: SECRET,
      nowMs,
      memoryStore,
    });
    expect(skipped.status).toBe("skipped_existing_high_watermark");

    // Claim #1: CN Green's Theorem
    const ticket1 = signAnonSealClaimTicket({
      exampleId: "cn-green-theorem",
      atomId: "calc_vector_green_singularity_hole",
      clientBindHash: bindHash,
      nowMs,
      secret: SECRET,
    });
    const claim1 = await claimAnonSealHighWatermark({
      token: ticket1.token,
      scope: SCOPE_A,
      persistence: store.adapter,
      expectedClientBindHash: bindHash,
      secret: SECRET,
      nowMs,
      memoryStore,
    });
    expect(claim1).toMatchObject({
      status: "claimed",
      claimedCount: 1,
      maxIcebreakerSeals: 2,
    });

    // Exact JTI replay of ticket #1 returns already_claimed idempotently
    const replay1 = await claimAnonSealHighWatermark({
      token: ticket1.token,
      scope: SCOPE_A,
      persistence: store.adapter,
      expectedClientBindHash: bindHash,
      secret: SECRET,
      nowMs,
      memoryStore,
    });
    expect(replay1.status).toBe("already_claimed");

    // Fresh JTI for the SAME atom hits ON CONFLICT DO NOTHING high-watermark skip
    const freshSameAtom = signAnonSealClaimTicket({
      exampleId: "cn-green-theorem",
      atomId: "calc_vector_green_singularity_hole",
      clientBindHash: bindHash,
      nowMs,
      secret: SECRET,
    });
    const duplicateAtom = await claimAnonSealHighWatermark({
      token: freshSameAtom.token,
      scope: SCOPE_A,
      persistence: store.adapter,
      expectedClientBindHash: bindHash,
      secret: SECRET,
      nowMs,
      memoryStore,
    });
    expect(duplicateAtom.status).toBe("skipped_existing_high_watermark");

    // Claim #2: GLOBAL Transformer Eq.(1)
    const ticket2 = signAnonSealClaimTicket({
      exampleId: "global-transformer-eq1",
      atomId: "dl_transformer_scaled_dot_product_eq1",
      clientBindHash: bindHash,
      nowMs,
      secret: SECRET,
    });
    const claim2 = await claimAnonSealHighWatermark({
      token: ticket2.token,
      scope: SCOPE_A,
      persistence: store.adapter,
      expectedClientBindHash: bindHash,
      secret: SECRET,
      nowMs,
      memoryStore,
    });
    expect(claim2).toMatchObject({
      status: "claimed",
      claimedCount: 2,
      maxIcebreakerSeals: 2,
    });

    // Claim #3 on a 3rd share-card atom is blocked by MAX_ICEBREAKER_SEALS_PER_ACCOUNT = 2
    const ticket3 = signAnonSealClaimTicket({
      exampleId: "share-variant-fourier",
      atomId: "signals_fourier_duality",
      clientBindHash: bindHash,
      nowMs,
      secret: SECRET,
    });
    const claim3 = await claimAnonSealHighWatermark({
      token: ticket3.token,
      scope: SCOPE_A,
      persistence: store.adapter,
      expectedClientBindHash: bindHash,
      secret: SECRET,
      nowMs,
      memoryStore,
    });
    expect(claim3).toMatchObject({
      status: "cap_reached",
      claimedCount: 2,
      maxIcebreakerSeals: 2,
    });

    // Workspace-scoped deterministic card IDs never collide across tenants
    expect(
      deterministicIcebreakerCardId(SCOPE_A.workspaceId, "calc_vector_green_singularity_hole"),
    ).not.toBe(
      deterministicIcebreakerCardId(SCOPE_B.workspaceId, "calc_vector_green_singularity_hole"),
    );
  });
});
