import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, expect, it } from "vitest";
import { readOpeningUsageFunnel } from "@aistudy/database";
import { backupRows } from "./opening-backup-records-fixture";
import { createOpeningFixture, insertTestTeachingActivity, type OpeningFixture } from "./opening-fixture";
import { matrixAttemptFixture } from "./opening-matrix-attempt-fixture";

let fixture: OpeningFixture;
beforeEach(async () => { fixture = await createOpeningFixture(); });
afterEach(async () => { await fixture?.close(); });

const now = new Date("2026-10-16T16:00:00.000Z");
const inWindow = new Date("2026-10-12T12:00:00.000Z");
const outOfWindow = new Date("2026-09-20T12:00:00.000Z");

it("aggregates in-window cohorts while excluding out-of-window and foreign-workspace rows", async () => {
  const { sql, scope, otherScope } = fixture;
  const own = backupRows(sql, scope);
  const foreign = backupRows(sql, otherScope);

  // Sources: 2 in-window ready, 1 in-window failed, 1 in-window pending (excluded), 1 old ready (excluded), 1 foreign ready (excluded).
  const readyA = await own.source("uploaded");
  const readyB = await own.source("uploaded");
  const failedA = await own.source("uploaded");
  const pendingA = await own.source("pending");
  const oldReady = await own.source("uploaded");
  const foreignReady = await foreign.source("uploaded");
  await sql`UPDATE opening_sources SET parse_state='ready', created_at=${inWindow} WHERE id = ANY(${[readyA, readyB, pendingA, foreignReady]}::uuid[])`;
  await sql`UPDATE opening_sources SET parse_state='failed', created_at=${inWindow} WHERE id=${failedA}`;
  await sql`UPDATE opening_sources SET parse_state='ready', created_at=${outOfWindow} WHERE id=${oldReady}`;

  // Conversations & turns: 2 active in-window conversations (3 user, 1 assistant), plus 1 old and 1 foreign.
  const convA = await own.conversation();
  const convB = await own.conversation();
  const convOld = await own.conversation();
  const convForeign = await foreign.conversation();
  const tUserA1 = await own.turn(convA, []);
  const tUserA2 = await own.turn(convA, []);
  const tAssistantA = await own.turn(convA, []);
  const tUserB = await own.turn(convB, []);
  const tOld = await own.turn(convOld, []);
  const tForeign = await foreign.turn(convForeign, []);
  await sql`UPDATE opening_turns SET role='user', created_at=${inWindow} WHERE id = ANY(${[tUserA1, tUserA2, tUserB, tForeign]}::uuid[])`;
  await sql`UPDATE opening_turns SET role='assistant', created_at=${inWindow} WHERE id=${tAssistantA}`;
  await sql`UPDATE opening_turns SET role='user', created_at=${outOfWindow} WHERE id=${tOld}`;

  // Teaching activities: 1 completed + 1 active in window, plus 1 old and 1 foreign.
  const ownCourse = randomUUID();
  const foreignCourse = randomUUID();
  const actCompleted = await insertTestTeachingActivity(sql, scope, ownCourse);
  const actActive = await insertTestTeachingActivity(sql, scope, ownCourse);
  const actOld = await insertTestTeachingActivity(sql, scope, ownCourse);
  const actForeign = await insertTestTeachingActivity(sql, otherScope, foreignCourse);
  await sql`UPDATE opening_teaching_activities SET status='completed', created_at=${inWindow} WHERE id = ANY(${[actCompleted, actForeign]}::uuid[])`;
  await sql`UPDATE opening_teaching_activities SET status='active', created_at=${inWindow} WHERE id=${actActive}`;
  await sql`UPDATE opening_teaching_activities SET status='completed', created_at=${outOfWindow} WHERE id=${actOld}`;

  // Jobs: 2 succeeded, 1 failed, 1 queued, 1 outcome_unknown in window, plus 1 old and 1 foreign.
  for (const [state, createdAt, owner] of [
    ["succeeded", inWindow, scope],
    ["succeeded", inWindow, scope],
    ["failed", inWindow, scope],
    ["queued", inWindow, scope],
    ["outcome_unknown", inWindow, scope],
    ["succeeded", outOfWindow, scope],
    ["succeeded", inWindow, otherScope],
  ] as const) {
    await sql`INSERT INTO opening_jobs(id,workspace_id,owner_user_id,key,kind,payload,state,created_at)
      VALUES(${randomUUID()},${owner.workspaceId},${owner.ownerUserId},${randomUUID()},'tutor','{}',${state},${createdAt})`;
  }

  const report = await readOpeningUsageFunnel(sql, scope, { days: 7, now });
  expect(report.sources).toEqual({ uploaded: 3, ready: 2, failed: 1 });
  expect(report.conversations).toEqual({ active: 2 });
  expect(report.turns).toEqual({ user: 3, assistant: 1 });
  expect(report.activities).toEqual({ created: 2, completed: 1 });
  expect(report.observations).toEqual({ submissions: 0, verifiedCorrect: 0, unverified: 0 });
  expect(report.jobs).toEqual({ queued: 1, running: 0, succeeded: 2, failed: 1, cancelled: 0, outcome_unknown: 1 });
  expect(report.derived).toEqual({
    sourceReadyRate: 2 / 3,
    activityCompletionRate: 0.5,
    verifiedCorrectRate: null,
    jobSuccessRate: 0.4,
  });

  await expect(readOpeningUsageFunnel(sql, { ...scope, ownerUserId: otherScope.ownerUserId }, { days: 7, now }))
    .rejects.toMatchObject({ code: "NOT_FOUND" });
});

it("evaluates live deterministic verdicts even when eligibility cache rows are absent and excludes privacy-excluded observations", async () => {
  const { sql, scope } = fixture;
  const course = await matrixAttemptFixture(fixture);
  await course.submit(await course.start(), { answer: "[2,3]" });
  await course.submit(await course.start(), { answer: "[3,2]" });

  // Simulate eligibility projection invalidation (e.g. after a later hint deletes cached rows).
  await sql`DELETE FROM opening_learning_eligibility WHERE workspace_id=${scope.workspaceId}`;

  const clock = new Date(Date.now() + 1_000);
  const report = await readOpeningUsageFunnel(sql, scope, { days: 7, now: clock });
  expect(report.observations).toEqual({ submissions: 2, verifiedCorrect: 1, unverified: 0 });
  expect(report.derived.verifiedCorrectRate).toBe(0.5);
  // Read-only snapshot must not write back to opening_learning_eligibility.
  expect(await sql`SELECT 1 FROM opening_learning_eligibility WHERE workspace_id=${scope.workspaceId}`).toEqual([]);

  // Privacy-excluded source removes its observations before counting submissions, unverified, and rate.
  await sql`INSERT INTO opening_privacy_exclusions(workspace_id,source_id) VALUES(${scope.workspaceId},${course.sourceId})`;
  const afterExclusion = await readOpeningUsageFunnel(sql, scope, { days: 7, now: clock });
  expect(afterExclusion.observations).toEqual({ submissions: 0, verifiedCorrect: 0, unverified: 0 });
  expect(afterExclusion.derived.verifiedCorrectRate).toBeNull();
});
