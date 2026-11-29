import { expect, it } from "vitest";
import { algorithmAuthorityRegistry } from "../index";

it("registers all eight core runtime authority domains", () => {
  expect(Object.keys(algorithmAuthorityRegistry).sort()).toEqual([
    "evidence_eligibility", "exam_forecast", "grading", "learner_state", "next_step_decision", "planning", "retrieval", "srs_scheduling",
  ]);
});
