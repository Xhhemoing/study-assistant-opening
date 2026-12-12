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

export type MonthlyFirewallAuthorizeInput<T = undefined> = Readonly<{
  taskKey: string;
  funding: FirewallFunding;
  fundingAuthorized: boolean;
  upperFen: number;
  /** Executes inside the SAME pg_advisory_xact_lock transaction (pass `txSql` to opening-budget.ts). */
  reserveInTx?: (ctx: Readonly<{
    tx: TransactionSql;
    txSql: Sql;
    period: ShanghaiPeriod;
    decision: Extract<FirewallDecision, { kind: "allow" }>;
    parentBudget: ParentInteractionBudget | undefined;
    pinnedParentSpec: PinnedParentBudgetSpec | undefined;
  }>) => Promise<T>;
}>;

export type MonthlyFirewallAuthorizeResult<T = undefined> = Readonly<{
  period: ShanghaiPeriod;
  usage: MonthlyFirewallUsageSnapshot;
  decision: FirewallDecision;
  parentBudget?: ParentInteractionBudget;
  pinnedParentSpec?: PinnedParentBudgetSpec;
  reservation?: T;
}>;

export type OpeningMonthlyFirewallRepository = {
  authorize<T = undefined>(
    scope: OpeningScope,
    input: MonthlyFirewallAuthorizeInput<T>,
  ): Promise<MonthlyFirewallAuthorizeResult<T>>;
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

/** Adapts `TransactionSql` to `Sql` via `SAVEPOINT` so `opening-budget.ts` `reserve()` shares the active xact lock. */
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

async function lockPayerMonth(tx: TransactionSql, payerUserId: string, month: string): Promise<void> {
  await tx`SELECT pg_advisory_xact_lock(hashtext('v23_mfw'), hashtext(${`${payerUserId}:${month}`}))`;
}

export async function authorizeMonthlyFirewallInTx<T = undefined>(
  tx: TransactionSql,
  scope: OpeningScope,
  input: MonthlyFirewallAuthorizeInput<T>,
): Promise<MonthlyFirewallAuthorizeResult<T>> {
  const payerUserId = scope.ownerUserId.trim();
  const initialPeriod = resolveShanghaiFirewallPeriod(await readFirewallClock(tx));
  await lockPayerMonth(tx, payerUserId, initialPeriod.month);

  const win = resolveShanghaiUtcWindows(await readFirewallClock(tx));
  if (win.period.month !== initialPeriod.month) {
    await lockPayerMonth(tx, payerUserId, win.period.month);
  }

  const owners = await tx`
    SELECT id FROM workspaces WHERE id = ${scope.workspaceId} AND owner_user_id = ${payerUserId}
  `;
  if (!owners.length) throw new OpeningBudgetError("NOT_FOUND", "workspace not found");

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

  const usage: MonthlyFirewallUsageSnapshot = {
    productCommittedFen: buckets,
    productCommittedAllFen,
    blindSolveAuthorizedCountToday,
  };
  const decision = decideMonthlyFirewall({
    taskKey: input.taskKey,
    funding: input.funding,
    fundingAuthorized: input.fundingAuthorized,
    upperFen: input.upperFen,
    period: win.period,
    usage,
  });
  if (decision.kind === "stop") return { period: win.period, usage, decision };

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

  const reservation = input.reserveInTx
    ? await input.reserveInTx({
        tx,
        txSql: asTransactionalSql(tx),
        period: win.period,
        decision,
        parentBudget,
        pinnedParentSpec,
      })
    : undefined;
  return { period: win.period, usage, decision, parentBudget, pinnedParentSpec, reservation };
}

export function createOpeningMonthlyFirewallRepository(sql: Sql): OpeningMonthlyFirewallRepository {
  return {
    authorize: (scope, input) => sql.begin((tx) => authorizeMonthlyFirewallInTx(tx, scope, input)),
  };
}
