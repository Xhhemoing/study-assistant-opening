import { expect, it, vi } from "vitest";
import { createLibraryRepository } from "./library";

const workspaceId = "00000000-0000-4000-8000-000000000001";
const first = "00000000-0000-4000-8000-000000000002";
const second = "00000000-0000-4000-8000-000000000003";
const blockId = "00000000-0000-4000-8000-000000000004";
const deletedId = "00000000-0000-4000-8000-00000000000a";
const oldRelationId = "00000000-0000-4000-8000-000000000005";

function fixture(liveDocuments: string[]) {
  const statements: string[] = [];
  const db = (inTransaction: boolean) => Object.assign(vi.fn(async (parts: TemplateStringsArray, ...values: unknown[]) => {
    const query = parts.join("?").replace(/\s+/g, " ").trim();
    statements.push(query);
    if (query.startsWith("SELECT id FROM workspaces")) return [{ id: workspaceId }];
    if (query.includes("FROM library_blocks")) return [{ id: blockId, workspace_id: workspaceId, document_id: first }];
    if (query.includes("FROM library_documents") && query.includes("FOR SHARE")) {
      expect(inTransaction).toBe(true);
      expect(query).toContain("deleted_at IS NULL");
      expect(values[1]).toEqual(liveDocuments.length ? [second, first] : [first]);
      return liveDocuments.map(id => ({ id }));
    }
    if (query.startsWith("SELECT") && query.includes("FROM library_documents")) {
      return [{ document_id: second, workspace_id: workspaceId }];
    }
    if (query.startsWith("INSERT INTO library_")) {
      expect(inTransaction).toBe(true);
      return [{ id: first, created_at: new Date(0) }];
    }
    throw new Error(`Unexpected SQL: ${query}`);
  }), { json: (value: unknown) => value });
  const tx = db(true);
  const sql = Object.assign(db(false), { begin: async (run: (client: typeof tx) => unknown) => run(tx) });
  return { repo: createLibraryRepository(sql as never), statements };
}

it("rejects a block property when its document is deleted before the write locks it", async () => {
  const { repo, statements } = fixture([]);
  await expect(repo.setProperty({ workspaceId, subjectType: "block", subjectId: blockId, key: "tag", valueType: "string", value: "review" }))
    .rejects.toMatchObject({ code: "NOT_FOUND", message: `Block ${blockId} belongs to a deleted document` });
  expect(statements.some(query => query.startsWith("INSERT INTO library_properties"))).toBe(false);
});

it("locks the workspace and both documents in a consistent order before writing a relation", async () => {
  const { repo, statements } = fixture([first, second]);
  await repo.createRelation({ workspaceId, fromType: "document", fromId: second, toType: "block", toId: blockId, relationType: "related" });
  expect(statements.filter(query => query.includes("FOR ") || query.startsWith("INSERT"))).toEqual([
    expect.stringMatching(/FROM workspaces.*FOR KEY SHARE/),
    expect.stringMatching(/FROM library_documents.*ORDER BY id.*FOR SHARE/),
    expect.stringMatching(/^INSERT INTO library_relations/),
  ]);
});

const source = { id: second, deleted_at: null, readable: true };
const target = { id: first, deleted_at: null, readable: true };
const deleted = { id: deletedId, deleted_at: new Date(0), readable: true };

function wikiFixture(rows: { id: string; deleted_at: Date | null; readable: boolean }[]) {
  const db = () => vi.fn(async (parts: TemplateStringsArray, ..._values: unknown[]) => {
    const query = parts.join("?").replace(/\s+/g, " ").trim();
    if (query.startsWith("SELECT id FROM workspaces")) return [{ id: workspaceId }];
    if (query.startsWith("NOT EXISTS") || query === "d.id") return query;
    if (query.includes("FROM library_documents") && query.includes("FOR SHARE")) return rows;
    if (query.startsWith("SELECT workspace_id, deleted_at FROM library_documents")) return [];
    if (query.startsWith("SELECT id, to_id FROM library_relations")) return [{ id: oldRelationId, to_id: deletedId }];
    if (query.startsWith("DELETE FROM library_relations")) return [];
    if (query.startsWith("INSERT INTO library_relations")) return [{ id: blockId }];
    throw new Error(`Unexpected SQL: ${query}`);
  });
  const tx = db();
  const sql = Object.assign(db(), { begin: async (run: (client: typeof tx) => unknown) => run(tx) });
  return { repo: createLibraryRepository(sql as never), sql, tx };
}

it("revalidates both wiki endpoints under ordered locks and removes links to deleted targets", async () => {
  const { repo, sql, tx } = wikiFixture([target, source, deleted]);
  await expect(repo.syncWikiLinkRelations({ workspaceId, documentId: second,
    targetDocumentIds: [deletedId.toUpperCase(), first, first, deletedId] })).resolves.toEqual({ indexed: 1 });
  expect(sql.mock.calls.map(([parts]) => parts.join("?"))).toEqual([
    expect.stringMatching(/FROM workspaces/),
  ]);
  const statements = tx.mock.calls.map(([parts]) => parts.join("?").replace(/\s+/g, " ").trim());
  expect(statements.filter(query => /FOR |^DELETE |^INSERT /.test(query))).toEqual([
    expect.stringMatching(/FROM workspaces.*FOR KEY SHARE/),
    expect.stringMatching(/FROM library_documents.*ORDER BY .*id.*FOR SHARE/),
    expect.stringMatching(/^DELETE FROM library_relations/),
    expect.stringMatching(/^INSERT INTO library_relations/),
  ]);
  const documentLock = tx.mock.calls.find(([parts]) => parts.join("?").includes("FOR SHARE"));
  expect(documentLock?.slice(1)).toContainEqual([second, deletedId, first]);
  const removal = tx.mock.calls.find(([parts]) => parts.join("?").includes("DELETE FROM library_relations"));
  expect(removal?.slice(1)).toEqual([workspaceId, oldRelationId]);
  const insert = tx.mock.calls.find(([parts]) => parts.join("?").includes("INSERT INTO library_relations"));
  expect(insert?.slice(1)).toEqual([workspaceId, second, first]);
});

it.each([
  { rows: [target], id: second, message: `Document not found: ${second}` },
  { rows: [{ ...source, deleted_at: new Date(0) }, target], id: second, message: `Document not found: ${second}` },
  { rows: [source], id: first, message: `Document not found: ${first}` },
  { rows: [source, { ...target, readable: false }], id: first, message: "关联材料已永久删除，此笔记内容不可用。" },
])("rejects unavailable wiki endpoint $id before reconciling relations", async ({ rows, message }) => {
  const { repo, tx } = wikiFixture(rows);
  await expect(repo.syncWikiLinkRelations({ workspaceId, documentId: second, targetDocumentIds: [first] }))
    .rejects.toMatchObject({ code: "NOT_FOUND", message });
  expect(tx.mock.calls.some(([parts]) => parts.join("?").includes("FROM library_relations"))).toBe(false);
});
