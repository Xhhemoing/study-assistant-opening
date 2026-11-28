type AuthoritativePath = { readonly path: string; readonly role: "authoritative" };
type AlternativePath = {
  readonly path: string;
  readonly role: "shadow" | "offline" | "gated" | "scenario-scoped" | "feedback-only" | "fallback";
};

/**
 * The first entry owns runtime decisions for each domain; `path` is a logical
 * module identifier label (composite labels join stages of a single owner).
 */
export const algorithmAuthorityRegistry = {
  evidence_eligibility: [
    { path: "opening/evidence-eligibility", role: "authoritative" },
  ],
  learner_state: [
    { path: "opening/learner-state", role: "authoritative" },
    { path: "learner-shadow-predictions", role: "shadow" },
    { path: "epistemic/shadow-v2", role: "shadow" },
    { path: "opening/measurement", role: "offline" },
    { path: "adaptive/experimental-bkt-advice", role: "offline" },
    { path: "diagnostic-placement", role: "offline" },
  ],
  srs_scheduling: [
    { path: "srs/scheduler", role: "authoritative" },
  ],
  next_step_decision: [
    { path: "opening/adaptive/next-learning-step", role: "authoritative" },
    { path: "adaptive-draft", role: "gated" },
    { path: "epistemic/bellman-72h", role: "shadow" },
  ],
  planning: [
    { path: "opening/day-planner+learning-agenda+local-replan", role: "authoritative" },
    { path: "long-term-planning", role: "scenario-scoped" },
    { path: "adaptive", role: "scenario-scoped" },
    { path: "exam-sprint/budget", role: "scenario-scoped" },
  ],
  grading: [
    { path: "deterministic-verifiers", role: "authoritative" },
    { path: "ai/answer-grading", role: "feedback-only" }, // D7 requires calibration before it can count as evidence.
  ],
  exam_forecast: [
    { path: "exam-sprint/forecast", role: "authoritative" },
    { path: "exam-forecast/cqr-calibration", role: "shadow" },
  ],
  retrieval: [
    { path: "ai/hybrid-retrieval+pedagogical-retrieval", role: "authoritative" },
    { path: "ai/context", role: "fallback" },
  ],
} as const satisfies Record<string, readonly [AuthoritativePath, ...AlternativePath[]]>;
