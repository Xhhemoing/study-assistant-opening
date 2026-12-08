import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Sql, TransactionSql } from "postgres";

const mockLockAgentStepSources = vi.fn();
const mockListChunksAtVersion = vi.fn();
const mockListCards = vi.fn();
const mockListMemoryContext = vi.fn();
const mockSystemQueryReader = vi.fn();

vi.mock("./agent-step-sources", () => ({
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

  it("enforces zero answer/back leakage across search, notes, review cards, and memories when sealSession or X-Seal-Session: 1 is active", async () => {
    const { tx } = makeTx([{ id: sourceId, card_id: "card-1", due_at: "2026-12-03T00:00:00Z" }]);
    const now = new Date("2026-12-02T00:00:00Z");

    mockLockAgentStepSources.mockResolvedValue([
      { id: sourceId, version: 1, label: "Exam Prep.pdf", policyRevision: 1, region: "cn-east" },
    ]);
    mockListChunksAtVersion.mockResolvedValue([
      {
        id: "chunk-sealed",
        sourceId,
        sourceVersion: 1,
        page: 1,
        text: "Problem 1: Compute contour integral.\nAnswer: SECRET_CONTOUR_2PI_I",
      },
    ]);
    mockSystemQueryReader.mockResolvedValue({
      data: [
        {
          id: "note-1",
          title: "Residue Cheat Sheet",
          content: "SECRET_NOTE_BODY_ANSWER",
          back: "SECRET_NOTE_BACK",
          answer: "SECRET_NOTE_ANSWER",
          revision: 1,
        },
      ],
    });
    mockListCards.mockResolvedValue([
      {
        id: "card-1",
        front: "State Cauchy's theorem.\n参考答案：SECRET_FRONT_LEAK",
        back: "SECRET_CARD_BACK",
        courseId,
        tags: ["complex"],
        archived: false,
        createdAt: now.toISOString(),
      },
    ]);
    mockListMemoryContext.mockResolvedValue({
      memories: [
        {
          id: "mem-1",
          courseId,
          kind: "confirmed",
          text: "Remember singularity orientation.\n正确答案：SECRET_MEMORY_ANSWER",
          createdAt: now.toISOString(),
          updatedAt: now.toISOString(),
        },
      ],
    });

    const sealedCtx = {
      sql: dummySql,
      tx,
      scope,
      materialUse: "practice" as const,
      defaultCourseId: courseId,
      lockedSources: [],
      now,
      requestHeaders: new Headers({ "X-Seal-Session": "1" }),
    };

    const searchRes = await executeAgentStepReadTool(
      sealedCtx,
      "search_material_content",
      JSON.stringify({ query: "contour" }),
    );
    const notesRes = await executeAgentStepReadTool(sealedCtx, "list_notes", "{}");
    const cardsRes = await executeAgentStepReadTool(sealedCtx, "list_review_cards", "{}");
    const memoriesRes = await executeAgentStepReadTool(sealedCtx, "list_memories", "{}");

    const combinedWireDump = JSON.stringify({
      searchRes,
      notesRes,
      cardsRes,
      memoriesRes,
    });

    expect(combinedWireDump).not.toContain("SECRET_CONTOUR_2PI_I");
    expect(combinedWireDump).not.toContain("SECRET_NOTE_BODY_ANSWER");
    expect(combinedWireDump).not.toContain("SECRET_NOTE_BACK");
    expect(combinedWireDump).not.toContain("SECRET_NOTE_ANSWER");
    expect(combinedWireDump).not.toContain("SECRET_CARD_BACK");
    expect(combinedWireDump).not.toContain("SECRET_FRONT_LEAK");
    expect(combinedWireDump).not.toContain("SECRET_MEMORY_ANSWER");

    expect(notesRes.payload).toEqual([
      { id: "note-1", title: "Residue Cheat Sheet", revision: 1, contentWithheld: true },
    ]);
    expect(cardsRes.payload).toEqual([
      {
        id: "card-1",
        front: "State Cauchy's theorem.",
        course_id: courseId,
        tags: ["complex"],
        due_at: "2026-12-03T00:00:00Z",
      },
    ]);
  });
});
