import { describe, expect, it } from "vitest";
import {
  ECONOMIC_GUARDRAIL_V1,
  EXAM_PACK_14D,
  SKU_PLANS_V1,
  TELEMETRY_PROBE_THRESHOLDS_V1,
  buildTwoTierSha256CacheKey,
  evaluateRollingQuotaReservation,
  evaluateTelemetryProbeSample,
  rollingQuotaLedgerRowSchema,
  rolloverRollingQuotaCycle,
} from "./economic-and-cache-guardrail.v1";

const WORKSPACE_A = "11111111-1111-4111-8111-111111111111";
const WORKSPACE_B = "22222222-2222-4222-8222-222222222222";
const SAMPLE_SHA = "a".repeat(64);

describe("ECONOMIC_GUARDRAIL_V1 & SKU plans", () => {
  it("locks dCU cost constants, timeouts, 4 SKU tiers, and exam_pack_14d", () => {
    expect(ECONOMIC_GUARDRAIL_V1.dcuPerCu).toBe(10);
    expect(ECONOMIC_GUARDRAIL_V1.costTable).toEqual({
      vlmOcrPageUncached: 15,
      fastAgentTurnMax16k3Steps: 10,
      reasoningVerifyOrVariant: 15,
      shareCardStaticBakeOnce: 10,
    });
    expect(ECONOMIC_GUARDRAIL_V1.maxReasoningShareRatio).toBe(0.25);
    expect(ECONOMIC_GUARDRAIL_V1.upstreamTtftTimeoutMs).toBe(12_000);
    expect(ECONOMIC_GUARDRAIL_V1.upstreamTotalTimeoutMs).toBe(45_000);
    expect(ECONOMIC_GUARDRAIL_V1.zombieReclaimThresholdMs).toBe(120_000);

    expect(SKU_PLANS_V1.cn_std.limitDcu).toBe(8_000);
    expect(SKU_PLANS_V1.cn_pro.limitDcu).toBe(20_000);
    expect(SKU_PLANS_V1.global_std.limitDcu).toBe(6_000);
    expect(SKU_PLANS_V1.global_pro.limitDcu).toBe(16_000);

    expect(EXAM_PACK_14D).toEqual({
      id: "exam_pack_14d",
      recommendedWindowDays: 14,
      topupDcu: 5_000,
      priceCny: 19,
      priceUsd: 6,
      neverExpiresAcrossCycles: true,
      exemptFromReasoningCap: true,
    });
  });

  it("enforces the 25% subscription reasoning cap while exempting topupDcu and preserving topup across cycles", () => {
    const baseRow = rollingQuotaLedgerRowSchema.parse({
      workspaceId: WORKSPACE_A,
      cycleStartUtc: "2026-12-01T00:00:00.000Z",
      limitDcu: 8_000,
      usedDcu: 2_000,
      reservedDcu: 0,
      usedReasoningDcu: 2_000,
      topupDcu: 0,
    });

    const blockedReasoning = evaluateRollingQuotaReservation(baseRow, {
      costDcu: 15,
      isReasoning: true,
    });
    expect(blockedReasoning.allowed).toBe(false);
    expect(blockedReasoning.reason).toBe("reasoning_cap_reached");

    const allowedFastTurn = evaluateRollingQuotaReservation(baseRow, {
      costDcu: 10,
      isReasoning: false,
    });
    expect(allowedFastTurn.allowed).toBe(true);

    const withExamPack = { ...baseRow, topupDcu: EXAM_PACK_14D.topupDcu };
    const exemptedReasoning = evaluateRollingQuotaReservation(withExamPack, {
      costDcu: 15,
      isReasoning: true,
    });
    expect(exemptedReasoning.allowed).toBe(true);
    expect(exemptedReasoning.usesTopupExemption).toBe(true);

    const rolled = rolloverRollingQuotaCycle(
      { ...withExamPack, usedDcu: 8_400, reservedDcu: 30 },
      "2027-01-01T00:00:00.000Z",
    );
    expect(rolled).toEqual({
      workspaceId: WORKSPACE_A,
      cycleStartUtc: "2027-01-01T00:00:00.000Z",
      limitDcu: 8_000,
      usedDcu: 0,
      reservedDcu: 0,
      usedReasoningDcu: 0,
      topupDcu: 4_600,
    });
  });
});

describe("Two-tier SHA-256 cache & 5 telemetry probes", () => {
  it("isolates Tier-W keys strictly per workspace while keeping Tier-G global read-only", () => {
    const globalKey = buildTwoTierSha256CacheKey({
      tier: "tier_g_official_readonly",
      sha256: SAMPLE_SHA,
      officialSourceKind: "builtin_dual_example",
      chargeDcu: 0,
    });
    const wsAKey = buildTwoTierSha256CacheKey({
      tier: "tier_w_workspace_private",
      workspaceId: WORKSPACE_A,
      sha256: SAMPLE_SHA,
      allowCrossTenantEcho: false,
    });
    const wsBKey = buildTwoTierSha256CacheKey({
      tier: "tier_w_workspace_private",
      workspaceId: WORKSPACE_B,
      sha256: SAMPLE_SHA,
      allowCrossTenantEcho: false,
    });

    expect(globalKey).toBe(`tier_g:builtin_dual_example:${SAMPLE_SHA}`);
    expect(wsAKey).not.toBe(wsBKey);
    expect(wsAKey).not.toBe(globalKey);
  });

  it("evaluates all 5 zero-dependency telemetry probe thresholds", () => {
    expect(TELEMETRY_PROBE_THRESHOLDS_V1).toEqual({
      ttftP95Ms: 4_500,
      kvCacheHitRateMin: 0.4,
      unitDcuCostMaxUsd: 0.00052,
      unitDcuCostMaxCny: 0.0021,
      zombieReclaimRateMax: 0.02,
    });

    expect(
      evaluateTelemetryProbeSample({
        ttftP95Ms: 2_800,
        kvCacheHitRate: 0.62,
        unitDcuCostUsd: 0.00038,
        unitDcuCostCny: 0.0017,
        zombieReclaimRate: 0.005,
        systemPromptPrefixSha256Identical: true,
      }),
    ).toEqual([]);

    expect(
      evaluateTelemetryProbeSample({
        ttftP95Ms: 4_900,
        kvCacheHitRate: 0.35,
        unitDcuCostUsd: 0.0006,
        unitDcuCostCny: 0.0025,
        zombieReclaimRate: 0.03,
        systemPromptPrefixSha256Identical: false,
      }),
    ).toEqual([
      "ttft_p95_exceeded",
      "kv_cache_hit_rate_low",
      "unit_dcu_cost_usd_exceeded",
      "unit_dcu_cost_cny_exceeded",
      "zombie_reclaim_rate_exceeded",
      "system_prompt_prefix_drift",
    ]);
  });
});
