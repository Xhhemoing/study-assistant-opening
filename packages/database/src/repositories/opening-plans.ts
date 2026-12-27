import { createHash, randomUUID } from "node:crypto";
import { matrixPracticeProtocolSchema } from "@aistudy/contracts";
import type { Sql } from "postgres";
import {
  isReservedDayAdjustmentProposePrefix,
  type AcceptPlanInput,
  type PlanBlockReason,
  type PlanDraft,
  type PlanDraftOrigin,
  type PlannedBlock,
  type SuggestedTask,
  type TaskCreateInput,
  type TaskCreateResult,
  type TaskDeferInput,
  type TaskItem,
  type TaskStatusUpdateInput,
  type TimeBlock,
  type WeekSession,
} from "@aistudy/contracts";
import type { OpeningScope } from "./opening-sources";
import { OpeningPlanError } from "./opening-plan-error";
import { assertPlanningDay, TIMETABLE_REVISION_DAY } from "./opening-plan-day";
import { insertOpeningTask, insertOpeningTaskWithOutcome, type TaskCreateOutcome } from "./opening-retest-task";
import { transitionRetestActivityForTask } from "./opening-retest-activities";
import { lockWorkspaceLearningHistory, nextWorkspaceLearningHistoryRevision } from "./opening-learning-facts";
import { withTaskPlanningFields } from "./opening-task-fields";
import { recordOpeningPlanFeedback } from "./opening-plan-feedback";
import { readOpeningCurrentLearningActivity, readOpeningTaskTeachingBinding } from "./opening-current-learning-activity";

import { recordOpeningPlanDraftDecision } from "./opening-plan-decision";

import { acceptOpeningPlan } from "./opening-plan-accept";
import { projectCourseRoutePlanningWindow } from "./opening-course-route-planning-window";

export { OpeningPlanError };
export type { OpeningPlanErrorCode } from "./opening-plan-error";

export type ProposePlanInput = {
  date: string;
  tasks: TaskItem[];
  free: TimeBlock[];
  blocks: PlannedBlock[];
  unscheduledTaskIds: string[];
  unscheduledReasons?: Array<{ taskId: string; reason: string }>;
  clientKey?: string | null;
};

/** Adaptive auto draft (OPENING_ADAPTIVE_PLANNING): suggestions, reasons and what they were built from. */
export type AdaptiveDraftInput = {
  suggestedTasks: SuggestedTask[];
  reasons: Record<string, PlanBlockReason>;
  strategyVersion: string;
  /** Hash of the learner snapshot sources the suggestions came from. */
  plannerInputRevision: string;
  /** Present in production so a removed/archived course makes an open draft non-executable. */
  availableCourseIds?: string[];
  courseMaterialRevisions?: Record<string, string>;
};

export type AutoDraftBuild =
  | { kind: "propose"; input: ProposePlanInput; adaptive?: AdaptiveDraftInput; fallbackReason?: string }
  | { kind: "skip"; reason: "no_settings" };

export type EnsureAutoDraftOptions = {
  /** Replace an open adaptive draft whose suggestions are out of date (learner asked to refresh). */
  refreshSuggestions?: boolean;
  now?: Date;
};


export function fingerprintHardBlocks(blocks: TimeBlock[]): string {
  const hard = blocks
    .filter((b) => b.kind !== "free")
    .map((b) => `${b.kind}:${b.start}:${b.end}`)
    .sort();
  return createHash("sha256").update(hard.join("|")).digest("hex");
}

/** Stable int4 pair for pg_advisory_xact_lock(workspace+date). */
export function dailyDraftAdvisoryLockKeys(workspaceId: string, date: string): [number, number] {
  const digest = createHash("sha256").update(`opening-daily-draft:${workspaceId}:${date}`).digest();
  return [digest.readInt32BE(0), digest.readInt32BE(4)];
}

export type ListTasksOptions = {
  /** Exclude pending tasks whose linked retest activity is not active ('accepted' | 'in_progress'). */
  excludeInactiveRetests?: boolean;
};

function mapTask(
  row: Record<string, unknown>,
  scope?: OpeningScope,
  window = projectCourseRoutePlanningWindow(row, scope),
): TaskItem {
  const isDeferredRetell = row.origin === "agent"
    && typeof row.client_key === "string"
    && row.client_key.startsWith("text-retell:")
    && row.client_key.endsWith(":deferred");
  const projectedRow = (window.isCourseRouteRetest || isDeferredRetell) && window.notBefore !== null
    ? { ...row, not_before: window.notBefore }
    : row;
  const base: TaskItem = {
    id: row.id as string,
    version: Number(row.version),
    title: row.title as string,
    minutes: Number(row.minutes),
    dueAt: window.dueAt,
    priority: Number(row.priority),
    status: row.status as TaskItem["status"],
    retest: null,
  };
  const activityId = row.retest_activity_id as string | null | undefined;
  if (!activityId) return withTaskPlanningFields(base, projectedRow);
  const prompt = (row.retest_prompt as string | null | undefined) ?? base.title;
  const practice = matrixPracticeProtocolSchema.safeParse(row.retest_learning_protocol);
  return withTaskPlanningFields({
    ...base,
    retest: {
      candidateId: row.retest_candidate_id as string,
      ...(practice.success ? {matrixPractice: row.practice_ready ? practice.data.exercise : null} : {}),
      activityId,
      courseId: row.retest_course_id as string,
      skillLabel: row.retest_skill_label as string,
      ...(typeof row.retest_requirement_key === "string" ? { requirementKey: row.retest_requirement_key } : {}),
      prompt,
      recommendedAt: window.recommendedAt,
      ...(window.scheduledStartAt ? { scheduledStartAt: window.scheduledStartAt } : {}),
    },
  }, projectedRow);
}

function formatPlanDay(value: unknown): string {
  if (value instanceof Date) {
    // DATE columns come back as local midnight; use UTC Y-M-D from the instant
    // postgres.js constructs for date-only values (UTC midnight of that day).
    const y = value.getUTCFullYear();
    const m = String(value.getUTCMonth() + 1).padStart(2, "0");
    const d = String(value.getUTCDate()).padStart(2, "0");
    return `${y}-${m}-${d}`;
  }
  const raw = String(value);
  const match = raw.match(/^(\d{4}-\d{2}-\d{2})/);
  if (match) return match[1]!;
  throw new OpeningPlanError("VALIDATION", `invalid plan day: ${raw}`);
}

export function mapOpeningPlanDraft(row: Record<string, unknown>): PlanDraft {
  const draft: PlanDraft = {
    id: row.id as string,
    date: formatPlanDay(row.day),
    version: Number(row.version),
    baseVersion: Number(row.base_version),
    status: row.status as PlanDraft["status"],
    blocks: (row.blocks as PlannedBlock[]) ?? [],
    unscheduledTaskIds: (row.unscheduled_task_ids as string[]) ?? [],
  };
  // 0061 fields are omitted at their defaults so plain drafts keep their shape.
  if (typeof row.origin === "string" && row.origin !== "user") draft.origin = row.origin as PlanDraftOrigin;
  const suggested = row.suggested_tasks as SuggestedTask[] | null | undefined;
  if (Array.isArray(suggested) && suggested.length) draft.suggestedTasks = suggested;
  const reasons = row.reasons as Record<string, PlanBlockReason> | null | undefined;
  if (reasons && Object.keys(reasons).length) draft.reasons = reasons;
  if (typeof row.strategy_version === "string") draft.strategyVersion = row.strategy_version;
  return draft;
}

function toWeekSession(row: Record<string, unknown>): WeekSession {
  return {
    courseName: row.course_name as string,
    courseId: (row.course_id as string | null) ?? null,
    weekday: Number(row.weekday),
    weeks: (row.weeks as number[]) ?? [],
    startPeriod: Number(row.start_period),
    endPeriod: Number(row.end_period),
  };
}

const TIMETABLE_REVISION_PREFIX = "timetable-revision:";

function timetableSessionsDigest(rows: readonly Record<string, unknown>[]): string {
  const entries = rows
    .filter(row => row.id != null)
    .map(row => ({
      id: String(row.id),
      courseName: String(row.course_name ?? ""),
      courseId: row.course_id == null ? null : String(row.course_id),
      weekday: Number(row.weekday),
      weeks: Array.isArray(row.weeks) ? row.weeks.map(Number) : [],
      startPeriod: Number(row.start_period),
      endPeriod: Number(row.end_period),
    }))
    .sort((a, b) => a.id.localeCompare(b.id));
  return createHash("sha256").update(JSON.stringify(entries)).digest("hex").slice(0, 32);
}

async function readTimetableSnapshot(sql: Sql, scope: OpeningScope) {
  const rows = await sql`
    SELECT s.*, ps.hard_blocks_fingerprint FROM workspaces w
    LEFT JOIN opening_plan_state ps ON ps.workspace_id = w.id AND ps.day = ${TIMETABLE_REVISION_DAY}::date
    LEFT JOIN opening_timetable_sessions s ON s.workspace_id = w.id AND s.owner_user_id = w.owner_user_id
    WHERE w.id = ${scope.workspaceId} AND w.owner_user_id = ${scope.ownerUserId}
    ORDER BY s.weekday, s.start_period, s.id`;
  const sessions = rows.filter(row => row.id != null).map(toWeekSession);
  const fingerprint = rows[0]?.hard_blocks_fingerprint as string | null | undefined;
  // Combine the sentinel UUID (tracks empty-to-empty replaces) with a canonical digest of all
  // opening_timetable_sessions rows (including generated row UUIDs) so rolling-deploy base
  // instances that replace sessions directly without touching opening_plan_state still invalidate stale previews.
  const sentinel = fingerprint?.startsWith(TIMETABLE_REVISION_PREFIX)
    ? fingerprint.slice(TIMETABLE_REVISION_PREFIX.length)
    : `empty:${scope.workspaceId}`;
  const revision = `${sentinel}:${timetableSessionsDigest(rows)}`;
  return { sessions, revision };
}

export function createOpeningPlansRepository(sql: Sql, options: { now?: () => Date } = {}) {
  return {
    async listTasks(scope: OpeningScope, listOptions: ListTasksOptions = {}): Promise<TaskItem[]> {
      const rows = await sql`
        SELECT
          t.*,
          target.binding_ids AS teaching_binding_ids,
          target.onboarding_binding_exists,
          retest_hold.retest_hold_open_ended,
          retest_hold.retest_hold_end_at,
          a.id AS retest_activity_id,
          a.workspace_id AS retest_workspace_id,
          a.owner_user_id AS retest_owner_user_id,
          a.task_id AS retest_task_id,
          a.candidate_id AS retest_candidate_id,
          a.candidate_reference_id AS retest_candidate_reference_id,
          a.accept_client_key AS retest_accept_client_key,
          a.course_id AS retest_course_id,
          a.purpose AS retest_purpose,
          a.status AS retest_status,
          a.learning_protocol AS retest_learning_protocol,
          (a.status IN ('accepted','in_progress') AND a.not_before_at<=now()
            AND GREATEST(a.scheduled_start_at,a.snoozed_until,t.not_before,a.not_before_at)<=now()) AS practice_ready,
          a.skill_label AS retest_skill_label,
          a.requirement_key AS retest_requirement_key,
          a.not_before_at AS retest_not_before_at,
          a.recommended_at AS retest_recommended_at,
          a.scheduled_start_at AS retest_scheduled_start_at,
          a.snoozed_until AS retest_snoozed_until,
          a.deadline_at AS retest_deadline_at,
          j.id AS retest_job_id,
          j.workspace_id AS retest_job_workspace_id,
          j.owner_user_id AS retest_job_owner_user_id,
          j.kind AS retest_job_kind,
          j.payload AS retest_job_payload,
          j.result AS retest_job_result,
          COALESCE(j.result->'inputSnapshot'->>'prompt', j.payload->>'prompt') AS retest_prompt
        FROM opening_tasks t
        JOIN workspaces w ON w.id = t.workspace_id AND w.owner_user_id = t.owner_user_id
        LEFT JOIN LATERAL (
          -- Preserve the complete owned binding set, including closed or wrong-course
          -- bindings. Never expose those rows as targets or silently choose latest.
          SELECT array_agg(teaching.id ORDER BY teaching.id) AS binding_ids,
            bool_or(t.client_key = 'first-learning-activity:' || teaching.id::text) AS onboarding_binding_exists
          FROM opening_teaching_activities teaching
          WHERE teaching.workspace_id = t.workspace_id AND teaching.owner_user_id = t.owner_user_id
            AND ((teaching.create_intent->>'source' = 'task' AND lower(teaching.create_intent->>'taskId') = t.id::text)
              OR (t.origin IN ('manual', 'course_seed') AND t.client_key = 'first-learning-activity:' || teaching.id::text
                AND teaching.create_intent->>'source' = 'onboarding' AND teaching.client_key LIKE 'first-learning:%'))
        ) target ON true
        LEFT JOIN LATERAL (
          SELECT
            bool_or(r.status IN ('proposed', 'accepted', 'in_progress')
              AND (r.deadline_at IS NULL OR r.deadline_at <= statement_timestamp())) AS retest_hold_open_ended,
            max(CASE
              WHEN r.status IN ('proposed', 'accepted', 'in_progress') THEN r.deadline_at
              ELSE COALESCE(r.completed_at, r.declined_at, r.cancelled_at, r.invalidated_at, r.superseded_at, r.updated_at)
            END) AS retest_hold_end_at
          FROM (SELECT 1) AS _gate
          JOIN opening_retest_activities r
            ON t.origin = 'agent'
            AND t.client_key LIKE 'text-retell:%:deferred'
            AND r.workspace_id = t.workspace_id
            AND r.owner_user_id = t.owner_user_id
            AND (t.course_id IS NULL OR r.course_id = t.course_id)
            AND (
              r.status IN ('proposed', 'accepted', 'in_progress')
              OR COALESCE(r.completed_at, r.declined_at, r.cancelled_at, r.invalidated_at, r.superseded_at, r.updated_at) >= t.created_at
            )
        ) retest_hold ON (t.origin = 'agent' AND t.client_key LIKE 'text-retell:%:deferred')
        LEFT JOIN opening_retest_activities a
          ON a.task_id = t.id
          AND a.workspace_id = t.workspace_id
          AND a.owner_user_id = t.owner_user_id
        LEFT JOIN opening_jobs j
          ON j.id = a.candidate_id
          AND j.workspace_id = t.workspace_id
          AND j.owner_user_id = t.owner_user_id
          AND j.kind = 'retest'
        WHERE t.workspace_id = ${scope.workspaceId} AND t.owner_user_id = ${scope.ownerUserId}
        ORDER BY t.created_at ASC`;
      const tasks: TaskItem[] = [];
      for (const row of rows) {
        const record = row as Record<string, unknown>;
        const window = projectCourseRoutePlanningWindow(record, scope);
        if (listOptions.excludeInactiveRetests && record.status === "pending" && !window.retestActive) {
          continue;
        }
        const task = mapTask(record, scope, window);
        // Card review and completed retest review retain their original execution paths.
        if (task.suggestionKind === "review_cards" || task.status === "done" && task.retest) { tasks.push(task); continue; }
        const ids = (row.teaching_binding_ids ?? []) as string[];
        const onboardingReference = ["manual", "course_seed"].includes(String(row.origin))
          && typeof row.client_key === "string" && row.client_key.startsWith("first-learning-activity:");
        const references = [...new Set([...ids, ...(onboardingReference ? [String(row.client_key).slice("first-learning-activity:".length)] : [])])];
        if (!references.length) { tasks.push(task); continue; } // True absence keeps legacy creation.
        if (!task.courseId || onboardingReference && !row.onboarding_binding_exists) {
          tasks.push({ ...task, teachingTargetUnavailable: "unavailable_binding" }); continue;
        }
        const binding = await readOpeningTaskTeachingBinding(sql, scope, task.courseId, task.id);
        if (binding.kind === "continuation" && !task.retest) {
          tasks.push({ ...task, teachingContinuation: { activityId: binding.activityId, courseId: task.courseId } }); continue;
        }
        if (binding.kind === "unavailable") { tasks.push({ ...task, teachingTargetUnavailable: binding.reason }); continue; }
        const current = binding.kind === "current" ? await readOpeningCurrentLearningActivity(sql, scope, task.courseId, { activityId: binding.activityId }) : null;
        if (!current) {
          tasks.push({ ...task, teachingTargetUnavailable: "unavailable_binding" }); continue;
        }
        const [target] = await sql`SELECT id AS teaching_activity_id,course_id AS teaching_course_id,goal_json AS teaching_goal_json
          FROM opening_teaching_activities WHERE id=${current.activityId} AND workspace_id=${scope.workspaceId}
            AND owner_user_id=${scope.ownerUserId} AND course_id=${task.courseId} AND status IN ('active','paused')`;
        tasks.push(target ? withTaskPlanningFields(task, target) : { ...task, teachingTargetUnavailable: "unavailable_binding" });
      }
      return tasks;
    },

    async createTask(
      scope: OpeningScope,
      input: TaskCreateInput & { dueText?: string | null },
    ): Promise<TaskCreateResult> {
      return insertOpeningTask(sql, scope, input);
    },

    /** Same write as createTask; also reports whether a clientKey replay returned an existing task. */
    async createTaskWithOutcome(
      scope: OpeningScope,
      input: TaskCreateInput & { dueText?: string | null },
    ): Promise<TaskCreateOutcome> {
      return insertOpeningTaskWithOutcome(sql, scope, input);
    },

    async updateTaskStatus(scope: OpeningScope, taskId: string, input: TaskStatusUpdateInput): Promise<TaskItem> {
      return sql.begin(async (tx) => {
        await lockWorkspaceLearningHistory(tx, scope);
        // Lock the linked activity before the task. Observation submission and
        // task completion use the same order, so concurrent decisions cannot
        // deadlock while both try to reconcile the pair.
        const activityRows = await tx`SELECT id, status, candidate_id FROM opening_retest_activities
          WHERE task_id=${taskId} AND workspace_id=${scope.workspaceId} AND owner_user_id=${scope.ownerUserId} FOR UPDATE`;
        const activity = activityRows[0] as Record<string, unknown> | undefined;
        const rows = await tx`SELECT * FROM opening_tasks
          WHERE id=${taskId} AND workspace_id=${scope.workspaceId} AND owner_user_id=${scope.ownerUserId} FOR UPDATE`;
        if (!rows.length) throw new OpeningPlanError("NOT_FOUND", "task not found");
        const current = rows[0] as Record<string, unknown>;
        const currentVersion = Number(current.version);
        if (currentVersion !== input.expectedVersion) throw new OpeningPlanError("CONFLICT", "task version is stale");
        if (current.status === input.status) return mapTask(current);

        if (activity && input.status === "skipped" && String(activity.status) === "completed") {
          throw new OpeningPlanError("CONFLICT", "completed retest activity cannot be skipped");
        }
        if (activity && input.status === "done" && ["cancelled", "declined", "invalidated", "superseded"].includes(String(activity.status))) {
          throw new OpeningPlanError("CONFLICT", "terminal retest activity cannot be completed by its task");
        }
        if (activity && input.status === "done" && ["accepted", "in_progress"].includes(String(activity.status))) {
          const retestIds = [activity.id, activity.candidate_id].filter((value): value is string => typeof value === "string");
          const observations = await tx`SELECT outcome FROM opening_learning_observations
            WHERE workspace_id=${scope.workspaceId} AND owner_user_id=${scope.ownerUserId}
              AND retest_id IN ${tx(retestIds)}
            ORDER BY occurred_at DESC, id DESC LIMIT 1`;
          const outcome = observations[0]?.outcome;
          await transitionRetestActivityForTask(tx, scope, taskId, {
            type: "complete",
            at: input.at,
            result: outcome === "correct" || outcome === "incorrect" || outcome === "unverified" ? outcome : undefined,
            hasObservation: observations.length > 0,
          });
        } else if (activity && input.status === "skipped" && ["accepted", "in_progress"].includes(String(activity.status))) {
          await transitionRetestActivityForTask(tx, scope, taskId, { type: "skip", at: input.at });
        }

        const updated = await tx`UPDATE opening_tasks SET status=${input.status}, close_source='learner', version=version + 1, updated_at=now()
          WHERE id=${taskId} AND workspace_id=${scope.workspaceId} AND owner_user_id=${scope.ownerUserId}
          RETURNING *`;
        await recordOpeningPlanFeedback(tx, scope, updated[0] as Record<string, unknown>, input.status, input.feedback);
        if (activity) await nextWorkspaceLearningHistoryRevision(tx, scope);
        return mapTask(updated[0] as Record<string, unknown>);
      });
    },

    /** Defer (or un-defer) a pending task; planners skip it until notBefore. */
    async deferTask(scope: OpeningScope, taskId: string, input: TaskDeferInput): Promise<TaskItem> {
      return sql.begin(async (tx) => {
        await lockWorkspaceLearningHistory(tx, scope);
        const rows = await tx`SELECT * FROM opening_tasks
          WHERE id=${taskId} AND workspace_id=${scope.workspaceId} AND owner_user_id=${scope.ownerUserId} FOR UPDATE`;
        if (!rows.length) throw new OpeningPlanError("NOT_FOUND", "task not found");
        const current = rows[0] as Record<string, unknown>;
        if (current.status !== "pending") throw new OpeningPlanError("CONFLICT", "only pending tasks can be deferred");
        if (Number(current.version) !== input.expectedVersion) throw new OpeningPlanError("CONFLICT", "task version is stale");
        const readTask = async () => {
          const tasks = await createOpeningPlansRepository(tx as unknown as Sql).listTasks(scope);
          return tasks.find((item) => item.id === String(current.id))!;
        };
        const before = current.not_before ? new Date(current.not_before as string | Date).getTime() : null;
        const after = input.notBefore === null ? null : new Date(input.notBefore).getTime();
        const deferredRetell = current.origin === "agent"
          && typeof current.client_key === "string"
          && current.client_key.startsWith("text-retell:")
          && current.client_key.endsWith(":deferred");
        if (deferredRetell) {
          const courseId = (current.course_id as string | null) ?? null;
          const createdAt = current.created_at instanceof Date || typeof current.created_at === "string"
            ? current.created_at
            : new Date(0);
          const [hold] = await tx<{ blocked: boolean | null }[]>`
            SELECT
              bool_or(r.status IN ('proposed', 'accepted', 'in_progress')
                AND (r.deadline_at IS NULL OR r.deadline_at <= statement_timestamp()))
              OR max(CASE
                WHEN r.status IN ('proposed', 'accepted', 'in_progress') THEN r.deadline_at
                ELSE COALESCE(r.completed_at, r.declined_at, r.cancelled_at, r.invalidated_at, r.superseded_at, r.updated_at)
              END) + interval '1 second' > COALESCE(${input.notBefore}::timestamptz, statement_timestamp()) AS blocked
            FROM (SELECT 1) AS _gate
            JOIN opening_retest_activities r
              ON r.workspace_id = ${scope.workspaceId}
              AND r.owner_user_id = ${scope.ownerUserId}
              AND (${courseId}::uuid IS NULL OR r.course_id = ${courseId})
              AND (
                r.status IN ('proposed', 'accepted', 'in_progress')
                OR COALESCE(r.completed_at, r.declined_at, r.cancelled_at, r.invalidated_at, r.superseded_at, r.updated_at) >= ${createdAt}
              )`;
          if (hold?.blocked) {
            throw new OpeningPlanError("CONFLICT", "retell task remains deferred behind an active retest");
          }
        }
        const clearHold = deferredRetell && input.notBefore === null;
        if (before === after && !clearHold) return readTask();
        if (clearHold) {
          // A manual task saved before the namespace was reserved may own the resume key.
          // Its task remains intact. Only that obsolete quick-add key can be released.
          await tx`UPDATE opening_tasks SET client_key=NULL WHERE workspace_id=${scope.workspaceId}
            AND owner_user_id=${scope.ownerUserId} AND client_key=${String(current.client_key).slice(0, -":deferred".length)}
            AND origin IN ('manual', 'course_seed')`;
        }
        const updated = await tx`UPDATE opening_tasks
          SET not_before=${input.notBefore}, version=version + 1, updated_at=now(),
            client_key=CASE WHEN ${clearHold} THEN left(client_key, -length(':deferred')) ELSE client_key END
          WHERE id=${taskId} AND workspace_id=${scope.workspaceId} AND owner_user_id=${scope.ownerUserId} RETURNING *`;
        await recordOpeningPlanFeedback(tx, scope, updated[0] as Record<string, unknown>,
          input.notBefore === null ? "resumed" : "deferred", input.feedback);
        // Keep the retest projection and read the response under the same transaction.
        return readTask();
      });
    },

    timetableSnapshot(scope: OpeningScope) {
      return readTimetableSnapshot(sql, scope);
    },

    async listTimetable(scope: OpeningScope): Promise<WeekSession[]> {
      const rows = await sql`
        SELECT course_name, course_id, weekday, weeks, start_period, end_period FROM opening_timetable_sessions
        WHERE workspace_id = ${scope.workspaceId} AND owner_user_id = ${scope.ownerUserId}
        ORDER BY weekday, start_period, id`;
      return rows.map(toWeekSession);
    },

    async replaceTimetable(scope: OpeningScope, sessions: WeekSession[], expectedRevision?: string): Promise<WeekSession[]> {
      return sql.begin(async (tx) => {
        const owner = await tx`SELECT id FROM workspaces WHERE id=${scope.workspaceId}
          AND owner_user_id=${scope.ownerUserId} FOR UPDATE`;
        if (!owner.length) throw new OpeningPlanError("NOT_FOUND", "workspace not found");
        if (expectedRevision !== undefined && (await readTimetableSnapshot(tx, scope)).revision !== expectedRevision) {
          throw new OpeningPlanError("CONFLICT", "课表已更新，请核对最新课表后重新导入。");
        }
        await tx`DELETE FROM opening_timetable_sessions
          WHERE workspace_id = ${scope.workspaceId} AND owner_user_id = ${scope.ownerUserId}`;
        for (const s of sessions) {
          await tx`
            INSERT INTO opening_timetable_sessions (
              id, workspace_id, owner_user_id, course_name, course_id, weekday, weeks, start_period, end_period
            ) VALUES (
              ${randomUUID()}, ${scope.workspaceId}, ${scope.ownerUserId}, ${s.courseName},
              ${s.courseId ?? null}, ${s.weekday}, ${s.weeks}, ${s.startPeriod}, ${s.endPeriod}
            )`;
        }
        const revision = TIMETABLE_REVISION_PREFIX + randomUUID();
        const saved = await tx`INSERT INTO opening_plan_state
          (workspace_id, day, accepted_version, accepted_blocks, hard_blocks_fingerprint)
          VALUES (${scope.workspaceId}, ${TIMETABLE_REVISION_DAY}::date, 0, '[]'::jsonb, ${revision})
          ON CONFLICT (workspace_id, day) DO UPDATE
          SET hard_blocks_fingerprint = EXCLUDED.hard_blocks_fingerprint, updated_at = now()
          WHERE starts_with(opening_plan_state.hard_blocks_fingerprint, ${TIMETABLE_REVISION_PREFIX})
          RETURNING day`;
        if (!saved.length) throw new OpeningPlanError("CONFLICT", "课表版本的保留日期已有计划，无法保存课表。");
        return (await readTimetableSnapshot(tx, scope)).sessions;
      });
    },

    async listHardBlocks(scope: OpeningScope, day: string): Promise<TimeBlock[]> {
      const rows = await sql`
        SELECT start_at, end_at, kind FROM opening_hard_blocks
        WHERE workspace_id = ${scope.workspaceId} AND owner_user_id = ${scope.ownerUserId}
          AND day = ${day}::date`;
      return rows.map((row) => {
        const r = row as Record<string, unknown>;
        return {
          start: new Date(r.start_at as string | Date).toISOString(),
          end: new Date(r.end_at as string | Date).toISOString(),
          kind: r.kind as TimeBlock["kind"],
        };
      });
    },

    async upsertHardBlocks(scope: OpeningScope, day: string, blocks: TimeBlock[]): Promise<void> {
      assertPlanningDay(day);
      await sql.begin(async (tx) => {
        const owners = await tx`SELECT id FROM workspaces WHERE id=${scope.workspaceId} AND owner_user_id=${scope.ownerUserId} FOR UPDATE`;
        if (!owners.length) throw new OpeningPlanError("NOT_FOUND", "workspace not found");
        await tx`DELETE FROM opening_hard_blocks
          WHERE workspace_id = ${scope.workspaceId} AND owner_user_id = ${scope.ownerUserId}
            AND day = ${day}::date`;
        for (const b of blocks.filter((x) => x.kind !== "free")) {
          await tx`
            INSERT INTO opening_hard_blocks (
              id, workspace_id, owner_user_id, day, start_at, end_at, kind
            ) VALUES (
              ${randomUUID()}, ${scope.workspaceId}, ${scope.ownerUserId}, ${day}::date,
              ${b.start}, ${b.end}, ${b.kind}
            )`;
        }
        const fp = fingerprintHardBlocks(blocks);
        await tx`
          INSERT INTO opening_plan_state (workspace_id, day, hard_blocks_fingerprint)
          VALUES (${scope.workspaceId}, ${day}::date, ${fp})
          ON CONFLICT (workspace_id, day) DO UPDATE
            SET hard_blocks_fingerprint = EXCLUDED.hard_blocks_fingerprint, updated_at = now()`;
      });
    },

    async getToday(scope: OpeningScope, day: string): Promise<{
      acceptedVersion: number;
      blocks: PlannedBlock[];
      hardBlocksFingerprint: string;
    } | null> {
      const rows = await sql`
        SELECT accepted_version, accepted_blocks, hard_blocks_fingerprint FROM opening_plan_state
        WHERE workspace_id = ${scope.workspaceId} AND day = ${day}::date
          AND NOT (day = ${TIMETABLE_REVISION_DAY}::date AND starts_with(hard_blocks_fingerprint, ${TIMETABLE_REVISION_PREFIX}))`;
      if (!rows.length) return null;
      const r = rows[0] as Record<string, unknown>;
      return {
        acceptedVersion: Number(r.accepted_version),
        blocks: (r.accepted_blocks as PlannedBlock[]) ?? [],
        hardBlocksFingerprint: String(r.hard_blocks_fingerprint ?? ""),
      };
    },

    async proposePlan(scope: OpeningScope, input: ProposePlanInput): Promise<PlanDraft> {
      assertPlanningDay(input.date);
      if (input.clientKey && isReservedDayAdjustmentProposePrefix(input.clientKey)) {
        throw new OpeningPlanError("VALIDATION", "clientKey cannot start with reserved day-exception: or day-adjustment: prefix");
      }
      const state = await this.getToday(scope, input.date);
      const baseVersion = state?.acceptedVersion ?? 0;
      const fp = fingerprintHardBlocks(input.free);
      const id = randomUUID();
      const snapshot = {
        tasks: input.tasks,
        free: input.free,
        proposedAt: new Date().toISOString(),
        unscheduledReasons: input.unscheduledReasons ?? [],
      };
      return sql.begin(async tx => {
        const rows = await tx`
          INSERT INTO opening_plan_drafts (
            id, workspace_id, owner_user_id, day, version, base_version, status,
            blocks, unscheduled_task_ids, input_snapshot, hard_blocks_fingerprint, propose_client_key
          ) VALUES (
            ${id}, ${scope.workspaceId}, ${scope.ownerUserId}, ${input.date}::date, ${0}, ${baseVersion},
            ${"draft"}, ${tx.json(input.blocks as never)}, ${tx.json(input.unscheduledTaskIds as never)},
            ${tx.json(snapshot as never)}, ${fp}, ${input.clientKey ?? null}
          ) RETURNING *`;
        const draft = mapOpeningPlanDraft(rows[0] as Record<string, unknown>);
        await recordOpeningPlanDraftDecision(tx, scope, draft, input.unscheduledReasons);
        return draft;
      }) as Promise<PlanDraft>;
    },

    async rejectPlan(scope: OpeningScope, draftId: string): Promise<PlanDraft> {
      const rows = await sql`
        UPDATE opening_plan_drafts SET status = 'rejected', updated_at = now()
        WHERE id = ${draftId} AND workspace_id = ${scope.workspaceId}
          AND owner_user_id = ${scope.ownerUserId} AND status = 'draft'
        RETURNING *`;
      if (!rows.length) throw new OpeningPlanError("NOT_FOUND", "draft not found");
      return mapOpeningPlanDraft(rows[0] as Record<string, unknown>);
    },

    async acceptPlan(scope: OpeningScope, input: AcceptPlanInput): Promise<PlanDraft> {
      return mapOpeningPlanDraft(await acceptOpeningPlan(sql, scope, input, options.now?.() ?? new Date()));
    },

    async findDraftByProposeClientKey(
      scope: OpeningScope,
      day: string,
      clientKey: string,
    ): Promise<PlanDraft | null> {
      const rows = await sql`
        SELECT * FROM opening_plan_drafts
        WHERE workspace_id = ${scope.workspaceId}
          AND owner_user_id = ${scope.ownerUserId}
          AND day = ${day}::date
          AND propose_client_key = ${clientKey}
        ORDER BY created_at DESC, id DESC
        LIMIT 1`;
      if (!rows.length) return null;
      return mapOpeningPlanDraft(rows[0] as Record<string, unknown>);
    },

    /**
     * Idempotent daily auto-draft: advisory xact lock → skip if accepted/rejected →
     * return existing draft or insert one from `build`.
     */
    async ensureAutoDraft(
      scope: OpeningScope,
      day: string,
      clientKey: string,
      build: () => Promise<AutoDraftBuild>,
      countUnplannedPending: () => Promise<number>,
      options: EnsureAutoDraftOptions = {},
    ): Promise<{
      draft: PlanDraft | null;
      skippedBecauseAccepted: boolean;
      dailyDraftSkippedReason: "accepted" | "rejected" | "no_settings" | null;
      unplannedPendingCount?: number;
      /** The open draft is still executable but newer suggestions exist. */
      hasNewerSuggestion?: boolean;
    }> {
      assertPlanningDay(day);
      const [lockA, lockB] = dailyDraftAdvisoryLockKeys(scope.workspaceId, day);
      return sql.begin(async (tx) => {
        await tx`SELECT pg_advisory_xact_lock(${lockA}, ${lockB})`;

        const stateRows = await tx`
          SELECT accepted_version, accepted_blocks FROM opening_plan_state
          WHERE workspace_id = ${scope.workspaceId} AND day = ${day}::date`;
        const acceptedVersion = stateRows.length
          ? Number((stateRows[0] as Record<string, unknown>).accepted_version)
          : 0;
        if (acceptedVersion > 0) {
          const unplannedPendingCount = await countUnplannedPending();
          return {
            draft: null,
            skippedBecauseAccepted: true,
            dailyDraftSkippedReason: "accepted" as const,
            unplannedPendingCount,
          };
        }

        const existingRows = await tx`
          SELECT * FROM opening_plan_drafts
          WHERE workspace_id = ${scope.workspaceId}
            AND owner_user_id = ${scope.ownerUserId}
            AND day = ${day}::date
            AND propose_client_key = ${clientKey}
          ORDER BY created_at DESC, id DESC
          LIMIT 1`;
        let supersede: string | null = null;
        let prebuilt: AutoDraftBuild | null = null;
        if (existingRows.length) {
          const existing = mapOpeningPlanDraft(existingRows[0] as Record<string, unknown>);
          if (existing.status === "rejected") {
            return {
              draft: null,
              skippedBecauseAccepted: false,
              dailyDraftSkippedReason: "rejected" as const,
            };
          }
          if (existing.status === "accepted") {
            const unplannedPendingCount = await countUnplannedPending();
            return {
              draft: null,
              skippedBecauseAccepted: true,
              dailyDraftSkippedReason: "accepted" as const,
              unplannedPendingCount,
            };
          }
          // PR-B: an unconfirmed auto draft is recomputed when its inputs changed or it
          // predates the local-day fix (no algo marker). Unchanged -> keep it (stable id); else the old row
          // is superseded (status 'rejected' + input_snapshot.supersededBy, no schema
          // change) and a fresh draft is inserted. The advisory lock above serializes
          // concurrent callers, so at most one 'draft' row exists per day/clientKey.
          // Accepted plans never reach here (acceptedVersion / status checks above).
          const rebuilt = await build();
          if (rebuilt.kind === "skip") {
            return { draft: null, skippedBecauseAccepted: false, dailyDraftSkippedReason: rebuilt.reason };
          }
          const stored = (existingRows[0] as Record<string, unknown>).input_snapshot;
          const expired = existing.strategyVersion && existing.blocks.some(block =>
            Date.parse(block.start) < (options.now ?? new Date()).getTime());
          const unavailableCourse = rebuilt.adaptive?.availableCourseIds !== undefined
            && existing.suggestedTasks?.some(task => task.courseId !== null
              && !rebuilt.adaptive!.availableCourseIds!.includes(task.courseId));
          const savedMaterials = (stored as { courseMaterialRevisions?: Record<string, string> } | null)?.courseMaterialRevisions;
          const materialsChanged = existing.suggestedTasks?.some(task => task.courseId !== null
            && (!savedMaterials?.[task.courseId]
              || savedMaterials[task.courseId] !== rebuilt.adaptive?.courseMaterialRevisions?.[task.courseId]));
          if (!expired && !unavailableCourse && !materialsChanged && autoDraftInputsUnchanged(stored, rebuilt)) {
            // Learning moved but the draft is still executable: offer, never swap it under the learner.
            const newer = rebuilt.adaptive !== undefined && adaptiveSuggestionsChanged(stored, rebuilt.adaptive);
            if (!newer || !options.refreshSuggestions) {
              return {
                draft: existing, skippedBecauseAccepted: false, dailyDraftSkippedReason: null,
                ...(newer ? { hasNewerSuggestion: true } : {}),
              };
            }
          }
          supersede = existing.id;
          prebuilt = rebuilt;
        }

        const built = prebuilt ?? await build();
        if (built.kind === "skip") {
          return {
            draft: null,
            skippedBecauseAccepted: false,
            dailyDraftSkippedReason: built.reason,
          };
        }

        const { input, adaptive } = built;
        // Persist hard blocks (non-free) for the day inside this transaction.
        await tx`DELETE FROM opening_hard_blocks
          WHERE workspace_id = ${scope.workspaceId} AND owner_user_id = ${scope.ownerUserId}
            AND day = ${day}::date`;
        for (const b of input.free.filter((x) => x.kind !== "free")) {
          await tx`
            INSERT INTO opening_hard_blocks (
              id, workspace_id, owner_user_id, day, start_at, end_at, kind
            ) VALUES (
              ${randomUUID()}, ${scope.workspaceId}, ${scope.ownerUserId}, ${day}::date,
              ${b.start}, ${b.end}, ${b.kind}
            )`;
        }
        const fp = fingerprintHardBlocks(input.free);
        await tx`
          INSERT INTO opening_plan_state (workspace_id, day, hard_blocks_fingerprint)
          VALUES (${scope.workspaceId}, ${day}::date, ${fp})
          ON CONFLICT (workspace_id, day) DO UPDATE
            SET hard_blocks_fingerprint = EXCLUDED.hard_blocks_fingerprint, updated_at = now()`;

        const baseVersion = 0;
        const id = randomUUID();
        const snapshot = {
          tasks: input.tasks,
          free: input.free,
          proposedAt: new Date().toISOString(),
          autoDraft: true,
          unscheduledReasons: input.unscheduledReasons ?? [],
          algo: autoDraftAlgo(built),
          ...(adaptive ? {
            plannerInputRevision: adaptive.plannerInputRevision,
            suggestionKeys: adaptive.suggestedTasks.map((task) => task.key),
            ...(adaptive.courseMaterialRevisions ? { courseMaterialRevisions: adaptive.courseMaterialRevisions } : {}),
          } : {}),
          ...(built.fallbackReason ? { adaptiveFallback: built.fallbackReason } : {}),
        };
        if (supersede) {
          await tx`
            UPDATE opening_plan_drafts
            SET status = 'rejected',
                input_snapshot = input_snapshot || ${tx.json({ supersededBy: id, supersededReason: "auto_recompute" } as never)},
                updated_at = now()
            WHERE id = ${supersede} AND workspace_id = ${scope.workspaceId}
              AND owner_user_id = ${scope.ownerUserId} AND status = 'draft'`;
        }
        const rows = await tx`
          INSERT INTO opening_plan_drafts (
            id, workspace_id, owner_user_id, day, version, base_version, status,
            blocks, unscheduled_task_ids, input_snapshot, hard_blocks_fingerprint, propose_client_key,
            origin, suggested_tasks, reasons, strategy_version
          ) VALUES (
            ${id}, ${scope.workspaceId}, ${scope.ownerUserId}, ${day}::date, ${0}, ${baseVersion},
            ${"draft"}, ${tx.json(input.blocks as never)}, ${tx.json(input.unscheduledTaskIds as never)},
            ${tx.json(snapshot as never)}, ${fp}, ${clientKey},
            ${adaptive ? "auto_draft" : "user"}, ${tx.json((adaptive?.suggestedTasks ?? []) as never)},
            ${tx.json((adaptive?.reasons ?? {}) as never)}, ${adaptive?.strategyVersion ?? null}
          ) RETURNING *`;
        const draft = mapOpeningPlanDraft(rows[0] as Record<string, unknown>);
        await recordOpeningPlanDraftDecision(tx, scope, draft, input.unscheduledReasons);
        return {
          draft,
          skippedBecauseAccepted: false,
          dailyDraftSkippedReason: null,
        };
      });
    },
  };
}

/** Marker stored in auto-draft input_snapshot; drafts without it predate the PR-B local-day fix. */
const AUTO_DRAFT_ALGO = "local-day-v1";

/**
 * True when the stored unconfirmed auto draft was built by the current algorithm from
 * the same inputs (tasks + free/hard blocks). Time passing alone never triggers a
 * recompute, so a draft the user is looking at is not superseded under them.
 */
/** Key-order-insensitive JSON (jsonb does not preserve object key order). */
function canonicalJson(value: unknown): string {
  return JSON.stringify(value, (_key, v: unknown) => {
    if (v && typeof v === "object" && !Array.isArray(v)) {
      return Object.fromEntries(Object.entries(v as Record<string, unknown>).sort(([x], [y]) => (x < y ? -1 : x > y ? 1 : 0)));
    }
    return v;
  });
}

/** Adaptive drafts carry their strategy so turning the switch on or off rebuilds the open draft. */
function autoDraftAlgo(built: Extract<AutoDraftBuild, { kind: "propose" }>): string {
  return built.adaptive ? `${AUTO_DRAFT_ALGO}+${built.adaptive.strategyVersion}` : AUTO_DRAFT_ALGO;
}

function autoDraftInputsUnchanged(existingSnapshot: unknown, built: Extract<AutoDraftBuild, { kind: "propose" }>): boolean {
  if (!existingSnapshot || typeof existingSnapshot !== "object") return false;
  const snap = existingSnapshot as Record<string, unknown>;
  return snap.algo === autoDraftAlgo(built)
    && canonicalJson(snap.tasks) === canonicalJson(JSON.parse(JSON.stringify(built.input.tasks)))
    && canonicalJson(snap.free) === canonicalJson(JSON.parse(JSON.stringify(built.input.free)));
}

/** The learner's evidence or the suggestion set moved since the open draft was built. */
function adaptiveSuggestionsChanged(existingSnapshot: unknown, adaptive: AdaptiveDraftInput): boolean {
  const snap = existingSnapshot as Record<string, unknown>;
  return snap.plannerInputRevision !== adaptive.plannerInputRevision
    || canonicalJson(snap.suggestionKeys) !== canonicalJson(adaptive.suggestedTasks.map((task) => task.key));
}

export type OpeningPlansRepository = ReturnType<typeof createOpeningPlansRepository>;
