import { describe, expect, it } from "vitest";
import { parseSuperAgentGeneratedResult } from "./super-agent-executor";

describe("super-agent response projection", () => {
  it("drops provider quiz summaries and answer keys at every level", () => {
    const result = parseSuperAgentGeneratedResult("blind_quiz", JSON.stringify({
      summaryText: "the answer is SECRET", answerKey: ["SECRET"],
      questions: [{ prompt: "What follows?", choices: ["A", "B"], correctAnswer: "SECRET", solution: "SECRET", explanation: "SECRET" }],
    }), [], "step");
    expect(result.publicResult.blindQuizQuestions).toEqual([{ questionId: "step:1", prompt: "What follows?", choices: ["A", "B"] }]);
    expect(JSON.stringify(result)).not.toContain("SECRET");
  });

  it("derives citations from the exact passages supplied to the provider", () => {
    const passage = { id: "chunk", sourceId: "source", sourceVersion: 3, label: "Lecture", page: 7, text: "A theorem." };
    const parsed = (id: string) => parseSuperAgentGeneratedResult("cited_answer", JSON.stringify({
      summaryText: "A grounded answer.", citedPassageIds: [id], page: 99,
    }), [passage], "step");
    expect(parsed("chunk").publicResult.citations).toEqual([{ sourceId: "source", sourceVersion: 3, page: 7, label: "Lecture", excerpt: "A theorem." }]);
    expect(() => parsed("invented")).toThrow("could not be verified");
  });
});
