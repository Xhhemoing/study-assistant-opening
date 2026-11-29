import { describe, expect, it, vi } from "vitest";
import { reservedArithmeticIdentity, readOpeningReservedSupply } from "./opening-course-reserved-selection";
import type { CourseRequirement } from "@aistudy/contracts";
import type { Sql } from "postgres";

describe("private inventory is not exposure qualification", () => {
  it.each([
    { requirementKey: "rank", verification: { kind: "rubric" } },
    { requirementKey: "arithmetic", verification: { kind: "rubric" } },
  ])("does not query or certify unsupported inventory %#", async requirement => {
    const db = (() => { throw new Error("unsupported producer must not resolve or authorize a question"); }) as unknown as Sql;
    expect(await readOpeningReservedSupply(db, { workspaceId: "workspace", ownerUserId: "owner" }, requirement as CourseRequirement))
      .toEqual({ status: "missing", available: 0, reason: "本要求的私有生成与身份校验题型尚不支持" });
  });

  it("excludes a fresh expression from an exposed family in the default supply", async () => {
    const sourceId = "10000000-0000-4000-8000-000000000001";
    const requirementId = "10000000-0000-4000-8000-000000000002";
    const reservedQuestionId = "10000000-0000-4000-8000-000000000003";
    const identityRefId = "10000000-0000-4000-8000-000000000004";
    const keyRefId = "10000000-0000-4000-8000-000000000005";
    const scope = { workspaceId: "workspace", ownerUserId: "owner" };
    const requirement = { id: requirementId, courseId: "course", revision: 1, requirementKey: "arithmetic",
      sourceRefs: [{ sourceId, sourceVersion: 1 }], verification: { kind: "exact" } } as CourseRequirement;
    const identity = { protocolVersion: "reserved-arithmetic-1", reservedQuestionId, identityRefId, requirementId,
      requirementRevision: 1, sourceRefs: [{ sourceId, version: 1 }], expression: "137*19", familyId: "arithmetic:*", answerRole: "answer_key" };
    const candidate = { id: reservedQuestionId, identity_ref_id: identityRefId, identity_json: identity, family_id: identity.familyId,
      source_versions: { [sourceId]: 1 }, question_json: { text: "137*19" }, interaction_json: { kind: "numeric" }, key_ref_id: keyRefId,
      key_json: { keyRefId, identity, answer: "2603", verification: { kind: "deterministic_evaluator", evaluatorId: "arithmetic", evaluatorVersion: "reserved-arithmetic-1" } } };
    const db = ((parts: TemplateStringsArray | string[]) => {
      const query = parts.join(" ");
      if (query.includes("FROM opening_sources")) return [{ id: sourceId, version: 1 }];
      if (query.includes("FROM opening_source_chunks")) return [{ id: "chunk" }];
      if (query.includes("FROM opening_course_reserved_questions")) return [candidate];
      return [];
    }) as unknown as Sql;
    const readExposure = vi.fn(async () => ({ coverage: "complete" as const, exactExposed: false, familyExposed: true, reason: null }));
    const ports = { readExposure };
    expect(await readOpeningReservedSupply(db, scope, requirement, undefined, ports)).toMatchObject({ status: "missing", available: 0 });
    expect(await readOpeningReservedSupply(db, scope, requirement, { kind: "new_question" }, ports)).toMatchObject({ status: "ready", available: 1 });
  });
});

describe("private arithmetic identity", () => {
  it("recognizes exact rendering aliases without treating a new UUID as a new condition", () => {
    expect(reservedArithmeticIdentity("计算：12 × 7？")).toEqual(reservedArithmeticIdentity("12*7"));
    expect(reservedArithmeticIdentity("12+7")?.expression).not.toBe(reservedArithmeticIdentity("13+7")?.expression);
    expect(reservedArithmeticIdentity("12+7")?.familyId).toBe(reservedArithmeticIdentity("13+7")?.familyId);
    expect(reservedArithmeticIdentity("12*7")?.familyId).not.toBe(reservedArithmeticIdentity("12+7")?.familyId);
    expect(reservedArithmeticIdentity("7+12")?.value).toBe(reservedArithmeticIdentity("12+7")?.value);
  });
  it.each(["图中求面积", "x+1", "1/0", "1 1/2 + 3", "12+7 meters", "12+7; process.exit()"])("does not invent exact identity for %s", text => {
    expect(reservedArithmeticIdentity(text)).toBeNull();
  });
});
