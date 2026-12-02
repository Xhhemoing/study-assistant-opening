import { describe, expect, it } from "vitest";
import { parseSuperAgentGeneratedResult } from "./super-agent-executor";

describe("super-agent response projection", () => {
  it("cites a Markdown passage without a page and namespaces appActions to the step ID", () => {
    const passage = { id: "chunk", sourceId: "11111111-1111-4111-8111-111111111111", sourceVersion: 3, label: "Lecture", page: null, text: "A theorem." };
    const action = { kind: "create_course", id: "ignored", label: "Create", title: "Calculus" };
    const parsed = parseSuperAgentGeneratedResult("cited_answer", JSON.stringify({
      summaryText: "Start with limits.",
      citedPassageIds: ["chunk"],
      appActions: [action],
    }), [passage], "step");
    expect(parsed.publicResult).toMatchObject({
      summaryText: "Start with limits.",
      appActions: [{ ...action, id: "step:1" }],
      citations: [{ sourceId: passage.sourceId, sourceVersion: 3, label: "Lecture", excerpt: "A theorem." }],
    });
  });

  it("rejects an empty citation list when passages were supplied without appActions", () => {
    const passage = { id: "chunk", sourceId: "source", sourceVersion: 3, label: "Lecture", page: 7, text: "A theorem." };
    expect(() => parseSuperAgentGeneratedResult("cited_answer", JSON.stringify({
      summaryText: "Ungrounded claim.",
      citedPassageIds: [],
    }), [passage], "step")).toThrow("could not be verified");
  });

  it("keeps generated quiz references private and publishes candidate card bodies", () => {
    const quiz = parseSuperAgentGeneratedResult("blind_quiz", JSON.stringify({ questions: [
      { prompt: "Pick a prime", choices: ["5", "6"], correctChoiceIndex: 0, referenceAnswer: "5 is prime" },
    ] }), [], "step");
    expect(quiz.quizReferences).toEqual([{ questionId: "step:1", answer: "5 is prime", correctChoice: "5" }]);
    expect(JSON.stringify(quiz.publicResult)).not.toContain("5 is prime");
    const cards = [{ front: "What is a prime?", back: "A number with exactly two positive divisors." }];
    expect(parseSuperAgentGeneratedResult("candidate_cards", JSON.stringify({ summaryText: "Primes", cards }), [], "step")
      .publicResult.candidateCards).toEqual(cards);
  });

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
