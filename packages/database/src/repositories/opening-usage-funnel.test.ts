import type { Sql } from "postgres";
import { expect, it, vi } from "vitest";
import { readOpeningUsageFunnel, USAGE_FUNNEL_OBSERVATION_BATCH_SIZE } from "./opening-usage-funnel";

const scope = { workspaceId: "00000000-0000-4000-8000-000000000001", ownerUserId: "00000000-0000-4000-8000-000000000002" };
const courseId = "00000000-0000-4000-8000-000000000010";
const sharedProblemId = "00000000-0000-4000-8000-000000000020";
const sharedItemVersionId = "00000000-0000-4000-8000-000000000030";
const activeSourceId = "00000000-0000-4000-8000-000000000040";
const excludedSourceId = "00000000-0000-4000-8000-000000000041";
const now = new Date("2026-03-09T12:00:00Z");

function deterministicEval(observationId: string, attemptId: string, decision: "correct" | "incorrect") {
  return {
    evaluatorVersion: "matrix-exact-v1",
    specVersion: "matrix-arithmetic-v1",
    observationId,
    attemptId,
    problemId: sharedProblemId,
    itemVersionId: sharedItemVersionId,
    requirementKey: "matrix-rank",
    decision,
    outcome: decision,
    reasonCodes: [decision === "correct" ? "exact_match" : "value_mismatch"],
    evaluatedAt: "2026-03-08T12:00:00.000Z",
  };
}

function observationRow(id: string, extra: Record<string, unknown> = {}) {
  const attemptId = (extra.attempt_id as string | undefined) ?? id;
  return {
    id,
    cohort_root_id: id,
    root_observation_id: null,
    workspace_id: scope.workspaceId,
    owner_user_id: scope.ownerUserId,
    session_id: "00000000-0000-4000-8000-000000000050",
    course_id: courseId,
    attempt_id: attemptId,
    problem_id: sharedProblemId,
    item_version_id: sharedItemVersionId,
    requirement_key: "matrix-rank",
    skill_label: "fractions",
    answer: "[2,3]",
    assistance: "independent",
    outcome: "correct",
    verdict_source: "deterministic",
    source_ids: [activeSourceId],
    source_versions: { [activeSourceId]: 1 },
    reference_source_id: null,
    reference_check: null,
    server_evaluation: deterministicEval(id, attemptId, "correct"),
    ai_evaluation: null,
    occurred_at: new Date("2026-03-08T12:00:00Z"),
    submitted_at: new Date("2026-03-08T12:00:00Z"),
    ...extra,
  };
}

function readDatabase(options: {
  counts?: Record<string, number>;
  pages?: Record<string, unknown>[][];
  excludedSourceIds?: string[];
} = {}) {
  const pages = options.pages ?? [[]];
  const excludedSet = new Set(options.excludedSourceIds ?? []);
  const allRows = pages.flat();
  const query = vi.fn(async (parts: TemplateStringsArray, ...parameters: unknown[]) => {
    const statement = parts.join("?");
    if (statement.includes("FROM workspaces w") && !statement.includes("opening_sources")) {
      return [{ planning_settings: { timeZone: "America/Los_Angeles" } }];
    }
    if (statement.includes("FROM opening_learning_observations root")) {
      if (!statement.includes("root.id>?")) return pages[0] ?? [];
      const cursor = String(parameters[4]);
      const idx = pages.findIndex(page => page.length && String(page[page.length - 1]!.cohort_root_id) === cursor);
      return idx >= 0 ? (pages[idx + 1] ?? []) : [];
    }
    if (statement.includes("SELECT id,root_observation_id,source_ids")) {
      const requestedRoots = new Set([...(parameters[2] as string[]), ...(parameters[5] as string[])]);
      return allRows.filter(row => requestedRoots.has(String(row.root_observation_id ?? row.id)));
    }
    if (statement.includes("FROM opening_privacy_exclusions")) {
      const requestedSources = parameters[1] as string[];
      return requestedSources.filter(id => excludedSet.has(id)).map(source_id => ({ source_id }));
    }
    if (statement.includes("FROM opening_sources")) {
      return [{
        uploaded: 0, ready: 0, failed: 0, active: 0, user_turns: 0, assistant_turns: 0,
        created: 0, completed: 0,
        queued: 0, running: 0, succeeded: 0, jobs_failed: 0, cancelled: 0, outcome_unknown: 0,
        ...options.counts,
      }];
    }
    return [];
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

it("reads one scoped snapshot using workspace calendar bounds across DST without querying mutable eligibility cache", async () => {
  const db = readDatabase();
  const from = new Date("2026-03-08T08:00:00Z");
  const report = await readOpeningUsageFunnel(db.sql, scope, { days: 2, now });
  expect(db.begin).toHaveBeenCalledExactlyOnceWith("isolation level repeatable read read only", expect.any(Function));
  for (const [parts, ...parameters] of db.query.mock.calls) {
    const sqlText = parts.join("?");
    expect(sqlText).not.toMatch(/\b(INSERT|UPDATE|DELETE|FOR UPDATE)\b/i);
    expect(sqlText).not.toContain("opening_learning_eligibility");
    expect(parameters).toEqual(expect.arrayContaining([scope.workspaceId, scope.ownerUserId]));
  }
  expect(db.query.mock.calls[1]?.slice(1)).toEqual(expect.arrayContaining([from, now]));
  expect(db.query.mock.calls[2]?.slice(1)).toEqual(expect.arrayContaining([from, now]));
  expect(report).toMatchObject({ asOf: now.toISOString(), windowStart: from.toISOString(), timeZone: "America/Los_Angeles" });
  expect(report.derived).toEqual({ sourceReadyRate: null, activityCompletionRate: null, verifiedCorrectRate: null, jobSuccessRate: null });
});

it("evaluates live eligibility with the real reader and excludes privacy-excluded observations from counts and rate", async () => {
  const idCorrect = "10000000-0000-4000-8000-000000000001";
  const idIncorrect = "10000000-0000-4000-8000-000000000002";
  const idSelfReport = "10000000-0000-4000-8000-000000000003";
  const idPrivacyExcluded = "10000000-0000-4000-8000-000000000004";
  const heads = [
    observationRow(idCorrect),
    observationRow(idIncorrect, { outcome: "incorrect", server_evaluation: deterministicEval(idIncorrect, idIncorrect, "incorrect") }),
    observationRow(idSelfReport, { verdict_source: "self_report", server_evaluation: null }),
    observationRow(idPrivacyExcluded, { source_ids: [excludedSourceId], source_versions: { [excludedSourceId]: 1 } }),
  ];

  const db = readDatabase({
    counts: {
      uploaded: 8, ready: 5, failed: 2, active: 3, user_turns: 6, assistant_turns: 4,
      created: 4, completed: 3,
      queued: 2, running: 1, succeeded: 4, jobs_failed: 1, cancelled: 1, outcome_unknown: 1,
    },
    pages: [heads],
    excludedSourceIds: [excludedSourceId],
  });

  const report = await readOpeningUsageFunnel(db.sql, scope, { now });
  expect(report).toEqual({
    asOf: now.toISOString(),
    windowStart: "2026-03-03T08:00:00.000Z",
    windowDays: 7,
    timeZone: "America/Los_Angeles",
    sources: { uploaded: 8, ready: 5, failed: 2 },
    conversations: { active: 3 },
    turns: { user: 6, assistant: 4 },
    activities: { created: 4, completed: 3 },
    observations: { submissions: 3, verifiedCorrect: 1, unverified: 1 },
    jobs: { queued: 2, running: 1, succeeded: 4, failed: 1, cancelled: 1, outcome_unknown: 1 },
    derived: {
      sourceReadyRate: 0.625,
      activityCompletionRate: 0.75,
      verifiedCorrectRate: 1 / 3,
      jobSuccessRate: 0.4,
    },
  });
});

it("handles repeated reference-checked attempts on one problem across page boundaries in linear O(N) per-page queries", async () => {
  const makeId = (n: number) => `20000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
  // 200 deterministic verified-correct attempts on the same sharedProblemId in page 1,
  // plus 5 reference-checked learner attempts on that exact same sharedProblemId in page 2.
  const page1 = Array.from({ length: USAGE_FUNNEL_OBSERVATION_BATCH_SIZE }, (_, idx) => observationRow(makeId(idx + 1)));
  const page2 = Array.from({ length: 5 }, (_, idx) => {
    const id = makeId(USAGE_FUNNEL_OBSERVATION_BATCH_SIZE + idx + 1);
    return observationRow(id, {
      verdict_source: "reference_checked",
      server_evaluation: null,
      reference_source_id: activeSourceId,
      reference_check: { referenceId: activeSourceId, method: "learner_self_compare", scope: "whole_answer" },
    });
  });

  const db = readDatabase({ pages: [page1, page2] });
  const report = await readOpeningUsageFunnel(db.sql, scope, { days: 90, now });

  expect(db.begin).toHaveBeenCalledOnce();
  const statements = db.query.mock.calls.map(([parts]) => parts.join("?"));
  // Never queries problem-wide history, help exposures, or COALESCE chain scans.
  expect(statements.some(sql => sql.includes("problem_id =ANY") || sql.includes("problem_id=ANY"))).toBe(false);
  expect(statements.some(sql => sql.includes("opening_help_exposures"))).toBe(false);
  // Exact total query bound: 1 workspace + 1 aggregate counts + 2 observation pages + 2 indexed chain reads + 2 privacy reads = 8.
  expect(db.query).toHaveBeenCalledTimes(8);
  const chainCalls = db.query.mock.calls.filter(([parts]) => parts.join("?").includes("SELECT id,root_observation_id,source_ids"));
  const privacyCalls = db.query.mock.calls.filter(([parts]) => parts.join("?").includes("FROM opening_privacy_exclusions"));
  expect(chainCalls).toHaveLength(2);
  expect(privacyCalls).toHaveLength(2);
  for (const [parts] of chainCalls) {
    const sqlText = parts.join("?");
    expect(sqlText).toContain("root_observation_id=ANY");
    expect(sqlText).toContain("root_observation_id IS NULL AND id=ANY");
    expect(sqlText).not.toContain("COALESCE(root_observation_id,id)=ANY");
  }
  expect((chainCalls[0]?.[3] as string[])).toHaveLength(USAGE_FUNNEL_OBSERVATION_BATCH_SIZE);
  expect((chainCalls[1]?.[3] as string[])).toHaveLength(5);

  expect(report.observations).toEqual({
    submissions: USAGE_FUNNEL_OBSERVATION_BATCH_SIZE + 5,
    verifiedCorrect: USAGE_FUNNEL_OBSERVATION_BATCH_SIZE,
    unverified: 5,
  });
  expect(report.derived.verifiedCorrectRate).toBe(USAGE_FUNNEL_OBSERVATION_BATCH_SIZE / (USAGE_FUNNEL_OBSERVATION_BATCH_SIZE + 5));
});
