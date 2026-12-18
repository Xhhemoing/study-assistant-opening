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
  it("projects action and progress fields without nested private values", () => {
    const action = { kind: "create_review_cards", id: "cards", label: "Review", cards: [{ front: "Question", back: "Answer" }] };
    const trace = { phase: "Reading materials", detail: "Two passages" };
    const safe = sanitizeAgentStepPublicResult({ summaryText: "Ready", appActions: [{ ...action, private: true,
      cards: [{ ...action.cards[0], private: true }] }], thinkingTrace: [{ ...trace, private: true }] });
    expect(safe).toMatchObject({ appActions: [action], thinkingTrace: [trace] });
    expect(JSON.stringify(safe)).not.toContain("private");
    expect(agentStepPublicResultSchema.parse(safe)).toEqual(safe);
  });
  it.each(["//example.com/opening/today", "/opening/../login", "/opening/%2e%2e/login", "/opening/agent\\other"])(
    "rejects unsafe stored route %s", href => {
      expect(sanitizeAgentStepPublicResult({ summaryText: "Ready", appActions: [{ id: "go", kind: "open_route", label: "Open", href }] })).toBeNull();
    },
  );
  it("accepts steering with no new steps and rejects invalid instructions and revisions", () => {
    expect(steerAgentRunRequestSchema.parse({ instruction: " Retry ", context: { deferredRevision: 2 } })).toEqual({ instruction: "Retry", context: { deferredRevision: 2 } });
    expect(steerAgentRunRequestSchema.safeParse({ instruction: " ", expectedRevision: 0 }).success).toBe(false);
  });
});
