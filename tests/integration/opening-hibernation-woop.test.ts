import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createAuthRuntime } from "../../apps/web/src/features/auth/service";
import { setAuthRuntimeForTests } from "../../apps/web/src/server/runtime";
import { GET as getOverview } from "../../apps/web/src/app/api/opening/planning/long-term/route";
import { GET as getLifecycleCommitments, POST as postLifecycle } from "../../apps/web/src/app/api/opening/planning/long-term/lifecycle/route";
import {
  createCardRepository,
  createLearningGoalInTx,
  createOpeningLongTermPlanningRepository,
  createOpeningPlanningSettingsRepository,
  readLearningGoal,
} from "@aistudy/database";
import { SYNTHESIS_ARTIFACT_KIND_LABELS } from "@aistudy/domain";
import { backupRows } from "./opening-backup-records-fixture";
import { createOpeningFixture, type OpeningFixture } from "./opening-fixture";

const PLANNING_SETTINGS = {
  weekOneMonday: "2026-09-07",
  periodTimes: {},
  dailyWindow: { start: "08:00", end: "18:00" },
  lunch: { start: "12:00", end: "13:00" },
  dinner: { start: "18:00", end: "19:00" },
  sleep: { start: "23:00", end: "07:00" },
  timeZone: "UTC",
};

describe("Wave A-1b integration: course hibernation, honest wake-up debt write-down, WOOP, and 14-day synthesis cycle", () => {
  let f: OpeningFixture;
  let runtime: ReturnType<typeof createAuthRuntime>;

  beforeEach(async () => {
    f = await createOpeningFixture();
    await createOpeningPlanningSettingsRepository(f.sql).set(f.scope, PLANNING_SETTINGS);
    await createOpeningPlanningSettingsRepository(f.sql).set(f.otherScope, PLANNING_SETTINGS);
    runtime = createAuthRuntime({
      databaseUrl: process.env.OPENING_TEST_DATABASE_URL!,
      authSecret: process.env.AUTH_SECRET ?? "opening-fixture-secret-opening-fixture-secret",
      sessionCookieSecure: false,
      sessionTtlSeconds: 3600,
      authCookieName: "aistudy_session",
    });
    setAuthRuntimeForTests(runtime);
  });

  afterEach(async () => {
    setAuthRuntimeForTests(null);
    await runtime?.close();
    await f?.close();
  });

  async function seedCourseAndGoal(
    scope = f.scope,
    options: { priority?: number; title?: string } = {},
  ) {
    const courseId = randomUUID();
    await f.sql`
      INSERT INTO courses (id, workspace_id, title, slug)
      VALUES (${courseId}, ${scope.workspaceId}, ${options.title ?? "Linear Algebra"}, ${courseId})`;
    const goal = await f.sql.begin((tx) =>
      createLearningGoalInTx(tx, scope, {
        courseIds: [courseId],
        title: options.title ?? "线性代数长期掌握",
        kind: "custom",
        targetDate: "2027-03-01",
        examDate: null,
        weeklyMinutes: 180,
        priority: options.priority ?? 3,
        learningMode: "understand",
        successCriteria: "独立推导核心定理并完成 14 天综合作品",
        clientKey: randomUUID(),
      }),
    );
    return { courseId, goal };
  }

  it("hibernates a course goal, suppresses suggestions while paused, and executes honest wake-up debt write-down without fabricating review logs or altering stability", async () => {
    const primary = await seedCourseAndGoal(f.scope, { priority: 2, title: "泛函分析" });
    const highPrioSecondary = await seedCourseAndGoal(f.scope, { priority: 5, title: "高优冲刺课" });
    await f.sql`
      INSERT INTO course_goal_links (workspace_id, goal_id, course_id)
      VALUES (${f.scope.workspaceId}, ${primary.goal.id}, ${highPrioSecondary.courseId})`;

    const cardsRepo = createCardRepository(f.sql);
    const t0 = new Date("2026-10-01T09:00:00.000Z");

    // 1. Fragile card (reviewed "good" then lapsed "again" -> lowest stability & lowest retrievability after 20 days)
    const fragileCard = await cardsRepo.createCard({
      workspaceId: f.scope.workspaceId,
      ownerUserId: f.scope.ownerUserId,
      courseId: primary.courseId,
      reviewKind: "concept",
      front: "Banach 不动点定理完备性条件",
      back: "度量空间完备且映射严格压缩",
      now: t0,
    });
    await cardsRepo.grade({
      workspaceId: f.scope.workspaceId,
      ownerUserId: f.scope.ownerUserId,
      cardId: fragileCard.id,
      grade: "good",
      idempotencyKey: randomUUID(),
      occurredAt: "2026-10-01T10:00:00.000Z",
      now: new Date("2026-10-01T10:00:00.000Z"),
    });
    await cardsRepo.grade({
      workspaceId: f.scope.workspaceId,
      ownerUserId: f.scope.ownerUserId,
      cardId: fragileCard.id,
      grade: "again",
      idempotencyKey: randomUUID(),
      occurredAt: "2026-10-03T10:00:00.000Z",
      now: new Date("2026-10-03T10:00:00.000Z"),
    });

    // 2. High-priority overdue card vs lower-priority overdue cards with identical single "good" review
    const highPrioCard = await cardsRepo.createCard({
      workspaceId: f.scope.workspaceId,
      ownerUserId: f.scope.ownerUserId,
      courseId: highPrioSecondary.courseId,
      reviewKind: "concept",
      front: "Hahn-Banach 保范延拓核心引理",
      back: "次线性泛函控制条件与超穷归纳",
      now: t0,
    });
    const normalCardA = await cardsRepo.createCard({
      workspaceId: f.scope.workspaceId,
      ownerUserId: f.scope.ownerUserId,
      courseId: primary.courseId,
      reviewKind: "concept",
      front: "一致有界性原理结论",
      back: "点态有界算子族必一致有界",
      now: t0,
    });
    const normalCardB = await cardsRepo.createCard({
      workspaceId: f.scope.workspaceId,
      ownerUserId: f.scope.ownerUserId,
      courseId: primary.courseId,
      reviewKind: "concept",
      front: "开映射定理逆算子连续性",
      back: "满射有界线性算子将开集映为开集",
      now: t0,
    });
    for (const card of [highPrioCard, normalCardA, normalCardB]) {
      await cardsRepo.grade({
        workspaceId: f.scope.workspaceId,
        ownerUserId: f.scope.ownerUserId,
        cardId: card.id,
        grade: "good",
        idempotencyKey: randomUUID(),
        occurredAt: "2026-10-03T10:00:00.000Z",
        now: new Date("2026-10-03T10:00:00.000Z"),
      });
    }

    // 3. Cold staging card (must NEVER be touched by debt write-down)
    const stagedCard = await cardsRepo.createCard({
      workspaceId: f.scope.workspaceId,
      ownerUserId: f.scope.ownerUserId,
      courseId: primary.courseId,
      reviewKind: "concept",
      stageInInbox: true,
      front: "冷暂存箱未激活卡片",
      back: "零复习负债",
      now: t0,
    });

    // Enter hibernation on 2026-10-06
    const pauseClock = new Date("2026-10-06T09:00:00.000Z");
    const pauseRepo = createOpeningLongTermPlanningRepository(f.sql, () => pauseClock);
    await pauseRepo.command(f.scope, { action: "settings", dailyMinutes: 60, bufferMinutes: 0, expectedRevision: 0 });
    const pausedPrimary = await pauseRepo.lifecycle(f.scope, {
      goalId: primary.goal.id,
      expectedRevision: primary.goal.revision,
      lifecycle: "paused",
      acceptedPolicy: "keep",
      hibernation: { hibernating: true, reason: "外地调研休眠 14 天" },
    });
    expect(pausedPrimary.hibernation).toMatchObject({
      hibernating: true,
      hibernatedAt: pauseClock.toISOString(),
      reason: "外地调研休眠 14 天",
    });

    // While primary.courseId has only a paused/hibernating goal, previewing a plan on 2026-10-20 suppresses review_cards suggestions for primary.courseId
    const wakeDate = "2026-10-20";
    const wakeNow = new Date("2026-10-20T09:00:00.000Z");
    const wakeRepo = createOpeningLongTermPlanningRepository(f.sql, () => wakeNow);
    const pausedPreview = await wakeRepo.command(f.scope, {
      action: "preview",
      date: wakeDate,
      expectedAcceptedVersion: 0,
      expectedBudgetRevision: 1,
      clientKey: randomUUID(),
    });
    expect(
      (pausedPreview.draft?.suggestedTasks ?? []).some((s) => s.courseId === primary.courseId),
    ).toBe(false);

    // Snapshot raw DB states & event counts right BEFORE honest wake-up debt write-down
    const allCardIds = [fragileCard.id, highPrioCard.id, normalCardA.id, normalCardB.id, stagedCard.id];
    const statesBeforeRows = await f.sql`
      SELECT card_id, srs_version, fsrs_state, ease, interval_days, due_at, reps, lapses, last_grade
      FROM card_review_states
      WHERE workspace_id = ${f.scope.workspaceId}
        AND owner_user_id = ${f.scope.ownerUserId}
        AND card_id = ANY(${allCardIds}::uuid[])`;
    const statesBefore = new Map(statesBeforeRows.map((row) => [String(row.card_id), row]));
    const eventsBefore = await f.sql`
      SELECT id FROM learning_events WHERE workspace_id = ${f.scope.workspaceId} ORDER BY id`;
    const observationsBefore = await f.sql`
      SELECT id FROM opening_learning_observations WHERE workspace_id = ${f.scope.workspaceId} ORDER BY id`;

    // Wake up with honest debt write-down (dailyCapCards = 2, spreadDays = 2)
    const woken = await wakeRepo.lifecycle(f.scope, {
      goalId: primary.goal.id,
      expectedRevision: pausedPrimary.goal.revision,
      lifecycle: "active",
      acceptedPolicy: "keep",
      debtWriteDown: { enabled: true, spreadDays: 2, dailyCapCards: 2 },
    });

    expect(woken.goal.lifecycle).toBe("active");
    expect(woken.hibernation).toMatchObject({
      hibernating: false,
      hibernatedAt: pauseClock.toISOString(),
      resumedAt: wakeNow.toISOString(),
    });
    expect(woken.debtWriteDown).toMatchObject({
      enabled: true,
      evaluatedOverdueCards: 4,
      retainedTodayCards: 2,
      rescheduledCards: 2,
      spreadDays: 2,
      dailyCapCards: 2,
      preservedStabilityGuaranteed: true,
    });

    // Fragile card (lowest retrievability) + highPrioCard (goalPriority 5 > 2) stay due today (dayOffset 0)
    const day0Slice = woken.debtWriteDown!.scheduleByDay.find((s) => s.dayOffset === 0)!;
    const day1Slice = woken.debtWriteDown!.scheduleByDay.find((s) => s.dayOffset === 1)!;
    expect(day0Slice.cardIds).toEqual([fragileCard.id, highPrioCard.id]);
    expect(new Set(day1Slice.cardIds)).toEqual(new Set([normalCardA.id, normalCardB.id]));

    // Auto review queue on wakeNow only surfaces the 2 retained cards!
    const dueOnWakeDay = await cardsRepo.listQueue({
      workspaceId: f.scope.workspaceId,
      ownerUserId: f.scope.ownerUserId,
      mode: "auto",
      now: wakeNow,
      today: wakeDate,
      timeZone: "UTC",
    });
    expect(dueOnWakeDay.map((entry) => entry.card.id).sort()).toEqual([fragileCard.id, highPrioCard.id].sort());

    // IRON LAW INVARIANT: zero fabricated review logs or observations, and 100% unchanged stability / difficulty / reps / lapses / lastReview!
    const eventsAfter = await f.sql`
      SELECT id FROM learning_events WHERE workspace_id = ${f.scope.workspaceId} ORDER BY id`;
    const observationsAfter = await f.sql`
      SELECT id FROM opening_learning_observations WHERE workspace_id = ${f.scope.workspaceId} ORDER BY id`;
    expect(eventsAfter).toEqual(eventsBefore);
    expect(observationsAfter).toEqual(observationsBefore);

    const statesAfterRows = await f.sql`
      SELECT card_id, srs_version, fsrs_state, ease, interval_days, due_at, reps, lapses, last_grade
      FROM card_review_states
      WHERE workspace_id = ${f.scope.workspaceId}
        AND owner_user_id = ${f.scope.ownerUserId}
        AND card_id = ANY(${allCardIds}::uuid[])`;
    for (const afterRow of statesAfterRows) {
      const cardId = String(afterRow.card_id);
      const beforeRow = statesBefore.get(cardId)!;
      expect(afterRow.srs_version).toBe(beforeRow.srs_version);
      expect(afterRow.fsrs_state).toEqual(beforeRow.fsrs_state);
      expect(Number(afterRow.ease)).toBe(Number(beforeRow.ease));
      expect(Number(afterRow.interval_days)).toBe(Number(beforeRow.interval_days));
      expect(Number(afterRow.reps)).toBe(Number(beforeRow.reps));
      expect(Number(afterRow.lapses)).toBe(Number(beforeRow.lapses));
      expect(afterRow.last_grade).toBe(beforeRow.last_grade);

      if (cardId === stagedCard.id || cardId === fragileCard.id || cardId === highPrioCard.id) {
        expect(new Date(afterRow.due_at as Date).toISOString()).toBe(
          new Date(beforeRow.due_at as Date).toISOString(),
        );
      } else {
        expect(new Date(afterRow.due_at as Date).toISOString()).toBe("2026-10-21T00:00:00.000Z");
      }
    }
  });

  it("persists structured WOOP and 14-day synthesis artifact cycles in JSONB without SQL migration while preserving legacy user_override keys", async () => {
    const { courseId, goal } = await seedCourseAndGoal(f.scope, { title: "计算理论" });

    // Seed a legacy key inside course_goals.user_override to prove non-destructive coexistence
    await f.sql`
      UPDATE course_goals
      SET user_override = ${f.sql.json({ openingLegacy: { migratedFrom: "legacy-v1" } })}
      WHERE id = ${goal.id} AND workspace_id = ${f.scope.workspaceId}`;

    // Legacy goal without longTermMeta reads cleanly with null woop / artifactCycle
    const initialGet = await getLifecycleCommitments(
      new Request(`http://localhost/api/opening/planning/long-term/lifecycle?courseId=${courseId}`, {
        headers: { cookie: f.cookie },
      }),
    );
    expect(initialGet.status).toBe(200);
    const initialJson = await initialGet.json();
    expect(initialJson.commitments).toEqual([
      expect.objectContaining({
        goalId: goal.id,
        woop: null,
        artifactCycle: null,
        lastDebtWriteDown: null,
      }),
    ]);

    const woop = {
      wish: "掌握图灵机归约与不可判定性证明套路",
      outcome: "独立写出停机问题到 Rice 定理的完整可验证归约",
      obstacle: "构造归约映射时遇到细节卡壳就去翻现成答案",
      ifThenPlan: "若卡壳超过 3 分钟，则先画出输入转换框图并口述类型签名",
    };
    const artifactCycle = {
      artifactKind: "structured_critique_note" as const,
      cycleStartDate: "2026-11-01",
      dueDate: "2026-11-15",
      title: "对角化与归约边界结构化思辨笔记",
      status: "in_progress" as const,
      summary: "对比 Cantor 对角线、停机问题与自指悖论的不变量",
    };
    expect(Object.keys(SYNTHESIS_ARTIFACT_KIND_LABELS)).toEqual([
      "structured_critique_note",
      "teach_back_recording",
      "runnable_verified_solution",
      "multi_draft_essay",
    ]);

    const saveResponse = await postLifecycle(
      new Request("http://localhost/api/opening/planning/long-term/lifecycle", {
        method: "POST",
        headers: { cookie: f.cookie, "content-type": "application/json" },
        body: JSON.stringify({
          goalId: goal.id,
          expectedRevision: goal.revision,
          lifecycle: "active",
          acceptedPolicy: "keep",
          woop,
          artifactCycle,
        }),
      }),
    );
    expect(saveResponse.status).toBe(200);
    const saved = await saveResponse.json();
    expect(saved.woop).toEqual(woop);
    expect(saved.artifactCycle).toEqual(artifactCycle);

    // Legacy call omitting woop & artifactCycle stays 100% backward-compatible AND retains saved WOOP & artifactCycle
    const legacyResponse = await postLifecycle(
      new Request("http://localhost/api/opening/planning/long-term/lifecycle", {
        method: "POST",
        headers: { cookie: f.cookie, "content-type": "application/json" },
        body: JSON.stringify({
          goalId: goal.id,
          expectedRevision: saved.goal.revision,
          lifecycle: "maintenance",
          maintenanceIntervalDays: 7,
          acceptedPolicy: "keep",
        }),
      }),
    );
    expect(legacyResponse.status).toBe(200);
    const legacySaved = await legacyResponse.json();
    expect(legacySaved.goal).toMatchObject({ lifecycle: "maintenance", maintenanceIntervalDays: 7, revision: 3 });
    expect(legacySaved.woop).toEqual(woop);
    expect(legacySaved.artifactCycle).toEqual(artifactCycle);

    // Overview endpoint exposes persisted goalCommitments and warns when 14-day artifact is near due date
    const overviewRes = await getOverview(
      new Request("http://localhost/api/opening/planning/long-term?date=2026-11-14", {
        headers: { cookie: f.cookie },
      }),
    );
    expect(overviewRes.status).toBe(200);
    const overviewBody = await overviewRes.json();
    expect(overviewBody.goalCommitments).toEqual([
      expect.objectContaining({
        goalId: goal.id,
        revision: 3,
        lifecycle: "maintenance",
        woop,
        artifactCycle,
      }),
    ]);
    expect(overviewBody.warnings.some((w: string) => w.includes(artifactCycle.title))).toBe(true);

    // Verify legacy JSONB sibling key `openingLegacy` was preserved intact
    const [rawGoalRow] = await f.sql`
      SELECT user_override FROM course_goals WHERE id = ${goal.id} AND workspace_id = ${f.scope.workspaceId}`;
    expect((rawGoalRow?.user_override as Record<string, unknown>)?.openingLegacy).toEqual({
      migratedFrom: "legacy-v1",
    });
  });

  it("enforces expectedRevision optimistic concurrency conflict (HTTP 409) and protects cross-workspace & privacy-exclusion boundaries", async () => {
    const own = await seedCourseAndGoal(f.scope, { title: "操作系统" });
    const foreign = await seedCourseAndGoal(f.otherScope, { title: "他人的私有课程" });
    const cardsRepo = createCardRepository(f.sql);
    const past = new Date("2026-10-01T09:00:00.000Z");
    const wakeNow = new Date("2026-10-25T09:00:00.000Z");

    // Seed foreign overdue card — must NEVER be touched by f.scope
    const foreignCard = await cardsRepo.createCard({
      workspaceId: f.otherScope.workspaceId,
      ownerUserId: f.otherScope.ownerUserId,
      courseId: foreign.courseId,
      reviewKind: "concept",
      front: "Foreign prompt",
      back: "Foreign answer",
      now: past,
    });
    const [foreignStateBefore] = await f.sql`
      SELECT due_at FROM card_review_states WHERE workspace_id = ${f.otherScope.workspaceId} AND card_id = ${foreignCard.id}`;

    // Cross-workspace lifecycle POST & GET isolation
    const foreignPost = await postLifecycle(
      new Request("http://localhost/api/opening/planning/long-term/lifecycle", {
        method: "POST",
        headers: { cookie: f.cookie, "content-type": "application/json" },
        body: JSON.stringify({
          goalId: foreign.goal.id,
          expectedRevision: foreign.goal.revision,
          lifecycle: "paused",
          acceptedPolicy: "keep",
          debtWriteDown: { enabled: true, spreadDays: 3, dailyCapCards: 1 },
        }),
      }),
    );
    expect(foreignPost.status).toBe(404);
    expect((await readLearningGoal(f.sql, f.otherScope, foreign.goal.id))?.revision).toBe(1);

    // Seed privacy-excluded card vs normal overdue cards in own workspace
    const rows = backupRows(f.sql, f.scope);
    const excludedSourceId = await rows.source();
    await rows.chunk(excludedSourceId);
    const excludedCardId = randomUUID();
    await f.sql`
      INSERT INTO cards (id, workspace_id, owner_user_id, front, back, tags, course_id, source_ids)
      VALUES (${excludedCardId}, ${f.scope.workspaceId}, ${f.scope.ownerUserId}, 'Excluded Q', 'Excluded A', ARRAY['review:concept'], ${own.courseId}, ARRAY[${excludedSourceId}]::uuid[])`;
    await f.sql`
      INSERT INTO card_review_states (owner_user_id, card_id, workspace_id, ease, interval_days, due_at, reps, lapses, srs_version, fsrs_state)
      VALUES (
        ${f.scope.ownerUserId},
        ${excludedCardId},
        ${f.scope.workspaceId},
        2.5,
        1,
        '2026-10-02T09:00:00.000Z',
        1,
        0,
        'fsrs-5.4.2',
        ${f.sql.json({ stability: 2.5, difficulty: 5, elapsedDays: 0, scheduledDays: 1, learningSteps: 0, reps: 1, lapses: 0, state: 2, lastReview: "2026-10-01T09:00:00.000Z" })}
      )`;
    await f.sql`
      INSERT INTO opening_privacy_exclusions (workspace_id, source_id)
      VALUES (${f.scope.workspaceId}, ${excludedSourceId})`;

    const readableA = await cardsRepo.createCard({
      workspaceId: f.scope.workspaceId,
      ownerUserId: f.scope.ownerUserId,
      courseId: own.courseId,
      reviewKind: "concept",
      front: "Readable A",
      back: "Answer A",
      now: past,
    });
    const readableB = await cardsRepo.createCard({
      workspaceId: f.scope.workspaceId,
      ownerUserId: f.scope.ownerUserId,
      courseId: own.courseId,
      reviewKind: "concept",
      front: "Readable B",
      back: "Answer B",
      now: past,
    });

    // Concurrent lifecycle mutations sharing expectedRevision = 1 -> exactly one succeeds, one fails with CONFLICT (409)
    const repo = createOpeningLongTermPlanningRepository(f.sql, () => wakeNow);
    const concurrent = await Promise.allSettled([
      repo.lifecycle(f.scope, {
        goalId: own.goal.id,
        expectedRevision: 1,
        lifecycle: "active",
        acceptedPolicy: "keep",
        debtWriteDown: { enabled: true, spreadDays: 3, dailyCapCards: 1 },
      }),
      repo.lifecycle(f.scope, {
        goalId: own.goal.id,
        expectedRevision: 1,
        lifecycle: "active",
        acceptedPolicy: "keep",
        debtWriteDown: { enabled: true, spreadDays: 3, dailyCapCards: 1 },
      }),
    ]);
    expect(concurrent.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const rejected = concurrent.find((r) => r.status === "rejected");
    expect(rejected?.status === "rejected" ? rejected.reason : null).toMatchObject({ code: "CONFLICT" });

    // Stale expectedRevision via HTTP route returns 409
    const staleHttp = await postLifecycle(
      new Request("http://localhost/api/opening/planning/long-term/lifecycle", {
        method: "POST",
        headers: { cookie: f.cookie, "content-type": "application/json" },
        body: JSON.stringify({
          goalId: own.goal.id,
          expectedRevision: 1,
          lifecycle: "paused",
          acceptedPolicy: "keep",
        }),
      }),
    );
    expect(staleHttp.status).toBe(409);

    // Privacy-excluded card and foreign card due_at were strictly untouched, while readable overdue cards were evaluated
    const winner = concurrent.find((r): r is PromiseFulfilledResult<Awaited<ReturnType<typeof repo.lifecycle>>> => r.status === "fulfilled")!.value;
    expect(winner.debtWriteDown?.evaluatedOverdueCards).toBe(2);
    expect(winner.debtWriteDown?.scheduleByDay.flatMap((s) => s.cardIds).sort()).toEqual([readableA.id, readableB.id].sort());

    const [excludedStateAfter] = await f.sql`
      SELECT due_at FROM card_review_states WHERE workspace_id = ${f.scope.workspaceId} AND card_id = ${excludedCardId}`;
    expect(new Date(excludedStateAfter!.due_at as Date).toISOString()).toBe("2026-10-02T09:00:00.000Z");

    const [foreignStateAfter] = await f.sql`
      SELECT due_at FROM card_review_states WHERE workspace_id = ${f.otherScope.workspaceId} AND card_id = ${foreignCard.id}`;
    expect(new Date(foreignStateAfter!.due_at as Date).toISOString()).toBe(
      new Date(foreignStateBefore!.due_at as Date).toISOString(),
    );
  });
});
