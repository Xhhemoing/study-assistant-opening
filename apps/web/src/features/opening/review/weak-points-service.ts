import "server-only";
import type { Scope } from "@aistudy/contracts";
import { readOpeningConfidentObservationIds } from "@aistudy/database";
import type { Sql } from "postgres";
import { buildWeakPoints, type WeakPointsRead } from "./weak-points-model";

type Dependencies = {
  readState: (scope: Scope) => Promise<WeakPointsRead>;
  listCourses: (scope: Scope) => Promise<readonly { id: string; title: string; archivedAt?: Date | string | null }[]>;
  readConfidentObservationIds?: (scope: Scope, observationIds: readonly string[]) => Promise<ReadonlySet<string>>;
};

export function readConfidentObservationIdsFromDb(
  sql: Sql,
  scope: Scope,
  observationIds: readonly string[],
): Promise<Set<string>> {
  return readOpeningConfidentObservationIds(sql, scope, observationIds);
}

/** Scope and qualification stay with the existing learner-state and course readers. */
export function createWeakPointsReadService(deps: Dependencies) {
  return { async read(scope: Scope) {
    const [state, courses] = await Promise.all([deps.readState(scope), deps.listCourses(scope)]);
    const visibleCourses = new Map(courses.filter(course => !course.archivedAt).map(course => [course.id, course.title]));
    const incorrectIds = state.features
      .filter(feature => feature.eligibility.verifiedCorrect === "no" && visibleCourses.has(feature.courseId))
      .map(feature => feature.observationId);
    const confidentIds = deps.readConfidentObservationIds && incorrectIds.length
      ? await deps.readConfidentObservationIds(scope, incorrectIds)
      : undefined;
    // Completeness describes the full qualified read, before the current-course filter.
    const summary = buildWeakPoints(state, visibleCourses, confidentIds);
    return { ...summary, points: summary.points.filter(point => visibleCourses.has(point.courseId)) };
  } };
}
