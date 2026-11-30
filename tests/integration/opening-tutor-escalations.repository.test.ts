import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  tutorEscalationMutationInputSchema,
  tutorEscalationQueueResponseSchema,
} from "@aistudy/contracts";
import {
  evaluateTwoStageAnomalyEscalation,
  redactEscalationText,
  type WheelSpinningAttemptEvent,
} from "@aistudy/domain";
import {
  createOpeningTutorEscalationsRepository,
  OpeningTutorEscalationError,
  type OpeningScope,
} from "@aistudy/database";
import { createOpeningFixture, type OpeningFixture } from "./opening-fixture";

const BASE_NOW_MS = Date.parse("2026-11-30T12:00:00.000Z");

function buildWheelSpinningEvents(nowMs = BASE_NOW_MS): WheelSpinningAttemptEvent[] {
  return [
    {
      timestampMs: nowMs - 14 * 60_000,
      isCorrect: false,
      assisted: true,
      hasValidIntermediateSteps: false,
      dwellMs: 4 * 60_000,
      latencyMs: 240_000,
      hintEscalations: 1,
    },
    {
      timestampMs: nowMs - 8 * 60_000,
      isCorrect: false,
      assisted: true,
      hasValidIntermediateSteps: false,
      dwellMs: 5 * 60_000,
      latencyMs: 260_000,
      hintEscalations: 1,
    },
    {
      timestampMs: nowMs - 2 * 60_000,
      isCorrect: false,
      assisted: true,
      hasValidIntermediateSteps: false,
      dwellMs: 4 * 60_000,
      latencyMs: 250_000,
      hintEscalations: 1,
      bottomOutReached: true,
    },
  ];
}

async function insertCourse(fixture: OpeningFixture, scope: OpeningScope, title = "数据结构与算法"): Promise<string> {
  const courseId = randomUUID();
  await fixture.sql`
    INSERT INTO courses (id, workspace_id, title, slug)
    VALUES (${courseId}, ${scope.workspaceId}, ${title}, ${`course-${courseId.slice(0, 8)}`})
  `;
  return courseId;
}

async function insertCourseBoundSource(
  fixture: OpeningFixture,
  scope: OpeningScope,
  courseId: string,
): Promise<string> {
  const sourceId = randomUUID();
  const membershipId = randomUUID();
  await fixture.sql`
    INSERT INTO opening_sources (
      id, workspace_id, owner_user_id, name, mime, bytes, sha256, object_key, upload_state, parse_state
    ) VALUES (
      ${sourceId},
      ${scope.workspaceId},
      ${scope.ownerUserId},
      'chapter-stack.pdf',
      'application/pdf',
      1024,
      ${"a".repeat(64)},
      ${`test/${sourceId}.pdf`},
      'uploaded',
      'ready'
    )
  `;
  await fixture.sql`
    INSERT INTO course_asset_memberships (
      id, workspace_id, course_id, asset_type, asset_id, role, sort_order, visibility
    ) VALUES (
      ${membershipId},
      ${scope.workspaceId},
      ${courseId},
      'source',
      ${sourceId},
      'primary',
      0,
      'visible'
    )
  `;
  return sourceId;
}

describe("two-stage anomaly escalation pure probe domain & contracts", () => {
  it("stays silent on productive or below-threshold attempts and triggers Stage 1 micro-probe on wheel-spinning", () => {
    const productiveAttempt = evaluateTwoStageAnomalyEscalation({
      targetKey: "req:stack-invariants",
      targetLabel: "栈混洗合法序列判别",
      nowMs: BASE_NOW_MS,
      events: [
        {
          timestampMs: BASE_NOW_MS - 3 * 60_000,
          isCorrect: false,
          assisted: false,
          hasValidIntermediateSteps: true,
          dwellMs: 120_000,
        },
      ],
    });
    expect(productiveAttempt).toMatchObject({ stage: 0, action: "continue" });

    const stage1 = evaluateTwoStageAnomalyEscalation({
      targetKey: "req:stack-invariants",
      targetLabel: "栈混洗合法序列判别 alice@example.com",
      nowMs: BASE_NOW_MS,
      events: buildWheelSpinningEvents(BASE_NOW_MS),
    });
    expect(stage1.stage).toBe(1);
    expect(stage1.action).toBe("issue_micro_probe");
    if (stage1.action !== "issue_micro_probe") return;
    expect(stage1.status).toBe("pending_probe");
    expect(stage1.targetLabel).not.toContain("alice@example.com");
    expect(stage1.probe.options.map((opt) => opt.choice)).toEqual([
      "prerequisite_gap",
      "prompt_misread",
      "cognitive_overload",
      "self_resolved",
    ]);
  });

  it("distinguishes prompt_misread, cognitive_overload, and prerequisite_gap hypotheses and redacts PII in Stage 2", () => {
    const fastMisreadStage1 = evaluateTwoStageAnomalyEscalation({
      targetKey: "req:boundary-index",
      targetLabel: "二分查找开闭区间",
      nowMs: BASE_NOW_MS,
      events: [
        {
          timestampMs: BASE_NOW_MS - 15 * 60_000,
          isCorrect: false,
          assisted: false,
          hasValidIntermediateSteps: false,
          dwellMs: 5 * 60_000,
          latencyMs: 20_000,
        },
        {
          timestampMs: BASE_NOW_MS - 9 * 60_000,
          isCorrect: false,
          assisted: false,
          hasValidIntermediateSteps: false,
          dwellMs: 4 * 60_000,
          latencyMs: 25_000,
        },
        {
          timestampMs: BASE_NOW_MS - 2 * 60_000,
          isCorrect: false,
          assisted: false,
          hasValidIntermediateSteps: false,
          dwellMs: 4 * 60_000,
          latencyMs: 18_000,
        },
      ],
    });
    expect(fastMisreadStage1).toMatchObject({
      stage: 1,
      action: "issue_micro_probe",
      category: "prompt_misread",
    });

    const redacted = redactEscalationText(
      "联系 user.name@school.edu 或 +86 13912345678 查看 https://private.example.org/u/123456789012 token sk-secretTokenValue123456",
    );
    expect(redacted).not.toMatch(/school\.edu|13912345678|https:\/\/|123456789012|sk-secret/);
    expect(redacted).toContain("[已脱敏邮箱]");
    expect(redacted).toContain("[已脱敏电话]");
    expect(redacted).toContain("[已脱敏链接]");
    expect(redacted).toContain("[已脱敏凭据]");

    expect(
      tutorEscalationMutationInputSchema.safeParse({
        action: "respond_probe",
        escalationId: randomUUID(),
        probeChoice: "cognitive_overload",
        learnerNote: "步骤太多有点晕",
      }).success,
    ).toBe(true);
  });
});

describe("opening_tutor_anomaly_escalations repository integration", () => {
  let fixture: OpeningFixture;

  beforeEach(async () => {
    fixture = await createOpeningFixture();
  });

  afterEach(async () => {
    await fixture?.close();
  });

  it("persists idempotent Stage 1 micro-probes, escalates on probe confirmation with PII redaction, and enforces lifecycle transitions", async () => {
    const repo = createOpeningTutorEscalationsRepository(fixture.sql);
    const courseId = await insertCourse(fixture, fixture.scope);
    const dedupeKey = `episode:${randomUUID()}`;

    const calm = await repo.evaluateAttempt(fixture.scope, courseId, {
      targetKey: "goal:kmp-next-array",
      targetLabel: "KMP 前缀函数递推",
      dedupeKey: `calm:${randomUUID()}`,
      nowMs: BASE_NOW_MS,
      events: [
        {
          timestampMs: BASE_NOW_MS - 60_000,
          isCorrect: false,
          assisted: false,
          hasValidIntermediateSteps: true,
          dwellMs: 60_000,
        },
      ],
    });
    expect(calm).toEqual({ outcome: "no_anomaly", record: null });

    const stage1 = await repo.evaluateAttempt(fixture.scope, courseId, {
      targetKey: "goal:kmp-next-array",
      targetLabel: "KMP 前缀函数递推 learner@university.edu",
      dedupeKey,
      nowMs: BASE_NOW_MS,
      events: buildWheelSpinningEvents(BASE_NOW_MS),
    });
    expect(stage1.outcome).toBe("stage1_probe_issued");
    expect(stage1.record).toMatchObject({
      courseId,
      targetKey: "goal:kmp-next-array",
      status: "pending_probe",
      stage: 1,
      escalationTrigger: null,
    });
    expect(stage1.record!.targetLabel).not.toContain("learner@university.edu");

    // Repeating the same dedupeKey returns the exact existing record without duplicate insertion.
    const duplicate = await repo.evaluateAttempt(fixture.scope, courseId, {
      targetKey: "goal:kmp-next-array",
      targetLabel: "KMP 前缀函数递推",
      dedupeKey,
      nowMs: BASE_NOW_MS + 5_000,
      events: buildWheelSpinningEvents(BASE_NOW_MS),
    });
    expect(duplicate).toEqual({
      outcome: "existing_active",
      record: stage1.record,
    });

    // Stage 2 escalation via micro-probe confirmation with PII scrubbing.
    const escalated = await repo.respondToProbe(fixture.scope, courseId, {
      escalationId: stage1.record!.id,
      probeChoice: "prerequisite_gap",
      learnerNote: "我忘了最长公共前后缀定义，手机 13800138000 邮箱 me@test.org",
    });
    expect(escalated.outcome).toBe("stage2_escalated");
    expect(escalated.record).toMatchObject({
      id: stage1.record!.id,
      status: "escalated",
      stage: 2,
      category: "prerequisite_gap",
      probeChoice: "prerequisite_gap",
      escalationTrigger: "probe_confirmed_blocker",
    });
    expect(escalated.record!.redactedSummary).not.toMatch(/13800138000|me@test\.org/);

    // CoPilot queue read + status progression: escalated -> acknowledged -> resolved.
    const queue = await repo.listByCourse(fixture.scope, courseId);
    expect(tutorEscalationQueueResponseSchema.safeParse(queue).success).toBe(true);
    expect(queue.counts).toMatchObject({
      pendingProbe: 0,
      escalated: 1,
      acknowledged: 0,
      activeTotal: 1,
    });

    const acked = await repo.transitionStatus(fixture.scope, courseId, {
      escalationId: stage1.record!.id,
      nextStatus: "acknowledged",
      resolutionNote: "正在安排 2 分钟前缀匹配微例题",
    });
    expect(acked.record?.status).toBe("acknowledged");
    expect(acked.record?.acknowledgedAt).toBeTruthy();

    const resolved = await repo.transitionStatus(fixture.scope, courseId, {
      escalationId: stage1.record!.id,
      nextStatus: "resolved",
      resolutionNote: "已完成最小反例与一步填空练习",
    });
    expect(resolved.record?.status).toBe("resolved");
    expect(resolved.record?.resolvedAt).toBeTruthy();

    // Terminal state cannot flip from resolved to dismissed.
    await expect(
      repo.transitionStatus(fixture.scope, courseId, {
        escalationId: stage1.record!.id,
        nextStatus: "dismissed",
      }),
    ).rejects.toBeInstanceOf(OpeningTutorEscalationError);
  });

  it("escalates automatically when another failure arrives after Stage 1 probe and allows a new episode after dismissal", async () => {
    const repo = createOpeningTutorEscalationsRepository(fixture.sql);
    const courseId = await insertCourse(fixture, fixture.scope);

    const stage1 = await repo.evaluateAttempt(fixture.scope, courseId, {
      targetKey: "goal:avl-rotation",
      targetLabel: "AVL 双旋平衡因子更新",
      dedupeKey: `avl-1:${randomUUID()}`,
      nowMs: BASE_NOW_MS,
      events: buildWheelSpinningEvents(BASE_NOW_MS),
    });
    expect(stage1.outcome).toBe("stage1_probe_issued");

    const futureNowMs = Date.now() + 60_000;
    const repeatedFailureEvents: WheelSpinningAttemptEvent[] = [
      ...buildWheelSpinningEvents(futureNowMs - 60_000),
      {
        timestampMs: futureNowMs,
        isCorrect: false,
        assisted: true,
        hasValidIntermediateSteps: false,
        dwellMs: 180_000,
        hintEscalations: 1,
      },
    ];

    const autoStage2 = await repo.evaluateAttempt(fixture.scope, courseId, {
      targetKey: "goal:avl-rotation",
      targetLabel: "AVL 双旋平衡因子更新",
      dedupeKey: `avl-2:${randomUUID()}`,
      nowMs: futureNowMs,
      events: repeatedFailureEvents,
    });
    expect(autoStage2.outcome).toBe("stage2_escalated");
    expect(autoStage2.record).toMatchObject({
      id: stage1.record!.id,
      stage: 2,
      status: "escalated",
      escalationTrigger: "post_probe_repeated_failure",
    });

    const dismissed = await repo.transitionStatus(fixture.scope, courseId, {
      escalationId: stage1.record!.id,
      nextStatus: "dismissed",
      resolutionNote: "今日改做基础二叉树遍历",
    });
    expect(dismissed.record?.status).toBe("dismissed");

    // Once dismissed, a subsequent wheel-spinning episode on the same targetKey can open a fresh probe.
    const nextEpisode = await repo.evaluateAttempt(fixture.scope, courseId, {
      targetKey: "goal:avl-rotation",
      targetLabel: "AVL 双旋平衡因子更新",
      dedupeKey: `avl-3:${randomUUID()}`,
      nowMs: futureNowMs + 120_000,
      events: buildWheelSpinningEvents(futureNowMs + 120_000),
    });
    expect(nextEpisode.outcome).toBe("stage1_probe_issued");
    expect(nextEpisode.record!.id).not.toBe(stage1.record!.id);
  });

  it("enforces workspace ownership, cascades on course deletion, and honors source exclusion and privacy_epoch boundaries", async () => {
    const repo = createOpeningTutorEscalationsRepository(fixture.sql);
    const courseId = await insertCourse(fixture, fixture.scope);
    const sourceId = await insertCourseBoundSource(fixture, fixture.scope, courseId);

    const created = await repo.evaluateAttempt(fixture.scope, courseId, {
      targetKey: "goal:dijkstra-negative-edge",
      targetLabel: "最短路负权边适用性",
      dedupeKey: `priv-1:${randomUUID()}`,
      nowMs: BASE_NOW_MS,
      events: buildWheelSpinningEvents(BASE_NOW_MS),
      sourceIds: [sourceId],
    });
    expect(created.outcome).toBe("stage1_probe_issued");

    // Foreign workspace and mismatched user are strictly rejected (404).
    await expect(repo.listByCourse(fixture.otherScope, courseId)).rejects.toMatchObject({
      code: "NOT_FOUND",
      status: 404,
    });
    await expect(
      repo.respondToProbe(
        { workspaceId: fixture.scope.workspaceId, ownerUserId: fixture.otherScope.ownerUserId },
        courseId,
        { escalationId: created.record!.id, probeChoice: "prompt_misread" },
      ),
    ).rejects.toMatchObject({ code: "NOT_FOUND", status: 404 });

    // Source privacy exclusion immediately hides the escalation and blocks mutation.
    await fixture.sql`
      INSERT INTO opening_privacy_exclusions (id, workspace_id, source_id, deleted_at)
      VALUES (${randomUUID()}, ${fixture.scope.workspaceId}, ${sourceId}, now())
    `;
    const afterSourceExclusion = await repo.listByCourse(fixture.scope, courseId);
    expect(afterSourceExclusion.items).toEqual([]);
    expect(afterSourceExclusion.counts.activeTotal).toBe(0);
    await expect(
      repo.respondToProbe(fixture.scope, courseId, {
        escalationId: created.record!.id,
        probeChoice: "prompt_misread",
      }),
    ).rejects.toMatchObject({ code: "NOT_FOUND", status: 404 });

    // A new episode without the excluded source succeeds, then advancing workspace privacy_epoch fences it off too.
    const epochScoped = await repo.evaluateAttempt(fixture.scope, courseId, {
      targetKey: "goal:dijkstra-negative-edge",
      targetLabel: "最短路负权边适用性",
      dedupeKey: `priv-2:${randomUUID()}`,
      nowMs: BASE_NOW_MS + 10_000,
      events: buildWheelSpinningEvents(BASE_NOW_MS + 10_000),
    });
    expect(epochScoped.outcome).toBe("stage1_probe_issued");

    await fixture.sql`
      UPDATE workspaces SET privacy_epoch = privacy_epoch + 1
      WHERE id = ${fixture.scope.workspaceId}
    `;
    const afterEpochAdvance = await repo.listByCourse(fixture.scope, courseId);
    expect(afterEpochAdvance.items).toEqual([]);

    // Cascade delete on course removal cleans up all underlying rows.
    await fixture.sql`DELETE FROM courses WHERE id = ${courseId}`;
    const remaining = await fixture.sql`
      SELECT count(*)::int AS n FROM opening_tutor_anomaly_escalations
      WHERE workspace_id = ${fixture.scope.workspaceId}
    `;
    expect(Number(remaining[0]?.n ?? 0)).toBe(0);
  });
});
