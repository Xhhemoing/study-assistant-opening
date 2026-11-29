import type { TransactionSql } from "postgres";
import { afterEach, expect, it, vi } from "vitest";
import * as evidenceReader from "./opening-learning-evidence-context";
import { readOpeningLearnerState } from "./opening-learner-state-read";

afterEach(() => vi.restoreAllMocks());

it("projects already delivered help before submission without adding an answer or changing legacy statistics", async () => {
  const scope = { workspaceId: "workspace", ownerUserId: "learner" };
  const courseId = "course";
  const tx = vi.fn((statement: TemplateStringsArray, ...args: unknown[]) => {
    const sql = statement.join("?");
    if (sql.includes("clock_timestamp")) return [{ id: scope.workspaceId, data_as_of: new Date("2026-10-26") }];
    if (sql.startsWith("SELECT id FROM courses")) return [{ id: courseId }];
    if (sql.includes("FROM opening_help_exposures h")) {
      expect(args).toEqual([scope.workspaceId, scope.ownerUserId, expect.any(Array)]);
      return [{ course_id: courseId, requirement_key: "span", skill_label: "线性组合",
        delivered_at: new Date("2026-10-25T01:00:00Z"), materials_updated: true }];
    }
    return [];
  });
  const state = await readOpeningLearnerState(tx as unknown as TransactionSql, scope, { courseId });
  expect(state.factBadges).toEqual([{ courseId, requirementKey: "span", skillLabel: "线性组合", badge: "practiced",
    reminders: { reviewDue: false, materialsUpdated: true }, receipt: [
      { kind: "hint", at: "2026-10-25T01:00:00.000Z" }, { kind: "independent_unconfirmed" },
    ] }]);
  expect(state.features).toEqual([]);
  expect(state.summary).toEqual([]);
  expect(state.display.counts).toEqual({ independent: 0, hinted: 0, retest: 0, insufficient: 0 });
});

it.each([
  { name: "current materials", currentVersion: 1, baselineVisible: true, baselineLinked: true, retained: true },
  { name: "updated materials and a verified historical baseline", currentVersion: 2, baselineVisible: true, baselineLinked: true, retained: true },
  { name: "a privacy-excluded baseline", currentVersion: 2, baselineVisible: false, baselineLinked: true, retained: false },
  { name: "a missing baseline binding", currentVersion: 2, baselineVisible: true, baselineLinked: false, retained: false },
])("projects a completed course-route delayed check with $name", async ({ currentVersion, baselineVisible, baselineLinked, retained }) => {
  const scope = { workspaceId: "workspace", ownerUserId: "learner" };
  const courseId = "course", requirementKey = "arithmetic", sourceId = "source", skillLabel = "整数运算";
  const baselineAt = new Date("2026-10-20T10:00:00Z");
  const startedAt = new Date("2026-10-24T10:00:00Z");
  const submittedAt = new Date("2026-10-24T10:05:00Z");
  const entries = [
    { id: "baseline", started: new Date("2026-10-20T09:55:00Z"), submitted: baselineAt },
    { id: "retest", started: startedAt, submitted: submittedAt },
  ];
  const rows = entries.map(({ id, started, submitted }) => ({
    id, workspace_id: scope.workspaceId, session_id: `session-${id}`, course_id: courseId, skill_label: skillLabel,
    requirement_key: requirementKey, attempt_id: `attempt-${id}`, problem_id: `problem-${id}`, item_version_id: `item-${id}`,
    retest_id: id === "retest" ? "scheduled-retest" : null,
    source_ids: [sourceId], source_versions: { [sourceId]: 1 }, answer: "10", outcome: "correct", assistance: "independent",
    verdict_source: "deterministic", occurred_at: submitted, started_at: started, submitted_at: submitted, recorded_at: submitted,
  }));
  // Card A owns protocol qualification. Exercise the learner-state read with its complete evidence output.
  vi.spyOn(evidenceReader, "readOpeningLearningEvidenceContexts").mockResolvedValueOnce(Object.fromEntries(rows.map(row => {
    const identity = { observationId: row.id, attemptId: row.attempt_id, problemId: row.problem_id,
      itemVersionId: row.item_version_id, requirementKey };
    return [row.id, {
      observation: { ...identity, courseId, startedAt: row.started_at.getTime(), submittedAt: row.submitted_at.getTime(),
        assistance: "independent", outcome: "correct", verdictSource: "deterministic" },
      context: {
        version: row.id === "baseline" && !baselineVisible ? { applicability: "privacy_excluded" }
          : currentVersion > 1 ? { applicability: "changed_needs_check" } : { applicability: "exact", currentItemVersionId: row.item_version_id },
        helpHistory: { complete: true, exposures: [] },
        serverEvaluation: { ...identity, evaluatorVersion: "teaching-key-exact-v1", specVersion: "teaching-key-v1",
          decision: "correct", outcome: "correct", reasonCodes: ["teaching_key_match"], evaluatedAt: row.submitted_at.toISOString() },
        delayedCheck: row.id === "retest" ? { protocolId: "course-route-delayed-v1", attemptId: row.attempt_id,
          earliestAt: Date.parse("2026-10-23T10:00:00Z"), priorAnswerPolicy: "require_unseen_problem", baselineEstablished: currentVersion === 1,
          intervalExposure: { from: baselineAt.getTime(), to: submittedAt.getTime(), complete: true, recordedCount: 0, recordedPracticeCount: 0 },
        } : null,
      },
      dependencies: { helpRevision: 0, itemMatches: true,
        sourceStates: [{ sourceId, version: currentVersion, uploaded: true, historicalUnavailable: false }], privacySourceIds: [] },
    } satisfies evidenceReader.OpeningEvidenceInput];
  })));
  const tx = vi.fn((statement: TemplateStringsArray) => {
    const sql = statement.join("?");
    if (sql.includes("clock_timestamp")) return [{ id: scope.workspaceId, data_as_of: new Date("2026-10-26") }];
    if (sql.startsWith("SELECT id FROM courses")) return [{ id: courseId }];
    if (sql.startsWith("SELECT o.* FROM opening_learning_observations")) return rows;
    if (sql.startsWith("SELECT id,version FROM opening_sources")) return [{ id: sourceId, version: currentVersion }];
    if (baselineLinked && sql.includes("AS baseline_root_id")) return [{ id: "scheduled-retest", course_id: courseId,
      requirement_key: requirementKey, baseline_id: "baseline", baseline_root_id: "baseline" }];
    return [];
  });

  const state = await readOpeningLearnerState(tx as unknown as TransactionSql, scope, { courseId });
  expect(state.factBadges).toEqual([{ courseId, requirementKey, skillLabel, badge: retained ? "retained" : "independent",
    reminders: { reviewDue: false, materialsUpdated: currentVersion > 1 }, receipt: retained
      ? [{ kind: "retained", at: submittedAt.toISOString() }, { kind: "independent", at: baselineAt.toISOString() }]
      : [{ kind: "independent", at: submittedAt.toISOString() },
        ...(baselineVisible ? [{ kind: "practice", at: baselineAt.toISOString() }] : []), { kind: "retention_unconfirmed" }],
  }]);
  if (currentVersion > 1) expect(state.features.at(-1)?.eligibility.usableForDelayedCheck).toBe("unknown");
});
