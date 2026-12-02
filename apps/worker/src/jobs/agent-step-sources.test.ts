import { describe, expect, it } from "vitest";
import { rankAgentStepPassages, resolveAgentStepSourceIds } from "./agent-step-sources";

describe("agent step source retrieval", () => {
  it("ranks a later-page matching chunk ahead of early generic chunks", () => {
    const passages = rankAgentStepPassages([
      { id: "p1", sourceId: "s", sourceVersion: 1, label: "doc", page: 1, text: "Introduction and overview" },
      { id: "p2", sourceId: "s", sourceVersion: 1, label: "doc", page: 9, text: "The Fourier transform converts a signal into frequency components" },
      { id: "p3", sourceId: "s", sourceVersion: 1, label: "doc", page: 10, text: "Exercises" },
    ], "Explain the Fourier transform");

    expect(passages[0]?.id).toBe("p2");
  });

  it("uses course-ready source ids when no explicit source selection exists", async () => {
    await expect(resolveAgentStepSourceIds([], "course-1", async () => ["source-a", "source-b"])).resolves.toEqual(["source-a", "source-b"]);
    await expect(resolveAgentStepSourceIds(["explicit"], "course-1", async () => ["ignored"])).resolves.toEqual(["explicit"]);
  });
});
