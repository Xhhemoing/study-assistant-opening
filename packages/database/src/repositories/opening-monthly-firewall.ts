import {
  DEFAULT_BUDGET_TIME_ZONE,
  classifyTaskFirewallBucket,
  decideMonthlyFirewall,
  encodeMonthlyBucketParentSpec,
  resolveBudgetLocalDay,
  resolveShanghaiFirewallPeriod,
  type FirewallBucket,
  type FirewallDecision,
  type FirewallFunding,
  type MonthlyFirewallUsageSnapshot,
  type ParentInteractionBudget,
  type ShanghaiPeriod,
} from "@aistudy/domain/opening/ai-policy";
import type { Sql, TransactionSql } from "postgres";
import { OpeningBudgetError } from "./opening-budget";
import type { OpeningScope } from "./opening-sources";

export type PinnedParentBudgetSpec = Readonly<{
  id: string;
  budgetCents: number;
  maxProviderCalls: number;
}>;

export type MonthlyFirewallAuthorizeContext = Readonly<{
  tx: TransactionSql;
  txSql: Sql;
  instant: Date;
  period: ShanghaiPeriod;
  replayed: boolean;
  parentBudget: ParentInteractionBudget | undefined;
  pinnedParentSpec: PinnedParentBudgetSpec | undefined;
}>;

export type MonthlyFirewallAuthorizeInput<T> = Readonly<{
  requestId: string;
  taskKey: string;
  funding: FirewallFunding;
  fundingAuthorized: boolean;
  upperFen: number;
  /** Mandatory reservation writer executed inside the SAME advisory + workspace lock transaction. */
  reserveInTx: (ctx: MonthlyFirewallAuthorizeContext) => Promise<T>;
}>;

export type MonthlyFirewallAuthorizeResult<T> =
  | Readonly<{
      kind: "replayed";
      period: ShanghaiPeriod;
      parentBudget?: ParentInteractionBudget;
      reservation: T;
    }>
  | Readonly<{
      kind: "admitted";
      period: ShanghaiPeriod;
      usage: MonthlyFirewallUsageSnapshot;
      decision: Extract<FirewallDecision, { kind: "allow" }>;
      parentBudget?: ParentInteractionBudget;
      pinnedParentSpec?: PinnedParentBudgetSpec;
      reservation: T;
    }>
  | Readonly<{
      kind: "stopped";
      period: ShanghaiPeriod;
      usage: MonthlyFirewallUsageSnapshot;
      decision: Extract<FirewallDecision, { kind: "stop" }>;
    }>;

export type OpeningMonthlyFirewallRepository = {
  inspectUsage(scope: OpeningScope): Promise<{ period: ShanghaiPeriod; usage: MonthlyFirewallUsageSnapshot }>;
  authorize<T>(scope: OpeningScope, input: MonthlyFirewallAuthorizeInput<T>): Promise<MonthlyFirewallAuthorizeResult<T>>;
};

const PARENT_BUCKET_RE = /^(?:retrieval:)*m:\d{4}-\d{2}:u:[^:\s]+:b:(ingest|blind|companion)$/;
const SOLVE_PURPOSES = ["teaching.solve", "teaching-solve"] as const;
const LEGACY_PURPOSE_BUCKET: Readonly<Record<string, FirewallBucket>> = {
  tutor: "companion",
  companion: "companion",
  "recognize-source-page": "ingest",
  "compile-teaching-unit": "ingest",
  "build-course-knowledge": "ingest",
  "course-exam": "ingest",
  transcribe: "ingest",
  "teaching-solve": "blind",
  "grade-text": "blind",
  "grade-photo": "blind",
  "recognize-photo-question": "blind",
};

export function asTransactionalSql(tx: TransactionSql): Sql {
  const fn = ((strings: TemplateStringsArray, ...values: unknown[]) =>
    (tx as unknown as (...args: unknown[]) => unknown)(strings, ...values)) as unknown as Sql;
  return Object.assign(fn, tx, {
    begin: (optsOrCb: unknown, maybeCb?: unknown) => {
      const cb = (typeof optsOrCb === "function" ? optsOrCb : maybeCb) as (sp: TransactionSql) => Promise<unknown>;
      return tx.savepoint(cb);
    },
  });
}

async function readFirewallClock(tx: TransactionSql): Promise<Date> {
  const [row] = await tx<{ instant: Date }[]>`SELECT date_trunc('milliseconds', clock_timestamp()) AS instant`;
  return row!.instant instanceof Date ? row!.instant : new Date(String(row!.instant));
}

function resolveShanghaiUtcWindows(instant: Date) {
  const period = resolveShanghaiFirewallPeriod(instant);
  const day = resolveBudgetLocalDay(instant, DEFAULT_BUDGET_TIME_ZONE);
  const [yStr, mStr] = period.month.split("-");
  const year = Number(yStr);
  const month = Number(mStr);
  const nextYear = month === 12 ? year + 1 : year;
  const nextMonth = month === 12 ? 1 : month + 1;
  const nextMonthPrefix = `${String(nextYear).padStart(4, "0")}-${String(nextMonth).padStart(2, "0")}`;
  return {
    instant,
    period,
    monthStartUtc: new Date(`${period.month}-01T00:00:00.000+08:00`),
    nextMonthStartUtc: new Date(`${nextMonthPrefix}-01T00:00:00.000+08:00`),
    dayStartUtc: day.dayStart,
    nextDayStartUtc: day.nextDayStart,
  };
}

export function resolveLedgerRowBucket(parentInteractionId: string | null, purpose: string): FirewallBucket | null {
  if (parentInteractionId) {
    const matched = PARENT_BUCKET_RE.exec(parentInteractionId);
    if (matched) return matched[1] as FirewallBucket;
  }
  for (const candidate of [purpose, purpose.replace(/-/g, ".")]) {
    const classified = classifyTaskFirewallBucket(candidate);
    if (classified.kind === "bucketed") return classified.bucket;
  }
  return LEGACY_PURPOSE_BUCKET[purpose] ?? null;
}

async function lockPayerAndWorkspaceInOrder(tx: TransactionSql, scope: OpeningScope) {
  const payerUserId = scope.ownerUserId.trim();
  const heldMonths = new Set<string>();
  let instant = await readFirewallClock(tx);
  let period = resolveShanghaiFirewallPeriod(instant);
  // 1) Acquire payer/month advisory lock (looping monotonically if clock crossed midnight while waiting)
  for (let hop = 0; hop < 3 && !heldMonths.has(period.month); hop += 1) {
    await tx`SELECT pg_advisory_xact_lock(hashtext('v23_mfw'), hashtext(${`${payerUserId}:${period.month}`}))`;
    heldMonths.add(period.month);
    instant = await readFirewallClock(tx);
    period = resolveShanghaiFirewallPeriod(instant);
  }
  // 2) Lock workspace row FOR UPDATE BEFORE touching opening_parent_interaction_budgets (matches opening-budget.ts lock order -> zero AB-BA deadlock!)
  const owners = await tx`
    SELECT id FROM workspaces WHERE id = ${scope.workspaceId} AND owner_user_id = ${payerUserId} FOR UPDATE
  `;
  if (!owners.length) throw new OpeningBudgetError("NOT_FOUND", "workspace not found");
  // 3) Re-sample single authoritative DB clock after all locks are held
  instant = await readFirewallClock(tx);
  period = resolveShanghaiFirewallPeriod(instant);
  if (!heldMonths.has(period.month)) {
    await tx`SELECT pg_advisory_xact_lock(hashtext('v23_mfw'), hashtext(${`${payerUserId}:${period.month}`}))`;
    instant = await readFirewallClock(tx);
  }
  return { payerUserId, win: resolveShanghaiUtcWindows(instant) };
}

async function aggregateLockedMonthlyUsage(
  tx: TransactionSql,
  payerUserId: string,
  win: ReturnType<typeof resolveShanghaiUtcWindows>,
): Promise<MonthlyFirewallUsageSnapshot> {
  const rows = await tx<{
    parent_interaction_id: string | null;
    purpose: string;
    committed_fen: number;
    blind_solve_today: number;
  }[]>`
    SELECT
      r.parent_interaction_id,
      r.purpose,
      COALESCE(SUM(
        CASE
          WHEN r.state <> 'released' OR r.outcome_unknown_at IS NOT NULL
            THEN GREATEST(r.amount_cents, COALESCE(r.pending_reconcile_cents, 0))
          WHEN COALESCE(r.pending_reconcile_cents, 0) > 0
            THEN r.pending_reconcile_cents
          ELSE 0
        END
      ), 0)::int AS committed_fen,
      COUNT(*) FILTER (
        WHERE r.purpose = ANY(${[...SOLVE_PURPOSES]}::text[])
          AND r.created_at >= ${win.dayStartUtc}
          AND r.created_at < ${win.nextDayStartUtc}
          AND NOT (
            r.state = 'released'
            AND COALESCE(r.release_reason IN ('not_sent', 'cancelled'), false)
            AND r.outcome_unknown_at IS NULL
            AND COALESCE(r.pending_reconcile_cents, 0) = 0
          )
      )::int AS blind_solve_today
    FROM opening_budget_reservations r
    JOIN workspaces w ON w.id = r.workspace_id
    WHERE w.owner_user_id = ${payerUserId}
      AND r.created_at >= ${win.monthStartUtc}
      AND r.created_at < ${win.nextMonthStartUtc}
    GROUP BY r.parent_interaction_id, r.purpose
  `;
  const buckets: Record<FirewallBucket, number> = { ingest: 0, blind: 0, companion: 0 };
  let productCommittedAllFen = 0;
  let blindSolveAuthorizedCountToday = 0;
  for (const row of rows) {
    const fen = Number(row.committed_fen ?? 0);
    productCommittedAllFen += fen;
    blindSolveAuthorizedCountToday += Number(row.blind_solve_today ?? 0);
    const bucket = resolveLedgerRowBucket(row.parent_interaction_id, row.purpose);
    if (bucket) buckets[bucket] += fen;
  }
  return { productCommittedFen: buckets, productCommittedAllFen, blindSolveAuthorizedCountToday };
}

export async function authorizeMonthlyFirewallInTx<T>(
  tx: TransactionSql,
  scope: OpeningScope,
  input: MonthlyFirewallAuthorizeInput<T>,
): Promise<MonthlyFirewallAuthorizeResult<T>> {
  const reqId = input.requestId.trim();
  if (!reqId) throw new RangeError("requestId is required for monthly firewall admission");
  const { payerUserId, win } = await lockPayerAndWorkspaceInOrder(tx, scope);

  // Replay check FIRST so a retry of an already-admitted 4th daily solve is never falsely blocked by blind_day_cap!
  const [existing] = await tx<{ id: string; parent_interaction_id: string | null }[]>`
    SELECT id, parent_interaction_id FROM opening_budget_reservations
     WHERE workspace_id = ${scope.workspaceId} AND request_id = ${reqId}
  `;
  if (existing) {
    const parentBudget = existing.parent_interaction_id ? { id: existing.parent_interaction_id } : undefined;
    const reservation = await input.reserveInTx({
      tx,
      txSql: asTransactionalSql(tx),
      instant: win.instant,
      period: win.period,
      replayed: true,
      parentBudget,
      pinnedParentSpec: undefined,
    });
    return { kind: "replayed", period: win.period, parentBudget, reservation };
  }

  const usage = await aggregateLockedMonthlyUsage(tx, payerUserId, win);
  const decision = decideMonthlyFirewall({
    taskKey: input.taskKey,
    funding: input.funding,
    fundingAuthorized: input.fundingAuthorized,
    upperFen: input.upperFen,
    period: win.period,
    usage,
  });
  if (decision.kind === "stop") return { kind: "stopped", period: win.period, usage, decision };

  let parentBudget: ParentInteractionBudget | undefined;
  let pinnedParentSpec: PinnedParentBudgetSpec | undefined;
  if (decision.bucket !== "probe" && input.funding === "product") {
    const spec = encodeMonthlyBucketParentSpec({ payerUserId, period: win.period, bucket: decision.bucket });
    const [pinned] = await tx<{ id: string; budget_cents: number; max_provider_calls: number }[]>`
      INSERT INTO opening_parent_interaction_budgets (workspace_id, id, budget_cents, max_provider_calls)
      VALUES (${scope.workspaceId}, ${spec.id}, ${spec.budgetCents}, ${spec.maxProviderCalls})
      ON CONFLICT (workspace_id, id) DO UPDATE
        SET budget_cents = LEAST(opening_parent_interaction_budgets.budget_cents, EXCLUDED.budget_cents),
            max_provider_calls = LEAST(opening_parent_interaction_budgets.max_provider_calls, EXCLUDED.max_provider_calls)
      RETURNING id, budget_cents, max_provider_calls
    `;
    parentBudget = { id: pinned?.id ?? spec.id };
    pinnedParentSpec = {
      id: pinned?.id ?? spec.id,
      budgetCents: Number(pinned?.budget_cents ?? spec.budgetCents),
      maxProviderCalls: Number(pinned?.max_provider_calls ?? spec.maxProviderCalls),
    };
  }

  const reservation = await input.reserveInTx({
    tx,
    txSql: asTransactionalSql(tx),
    instant: win.instant,
    period: win.period,
    replayed: false,
    parentBudget,
    pinnedParentSpec,
  });
  return { kind: "admitted", period: win.period, usage, decision, parentBudget, pinnedParentSpec, reservation };
}

export function createOpeningMonthlyFirewallRepository(sql: Sql): OpeningMonthlyFirewallRepository {
  return {
    inspectUsage: (scope) =>
      sql.begin(async (tx) => {
        const { payerUserId, win } = await lockPayerAndWorkspaceInOrder(tx, scope);
        return { period: win.period, usage: await aggregateLockedMonthlyUsage(tx, payerUserId, win) };
      }),
    authorize: (scope, input) => sql.begin((tx) => authorizeMonthlyFirewallInTx(tx, scope, input)),
  };
}
