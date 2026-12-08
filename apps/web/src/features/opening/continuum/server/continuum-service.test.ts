import type { KnowledgeSnapshot } from "@aistudy/contracts";
import type { CourseEvidence, ObservationEligibilityInput } from "@aistudy/domain";
import type { Sql } from "postgres";
import { beforeEach, expect, it, vi } from "vitest";
import { createContinuumService } from "./continuum-service";

const readers = vi.hoisted(() => ({
  knowledge: vi.fn(),
  evidence: vi.fn(),
  heads: vi.fn(),
  activities: vi.fn(),
}));
vi.mock("../../knowledge/service", () => ({ createOpeningKnowledgeService: () => ({ get: readers.knowledge }) }));
vi.mock("@aistudy/database", async (importOriginal) => ({
  ...await importOriginal<typeof import("@aistudy/database")>(),
  readOpeningCourseEvidence: readers.evidence,
  readOpeningCourseObservationHeads: readers.heads,
  createOpeningTeachingActivitiesRepository: () => ({ listByOwner: readers.activities }),
}));

const id = (n: number) => `aaaaaaaa-aaaa-4aaa-8aaa-${String(n).padStart(12, "0")}`;
const scope = { workspaceId: id(1), ownerUserId: id(2) };
const courseId = id(3);
const time = "2026-11-25T12:00:00.000Z";
const course = { id: courseId, title: "Linear Algebra", slug: "linear", description: "", updated_at: new Date(time) };
const skillLabels = ["Independent", "Helped", "Incorrect", "Unseen transfer", "Unobserved"];
const snapshot: KnowledgeSnapshot = {
  courseId, version: 2,
  nodes: skillLabels.map((label, i) => ({
    id: id(10 + i), courseId, label, kind: "concept", status: "supported", evidenceChunkIds: [],
  })),
  edges: [{ from: id(10), to: id(13), kind: "prerequisite", status: "supported", evidenceChunkIds: [] }],
};

function evidenceForSkills(): CourseEvidence {
  const observations: CourseEvidence["observations"] = [];
  const evidenceContexts: CourseEvidence["evidenceContexts"] = {};
  for (let i = 0; i < 4; i++) {
    const skillLabel = skillLabels[i]!;
    const attemptId = id(30 + i);
    const problemId = id(40 + i);
    const itemVersionId = id(50 + i);
    const observationId = id(60 + i);
    const outcome = i === 2 ? "incorrect" : "correct";
    const facts: ObservationEligibilityInput = {
      observation: { courseId, attemptId, problemId, itemVersionId, assistance: "independent", outcome,
        verdictSource: "reference_checked", startedAt: Date.parse(time) - 60_000, submittedAt: Date.parse(time) },
      context: {
        version: { applicability: "exact", currentItemVersionId: itemVersionId },
        helpHistory: { complete: true, exposures: i === 1
          ? [{ attemptId, problemId, level: "hinted", delivered: true, serverOrder: "before_answer" }] : [] },
        referenceCheckAuthority: "independent_review",
        referenceCheck: { attemptId, problemId, itemVersionId, referenceId: id(90),
          checkerId: id(91), method: "independent_review", outcome, scope: "whole_answer" },
        ...(i === 1 || i === 3 ? { delayedCheck: { protocolId: "span-delayed-3d-v1", attemptId,
          earliestAt: Date.parse(time) - 86_400_000, priorAnswerPolicy: "require_unseen_problem",
          baselineEstablished: true } } : {}),
      },
    };
    observations.push({ id: observationId, courseId, workspaceId: scope.workspaceId, skillLabel,
      sessionId: id(80), sourceIds: [], answer: "hidden learner answer", outcome, assistance: "independent", problemId,
      itemVersionId, attemptId, submittedAt: time,
      occurredAt: time, sourceTurnIds: [], verdictSource: "reference_checked", referenceSourceId: null,
      evidenceVerdict: "MASTERY_NOT_ESTABLISHED" });
    evidenceContexts[observationId] = facts;
  }
  return { observations, evidenceContexts };
}

function database(query: (text: string, values: unknown[]) => unknown[]) {
  class Statement {
    constructor(readonly text: string, readonly values: unknown[]) {}
    then(resolve: (rows: unknown[]) => unknown, reject: (error: unknown) => unknown) {
      return Promise.resolve().then(() => query(this.text.replace(/\s+/g, " ").trim(), this.values)).then(resolve, reject);
    }
  }
  const sql = Object.assign(
    (strings: TemplateStringsArray, ...values: unknown[]) => {
      let text = strings[0]!;
      const parameters: unknown[] = [];
      for (const [index, value] of values.entries()) {
        if (value instanceof Statement) {
          text += value.text;
          parameters.push(...value.values);
        } else {
          text += "?";
          parameters.push(value);
        }
        text += strings[index + 1]!;
      }
      return new Statement(text, parameters);
    },
    { begin: (operation: (tx: Sql) => unknown): unknown => operation(sql as unknown as Sql), json: (value: unknown) => value },
  );
  return sql as unknown as Sql;
}

beforeEach(() => {
  vi.resetAllMocks();
  readers.knowledge.mockResolvedValue({ version: 2, snapshot, sourceVersions: {} });
  readers.evidence.mockResolvedValue({ observations: [], evidenceContexts: {} });
  readers.heads.mockResolvedValue([]);
  readers.activities.mockResolvedValue([]);
});

it("derives all four mastery states and only counts qualified independent passes", async () => {
  const evidence = evidenceForSkills();
  readers.evidence.mockResolvedValue(evidence);
  readers.heads.mockResolvedValue(evidence.observations);
  const sql = database((query) => query.includes("FROM courses c") ? [course] : []);
  const assembly = await createContinuumService(sql).getCourseAssembly(scope, courseId);

  expect(assembly.knowledge.nodes.map(node => [node.masteryState, node.independentPassCount, node.assistedPassCount])).toEqual([
    ["usable", 1, 0], ["untested", 0, 1], ["weak", 0, 0], ["solid", 1, 0], ["untested", 0, 0],
  ]);
  expect(assembly.masteryCounts).toEqual({ solid: 1, usable: 1, weak: 1, untested: 2 });
  expect(assembly.knowledge.nodes[1]?.whyReasons.join(" ")).toContain("受助");
  expect(assembly.knowledge.nodes[3]?.prerequisiteIds).toEqual([id(10)]);
});

it("returns 404 for reads and writes on a foreign course before loading course data", async () => {
  const sql = database((query, values) => {
    if (!query.includes("FROM courses c")) throw new Error("accessed unowned course data");
    return values.includes(scope.workspaceId) ? [] : [course];
  });
  const service = createContinuumService(sql);
  await expect(service.getCourseAssembly(scope, courseId)).rejects.toMatchObject({ code: "NOT_FOUND", status: 404 });
  await expect(service.patchCourseState(scope, courseId, {})).rejects.toMatchObject({ code: "NOT_FOUND", status: 404 });
  expect(readers.knowledge).not.toHaveBeenCalled();
});

it("merges state maps, replaces supplied arrays and persists a document JSON property", async () => {
  const stored = { notesByNode: { a: "old", b: "keep" }, readHorizonBySource: { [id(91)]: 3 },
    lastNodeId: "b", lastScale: 4, openQuestions: [], highlights: [],
    dogEars: [{ id: "bookmark", label: "Keep", scale: 4, createdAt: time }] };
  let written: unknown;
  let courseLocked = false;
  const sql = database((query, values) => {
    if (query.includes("FROM courses c")) {
      courseLocked = query.endsWith("FOR NO KEY UPDATE OF c");
      return [course];
    }
    if (query.startsWith("SELECT value FROM library_properties")) {
      expect(courseLocked).toBe(true);
      expect(query).toContain("subject_type = 'document'");
      return [{ value: stored }];
    }
    if (query.startsWith("INSERT INTO library_properties")) {
      expect(query).toMatch(/VALUES \(\?, 'document', \?, \?, 'json', \?, \?\)/);
      expect(query).toContain("ON CONFLICT (workspace_id, subject_type, subject_id, key)");
      expect(values.slice(0, 3)).toEqual([scope.workspaceId, courseId, "continuum.workspace_state.v1"]);
      written = values[3];
      return [{ value: written }];
    }
    throw new Error(query);
  });

  const state = await createContinuumService(sql).patchCourseState(scope, courseId, {
    notesByNode: { a: "replace", c: "add" }, readHorizonBySource: { [id(92)]: 5 },
    dogEars: [], lastNodeId: null,
  });
  expect(written).toEqual(state);
  expect(state).toEqual({
    notesByNode: { a: "replace", b: "keep", c: "add" }, readHorizonBySource: { [id(91)]: 3, [id(92)]: 5 },
    highlights: [], openQuestions: [], dogEars: [], lastNodeId: null, lastScale: 4, updatedAt: expect.any(String),
  });
});

it("returns a reused item's stem without exposing private evaluator data", async () => {
  readers.activities.mockResolvedValue([{ id: id(20), courseId, status: "active", intentSummary: "Try a problem",
    updatedAt: time, learnerFocus: { skillLabel: "Independent", answer_key: "hidden focus answer" } }]);
  const sql = database((query) => {
    if (query.includes("FROM courses c")) return [course];
    if (query.includes("opening_learning_item_versions") && query.includes("OR i.id = latest_use.item_version_id")) {
      return [{
        activity_id: id(20), id: id(21), problem_id: id(22), source_id: null, physical_page: null,
        stem_snapshot: "Safe stem", artifact_kind: "problem", skill_label: "Independent",
        answer_key: "hidden answer", reference_solution: "hidden solution", evaluation_spec: { answer: "hidden evaluator answer" },
      }];
    }
    return [];
  });
  const assembly = await createContinuumService(sql).getCourseAssembly(scope, courseId);
  expect(assembly.activities).toEqual([{ id: id(20), title: "Try a problem", status: "active",
    skillLabel: "Independent", itemVersionId: id(21), problemId: id(22), teachingBlockId: null, contentVersion: null,
    sourceId: null, physicalPage: null,
    stemSnapshot: "Safe stem", artifactKind: "problem", updatedAt: time }]);
  expect(JSON.stringify(assembly)).not.toMatch(/hidden|answer_key|reference_solution|evaluation_spec/);
});

it("returns zero due cards and no resume or study timestamp for an empty workspace", async () => {
  const sql = database(() => []);
  await expect(createContinuumService(sql).getWorkspaceBootstrap(scope)).resolves.toEqual({
    courses: [], dueReviewCount: 0, lastStudiedAt: null, daysSinceLastStudy: null, reunionNeeded: false, recentResume: null,
  });
});

it("builds real course counters and resumes the most recent saved position", async () => {
  const clock = vi.spyOn(Date, "now").mockReturnValue(Date.parse("2026-12-02T12:00:00.000Z"));
  const evidence = evidenceForSkills();
  readers.evidence.mockResolvedValue(evidence);
  readers.heads.mockResolvedValue(evidence.observations);
  readers.activities.mockResolvedValue([
    { id: id(25), courseId, status: "completed", intentSummary: "Completed", updatedAt: "2026-11-28T12:00:00.000Z" },
    { id: id(24), courseId, status: "paused", intentSummary: "Continue the lesson", updatedAt: time },
  ]);
  const cursorTime = "2026-11-27T12:00:00.000Z";
  const sql = database((query, values) => {
    if (query.includes("FROM courses c")) return [course];
    if (query.includes("FROM course_asset_memberships")) return [{ course_id: courseId, source_count: 2 }];
    if (query.includes("FROM opening_learning_attempts")) return [{ course_id: courseId, last_studied_at: new Date(time) }];
    if (query.includes("FROM card_review_states")) {
      expect(values).toEqual([scope.workspaceId, scope.ownerUserId]);
      expect(query).toContain("due_at <= now()");
      return [{ due_count: 39 }];
    }
    if (query.includes("FROM library_properties")) return [{ value: { lastNodeId: id(10), lastScale: 3, updatedAt: cursorTime } }];
    return [];
  });
  try {
    const workspace = await createContinuumService(sql).getWorkspaceBootstrap(scope);
    expect(workspace).toMatchObject({
      courses: [{ id: courseId, sourceCount: 2, nodeCount: 5, lastStudiedAt: time,
        masteryCounts: { solid: 1, usable: 1, weak: 1, untested: 2 }, resumeActivityId: id(24), resumeNodeId: id(10) }],
      dueReviewCount: 39, lastStudiedAt: time, daysSinceLastStudy: 7, reunionNeeded: true,
      recentResume: { courseId, activityId: id(24), nodeId: id(10), scale: 3, updatedAt: cursorTime },
    });
  } finally {
    clock.mockRestore();
  }
});

it("triggers reunion at 40 due reviews even without prior recorded study", async () => {
  const sql = database(query => query.includes("FROM card_review_states") ? [{ due_count: 40 }] : []);
  await expect(createContinuumService(sql).getWorkspaceBootstrap(scope)).resolves.toMatchObject({
    dueReviewCount: 40, lastStudiedAt: null, daysSinceLastStudy: null, reunionNeeded: true,
  });
});

it("assembles current-version source metadata for an unbuilt course", async () => {
  readers.knowledge.mockResolvedValue({ version: 0, snapshot: { courseId, version: 0, nodes: [], edges: [] }, sourceVersions: {} });
  const sql = database((query, values) => {
    if (query.includes("FROM courses c")) return [course];
    if (query.includes("FROM opening_source_chunks")) {
      expect(query).toContain("ch.source_version = s.version");
      expect(values).toEqual([scope.workspaceId, courseId]);
      return [{
        id: id(80), name: "Notes", mime: "application/pdf", bytes: 1024, version: 2, purpose: "teaching",
        upload_state: "uploaded", parse_state: "ready", chunk_count: 3, updated_at: new Date(time),
      }];
    }
    if (query.includes("FROM library_properties")) return [{ value: { lastScale: 7 } }];
    return [];
  });
  await expect(createContinuumService(sql).getCourseAssembly(scope, courseId)).resolves.toMatchObject({
    knowledge: { version: 0, nodes: [], edges: [], confirmedCount: 0, unconfirmedCount: 0 },
    sources: [{ id: id(80), mediaKind: "pdf", version: 2, chunkCount: 3, purpose: "teaching", updatedAt: time }],
    state: { notesByNode: {}, highlights: [], dogEars: [], openQuestions: [], readHorizonBySource: {} },
    lastActivityAt: null,
  });
});
