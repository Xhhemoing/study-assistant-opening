import "server-only";
import { uuidSchema, type Scope, type TeachingActivity } from "@aistudy/contracts";
import { createOpeningTeachingActivitiesRepository } from "@aistudy/database";
import type { Sql, TransactionSql } from "postgres";
import { ApiError } from "../../../auth/service";
import { createOpeningKnowledgeService } from "../../knowledge/service";
import {
  CONTINUUM_WORKSPACE_STATE_KEY, continuumWorkspaceStatePatchSchema,
  type ContinuumCourseAssembly, type ContinuumNodeSummary, type ContinuumWorkspaceBootstrap, type ContinuumWorkspaceState,
} from "../types";
import { countContinuumMastery, readContinuumNodes } from "./continuum-mastery";
import {
  activityTitle, projectCourse, readActivitySummaries, readContinuumState, readCourseSourceCounts,
  readCourseSources, readWorkspaceStudyTimes, type CourseRow,
} from "./continuum-read";

const DAY_MS = 86_400_000;

async function requireOwnedCourse(db: Sql | TransactionSql, scope: Scope, courseId: string, lock = false) {
  const [course] = await db<CourseRow[]>`
    SELECT c.id, c.title, c.slug, c.description, c.updated_at
    FROM courses c JOIN workspaces w ON w.id = c.workspace_id
    WHERE c.id = ${courseId} AND c.workspace_id = ${scope.workspaceId} AND w.owner_user_id = ${scope.ownerUserId}
      AND c.archived_at IS NULL
    ${lock ? db`FOR NO KEY UPDATE OF c` : db``}`;
  if (!course) throw new ApiError("NOT_FOUND", "课程不存在。", 404);
  return course;
}

function readResume(
  course: ReturnType<typeof projectCourse>, nodes: ContinuumNodeSummary[],
  state: ContinuumWorkspaceState, activity: TeachingActivity | undefined,
): ContinuumWorkspaceBootstrap["recentResume"] {
  const nodeId = nodes.find(node => node.id === state.lastNodeId)?.id ?? null;
  const statePosition = nodeId || (state.lastNodeId == null && state.lastScale !== undefined) ? state.updatedAt : undefined;
  const updatedAt = [statePosition, activity?.updatedAt].filter((time): time is string => Boolean(time)).sort().at(-1);
  if (!updatedAt) return null;
  return {
    courseId: course.id, courseTitle: course.title,
    activityId: activity?.id ?? null, activityTitle: activity ? activityTitle(activity) : null,
    nodeId, scale: statePosition === updatedAt ? state.lastScale ?? (nodeId ? 4 : 2) : 5, updatedAt,
  };
}

export function createContinuumService(sql: Sql) {
  const knowledge = createOpeningKnowledgeService(sql);
  const activities = createOpeningTeachingActivitiesRepository(sql);

  async function readKnowledge(scope: Scope, courseId: string) {
    // An unbuilt course is returned by the knowledge service as an empty version-zero snapshot.
    const { snapshot } = await knowledge.get(scope, courseId);
    return { snapshot, nodes: await readContinuumNodes(sql, scope, snapshot) };
  }

  return {
    async getWorkspaceBootstrap(scope: Scope): Promise<ContinuumWorkspaceBootstrap> {
      const [rows, sourceCounts, studyTimes, [due], ownedActivities] = await Promise.all([
        sql<CourseRow[]>`
          SELECT c.id, c.title, c.slug, c.description, c.updated_at
          FROM courses c JOIN workspaces w ON w.id = c.workspace_id
          WHERE c.workspace_id = ${scope.workspaceId} AND w.owner_user_id = ${scope.ownerUserId}
            AND c.archived_at IS NULL
          ORDER BY c.updated_at DESC, c.id ASC`,
        readCourseSourceCounts(sql, scope),
        readWorkspaceStudyTimes(sql, scope),
        sql<{ due_count: number }[]>`
          SELECT count(*)::int AS due_count
          FROM card_review_states crs
          JOIN cards c ON c.id = crs.card_id AND c.workspace_id = crs.workspace_id
          WHERE crs.workspace_id = ${scope.workspaceId} AND crs.owner_user_id = ${scope.ownerUserId}
            AND crs.due_at <= now()
            AND c.archived = false AND c.auto_paused = false AND c.exclude_from_assessment = false
            AND (c.paused_until IS NULL OR c.paused_until <= now())`,
        activities.listByOwner(scope),
      ]);

      const studyByCourse = new Map(studyTimes.map(row => [row.course_id, row.last_studied_at.toISOString()]));
      const lastStudiedAt = [...studyByCourse.values()].sort().at(-1) ?? null;
      const daysSinceLastStudy = lastStudiedAt === null ? null
        : Math.max(0, Math.floor((Date.now() - Date.parse(lastStudiedAt)) / DAY_MS));
      const dueReviewCount = due?.due_count ?? 0;
      const latestActivityByCourse = new Map<string, TeachingActivity>();
      for (const activity of ownedActivities) {
        if (!activity.courseId || activity.staticLessonUnavailable || !["active", "paused"].includes(activity.status)) continue;
        if (!latestActivityByCourse.has(activity.courseId)) latestActivityByCourse.set(activity.courseId, activity);
      }

      let recentResume: ContinuumWorkspaceBootstrap["recentResume"] = null;
      const cards = await Promise.all(rows.map(async row => {
        const course = projectCourse(row);
        const [{ nodes }, state] = await Promise.all([readKnowledge(scope, row.id), readContinuumState(sql, scope, row.id)]);
        const resume = readResume(course, nodes, state, latestActivityByCourse.get(row.id));
        return {
          card: {
            ...course, lastStudiedAt: studyByCourse.get(row.id) ?? null, sourceCount: sourceCounts.get(row.id) ?? 0,
            nodeCount: nodes.length, masteryCounts: countContinuumMastery(nodes), resumeActivityId: resume?.activityId ?? null,
            resumeActivityTitle: resume?.activityTitle ?? null, resumeNodeId: resume?.nodeId ?? null,
          },
          resume,
        };
      }));
      for (const { resume } of cards) {
        if (resume && (!recentResume || resume.updatedAt > recentResume.updatedAt)) recentResume = resume;
      }
      return {
        courses: cards.map(({ card }) => card), dueReviewCount, lastStudiedAt, daysSinceLastStudy, recentResume,
        reunionNeeded: (daysSinceLastStudy !== null && daysSinceLastStudy >= 7) || dueReviewCount >= 40,
      };
    },

    async getCourseAssembly(scope: Scope, courseIdRaw: string): Promise<ContinuumCourseAssembly> {
      const courseId = uuidSchema.parse(courseIdRaw);
      const course = projectCourse(await requireOwnedCourse(sql, scope, courseId));
      const [{ snapshot, nodes }, sources, summaries, state, [study]] = await Promise.all([
        readKnowledge(scope, courseId),
        readCourseSources(sql, scope, courseId),
        activities.listByOwner(scope).then(rows => readActivitySummaries(sql, scope, courseId, rows.filter(row => row.courseId === courseId))),
        readContinuumState(sql, scope, courseId),
        readWorkspaceStudyTimes(sql, scope, courseId),
      ]);
      const confirmedCount = nodes.filter(node => node.status === "supported").length;
      const unconfirmedCount = nodes.length - confirmedCount;
      return {
        course,
        knowledge: {
          version: snapshot.version, confirmedCount, unconfirmedCount,
          hasUnconfirmedGraph: unconfirmedCount > 0 || snapshot.edges.some(edge => edge.status !== "supported"),
          nodes, edges: snapshot.edges.map(({ from, to, kind, status }) => ({ from, to, kind, status })),
        },
        sources, activities: summaries, state, masteryCounts: countContinuumMastery(nodes),
        lastActivityAt: [summaries[0]?.updatedAt, study?.last_studied_at.toISOString()]
          .filter((time): time is string => Boolean(time)).sort().at(-1) ?? null,
      };
    },

    async patchCourseState(scope: Scope, courseIdRaw: string, rawBody: unknown): Promise<ContinuumWorkspaceState> {
      const courseId = uuidSchema.parse(courseIdRaw);
      return sql.begin(async tx => {
        // Lock the owning row before reading the property, including the first write from either device.
        await requireOwnedCourse(tx, scope, courseId, true);
        const patch = continuumWorkspaceStatePatchSchema.parse(rawBody);
        const current = await readContinuumState(tx, scope, courseId);
        const updatedAt = new Date().toISOString();
        const state: ContinuumWorkspaceState = {
          ...current, ...patch,
          notesByNode: { ...current.notesByNode, ...patch.notesByNode },
          readHorizonBySource: { ...current.readHorizonBySource, ...patch.readHorizonBySource },
          updatedAt,
        };
        await tx`
          INSERT INTO library_properties (workspace_id, subject_type, subject_id, key, value_type, value, updated_at)
          VALUES (${scope.workspaceId}, 'document', ${courseId}, ${CONTINUUM_WORKSPACE_STATE_KEY}, 'json', ${tx.json(state)}, ${updatedAt})
          ON CONFLICT (workspace_id, subject_type, subject_id, key)
          DO UPDATE SET value_type = EXCLUDED.value_type, value = EXCLUDED.value, updated_at = EXCLUDED.updated_at`;
        return state;
      });
    },
  };
}
