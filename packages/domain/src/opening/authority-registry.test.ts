import { expect, it } from "vitest";
import { algorithmAuthorityRegistry } from "../index";
import { listShadowAuthorityEntries, SHADOW_PROTECTED_TARGETS } from "./authority-registry";

it("registers all eight core runtime authority domains", () => {
  expect(Object.keys(algorithmAuthorityRegistry).sort()).toEqual([
    "evidence_eligibility", "exam_forecast", "grading", "learner_state", "next_step_decision", "planning", "retrieval", "srs_scheduling",
  ]);
});

it("keeps authoritative runtime owners first and marks every shadow model uncalibrated with zero writeback", () => {
  expect(algorithmAuthorityRegistry.learner_state[0]).toEqual({
    path: "opening/learner-state",
    role: "authoritative",
  });
  expect(algorithmAuthorityRegistry.srs_scheduling[0]).toEqual({
    path: "srs/scheduler",
    role: "authoritative",
  });

  for (const entries of Object.values(algorithmAuthorityRegistry)) {
    expect(entries[0].role).toBe("authoritative");
  }

  const shadowEntries = listShadowAuthorityEntries();
  const shadowPaths = shadowEntries.map(({ entry }) => entry.path);
  expect(shadowPaths).toEqual(expect.arrayContaining([
    "learner-shadow-predictions",
    "opening/cold-start-kt-shadow",
    "opening/student-time-dual-holdout",
    "epistemic/shadow-v2",
    "epistemic/fsrs-bistable-shadow",
  ]));

  for (const { entry } of shadowEntries) {
    expect(entry).toMatchObject({
      role: "shadow",
      mode: "shadow",
      calibrated: false,
      writebackAllowed: false,
      evaluationAccess: "read-only",
      protectedTargets: SHADOW_PROTECTED_TARGETS,
    });
    expect(entry.protectedTargets).toEqual([
      "planning_schedule",
      "card_review_states",
      "learner_mastery_status",
      "promotion_gates",
    ]);
  }
});
