import { resolveWorkspaceTimeZone } from "@aistudy/domain";
import { randomUUID } from "node:crypto";
import { openingAiDailyUsageSchema, openingModelSnapshotSchema, type OpeningAiDailyUsage, type OpeningModelSnapshot } from "@aistudy/contracts";
import {
  OPENING_PERSONAL_DAILY_CAP_CEILING_CENTS,
  DEFAULT_PARENT_INTERACTION_MAX_PROVIDER_CALLS,
  assertParentInteractionBudget,
  BudgetReplayError,
  replayDisposition,
  type ParentInteractionBudget,
  resolveBudgetLocalDay,
  resolveBudgetTimeZone,
  resolveEffectiveDailyCap,
} from "@aistudy/domain/opening/ai-policy";
import type { Sql, TransactionSql } from "postgres";
import type { OpeningScope } from "./opening-sources";

export type OpeningBudgetErrorCode = "CONFLICT" | "NOT_FOUND" | "BUDGET_EXCEEDED" | "BUDGET_INVALID_RESERVE" | "REQUEST_CAP_EXCEEDED" | "PARENT_BUDGET_EXCEEDED" | "PARENT_BUDGET_CALL_LIMIT" | "PARENT_BUDGET_OUTCOME_UNKNOWN" | "PARENT_BUDGET_BLOCKED";

export class OpeningBudgetError extends Error {
  readonly code: OpeningBudgetErrorCode;

  constructor(code: OpeningBudgetErrorCode, message: string) {
    super(message);
    this.name = "OpeningBudgetError";
    this.code = code;
  }
}

export type BudgetReservationRecord = {
  id: string;
  workspaceId: string;
  parentInteractionId: string | null;
  settlementCostBasis: "usage_pricing" | "media_usage_upper_bound" | "vendor_receipt" | null;
  purpose: string;
  amountCents: number;
  requestId: string;
  state: string;
  modelSnapshot: OpeningModelSnapshot | null;
  /** Set once a single caller atomically won the right to call the provider. */
  executionClaimedAt: Date | null;
  /** Post-send outcome/cost unknown (row still holds its cap as 'reserved'). */
  outcomeUnknownAt: Date | null;
  /** Explicit not-sent failure / cancel reason for 'released' rows. */
  releaseReason: string | null;
  /** Caller-persisted result reference for a completed call (replayed, never re-run). */
  resultRef: string | null;
  /** TTL reconcile time; with pendingReconcileCents>0 the charge is provisional. */
  reconciledAt: Date | null;
  pendingReconcileCents: number;
  /** Original reserve amount (null on pre-0059 rows). */
  reservedAmountCents: number | null;
  /** True when reserve() returned an existing row for the same request key. */
  replayed: boolean;
};

export type ReleaseReason = "not_sent" | "cancelled";

export type BudgetReconcileEventKind = "ttl_reconciled" | "late_receipt" | "cap_overrun";

export type BudgetReconcileEvent = {
  id: string;
  reservationId: string;
  workspaceId: string;
  kind: BudgetReconcileEventKind;
  amountBeforeCents: number;
  amountAfterCents: number;
  reportedActualCents: number | null;
  stateBefore: string;
  capCents: number | null;
  usageAfterCents: number | null;
  createdAt: Date;
};

function mapEvent(row: Record<string, unknown>): BudgetReconcileEvent {
  const num = (v: unknown) => (v == null ? null : Number(v));
  return {
    id: row.id as string,
    reservationId: row.reservation_id as string,
    workspaceId: row.workspace_id as string,
    kind: row.kind as BudgetReconcileEventKind,
    amountBeforeCents: Number(row.amount_before_cents),
    amountAfterCents: Number(row.amount_after_cents),
    reportedActualCents: num(row.reported_actual_cents),
    stateBefore: row.state_before as string,
    capCents: num(row.cap_cents),
    usageAfterCents: num(row.usage_after_cents),
    createdAt: toDate(row.created_at) as Date,
  };
}

export type ReserveInput = {
  parentBudget?: ParentInteractionBudget;
  modelSnapshot?: OpeningModelSnapshot;
  purpose: string;
  amountCents: number;
  requestId: string;
  requestFamily?: string | null;
  alternateRequestFamily?: string;
  /**
   * Free-tier models: at most this many non-released reservations for the snapshot's
   * model on the local budget day. Required for (and only meaningful with) amountCents 0.
   */
  requestCapPerDay?: number;
};

export type OpeningBudgetRepository = {
  /**
   * Atomically reserve spend against the workspace cap; idempotent by
   * requestId (replays the original reservation). A live or billed sibling
   * attempt rejects with its replay disposition. Overspend writes nothing.
   */
  reserve(scope: OpeningScope, input: ReserveInput): Promise<BudgetReservationRecord>;
  /** True only when every persisted child of the owned parent was certainly not sent. */
  isParentNotSent(scope: OpeningScope, parentId: string): Promise<boolean>;
  /** Scope-bound: only rows of scope.workspaceId owned by scope.ownerUserId. */
  release(scope: OpeningScope, requestId: string, reason?: ReleaseReason): Promise<BudgetReservationRecord>;
  complete(scope: OpeningScope, requestId: string, options?: { resultRef?: string }): Promise<BudgetReservationRecord>;
  /**
   * Atomically claim the single right to call the provider for a reserved,
   * not-yet-claimed, not-unknown reservation. Exactly one concurrent caller
   * gets true.
   */
  claimExecution(scope: OpeningScope, reservationId: string): Promise<boolean>;
  /**
   * Ledger flow: reconcile a completed call to its actual cost (scope-bound).
   * A late receipt for a TTL-reconciled (or released) row is applied through an
   * audited reconcile event instead of being dropped; duplicates are NOT_FOUND.
   */
  settle(
    scope: OpeningScope,
    reservationId: string,
    actualCents: number,
    options?: { resultRef?: string; costBasis?: "usage_pricing" | "media_usage_upper_bound" | "vendor_receipt" },
  ): Promise<BudgetReservationRecord>;
  /**
   * Unknown remote outcome: the reservation RETAINS its cap space (stays
   * 'reserved', outcome_unknown_at set) until lazy reconciliation completes it
   * at full amount with an observable pending-reconcile record.
   */
  markUnknown(scope: OpeningScope, reservationId: string): Promise<BudgetReservationRecord>;
  /** Audit trail (scope-bound), oldest first; optionally filtered by kind. */
  listReconcileEvents(scope: OpeningScope, filter?: { kind?: BudgetReconcileEventKind }): Promise<BudgetReconcileEvent[]>;
  /** Rows still charged provisionally (TTL-reconciled, receipt not yet seen). */
  listPendingReconcile(scope: OpeningScope): Promise<BudgetReservationRecord[]>;
};

export type OpeningBudgetRepositoryOptions = {
  /** Deployment env daily cap (OPENING_MODEL_DAILY_CAP_CENTS). */
  envCapCents: number;
  /** Explicit server policy; zero and null caps keep their original limited-mode meaning. */
  dailyQuotaMode?: "limited" | "unlimited";
  /** A finite ceiling still binds each parent interaction when the daily quota is unlimited. */
  parentCapCents?: number;
  /** True when the default/catalog model has positive pricing configured. */
  pricingConfigured?: boolean;
  ceilingCents?: number;
  /**
   * Fallback IANA timezone when workspace planning_settings.timeZone is absent
   * (default Asia/Shanghai / DL7). Prefer per-workspace planning TZ at reserve.
   */
  timeZone?: string;
  /** Age after which reserved rows are pessimistically completed (default 30 min). */
  unknownAgeMs?: number;
  /**
   * Alert hook for reconcile anomalies (e.g. a late receipt pushing usage over
   * the cap). Called after the audit event is committed; never replaces it.
   */
  onReconcileAlert?: (event: BudgetReconcileEvent) => void | Promise<void>;
};

function isRequestIdUniqueViolation(error: unknown): boolean {
  if (error == null || typeof error !== "object") return false;
  const e = error as { code?: unknown; constraint_name?: unknown; table_name?: unknown };
  return e.code === "23505"
    && (e.constraint_name === "opening_budget_reservations_request_id_key"
      || (e.constraint_name == null && e.table_name === "opening_budget_reservations"));
}

/**
 * Conservative TTL for lazy unknown/abandoned reservation reconcile (DL7).
 * Aged reserved rows older than this become completed at the reserved amount
 * (pessimistic) inside the next reserve transaction. Default: 30 minutes.
 */
export const OPENING_BUDGET_UNKNOWN_RECONCILE_TTL_MS = 30 * 60 * 1000;

function toDate(value: unknown): Date | null {
  if (value == null) return null;
  return value instanceof Date ? value : new Date(String(value));
}

function mapReservation(row: Record<string, unknown>, replayed = false): BudgetReservationRecord {
  return {
    id: row.id as string,
    workspaceId: row.workspace_id as string,
    parentInteractionId: (row.parent_interaction_id as string | null) ?? null,
    settlementCostBasis: (row.settlement_cost_basis as BudgetReservationRecord["settlementCostBasis"]) ?? null,
    purpose: row.purpose as string,
    amountCents: Number(row.amount_cents),
    requestId: row.request_id as string,
    state: row.state as string,
    modelSnapshot: row.model_snapshot == null ? null : openingModelSnapshotSchema.parse(row.model_snapshot),
    executionClaimedAt: toDate(row.execution_claimed_at),
    outcomeUnknownAt: toDate(row.outcome_unknown_at),
    releaseReason: (row.release_reason as string | null | undefined) ?? null,
    resultRef: (row.result_ref as string | null | undefined) ?? null,
    reconciledAt: toDate(row.reconciled_at),
    pendingReconcileCents: Number(row.pending_reconcile_cents ?? 0),
    reservedAmountCents: row.reserved_amount_cents == null ? null : Number(row.reserved_amount_cents),
    replayed,
  };
}


function readPlanningTimeZone(planningSettings: unknown): string | null {
  if (planningSettings == null || typeof planningSettings !== "object" || Array.isArray(planningSettings)) {
    return null;
  }
  const tz = (planningSettings as Record<string, unknown>).timeZone;
  // PR-B: a stored-but-invalid zone fails loudly (RangeError "invalid timeZone: X"),
  // consistent with remind / reminders / review queue; never a silent default.
  return typeof tz === "string" && tz.trim().length > 0 ? resolveWorkspaceTimeZone(tz) : null;
}

function readWorkspaceBudget(aiSettings: unknown): {
  workspaceCapCents: number | null;
  confirmed: boolean;
} {
  if (aiSettings == null || typeof aiSettings !== "object" || Array.isArray(aiSettings)) {
    return { workspaceCapCents: null, confirmed: false };
  }
  const raw = aiSettings as Record<string, unknown>;
  const cap = raw.dailyCapCents;
  const workspaceCapCents =
    typeof cap === "number" && Number.isSafeInteger(cap) && cap >= 0 ? cap : null;
  const confirmedAt = raw.budgetConfirmedAt;
  const confirmed = typeof confirmedAt === "string" && confirmedAt.length > 0;
  return { workspaceCapCents, confirmed };
}

type BudgetSql = Sql | TransactionSql;
export type OpeningBudgetCheckInput = Pick<ReserveInput, "amountCents" | "modelSnapshot" | "requestCapPerDay">;
export type OpeningBudgetAvailability = {
  allowed: boolean;
  reason: "budget" | "request_cap" | "parent_budget" | null;
  requiredCents: number;
  availableCents: number | null;
  dailyQuotaMode: "limited" | "unlimited";
  localDay: string;
};

function validateBudgetOptions(options: OpeningBudgetRepositoryOptions) {
  if (!Number.isSafeInteger(options.envCapCents) || options.envCapCents < 0) {
    throw new Error("invalid daily budget cap");
  }
  if (options.dailyQuotaMode !== undefined && options.dailyQuotaMode !== "limited" && options.dailyQuotaMode !== "unlimited") throw new Error("invalid daily quota mode");
  if (options.dailyQuotaMode === "unlimited" && (!Number.isSafeInteger(options.parentCapCents) || options.parentCapCents! <= 0 || options.parentCapCents! > 2_147_483_647)) {
    throw new Error("unlimited daily quota requires a finite parent budget");
  }
  const unknownAgeMs = options.unknownAgeMs ?? OPENING_BUDGET_UNKNOWN_RECONCILE_TTL_MS;
  if (!Number.isSafeInteger(unknownAgeMs) || unknownAgeMs <= 0) {
    throw new Error("invalid unknown reservation age");
  }
  return { unknownAgeMs };
}

function validateBudgetInput(input: OpeningBudgetCheckInput) {
  const requestCap = input.requestCapPerDay;
  const zeroCost = input.amountCents === 0;
  if (!Number.isSafeInteger(input.amountCents) || input.amountCents < 0) {
    throw new OpeningBudgetError("BUDGET_INVALID_RESERVE", "amount must be a positive integer");
  }
  if (requestCap !== undefined && (!Number.isSafeInteger(requestCap) || requestCap <= 0)) {
    throw new OpeningBudgetError("BUDGET_INVALID_RESERVE", "request cap must be a positive integer");
  }
  const modelSnapshot = input.modelSnapshot ? openingModelSnapshotSchema.parse(input.modelSnapshot) : null;
  if (zeroCost && (requestCap === undefined || modelSnapshot === null)) {
    throw new OpeningBudgetError("BUDGET_INVALID_RESERVE", "zero-cost reservation requires a model and a request cap");
  }
  return { requestCap, zeroCost, modelSnapshot };
}

async function readBudgetClock(sql: BudgetSql): Promise<Date> {
  // Match the precision of Date so the day calculation and SQL writes use the same instant.
  const [sample] = await sql<{ instant: Date }[]>`SELECT date_trunc('milliseconds', clock_timestamp()) AS instant`;
  return sample!.instant;
}

async function capAndDay(tx: BudgetSql, workspaceId: string, options: OpeningBudgetRepositoryOptions, instant: Date) {
  const prefs = await tx`
    SELECT ai_settings, planning_settings FROM workspace_preferences WHERE workspace_id = ${workspaceId}
  `;
  const { workspaceCapCents, confirmed } = readWorkspaceBudget(prefs[0]?.ai_settings ?? null);
  const effective = resolveEffectiveDailyCap({
    envCapCents: options.envCapCents,
    workspaceCapCents,
    confirmed,
    pricingConfigured: options.pricingConfigured ?? true,
    ceilingCents: options.ceilingCents ?? OPENING_PERSONAL_DAILY_CAP_CEILING_CENTS,
  });
  const planningTz = readPlanningTimeZone(prefs[0]?.planning_settings ?? null);
  const budgetDay = resolveBudgetLocalDay(instant, resolveBudgetTimeZone(planningTz ?? options.timeZone));
  const unlimited = options.dailyQuotaMode === "unlimited";
  return { capCents: effective.capCents, budgetDay, unlimited, parentCapCents: unlimited ? options.parentCapCents! : effective.capCents };
}

const RETRIEVAL_BUDGET_PREFIX = "retrieval:";
const retrievalFamilyPrefixPattern = /^(?:retrieval:)+(?=.*\S)/;

/** Normalize `"retrieval:<turnId>"` and `"<turnId>"` to one turn-family budget root. */
export function parentBudgetFamilyRoot(parentId: string): string {
  let root = parentId;
  while (root.startsWith(RETRIEVAL_BUDGET_PREFIX)) {
    const rest = root.slice(RETRIEVAL_BUDGET_PREFIX.length);
    if (!rest.trim()) break;
    root = rest;
  }
  return root;
}

export function parentBudgetFamilyIds(parentId: string): string[] {
  const root = parentBudgetFamilyRoot(parentId);
  return [...new Set([root, `${RETRIEVAL_BUDGET_PREFIX}${root}`, parentId])];
}

export function parentBudgetFamilyPredicate(
  db: BudgetSql,
  column: "id" | "parent_interaction_id",
  parentId: string,
) {
  const rootId = parentBudgetFamilyRoot(parentId);
  const familyIds = parentBudgetFamilyIds(parentId);
  if (column === "id") {
    return db`(
      id = ANY(${familyIds}::text[])
      OR (
        starts_with(id, 'retrieval:retrieval:')
        AND regexp_replace(id, ${retrievalFamilyPrefixPattern.source}, '') = ${rootId}
      )
    )`;
  }
  return db`(
    parent_interaction_id = ANY(${familyIds}::text[])
    OR (
      starts_with(parent_interaction_id, 'retrieval:retrieval:')
      AND regexp_replace(parent_interaction_id, ${retrievalFamilyPrefixPattern.source}, '') = ${rootId}
    )
  )`;
}

// Older callers omitted the root. Keep their legacy key interpretation.
const attemptSuffix = /(?::fallback|:retry:[^:]+)+$/;

function ephemeralRollbackSiblings(workspaceId: string, row: {
  request_id: string; parent_interaction_id: string | null; purpose: string;
}): string[] {
  const prefix = `study-ephemeral:${workspaceId}:`;
  if (row.purpose !== "tutor" || !row.parent_interaction_id?.startsWith(prefix)) return [];
  const clientKey = row.parent_interaction_id.slice(prefix.length);
  const legacy = `eph:${clientKey}`;
  const encoded = `eph-v2:${workspaceId}:${Buffer.from(clientKey, "utf16le").toString("base64url")}`;
  const keys = [legacy, `${legacy}:fallback`, encoded, `${encoded}:fallback`];
  return keys.includes(row.request_id) ? keys.filter(key => key !== row.request_id).sort() : [];
}

async function insertRollbackFences(tx: TransactionSql, keys: string[], row: {
  workspaceId: string; purpose: string; parentId: string | null; reservedAmount?: 0; instant?: Date;
}) {
  if (!keys.length) return;
  await tx`
    INSERT INTO opening_budget_reservations (id, workspace_id, purpose, amount_cents, reserved_amount_cents,
      request_id, parent_interaction_id, state, release_reason, created_at, updated_at)
    SELECT keys.id, ${row.workspaceId}, ${row.purpose}, 0, ${row.reservedAmount ?? null},
      keys.request_id, ${row.parentId}, 'released', 'not_sent',
      COALESCE(${row.instant ?? null}::timestamptz, now()), COALESCE(${row.instant ?? null}::timestamptz, now())
    FROM unnest(${keys.map(() => randomUUID())}::uuid[], ${keys}::text[]) WITH ORDINALITY AS keys(id, request_id, position)
    ORDER BY keys.position
    ON CONFLICT (request_id) DO NOTHING
  `;
}

function isRollbackFence(row: BudgetReservationRecord) {
  return row.state === "released" && row.releaseReason === "not_sent" && row.amountCents === 0
    && row.reservedAmountCents === null && row.modelSnapshot === null
    && row.executionClaimedAt === null && row.outcomeUnknownAt === null;
}

// fallbackStartsFamily records the real fallback attempt on its suffix key and
// leaves terminal sibling markers with reserved_amount_cents = 0. They retain
// the released/not_sent replay disposition without being reusable fences.
function isTerminalRollbackFence(row: BudgetReservationRecord) {
  return row.state === "released" && row.releaseReason === "not_sent" && row.amountCents === 0
    && row.reservedAmountCents === 0 && row.modelSnapshot === null
    && row.executionClaimedAt === null && row.outcomeUnknownAt === null;
}

function attemptsOf(tx: TransactionSql, family: string) {
  return tx`(request_id = ${family} OR (
    starts_with(request_id, ${family + ":"})
    AND substring(request_id FROM char_length(${family}::text) + 1) ~ ${"^" + attemptSuffix.source}
  ))`;
}

async function assertRequestFamilyAvailable(tx: TransactionSql, workspaceId: string, input: ReserveInput,
  excludedRequestId: string, parentId: string | undefined) {
  const rollbackSiblings = ephemeralRollbackSiblings(workspaceId, {
    request_id: excludedRequestId, parent_interaction_id: parentId ?? null, purpose: input.purpose,
  });
  if (input.requestFamily === null && !rollbackSiblings.length) return;
  const family = input.requestFamily;
  const root = family ?? input.requestId.replace(attemptSuffix, "");
  const familyMatch = family === null
    ? tx`false`
    : family === undefined
    ? tx`(request_id = ${root} OR starts_with(request_id, ${root + ":"}))
      AND regexp_replace(request_id, ${attemptSuffix.source}, '') = ${root}`
    : attemptsOf(tx, family);
  // An opaque client key can also look like another parent's attempt suffix.
  const familyScopedMatch = family !== null && parentId && input.alternateRequestFamily
    ? tx`parent_interaction_id = ${parentId} AND ((${familyMatch}) OR ${attemptsOf(tx, input.alternateRequestFamily)})`
    : familyMatch;
  const siblingMatch = rollbackSiblings.length
    ? tx`(${familyScopedMatch}) OR (request_id = ANY(${rollbackSiblings}::text[])
        AND (parent_interaction_id = ${parentId ?? null} OR parent_interaction_id IS NULL))`
    : familyScopedMatch;
  const [sibling] = await tx`
    SELECT id, state, purpose, result_ref, outcome_unknown_at, reconciled_at, pending_reconcile_cents
    FROM opening_budget_reservations
    WHERE workspace_id = ${workspaceId} AND request_id <> ${excludedRequestId}
      AND (${siblingMatch})
      AND NOT (state = 'released' AND COALESCE(release_reason IN ('not_sent', 'cancelled'), false)
        AND outcome_unknown_at IS NULL AND COALESCE(pending_reconcile_cents, 0) = 0)
    ORDER BY (state = 'reserved') DESC, id
    LIMIT 1
  `;
  if (!sibling) return;
  if (sibling.purpose !== input.purpose || sibling.state === "released") {
    throw new OpeningBudgetError("CONFLICT", "request family already consumed");
  }
  const reservationId = String(sibling.id);
  const disposition = replayDisposition({
    id: reservationId,
    state: String(sibling.state),
    resultRef: sibling.result_ref as string | null,
    outcomeUnknownAt: toDate(sibling.outcome_unknown_at),
    reconciledAt: toDate(sibling.reconciled_at),
    pendingReconcileCents: Number(sibling.pending_reconcile_cents ?? 0),
  });
  // Even an unclaimed sibling belongs to its own model and request key.
  throw new BudgetReplayError(disposition ?? { kind: "in_flight", reservationId });
}

// Completed charges belong to their immutable reservation day. Active holds
// count across midnight until release, settlement or TTL reconciliation.
function chargedBudgetRows(tx: BudgetSql, workspaceId: string, day: ReturnType<typeof resolveBudgetLocalDay>) {
  return tx`workspace_id=${workspaceId} AND (
    state='reserved' OR
    (state='completed' AND created_at >= ${day.dayStart} AND created_at < ${day.nextDayStart})
  )`;
}

async function requestCapReached(tx: BudgetSql, workspaceId: string,
  day: ReturnType<typeof resolveBudgetLocalDay>, modelSnapshot: OpeningModelSnapshot | null, requestCap: number | undefined) {
  if (requestCap === undefined || modelSnapshot === null) return false;
  const [used] = await tx`
    SELECT count(*)::int AS n FROM opening_budget_reservations
    WHERE workspace_id=${workspaceId} AND state <> 'released'
      AND model_snapshot->>'id' = ${modelSnapshot.id}
      AND created_at >= ${day.dayStart} AND created_at < ${day.nextDayStart}
  `;
  return Number(used?.n ?? 0) >= requestCap;
}

/**
 * Advisory, read-only admission check on the supplied connection/transaction.
 * Does not reserve, lock, reconcile TTL rows or guarantee later execution. Old
 * reserved rows may conservatively reject where reserve's TTL reconcile would
 * move them to completed on an earlier day. Atomic reserve remains mandatory.
 */
export async function checkOpeningBudgetAvailable(
  sqlOrTx: BudgetSql,
  scope: OpeningScope,
  input: OpeningBudgetCheckInput,
  options: OpeningBudgetRepositoryOptions = { envCapCents: 0 },
): Promise<OpeningBudgetAvailability> {
  validateBudgetOptions(options);
  const { requestCap, zeroCost, modelSnapshot } = validateBudgetInput(input);
  const owners = await sqlOrTx`SELECT id FROM workspaces WHERE id=${scope.workspaceId} AND owner_user_id=${scope.ownerUserId}`;
  if (!owners.length) throw new OpeningBudgetError("NOT_FOUND", "workspace not found");
  const { capCents, budgetDay, unlimited } = await capAndDay(sqlOrTx, scope.workspaceId, options, await readBudgetClock(sqlOrTx));
  const [usage] = await sqlOrTx`SELECT COALESCE(sum(amount_cents), 0) AS cents
    FROM opening_budget_reservations WHERE ${chargedBudgetRows(sqlOrTx, scope.workspaceId, budgetDay)}`;
  const availableCents = unlimited ? null : Math.max(0, capCents - Number(usage?.cents ?? 0));
  const reason = await requestCapReached(sqlOrTx, scope.workspaceId, budgetDay, modelSnapshot, requestCap)
    ? "request_cap" : unlimited && input.amountCents > options.parentCapCents! ? "parent_budget"
      : !zeroCost && availableCents !== null && input.amountCents > availableCents ? "budget" : null;
  return { allowed: reason === null, reason, requiredCents: input.amountCents, availableCents, dailyQuotaMode: unlimited ? "unlimited" : "limited", localDay: budgetDay.localDate };
}

/** Read-only display snapshot; never reserves, settles or reconciles a pending charge. */
export async function readOpeningDailyBudgetUsage(sql: Sql, scope: OpeningScope, now?: Date): Promise<OpeningAiDailyUsage> {
  return sql.begin("isolation level repeatable read read only", async tx => {
    const [owner] = await tx`SELECT p.planning_settings FROM workspaces w
      LEFT JOIN workspace_preferences p ON p.workspace_id=w.id
      WHERE w.id=${scope.workspaceId} AND w.owner_user_id=${scope.ownerUserId}`;
    if (!owner) throw new OpeningBudgetError("NOT_FOUND", "workspace not found");
    const day = resolveBudgetLocalDay(now ?? await readBudgetClock(tx), resolveBudgetTimeZone(readPlanningTimeZone(owner.planning_settings)));
    // TTL reconciliation and media upper bounds are estimates, even when their
    // ledger state is completed. Keep all such holds visible across local days.
    const pending = tx`(state='reserved' OR (state='completed' AND
      (pending_reconcile_cents > 0 OR settlement_cost_basis IS NOT DISTINCT FROM 'media_usage_upper_bound')))`;
    const [usage] = await tx`SELECT
      COALESCE(sum(amount_cents) FILTER (WHERE state='completed' AND NOT ${pending}
        AND created_at >= ${day.dayStart} AND created_at < ${day.nextDayStart}),0) AS spent,
      COALESCE(sum(amount_cents) FILTER (WHERE ${pending}),0) AS reserved
      FROM opening_budget_reservations WHERE workspace_id=${scope.workspaceId}`;
    return openingAiDailyUsageSchema.parse({ localDate: day.localDate, timeZone: day.timeZone,
      spentCents: Number(usage?.spent), reservedCents: Number(usage?.reserved) });
  });
}

const budgetRepoOptions = new WeakMap<OpeningBudgetRepository, OpeningBudgetRepositoryOptions>();

export function rebindOpeningBudgetRepository(
  repo: OpeningBudgetRepository,
  txSql: Sql,
): OpeningBudgetRepository {
  const opts = budgetRepoOptions.get(repo);
  return createOpeningBudgetRepository(txSql, opts ?? { envCapCents: 0 });
}

export function createOpeningBudgetRepository(
  sql: Sql,
  options: OpeningBudgetRepositoryOptions = { envCapCents: 0 },
): OpeningBudgetRepository {
  const { unknownAgeMs } = validateBudgetOptions(options);
  const budgetOptions = options;
  const onReconcileAlert = options.onReconcileAlert;

  // Least privilege: every post-reserve mutation/read is bound to the caller's
  // owned workspace. A foreign or unowned row is indistinguishable from absent.
  const inScope = (scope: OpeningScope) => sql`
    workspace_id = ${scope.workspaceId}
    AND EXISTS (SELECT 1 FROM workspaces w WHERE w.id = ${scope.workspaceId} AND w.owner_user_id = ${scope.ownerUserId})
  `;
  const changeState = async (
    scope: OpeningScope,
    where: { by: "requestId" | "id"; value: string },
    state: "released" | "completed",
    extra: { releaseReason?: ReleaseReason; resultRef?: string } = {},
  ) => {
    const predicate = where.by === "requestId"
      ? sql`request_id = ${where.value}`
      : sql`id = ${where.value}`;
    // A post-send unknown outcome can never be released back to zero.
    const releasable = state === "released" ? sql`AND outcome_unknown_at IS NULL` : sql``;
    const rows = await sql`
      UPDATE opening_budget_reservations
      SET state = ${state}, updated_at = now(),
          release_reason = ${state === "released" ? extra.releaseReason ?? "not_sent" : null},
          result_ref = COALESCE(${extra.resultRef ?? null}, result_ref)
      WHERE ${predicate} AND ${inScope(scope)} AND state = 'reserved' ${releasable}
      RETURNING *
    `;
    if (!rows.length) {
      throw new OpeningBudgetError("NOT_FOUND", "reservation not found");
    }
    return mapReservation(rows[0] as Record<string, unknown>);
  };

  const byId = async (scope: OpeningScope, reservationId: string): Promise<BudgetReservationRecord> => {
    const rows = await sql`
      SELECT * FROM opening_budget_reservations WHERE id = ${reservationId} AND ${inScope(scope)}
    `;
    if (!rows.length) {
      throw new OpeningBudgetError("NOT_FOUND", "reservation not found");
    }
    return mapReservation(rows[0] as Record<string, unknown>);
  };

  const repo: OpeningBudgetRepository = {
    async isParentNotSent(scope, parentId) {
      return sql.begin(async tx => {
        const owners = await tx`SELECT id FROM workspaces WHERE id=${scope.workspaceId} AND owner_user_id=${scope.ownerUserId} FOR UPDATE`;
        if (!owners.length) throw new OpeningBudgetError("NOT_FOUND", "workspace not found");
        // Same owner lock and turn-family match as reserve(): any live, settled,
        // unknown, or pending-reconcile sibling (including nested retrieval:) blocks retry.
        const [row] = await tx`SELECT
          bool_or(parent_interaction_id=${parentId}) AS has_parent,
          bool_and(state='released' AND outcome_unknown_at IS NULL
            AND COALESCE(pending_reconcile_cents, 0) = 0
            AND COALESCE(release_reason IN ('not_sent','cancelled'), false)) AS not_sent
          FROM opening_budget_reservations
          WHERE workspace_id=${scope.workspaceId}
            AND ${parentBudgetFamilyPredicate(tx, "parent_interaction_id", parentId)}`;
        return row!.has_parent === true && row!.not_sent === true;
      });
    },
    async reserve(scope, input) {
      let parentBudget = input.parentBudget ?? (options.dailyQuotaMode === "unlimited" ? { id: input.requestId } : undefined);
      if (parentBudget) {
        try { assertParentInteractionBudget(parentBudget); }
        catch { throw new OpeningBudgetError("BUDGET_INVALID_RESERVE", "invalid parent interaction budget"); }
      }
      const { requestCap, zeroCost, modelSnapshot } = validateBudgetInput(input);
      try {
      // Lazy reconcile in a short autonomous transaction BEFORE opening the main
      // reserve transaction so reserve() never holds an out-of-order request_id
      // row lock across insertRollbackFences (avoiding 40P01 with claimExecution).
      await sql.begin(async (tx) => {
        const owners = await tx`SELECT id FROM workspaces WHERE id=${scope.workspaceId} AND owner_user_id=${scope.ownerUserId} FOR UPDATE`;
        if (!owners.length) throw new OpeningBudgetError("NOT_FOUND", "workspace not found");
        const instant = await readBudgetClock(tx);
        const cutoff = new Date(instant.getTime() - unknownAgeMs);
        // Full amount stays charged, but the row is observably provisional
        // (reconciled_at + pending_reconcile_cents) with an audit event; it is
        // never released at zero and never re-sent.
        await tx`
          WITH reconciled AS (
            UPDATE opening_budget_reservations
            SET state = 'completed', updated_at = ${instant}, reconciled_at = ${instant},
                outcome_unknown_at = COALESCE(outcome_unknown_at, ${instant}),
                pending_reconcile_cents = amount_cents
            WHERE workspace_id = ${scope.workspaceId}
              AND state = 'reserved'
              AND created_at < ${cutoff}
            RETURNING id, workspace_id, amount_cents
          )
          INSERT INTO opening_budget_reconcile_events
            (reservation_id, workspace_id, kind, amount_before_cents, amount_after_cents, state_before, created_at)
          SELECT id, workspace_id, 'ttl_reconciled', amount_cents, amount_cents, 'reserved', ${instant} FROM reconciled
          ON CONFLICT (reservation_id, kind) DO NOTHING
        `;
      });
      return await sql.begin(async (tx) => {
        const owners = await tx`SELECT id FROM workspaces WHERE id=${scope.workspaceId} AND owner_user_id=${scope.ownerUserId} FOR UPDATE`;
        if (!owners.length) throw new OpeningBudgetError("NOT_FOUND", "workspace not found");

        // Sample after the lock: a waiting transaction can cross the local midnight.
        const instant = await readBudgetClock(tx);

        const { capCents, budgetDay, unlimited, parentCapCents } = await capAndDay(tx, scope.workspaceId, options, instant);

        const alternateId = parentBudget && input.alternateRequestFamily && input.requestFamily
          ? input.alternateRequestFamily + input.requestId.slice(input.requestFamily.length)
          : null;
        const canonicalFallbackId = alternateId && input.requestId === `${input.requestFamily}:fallback`
          ? input.requestFamily ?? null : null;
        const exactRows = await tx`SELECT * FROM opening_budget_reservations
          WHERE request_id IN (${input.requestId}, ${canonicalFallbackId}) OR (request_id = ${alternateId}
            AND workspace_id = ${scope.workspaceId} AND parent_interaction_id = ${parentBudget?.id ?? null})`;
        const primary = exactRows.find(row => row.request_id === input.requestId);
        const alternate = exactRows.find(row => row.request_id === alternateId);
        const primaryRow = primary ? mapReservation(primary as Record<string, unknown>) : null;
        const alternateRow = alternate ? mapReservation(alternate as Record<string, unknown>) : null;
        // Keep an existing exact key unless it belongs to another interaction.
        const primaryOccupied = primary && (primary.workspace_id !== scope.workspaceId
          || (primary.parent_interaction_id !== null && primary.parent_interaction_id !== parentBudget?.id));
        // A fallback with no prior reservation can claim the canonical key only
        // when neither the canonical key nor its fallback suffix exists yet.
        // If another interaction occupies the fallback suffix, isolate onto alternateId.
        const fallbackStartsFamily = canonicalFallbackId !== null && !primary
          && !alternate && !exactRows.some(row => row.request_id === canonicalFallbackId);
        // A fallback that starts a family has no primary reservation to adopt.
        // Keep the suffix as the real attempt, then leave terminal sibling
        // markers so an exact legacy retry cannot reactivate another call.
        const alternateHasAttempt = alternateRow && !isRollbackFence(alternateRow) && !isTerminalRollbackFence(alternateRow);
        const primaryFenced = primaryRow && isRollbackFence(primaryRow);
        const requestId = !fallbackStartsFamily && alternateId
          && (primaryOccupied || (!primary && alternate) || (primaryFenced && alternateHasAttempt)) ? alternateId : input.requestId;
        const exactRow = requestId === input.requestId ? primaryRow : alternateRow;
        // Leave the exact key occupied for rollback, including when another
        // turn relies on its ownership. The current family can reuse its own
        // unused fence only after sibling, quota and budget checks below.
        const fence = exactRow && isRollbackFence(exactRow) && exactRow.workspaceId === scope.workspaceId
          && exactRow.parentInteractionId === parentBudget?.id && exactRow.purpose === input.purpose ? exactRow : null;
        const existingRow = fence ? null : exactRow;
        // An operator switching back to a finite day must not invalidate an already
        // recorded implicit parent's replay. This never moves a request to a new parent.
        if (!parentBudget && existingRow?.parentInteractionId === input.requestId) parentBudget = { id: input.requestId };
        // A consumed canonical key may hold the fallback model's terms. Once
        // execution started, the current route cannot change this turn's receipt.
        if (existingRow && alternateId && requestId === input.requestFamily && existingRow.workspaceId === scope.workspaceId
          && existingRow.parentInteractionId === parentBudget?.id && existingRow.purpose === input.purpose
          && (existingRow.state === "completed" || (existingRow.state === "reserved"
            && (existingRow.executionClaimedAt || existingRow.outcomeUnknownAt)))) {
          return { ...existingRow, replayed: true };
        }
        if (existingRow) {
          // Original amounts survive settlement. An old, unparented reservation
          // may be adopted once below; an attributed request can never move parents.
          const originalAmount = existingRow.reservedAmountCents ?? (existingRow.state === "reserved" ? existingRow.amountCents : null);
          const terminalFence = isTerminalRollbackFence(existingRow)
            && existingRow.workspaceId === scope.workspaceId
            && existingRow.parentInteractionId === parentBudget?.id
            && existingRow.purpose === input.purpose;
          if (!terminalFence
            && (existingRow.workspaceId !== scope.workspaceId || existingRow.purpose !== input.purpose
            || (existingRow.parentInteractionId !== null && existingRow.parentInteractionId !== (parentBudget?.id ?? null))
            || (originalAmount !== null && originalAmount !== input.amountCents)
             || JSON.stringify(existingRow.modelSnapshot) !== JSON.stringify(modelSnapshot))) {
            throw new OpeningBudgetError("CONFLICT", "request already consumed or changed");
          }
        }
        // A consumed exact key already replays without acquiring a claim.
        // Check siblings before admitting any new attempt or replaying a release.
        if (!existingRow || existingRow.state === "released"
          || (existingRow.state === "reserved" && !existingRow.executionClaimedAt && !existingRow.outcomeUnknownAt)) {
          await assertRequestFamilyAvailable(tx, scope.workspaceId, input, requestId, parentBudget?.id);
        }
        // An existing attributed key always replays, including a frozen/unknown
        // parent: replay never authorizes a second provider request.
        if (existingRow && (!parentBudget || existingRow.parentInteractionId !== null)) {
          return { ...existingRow, replayed: true };
        }

        if (parentBudget) {
          const parent = parentBudget;
          const rootId = parentBudgetFamilyRoot(parent.id);
          const existingParents = await tx`
            SELECT * FROM opening_parent_interaction_budgets
            WHERE workspace_id = ${scope.workspaceId}
              AND ${parentBudgetFamilyPredicate(tx, "id", parent.id)}
            ORDER BY (id = ${parent.id}) DESC, (id = ${rootId}) DESC, id
          `;
          const ownPinned = existingParents.find(row => row.id === parent.id);
          const limitAnchor = ownPinned ?? existingParents[0];
          const requestedBudgetCents = parent.budgetCents !== undefined ? Math.min(parent.budgetCents, parentCapCents) : undefined;
          const requestedMaxCalls = parent.maxProviderCalls;
          // Retries may omit a tighter limit but cannot silently enlarge or replace it.
          if (limitAnchor && ((requestedBudgetCents !== undefined && requestedBudgetCents !== Number(limitAnchor.budget_cents))
            || (requestedMaxCalls !== undefined && requestedMaxCalls !== Number(limitAnchor.max_provider_calls)))) {
            throw new OpeningBudgetError("CONFLICT", "parent interaction limits already pinned");
          }
          const pinnedBudgetCents = existingParents.length
            ? Math.min(...existingParents.map(row => Number(row.budget_cents)))
            : (requestedBudgetCents ?? parentCapCents);
          const pinnedMaxCalls = existingParents.length
            ? Math.min(...existingParents.map(row => Number(row.max_provider_calls)))
            : (requestedMaxCalls ?? DEFAULT_PARENT_INTERACTION_MAX_PROVIDER_CALLS);
          const blockedSource = existingParents.find(row => row.blocked_at != null);
          const familyBlocked = blockedSource !== undefined;
          if (!ownPinned) {
            await tx`
              INSERT INTO opening_parent_interaction_budgets (workspace_id, id, budget_cents, max_provider_calls, blocked_at, blocked_reason)
              VALUES (${scope.workspaceId}, ${parent.id}, ${pinnedBudgetCents}, ${pinnedMaxCalls},
                ${blockedSource?.blocked_at ?? null}, ${blockedSource?.blocked_reason ?? null})
              ON CONFLICT (workspace_id, id) DO NOTHING
            `;
          }
          // Aggregate spend & provider calls across the turn family (<turnId> + retrieval:<turnId>),
          // while keeping outcome_unknown blocking scoped strictly to the exact parent_interaction_id.
          const [usage] = await tx`
            SELECT COALESCE(sum(
                CASE
                  WHEN state <> 'released' OR outcome_unknown_at IS NOT NULL THEN GREATEST(amount_cents, COALESCE(pending_reconcile_cents, 0))
                  WHEN COALESCE(pending_reconcile_cents, 0) > 0 THEN pending_reconcile_cents
                  ELSE 0
                END
              ), 0) AS cents,
              count(*) FILTER (WHERE NOT (state = 'released' AND COALESCE(release_reason = 'not_sent', false)
                AND amount_cents = 0 AND COALESCE(reserved_amount_cents, 0) = 0 AND model_snapshot IS NULL
                AND execution_claimed_at IS NULL AND outcome_unknown_at IS NULL))::int AS calls,
              count(*) FILTER (WHERE outcome_unknown_at IS NOT NULL AND parent_interaction_id = ${parent.id})::int AS unknown_calls
            FROM opening_budget_reservations
            WHERE workspace_id = ${scope.workspaceId}
              AND ${parentBudgetFamilyPredicate(tx, "parent_interaction_id", parent.id)}
          `;
          // Existing post-send/terminal legacy rows must stay replayable and must
          // enter this parent's accounting, even when their bill already exceeds it.
          const replayOnly = existingRow && (existingRow.state !== "reserved" || existingRow.executionClaimedAt !== null || existingRow.outcomeUnknownAt !== null);
          if (!replayOnly) {
            if (familyBlocked) throw new OpeningBudgetError("PARENT_BUDGET_BLOCKED", "parent interaction cost bound was exceeded");
            if (Number(usage!.unknown_calls) > 0) throw new OpeningBudgetError("PARENT_BUDGET_OUTCOME_UNKNOWN", "parent interaction has unknown billing; not re-sending");
            if (Number(usage!.calls) >= pinnedMaxCalls) throw new OpeningBudgetError("PARENT_BUDGET_CALL_LIMIT", "parent interaction request limit reached");
            // All settled spend + outstanding reservations + next conservative bound.
            if (Number(usage!.cents) + input.amountCents > Math.min(pinnedBudgetCents, parentCapCents)) {
              // When the workspace's daily cap is already exhausted for a new paid charge,
              // surface daily quota/request errors instead of attributing the refusal solely to
              // the parent interaction (so fallback routing and user messaging stay accurate).
              if (!existingRow && !zeroCost && !unlimited) {
                const [daily] = await tx`
                  SELECT COALESCE(sum(amount_cents), 0) AS used FROM opening_budget_reservations
                  WHERE ${chargedBudgetRows(tx, scope.workspaceId, budgetDay)}
                `;
                if (input.amountCents + Number(daily?.used ?? 0) > capCents) {
                  if (await requestCapReached(tx, scope.workspaceId, budgetDay, modelSnapshot, requestCap)) {
                    throw new OpeningBudgetError("REQUEST_CAP_EXCEEDED", "该模型今天的请求次数已达上限；可在设置中为该用途指定备用模型。");
                  }
                  throw new OpeningBudgetError("BUDGET_EXCEEDED", "daily workspace budget exceeded");
                }
              }
              throw new OpeningBudgetError("PARENT_BUDGET_EXCEEDED", "parent interaction budget exceeded");
            }
          }
          if (existingRow) {
            const adopted = await tx`UPDATE opening_budget_reservations SET parent_interaction_id=${parent.id}
              WHERE id=${existingRow.id} AND workspace_id=${scope.workspaceId} RETURNING *`;
            return mapReservation(adopted[0] as Record<string, unknown>, true);
          }
        }

        if (await requestCapReached(tx, scope.workspaceId, budgetDay, modelSnapshot, requestCap)) {
          throw new OpeningBudgetError("REQUEST_CAP_EXCEEDED", "该模型今天的请求次数已达上限；可在设置中为该用途指定备用模型。");
        }

        // Count all current reserved rows plus completed spend on the local day
        // using half-open [dayStart, nextDayStart) absolute instants (not UTC date).
        // A zero-cost (free-tier) row adds no spend, so the cents cap does not gate it.
        const reuseFence = fence ? tx`ON CONFLICT (request_id) DO UPDATE
          SET amount_cents = excluded.amount_cents, reserved_amount_cents = excluded.reserved_amount_cents,
              model_snapshot = excluded.model_snapshot, state = 'reserved', release_reason = NULL,
              created_at = excluded.created_at, updated_at = excluded.updated_at
          WHERE opening_budget_reservations.id = ${fence.id} AND opening_budget_reservations.state = 'released'
            AND opening_budget_reservations.reserved_amount_cents IS NULL AND opening_budget_reservations.outcome_unknown_at IS NULL` : tx``;
        const rollbackSiblings = ephemeralRollbackSiblings(scope.workspaceId, {
          request_id: requestId, parent_interaction_id: parentBudget?.id ?? null, purpose: input.purpose,
        });
        const fenceTerms = { workspaceId: scope.workspaceId, purpose: input.purpose, parentId: parentBudget?.id ?? null,
          // Rollback fences on a fallback attempt stay terminal so a not_sent
          // fallback under key collision cannot reactivate on later retries.
          reservedAmount: canonicalFallbackId !== null ? 0 as const : undefined, instant };
        // The unique request key is global. Take it and every sibling fence in
        // the same order even when workspaces start on different attempts.
        await insertRollbackFences(tx, rollbackSiblings.filter(key => key < requestId), fenceTerms);
        const rows = await tx`
          INSERT INTO opening_budget_reservations (id, workspace_id, purpose, amount_cents, reserved_amount_cents, request_id, model_snapshot, parent_interaction_id, created_at, updated_at)
          SELECT ${randomUUID()}, ${scope.workspaceId}, ${input.purpose}, ${input.amountCents}, ${input.amountCents}, ${requestId}, ${modelSnapshot === null ? null : tx.json(modelSnapshot)}, ${parentBudget?.id ?? null}, ${instant}, ${instant}
          WHERE ${zeroCost || unlimited} OR ${input.amountCents} + COALESCE((
            SELECT sum(amount_cents) FROM opening_budget_reservations
            WHERE ${chargedBudgetRows(tx, scope.workspaceId, budgetDay)}
          ), 0) <= ${capCents}
          ${reuseFence}
          RETURNING *
        `;
        if (!rows.length) throw new OpeningBudgetError("BUDGET_EXCEEDED", "daily workspace budget exceeded");
        await insertRollbackFences(tx, rollbackSiblings.filter(key => key > requestId), fenceTerms);
        return mapReservation(rows[0] as Record<string, unknown>);
      });
      } catch (error) {
        // A concurrent reserve in ANOTHER workspace (different FOR UPDATE lock)
        // can win the global UNIQUE(request_id) race; map to a stable CONFLICT.
        if (isRequestIdUniqueViolation(error)) {
          throw new OpeningBudgetError("CONFLICT", "request already consumed or changed");
        }
        throw error;
      }
    },
    release(scope, requestId, reason = "not_sent") {
      return changeState(scope, { by: "requestId", value: requestId }, "released", { releaseReason: reason });
    },
    complete(scope, requestId, options = {}) {
      return changeState(scope, { by: "requestId", value: requestId }, "completed", { resultRef: options.resultRef });
    },
    async claimExecution(scope, reservationId) {
      const [candidate] = await sql<{ request_id: string; parent_interaction_id: string | null; purpose: string }[]>`
        SELECT request_id, parent_interaction_id, purpose FROM opening_budget_reservations
        WHERE id = ${reservationId} AND ${inScope(scope)}
      `;
      if (!candidate) return false;
      const claim = async (db: BudgetSql) => {
        const rows = await db`
          UPDATE opening_budget_reservations
          SET execution_claimed_at = now(), updated_at = now()
          WHERE id = ${reservationId} AND ${inScope(scope)}
            AND parent_interaction_id IS NOT DISTINCT FROM ${candidate.parent_interaction_id}
            AND state = 'reserved' AND execution_claimed_at IS NULL AND outcome_unknown_at IS NULL
          RETURNING id
        `;
        return rows.length === 1;
      };
      const siblings = ephemeralRollbackSiblings(scope.workspaceId, candidate);
      if (!siblings.length) return claim(sql);
      class UnclaimedExecutionError extends Error {}
      const before = siblings.filter(key => key < candidate.request_id);
      const after = siblings.filter(key => key > candidate.request_id);
      const fenceTerms = {
        workspaceId: scope.workspaceId,
        purpose: candidate.purpose,
        parentId: candidate.parent_interaction_id,
      };
      return sql.begin(async tx => {
        // Rollback reserve takes this same lock before reading or creating an exact key.
        const owners = await tx`SELECT id FROM workspaces WHERE id=${scope.workspaceId} AND owner_user_id=${scope.ownerUserId} FOR UPDATE`;
        if (!owners.length) return false;
        const [liveSibling] = await tx`
          SELECT id FROM opening_budget_reservations
          WHERE request_id = ANY(${siblings}::text[]) AND workspace_id = ${scope.workspaceId}
            AND (parent_interaction_id IS NULL OR parent_interaction_id = ${candidate.parent_interaction_id})
            AND NOT (state = 'released' AND COALESCE(release_reason IN ('not_sent', 'cancelled'), false)
              AND outcome_unknown_at IS NULL AND pending_reconcile_cents = 0)
          LIMIT 1
        `;
        if (liveSibling) {
          await tx`
            UPDATE opening_budget_reservations
            SET amount_cents = 0, reserved_amount_cents = NULL, model_snapshot = NULL,
                state = 'released', release_reason = 'not_sent', execution_claimed_at = NULL,
                outcome_unknown_at = NULL, reconciled_at = NULL, pending_reconcile_cents = 0,
                settlement_cost_basis = NULL, result_ref = NULL, updated_at = now()
            WHERE id = ${reservationId} AND ${inScope(scope)}
              AND parent_interaction_id IS NOT DISTINCT FROM ${candidate.parent_interaction_id}
              AND state = 'reserved' AND execution_claimed_at IS NULL AND outcome_unknown_at IS NULL
          `;
          return false;
        }
        try {
          return await tx.savepoint(async sp => {
            // Touch global request_id keys in strict ascending order, matching reserve().
            await insertRollbackFences(sp, before, fenceTerms);
            if (!(await claim(sp))) {
              throw new UnclaimedExecutionError();
            }
            await insertRollbackFences(sp, after, fenceTerms);
            return true;
          });
        } catch (error) {
          if (error instanceof UnclaimedExecutionError) return false;
          throw error;
        }
      });
    },
    async settle(scope, reservationId, actualCents, options = {}) {
      if (!Number.isSafeInteger(actualCents) || actualCents < 0) {
        throw new OpeningBudgetError("CONFLICT", "actual amount must be a positive integer");
      }
      const resultRef = options.resultRef ?? null;
      const alerts: BudgetReconcileEvent[] = [];
      const settled = await sql.begin(async (tx) => {
        // Same lock order as reserve: an unexpectedly higher bill must be visible
        // before another parent call is authorized.
        const owners = await tx`SELECT id FROM workspaces WHERE id=${scope.workspaceId} AND owner_user_id=${scope.ownerUserId} FOR UPDATE`;
        if (!owners.length) throw new OpeningBudgetError("NOT_FOUND", "workspace not found");
        const current = await tx`
          SELECT * FROM opening_budget_reservations
          WHERE id = ${reservationId} AND ${inScope(scope)}
          FOR UPDATE
        `;
        if (!current.length) {
          throw new OpeningBudgetError("NOT_FOUND", "reservation not found or already settled");
        }
        const currentRow = current[0] as Record<string, unknown>;
        const row = mapReservation(currentRow);
        const instant = await readBudgetClock(tx);
        const createdAt = toDate(currentRow.created_at) ?? instant;
        // Zero only settles a zero-cost (free-tier) reservation; paid calls stay positive.
        if (actualCents === 0 && (row.reservedAmountCents ?? row.amountCents) !== 0) {
          throw new OpeningBudgetError("CONFLICT", "actual amount must be a positive integer");
        }
        let reservationOverrunAlert: BudgetReconcileEvent | null = null;
        if (actualCents > (row.reservedAmountCents ?? row.amountCents)) {
          if (row.parentInteractionId) {
            await tx`UPDATE opening_parent_interaction_budgets
              SET blocked_at = COALESCE(blocked_at, ${instant}), blocked_reason = 'actual_exceeded_conservative_bound'
              WHERE workspace_id = ${scope.workspaceId}
                AND ${parentBudgetFamilyPredicate(tx, "id", row.parentInteractionId)}`;
          }
          const event = await tx`INSERT INTO opening_budget_reconcile_events
            (reservation_id, workspace_id, kind, amount_before_cents, amount_after_cents, reported_actual_cents, state_before, cap_cents, created_at)
            VALUES (${row.id}, ${row.workspaceId}, 'cap_overrun', ${row.amountCents}, ${actualCents}, ${actualCents}, ${row.state}, ${row.reservedAmountCents ?? row.amountCents}, ${instant})
            ON CONFLICT (reservation_id, kind) DO NOTHING RETURNING *`;
          if (event.length) reservationOverrunAlert = mapEvent(event[0] as Record<string, unknown>);
        }
        if (row.state === "reserved") {
          const rows = await tx`
            UPDATE opening_budget_reservations
            SET amount_cents = ${actualCents}, state = 'completed', updated_at = ${instant},
                result_ref = COALESCE(${resultRef}, result_ref), outcome_unknown_at = NULL,
                settlement_cost_basis = ${options.costBasis ?? "usage_pricing"}
            WHERE id = ${reservationId}
            RETURNING *
          `;
          if (reservationOverrunAlert) alerts.push(reservationOverrunAlert);
          return mapReservation(rows[0] as Record<string, unknown>);
        }
        const reconcilingMediaUpperBound = row.state === "completed"
          && row.settlementCostBasis === "media_usage_upper_bound"
          && options.costBasis === "vendor_receipt";
        // Free-tier TTL reconciliation has no pending cents, but its receipt is
        // still late. The unique late_receipt event below permits it only once.
        const lateAfterReconcile = row.state === "completed" && row.reconciledAt !== null
          && (row.pendingReconcileCents > 0
            || (row.reservedAmountCents === 0 && actualCents === 0 && row.settlementCostBasis === null));
        const lateAfterRelease = row.state === "released";
        if (!reconcilingMediaUpperBound && !lateAfterReconcile && !lateAfterRelease) {
          // Normal completed row: duplicate receipt is rejected, never re-applied.
          throw new OpeningBudgetError("NOT_FOUND", "reservation not found or already settled");
        }
        // Late receipt: audited compensation. The provider DID run, so the real
        // cost is recorded (no loss), pending reconcile cleared exactly once.
        // If TTL/release recovery provisionally recorded media_usage_upper_bound,
        // a final vendor_receipt updates that late_receipt record instead of colliding.
        const conflictAction = reconcilingMediaUpperBound
          ? tx`ON CONFLICT (reservation_id, kind) DO UPDATE
            SET amount_after_cents = excluded.amount_after_cents,
                reported_actual_cents = excluded.reported_actual_cents`
          : tx`ON CONFLICT (reservation_id, kind) DO NOTHING`;
        const events = await tx`
          INSERT INTO opening_budget_reconcile_events
            (reservation_id, workspace_id, kind, amount_before_cents, amount_after_cents, reported_actual_cents, state_before, created_at)
          VALUES (${row.id}, ${row.workspaceId}, 'late_receipt', ${lateAfterRelease ? 0 : row.amountCents}, ${actualCents}, ${actualCents}, ${row.state}, ${instant})
          ${conflictAction}
          RETURNING id
        `;
        if (!events.length) {
          throw new OpeningBudgetError("NOT_FOUND", "reservation not found or already settled");
        }
        const rows = await tx`
          UPDATE opening_budget_reservations
          SET amount_cents = ${actualCents}, state = 'completed', pending_reconcile_cents = 0,
              reconciled_at = COALESCE(reconciled_at, ${instant}), updated_at = ${instant},
              result_ref = COALESCE(${resultRef}, result_ref), outcome_unknown_at = NULL,
              settlement_cost_basis = ${options.costBasis ?? "usage_pricing"}
          WHERE id = ${reservationId}
          RETURNING *
        `;
        // A late receipt is real spend that bypassed the reserve-time cap
        // check. Evaluate against the reservation's local day (when created on
        // an earlier day than receipt settlement) as well as today's active day
        // window so prior-day cap overruns are always audited.
        const currentDay = await capAndDay(tx, row.workspaceId, budgetOptions, instant);
        const reservationDay = await capAndDay(tx, row.workspaceId, budgetOptions, createdAt);
        const sameLocalDay = reservationDay.budgetDay.localDate === currentDay.budgetDay.localDate;
        const usage = sameLocalDay
          ? await tx`
            SELECT COALESCE(sum(amount_cents), 0) AS used FROM opening_budget_reservations
            WHERE ${chargedBudgetRows(tx, row.workspaceId, currentDay.budgetDay)}
          `
          : await tx`
            SELECT COALESCE(sum(amount_cents), 0) AS used FROM opening_budget_reservations
            WHERE workspace_id = ${row.workspaceId} AND state <> 'released'
              AND created_at >= ${reservationDay.budgetDay.dayStart}
              AND created_at < ${reservationDay.budgetDay.nextDayStart}
          `;
        const usageAfter = Number(usage[0]?.used ?? 0);
        let dailyCapOverrunAlert: BudgetReconcileEvent | null = null;
        if (!reservationDay.unlimited && usageAfter > reservationDay.capCents) {
          // Reservation-overage inserts leave usage_after_cents NULL; upgrade that
          // slot once on daily-cap overrun while skipping rows that already have
          // usage_after_cents recorded so replays never double-fire alerts.
          const overrun = await tx`
            INSERT INTO opening_budget_reconcile_events
              (reservation_id, workspace_id, kind, amount_before_cents, amount_after_cents, reported_actual_cents, state_before, cap_cents, usage_after_cents, created_at)
            VALUES (${row.id}, ${row.workspaceId}, 'cap_overrun', ${usageAfter - actualCents}, ${usageAfter}, ${actualCents}, ${row.state}, ${reservationDay.capCents}, ${usageAfter}, ${instant})
            ON CONFLICT (reservation_id, kind) DO UPDATE
              SET amount_before_cents = excluded.amount_before_cents,
                  amount_after_cents = excluded.amount_after_cents,
                  reported_actual_cents = excluded.reported_actual_cents,
                  state_before = excluded.state_before,
                  cap_cents = excluded.cap_cents,
                  usage_after_cents = excluded.usage_after_cents,
                  created_at = excluded.created_at
            WHERE opening_budget_reconcile_events.usage_after_cents IS NULL
            RETURNING *
          `;
          if (overrun.length) dailyCapOverrunAlert = mapEvent(overrun[0] as Record<string, unknown>);
        }
        const overrunAlert = dailyCapOverrunAlert ?? reservationOverrunAlert;
        if (overrunAlert) alerts.push(overrunAlert);
        return mapReservation(rows[0] as Record<string, unknown>);
      });
      for (const alert of alerts) await onReconcileAlert?.(alert);
      return settled;
    },
    async listReconcileEvents(scope, filter = {}) {
      const kind = filter.kind ? sql`AND kind = ${filter.kind}` : sql``;
      const rows = await sql`
        SELECT * FROM opening_budget_reconcile_events
        WHERE ${inScope(scope)} ${kind}
        ORDER BY created_at, id
      `;
      return rows.map((r) => mapEvent(r as Record<string, unknown>));
    },
    async listPendingReconcile(scope) {
      const rows = await sql`
        SELECT * FROM opening_budget_reservations
        WHERE ${inScope(scope)} AND (pending_reconcile_cents > 0 OR settlement_cost_basis = 'media_usage_upper_bound')
        ORDER BY created_at, id
      `;
      return rows.map((r) => mapReservation(r as Record<string, unknown>));
    },
    async markUnknown(scope, reservationId) {
      // Outcome unknown: keep the reservation counted against the workspace
      // cap ('reserved') and flag it so it can never be released or re-sent;
      // lazy reconciliation completes it at TTL with a pending-reconcile record.
      const rows = await sql`
        UPDATE opening_budget_reservations
        SET outcome_unknown_at = COALESCE(outcome_unknown_at, now()), updated_at = now()
        WHERE id = ${reservationId} AND ${inScope(scope)} AND state = 'reserved'
        RETURNING *
      `;
      if (rows.length) return mapReservation(rows[0] as Record<string, unknown>);
      return byId(scope, reservationId);
    },
  };
  budgetRepoOptions.set(repo, budgetOptions);
  return repo;
}


/** Derive a compiler's parent from persisted, revalidated server-owned user-turn lineage. */
export async function readOpeningTeachingParentBudget(sql: Sql, scope: OpeningScope, activityId: string): Promise<ParentInteractionBudget> {
  const [activity] = await sql`SELECT a.course_id, a.create_intent FROM opening_teaching_activities a
    JOIN workspaces w ON w.id = a.workspace_id AND w.owner_user_id = ${scope.ownerUserId}
    WHERE a.id = ${activityId} AND a.workspace_id = ${scope.workspaceId} AND a.owner_user_id = ${scope.ownerUserId}`;
  if (!activity) throw new OpeningBudgetError("NOT_FOUND", "teaching activity not found");
  const sourceTurnId = (activity.create_intent as Record<string, unknown> | null)?.sourceTurnId;
  if (sourceTurnId === undefined) return { id: `study-activity:${activityId}` };
  if (typeof sourceTurnId !== "string") throw new OpeningBudgetError("CONFLICT", "invalid source user turn lineage");
  const turns = await sql`SELECT t.id FROM opening_turns t
    JOIN opening_conversations c ON c.id = t.conversation_id
    WHERE t.id::text = ${sourceTurnId} AND t.role = 'user'
      AND t.workspace_id = ${scope.workspaceId} AND c.workspace_id = ${scope.workspaceId}
      AND c.owner_user_id = ${scope.ownerUserId}
      AND c.course_id IS NOT DISTINCT FROM ${activity.course_id}::uuid`;
  if (!turns.length) throw new OpeningBudgetError("NOT_FOUND", "source user turn lineage is no longer available");
  return { id: `study-turn:${sourceTurnId}` };
}
