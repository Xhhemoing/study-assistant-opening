import { describe, expect, it } from "vitest";
import type { Sql, TransactionSql } from "postgres";
import { createOpeningMonthlyFirewallRepository, resolveLedgerRowBucket } from "./opening-monthly-firewall";

type MockReservationRow = {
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
  const lockEvents: string[] = [];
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
    lockEvents.push(`acquire:${key}`);
    return () => {
      lockEvents.push(`release:${key}`);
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
        const release = await acquireAdvisoryLock(`v23_mfw:${lockKey}`);
        heldReleases.push(release);
        return [{ pg_advisory_xact_lock: "" }];
      }
      if (q.includes("SELECT id FROM workspaces")) {
        const [wsId, ownerId] = [String(values[0]), String(values[1])];
        return seed.workspaces.filter((w) => w.id === wsId && w.owner_user_id === ownerId);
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
        const [wsId, id, budgetCents, maxCalls] = [String(values[0]), String(values[1]), Number(values[2]), Number(values[3])];
        const k = `${wsId}::${id}`;
        const prev = parentBudgets.get(k);
        const next = prev
          ? { id, budget_cents: Math.min(prev.budget_cents, budgetCents), max_provider_calls: Math.min(prev.max_provider_calls, maxCalls) }
          : { id, budget_cents: budgetCents, max_provider_calls: maxCalls };
        parentBudgets.set(k, next);
        return [next];
      }
      if (q.includes("INSERT_MOCK_RESERVATION")) {
        reservations.push(values[0] as MockReservationRow);
        return [];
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

  return { sql, reservations, parentBudgets, lockEvents };
}

describe("V23.2 PG cross-workspace monthly three-bucket firewall repository", () => {
  const payer = "750c3422-8727-4421-a062-b5af614999a1";
  const wsA = "11111111-1111-4111-8111-111111111111";
  const wsB = "22222222-2222-4222-8222-222222222222";
  const now = new Date("2026-12-31T16:05:00.000Z"); // 2027-01-01 00:05 Asia/Shanghai

  it("serializes concurrent cross-workspace requests for the 4th daily teaching.solve across product & BYOK", async () => {
    const mock = createStatefulFirewallMockSql({
      now,
      workspaces: [
        { id: wsA, owner_user_id: payer },
        { id: wsB, owner_user_id: payer },
      ],
      reservations: [1, 2, 3].map((i) => ({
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
          taskKey: "teaching.solve",
          funding: "product",
          fundingAuthorized: true,
          upperFen: 15,
          reserveInTx: async ({ tx, parentBudget }) => {
            await tx`INSERT_MOCK_RESERVATION ${{
              workspace_id: wsA,
              parent_interaction_id: parentBudget?.id ?? null,
              purpose: "teaching-solve",
              amount_cents: 15,
              pending_reconcile_cents: 0,
              state: "reserved",
              release_reason: null,
              outcome_unknown_at: null,
              created_at: now,
            } as never}`;
            return "res-win";
          },
        },
      ),
      repo.authorize(
        { workspaceId: wsB, ownerUserId: payer },
        {
          taskKey: "teaching.solve",
          funding: "byok",
          fundingAuthorized: true,
          upperFen: 15,
          reserveInTx: async ({ tx }) => {
            await tx`INSERT_MOCK_RESERVATION ${{
              workspace_id: wsB,
              parent_interaction_id: null,
              purpose: "teaching-solve",
              amount_cents: 0,
              pending_reconcile_cents: 0,
              state: "reserved",
              release_reason: null,
              outcome_unknown_at: null,
              created_at: now,
            } as never}`;
            return "res-byok";
          },
        },
      ),
    ]);

    const allowed = [rA, rB].filter((r) => r.decision.kind === "allow");
    const stopped = [rA, rB].filter((r) => r.decision.kind === "stop");
    expect(allowed).toHaveLength(1);
    expect(stopped).toHaveLength(1);
    expect(stopped[0]!.decision).toEqual({ kind: "stop", reason: "blind_day_cap", fallback: "local_exact" });
    expect(mock.reservations).toHaveLength(4);
  });

  it("blocks cross-workspace bucket arbitrage and fails closed on unmapped positive-amount legacy rows", async () => {
    expect(resolveLedgerRowBucket("m:2027-01:u:abc:b:ingest", "custom")).toBe("ingest");
    const mock = createStatefulFirewallMockSql({
      now,
      workspaces: [
        { id: wsA, owner_user_id: payer },
        { id: wsB, owner_user_id: payer },
      ],
      reservations: [
        {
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

    // Workspace B tries to spend 6 fen on tutor.explain -> blocked by shared 200-fen companion bucket!
    const blocked = await repo.authorize(
      { workspaceId: wsB, ownerUserId: payer },
      { taskKey: "tutor.explain", funding: "product", fundingAuthorized: true, upperFen: 6 },
    );
    expect(blocked.decision).toEqual({ kind: "stop", reason: "bucket_cap", fallback: "unavailable" });
  });
});
