import { describe, expect, it } from "vitest";
import { captureNextLearningStep, nextLearningStep, NEXT_LEARNING_STEP_VERSION } from "./next-learning-step";
import { PUSH_LIMIT, resolveRuntimeScaffoldPolicy } from "../dual-mastery-ledger";
import { verifySpanAnswer } from "../span-verifier";
import { SPAN_REQUIREMENT_KEY, SPAN_SKILL_LABEL } from "../span-teaching-catalog";
import type { NextLearningStepInput, SnapshotObservation } from "./snapshot-sources";

const observation = (overrides: Partial<SnapshotObservation> = {}): SnapshotObservation => ({
  id: "latest-observation",
  skillLabel: "矩阵乘法",
  attemptedAt: "2026-10-16T07:00:00.000Z",
  assistance: "independent",
  verifiedCorrect: "yes",
  independentAttempt: "yes",
  usableForCurrentVersion: "yes",
  problemId: "matrix-problem",
  ...overrides,
});

const input = (overrides: Partial<NextLearningStepInput> = {}): NextLearningStepInput => ({
  status: "needs_check",
  observations: [],
  wantsFullExplanation: false,
  ...overrides,
});

describe("nextLearningStep", () => {
  it("labels restored D5 plus D4 as v6 and selects assisted success before transfer", () => {
    expect(NEXT_LEARNING_STEP_VERSION).toBe("next-learning-step-6");
    const request = input({ status: "observed_independent", observations: [observation({ assistance: "hinted", independentAttempt: "no" }), observation()] });
    expect(nextLearningStep(request)).toEqual({ activityKind: "reduced_help_practice", reasonCode: "assisted_success", focusObservationId: null });
    expect(captureNextLearningStep(request).candidates.at(-1)).toMatchObject({ eligible: true, reasonCodes: ["assisted_success"] });
  });
  const cycles = { completedCycles: ["failure-1", "failure-2"].map(failureRootId => ({ failureRootId,
    evidenceRefs: [`observation:${failureRootId}`, `help_exposure:${failureRootId}`, `observation:followup-${failureRootId}`],
    repeatedVerifiedError: false, persistentDeliveredAssistance: true })) };
  it("recommends a method choice only from the trusted two-cycle summary, keeping the selected focus", () => {
    const request = input({ observations: [observation({ id: "selected-origin", assistance: "hinted" })], remediationCycles: cycles });
    expect(nextLearningStep(request)).toEqual({ activityKind: "diagnose", reasonCode: "remediation_limit", focusObservationId: "selected-origin" });
    expect(captureNextLearningStep(request).candidates.at(-1)).toMatchObject({ action: "diagnose", eligible: true,
      reasonCodes: ["remediation_limit"], evidenceRefs: expect.arrayContaining(["observation:failure-1", "observation:failure-2"]) });
    for (const completedCycles of [[], cycles.completedCycles.slice(0, 1), [cycles.completedCycles[0]!, cycles.completedCycles[0]!],
      cycles.completedCycles.map(row => ({ ...row, evidenceRefs: [] }))]) {
      expect(nextLearningStep({ ...request, remediationCycles: { completedCycles } }).reasonCode).toBe("assisted_success");
    }
  });
  it.each(["hinted", "revealed"] as const)("keeps two evidenced D4 cycles ahead of %s success with zero, one or two prior independent successes", assistance => {
    for (const priorChecks of [0, 1, 2]) {
      const request = input({ status: "observed_independent", observations: [
        observation({ id: "selected-origin", assistance, independentAttempt: "no" }),
        ...Array.from({ length: priorChecks }, (_, i) => observation({ id: `prior-${i}` })),
      ], remediationCycles: cycles });
      expect(nextLearningStep(request)).toEqual({ activityKind: "diagnose", reasonCode: "remediation_limit", focusObservationId: "selected-origin" });
      expect(captureNextLearningStep(request).candidates).toEqual([{ action: "diagnose", eligible: true,
        reasonCodes: ["remediation_limit"], evidenceRefs: cycles.completedCycles.flatMap(row => row.evidenceRefs) }]);
    }
  });
  it("keeps explicit full/new learning and legal due retest ahead of remediation, not ordinary consolidate", () => {
    for (const [controls, reason] of [[{ wantsFullExplanation: true }, "requested_full"],
      [{ learningPhase: "new_learning" }, "requested_full"], [{ dueRetest: true }, "due_retest"],
      [{ learningPhase: "consolidate" }, "remediation_limit"]] as const) {
      expect(nextLearningStep(input({ observations: [observation()], remediationCycles: cycles, ...controls })).reasonCode).toBe(reason);
    }
  });
  it("captures phase policy once and prioritizes the latest effective head", () => {
    for (const request of [input({ learningPhase: "new_learning", dueRetest: true }), input({ learningPhase: "consolidate" }), input({ dueRetest: true, wantsFullExplanation: true })]) {
      expect(captureNextLearningStep(request).decision).toEqual(nextLearningStep(request));
    }
    expect(nextLearningStep(input({ learningPhase: "new_learning", dueRetest: true }))).toMatchObject({ activityKind: "full_explain", phase: "new_learning" });
    expect(nextLearningStep(input({ dueRetest: true, wantsFullExplanation: true }))).toMatchObject({ activityKind: "transfer_check", phase: "maintain" });
    expect(nextLearningStep(input({ status: "observed_independent", phaseSource: "automatic", observations: [observation(), observation({ verifiedCorrect: "no" })] })))
      .toMatchObject({ phase: "explore", activityKind: "transfer_check" });
  });
  it("selects four phases while keeping the legacy activity decision", () => {
    expect(nextLearningStep(input({ phaseSource: "automatic" }))).toMatchObject({ phase: "explore", phaseSource: "automatic" });
    expect(nextLearningStep(input({ phaseSource: "automatic", observations: [observation({ verifiedCorrect: "no" })] }))).toMatchObject({ phase: "new_learning" });
    expect(nextLearningStep(input({ phaseSource: "automatic", observations: [observation({ assistance: "hinted" })] }))).toMatchObject({ phase: "consolidate" });
    expect(nextLearningStep(input({ dueRetest: true }))).toMatchObject({ phase: "maintain" });
    expect(nextLearningStep(input({ learningPhase: "new_learning", phaseSource: "explicit" }))).toMatchObject({ phase: "new_learning", phaseSource: "explicit" });
    expect(nextLearningStep(input({ learningPhase: "maintain", phaseSource: "explicit" }))).not.toMatchObject({ phase: "maintain" });
    expect(nextLearningStep(input({}))).not.toHaveProperty("phase");
  });

  it("captures only evaluated priority branches and the original rule decision", () => {
    const captured = captureNextLearningStep(input({ observations: [observation({ verifiedCorrect: "no" })] }));
    expect(captured.decision).toEqual(nextLearningStep(input({ observations: [observation({ verifiedCorrect: "no" })] })));
    expect(captured.candidates).toEqual([
      { action: "full_explain", eligible: false, reasonCodes: ["not_requested_full"], evidenceRefs: [] },
      { action: "diagnose", eligible: false, reasonCodes: ["has_current_evidence"], evidenceRefs: ["observation:latest-observation"] },
      { action: "full_explain", eligible: false, reasonCodes: ["not_repeated_assisted_error"], evidenceRefs: ["observation:latest-observation"] },
      { action: "targeted_explain", eligible: true, reasonCodes: ["verified_incorrect"], evidenceRefs: ["observation:latest-observation"] },
    ]);
  });
  it.each(["no", "unknown", undefined] as const)("does not teach from an inapplicable error or help (%s)", (usableForCurrentVersion) => {
    expect(nextLearningStep(input({ status: "observed_independent", observations: [
      observation({ verifiedCorrect: "no", assistance: "revealed", usableForCurrentVersion }),
    ] }))).toEqual({ activityKind: "diagnose", focusObservationId: null, reasonCode: "no_evidence" });
  });

  it("honors a full explanation request even with a verified error and assisted attempts", () => {
    expect(nextLearningStep(input({
      wantsFullExplanation: true,
      status: "observed_independent",
      observations: [observation({ verifiedCorrect: "no", assistance: "revealed" })],
    }))).toEqual({ activityKind: "full_explain", focusObservationId: null, reasonCode: "requested_full" });
    expect(nextLearningStep(input({ wantsFullExplanation: true }))).toEqual({
      activityKind: "full_explain", focusObservationId: null, reasonCode: "requested_full",
    });
  });

  it("diagnoses an unobserved skill even when its supplied status says independent", () => {
    expect(nextLearningStep(input({ status: "observed_independent" }))).toEqual({
      activityKind: "diagnose", focusObservationId: null, reasonCode: "no_evidence",
    });
  });

  it.each(["independent", "hinted", "revealed", "unknown"] as const)(
    "targets the latest verified error with %s assistance before other rules",
    (assistance) => {
      expect(nextLearningStep(input({
        status: "observed_independent",
        observations: [
          observation({ id: "latest-error", verifiedCorrect: "no", assistance }),
          observation({ id: "older-error", verifiedCorrect: "no", assistance: "hinted" }),
          observation({ id: "oldest", assistance: "revealed" }),
        ],
      }))).toEqual({
        activityKind: "targeted_explain", focusObservationId: "latest-error", reasonCode: "verified_incorrect",
      });
    },
  );

  const exactError = (id: string, overrides: Partial<SnapshotObservation> = {}) => {
    const verified = verifySpanAnswer({ id: "fixture", version: "1", familyId: "fixture",
      vectors: [["1", "0"], ["0", "1"]], target: ["1", "2"], knowledgeComponents: [] },
    { membership: "in_span", coefficients: ["0", "0"] });
    expect(verified.outcome).toBe("incorrect");
    return observation({ id, skillLabel: SPAN_SKILL_LABEL,
      requirementKey: SPAN_REQUIREMENT_KEY, attemptedAt: id === "older" ? "2026-10-15T07:00:00Z" : "2026-10-16T07:00:00Z",
      verifiedCorrect: "no", assistance: "hinted", errors: Object.entries(verified.skills)
        .filter(([, verdict]) => verdict === "incorrect")
        .map(([label]) => ({ observationId: id, label, feedback: "wrong", source: "verified_steps" as const })), ...overrides });
  };

  it("switches to a full example after two assisted exact errors at the same step", () => {
    expect(nextLearningStep(input({ observations: [exactError("latest"), exactError("older")] })))
      .toEqual({ activityKind: "full_explain", focusObservationId: "latest", reasonCode: "repeated_assisted_error" });
  });

  it("finds repeated assisted errors across intervening nonqualifying observations", () => {
    for (const middle of [exactError("middle", { verifiedCorrect: "unknown" }),
      exactError("middle", { verifiedCorrect: "yes", usableForCurrentVersion: "no" }),
      exactError("middle", { assistance: "independent" }), exactError("middle", { errors: [] })]) {
      expect(nextLearningStep(input({ observations: [exactError("latest"), middle, exactError("older")] })))
        .toMatchObject({ activityKind: "full_explain", reasonCode: "repeated_assisted_error" });
      expect(nextLearningStep(input({ observations: [middle, exactError("latest"), exactError("older")] })).reasonCode)
        .toBe("repeated_assisted_error");
    }
  });

  it("starts a new unresolved segment after a verified correct answer between errors", () => {
    expect(nextLearningStep(input({ observations: [exactError("latest"),
      observation({ id: "correct-between" }), exactError("older")] })))
      .toEqual({ activityKind: "targeted_explain", focusObservationId: "latest", reasonCode: "verified_incorrect" });
  });

  it("fades help after a verified correct answer following two assisted errors", () => {
    expect(nextLearningStep(input({ observations: [observation({ id: "correct-after", assistance: "hinted", independentAttempt: "no" }),
      exactError("latest"), exactError("older")] })))
      .toEqual({ activityKind: "reduced_help_practice", focusObservationId: null, reasonCode: "assisted_success" });
  });

  it("restores transfer checks after three independent correct answers following assisted errors", () => {
    expect(nextLearningStep(input({ status: "observed_independent", observations: [
      ...["correct-3", "correct-2", "correct-1"].map(id => observation({ id })),
      exactError("latest"), exactError("older"),
    ] }))).toEqual({ activityKind: "transfer_check", focusObservationId: null, reasonCode: "independent" });
  });

  it("requires two usable assisted verified errors sharing a step", () => {
    for (const older of [exactError("older", { usableForCurrentVersion: "no" }), exactError("older", { assistance: "unknown" }),
      exactError("older", { errors: [{ observationId: "older", label: "coefficients", feedback: "wrong", source: "ai_feedback" }] }),
      exactError("older", { errors: [{ observationId: "older", label: "membership", feedback: "wrong", source: "verified_steps" }] })]) {
      expect(nextLearningStep(input({ observations: [exactError("latest"), older] })))
        .toMatchObject({ activityKind: "targeted_explain" });
    }
    expect(nextLearningStep(input({ observations: [exactError("latest")] })).activityKind).toBe("targeted_explain");
    expect(nextLearningStep(input({ observations: [exactError("latest", { verifiedCorrect: "unknown" }),
      exactError("older", { verifiedCorrect: "unknown" })] })).activityKind).toBe("diagnose");
  });

  it("diagnoses unverified attempts before interpreting hints or an independent status", () => {
    expect(nextLearningStep(input({
      status: "observed_independent",
      observations: [
        observation({ verifiedCorrect: "unknown", assistance: "hinted" }),
        observation({ id: "older", verifiedCorrect: "unknown", assistance: "revealed" }),
      ],
    }))).toEqual({ activityKind: "diagnose", focusObservationId: null, reasonCode: "unverified_only" });
  });

  it("fades help after a hinted correct answer instead of choosing a transfer check", () => {
    expect(nextLearningStep(input({
      status: "observed_independent",
      observations: [observation({ assistance: "hinted", independentAttempt: "no" })],
    }))).toEqual({
      activityKind: "reduced_help_practice", focusObservationId: null, reasonCode: "assisted_success",
    });
  });

  it.each([0, 1, 2])("fades the latest hinted/revealed success despite %i earlier independent successes", priorChecks => {
    for (const assistance of ["hinted", "revealed"] as const) {
      const request = input({ status: "observed_independent", observations: [
        observation({ assistance, independentAttempt: "no" }),
        ...Array.from({ length: priorChecks }, (_, i) => observation({ id: `prior-${i}` })),
      ] });
      const captured = captureNextLearningStep(request);
      expect(captured.decision).toEqual({ activityKind: "reduced_help_practice", reasonCode: "assisted_success", focusObservationId: null });
      expect(captured.candidates.at(-1)).toEqual({ action: "reduced_help_practice", eligible: true,
        reasonCodes: ["assisted_success"], evidenceRefs: ["observation:latest-observation"] });
      expect(captured.candidates.some(candidate => candidate.reasonCodes.includes("no_assisted_majority"))).toBe(false);
      for (const [controls, reason] of [
        [{ learningPhase: "new_learning", dueRetest: true }, "requested_full"],
        [{ dueRetest: true }, "due_retest"],
        [{ learningPhase: "consolidate" }, "requested_consolidate"],
        [{ learningPhase: "consolidate", phaseSource: "automatic" }, "self_check_continue"],
        [{ wantsFullExplanation: true }, "requested_full"],
      ] as const) expect(nextLearningStep({ ...request, ...controls }).reasonCode).toBe(reason);
      const automaticConsolidate = captureNextLearningStep({ ...request, learningPhase: "consolidate", phaseSource: "automatic" });
      expect(automaticConsolidate.decision).toMatchObject({
        activityKind: "reduced_help_practice", reasonCode: "self_check_continue", phase: "consolidate", phaseSource: "automatic",
      });
      expect(automaticConsolidate.candidates.at(-1)).toEqual({
        action: "reduced_help_practice", eligible: true, reasonCodes: ["self_check_continue"], evidenceRefs: [],
      });
    }
  });

  it("does not promote unknown, incorrect, stale or older helped success to the new reason", () => {
    for (const latest of [observation({ assistance: "hinted", verifiedCorrect: "unknown" }),
      observation({ assistance: "revealed", verifiedCorrect: "no" }),
      ...["no", "unknown", undefined].map(usableForCurrentVersion => observation({ assistance: "hinted", usableForCurrentVersion: usableForCurrentVersion as SnapshotObservation["usableForCurrentVersion"] })),
      observation({ assistance: "unknown" }), observation()]) {
      expect(nextLearningStep(input({ observations: [latest] })).reasonCode).not.toBe("assisted_success");
    }
    expect(nextLearningStep(input({ observations: [observation({ verifiedCorrect: "unknown" }), observation({ id: "older", assistance: "hinted" })] })).reasonCode)
      .not.toBe("assisted_success");
  });

  it("combines hinted and revealed attempts when checking the recent majority", () => {
    expect(nextLearningStep(input({
      observations: [
        observation(),
        observation({ id: "older", assistance: "hinted" }),
        observation({ id: "oldest", assistance: "revealed" }),
      ],
    }))).toEqual({
      activityKind: "reduced_help_practice", focusObservationId: null, reasonCode: "assistance_dependent",
    });
  });

  it("offers a transfer check after independent work despite an older verified error", () => {
    expect(nextLearningStep(input({
      status: "observed_independent",
      observations: [observation(), observation({ id: "older-error", verifiedCorrect: "no" })],
    }))).toEqual({ activityKind: "transfer_check", focusObservationId: null, reasonCode: "independent" });
  });

  it.each(["unobserved", "needs_check", "needs_review"] as const)(
    "keeps %s in diagnosis when no higher-priority rule applies",
    (status) => {
      expect(nextLearningStep(input({ status, observations: [observation()] }))).toEqual({
        activityKind: "diagnose", focusObservationId: null, reasonCode: "needs_check",
      });
    },
  );

  it("does not mistake a two-attempt tie or unknown assistance for an assisted majority", () => {
    for (const assistance of ["independent", "unknown"] as const) {
      expect(nextLearningStep(input({
        status: "observed_independent",
        observations: [observation({ assistance }), observation({ id: "older", assistance: "hinted" })],
      }))).toEqual({ activityKind: "transfer_check", focusObservationId: null, reasonCode: "independent" });
    }
  });

  it("limits assistance history to the latest three attempts", () => {
    expect(nextLearningStep(input({
      status: "observed_independent",
      observations: [
        observation(),
        observation({ id: "recent-2" }),
        observation({ id: "recent-3", assistance: "hinted" }),
        ...["old-1", "old-2", "old-3"].map((id) => observation({ id, assistance: "revealed" })),
      ],
    }))).toEqual({ activityKind: "transfer_check", focusObservationId: null, reasonCode: "independent" });
  });

  it("checks the full history before declaring that all attempts are unverified", () => {
    expect(nextLearningStep(input({
      observations: [
        ...["recent-1", "recent-2", "recent-3"].map((id) => observation({ id, verifiedCorrect: "unknown" })),
        observation({ id: "older-verified" }),
      ],
    }))).toEqual({ activityKind: "diagnose", focusObservationId: null, reasonCode: "needs_check" });
  });

  it("returns the same decision without changing the input or reordering its observations", () => {
    const original = input({
      observations: [
        observation({ assistance: "hinted" }),
        observation({ id: "older", assistance: "revealed", attemptedAt: "2026-10-15T07:00:00.000Z" }),
      ],
    });
    const before = structuredClone(original);
    original.observations.forEach(Object.freeze);
    Object.freeze(original.observations);
    Object.freeze(original);

    expect(nextLearningStep(original)).toEqual(nextLearningStep(original));
    expect(original).toEqual(before);
  });

  it("activates PUSH_LIMIT scaffoldMode only at >=5 distinct independent first attempts with >80% accuracy", () => {
    const distinct = (count: number, wrongAt = new Set<number>()) =>
      Array.from({ length: count }, (_, idx) => {
        const ts = new Date(Date.parse("2026-10-16T07:00:00.000Z") + (count - idx) * 60_000).toISOString();
        return observation({
          id: `obs-${count - idx}`,
          problemId: `prob-${count - idx}`,
          attemptedAt: ts,
          submittedAt: ts,
          verifiedCorrect: wrongAt.has(idx) ? "no" : "yes",
          independentAttempt: "yes",
          assistance: "independent",
        });
      });

    // Missing explicit submittedAt fail-closes even with 5 distinct attemptedAt rows
    const missingSubmittedAt = distinct(5).map((row) => ({ ...row, submittedAt: null }));
    expect(resolveRuntimeScaffoldPolicy({ conceptKey: "matrix", observations: missingSubmittedAt })).toMatchObject({
      mode: "standard",
      independentFirstAttemptCount: 0,
      verifiedCorrectCount: 0,
    });
    expect(nextLearningStep(input({ status: "observed_independent", observations: missingSubmittedAt }))).not.toHaveProperty("scaffoldMode");

    // 4/5 = 80% stays standard (strict > 80% required)
    const fourOfFive = distinct(5, new Set([4]));
    expect(resolveRuntimeScaffoldPolicy({ conceptKey: "matrix", observations: fourOfFive })).toMatchObject({
      mode: "standard",
      pushLimit: PUSH_LIMIT,
      independentFirstAttemptCount: 5,
      verifiedCorrectCount: 4,
      reinstatedByRecentErrors: false,
    });
    expect(nextLearningStep(input({ status: "observed_independent", observations: fourOfFive }))).toEqual({
      activityKind: "transfer_check", focusObservationId: null, reasonCode: "independent",
    });

    // 5/5 = 100% triggers PUSH_LIMIT withdrawal
    const fiveOfFive = distinct(5);
    expect(nextLearningStep(input({ status: "observed_independent", observations: fiveOfFive }))).toEqual({
      activityKind: "transfer_check", focusObservationId: null, reasonCode: "independent", scaffoldMode: "push_limit",
    });

    // 5/6 = 83.3% (>80%) with an older error still triggers PUSH_LIMIT
    const fiveOfSix = distinct(6, new Set([5]));
    expect(nextLearningStep(input({ status: "observed_independent", observations: fiveOfSix }))).toEqual({
      activityKind: "transfer_check", focusObservationId: null, reasonCode: "independent", scaffoldMode: "push_limit",
    });

    // Duplicate retries on the same problemId never inflate independentFirstAttemptCount
    const repeatedSameProblem = Array.from({ length: 6 }, (_, idx) => observation({
      id: `dup-${idx}`,
      problemId: "same-problem",
      attemptedAt: new Date(Date.parse("2026-10-16T07:00:00.000Z") + idx * 60_000).toISOString(),
    }));
    expect(nextLearningStep(input({ status: "observed_independent", observations: repeatedSameProblem }))).not.toHaveProperty("scaffoldMode");

    // Two consecutive recent verified errors reinstate standard scaffold even when lifetime accuracy > 80% (9/11 = 81.8%)
    const reinstated = distinct(11, new Set([0, 1]));
    expect(resolveRuntimeScaffoldPolicy({ conceptKey: "matrix", observations: reinstated })).toMatchObject({
      mode: "standard",
      independentFirstAttemptCount: 11,
      verifiedCorrectCount: 9,
      reinstatedByRecentErrors: true,
    });
    expect(nextLearningStep(input({ status: "observed_independent", observations: reinstated }))).toMatchObject({
      activityKind: "targeted_explain", reasonCode: "verified_incorrect",
    });

    // PUSH_LIMIT never promotes needs_check (e.g. latest attempt ungraded after prior mastery) into independent transfer_check
    const ungradedLatest = [
      observation({
        id: "obs-ungraded",
        problemId: "prob-ungraded",
        attemptedAt: "2026-10-16T08:00:00.000Z",
        submittedAt: "2026-10-16T08:00:00.000Z",
        verifiedCorrect: "unknown",
        independentAttempt: "yes",
        assistance: "independent",
      }),
      ...fiveOfFive,
    ];
    expect(nextLearningStep(input({ status: "needs_check", observations: ungradedLatest }))).toEqual({
      activityKind: "diagnose", focusObservationId: null, reasonCode: "needs_check",
    });
    expect(
      resolveRuntimeScaffoldPolicy({
        conceptKey: "matrix",
        observations: ungradedLatest,
        decisionReasonCode: "needs_check",
      }),
    ).toMatchObject({
      mode: "standard",
      independentFirstAttemptCount: 6,
      verifiedCorrectCount: 5,
      reinstatedByRecentErrors: false,
    });
  });
});
