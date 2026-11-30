import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Sql } from "postgres";
import {
  TUTOR_ESCALATION_INPUT_SOURCE_LIMIT,
  TUTOR_ESCALATION_RECORD_SOURCE_LIMIT,
  tutorAnomalyEscalationRecordSchema,
  tutorEscalationEvaluateInputSchema,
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
import { buildManualEscalationTargetKey } from "../../apps/web/src/features/opening/courses/course-escalation-desk";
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

type MockEscalationState = {
  scope: OpeningScope;
  courseId: string;
  privacyEpoch: number;
  sources: Set<string>;
  courseSourceIds: string[];
  excludedSources: Set<string>;
  goals: Map<string, { id: string; milestones: unknown }>;
  activities: Map<string, { id: string; source_ids: string[]; goal_json?: unknown; spec_source_refs?: unknown }>;
  attempts?: Map<string, { id: string; source_ids: string[] | null; source_versions?: unknown }>;
  observations?: Array<{
    id: string;
    root_observation_id: string | null;
    course_id: string;
    source_ids: string[] | null;
    source_versions?: unknown;
    reference_source_id?: string | null;
    reference_check?: unknown;
  }>;
  requirements: Array<{
    id: string;
    requirement_key: string;
    goal_ids: string[];
    source_refs: unknown;
  }>;
  assetLinks: Array<{
    goal_id: string | null;
    requirement_id: string | null;
    asset_type: string;
    asset_id: string;
    source_refs: unknown;
  }>;
  rows: Array<Record<string, unknown>>;
  queries: string[];
  onBeforeQueueSelect?: () => void;
};

function createMockSql(state: MockEscalationState): Sql {
  const exec = (strings: TemplateStringsArray, ...values: unknown[]): Promise<unknown[]> => {
    const rawSql = strings.join("$").replace(/\s+/g, " ").trim();
    state.queries.push(rawSql);

    if (rawSql.includes("FROM courses c JOIN workspaces w")) {
      const requestedWorkspace = String(values[1] ?? "");
      const requestedOwner = String(values[0] ?? "");
      const requestedCourse = String(values[2] ?? "");
      if (
        requestedWorkspace !== state.scope.workspaceId ||
        requestedOwner !== state.scope.ownerUserId ||
        requestedCourse !== state.courseId
      ) {
        return Promise.resolve([]);
      }
      return Promise.resolve([
        {
          id: state.courseId,
          title: "数据结构与算法",
          archived_at: null,
          privacy_epoch: state.privacyEpoch,
        },
      ]);
    }

    if (
      rawSql.includes("FROM opening_tutor_anomaly_escalations e JOIN workspaces w") &&
      rawSql.includes("e.privacy_epoch = w.privacy_epoch")
    ) {
      state.onBeforeQueueSelect?.();
      const visible = state.rows.filter((row) => {
        if (row.workspace_id !== state.scope.workspaceId) return false;
        if (row.learner_user_id !== state.scope.ownerUserId) return false;
        if (row.course_id !== state.courseId) return false;
        if (Number(row.privacy_epoch) !== state.privacyEpoch) return false;
        const rowSources = Array.isArray(row.source_ids) ? (row.source_ids as string[]) : [];
        if (rowSources.some((sid) => state.excludedSources.has(sid))) return false;
        return true;
      });
      return Promise.resolve(visible);
    }

    if (
      rawSql.includes("FROM opening_sources s JOIN course_asset_memberships m") &&
      rawSql.includes("s.id = ANY(")
    ) {
      const requestedIds = (values[2] as string[]) ?? [];
      const rows = requestedIds
        .filter(
          (id) =>
            state.sources.has(id) &&
            state.courseSourceIds.includes(id) &&
            !state.excludedSources.has(id),
        )
        .map((id) => ({ id }));
      return Promise.resolve(rows);
    }

    if (rawSql.includes("FROM opening_sources s WHERE s.workspace_id =") && rawSql.includes("s.id = ANY(")) {
      const requestedIds = (values[1] as string[]) ?? [];
      const rows = requestedIds
        .filter((id) => state.sources.has(id) && !state.excludedSources.has(id))
        .map((id) => ({ id }));
      return Promise.resolve(rows);
    }

    if (rawSql.includes("FROM course_asset_memberships m LEFT JOIN opening_sources s")) {
      return Promise.resolve(
        state.courseSourceIds.map((id) => ({
          asset_id: id,
          source_exists: state.sources.has(id),
          is_excluded: state.excludedSources.has(id),
        })),
      );
    }

    if (rawSql.includes("FROM course_goals g") && rawSql.includes("g.id =")) {
      const goalUuid = String(values[1] ?? "").toLowerCase();
      const found = state.goals.get(goalUuid);
      return Promise.resolve(found ? [found] : []);
    }

    if (rawSql.includes("FROM course_goals g") && rawSql.includes("g.client_key =")) {
      return Promise.resolve([]);
    }

    if (
      rawSql.includes("FROM opening_teaching_activities a") &&
      rawSql.includes("LEFT JOIN opening_teaching_activity_specs sp") &&
      rawSql.includes("a.id = ANY(")
    ) {
      const actIds = Array.isArray(values[3]) ? (values[3] as string[]) : [];
      const rows = actIds
        .map((id) => state.activities.get(id.toLowerCase()))
        .filter((item): item is NonNullable<typeof item> => Boolean(item))
        .map((act) => ({
          id: act.id,
          source_ids: act.source_ids,
          goal_json: act.goal_json ?? {},
          spec_source_refs: act.spec_source_refs ?? [],
        }));
      return Promise.resolve(rows);
    }

    if (rawSql.includes("FROM opening_learning_attempts a") && rawSql.includes("a.id = ANY(")) {
      if (
        values[0] !== state.scope.workspaceId ||
        values[1] !== state.scope.ownerUserId ||
        values[2] !== state.courseId
      ) {
        return Promise.resolve([]);
      }
      const attemptIds = Array.isArray(values[3]) ? (values[3] as string[]) : [];
      const rows = attemptIds
        .map((id) => state.attempts?.get(id.toLowerCase()))
        .filter((item): item is NonNullable<typeof item> => Boolean(item))
        .map((att) => ({
          source_ids: att.source_ids,
          source_versions: att.source_versions ?? {},
        }));
      return Promise.resolve(rows);
    }

    if (
      rawSql.includes("FROM opening_learning_observations o") &&
      rawSql.includes("FROM opening_learning_observations seed")
    ) {
      if (
        values[0] !== state.scope.workspaceId ||
        values[1] !== state.scope.ownerUserId ||
        values[2] !== state.scope.workspaceId ||
        values[3] !== state.scope.ownerUserId ||
        values[4] !== state.courseId
      ) {
        return Promise.resolve([]);
      }
      const obsIds = new Set(
        (Array.isArray(values[5]) ? (values[5] as string[]) : []).map((id) => id.toLowerCase()),
      );
      const allObs = state.observations ?? [];
      const rootIds = new Set(
        allObs
          .filter((row) => row.course_id === state.courseId && obsIds.has(row.id.toLowerCase()))
          .map((row) => (row.root_observation_id ?? row.id).toLowerCase()),
      );
      const rows = allObs
        .filter((row) => rootIds.has((row.root_observation_id ?? row.id).toLowerCase()))
        .map((row) => ({
          source_ids: row.source_ids,
          source_versions: row.source_versions ?? {},
          reference_source_id: row.reference_source_id ?? null,
          reference_check: row.reference_check ?? null,
        }));
      return Promise.resolve(rows);
    }

    if (rawSql.includes("FROM course_requirements r") && rawSql.includes("ANY(r.goal_ids)")) {
      const goalUuid = String(values[2] ?? "").toLowerCase();
      const matched = state.requirements.filter(
        (req) => req.goal_ids.length === 0 || req.goal_ids.includes(goalUuid),
      );
      return Promise.resolve(matched);
    }

    if (rawSql.includes("FROM course_requirements r") && rawSql.includes("r.requirement_key =")) {
      const candidate = String(values[3] ?? "");
      const fullKey = String(values[4] ?? "");
      const matched = state.requirements.filter(
        (req) => req.requirement_key === candidate || req.requirement_key === fullKey,
      );
      return Promise.resolve(matched.slice(0, 1));
    }

    if (rawSql.includes("FROM opening_learning_asset_links l")) {
      if (rawSql.includes("l.goal_id =")) {
        const goalUuid = String(values[3] ?? "").toLowerCase();
        const reqIds = Array.isArray(values[4]) ? (values[4] as string[]) : [];
        return Promise.resolve(
          state.assetLinks.filter(
            (link) =>
              link.goal_id === goalUuid ||
              (link.requirement_id !== null && reqIds.includes(link.requirement_id)),
          ),
        );
      }
      const reqId = String(values[3] ?? "").toLowerCase();
      return Promise.resolve(state.assetLinks.filter((link) => link.requirement_id === reqId));
    }

    if (rawSql.startsWith("DELETE FROM opening_tutor_anomaly_escalations esc")) {
      const targetKey = String(values[3] ?? "");
      const epoch = Number(values[4] ?? 0);
      const dedupeKey = String(values[6] ?? "");
      state.rows = state.rows.filter((row) => {
        const rowSources = Array.isArray(row.source_ids) ? (row.source_ids as string[]) : [];
        const hasExcluded = rowSources.some((sid) => state.excludedSources.has(sid));
        const activeInvalid =
          row.target_key === targetKey &&
          ["pending_probe", "escalated", "acknowledged"].includes(String(row.status)) &&
          (Number(row.privacy_epoch) !== epoch || hasExcluded);
        const dedupeInvalid =
          Number(row.privacy_epoch) === epoch && row.dedupe_key === dedupeKey && hasExcluded;
        return !(activeInvalid || dedupeInvalid);
      });
      return Promise.resolve([]);
    }

    if (
      rawSql.startsWith("SELECT") &&
      rawSql.includes("FROM opening_tutor_anomaly_escalations esc") &&
      rawSql.includes("esc.dedupe_key =")
    ) {
      const dedupeKey = String(values[3] ?? "");
      const epoch = Number(values[4] ?? 0);
      const hit = state.rows.find((row) => {
        if (row.dedupe_key !== dedupeKey || Number(row.privacy_epoch) !== epoch) return false;
        const rowSources = Array.isArray(row.source_ids) ? (row.source_ids as string[]) : [];
        return !rowSources.some((sid) => state.excludedSources.has(sid));
      });
      return Promise.resolve(hit ? [hit] : []);
    }

    if (rawSql.includes("FROM opening_tutor_anomaly_escalations esc") && rawSql.includes("esc.target_key =")) {
      const targetKey = String(values[3] ?? "");
      const hit = state.rows.find(
        (row) =>
          row.target_key === targetKey &&
          ["pending_probe", "escalated", "acknowledged"].includes(String(row.status)),
      );
      return Promise.resolve(hit ? [hit] : []);
    }

    if (rawSql.includes("FROM opening_tutor_anomaly_escalations esc") && rawSql.includes("esc.id =")) {
      const id = String(values[0] ?? "");
      const epoch = Number(values[4] ?? 0);
      const hit = state.rows.find((row) => {
        if (row.id !== id || Number(row.privacy_epoch) !== epoch) return false;
        const rowSources = Array.isArray(row.source_ids) ? (row.source_ids as string[]) : [];
        return !rowSources.some((sid) => state.excludedSources.has(sid));
      });
      return Promise.resolve(hit ? [hit] : []);
    }

    if (rawSql.startsWith("INSERT INTO opening_tutor_anomaly_escalations")) {
      const newRow: Record<string, unknown> = {
        id: values[0],
        workspace_id: values[1],
        course_id: values[2],
        learner_user_id: values[3],
        target_key: values[4],
        target_label: values[5],
        dedupe_key: values[6],
        status: "pending_probe",
        category: values[7],
        stage: 1,
        consecutive_failures: values[8],
        active_dwell_ms: values[9],
        hint_escalations: values[10],
        probe_prompt: values[11],
        probe_choice: null,
        escalation_trigger: null,
        redacted_summary: values[12],
        recommended_action: values[13],
        signals_json: values[14],
        resolution_note: null,
        source_ids: values[15],
        privacy_epoch: values[16],
        created_at: values[17],
        updated_at: values[18],
        probe_answered_at: null,
        escalated_at: null,
        acknowledged_at: null,
        resolved_at: null,
        dismissed_at: null,
      };
      const collision = state.rows.find(
        (row) =>
          row.workspace_id === newRow.workspace_id &&
          row.course_id === newRow.course_id &&
          row.learner_user_id === newRow.learner_user_id &&
          row.privacy_epoch === newRow.privacy_epoch &&
          row.dedupe_key === newRow.dedupe_key,
      );
      if (collision) {
        throw Object.assign(new Error("duplicate key value violates unique constraint"), {
          code: "23505",
        });
      }
      state.rows.push(newRow);
      return Promise.resolve([newRow]);
    }

    if (rawSql.startsWith("UPDATE opening_tutor_anomaly_escalations SET status = 'escalated'")) {
      const id = String(values[values.length - 2] ?? "");
      const existing = state.rows.find((r) => r.id === id)!;
      if (rawSql.includes("probe_choice =")) {
        Object.assign(existing, {
          status: "escalated",
          stage: 2,
          category: values[0],
          probe_choice: values[1],
          probe_answered_at: values[2],
          escalation_trigger: values[3],
          redacted_summary: values[4],
          recommended_action: values[5],
          source_ids: values[6],
          escalated_at: values[7],
          updated_at: values[8],
        });
      } else {
        Object.assign(existing, {
          status: "escalated",
          stage: 2,
          category: values[0],
          escalation_trigger: values[1],
          consecutive_failures: values[2],
          active_dwell_ms: values[3],
          hint_escalations: values[4],
          redacted_summary: values[5],
          recommended_action: values[6],
          signals_json: values[7],
          source_ids: values[8],
          escalated_at: values[9],
          updated_at: values[10],
        });
      }
      return Promise.resolve([existing]);
    }

    return Promise.resolve([]);
  };

  const fn = Object.assign(exec, {
    json: (val: unknown) => val,
    begin: async <T>(cb: (tx: unknown) => Promise<T>) => cb(fn),
  });
  return fn as unknown as Sql;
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
  const uniqueSha256 = `${randomUUID().replace(/-/g, "")}${randomUUID().replace(/-/g, "")}`;
  await fixture.sql`
    INSERT INTO opening_sources (
      id, workspace_id, name, mime, bytes, sha256, version, upload_state, parse_state
    ) VALUES (
      ${sourceId},
      ${scope.workspaceId},
      ${`chapter-${sourceId.slice(0, 8)}.pdf`},
      'application/pdf',
      1024,
      ${uniqueSha256},
      0,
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
      'core',
      0,
      'course'
    )
  `;
  return sourceId;
}

async function insertCourseGoalWithRequirementSource(
  fixture: OpeningFixture,
  scope: OpeningScope,
  courseId: string,
  sourceId: string,
): Promise<{ goalId: string; requirementId: string }> {
  const goalId = randomUUID();
  const requirementId = randomUUID();
  await fixture.sql`
    INSERT INTO course_goals (
      id, workspace_id, course_id, kind, title, abilities, strategy_version
    ) VALUES (
      ${goalId},
      ${scope.workspaceId},
      ${courseId},
      'final-exam',
      '期末算法核心目标',
      '{}'::jsonb,
      'effective-req-1'
    )
  `;
  await fixture.sql`
    INSERT INTO course_goal_links (workspace_id, goal_id, course_id)
    VALUES (${scope.workspaceId}, ${goalId}, ${courseId})
  `;
  await fixture.sql`
    INSERT INTO course_requirements (
      id, workspace_id, owner_user_id, course_id, stable_skill_id, requirement_key, title,
      goal_ids, source_refs, verification
    ) VALUES (
      ${requirementId},
      ${scope.workspaceId},
      ${scope.ownerUserId},
      ${courseId},
      ${randomUUID()},
      ${`req-${requirementId.slice(0, 8)}`},
      '图最短路负权判别',
      ${[goalId]}::uuid[],
      ${fixture.sql.json([{ sourceId, sourceVersion: 0 }])},
      ${fixture.sql.json({
        kind: "unavailable",
        status: "missing",
        exerciseKeys: [],
        rubric: null,
        missingReasons: [],
      })}
    )
  `;
  return { goalId, requirementId };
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

  it("distinguishes prompt_misread, cognitive_overload, and prerequisite_gap hypotheses and redacts PII in Stage 2 and manual targetKey", () => {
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

    const manualKey = buildManualEscalationTargetKey(
      `${"红黑树旋转".repeat(12)} user.name@school.edu 13912345678`,
    );
    expect(manualKey.startsWith("manual:")).toBe(true);
    expect(manualKey).not.toMatch(/school\.edu|user\.name|13912345678/);

    expect(
      tutorEscalationMutationInputSchema.safeParse({
        action: "respond_probe",
        escalationId: randomUUID(),
        probeChoice: "cognitive_overload",
        learnerNote: "步骤太多有点晕",
      }).success,
    ).toBe(true);

    expect(TUTOR_ESCALATION_INPUT_SOURCE_LIMIT).toBe(20);
    expect(TUTOR_ESCALATION_RECORD_SOURCE_LIMIT).toBe(100);
    expect(
      tutorEscalationEvaluateInputSchema.safeParse({
        action: "evaluate_attempt",
        targetKey: "goal:test",
        targetLabel: "测试目标",
        dedupeKey: "d-21",
        events: buildWheelSpinningEvents(BASE_NOW_MS),
        sourceIds: Array.from({ length: 21 }, () => randomUUID()),
      }).success,
    ).toBe(false);

    expect(
      tutorAnomalyEscalationRecordSchema.safeParse({
        id: randomUUID(),
        courseId: randomUUID(),
        targetKey: "goal:test",
        targetLabel: "测试目标",
        dedupeKey: "d-40",
        status: "escalated",
        category: "prerequisite_gap",
        stage: 2,
        consecutiveFailures: 3,
        activeDwellMs: 780_000,
        hintEscalations: 2,
        probePrompt: "围绕「测试目标」，此刻最接近哪种情况？",
        probeChoice: "prerequisite_gap",
        escalationTrigger: "probe_confirmed_blocker",
        redactedSummary: "阶段二摘要",
        recommendedAction: "建议行动",
        signals: {
          repeatedFailure: true,
          dwellStall: true,
          hintSaturation: true,
          lowVelocity: false,
          trailingNonProductiveErrors: 3,
          activeWindowDwellMs: 780_000,
          hintEscalationCount: 2,
        },
        resolutionNote: null,
        sourceIds: Array.from({ length: 40 }, () => randomUUID()),
        createdAt: new Date(BASE_NOW_MS).toISOString(),
        updatedAt: new Date(BASE_NOW_MS).toISOString(),
        probeAnsweredAt: new Date(BASE_NOW_MS).toISOString(),
        escalatedAt: new Date(BASE_NOW_MS).toISOString(),
        acknowledgedAt: null,
        resolvedAt: null,
        dismissedAt: null,
      }).success,
    ).toBe(true);
  });

  it("enforces atomic privacy_epoch queue join, server-side goal source resolution, 100-source cap, and epoch-scoped dedupe constraint", async () => {
    const migrationPath = path.resolve(
      process.cwd(),
      "packages/database/src/migrations/0116_opening_tutor_anomaly_escalations.sql",
    );
    const migrationSql = fs.readFileSync(migrationPath, "utf8");
    expect(migrationSql).toMatch(
      /CONSTRAINT\s+opening_tutor_anomaly_escalations_dedupe_uidx\s+UNIQUE\s*\(\s*workspace_id\s*,\s*course_id\s*,\s*learner_user_id\s*,\s*privacy_epoch\s*,\s*dedupe_key\s*\)/i,
    );

    const scope: OpeningScope = { workspaceId: randomUUID(), ownerUserId: randomUUID() };
    const courseId = randomUUID();
    const goalId = randomUUID();
    const goalSourceId = randomUUID();
    const allSources = Array.from({ length: 105 }, () => randomUUID());
    allSources[0] = goalSourceId;

    const state: MockEscalationState = {
      scope,
      courseId,
      privacyEpoch: 0,
      sources: new Set(allSources),
      courseSourceIds: [...allSources],
      excludedSources: new Set(),
      goals: new Map([[goalId.toLowerCase(), { id: goalId, milestones: [] }]]),
      activities: new Map(),
      requirements: [
        {
          id: randomUUID(),
          requirement_key: "req:goal-bound",
          goal_ids: [goalId.toLowerCase()],
          source_refs: [{ sourceId: goalSourceId, sourceVersion: 0 }],
        },
      ],
      assetLinks: [],
      rows: [],
      queries: [],
    };
    const repo = createOpeningTutorEscalationsRepository(createMockSql(state));

    // P1-2: Without client sourceIds, targeting a course goal resolves and binds goalSourceId.
    const sharedDedupeKey = `epoch-dedupe:${randomUUID()}`;
    const created = await repo.evaluateAttempt(scope, courseId, {
      targetKey: `goal:${goalId}`,
      targetKind: "goal",
      targetLabel: "图论负权环判别",
      dedupeKey: sharedDedupeKey,
      nowMs: BASE_NOW_MS,
      events: buildWheelSpinningEvents(BASE_NOW_MS),
    });
    expect(created.outcome).toBe("stage1_probe_issued");
    expect(created.record?.sourceIds).toEqual([goalSourceId.toLowerCase()]);

    // P1-1: Concurrent privacy_epoch bump between assertOwnedCourse and queue SELECT hides stale-epoch rows atomically.
    state.onBeforeQueueSelect = () => {
      state.privacyEpoch = 1;
    };
    const fencedQueue = await repo.listByCourse(scope, courseId);
    expect(fencedQueue.items).toEqual([]);
    expect(
      state.queries.some(
        (q) =>
          q.includes("JOIN workspaces w ON w.id = e.workspace_id") &&
          q.includes("AND e.privacy_epoch = w.privacy_epoch"),
      ),
    ).toBe(true);
    expect(
      state.queries.some((q) => q.includes("FOR SHARE OF w FOR UPDATE OF c")),
    ).toBe(true);
    expect(
      state.queries.some((q) => q.includes("FOR SHARE OF w, UPDATE OF c")),
    ).toBe(false);
    state.onBeforeQueueSelect = undefined;

    // P1-4: Reusing the exact same dedupeKey in privacy_epoch = 1 succeeds cleanly without 23505 collision.
    const nextEpochCreated = await repo.evaluateAttempt(scope, courseId, {
      targetKey: `goal:${goalId}`,
      targetLabel: "图论负权环判别",
      dedupeKey: sharedDedupeKey,
      nowMs: BASE_NOW_MS + 30_000,
      events: buildWheelSpinningEvents(BASE_NOW_MS + 30_000),
    });
    expect(nextEpochCreated.outcome).toBe("stage1_probe_issued");
    expect(nextEpochCreated.record?.id).not.toBe(created.record?.id);

    // P1-2: Once goalSourceId enters opening_privacy_exclusions, new attempts targeting that goal are rejected even if client omits sourceIds.
    state.excludedSources.add(goalSourceId.toLowerCase());
    await expect(
      repo.evaluateAttempt(scope, courseId, {
        targetKey: `goal:${goalId}`,
        targetKind: "goal",
        targetLabel: "图论负权环判别",
        dedupeKey: `blocked:${randomUUID()}`,
        nowMs: BASE_NOW_MS + 60_000,
        events: buildWheelSpinningEvents(BASE_NOW_MS + 60_000),
      }),
    ).rejects.toMatchObject({ code: "VALIDATION", status: 400 });
    state.excludedSources.delete(goalSourceId.toLowerCase());

    // P1-3: Merging Stage 1 + Stage 2 sources up to 100 succeeds and validates schema; > 100 throws VALIDATION 400 before DB write.
    const capTargetKey = "manual:cap-check";
    const batch1 = allSources.slice(1, 21);
    const s1 = await repo.evaluateAttempt(scope, courseId, {
      targetKey: capTargetKey,
      targetLabel: "多资料合并上限测试",
      dedupeKey: `cap-1:${randomUUID()}`,
      nowMs: BASE_NOW_MS,
      events: buildWheelSpinningEvents(BASE_NOW_MS),
      sourceIds: batch1,
    });
    expect(s1.outcome).toBe("stage1_probe_issued");

    // Pre-populate 85 sources on the active Stage 1 row, then attempt Stage 2 merge with 20 new sources (105 > 100).
    const activeRow = state.rows.find((r) => r.id === s1.record!.id)!;
    activeRow.source_ids = allSources.slice(0, 85).map((id) => id.toLowerCase());

    const postProbeNow = BASE_NOW_MS + 120_000;
    await expect(
      repo.evaluateAttempt(scope, courseId, {
        targetKey: capTargetKey,
        targetLabel: "多资料合并上限测试",
        dedupeKey: `cap-overflow:${randomUUID()}`,
        nowMs: postProbeNow,
        events: [
          ...buildWheelSpinningEvents(postProbeNow - 60_000),
          {
            timestampMs: postProbeNow,
            isCorrect: false,
            assisted: true,
            hasValidIntermediateSteps: false,
            dwellMs: 180_000,
            hintEscalations: 1,
          },
        ],
        sourceIds: allSources.slice(85, 105),
      }),
    ).rejects.toMatchObject({ code: "VALIDATION", status: 400 });
    expect(activeRow.status).toBe("pending_probe");

    // Within 100 (80 + 20 = 100), Stage 2 merge preserves all 100 sourceIds and passes queue response schema.
    activeRow.source_ids = allSources.slice(0, 80).map((id) => id.toLowerCase());
    const mergedOk = await repo.evaluateAttempt(scope, courseId, {
      targetKey: capTargetKey,
      targetLabel: "多资料合并上限测试",
      dedupeKey: `cap-100:${randomUUID()}`,
      nowMs: postProbeNow,
      events: [
        ...buildWheelSpinningEvents(postProbeNow - 60_000),
        {
          timestampMs: postProbeNow,
          isCorrect: false,
          assisted: true,
          hasValidIntermediateSteps: false,
          dwellMs: 180_000,
          hintEscalations: 1,
        },
      ],
      sourceIds: allSources.slice(80, 100),
    });
    expect(mergedOk.outcome).toBe("stage2_escalated");
    expect(mergedOk.record?.sourceIds).toHaveLength(100);
    const queueAfterMerge = await repo.listByCourse(scope, courseId);
    expect(tutorEscalationQueueResponseSchema.safeParse(queueAfterMerge).success).toBe(true);
  });

  it("resolves source_ids and blocks excluded sources linked solely through goal milestone teaching_activity", async () => {
    const scope: OpeningScope = { workspaceId: randomUUID(), ownerUserId: randomUUID() };
    const courseId = randomUUID();
    const milestoneGoalId = randomUUID();
    const milestoneActivityId = randomUUID();
    const milestoneSourceId = randomUUID();
    const unrelatedCourseSourceId = randomUUID();

    const state: MockEscalationState = {
      scope,
      courseId,
      privacyEpoch: 0,
      sources: new Set([milestoneSourceId.toLowerCase(), unrelatedCourseSourceId.toLowerCase()]),
      courseSourceIds: [unrelatedCourseSourceId.toLowerCase()],
      excludedSources: new Set(),
      goals: new Map([
        [
          milestoneGoalId.toLowerCase(),
          {
            id: milestoneGoalId,
            milestones: [
              {
                id: randomUUID(),
                title: "完成红黑树删除旋转训练",
                successCriteria: "独立推导双黑上溢修复",
                targetDate: null,
                revision: 1,
                status: "planned",
                confirmedAt: null,
                history: [],
                evidenceRefs: [{ kind: "teaching_activity", id: milestoneActivityId }],
              },
            ],
          },
        ],
      ]),
      activities: new Map([
        [
          milestoneActivityId.toLowerCase(),
          {
            id: milestoneActivityId,
            source_ids: [milestoneSourceId.toLowerCase()],
          },
        ],
      ]),
      requirements: [],
      assetLinks: [],
      rows: [],
      queries: [],
    };
    const repo = createOpeningTutorEscalationsRepository(createMockSql(state));

    // Unexcluded: omitting client sourceIds automatically merges milestone teaching_activity source into source_ids.
    const allowed = await repo.evaluateAttempt(scope, courseId, {
      targetKey: `goal:${milestoneGoalId}`,
      targetKind: "goal",
      targetLabel: "红黑树里程碑活动复盘",
      dedupeKey: `ms-ok:${randomUUID()}`,
      nowMs: BASE_NOW_MS,
      events: buildWheelSpinningEvents(BASE_NOW_MS),
    });
    expect(allowed.outcome).toBe("stage1_probe_issued");
    expect(allowed.record?.sourceIds).toEqual([milestoneSourceId.toLowerCase()]);

    // Excluded: when the source referenced only via milestone teaching_activity is excluded, server rejects even without client sourceIds.
    state.excludedSources.add(milestoneSourceId.toLowerCase());
    await expect(
      repo.evaluateAttempt(scope, courseId, {
        targetKey: `goal:${milestoneGoalId}`,
        targetKind: "goal",
        targetLabel: "红黑树里程碑活动复盘",
        dedupeKey: `ms-blocked:${randomUUID()}`,
        nowMs: BASE_NOW_MS + 10_000,
        events: buildWheelSpinningEvents(BASE_NOW_MS + 10_000),
      }),
    ).rejects.toMatchObject({ code: "VALIDATION", status: 400 });
  });

  it("resolves source_ids and blocks excluded sources linked solely through goal milestone attempt", async () => {
    const scope: OpeningScope = { workspaceId: randomUUID(), ownerUserId: randomUUID() };
    const courseId = randomUUID();
    const attemptGoalId = randomUUID();
    const milestoneAttemptId = randomUUID();
    const attemptSourceId = randomUUID();
    const unrelatedCourseSourceId = randomUUID();

    const state: MockEscalationState = {
      scope,
      courseId,
      privacyEpoch: 0,
      sources: new Set([attemptSourceId.toLowerCase(), unrelatedCourseSourceId.toLowerCase()]),
      courseSourceIds: [unrelatedCourseSourceId.toLowerCase()],
      excludedSources: new Set(),
      goals: new Map([
        [
          attemptGoalId.toLowerCase(),
          {
            id: attemptGoalId,
            milestones: [
              {
                id: randomUUID(),
                title: "独立完成并查集路径压缩测验",
                successCriteria: "一次无提示作答通过",
                targetDate: null,
                revision: 1,
                status: "planned",
                confirmedAt: null,
                history: [],
                evidenceRefs: [{ kind: "attempt", id: milestoneAttemptId }],
              },
            ],
          },
        ],
      ]),
      activities: new Map(),
      attempts: new Map([
        [
          milestoneAttemptId.toLowerCase(),
          {
            id: milestoneAttemptId,
            source_ids: [attemptSourceId.toLowerCase()],
            source_versions: { [attemptSourceId.toLowerCase()]: 0 },
          },
        ],
      ]),
      requirements: [],
      assetLinks: [],
      rows: [],
      queries: [],
    };
    const repo = createOpeningTutorEscalationsRepository(createMockSql(state));

    // Scenario A (attempt) unexcluded: omitting sourceIds resolves attemptSourceId into record.sourceIds.
    const allowed = await repo.evaluateAttempt(scope, courseId, {
      targetKey: `goal:${attemptGoalId}`,
      targetKind: "goal",
      targetLabel: "并查集按秩合并复杂度",
      dedupeKey: `ms-attempt-ok:${randomUUID()}`,
      nowMs: BASE_NOW_MS,
      events: buildWheelSpinningEvents(BASE_NOW_MS),
    });
    expect(allowed.outcome).toBe("stage1_probe_issued");
    expect(allowed.record?.sourceIds).toEqual([attemptSourceId.toLowerCase()]);

    // Scenario A (attempt) excluded: omitting sourceIds rejects with VALIDATION (400).
    state.excludedSources.add(attemptSourceId.toLowerCase());
    await expect(
      repo.evaluateAttempt(scope, courseId, {
        targetKey: `goal:${attemptGoalId}`,
        targetKind: "goal",
        targetLabel: "并查集按秩合并复杂度",
        dedupeKey: `ms-attempt-blocked:${randomUUID()}`,
        nowMs: BASE_NOW_MS + 10_000,
        events: buildWheelSpinningEvents(BASE_NOW_MS + 10_000),
      }),
    ).rejects.toMatchObject({ code: "VALIDATION", status: 400 });
  });

  it("resolves source_ids and blocks excluded sources linked solely through goal milestone observation", async () => {
    const scope: OpeningScope = { workspaceId: randomUUID(), ownerUserId: randomUUID() };
    const courseId = randomUUID();
    const obsGoalId = randomUUID();
    const rootObservationId = randomUUID();
    const headObservationId = randomUUID();
    const observationSourceId = randomUUID();
    const unrelatedCourseSourceId = randomUUID();

    const state: MockEscalationState = {
      scope,
      courseId,
      privacyEpoch: 0,
      sources: new Set([observationSourceId.toLowerCase(), unrelatedCourseSourceId.toLowerCase()]),
      courseSourceIds: [unrelatedCourseSourceId.toLowerCase()],
      excludedSources: new Set(),
      goals: new Map([
        [
          obsGoalId.toLowerCase(),
          {
            id: obsGoalId,
            milestones: [
              {
                id: randomUUID(),
                title: "完成拓扑排序成环判定观测",
                successCriteria: "独立识别入度队列终止条件",
                targetDate: null,
                revision: 1,
                status: "planned",
                confirmedAt: null,
                history: [],
                evidenceRefs: [{ kind: "observation", id: headObservationId }],
              },
            ],
          },
        ],
      ]),
      activities: new Map(),
      observations: [
        {
          id: rootObservationId,
          root_observation_id: null,
          course_id: courseId,
          source_ids: [observationSourceId.toLowerCase()],
        },
        {
          id: headObservationId,
          root_observation_id: rootObservationId,
          course_id: courseId,
          source_ids: [],
          reference_source_id: observationSourceId.toLowerCase(),
        },
      ],
      requirements: [],
      assetLinks: [],
      rows: [],
      queries: [],
    };
    const repo = createOpeningTutorEscalationsRepository(createMockSql(state));

    // Scenario B (observation) unexcluded: omitting sourceIds resolves observation lineage source into record.sourceIds.
    const allowed = await repo.evaluateAttempt(scope, courseId, {
      targetKey: `goal:${obsGoalId}`,
      targetKind: "goal",
      targetLabel: "拓扑排序环检测",
      dedupeKey: `ms-obs-ok:${randomUUID()}`,
      nowMs: BASE_NOW_MS,
      events: buildWheelSpinningEvents(BASE_NOW_MS),
    });
    expect(allowed.outcome).toBe("stage1_probe_issued");
    expect(allowed.record?.sourceIds).toEqual([observationSourceId.toLowerCase()]);

    // Scenario B (observation) excluded: omitting sourceIds rejects with VALIDATION (400).
    state.excludedSources.add(observationSourceId.toLowerCase());
    await expect(
      repo.evaluateAttempt(scope, courseId, {
        targetKey: `goal:${obsGoalId}`,
        targetKind: "goal",
        targetLabel: "拓扑排序环检测",
        dedupeKey: `ms-obs-blocked:${randomUUID()}`,
        nowMs: BASE_NOW_MS + 10_000,
        events: buildWheelSpinningEvents(BASE_NOW_MS + 10_000),
      }),
    ).rejects.toMatchObject({ code: "VALIDATION", status: 400 });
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

  it("escalates automatically when another failure arrives after Stage 1 probe, merges >20 sources in Stage 2, and allows a new episode after dismissal", async () => {
    const repo = createOpeningTutorEscalationsRepository(fixture.sql);
    const courseId = await insertCourse(fixture, fixture.scope);
    const stage1Sources = await Promise.all(
      Array.from({ length: 15 }, () => insertCourseBoundSource(fixture, fixture.scope, courseId)),
    );
    const stage2Sources = await Promise.all(
      Array.from({ length: 15 }, () => insertCourseBoundSource(fixture, fixture.scope, courseId)),
    );

    const stage1 = await repo.evaluateAttempt(fixture.scope, courseId, {
      targetKey: "goal:avl-rotation",
      targetLabel: "AVL 双旋平衡因子更新",
      dedupeKey: `avl-1:${randomUUID()}`,
      nowMs: BASE_NOW_MS,
      events: buildWheelSpinningEvents(BASE_NOW_MS),
      sourceIds: stage1Sources,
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
      sourceIds: stage2Sources,
    });
    expect(autoStage2.outcome).toBe("stage2_escalated");
    expect(autoStage2.record).toMatchObject({
      id: stage1.record!.id,
      stage: 2,
      status: "escalated",
      escalationTrigger: "post_probe_repeated_failure",
    });
    expect(autoStage2.record!.sourceIds).toHaveLength(30);
    expect(tutorEscalationQueueResponseSchema.safeParse(await repo.listByCourse(fixture.scope, courseId)).success).toBe(true);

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

  it("resolves server-side goal sources, blocks excluded goal sources, scopes dedupe_key by privacy_epoch, and cascades on course deletion", async () => {
    const repo = createOpeningTutorEscalationsRepository(fixture.sql);
    const courseId = await insertCourse(fixture, fixture.scope);
    const sourceId = await insertCourseBoundSource(fixture, fixture.scope, courseId);
    const { goalId } = await insertCourseGoalWithRequirementSource(
      fixture,
      fixture.scope,
      courseId,
      sourceId,
    );

    // Without client-supplied sourceIds, targeting goal:<goalId> automatically resolves and tracks sourceId.
    const sharedDedupeKey = `priv-dedupe:${randomUUID()}`;
    const created = await repo.evaluateAttempt(fixture.scope, courseId, {
      targetKey: `goal:${goalId}`,
      targetKind: "goal",
      targetLabel: "最短路负权边适用性",
      dedupeKey: sharedDedupeKey,
      nowMs: BASE_NOW_MS,
      events: buildWheelSpinningEvents(BASE_NOW_MS),
    });
    expect(created.outcome).toBe("stage1_probe_issued");
    expect(created.record?.sourceIds).toEqual([sourceId.toLowerCase()]);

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

    // Source privacy exclusion immediately hides the escalation, blocks probe response, and rejects new goal attempts.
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
    await expect(
      repo.evaluateAttempt(fixture.scope, courseId, {
        targetKey: `goal:${goalId}`,
        targetKind: "goal",
        targetLabel: "最短路负权边适用性",
        dedupeKey: `priv-goal-blocked:${randomUUID()}`,
        nowMs: BASE_NOW_MS + 5_000,
        events: buildWheelSpinningEvents(BASE_NOW_MS + 5_000),
      }),
    ).rejects.toMatchObject({ code: "VALIDATION", status: 400 });

    // An unlinked manual target succeeds in epoch 0, then advancing privacy_epoch fences it AND allows reusing the exact same dedupeKey.
    const manualDedupeKey = `epoch-reuse:${randomUUID()}`;
    const epoch0Manual = await repo.evaluateAttempt(fixture.scope, courseId, {
      targetKey: "manual:dijkstra-negative-edge",
      targetLabel: "最短路负权边适用性",
      dedupeKey: manualDedupeKey,
      nowMs: BASE_NOW_MS + 10_000,
      events: buildWheelSpinningEvents(BASE_NOW_MS + 10_000),
    });
    expect(epoch0Manual.outcome).toBe("stage1_probe_issued");
    await repo.transitionStatus(fixture.scope, courseId, {
      escalationId: epoch0Manual.record!.id,
      nextStatus: "resolved",
      resolutionNote: "闭环旧纪元记录",
    });

    await fixture.sql`
      UPDATE workspaces SET privacy_epoch = privacy_epoch + 1
      WHERE id = ${fixture.scope.workspaceId}
    `;
    const afterEpochAdvance = await repo.listByCourse(fixture.scope, courseId);
    expect(afterEpochAdvance.items).toEqual([]);

    // Reusing manualDedupeKey in the new privacy_epoch creates a new row cleanly without hitting a unique constraint error.
    const epoch1Manual = await repo.evaluateAttempt(fixture.scope, courseId, {
      targetKey: "manual:dijkstra-negative-edge",
      targetLabel: "最短路负权边适用性",
      dedupeKey: manualDedupeKey,
      nowMs: BASE_NOW_MS + 20_000,
      events: buildWheelSpinningEvents(BASE_NOW_MS + 20_000),
    });
    expect(epoch1Manual.outcome).toBe("stage1_probe_issued");
    expect(epoch1Manual.record!.id).not.toBe(epoch0Manual.record!.id);

    // Cascade delete on course removal cleans up all underlying rows.
    await fixture.sql`DELETE FROM courses WHERE id = ${courseId}`;
    const remaining = await fixture.sql`
      SELECT count(*)::int AS n FROM opening_tutor_anomaly_escalations
      WHERE workspace_id = ${fixture.scope.workspaceId}
    `;
    expect(Number(remaining[0]?.n ?? 0)).toBe(0);

    // Goal referencing a source solely through a milestone teaching_activity auto-binds source_ids and rejects when excluded.
    const milestoneCourseId = await insertCourse(fixture, fixture.scope, "高级图算法");
    const milestoneOnlySourceId = randomUUID();
    const milestoneActivityId = randomUUID();
    const milestoneGoalId = randomUUID();
    await fixture.sql`
      INSERT INTO opening_sources (
        id, workspace_id, name, mime, bytes, sha256, version, upload_state, parse_state
      ) VALUES (
        ${milestoneOnlySourceId},
        ${fixture.scope.workspaceId},
        'milestone-bellman-ford.pdf',
        'application/pdf',
        2048,
        ${"b".repeat(64)},
        0,
        'uploaded',
        'ready'
      )
    `;
    await fixture.sql`
      INSERT INTO opening_teaching_activities (
        id, workspace_id, owner_user_id, course_id, status, intent_kind, intent_summary,
        source_ids, client_key, create_intent
      ) VALUES (
        ${milestoneActivityId},
        ${fixture.scope.workspaceId},
        ${fixture.scope.ownerUserId},
        ${milestoneCourseId},
        'active',
        'course_continue',
        'Bellman-Ford 里程碑讲解',
        ${[milestoneOnlySourceId]}::uuid[],
        ${`ms-act:${milestoneActivityId}`},
        '{}'::jsonb
      )
    `;
    await fixture.sql`
      INSERT INTO course_goals (
        id, workspace_id, course_id, kind, title, abilities, strategy_version, milestones
      ) VALUES (
        ${milestoneGoalId},
        ${fixture.scope.workspaceId},
        ${milestoneCourseId},
        'final-exam',
        '掌握负权环松弛判定',
        '{}'::jsonb,
        'effective-req-1',
        ${fixture.sql.json([
          {
            id: randomUUID(),
            title: "完成松弛不变量活动",
            successCriteria: "独立识别第 V 轮松弛",
            targetDate: null,
            revision: 1,
            status: "planned",
            confirmedAt: null,
            history: [],
            evidenceRefs: [{ kind: "teaching_activity", id: milestoneActivityId }],
          },
        ])}
      )
    `;
    await fixture.sql`
      INSERT INTO course_goal_links (workspace_id, goal_id, course_id)
      VALUES (${fixture.scope.workspaceId}, ${milestoneGoalId}, ${milestoneCourseId})
    `;

    const milestoneEscalation = await repo.evaluateAttempt(fixture.scope, milestoneCourseId, {
      targetKey: `goal:${milestoneGoalId}`,
      targetKind: "goal",
      targetLabel: "Bellman-Ford 松弛轮次",
      dedupeKey: `ms-goal-ok:${randomUUID()}`,
      nowMs: BASE_NOW_MS + 30_000,
      events: buildWheelSpinningEvents(BASE_NOW_MS + 30_000),
    });
    expect(milestoneEscalation.outcome).toBe("stage1_probe_issued");
    expect(milestoneEscalation.record?.sourceIds).toEqual([milestoneOnlySourceId.toLowerCase()]);

    await fixture.sql`
      INSERT INTO opening_privacy_exclusions (id, workspace_id, source_id, deleted_at)
      VALUES (${randomUUID()}, ${fixture.scope.workspaceId}, ${milestoneOnlySourceId}, now())
    `;
    await expect(
      repo.evaluateAttempt(fixture.scope, milestoneCourseId, {
        targetKey: `goal:${milestoneGoalId}`,
        targetKind: "goal",
        targetLabel: "Bellman-Ford 松弛轮次",
        dedupeKey: `ms-goal-blocked:${randomUUID()}`,
        nowMs: BASE_NOW_MS + 40_000,
        events: buildWheelSpinningEvents(BASE_NOW_MS + 40_000),
      }),
    ).rejects.toMatchObject({ code: "VALIDATION", status: 400 });
  });
});
