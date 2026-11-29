import { loadFeatureSwitches } from "@aistudy/config";
import { snippetCreateInputSchema } from "@aistudy/contracts";
import { createOpeningNoteRepository, LibraryError, lockWorkspaceLearningHistory } from "@aistudy/database";
import type { Sql } from "postgres";
import { z } from "zod";
import { noteOriginTurnIds } from "../../../../../../packages/database/src/repositories/opening-context-provenance";
import { openingNoteReadable } from "../../../../../../packages/database/src/repositories/opening-note-provenance";
import type { Principal } from "../../../lib/authorization";
import { assertAuthorized, boundWorkspaceId } from "../../../lib/authorization";
import { markdownToNoteBlocks } from "./markdown-blocks";

const undoInput = z.object({ documentId: z.string().uuid() }).strict();
const initialRevisionReason = "save-opening-snippet";

function inlineText(content: unknown): string {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) return content.map(inlineText).join("");
  if (content && typeof content === "object") {
    if ("text" in content && typeof content.text === "string") return content.text;
    if ("content" in content && Array.isArray(content.content)) return inlineText(content.content);
  }
  return "";
}

export function createOpeningSnippetService(sql: Sql, env: NodeJS.ProcessEnv = process.env) {
  const notes = createOpeningNoteRepository(sql);
  return {
    async save(principal: Principal, raw: unknown) {
      const workspaceId = boundWorkspaceId(principal);
      assertAuthorized(principal, "document.create", { type: "document", workspaceId });
      const input = snippetCreateInputSchema.parse(raw);
      // Notes keep the answer's structure only where chat renders it as Markdown too.
      const structured = loadFeatureSwitches(env).chatProse ? markdownToNoteBlocks(input.text).blocks : undefined;
      return notes.saveSnippet({ workspaceId, ownerUserId: principal.userId }, input, structured);
    },
    async undo(principal: Principal, raw: unknown) {
      const workspaceId = boundWorkspaceId(principal);
      const { documentId } = undoInput.parse(raw);
      assertAuthorized(principal, "document.update", { type: "document", workspaceId, documentId });
      const scope = { workspaceId, ownerUserId: principal.userId };
      return sql.begin(async tx => {
        await lockWorkspaceLearningHistory(tx, scope);
        const [owner] = await tx`SELECT id FROM workspaces
          WHERE id = ${workspaceId} AND owner_user_id = ${scope.ownerUserId} FOR UPDATE`;
        if (!owner) throw new LibraryError("NOT_FOUND", "找不到该工作区。");
        const [document] = await tx<{ lifecycle: string; current_revision_number: number }[]>`
          SELECT d.lifecycle, d.current_revision_number FROM library_documents d
          WHERE d.id = ${documentId} AND d.workspace_id = ${workspaceId} AND d.deleted_at IS NULL
            AND EXISTS (SELECT 1 FROM library_revisions r
              WHERE r.workspace_id = d.workspace_id AND r.document_id = d.id
                AND r.revision_number = 1 AND r.reason = ${initialRevisionReason})
          FOR UPDATE OF d`;
        if (!document) throw new LibraryError("NOT_FOUND", "找不到这条摘录。");
        if (document.lifecycle === "discarded") return { documentId };
        if (document.lifecycle !== "scratch" || document.current_revision_number !== 1) {
          throw new LibraryError("CONFLICT", "笔记已编辑或转为正式笔记，已保留。");
        }
        await tx`UPDATE library_documents SET lifecycle = 'discarded', updated_at = now()
          WHERE id = ${documentId} AND workspace_id = ${workspaceId}`;
        return { documentId };
      });
    },
    async list(principal: Principal) {
      const workspaceId = boundWorkspaceId(principal);
      const ownerUserId = principal.userId;
      assertAuthorized(principal, "document.read", { type: "document", workspaceId });
      const rows = await sql<{
        id: string; title: string; lifecycle: string; created_at: Date; updated_at: Date;
        excerpt: unknown; context_source_refs: unknown;
      }[]>`
        SELECT d.id, d.title, d.lifecycle, d.created_at, d.updated_at, p.context_source_refs,
          r.blocks -> 0 -> 'content' -> 'blockNoteContent' AS excerpt
        FROM library_documents d
        JOIN workspaces w ON w.id = d.workspace_id AND w.owner_user_id = ${ownerUserId}
        JOIN library_revisions r ON r.workspace_id = d.workspace_id AND r.document_id = d.id
          AND r.revision_number = 1 AND r.reason = ${initialRevisionReason}
        JOIN opening_note_provenance p ON p.workspace_id = d.workspace_id AND p.document_id = d.id
        WHERE d.workspace_id = ${workspaceId} AND d.deleted_at IS NULL AND d.lifecycle <> 'discarded'
          AND ${openingNoteReadable(sql, workspaceId, sql`d.id`)}
        ORDER BY d.updated_at DESC, d.id DESC
        LIMIT 10`;
      const origins = rows.map(row => noteOriginTurnIds(row.context_source_refs));
      const originIds = [...new Set(origins.flat())];
      const turns = originIds.length ? await sql<{ id: string; conversation_id: string }[]>`
        SELECT t.id, t.conversation_id FROM opening_turns t
        JOIN opening_conversations c ON c.id = t.conversation_id AND c.workspace_id = t.workspace_id
        WHERE t.workspace_id = ${workspaceId} AND c.owner_user_id = ${ownerUserId}
          AND t.id = ANY(${originIds}::uuid[])
        ORDER BY (t.role = 'assistant') DESC, t.created_at DESC, t.id DESC` : [];
      return rows.map((row, index) => ({
        documentId: row.id,
        title: row.title,
        preview: inlineText(row.excerpt).replace(/\s+/g, " ").trim().slice(0, 160),
        lifecycle: row.lifecycle,
        createdAt: row.created_at.toISOString(),
        updatedAt: row.updated_at.toISOString(),
        conversationId: turns.find(turn => origins[index]?.includes(turn.id))?.conversation_id ?? null,
      }));
    },
  };
}
