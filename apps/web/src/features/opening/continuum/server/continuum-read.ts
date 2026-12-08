import type { Scope, TeachingActivity } from "@aistudy/contracts";
import type { Sql, TransactionSql } from "postgres";
import type { ContinuumActivitySummary, ContinuumSourceSummary } from "../types";
import { CONTINUUM_WORKSPACE_STATE_KEY, continuumWorkspaceStateSchema } from "../types";

export type CourseRow = { id: string; title: string; slug: string; description: string; updated_at: Date };

export function projectCourse(row: CourseRow) {
  return { id: row.id, title: row.title, slug: row.slug, description: row.description, updatedAt: row.updated_at.toISOString() };
}

export async function readWorkspaceStudyTimes(sql: Sql, scope: Scope, courseId: string | null = null) {
  // Use performance time from the original observation, so corrections never appear as new studying.
  return sql<{ course_id: string | null; last_studied_at: Date }[]>`
    SELECT course_id, max(studied_at) AS last_studied_at
    FROM (
      SELECT course_id, COALESCE(submitted_at, started_at) AS studied_at
      FROM opening_learning_attempts
      WHERE workspace_id = ${scope.workspaceId} AND owner_user_id = ${scope.ownerUserId}
        AND (${courseId}::uuid IS NULL OR course_id = ${courseId})
      UNION ALL
      SELECT root.course_id, COALESCE(root.submitted_at, root.occurred_at)
      FROM opening_learning_observations root
      JOIN opening_learning_observations head ON head.id = COALESCE(root.effective_head_id, root.id)
        AND head.workspace_id = root.workspace_id AND head.owner_user_id = root.owner_user_id
      WHERE root.workspace_id = ${scope.workspaceId} AND root.owner_user_id = ${scope.ownerUserId}
        AND COALESCE(root.root_observation_id, root.id) = root.id
        AND COALESCE(head.revision_kind, 'original') <> 'retract'
        AND (${courseId}::uuid IS NULL OR root.course_id = ${courseId})
    ) study_events
    GROUP BY course_id`;
}

export async function readContinuumState(sql: Sql | TransactionSql, scope: Scope, courseId: string) {
  const [property] = await sql<{ value: unknown }[]>`
    SELECT value FROM library_properties
    WHERE workspace_id = ${scope.workspaceId} AND subject_type = 'document' AND subject_id = ${courseId}
      AND key = ${CONTINUUM_WORKSPACE_STATE_KEY}`;
  const state = continuumWorkspaceStateSchema.safeParse(property?.value);
  return state.success ? state.data : continuumWorkspaceStateSchema.parse({});
}

function readableSourceMemberships(sql: Sql, scope: Scope, includeChunks = false) {
  return sql`
    FROM course_asset_memberships m
    JOIN opening_sources s ON s.id = m.asset_id AND s.workspace_id = m.workspace_id
    ${includeChunks ? sql`
      LEFT JOIN LATERAL (
        SELECT count(*)::int AS chunk_count FROM opening_source_chunks ch
        WHERE ch.source_id = s.id AND ch.source_version = s.version
      ) chunks ON true` : sql``}
    WHERE m.workspace_id = ${scope.workspaceId} AND m.asset_type = 'source'
      AND NOT EXISTS (
        SELECT 1 FROM opening_privacy_exclusions e WHERE e.workspace_id = s.workspace_id AND e.source_id = s.id
      )`;
}

export async function readCourseSourceCounts(sql: Sql, scope: Scope) {
  const rows = await sql<{ course_id: string; source_count: number }[]>`
    SELECT m.course_id, count(*)::int AS source_count
    ${readableSourceMemberships(sql, scope)}
    GROUP BY m.course_id`;
  return new Map(rows.map(row => [row.course_id, row.source_count]));
}

function mediaKind(mime: string): ContinuumSourceSummary["mediaKind"] {
  const type = mime.toLowerCase().split(";")[0]?.trim();
  if (type === "application/pdf") return "pdf";
  if (type?.startsWith("video/")) return "video";
  if (type?.startsWith("audio/")) return "audio";
  if (type?.startsWith("image/")) return "image";
  if (type?.startsWith("text/")) return "text";
  return "other";
}

type SourceRow = {
  id: string; name: string; mime: string; bytes: number; version: number; upload_state: string;
  parse_state: string; purpose: ContinuumSourceSummary["purpose"]; chunk_count: number; updated_at: Date;
};

export async function readCourseSources(sql: Sql, scope: Scope, courseId: string): Promise<ContinuumSourceSummary[]> {
  const rows = await sql<SourceRow[]>`
    SELECT s.id, s.name, s.mime, s.bytes, s.version, s.upload_state, s.parse_state, m.purpose, s.updated_at, chunks.chunk_count
    ${readableSourceMemberships(sql, scope, true)}
      AND m.course_id = ${courseId}
    ORDER BY m.sort_order ASC, m.created_at ASC, s.id ASC`;
  return rows.map(row => ({
    id: row.id, name: row.name, mime: row.mime, bytes: row.bytes, version: row.version, uploadState: row.upload_state,
    parseState: row.parse_state, purpose: row.purpose, chunkCount: row.chunk_count, mediaKind: mediaKind(row.mime),
    updatedAt: row.updated_at.toISOString(),
  }));
}

export function activityTitle(activity: TeachingActivity): string {
  return activity.intentSummary.split("\n")[0]!.trim().slice(0, 120) || "自主学习";
}

type ActivityItemRow = {
  activity_id: string; id: string | null; problem_id: string | null; teaching_block_id: string | null; source_id: string | null;
  physical_page: number | null; stem_snapshot: string | null; artifact_kind: string | null; skill_label: string | null;
};

export async function readActivitySummaries(
  sql: Sql, scope: Scope, courseId: string, activities: TeachingActivity[],
): Promise<ContinuumActivitySummary[]> {
  if (!activities.length) return [];
  const items = await sql<ActivityItemRow[]>`
    SELECT a.id AS activity_id, item.id, item.problem_id, item.teaching_block_id, item.source_id, item.physical_page,
      item.stem_snapshot, item.artifact_kind, attempt.skill_label
    FROM opening_teaching_activities a
    LEFT JOIN LATERAL (
      SELECT l.item_version_id, l.started_at
      FROM opening_learning_attempts l
      WHERE l.workspace_id = a.workspace_id AND l.owner_user_id = a.owner_user_id
        AND l.course_id = a.course_id AND l.activity_id = a.id AND l.item_version_id IS NOT NULL
      ORDER BY l.started_at DESC, l.id DESC
      LIMIT 1
    ) latest_use ON true
    -- An attempt can reuse the immutable version originally created in another activity.
    LEFT JOIN LATERAL (
      SELECT i.id, i.problem_id, i.teaching_block_id, i.source_id, i.physical_page, i.stem_snapshot, i.artifact_kind
      FROM opening_learning_item_versions i
      WHERE i.workspace_id = a.workspace_id AND i.owner_user_id = a.owner_user_id
        AND i.course_id = a.course_id AND (i.activity_id = a.id OR i.id = latest_use.item_version_id)
      ORDER BY CASE WHEN i.id = latest_use.item_version_id THEN GREATEST(i.created_at, latest_use.started_at)
        ELSE i.created_at END DESC, i.id DESC
      LIMIT 1
    ) item ON item.source_id IS NULL OR EXISTS (
      SELECT 1 FROM opening_sources s
      WHERE s.id = item.source_id AND s.workspace_id = a.workspace_id
        AND NOT EXISTS (SELECT 1 FROM opening_privacy_exclusions e
          WHERE e.workspace_id = s.workspace_id AND e.source_id = s.id)
    )
    LEFT JOIN LATERAL (
      SELECT l.skill_label FROM opening_learning_attempts l
      WHERE l.workspace_id = a.workspace_id AND l.owner_user_id = a.owner_user_id
        AND l.course_id = a.course_id AND l.activity_id = a.id
        AND l.item_version_id IS NOT DISTINCT FROM item.id
      ORDER BY l.started_at DESC, l.id DESC
      LIMIT 1
    ) attempt ON true
    WHERE a.workspace_id = ${scope.workspaceId} AND a.owner_user_id = ${scope.ownerUserId}
      AND a.course_id = ${courseId} AND a.id = ANY(${activities.map(({ id }) => id)}::uuid[])`;
  const byActivity = new Map(items.map(item => [item.activity_id, item]));
  return activities.map(activity => {
    const item = byActivity.get(activity.id);
    return {
      id: activity.id, title: activityTitle(activity), status: activity.status, updatedAt: activity.updatedAt,
      skillLabel: item?.skill_label ?? activity.learnerFocus?.skillLabel ?? null,
      itemVersionId: item?.id ?? null, problemId: item?.problem_id ?? null,
      teachingBlockId: item?.teaching_block_id ?? null,
      contentVersion: activity.contentVersion > 0 ? activity.contentVersion : null,
      sourceId: item?.source_id ?? null,
      physicalPage: item?.physical_page ?? null, stemSnapshot: item?.stem_snapshot ?? null, artifactKind: item?.artifact_kind ?? null,
    };
  });
}
