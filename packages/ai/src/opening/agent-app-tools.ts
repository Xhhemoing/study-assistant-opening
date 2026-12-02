import { providerToolSchema, type Scope } from "@aistudy/contracts";
import type { Sql } from "postgres";

const objectParameters = (properties: Record<string, unknown>, required: string[] = []) => ({
  type: "object",
  properties,
  additionalProperties: false,
  required,
});

export const agentAppReadTools = [
  providerToolSchema.parse({
    name: "list_courses",
    description: "List the learner's active courses and their material counts.",
    parameters: objectParameters({}),
  }),
  providerToolSchema.parse({
    name: "list_materials",
    description: "List uploaded materials visible to this workspace, excluding privacy-fenced or mock-exam sources.",
    parameters: objectParameters({ courseId: { type: "string" } }),
  }),
  providerToolSchema.parse({
    name: "search_material_content",
    description: "Search visible ready material chunks for a short phrase and return bounded excerpts.",
    parameters: objectParameters({ query: { type: "string", minLength: 1, maxLength: 200 }, sourceId: { type: "string" } }, ["query"]),
  }),
  providerToolSchema.parse({
    name: "list_notes",
    description: "List the learner's active library notes without hidden answer keys.",
    parameters: objectParameters({}),
  }),
  providerToolSchema.parse({
    name: "list_review_cards",
    description: "List a bounded sample of the learner's review cards and due state.",
    parameters: objectParameters({ courseId: { type: "string" } }),
  }),
  providerToolSchema.parse({
    name: "get_today_plan",
    description: "Read today's scoped study tasks and completion state.",
    parameters: objectParameters({}),
  }),
  providerToolSchema.parse({
    name: "list_memories",
    description: "List active non-expired learner memories that are eligible for assistant context.",
    parameters: objectParameters({ courseId: { type: "string" } }),
  }),
] as const;

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
function argsOf(raw: string): Record<string, unknown> {
  try {
    const value = JSON.parse(raw);
    return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
  } catch {
    return {};
  }
}
function bounded(value: unknown, max: number): string {
  return typeof value === "string" ? value.slice(0, max) : "";
}
function escapeLike(value: string): string {
  return value.replace(/[\\%_]/gu, match => `\\${match}`);
}

export async function executeAgentAppReadTool(sql: Sql, scope: Scope, name: string, rawArguments: string): Promise<unknown> {
  const args = argsOf(rawArguments);
  if (name === "list_courses") {
    return sql`
      SELECT c.id, c.title, c.description, COUNT(m.id)::int AS material_count
      FROM courses c
      LEFT JOIN course_asset_memberships m
        ON m.workspace_id = c.workspace_id
       AND m.course_id = c.id
       AND m.asset_type = 'source'
      WHERE c.workspace_id = ${scope.workspaceId}
        AND c.archived_at IS NULL
      GROUP BY c.id
      ORDER BY c.title
      LIMIT 50`;
  }
  if (name === "list_materials") {
    const courseId = bounded(args.courseId, 80);
    if (courseId && !uuid.test(courseId)) return [];
    const courseFilter = courseId || null;
    return sql`
      SELECT s.id, s.name, s.mime, s.version, s.parse_state, s.created_at,
        EXISTS (
          SELECT 1 FROM course_asset_memberships m
          WHERE m.workspace_id = s.workspace_id
            AND m.asset_type = 'source'
            AND m.asset_id = s.id
            AND (${courseFilter}::uuid IS NULL OR m.course_id = ${courseFilter}::uuid)
        ) AS attached
      FROM opening_sources s
      WHERE s.workspace_id = ${scope.workspaceId}
        AND s.upload_state = 'uploaded'
        AND NOT EXISTS (
          SELECT 1 FROM opening_privacy_exclusions e
          WHERE e.workspace_id = s.workspace_id AND e.source_id = s.id
        )
        AND NOT EXISTS (
          SELECT 1 FROM opening_source_versions v
          WHERE v.workspace_id = s.workspace_id
            AND v.source_id = s.id
            AND v.version = s.version
            AND v.availability <> 'available'
        )
        AND NOT EXISTS (
          SELECT 1 FROM course_asset_memberships em
          WHERE em.workspace_id = s.workspace_id
            AND em.asset_type = 'source'
            AND em.asset_id = s.id
            AND em.purpose = 'mock_exam'
        )
        AND (${courseFilter}::uuid IS NULL OR EXISTS (
          SELECT 1 FROM course_asset_memberships m
          WHERE m.workspace_id = s.workspace_id
            AND m.asset_type = 'source'
            AND m.asset_id = s.id
            AND m.course_id = ${courseFilter}::uuid
        ))
      ORDER BY s.created_at DESC
      LIMIT 50`;
  }
  if (name === "search_material_content") {
    const query = bounded(args.query, 200).trim();
    const sourceId = bounded(args.sourceId, 80);
    if (!query || (sourceId && !uuid.test(sourceId))) return [];
    const sourceFilter = sourceId || null;
    const pattern = `%${escapeLike(query)}%`;
    return sql`
      SELECT c.id, c.source_id, c.page, left(c.text, 1200) AS excerpt, s.name
      FROM opening_source_chunks c
      JOIN opening_sources s
        ON s.id = c.source_id
       AND s.version = c.source_version
       AND s.workspace_id = ${scope.workspaceId}
      WHERE s.upload_state = 'uploaded'
        AND s.parse_state = 'ready'
        AND c.text ILIKE ${pattern} ESCAPE '\'
        AND (${sourceFilter}::uuid IS NULL OR c.source_id = ${sourceFilter}::uuid)
        AND NOT EXISTS (
          SELECT 1 FROM opening_privacy_exclusions e
          WHERE e.workspace_id = s.workspace_id AND e.source_id = s.id
        )
        AND NOT EXISTS (
          SELECT 1 FROM opening_source_versions v
          WHERE v.workspace_id = s.workspace_id
            AND v.source_id = s.id
            AND v.version = s.version
            AND v.availability <> 'available'
        )
        AND NOT EXISTS (
          SELECT 1 FROM course_asset_memberships em
          WHERE em.workspace_id = s.workspace_id
            AND em.asset_type = 'source'
            AND em.asset_id = s.id
            AND em.purpose = 'mock_exam'
        )
      ORDER BY c.page NULLS LAST
      LIMIT 20`;
  }
  if (name === "list_notes") {
    return sql`
      SELECT d.id, d.title, d.lifecycle, d.updated_at
      FROM library_documents d
      WHERE d.workspace_id = ${scope.workspaceId}
        AND d.deleted_at IS NULL
        AND d.lifecycle NOT IN ('archived', 'discarded')
      ORDER BY d.updated_at DESC
      LIMIT 50`;
  }
  if (name === "list_review_cards") {
    const courseId = bounded(args.courseId, 80);
    if (courseId && !uuid.test(courseId)) return [];
    const courseFilter = courseId || null;
    return sql`
      SELECT c.id, left(c.front, 500) AS front, left(c.back, 500) AS back, c.course_id, rs.due_at
      FROM cards c
      LEFT JOIN card_review_states rs
        ON rs.workspace_id = c.workspace_id
       AND rs.card_id = c.id
       AND rs.owner_user_id = ${scope.ownerUserId}
      WHERE c.workspace_id = ${scope.workspaceId}
        AND c.owner_user_id = ${scope.ownerUserId}
        AND c.archived = false
        AND (${courseFilter}::uuid IS NULL OR c.course_id = ${courseFilter}::uuid)
      ORDER BY rs.due_at NULLS FIRST, c.created_at DESC
      LIMIT 50`;
  }
  if (name === "get_today_plan") {
    return sql`
      SELECT id, title, minutes, status, course_id, not_before
      FROM opening_tasks
      WHERE workspace_id = ${scope.workspaceId}
        AND owner_user_id = ${scope.ownerUserId}
        AND (not_before IS NULL OR not_before <= now())
      ORDER BY status, priority DESC, created_at
      LIMIT 50`;
  }
  if (name === "list_memories") {
    const courseId = bounded(args.courseId, 80);
    if (courseId && !uuid.test(courseId)) return [];
    const courseFilter = courseId || null;
    return sql`
      SELECT id, course_id, kind, left(text, 1000) AS text, created_at, updated_at
      FROM opening_memories
      WHERE workspace_id = ${scope.workspaceId}
        AND status = 'active'
        AND kind IN ('confirmed', 'temporary')
        AND (expires_at IS NULL OR expires_at > now())
        AND (${courseFilter}::uuid IS NULL OR course_id = ${courseFilter}::uuid)
      ORDER BY updated_at DESC
      LIMIT 50`;
  }
  return { error: "unknown read tool" };
}
