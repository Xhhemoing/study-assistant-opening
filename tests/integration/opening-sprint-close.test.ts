import { randomUUID } from "node:crypto";
import type { Sql, TransactionSql } from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createOpeningCourseExamRepository } from "@aistudy/database";
import { composeOpeningBackupDraft, type OpeningBackup } from "@aistudy/domain";
import { getSprintChecklistService } from "../../apps/web/src/features/opening/exam-sprint/sprint-budget-runtime";
import { executeOpeningRestoreApply, readOpeningBackupRecords } from "../../packages/database/src/repositories/opening-backup";
import { restoreSprintPack } from "../../packages/database/src/repositories/opening-backup-exam-pack";
import { createOpeningFixture, insertTestTeachingActivity, type OpeningFixture } from "./opening-fixture";

const now = () => new Date("2026-11-29T08:00:00Z");
const day = "2026-11-29";
const future = "2026-12-06";
let f: OpeningFixture;
let courseId: string, otherCourse: string, goal: string, task: string, unrelated: string, retest: string, otherTask: string;
let note: string, correction: string, observation: string;
const slot = (taskId: string, date: string, hour: string) => ({
  taskId, start: `${date}T${hour}:00:00.000Z`, end: `${date}T${hour}:20:00.000Z`, reason: "练习",
});
const apply = (...args: Parameters<ReturnType<typeof createOpeningCourseExamRepository>["sprintPlan"]["apply"]>) =>
  createOpeningCourseExamRepository(f.sql).sprintPlan.apply(...args);
const version = async (date: string) => {
  const [row] = await f.sql`SELECT accepted_version,accepted_blocks FROM opening_plan_state
    WHERE workspace_id=${f.scope.workspaceId} AND day=${date}::date`;
  return row;
};
async function previewArchive() {
  const response = await apply(f.scope, courseId, { action: "preview_archive", examEndedConfirmed: true }, now);
  return response.preview!;
}
async function archive(previewId: string, assetIds: string[] = []) {
  return apply(f.scope, courseId, { action: "archive", previewId, assetIds, examEndedConfirmed: true }, now);
}

beforeAll(async () => { f = await createOpeningFixture(); });
afterAll(async () => { await f?.close(); });
beforeEach(async () => {
  [courseId, otherCourse, goal, task, unrelated, retest, otherTask, note, correction, observation] = Array.from({ length: 10 }, randomUUID) as
    [string, string, string, string, string, string, string, string, string, string];
  const { workspaceId, ownerUserId } = f.scope;
  await f.sql`DELETE FROM opening_plan_state WHERE workspace_id=${workspaceId}`;
  for (const id of [courseId, otherCourse]) {
    await f.sql`INSERT INTO courses(id,workspace_id,title,slug) VALUES(${id},${workspaceId},'课程',${id})`;
  }
  await f.sql`INSERT INTO course_goals(id,workspace_id,course_id,kind,title,priority,abilities,strategy_version,target_date,exam_date,weekly_minutes)
    VALUES(${goal},${workspaceId},${courseId},'final-exam','期末',4,'[]'::jsonb,'test',${day},${day},350)`;
  for (const id of [courseId, otherCourse]) {
    await f.sql`INSERT INTO course_goal_links(workspace_id,goal_id,course_id) VALUES(${workspaceId},${goal},${id})`;
  }
  await f.sql`INSERT INTO course_requirements(workspace_id,owner_user_id,course_id,stable_skill_id,requirement_key,title,goal_ids,verification,approved_at)
    VALUES(${workspaceId},${ownerUserId},${courseId},${randomUUID()},'limits','极限',${[goal]}::uuid[],
      '{"kind":"manual","status":"missing","exerciseKeys":[],"rubric":null,"missingReasons":[]}',now())`;
  for (const [id, course, origin] of [[task, courseId, "planner"], [unrelated, courseId, "manual"], [retest, courseId, "retest"], [otherTask, otherCourse, "manual"]] as const) {
    await f.sql`INSERT INTO opening_tasks(id,workspace_id,owner_user_id,course_id,title,minutes,status,origin,requirement_key)
      VALUES(${id},${workspaceId},${ownerUserId},${course},${origin},20,'pending',${origin},'limits')`;
  }
  await f.sql`INSERT INTO opening_plan_state(workspace_id,day,accepted_version,accepted_blocks,hard_blocks_fingerprint)
    VALUES(${workspaceId},${day},4,${f.sql.json([slot(task, day, "07"), slot(task, day, "09"), slot(retest, day, "10")])},'saved'),
      (${workspaceId},${future},2,${f.sql.json([slot(task, future, "08"), slot(otherTask, future, "09"), slot(unrelated, future, "10")])},'saved')`;
  await f.sql`INSERT INTO library_documents(id,workspace_id,title,lifecycle) VALUES(${note},${workspaceId},'正式笔记','confirmed')`;
  await f.sql`INSERT INTO course_asset_memberships(workspace_id,course_id,asset_type,asset_id,role,visibility)
    VALUES(${workspaceId},${courseId},'document',${note},'core','private')`;
  const activity = await insertTestTeachingActivity(f.sql, f.scope, courseId);
  const session = randomUUID();
  await f.sql`INSERT INTO opening_learning_sessions(id,workspace_id,owner_user_id,course_id,activity_id,skill_label)
    VALUES(${session},${workspaceId},${ownerUserId},${courseId},${activity},'极限')`;
  await f.sql`INSERT INTO opening_learning_observations(id,workspace_id,owner_user_id,session_id,course_id,activity_id,skill_label,
    answer,outcome,assistance,client_key,verdict_source,workspace_history_revision)
    VALUES(${observation},${workspaceId},${ownerUserId},${session},${courseId},${activity},'极限','错误答案','incorrect','independent',${observation},'self_report',0)`;
  await f.sql`INSERT INTO cards(id,workspace_id,owner_user_id,front,back,origin_observation_root_id,exclude_from_assessment)
    VALUES(${correction},${workspaceId},${ownerUserId},'反例','纠错说明',${observation},true)`;
  await apply(f.scope, courseId, { action: "save", expectedVersion: 0, selection: { minutes: 60, edits: [], taskIds: [task] } }, now);
});

describe("course sprint close on PostgreSQL", () => {
  it("archives only the sprint slot, keeps a later regular slot and its pending task, and restores once", async () => {
    const preview = await previewArchive();
    expect(preview.blocks).toEqual([slot(task, day, "09")]);
    expect(preview.assets).toEqual(expect.arrayContaining([expect.objectContaining({ id: note, kind: "note" }),
      expect.objectContaining({ id: correction, kind: "correction" })]));
    const [beforeObservation] = await f.sql`SELECT * FROM opening_learning_observations WHERE id=${observation}`;
    const beforeTask = await f.sql`SELECT status,version FROM opening_tasks WHERE id=${task}`;
    expect(beforeTask).toEqual([expect.objectContaining({ status: "pending" })]);
    const regularDay = await version(future);
    const [a, b] = await Promise.all([archive(preview.id, [correction]), archive(preview.id, [correction])]);
    expect(a).toEqual(b);
    expect(a.plan.archived?.assets.map(asset => asset.id)).toEqual([correction]);
    expect(await version(day)).toMatchObject({ accepted_version: 5, accepted_blocks: [slot(task, day, "07"), slot(retest, day, "10")] });
    expect(await version(future)).toEqual(regularDay);
    expect(await f.sql`SELECT status,version FROM opening_tasks WHERE id=${task}`).toEqual(beforeTask);
    expect(await f.sql`SELECT course_id FROM course_goal_links WHERE goal_id=${goal}`).toHaveLength(2);
    expect(await f.sql`SELECT id FROM library_documents WHERE id=${note} AND deleted_at IS NULL`).toHaveLength(1);
    expect(await f.sql`SELECT 1 FROM course_asset_memberships WHERE course_id=${courseId} AND asset_id=${correction} AND asset_type='card'`).toHaveLength(1);
    expect(await f.sql`SELECT * FROM opening_learning_observations WHERE id=${observation}`).toEqual([beforeObservation]);
    const restore = (await apply(f.scope, courseId, { action: "preview_restore" }, now)).preview!;
    expect(restore.blocks).toEqual([slot(task, day, "09")]);
    const command = { action: "restore", previewId: restore.id } as const;
    expect((await apply(f.scope, courseId, command, now)).plan.archived).toBeNull();
    expect((await apply(f.scope, courseId, command, now)).plan.archived).toBeNull();
    expect(await version(day)).toMatchObject({ accepted_version: 6, accepted_blocks: [slot(task, day, "07"), slot(task, day, "09"), slot(retest, day, "10")] });
    expect(await version(future)).toEqual(regularDay);
    expect(await f.sql`SELECT status,version FROM opening_tasks WHERE id=${task}`).toEqual(beforeTask);
  });

  it("returns a conflict on stale archive and restore, with no partial writes", async () => {
    await f.sql`UPDATE opening_plan_state SET accepted_blocks=${f.sql.json([slot(otherTask, future, "09"), slot(unrelated, future, "10")])}
      WHERE workspace_id=${f.scope.workspaceId} AND day=${future}`;
    const stale = await previewArchive();
    await f.sql`UPDATE course_goals SET revision=revision+1 WHERE id=${goal}`;
    await expect(archive(stale.id)).rejects.toMatchObject({ code: "CONFLICT" });
    const preview = await previewArchive();
    await f.sql`UPDATE opening_plan_state SET accepted_version=accepted_version+1 WHERE workspace_id=${f.scope.workspaceId} AND day=${day}`;
    await expect(archive(preview.id)).rejects.toMatchObject({ code: "CONFLICT" });
    expect(await version(day)).toMatchObject({ accepted_version: 5,
      accepted_blocks: [slot(task, day, "07"), slot(task, day, "09"), slot(retest, day, "10")] });
    const beforeLockChange = await previewArchive();
    await f.sql`UPDATE opening_plan_state SET hard_blocks_fingerprint='updated'
      WHERE workspace_id=${f.scope.workspaceId} AND day=${day}`;
    await expect(archive(beforeLockChange.id)).rejects.toMatchObject({ code: "CONFLICT" });
    await archive((await previewArchive()).id);
    const restore = (await apply(f.scope, courseId, { action: "preview_restore" }, now)).preview!;
    const newBlock = slot(otherTask, day, "09");
    await f.sql`UPDATE opening_plan_state SET accepted_version=accepted_version+1,accepted_blocks=accepted_blocks || ${f.sql.json([newBlock])}
      WHERE workspace_id=${f.scope.workspaceId} AND day=${day}`;
    await expect(apply(f.scope, courseId, { action: "restore", previewId: restore.id }, now)).rejects.toMatchObject({ code: "CONFLICT" });
    expect((await version(day))?.accepted_blocks).toContainEqual(newBlock);
    expect(await f.sql`SELECT status FROM opening_tasks WHERE id=${task}`).toEqual([{ status: "skipped" }]);
    await f.sql`UPDATE opening_plan_state SET accepted_blocks=${f.sql.json([slot(task, day, "07"), slot(retest, day, "10")])}
      WHERE workspace_id=${f.scope.workspaceId} AND day=${day}`;
    const freshRestore = (await apply(f.scope, courseId, { action: "preview_restore" }, now)).preview!;
    await apply(f.scope, courseId, { action: "restore", previewId: freshRestore.id }, now);
    expect((await version(day))?.accepted_blocks).toContainEqual(slot(task, day, "09"));
    expect(await f.sql`SELECT status FROM opening_tasks WHERE id=${task}`).toEqual([{ status: "pending" }]);
  });

  it("keeps the same task's exam-day evening review added after saving the sprint", async () => {
    const morningAfterExam = () => new Date(`${day}T02:00:00Z`);
    const savedTime = () => new Date(`${day}T01:30:00Z`);
    const earlierReview = slot(task, day, "01"), sprintReview = slot(task, day, "03");
    const eveningReview = slot(task, day, "12");
    await f.sql`UPDATE opening_plan_state SET accepted_blocks=${f.sql.json([earlierReview, sprintReview, slot(retest, day, "10")])}
      WHERE workspace_id=${f.scope.workspaceId} AND day=${day}`;
    await f.sql`UPDATE opening_plan_state SET accepted_blocks=${f.sql.json([slot(otherTask, future, "09")])}
      WHERE workspace_id=${f.scope.workspaceId} AND day=${future}`;
    await apply(f.scope, courseId, { action: "save", expectedVersion: 1, selection: { minutes: 60, edits: [], taskIds: [task] } }, savedTime);
    await f.sql`UPDATE opening_plan_state SET accepted_version=accepted_version+1,accepted_blocks=accepted_blocks || ${f.sql.json([eveningReview])}
      WHERE workspace_id=${f.scope.workspaceId} AND day=${day}`;
    const preview = (await apply(f.scope, courseId, { action: "preview_archive", examEndedConfirmed: true }, morningAfterExam)).preview!;
    expect(preview.blocks).toEqual([sprintReview]);
    await apply(f.scope, courseId, { action: "archive", previewId: preview.id, assetIds: [], examEndedConfirmed: true }, morningAfterExam);
    expect((await version(day)).accepted_blocks).toEqual([earlierReview, slot(retest, day, "10"), eveningReview]);
    expect(await f.sql`SELECT status FROM opening_tasks WHERE id=${task}`).toEqual([{ status: "pending" }]);
    const restore = (await apply(f.scope, courseId, { action: "preview_restore" }, morningAfterExam)).preview!;
    await apply(f.scope, courseId, { action: "restore", previewId: restore.id }, morningAfterExam);
    expect((await version(day)).accepted_blocks).toEqual([earlierReview, sprintReview, slot(retest, day, "10"), eveningReview]);
  });

  it("keeps all schedule blocks after saving and archiving a custom goal with only a deadline", async () => {
    await f.sql`UPDATE course_goals SET kind='custom',target_date='2026-12-01',exam_date=NULL,revision=revision+1 WHERE id=${goal}`;
    await apply(f.scope, courseId, { action: "save", expectedVersion: 1, selection: { minutes: 60, edits: [], taskIds: [task] } }, now);
    const examDayPlan = await version(day), laterPlan = await version(future);
    const preview = (await apply(f.scope, courseId, { action: "preview_archive" }, now)).preview!;
    expect(preview.blocks).toEqual([]);
    await apply(f.scope, courseId, { action: "archive", previewId: preview.id, assetIds: [] }, now);
    expect(await version(day)).toEqual(examDayPlan);
    expect(await version(future)).toEqual(laterPlan);
    expect(await f.sql`SELECT status FROM opening_tasks WHERE id=${task}`).toEqual([{ status: "pending" }]);
  });

  it("keeps every schedule block from a legacy selection with only task IDs", async () => {
    await f.sql`UPDATE opening_exam_sprints SET state=state #- '{plan,selection,sprintSchedule}'
      WHERE workspace_id=${f.scope.workspaceId} AND course_id=${courseId}`;
    const examDayPlan = await version(day);
    const preview = await previewArchive();
    expect(preview.blocks).toEqual([]);
    await archive(preview.id);
    expect(await version(day)).toEqual(examDayPlan);
  });

  it("requires explicit confirmation on exam day for preview and commit, and always blocks before the exam date", async () => {
    const beforeDay = () => new Date("2026-11-28T08:00:00Z");
    await expect(apply(f.scope, courseId, { action: "preview_archive", examEndedConfirmed: true }, beforeDay))
      .rejects.toMatchObject({ code: "CONFLICT" });
    await expect(apply(f.scope, courseId, { action: "preview_archive" }, now))
      .rejects.toMatchObject({ code: "CONFLICT" });
    const preview = await previewArchive();
    expect(preview.blocks).toEqual([slot(task, day, "09")]);
    const command = { action: "archive" as const, previewId: preview.id, assetIds: [] };
    await expect(apply(f.scope, courseId, { ...command, examEndedConfirmed: true }, beforeDay))
      .rejects.toMatchObject({ code: "CONFLICT" });
    await expect(apply(f.scope, courseId, { ...command, examEndedConfirmed: false }, now))
      .rejects.toMatchObject({ code: "CONFLICT" });
    expect(await version(day)).toMatchObject({ accepted_version: 4 });
    expect((await archive(preview.id)).plan.archived).not.toBeNull();
  });

  it("allows archive from the next local day without confirmation and leaves exam-day history intact", async () => {
    const dayAfter = () => new Date("2026-11-30T08:00:00Z");
    const examDayPlan = await version(day);
    const regularPlan = await version(future);
    const preview = (await apply(f.scope, courseId, { action: "preview_archive" }, dayAfter)).preview!;
    expect(preview.blocks).toEqual([]);
    const archived = await apply(f.scope, courseId, { action: "archive", previewId: preview.id, assetIds: [] }, dayAfter);
    expect(archived.plan.archived).not.toBeNull();
    expect(await version(day)).toEqual(examDayPlan);
    expect(await version(future)).toEqual(regularPlan);
    expect(await f.sql`SELECT status FROM opening_tasks WHERE id=${task}`).toEqual([{ status: "pending" }]);
  });

  it("reads a scoped checklist and keeps the exam paper record compatible", async () => {
    await expect(apply(f.otherScope, courseId, { action: "preview_archive" }, now)).rejects.toMatchObject({ code: "NOT_FOUND" });
    const result = await getSprintChecklistService(f.sql).read(f.scope, courseId);
    expect(result.plan.selection?.taskIds).toEqual([task]);
    expect(result.candidates).toEqual(expect.arrayContaining([
      expect.objectContaining({ key: task, requirement: "required", goalPriority: 4 }),
      expect.objectContaining({ key: retest, protected: true }),
    ]));
    expect(result.candidates.some(row => row.key === otherTask)).toBe(false);
    expect((await createOpeningCourseExamRepository(f.sql).read(f.scope, courseId)).papers).toEqual([]);
  });

  it("exports a committed archive and restores its undo into an empty workspace", async () => {
    const scope = { ownerUserId: randomUUID(), workspaceId: randomUUID() };
    const course = randomUUID(), exam = randomUUID(), taskId = randomUUID(), asset = randomUUID();
    const sprintSlot = slot(taskId, day, "09");
    const createWorkspace = (tx: TransactionSql) => tx`INSERT INTO workspaces(id,owner_user_id)
      VALUES(${scope.workspaceId},${scope.ownerUserId})`;
    const rollbackSource = new Error("discard backup source");
    const rollbackTarget = new Error("discard restored workspace");
    await f.sql.begin("isolation level repeatable read", async outer => {
      await outer`INSERT INTO users(id,email,display_name,password_hash)
        VALUES(${scope.ownerUserId},${scope.ownerUserId + "@backup.test"},'Sprint backup fixture','test')`;
      const sql = transactionClient(outer);
      const sprint = createOpeningCourseExamRepository(sql).sprintPlan;
      let backup: OpeningBackup | undefined, originalUndoPreviewId: string | undefined;
      await outer.savepoint(async tx => {
        await createWorkspace(tx);
        await tx`INSERT INTO courses(id,workspace_id,title,slug) VALUES(${course},${scope.workspaceId},'课程','backup-sprint')`;
        await tx`INSERT INTO course_goals(id,workspace_id,course_id,kind,title,priority,abilities,strategy_version,exam_date,weekly_minutes)
          VALUES(${exam},${scope.workspaceId},${course},'final-exam','期末',4,'[]'::jsonb,'test',${day},350)`;
        await tx`INSERT INTO course_goal_links(workspace_id,goal_id,course_id) VALUES(${scope.workspaceId},${exam},${course})`;
        await tx`INSERT INTO opening_tasks(id,workspace_id,owner_user_id,course_id,title,minutes,status,origin)
          VALUES(${taskId},${scope.workspaceId},${scope.ownerUserId},${course},'复习',20,'pending','manual')`;
        await tx`INSERT INTO opening_plan_state(workspace_id,day,accepted_version,accepted_blocks,hard_blocks_fingerprint)
          VALUES(${scope.workspaceId},${day},4,${tx.json([sprintSlot])},'saved')`;
        await tx`INSERT INTO library_documents(id,workspace_id,title,lifecycle) VALUES(${asset},${scope.workspaceId},'正式笔记','confirmed')`;
        await tx`INSERT INTO course_asset_memberships(workspace_id,course_id,asset_type,asset_id,role,visibility)
          VALUES(${scope.workspaceId},${course},'document',${asset},'core','private')`;
        const writer = createOpeningCourseExamRepository(transactionClient(tx)).sprintPlan;
        await writer.apply(scope, course, { action: "save", expectedVersion: 0,
          selection: { minutes: 60, edits: [{ key: taskId, tier: "priority" }], taskIds: [taskId] } }, now);
        const preview = (await writer.apply(scope, course, { action: "preview_archive", examEndedConfirmed: true }, now)).preview!;
        await writer.apply(scope, course, { action: "archive", previewId: preview.id, assetIds: [asset], examEndedConfirmed: true }, now);
        originalUndoPreviewId = (await writer.apply(scope, course, { action: "preview_restore" }, now)).preview!.id;
        await tx`UPDATE opening_exam_sprints SET state=state || '{"privatePrompt":"excluded"}'::jsonb WHERE course_id=${course}`;
        const records = await readOpeningBackupRecords(transactionClient(tx), scope);
        const composed = composeOpeningBackupDraft({ records, staging: {
          snapshot: { workspaceId: scope.workspaceId, privacyEpoch: records.privacyEpoch, deletionJournal: records.deletionJournal,
            memoryDeletions: records.memoryDeletions, sources: [] }, objects: [],
        } });
        if (!composed.ok) throw new Error(composed.errors.join(", "));
        backup = composed.backup;
        throw rollbackSource;
      }).catch((error: unknown) => {
        if (error !== rollbackSource) throw error;
      });
      if (!backup || !originalUndoPreviewId) throw new Error("Missing course sprint backup");
      const wire = JSON.parse(JSON.stringify(backup)) as OpeningBackup;
      const [record] = wire.tables.opening_exam_sprints as Record<string, unknown>[];
      if (!record) throw new Error("Missing course sprint backup record");
      expect(record.state).toMatchObject({ plan: { version: 2,
        selection: { taskIds: [taskId], edits: [{ key: taskId }], sprintSchedule: { blocks: [{ day, taskId }] } },
        archived: { assets: [asset], tasks: [{ id: taskId }], days: [{ day, blocks: [sprintSlot] }] },
      } });
      expect(Object.keys(record.state as object)).toEqual(["plan"]);
      expect(Object.keys((record.state as { plan: object }).plan).sort()).toEqual(["archived", "selection", "version"]);
      await createWorkspace(outer);
      const args = { confirmLocalRestore: true as const, currentMemoryDeletions: wire.memoryDeletions,
        currentLearningState: { workspacePreferences: null, courses: [] } };
      const tampered = { ...wire, tables: { ...wire.tables, opening_exam_sprints: [
        { ...record, state: { ...(record.state as object), privateAnswer: "do not restore" } },
      ] } };
      expect(() => restoreSprintPack(tampered.tables.opening_exam_sprints[0])).toThrow("Private or pending exam request in learner backup");
      expect(await executeOpeningRestoreApply(sql, { ...args, backup: tampered })).toMatchObject({
        ok: false, mutated: false, errors: expect.arrayContaining(["Private or pending exam request in learner backup"]),
      });
      const restored = await executeOpeningRestoreApply(sql, { ...args, backup: wire });
      expect(restored, restored.errors.join(", ")).toMatchObject({ ok: true });
      expect(await outer`SELECT state FROM opening_exam_sprints WHERE workspace_id=${scope.workspaceId} AND course_id=${course}`)
        .toEqual([{ state: record.state }]);
      expect(await outer`SELECT id FROM library_documents WHERE workspace_id=${scope.workspaceId} AND id=${asset}`)
        .toEqual([{ id: asset }]);
      expect(await outer`SELECT status FROM opening_tasks WHERE id=${taskId}`).toEqual([{ status: "skipped" }]);
      await expect(sprint.apply(scope, course, { action: "restore", previewId: originalUndoPreviewId }, now))
        .rejects.toMatchObject({ code: "CONFLICT" });
      const undoPreview = await sprint.apply(scope, course, { action: "preview_restore" }, now);
      expect(undoPreview.plan.selection?.taskIds).toEqual([taskId]);
      const preview = undoPreview.preview!;
      expect(preview.blocks).toEqual([sprintSlot]);
      const undo = await sprint.apply(scope, course, { action: "restore", previewId: preview.id }, now);
      expect(undo.plan.archived).toBeNull();
      expect(undo.plan.selection?.edits).toEqual([{ key: taskId, tier: "priority" }]);
      expect(await outer`SELECT status FROM opening_tasks WHERE id=${taskId}`).toEqual([{ status: "pending" }]);
      expect(await outer`SELECT accepted_blocks FROM opening_plan_state WHERE workspace_id=${scope.workspaceId} AND day=${day}`)
        .toEqual([{ accepted_blocks: [sprintSlot] }]);
      expect((await readOpeningBackupRecords(sql, scope)).tables.opening_exam_sprints).toMatchObject([
        { state: { plan: { version: 3, restored: preview.id } } },
      ]);
      throw rollbackTarget;
    }).catch(error => { if (error !== rollbackTarget) throw error; });
  });
});

function transactionClient(tx: TransactionSql): Sql {
  return new Proxy(tx, { get(target, property, receiver) {
    if (property !== "begin") return Reflect.get(target, property, receiver);
    return (...args: unknown[]) => target.savepoint(args.at(-1) as (nested: TransactionSql) => Promise<unknown>);
  } }) as unknown as Sql;
}
