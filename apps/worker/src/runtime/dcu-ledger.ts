import { randomUUID } from "node:crypto";
import {
  ECONOMIC_GUARDRAIL_V1,
  buildTwoTierSha256CacheKey,
  evaluateRollingQuotaReservation,
  rollingQuotaLedgerRowSchema,
  rolloverRollingQuotaCycle,
  tierGOfficialSourceKindSchema,
  type QuotaReservationEvaluation,
  type RollingQuotaLedgerRow,
  type TierGOfficialSourceKind,
  type TwoTierSha256CacheDescriptor,
} from "@aistudy/contracts";
import type { OpeningScope } from "@aistudy/database";

export { ECONOMIC_GUARDRAIL_V1, rolloverRollingQuotaCycle };

export type DcuCostUnit = 10 | 15;

export type WorkspaceCycleQuota = {
  workspaceId: string;
  cycleStartUtc: string;
  limitDcu: number;
  usedDcu: number;
  reservedDcu?: number;
  deepReasoningUsedDcu: number;
  topupDcu: number;
};

export type DcuReservationRecord = {
  reservationId: string;
  workspaceId: string;
  cycleStartUtc: string;
  requestId: string;
  reservedDcu: number;
  reservedFromSubscriptionDcu?: number;
  reservedFromTopupDcu?: number;
  reservedSubscriptionReasoningDcu?: number;
  settledDcu: number | null;
  isDeepReasoning: boolean;
  downgradedToFast: boolean;
  usesTopupExemption: boolean;
  state: "reserved" | "settled" | "released";
  releaseReason?: string;
  createdAtMs: number;
  updatedAtMs: number;
};

export type ReserveDcuInput = {
  requestId: string;
  estimatedDcu: number;
  isDeepReasoning: boolean;
  isTopupAllowed?: boolean;
  fastFallbackDcu?: number;
  cycleStartUtc?: string;
  nowMs?: number;
};

export type ReserveDcuOutput = {
  reservationId: string;
  reservedDcu: number;
  downgradedToFast: boolean;
  usesTopupExemption: boolean;
  recoveredZombies: number;
  replayed?: boolean;
  honestDowngradeNotice?: string;
};

export type SettleDcuInput = {
  reservationId: string;
  actualDcu: number;
  reason?: string;
  nowMs?: number;
};

export type SettleDcuOutput = {
  settled: boolean;
  actualDcu: number;
  refundedDcu: number;
  replayed: boolean;
};

export const HONEST_FAST_DOWNGRADE_NOTICE_ZH =
  "深度推演席位已满，当前为轻量速览模式；复杂证明建议加墨或明日再推。";

export class DcuQuotaExceededError extends Error {
  readonly code = "INSUFFICIENT_DCU" as const;
  constructor(
    message: string,
    readonly evaluation: QuotaReservationEvaluation,
  ) {
    super(message);
    this.name = "DcuQuotaExceededError";
  }
}

export class UpstreamTimeoutError extends Error {
  readonly code = "UPSTREAM_TIMEOUT" as const;
  constructor(
    readonly phase: "ttft" | "total",
    readonly timeoutMs: number,
  ) {
    super(`Upstream ${phase} timeout exceeded ${timeoutMs}ms`);
    this.name = "UpstreamTimeoutError";
  }
}

export interface DcuLedgerStateBackend {
  withWorkspaceLock?<T>(workspaceId: string, fn: () => Promise<T>): Promise<T>;
  getQuotaRow(workspaceId: string, cycleStartUtc?: string): Promise<RollingQuotaLedgerRow>;
  saveQuotaRow(row: RollingQuotaLedgerRow): Promise<void>;
  listWorkspaceReservations(workspaceId: string): Promise<DcuReservationRecord[]>;
  findReservationByRequestId(
    workspaceId: string,
    requestId: string,
  ): Promise<DcuReservationRecord | null>;
  findReservationById(
    workspaceId: string,
    reservationId: string,
  ): Promise<DcuReservationRecord | null>;
  upsertReservation(record: DcuReservationRecord): Promise<void>;
}

const fallbackWorkspaceLocks = new WeakMap<DcuLedgerStateBackend, Map<string, Promise<void>>>();

async function runWithWorkspaceLock<T>(
  backend: DcuLedgerStateBackend,
  workspaceId: string,
  fn: () => Promise<T>,
): Promise<T> {
  if (backend.withWorkspaceLock) {
    return backend.withWorkspaceLock(workspaceId, fn);
  }
  let locks = fallbackWorkspaceLocks.get(backend);
  if (!locks) {
    locks = new Map();
    fallbackWorkspaceLocks.set(backend, locks);
  }
  const previous = locks.get(workspaceId) ?? Promise.resolve();
  let releaseCurrent!: () => void;
  const current = new Promise<void>((resolve) => {
    releaseCurrent = resolve;
  });
  const chained = previous.then(() => current);
  locks.set(workspaceId, chained);
  await previous;
  try {
    return await fn();
  } finally {
    releaseCurrent();
    if (locks.get(workspaceId) === chained) {
      locks.delete(workspaceId);
    }
  }
}

export function toRollingQuotaRow(quota: WorkspaceCycleQuota): RollingQuotaLedgerRow {
  return rollingQuotaLedgerRowSchema.parse({
    workspaceId: quota.workspaceId,
    cycleStartUtc: quota.cycleStartUtc,
    limitDcu: quota.limitDcu,
    usedDcu: quota.usedDcu,
    reservedDcu: quota.reservedDcu ?? 0,
    usedReasoningDcu: quota.deepReasoningUsedDcu,
    topupDcu: quota.topupDcu,
  });
}

/**
 * In-memory / transactional backend implementing `(workspaceId, cycleStartUtc)` rolling
 * cycle quotas, non-expiring `topupDcu`, and per-workspace reservation tracking.
 */
export function createInMemoryDcuLedgerBackend(
  initialRows: ReadonlyArray<RollingQuotaLedgerRow | WorkspaceCycleQuota> = [],
): DcuLedgerStateBackend & {
  seedQuota(quota: RollingQuotaLedgerRow | WorkspaceCycleQuota): void;
  seedZombieReservation(record: DcuReservationRecord): void;
  rolloverWorkspaceCycle(
    workspaceId: string,
    nextCycleStartUtc: string,
    nextLimitDcu?: number,
  ): RollingQuotaLedgerRow;
} {
  const quotasByWorkspace = new Map<string, RollingQuotaLedgerRow>();
  const reservationsById = new Map<string, DcuReservationRecord>();

  const normalizeQuota = (q: RollingQuotaLedgerRow | WorkspaceCycleQuota): RollingQuotaLedgerRow =>
    "usedReasoningDcu" in q ? rollingQuotaLedgerRowSchema.parse(q) : toRollingQuotaRow(q);

  for (const item of initialRows) {
    const normalized = normalizeQuota(item);
    quotasByWorkspace.set(normalized.workspaceId, normalized);
  }

  return {
    seedQuota(quota) {
      const normalized = normalizeQuota(quota);
      quotasByWorkspace.set(normalized.workspaceId, normalized);
    },
    seedZombieReservation(record) {
      reservationsById.set(record.reservationId, { ...record });
    },
    rolloverWorkspaceCycle(workspaceId, nextCycleStartUtc, nextLimitDcu) {
      const current = quotasByWorkspace.get(workspaceId);
      if (!current) {
        throw new Error(`Workspace quota row not found for ${workspaceId}`);
      }
      const next = rolloverRollingQuotaCycle(current, nextCycleStartUtc, nextLimitDcu);
      quotasByWorkspace.set(workspaceId, next);
      return next;
    },
    async getQuotaRow(workspaceId, cycleStartUtc) {
      const existing = quotasByWorkspace.get(workspaceId);
      if (!existing) {
        const created = rollingQuotaLedgerRowSchema.parse({
          workspaceId,
          cycleStartUtc: cycleStartUtc ?? new Date(0).toISOString(),
          limitDcu: 8_000,
          usedDcu: 0,
          reservedDcu: 0,
          usedReasoningDcu: 0,
          topupDcu: 0,
        });
        quotasByWorkspace.set(workspaceId, created);
        return { ...created };
      }
      if (cycleStartUtc && cycleStartUtc !== existing.cycleStartUtc && Date.parse(cycleStartUtc) > Date.parse(existing.cycleStartUtc)) {
        const rolled = rolloverRollingQuotaCycle(existing, cycleStartUtc);
        quotasByWorkspace.set(workspaceId, rolled);
        return { ...rolled };
      }
      return { ...existing };
    },
    async saveQuotaRow(row) {
      quotasByWorkspace.set(row.workspaceId, rollingQuotaLedgerRowSchema.parse(row));
    },
    async listWorkspaceReservations(workspaceId) {
      return [...reservationsById.values()]
        .filter((item) => item.workspaceId === workspaceId)
        .map((item) => ({ ...item }));
    },
    async findReservationByRequestId(workspaceId, requestId) {
      for (const item of reservationsById.values()) {
        if (item.workspaceId === workspaceId && item.requestId === requestId) {
          return { ...item };
        }
      }
      return null;
    },
    async findReservationById(workspaceId, reservationId) {
      const found = reservationsById.get(reservationId);
      if (!found || found.workspaceId !== workspaceId) return null;
      return { ...found };
    },
    async upsertReservation(record) {
      reservationsById.set(record.reservationId, { ...record });
    },
  };
}

/**
 * Lazily sweeps >120s (`ECONOMIC_GUARDRAIL_V1.zombieReclaimThresholdMs`) unsettled
 * reservations for the same workspace, enforces the <=25% subscription deep-reasoning
 * cap (honestly downgrading to fast mode when reasoning cap is reached while fast quota
 * remains), and honours non-expiring `topupDcu` reasoning-cap exemption.
 */
export async function reserveDcuWithZombieSweep(
  backend: DcuLedgerStateBackend,
  scope: Pick<OpeningScope, "workspaceId">,
  input: ReserveDcuInput,
): Promise<ReserveDcuOutput> {
  return runWithWorkspaceLock(backend, scope.workspaceId, async () => {
    const nowMs = input.nowMs ?? Date.now();
    if (!Number.isInteger(input.estimatedDcu) || input.estimatedDcu < 0) {
      throw new RangeError("estimatedDcu must be a non-negative integer");
    }

    // Idempotent replay check by requestId before mutating state.
    const existing = await backend.findReservationByRequestId(scope.workspaceId, input.requestId);
    if (existing) {
      return {
        reservationId: existing.reservationId,
        reservedDcu: existing.reservedDcu,
        downgradedToFast: existing.downgradedToFast,
        usesTopupExemption: existing.usesTopupExemption,
        recoveredZombies: 0,
        replayed: true,
        ...(existing.downgradedToFast
          ? { honestDowngradeNotice: HONEST_FAST_DOWNGRADE_NOTICE_ZH }
          : {}),
      };
    }

    let quota = await backend.getQuotaRow(scope.workspaceId, input.cycleStartUtc);
    const reservations = await backend.listWorkspaceReservations(scope.workspaceId);

    let recoveredZombies = 0;
    let reclaimedDcu = 0;
    let reclaimedSubDcu = 0;
    let reclaimedTopupDcu = 0;
    let reclaimedReasoningDcu = 0;
    for (const res of reservations) {
      if (
        res.state === "reserved" &&
        nowMs - res.createdAtMs > ECONOMIC_GUARDRAIL_V1.zombieReclaimThresholdMs
      ) {
        recoveredZombies += 1;
        if (res.cycleStartUtc === quota.cycleStartUtc) {
          reclaimedDcu += res.reservedDcu;
          reclaimedSubDcu +=
            res.reservedFromSubscriptionDcu ?? (res.usesTopupExemption ? 0 : res.reservedDcu);
          reclaimedTopupDcu +=
            res.reservedFromTopupDcu ?? (res.usesTopupExemption ? res.reservedDcu : 0);
          reclaimedReasoningDcu +=
            res.reservedSubscriptionReasoningDcu ??
            (res.isDeepReasoning && !res.usesTopupExemption ? res.reservedDcu : 0);
        }
        await backend.upsertReservation({
          ...res,
          state: "released",
          settledDcu: 0,
          releaseReason: "zombie_reclaimed_120s",
          updatedAtMs: nowMs,
        });
      }
    }

    if (reclaimedDcu > 0) {
      quota = {
        ...quota,
        reservedDcu: Math.max(0, quota.reservedDcu - reclaimedDcu),
        reservedSubscriptionDcu: Math.max(
          0,
          (quota.reservedSubscriptionDcu ?? quota.reservedDcu) - reclaimedSubDcu,
        ),
        reservedTopupDcu: Math.max(0, (quota.reservedTopupDcu ?? 0) - reclaimedTopupDcu),
        reservedReasoningDcu: Math.max(
          0,
          (quota.reservedReasoningDcu ?? 0) - reclaimedReasoningDcu,
        ),
      };
    }

    const effectiveQuotaForEval: RollingQuotaLedgerRow =
      input.isTopupAllowed === false
        ? { ...quota, topupDcu: 0, reservedTopupDcu: 0 }
        : quota;

    const evaluation = evaluateRollingQuotaReservation(effectiveQuotaForEval, {
      costDcu: input.estimatedDcu,
      isReasoning: input.isDeepReasoning,
    });

    let reservedDcu = input.estimatedDcu;
    let downgradedToFast = false;
    let activeEval = evaluation;

    if (!evaluation.allowed) {
      if (input.isDeepReasoning && evaluation.reason === "reasoning_cap_reached") {
        const fastCost =
          input.fastFallbackDcu ?? ECONOMIC_GUARDRAIL_V1.fastAgentTurnMax16k3Steps;
        const fastEval = evaluateRollingQuotaReservation(effectiveQuotaForEval, {
          costDcu: fastCost,
          isReasoning: false,
        });
        if (!fastEval.allowed) {
          await backend.saveQuotaRow(quota);
          throw new DcuQuotaExceededError("Insufficient dCU quota for fast fallback", fastEval);
        }
        reservedDcu = fastCost;
        downgradedToFast = true;
        activeEval = fastEval;
      } else {
        await backend.saveQuotaRow(quota);
        throw new DcuQuotaExceededError("Insufficient dCU quota", evaluation);
      }
    }

    const usesTopupExemption = activeEval.usesTopupExemption;
    const prevReservedSub =
      quota.reservedSubscriptionDcu ??
      Math.max(0, quota.reservedDcu - (quota.reservedTopupDcu ?? 0));
    const prevReservedTopup = quota.reservedTopupDcu ?? 0;
    const prevReservedReasoning = quota.reservedReasoningDcu ?? 0;

    const reservationId = randomUUID();
    const nextQuota: RollingQuotaLedgerRow = {
      ...quota,
      reservedDcu: quota.reservedDcu + reservedDcu,
      reservedSubscriptionDcu: prevReservedSub + activeEval.reservedFromSubscriptionDcu,
      reservedTopupDcu: prevReservedTopup + activeEval.reservedFromTopupDcu,
      reservedReasoningDcu: prevReservedReasoning + activeEval.reservedSubscriptionReasoningDcu,
    };
    await backend.saveQuotaRow(nextQuota);
    await backend.upsertReservation({
      reservationId,
      workspaceId: scope.workspaceId,
      cycleStartUtc: nextQuota.cycleStartUtc,
      requestId: input.requestId,
      reservedDcu,
      reservedFromSubscriptionDcu: activeEval.reservedFromSubscriptionDcu,
      reservedFromTopupDcu: activeEval.reservedFromTopupDcu,
      reservedSubscriptionReasoningDcu: activeEval.reservedSubscriptionReasoningDcu,
      settledDcu: null,
      isDeepReasoning: input.isDeepReasoning && !downgradedToFast,
      downgradedToFast,
      usesTopupExemption,
      state: "reserved",
      createdAtMs: nowMs,
      updatedAtMs: nowMs,
    });

    return {
      reservationId,
      reservedDcu,
      downgradedToFast,
      usesTopupExemption,
      recoveredZombies,
      ...(downgradedToFast ? { honestDowngradeNotice: HONEST_FAST_DOWNGRADE_NOTICE_ZH } : {}),
    };
  });
}

/**
 * Idempotently settles or refunds (`actualDcu = 0`) a reservation.
 */
export async function settleDcuReservation(
  backend: DcuLedgerStateBackend,
  scope: Pick<OpeningScope, "workspaceId">,
  input: SettleDcuInput,
): Promise<SettleDcuOutput> {
  return runWithWorkspaceLock(backend, scope.workspaceId, async () => {
    const nowMs = input.nowMs ?? Date.now();
    if (!Number.isInteger(input.actualDcu) || input.actualDcu < 0) {
      throw new RangeError("actualDcu must be a non-negative integer");
    }

    const record = await backend.findReservationById(scope.workspaceId, input.reservationId);
    if (!record) {
      throw new Error(`Reservation ${input.reservationId} not found in workspace`);
    }

    if (record.state === "settled" || record.state === "released") {
      const settled = record.settledDcu ?? 0;
      return {
        settled: true,
        actualDcu: settled,
        refundedDcu: Math.max(0, record.reservedDcu - settled),
        replayed: true,
      };
    }

    const quota = await backend.getQuotaRow(scope.workspaceId, record.cycleStartUtc);
    const sameCycle = record.cycleStartUtc === quota.cycleStartUtc;
    const recSub =
      record.reservedFromSubscriptionDcu ?? (record.usesTopupExemption ? 0 : record.reservedDcu);
    const recTopup =
      record.reservedFromTopupDcu ?? (record.usesTopupExemption ? record.reservedDcu : 0);
    const recReasoning =
      record.reservedSubscriptionReasoningDcu ??
      (record.isDeepReasoning && !record.usesTopupExemption ? record.reservedDcu : 0);

    const nextReserved = sameCycle
      ? Math.max(0, quota.reservedDcu - record.reservedDcu)
      : quota.reservedDcu;
    const nextReservedSub = sameCycle
      ? Math.max(0, (quota.reservedSubscriptionDcu ?? quota.reservedDcu) - recSub)
      : (quota.reservedSubscriptionDcu ?? 0);
    const nextReservedTopup = sameCycle
      ? Math.max(0, (quota.reservedTopupDcu ?? 0) - recTopup)
      : (quota.reservedTopupDcu ?? 0);
    const nextReservedReasoning = sameCycle
      ? Math.max(0, (quota.reservedReasoningDcu ?? 0) - recReasoning)
      : (quota.reservedReasoningDcu ?? 0);

    if (input.actualDcu === 0) {
      await backend.saveQuotaRow({
        ...quota,
        reservedDcu: nextReserved,
        reservedSubscriptionDcu: nextReservedSub,
        reservedTopupDcu: nextReservedTopup,
        reservedReasoningDcu: nextReservedReasoning,
      });
      await backend.upsertReservation({
        ...record,
        state: "released",
        settledDcu: 0,
        releaseReason: input.reason ?? "refunded_zero_dcu",
        updatedAtMs: nowMs,
      });
      return {
        settled: true,
        actualDcu: 0,
        refundedDcu: record.reservedDcu,
        replayed: false,
      };
    }

    let nextUsedDcu = quota.usedDcu;
    let nextUsedReasoningDcu = quota.usedReasoningDcu;
    let nextTopupDcu = quota.topupDcu;

    if (record.isDeepReasoning) {
      const subscriptionReasoningCap = Math.floor(
        quota.limitDcu * ECONOMIC_GUARDRAIL_V1.maxReasoningShareRatio,
      );
      const subscriptionRemaining = Math.max(0, quota.limitDcu - quota.usedDcu);
      const subReasoningAvail = Math.min(
        subscriptionRemaining,
        Math.max(0, subscriptionReasoningCap - quota.usedReasoningDcu),
      );
      const fromSubscriptionReasoning = Math.min(input.actualDcu, subReasoningAvail);
      const fromTopupExemption = input.actualDcu - fromSubscriptionReasoning;

      nextUsedDcu += fromSubscriptionReasoning;
      nextUsedReasoningDcu += fromSubscriptionReasoning;
      nextTopupDcu = Math.max(0, quota.topupDcu - fromTopupExemption);
    } else {
      const subscriptionRemaining = Math.max(0, quota.limitDcu - quota.usedDcu);
      const fromSubscription = Math.min(input.actualDcu, subscriptionRemaining);
      const fromTopupOverflow = input.actualDcu - fromSubscription;

      nextUsedDcu += fromSubscription;
      nextTopupDcu = Math.max(0, quota.topupDcu - fromTopupOverflow);
    }

    await backend.saveQuotaRow({
      ...quota,
      usedDcu: nextUsedDcu,
      reservedDcu: nextReserved,
      reservedSubscriptionDcu: nextReservedSub,
      reservedTopupDcu: nextReservedTopup,
      reservedReasoningDcu: nextReservedReasoning,
      usedReasoningDcu: nextUsedReasoningDcu,
      topupDcu: nextTopupDcu,
    });

    await backend.upsertReservation({
      ...record,
      state: "settled",
      settledDcu: input.actualDcu,
      updatedAtMs: nowMs,
    });

    return {
      settled: true,
      actualDcu: input.actualDcu,
      refundedDcu: Math.max(0, record.reservedDcu - input.actualDcu),
      replayed: false,
    };
  });
}

export function isRefundableUpstreamFailure(error: unknown): boolean {
  if (error instanceof UpstreamTimeoutError) return true;
  if (!error || typeof error !== "object") return false;
  const record = error as Record<string, unknown>;
  if (record.code === "UPSTREAM_TIMEOUT" || record.name === "UpstreamTimeoutError") {
    return true;
  }
  const status =
    typeof record.status === "number"
      ? record.status
      : typeof record.statusCode === "number"
        ? record.statusCode
        : undefined;
  if (status !== undefined && status >= 500 && status <= 599) {
    return true;
  }
  if (typeof record.code === "string" && /^HTTP_5\d\d$|^UPSTREAM_5\d\d$/u.test(record.code)) {
    return true;
  }
  return false;
}

/**
 * Enforces hard upstream timeouts (`12s TTFT` and `45s total` by default from
 * `ECONOMIC_GUARDRAIL_V1`) via an AbortSignal.
 */
export async function withUpstreamTimeouts<T>(
  operation: (ctx: { signal: AbortSignal; markFirstToken: () => void }) => Promise<T>,
  options?: {
    ttftTimeoutMs?: number;
    totalTimeoutMs?: number;
    parentSignal?: AbortSignal;
  },
): Promise<T> {
  const ttftTimeoutMs = options?.ttftTimeoutMs ?? ECONOMIC_GUARDRAIL_V1.upstreamTtftTimeoutMs;
  const totalTimeoutMs = options?.totalTimeoutMs ?? ECONOMIC_GUARDRAIL_V1.upstreamTotalTimeoutMs;

  if (options?.parentSignal?.aborted) {
    throw options.parentSignal.reason ?? new Error("Aborted");
  }

  const controller = new AbortController();
  let ttftTimer: ReturnType<typeof setTimeout> | undefined;
  let totalTimer: ReturnType<typeof setTimeout> | undefined;
  let firstTokenReceived = false;

  const onParentAbort = () => {
    controller.abort(options?.parentSignal?.reason ?? new Error("Parent signal aborted"));
  };
  options?.parentSignal?.addEventListener("abort", onParentAbort, { once: true });

  const markFirstToken = () => {
    if (firstTokenReceived) return;
    firstTokenReceived = true;
    if (ttftTimer !== undefined) {
      clearTimeout(ttftTimer);
      ttftTimer = undefined;
    }
  };

  const timeoutRace = new Promise<never>((_, reject) => {
    ttftTimer = setTimeout(() => {
      if (!firstTokenReceived) {
        const err = new UpstreamTimeoutError("ttft", ttftTimeoutMs);
        controller.abort(err);
        reject(err);
      }
    }, ttftTimeoutMs);

    totalTimer = setTimeout(() => {
      const err = new UpstreamTimeoutError("total", totalTimeoutMs);
      controller.abort(err);
      reject(err);
    }, totalTimeoutMs);
  });

  try {
    return await Promise.race([
      operation({ signal: controller.signal, markFirstToken }),
      timeoutRace,
    ]);
  } finally {
    if (ttftTimer !== undefined) clearTimeout(ttftTimer);
    if (totalTimer !== undefined) clearTimeout(totalTimer);
    options?.parentSignal?.removeEventListener("abort", onParentAbort);
  }
}

/**
 * Executes an upstream call backed by a `dCU` reservation and automatically refunds
 * (`actualDcu = 0`) on upstream `5xx` or `12s TTFT / 45s total` timeout.
 */
export async function executeWithDcuGuardrail<T>(
  backend: DcuLedgerStateBackend,
  scope: Pick<OpeningScope, "workspaceId">,
  reserveInput: ReserveDcuInput,
  call: (ctx: {
    signal: AbortSignal;
    markFirstToken: () => void;
    reservation: ReserveDcuOutput;
  }) => Promise<{ value: T; actualDcu?: number }>,
  timeoutOptions?: {
    ttftTimeoutMs?: number;
    totalTimeoutMs?: number;
    parentSignal?: AbortSignal;
  },
): Promise<{ value: T; reservation: ReserveDcuOutput; settlement: SettleDcuOutput }> {
  const reservation = await reserveDcuWithZombieSweep(backend, scope, reserveInput);
  try {
    const outcome = await withUpstreamTimeouts(
      ({ signal, markFirstToken }) => call({ signal, markFirstToken, reservation }),
      timeoutOptions,
    );
    const settlement = await settleDcuReservation(backend, scope, {
      reservationId: reservation.reservationId,
      actualDcu: outcome.actualDcu ?? reservation.reservedDcu,
      nowMs: reserveInput.nowMs,
    });
    return { value: outcome.value, reservation, settlement };
  } catch (error) {
    if (isRefundableUpstreamFailure(error)) {
      await settleDcuReservation(backend, scope, {
        reservationId: reservation.reservationId,
        actualDcu: 0,
        reason: error instanceof UpstreamTimeoutError ? `timeout_${error.phase}` : "upstream_5xx",
        nowMs: reserveInput.nowMs,
      });
    }
    throw error;
  }
}

export type ResolveSha256CacheTierInput = {
  workspaceId: string;
  sha256: string;
  officialAttestation?: {
    kind: TierGOfficialSourceKind;
    signatureVerified: boolean;
  } | null;
  officialAllowlist?: ReadonlyMap<string, TierGOfficialSourceKind>;
};

export type ResolvedSha256CacheRoute = {
  descriptor: TwoTierSha256CacheDescriptor;
  cacheKey: string;
  chargeDcuOnHit: number;
};

/**
 * Physically separates `tier_g_official_readonly` (only signed/allowlisted official
 * `arXiv`, `CC-BY`, or built-in dual examples at `0 dCU`) from `tier_w_workspace_private`
 * (`workspaceId + sha256`, strictly scoped to the owning workspace with zero cross-tenant hints).
 */
export function resolveSha256CacheTier(
  input: ResolveSha256CacheTierInput,
): ResolvedSha256CacheRoute {
  const normalizedSha = input.sha256.trim().toLowerCase();

  let verifiedOfficialKind: TierGOfficialSourceKind | null = null;
  if (input.officialAttestation?.signatureVerified === true) {
    const parsedKind = tierGOfficialSourceKindSchema.safeParse(input.officialAttestation.kind);
    if (parsedKind.success) {
      if (!input.officialAllowlist || input.officialAllowlist.get(normalizedSha) === parsedKind.data) {
        verifiedOfficialKind = parsedKind.data;
      }
    }
  } else if (!input.officialAttestation && input.officialAllowlist?.has(normalizedSha)) {
    verifiedOfficialKind = input.officialAllowlist.get(normalizedSha) ?? null;
  }

  if (verifiedOfficialKind) {
    const descriptor: TwoTierSha256CacheDescriptor = {
      tier: "tier_g_official_readonly",
      sha256: normalizedSha,
      officialSourceKind: verifiedOfficialKind,
      chargeDcu: 0,
    };
    return {
      descriptor,
      cacheKey: buildTwoTierSha256CacheKey(descriptor),
      chargeDcuOnHit: 0,
    };
  }

  const descriptor: TwoTierSha256CacheDescriptor = {
    tier: "tier_w_workspace_private",
    workspaceId: input.workspaceId,
    sha256: normalizedSha,
    allowCrossTenantEcho: false,
  };
  return {
    descriptor,
    cacheKey: buildTwoTierSha256CacheKey(descriptor),
    chargeDcuOnHit: 0,
  };
}

/**
 * Workspace-isolated two-tier SHA-256 cache store that physically prevents cross-tenant
 * private PDF reuse or side-channel existence hints.
 */
export function createTwoTierSha256Cache<T>(
  officialAllowlist: ReadonlyMap<string, TierGOfficialSourceKind> = new Map(),
) {
  const storage = new Map<string, T>();

  return {
    putOfficial(sha256: string, kind: TierGOfficialSourceKind, payload: T): string {
      const route = resolveSha256CacheTier({
        workspaceId: "00000000-0000-4000-8000-000000000000",
        sha256,
        officialAttestation: { kind, signatureVerified: true },
        officialAllowlist: officialAllowlist.size ? officialAllowlist : undefined,
      });
      if (route.descriptor.tier !== "tier_g_official_readonly") {
        throw new Error("Refusing to store unverified entry in Tier-G cache");
      }
      storage.set(route.cacheKey, payload);
      return route.cacheKey;
    },

    putWorkspacePrivate(workspaceId: string, sha256: string, payload: T): string {
      const route = resolveSha256CacheTier({ workspaceId, sha256 });
      storage.set(route.cacheKey, payload);
      return route.cacheKey;
    },

    lookup(input: ResolveSha256CacheTierInput): {
      hit: boolean;
      tier: TwoTierSha256CacheDescriptor["tier"];
      cacheKey: string;
      chargeDcu: number;
      value?: T;
    } {
      const route = resolveSha256CacheTier({
        ...input,
        officialAllowlist: input.officialAllowlist ?? (officialAllowlist.size ? officialAllowlist : undefined),
      });
      if (!storage.has(route.cacheKey)) {
        // Strictly return a clean miss with zero indication of whether another workspace has the same sha256.
        return {
          hit: false,
          tier: route.descriptor.tier,
          cacheKey: route.cacheKey,
          chargeDcu: 0,
        };
      }
      return {
        hit: true,
        tier: route.descriptor.tier,
        cacheKey: route.cacheKey,
        chargeDcu: 0,
        value: storage.get(route.cacheKey),
      };
    },
  };
}
