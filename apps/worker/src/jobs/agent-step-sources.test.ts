import { describe, expect, it, vi } from "vitest";
import { rankAgentStepPassages, readAgentStepPassages, resolveAgentStepSourceIds } from "./agent-step-sources";

const chunksMocks = vi.hoisted(() => ({ listChunksAtVersion: vi.fn() }));
vi.mock("@aistudy/database", async original => ({
  ...await original<typeof import("@aistudy/database")>(),
  createOpeningSourceChunksRepository: () => ({ listChunksAtVersion: chunksMocks.listChunksAtVersion }),
}));

describe("agent step source retrieval", () => {
  it("ranks a later-page matching chunk ahead of early generic chunks", () => {
    const passages = rankAgentStepPassages([
      { id: "p1", sourceId: "s", sourceVersion: 1, label: "doc", page: 1, text: "Introduction and overview" },
      { id: "p2", sourceId: "s", sourceVersion: 1, label: "doc", page: 9, text: "The Fourier transform converts a signal into frequency components" },
      { id: "p3", sourceId: "s", sourceVersion: 1, label: "doc", page: 10, text: "Exercises" },
    ], "Explain the Fourier transform");

    expect(passages[0]?.id).toBe("p2");
  });

  it("prioritizes page-anchored passages while still retrieving matching later-page passages across the full document", async () => {
    chunksMocks.listChunksAtVersion.mockResolvedValueOnce([
      { id: "c1", page: 1, text: "General introduction" },
      { id: "c2", page: 2, text: "Anchored page summary" },
      { id: "c9", page: 9, text: "Laplace transform definition and convergence region" },
    ]);
    const passages = await readAgentStepPassages(
      {} as never,
      { workspaceId: "ws", ownerUserId: "u" },
      [{ id: "src-1", version: 1, label: "Notes", policyRevision: 1 }],
      "Laplace transform convergence",
      true,
      { sourceId: "src-1", page: 2 },
    );

    expect(chunksMocks.listChunksAtVersion).toHaveBeenCalledWith(
      { workspaceId: "ws", ownerUserId: "u" }, "src-1", 1, undefined,
    );
    expect(passages.map(item => item.id)).toEqual(["c2", "c9", "c1"]);
  });

  it("keeps explicit chunkId anchors pinned to the selected chunk", async () => {
    chunksMocks.listChunksAtVersion.mockResolvedValueOnce([
      { id: "c2", page: 2, text: "Targeted exercise prompt" },
      { id: "c3", page: 2, text: "Unrelated exercise on same page" },
    ]);
    const passages = await readAgentStepPassages(
      {} as never,
      { workspaceId: "ws", ownerUserId: "u" },
      [{ id: "src-1", version: 1, label: "Notes", policyRevision: 1 }],
      "Targeted exercise",
      true,
      { sourceId: "src-1", page: 2, chunkId: "C2" },
    );

    expect(chunksMocks.listChunksAtVersion).toHaveBeenCalledWith(
      { workspaceId: "ws", ownerUserId: "u" }, "src-1", 1, [2],
    );
    expect(passages.map(item => item.id)).toEqual(["c2"]);
  });

  it("uses course-ready source ids when no explicit source selection exists", async () => {
    await expect(resolveAgentStepSourceIds([], "course-1", async () => ["source-a", "source-b"])).resolves.toEqual(["source-a", "source-b"]);
    await expect(resolveAgentStepSourceIds(["explicit"], "course-1", async () => ["ignored"])).resolves.toEqual(["explicit"]);
  });

  it("stratifies unanchored generic analysis across all chunks instead of taking only pages 1..32", () => {
    const many = Array.from({ length: 96 }, (_, i) => ({
      id: `c${i + 1}`, sourceId: "src-1", sourceVersion: 1, label: "doc", page: i + 1,
      text: `Section ${i + 1} 的核心内容与例题分析`,
    }));
    const top32 = rankAgentStepPassages(many, "请结合上传的题目或材料进行解析与讲解").slice(0, 32);
    expect(top32).toHaveLength(32);
    expect(top32[0]?.page).toBe(1);
    expect(top32.at(-1)?.page).toBe(96);
    expect(top32.some(item => (item.page ?? 0) > 60)).toBe(true);
  });
});
