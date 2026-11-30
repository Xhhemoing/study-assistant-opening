import { randomUUID } from "node:crypto";
import type { Sql, TransactionSql } from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createOpeningCourseExamRepository, createOpeningLearningGoalRepository, createOpeningPlansRepository } from "@aistudy/database";
import { composeOpeningBackupDraft, type OpeningBackup } from "@aistudy/domain";
import { getSprintChecklistService } from "../../apps/web/src/features/opening/exam-sprint/sprint-budget-runtime";
import { executeOpeningRestoreApply, readOpeningBackupRecords,
  readOpeningRestoreNamespaceCounts } from "../../packages/database/src/repositories/opening-backup";
import { restoreSprintPack } from "../../packages/database/src/repositories/opening-backup-exam-pack";
import { connectorReservationId } from "../../packages/database/src/repositories/opening-source-actions";
import { backupRows } from "./opening-backup-records-fixture";
import { createOpeningFixture, insertTestTeachingActivity, type OpeningFixture } from "./opening-fixture";

const now = () => new Date("2026-11-29T08:00:00Z");
const day = "2026-11-29";
const future = "2026-12-06";
const sprintChildren = ["opening_exam_bindings", "opening_exam_papers", "opening_exam_reviews", "opening_exam_attempt_links",
  "opening_exam_source_observations", "opening_exam_source_mappings", "opening_exam_help_receipts"] as const;
let f: OpeningFixture;
let courseId: string, otherCourse: string, goal: string, task: string, unrelated: string, retest: string, otherTask: string;
let note: string, correction: string, observation: string;
const slot = (taskId: string, date: string, hour: string) => ({
  taskId, start: `${date}T${hour}:00:00.000Z`, end: `${date}T${hour}:20:00.000Z`, reason: "练习",
});
const binding = (day: string, { taskId, start, end }: ReturnType<typeof slot>) => ({ day, taskId, start, end });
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
  await apply(f.scope, courseId, { action: "save", expectedVersion: 0,
    selection: { minutes: 60, edits: [], taskIds: [task], blocks: [binding(day, slot(task, day, "09"))] } }, now);
});

describe("course sprint close on PostgreSQL", () => {
  it.each(["excluded", "deleted"])("filters cards after a source is %s and rejects their selection", async action => {
    const { workspaceId, ownerUserId } = f.scope;
    const rows = backupRows(f.sql, f.scope);
    const source = await rows.source();
    const direct = randomUUID(), published = randomUUID(), fromDeletedNote = randomUUID(), deletedNote = randomUUID();
    await f.sql`INSERT INTO library_documents(id,workspace_id,title,lifecycle) VALUES(${deletedNote},${workspaceId},'Source note','confirmed')`;
    await f.sql`INSERT INTO opening_note_provenance(document_id,workspace_id,context_source_refs)
      VALUES(${note},${workspaceId},${f.sql.json([{ sourceId: source, sourceVersion: 1 }, { publicationCardIds: [published] }])})`;
    await f.sql`INSERT INTO cards(id,workspace_id,owner_user_id,front,back,source_ids,source_document_id) VALUES
      (${direct},${workspaceId},${ownerUserId},'Private source card','Answer',${[source]}::uuid[],NULL),
      (${published},${workspaceId},${ownerUserId},'Private publication card','Answer','{}',NULL),
      (${fromDeletedNote},${workspaceId},${ownerUserId},'Deleted note card','Answer','{}',${deletedNote})`;
    const hiddenCards = [direct, published, fromDeletedNote];
    for (const id of hiddenCards) {
      await f.sql`INSERT INTO course_asset_memberships(workspace_id,course_id,asset_type,asset_id,role,visibility)
        VALUES(${workspaceId},${courseId},'card',${id},'core','private')`;
    }
    expect((await previewArchive()).assets.map(asset => asset.id)).toEqual(expect.arrayContaining(hiddenCards));

    await rows.exclude(source);
    if (action === "deleted") await f.sql`DELETE FROM opening_sources WHERE id=${source}`;
    await f.sql`UPDATE library_documents SET deleted_at=now() WHERE id=${deletedNote}`;

    const preview = await previewArchive();
    expect(preview.assets).toContainEqual(expect.objectContaining({ id: correction }));
    for (const id of hiddenCards) {
      expect(preview.assets.map(asset => asset.id)).not.toContain(id);
      await expect(archive(preview.id, [id])).rejects.toMatchObject({ code: "VALIDATION" });
    }
    expect((await archive(preview.id, [correction])).plan.archived?.assets.map(asset => asset.id)).toEqual([correction]);
  });

  it("removes and restores a selected future slot without changing its completed task", async () => {
    await createOpeningPlansRepository(f.sql).updateTaskStatus(f.scope, task,
      { expectedVersion: 1, status: "done", at: now().toISOString() });
    const taskState = () => f.sql`SELECT status,version,updated_at FROM opening_tasks WHERE id=${task}`;
    const done = await taskState();
    expect(done).toEqual([expect.objectContaining({ status: "done", version: 2 })]);
    const sprintBlock = slot(task, day, "09");
    const regularBlocks = [slot(task, day, "07"), slot(retest, day, "10")];
    const laterDay = await version(future);
    await expect(apply(f.scope, courseId, { action: "save", expectedVersion: 1,
      selection: { minutes: 60, edits: [], taskIds: [task], blocks: [binding(day, sprintBlock)] } }, now))
      .rejects.toMatchObject({ code: "CONFLICT" });

    const preview = await previewArchive();
    expect(preview.blocks).toEqual([sprintBlock]);
    expect(preview.tasks).toEqual([{ id: task, title: "planner" }]);
    await archive(preview.id);
    expect(await version(day)).toMatchObject({ accepted_version: 5, accepted_blocks: regularBlocks });
    expect(await taskState()).toEqual(done);

    const undo = (await apply(f.scope, courseId, { action: "preview_restore" }, now)).preview!;
    expect(undo.blocks).toEqual([sprintBlock]);
    await apply(f.scope, courseId, { action: "restore", previewId: undo.id }, now);
    expect(await version(day)).toMatchObject({ accepted_version: 6, accepted_blocks: [regularBlocks[0], sprintBlock, regularBlocks[1]] });
    expect(await version(future)).toEqual(laterDay);
    expect(await taskState()).toEqual(done);
  });

  it("checks existing same-day slots when previewing a restore", async () => {
    const preview = await previewArchive();
    await archive(preview.id);
    const existing = slot(retest, day, "10");
    const hardBlock = randomUUID();
    await f.sql`INSERT INTO opening_hard_blocks(id,workspace_id,owner_user_id,day,start_at,end_at,kind)
      VALUES(${hardBlock},${f.scope.workspaceId},${f.scope.ownerUserId},${day},${existing.start},${existing.end},'locked')`;
    try {
      const before = await version(day);
      await expect(apply(f.scope, courseId, { action: "preview_restore" }, now)).rejects.toMatchObject({ code: "CONFLICT" });
      expect(await version(day)).toEqual(before);
    } finally {
      await f.sql`DELETE FROM opening_hard_blocks WHERE id=${hardBlock}`;
    }
  });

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

  it("keeps an in-progress regular slot and its task pending when archiving and restoring a later sprint slot", async () => {
    const savedAt = () => new Date(`${day}T00:00:00Z`); // 08:00 in the workspace
    const finishedAt = () => new Date(`${day}T02:15:00Z`); // 10:15 in the workspace
    const regularReview = { ...slot(task, day, "02"), end: `${day}T02:30:00.000Z` };
    const sprintReview = slot(task, day, "03");
    await f.sql`UPDATE opening_plan_state SET accepted_blocks=${f.sql.json([regularReview, sprintReview])}
      WHERE workspace_id=${f.scope.workspaceId} AND day=${day}`;
    await f.sql`DELETE FROM opening_plan_state WHERE workspace_id=${f.scope.workspaceId} AND day=${future}`;
    await apply(f.scope, courseId, { action: "save", expectedVersion: 1,
      selection: { minutes: 20, edits: [], taskIds: [task], blocks: [binding(day, sprintReview)] } }, savedAt);

    const preview = (await apply(f.scope, courseId, { action: "preview_archive", examEndedConfirmed: true }, finishedAt)).preview!;
    expect(preview.blocks).toEqual([sprintReview]);
    await apply(f.scope, courseId, { action: "archive", previewId: preview.id, assetIds: [], examEndedConfirmed: true }, finishedAt);
    expect((await version(day)).accepted_blocks).toEqual([regularReview]);
    expect(await f.sql`SELECT status FROM opening_tasks WHERE id=${task}`).toEqual([{ status: "pending" }]);

    const undo = (await apply(f.scope, courseId, { action: "preview_restore" }, finishedAt)).preview!;
    expect(undo.blocks).toEqual([sprintReview]);
    const restored = await apply(f.scope, courseId, { action: "restore", previewId: undo.id }, finishedAt);
    expect(restored.plan.archived).toBeNull();
    expect((await version(day)).accepted_blocks).toEqual([regularReview, sprintReview]);
    expect(await f.sql`SELECT status FROM opening_tasks WHERE id=${task}`).toEqual([{ status: "pending" }]);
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

  it.each(["archive", "restore"] as const)("rejects a stale %s preview after selecting another goal with the same exam date", async action => {
    const secondGoal = randomUUID();
    await f.sql`INSERT INTO course_goals(id,workspace_id,course_id,kind,title,priority,abilities,strategy_version,target_date,exam_date,weekly_minutes)
      VALUES(${secondGoal},${f.scope.workspaceId},${courseId},'final-exam','第二个期末目标',4,'[]'::jsonb,'test',${day},${day},350)`;
    await f.sql`INSERT INTO course_goal_links(workspace_id,goal_id,course_id) VALUES(${f.scope.workspaceId},${secondGoal},${courseId})`;
    await f.sql`DELETE FROM opening_plan_state WHERE workspace_id=${f.scope.workspaceId} AND day=${future}`;
    const goals = createOpeningLearningGoalRepository(f.sql);
    await goals.select(f.scope, { courseId, goalId: goal, expectedSelectedGoalId: null, expectedRevision: 1 });

    const archivePreview = await previewArchive();
    if (action === "restore") await archive(archivePreview.id);
    const preview = action === "archive" ? archivePreview
      : (await apply(f.scope, courseId, { action: "preview_restore" }, now)).preview!;
    expect(preview.blocks).toEqual([slot(task, day, "09")]);
    const beforeSchedule = await version(day);
    const beforeTask = await f.sql`SELECT status,version FROM opening_tasks WHERE id=${task}`;
    expect(beforeTask).toEqual([expect.objectContaining({ status: action === "archive" ? "pending" : "skipped" })]);
    await goals.select(f.scope, { courseId, goalId: secondGoal, expectedSelectedGoalId: goal, expectedRevision: 1 });

    const stale = action === "archive" ? archive(preview.id)
      : apply(f.scope, courseId, { action: "restore", previewId: preview.id }, now);
    await expect(stale).rejects.toMatchObject({ code: "CONFLICT" });
    expect(await version(day)).toEqual(beforeSchedule);
    expect(await f.sql`SELECT status,version FROM opening_tasks WHERE id=${task}`).toEqual(beforeTask);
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
    await apply(f.scope, courseId, { action: "save", expectedVersion: 1,
      selection: { minutes: 60, edits: [], taskIds: [task], blocks: [binding(day, sprintReview)] } }, savedTime);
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

  it("keeps the same task's already scheduled evening review when archiving a selected exam-day slot", async () => {
    const savedAt = () => new Date(`${day}T00:00:00Z`); // 08:00 in the workspace
    const finishedAt = () => new Date(`${day}T02:00:00Z`); // 10:00 in the workspace
    const sprintReview = slot(task, day, "03"), eveningReview = slot(task, day, "12");
    const chosen = binding(day, sprintReview);
    const kept = [slot(retest, day, "04"), slot(otherTask, day, "05"), eveningReview];
    await f.sql`UPDATE opening_plan_state SET accepted_blocks=${f.sql.json([sprintReview, ...kept])}
      WHERE workspace_id=${f.scope.workspaceId} AND day=${day}`;
    await f.sql`DELETE FROM opening_plan_state WHERE workspace_id=${f.scope.workspaceId} AND day=${future}`;
    const service = getSprintChecklistService(f.sql, savedAt);
    expect((await service.read(f.scope, courseId)).windowBlocks).toEqual([chosen, binding(day, eveningReview)]);
    const saved = await service.apply(f.scope, courseId, { action: "save", expectedVersion: 1,
      selection: { minutes: 40, edits: [], taskIds: [task], blocks: [chosen] } });
    expect(saved.plan.selection?.blocks).toEqual([chosen]);
    const preview = (await apply(f.scope, courseId, { action: "preview_archive", examEndedConfirmed: true }, finishedAt)).preview!;
    expect(preview.blocks).toEqual([sprintReview]);
    await apply(f.scope, courseId, { action: "archive", previewId: preview.id, assetIds: [], examEndedConfirmed: true }, finishedAt);
    expect((await version(day)).accepted_blocks).toEqual(kept);
    expect(await f.sql`SELECT status FROM opening_tasks WHERE id=${task}`).toEqual([{ status: "pending" }]);
    const undo = (await apply(f.scope, courseId, { action: "preview_restore" }, finishedAt)).preview!;
    expect(undo.blocks).toEqual([sprintReview]);
    const restored = await apply(f.scope, courseId, { action: "restore", previewId: undo.id }, finishedAt);
    expect((await version(day)).accepted_blocks).toEqual([sprintReview, ...kept]);
    await apply(f.scope, courseId, { action: "save", expectedVersion: restored.plan.version,
      selection: { minutes: 40, edits: [], taskIds: [task], blocks: [] } }, finishedAt);
    const empty = await apply(f.scope, courseId, { action: "preview_archive", examEndedConfirmed: true }, finishedAt);
    expect(empty.preview?.blocks).toEqual([]);
  });

  it("rejects a changed slot, another task's slot, and a slot outside the save window", async () => {
    for (const block of [
      { ...binding(day, slot(task, day, "09")), day: future },
      binding(day, slot(retest, day, "10")),
      binding(day, slot(task, day, "07")),
      binding(future, slot(task, future, "08")),
    ]) {
      await expect(apply(f.scope, courseId, { action: "save", expectedVersion: 1,
        selection: { minutes: 20, edits: [], taskIds: [task], blocks: [block] } }, now)).rejects.toMatchObject({ code: "CONFLICT" });
    }
    const service = getSprintChecklistService(f.sql, now);
    expect((await service.read(f.scope, courseId)).plan).toMatchObject({ version: 1,
      selection: { blocks: [binding(day, slot(task, day, "09"))] } });
  });

  it("keeps all schedule blocks after saving and archiving a custom goal with only a deadline", async () => {
    await f.sql`UPDATE course_goals SET kind='custom',target_date='2026-12-01',exam_date=NULL,revision=revision+1 WHERE id=${goal}`;
    await expect(apply(f.scope, courseId, { action: "save", expectedVersion: 1,
      selection: { minutes: 60, edits: [], taskIds: [task], blocks: [binding(day, slot(task, day, "09"))] } }, now))
      .rejects.toMatchObject({ code: "CONFLICT" });
    await apply(f.scope, courseId, { action: "save", expectedVersion: 1, selection: { minutes: 60, edits: [], taskIds: [task] } }, now);
    const examDayPlan = await version(day), laterPlan = await version(future);
    const preview = (await apply(f.scope, courseId, { action: "preview_archive" }, now)).preview!;
    expect(preview.blocks).toEqual([]);
    await apply(f.scope, courseId, { action: "archive", previewId: preview.id, assetIds: [] }, now);
    expect(await version(day)).toEqual(examDayPlan);
    expect(await version(future)).toEqual(laterPlan);
    expect(await f.sql`SELECT status FROM opening_tasks WHERE id=${task}`).toEqual([{ status: "pending" }]);
  });

  it.each([["plan", "selection", "sprintSchedule"], ["plan", "selection", "sprintSchedule", "explicit"]].map(path => ({ path })))(
    "keeps every schedule block from a selection missing explicit binding at $path", async ({ path }) => {
      await f.sql`UPDATE opening_exam_sprints SET state=state #- ${path}::text[]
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

  it.each([false, true])("exports a committed archive and restores its undo into an empty workspace (excluded exam source: %s)", async excludeExam => {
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
      let excludedExam: Awaited<ReturnType<typeof seedCourseExam>> | undefined;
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
          selection: { minutes: 60, edits: [{ key: taskId, tier: "priority" }], taskIds: [taskId],
            blocks: [binding(day, sprintSlot)] } }, now);
        const preview = (await writer.apply(scope, course, { action: "preview_archive", examEndedConfirmed: true }, now)).preview!;
        await writer.apply(scope, course, { action: "archive", previewId: preview.id, assetIds: [asset], examEndedConfirmed: true }, now);
        originalUndoPreviewId = (await writer.apply(scope, course, { action: "preview_restore" }, now)).preview!.id;
        await tx`UPDATE opening_exam_sprints SET state=state || '{"privatePrompt":"excluded"}'::jsonb WHERE course_id=${course}`;
        if (excludeExam) {
          excludedExam = await seedCourseExam(tx, scope, course);
          const before = await readOpeningBackupRecords(transactionClient(tx), scope);
          expect(before.tables.opening_sources).toContainEqual(expect.objectContaining({ id: excludedExam.source }));
          expect(before.tables.opening_exam_sprints).toMatchObject([{ pack_snapshot: { requests: [{ input: { sourceId: excludedExam.source } }] } }]);
          for (const name of sprintChildren) expect(before.tables[name], name).toHaveLength(1);
          await backupRows(transactionClient(tx), scope).exclude(excludedExam.source);
        }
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
      if (excludedExam) {
        expect(record.pack_snapshot).toEqual({ format: "course-exam-v1", requests: [] });
        expect(wire.tables.opening_sources).toEqual([]);
        for (const name of sprintChildren) expect(wire.tables[name], name).toEqual([]);
      }
      await createWorkspace(outer);
      const args = { confirmLocalRestore: true as const, currentDeletionJournal: wire.deletionJournal,
        currentMemoryDeletions: wire.memoryDeletions,
        currentLearningState: { workspacePreferences: null, courses: [] } };
      const tampered = { ...wire, tables: { ...wire.tables, opening_exam_sprints: [
        { ...record, state: { ...(record.state as object), privateAnswer: "do not restore" } },
      ] } };
      expect(() => restoreSprintPack(tampered.tables.opening_exam_sprints[0])).toThrow("Private or pending exam request in learner backup");
      expect(await executeOpeningRestoreApply(sql, { ...args, backup: tampered })).toMatchObject({
        ok: false, mutated: false, errors: expect.arrayContaining(["Private or pending exam request in learner backup"]),
      });
      let liveExclusion: Record<string, unknown> | undefined;
      if (excludedExam) {
        expect(await executeOpeningRestoreApply(sql, { ...args, backup: wire })).toMatchObject({
          ok: false, mutated: false, code: "PREFLIGHT_REJECTED", errors: ["backup privacy epoch differs from restore workspace"],
        });
        await outer`UPDATE workspaces SET privacy_epoch=${wire.privacyEpoch} WHERE id=${scope.workspaceId}`;
        expect(await executeOpeningRestoreApply(sql, { ...args, backup: wire })).toMatchObject({
          ok: false, mutated: false, code: "JOURNAL_DRIFT", errors: ["current deletion journal diverged from the backup"],
        });
        // Keep only the independently provisioned deletion mark in the recovery workspace.
        const [mark] = wire.deletionJournal;
        if (mark?.sourceId !== excludedExam.source) throw new Error("Missing source exclusion");
        await outer`INSERT INTO opening_privacy_exclusions(workspace_id,source_id,deleted_at)
          VALUES(${scope.workspaceId},${mark.sourceId},${mark.deletedAt})`;
        [liveExclusion] = await outer`SELECT * FROM opening_privacy_exclusions WHERE workspace_id=${scope.workspaceId}`;
        expect(liveExclusion).toMatchObject({ source_id: excludedExam.source });
        const [archivedExclusion] = wire.tables.opening_privacy_exclusions ?? [];
        for (const patch of [{ unknownField: true }, { deleted_at: "2026-09-26T00:00:00.000Z" }]) {
          const backup = { ...wire, tables: { ...wire.tables, opening_privacy_exclusions: [{ ...(archivedExclusion as object), ...patch }] } };
          expect(await executeOpeningRestoreApply(sql, { ...args, backup })).toMatchObject({
            ok: false, mutated: false, code: "PREFLIGHT_REJECTED",
            errors: ["Privacy exclusion row does not match the backup deletion journal"],
          });
        }
        const reservedSource = randomUUID(), reservation = connectorReservationId(reservedSource);
        await outer`INSERT INTO opening_privacy_exclusions(id,workspace_id,source_id)
          VALUES(${reservation},${scope.workspaceId},${reservedSource})`;
        expect(await executeOpeningRestoreApply(sql, { ...args, backup: wire })).toMatchObject({
          ok: false, mutated: false, code: "TARGET_NOT_EMPTY",
        });
        await outer`DELETE FROM opening_privacy_exclusions WHERE id=${reservation}`;
      }
      const emptyNamespaceCounts = await readOpeningRestoreNamespaceCounts(sql, scope.workspaceId);
      const restored = await executeOpeningRestoreApply(sql, { ...args, emptyNamespaceCounts, backup: wire });
      expect(restored, restored.errors.join(", ")).toMatchObject({ ok: true });
      expect(await outer`SELECT state,pack_snapshot FROM opening_exam_sprints WHERE workspace_id=${scope.workspaceId} AND course_id=${course}`)
        .toEqual([{ state: record.state, pack_snapshot: record.pack_snapshot }]);
      if (excludedExam) {
        expect(await outer`SELECT * FROM opening_privacy_exclusions WHERE workspace_id=${scope.workspaceId}`).toEqual([liveExclusion]);
        for (const name of sprintChildren) {
          const rows = name === "opening_exam_help_receipts"
            ? await outer`SELECT 1 FROM opening_exam_help_receipts WHERE attempt_link_id=${excludedExam.link}`
            : await outer`SELECT 1 FROM ${outer(name)} WHERE sprint_id=${excludedExam.sprintId}`;
          expect(rows, name).toEqual([]);
        }
      }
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

async function seedCourseExam(tx: TransactionSql, scope: OpeningFixture["scope"], course: string) {
  const { workspaceId, ownerUserId } = scope;
  const sql = transactionClient(tx);
  const source = await backupRows(sql, scope).source();
  const [sprint] = await tx`SELECT id FROM opening_exam_sprints WHERE workspace_id=${workspaceId} AND course_id=${course}`;
  const sprintId = String(sprint?.id), link = randomUUID();
  const request = {
    id: randomUUID(), input: { clientKey: randomUUID(), sourceId: source, questionCount: 5 }, sourceVersion: 1,
    sourceTitle: "旧组卷资料", privacyEpoch: 0, createdAt: now().toISOString(), status: "failed",
    proposal: null, activityId: null, modelLabel: null,
  };
  await tx`UPDATE opening_exam_sprints SET pack_snapshot=${tx.json({ format: "course-exam-v1", requests: [request] })}
    WHERE id=${sprintId}`;
  await tx`INSERT INTO opening_exam_bindings(sprint_id,course_id,binding) VALUES(${sprintId},${course},
    ${tx.json({ courseId: course, packSourceId: source, materials: [], skills: [], milestoneId: null, boundAt: now().toISOString() })})`;
  await tx`INSERT INTO opening_exam_papers(id,sprint_id,workspace_id,owner_user_id,course_id,source_id,source_version,
    teacher,year,label,kind,skills,client_key,intent) VALUES(${randomUUID()},${sprintId},${workspaceId},${ownerUserId},${course},${source},1,
    'Teacher',2026,'Paper','sample','[]',${randomUUID()},'{}')`;
  await tx`INSERT INTO opening_exam_reviews(id,sprint_id,workspace_id,owner_user_id,source_item_id,work_source_id,work_source_version,
    reference_source_id,reference_source_version,client_key,intent,status,privacy_epoch)
    VALUES(${randomUUID()},${sprintId},${workspaceId},${ownerUserId},'item-a',${source},1,${source},1,${randomUUID()},'{}','failed',0)`;
  const activity = await insertTestTeachingActivity(sql, scope, course);
  const session = randomUUID(), attempt = randomUUID(), observed = randomUUID();
  // The linked facts have no source IDs of their own, so privacy relies on the sprint cascade.
  await tx`INSERT INTO opening_learning_sessions(id,workspace_id,owner_user_id,course_id,activity_id,skill_label)
    VALUES(${session},${workspaceId},${ownerUserId},${course},${activity},'极限')`;
  await tx`INSERT INTO opening_learning_attempts(id,workspace_id,owner_user_id,session_id,course_id,activity_id,skill_label,
    client_key,create_intent,history_revision) VALUES(${attempt},${workspaceId},${ownerUserId},${session},${course},${activity},'极限',${attempt},'{}',0)`;
  await tx`INSERT INTO opening_learning_observations(id,workspace_id,owner_user_id,session_id,course_id,activity_id,skill_label,
    answer,outcome,assistance,client_key,verdict_source,workspace_history_revision)
    VALUES(${observed},${workspaceId},${ownerUserId},${session},${course},${activity},'极限','answer','unverified','unknown',${observed},'unknown',0)`;
  await tx`INSERT INTO opening_exam_attempt_links(id,sprint_id,exam_attempt_id,learning_attempt_id,node_id,requirement_key,
    first_family_exposure,observation_id,publication) VALUES(${link},${sprintId},'attempt-a',${attempt},${randomUUID()},'limits',false,${observed},'published')`;
  await tx`INSERT INTO opening_exam_source_observations(sprint_id,source_record_id,skill_ids,observation_id)
    VALUES(${sprintId},'record-a',ARRAY['skill-a'],${observed})`;
  await tx`INSERT INTO opening_exam_source_mappings(sprint_id,source_item_id,skill_ids)
    VALUES(${sprintId},'item-a',ARRAY['skill-a'])`;
  await tx`INSERT INTO opening_exam_help_receipts(id,attempt_link_id,kind,delivered_at,history_revision,workspace_history_revision)
    VALUES(${randomUUID()},${link},'hint',now(),0,0)`;
  return { source, sprintId, link };
}

function transactionClient(tx: TransactionSql): Sql {
  return new Proxy(tx, { get(target, property, receiver) {
    if (property !== "begin") return Reflect.get(target, property, receiver);
    return (...args: unknown[]) => target.savepoint(args.at(-1) as (nested: TransactionSql) => Promise<unknown>);
  } }) as unknown as Sql;
}
