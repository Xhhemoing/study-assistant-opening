import { isDeepStrictEqual } from "node:util";
import { readOpeningLearningAgenda } from "./opening-learning-agenda";
import { readOpeningCurrentLearningRecovery } from "./opening-current-learning-activity";
import {
  learningGoalUpdateSchema,
  learningLifecycleCommandSchema,
  learningLifecycleCommitmentsResultSchema,
  learningLifecycleResultSchema,
  learningManagementCommandSchema,
  learningManagementOverviewSchema,
  learningManagementSettingsSchema,
  learningRecoveryCommandSchema,
  openingPlanningSettingsSchema,
  type DebtWriteDownSummary,
  type GoalHibernationState,
  type LearningGoal,
  type LearningLifecycleCommitmentsResult,
  type LearningLifecycleQuery,
  type LearningLifecycleResult,
  type LearningLifecycleWriteCommand,
  type Scope,
  type SynthesisArtifactCycle,
  type TaskItem,
  type WoopPlan,
} from "@aistudy/contracts";
import {
  addLocalDays,
  allocateLearningCapacity,
  deriveDayBlocks,
  deriveGoalHibernationTransition,
  learningRecoveryChoice,
  localDateKeyInZone,
  planHonestDebtWriteDown,
  resolveLocalDayBounds,
  resolveWorkspaceTimeZone,
  REVIEW_STAGING_TAG,
  SYNTHESIS_ARTIFACT_KIND_LABELS,
} from "@aistudy/domain";
import type { Sql, TransactionSql } from "postgres";
import { cardReadable } from "./card-sources";
import { mapCard, mapState, type Row } from "./cards-types";
import { readLearningGoal, readLearningGoals, updateLearningGoalInTx } from "./opening-learning-goals";
import { createOpeningPlansRepository, dailyDraftAdvisoryLockKeys, mapOpeningPlanDraft } from "./opening-plans";
import { proposeOpeningLocalPlan } from "./opening-local-replan";
import { calculateSpanTutorBudgetUsage, evaluateDayPlanCapacity } from "./opening-learning-capacity-usage";
import { readOpeningLearningCapacity, reserveOpeningLearningActivityBudget } from "./opening-learning-capacity";
import { learningError, lockWorkspaceLearningHistory } from "./opening-learning-facts";
import { readLearningCardSessions } from "./opening-long-term-card-session";
import { createOpeningSpanSessionRepository } from "./opening-span-session";
import { readOpeningSpanTutorOriginChange } from "./opening-span-tutor-origin";
import {
  buildLongTermSuggestions,
  isGoalActiveForPlanning,
  parseStoredGoalLongTermMeta,
  readGoalLongTermCommitments,
} from "./opening-long-term-maintenance";
import { assertOpeningCourseRouteCurrent } from "./opening-course-route-origin";
import { createOpeningTeachingActivityInTransaction } from "./opening-teaching-activities";

export function learningTransactionClient(tx: TransactionSql): Sql {
  return new Proxy(tx, { get(target, key, receiver) {
    if (key === "begin") return (...args: unknown[]) => target.savepoint(nested => (args.at(-1) as (value: TransactionSql) => Promise<unknown>)(nested));
    return Reflect.get(target, key, receiver);
  } }) as unknown as Sql;
}
const object = (value: unknown): Record<string, unknown> => value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
export function selectLearningRecoveryTask(tasks: readonly TaskItem[], activity?: Record<string, unknown>): TaskItem | undefined {
  if (!activity) return tasks.find(task => task.status === "pending");
  const intent = object(activity.create_intent), checkpoint = object(object(activity.checkpoint_json).spanLesson), recovery = object(object(activity.goal_json).recovery);
  const taskId = intent.taskId ?? recovery.taskId;
  return tasks.find(task => task.status === "pending" && (!activity.course_id || (task.courseId ?? task.retest?.courseId) === activity.course_id)
    && (task.id === taskId || task.teachingTarget?.activityId === activity.id || Boolean(checkpoint.retestId && [task.retest?.activityId, task.retest?.candidateId].includes(String(checkpoint.retestId)))));
}
async function lockOwner(tx: TransactionSql, scope: Scope) {
  await lockWorkspaceLearningHistory(tx, scope);
  const [owner] = await tx`SELECT id FROM workspaces WHERE id=${scope.workspaceId} AND owner_user_id=${scope.ownerUserId} FOR UPDATE`;
  if (!owner) throw learningError("NOT_FOUND", "工作区不存在。");
}
function targetDate(date: string | undefined, timeZone: string, now: Date) {
  return date ? resolveLocalDayBounds(date, timeZone).dayStart : now;
}
function activityHref(row: Record<string, unknown>) {
  if (!row.course_id) return `/opening/today`;
  const base = `/opening/courses/${row.course_id}/study`;
  return object(row.create_intent).protocol === "span-lesson-v1" ? `${base}/span?lesson=${row.id}${object(object(row.checkpoint_json).spanLesson).retestId ? `&retest=${object(object(row.checkpoint_json).spanLesson).retestId}` : ""}` : `${base}?activity=${row.id}`;
}

async function resolveGoalWorkspaceLocalDay(
  tx: TransactionSql,
  workspaceId: string,
  now: Date,
): Promise<{ localDate: string; timeZone: string }> {
  const rows = await tx`SELECT planning_settings FROM workspace_preferences WHERE workspace_id = ${workspaceId} LIMIT 1`;
  const parsed = openingPlanningSettingsSchema.safeParse(rows[0]?.planning_settings);
  const timeZone = resolveWorkspaceTimeZone(parsed.success ? parsed.data.timeZone : undefined);
  return { localDate: localDateKeyInZone(now, timeZone), timeZone };
}

/**
 * Executes honest debt write-down strictly on `card_review_states.due_at` for overdue,
 * readable, non-staging cards linked to `goal.courseIds` inside the caller's `(workspace_id, owner_user_id)` lock.
 * Never touches `fsrs_state` (`stability`, `difficulty`, `reps`, `lapses`, `lastReview`), `reps`, `lapses`, or `learning_events`.
 */
async function executeHonestDebtWriteDownInTx(
  tx: TransactionSql,
  scope: Scope,
  goal: LearningGoal,
  options: { spreadDays?: number; dailyCapCards?: number },
  now: Date,
): Promise<DebtWriteDownSummary> {
  const { localDate, timeZone } = await resolveGoalWorkspaceLocalDay(tx, scope.workspaceId, now);
  if (!goal.courseIds.length) {
    return planHonestDebtWriteDown({
      candidates: [],
      now,
      localDate,
      timeZone,
      spreadDays: options.spreadDays,
      dailyCapCards: options.dailyCapCards,
    }).summary;
  }

  const lockedCardRows = await tx`
    SELECT
      c.*,
      s.srs_version,
      s.fsrs_state,
      s.ease,
      s.interval_days,
      s.due_at,
      s.reps,
      s.lapses,
      s.last_grade,
      s.updated_at AS state_updated_at,
      s.owner_user_id AS state_owner_user_id
    FROM cards c
    INNER JOIN card_review_states s
      ON s.card_id = c.id
     AND s.workspace_id = c.workspace_id
     AND s.owner_user_id = ${scope.ownerUserId}
    WHERE c.workspace_id = ${scope.workspaceId}
      AND c.owner_user_id = ${scope.ownerUserId}
      AND c.archived = false
      AND c.auto_paused = false
      AND NOT (${REVIEW_STAGING_TAG} = ANY(c.tags))
      AND (c.paused_until IS NULL OR c.paused_until <= ${now})
      AND (c.maintain_until IS NULL OR c.maintain_until >= ${localDate}::date)
      AND s.due_at <= ${now}
      AND ${cardReadable(tx, scope.workspaceId)}
      AND (
        (
          c.course_id = ANY(${goal.courseIds}::uuid[])
          AND EXISTS (
            SELECT 1 FROM courses co
            WHERE co.id = c.course_id
              AND co.workspace_id = c.workspace_id
              AND co.archived_at IS NULL
          )
        )
        OR EXISTS (
          SELECT 1
          FROM course_asset_memberships m
          INNER JOIN courses co
            ON co.id = m.course_id
           AND co.workspace_id = m.workspace_id
           AND co.archived_at IS NULL
          WHERE m.workspace_id = c.workspace_id
            AND m.asset_type = 'card'
            AND m.asset_id = c.id
            AND m.course_id = ANY(${goal.courseIds}::uuid[])
        )
      )
    ORDER BY c.id ASC
    FOR UPDATE OF c, s`;

  if (!lockedCardRows.length) {
    return planHonestDebtWriteDown({
      candidates: [],
      now,
      localDate,
      timeZone,
      spreadDays: options.spreadDays,
      dailyCapCards: options.dailyCapCards,
    }).summary;
  }

  const cardIds = lockedCardRows.map((row) => String(row.id));
  const priorityRows = await tx`
    SELECT
      c.id AS card_id,
      COALESCE(MAX(g.priority), ${goal.priority})::int AS max_priority
    FROM cards c
    LEFT JOIN course_asset_memberships m
      ON m.workspace_id = c.workspace_id
     AND m.asset_type = 'card'
     AND m.asset_id = c.id
    LEFT JOIN course_goals g
      ON g.workspace_id = c.workspace_id
     AND g.archived_at IS NULL
     AND (g.active = true OR g.id = ${goal.id})
     AND (
       g.course_id IN (c.course_id, m.course_id)
       OR EXISTS (
         SELECT 1 FROM course_goal_links gl
         WHERE gl.workspace_id = g.workspace_id
           AND gl.goal_id = g.id
           AND gl.course_id IN (c.course_id, m.course_id)
       )
     )
    WHERE c.workspace_id = ${scope.workspaceId}
      AND c.owner_user_id = ${scope.ownerUserId}
      AND c.id = ANY(${cardIds}::uuid[])
    GROUP BY c.id`;
  const priorityByCardId = new Map<string, number>(
    priorityRows.map((row) => [String(row.card_id), Math.max(goal.priority, Number(row.max_priority ?? goal.priority))]),
  );

  const candidates = lockedCardRows.map((entry) => {
    const raw = entry as Row;
    const card = mapCard(raw);
    const state = mapState({
      ...raw,
      card_id: card.id,
      owner_user_id: raw.state_owner_user_id,
      workspace_id: scope.workspaceId,
      updated_at: raw.state_updated_at,
    });
    return {
      cardId: card.id,
      card,
      state,
      goalPriority: priorityByCardId.get(card.id) ?? goal.priority,
    };
  });

  const plan = planHonestDebtWriteDown({
    candidates,
    now,
    localDate,
    timeZone,
    spreadDays: options.spreadDays,
    dailyCapCards: options.dailyCapCards,
  });

  for (const assignment of plan.assignments) {
    if (!assignment.rescheduled) continue;
    await tx`
      UPDATE card_review_states
      SET due_at = ${assignment.newDueAt}::timestamptz
      WHERE workspace_id = ${scope.workspaceId}
        AND owner_user_id = ${scope.ownerUserId}
        AND card_id = ${assignment.cardId}`;
  }

  return plan.summary;
}

function buildLifecycleMessage(input: {
  hibernating: boolean;
  debtWriteDown: DebtWriteDownSummary | null;
  hasWoop: boolean;
  artifactTitle: string | null;
}): string {
  const parts = ["目标状态已保存，已接受任务和历史活动保留"];
  if (input.hibernating) {
    parts.push("课程目标已进入休眠维护，暂停新建议派发");
  }
  if (input.debtWriteDown) {
    parts.push(
      `已按遗忘风险与目标优先级诚实分摊 ${input.debtWriteDown.rescheduledCards}/${input.debtWriteDown.evaluatedOverdueCards} 张逾期卡片至未来 ${input.debtWriteDown.spreadDays} 天（底层稳定性与复习事实保持不变）`,
    );
  } else if (!input.hibernating) {
    parts.push("恢复后请先核对旧位置或选择适量抽查");
  }
  if (input.hasWoop) parts.push("WOOP 执行意图已更新");
  if (input.artifactTitle) parts.push(`14 天综合作品「${input.artifactTitle}」已同步`);
  return `${parts.join("；")}。`;
}

function formatLifecycleResponse(
  full: {
    goal: LearningGoal;
    acceptedPolicy: "keep";
    message: string;
    hibernation?: GoalHibernationState;
    woop?: WoopPlan | null;
    artifactCycle?: SynthesisArtifactCycle | null;
    debtWriteDown?: DebtWriteDownSummary | null;
  },
  wantsExtendedResult: boolean,
): LearningLifecycleResult {
  if (!wantsExtendedResult) {
    return learningLifecycleResultSchema.parse({
      goal: full.goal,
      acceptedPolicy: full.acceptedPolicy,
      message: full.message,
    });
  }
  return learningLifecycleResultSchema.parse({
    goal: full.goal,
    acceptedPolicy: full.acceptedPolicy,
    message: full.message,
    ...(full.hibernation !== undefined ? { hibernation: full.hibernation } : {}),
    woop: full.woop ?? null,
    artifactCycle: full.artifactCycle ?? null,
    debtWriteDown: full.debtWriteDown ?? null,
  });
}

async function overview(db: Sql, scope: Scope, date: string | undefined, now: Date) {
  const current = await readOpeningLearningCapacity(db, scope, now);
  const state = date && date !== current.localDate ? await readOpeningLearningCapacity(db, scope, targetDate(date, current.timeZone, now)) : current;
  const plans = createOpeningPlansRepository(db), accepted = await plans.getToday(scope, state.localDate);
  const [tasks, sessions, active, goals, maintenance] = await Promise.all([
    plans.listTasks(scope), readLearningCardSessions(db, scope),
    readOpeningCurrentLearningRecovery(db, scope), readLearningGoals(db, scope),
    db`SELECT id,version,client_key FROM opening_tasks WHERE workspace_id=${scope.workspaceId} AND owner_user_id=${scope.ownerUserId} AND status='pending' AND client_key LIKE 'planner:%:maintenance:%'`,
  ]);
  const goalCommitments = await readGoalLongTermCommitments(db, scope, goals);
  const [activity] = active ? await db`SELECT * FROM opening_teaching_activities WHERE id=${active.activityId}
    AND workspace_id=${scope.workspaceId} AND owner_user_id=${scope.ownerUserId} AND course_id=${active.courseId}` : [];
  const task = selectLearningRecoveryTask(tasks, activity);
  const agenda = activity ? await readOpeningLearningAgenda(db as unknown as TransactionSql, scope, String(activity.course_id), String(activity.id), { now }) : null;
  const recovery = learningRecoveryChoice({ activityId: activity ? String(activity.id) : null, taskId: task?.id ?? null, pending: Boolean(task) });
  const warnings = ["共同预算包含已接受任务、复测与本次活动。缺席不代表能力下降；已接受安排保持原样。"];
  if (!state.budget) warnings.push("请明确设置工作区每日共同预算后生成计划；课程周预算不会自动相加成可用时间。");
  if (state.budget && state.usedMinutes > state.budget.dailyMinutes - state.budget.bufferMinutes) warnings.push("已承诺事项超过当前预算；保留原记录，请明确选择调整，当前不再追加安排。");
  if (state.dayException) warnings.push(`今日临时可用时长为 ${state.dayException.remainingMinutes} 分钟；超出部分需明确改期或调整，已有安排不会自动改动。`);
  if (goals.some(goal => ["paused", "archived", "stopped"].includes(goal.lifecycle)) || goalCommitments.some(item => item.hibernation.hibernating)) {
    warnings.push("暂停、归档和停止目标不生成新建议；已接受事项保留，取消请使用原任务操作。");
  }
  for (const item of goalCommitments) {
    if (item.artifactCycle && item.artifactCycle.status !== "completed" && item.artifactCycle.dueDate <= addLocalDays(state.localDate, 3)) {
      warnings.push(`14 天综合作品「${item.artifactCycle.title}」（${SYNTHESIS_ARTIFACT_KIND_LABELS[item.artifactCycle.artifactKind]}）将于 ${item.artifactCycle.dueDate} 到期。`);
    }
  }
  const baseRemaining = state.budget ? Math.max(0, state.budget.dailyMinutes - state.budget.bufferMinutes - state.usedMinutes) : 0;
  const exceptionRemaining = state.dayException
    ? (() => {
      const evaluated = evaluateDayPlanCapacity({
        day: { localDate: state.localDate, timeZone: state.timeZone },
        budget: state.budget,
        dayException: state.dayException,
        activities: state.activities,
        tasks: state.tasks,
        afterBlocks: state.blocks,
      });
      return evaluated.usageUncertain ? 0 : Math.floor(Math.max(0, evaluated.availableLowerMinutes - evaluated.requiredMinutes));
    })()
    : baseRemaining;
  return learningManagementOverviewSchema.parse({ date: state.localDate, timeZone: state.timeZone, budget: state.budget, acceptedVersion: accepted?.acceptedVersion ?? 0,
    acceptedBlocks: accepted?.blocks ?? [], committedMinutes: state.usedMinutes,
    remainingMinutes: state.dayException ? Math.min(baseRemaining, exceptionRemaining) : baseRemaining,
    overcommittedMinutes: state.budget ? Math.max(0, state.usedMinutes + state.budget.bufferMinutes - state.budget.dailyMinutes) : 0,
    tasks, recovery: { ...recovery, agenda, href: activity ? (!agenda || agenda.resumable ? activityHref(activity) : null) : task ? `/opening/today?task=${task.id}` : null }, warnings, cardSessions: sessions,
    maintenanceTasks: maintenance.flatMap(row => { const match = /^planner:\d{4}-\d{2}-\d{2}:maintenance:([a-f0-9-]{36}):([a-f0-9-]{36})$/.exec(String(row.client_key));
      return match ? [{ taskId: row.id, version: Number(row.version), goalId: match[1], requirementId: match[2] }] : []; }),
  });
}
export function createOpeningLongTermPlanningRepository(sql: Sql, clock = () => new Date(), options: { compilerEnabled?: boolean; exactVerificationEnabled?: boolean } = {}) {
  const readCommitments = (scope: Scope, courseId?: string, goalId?: string) =>
    sql.begin("isolation level repeatable read read only", async tx => {
      const db = learningTransactionClient(tx);
      const [owner] = await db`SELECT id FROM workspaces WHERE id=${scope.workspaceId} AND owner_user_id=${scope.ownerUserId}`;
      if (!owner) throw learningError("NOT_FOUND", "工作区不存在。");
      const goals = await readLearningGoals(db, scope, courseId);
      const filtered = goalId ? goals.filter(goal => goal.id === goalId) : goals;
      return readGoalLongTermCommitments(db, scope, filtered);
    });

  function lifecycle(scope: Scope, raw: LearningLifecycleQuery): Promise<LearningLifecycleCommitmentsResult>;
  function lifecycle(scope: Scope, raw: LearningLifecycleWriteCommand): Promise<LearningLifecycleResult>;
  function lifecycle(scope: Scope, raw: unknown): Promise<LearningLifecycleResult | LearningLifecycleCommitmentsResult>;
  async function lifecycle(
    scope: Scope,
    raw: unknown,
  ): Promise<LearningLifecycleResult | LearningLifecycleCommitmentsResult> {
    const parsed = learningLifecycleCommandSchema.parse(raw);
    if ("action" in parsed) {
      const commitments = await readCommitments(scope, parsed.courseId, parsed.goalId);
      return learningLifecycleCommitmentsResultSchema.parse({ commitments });
    }
    const input: LearningLifecycleWriteCommand = parsed;
    const now = clock();
    return sql.begin(async tx => {
      await lockOwner(tx, scope);
      const [lockedRow] = await tx`
        SELECT id, revision, lifecycle, user_override
        FROM course_goals
        WHERE id = ${input.goalId} AND workspace_id = ${scope.workspaceId}
        FOR UPDATE`;
      if (!lockedRow) throw learningError("NOT_FOUND", "目标不存在。");

      const currentRevision = Number(lockedRow.revision);
      const currentLifecycle = String(lockedRow.lifecycle) as LearningGoal["lifecycle"];
      const existingMeta = parseStoredGoalLongTermMeta(lockedRow.user_override, currentLifecycle);
      const hasExtendedMutation =
        input.hibernation !== undefined
        || input.debtWriteDown !== undefined
        || input.woop !== undefined
        || input.artifactCycle !== undefined;
      const wantsExtendedResult = hasExtendedMutation || input.includeCommitment === true;

      if (input.expectedRevision !== currentRevision) {
        const receipt = existingMeta.lastLifecycleReceipt;
        if (
          receipt
          && currentRevision === input.expectedRevision + 1
          && receipt.expectedRevision === input.expectedRevision
          && isDeepStrictEqual(receipt.command, input)
          && (input.clientKey !== undefined || !hasExtendedMutation)
        ) {
          return formatLifecycleResponse(receipt.result, wantsExtendedResult);
        }
        if (
          (!receipt || receipt.resultingRevision !== currentRevision)
          && !hasExtendedMutation
          && input.clientKey === undefined
          && input.expectedRevision > 0
          && currentRevision === input.expectedRevision + 1
        ) {
          const legacyPatch = learningGoalUpdateSchema.parse({
            expectedRevision: input.expectedRevision,
            lifecycle: input.lifecycle,
            ...(input.maintenanceIntervalDays === undefined
              ? {}
              : { maintenanceIntervalDays: input.maintenanceIntervalDays }),
          });
          const [historyRow] = await tx`
            SELECT definition_history->-1 AS previous
            FROM course_goals
            WHERE id = ${input.goalId} AND workspace_id = ${scope.workspaceId}`;
          if (isDeepStrictEqual(object(historyRow?.previous).appliedUpdate, legacyPatch)) {
            const currentGoal = await readLearningGoal(tx, scope, input.goalId);
            if (!currentGoal) throw learningError("NOT_FOUND", "目标不存在。");
            const message = buildLifecycleMessage({
              hibernating: existingMeta.hibernation.hibernating,
              debtWriteDown: null,
              hasWoop: false,
              artifactTitle: null,
            });
            return formatLifecycleResponse(
              {
                goal: currentGoal,
                acceptedPolicy: "keep",
                message,
                hibernation: existingMeta.hibernation,
                woop: existingMeta.woop,
                artifactCycle: existingMeta.artifactCycle,
                debtWriteDown: null,
              },
              wantsExtendedResult,
            );
          }
        }
        throw learningError("CONFLICT", "目标已更新，请重新读取后选择。");
      }

      const goal = await updateLearningGoalInTx(tx, scope, {
        goalId: input.goalId,
        expectedRevision: input.expectedRevision,
        lifecycle: input.lifecycle,
        ...(input.maintenanceIntervalDays === undefined ? {} : { maintenanceIntervalDays: input.maintenanceIntervalDays }),
      });

      const debtWriteDown = input.debtWriteDown?.enabled
        ? await executeHonestDebtWriteDownInTx(tx, scope, goal, input.debtWriteDown, now)
        : null;

      const hibernation = deriveGoalHibernationTransition({
        previous: existingMeta.hibernation,
        previousLifecycle: currentLifecycle,
        nextLifecycle: goal.lifecycle,
        hibernationInput: input.hibernation,
        nowIso: now.toISOString(),
      });
      const woop = input.woop === undefined ? existingMeta.woop : input.woop;
      const artifactCycle = input.artifactCycle === undefined ? existingMeta.artifactCycle : input.artifactCycle;
      const message = buildLifecycleMessage({
        hibernating: hibernation.hibernating,
        debtWriteDown,
        hasWoop: input.woop !== undefined && input.woop !== null,
        artifactTitle: input.artifactCycle?.title ?? null,
      });

      const fullResult = learningLifecycleResultSchema.parse({
        goal,
        acceptedPolicy: "keep" as const,
        message,
        hibernation,
        woop,
        artifactCycle,
        debtWriteDown,
      });

      const nextLongTermMeta = {
        hibernation,
        woop,
        artifactCycle,
        lastDebtWriteDown: debtWriteDown ?? existingMeta.lastDebtWriteDown,
        lastLifecycleReceipt: {
          expectedRevision: input.expectedRevision,
          resultingRevision: goal.revision,
          command: input,
          result: fullResult,
        },
      };

      await tx`
        UPDATE course_goals
        SET user_override = COALESCE(user_override, '{}'::jsonb) || ${tx.json({ longTermMeta: nextLongTermMeta })}
        WHERE id = ${goal.id} AND workspace_id = ${scope.workspaceId}`;

      return formatLifecycleResponse(fullResult, wantsExtendedResult);
    });
  }

  return {
    read: (scope: Scope, date?: string) => sql.begin("isolation level repeatable read read only", tx => overview(learningTransactionClient(tx), scope, date, clock())),
    readCommitments,
    async command(scope: Scope, raw: unknown) {
      const input = learningManagementCommandSchema.parse(raw), now = clock();
      if (input.action === "confirm") {
        const draft = await createOpeningPlansRepository(sql, { now: () => now }).acceptPlan(scope, input);
        return { overview: await sql.begin("isolation level repeatable read read only", tx => overview(learningTransactionClient(tx), scope, draft.date, now)), draft };
      }
      if (input.action === "settings") return sql.begin(async tx => {
        await lockOwner(tx, scope);
        const state = await readOpeningLearningCapacity(tx, scope, now);
        if ((state.budget?.revision ?? 0) !== input.expectedRevision) throw learningError("CONFLICT", "工作区预算已更新，请读取当前预算。");
        const settings = learningManagementSettingsSchema.parse({ dailyMinutes: input.dailyMinutes, bufferMinutes: input.bufferMinutes, revision: input.expectedRevision + 1, updatedAt: now.toISOString() });
        await tx`INSERT INTO workspace_preferences(workspace_id,learning_management) VALUES(${scope.workspaceId},${tx.json(settings)})
          ON CONFLICT(workspace_id) DO UPDATE SET learning_management=EXCLUDED.learning_management,updated_at=now()`;
        return { overview: await overview(learningTransactionClient(tx), scope, undefined, now), draft: null };
      });
      return sql.begin(async tx => {
        const [a, b] = dailyDraftAdvisoryLockKeys(scope.workspaceId, input.date);
        await tx`SELECT pg_advisory_xact_lock(${a},${b})`;
        await lockOwner(tx, scope);
        const db = learningTransactionClient(tx), repo = createOpeningPlansRepository(db);
        const [prior] = await tx`SELECT * FROM opening_plan_drafts WHERE workspace_id=${scope.workspaceId} AND owner_user_id=${scope.ownerUserId} AND propose_client_key=${input.clientKey}`;
        if (prior) {
          if (!isDeepStrictEqual(object(prior.input_snapshot).learningManagementIntent, input)) throw learningError("CONFLICT", "原预览请求已变化，请保留同一次请求。");
          return { overview: await overview(db, scope, input.date, now), draft: mapOpeningPlanDraft(prior) };
        }
        const current = await readOpeningLearningCapacity(tx, scope, now), state = await readOpeningLearningCapacity(tx, scope, targetDate(input.date, current.timeZone, now));
        if (input.date < localDateKeyInZone(now, state.timeZone)) throw learningError("VALIDATION", "不能为已过去的日期生成新安排。");
        if (!state.budget || state.budget.revision !== input.expectedBudgetRevision) throw learningError("CONFLICT", "共同预算未设置或已变化，请读取后重新选择。");
        if (!state.settings) throw learningError("VALIDATION", "请先保存可用时间与工作区时区。");
        const goals = await readLearningGoals(tx, scope);
        const commitments = await readGoalLongTermCommitments(tx, scope, goals);
        const hibernatingGoalIds = new Set(
          commitments.filter(item => !isGoalActiveForPlanning(item, item.hibernation)).map(item => item.goalId),
        );
        const allowed = goals.filter(goal => !hibernatingGoalIds.has(goal.id));
        const courses = await tx`SELECT id FROM courses WHERE workspace_id=${scope.workspaceId} AND archived_at IS NULL`;
        const activeCourses = new Set(courses.map(row => String(row.id)));
        const tasks = await repo.listTasks(scope), baseline = (await repo.getToday(scope, input.date))?.blocks ?? [];
        const activeTasks = await tx`SELECT create_intent->>'taskId' AS task_id FROM opening_teaching_activities WHERE workspace_id=${scope.workspaceId} AND owner_user_id=${scope.ownerUserId} AND status IN ('active','paused') AND create_intent->>'source'='task'`;
        const candidates = tasks.filter(task => task.status === "pending" && (!task.courseId || activeCourses.has(task.courseId)) && !activeTasks.some(row => row.task_id === task.id)
          && (!task.courseId || !goals.some(goal => goal.courseIds.includes(task.courseId!)) || allowed.some(goal => goal.courseIds.includes(task.courseId!))));
        const acceptedIds = new Set(baseline.map(block => block.taskId));
        const fixedTasks = state.tasks.filter(task => task.status === "done" || acceptedIds.has(String(task.id)));
        const fixedMinutes = calculateSpanTutorBudgetUsage(state, state.activities, fixedTasks, state.blocks);
        const constraints = [...deriveDayBlocks(input.date, state.settings, await repo.listTimetable(scope)), ...(await repo.listHardBlocks(scope, input.date)).filter(block => block.kind === "locked")];
        const exceptionFloor = state.dayException ? Date.parse(state.dayException.effectiveAt) : 0;
        const planningNow = Math.max(now.getTime() + 60000, state.bounds.dayStart.getTime(), exceptionFloor);
        const future = constraints.map(block => block.kind === "free" ? { ...block, start: new Date(Math.max(Date.parse(block.start), planningNow)).toISOString() } : block)
          .filter(block => Date.parse(block.end) > Date.parse(block.start));
        const exceptionCapMinutes = state.dayException
          ? (() => {
            const evaluated = evaluateDayPlanCapacity({
              day: { localDate: state.localDate, timeZone: state.timeZone },
              budget: state.budget,
              dayException: state.dayException,
              activities: state.activities,
              tasks: state.tasks,
              afterBlocks: state.blocks,
            });
            return evaluated.usageUncertain ? 0 : Math.max(0, evaluated.availableLowerMinutes - evaluated.requiredMinutes);
          })()
          : null;
        const capacity = allocateLearningCapacity({ dailyMinutes: state.budget.dailyMinutes, bufferMinutes: state.budget.bufferMinutes, spentMinutes: fixedMinutes,
          free: [...future, ...state.blocks.map(block => ({ start: block.start, end: block.end, kind: "locked" as const }))], accepted: [], reservations: [], exceptionCapMinutes });
        const free = capacity.free;
        if (!free.length) return { overview: await overview(db, scope, input.date, now), draft: null };
        const extra = await buildLongTermSuggestions(tx, scope, {
          date: input.date,
          timeZone: state.timeZone,
          now,
          goals: allowed,
          allGoals: goals,
          hibernatingGoalIds,
          tasks,
          exactVerificationEnabled: options.exactVerificationEnabled,
        });
        const allRefs = allowed.filter(goal => [...candidates, ...extra.tasks].some(task => task.courseId && goal.courseIds.includes(task.courseId))).map(goal => ({ goalId: goal.id, revision: goal.revision }));
        const result = await proposeOpeningLocalPlan(db, scope, { date: input.date, expectedAcceptedVersion: input.expectedAcceptedVersion, clientKey: input.clientKey }, { now, allowOtherDay: true, preserveAll: true, free,
          taskIds: candidates.map(task => task.id), additional: async () => ({ tasks: extra.tasks, suggestedTasks: extra.suggestions, origin: "user", snapshot: {
            ...extra.snapshot, learningManagement: { budgetRevision: state.budget!.revision, localDate: input.date, goalRevisions: allRefs }, learningManagementIntent: input } }) });
        return { overview: await overview(db, scope, input.date, now), draft: result.kind === "draft" ? result.draft : null };
      });
    },
    lifecycle,
    async recover(scope: Scope, raw: unknown) {
      const input = learningRecoveryCommandSchema.parse(raw), now = clock();
      if (input.action === "replan") return this.command(scope, { action: "preview", date: input.date, expectedAcceptedVersion: input.expectedAcceptedVersion, expectedBudgetRevision: input.expectedBudgetRevision, clientKey: input.clientKey });
      return sql.begin(async tx => {
        await lockOwner(tx, scope);
        const db = learningTransactionClient(tx);
        if (input.action === "shorten") {
          const [prior] = await tx`SELECT * FROM opening_teaching_activities WHERE workspace_id=${scope.workspaceId} AND owner_user_id=${scope.ownerUserId}
            AND client_key IN (${`recovery:${input.clientKey}`},${`span-lesson:recovery:${input.clientKey}`})`;
          if (prior) {
            if (!isDeepStrictEqual(object(prior.goal_json).recoveryIntent, input)) throw learningError("CONFLICT", "原恢复请求已变化，请保留同一次请求。");
            return { href: activityHref(prior), activityId: prior.id, taskId: input.taskId };
          }
        }
        const [activity] = input.activityId ? await tx`SELECT * FROM opening_teaching_activities WHERE id=${input.activityId} AND workspace_id=${scope.workspaceId} AND owner_user_id=${scope.ownerUserId}` : [];
        const [task] = input.taskId ? await tx`SELECT * FROM opening_tasks WHERE id=${input.taskId} AND workspace_id=${scope.workspaceId} AND owner_user_id=${scope.ownerUserId}` : [];
        if (input.activityId && !activity || input.taskId && (!task || task.status !== "pending")) throw learningError("NOT_FOUND", "原活动或待办不存在，请重新读取。");
        if (activity && task && selectLearningRecoveryTask(await createOpeningPlansRepository(db).listTasks(scope), activity)?.id !== input.taskId) throw learningError("CONFLICT", "所选任务不属于原活动，请重新读取真实恢复位置。");
        if (activity && await readOpeningSpanTutorOriginChange(db, scope, String(activity.id))) throw learningError("CONFLICT", "原活动依据已变化，请打开原活动按最新记录重新选择。");
        const agenda = activity?.course_id ? await readOpeningLearningAgenda(tx, scope, String(activity.course_id), String(activity.id), { now: clock() }) : null;
        if (agenda && !agenda.resumable) {
          throw learningError("CONFLICT", `原学习位置需重新确认：${agenda.invalidationReasons.join("、") || agenda.status}`);
        }
        if (input.action === "continue") {
          return { href: activity ? activityHref(activity) : task ? `/opening/today?task=${task.id}` : "/opening/today", activityId: activity?.id ?? null, taskId: task?.id ?? null };
        }
        const capacity = await readOpeningLearningCapacity(tx, scope, now);
        if ((capacity.budget?.revision ?? 0) !== input.expectedBudgetRevision) throw learningError("CONFLICT", "共同预算已变化，请重新读取后选择更短的本次学习。");
        if (!activity) throw learningError("VALIDATION", "请先打开原活动选择更短的本次学习；原任务与已接受时间不会被覆盖。");
        if (!input.minutes) throw learningError("VALIDATION", "请明确本次缩短后的时长。");
        if (object(activity.create_intent).protocol !== "span-lesson-v1") {
          const context = await assertOpeningCourseRouteCurrent(tx, scope, String(activity.id));
          if (!context) throw learningError("VALIDATION", "原活动没有可验证的课程要求，不能猜测缩短后的教学目标。请打开原活动调整本次学习。");
          if (!options.compilerEnabled) throw learningError("CONFLICT", "教学内容生成尚未开启，原活动保留，未创建空白活动。");
          const originalBudget = object(object(activity.goal_json).learningBudget);
          if (typeof originalBudget.minutes !== "number" || input.minutes >= originalBudget.minutes) throw learningError("VALIDATION", "缩短后的本次时长应小于原活动。");
          const goal = { ...object(activity.goal_json) }; delete goal.learningBudget; delete goal.tutorBudget;
          const created = await createOpeningTeachingActivityInTransaction(tx, scope, { clientKey: `recovery:${input.clientKey}`, courseId: String(activity.course_id),
            intentKind: "goal", intentSummary: `恢复原课程要求；本次缩短为 ${input.minutes} 分钟。${String(activity.intent_summary)}`.slice(0, 2000), sourceIds: activity.source_ids as string[],
            createIntent: { source: "recovery", activityId: String(activity.id), minutes: input.minutes },
            goalJson: { ...goal, recovery: { activityId: activity.id, taskId: input.taskId, minutes: input.minutes }, recoveryIntent: input } }, { enqueueCompile: true });
          await reserveOpeningLearningActivityBudget(tx, scope, { activityId: created.id, minutes: input.minutes, goalId: context.goalId, expectedGoalRevision: context.goalRevision }, now);
          return { href: activityHref({ ...activity, id: created.id }), activityId: created.id, taskId: input.taskId };
        }
        const sessions = createOpeningSpanSessionRepository(db), original = await sessions.get(scope, String(activity.id));
        if (!original) throw learningError("NOT_FOUND", "原学习位置不可读取。");
        if (input.minutes >= original.intent.timeBudgetMinutes) throw learningError("VALIDATION", "缩短后的本次时长应小于原活动。");
        const created = await sessions.create(scope, { courseId: original.courseId, sourceIds: original.sourceIds, clientKey: `recovery:${input.clientKey}`, intent: { ...original.intent, timeBudgetMinutes: input.minutes } });
        await tx`UPDATE opening_teaching_activities SET goal_json=goal_json || ${tx.json({ recovery: { activityId: original.activityId, taskId: input.taskId }, recoveryIntent: input })} WHERE id=${created.activityId}`;
        await reserveOpeningLearningActivityBudget(tx, scope, { activityId: created.activityId, minutes: input.minutes }, now);
        return { href: `/opening/courses/${created.courseId}/study/span?lesson=${created.activityId}`, activityId: created.activityId, taskId: input.taskId };
      });
    },
  };
}
