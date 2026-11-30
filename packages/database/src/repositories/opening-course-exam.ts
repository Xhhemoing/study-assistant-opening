import { readProjectedOpeningAdaptivePrefs } from "./opening-learning-goal-bridge";
import { randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import type { Sql, TransactionSql } from "postgres";
import { z } from "zod";
import { courseExamInputSchema, courseExamProposalSchema, courseExamSnapshotSchema, openingAdaptivePrefsSchema,
  uuidSchema, type CourseExamInput, type CourseExamOverview, type CourseExamProposal, type CourseExamSnapshot, type Scope, type SourceChunk } from "@aistudy/contracts";
import { courseSprintBlockKey, courseSprintDaySchema, courseSprintSelectedBlocksSchema, courseSprintSelectionSchema, courseSprintTaskSchema,
  type CourseSprintBlock,
  localDateKeyInZone, resolveLocalDayBounds, resolveSprintChecklistWindow, resolveWorkspaceTimeZone,
  strictCourseSprintPlanSchema } from "@aistudy/domain";
import { learningError, lockLearningOwner, lockWorkspaceLearningHistory } from "./opening-learning-facts";
import { proposalTransactionClient } from "./opening-assistant-proposal-effects";
import { cardReadable } from "./card-sources";
import { openingNoteReadable } from "./opening-note-provenance";
import { readSprintPlanDays, replaceSprintPlanDay, sprintRestoreSlotsTaken } from "./opening-plan-accept";
import { assertOpeningPlanConstraints } from "./opening-plan-constraints";
import { OpeningPlanError } from "./opening-plan-error";
import { createOpeningPlanningSettingsRepository } from "./opening-planning-settings";
import { createOpeningTeachingActivitiesRepository } from "./opening-teaching-activities";
import { createOpeningTeachingContentRepository } from "./opening-teaching-content";

type ExamRequest = CourseExamSnapshot["requests"][number];
export type CourseExamContext = { request: ExamRequest; courseTitle: string; chunks: SourceChunk[] };
const conflict = (message: string) => learningError("CONFLICT", message);
// The provider is bounded at 240 s. A vanished web process must not leave the
// user waiting forever, and expiry never releases unknown spend or re-sends.
const pendingLifetimeMs = 10 * 60_000;
const expired = (request: ExamRequest, now = Date.now()) => request.status === "pending" && now - Date.parse(request.createdAt) > pendingLifetimeMs;

function snapshot(value: unknown) {
  const parsed = courseExamSnapshotSchema.safeParse(value);
  if (!parsed.success) throw conflict("考前练习记录无法读取，请保留记录并联系维护者。");
  return parsed.data;
}

async function fenceCourse(tx: TransactionSql, scope: Scope, courseId: string, requestId?: string) {
  const [owner] = await tx`SELECT id FROM workspaces WHERE id=${scope.workspaceId} AND owner_user_id=${scope.ownerUserId}`;
  if (!owner) throw learningError("NOT_FOUND", "workspace not found");
  const [row] = await tx`SELECT id FROM courses WHERE id=${courseId} AND workspace_id=${scope.workspaceId} AND archived_at IS NULL`;
  if (!row) throw learningError("NOT_FOUND", "课程不存在或已归档。");
  if (requestId !== undefined) {
    const [sprint] = await tx`SELECT pack_snapshot FROM opening_exam_sprints
      WHERE workspace_id=${scope.workspaceId} AND owner_user_id=${scope.ownerUserId} AND course_id=${courseId}`;
    if (!sprint) throw learningError("NOT_FOUND", "找不到考前练习。");
    if (!snapshot(sprint.pack_snapshot).requests.some(request => request.id === requestId)) {
      throw learningError("NOT_FOUND", "找不到这次组卷请求。");
    }
  }
  await lockWorkspaceLearningHistory(tx, scope);
}

async function course(tx: TransactionSql, scope: Scope, courseId: string) {
  await lockLearningOwner(tx, scope);
  const [row] = await tx`SELECT c.title,w.privacy_epoch,p.adaptive_planning FROM courses c
    JOIN workspaces w ON w.id=c.workspace_id
    LEFT JOIN workspace_preferences p ON p.workspace_id=c.workspace_id
    WHERE c.id=${courseId} AND c.workspace_id=${scope.workspaceId} AND w.owner_user_id=${scope.ownerUserId}
      AND c.archived_at IS NULL FOR SHARE OF c,w`;
  if (!row) throw learningError("NOT_FOUND", "课程不存在或已归档。");
  return row;
}

async function availableSources(tx: TransactionSql, scope: Scope, courseId: string) {
  return tx`SELECT s.id,s.name AS title,s.version,m.purpose FROM course_asset_memberships m
    JOIN opening_sources s ON s.id=m.asset_id AND s.workspace_id=m.workspace_id
    JOIN opening_source_versions v ON v.source_id=s.id AND v.version=s.version AND v.workspace_id=s.workspace_id
    WHERE m.course_id=${courseId} AND m.workspace_id=${scope.workspaceId} AND m.asset_type='source'
      AND s.upload_state='uploaded' AND s.parse_state='ready' AND v.availability='available'
      AND NOT EXISTS(SELECT 1 FROM opening_privacy_exclusions e WHERE e.workspace_id=s.workspace_id AND e.source_id=s.id)
    ORDER BY m.sort_order,m.created_at,s.id FOR SHARE OF m,s,v`;
}

function allowsNewPaper(purpose: unknown) {
  return purpose === null || purpose === "teaching" || purpose === "mock_exam";
}

function matchesPaperSource(request: ExamRequest, source: { id?: unknown; version?: unknown; purpose?: unknown }) {
  return source.id === request.input.sourceId && Number(source.version) === request.sourceVersion
    && (request.referenceMode === "exam-only" ? source.purpose === "mock_exam"
      : request.status !== "pending" || source.purpose === null || source.purpose === "teaching");
}

async function context(tx: TransactionSql, scope: Scope, courseId: string, request: ExamRequest): Promise<CourseExamContext> {
  const c = await course(tx, scope, courseId);
  if (Number(c.privacy_epoch) !== request.privacyEpoch) throw conflict("材料使用设置已变化，请重新选择试卷。");
  const sources = await availableSources(tx, scope, courseId);
  if (!sources.some(source => matchesPaperSource(request, source))) {
    throw conflict("试卷已更新、移出课程或不可读取，请重新选择。");
  }
  const rows = await tx`SELECT id,source_id,source_version,page,text FROM opening_source_chunks
    WHERE source_id=${request.input.sourceId} AND source_version=${request.sourceVersion}
      AND (${request.input.firstPage ?? null}::integer IS NULL OR page>=${request.input.firstPage ?? null})
      AND (${request.input.lastPage ?? null}::integer IS NULL OR page<=${request.input.lastPage ?? null})
      AND text ~ '[^[:space:]]' ORDER BY page NULLS LAST,id`;
  if (!rows.length) throw conflict("所选试卷还没有可读取文字，请等待解析完成或调整页码。");
  if (rows.length > 64 || rows.reduce((sum, row) => sum + String(row.text).length, 0) > 48000) {
    throw learningError("VALIDATION", "试卷内容较长，请指定较小的页码范围后再组卷。");
  }
  const chunks = rows.map(row => ({ id: String(row.id), sourceId: String(row.source_id),
    sourceVersion: Number(row.source_version), page: row.page == null ? null : Number(row.page), text: String(row.text),
    startMs: null, endMs: null, imageObjectKey: null }));
  return { request, courseTitle: String(c.title), chunks };
}

/** Course mock papers use ordinary teaching attempts and the shared AI grading/revision loop. */
export function createOpeningCourseExamRepository(sql: Sql) {
  async function located(tx: TransactionSql, scope: Scope, courseId: string, requestId: string, write = false) {
    await course(tx, scope, courseId);
    const rows = write ? await tx`SELECT id,pack_snapshot FROM opening_exam_sprints
      WHERE workspace_id=${scope.workspaceId} AND owner_user_id=${scope.ownerUserId} AND course_id=${courseId} FOR UPDATE`
      : await tx`SELECT id,pack_snapshot FROM opening_exam_sprints
      WHERE workspace_id=${scope.workspaceId} AND owner_user_id=${scope.ownerUserId} AND course_id=${courseId} FOR SHARE`;
    if (!rows[0]) throw learningError("NOT_FOUND", "找不到考前练习。");
    const pack = snapshot(rows[0].pack_snapshot), request = pack.requests.find(item => item.id === requestId);
    if (!request) throw learningError("NOT_FOUND", "找不到这次组卷请求。");
    return { sprintId: String(rows[0].id), pack, request };
  }
  return {
    sprintPlan: courseSprintPlan(sql),
    async read(scope: Scope, courseId: string): Promise<CourseExamOverview> {
      return sql.begin(async tx => {
        // read() can persist expiry; fence before its owner/source/sprint locks too.
        await fenceCourse(tx, scope, courseId);
        const c = await course(tx, scope, courseId), sources = await availableSources(tx, scope, courseId);
        const [row] = await tx`SELECT id,pack_snapshot FROM opening_exam_sprints WHERE workspace_id=${scope.workspaceId}
          AND owner_user_id=${scope.ownerUserId} AND course_id=${courseId} FOR UPDATE`;
        const pack = row ? snapshot(row.pack_snapshot) : null;
        if (pack?.requests.some(request => expired(request))) {
          for (const request of pack.requests) if (expired(request)) request.status = "unknown";
          await tx`UPDATE opening_exam_sprints SET pack_snapshot=${tx.json(pack)},updated_at=now() WHERE id=${String(row!.id)}`;
        }
        const prefs = openingAdaptivePrefsSchema.safeParse(await readProjectedOpeningAdaptivePrefs(tx, scope, c.adaptive_planning)), goal = prefs.success ? prefs.data.courseGoals[courseId] : null;
        return { courseId, courseTitle: String(c.title), targetDate: goal?.targetDate ?? null,
          dailyMinutes: goal ? Math.round(goal.weeklyMinutes / 7) : null,
          sources: sources.filter(source => allowsNewPaper(source.purpose))
            .map(source => ({ id: String(source.id), title: String(source.title), version: Number(source.version) })),
          papers: (pack?.requests ?? []).map(request => {
            const available = sources.some(source => matchesPaperSource(request, source));
            return { id: request.id, clientKey: request.input.clientKey, sourceTitle: available ? request.sourceTitle : "材料已不可用", createdAt: request.createdAt,
              status: request.status, title: available ? request.proposal?.title ?? null : null,
              topics: available ? request.proposal?.topics.map(topic => topic.label) ?? [] : [],
              questionCount: request.input.questionCount, activityId: available ? request.activityId : null, available };
          }).reverse() };
      });
    },
    async begin(scope: Scope, courseId: string, raw: CourseExamInput): Promise<CourseExamContext> {
      const input = courseExamInputSchema.parse(raw);
      return sql.begin(async tx => {
        await fenceCourse(tx, scope, courseId);
        await tx`SELECT id FROM workspaces WHERE id=${scope.workspaceId} AND owner_user_id=${scope.ownerUserId} FOR UPDATE`;
        const c = await course(tx, scope, courseId);
        const [row] = await tx`SELECT id,pack_snapshot FROM opening_exam_sprints WHERE workspace_id=${scope.workspaceId}
          AND owner_user_id=${scope.ownerUserId} AND course_id=${courseId} FOR UPDATE`;
        const pack = row ? snapshot(row.pack_snapshot) : { format: "course-exam-v1" as const, requests: [] as ExamRequest[] };
        const existing = pack.requests.find(item => item.input.clientKey === input.clientKey);
        if (existing) {
          if (!isDeepStrictEqual(existing.input, input)) throw conflict("同一组卷请求不能更换材料或题量，请另开一份。");
          if (expired(existing)) {
            existing.status = "unknown";
            await tx`UPDATE opening_exam_sprints SET pack_snapshot=${tx.json(pack)},updated_at=now() WHERE id=${String(row!.id)}`;
          }
          return context(tx, scope, courseId, existing);
        }
        const sources = await availableSources(tx, scope, courseId);
        const source = sources.find(item => item.id === input.sourceId && allowsNewPaper(item.purpose));
        if (!source) throw conflict("请选择本课程内已读取的试卷材料。");
        const request: ExamRequest = { id: randomUUID(), input, sourceVersion: Number(source.version), sourceTitle: String(source.title),
          ...(source.purpose === "mock_exam" ? { referenceMode: "exam-only" as const } : {}),
          privacyEpoch: Number(c.privacy_epoch), createdAt: new Date().toISOString(), status: "pending", proposal: null, activityId: null, modelLabel: null };
        const result = await context(tx, scope, courseId, request);
        pack.requests.push(request);
        if (row) await tx`UPDATE opening_exam_sprints SET pack_snapshot=${tx.json(pack)},updated_at=now() WHERE id=${String(row.id)}`;
        else await tx`INSERT INTO opening_exam_sprints(id,workspace_id,owner_user_id,course_id,pack_snapshot,state)
          VALUES(${randomUUID()},${scope.workspaceId},${scope.ownerUserId},${courseId},${tx.json(pack)},'{}'::jsonb)`;
        return result;
      });
    },
    async assertCurrent(scope: Scope, courseId: string, requestId: string) {
      return sql.begin(async tx => {
        const current = await located(tx, scope, courseId, requestId);
        if (current.request.status !== "pending" || expired(current.request)) throw conflict("组卷请求已结束，请读取已有结果。");
        return context(tx, scope, courseId, current.request);
      });
    },
    async complete(scope: Scope, courseId: string, requestId: string, raw: CourseExamProposal, modelLabel: string | null) {
      const proposal = courseExamProposalSchema.parse(raw);
      return sql.begin(async tx => {
        await fenceCourse(tx, scope, courseId, requestId);
        const current = await located(tx, scope, courseId, requestId, true), { request } = current;
        if (request.status === "ready") return request.activityId!;
        if (request.status !== "pending" || expired(request)) throw conflict("组卷请求已结束。");
        const ctx = await context(tx, scope, courseId, request), chunkIds = new Set(ctx.chunks.map(chunk => chunk.id));
        if (proposal.questions.length !== request.input.questionCount
          || [...proposal.topics, ...proposal.questions].some(item => item.evidenceChunkIds.some(id => !chunkIds.has(id)))
          || proposal.questions.some(question => !proposal.topics.some(topic => topic.label === question.topic))) {
          throw learningError("VALIDATION", "组卷结果的考点、题量或材料引用无法对应，请重新生成。");
        }
        const db = proposalTransactionClient(tx), content = createOpeningTeachingContentRepository(db);
        const examOnly = request.referenceMode === "exam-only";
        const activity = await createOpeningTeachingActivitiesRepository(db).create(scope, {
          // The locked request owns publication idempotency. A public activity
          // key derived from requestId could be claimed before publication.
          clientKey: `course-exam:${randomUUID()}`, intentKind: "topic", intentSummary: `${ctx.courseTitle} · ${proposal.title}`,
          courseId, sourceIds: examOnly ? [] : [request.input.sourceId], createIntent: { kind: "course_exam", requestId },
        });
        const blocks = proposal.questions.flatMap((question, index) => [
          { id: randomUUID(), type: "prompt", content: { text: `${index + 1}. ${question.prompt}`, skillLabel: question.topic, estimatedMinutes: question.estimatedMinutes } },
          { id: randomUUID(), type: "answer_key", content: { answer: `${question.referenceAnswer}\n\n评分要点：\n${question.rubric.map(point => `- ${point}`).join("\n")}`,
            hidden: true, hints: question.hints, generated: true } },
        ]);
        const unit = await content.createUnit(scope, { title: proposal.title, blocks, verificationStatus: "needs_check",
          generationConfig: { extras: { kind: "course_exam", requestId, modelLabel } } });
        await content.publishActivitySpec(scope, { activityId: activity.id, teachingUnitId: unit.id,
          expectedVersion: 0, expectedRevisionNumber: unit.currentRevisionNumber, revisionNumber: unit.currentRevisionNumber,
          blockOrder: blocks.map((block, position) => ({ blockId: block.id, position, blockType: block.type, role: block.type as "prompt" | "answer_key" })),
          // Exam-only originals remain in the private request and proposal.
          // Generic practice, hints and grading receive the generated question.
          sourceRefs: examOnly ? [] : ctx.chunks.map(chunk => ({ sourceId: chunk.sourceId, chunkId: chunk.id, version: chunk.sourceVersion, page: chunk.page })),
          verificationStatus: "needs_check" });
        request.status = "ready"; request.proposal = proposal; request.activityId = activity.id; request.modelLabel = modelLabel;
        await tx`UPDATE opening_exam_sprints SET pack_snapshot=${tx.json(current.pack)},updated_at=now() WHERE id=${current.sprintId}`;
        return activity.id;
      });
    },
    async fail(scope: Scope, courseId: string, requestId: string, status: "failed" | "unknown") {
      return sql.begin(async tx => {
        await fenceCourse(tx, scope, courseId, requestId);
        const current = await located(tx, scope, courseId, requestId, true);
        if (current.request.status !== "pending") return;
        current.request.status = status;
        await tx`UPDATE opening_exam_sprints SET pack_snapshot=${tx.json(current.pack)},updated_at=now() WHERE id=${current.sprintId}`;
      });
    },
  };
}

const revision = z.number().int().positive();
const versionRef = z.object({ id: uuidSchema, version: revision });
const retainedAsset = z.object({
  id: uuidSchema, title: z.string(), kind: z.enum(["correction", "note", "cited_work", "card"]),
});
const planPreview = z.object({
  id: uuidSchema, action: z.enum(["archive", "restore"]), version: z.number().int().nonnegative(),
  targetDate: z.string().nullable(), selectedGoalId: uuidSchema.nullable(),
  goalVersions: versionRef.array(), requirementVersions: versionRef.array(),
  tasks: courseSprintTaskSchema.array(), days: courseSprintDaySchema.array(), assets: retainedAsset.array(),
});
const courseSprintState = strictCourseSprintPlanSchema.extend({
  version: strictCourseSprintPlanSchema.shape.version.default(0),
  selection: strictCourseSprintPlanSchema.shape.selection.default(null),
  // Old previews remain readable but must be regenerated before applying them.
  preview: planPreview.partial({ selectedGoalId: true }).optional(),
});
type SprintState = z.infer<typeof courseSprintState>;
type SprintSelection = z.infer<typeof courseSprintSelectionSchema>;
type SprintPreview = z.infer<typeof planPreview>;
type RetainedAsset = z.infer<typeof retainedAsset>;
type LockedDays = Awaited<ReturnType<typeof readSprintPlanDays>>;
type SprintCommand =
  | { action: "save"; expectedVersion: number; selection: SprintSelection & { blocks?: CourseSprintBlock[] } }
  | { action: "preview_archive"; examEndedConfirmed?: boolean }
  | { action: "preview_restore" }
  | { action: "archive"; previewId: string; assetIds: string[]; examEndedConfirmed?: boolean }
  | { action: "restore"; previewId: string };

const changedSprint = () => conflict("冲刺清单、课程目标或日常安排已变化，请重新预览。");
const futureBlock = (block: { start: string }, now: Date) => Date.parse(block.start) > now.getTime();
const fitsSprintWindow = (block: CourseSprintBlock, now: Date, end: Date) =>
  Date.parse(block.start) >= now.getTime() && Date.parse(block.end) <= end.getTime()
  && Date.parse(block.start) < Date.parse(block.end);

function storedSprint(raw: unknown) {
  const result = courseSprintState.safeParse((raw as { plan?: unknown } | null)?.plan ?? {});
  if (!result.success) throw conflict("这门课的冲刺清单暂时无法读取。");
  return result.data;
}

async function sprintAssets(db: TransactionSql, scope: Scope, courseId: string): Promise<RetainedAsset[]> {
  const documents = await db`SELECT d.id,d.title,
      CASE WHEN EXISTS(SELECT 1 FROM opening_learning_asset_links l
        WHERE l.workspace_id=d.workspace_id AND l.owner_user_id=${scope.ownerUserId} AND l.asset_type='document'
          AND l.asset_id=d.id AND l.course_id=${courseId} AND l.status='active' AND l.purpose='error_reason') THEN 'correction'
        WHEN EXISTS(SELECT 1 FROM opening_note_provenance p WHERE p.workspace_id=d.workspace_id
          AND p.document_id=d.id AND jsonb_array_length(p.context_source_refs)>0) THEN 'cited_work'
        ELSE 'note' END AS kind
    FROM library_documents d WHERE d.workspace_id=${scope.workspaceId} AND d.deleted_at IS NULL
      AND d.lifecycle IN ('confirmed','published') AND ${openingNoteReadable(db, scope.workspaceId, db`d.id`)}
      AND (EXISTS(SELECT 1 FROM course_asset_memberships m WHERE m.workspace_id=d.workspace_id
        AND m.course_id=${courseId} AND m.asset_type IN ('document','artifact') AND m.asset_id=d.id AND m.role<>'archive')
      OR EXISTS(SELECT 1 FROM opening_learning_asset_links l WHERE l.workspace_id=d.workspace_id AND l.course_id=${courseId}
        AND l.owner_user_id=${scope.ownerUserId} AND l.asset_type='document' AND l.asset_id=d.id AND l.status='active'))
    ORDER BY d.title,d.id`;
  const cards = await db`SELECT c.id,left(c.front,160) AS title,
      CASE WHEN c.origin_observation_root_id IS NULL THEN 'card' ELSE 'correction' END AS kind FROM cards c
    WHERE c.workspace_id=${scope.workspaceId} AND c.owner_user_id=${scope.ownerUserId} AND NOT c.archived
      AND (EXISTS(SELECT 1 FROM course_asset_memberships m WHERE m.workspace_id=c.workspace_id AND m.course_id=${courseId}
        AND m.asset_type='card' AND m.asset_id=c.id AND m.role<>'archive')
      OR EXISTS(SELECT 1 FROM opening_learning_observations o WHERE o.workspace_id=c.workspace_id AND o.owner_user_id=c.owner_user_id
        AND o.course_id=${courseId} AND o.id=c.origin_observation_root_id AND o.outcome='incorrect'))
      AND ${cardReadable(db, scope.workspaceId)}
      AND NOT EXISTS (SELECT 1 FROM library_documents d WHERE d.id=c.source_document_id
        AND d.workspace_id=c.workspace_id AND d.deleted_at IS NOT NULL)
    ORDER BY c.front,c.id`;
  return retainedAsset.array().parse([...documents, ...cards]);
}

async function sprintPlanView(tx: TransactionSql, scope: Scope, courseId: string, state: SprintState) {
  const selected = state.archived?.assets;
  const assets = selected?.length ? (await sprintAssets(tx, scope, courseId)).filter(asset => selected.includes(asset.id)) : [];
  const selection = state.selection;
  return { version: state.version, selection: selection && { minutes: selection.minutes, edits: selection.edits, taskIds: selection.taskIds,
    blocks: selection.sprintSchedule?.explicit ? selection.sprintSchedule.blocks : [] },
    archived: state.archived ? { at: state.archived.at, assets } : null };
}

async function readSprintTasks(tx: TransactionSql, scope: Scope, courseId: string, ids: string[]) {
  return tx`SELECT id,title,status,version FROM opening_tasks t WHERE workspace_id=${scope.workspaceId}
    AND owner_user_id=${scope.ownerUserId} AND course_id=${courseId} AND id=ANY(${ids}::uuid[]) AND origin<>'retest'
    AND NOT EXISTS (SELECT 1 FROM opening_retest_activities r
      WHERE r.task_id=t.id AND r.workspace_id=t.workspace_id AND r.owner_user_id=t.owner_user_id)
    ORDER BY id FOR UPDATE`;
}

async function readSprintTiming(tx: TransactionSql, scope: Scope, courseId: string) {
  const prefs = await readProjectedOpeningAdaptivePrefs(tx, scope);
  const settings = await createOpeningPlanningSettingsRepository(tx as unknown as Sql).get(scope);
  if (!prefs || settings.invalidStoredSettings) throw changedSprint();
  return { examDate: prefs.courseGoals[courseId]?.examDate ?? null, selectedGoalId: prefs.courseGoalRefs?.[courseId] ?? null,
    timeZone: resolveWorkspaceTimeZone(settings.settings?.timeZone) };
}

async function bindSprintSchedule(tx: TransactionSql, scope: Scope, courseId: string, now: Date,
  taskIds: string[], blocks: CourseSprintBlock[]) {
  const { examDate, timeZone } = await readSprintTiming(tx, scope, courseId);
  if (!blocks.length) return undefined;
  if (!examDate) throw changedSprint();
  const { end } = resolveSprintChecklistWindow(now, timeZone, examDate);
  const ids = new Set(taskIds.map(id => id.toLowerCase()));
  if (blocks.some(block => !ids.has(block.taskId.toLowerCase()) || !fitsSprintWindow(block, now, end))) throw changedSprint();
  const dates = [...new Set(blocks.map(block => block.day))];
  const days = await readSprintPlanDays(tx, scope, [], dates);
  const accepted = new Set(days.flatMap(({ day, blocks }) => blocks.map(block => courseSprintBlockKey({ ...block, day }))));
  if (blocks.some(block => !accepted.has(courseSprintBlockKey(block)))) throw changedSprint();
  return { examDate, blocks, explicit: true as const };
}

async function readSprintArchiveWindow(tx: TransactionSql, scope: Scope, courseId: string, now: Date, confirmed?: boolean) {
  const { examDate: targetDate, selectedGoalId, timeZone } = await readSprintTiming(tx, scope, courseId);
  if (!targetDate) return { targetDate, selectedGoalId, end: null };
  const today = localDateKeyInZone(now, timeZone);
  if (today < targetDate) throw conflict("考试日期还没到，请在考后再归档这次冲刺。");
  if (today === targetDate && confirmed !== true) throw conflict("请先确认本场考试已结束，再归档这次冲刺。");
  return { targetDate, selectedGoalId, end: resolveLocalDayBounds(targetDate, timeZone).nextDayStart.getTime() };
}

async function prepareSprintPreview(
  tx: TransactionSql, scope: Scope, courseId: string, state: SprintState, action: SprintPreview["action"], now: Date, id: string = randomUUID(),
  archiveWindow?: Awaited<ReturnType<typeof readSprintArchiveWindow>>,
) {
  if ((action === "restore") !== Boolean(state.archived)) throw changedSprint();
  const prefs = archiveWindow ? null : await readProjectedOpeningAdaptivePrefs(tx, scope);
  const targetDate = archiveWindow?.targetDate ?? prefs?.courseGoals[courseId]?.examDate ?? null;
  const selectedGoalId = archiveWindow?.selectedGoalId ?? prefs?.courseGoalRefs?.[courseId] ?? null;
  const goals = await tx`SELECT g.id,g.revision AS version FROM course_goal_links l
    JOIN course_goals g ON g.workspace_id=l.workspace_id AND g.id=l.goal_id
    WHERE l.workspace_id=${scope.workspaceId} AND l.course_id=${courseId} ORDER BY g.id FOR SHARE OF g,l`;
  const requirements = await tx`SELECT id,revision AS version FROM course_requirements
    WHERE workspace_id=${scope.workspaceId} AND owner_user_id=${scope.ownerUserId} AND course_id=${courseId}
    AND lifecycle='active' ORDER BY id FOR SHARE`;
  const closed = state.archived;
  const rows = await readSprintTasks(tx, scope, courseId, closed?.tasks.map(task => task.id) ?? state.selection?.taskIds ?? []);
  // The stored keptPending flag also preserves completed tasks that only need a schedule change.
  const keptTaskIds = new Set(closed?.tasks.filter(task => task.keptPending).map(task => task.id));
  const tasks = rows.filter(row => closed && !keptTaskIds.has(String(row.id))
    ? row.status === "skipped" : row.status === "pending" || row.status === "done")
    .map(row => ({ id: String(row.id), title: String(row.title), version: Number(row.version),
      ...(row.status === "done" || keptTaskIds.has(String(row.id)) ? { keptPending: true as const } : {}) }));
  const ids = new Set(tasks.map(task => task.id));
  const accepted = await readSprintPlanDays(tx, scope, [...ids], closed?.days.map(day => day.day) ?? []);
  const end = archiveWindow?.end;
  const schedule = state.selection?.sprintSchedule;
  // A schedule saved before explicit selection cannot distinguish regular review from sprint slots.
  const boundBlocks = new Set(schedule?.explicit && schedule.examDate === targetDate
    ? schedule.blocks.map(courseSprintBlockKey) : []);
  const remainingIds = new Set<string>();
  const days = closed ? closed.days.map(day => {
    const current = accepted.find(row => row.day === day.day);
    if (!current) throw changedSprint();
    return { ...current, blocks: day.blocks.filter(block => futureBlock(block, now)) };
  }).filter(day => day.blocks.length) : accepted.map(day => ({
    ...day, blocks: day.blocks.filter(block => {
      const taskId = block.taskId.toLowerCase();
      if (!ids.has(taskId)) return false;
      if (futureBlock(block, now) && end != null && Date.parse(block.end) <= end && boundBlocks.has(courseSprintBlockKey({ ...block, day: day.day }))) return true;
      if (Date.parse(block.end) > now.getTime()) remainingIds.add(taskId);
      return false;
    }),
  })).filter(day => day.blocks.length);
  if (closed && (!isDeepStrictEqual(tasks, closed.tasks) || accepted.some(day => day.blocks.some(block => {
    const taskId = block.taskId.toLowerCase();
    return ids.has(taskId) && !keptTaskIds.has(taskId) && futureBlock(block, now);
  }))
    || await sprintRestoreSlotsTaken(tx, scope, days.flatMap(day => day.blocks)))) {
    throw conflict("任务或原来的时段已变化，暂时无法撤销归档。请先检查日常安排。");
  }
  if (closed) {
    for (const day of days) {
      const existingBlocks = accepted.find(row => row.day === day.day)?.blocks ?? [];
      const mergedBlocks = [...existingBlocks, ...day.blocks].sort((a, b) => Date.parse(a.start) - Date.parse(b.start));
      try { await assertOpeningPlanConstraints(tx, scope, day.day, mergedBlocks, false); }
      catch (error) {
        if (error instanceof OpeningPlanError && error.code === "CONFLICT") throw changedSprint();
        throw error;
      }
    }
  }
  const scheduledIds = new Set(days.flatMap(day => day.blocks.map(block => block.taskId.toLowerCase())));
  const preview: SprintPreview = { id, action, version: state.version, targetDate, selectedGoalId,
    goalVersions: versionRef.array().parse(goals), requirementVersions: versionRef.array().parse(requirements),
    days, tasks: closed ? tasks : tasks.filter(task => scheduledIds.has(task.id))
      .map(task => remainingIds.has(task.id) ? { ...task, keptPending: true } : task),
    assets: closed ? [] : await sprintAssets(tx, scope, courseId) };
  return { preview, accepted };
}

async function changeSprintSchedule(tx: TransactionSql, scope: Scope, preview: SprintPreview, accepted: LockedDays) {
  const archive = preview.action === "archive";
  for (const day of preview.days) {
    const current = accepted.find(row => row.day === day.day);
    if (!current) throw changedSprint();
    const blocks = archive
      ? current.blocks.filter(block => !day.blocks.some(removed => isDeepStrictEqual(block, removed)))
      : [...current.blocks, ...day.blocks].sort((a, b) => Date.parse(a.start) - Date.parse(b.start));
    await replaceSprintPlanDay(tx, scope, day.day, day.version, blocks);
  }
  for (const task of preview.tasks) {
    if (task.keptPending) continue;
    await tx`UPDATE opening_tasks SET status=${archive ? "skipped" : "pending"},version=version+1,updated_at=now()
      WHERE workspace_id=${scope.workspaceId} AND owner_user_id=${scope.ownerUserId} AND id=${task.id} AND version=${task.version}`;
  }
}

async function keepSprintAssets(tx: TransactionSql, scope: Scope, courseId: string, assets: RetainedAsset[], ids: string[]) {
  for (const asset of assets) {
    if (!ids.includes(asset.id)) continue;
    await tx`INSERT INTO course_asset_memberships(workspace_id,course_id,asset_type,asset_id,role,visibility)
      SELECT ${scope.workspaceId},${courseId},
        CASE WHEN EXISTS(SELECT 1 FROM cards WHERE id=${asset.id} AND workspace_id=${scope.workspaceId}
          AND owner_user_id=${scope.ownerUserId}) THEN 'card' ELSE 'document' END,
        ${asset.id},'reference','private'
      WHERE NOT EXISTS(SELECT 1 FROM course_asset_memberships WHERE workspace_id=${scope.workspaceId}
        AND course_id=${courseId} AND asset_id=${asset.id} AND asset_type IN ('document','artifact','card'))
      ON CONFLICT(course_id,asset_type,asset_id) DO NOTHING`;
  }
}

function courseSprintPlan(sql: Sql) {
  return {
    async read(tx: TransactionSql, scope: Scope, courseId: string) {
      const [row] = await tx`SELECT state FROM opening_exam_sprints WHERE workspace_id=${scope.workspaceId}
        AND owner_user_id=${scope.ownerUserId} AND course_id=${courseId}`;
      return sprintPlanView(tx, scope, courseId, storedSprint(row?.state));
    },
    async readWindowBlocks(tx: TransactionSql, scope: Scope, taskIds: string[], now: Date, end: Date) {
      if (!taskIds.length || end <= now) return [];
      const ids = new Set(taskIds.map(id => id.toLowerCase()));
      const days = await readSprintPlanDays(tx, scope, [...ids], [], false);
      return days.flatMap(({ day, blocks }) => blocks
        .map(({ taskId, start, end }) => ({ day, taskId, start, end }))
        .filter(block => ids.has(block.taskId.toLowerCase()) && fitsSprintWindow(block, now, end)));
    },
    async apply(scope: Scope, courseId: string, command: SprintCommand, clock = () => new Date()) {
      return sql.begin(async tx => {
        await fenceCourse(tx, scope, courseId);
        await tx`SELECT id FROM workspaces WHERE id=${scope.workspaceId} AND owner_user_id=${scope.ownerUserId} FOR UPDATE`;
        await course(tx, scope, courseId);
        const [row] = await tx`SELECT id,state FROM opening_exam_sprints WHERE workspace_id=${scope.workspaceId}
          AND owner_user_id=${scope.ownerUserId} AND course_id=${courseId} FOR UPDATE`;
        const state = storedSprint(row?.state), now = clock();
        const archiveWindow = command.action === "archive" || command.action === "preview_archive"
          ? await readSprintArchiveWindow(tx, scope, courseId, now, command.examEndedConfirmed) : undefined;
        if (command.action === "save") {
          if (state.archived || state.version !== command.expectedVersion) throw changedSprint();
          const { blocks: submittedBlocks = [], ...submittedSelection } = command.selection;
          const selection = courseSprintSelectionSchema.parse(submittedSelection);
          const blocks = courseSprintSelectedBlocksSchema.parse(submittedBlocks);
          const tasks = await readSprintTasks(tx, scope, courseId, selection.taskIds);
          if (tasks.length !== selection.taskIds.length || tasks.some(task => task.status !== "pending")) throw changedSprint();
          const sprintSchedule = await bindSprintSchedule(tx, scope, courseId, now, selection.taskIds, blocks);
          state.selection = { ...selection, sprintSchedule };
          state.version++;
          delete state.preview;
        } else if (command.action === "preview_archive" || command.action === "preview_restore") {
          state.preview = (await prepareSprintPreview(tx, scope, courseId, state,
            command.action === "preview_archive" ? "archive" : "restore", now, undefined, archiveWindow)).preview;
        } else if ("previewId" in command) {
          const assetIds = command.action === "archive" ? [...command.assetIds].sort() : [];
          if ((command.action === "restore" && state.restored === command.previewId)
            || (state.archived?.id === command.previewId && command.action === "archive" && isDeepStrictEqual(state.archived.assets, assetIds))) {
            return { plan: await sprintPlanView(tx, scope, courseId, state), preview: null };
          }
          const saved = state.preview;
          if (!saved || saved.id !== command.previewId || saved.action !== command.action) throw changedSprint();
          const { preview, accepted } = await prepareSprintPreview(tx, scope, courseId, state, command.action, now, saved.id, archiveWindow);
          if (!isDeepStrictEqual(saved, preview)) throw changedSprint();
          if (assetIds.some(id => !preview.assets.some(asset => asset.id === id))) throw learningError("VALIDATION", "请选择预览中列出的产出。");
          await changeSprintSchedule(tx, scope, preview, accepted);
          if (command.action === "archive") {
            await keepSprintAssets(tx, scope, courseId, preview.assets, assetIds);
            state.archived = { id: saved.id, at: now.toISOString(), assets: assetIds,
              tasks: preview.tasks.map(task => task.keptPending ? task : { ...task, version: task.version + 1 }), days: preview.days };
            delete state.restored;
          } else {
            delete state.archived;
            state.restored = saved.id;
          }
          state.version++;
          delete state.preview;
        }
        const payload = tx.json({ plan: state });
        if (row) await tx`UPDATE opening_exam_sprints SET state=state || ${payload},updated_at=now() WHERE id=${String(row.id)}`;
        else await tx`INSERT INTO opening_exam_sprints(id,workspace_id,owner_user_id,course_id,pack_snapshot,state)
          VALUES(${randomUUID()},${scope.workspaceId},${scope.ownerUserId},${courseId},'{"format":"course-exam-v1","requests":[]}'::jsonb,${payload})`;
        const preview = state.preview;
        return { plan: await sprintPlanView(tx, scope, courseId, state), preview: preview ? {
          id: preview.id, action: preview.action, tasks: preview.tasks.map(({ id, title }) => ({ id, title })),
          blocks: preview.days.flatMap(day => day.blocks), assets: preview.assets,
        } : null };
      });
    },
  };
}
