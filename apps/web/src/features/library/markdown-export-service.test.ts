import { describe, expect, it, vi } from "vitest";
import { createLibraryRepository, LibraryError } from "@aistudy/database";
import type { Principal } from "../../lib/authorization";
import { exportMarkdownForPrincipal } from "./markdown-export-service";

const workspaceId = "22222222-2222-4222-8222-222222222222";
const otherWorkspace = "33333333-3333-4333-8333-333333333333";
const ownerUserId = "11111111-1111-4111-8111-111111111111";
const documentId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const blockId = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const principal = { userId: ownerUserId, workspaceId } as Principal;
const sourceId = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const omittedBlockId = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";

vi.mock("@aistudy/database", async (importOriginal) => ({
  ...await importOriginal<typeof import("@aistudy/database")>(),
  createLibraryRepository: vi.fn(),
}));

function runtime(library: object, rows: {
  provenance?: { context_source_refs: unknown }[];
  sources?: { index: number; title: string; page: number | null }[];
} = {}) {
  const sql = Object.assign(vi.fn((query: TemplateStringsArray) => {
    const statement = query.join();
    if (statement.includes("opening_note_provenance")) return Promise.resolve(rows.provenance ?? []);
    if (statement.includes("opening_sources")) return Promise.resolve(rows.sources ?? []);
    return Promise.resolve([]);
  }), { json: (value: unknown) => value });
  vi.mocked(createLibraryRepository).mockReturnValue(library as never);
  return { sql: { begin: (_mode: string, run: (tx: unknown) => unknown) => run(sql) } } as never;
}

function documentRow(): import("@aistudy/database").DocumentRecord {
  return {
    id: documentId,
    workspaceId,
    title: "导数笔记",
    lifecycle: "confirmed",
    schemaVersion: 1,
    currentRevisionNumber: 1,
    createdAt: new Date("2026-08-15T00:00:00.000Z"),
    updatedAt: new Date("2026-08-15T00:00:00.000Z"),
    deletedAt: null,
    blocks: [{ id: blockId, type: "paragraph", position: 0, content: { text: "正文" } }],
  };
}

describe("markdown export service", () => {
  it("exports from the session workspace and ignores a client workspace id", async () => {
    const getDocument = vi.fn().mockResolvedValue(documentRow());
    const listProperties = vi.fn().mockResolvedValue([
      { key: "tags", valueType: "json", value: ["高数"] },
    ]);
    const listRelations = vi.fn().mockResolvedValue([]);
    const result = await exportMarkdownForPrincipal(
      runtime({ getDocument, listProperties, listRelations }),
      principal,
      { documentId, workspaceId: otherWorkspace },
    );
    expect(getDocument).toHaveBeenCalledWith({ workspaceId, documentId, redactAnswerKeys: true });
    expect(result.format).toBe("markdown");
    expect(result.lossReport.claimedLossless).toBe(false);
    expect(result.markdown).toContain("正文");
    expect(result.markdown).toContain("高数");
    expect(result.manifest.blockIdentities[0]?.blockId).toBe(blockId);
  });

  it("refuses to export a document that belongs to another workspace", async () => {
    const getDocument = vi.fn().mockRejectedValue(
      new LibraryError("WORKSPACE_MISMATCH", "not in workspace"),
    );
    await expect(
      exportMarkdownForPrincipal(
        runtime({ getDocument }),
        principal,
        { documentId },
      ),
    ).rejects.toMatchObject({ code: "WORKSPACE_FORBIDDEN", status: 403 });
  });

  it("uses admitted source metadata, drops unavailable blocks and their attachment metadata", async () => {
    const document = documentRow();
    document.blocks = [
      { ...document.blocks[0]!, content: { text: "正文", citations: [{ sourceId, sourceVersion: 1, page: 11, title: "伪造标题" }] } },
      { id: omittedBlockId, type: "attachment", position: 1, content: {
        text: "被撤回原文", filename: "private.pdf", href: "private/storage/key",
        citationBinding: { refs: [{ sourceId: omittedBlockId, sourceVersion: 1 }] },
      } },
    ];
    const result = await exportMarkdownForPrincipal(runtime({
      getDocument: vi.fn().mockResolvedValue(document),
      listProperties: vi.fn().mockResolvedValue([{ key: "opening:snippet-direct-turn" }]),
      listRelations: vi.fn().mockResolvedValue([]),
    }, { sources: [{ index: 0, title: "高数讲义", page: 11 }] }), principal, { documentId });
    expect(result.markdown).toContain("正文[^2]");
    expect(result.markdown).toContain("高数讲义，第 11 页");
    expect(result.markdown).toContain("来源已删除或不可用");
    expect(JSON.stringify(result)).not.toMatch(/被撤回原文|private\.pdf|private\/storage\/key|伪造标题/);
    expect(result.manifest.attachments).toEqual([]);
    expect(result.manifest.sourceFiles).toEqual([]);
    expect(result.manifest.blockIdentities.map((block) => block.blockId)).toEqual([blockId]);
    expect(result.lossReport.losses).toEqual([]);
  });

  it("withholds document content when the saved source is unavailable", async () => {
    const result = await exportMarkdownForPrincipal(runtime({
      getDocument: vi.fn().mockResolvedValue(documentRow()),
      listProperties: vi.fn().mockResolvedValue([{ key: "tags", valueType: "json", value: ["资料原名"] }]),
      listRelations: vi.fn().mockResolvedValue([]),
    }, { provenance: [{ context_source_refs: [{ sourceId, sourceVersion: 1 }] }] }), principal, { documentId });
    expect(result.markdown).toContain("来源已删除或不可用");
    expect(JSON.stringify(result)).not.toMatch(/导数笔记|正文|资料原名/);
    expect(result.manifest.blockIdentities).toEqual([]);
  });

  it("omits a block containing a nested protected answer", async () => {
    const document = documentRow();
    document.blocks[0]!.content = { blockNoteContent: [{ type: "solution", content: [{ text: "封存原文" }] }] };
    const result = await exportMarkdownForPrincipal(runtime({
      getDocument: vi.fn().mockResolvedValue(document),
      listProperties: vi.fn().mockResolvedValue([]),
      listRelations: vi.fn().mockResolvedValue([]),
    }), principal, { documentId });
    expect(JSON.stringify(result)).not.toContain("封存原文");
    expect(result.manifest.blockIdentities).toEqual([]);
  });

  it("records relations and extra properties as structured losses", async () => {
    const getDocument = vi.fn().mockResolvedValue(documentRow());
    const listProperties = vi.fn().mockResolvedValue([
      { key: "tags", valueType: "json", value: [] },
      { key: "flagged", valueType: "boolean", value: true },
    ]);
    const listRelations = vi.fn().mockResolvedValue([{ id: "rel-1" }]);
    const result = await exportMarkdownForPrincipal(
      runtime({ getDocument, listProperties, listRelations }),
      principal,
      { documentId },
    );
    expect(result.lossReport.losses.map((loss) => loss.code).sort()).toEqual([
      "custom-properties",
      "relations",
    ]);
  });
});
