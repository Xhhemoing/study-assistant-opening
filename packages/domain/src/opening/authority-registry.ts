type AuthoritativePath = { readonly path: string; readonly role: "authoritative"; readonly userFacing: true };
type AlternativePath = {
  readonly path: string;
  readonly role: "shadow" | "offline" | "gated" | "scenario-scoped" | "feedback-only" | "fallback";
  readonly userFacing?: false;
};

/** The first entry owns runtime decisions. A composite path names stages of one owner. */
export const algorithmAuthorityRegistry = {
  evidence_eligibility: [
    { path: "opening/evidence-eligibility", role: "authoritative", userFacing: true },
  ],
  learner_state: [
    { path: "opening/learner-state", role: "authoritative", userFacing: true },
    { path: "learner-shadow-predictions", role: "shadow" },
    { path: "epistemic/shadow-v2", role: "shadow" },
    { path: "opening/measurement", role: "offline" },
    { path: "adaptive/experimental-bkt-advice", role: "offline" },
    { path: "diagnostic-placement", role: "offline" },
  ],
  srs_scheduling: [
    { path: "srs/scheduler", role: "authoritative", userFacing: true },
  ],
  next_step_decision: [
    { path: "opening/adaptive/next-learning-step", role: "authoritative", userFacing: true },
    { path: "adaptive-draft", role: "gated" },
    { path: "epistemic/bellman-72h", role: "shadow" },
  ],
  planning: [
    { path: "opening/day-planner+learning-agenda+local-replan", role: "authoritative", userFacing: true },
    { path: "long-term-planning", role: "scenario-scoped" },
    { path: "adaptive", role: "scenario-scoped" },
    { path: "exam-sprint/budget", role: "scenario-scoped" },
  ],
  grading: [
    { path: "deterministic-verifiers", role: "authoritative", userFacing: true },
    { path: "ai/answer-grading", role: "feedback-only" }, // D7 requires calibration before it can count as evidence.
  ],
  exam_forecast: [
    { path: "exam-sprint/forecast", role: "authoritative", userFacing: true },
    { path: "exam-forecast/cqr-calibration", role: "shadow" },
  ],
  retrieval: [
    { path: "ai/hybrid-retrieval+pedagogical-retrieval", role: "authoritative", userFacing: true },
    { path: "ai/context", role: "fallback" },
  ],
} as const satisfies Record<string, readonly [AuthoritativePath, ...AlternativePath[]]>;
