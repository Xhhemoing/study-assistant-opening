import type { Sql } from "postgres";
import { expect, it, vi } from "vitest";
import { finishCapture } from "./retell-task";

vi.mock("@aistudy/database", async importOriginal => ({
  ...await importOriginal<typeof import("@aistudy/database")>(), lockWorkspaceLearningHistory: vi.fn(),
}));

const sourceId = "8eedacc6-7ef4-4f77-8f51-ec76b9520f18";
const scope = { workspaceId: "db3cdb6b-2e89-420a-8307-1ca6aa96675f", ownerUserId: "b96f7ec5-777d-4dd8-a6cb-2e7c701406ce" };
const tomorrow = new Date("2026-11-01T07:00:00Z");

function transaction(active: boolean, openEnded: boolean, lastDeadlineAt: Date | null) {
  let stored: { id: unknown; client_key: unknown; course_id: unknown; origin: unknown; not_before: unknown; created_at: Date } | undefined;
  const windows = vi.fn(() => [{ active, open_ended: active ? openEnded : null, last_deadline_at: lastDeadlineAt, tomorrow }]);
  const holds = vi.fn(() => [{ open_ended: active ? openEnded : false, end_at: lastDeadlineAt }]);
  const writes = vi.fn((values: unknown[]) => {
    const [id, , , course_id, , origin, client_key, not_before] = values;
    stored = { id, course_id, origin, client_key, not_before, created_at: new Date("2026-10-31T12:00:00Z") };
    return [];
  });
  const query = vi.fn(async (sql: TemplateStringsArray, ...values: unknown[]) => {
    const text = sql.join("?");
    if (text.includes("INSERT INTO course_asset_memberships")) return [];
    if (text.includes("FROM courses")) return [{ id: values[0] }];
    if (text.includes("SELECT id, client_key")) return stored ? [stored] : [];
    if (text.includes("FROM workspace_preferences")) return [{ zone: "America/Los_Angeles" }];
    if (text.includes("FROM opening_sources")) return [{ id: sourceId }];
    if (text.includes("FROM opening_retest_activities") && text.includes("AS tomorrow")) return windows();
    if (text.includes("FROM opening_retest_activities")) return holds();
    if (text.includes("UPDATE opening_tasks SET client_key=NULL")) return [];
    if (text.includes("INSERT INTO opening_tasks")) return writes(values);
    throw new Error("Unexpected scheduling query: " + text);
  });
  const sql = { begin: (fn: (tx: typeof query) => unknown) => fn(query) } as unknown as Sql;
  return { sql, writes, windows, holds, query };
}

it.each([
  [false, false, null, tomorrow.toISOString()],
  [true, true, null, null],
  [true, false, new Date("2026-10-20T00:00Z"), tomorrow.toISOString()],
  [true, false, new Date("2026-11-03T11:32:51.765Z"), "2026-11-03T11:32:52.765Z"],
] as const)("persists origin='agent' and guarded start, holding open-ended retests without a premature timestamp (%#)", async (active, openEnded, deadlineAt, expectedIso) => {
  const db = transaction(active, openEnded, deadlineAt);
  const input = { sourceId, scheduleNextDayRetell: true, title: "导数" };
  const expectedNotBefore = expectedIso ? new Date(expectedIso) : null;
  const first = await finishCapture(db.sql, scope, input);
  expect(first).toEqual({ taskId: sourceId, replayed: false, notBefore: expectedNotBefore, deferredBehindActiveRetest: active });
  expect(await finishCapture(db.sql, scope, input)).toEqual({ ...first, replayed: true });
  expect(db.writes).toHaveBeenCalledTimes(1);
  expect(db.windows).toHaveBeenCalledTimes(1);
  expect(db.writes.mock.calls[0]![0][5]).toBe("agent");
  if (active) expect(db.writes.mock.calls[0]![0][4]).not.toContain(input.title);
  const windowQuery = db.query.mock.calls.find(([parts]) => parts.join("").includes("AS tomorrow"));
  expect(windowQuery?.slice(1)).toEqual(["America/Los_Angeles", "America/Los_Angeles",
    scope.workspaceId, scope.ownerUserId, null, null]);
});

it("scopes the retest window to the requested course and rejects rebinding a replay", async () => {
  const db = transaction(true, false, tomorrow);
  const input = { sourceId, scheduleNextDayRetell: true, title: "复述", timeZone: "UTC", courseId: "9a445539-4069-40ea-a981-eeafc28b6553" };
  await finishCapture(db.sql, scope, input);
  const windowQuery = db.query.mock.calls.find(([parts]) => parts.join("").includes("AS tomorrow"));
  expect(windowQuery?.slice(1)).toEqual(["UTC", "UTC", scope.workspaceId, scope.ownerUserId, input.courseId, input.courseId]);
  const membershipQuery = db.query.mock.calls.find(([parts]) => parts.join("").includes("course_asset_memberships") && parts.join("").includes("INSERT INTO"));
  expect(membershipQuery?.[0].join("")).toContain("'teaching'");
  await expect(finishCapture(db.sql, scope, { ...input, courseId: null })).rejects.toMatchObject({ status: 409 });
  expect(db.writes).toHaveBeenCalledTimes(1);
});
