import { describe, expect, it } from "vitest";
import {
  BLIND_SOLVE_LOCAL_DAY_MAX,
  classifyTaskFirewallBucket,
  decideMonthlyFirewall,
  encodeMonthlyBucketParentSpec,
  MONTH_CAP_CNY_FEN,
  MONTHLY_TOTAL_CAP_CNY_FEN,
  PARENT_BUDGET_ID_MAX_LEN,
  resolveShanghaiFirewallPeriod,
  type MonthlyFirewallUsageSnapshot,
} from "./monthly-three-bucket-firewall";

function makeUsage(overrides: Partial<MonthlyFirewallUsageSnapshot> = {}): MonthlyFirewallUsageSnapshot {
  const productCommittedFen = overrides.productCommittedFen ?? { ingest: 100, blind: 120, companion: 50 };
  const productCommittedAllFen =
    overrides.productCommittedAllFen
    ?? productCommittedFen.ingest + productCommittedFen.blind + productCommittedFen.companion;
  return {
    productCommittedFen,
    productCommittedAllFen,
    blindSolveAuthorizedCountToday: overrides.blindSolveAuthorizedCountToday ?? 0,
  };
}

describe("V23.2 natural-month three-bucket cost firewall", () => {
  it("locks non-fungible bucket caps summing to 1150 fen (leaving ¥0.50 cushion below ¥12.00)", () => {
    expect(MONTH_CAP_CNY_FEN.ingest + MONTH_CAP_CNY_FEN.blind + MONTH_CAP_CNY_FEN.companion).toBe(
      MONTHLY_TOTAL_CAP_CNY_FEN,
    );
    expect(MONTHLY_TOTAL_CAP_CNY_FEN).toBe(1150);
  });

  it("pins Asia/Shanghai month/day rollover at 2026-12-31T15:59:59.999Z vs 16:00:00.000Z", () => {
    expect(resolveShanghaiFirewallPeriod("2026-12-31T15:59:59.999Z")).toEqual({
      month: "2026-12",
      day: "2026-12-31",
    });
    expect(resolveShanghaiFirewallPeriod("2026-12-31T16:00:00.000Z")).toEqual({
      month: "2027-01",
      day: "2027-01-01",
    });
  });

  it("encodes 0076-compliant parent budget specs (id <= 256 chars, max_provider_calls > 0)", () => {
    const spec = encodeMonthlyBucketParentSpec({
      payerUserId: "750c3422-8727-4421-a062-b5af614999a1",
      period: { month: "2026-12", day: "2026-12-12" },
      bucket: "blind",
    });
    expect(spec.id.length).toBeGreaterThan(0);
    expect(spec.id.length).toBeLessThanOrEqual(PARENT_BUDGET_ID_MAX_LEN);
    expect(spec.budgetCents).toBe(400);
    expect(spec.maxProviderCalls).toBeGreaterThan(0);
    expect(() =>
      encodeMonthlyBucketParentSpec({
        payerUserId: "bad:id",
        period: { month: "2026-12", day: "2026-12-12" },
        bucket: "ingest",
      }),
    ).toThrow(RangeError);
  });

  it("fails closed on unmapped tasks and unauthorized product settings.probe calls", () => {
    const period = { month: "2026-12", day: "2026-12-12" };
    expect(classifyTaskFirewallBucket("unknown.rogue.task")).toEqual({ kind: "unmapped" });
    expect(
      decideMonthlyFirewall({
        taskKey: "unknown.rogue.task",
        funding: "product",
        fundingAuthorized: true,
        upperFen: 5,
        period,
        usage: makeUsage(),
      }),
    ).toEqual({ kind: "stop", reason: "unmapped_task", fallback: "unavailable" });

    expect(
      decideMonthlyFirewall({
        taskKey: "settings.probe",
        funding: "product",
        fundingAuthorized: true,
        upperFen: 1,
        period,
        usage: makeUsage(),
      }),
    ).toEqual({ kind: "stop", reason: "unapproved_funding", fallback: "unavailable" });

    expect(
      decideMonthlyFirewall({
        taskKey: "settings.probe",
        funding: "byok",
        fundingAuthorized: true,
        upperFen: 2,
        period,
        usage: makeUsage(),
      }),
    ).toEqual({
      kind: "allow",
      bucket: "probe",
      funding: "byok",
      reserveProductFen: 0,
      recordByokEstimatedFen: 2,
      countBlindSolveToday: false,
    });
  });

  it("degrades teaching.solve to local_exact after 4 daily dispatches across BOTH product and BYOK arms", () => {
    const period = { month: "2026-12", day: "2026-12-12" };
    const fourth = decideMonthlyFirewall({
      taskKey: "teaching.solve",
      funding: "product",
      fundingAuthorized: true,
      upperFen: 10,
      period,
      usage: makeUsage({ blindSolveAuthorizedCountToday: BLIND_SOLVE_LOCAL_DAY_MAX - 1 }),
    });
    expect(fourth.kind).toBe("allow");
    if (fourth.kind === "allow") expect(fourth.countBlindSolveToday).toBe(true);

    // 5th attempt on product -> local_exact
    expect(
      decideMonthlyFirewall({
        taskKey: "teaching.solve",
        funding: "product",
        fundingAuthorized: true,
        upperFen: 10,
        period,
        usage: makeUsage({ blindSolveAuthorizedCountToday: BLIND_SOLVE_LOCAL_DAY_MAX }),
      }),
    ).toEqual({ kind: "stop", reason: "blind_day_cap", fallback: "local_exact" });

    // Switching to BYOK cannot evade the 4/day blind-solve cap!
    expect(
      decideMonthlyFirewall({
        taskKey: "teaching.solve",
        funding: "byok",
        fundingAuthorized: true,
        upperFen: 10,
        period,
        usage: makeUsage({ blindSolveAuthorizedCountToday: BLIND_SOLVE_LOCAL_DAY_MAX }),
      }),
    ).toEqual({ kind: "stop", reason: "blind_day_cap", fallback: "local_exact" });
  });

  it("blocks cross-bucket borrowing and inconsistent ledger snapshots while keeping BYOK off product gross spend", () => {
    const period = { month: "2026-12", day: "2026-12-12" };
    // Companion cap is 200; 195 committed + 6 requested -> blocked even though ingest/blind still have room!
    expect(
      decideMonthlyFirewall({
        taskKey: "tutor.hint",
        funding: "product",
        fundingAuthorized: true,
        upperFen: 6,
        period,
        usage: makeUsage({ productCommittedFen: { ingest: 0, blind: 0, companion: 195 } }),
      }),
    ).toEqual({ kind: "stop", reason: "bucket_cap", fallback: "unavailable" });

    // Authorized BYOK tutor.hint still proceeds without reserving product fen
    expect(
      decideMonthlyFirewall({
        taskKey: "tutor.hint",
        funding: "byok",
        fundingAuthorized: true,
        upperFen: 6,
        period,
        usage: makeUsage({ productCommittedFen: { ingest: 0, blind: 0, companion: 195 } }),
      }),
    ).toEqual({
      kind: "allow",
      bucket: "companion",
      funding: "byok",
      reserveProductFen: 0,
      recordByokEstimatedFen: 6,
      countBlindSolveToday: false,
    });

    // Tampered / inconsistent ledger sum -> fail closed
    expect(
      decideMonthlyFirewall({
        taskKey: "tutor.hint",
        funding: "product",
        fundingAuthorized: true,
        upperFen: 1,
        period,
        usage: {
          productCommittedFen: { ingest: 10, blind: 10, companion: 10 },
          productCommittedAllFen: 25,
          blindSolveAuthorizedCountToday: 0,
        },
      }),
    ).toEqual({ kind: "stop", reason: "unpriced_or_bad_ledger", fallback: "unavailable" });
  });
});
