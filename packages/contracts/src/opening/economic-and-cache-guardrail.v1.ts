import { z } from "zod";
import { isoDateTimeSchema, sha256HexSchema, uuidSchema } from "./foundation";

/**
 * Single-row dCU rolling quota ledger keyed by `(workspaceId, cycleStartUtc)`.
 * `topupDcu` carries across billing cycles without expiration and is exempt from
 * the 25% monthly deep-reasoning share cap.
 */
export const rollingQuotaLedgerRowSchema = z
  .object({
    workspaceId: uuidSchema,
    cycleStartUtc: isoDateTimeSchema,
    limitDcu: z.number().int().nonnegative(),
    usedDcu: z.number().int().nonnegative(),
    reservedDcu: z.number().int().nonnegative(),
    usedReasoningDcu: z.number().int().nonnegative(),
    topupDcu: z.number().int().nonnegative(),
    reservedSubscriptionDcu: z.number().int().nonnegative().optional(),
    reservedTopupDcu: z.number().int().nonnegative().optional(),
    reservedReasoningDcu: z.number().int().nonnegative().optional(),
  })
  .strict();

export type RollingQuotaLedgerRow = z.infer<typeof rollingQuotaLedgerRowSchema>;

export const ECONOMIC_GUARDRAIL_V1 = {
  dcuPerCu: 10,
  costTable: {
    vlmOcrPageUncached: 15,
    fastAgentTurnMax16k3Steps: 10,
    reasoningVerifyOrVariant: 15,
    shareCardStaticBakeOnce: 10,
  },
  vlmOcrPageUncached: 15,
  fastAgentTurnMax16k3Steps: 10,
  reasoningVerifyOrVariant: 15,
  shareCardStaticBakeOnce: 10,
  maxReasoningShareRatio: 0.25,
  upstreamTtftTimeoutMs: 12_000,
  upstreamTotalTimeoutMs: 45_000,
  zombieReclaimThresholdMs: 120_000,
} as const;

export type EconomicGuardrailV1 = typeof ECONOMIC_GUARDRAIL_V1;

export const skuPlanIdSchema = z.enum(["cn_std", "cn_pro", "global_std", "global_pro"]);
export type SkuPlanId = z.infer<typeof skuPlanIdSchema>;

export const SKU_PLANS_V1 = {
  cn_std: {
    id: "cn_std",
    region: "CN",
    currency: "CNY",
    monthlyPrice: 39,
    limitDcu: 8_000,
    reasoningCapDcu: 2_000,
  },
  cn_pro: {
    id: "cn_pro",
    region: "CN",
    currency: "CNY",
    monthlyPrice: 79,
    limitDcu: 20_000,
    reasoningCapDcu: 5_000,
  },
  global_std: {
    id: "global_std",
    region: "GLOBAL",
    currency: "USD",
    monthlyPrice: 12,
    limitDcu: 6_000,
    reasoningCapDcu: 1_500,
  },
  global_pro: {
    id: "global_pro",
    region: "GLOBAL",
    currency: "USD",
    monthlyPrice: 24,
    limitDcu: 16_000,
    reasoningCapDcu: 4_000,
  },
} as const;

export type SkuPlanDefinition = (typeof SKU_PLANS_V1)[SkuPlanId];

export const EXAM_PACK_14D = {
  id: "exam_pack_14d",
  recommendedWindowDays: 14,
  topupDcu: 5_000,
  priceCny: 19,
  priceUsd: 6,
  neverExpiresAcrossCycles: true,
  exemptFromReasoningCap: true,
} as const;

export type ExamPack14dDefinition = typeof EXAM_PACK_14D;

export type QuotaReservationEvaluation = {
  allowed: boolean;
  reason: "ok" | "insufficient_dcu" | "reasoning_cap_reached";
  remainingTotalDcu: number;
  subscriptionReasoningCapDcu: number;
  remainingReasoningDcu: number;
  usesTopupExemption: boolean;
  reservedFromSubscriptionDcu: number;
  reservedFromTopupDcu: number;
  reservedSubscriptionReasoningDcu: number;
};

/**
 * Evaluates a reservation against `(limitDcu + topupDcu)` and the 25% subscription
 * reasoning cap, honouring `topupDcu`'s exemption from the reasoning cap while
 * accounting for explicit pending pool splits (`reservedSubscriptionDcu`, `reservedTopupDcu`,
 * `reservedReasoningDcu`) so concurrent pending reservations cannot double-spend `topupDcu`.
 */
export function evaluateRollingQuotaReservation(
  row: RollingQuotaLedgerRow,
  request: { costDcu: number; isReasoning: boolean },
): QuotaReservationEvaluation {
  const parsed = rollingQuotaLedgerRowSchema.parse(row);
  const costDcu = z.number().int().nonnegative().parse(request.costDcu);

  const hasExplicitPoolSplit =
    parsed.reservedSubscriptionDcu !== undefined || parsed.reservedTopupDcu !== undefined;
  const reservedSub = hasExplicitPoolSplit
    ? (parsed.reservedSubscriptionDcu ?? Math.max(0, parsed.reservedDcu - (parsed.reservedTopupDcu ?? 0)))
    : Math.min(parsed.reservedDcu, Math.max(0, parsed.limitDcu - parsed.usedDcu));
  const reservedTopup = hasExplicitPoolSplit
    ? (parsed.reservedTopupDcu ?? Math.max(0, parsed.reservedDcu - reservedSub))
    : Math.max(0, parsed.usedDcu + parsed.reservedDcu - parsed.limitDcu);
  const reservedReasoning = parsed.reservedReasoningDcu ?? 0;

  const subscriptionRemainingDcu = Math.max(0, parsed.limitDcu - parsed.usedDcu - reservedSub);
  const usedBeyondSubscription = Math.max(0, parsed.usedDcu - parsed.limitDcu);
  const remainingTopupDcu = Math.max(0, parsed.topupDcu - usedBeyondSubscription - reservedTopup);
  const remainingTotalDcu = subscriptionRemainingDcu + remainingTopupDcu;

  const subscriptionReasoningCapDcu = Math.floor(
    parsed.limitDcu * ECONOMIC_GUARDRAIL_V1.maxReasoningShareRatio,
  );
  const remainingSubscriptionReasoningDcu = Math.min(
    subscriptionRemainingDcu,
    Math.max(0, subscriptionReasoningCapDcu - parsed.usedReasoningDcu - reservedReasoning),
  );
  const remainingReasoningDcu = remainingSubscriptionReasoningDcu + remainingTopupDcu;

  if (costDcu > remainingTotalDcu) {
    return {
      allowed: false,
      reason: "insufficient_dcu",
      remainingTotalDcu,
      subscriptionReasoningCapDcu,
      remainingReasoningDcu,
      usesTopupExemption: false,
      reservedFromSubscriptionDcu: 0,
      reservedFromTopupDcu: 0,
      reservedSubscriptionReasoningDcu: 0,
    };
  }

  if (request.isReasoning && costDcu > remainingReasoningDcu) {
    return {
      allowed: false,
      reason: "reasoning_cap_reached",
      remainingTotalDcu,
      subscriptionReasoningCapDcu,
      remainingReasoningDcu,
      usesTopupExemption: false,
      reservedFromSubscriptionDcu: 0,
      reservedFromTopupDcu: 0,
      reservedSubscriptionReasoningDcu: 0,
    };
  }

  const reservedFromSubscriptionDcu = request.isReasoning
    ? Math.min(costDcu, remainingSubscriptionReasoningDcu)
    : Math.min(costDcu, subscriptionRemainingDcu);
  const reservedFromTopupDcu = costDcu - reservedFromSubscriptionDcu;
  const reservedSubscriptionReasoningDcu = request.isReasoning ? reservedFromSubscriptionDcu : 0;

  return {
    allowed: true,
    reason: "ok",
    remainingTotalDcu,
    subscriptionReasoningCapDcu,
    remainingReasoningDcu,
    usesTopupExemption: request.isReasoning && reservedFromTopupDcu > 0,
    reservedFromSubscriptionDcu,
    reservedFromTopupDcu,
    reservedSubscriptionReasoningDcu,
  };
}

/**
 * Rolls a quota ledger row into the next billing cycle: cycle counters reset,
 * while remaining `topupDcu` carries forward without expiration.
 */
export function rolloverRollingQuotaCycle(
  previous: RollingQuotaLedgerRow,
  nextCycleStartUtc: string,
  nextLimitDcu = previous.limitDcu,
): RollingQuotaLedgerRow {
  const parsed = rollingQuotaLedgerRowSchema.parse(previous);
  const consumedFromTopup = Math.max(0, parsed.usedDcu - parsed.limitDcu);
  const carriedTopupDcu = Math.max(0, parsed.topupDcu - consumedFromTopup);
  return rollingQuotaLedgerRowSchema.parse({
    workspaceId: parsed.workspaceId,
    cycleStartUtc: nextCycleStartUtc,
    limitDcu: nextLimitDcu,
    usedDcu: 0,
    reservedDcu: 0,
    usedReasoningDcu: 0,
    topupDcu: carriedTopupDcu,
  });
}

export const sha256CacheTierSchema = z.enum([
  "tier_g_official_readonly",
  "tier_w_workspace_private",
]);
export type Sha256CacheTier = z.infer<typeof sha256CacheTierSchema>;

export const tierGOfficialSourceKindSchema = z.enum([
  "arxiv",
  "cc_by",
  "builtin_dual_example",
]);
export type TierGOfficialSourceKind = z.infer<typeof tierGOfficialSourceKindSchema>;

export const tierGOfficialCacheDescriptorSchema = z
  .object({
    tier: z.literal("tier_g_official_readonly"),
    sha256: sha256HexSchema,
    officialSourceKind: tierGOfficialSourceKindSchema,
    chargeDcu: z.literal(0),
  })
  .strict();

export const tierWWorkspaceCacheDescriptorSchema = z
  .object({
    tier: z.literal("tier_w_workspace_private"),
    workspaceId: uuidSchema,
    sha256: sha256HexSchema,
    allowCrossTenantEcho: z.literal(false),
  })
  .strict();

export const twoTierSha256CacheDescriptorSchema = z.discriminatedUnion("tier", [
  tierGOfficialCacheDescriptorSchema,
  tierWWorkspaceCacheDescriptorSchema,
]);

export type TierGOfficialCacheDescriptor = z.infer<typeof tierGOfficialCacheDescriptorSchema>;
export type TierWWorkspaceCacheDescriptor = z.infer<typeof tierWWorkspaceCacheDescriptorSchema>;
export type TwoTierSha256CacheDescriptor = z.infer<typeof twoTierSha256CacheDescriptorSchema>;

export function buildTwoTierSha256CacheKey(descriptor: TwoTierSha256CacheDescriptor): string {
  const parsed = twoTierSha256CacheDescriptorSchema.parse(descriptor);
  const normalizedHash = parsed.sha256.toLowerCase();
  if (parsed.tier === "tier_g_official_readonly") {
    return `tier_g:${parsed.officialSourceKind}:${normalizedHash}`;
  }
  return `tier_w:${parsed.workspaceId}:${normalizedHash}`;
}

export const TELEMETRY_PROBE_THRESHOLDS_V1 = {
  ttftP95Ms: 4_500,
  kvCacheHitRateMin: 0.4,
  unitDcuCostMaxUsd: 0.00052,
  unitDcuCostMaxCny: 0.0021,
  zombieReclaimRateMax: 0.02,
} as const;

export type TelemetryProbeThresholdsV1 = typeof TELEMETRY_PROBE_THRESHOLDS_V1;

export const telemetryProbeWindowSampleSchema = z
  .object({
    ttftP95Ms: z.number().nonnegative(),
    kvCacheHitRate: z.number().min(0).max(1),
    unitDcuCostUsd: z.number().nonnegative().optional(),
    unitDcuCostCny: z.number().nonnegative().optional(),
    zombieReclaimRate: z.number().min(0).max(1),
    systemPromptPrefixSha256Identical: z.boolean(),
  })
  .strict();

export type TelemetryProbeWindowSample = z.infer<typeof telemetryProbeWindowSampleSchema>;

export type TelemetryProbeAlertCode =
  | "ttft_p95_exceeded"
  | "kv_cache_hit_rate_low"
  | "unit_dcu_cost_usd_exceeded"
  | "unit_dcu_cost_cny_exceeded"
  | "zombie_reclaim_rate_exceeded"
  | "system_prompt_prefix_drift";

export function evaluateTelemetryProbeSample(
  sample: TelemetryProbeWindowSample,
): TelemetryProbeAlertCode[] {
  const parsed = telemetryProbeWindowSampleSchema.parse(sample);
  const alerts: TelemetryProbeAlertCode[] = [];
  if (parsed.ttftP95Ms > TELEMETRY_PROBE_THRESHOLDS_V1.ttftP95Ms) {
    alerts.push("ttft_p95_exceeded");
  }
  if (parsed.kvCacheHitRate < TELEMETRY_PROBE_THRESHOLDS_V1.kvCacheHitRateMin) {
    alerts.push("kv_cache_hit_rate_low");
  }
  if (
    parsed.unitDcuCostUsd !== undefined &&
    parsed.unitDcuCostUsd > TELEMETRY_PROBE_THRESHOLDS_V1.unitDcuCostMaxUsd
  ) {
    alerts.push("unit_dcu_cost_usd_exceeded");
  }
  if (
    parsed.unitDcuCostCny !== undefined &&
    parsed.unitDcuCostCny > TELEMETRY_PROBE_THRESHOLDS_V1.unitDcuCostMaxCny
  ) {
    alerts.push("unit_dcu_cost_cny_exceeded");
  }
  if (parsed.zombieReclaimRate > TELEMETRY_PROBE_THRESHOLDS_V1.zombieReclaimRateMax) {
    alerts.push("zombie_reclaim_rate_exceeded");
  }
  if (!parsed.systemPromptPrefixSha256Identical) {
    alerts.push("system_prompt_prefix_drift");
  }
  return alerts;
}
