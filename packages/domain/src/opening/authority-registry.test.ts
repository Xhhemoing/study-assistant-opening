import { expect, it } from "vitest";
import { algorithmAuthorityRegistry } from "../index";

it("gives each core domain one user-facing runtime owner", () => {
  expect(Object.keys(algorithmAuthorityRegistry).sort()).toEqual([
    "evidence_eligibility", "exam_forecast", "grading", "learner_state", "next_step_decision", "planning", "retrieval", "srs_scheduling",
  ]);
  for (const [domain, paths] of Object.entries(algorithmAuthorityRegistry)) {
    const owners = paths.filter(path => path.role === "authoritative");
    expect(owners, domain).toHaveLength(1);
    expect(paths.filter(path => "userFacing" in path && path.userFacing), domain).toEqual(owners);
  }
});
