import type { Sql } from "postgres";
import { beforeEach, expect, it, vi } from "vitest";
import { learningObservation, qualifiedInput } from "../../../domain/src/opening/learning-summary-fixtures";
import { readOpeningLearningEvidenceContexts, type OpeningEvidenceInput } from "./opening-learning-evidence-context";
import { readOpeningUsageFunnel, USAGE_FUNNEL_OBSERVATION_BATCH_SIZE } from "./opening-usage-funnel";

vi.mock("./opening-learning-evidence-context", () => ({ readOpeningLearningEvidenceContexts: vi.fn() }));

const scope = { workspaceId: "workspace", ownerUserId: "owner" };
const now = new Date("2026-03-09T12:00:00Z");

function observationRow(id: string, extra: Record<string, unknown> = {}) {
  return {
    id,
    cohort_root_id: id,
    workspace_id: scope.workspaceId,
    owner_user_id: scope.ownerUserId,
    session_id: "session-1",
    course_id: learningObservation.courseId,
    skill_label: "fractions",
    answer: "1/2",
    assistance: "independent",
    outcome: "correct",
    verdict_source: "reference_checked",
    problem_id: "problem-1",
    occurred_at: new Date("2026-03-08T12:00:00Z"),
    submitted_at: new Date("2026-03-08T12:00:00Z"),
    ...extra,
  };
}

function evidenceInput(overrides?: {
  observation?: Partial<OpeningEvidenceInput["observation"]>;
  context?: Partial<OpeningEvidenceInput["context"]>;
}): OpeningEvidenceInput {
  return {
    observation: { ...qualifiedInput.observation, ...overrides?.observation },
    context: { ...qualifiedInput.context, ...overrides?.context },
    dependencies: { helpRevision: 0, itemMatches: true, sourceStates: [], privacySourceIds: [] },
  };
}

function readDatabase(counts: Record<string, number> = {}, heads: Record<string, unknown>[] = []) {
  const query = vi.fn(async (parts: TemplateStringsArray, ..._parameters: unknown[]) => {
    const statement = parts.join("?");
    if (statement.includes("FROM workspaces w") && !statement.includes("opening_sources")) {
      return [{ planning_settings: { timeZone: "America/Los_Angeles" } }];
    }
    if (statement.includes("FROM opening_learning_observations root")) {
      return heads;
    }
    return [{ uploaded: 0, ready: 0, failed: 0, active: 0, user_turns: 0, assistant_turns: 0,
      created: 0, completed: 0,
      queued: 0, running: 0, succeeded: 0, jobs_failed: 0, cancelled: 0, outcome_unknown: 0, ...counts }];
  });
  const begin = vi.fn(async (_mode: string, run: (tx: Sql) => unknown) => run(query as unknown as Sql));
  return { sql: { begin } as unknown as Sql, query, begin };
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(readOpeningLearningEvidenceContexts).mockResolvedValue({});
});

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

it("evaluates live eligibility inside the snapshot and excludes privacy-excluded observations from counts and rate", async () => {
  const heads = [
    observationRow("obs-verified-correct"),
    observationRow("obs-verified-incorrect", { outcome: "incorrect" }),
    observationRow("obs-self-report", { verdict_source: "self_report" }),
    observationRow("obs-privacy-excluded"),
  ];
  vi.mocked(readOpeningLearningEvidenceContexts).mockResolvedValue({
    // Deterministic verified answer still counts as verifiedCorrect even when no eligibility cache row exists.
    "obs-verified-correct": evidenceInput(),
    "obs-verified-incorrect": evidenceInput({
      observation: { outcome: "incorrect" },
      context: { referenceCheck: { ...qualifiedInput.context.referenceCheck!, outcome: "incorrect" } },
    }),
    "obs-self-report": evidenceInput({
      observation: { verdictSource: "self_report" },
      context: { referenceCheck: null },
    }),
    "obs-privacy-excluded": evidenceInput({
      context: { version: { ...qualifiedInput.context.version!, applicability: "privacy_excluded" } },
    }),
  });

  const db = readDatabase({
    uploaded: 8, ready: 5, failed: 2, active: 3, user_turns: 6, assistant_turns: 4,
    created: 4, completed: 3,
    queued: 2, running: 1, succeeded: 4, jobs_failed: 1, cancelled: 1, outcome_unknown: 1,
  }, heads);

  const report = await readOpeningUsageFunnel(db.sql, scope, { now });
  expect(readOpeningLearningEvidenceContexts).toHaveBeenCalledExactlyOnceWith(
    db.query,
    scope,
    expect.arrayContaining(heads.map(row => expect.objectContaining({ id: row.id }))),
  );
  expect(vi.mocked(readOpeningLearningEvidenceContexts).mock.calls[0]?.[2]).toHaveLength(heads.length);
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

it("pages through observations in bounded root-id batches within the same snapshot and accumulates exact counts", async () => {
  const firstBatch = Array.from({ length: USAGE_FUNNEL_OBSERVATION_BATCH_SIZE }, (_, idx) =>
    observationRow(`00000000-0000-4000-8000-${String(idx + 1).padStart(12, "0")}`),
  );
  const secondBatch = [
    observationRow("00000000-0000-4000-8000-000000009999", { verdict_source: "self_report" }),
  ];
  const lastFirstBatchId = firstBatch[firstBatch.length - 1]!.id;

  const query = vi.fn(async (parts: TemplateStringsArray, ..._parameters: unknown[]) => {
    const statement = parts.join("?");
    if (statement.includes("FROM workspaces w") && !statement.includes("opening_sources")) {
      return [{ planning_settings: { timeZone: "America/Los_Angeles" } }];
    }
    if (statement.includes("FROM opening_learning_observations root")) {
      return statement.includes("root.id>?") ? secondBatch : firstBatch;
    }
    return [{ uploaded: 0, ready: 0, failed: 0, active: 0, user_turns: 0, assistant_turns: 0,
      created: 0, completed: 0,
      queued: 0, running: 0, succeeded: 0, jobs_failed: 0, cancelled: 0, outcome_unknown: 0 }];
  });
  const begin = vi.fn(async (_mode: string, run: (tx: Sql) => unknown) => run(query as unknown as Sql));
  vi.mocked(readOpeningLearningEvidenceContexts)
    .mockResolvedValueOnce(Object.fromEntries(firstBatch.map(row => [row.id, evidenceInput()])))
    .mockResolvedValueOnce({
      [secondBatch[0]!.id]: evidenceInput({
        observation: { verdictSource: "self_report" },
        context: { referenceCheck: null },
      }),
    });

  const report = await readOpeningUsageFunnel({ begin } as unknown as Sql, scope, { days: 90, now });
  expect(begin).toHaveBeenCalledOnce();
  expect(readOpeningLearningEvidenceContexts).toHaveBeenCalledTimes(2);
  expect(vi.mocked(readOpeningLearningEvidenceContexts).mock.calls[0]?.[0]).toBe(query);
  expect(vi.mocked(readOpeningLearningEvidenceContexts).mock.calls[0]?.[2]).toHaveLength(USAGE_FUNNEL_OBSERVATION_BATCH_SIZE);
  expect(vi.mocked(readOpeningLearningEvidenceContexts).mock.calls[1]?.[0]).toBe(query);
  expect(vi.mocked(readOpeningLearningEvidenceContexts).mock.calls[1]?.[2]).toHaveLength(1);
  expect(query.mock.calls[3]?.slice(1)).toEqual(expect.arrayContaining([lastFirstBatchId, USAGE_FUNNEL_OBSERVATION_BATCH_SIZE]));
  expect(report.observations).toEqual({
    submissions: USAGE_FUNNEL_OBSERVATION_BATCH_SIZE + 1,
    verifiedCorrect: USAGE_FUNNEL_OBSERVATION_BATCH_SIZE,
    unverified: 1,
  });
  expect(report.derived.verifiedCorrectRate).toBe(USAGE_FUNNEL_OBSERVATION_BATCH_SIZE / (USAGE_FUNNEL_OBSERVATION_BATCH_SIZE + 1));
});
