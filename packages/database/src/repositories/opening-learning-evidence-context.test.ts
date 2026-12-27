import { describe, expect, it } from "vitest";
import type { Sql } from "postgres";
import { evaluateEvidenceEligibility } from "@aistudy/domain";
import { readOpeningCourseEvidence } from "./opening-learning-read";

const teachingRevisionId = "30000000-0000-4000-8000-000000000001";
const teachingBlockId = "30000000-0000-4000-8000-000000000002";

/** PostgreSQL is the external boundary; exercise the real repository and evaluator. */
function evidenceDatabase(teachingVerdicts?: Record<string, unknown>[], headCount = 8) {
  const sourceId = "10000000-0000-4000-8000-000000000001";
  const rows = Array.from({ length: headCount }, (_, index) => ({
    id: `20000000-0000-4000-8000-${String(index).padStart(12, "0")}`,
    workspace_id: "workspace", owner_user_id: "owner", session_id: "session", course_id: "course",
    root_observation_id: null, revises_observation_id: null, effective_head_id: null, revision_kind: "original",
    skill_label: "fractions", requirement_key: "addition", source_ids: [sourceId], source_versions: { [sourceId]: 1 },
    problem_id: `problem-${index}`, item_version_id: `item-${index}`, attempt_id: `attempt-${index}`,
    answer: "1", outcome: "correct", assistance: "independent", client_key: `submission-${index}`,
    occurred_at: "2026-01-01T10:01:00Z", started_at: "2026-01-01T10:00:00Z", submitted_at: "2026-01-01T10:01:00Z",
    recorded_at: "2026-01-01T10:01:00Z", source_turn_ids: [], verdict_source: "reference_checked", reference_source_id: sourceId,
    reference_check: { status: "checked", checkedAt: "2026-01-01T10:01:00Z", referenceId: sourceId }, history_revision: index + 1,
  }));
  const teachingItem = teachingVerdicts ? { teaching_revision_id: teachingRevisionId, teaching_block_id: teachingBlockId,
    evaluation_spec: { kind: "teaching_question", specVersion: "teaching-question-v1", revisionId: teachingRevisionId, blockId: teachingBlockId } } : {};
  let queries = 0, answerConditionQueries = 0;
  const queryCounts: Record<string, number> = {};
  const maxArrayParamLengths: Record<string, number> = {};
  const read = (kind: string, result: unknown, resolve: (rows: unknown) => unknown, reject: (error: unknown) => unknown, values: readonly unknown[] = []) => {
    queryCounts[kind] = (queryCounts[kind] ?? 0) + 1;
    const maxLen = values.reduce<number>((max, v) => Array.isArray(v) ? Math.max(max, v.length) : max, 0);
    maxArrayParamLengths[kind] = Math.max(maxArrayParamLengths[kind] ?? 0, maxLen);
    return Promise.resolve(result).then(resolve, reject);
  };
  const db = Object.assign((strings: TemplateStringsArray | readonly unknown[], ...values: unknown[]) => {
    if (!("raw" in strings)) return {};
    const query = strings.join("?");
    return { then(resolve: (rows: unknown) => unknown, reject: (error: unknown) => unknown) {
    queries++;
    try {
    if (query.includes("SELECT * FROM (?) identity")) return read("examIdentity", [], resolve, reject, values);
    if (query.includes("teaching-key-exact-v1")) return read("teachingFeedback", teachingVerdicts ?? [], resolve, reject, values);
    if (query.includes("JOIN opening_learning_attempts a ON a.activity_id")) return read("legacyTeachingFeedback", [], resolve, reject, values);
    if (query.includes("FROM opening_study_intent_events")) {
      answerConditionQueries++;
      return read("answerConditions", [], resolve, reject, values);
    }
    if (query.startsWith("SELECT o.* FROM opening_learning_observations o")) {
      expect(query).toContain("root.workspace_id=o.workspace_id");
      expect(query).toContain("root.owner_user_id=o.owner_user_id");
      expect(query).toContain("root.effective_head_id=o.id");
      return read("heads", rows, resolve, reject, values);
    }
    if (query.includes("opening_exam_attempt_links")) return read("examLinks", [], resolve, reject, values);
    if (query.includes("opening_help_exposures")) return read("help", [], resolve, reject, values);
    if (query.includes("opening_privacy_exclusions")) return read("privacy", [], resolve, reject, values);
    if (query.includes("opening_source_versions")) return read("sourceVersions", [{ source_id: sourceId, version: 1, availability: "available" }], resolve, reject, values);
    if (query.includes("opening_sources")) return read("sources", [{ id: sourceId, version: 1, upload_state: "uploaded" }], resolve, reject, values);
    if (query.includes("opening_learning_item_versions")) return read("items", rows.map((row, index) => ({ id: row.item_version_id, problem_id: row.problem_id, ...(index ? {} : teachingItem) })), resolve, reject, values);
    if (query.includes("opening_learning_observations")) {
      const kind = query.includes("revises_observation_id IS NOT NULL") && !query.includes("ai_feedback")
        ? "revisions"
        : query.includes("COALESCE(root_observation_id,id)") || query.includes("root_observation_id =ANY(")
          ? "answerChain"
          : "priorReference";
      return read(kind, kind === "revisions" || kind === "priorReference" ? [] : rows, resolve, reject, values);
    }
    if (query.includes("opening_learning_sessions")) return read("sessions", [{ id: "session", course_id: "course" }], resolve, reject, values);
    throw new Error(`Unexpected evidence query: ${query}`);
    } catch (error) { return reject(error); }
    } };
  }, { begin: async (_options: string, run: (tx: Sql) => unknown) => run(db as unknown as Sql) });
  return { db: db as unknown as Sql, queries: () => queries, answerConditionQueries: () => answerConditionQueries, queryCounts: () => queryCounts, maxArrayParamLengths: () => maxArrayParamLengths };
}

function teachingVerdict(attemptId: string, courseId = "course") {
  return { id: "40000000-0000-4000-8000-000000000001", attempt_id: attemptId, problem_id: "problem-0",
    recorded_at: "2026-01-01T09:00:00Z", course_id: courseId, teaching_revision_id: teachingRevisionId, teaching_block_id: teachingBlockId };
}

async function eligibilityByItem(db: Sql) {
  const result = await readOpeningCourseEvidence(db, { workspaceId: "workspace", ownerUserId: "owner" }, "course");
  return new Map(result.observations.map(row => [row.itemVersionId, evaluateEvidenceEligibility(
    result.evidenceContexts[row.id]!.observation, result.evidenceContexts[row.id]!.context,
  )]));
}

describe("course evidence batch contexts", () => {
  it("qualifies all heads with a bounded number of database reads", async () => {
    const fixture = evidenceDatabase();
    const result = await readOpeningCourseEvidence(fixture.db, { workspaceId: "workspace", ownerUserId: "owner" }, "course");
    expect(result.observations).toHaveLength(8);
    expect(result.observations.map(row => evaluateEvidenceEligibility(
      result.evidenceContexts[row.id]!.observation, result.evidenceContexts[row.id]!.context,
    ).independentAttempt)).toEqual(Array(8).fill("yes"));
    // Answer-condition declarations add one batch read, never one per head.
    expect(fixture.answerConditionQueries()).toBe(1);
    expect(fixture.queries()).toBeLessThanOrEqual(12);
  });

  it.each([8, 64, 256])("keeps all read categories constant for %i heads", async headCount => {
    const fixture = evidenceDatabase(undefined, headCount);
    const result = await readOpeningCourseEvidence(fixture.db, { workspaceId: "workspace", ownerUserId: "owner" }, "course");
    expect(result.observations).toHaveLength(headCount);
    expect(Object.keys(result.evidenceContexts)).toHaveLength(headCount);
    expect(result.observations.every(row => evaluateEvidenceEligibility(
      result.evidenceContexts[row.id]!.observation, result.evidenceContexts[row.id]!.context,
    ).independentAttempt === "yes")).toBe(true);
    expect(fixture.queryCounts()).toEqual({
      heads: 1, answerConditions: 1, sessions: 1, help: 1, examLinks: 1, revisions: 1, examIdentity: 1,
      privacy: 1, sources: 1, sourceVersions: 1, items: 1, priorReference: 1,
    });
    expect(Object.values(fixture.queryCounts()).reduce((total, count) => total + count, 0)).toBe(fixture.queries());
    expect(fixture.answerConditionQueries()).toBe(1);
    expect(fixture.queries()).toBeLessThanOrEqual(12);
    for (const [kind, maxLen] of Object.entries(fixture.maxArrayParamLengths())) {
      expect(maxLen, `query ${kind} must not pass per-head UUID arrays`).toBeLessThanOrEqual(1);
    }
  });

  it("counts another attempt's controlled verdict on the same teaching question as prior feedback", async () => {
    const eligibility = await eligibilityByItem(evidenceDatabase([teachingVerdict("attempt-earlier")]).db);
    expect(eligibility.get("item-0")!.independentAttempt).not.toBe("yes");
    expect(eligibility.get("item-0")!.reasonCodes).toContain("prior_evaluation_feedback");
    expect([...eligibility.values()].filter(row => row.independentAttempt === "yes")).toHaveLength(7);
  });

  it("does not count the same attempt's controlled teaching verdict as prior feedback", async () => {
    const eligibility = await eligibilityByItem(evidenceDatabase([teachingVerdict("attempt-0")]).db);
    expect(eligibility.get("item-0")!.independentAttempt).toBe("yes");
  });

  it("does not import teaching feedback from another course", async () => {
    const eligibility = await eligibilityByItem(evidenceDatabase([teachingVerdict("attempt-earlier", "another-course")]).db);
    expect(eligibility.get("item-0")).toMatchObject({ independentAttempt: "yes" });
    expect(eligibility.get("item-0")!.reasonCodes).not.toContain("prior_evaluation_feedback");
    expect([...eligibility.values()]).toHaveLength(8);
    expect([...eligibility.values()].every(row => row.independentAttempt === "yes")).toBe(true);
  });

  it("preserves prior reference exposure, revised privacy exclusions, and unbound help scoping in courseHeads mode", async () => {
    const sourceId = "10000000-0000-4000-8000-000000000001";
    const secretSourceId = "10000000-0000-4000-8000-000000000099";
    const head0 = { id: "20000000-0000-4000-8000-000000000000", workspace_id: "workspace", owner_user_id: "owner", session_id: "session", course_id: "course",
      root_observation_id: "20000000-0000-4000-8000-000000000000", revises_observation_id: null, effective_head_id: "20000000-0000-4000-8000-000000000000", revision_kind: "original",
      skill_label: "fractions", requirement_key: "addition", source_ids: [sourceId], source_versions: { [sourceId]: 1 },
      problem_id: "problem-0", item_version_id: "item-0", attempt_id: "attempt-0", answer: "1", outcome: "correct", assistance: "independent", client_key: "submission-0",
      occurred_at: "2026-01-01T10:01:00Z", started_at: "2026-01-01T10:00:00Z", submitted_at: "2026-01-01T10:01:00Z", recorded_at: "2026-01-01T10:01:00Z",
      source_turn_ids: [], verdict_source: "reference_checked", reference_source_id: sourceId, reference_check: { status: "checked", checkedAt: "2026-01-01T10:01:00Z", referenceId: sourceId }, history_revision: 1 };
    const head1Root = "20000000-0000-4000-8000-000000000001";
    const head1 = { ...head0, id: "20000000-0000-4000-8000-000000000011", root_observation_id: head1Root, revises_observation_id: head1Root, effective_head_id: null,
      revision_kind: "replace", problem_id: "problem-1", item_version_id: "item-1", attempt_id: "attempt-1", client_key: "submission-1", requirement_key: "subtraction" };
    const head2 = { ...head0, id: "20000000-0000-4000-8000-000000000002", root_observation_id: "20000000-0000-4000-8000-000000000002", effective_head_id: "20000000-0000-4000-8000-000000000002",
      problem_id: "problem-2", item_version_id: "item-2", attempt_id: "attempt-2", client_key: "submission-2", requirement_key: "subtraction" };
    const chainRows = [{ ...head0, id: head1Root, root_observation_id: head1Root, source_ids: [secretSourceId], source_versions: { [secretSourceId]: 1 }, reference_source_id: secretSourceId }, head1];
    const priorRef = { id: "20000000-0000-4000-8000-000000000088", attempt_id: "attempt-other", problem_id: "problem-0", item_version_id: "item-0",
      verdict_source: "reference_checked", submitted_at: "2026-01-01T09:00:00Z", recorded_at: "2026-01-01T09:00:00Z", workspace_history_revision: 1, ai_feedback: false };
    const unboundHelp = { id: "help-unbound", session_id: "session", attempt_id: null, problem_id: null, level: "hinted", kind: "hint", delivered: true,
      delivered_at: "2026-01-01T10:00:30Z", history_revision: 1, workspace_history_revision: 1, support_domain: "math", context_anchor: null,
      release_intent: { originReference: { skillLabel: "fractions", requirementKey: "addition", sourceRefs: [{ sourceId, sourceVersion: 1 }] } },
      course_id: "course", raw_owner_user_id: "owner", raw_course_id: "course", scoped_observation_ids: [head0.id], target_item_id: null };
    const db = Object.assign((strings: TemplateStringsArray | readonly unknown[]) => {
      if (!("raw" in strings)) return {};
      const query = strings.join("?");
      return { then(resolve: (r: unknown) => unknown, reject: (e: unknown) => unknown) {
        if (query.includes("SELECT * FROM (?) identity")) return Promise.resolve([]).then(resolve, reject);
        if (query.includes("FROM opening_study_intent_events")) return Promise.resolve([]).then(resolve, reject);
        if (query.startsWith("SELECT o.* FROM opening_learning_observations o")) return Promise.resolve([head0, head1, head2]).then(resolve, reject);
        if (query.includes("opening_exam_attempt_links")) return Promise.resolve([]).then(resolve, reject);
        if (query.includes("opening_help_exposures")) return Promise.resolve([unboundHelp]).then(resolve, reject);
        if (query.includes("opening_privacy_exclusions")) return Promise.resolve([{ source_id: secretSourceId }]).then(resolve, reject);
        if (query.includes("opening_source_versions")) return Promise.resolve([{ source_id: sourceId, version: 1, availability: "available" }]).then(resolve, reject);
        if (query.includes("opening_sources")) return Promise.resolve([{ id: sourceId, version: 1, upload_state: "uploaded" }]).then(resolve, reject);
        if (query.includes("opening_learning_item_versions")) return Promise.resolve([head0, head1, head2].map(r => ({ id: r.item_version_id, problem_id: r.problem_id }))).then(resolve, reject);
        if (query.includes("opening_learning_observations")) {
          if (query.includes("ai_feedback")) return Promise.resolve([priorRef]).then(resolve, reject);
          if (query.includes("root_observation_id =ANY(")) return Promise.resolve(chainRows).then(resolve, reject);
          return Promise.resolve([{ id: head1.id, root_observation_id: head1Root, revises_observation_id: head1Root }]).then(resolve, reject);
        }
        if (query.includes("opening_learning_sessions")) return Promise.resolve([{ id: "session", course_id: "course" }]).then(resolve, reject);
        return reject(new Error(`Unexpected query: ${query}`));
      } };
    }, { begin: async (_options: string, run: (tx: Sql) => unknown) => run(db as unknown as Sql) }) as unknown as Sql;
    const result = await readOpeningCourseEvidence(db, { workspaceId: "workspace", ownerUserId: "owner" }, "course");
    // Revised head1 is excluded via its ancestor's privacy-excluded source.
    expect(result.observations.map(r => r.id)).toEqual([head0.id, head2.id]);
    const e0 = evaluateEvidenceEligibility(result.evidenceContexts[head0.id]!.observation, result.evidenceContexts[head0.id]!.context);
    const e2 = evaluateEvidenceEligibility(result.evidenceContexts[head2.id]!.observation, result.evidenceContexts[head2.id]!.context);
    // head0 sees both prior reference exposure and matching unbound help.
    expect(e0.independentAttempt).toBe("unknown");
    expect(e0.reasonCodes).toEqual(expect.arrayContaining(["help_association_unknown", "prior_answer_exposure"]));
    // head2 has a different requirementKey, so unbound help must not taint it.
    expect(e2.independentAttempt).toBe("yes");
    expect(e2.reasonCodes).not.toContain("help_association_unknown");
    expect(e2.reasonCodes).not.toContain("prior_answer_exposure");
  });
});
