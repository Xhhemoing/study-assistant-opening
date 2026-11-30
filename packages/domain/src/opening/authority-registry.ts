export const SHADOW_PROTECTED_TARGETS = [
  "planning_schedule",
  "card_review_states",
  "learner_mastery_status",
  "promotion_gates",
] as const;

export type ShadowProtectedTarget = typeof SHADOW_PROTECTED_TARGETS[number];

export type AuthoritativePath = { readonly path: string; readonly role: "authoritative" };

export type ShadowAlternativePath = {
  readonly path: string;
  readonly role: "shadow";
  readonly mode: "shadow";
  readonly calibrated: false;
  readonly writebackAllowed: false;
  readonly evaluationAccess: "read-only";
  readonly protectedTargets: readonly ShadowProtectedTarget[];
};

export type NonShadowAlternativePath = {
  readonly path: string;
  readonly role: "offline" | "gated" | "scenario-scoped" | "feedback-only" | "fallback";
};

export type AlternativePath = ShadowAlternativePath | NonShadowAlternativePath;

function shadowPath(path: string): ShadowAlternativePath {
  return {
    path,
    role: "shadow",
    mode: "shadow",
    calibrated: false,
    writebackAllowed: false,
    evaluationAccess: "read-only",
    protectedTargets: SHADOW_PROTECTED_TARGETS,
  };
}

/**
 * The first entry owns runtime decisions for each domain; `path` is a logical
 * module identifier label (composite labels join stages of a single owner).
 * Every `role: "shadow"` entry is strictly read-only, uncalibrated (`calibrated: false`),
 * and prohibited from writing back to schedules, `card_review_states`, mastery, or gates.
 */
export const algorithmAuthorityRegistry = {
  evidence_eligibility: [
    { path: "opening/evidence-eligibility", role: "authoritative" },
  ],
  learner_state: [
    { path: "opening/learner-state", role: "authoritative" },
    shadowPath("learner-shadow-predictions"),
    shadowPath("opening/cold-start-kt-shadow"),
    shadowPath("opening/student-time-dual-holdout"),
    shadowPath("epistemic/shadow-v2"),
    { path: "opening/measurement", role: "offline" },
    { path: "adaptive/experimental-bkt-advice", role: "offline" },
    { path: "diagnostic-placement", role: "offline" },
  ],
  srs_scheduling: [
    { path: "srs/scheduler", role: "authoritative" },
    shadowPath("epistemic/fsrs-bistable-shadow"),
  ],
  next_step_decision: [
    { path: "opening/adaptive/next-learning-step", role: "authoritative" },
    { path: "adaptive-draft", role: "gated" },
    shadowPath("epistemic/bellman-72h"),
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
    shadowPath("exam-forecast/cqr-calibration"),
  ],
  retrieval: [
    { path: "ai/hybrid-retrieval+pedagogical-retrieval", role: "authoritative" },
    { path: "ai/context", role: "fallback" },
  ],
} as const satisfies Record<string, readonly [AuthoritativePath, ...AlternativePath[]]>;

export type AuthorityDomainKey = keyof typeof algorithmAuthorityRegistry;

export function listShadowAuthorityEntries(): ReadonlyArray<{
  readonly domain: AuthorityDomainKey;
  readonly entry: ShadowAlternativePath;
}> {
  const entries: Array<{ readonly domain: AuthorityDomainKey; readonly entry: ShadowAlternativePath }> = [];
  for (const domain of Object.keys(algorithmAuthorityRegistry) as AuthorityDomainKey[]) {
    for (const candidate of algorithmAuthorityRegistry[domain]) {
      if (candidate.role === "shadow") {
        entries.push({ domain, entry: candidate });
      }
    }
  }
  return entries;
}
