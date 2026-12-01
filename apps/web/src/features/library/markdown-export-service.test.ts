import { describe, expect, it, vi } from "vitest";
import { createLibraryRepository, createOpeningSourceChunksRepository, LibraryError } from "@aistudy/database";
import { importMarkdown } from "@aistudy/domain";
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
const sealedBlockId = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";
const historicalChildId = "ffffffff-ffff-4fff-8fff-ffffffffffff";
const historicalContainer = {
  id: sealedBlockId, type: "paragraph", position: 1,
  content: { blockNoteContent: [{ id: historicalChildId.toUpperCase(), type: "paragraph", content: "Historical nested answer" }] },
};
const answerProvenance = { workspace_id: workspaceId, context_source_refs: [{ answerKeyBlockIds: [historicalChildId] }] };

vi.mock("@aistudy/database", async (importOriginal) => ({
  ...await importOriginal<typeof import("@aistudy/database")>(),
  createLibraryRepository: vi.fn(),
  createOpeningSourceChunksRepository: vi.fn(),
}));

function runtime(library: object, rows: {
  provenance?: { document_id?: string; workspace_id: string; context_source_refs: unknown }[];
  snapshots?: { revision: number | null; blocks: unknown }[];
  sources?: { index: number; title: string; page: number | null; source_id?: string; source_version?: number;
    pdf?: boolean; chunk_id?: string | null; page_chunks?: number; page_has_seal?: boolean }[];
  listChunksAtVersion?: ReturnType<typeof vi.fn>;
  hasBlockRelations?: boolean;
} = {}) {
  const sql = Object.assign(vi.fn((query: TemplateStringsArray, ...params: unknown[]) => {
    const statement = query.join();
    if (statement.includes("opening_note_provenance")) {
      return Promise.resolve((rows.provenance ?? []).filter((row) => !row.document_id || row.document_id === params[0]));
    }
    if (statement.includes("FROM library_revisions") && statement.includes("FROM library_blocks")) return Promise.resolve(rows.snapshots ?? []);
    if (statement.includes("opening_sources")) return Promise.resolve(rows.sources ?? []);
    if (statement.includes("FROM library_relations")) return Promise.resolve([{ related: rows.hasBlockRelations ?? false }]);
    return Promise.resolve([]);
  }), { json: (value: unknown) => value });
  vi.mocked(createLibraryRepository).mockReturnValue(library as never);
  vi.mocked(createOpeningSourceChunksRepository).mockReturnValue({ listChunksAtVersion: rows.listChunksAtVersion } as never);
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
    }, { provenance: [{ workspace_id: workspaceId, context_source_refs: [{ sourceId, sourceVersion: 1 }] }] }), principal, { documentId });
    expect(result.markdown).toContain("来源已删除或不可用");
    expect(JSON.stringify(result)).not.toMatch(/导数笔记|正文|资料原名/);
    expect(result.manifest.blockIdentities).toEqual([]);
  });

  it.each([
    { page_chunks: 2, page_has_seal: false },
    { page_chunks: 1, page_has_seal: true },
  ])("admits an exact public PDF chunk while withholding page-wide citations (%j)", async (page) => {
    const publicChunkId = "11111111-1111-4111-8111-111111111112";
    const sealedChunkId = "11111111-1111-4111-8111-111111111113";
    const listChunksAtVersion = vi.fn().mockResolvedValue([{ id: publicChunkId, page: 11 }]);
    const doc = documentRow();
    doc.blocks = [
      { ...doc.blocks[0]!, content: { text: "公开区块", citedChunkIds: [publicChunkId] } },
      { id: omittedBlockId, type: "paragraph", position: 1, content: { text: "封存区块", citedChunkIds: [sealedChunkId] } },
      { id: sealedBlockId, type: "paragraph", position: 2, content: { text: "封存页摘录", sourceId, page: 11 } },
    ];
    const row = { title: "公开资料", page: 11, source_id: sourceId, source_version: 3, pdf: true };
    const result = await exportMarkdownForPrincipal(runtime({
      getDocument: vi.fn().mockResolvedValue(doc),
      listProperties: vi.fn().mockResolvedValue([]),
      listRelations: vi.fn().mockResolvedValue([]),
    }, {
      listChunksAtVersion,
      sources: [
        { ...row, index: 0, chunk_id: publicChunkId },
        { ...row, index: 1, chunk_id: sealedChunkId },
        { ...row, index: 2, chunk_id: null, ...page },
      ],
    }), principal, { documentId });
    expect(listChunksAtVersion).toHaveBeenCalledExactlyOnceWith({ workspaceId, ownerUserId }, sourceId, 3);
    expect(result.markdown).toContain("公开区块");
    expect(result.markdown).toContain("公开资料，第 11 页");
    expect(JSON.stringify(result)).not.toMatch(/封存区块|封存页摘录/u);
    expect(result.manifest.blockIdentities.map((block) => block.blockId)).toEqual([blockId]);
  });

  it("withholds a note with cross-workspace provenance even when that provenance has no sources", async () => {
    const result = await exportMarkdownForPrincipal(runtime({
      getDocument: vi.fn().mockResolvedValue(documentRow()),
      listRelations: vi.fn().mockResolvedValue([]),
    }, { provenance: [{ workspace_id: otherWorkspace, context_source_refs: [] }] }), principal, { documentId });
    expect(result.markdown).toContain("来源已删除或不可用");
    expect(JSON.stringify(result)).not.toMatch(/导数笔记|正文/u);
    expect(result.manifest.blockIdentities).toEqual([]);
  });

  it("checks each queued block endpoint when traversing nested content relations", async () => {
    const root = documentRow();
    const parent = { ...documentRow(), id: sourceId, title: "中间笔记", blocks: [] };
    const leaf = { ...documentRow(), id: omittedBlockId, title: "公开上游笔记" };
    leaf.blocks.push({ id: sealedBlockId, type: "paragraph", position: 1,
      content: { children: [{ type: "solution", text: "封存答案" }] } });
    const relation = (fromId: string, toId: string, toType: "document" | "block") => ({
      workspaceId, fromType: "document", fromId, toType, toId, relationType: "embeds",
    });
    const library = {
      getDocument: vi.fn(({ documentId: id }) => Promise.resolve([root, parent, leaf].find((doc) => doc.id === id))),
      getBlock: vi.fn().mockResolvedValue({ document: leaf }),
      listProperties: vi.fn().mockResolvedValue([]),
      listRelations: vi.fn(({ subjectId }) => Promise.resolve(subjectId === root.id ? [relation(root.id, parent.id, "document")]
        : subjectId === parent.id ? [relation(parent.id, sealedBlockId, "block"), relation(parent.id, leaf.id, "document")] : [])),
    };
    const result = await exportMarkdownForPrincipal(runtime(library), principal, { documentId });
    expect(result.markdown).toContain("来源已删除或不可用");
    expect(JSON.stringify(result)).not.toMatch(/正文|导数笔记|封存答案/u);
    expect(result.lossReport.losses).toEqual([expect.objectContaining({ code: "relations", documentId })]);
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

  it("omits a nested answer marked only by its own document's historical block IDs", async () => {
    const document = documentRow();
    document.blocks.push(historicalContainer);
    const result = await exportMarkdownForPrincipal(runtime({
      getDocument: vi.fn().mockResolvedValue(document),
      listProperties: vi.fn().mockResolvedValue([]),
      listRelations: vi.fn().mockResolvedValue([]),
    }, { provenance: [{ ...answerProvenance, document_id: documentId }] }), principal, { documentId });
    expect(result.markdown).toContain("正文");
    expect(JSON.stringify(result)).not.toContain("Historical nested answer");
    expect(result.manifest.blockIdentities.map((block) => block.blockId)).toEqual([blockId]);
  });

  it.each(["live", "historical"])("withholds a legacy copy of a parent's %s nested answer", async (location) => {
    const legacy = documentRow();
    const parent = { ...documentRow(), id: sourceId };
    if (location === "live") parent.blocks.push(historicalContainer);
    const historicalBlocks = location === "historical" ? [historicalContainer] : documentRow().blocks;
    const result = await exportMarkdownForPrincipal(runtime({
      getDocument: vi.fn(({ documentId: id }) => Promise.resolve(id === documentId ? legacy : parent)),
      listProperties: vi.fn(({ subjectId }) => Promise.resolve(subjectId === documentId ? [{
        key: "opening:writing-variant", value: { parentDocumentId: parent.id, workGroupId: parent.id },
      }] : [])),
      listRelations: vi.fn().mockResolvedValue([]),
    }, {
      provenance: [{ ...answerProvenance, document_id: parent.id }],
      snapshots: [
        { revision: null, blocks: parent.blocks },
        { revision: 1, blocks: historicalBlocks },
      ],
    }), principal, { documentId });
    expect(result.markdown).toContain("来源已删除或不可用");
    expect(result.markdown).not.toContain("正文");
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

  it("reports omitted relations on note blocks without rendering a relation footnote", async () => {
    const result = await exportMarkdownForPrincipal(runtime({
      getDocument: vi.fn().mockResolvedValue(documentRow()),
      listProperties: vi.fn().mockResolvedValue([]),
      listRelations: vi.fn().mockResolvedValue([]),
    }, { hasBlockRelations: true }), principal, { documentId });
    expect(result.markdown).toContain("正文");
    expect(result.markdown).not.toContain("[^");
    expect(result.lossReport.losses).toEqual([expect.objectContaining({ code: "relations", documentId })]);
  });

  it("embeds a GB 45438-2025 implicit metadata comment that preserves frontmatter and import round-trip", async () => {
    const result = await exportMarkdownForPrincipal(runtime({
      getDocument: vi.fn().mockResolvedValue(documentRow()),
      listProperties: vi.fn().mockResolvedValue([{ key: "tags", valueType: "json", value: ["高数"] }]),
      listRelations: vi.fn().mockResolvedValue([]),
    }), principal, { documentId });

    expect(result.markdown.startsWith("---\n")).toBe(true);
    const labelMatch = result.markdown.match(/<!-- aistudy-ai-label: (\{[^\n]+\}) -->/);
    expect(labelMatch).not.toBeNull();
    const meta = JSON.parse(labelMatch![1]!) as Record<string, unknown>;
    expect(meta).toMatchObject({
      standard: "GB-45438-2025",
      provider: "AIstudy",
      generatedByAi: true,
      kind: "export",
      contentId: documentId,
    });
    expect(typeof meta.generatedAt).toBe("string");

    const imported = importMarkdown(result.markdown);
    expect(imported.document.id).toBe(documentId);
    expect(imported.document.title).toBe("导数笔记");
    expect(imported.document.tags).toEqual(["高数"]);
    expect(imported.document.blocks).toEqual([
      { id: blockId, kind: "paragraph", text: "正文", links: [] },
    ]);
  });
});
