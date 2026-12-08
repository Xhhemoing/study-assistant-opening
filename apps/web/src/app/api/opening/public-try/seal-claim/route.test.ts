import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "../../../../../features/auth/service";
import {
  computeClientBindHash,
  createInMemoryAnonSealPersistence,
  resetDefaultInMemoryJtiStoreForTests,
  signAnonSealClaimTicket,
} from "../../../../../features/opening/public-try/vellum-examples/anon-seal-ticket";
import { setSealClaimDepsForTests } from "./deps";
import { POST } from "./route";

const mocks = vi.hoisted(() => ({
  requireOpeningScope: vi.fn(),
}));

vi.mock("../../../../../features/opening/runtime", () => ({
  requireOpeningScope: mocks.requireOpeningScope,
}));

const SECRET = "synthetic-seal-claim-secret-with-32-chars!!";
const SCOPE = {
  workspaceId: "11111111-1111-4111-8111-111111111111",
  ownerUserId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
};
const CLIENT_HEADERS = {
  "Content-Type": "application/json",
  "x-real-ip": "198.51.100.24",
  "user-agent": "Mozilla/5.0 VellumClaimTest/1.0",
};
const CLIENT_BIND_HASH = computeClientBindHash({
  ip: "198.51.100.24",
  userAgent: "Mozilla/5.0 VellumClaimTest/1.0",
});

function buildRequest(
  body: string | Uint8Array<ArrayBuffer>,
  overrideHeaders: Record<string, string> = {},
) {
  return new Request("http://localhost/api/opening/public-try/seal-claim", {
    method: "POST",
    headers: { ...CLIENT_HEADERS, ...overrideHeaders },
    body,
  });
}

beforeEach(() => {
  vi.resetAllMocks();
  resetDefaultInMemoryJtiStoreForTests();
  mocks.requireOpeningScope.mockResolvedValue({
    sql: {},
    scope: SCOPE,
    principal: {
      userId: SCOPE.ownerUserId,
      workspaceId: SCOPE.workspaceId,
      sessionId: "sess-1",
    },
  });
});

afterEach(() => {
  setSealClaimDepsForTests(null);
  vi.unstubAllEnvs();
});

describe("POST /api/opening/public-try/seal-claim", () => {
  it("claims up to 2 icebreaker seals, deduplicates JTI replay, and preserves existing high-watermark mastery", async () => {
    vi.stubEnv("AUTH_SECRET", SECRET);
    const store = createInMemoryAnonSealPersistence({
      existingAtomsByUser: {
        [SCOPE.ownerUserId]: ["existing_mastered_atom"],
      },
    });
    setSealClaimDepsForTests({ persistence: store.adapter, redis: null });

    // Existing user mastery record -> skipped_existing_high_watermark (200)
    const veteranTicket = signAnonSealClaimTicket({
      exampleId: "cn-green-theorem",
      atomId: "existing_mastered_atom",
      clientBindHash: CLIENT_BIND_HASH,
      secret: SECRET,
    });
    const veteranRes = await POST(
      buildRequest(JSON.stringify({ token: veteranTicket.token })),
    );
    expect(veteranRes.status).toBe(200);
    expect(await veteranRes.json()).toMatchObject({
      status: "skipped_existing_high_watermark",
    });

    // Seal #1 -> claimed (201)
    const ticket1 = signAnonSealClaimTicket({
      exampleId: "cn-green-theorem",
      atomId: "calc_vector_green_singularity_hole",
      clientBindHash: CLIENT_BIND_HASH,
      secret: SECRET,
    });
    const claim1Res = await POST(buildRequest(JSON.stringify({ token: ticket1.token })));
    expect(claim1Res.status).toBe(201);
    expect(claim1Res.headers.get("Cache-Control")).toBe("no-store");
    expect(await claim1Res.json()).toMatchObject({
      status: "claimed",
      claimedCount: 1,
      maxIcebreakerSeals: 2,
    });

    // Replay of Seal #1 -> already_claimed (200)
    const replayRes = await POST(buildRequest(JSON.stringify({ token: ticket1.token })));
    expect(replayRes.status).toBe(200);
    expect(await replayRes.json()).toMatchObject({
      status: "already_claimed",
      jti: ticket1.ticket.jti,
    });

    // Seal #2 -> claimed (201)
    const ticket2 = signAnonSealClaimTicket({
      exampleId: "global-transformer-eq1",
      atomId: "dl_transformer_scaled_dot_product_eq1",
      clientBindHash: CLIENT_BIND_HASH,
      secret: SECRET,
    });
    const claim2Res = await POST(buildRequest(JSON.stringify({ token: ticket2.token })));
    expect(claim2Res.status).toBe(201);
    expect(await claim2Res.json()).toMatchObject({
      status: "claimed",
      claimedCount: 2,
    });

    // Seal #3 -> cap_reached (200)
    const ticket3 = signAnonSealClaimTicket({
      exampleId: "share-card-extra",
      atomId: "extra_icebreaker_atom",
      clientBindHash: CLIENT_BIND_HASH,
      secret: SECRET,
    });
    const claim3Res = await POST(buildRequest(JSON.stringify({ token: ticket3.token })));
    expect(claim3Res.status).toBe(200);
    expect(await claim3Res.json()).toMatchObject({
      status: "cap_reached",
      claimedCount: 2,
      maxIcebreakerSeals: 2,
    });
  });

  it("rejects unauthenticated callers, cross-workspace principals, mismatched client bindings, and malformed payloads", async () => {
    vi.stubEnv("AUTH_SECRET", SECRET);
    const store = createInMemoryAnonSealPersistence();
    setSealClaimDepsForTests({ persistence: store.adapter, redis: null });

    const validTicket = signAnonSealClaimTicket({
      exampleId: "cn-green-theorem",
      atomId: "calc_vector_green_singularity_hole",
      clientBindHash: CLIENT_BIND_HASH,
      secret: SECRET,
    });

    // Unauthenticated
    mocks.requireOpeningScope.mockRejectedValueOnce(
      new ApiError("UNAUTHENTICATED", "Authentication required", 401),
    );
    expect(
      (await POST(buildRequest(JSON.stringify({ token: validTicket.token })))).status,
    ).toBe(401);

    // Foreign workspace authorization mismatch
    mocks.requireOpeningScope.mockResolvedValueOnce({
      sql: {},
      scope: SCOPE,
      principal: {
        userId: SCOPE.ownerUserId,
        workspaceId: "99999999-9999-4999-8999-999999999999",
        sessionId: "sess-foreign",
      },
    });
    expect(
      (await POST(buildRequest(JSON.stringify({ token: validTicket.token })))).status,
    ).toBe(403);

    // Mismatched IP /24 client binding
    expect(
      (
        await POST(
          buildRequest(JSON.stringify({ token: validTicket.token }), {
            "x-real-ip": "203.0.113.99",
          }),
        )
      ).status,
    ).toBe(401);

    // Malformed payloads
    expect((await POST(buildRequest('{"token":"bad","extra":1}'))).status).toBe(400);
    expect((await POST(buildRequest(new Uint8Array([0xc3, 0x28])))).status).toBe(400);
    expect((await POST(buildRequest(" ".repeat(16 * 1024 + 1)))).status).toBe(413);
    expect(store.getClaimedIcebreakerAtoms(SCOPE.ownerUserId)).toHaveLength(0);
  });
});
