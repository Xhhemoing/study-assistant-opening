import "server-only";
import type { Sql } from "postgres";
import type { Scope } from "@aistudy/contracts";
import { createOpeningAdaptivePrefsRepository, createOpeningCourseExamRepository, createOpeningLearningRepository, createOpeningPlanningSettingsRepository, createOpeningPlansRepository, readOpeningCourseRoute, readOpeningSprintBudgetConstraints } from "@aistudy/database";
import { createSprintBudgetService, createSprintChecklistService } from "./sprint-budget-service";
import type { SprintPlanCommand } from "./sprint-close";

export function getSprintBudgetService(sql: Sql) {
  return { read: (scope: Parameters<ReturnType<typeof createSprintBudgetService>["read"]>[0], courseId: string) =>
    sql.begin("isolation level repeatable read read only", async tx => {
      const db = tx as unknown as Sql;
      const plans = createOpeningPlansRepository(db);
      return createSprintBudgetService({
        assertCourse: (owned, id) => createOpeningLearningRepository(db).assertOwnedCourse(owned, id),
        preferences: owned => createOpeningAdaptivePrefsRepository(db).get(owned),
        settings: owned => createOpeningPlanningSettingsRepository(db).get(owned),
        tasks: owned => plans.listTasks(owned),
        timetable: owned => plans.listTimetable(owned),
        constraints: (owned, input) => readOpeningSprintBudgetConstraints(db, owned, input),
      }).read(scope, courseId);
    }),
  };
}

export function getSprintChecklistService(sql: Sql, clock = () => new Date()) {
  const repository = createOpeningCourseExamRepository(sql).sprintPlan;
  return {
    read: (scope: Scope, courseId: string) => sql.begin("isolation level repeatable read read only", tx => {
      const db = tx as unknown as Sql;
      return createSprintChecklistService({
        assertCourse: (owned, id) => createOpeningLearningRepository(db).assertOwnedCourse(owned, id),
        preferences: owned => createOpeningAdaptivePrefsRepository(db).get(owned),
        settings: owned => createOpeningPlanningSettingsRepository(db).get(owned),
        tasks: owned => createOpeningPlansRepository(db).listTasks(owned),
        requirements: async (owned, id) => (await readOpeningCourseRoute(db, owned, id)).requirements,
        plan: (owned, id) => repository.read(tx, owned, id),
        windowBlocks: (owned, taskIds, now, end) => repository.readWindowBlocks(tx, owned, taskIds, now, end),
      }, clock)(scope, courseId);
    }),
    apply: (scope: Scope, courseId: string, command: SprintPlanCommand) => repository.apply(scope, courseId, command, clock),
  };
}
