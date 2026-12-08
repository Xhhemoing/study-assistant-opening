import { describe, expect, it, vi } from "vitest";
import { fanOutWhenSourcesReady, parseSuperAgentToolCall, planSuperAgentSteps } from "./super-agent-router";

const sourceId = "00000000-0000-4000-8000-000000000001";
const upperSourceId = "AAAAAAAA-BBBB-4CCC-8DDD-EEEEEEEEEEEE";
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

  it("normalizes uppercase sourceIds and sourceStates keys when planning and fanning out", async () => {
    const planned = planSuperAgentSteps({
      goalText,
      sourceIds: [upperSourceId],
      sourceStates: { [upperSourceId]: "ready" },
    });
    expect(planned.map(step => step.stepKey)).toEqual(["sprint-draft", "blind-quiz", "candidate-cards", "cited-answer"]);
    expect(planned[0]?.stepInput).toMatchObject({ sourceIds: [upperSourceId.toLowerCase()] });

    const enqueue = vi.fn(async input => input);
    const enqueued = await fanOutWhenSourcesReady(
      { runId: "00000000-0000-4000-8000-000000000009", expectedRevision: 1, goalText: "Make a quiz", sourceIds: [upperSourceId] },
      async () => ({ [upperSourceId]: "ready" }),
      enqueue,
    );
    expect(enqueue).toHaveBeenCalledOnce();
    expect(enqueued?.steps.map(step => step.stepKey)).toEqual(["blind-quiz"]);
  });

  it("prioritizes schema-validated structured toolPlan over regex clauses and falls back safely on invalid payloads", () => {
    expect(parseSuperAgentToolCall({ steps: ["invalid_kind"] })).toBeNull();
    const planned = planSuperAgentSteps({
      goalText: "随便聊聊这道高数极值题",
      sourceIds: [sourceId],
      sourceStates: { [sourceId]: "ready" },
      toolPlan: { steps: ["blind_quiz", "system_query"], queryText: "高数极值错题历史" },
    });
    expect(planned.map(step => step.stepKey)).toEqual(["blind-quiz", "system-query"]);
    const queryStep = planned.find(step => step.stepKey === "system-query");
    expect(queryStep?.stepInput).toMatchObject({ queryText: "高数极值错题历史" });
  });
});
