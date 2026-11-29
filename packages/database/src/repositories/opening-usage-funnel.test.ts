import type { Sql } from "postgres";
import { expect, it, vi } from "vitest";
import { readOpeningUsageFunnel } from "./opening-usage-funnel";

const scope = { workspaceId: "workspace", ownerUserId: "owner" };
const now = new Date("2026-03-09T12:00:00Z");

function readDatabase(counts: Record<string, number> = {}) {
  const query = vi.fn(async (parts: TemplateStringsArray, ..._parameters: unknown[]) => {
    const statement = parts.join("?");
    if (statement.includes("FROM workspaces w") && !statement.includes("opening_sources")) {
      return [{ planning_settings: { timeZone: "America/Los_Angeles" } }];
    }
    return [{ uploaded: 0, ready: 0, failed: 0, active: 0, user_turns: 0, assistant_turns: 0,
      created: 0, completed: 0, submissions: 0, verified_correct: 0, unverified: 0,
      queued: 0, running: 0, succeeded: 0, jobs_failed: 0, cancelled: 0, outcome_unknown: 0, ...counts }];
  });
  const begin = vi.fn(async (_mode: string, run: (tx: Sql) => unknown) => run(query as unknown as Sql));
  return { sql: { begin } as unknown as Sql, query, begin };
}

it.each([[undefined, 7], ["1", 1], ["90", 90]])("accepts days %s as a %i-day window", async (days, expected) => {
  const db = readDatabase();
  expect((await readOpeningUsageFunnel(db.sql, scope, { days, now })).windowDays).toBe(expected);
});

it.each(["0", "91", "1.2", "NaN", "Infinity", ""])("rejects days %j before opening a transaction", async days => {
  const db = readDatabase();
  await expect(readOpeningUsageFunnel(db.sql, scope, { days })).rejects.toMatchObject({ name: "ZodError" });
  expect(db.begin).not.toHaveBeenCalled();
});

it("rejects missing or foreign workspaces before aggregating usage", async () => {
  const db = readDatabase();
  db.query.mockResolvedValueOnce([]);
  await expect(readOpeningUsageFunnel(db.sql, scope)).rejects.toMatchObject({ code: "NOT_FOUND" });
  expect(db.query).toHaveBeenCalledTimes(1);
  expect(db.query.mock.calls[0]?.slice(1)).toEqual([scope.workspaceId, scope.ownerUserId]);
});

it("reads one scoped snapshot using workspace calendar bounds across DST", async () => {
  const db = readDatabase();
  const from = new Date("2026-03-08T08:00:00Z");
  const report = await readOpeningUsageFunnel(db.sql, scope, { days: 2, now });
  expect(db.begin).toHaveBeenCalledExactlyOnceWith("isolation level repeatable read read only", expect.any(Function));
  for (const [parts, ...parameters] of db.query.mock.calls) {
    expect(parts.join("?")).not.toMatch(/\b(INSERT|UPDATE|DELETE|FOR UPDATE)\b/i);
    expect(parameters).toEqual(expect.arrayContaining([scope.workspaceId, scope.ownerUserId]));
  }
  expect(db.query.mock.calls[1]?.slice(1)).toEqual(expect.arrayContaining([from, now]));
  expect(report).toMatchObject({ asOf: now.toISOString(), windowStart: from.toISOString(), timeZone: "America/Los_Angeles" });
  expect(report.derived).toEqual({ sourceReadyRate: null, activityCompletionRate: null, verifiedCorrectRate: null, jobSuccessRate: null });
});

it("maps SQL counts into the report and divides by the corresponding cohort sizes", async () => {
  const db = readDatabase({ uploaded: 8, ready: 5, failed: 2, active: 3, user_turns: 6, assistant_turns: 4,
    created: 4, completed: 3, submissions: 10, verified_correct: 4, unverified: 5,
    queued: 2, running: 1, succeeded: 4, jobs_failed: 1, cancelled: 1, outcome_unknown: 1 });
  const report = await readOpeningUsageFunnel(db.sql, scope, { now });
  expect(report).toEqual({ asOf: now.toISOString(), windowStart: "2026-03-03T08:00:00.000Z", windowDays: 7, timeZone: "America/Los_Angeles",
    sources: { uploaded: 8, ready: 5, failed: 2 }, conversations: { active: 3 }, turns: { user: 6, assistant: 4 },
    activities: { created: 4, completed: 3 }, observations: { submissions: 10, verifiedCorrect: 4, unverified: 5 },
    jobs: { queued: 2, running: 1, succeeded: 4, failed: 1, cancelled: 1, outcome_unknown: 1 },
    derived: { sourceReadyRate: 0.625, activityCompletionRate: 0.75, verifiedCorrectRate: 0.4, jobSuccessRate: 0.4 }
  });
});
