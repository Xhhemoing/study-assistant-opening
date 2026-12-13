/**
 * V23.2 G5 — Zero-Migration Natural-Month Three-Bucket Cost Firewall (<= 1150 CNY fen)
 *
 * Enforces hard per-payer monthly product spend ceilings across three non-fungible buckets
 * (leaving a ¥0.50 settlement safety cushion below the ¥12.00/month gross ceiling):
 *   - `ingest`    (Bucket 1 · materials/compile/exam pack): 550 fen
 *   - `blind`     (Bucket 2 · blind solve & grading):       400 fen (+ `teaching.solve` <= 4/day Shanghai -> `local_exact`)
 *   - `companion` (Bucket 3 · tutor listen/hint/explain):   200 fen
 *
 * Pure policy module: consumes trusted server instants via TZ01/DL7 `resolveBudgetLocalDay`
 * and trusted persisted ledger snapshots; never reads ambient `Date.now()`, network, or DB.
 */

import { DEFAULT_BUDGET_TIME_ZONE, resolveBudgetLocalDay } from "./budget-local-day";

export const MONTH_CAP_CNY_FEN = {
  ingest: 550,
  blind: 400,
  companion: 200,
} as const;

export const MONTHLY_TOTAL_CAP_CNY_FEN = 1150 as const;
export const BLIND_SOLVE_LOCAL_DAY_MAX = 4 as const;
/** Migration 0076 `CHECK (length(btrim(id)) > 0 AND length(id) <= 256)` & `max_provider_calls > 0`. */
export const PARENT_BUDGET_ID_MAX_LEN = 256 as const;

export type FirewallBucket = keyof typeof MONTH_CAP_CNY_FEN;
export type FirewallFunding = "product" | "byok";

export type KnownFirewallTaskKey =
  | "materials.recognize-page"
  | "media.transcribe"
  | "knowledge.extract"
  | "teaching.compile"
  | "teaching.compile-visual"
  | "practice.exam"
  | "teaching.solve"
  | "practice.grade-text"
  | "practice.grade-photo"
  | "practice.recognize-photo"
  | "tutor.listen"
  | "tutor.hint"
  | "tutor.explain"
  | "tutor.think_together"
  | "settings.probe";

export type TaskClassification =
  | { kind: "bucketed"; bucket: FirewallBucket; enforceBlindSolveDayCap: boolean }
  | { kind: "byok_only_probe" }
  | { kind: "unmapped" };

const TASK_TO_BUCKET: Readonly<Record<Exclude<KnownFirewallTaskKey, "settings.probe">, {
  bucket: FirewallBucket;
  enforceBlindSolveDayCap: boolean;
}>> = {
  "materials.recognize-page": { bucket: "ingest", enforceBlindSolveDayCap: false },
  "media.transcribe": { bucket: "ingest", enforceBlindSolveDayCap: false },
  "knowledge.extract": { bucket: "ingest", enforceBlindSolveDayCap: false },
  "teaching.compile": { bucket: "ingest", enforceBlindSolveDayCap: false },
  "teaching.compile-visual": { bucket: "ingest", enforceBlindSolveDayCap: false },
  "practice.exam": { bucket: "ingest", enforceBlindSolveDayCap: false },
  "teaching.solve": { bucket: "blind", enforceBlindSolveDayCap: true },
  "practice.grade-text": { bucket: "blind", enforceBlindSolveDayCap: false },
  "practice.grade-photo": { bucket: "blind", enforceBlindSolveDayCap: false },
  "practice.recognize-photo": { bucket: "blind", enforceBlindSolveDayCap: false },
  "tutor.listen": { bucket: "companion", enforceBlindSolveDayCap: false },
  "tutor.hint": { bucket: "companion", enforceBlindSolveDayCap: false },
  "tutor.explain": { bucket: "companion", enforceBlindSolveDayCap: false },
  "tutor.think_together": { bucket: "companion", enforceBlindSolveDayCap: false },
};

/**
 * Exhaustive server-side task-to-bucket classifier. Never trusts client `purpose` strings;
 * unknown tasks fail closed instead of borrowing `companion` quota.
 */
export function classifyTaskFirewallBucket(taskKey: string): TaskClassification {
  if (taskKey === "settings.probe") return { kind: "byok_only_probe" };
  if (Object.prototype.hasOwnProperty.call(TASK_TO_BUCKET, taskKey)) {
    const entry = TASK_TO_BUCKET[taskKey as keyof typeof TASK_TO_BUCKET];
    return { kind: "bucketed", bucket: entry.bucket, enforceBlindSolveDayCap: entry.enforceBlindSolveDayCap };
  }
  return { kind: "unmapped" };
}

export type ShanghaiPeriod = Readonly<{
  /** YYYY-MM in Asia/Shanghai. */
  month: string;
  /** YYYY-MM-DD in Asia/Shanghai. */
  day: string;
}>;

/**
 * Derive pinned `Asia/Shanghai` month and day from a trusted server timestamp
 * using the canonical TZ01/DL7 boundary helper (e.g. `2026-12-31T16:00:00.000Z` -> `2027-01` / `2027-01-01`).
 */
export function resolveShanghaiFirewallPeriod(serverTrustedInstant: Date | string | number): ShanghaiPeriod {
  const local = resolveBudgetLocalDay(serverTrustedInstant, DEFAULT_BUDGET_TIME_ZONE);
  return {
    month: local.localDate.slice(0, 7),
    day: local.localDate,
  };
}

/**
 * Encode a deterministic `0076` `opening_parent_interaction_budgets.id` scoped to
 * payer + Shanghai natural month + bucket. Always validates `1 <= length <= 256`
 * and returns a positive `maxProviderCalls` so `0076` CHECK constraints never fail.
 */
export function encodeMonthlyBucketParentSpec(input: {
  payerUserId: string;
  period: ShanghaiPeriod;
  bucket: FirewallBucket;
}): Readonly<{ id: string; budgetCents: number; maxProviderCalls: number }> {
  const payer = input.payerUserId.trim();
  if (!payer || /[:\s]/.test(payer)) {
    throw new RangeError("payerUserId must be a non-empty identifier without colons or whitespace");
  }
  if (!/^\d{4}-\d{2}$/.test(input.period.month)) {
    throw new RangeError("period.month must match YYYY-MM");
  }
  const id = `m:${input.period.month}:u:${payer}:b:${input.bucket}`;
  if (id.length > PARENT_BUDGET_ID_MAX_LEN) {
    throw new RangeError(`encoded 0076 parent budget id exceeds ${PARENT_BUDGET_ID_MAX_LEN} chars`);
  }
  return {
    id,
    budgetCents: MONTH_CAP_CNY_FEN[input.bucket],
    // 0076 requires `max_provider_calls > 0`; daily 4-call blind-solve cap is enforced in `decideMonthlyFirewall`.
    maxProviderCalls: input.bucket === "blind" ? 124 : 1000,
  };
}

export type MonthlyFirewallUsageSnapshot = Readonly<{
  /** Settled + active reserved + outcome_unknown upper bounds for product-funded calls across ALL payer workspaces. */
  productCommittedFen: Readonly<Record<FirewallBucket, number>>;
  productCommittedAllFen: number;
  /** Distinct authorized physical `teaching.solve` dispatches on `period.day` across BOTH product and BYOK arms. */
  blindSolveAuthorizedCountToday: number;
}>;

export type FirewallStopReason =
  | "unmapped_task"
  | "unpriced_or_bad_ledger"
  | "unapproved_funding"
  | "blind_day_cap"
  | "bucket_cap"
  | "monthly_cap";

export type FirewallFallbackMode = "local_exact" | "unavailable";

export type FirewallDecision =
  | Readonly<{
      kind: "allow";
      bucket: FirewallBucket | "probe";
      funding: FirewallFunding;
      reserveProductFen: number;
      recordByokEstimatedFen: number;
      countBlindSolveToday: boolean;
    }>
  | Readonly<{
      kind: "stop";
      reason: FirewallStopReason;
      fallback: FirewallFallbackMode;
    }>;

export type FirewallInput = Readonly<{
  taskKey: string;
  funding: FirewallFunding;
  fundingAuthorized: boolean;
  upperFen: number;
  period: ShanghaiPeriod;
  usage: MonthlyFirewallUsageSnapshot;
}>;

function isNonNegativeSafeInt(value: number): boolean {
  return Number.isSafeInteger(value) && value >= 0;
}

function isValidShanghaiPeriod(period: ShanghaiPeriod): boolean {
  return /^\d{4}-\d{2}$/.test(period.month)
    && /^\d{4}-\d{2}-\d{2}$/.test(period.day)
    && period.day.startsWith(period.month);
}

function stopDecision(reason: FirewallStopReason, allowLocalExact: boolean): FirewallDecision {
  return {
    kind: "stop",
    reason,
    fallback: allowLocalExact ? "local_exact" : "unavailable",
  };
}

/**
 * Decide whether a single physical model attempt may proceed under the V23.2 three-bucket firewall.
 */
export function decideMonthlyFirewall(input: FirewallInput): FirewallDecision {
  const classified = classifyTaskFirewallBucket(input.taskKey);
  if (classified.kind === "unmapped") {
    return stopDecision("unmapped_task", false);
  }
  if (!input.fundingAuthorized) {
    return stopDecision("unapproved_funding", false);
  }
  if (classified.kind === "byok_only_probe") {
    if (input.funding !== "byok") {
      return stopDecision("unapproved_funding", false);
    }
    if (!isNonNegativeSafeInt(input.upperFen) || !isValidShanghaiPeriod(input.period)) {
      return stopDecision("unpriced_or_bad_ledger", false);
    }
    return {
      kind: "allow",
      bucket: "probe",
      funding: "byok",
      reserveProductFen: 0,
      recordByokEstimatedFen: input.upperFen,
      countBlindSolveToday: false,
    };
  }

  const { bucket, enforceBlindSolveDayCap } = classified;
  const u = input.usage;
  const bucketKeys = Object.keys(MONTH_CAP_CNY_FEN) as FirewallBucket[];
  const sumBuckets = bucketKeys.reduce((acc, k) => acc + u.productCommittedFen[k], 0);
  if (
    !isValidShanghaiPeriod(input.period)
    || !isNonNegativeSafeInt(input.upperFen)
    || !isNonNegativeSafeInt(u.blindSolveAuthorizedCountToday)
    || !isNonNegativeSafeInt(u.productCommittedAllFen)
    || !bucketKeys.every((k) => isNonNegativeSafeInt(u.productCommittedFen[k]))
    || sumBuckets !== u.productCommittedAllFen
  ) {
    return stopDecision("unpriced_or_bad_ledger", false);
  }

  // Daily 4-attempt blind-solve cap applies across BOTH product and BYOK arms to prevent BYOK cap-evasion;
  // stopping here degrades deterministically to local TS symbolic/bytecode verification (`local_exact`).
  if (enforceBlindSolveDayCap && u.blindSolveAuthorizedCountToday >= BLIND_SOLVE_LOCAL_DAY_MAX) {
    return stopDecision("blind_day_cap", true);
  }

  if (input.funding === "product") {
    const bucketRemaining = MONTH_CAP_CNY_FEN[bucket] - u.productCommittedFen[bucket];
    if (input.upperFen > bucketRemaining) {
      return stopDecision("bucket_cap", enforceBlindSolveDayCap);
    }
    const monthlyRemaining = MONTHLY_TOTAL_CAP_CNY_FEN - u.productCommittedAllFen;
    if (input.upperFen > monthlyRemaining) {
      return stopDecision("monthly_cap", enforceBlindSolveDayCap);
    }
    return {
      kind: "allow",
      bucket,
      funding: "product",
      reserveProductFen: input.upperFen,
      recordByokEstimatedFen: 0,
      countBlindSolveToday: enforceBlindSolveDayCap,
    };
  }

  return {
    kind: "allow",
    bucket,
    funding: "byok",
    reserveProductFen: 0,
    recordByokEstimatedFen: input.upperFen,
    countBlindSolveToday: enforceBlindSolveDayCap,
  };
}
