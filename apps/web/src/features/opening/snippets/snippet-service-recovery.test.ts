import type { Sql } from "postgres";
import { describe, expect, it, vi } from "vitest";
import { createOpeningSnippetService } from "./snippet-service";

const documentId = "00000000-0000-4000-8000-000000000001";
const principal = { workspaceId: "workspace", userId: "owner", sessionId: "session" };
const freshSnippet = { lifecycle: "scratch", current_revision_number: 1, deleted_at: null as Date | null, within_undo_window: true };
const discarded = { documentId, status: "discarded" };

function fixture(document?: typeof freshSnippet, {
  ownsWorkspace = true, organized = false, learningLinkStatus, hasRevisionProposal = false,
}: { ownsWorkspace?: boolean; organized?: boolean; learningLinkStatus?: "active" | "detached"; hasRevisionProposal?: boolean } = {}) {
  const query = vi.fn(async (parts: TemplateStringsArray, ..._values: unknown[]) => {
    const statement = parts.join("?").replace(/\s+/g, " ").trim();
    if (statement.startsWith("SELECT id FROM workspaces")) return ownsWorkspace ? [{ id: principal.workspaceId }] : [];
    if (statement.startsWith("INSERT INTO opening_workspace_history_revisions")) return [];
    if (statement.startsWith("SELECT revision FROM opening_workspace_history_revisions")) return [{ revision: 0 }];
    if (statement.includes("FROM library_documents") && statement.includes("FOR UPDATE")) return document ? [document] : [];
    if (statement.startsWith("UPDATE library_documents")) {
      const guardsLearningLinks = statement.includes("NOT EXISTS (SELECT 1 FROM opening_learning_asset_links al WHERE al.workspace_id = d.workspace_id AND al.asset_type = 'document' AND al.asset_id = d.id AND al.status <> 'detached')");
      const guardsRevisionProposals = statement.includes("NOT EXISTS (SELECT 1 FROM revision_proposals rp WHERE rp.workspace_id = d.workspace_id AND rp.document_id = d.id)");
      if (organized || (guardsLearningLinks && learningLinkStatus === "active") || (guardsRevisionProposals && hasRevisionProposal)) {
        return [];
      }
      return [{ id: documentId }];
    }
    throw new Error(`Unexpected SQL: ${statement}`);
  });
  const sql = Object.assign(query, { begin: async (run: (tx: typeof query) => unknown) => run(query) }) as unknown as Sql;
  return { service: createOpeningSnippetService(sql), calls: query.mock.calls, statements: () => query.mock.calls.map(([parts]) => parts.join("?")) };
}

describe("undo an unedited saved excerpt", () => {
  it("locks history, workspace and the original snippet before soft-deleting the document", async () => {
    const { service, statements, calls } = fixture(freshSnippet);
    await expect(service.undo(principal, { documentId })).resolves.toEqual(discarded);
    const queries = statements();
    expect(queries.slice(2)).toEqual([
      expect.stringMatching(/opening_workspace_history_revisions[\s\S]*FOR UPDATE/),
      expect.stringMatching(/FROM workspaces[\s\S]*FOR UPDATE/),
      expect.stringMatching(/created_at >= now\(\) - interval '15 seconds'[\s\S]*FROM library_documents[\s\S]*revision_number\s*=\s*1[\s\S]*FOR UPDATE/),
      expect.stringMatching(/UPDATE library_documents d\s+SET lifecycle = 'discarded', deleted_at = COALESCE\(d.deleted_at, now\(\)\), updated_at = now\(\)/),
    ]);
    expect(calls[4]?.slice(1)).toEqual([documentId, principal.workspaceId, "save-opening-snippet"]);
    expect(calls[5]?.slice(1)).toEqual([documentId, principal.workspaceId, "opening:snippet-direct-turn"]);
  });

  it("returns success for an already discarded excerpt without writing again", async () => {
    const { service, statements } = fixture({ ...freshSnippet, lifecycle: "discarded", deleted_at: new Date(), within_undo_window: false });
    await expect(service.undo(principal, { documentId })).resolves.toEqual(discarded);
    expect(statements().join("\n")).not.toContain("UPDATE library_documents");
  });

  it.each([["scratch", 2], ["confirmed", 1]] as const)("protects a %s note at revision %d", async (lifecycle, current_revision_number) => {
    const { service, statements } = fixture({ ...freshSnippet, lifecycle, current_revision_number });
    await expect(service.undo(principal, { documentId })).rejects.toMatchObject({ code: "CONFLICT" });
    expect(statements().join("\n")).not.toContain("UPDATE library_documents");
  });

  it("protects an expired snippet before issuing an update", async () => {
    const { service, statements } = fixture({ ...freshSnippet, within_undo_window: false });
    await expect(service.undo(principal, { documentId })).rejects.toMatchObject({ code: "CONFLICT", message: expect.stringContaining("超过快捷撤销时间") });
    expect(statements().join("\n")).not.toContain("UPDATE library_documents");
  });

  it("returns conflict when properties or references prevent the guarded update", async () => {
    const { service, statements } = fixture(freshSnippet, { organized: true });
    await expect(service.undo(principal, { documentId })).rejects.toMatchObject({ code: "CONFLICT" });
    const update = statements().at(-1)!;
    expect(update).toMatch(/NOT EXISTS \(SELECT 1 FROM library_properties[\s\S]*p.key <> \?/);
    expect(update).toMatch(/NOT EXISTS \(SELECT 1 FROM library_relations[\s\S]*l.from_id = d.id[\s\S]*l.to_id = d.id/);
    expect(update).toMatch(/NOT EXISTS \(SELECT 1 FROM course_asset_memberships[\s\S]*m.asset_type = 'document' AND m.asset_id = d.id[\s\S]*m.asset_type = 'block' AND EXISTS \(SELECT 1 FROM library_blocks b\s+WHERE b.workspace_id = d.workspace_id AND b.document_id = d.id AND b.id = m.asset_id/);
    expect(update).toMatch(/NOT EXISTS \(SELECT 1 FROM cards[\s\S]*c.source_document_id = d.id/);
  });

  it("keeps a snippet with an active learning asset link", async () => {
    const { service } = fixture(freshSnippet, { learningLinkStatus: "active" });
    await expect(service.undo(principal, { documentId })).rejects.toMatchObject({ code: "CONFLICT" });
  });

  it("allows undo after the learning asset link is detached", async () => {
    const { service } = fixture(freshSnippet, { learningLinkStatus: "detached" });
    await expect(service.undo(principal, { documentId })).resolves.toEqual(discarded);
  });

  it("keeps a snippet referenced by a revision proposal", async () => {
    const { service } = fixture(freshSnippet, { hasRevisionProposal: true });
    await expect(service.undo(principal, { documentId })).rejects.toMatchObject({ code: "CONFLICT" });
  });

  it("rejects a missing original snippet or an unowned workspace", async () => {
    await expect(fixture().service.undo(principal, { documentId })).rejects.toMatchObject({ code: "NOT_FOUND" });
    const { service, statements } = fixture(undefined, { ownsWorkspace: false });
    await expect(service.undo(principal, { documentId })).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(statements()).toHaveLength(1);
  });
});

it("returns readable, active snippet metadata and joins conversations through the direct turn property only", async () => {
  const timestamp = new Date("2026-11-24T13:00:00.000Z");
  const inheritedDocumentId = "00000000-0000-4000-8000-000000000003";
  const conversationId = "00000000-0000-4000-8000-000000000004";
  const legacyDocumentId = "00000000-0000-4000-8000-000000000005";
  const base = { id: documentId, title: "摘录", lifecycle: "scratch", created_at: timestamp, updated_at: timestamp };
  const query = vi.fn((parts: TemplateStringsArray, ...values: unknown[]) => {
    const statement = parts.join("?").replace(/\s+/g, " ").trim();
    if (statement.startsWith("SELECT d.id")) {
      expect(statement).toContain("d.deleted_at IS NULL AND d.lifecycle <> 'discarded' AND ? ORDER BY d.updated_at DESC, d.id DESC LIMIT 10");
      expect(statement).toMatch(/LEFT JOIN library_properties[\s\S]*p.subject_type = 'document' AND p.key = \?[\s\S]*LEFT JOIN opening_turns[\s\S]*t.id = CASE WHEN \(p.value[\s\S]*c.owner_user_id = \?/);
      expect(statement).not.toMatch(/r.blocks|context_source_refs/);
      expect(values).toEqual([principal.userId, "save-opening-snippet", "opening:snippet-direct-turn", principal.userId, principal.workspaceId,
        expect.stringContaining("opening_privacy_exclusions")]);
      return Promise.resolve([
        { ...base, conversation_id: conversationId },
        { ...base, id: inheritedDocumentId, conversation_id: null },
        // Before direct-turn markers existed, the LEFT JOIN yielded no conversation.
        { ...base, id: legacyDocumentId, title: "发布前保存的摘录", conversation_id: null },
      ]);
    }
    return statement;
  });
  await expect(createOpeningSnippetService(query as unknown as Sql).list(principal)).resolves.toEqual([
    { documentId, title: "摘录", lifecycle: "scratch", createdAt: timestamp.toISOString(), updatedAt: timestamp.toISOString(), conversationId },
    { documentId: inheritedDocumentId, title: "摘录", lifecycle: "scratch", createdAt: timestamp.toISOString(), updatedAt: timestamp.toISOString(), conversationId: null },
    { documentId: legacyDocumentId, title: "发布前保存的摘录", lifecycle: "scratch", createdAt: timestamp.toISOString(), updatedAt: timestamp.toISOString(), conversationId: null },
  ]);
});

it.each(["provenanceId", "savedTurnId"] as const)("stores a direct turn marker only for %s saves that name a turn", async origin => {
  const originId = "00000000-0000-4000-8000-000000000002";
  const writes: { statement: string; values: unknown[] }[] = [];
  const tx = Object.assign((parts: TemplateStringsArray, ...values: unknown[]) => {
    const statement = parts.join("?").replace(/\s+/g, " ").trim();
    if (statement.startsWith("SELECT id FROM workspaces")) return [{ id: principal.workspaceId }];
    if (statement.startsWith("SELECT revision FROM opening_workspace_history_revisions")) return [{ revision: 0 }];
    if (statement.startsWith("SELECT context_source_refs FROM opening_ephemeral_provenance")) {
      return [{ context_source_refs: [{ snippetLineageVersion: 1 }, { originTurnIds: [originId] }] }];
    }
    if (statement.startsWith("SELECT t.context_source_refs,t.citations")) return [{ context_source_refs: [], citations: [] }];
    if (statement === "SELECT ? AS included") return [{ included: true }];
    if (statement.startsWith("INSERT")) writes.push({ statement, values });
    return [];
  }, { json: (value: unknown) => value });
  const begin = vi.fn(async (run: (sql: typeof tx) => unknown) => run(tx));
  const sql = Object.assign(vi.fn(), { begin }) as unknown as Sql;
  const saved = await createOpeningSnippetService(sql).save(principal, { title: "摘录", text: "正文", [origin]: originId });
  const marker = writes.find(write => write.statement.startsWith("INSERT INTO library_properties"));
  expect(marker?.values).toEqual(origin === "savedTurnId" ? [principal.workspaceId, saved.documentId, "opening:snippet-direct-turn", originId] : undefined);
  expect(begin).toHaveBeenCalledOnce();
});
