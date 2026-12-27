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
  it("recovers verified same-page passage keys from saved citation refs", () => {
    const ids = ["11111111-1111-4111-8111-111111111111", "22222222-2222-4222-8222-222222222222"];
    const citation = { sourceId: "33333333-3333-4333-8333-333333333333", sourceVersion: 2, page: 7, label: "Notes" };
    const result = sanitizeAgentStepPublicResult({ summaryText: "See both", citations: [citation, citation],
      artifactRefs: ids.map(targetId => ({ ...citation, kind: "citation", targetId })) });
    expect(result?.citations.map(c => c.chunkId)).toEqual(ids);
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
  it("validates and strips new full-account actions while forbidding mock_exam purpose downgrade", () => {
    const id = "11111111-1111-4111-8111-111111111111";
    expect(sanitizeAgentStepPublicResult({
      summaryText: "Plan",
      appActions: [{ id: "a1", kind: "set_material_purpose", label: "Downgrade", courseId: id, sourceId: id, purpose: "mock_exam" }],
    })).toBeNull();
    const safe = sanitizeAgentStepPublicResult({
      summaryText: "Updated",
      appActions: [
        { id: "a2", kind: "upsert_course_goal", label: "Goal", courseId: id, targetDate: "2027-01-10", weeklyMinutes: 180, learningMode: "exam", secret: "x" },
        { id: "a3", kind: "import_external_material", label: "Import", connectorId: id, mode: "mcp_resource", target: "doc://1", encryptedToken: "secret" },
        { id: "a4", kind: "export_workspace_data", label: "Export", format: "anki", courseId: id },
      ],
    });
    expect(safe?.appActions).toHaveLength(3);
    expect(JSON.stringify(safe)).not.toContain("secret");
  });
});
