import { describe, expect, it } from "vitest";
import type { Sql, TransactionSql } from "postgres";
import { createOpeningMonthlyFirewallRepository, resolveLedgerRowBucket } from "./opening-monthly-firewall";

type MockReservationRow = {
  id: string;
  request_id: string;
  workspace_id: string;
  parent_interaction_id: string | null;
  purpose: string;
  amount_cents: number;
  pending_reconcile_cents: number;
  state: "reserved" | "completed" | "released";
  release_reason: "not_sent" | "cancelled" | null;
  outcome_unknown_at: Date | null;
  created_at: Date;
};

function createStatefulFirewallMockSql(seed: {
  now: Date | (() => Date);
  workspaces: ReadonlyArray<{ id: string; owner_user_id: string }>;
  reservations?: MockReservationRow[];
}) {
  const reservations: MockReservationRow[] = [...(seed.reservations ?? [])];
  const parentBudgets = new Map<string, { id: string; budget_cents: number; max_provider_calls: number }>();
  const advisoryQueues = new Map<string, Promise<void>>();
  const stepOrder: string[] = [];
  const readNow = () => (typeof seed.now === "function" ? seed.now() : seed.now);

  async function acquireAdvisoryLock(key: string): Promise<() => void> {
    const prev = advisoryQueues.get(key) ?? Promise.resolve();
    let release!: () => void;
    const current = new Promise<void>((resolve) => {
      release = resolve;
    });
    const tail = prev.then(() => current);
    advisoryQueues.set(key, tail);
    await prev;
    return () => {
      release();
      if (advisoryQueues.get(key) === tail) advisoryQueues.delete(key);
    };
  }

  function makeTx(heldReleases: Array<() => void>): TransactionSql {
    const exec = async (strings: TemplateStringsArray, ...values: unknown[]) => {
      const q = strings.join("$").replace(/\s+/g, " ").trim();
      if (q.includes("clock_timestamp()")) return [{ instant: new Date(readNow()) }];
      if (q.includes("pg_advisory_xact_lock(hashtext('v23_mfw')")) {
        const lockKey = String(values[0]);
        stepOrder.push("advisory_lock");
        const release = await acquireAdvisoryLock(`v23_mfw:${lockKey}`);
        heldReleases.push(release);
        return [{ pg_advisory_xact_lock: "" }];
      }
      if (q.includes("SELECT id FROM workspaces") && q.includes("FOR UPDATE")) {
        stepOrder.push("workspace_for_update");
        const [wsId, ownerId] = [String(values[0]), String(values[1])];
        return seed.workspaces.filter((w) => w.id === wsId && w.owner_user_id === ownerId);
      }
      if (q.includes("SELECT id, parent_interaction_id FROM opening_budget_reservations")) {
        const [wsId, reqId] = [String(values[0]), String(values[1])];
        const hit = reservations.find((r) => r.workspace_id === wsId && r.request_id === reqId);
        return hit ? [{ id: hit.id, parent_interaction_id: hit.parent_interaction_id }] : [];
      }
      if (q.includes("GROUP BY r.parent_interaction_id, r.purpose")) {
        const [solvePurposes, dayStart, nextDayStart, ownerId, monthStart, nextMonthStart] = values as [
          string[], Date, Date, string, Date, Date,
        ];
        const ownedWs = new Set(seed.workspaces.filter((w) => w.owner_user_id === ownerId).map((w) => w.id));
        const grouped = new Map<string, {
          parent_interaction_id: string | null; purpose: string; committed_fen: number; blind_solve_today: number;
        }>();
        for (const r of reservations) {
          if (!ownedWs.has(r.workspace_id)) continue;
          if (r.created_at < monthStart || r.created_at >= nextMonthStart) continue;
          const fen =
            r.state !== "released" || r.outcome_unknown_at !== null
              ? Math.max(r.amount_cents, r.pending_reconcile_cents ?? 0)
              : (r.pending_reconcile_cents ?? 0) > 0
                ? r.pending_reconcile_cents
                : 0;
          const countsAsSolve =
            solvePurposes.includes(r.purpose)
            && r.created_at >= dayStart
            && r.created_at < nextDayStart
            && !(
              r.state === "released"
              && (r.release_reason === "not_sent" || r.release_reason === "cancelled")
              && r.outcome_unknown_at === null
              && (r.pending_reconcile_cents ?? 0) === 0
            );
          const key = `${r.parent_interaction_id ?? ""}::${r.purpose}`;
          const prev = grouped.get(key) ?? {
            parent_interaction_id: r.parent_interaction_id,
            purpose: r.purpose,
            committed_fen: 0,
            blind_solve_today: 0,
          };
          prev.committed_fen += fen;
          if (countsAsSolve) prev.blind_solve_today += 1;
          grouped.set(key, prev);
        }
        return [...grouped.values()];
      }
      if (q.includes("INSERT INTO opening_parent_interaction_budgets")) {
        stepOrder.push("parent_budget_upsert");
        const [wsId, id, budgetCents, maxCalls] = [String(values[0]), String(values[1]), Number(values[2]), Number(values[3])];
        const k = `${wsId}::${id}`;
        const prev = parentBudgets.get(k);
        const next = prev
          ? { id, budget_cents: Math.min(prev.budget_cents, budgetCents), max_provider_calls: Math.min(prev.max_provider_calls, maxCalls) }
          : { id, budget_cents: budgetCents, max_provider_calls: maxCalls };
        parentBudgets.set(k, next);
        return [next];
      }
      if (q.includes("WRITE_RESERVATION")) {
        const row = values[0] as MockReservationRow;
        const existing = reservations.find((r) => r.workspace_id === row.workspace_id && r.request_id === row.request_id);
        if (!existing) reservations.push(row);
        return [{ id: existing?.id ?? row.id }];
      }
      throw new Error(`Unexpected SQL: ${q}`);
    };
    const tx = Object.assign(exec, {
      savepoint: async (cb: (sp: TransactionSql) => Promise<unknown>) => cb(tx),
    }) as unknown as TransactionSql;
    return tx;
  }

  const sql = {
    begin: async <T>(cb: (tx: TransactionSql) => Promise<T>): Promise<T> => {
      const held: Array<() => void> = [];
      try {
        return await cb(makeTx(held));
      } finally {
        while (held.length) held.pop()!();
      }
    },
  } as unknown as Sql;

  return { sql, reservations, parentBudgets, stepOrder };
}

describe("V23.2 PG cross-workspace monthly three-bucket firewall repository", () => {
  const payer = "750c3422-8727-4421-a062-b5af614999a1";
  const wsA = "11111111-1111-4111-8111-111111111111";
  const wsB = "22222222-2222-4222-8222-222222222222";
  const now = new Date("2026-12-31T16:05:00.000Z");

  it("enforces deadlock-free lock order, serializes 4th daily solve across workspaces, and allows idempotent replay of the 4th solve after cap is full", async () => {
    const mock = createStatefulFirewallMockSql({
      now,
      workspaces: [
        { id: wsA, owner_user_id: payer },
        { id: wsB, owner_user_id: payer },
      ],
      reservations: [1, 2, 3].map((i) => ({
        id: `res-seed-${i}`,
        request_id: `req-seed-${i}`,
        workspace_id: i % 2 === 0 ? wsB : wsA,
        parent_interaction_id: null,
        purpose: "teaching-solve",
        amount_cents: 0,
        pending_reconcile_cents: 0,
        state: "completed",
        release_reason: null,
        outcome_unknown_at: null,
        created_at: new Date("2026-12-31T16:01:00.000Z"),
      })),
    });
    const repo = createOpeningMonthlyFirewallRepository(mock.sql);

    const [rA, rB] = await Promise.all([
      repo.authorize(
        { workspaceId: wsA, ownerUserId: payer },
        {
          requestId: "req-4th-wsA",
          taskKey: "teaching.solve",
          funding: "product",
          fundingAuthorized: true,
          upperFen: 15,
          reserveInTx: async ({ tx, instant, parentBudget }) => {
            await tx`WRITE_RESERVATION ${{
              id: "res-4th-a",
              request_id: "req-4th-wsA",
              workspace_id: wsA,
              parent_interaction_id: parentBudget?.id ?? null,
              purpose: "teaching-solve",
              amount_cents: 15,
              pending_reconcile_cents: 0,
              state: "reserved",
              release_reason: null,
              outcome_unknown_at: null,
              created_at: instant,
            } as never}`;
            return "res-4th-a";
          },
        },
      ),
      repo.authorize(
        { workspaceId: wsB, ownerUserId: payer },
        {
          requestId: "req-5th-wsB",
          taskKey: "teaching.solve",
          funding: "byok",
          fundingAuthorized: true,
          upperFen: 15,
          reserveInTx: async ({ tx, instant }) => {
            await tx`WRITE_RESERVATION ${{
              id: "res-5th-b",
              request_id: "req-5th-wsB",
              workspace_id: wsB,
              parent_interaction_id: null,
              purpose: "teaching-solve",
              amount_cents: 0,
              pending_reconcile_cents: 0,
              state: "reserved",
              release_reason: null,
              outcome_unknown_at: null,
              created_at: instant,
            } as never}`;
            return "res-5th-b";
          },
        },
      ),
    ]);

    expect([rA, rB].filter((r) => r.kind === "admitted")).toHaveLength(1);
    const stopped = [rA, rB].find((r) => r.kind === "stopped")!;
    expect(stopped.decision).toEqual({ kind: "stop", reason: "blind_day_cap", fallback: "local_exact" });
    expect(mock.reservations).toHaveLength(4);

    // Deadlock-free order proof: workspace FOR UPDATE MUST happen BEFORE parent_budget_upsert
    const wsLockIdx = mock.stepOrder.indexOf("workspace_for_update");
    const parentUpsertIdx = mock.stepOrder.indexOf("parent_budget_upsert");
    expect(wsLockIdx).toBeGreaterThan(-1);
    expect(parentUpsertIdx).toBeGreaterThan(wsLockIdx);

    // Idempotent replay of the winning 4th solve MUST succeed as "replayed" even though daily cap (4) is now reached!
    const winnerWs = rA.kind === "admitted" ? wsA : wsB;
    const winnerReq = rA.kind === "admitted" ? "req-4th-wsA" : "req-5th-wsB";
    const replay = await repo.authorize(
      { workspaceId: winnerWs, ownerUserId: payer },
      {
        requestId: winnerReq,
        taskKey: "teaching.solve",
        funding: "product",
        fundingAuthorized: true,
        upperFen: 15,
        reserveInTx: async ({ replayed }) => {
          expect(replayed).toBe(true);
          return "replayed-receipt";
        },
      },
    );
    expect(replay.kind).toBe("replayed");
    if (replay.kind === "replayed") expect(replay.reservation).toBe("replayed-receipt");
  });

  it("blocks cross-workspace bucket arbitrage via inspectUsage and authorize", async () => {
    expect(resolveLedgerRowBucket("m:2027-01:u:abc:b:ingest", "custom")).toBe("ingest");
    const mock = createStatefulFirewallMockSql({
      now,
      workspaces: [
        { id: wsA, owner_user_id: payer },
        { id: wsB, owner_user_id: payer },
      ],
      reservations: [
        {
          id: "res-c1",
          request_id: "req-c1",
          workspace_id: wsA,
          parent_interaction_id: `m:2027-01:u:${payer}:b:companion`,
          purpose: "tutor",
          amount_cents: 195,
          pending_reconcile_cents: 0,
          state: "completed",
          release_reason: null,
          outcome_unknown_at: null,
          created_at: now,
        },
      ],
    });
    const repo = createOpeningMonthlyFirewallRepository(mock.sql);
    const snap = await repo.inspectUsage({ workspaceId: wsB, ownerUserId: payer });
    expect(snap.usage.productCommittedFen.companion).toBe(195);

    const blocked = await repo.authorize(
      { workspaceId: wsB, ownerUserId: payer },
      {
        requestId: "req-over-companion",
        taskKey: "tutor.explain",
        funding: "product",
        fundingAuthorized: true,
        upperFen: 6,
        reserveInTx: async () => "never",
      },
    );
    expect(blocked.kind).toBe("stopped");
    if (blocked.kind === "stopped") {
      expect(blocked.decision).toEqual({ kind: "stop", reason: "bucket_cap", fallback: "unavailable" });
    }
  });
});
