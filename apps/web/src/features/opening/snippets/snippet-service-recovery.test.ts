import type { Sql } from "postgres";
import { describe, expect, it, vi } from "vitest";
import { createOpeningSnippetService } from "./snippet-service";

const documentId = "00000000-0000-4000-8000-000000000001";
const principal = { workspaceId: "workspace", userId: "owner", sessionId: "session" };

function fixture(document?: { lifecycle: string; current_revision_number: number }, ownsWorkspace = true) {
  const query = vi.fn(async (parts: TemplateStringsArray, ..._values: unknown[]) => {
    const statement = parts.join("?").replace(/\s+/g, " ").trim();
    if (statement.startsWith("SELECT id FROM workspaces")) return ownsWorkspace ? [{ id: principal.workspaceId }] : [];
    if (statement.startsWith("INSERT INTO opening_workspace_history_revisions")) return [];
    if (statement.startsWith("SELECT revision FROM opening_workspace_history_revisions")) return [{ revision: 0 }];
    if (statement.includes("FROM library_documents") && statement.includes("FOR UPDATE")) return document ? [document] : [];
    if (statement.startsWith("UPDATE library_documents")) return [];
    throw new Error(`Unexpected SQL: ${statement}`);
  });
  const sql = Object.assign(query, { begin: async (run: (tx: typeof query) => unknown) => run(query) }) as unknown as Sql;
  return { service: createOpeningSnippetService(sql), calls: query.mock.calls, statements: () => query.mock.calls.map(([parts]) => parts.join("?")) };
}

describe("undo an unedited saved excerpt", () => {
  it("locks history, then workspace and the original snippet before updating only its lifecycle", async () => {
    const { service, statements, calls } = fixture({ lifecycle: "scratch", current_revision_number: 1 });
    await expect(service.undo(principal, { documentId })).resolves.toEqual({ documentId });
    const queries = statements();
    expect(queries.slice(2)).toEqual([
      expect.stringMatching(/opening_workspace_history_revisions[\s\S]*FOR UPDATE/),
      expect.stringMatching(/FROM workspaces[\s\S]*FOR UPDATE/),
      expect.stringMatching(/FROM library_documents[\s\S]*revision_number\s*=\s*1[\s\S]*FOR UPDATE/),
      expect.stringMatching(/UPDATE library_documents SET lifecycle\s*=\s*'discarded'/),
    ]);
    expect(calls[4]?.slice(1)).toEqual([documentId, principal.workspaceId, "save-opening-snippet"]);
  });

  it("returns success for an already discarded excerpt without writing again", async () => {
    const { service, statements } = fixture({ lifecycle: "discarded", current_revision_number: 1 });
    await expect(service.undo(principal, { documentId })).resolves.toEqual({ documentId });
    expect(statements().join("\n")).not.toContain("UPDATE library_documents");
  });

  it.each([["scratch", 2], ["confirmed", 1]] as const)("protects a %s note at revision %d", async (lifecycle, current_revision_number) => {
    const { service, statements } = fixture({ lifecycle, current_revision_number });
    await expect(service.undo(principal, { documentId })).rejects.toMatchObject({ code: "CONFLICT" });
    expect(statements().join("\n")).not.toContain("UPDATE library_documents");
  });

  it("rejects a missing original snippet or an unowned workspace", async () => {
    await expect(fixture().service.undo(principal, { documentId })).rejects.toMatchObject({ code: "NOT_FOUND" });
    const { service, statements } = fixture(undefined, false);
    await expect(service.undo(principal, { documentId })).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(statements()).toHaveLength(1);
  });
});

it("uses the readable snippet query and links only origins returned by the owner-scoped conversation query", async () => {
  const timestamp = new Date("2026-11-24T13:00:00.000Z");
  const ownedTurnId = "00000000-0000-4000-8000-000000000002";
  const foreignTurnId = "00000000-0000-4000-8000-000000000003";
  const conversationId = "00000000-0000-4000-8000-000000000004";
  const base = { id: documentId, title: "摘录", lifecycle: "scratch", created_at: timestamp, updated_at: timestamp };
  const query = vi.fn((parts: TemplateStringsArray, ...values: unknown[]) => {
    const statement = parts.join("?").replace(/\s+/g, " ").trim();
    if (statement.startsWith("SELECT d.id")) {
      expect(statement).toContain("d.lifecycle <> 'discarded' AND ? ORDER BY d.updated_at DESC, d.id DESC LIMIT 10");
      expect(values).toEqual([principal.userId, "save-opening-snippet", principal.workspaceId, expect.stringContaining("opening_privacy_exclusions")]);
      return Promise.resolve([
        { ...base, excerpt: [{ text: "选中" }, { content: [{ text: "片段" }] }], context_source_refs: [{ originTurnIds: [ownedTurnId] }] },
        { ...base, id: foreignTurnId, excerpt: "另一段", context_source_refs: [{ originTurnIds: [foreignTurnId] }] },
      ]);
    }
    if (statement.startsWith("SELECT t.id")) {
      expect(statement).toContain("c.workspace_id = t.workspace_id WHERE t.workspace_id = ? AND c.owner_user_id = ?");
      expect(values).toEqual([principal.workspaceId, principal.userId, [ownedTurnId, foreignTurnId]]);
      return Promise.resolve([{ id: ownedTurnId, conversation_id: conversationId }]);
    }
    return statement;
  });
  await expect(createOpeningSnippetService(query as unknown as Sql).list(principal)).resolves.toEqual([
    { documentId, title: "摘录", preview: "选中片段", lifecycle: "scratch", createdAt: timestamp.toISOString(), updatedAt: timestamp.toISOString(), conversationId },
    { documentId: foreignTurnId, title: "摘录", preview: "另一段", lifecycle: "scratch", createdAt: timestamp.toISOString(), updatedAt: timestamp.toISOString(), conversationId: null },
  ]);
});
