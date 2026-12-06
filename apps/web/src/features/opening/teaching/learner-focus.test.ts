import { expect, it } from "vitest";
import { teachingLearnerFocusSchema } from "@aistudy/contracts";
import {
  ADAPTIVE_STRATEGY_VERSION, assembleLearnerSnapshot, buildAdaptivePlacement,
  type LearnerSnapshotSources, type PrerequisiteDrilldownContext, type SnapshotObservation,
} from "@aistudy/domain";
import type { LearnerSnapshotRead } from "../planning/learner-snapshot-service";
import { teachingLearnerFocus } from "./learner-focus";

const courseId = "11111111-1111-4111-8111-111111111111";
function read(correct: SnapshotObservation["verifiedCorrect"], assisted = false): LearnerSnapshotRead {
  const sources: LearnerSnapshotSources = {
    date: "2026-10-16", timeZone: "UTC", dueCardCount: 0, tasks: [],
    courses: [{ courseId, title: "Math", goal: null, hasUsableMaterials: true, evidenceStatus: "available", knowledgeNodes: [],
      summaries: [{ skillLabel: "Linear Algebra", status: correct === "yes" && !assisted ? "observed_independent" : "needs_check", lastObservedAt: "2026-10-16T08:00:00Z" }],
      observations: [{ id: "22222222-2222-4222-8222-222222222222", skillLabel: "Linear Algebra", attemptedAt: "2026-10-16T08:00:00Z",
        usableForCurrentVersion: "yes", verifiedCorrect: correct, independentAttempt: assisted ? "no" : "yes", assistance: assisted ? "hinted" : "independent", problemId: null }],
    }],
  };
  return { sources, snapshot: assembleLearnerSnapshot(sources), autonomy: "copilot", plannerInputRevision: "r1",
    dataStatus: { evidence: "available", goals: "available", dueCards: "available" }, metrics: { reads: 4, durationMs: 1 } };
}

it.each([
  ["unknown", "diagnose"], ["no", "targeted_explain"], ["yes", "transfer_check"],
] as const)("maps %s evidence for the actual task skill to %s", (correct, activityKind) => {
  const result = teachingLearnerFocus(read(correct), courseId, " LINEAR algebra ", false);
  expect(result).toMatchObject({ skillLabel: "Linear Algebra", activityKind, strategyVersion: ADAPTIVE_STRATEGY_VERSION });
  expect(result?.focusObservationId).toBe(correct === "no" ? "22222222-2222-4222-8222-222222222222" : null);
});

it.each([
  { verifiedCorrect: "unknown" as const, independentAttempt: "unknown" as const, reasonCode: "unverified_only" },
  { verifiedCorrect: "yes" as const, independentAttempt: "no" as const, reasonCode: "needs_check" },
])("does not trust an independent summary over current $verifiedCorrect/$independentAttempt facts", fact => {
  const value = read("yes"), source = value.sources.courses[0]!;
  source.observations = [{ ...source.observations[0]!, verifiedCorrect: fact.verifiedCorrect,
    independentAttempt: fact.independentAttempt, assistance: "unknown" }];
  // Intentionally keep the previously read snapshot summary independent.
  expect(value.snapshot.courses[0]!.skills[0]!.status).toBe("observed_independent");
  expect(teachingLearnerFocus(value, courseId, "Linear Algebra", false)).toMatchObject({
    activityKind: "diagnose", reasonCode: fact.reasonCode, focusObservationId: null, recentAssistance: ["unknown"],
  });
});

it("uses canonical ordering for shuffled observations and stable ties without mutating the source", () => {
  const value = read("yes"), source = value.sources.courses[0]!, base = source.observations[0]!;
  const earlier = { ...base, id: "z", attemptedAt: "2026-10-15T08:00:00Z" };
  const tiedWrong = { ...base, id: "a", verifiedCorrect: "no" as const, independentAttempt: "no" as const };
  const tiedCorrect = { ...base, id: "b" };
  for (const observations of [[earlier, tiedCorrect, tiedWrong], [tiedWrong, earlier, tiedCorrect]]) {
    source.observations = observations;
    const originalOrder = observations.map(row => row.id);
    expect(teachingLearnerFocus(value, courseId, "Linear Algebra", false)).toMatchObject({
      activityKind: "targeted_explain", reasonCode: "verified_incorrect", focusObservationId: "a",
    });
    expect(source.observations.map(row => row.id)).toEqual(originalOrder);
  }
});

it("does not let older success plus an independent summary confirm the newest unknown attempt", () => {
  const value = read("yes"), source = value.sources.courses[0]!, base = source.observations[0]!;
  source.observations = [base, { ...base, id: "latest-unknown", attemptedAt: "2026-10-17T00:00:00Z",
    verifiedCorrect: "unknown", independentAttempt: "unknown", assistance: "unknown" }];
  expect(teachingLearnerFocus(value, courseId, "Linear Algebra", false)).toMatchObject({
    activityKind: "diagnose", reasonCode: "needs_check", focusObservationId: null,
    recentAssistance: ["unknown", "independent"],
  });
});

it("does not borrow current independent evidence from another course/requirement or stale rows", () => {
  const value = read("yes"), source = value.sources.courses[0]!, base = source.observations[0]!;
  source.observations = [
    { ...base, id: "stale", attemptedAt: "2026-10-18T00:00:00Z", usableForCurrentVersion: "no" },
    { ...base, id: "other-requirement", requirementKey: "other" },
    { ...base, id: "current", verifiedCorrect: "unknown", independentAttempt: "unknown", assistance: "unknown" },
  ];
  value.sources.courses.push({ ...source, courseId: "other-course", observations: [{ ...base, id: "other-course-success" }] });
  expect(teachingLearnerFocus(value, courseId, "Linear Algebra", false, null)).toMatchObject({
    requirementKey: null, activityKind: "diagnose", reasonCode: "unverified_only", focusObservationId: null,
    recentAssistance: ["unknown"], recentErrors: [],
  });
  expect(teachingLearnerFocus(value, courseId, "Linear Algebra", true, null)).toMatchObject({
    activityKind: "full_explain", reasonCode: "requested_full", focusObservationId: null,
  });
});

it("keeps assisted success separate and honors an explicit full explanation", () => {
  expect(teachingLearnerFocus(read("yes", true), courseId, "Linear Algebra", false)?.activityKind).toBe("reduced_help_practice");
  expect(teachingLearnerFocus(read("no"), courseId, "Linear Algebra", true)).toMatchObject({ activityKind: "full_explain", focusObservationId: null });
});

it("uses the selected observation's optional pre-answer confidence and returns a valid teaching focus", () => {
  const value = read("yes");
  const { id } = value.sources.courses[0]!.observations[0]!;
  const legacy = teachingLearnerFocus(value, courseId, "Linear Algebra", false);
  const focused = teachingLearnerFocus(value, courseId, "Linear Algebra", false, undefined, new Date("2026-10-16T10:00:00Z"), {
    metacognition: { byObservationId: new Map([[id, { preAnswerConfidence: "guessing" }]]) },
  });
  expect(legacy?.reasonCode).toBe("independent");
  expect(focused).toEqual({ ...legacy, reasonCode: "correct_needs_independent_check" });
  expect(teachingLearnerFocusSchema.safeParse(focused).success).toBe(true);
});

it("selects the precise requirement and leaves ambiguous label-only tasks in diagnosis", () => {
  const value = read("yes");
  const source = value.sources.courses[0]!;
  source.summaries = [{ ...source.summaries[0]!, requirementKey: "calculate" },
    { ...source.summaries[0]!, requirementKey: "prove", status: "needs_check" }];
  source.observations = [{ ...source.observations[0]!, requirementKey: "calculate" },
    { ...source.observations[0]!, id: "33333333-3333-4333-8333-333333333333", requirementKey: "prove", verifiedCorrect: "no" }];
  value.snapshot = assembleLearnerSnapshot(value.sources);
  expect(teachingLearnerFocus(value, courseId, "Linear Algebra", false, "calculate"))
    .toMatchObject({ requirementKey: "calculate", activityKind: "transfer_check", focusObservationId: null });
  expect(teachingLearnerFocus(value, courseId, "Linear Algebra", false, "prove"))
    .toMatchObject({ requirementKey: "prove", activityKind: "targeted_explain", focusObservationId: "33333333-3333-4333-8333-333333333333" });
  expect(teachingLearnerFocus(value, courseId, "Linear Algebra", false))
    .toMatchObject({ activityKind: "diagnose", focusObservationId: null, recentAssistance: [] });
  expect(teachingLearnerFocus(value, courseId, null, false))
    .toMatchObject({ requirementKey: "prove", activityKind: "targeted_explain" });
});

it("does not borrow another course's observations or turn unavailable evidence into a diagnosis", () => {
  const value = read("no");
  expect(teachingLearnerFocus(value, "other-course", "Linear Algebra", false)).toBeNull();
  const sources = { ...value.sources, courses: value.sources.courses.map(course => ({ ...course, evidenceStatus: "unavailable" as const })) };
  expect(teachingLearnerFocus({ ...value, sources }, courseId, "Linear Algebra", false)).toBeNull();
});

it("captures the goal strategy and one bounded prerequisite while preserving the original skill and error", () => {
  const value = read("no");
  const source = value.sources.courses[0]!;
  source.goal = { targetDate: "2026-10-20", kind: "final-exam", weeklyMinutes: 300, learningMode: "auto", priority: 4 };
  source.knowledgeNodes = [{ id: "33333333-3333-4333-8333-333333333333", title: "Arithmetic", prerequisiteIds: [] },
    { id: "44444444-4444-4444-8444-444444444444", title: "Linear Algebra", prerequisiteIds: ["33333333-3333-4333-8333-333333333333"] }];
  source.observations = [...source.observations, { ...source.observations[0]!, id: "55555555-5555-4555-8555-555555555555", skillLabel: "Arithmetic" }];
  const now = new Date("2026-10-16T12:00:00Z");
  const focus = teachingLearnerFocus(value, courseId, "Linear Algebra", false, undefined, now);
  expect(focus).toMatchObject({ skillLabel: "Linear Algebra", focusObservationId: source.observations[0]!.id,
    goalContext: { mode: "exam", daysRemaining: 4, priority: 4 },
    prerequisiteRepair: { skillLabel: "Arithmetic", returnToSkillLabel: "Linear Algebra", maxMinutes: 5 } });
  source.goal = { ...source.goal, learningMode: "understand" };
  expect(teachingLearnerFocus(value, courseId, "Linear Algebra", true, undefined, now)).toMatchObject({
    activityKind: "full_explain", goalContext: { mode: "understand" }, prerequisiteRepair: { maxMinutes: 10 },
  });
});

it("keeps a near-term interest goal in understanding mode instead of inferring an exam", () => {
  const value = read("no");
  value.sources.courses[0]!.goal = { targetDate: "2026-10-20", kind: "interest", weeklyMinutes: 300, learningMode: "auto", priority: 4 };
  expect(teachingLearnerFocus(value, courseId, "Linear Algebra", false, undefined, new Date("2026-10-16T12:00:00Z")))
    .toMatchObject({ activityKind: "targeted_explain", focusObservationId: "22222222-2222-4222-8222-222222222222",
      goalContext: { mode: "understand", daysRemaining: 4, priority: 4, prerequisiteBudgetMinutes: 10 } });
});

it("keeps local-day goal timing separate from elapsed prerequisite evidence age", () => {
  const value = read("no");
  value.sources.date = "2026-10-17";
  const source = value.sources.courses[0]!;
  source.goal = { targetDate: "2026-10-20", weeklyMinutes: 300 };
  source.knowledgeNodes = [{ id: "a", title: "Arithmetic", prerequisiteIds: [] }, { id: "b", title: "Linear Algebra", prerequisiteIds: ["a"] }];
  source.observations = [...source.observations, { ...source.observations[0]!, id: "pre", skillLabel: "Arithmetic", attemptedAt: "2026-10-18T03:00:00Z" }];
  expect(teachingLearnerFocus(value, courseId, "Linear Algebra", false, undefined, new Date("2026-10-17T20:05:00-07:00")))
    .toMatchObject({ goalContext: { daysRemaining: 3 }, prerequisiteRepair: { skillLabel: "Arithmetic" } });
});

it("does not insert a prerequisite detour when the current target already has independent evidence", () => {
  const value = read("yes");
  const source = value.sources.courses[0]!;
  source.knowledgeNodes = [{ id: "a", title: "Arithmetic", prerequisiteIds: [] }, { id: "b", title: "Linear Algebra", prerequisiteIds: ["a"] }];
  source.observations = [...source.observations, { ...source.observations[0]!, id: "pre", skillLabel: "Arithmetic", verifiedCorrect: "no" }];
  expect(teachingLearnerFocus(value, courseId, "Linear Algebra", false)).toMatchObject({ activityKind: "transfer_check" });
  expect(teachingLearnerFocus(value, courseId, "Linear Algebra", false)?.prerequisiteRepair).toBeUndefined();
});

it("passes only current, same-requirement historical errors to teaching", () => {
  const value = read("no"), source = value.sources.courses[0]!;
  const base = source.observations[0]!;
  const error = { observationId: base.id, label: "符号", feedback: "漏掉负号", source: "ai_feedback" as const };
  source.observations = [{ ...base, errors: [error] },
    { ...base, id: courseId, requirementKey: "another", errors: [{ ...error, feedback: "其他要求" }] },
    { ...base, id: courseId, usableForCurrentVersion: "no", errors: [{ ...error, feedback: "旧材料" }] }];
  expect(teachingLearnerFocus(value, courseId, "Linear Algebra", false)?.recentErrors).toEqual([error]);
});

it("uses placement for an unobserved node and preserves the teaching focus contract", () => {
  const value = read("yes"), source = value.sources.courses[0]!;
  source.knowledgeNodes = [
    { id: "arithmetic", title: "Arithmetic", prerequisiteIds: [] },
    { id: "algebra", title: "Linear Algebra", prerequisiteIds: ["arithmetic"] },
  ];
  const { placementRoutesByNodeId } = buildAdaptivePlacement(source)!;
  const legacy = teachingLearnerFocus(value, courseId, "Arithmetic", false);
  expect(JSON.stringify(teachingLearnerFocus(value, courseId, "Arithmetic", false, undefined, undefined, {})))
    .toBe(JSON.stringify(legacy));
  expect(legacy?.activityKind).toBe("diagnose");
  const focus = teachingLearnerFocus(value, courseId, "Arithmetic", false, undefined, undefined, { placementRoutesByNodeId });
  expect(focus).toMatchObject({ activityKind: "transfer_check", reasonCode: "correct_needs_independent_check" });
  expect(focus?.prerequisiteRepair).toBeUndefined();
  expect(teachingLearnerFocusSchema.safeParse(focus).success).toBe(true);
});

it("applies the confirmed prerequisite repair and restores the original error when probes pass", () => {
  const value = read("no"), source = value.sources.courses[0]!, original = source.observations[0]!;
  source.knowledgeNodes = [
    { id: "arithmetic", title: "Arithmetic", prerequisiteIds: [] },
    { id: "algebra", title: "Linear Algebra", prerequisiteIds: ["arithmetic"] },
  ];
  source.observations = [original, { ...original, id: "pre", skillLabel: "Arithmetic" }];
  const now = new Date("2026-10-16T12:00:00Z");
  const probePool = ["p1", "p2"].map(itemId => ({
    itemId, familyId: itemId, chapterId: "opening", requiredSkillIds: ["arithmetic"],
    guess: 0.1, slip: 0.1, estimatedSeconds: 30,
  }));
  const context = (correct: boolean): PrerequisiteDrilldownContext => ({
    probePool, observations: probePool.map(({ itemId }) => ({ itemId, observationId: `obs-${itemId}`, correct })),
    originalContext: { originalAttemptId: original.id, originalItemId: "problem", frozenDraftText: "x=", frozenCursorOffset: 2, startedAtMs: 0 },
  });
  expect(teachingLearnerFocus(value, courseId, "Linear Algebra", false, undefined, now, { drilldown: context(false) }))
    .toMatchObject({ focusObservationId: original.id, prerequisiteRepair: { nodeId: "arithmetic", targetNodeId: "algebra" } });
  source.observations = [...source.observations, { ...original, id: courseId, problemId: "another-problem",
    verifiedCorrect: "yes", attemptedAt: "2026-10-16T09:00:00Z" }];
  const restored = teachingLearnerFocus(value, courseId, "Linear Algebra", false, undefined, now, { drilldown: context(true) });
  expect(restored).toMatchObject({ activityKind: "targeted_explain", reasonCode: "verified_incorrect", focusObservationId: original.id });
  expect(restored?.prerequisiteRepair).toBeUndefined();
});

it("emits schema-valid PUSH_LIMIT scaffoldPolicy at >=5 distinct independent attempts (>80%) and reinstates after consecutive errors", () => {
  const value = read("yes"), source = value.sources.courses[0]!, base = source.observations[0]!;
  const makeObs = (count: number, wrongIndices = new Set<number>()): SnapshotObservation[] =>
    Array.from({ length: count }, (_, idx) => {
      const ts = new Date(Date.parse("2026-10-16T08:00:00Z") + (count - idx) * 60_000).toISOString();
      return {
        ...base,
        id: `33333333-3333-4333-8333-3333333333${String(idx).padStart(2, "0")}`,
        problemId: `44444444-4444-4444-8444-4444444444${String(idx).padStart(2, "0")}`,
        attemptedAt: ts,
        submittedAt: ts,
        verifiedCorrect: wrongIndices.has(idx) ? "no" : "yes",
        independentAttempt: "yes",
        assistance: "independent",
      };
    });

  // 4/5 = 80% -> no PUSH_LIMIT policy emitted
  source.observations = makeObs(5, new Set([4]));
  const at80 = teachingLearnerFocus(value, courseId, "Linear Algebra", false);
  expect(at80?.scaffoldPolicy).toBeUndefined();

  // 5/5 = 100% -> PUSH_LIMIT emitted and valid against strict schema
  source.observations = makeObs(5);
  const withdrawn = teachingLearnerFocus(value, courseId, "Linear Algebra", false);
  expect(withdrawn).toMatchObject({
    activityKind: "transfer_check",
    reasonCode: "independent",
    scaffoldPolicy: { mode: "push_limit", pushLimit: 5, independentFirstAttemptCount: 5, verifiedCorrectCount: 5 },
  });
  expect(teachingLearnerFocusSchema.safeParse(withdrawn).success).toBe(true);

  // 5/5 verified independent successes + 1 newer ungraded attempt -> needs_check diagnosis MUST NOT emit push_limit
  source.observations = [
    {
      ...base,
      id: "33333333-3333-4333-8333-333333333399",
      problemId: "44444444-4444-4444-8444-444444444499",
      attemptedAt: "2026-10-16T09:00:00.000Z",
      submittedAt: "2026-10-16T09:00:00.000Z",
      verifiedCorrect: "unknown",
      independentAttempt: "yes",
      assistance: "independent",
    },
    ...makeObs(5),
  ];
  const ungradedAfterMastery = teachingLearnerFocus(value, courseId, "Linear Algebra", false);
  expect(ungradedAfterMastery).toMatchObject({
    activityKind: "diagnose",
    reasonCode: "needs_check",
  });
  expect(ungradedAfterMastery?.scaffoldPolicy?.mode).not.toBe("push_limit");
  expect(ungradedAfterMastery?.scaffoldPolicy).toBeUndefined();

  // 9/11 = 81.8% with two latest consecutive errors -> reinstated standard mode
  source.observations = makeObs(11, new Set([0, 1]));
  const reinstated = teachingLearnerFocus(value, courseId, "Linear Algebra", false);
  expect(reinstated).toMatchObject({
    activityKind: "targeted_explain",
    scaffoldPolicy: {
      mode: "standard",
      pushLimit: 5,
      independentFirstAttemptCount: 11,
      verifiedCorrectCount: 9,
      reinstatedByRecentErrors: true,
    },
  });
  expect(teachingLearnerFocusSchema.safeParse(reinstated).success).toBe(true);

  // Strict schema invariants: pushLimit must be literal 5 and push_limit requires >=5 & >80% & not reinstated
  for (const invalidScaffoldPolicy of [
    { mode: "push_limit", pushLimit: 6, independentFirstAttemptCount: 6, verifiedCorrectCount: 6 },
    { mode: "push_limit", pushLimit: 5, independentFirstAttemptCount: 5, verifiedCorrectCount: 4 },
    { mode: "push_limit", pushLimit: 5, independentFirstAttemptCount: 4, verifiedCorrectCount: 4 },
    { mode: "push_limit", pushLimit: 5, independentFirstAttemptCount: 5, verifiedCorrectCount: 5, reinstatedByRecentErrors: true },
    { mode: "standard", pushLimit: 5, independentFirstAttemptCount: 3, verifiedCorrectCount: 4 },
  ]) {
    expect(teachingLearnerFocusSchema.safeParse({ ...withdrawn, scaffoldPolicy: invalidScaffoldPolicy }).success).toBe(false);
  }
});
