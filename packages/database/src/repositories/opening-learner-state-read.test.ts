import type { TransactionSql } from "postgres";
import { expect, it, vi } from "vitest";
import { readOpeningLearnerState } from "./opening-learner-state-read";

it("projects already delivered help before submission without adding an answer or changing legacy statistics", async () => {
  const scope = { workspaceId: "workspace", ownerUserId: "learner" };
  const courseId = "course";
  const tx = vi.fn((statement: TemplateStringsArray, ...args: unknown[]) => {
    const sql = statement.join("?");
    if (sql.includes("clock_timestamp")) return [{ id: scope.workspaceId, data_as_of: new Date("2026-10-26") }];
    if (sql.startsWith("SELECT id FROM courses")) return [{ id: courseId }];
    if (sql.includes("FROM opening_help_exposures h")) {
      expect(args).toEqual([scope.workspaceId, scope.ownerUserId, expect.any(Array)]);
      return [{ course_id: courseId, requirement_key: "span", skill_label: "线性组合",
        delivered_at: new Date("2026-10-25T01:00:00Z"), materials_updated: true }];
    }
    return [];
  });
  const state = await readOpeningLearnerState(tx as unknown as TransactionSql, scope, { courseId });
  expect(state.factBadges).toEqual([{ courseId, requirementKey: "span", skillLabel: "线性组合", badge: "practiced",
    reminders: { reviewDue: false, materialsUpdated: true }, receipt: [
      { kind: "hint", at: "2026-10-25T01:00:00.000Z" }, { kind: "independent_unconfirmed" },
    ] }]);
  expect(state.features).toEqual([]);
  expect(state.summary).toEqual([]);
  expect(state.display.counts).toEqual({ independent: 0, hinted: 0, retest: 0, insufficient: 0 });
});
