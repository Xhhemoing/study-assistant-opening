import { expect, it, vi } from "vitest";
import { createLibraryRepository } from "./library";

const workspaceId = "00000000-0000-4000-8000-000000000001";
const first = "00000000-0000-4000-8000-000000000002";
const second = "00000000-0000-4000-8000-000000000003";
const blockId = "00000000-0000-4000-8000-000000000004";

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
