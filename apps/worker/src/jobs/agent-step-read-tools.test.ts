import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Sql, TransactionSql } from "postgres";

const mockLockAgentStepSources = vi.fn();
const mockListChunksAtVersion = vi.fn();
const mockListCards = vi.fn();
const mockListMemoryContext = vi.fn();
const mockSystemQueryReader = vi.fn();
const mockGetDocument = vi.fn();

vi.mock("./agent-step-sources", async importOriginal => ({
  ...await importOriginal<typeof import("./agent-step-sources")>(),
  lockAgentStepSources: (...args: unknown[]) => mockLockAgentStepSources(...args),
}));

vi.mock("@aistudy/database", async importOriginal => ({
  ...await importOriginal<typeof import("@aistudy/database")>(),
  createOpeningSourceChunksRepository: () => ({
    listChunksAtVersion: (...args: unknown[]) => mockListChunksAtVersion(...args),
  }),
  createCardRepository: () => ({
    listCards: (...args: unknown[]) => mockListCards(...args),
  }),
  createLibraryRepository: () => ({
    getDocument: (...args: unknown[]) => mockGetDocument(...args),
  }),
  createOpeningMemoryRepository: () => ({
    listContext: (...args: unknown[]) => mockListMemoryContext(...args),
  }),
  createScopedOpeningSystemQueryReader: () => (...args: unknown[]) => mockSystemQueryReader(...args),
}));

import { executeAgentStepReadTool } from "./agent-step-read-tools";

const scope = {
  workspaceId: "11111111-1111-4111-8111-111111111111",
  ownerUserId: "22222222-2222-4222-8222-222222222222",
};
const sourceId = "33333333-3333-4333-8333-333333333333";
const courseId = "44444444-4444-4444-8444-444444444444";
const dummySql = {} as Sql;

function makeTx(rows: unknown[] = []) {
  const queries: Array<{ text: string; values: unknown[] }> = [];
  const fn = vi.fn(async (strings: TemplateStringsArray, ...values: unknown[]) => {
    queries.push({ text: strings.join("?").replace(/\s+/gu, " ").trim(), values });
    return rows;
  });
  return { tx: fn as unknown as TransactionSql, queries };
}

describe("executeAgentStepReadTool", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("queries opening_sources metadata only (never raw opening_source_chunks), matches exclusively via listChunksAtVersion, and returns addedPassages", async () => {
    const { tx, queries } = makeTx([{ id: sourceId }]);
    mockLockAgentStepSources.mockResolvedValue([
      { id: sourceId, version: 2, label: "Math Notes.md", policyRevision: 1, region: "cn-east" },
    ]);
    mockListChunksAtVersion.mockResolvedValue([
      { id: "chunk-1", sourceId, sourceVersion: 2, page: 1, text: "Integral theorem 100%_ok" },
      { id: "chunk-2", sourceId, sourceVersion: 2, page: 2, text: "Unrelated text" },
    ]);

    const result = await executeAgentStepReadTool(
      { sql: dummySql, tx, scope, materialUse: "citation", defaultCourseId: null, lockedSources: [], now: new Date("2026-12-02T00:00:00Z") },
      "search_material_content",
      JSON.stringify({ query: "100%_ok" }),
    );

    expect(queries[0]!.text).toContain("FROM opening_sources s");
    expect(queries[0]!.text).not.toContain("opening_source_chunks");
    expect(queries[0]!.text).toContain("opening_privacy_exclusions");
    expect(queries[0]!.text).toContain("mock_exam");
    expect(mockLockAgentStepSources).toHaveBeenCalledWith(tx, scope, [sourceId], {}, [], true);
    expect(mockListChunksAtVersion).toHaveBeenCalledWith(scope, sourceId, 2);
    expect(result.payload).toEqual([
      { id: "chunk-1", source_id: sourceId, page: 1, excerpt: "Integral theorem 100%_ok", name: "Math Notes.md" },
    ]);
    expect(result.addedSources).toEqual([
      { id: sourceId, version: 2, label: "Math Notes.md", policyRevision: 1, region: "cn-east" },
    ]);
    expect(result.addedPassages).toEqual([
      { id: "chunk-1", sourceId, sourceVersion: 2, label: "Math Notes.md", page: 1, text: "Integral theorem 100%_ok" },
    ]);
  });

  it("locks all eligible sources once in global id ASC order and lazily scans newest-first beyond 20 sources", async () => {
    const newerBatch = Array.from({ length: 20 }, (_, i) => ({
      id: `ffff3333-3333-4333-8333-${String(20 - i).padStart(12, "0")}`,
    }));
    const olderSourceId = "00009999-9999-4999-8999-999999999999";
    const allRows = [...newerBatch, { id: olderSourceId }];
    const { tx } = makeTx(allRows);

    const expectedSortedIds = allRows.map(row => row.id).sort();
    mockLockAgentStepSources.mockResolvedValueOnce(
      expectedSortedIds.map(id => ({
        id,
        version: 1,
        label: id === olderSourceId ? "Older.md" : "Recent.md",
        policyRevision: 1,
        region: "cn-east",
      })),
    );
    const scannedOrder: string[] = [];
    mockListChunksAtVersion.mockImplementation(async (_scope: unknown, id: string) => {
      scannedOrder.push(id);
      return id === olderSourceId
        ? [{ id: "chunk-older", sourceId: olderSourceId, sourceVersion: 1, page: 4, text: "Laplace transform definition" }]
        : [{ id: `chunk-${id}`, sourceId: id, sourceVersion: 1, page: 1, text: "Unrelated content" }];
    });

    const result = await executeAgentStepReadTool(
      { sql: dummySql, tx, scope, materialUse: "citation", defaultCourseId: null, lockedSources: [], now: new Date("2026-12-02T00:00:00Z") },
      "search_material_content",
      JSON.stringify({ query: "Laplace" }),
    );

    expect(mockLockAgentStepSources).toHaveBeenCalledTimes(1);
    expect(mockLockAgentStepSources).toHaveBeenCalledWith(tx, scope, expectedSortedIds, {}, [], true);
    expect(scannedOrder[0]).toBe(newerBatch[0]!.id);
    expect(scannedOrder.at(-1)).toBe(olderSourceId);
    expect(result.payload).toEqual([
      { id: "chunk-older", source_id: olderSourceId, page: 4, excerpt: "Laplace transform definition", name: "Older.md" },
    ]);
    expect(result.addedSources).toEqual([
      { id: olderSourceId, version: 1, label: "Older.md", policyRevision: 1, region: "cn-east" },
    ]);
  });

  it("routes list_notes through createScopedOpeningSystemQueryReader to enforce note provenance privacy fences", async () => {
    const { tx, queries } = makeTx([]);
    mockSystemQueryReader.mockResolvedValue({
      data: [{ id: "note-1", title: "Limits Summary", revision: 2, updatedAt: "2026-12-02T00:00:00Z", contentWithheld: true }],
    });

    const result = await executeAgentStepReadTool(
      { sql: dummySql, tx, scope, materialUse: "citation", defaultCourseId: null, lockedSources: [], now: new Date("2026-12-02T00:00:00Z") },
      "list_notes",
      "{}",
    );

    expect(queries).toHaveLength(0);
    expect(mockSystemQueryReader).toHaveBeenCalledWith(
      { name: "notes", arguments: { limit: 10, offset: 0 } },
      expect.any(AbortSignal),
    );
    expect(result.payload).toEqual([
      { id: "note-1", title: "Limits Summary", revision: 2, updatedAt: "2026-12-02T00:00:00Z", contentWithheld: true },
    ]);
  });

  it("uses cardReadable repository in list_review_cards and omits answer keys (back)", async () => {
    const { tx } = makeTx([{ card_id: "card-1", due_at: "2026-12-03T00:00:00Z" }]);
    mockListCards.mockResolvedValue([
      { id: "card-1", front: "What is lim sin(x)/x?", back: "SECRET ANSWER 1", courseId, tags: ["calc"], archived: false, createdAt: "2026-12-01T00:00:00Z" },
    ]);

    const result = await executeAgentStepReadTool(
      { sql: dummySql, tx, scope, materialUse: "citation", defaultCourseId: null, lockedSources: [], now: new Date("2026-12-02T00:00:00Z") },
      "list_review_cards",
      JSON.stringify({ courseId }),
    );

    expect(mockListCards).toHaveBeenCalledWith({ workspaceId: scope.workspaceId, ownerUserId: scope.ownerUserId });
    expect(result.payload).toEqual([
      { id: "card-1", front: "What is lim sin(x)/x?", course_id: courseId, tags: ["calc"], due_at: "2026-12-03T00:00:00Z" },
    ]);
    expect(JSON.stringify(result.payload)).not.toContain("SECRET ANSWER");
  });

  it("uses createOpeningMemoryRepository.listContext in list_memories and rejects non-string filters", async () => {
    const { tx } = makeTx([]);
    const now = new Date("2026-12-02T00:00:00Z");
    mockListMemoryContext.mockResolvedValue({
      memories: [{ id: "m1", courseId, kind: "confirmed", text: "Prefers worked examples", createdAt: now.toISOString(), updatedAt: now.toISOString() }],
    });

    const ok = await executeAgentStepReadTool(
      { sql: dummySql, tx, scope, materialUse: "citation", defaultCourseId: courseId, lockedSources: [], now },
      "list_memories",
      "{}",
    );
    expect(mockListMemoryContext).toHaveBeenCalledWith(scope, now.toISOString(), courseId, "citation");
    expect(ok.payload).toHaveLength(1);

    const bad = await executeAgentStepReadTool(
      { sql: dummySql, tx, scope, materialUse: "citation", defaultCourseId: courseId, lockedSources: [], now },
      "list_memories",
      JSON.stringify({ courseId: 123 }),
    );
    expect(bad.payload).toEqual([]);
    expect(mockListMemoryContext).toHaveBeenCalledTimes(1);
  });

  it("filters hidden, unavailable, and mock_exam sources out of list_courses counts", async () => {
    const { tx, queries } = makeTx([{ id: courseId, title: "Math", description: null, material_count: 1 }]);
    await executeAgentStepReadTool(
      { sql: dummySql, tx, scope, materialUse: "citation", defaultCourseId: null, lockedSources: [], now: new Date("2026-12-02T00:00:00Z") },
      "list_courses",
      "{}",
    );
    expect(queries[0]!.text).toContain("s.upload_state = 'uploaded'");
    expect(queries[0]!.text).toContain("opening_privacy_exclusions");
    expect(queries[0]!.text).toContain("opening_source_versions");
    expect(queries[0]!.text).toContain("mock_exam");
  });

  it("enforces spoiler and privacy fences on get_material_detail and read_note", async () => {
    const { tx: deniedTx, queries: deniedQueries } = makeTx([]);
    const denied = await executeAgentStepReadTool(
      { sql: dummySql, tx: deniedTx, scope, materialUse: "citation", defaultCourseId: null, lockedSources: [], now: new Date("2026-12-02T00:00:00Z") },
      "get_material_detail",
      JSON.stringify({ sourceId }),
    );
    expect(denied.payload).toBeNull();
    expect(deniedQueries[0]!.text).toContain("opening_privacy_exclusions");
    expect(deniedQueries[0]!.text).toContain("mock_exam");
    expect(mockListChunksAtVersion).not.toHaveBeenCalled();

    const noteId = "55555555-5555-4555-8555-555555555555";
    const { tx: taintedNoteTx } = makeTx([]);
    const tainted = await executeAgentStepReadTool(
      { sql: dummySql, tx: taintedNoteTx, scope, materialUse: "citation", defaultCourseId: null, lockedSources: [], now: new Date("2026-12-02T00:00:00Z") },
      "read_note",
      JSON.stringify({ noteId }),
    );
    expect(tainted.payload).toBeNull();
    expect(mockGetDocument).not.toHaveBeenCalled();

    const { tx: okNoteTx } = makeTx([{ id: noteId, title: "Summary", value: ["calc"] }]);
    mockGetDocument.mockResolvedValue({
      id: noteId, title: "Summary", blocks: [{ id: "b1", type: "paragraph", content: { text: "Chain rule body" } }],
    });
    const note = await executeAgentStepReadTool(
      { sql: dummySql, tx: okNoteTx, scope, materialUse: "citation", defaultCourseId: null, lockedSources: [], now: new Date("2026-12-02T00:00:00Z") },
      "read_note",
      JSON.stringify({ noteId }),
    );
    expect(note.payload).toEqual({ id: noteId, title: "Summary", tags: ["calc"], blocksText: "Chain rule body" });
    expect(mockGetDocument).toHaveBeenCalledWith({ workspaceId: scope.workspaceId, documentId: noteId, redactAnswerKeys: true });

    const rawChunkText = "a".repeat(720);
    mockLockAgentStepSources.mockResolvedValue([{ id: sourceId, version: 1, label: "lec.pdf", policyRevision: 0, region: "cn" }]);
    mockListChunksAtVersion.mockResolvedValue([{ id: "c1", page: 1, slideLabel: null, text: rawChunkText }]);
    const { tx: okSourceTx } = makeTx([{ id: sourceId, name: "lec.pdf", mime: "application/pdf", bytes: 10, version: 1, upload_state: "uploaded", parse_state: "ready", processing_policy: "regional_cloud", excluded: false }]);
    const detail = await executeAgentStepReadTool(
      { sql: dummySql, tx: okSourceTx, scope, materialUse: "citation", defaultCourseId: null, lockedSources: [{ id: sourceId, version: 1, label: "lec.pdf", policyRevision: 0, region: "cn" }], now: new Date("2026-12-02T00:00:00Z") },
      "get_material_detail",
      JSON.stringify({ sourceId }),
    );
    expect(detail.addedPassages[0]?.text).toHaveLength(720);
    expect((detail.payload as { previewChunks: Array<{ excerpt: string }> }).previewChunks[0]?.excerpt).toHaveLength(500);

    mockLockAgentStepSources.mockClear();
    const { tx: queuedSourceTx } = makeTx([{ id: sourceId, name: "pending.pdf", mime: "application/pdf", bytes: 10, version: 1, upload_state: "uploaded", parse_state: "queued", processing_policy: "regional_cloud", excluded: false }]);
    const unreadyDetail = await executeAgentStepReadTool(
      { sql: dummySql, tx: queuedSourceTx, scope, materialUse: "citation", defaultCourseId: null, lockedSources: [], now: new Date("2026-12-02T00:00:00Z") },
      "get_material_detail",
      JSON.stringify({ sourceId }),
    );
    expect(mockLockAgentStepSources).not.toHaveBeenCalled();
    expect(unreadyDetail.payload).toMatchObject({ id: sourceId, parse_state: "queued", chunkCount: 0, previewChunks: [] });
  });

  it("strips all secrets in list_external_connections and omits card backs in get_review_summary", async () => {
    const connRows = [{ id: "conn-1", kind: "imap", label: "Inbox", state: "active", last_success_at: null }];
    const prefRows = [{
      connectors: [{
        id: "mcp-1", protocol: "mcp", label: "Docs MCP", endpointUrl: "https://mcp.example/rpc",
        enabled: true, cachedCapabilities: ["resources"], lastCheckedAt: "2026-12-01T00:00:00Z",
        encryptedToken: { ciphertext: "TOP_SECRET_CIPHER" },
        secretSha256: "TOP_SECRET_HASH",
        inboundTokens: [{ secretSha256: "TOP_SECRET_INBOUND" }],
      }],
    }];
    let callIdx = 0;
    const tx = vi.fn(async () => (callIdx++ === 0 ? connRows : prefRows)) as unknown as TransactionSql;
    const ext = await executeAgentStepReadTool(
      { sql: dummySql, tx, scope, materialUse: "citation", defaultCourseId: null, lockedSources: [], now: new Date("2026-12-02T00:00:00Z") },
      "list_external_connections",
      "{}",
    );
    expect(JSON.stringify(ext.payload)).not.toContain("TOP_SECRET");
    expect(ext.payload).toEqual({
      connections: connRows,
      protocolConnectors: [{
        id: "mcp-1", protocol: "mcp", label: "Docs MCP", endpointUrl: "https://mcp.example/rpc",
        enabled: true, cachedCapabilities: ["resources"], lastCheckedAt: "2026-12-01T00:00:00Z",
      }],
    });

    const now = new Date("2026-12-02T12:00:00Z");
    const { tx: reviewTx } = makeTx([{ card_id: "c1", due_at: "2026-12-02T10:00:00Z" }, { card_id: "c2", due_at: "2026-12-03T00:00:00Z" }]);
    mockListCards.mockResolvedValue([
      { id: "c1", front: "Q1", back: "HIDDEN_BACK_1", courseId, archived: false },
      { id: "c2", front: "Q2", back: "HIDDEN_BACK_2", courseId, archived: false },
    ]);
    const summary = await executeAgentStepReadTool(
      { sql: dummySql, tx: reviewTx, scope, materialUse: "citation", defaultCourseId: null, lockedSources: [], now },
      "get_review_summary",
      JSON.stringify({ courseId }),
    );
    expect(summary.payload).toMatchObject({ totalActive: 2, dueNow: 1, dueWithin24h: 2 });
    expect(JSON.stringify(summary.payload)).not.toContain("HIDDEN_BACK");
  });

  it("queries error ledger tables, explanation profile, and learner state summary", async () => {
    const { tx: ledgerTx, queries: ledgerQueries } = makeTx([]);
    await executeAgentStepReadTool(
      { sql: dummySql, tx: ledgerTx, scope, materialUse: "citation", defaultCourseId: null, lockedSources: [], now: new Date("2026-12-02T00:00:00Z") },
      "get_error_ledger",
      JSON.stringify({ courseId }),
    );
    expect(ledgerQueries[0]!.text).toContain("opening_learning_observations");
    expect(ledgerQueries[1]!.text).toContain("opening_tutor_anomaly_escalations");
    expect(ledgerQueries[2]!.text).toContain("opening_retest_activities");

    mockSystemQueryReader
      .mockResolvedValueOnce({ data: [{ skill: "limits" }] })
      .mockResolvedValueOnce({ data: [{ attemptCount: 1 }] });
    const { tx: stateTx } = makeTx([]);
    const state = await executeAgentStepReadTool(
      { sql: dummySql, tx: stateTx, scope, materialUse: "citation", defaultCourseId: null, lockedSources: [], now: new Date("2026-12-02T00:00:00Z") },
      "get_learner_state_summary",
      "{}",
    );
    expect(state.payload).toEqual({ learnerState: [{ skill: "limits" }], examSprint: [{ attemptCount: 1 }] });
  });
});
