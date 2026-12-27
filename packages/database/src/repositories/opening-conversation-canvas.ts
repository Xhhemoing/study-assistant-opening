import type { Sql } from "postgres";
import type { OpeningConversationScope } from "./opening-conversations";

// A missing conversation is distinct from an owned conversation with no sheet yet.
export function conversationCanvas(sql: Sql, scope: OpeningConversationScope, id: string) {
  const owned = () => sql`c.workspace_id = ${scope.workspaceId} AND c.id = ${id} AND c.owner_user_id = ${scope.ownerUserId}`;
  return {
    async read() {
      const [row] = await sql<{ revision: number; sheet: unknown }[]>`
        SELECT coalesce(s.revision, 0) AS revision, s.sheet FROM opening_conversations c
        LEFT JOIN opening_conversation_canvases s ON (s.workspace_id, s.conversation_id) = (c.workspace_id, c.id)
        WHERE ${owned()}`;
      return row ?? null;
    },
    async write(expected: number, sheet: Parameters<Sql["json"]>[0]) {
      // Separate create and update so a stale revision cannot recreate a deleted sheet.
      const rows = expected === 0
        ? await sql`INSERT INTO opening_conversation_canvases (workspace_id, conversation_id, revision, sheet)
            SELECT c.workspace_id, c.id, 1, ${sql.json(sheet)} FROM opening_conversations c WHERE ${owned()}
            ON CONFLICT DO NOTHING RETURNING revision`
        : await sql`UPDATE opening_conversation_canvases s SET revision = s.revision + 1,
            sheet = ${sql.json(sheet)}, updated_at = now() FROM opening_conversations c
            WHERE ${owned()} AND (s.workspace_id, s.conversation_id) = (c.workspace_id, c.id)
              AND s.revision = ${expected} RETURNING s.revision`;
      return rows.length === 1;
    },
  };
}
