import { randomUUID } from "node:crypto";
import { expect } from "vitest";
import type { CourseRouteActionResult, CourseRouteRequirementInput, TeachingActivity } from "@aistudy/contracts";
import { DEFAULT_OPENING_ADAPTIVE_PREFS } from "@aistudy/contracts";
import {
  createOpeningAiGradingRepository,
  createOpeningBudgetRepository,
  createOpeningJobRepository,
  createOpeningLearningGoalRepository,
  createOpeningLearningRepository,
  createOpeningPrivacyRepository,
  createOpeningSourceChunksRepository,
  createOpeningSpanSessionRepository,
  createOpeningTeachingContentRepository,
  createOpeningTeachingHintRepository,
  createWorkspacePreferencesRepository,
} from "@aistudy/database";
import { solveSpanProblem, SPAN_REQUIREMENT_KEY } from "@aistudy/domain";
import { getSpanItemIdentity } from "@aistudy/domain/span-heldout-catalog";
import { createOpeningCourseRouteRepository } from "../../../packages/database/src/repositories/opening-course-route";
import { createOpeningLearningAttemptRepository } from "../../../packages/database/src/repositories/opening-learning-attempts";
import { readOpeningLearningCapacity } from "../../../packages/database/src/repositories/opening-learning-capacity";
import { createOpeningLearningDecisionsRepository } from "../../../packages/database/src/repositories/opening-learning-decisions";
import { readOpeningSpanPrerequisiteRepair } from "../../../packages/database/src/repositories/opening-span-prerequisite-runtime";
import { createOpeningCourseSpanSessionInTx } from "../../../packages/database/src/repositories/opening-span-session";
import { createOpeningAttemptService } from "../../../apps/web/src/features/opening/learning/attempt-service";
import { createCourseRouteService } from "../../../apps/web/src/features/opening/teaching/course-route-service";
import { createSpanHintService } from "../../../apps/web/src/features/opening/teaching/span/hint-service";
import { createSpanLessonSessionService } from "../../../apps/web/src/features/opening/teaching/span/lesson-session-service";
import { createSpanPresentationService } from "../../../apps/web/src/features/opening/teaching/span/presentation-service";
import { createSpanReservedService } from "../../../apps/web/src/features/opening/teaching/span/reserved-service";
import { createCompileTeachingUnitHandler } from "../../../apps/worker/src/jobs/compile-teaching-unit";
import { createCompileTeachingUnitWorkerDeps } from "../../../apps/worker/src/runtime/compile-teaching-unit-wiring";
import { rankPedagogy } from "../../fixtures/opening/teaching/rank-pedagogy";
import { backupRows } from "../opening-backup-records-fixture";
import type { controlledCourseGrading } from "../opening-controlled-grade-fixture";
import type { OpeningFixture } from "../opening-fixture";

export interface CourseRouteTestState {
  f: OpeningFixture;
  gradingFixture: ReturnType<typeof controlledCourseGrading>;
}

export function ready(value: CourseRouteActionResult) {
  expect(value.kind, JSON.stringify(value)).toBe("ready");
  if (value.kind !== "ready") throw new Error(JSON.stringify(value));
  return value;
}

export function createCourseRouteTestHelpers(getState: () => CourseRouteTestState) {
  async function seed(count = 1, sourceVersion = 1) {
    const { f } = getState();
    const courseId = randomUUID();
    const rows = backupRows(f.sql, f.scope);
    const sourceId = await rows.source("uploaded", sourceVersion);
    const chunkId = await rows.chunk(sourceId, sourceVersion);
    // This fixture is plain text; visual evidence is covered by dedicated image cases.
    await f.sql`UPDATE opening_source_chunks SET image_object_key=NULL WHERE id=${chunkId}`;
    await f.sql`INSERT INTO courses(id,workspace_id,title,slug)VALUES(${courseId},${f.scope.workspaceId},'Course route',${courseId})`;
    await f.sql`INSERT INTO course_asset_memberships(workspace_id,course_id,asset_type,asset_id,role,visibility)VALUES(${f.scope.workspaceId},${courseId},'source',${sourceId},'core','course')`;
    const goals = createOpeningLearningGoalRepository(f.sql);
    const goal = await goals.create(f.scope, {
      clientKey: randomUUID(),
      courseIds: [courseId],
      title: "掌握全课",
      kind: "custom",
      targetDate: null,
      examDate: null,
      weeklyMinutes: 120,
      priority: 1,
      learningMode: "understand",
      successCriteria: "各要求可独立解释并迁移",
    });
    const requirements: CourseRouteRequirementInput[] = Array.from({ length: count }, (_, position) => ({
      id: randomUUID(),
      stableSkillId: randomUUID(),
      knowledgeNodeId: null,
      requirementKey: `requirement:${position}`,
      title: `矩阵秩${position}`,
      position,
      mandatory: true,
      goalIds: [goal.id],
      prerequisiteIds: [],
      sourceRefs: [{ sourceId, sourceVersion, chunkId }],
      verification: {
        kind: "rubric",
        status: "ready",
        exerciseKeys: ["saved-teaching-question"],
        rubric: "正确应用秩与零空间维数之和等于列数，并说明依据。",
        missingReasons: [],
      },
      origin: "confirmed",
    }));
    const repo = createOpeningCourseRouteRepository(f.sql, { compilerEnabled: true });
    await repo.confirm(f.scope, courseId, { expectedRevisions: [], requirements, confirmScope: true });
    // Ready is a server-side fixture fact, never trusted from a confirmation request.
    for (const requirement of requirements) {
      await f.sql`UPDATE course_requirements SET verification=${f.sql.json(requirement.verification)} WHERE id=${requirement.id} AND workspace_id=${f.scope.workspaceId} AND owner_user_id=${f.scope.ownerUserId}`;
    }
    const start = (index = 0, clientKey = randomUUID()) =>
      repo.start(f.scope, courseId, {
        goalId: goal.id,
        expectedGoalRevision: 1,
        requirementId: requirements[index]!.id,
        expectedRequirementRevision: 1,
        clientKey,
        minutes: 20,
      });
    return { courseId, sourceId, chunkId, goals, goal, requirements, repo, start };
  }

  /** Real job/library/publish/attempt flow; only the model response is a controlled fixture. No external model is called. */
  async function compile(activity: TeachingActivity, variant = 0) {
    const { f } = getState();
    const deps = createCompileTeachingUnitWorkerDeps(f.sql, {
      budget: createOpeningBudgetRepository(f.sql),
      chunks: createOpeningSourceChunksRepository(f.sql),
      privacy: createOpeningPrivacyRepository(f.sql),
    });
    deps.callModel = async (_scope, input, options) => {
      await options.beforeSend?.();
      expect(input.chunks.length).toBeGreaterThan(0);
      return {
        text: JSON.stringify({
          itemTitles: ["秩与零空间"],
          blocks: [
            { type: "text", text: "秩与零空间维数之和等于列数。", citedChunkIds: input.chunks.map((chunk) => chunk.id) },
            { type: "prompt", text: `一个3×${5 + variant * 3}矩阵的秩为2，零空间维数是多少？` },
            {
              type: "answer_key",
              ...rankPedagogy,
              text: `${5 + variant * 3} − 2 = ${3 + variant * 3}`,
              hints: { direction: "先找列数。", concept: "秩与零空间维数之和等于列数。", firstStep: `用${5 + variant * 3}减去2。` },
            },
            { type: "text", text: "再换一个列数验证。" },
            { type: "prompt", text: `一个3×${4 + variant * 3}矩阵的秩为2，零空间维数是多少？` },
            {
              type: "answer_key",
              ...rankPedagogy,
              text: `${4 + variant * 3} − 2 = ${2 + variant * 3}`,
              hints: { direction: "先找列数。", concept: "秩与零空间维数之和等于列数。", firstStep: `用${4 + variant * 3}减去2。` },
            },
          ],
        }),
        citedChunkIds: [],
        requestId: null,
        candidates: [],
        inputTokens: 10,
        outputTokens: 10,
      };
    };
    const [row] = await f.sql`SELECT id FROM opening_jobs WHERE workspace_id=${f.scope.workspaceId} AND kind='compile-teaching-unit' AND payload->>'activityId'=${activity.id}`;
    const job = await createOpeningJobRepository(f.sql).claim(String(row!.id));
    expect(job).not.toBeNull();
    await createCompileTeachingUnitHandler(deps)(job!, job!.payload);
    const content = createOpeningTeachingContentRepository(f.sql);
    const spec = await content.getActivitySpec(f.scope, activity.id);
    expect(spec?.version).toBe(1);
    return spec!;
  }

  async function answer(
    activity: TeachingActivity,
    index = 0,
    outcome: "correct" | "incorrect" = "correct",
    assistance: "independent" | "hinted" = "independent",
    grade = true,
    beforeSubmit?: () => Promise<void>,
  ) {
    const { f, gradingFixture } = getState();
    const spec = await createOpeningTeachingContentRepository(f.sql).getActivitySpec(f.scope, activity.id);
    const blocks = spec!.blockOrder.filter((row) => row.role === "prompt");
    const session = await createOpeningLearningRepository(f.sql).createSession(f.scope, {
      activityId: activity.id,
      courseId: activity.courseId!,
      skillLabel: activity.learnerFocus!.skillLabel,
      sourceIds: activity.sourceIds,
    });
    const service = createOpeningAttemptService(f.sql);
    const attempt = await service.create(f.scope, {
      sessionId: session.id,
      clientKey: randomUUID(),
      teachingBlock: { blockId: blocks[index]!.blockId, contentVersion: 1 },
    });
    const columns = Number(attempt.stemSnapshot!.match(/3×(\d+)/u)![1]);
    if (assistance === "hinted") await createOpeningTeachingHintRepository(f.sql).read(f.scope, { attemptId: attempt.id, level: 1 });
    if (beforeSubmit) await beforeSubmit();
    const original = await service.submit(f.scope, attempt.id, {
      clientKey: randomUUID(),
      answer: outcome === "correct" ? String(columns - 2) : "-99",
      outcome: "unverified",
      assistance,
      verdictSource: "self_report",
    });
    const observation = grade
      ? await gradingFixture.apply(
          createOpeningAiGradingRepository(f.sql),
          f.scope,
          { observationId: original.id },
          {
            outcome,
            confidence: 0.99,
            questionMatch: true,
            feedback: "按保存的秩与零空间标准核对。",
            criteria: [{ label: "秩与零空间", verdict: outcome, feedback: "核对列数减秩。" }],
          },
          "controlled-fixture",
        )
      : original;
    return { attempt, observation, session };
  }

  async function activityDecision(result: ReturnType<typeof ready>) {
    const { f } = getState();
    const decisions = createOpeningLearningDecisionsRepository(f.sql);
    const rows = await decisions.list(f.scope, { layer: "activity", targetId: result.activity.id });
    expect(rows).toHaveLength(1);
    const receipt = rows[0]!;
    expect(receipt).toMatchObject({ selectedAction: result.action, parentDecisionId: null, policyVersion: "course-route-1" });
    expect(receipt.candidates).toContainEqual(expect.objectContaining({ action: result.action, eligible: true }));
    expect(await decisions.get(f.scope, receipt.id)).toEqual(receipt);
    expect(await decisions.get(f.otherScope, receipt.id)).toBeNull();
    return receipt;
  }

  async function confirmSpanContent() {
    const { f } = getState();
    const x = await seed();
    const repo = createOpeningCourseRouteRepository(f.sql, { compilerEnabled: true, exactVerificationEnabled: true });
    const requirement: CourseRouteRequirementInput = {
      ...x.requirements[0]!,
      id: randomUUID(),
      stableSkillId: randomUUID(),
      requirementKey: SPAN_REQUIREMENT_KEY,
      title: "明确确认的二维线性组合",
      verification: { kind: "exact", status: "missing", exerciseKeys: ["forged"], rubric: null, missingReasons: ["client"] },
    };
    const request = {
      expectedRevisions: [{ id: x.requirements[0]!.id, revision: 1 }],
      requirements: [requirement],
      confirmScope: true as const,
      spanBindings: [{ requirementId: requirement.id, exerciseKeys: ["span-example-2d"], confirmContent: true as const }],
    };
    return { ...x, repo, requirement, request };
  }

  async function courseSpanAuthorityFixture(dailyMinutes = 40) {
    const { f } = getState();
    const x = await confirmSpanContent();
    const confirmed = await createCourseRouteService(f.sql).confirm(f.scope, x.courseId, x.request);
    const requirement = confirmed.requirements[0]!.requirement;
    await createWorkspacePreferencesRepository(f.sql).setLearningPreferences(f.scope, {
      assessmentEnabled: true,
      retestSuggestionsEnabled: true,
      automaticRemindersEnabled: false,
    });
    const at = new Date().toISOString();
    await f.sql`UPDATE workspace_preferences SET adaptive_planning=${f.sql.json({
      ...DEFAULT_OPENING_ADAPTIVE_PREFS,
      spanTutorGrants: { [x.courseId]: { enabled: true, dailyMinutes, revision: 1, confirmedAt: at, updatedAt: at, expiresOn: null } },
    })}
      WHERE workspace_id=${f.scope.workspaceId}`;
    const request = {
      courseId: x.courseId,
      goalId: x.goal.id,
      expectedGoalRevision: 1,
      requirementId: requirement.id,
      expectedRequirementRevision: requirement.revision,
      clientKey: randomUUID(),
      minutes: 20,
    };
    const create = () => f.sql.begin((tx) => createOpeningCourseSpanSessionInTx(tx, f.scope, request));
    return { ...x, requirement, writerRequest: request, create };
  }

  async function publicCourseSpan() {
    const { f } = getState();
    const x = await courseSpanAuthorityFixture();
    const service = createCourseRouteService(f.sql);
    const { courseId: _courseId, ...request } = x.writerRequest;
    const result = ready(await service.start(f.scope, x.courseId, request));
    const session = await createOpeningSpanSessionRepository(f.sql).get(f.scope, result.activity.id);
    expect(result.activity.staticLesson?.sessionId).toBe(session!.sessionId);
    return { ...x, service, request, result, session: session! };
  }

  async function prerequisiteRuntimeFixture(
    dailyMinutes = 120,
    initialOutcome: "correct" | "incorrect" = "incorrect",
    helped = false,
  ) {
    const { f } = getState();
    const x = await courseSpanAuthorityFixture(dailyMinutes);
    const service = createCourseRouteService(f.sql);
    const { courseId: _courseId, revision: _revision, lifecycle: _lifecycle, approvedAt: _approvedAt, ...definition } = x.requirement;
    const target: CourseRouteRequirementInput = {
      ...x.requirements[0]!,
      id: randomUUID(),
      stableSkillId: randomUUID(),
      requirementKey: "requirement:target",
      prerequisiteIds: [x.requirement.id],
      position: 1,
    };
    await service.confirm(f.scope, x.courseId, {
      expectedRevisions: [{ id: x.requirement.id, revision: x.requirement.revision }],
      requirements: [definition, target],
      confirmScope: true,
      spanBindings: [{ requirementId: x.requirement.id, exerciseKeys: ["span-example-2d"], confirmContent: true }],
    });
    const { courseId: _ignored, ...request } = x.writerRequest;
    const started = ready(await service.start(f.scope, x.courseId, request));
    const session = (await createOpeningSpanSessionRepository(f.sql).get(f.scope, started.activity.id))!;
    const attempt = (await createOpeningLearningAttemptRepository(f.sql).listByActivity(f.scope, session.activityId))[0]!;
    const problem = attempt.spanExercise!;
    const solution = solveSpanProblem(problem);
    if (solution.kind !== "unique") throw new Error("real prerequisite fixture requires unique coefficients");
    if (helped) await createSpanHintService(f.sql).read(f.scope, { attemptId: attempt.id, level: 1 });
    const observation = await createOpeningAttemptService(f.sql).submit(f.scope, attempt.id, {
      clientKey: randomUUID(),
      answer: JSON.stringify({
        membership: "in_span",
        coefficients: initialOutcome === "correct" ? solution.coefficients : ["0", "0"],
        equation: {
          vectors: initialOutcome === "correct" ? problem.vectors : [["999", "0"], ["0", "999"]],
          target: problem.target,
        },
        coordinateChecks: problem.target,
      }),
      outcome: "unverified",
      assistance: "independent",
    });
    expect(observation).toMatchObject({
      outcome: initialOutcome,
      verdictSource: "deterministic",
      serverEvaluation: { evaluatorVersion: "span-exact-v1", skills: { equation: initialOutcome } },
    });
    const targetRequest = { ...request, requirementId: target.id, expectedRequirementRevision: 1, clientKey: randomUUID() };
    return {
      ...x,
      service,
      target,
      attempt,
      observation,
      targetRequest,
      startB: () => service.start(f.scope, x.courseId, targetRequest),
    };
  }

  async function allWorkspaceRows() {
    const { f } = getState();
    const tables = await f.sql<{ name: string }[]>`SELECT c.table_name AS name FROM information_schema.columns c
      JOIN information_schema.tables t ON t.table_schema=c.table_schema AND t.table_name=c.table_name
      WHERE c.table_schema='public' AND c.column_name='workspace_id' AND t.table_type='BASE TABLE' ORDER BY c.table_name`;
    // One result per table, including empty tables. Keep JSON as text so that
    // adjacent bigint values remain distinct even beyond JS's safe integers.
    const selects = tables.map(({ name }) => {
      if (!/^[a-z_][a-z0-9_]*$/.test(name)) throw new Error('Unexpected synthetic table identifier');
      return `SELECT '${name}' AS name, jsonb_agg(t ORDER BY to_jsonb(t)::text)::text AS rows FROM public."${name}" t WHERE workspace_id=$1`;
    });
    selects.push("SELECT 'workspaces' AS name, jsonb_agg(t)::text AS rows FROM public.workspaces t WHERE id=$1");
    return f.sql.unsafe<{ name: string; rows: string | null }[]>(selects.join(' UNION ALL ') + ' ORDER BY name', [f.scope.workspaceId]);
  }

  async function runtimeSnapshot(courseId: string) {
    const { f } = getState();
    return {
      activities: await f.sql`SELECT * FROM opening_teaching_activities WHERE course_id=${courseId} ORDER BY id`,
      sessions: await f.sql`SELECT * FROM opening_learning_sessions WHERE course_id=${courseId} ORDER BY id`,
      attempts: await f.sql`SELECT * FROM opening_learning_attempts WHERE course_id=${courseId} ORDER BY id`,
      receipts: await f.sql`SELECT * FROM opening_learning_decisions WHERE workspace_id=${f.scope.workspaceId} ORDER BY id`,
      history: await f.sql`SELECT * FROM opening_workspace_history_revisions WHERE workspace_id=${f.scope.workspaceId}`,
      capacity: await readOpeningLearningCapacity(f.sql, f.scope),
    };
  }

  async function finishPrerequisiteBlock(
    confirmationOutcome: "correct" | "incorrect" = "correct",
    prepared?: { fixture: Awaited<ReturnType<typeof prerequisiteRuntimeFixture>>; started: ReturnType<typeof ready> },
  ) {
    const { f } = getState();
    const x = prepared?.fixture ?? (await prerequisiteRuntimeFixture());
    const started = prepared?.started ?? ready(await x.startB());
    const lessons = createOpeningSpanSessionRepository(f.sql);
    const issuer = createSpanReservedService(f.sql);
    let session = (await lessons.get(f.scope, started.activity.id))!;
    const plan = (await readOpeningSpanPrerequisiteRepair(f.sql, f.scope, session.activityId))!;
    const save = (moveId: typeof session.moveId) =>
      lessons.save(f.scope, session.activityId, {
        expectedRevision: session.revision,
        intent: session.intent,
        moveId,
        status: "active",
      });
    await expect(save("self_study-reserved")).rejects.toMatchObject({ code: "CONFLICT" });
    await expect(save("self-faded")).rejects.toMatchObject({ code: "CONFLICT" });
    const shown = await createSpanPresentationService(f.sql).read(f.scope, {
      activityId: session.activityId,
      prerequisiteRepairVersion: 1,
      stage: "example",
      clientKey: randomUUID(),
    });
    expect(shown.problem.id).toBe(plan.teachingExample.problemId);
    const [exposure] = await f.sql`SELECT delivered,released_at FROM opening_help_exposures WHERE id=${shown.exposureReceipt.id}`;
    expect(exposure!.delivered).toBe(true);
    expect(exposure!.released_at).not.toBeNull();
    session = await save("self-faded");
    const issue = (stage: "variant" | "confirmation") =>
      issuer.issue(f.scope, {
        activityId: session.activityId,
        prerequisiteRepairVersion: 1,
        expectedRevision: session.revision,
        stage,
        clientKey: randomUUID(),
      });
    await expect(issue("confirmation")).rejects.toMatchObject({ code: "CONFLICT" });
    const variant = await issue("variant");
    expect(variant.spanExercise!.id).toBe(plan.practiceVariant.problemId);
    expect((await issue("variant")).id).toBe(variant.id);
    await expect(save("self_study-reserved")).rejects.toMatchObject({ code: "CONFLICT" });
    const submit = async (attempt: typeof variant, outcome: "correct" | "incorrect" = "correct") => {
      const problem = attempt.spanExercise!;
      const solution = solveSpanProblem(problem);
      if (solution.kind !== "unique") throw new Error("real finite fixture requires unique coefficients");
      return createOpeningAttemptService(f.sql).submit(f.scope, attempt.id, {
        clientKey: randomUUID(),
        answer: JSON.stringify({
          membership: "in_span",
          coefficients: outcome === "correct" ? solution.coefficients : ["0", "0"],
          equation: { vectors: problem.vectors, target: problem.target },
          coordinateChecks: problem.target,
        }),
        outcome: "unverified",
        assistance: "independent",
      });
    };
    expect(await submit(variant)).toMatchObject({ outcome: "correct", serverEvaluation: { coreEvidenceComplete: true } });
    session = await save("self_study-reserved");
    const before = await runtimeSnapshot(x.courseId);
    await createSpanLessonSessionService(f.sql).read(f.scope, x.courseId, session.activityId);
    expect(await runtimeSnapshot(x.courseId)).toEqual(before);
    const confirmation = await issue("confirmation");
    expect(getSpanItemIdentity(confirmation.spanExercise!.id)?.purpose).toBe("validation");
    expect(confirmation.courseRequirement?.id).toBe(x.requirement.id);
    expect(confirmation.spanExercise!.familyId).toBe(variant.spanExercise!.familyId);
    expect(confirmation.spanExercise!.id).not.toBe(x.attempt.spanExercise!.id);
    expect((await issue("confirmation")).id).toBe(confirmation.id);
    const observed = await submit(confirmation, confirmationOutcome);
    expect(observed).toMatchObject({ outcome: confirmationOutcome, verdictSource: "deterministic" });
    if (confirmationOutcome === "correct") {
      expect(observed.serverEvaluation).toMatchObject({ evaluatorVersion: "span-exact-v1", coreEvidenceComplete: true });
    }
    expect(observed.eligibility?.usableForDelayedCheck).not.toBe("yes");
    await expect(
      lessons.save(f.scope, session.activityId, {
        expectedRevision: session.revision,
        intent: session.intent,
        moveId: session.moveId,
        status: "completed",
      }),
    ).rejects.toMatchObject({ code: "CONFLICT" });
    return {
      ...x,
      session,
      plan,
      confirmation,
      observed,
      returnRequest: {
        activityId: session.activityId,
        prerequisiteRepairVersion: 1 as const,
        expectedRevision: session.revision,
        observationId: observed.id,
        clientKey: randomUUID(),
      },
    };
  }

  return {
    ready,
    seed,
    compile,
    answer,
    activityDecision,
    confirmSpanContent,
    courseSpanAuthorityFixture,
    publicCourseSpan,
    prerequisiteRuntimeFixture,
    allWorkspaceRows,
    runtimeSnapshot,
    finishPrerequisiteBlock,
  };
}
