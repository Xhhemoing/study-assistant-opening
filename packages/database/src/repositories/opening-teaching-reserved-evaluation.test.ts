import { describe, expect, it, vi } from "vitest";
import type { TransactionSql } from "postgres";
import type { LearningObservation } from "@aistudy/contracts";
import { evaluateOpeningTeachingReservedAttempt } from "./opening-teaching-reserved-evaluation";
import type { TeachingQuestionSpec } from "./opening-teaching-question";

const ports = vi.hoisted(() => ({ key: vi.fn(), replay: vi.fn() }));
vi.mock("./opening-course-reserved-selection", async importOriginal => ({
  ...await importOriginal<typeof import("./opening-course-reserved-selection")>(), readOpeningReservedKey: ports.key,
}));
vi.mock("./opening-course-route-reserved-start", () => ({ assertCourseReservedReplay: ports.replay }));
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const scope = { workspaceId: id(1), ownerUserId: id(2) };
const sources = [{ sourceId: id(3), version: 1 }];
const spec: TeachingQuestionSpec = { kind: "teaching_question", specVersion: "teaching-question-v1", activityId: id(4),
  teachingUnitId: id(5), documentId: id(6), revisionId: id(7), revisionNumber: 1, contentVersion: 1,
  blockId: id(8), answerBlockId: null, sourceRefs: sources,
  courseRequirement: { id: id(9), revision: 1, stableSkillId: id(10), requirementKey: "arithmetic" } };
const attempt = { id: id(11), item_version_id: id(12), problem_id: id(13), course_id: id(14) };
function setup(overrides: Record<string, unknown> = {}, missing = false, facts: Record<string, boolean> = {}) {
  const row = { id: spec.activityId, course_id: attempt.course_id, evaluation_spec: spec, stem_snapshot: "137*19",
    blocks: [{ id: spec.blockId, type: "prompt", content: { text: "137*19", interaction: { kind: "numeric" } } }],
    block_order: [{ blockId: spec.blockId, blockType: "prompt", role: "prompt", position: 0 }], source_refs: sources,
    reserved_id: id(19), pre_issue_history_revision: "5", issued_at: new Date(), reservation_demand: { kind: "new_family", excludedFamilyIds: [] },
    reserved_requirement_id: id(9), reserved_requirement_revision: 1, create_intent: { taskId: id(15) },
    goal_json: { courseRoute: { goalId: id(16), goalRevision: 1, requirementId: id(9), requirementRevision: 1,
      stableSkillId: id(10), requirementKey: "arithmetic", action: "transfer_check", retestId: id(17) },
      reservedStart: { taskId: id(15), taskVersion: 1 }, learningBudget: { minutes: 20 } }, ...overrides };
  ports.key.mockReset().mockResolvedValue({ text: "137*19", answer: "2603", interaction: { kind: "numeric" }, sourceRefs: sources });
  ports.replay.mockReset().mockResolvedValue(undefined);
  const query = vi.fn(async (parts: TemplateStringsArray) => parts.join("").includes("SELECT requirement.id") ? [{ id: id(9) }] : parts.join("").includes("WITH delivered AS") ? [
    { issued_match: true, intact: true, first_answer: true, unaided_response: true, no_help: true, no_reveal: true, ...facts },
  ] : missing ? [] : [row]);
  return { query, run: (answer = "2603", saved = spec, assistance: LearningObservation["assistance"] = "unknown") => evaluateOpeningTeachingReservedAttempt(query as unknown as TransactionSql, scope, attempt, saved, answer, assistance) };
}
describe("private issued arithmetic authority", () => {
  it.each([["2603", "correct"], ["2604", "incorrect"]])("grades %s as %s with independently bound pre-issue and submission evidence", async (answer, decision) => {
    const f = setup(), result = await f.run(answer);
    expect(result).toEqual({ evaluatorVersion: "teaching-key-exact-v1", specVersion: "teaching-key-v1", decision, outcome: decision,
      reasonCodes: [decision === "correct" ? "teaching_key_match" : "teaching_key_mismatch"], priorFeedback: false, reservedQualification: { eligible: true, reasons: [] }, reservedAssistance: "independent" });
    expect(ports.key).toHaveBeenCalledWith(expect.anything(), scope, attempt.item_version_id);
    expect(ports.replay).toHaveBeenCalledWith(expect.anything(), expect.anything(), scope, attempt.course_id, expect.anything(),
      expect.objectContaining({ taskId: id(15), expectedTaskVersion: 1 }));
    expect(JSON.stringify(result)).not.toMatch(/2603|answer|keyRef/);
  });
  it.each([
    ["1*2*3+4", "10"], ["1*2*3+4", "127"], ["1 * 2 * 3 + 4", "10"],
    ["- 3 + 4", "1"], ["+ 3 + 4", "7"], ["1. + 2", "3"],
    ["3\n-\n2", "1"], ["(1+\n1)-1", "1"], ["$1\n\n*2*3+4$", "10"], ["1+\r\n2", "3"],
  ])("withholds authority for unsafe original Markdown %j, including answer %s", async (body, answer) => {
    const f = setup({ stem_snapshot: body,
      blocks: [{ id: spec.blockId, type: "prompt", content: { text: body, interaction: { kind: "numeric" } } }] });
    ports.key.mockResolvedValue({ text: body, answer, interaction: { kind: "numeric" }, sourceRefs: sources });
    expect(await f.run(answer)).toBeNull();
    expect(ports.replay).not.toHaveBeenCalled();
  });
  it.each(["1+2*3+3", " 计算：1 + 2 × 3 + 3 = ? ", "$1*2*3+4$", "$$1*2*3+4$$"])("grades safe original Markdown %j without changing its body", async body => {
    const f = setup({ stem_snapshot: body,
      blocks: [{ id: spec.blockId, type: "prompt", content: { text: body, interaction: { kind: "numeric" } } }] });
    ports.key.mockResolvedValue({ text: body, answer: "10", interaction: { kind: "numeric" }, sourceRefs: sources });
    expect(await f.run("10")).toMatchObject({ outcome: "correct", priorFeedback: false, reservedQualification: { eligible: true } });
    expect(await f.run("127")).toMatchObject({ outcome: "incorrect", priorFeedback: false, reservedQualification: { eligible: true } });
  });
  it.each(["hinted", "revealed"] as const)("preserves declared %s even for a correct answer", async assistance => {
    expect(await setup().run("2603", spec, assistance)).toMatchObject({ outcome: "correct", reservedAssistance: assistance,
      reservedQualification: { eligible: false } });
  });
  it("filters unrelated help before applying direct and post-issue exposure matches", async () => {
    const f = setup();
    await f.run();
    const [parts] = f.query.mock.calls.find(([sql]) => sql[0].startsWith("WITH delivered AS"))!;
    const delivered = parts.join("?").split("SELECT\n      EXISTS")[0]!;
    expect(delivered).toContain("LEFT JOIN opening_learning_attempts bound ON bound.id=h.attempt_id");
    expect(delivered).toContain("LEFT JOIN opening_learning_item_versions item ON item.id=h.item_version_id AND item.workspace_id=h.workspace_id AND item.owner_user_id=?");
    expect(delivered).toContain("LEFT JOIN opening_teaching_activities act ON act.id=COALESCE(h.activity_id,item.activity_id,l.activity_id)\n        AND act.workspace_id=h.workspace_id AND act.owner_user_id=?");
    expect(delivered).toContain("(h.course_id IS NULL OR h.course_id=?)");
    expect(delivered).toContain("(l.course_id IS NULL OR l.course_id=?)");
    expect(delivered).toContain("(bound.course_id IS NULL OR bound.course_id=?)");
    expect(delivered).toContain("(bound.requirement_key IS NULL OR bound.requirement_key=?)");
    const originKey = "h.release_intent->'originReference'->>'requirementKey'";
    const itemKey = "COALESCE(item.evaluation_spec->'courseRequirement'->>'requirementKey',item.evaluation_spec->>'requirementKey')";
    for (const attribute of [originKey, "item.course_id", itemKey, "item.evaluation_spec->'courseRequirement'->>'id'",
      "act.course_id", "act.goal_json->'courseRoute'->>'requirementKey'", "act.goal_json->'courseRoute'->>'requirementId'"]) {
      expect(delivered.replace(/\s+/g, " ")).toContain(`(${attribute} IS NULL OR ${attribute}=?)`);
    }
    expect(delivered).toMatch(/h\.support_domain IS DISTINCT FROM 'language' AND h\.kind IS DISTINCT FROM 'instruction'/);
    expect(delivered).toMatch(/AND \(h\.attempt_id=\? OR h\.problem_id=\?[\s\S]+OR COALESCE\(h.released_at,h.delivered_at,h.created_at\)>=\?/);
  });
  it.each([
    [{ no_help: false, no_reveal: true }, "hinted"],
    [{ no_help: false, no_reveal: false }, "revealed"],
  ] as const)("withholds blind qualification when delivered evidence is %j", async (facts, assistance) => {
    expect(await setup({}, false, facts).run()).toMatchObject({ outcome: "correct", reservedAssistance: assistance,
      reservedQualification: { eligible: false } });
  });
  it.each(["issued_match", "intact", "first_answer", "unaided_response", "no_help", "no_reveal"])("withholds independent evidence when %s fails", async field => {
    expect(await setup({}, false, { [field]: false }).run()).toMatchObject({ outcome: "correct", reservedQualification: { eligible: false } });
  });
  it("does not reconstruct pre-issue history from an issued question", async () => {
    expect(await setup({ pre_issue_history_revision: null }).run()).toMatchObject({ reservedQualification: { eligible: false,
      reasons: expect.arrayContaining([expect.objectContaining({ code: "pre_issue_history_missing" })]) } });
  });
  it.each(["", "2603+0", "2603 m", "not a number"])("withholds authority for nonnumeric answer %j", async answer => {
    expect(await setup().run(answer)).toBeNull();
  });
  it.each([
    { blocks: [] }, { block_order: [] }, { stem_snapshot: "other stem" }, { reserved_requirement_revision: 2 },
    { blocks: [{ id: spec.blockId, type: "prompt", content: { text: "137^19", interaction: { kind: "numeric" } } }], stem_snapshot: "137^19" },
    { blocks: [{ id: spec.blockId, type: "prompt", content: { text: "137*19", interaction: { kind: "numeric", unit: "m" } } }] },
    { blocks: [{ id: spec.blockId, type: "prompt", content: { text: "137*19", interaction: { kind: "numeric" }, figure: "hidden" } }] },
    { blocks: [{ id: spec.blockId, type: "prompt", content: { text: "137*19", interaction: { kind: "choice", options: [{ id: "A", label: "2603" }, { id: "B", label: "2604" }] } } }] },
    { goal_json: null }, { goal_json: {} }, { source_refs: [] },
  ])("rejects malformed or mismatched issued public content %j", async overrides => {
    expect(await setup(overrides).run()).toBeNull();
  });
  it.each([
    null, { text: "137+19", answer: "156", interaction: { kind: "numeric" }, sourceRefs: sources },
    { text: "137*19", answer: "2604", interaction: { kind: "numeric" }, sourceRefs: sources },
    { text: "137*19", answer: "unknown", interaction: { kind: "numeric" }, sourceRefs: sources },
    { text: "137*19", answer: "2603", interaction: { kind: "numeric", unit: "m" }, sourceRefs: sources },
    { text: "137*19", answer: "2603", interaction: { kind: "numeric" }, sourceRefs: [] },
  ])("requires an exact validated private key for this stem %j", async key => {
    const f = setup(); ports.key.mockResolvedValue(key);
    expect(await f.run()).toBeNull();
  });
  it("cannot choose another key via caller-looking spec IDs or a public answer block", async () => {
    const f = setup();
    expect(await f.run("2603", { ...spec, id: id(20) } as TeachingQuestionSpec)).toBeNull();
    expect(await f.run("2603", { ...spec, answerBlockId: id(20) })).toBeNull();
    expect(ports.key).not.toHaveBeenCalled();
    expect(f.query).not.toHaveBeenCalled();
    expect(await setup({}, true).run()).toBeNull();
  });
  it("propagates stale original purpose/task/protocol rejection without capturing a new pin", async () => {
    const f = setup(); ports.replay.mockRejectedValue(Object.assign(new Error("stale original pin"), { code: "CONFLICT" }));
    await expect(f.run()).rejects.toMatchObject({ code: "CONFLICT" });
  });
});
