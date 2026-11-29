import { loadFeatureSwitches } from "@aistudy/config";
import { snippetCreateInputSchema } from "@aistudy/contracts";
import { createOpeningNoteRepository, LibraryError, lockWorkspaceLearningHistory } from "@aistudy/database";
import type { Sql, TransactionSql } from "postgres";
import { z } from "zod";
import { openingNoteReadable } from "../../../../../../packages/database/src/repositories/opening-note-provenance";
import type { Principal } from "../../../lib/authorization";
import { assertAuthorized, boundWorkspaceId } from "../../../lib/authorization";
import { markdownToNoteBlocks } from "./markdown-blocks";

const undoInput = z.object({ documentId: z.string().uuid() }).strict();
const initialRevisionReason = "save-opening-snippet";
const directTurnProperty = "opening:snippet-direct-turn";

export function createOpeningSnippetService(sql: Sql, env: NodeJS.ProcessEnv = process.env) {
  const notes = createOpeningNoteRepository(sql);
  return {
    async save(principal: Principal, raw: unknown) {
      const workspaceId = boundWorkspaceId(principal);
      assertAuthorized(principal, "document.create", { type: "document", workspaceId });
      const input = snippetCreateInputSchema.parse(raw);
      // Notes keep the answer's structure only where chat renders it as Markdown too.
      const structured = loadFeatureSwitches(env).chatProse ? markdownToNoteBlocks(input.text).blocks : undefined;
      const scope = { workspaceId, ownerUserId: principal.userId };
      if (!input.savedTurnId) return notes.saveSnippet(scope, input, structured);

      const turnId = input.savedTurnId.toLowerCase();
      // Add the marker after the repository's ownership and provenance checks, before its transaction commits.
      const directNotes = createOpeningNoteRepository(new Proxy(sql, {
        get(target, key, receiver) {
          if (key !== "begin") return Reflect.get(target, key, receiver);
          return (save: (tx: TransactionSql) => Promise<{ documentId: string }>) => target.begin(async tx => {
            const saved = await save(tx);
            await tx`INSERT INTO library_properties (workspace_id, subject_type, subject_id, key, value_type, value)
              VALUES (${workspaceId}, 'document', ${saved.documentId}, ${directTurnProperty}, 'string', ${tx.json(turnId)})`;
            return saved;
          });
        },
      }));
      return directNotes.saveSnippet(scope, input, structured);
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
        const [document] = await tx<{
          lifecycle: string; current_revision_number: number; deleted_at: Date | null; within_undo_window: boolean;
        }[]>`
          SELECT d.lifecycle, d.current_revision_number, d.deleted_at,
            d.created_at >= now() - interval '15 seconds' AS within_undo_window
          FROM library_documents d
          WHERE d.id = ${documentId} AND d.workspace_id = ${workspaceId}
            AND (d.deleted_at IS NULL OR d.lifecycle = 'discarded')
            AND EXISTS (SELECT 1 FROM library_revisions r
              WHERE r.workspace_id = d.workspace_id AND r.document_id = d.id
                AND r.revision_number = 1 AND r.reason = ${initialRevisionReason})
          FOR UPDATE OF d`;
        if (!document) throw new LibraryError("NOT_FOUND", "找不到这条摘录。");
        const discarded = { documentId, status: "discarded" as const };
        if (document.lifecycle === "discarded" && document.deleted_at !== null) return discarded;
        if (!document.within_undo_window) {
          throw new LibraryError("CONFLICT", "已超过快捷撤销时间，笔记已保留。");
        }
        if (document.lifecycle !== "scratch" || document.current_revision_number !== 1) {
          throw new LibraryError("CONFLICT", "笔记已编辑或转为正式笔记，已保留。");
        }
        const [updated] = await tx`UPDATE library_documents d
          SET lifecycle = 'discarded', deleted_at = COALESCE(d.deleted_at, now()), updated_at = now()
          WHERE d.id = ${documentId} AND d.workspace_id = ${workspaceId}
            AND NOT EXISTS (SELECT 1 FROM library_properties p
              WHERE p.workspace_id = d.workspace_id AND (
                (p.subject_type = 'document' AND p.subject_id = d.id AND p.key <> ${directTurnProperty})
                OR (p.subject_type = 'block' AND EXISTS (SELECT 1 FROM library_blocks b
                  WHERE b.workspace_id = d.workspace_id AND b.document_id = d.id AND b.id = p.subject_id))))
            AND NOT EXISTS (SELECT 1 FROM library_relations l
              WHERE l.workspace_id = d.workspace_id AND (
                (l.from_type = 'document' AND l.from_id = d.id) OR (l.to_type = 'document' AND l.to_id = d.id)
                OR EXISTS (SELECT 1 FROM library_blocks b WHERE b.workspace_id = d.workspace_id AND b.document_id = d.id
                  AND ((l.from_type = 'block' AND l.from_id = b.id) OR (l.to_type = 'block' AND l.to_id = b.id)))))
            AND NOT EXISTS (SELECT 1 FROM course_asset_memberships m
              WHERE m.workspace_id = d.workspace_id AND (
                (m.asset_type = 'document' AND m.asset_id = d.id)
                OR (m.asset_type = 'block' AND EXISTS (SELECT 1 FROM library_blocks b
                  WHERE b.workspace_id = d.workspace_id AND b.document_id = d.id AND b.id = m.asset_id))))
            AND NOT EXISTS (SELECT 1 FROM cards c WHERE c.workspace_id = d.workspace_id AND c.source_document_id = d.id)
            AND NOT EXISTS (SELECT 1 FROM opening_learning_asset_links al
              WHERE al.workspace_id = d.workspace_id AND al.asset_type = 'document'
                AND al.asset_id = d.id AND al.status <> 'detached')
            AND NOT EXISTS (SELECT 1 FROM revision_proposals rp
              WHERE rp.workspace_id = d.workspace_id AND rp.document_id = d.id)
          RETURNING d.id`;
        if (!updated) throw new LibraryError("CONFLICT", "笔记已有属性或关联，已保留。");
        return discarded;
      });
    },
    async list(principal: Principal) {
      const workspaceId = boundWorkspaceId(principal);
      const ownerUserId = principal.userId;
      assertAuthorized(principal, "document.read", { type: "document", workspaceId });
      const rows = await sql<{
        id: string; title: string; lifecycle: string; created_at: Date; updated_at: Date;
        conversation_id: string | null;
      }[]>`
        SELECT d.id, d.title, d.lifecycle, d.created_at, d.updated_at, c.id AS conversation_id
        FROM library_documents d
        JOIN workspaces w ON w.id = d.workspace_id AND w.owner_user_id = ${ownerUserId}
        JOIN library_revisions r ON r.workspace_id = d.workspace_id AND r.document_id = d.id
          AND r.revision_number = 1 AND r.reason = ${initialRevisionReason}
        JOIN opening_note_provenance np ON np.workspace_id = d.workspace_id AND np.document_id = d.id
        LEFT JOIN library_properties p ON p.workspace_id = d.workspace_id AND p.subject_id = d.id
          AND p.subject_type = 'document' AND p.key = ${directTurnProperty} AND p.value_type = 'string'
        LEFT JOIN opening_turns t ON t.workspace_id = d.workspace_id AND t.role = 'assistant'
          AND t.id = CASE WHEN (p.value #>> '{}') ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
            THEN (p.value #>> '{}')::uuid END
        LEFT JOIN opening_conversations c ON c.id = t.conversation_id AND c.workspace_id = t.workspace_id
          AND c.owner_user_id = ${ownerUserId}
        WHERE d.workspace_id = ${workspaceId} AND d.deleted_at IS NULL AND d.lifecycle <> 'discarded'
          AND ${openingNoteReadable(sql, workspaceId, sql`d.id`)}
        ORDER BY d.updated_at DESC, d.id DESC
        LIMIT 10`;
      return rows.map(row => ({
        documentId: row.id,
        title: row.title,
        lifecycle: row.lifecycle,
        createdAt: row.created_at.toISOString(),
        updatedAt: row.updated_at.toISOString(),
        conversationId: row.conversation_id,
      }));
    },
  };
}
