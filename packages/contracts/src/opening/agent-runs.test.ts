import { describe, expect, it } from "vitest";
import {
  agentStepPublicResultSchema, blindQuizPublicQuestionSchema, sanitizeAgentStepPublicResult, steerAgentRunRequestSchema,
} from "./agent-runs";

describe("public agent results", () => {
  const question = { questionId: "q1", prompt: "Choose a prime", choices: ["2", "4"] };
  it.each(["answerKey", "correctAnswer", "solution", "explanation"])("rejects and redacts %s", field => {
    const raw = { summaryText: "Quiz ready", blindQuizQuestions: [{ ...question, [field]: "secret" }], privateKeys: ["secret"] };
    expect(blindQuizPublicQuestionSchema.safeParse(raw.blindQuizQuestions[0]).success).toBe(false);
    const safe = sanitizeAgentStepPublicResult(raw);
    expect(safe).toEqual({ summaryText: "Quiz ready", blindQuizQuestions: [question], citations: [], proposalIds: [], artifactRefs: [] });
    expect(agentStepPublicResultSchema.parse(safe)).toEqual(safe);
  });
  it("keeps malformed stored results out of the public snapshot", () => {
    expect(sanitizeAgentStepPublicResult({ summaryText: "Quiz", blindQuizQuestions: [{ ...question, choices: [{ answer: "secret" }] }] })).toBeNull();
  });
  it("accepts steering with no new steps and rejects invalid instructions and revisions", () => {
    expect(steerAgentRunRequestSchema.parse({ instruction: " Retry " })).toEqual({ instruction: "Retry" });
    expect(steerAgentRunRequestSchema.safeParse({ instruction: " ", expectedRevision: 0 }).success).toBe(false);
  });
});
