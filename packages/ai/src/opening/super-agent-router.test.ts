import { describe, expect, it } from "vitest";
import { planSuperAgentSteps } from "./super-agent-router";

const sourceId = "00000000-0000-4000-8000-000000000001";
const goalText = "Draft a sprint, make a blind quiz and flashcards, and answer with citations";

describe("super-agent routing", () => {
  it("decomposes a composite goal in stable order", () => {
    expect(planSuperAgentSteps({ goalText, sourceIds: [sourceId], sourceStates: { [sourceId]: "ready" } })
      .map(step => step.stepKey)).toEqual(["sprint-draft", "blind-quiz", "candidate-cards", "cited-answer"]);
  });

  it("waits for all selected sources while allowing a record query", () => {
    expect(planSuperAgentSteps({ goalText, sourceIds: [sourceId], sourceStates: { [sourceId]: "running" } })).toEqual([]);
    expect(planSuperAgentSteps({ goalText: "What is my review schedule?", sourceIds: [sourceId] })
      .map(step => step.stepKey)).toEqual(["system-query"]);
  });

  it("gives the latest steering instruction priority", () => {
    expect(planSuperAgentSteps({ goalText, steerInstruction: "Only make a quiz" }).map(step => step.stepKey))
      .toEqual(["blind-quiz"]);
  });
});
