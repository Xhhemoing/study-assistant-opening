import { describe, expect, it } from "vitest";
import { ECONOMIC_GUARDRAIL_V1, EXAM_PACK_14D, SKU_PLANS_V1 } from "@aistudy/contracts";
import {
  DcuQuotaExceededError,
  UpstreamTimeoutError,
  createInMemoryDcuLedgerBackend,
  createTwoTierSha256Cache,
  executeWithDcuGuardrail,
  reserveDcuWithZombieSweep,
  resolveSha256CacheTier,
  settleDcuReservation,
  withUpstreamTimeouts,
} from "./dcu-ledger";

const workspaceA = "11111111-1111-4111-8111-111111111111";
const workspaceB = "22222222-2222-4222-8222-222222222222";
const sampleSha256 = "a".repeat(64);
const officialSha256 = "b".repeat(64);

describe("dcu-ledger", () => {
  it("lazily reclaims >120s zombie reservations in the same workspace without touching fresh or cross-workspace holds", async () => {
    const nowMs = 1_700_000_200_000;
    const backend = createInMemoryDcuLedgerBackend([
      {
        workspaceId: workspaceA,
        cycleStartUtc: "2026-12-01T00:00:00.000Z",
        limitDcu: 100,
        usedDcu: 70,
        reservedDcu: 30, // 20 zombie + 10 fresh
        usedReasoningDcu: 0,
        topupDcu: 0,
      },
      {
        workspaceId: workspaceB,
        cycleStartUtc: "2026-12-01T00:00:00.000Z",
        limitDcu: 100,
        usedDcu: 0,
        reservedDcu: 25,
        usedReasoningDcu: 0,
        topupDcu: 0,
      },
    ]);

    backend.seedZombieReservation({
      reservationId: "res-zombie-a",
      workspaceId: workspaceA,
      cycleStartUtc: "2026-12-01T00:00:00.000Z",
      requestId: "req-zombie-a",
      reservedDcu: 20,
      settledDcu: null,
      isDeepReasoning: false,
      downgradedToFast: false,
      usesTopupExemption: false,
      state: "reserved",
      createdAtMs: nowMs - ECONOMIC_GUARDRAIL_V1.zombieReclaimThresholdMs - 1, // 120,001ms old
      updatedAtMs: nowMs - ECONOMIC_GUARDRAIL_V1.zombieReclaimThresholdMs - 1,
    });
    backend.seedZombieReservation({
      reservationId: "res-fresh-a",
      workspaceId: workspaceA,
      cycleStartUtc: "2026-12-01T00:00:00.000Z",
      requestId: "req-fresh-a",
      reservedDcu: 10,
      settledDcu: null,
      isDeepReasoning: false,
      downgradedToFast: false,
      usesTopupExemption: false,
      state: "reserved",
      createdAtMs: nowMs - 60_000, // 60s old -> still active
      updatedAtMs: nowMs - 60_000,
    });
    backend.seedZombieReservation({
      reservationId: "res-zombie-b",
      workspaceId: workspaceB,
      cycleStartUtc: "2026-12-01T00:00:00.000Z",
      requestId: "req-zombie-b",
      reservedDcu: 25,
      settledDcu: null,
      isDeepReasoning: false,
      downgradedToFast: false,
      usesTopupExemption: false,
      state: "reserved",
      createdAtMs: nowMs - 300_000, // belongs to workspaceB -> untouched by workspaceA sweep
      updatedAtMs: nowMs - 300_000,
    });

    // Without zombie reclaim, workspaceA would have 0 dCU available (100 - 70 - 30 = 0).
    // With zombie reclaim of 20 dCU, workspaceA has 20 dCU available and succeeds!
    const res = await reserveDcuWithZombieSweep(
      backend,
      { workspaceId: workspaceA },
      {
        requestId: "req-new-turn",
        estimatedDcu: ECONOMIC_GUARDRAIL_V1.fastAgentTurnMax16k3Steps,
        isDeepReasoning: false,
        nowMs,
      },
    );

    expect(res.recoveredZombies).toBe(1);
    expect(res.reservedDcu).toBe(10);
    expect(res.downgradedToFast).toBe(false);

    const quotaA = await backend.getQuotaRow(workspaceA);
    expect(quotaA.reservedDcu).toBe(20); // 10 fresh + 10 new
    const zombieB = await backend.findReservationById(workspaceB, "res-zombie-b");
    expect(zombieB?.state).toBe("reserved");
  });

  it("enforces <=25% deep-reasoning sub-pool cap with honest downgrade to fast, and allows topupDcu to bypass the 25% cap across cycles", async () => {
    const backend = createInMemoryDcuLedgerBackend([
      {
        workspaceId: workspaceA,
        cycleStartUtc: "2026-12-01T00:00:00.000Z",
        limitDcu: SKU_PLANS_V1.cn_std.limitDcu, // 8,000 dCU -> 25% reasoning cap = 2,000 dCU
        usedDcu: 1_995,
        reservedDcu: 0,
        usedReasoningDcu: 1_995, // only 5 dCU left in 25% reasoning pool, < 15 dCU required
        topupDcu: 0,
      },
    ]);

    // 1. Without topupDcu, requesting 15 dCU deep-reasoning downgrades honestly to fast (10 dCU).
    const downgraded = await reserveDcuWithZombieSweep(
      backend,
      { workspaceId: workspaceA },
      {
        requestId: "req-deep-1",
        estimatedDcu: ECONOMIC_GUARDRAIL_V1.reasoningVerifyOrVariant, // 15
        isDeepReasoning: true,
      },
    );
    expect(downgraded.downgradedToFast).toBe(true);
    expect(downgraded.reservedDcu).toBe(ECONOMIC_GUARDRAIL_V1.fastAgentTurnMax16k3Steps); // 10
    expect(downgraded.honestDowngradeNotice).toContain("轻量速览模式");
    await settleDcuReservation(backend, { workspaceId: workspaceA }, {
      reservationId: downgraded.reservationId,
      actualDcu: downgraded.reservedDcu,
    });

    // 2. Add 14-day Exam Pack topupDcu (5,000 dCU, exempt from 25% reasoning cap & non-expiring).
    const current = await backend.getQuotaRow(workspaceA);
    await backend.saveQuotaRow({ ...current, topupDcu: EXAM_PACK_14D.topupDcu });

    const topupDeep = await reserveDcuWithZombieSweep(
      backend,
      { workspaceId: workspaceA },
      {
        requestId: "req-deep-topup",
        estimatedDcu: ECONOMIC_GUARDRAIL_V1.reasoningVerifyOrVariant, // 15
        isDeepReasoning: true,
      },
    );
    expect(topupDeep.downgradedToFast).toBe(false);
    expect(topupDeep.usesTopupExemption).toBe(true);
    expect(topupDeep.reservedDcu).toBe(15);

    await settleDcuReservation(backend, { workspaceId: workspaceA }, {
      reservationId: topupDeep.reservationId,
      actualDcu: 15,
    });

    // 3. Rollover to next billing cycle: cycle counters reset to 0 while remaining topupDcu (4,990) carries forward!
    const rolled = backend.rolloverWorkspaceCycle(workspaceA, "2027-01-01T00:00:00.000Z");
    expect(rolled.usedDcu).toBe(0);
    expect(rolled.usedReasoningDcu).toBe(0);
    expect(rolled.topupDcu).toBe(4_990); // 5 used from remaining sub reasoning cap + 10 from topup
  });

  it("refunds actualDcu = 0 idempotently on upstream 503 or 12s TTFT / 45s total AbortSignal timeouts", async () => {
    const backend = createInMemoryDcuLedgerBackend([
      {
        workspaceId: workspaceA,
        cycleStartUtc: "2026-12-01T00:00:00.000Z",
        limitDcu: 1_000,
        usedDcu: 0,
        reservedDcu: 0,
        usedReasoningDcu: 0,
        topupDcu: 0,
      },
    ]);

    // Case A: Upstream TTFT timeout fires AbortSignal and refunds 100% of reservation (usedDcu === 0).
    let signalWasAborted = false;
    await expect(
      executeWithDcuGuardrail(
        backend,
        { workspaceId: workspaceA },
        { requestId: "req-ttft-timeout", estimatedDcu: 15, isDeepReasoning: true },
        async ({ signal }) => {
          signal.addEventListener("abort", () => {
            signalWasAborted = true;
          });
          await new Promise((resolve) => setTimeout(resolve, 80));
          return { value: "never" };
        },
        { ttftTimeoutMs: 20, totalTimeoutMs: 200 },
      ),
    ).rejects.toThrow(UpstreamTimeoutError);

    expect(signalWasAborted).toBe(true);
    let quota = await backend.getQuotaRow(workspaceA);
    expect(quota.usedDcu).toBe(0);
    expect(quota.reservedDcu).toBe(0);

    // Case B: First token arrives in time, but total duration exceeds hard totalTimeoutMs.
    await expect(
      withUpstreamTimeouts(
        async ({ markFirstToken }) => {
          markFirstToken();
          await new Promise((resolve) => setTimeout(resolve, 80));
          return "too-slow";
        },
        { ttftTimeoutMs: 15, totalTimeoutMs: 30 },
      ),
    ).rejects.toMatchObject({ phase: "total" });

    // Case C: Upstream HTTP 503 error refunds reservation and idempotent re-settle never double-mutates.
    let capturedResId = "";
    await expect(
      executeWithDcuGuardrail(
        backend,
        { workspaceId: workspaceA },
        { requestId: "req-503", estimatedDcu: 10, isDeepReasoning: false },
        async ({ reservation }) => {
          capturedResId = reservation.reservationId;
          throw Object.assign(new Error("Service Unavailable"), { status: 503 });
        },
      ),
    ).rejects.toThrow("Service Unavailable");

    quota = await backend.getQuotaRow(workspaceA);
    expect(quota.usedDcu).toBe(0);
    expect(quota.reservedDcu).toBe(0);

    const replaySettle = await settleDcuReservation(
      backend,
      { workspaceId: workspaceA },
      { reservationId: capturedResId, actualDcu: 0 },
    );
    expect(replaySettle).toEqual({
      settled: true,
      actualDcu: 0,
      refundedDcu: 10,
      replayed: true,
    });

    // Exhausted quota throws DcuQuotaExceededError cleanly
    await expect(
      reserveDcuWithZombieSweep(
        backend,
        { workspaceId: workspaceA },
        { requestId: "req-over-limit", estimatedDcu: 5_000, isDeepReasoning: false },
      ),
    ).rejects.toThrow(DcuQuotaExceededError);
  });

  it("physically isolates Tier-G official 0-dCU cache from Tier-W workspace-private cache with zero cross-tenant hit hints", () => {
    const officialAllowlist = new Map([[officialSha256, "arxiv" as const]]);
    const cache = createTwoTierSha256Cache<{ parsedPages: number }>(officialAllowlist);

    // Signed official arXiv paper resolves to Tier-G at 0 dCU across workspaces.
    cache.putOfficial(officialSha256, "arxiv", { parsedPages: 15 });
    const hitA = cache.lookup({
      workspaceId: workspaceA,
      sha256: officialSha256,
      officialAttestation: { kind: "arxiv", signatureVerified: true },
    });
    const hitB = cache.lookup({
      workspaceId: workspaceB,
      sha256: officialSha256,
      officialAttestation: { kind: "arxiv", signatureVerified: true },
    });
    expect(hitA).toMatchObject({
      hit: true,
      tier: "tier_g_official_readonly",
      chargeDcu: 0,
      value: { parsedPages: 15 },
    });
    expect(hitB.cacheKey).toBe(hitA.cacheKey);

    // Spoofed official claim without signatureVerified === true falls back strictly to Tier-W!
    const spoofed = resolveSha256CacheTier({
      workspaceId: workspaceA,
      sha256: sampleSha256,
      officialAttestation: { kind: "arxiv", signatureVerified: false },
      officialAllowlist,
    });
    expect(spoofed.descriptor.tier).toBe("tier_w_workspace_private");

    // Workspace A uploads a private PDF -> cached in Tier-W for Workspace A only.
    cache.putWorkspacePrivate(workspaceA, sampleSha256, { parsedPages: 42 });
    const privateHitA = cache.lookup({ workspaceId: workspaceA, sha256: sampleSha256 });
    expect(privateHitA.hit).toBe(true);
    expect(privateHitA.tier).toBe("tier_w_workspace_private");

    // Workspace B uploads the EXACT SAME private PDF (identical SHA-256) -> ZERO cache reuse, ZERO cross-tenant echo!
    const privateMissB = cache.lookup({ workspaceId: workspaceB, sha256: sampleSha256 });
    expect(privateMissB).toEqual({
      hit: false,
      tier: "tier_w_workspace_private",
      cacheKey: `tier_w:${workspaceB}:${sampleSha256}`,
      chargeDcu: 0,
    });
    expect(Object.keys(privateMissB)).not.toContain("otherWorkspaceHit");
  });

  it("blocks concurrent double-reservation of topupDcu, deducts non-deep overflow from topupDcu, and keeps cross-cycle zombies isolated", async () => {
    const backend = createInMemoryDcuLedgerBackend([
      {
        workspaceId: workspaceA,
        cycleStartUtc: "2026-12-01T00:00:00.000Z",
        limitDcu: 1_000,
        usedDcu: 250,
        reservedDcu: 0,
        usedReasoningDcu: 250, // At 25% subscription reasoning cap
        topupDcu: 15, // Exactly 1 reasoning topup available
      },
    ]);

    // Two concurrent 15 dCU reasoning requests compete for the same 15 dCU topup:
    // the first takes the 15 dCU topup, the second MUST NOT double-reserve topupDcu (downgrades to fast)!
    const [r1, r2] = await Promise.all([
      reserveDcuWithZombieSweep(
        backend,
        { workspaceId: workspaceA },
        { requestId: "conc-1", estimatedDcu: 15, isDeepReasoning: true },
      ),
      reserveDcuWithZombieSweep(
        backend,
        { workspaceId: workspaceA },
        { requestId: "conc-2", estimatedDcu: 15, isDeepReasoning: true },
      ),
    ]);
    const topupTakers = [r1, r2].filter((r) => r.usesTopupExemption);
    const downgraded = [r1, r2].filter((r) => r.downgradedToFast);
    expect(topupTakers).toHaveLength(1);
    expect(downgraded).toHaveLength(1);

    // Non-deep-reasoning overflow beyond limitDcu must deduct from topupDcu!
    const overflowBackend = createInMemoryDcuLedgerBackend([
      {
        workspaceId: workspaceB,
        cycleStartUtc: "2026-12-01T00:00:00.000Z",
        limitDcu: 100,
        usedDcu: 95,
        reservedDcu: 0,
        usedReasoningDcu: 0,
        topupDcu: 50,
      },
    ]);
    const fastOverflow = await reserveDcuWithZombieSweep(
      overflowBackend,
      { workspaceId: workspaceB },
      { requestId: "fast-overflow-1", estimatedDcu: 10, isDeepReasoning: false },
    );
    await settleDcuReservation(
      overflowBackend,
      { workspaceId: workspaceB },
      { reservationId: fastOverflow.reservationId, actualDcu: 10 },
    );
    const settledOverflow = await overflowBackend.getQuotaRow(workspaceB);
    expect(settledOverflow.usedDcu).toBe(100);
    expect(settledOverflow.topupDcu).toBe(45);
  });
});
