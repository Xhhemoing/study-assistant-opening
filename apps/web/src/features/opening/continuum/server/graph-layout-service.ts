import "server-only";
import { uuidSchema, type Scope } from "@aistudy/contracts";
import type { Sql, TransactionSql } from "postgres";
import { z } from "zod";
import { ApiError } from "../../../auth/service";
import { courseGraphLayoutSchema, type CourseGraphLayoutV1 } from "../insights-types";
import { CONTINUUM_GRAPH_LAYOUT_KEY } from "../types";

const layoutWriteSchema = z.union([
  z.object({
    expectedRevision: courseGraphLayoutSchema.shape.layoutRevision,
    layout: courseGraphLayoutSchema.partial({ layoutRevision: true }),
  }).strict(),
  z.object({ layout: courseGraphLayoutSchema }).strict(),
  courseGraphLayoutSchema,
]).transform(body => {
  if ("expectedRevision" in body) return body;
  const layout = "layout" in body ? body.layout : body;
  return { expectedRevision: layout.layoutRevision, layout };
});

export async function requireOwnedContinuumCourse(db: Sql | TransactionSql, scope: Scope, courseId: string, lock = false) {
  const [course] = await db<{ id: string }[]>`
    SELECT c.id
    FROM courses c JOIN workspaces w ON w.id = c.workspace_id
    WHERE c.id = ${courseId} AND c.workspace_id = ${scope.workspaceId} AND w.owner_user_id = ${scope.ownerUserId}
      AND c.archived_at IS NULL
    ${lock ? db`FOR NO KEY UPDATE OF c` : db``}`;
  if (!course) throw new ApiError("NOT_FOUND", "课程不存在。", 404);
}

async function readLayout(db: Sql | TransactionSql, scope: Scope, courseId: string): Promise<CourseGraphLayoutV1> {
  const [row] = await db<{ value: unknown }[]>`
    SELECT value FROM library_properties
    WHERE workspace_id = ${scope.workspaceId} AND subject_type = 'document'
      AND subject_id = ${courseId} AND key = ${CONTINUUM_GRAPH_LAYOUT_KEY} AND value_type = 'json'`;
  if (row) {
    const parsed = courseGraphLayoutSchema.safeParse(row.value);
    if (parsed.success) return parsed.data;
    const rawRev =
      row.value && typeof row.value === "object" && "layoutRevision" in row.value
        ? Number((row.value as { layoutRevision?: unknown }).layoutRevision)
        : 0;
    const safeRevision = Number.isInteger(rawRev) && rawRev >= 0 ? rawRev : 0;
    return {
      schemaVersion: 1, layoutRevision: safeRevision, viewMode: "architecture", heatmapEnabled: false,
      viewport: { panX: 0, panY: 0, zoom: 1 }, nodes: {}, zones: [],
    };
  }
  return {
    schemaVersion: 1, layoutRevision: 0, viewMode: "architecture", heatmapEnabled: false,
    viewport: { panX: 0, panY: 0, zoom: 1 }, nodes: {}, zones: [],
  };
}

export function createGraphLayoutService(sql: Sql) {
  return {
    async getGraphLayout(scope: Scope, courseIdRaw: string): Promise<CourseGraphLayoutV1> {
      const courseId = uuidSchema.parse(courseIdRaw);
      await requireOwnedContinuumCourse(sql, scope, courseId);
      return readLayout(sql, scope, courseId);
    },
    async putGraphLayout(scope: Scope, courseIdRaw: string, rawBody: unknown): Promise<CourseGraphLayoutV1> {
      const courseId = uuidSchema.parse(courseIdRaw);
      return sql.begin(async tx => {
        // Serialize the read and write even when neither tab has created a property yet.
        await requireOwnedContinuumCourse(tx, scope, courseId, true);
        const { expectedRevision, layout } = layoutWriteSchema.parse(rawBody);
        const current = await readLayout(tx, scope, courseId);
        if (current.layoutRevision !== expectedRevision) {
          throw new ApiError("CONFLICT", "图谱布局已更新，请刷新后重试。", 409);
        }
        const next = { ...layout, layoutRevision: expectedRevision + 1 };
        await tx`
          INSERT INTO library_properties (workspace_id, subject_type, subject_id, key, value_type, value, updated_at)
          VALUES (${scope.workspaceId}, 'document', ${courseId}, ${CONTINUUM_GRAPH_LAYOUT_KEY}, 'json', ${tx.json(next)}, now())
          ON CONFLICT (workspace_id, subject_type, subject_id, key)
          DO UPDATE SET value = EXCLUDED.value, value_type = EXCLUDED.value_type, updated_at = EXCLUDED.updated_at`;
        return next;
      });
    },
  };
}
