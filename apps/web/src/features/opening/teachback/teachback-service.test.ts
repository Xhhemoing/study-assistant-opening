import { describe, expect, it, vi } from "vitest";
import {
  ActiveRetestWindowConflict,
  type TeachbackRetestWindow,
} from "./teachback-domain-bridge";
import {
  createSqlTeachbackDeps,
  createTeachbackServiceFromDeps,
  type StoredTeachbackObservation,
  type TeachbackServiceDeps,
} from "./teachback-service";
import {
  DEFAULT_TEACHBACK_REQUIREMENT_KEY,
  TEACHBACK_SKILL_LABEL,
  buildTeachbackFeedback,
} from "./teachback-types";

const COURSE_ID = "11111111-1111-4111-8111-111111111111";
const SESSION_ID = "44444444-4444-4444-8444-444444444444";
const OBSERVATION_ID = "55555555-5555-4555-8555-555555555555";
const NODE_ID = "66666666-6666-4666-8666-666666666666";
const SCOPE = {
  workspaceId: "22222222-2222-4222-8222-222222222222",
  ownerUserId: "33333333-3333-4333-8333-333333333333",
};
const NOW = new Date("2026-11-28T12:00:00.000Z");

function makeDeps(overrides: Partial<TeachbackServiceDeps> = {}): TeachbackServiceDeps {
  return {
    readOwnedCourse: vi.fn(async () => ({ id: COURSE_ID, title: "算法与数据结构" })),
    listActiveRetestWindows: vi.fn(async () => []),
    findTeachbackSession: vi.fn(async () => null),
    createTeachbackSession: vi.fn(async () => ({ id: SESSION_ID })),
    listTeachbackObservations: vi.fn(async () => []),
    findObservationByClientKey: vi.fn(async () => null),
    hasDeliveredCourseHelpExposure: vi.fn(async () => false),
    insertObservation: vi.fn(async (_scope, input) => ({
      id: OBSERVATION_ID,
      assistance: input.assistance,
    })),
    now: () => NOW,
    generateId: () => "generated-key-1",
    ...overrides,
  };
}

describe("teachback-service", () => {
  it("launches the teachback arena for an owned course without leaking rubric and returns null latestDiagnosis when empty", async () => {
    const deps = makeDeps();
    const service = createTeachbackServiceFromDeps(deps);

    const launched = await service.launch(SCOPE, COURSE_ID, { requirementKey: "  interval-req  " });

    expect(deps.readOwnedCourse).toHaveBeenCalledWith(SCOPE, COURSE_ID);
    expect(deps.listActiveRetestWindows).toHaveBeenCalledWith(SCOPE, COURSE_ID);
    expect(deps.listTeachbackObservations).toHaveBeenCalledWith(SCOPE, COURSE_ID, {
      skillLabel: TEACHBACK_SKILL_LABEL,
      requirementKey: "interval-req",
      effectiveHeadsOnly: true,
    });
    expect(launched.courseId).toBe(COURSE_ID);
    expect(launched.courseTitle).toBe("算法与数据结构");
    expect(launched.challenge.challengeId).toBe("closed-interval-binary-search-v1");
    expect(launched.challenge.steps.length).toBeGreaterThan(0);
    expect(launched.challenge.repairs.length).toBeGreaterThan(0);
    expect(launched.challenge.invariantRules.length).toBeGreaterThan(0);
    expect("rubric" in launched.challenge).toBe(false);
    expect(launched.latestDiagnosis).toBeNull();
  });

  it("restores latestDiagnosis on launch from the newest valid effective observation head", async () => {
    const validAnswer = JSON.stringify({
      kind: "teachback_diagnosis",
      version: "teachback-arena-v1",
      challengeId: "closed-interval-binary-search-v1",
      requirementKey: DEFAULT_TEACHBACK_REQUIREMENT_KEY,
      submission: {
        challengeId: "closed-interval-binary-search-v1",
        stepId: "advance",
        selectedRepairId: "exclude-mid",
        invariantRuleId: "shrinking-candidates",
      },
      verdict: "full_rebuttal_verified",
      evaluatedAt: "2026-11-28T11:30:00.000Z",
    });
    const rows: StoredTeachbackObservation[] = [
      {
        id: "77777777-7777-4777-8777-777777777777",
        sessionId: SESSION_ID,
        courseId: COURSE_ID,
        requirementKey: DEFAULT_TEACHBACK_REQUIREMENT_KEY,
        answer: "not-json-legacy-entry",
        assistance: "independent",
        clientKey: "legacy-key-1",
        occurredAt: "2026-11-28T11:45:00.000Z",
      },
      {
        id: OBSERVATION_ID,
        sessionId: SESSION_ID,
        courseId: COURSE_ID,
        requirementKey: DEFAULT_TEACHBACK_REQUIREMENT_KEY,
        answer: validAnswer,
        assistance: "hinted",
        clientKey: "teachback:client:1",
        occurredAt: "2026-11-28T11:30:00.000Z",
      },
    ];
    const deps = makeDeps({
      listTeachbackObservations: vi.fn(async () => rows),
    });
    const service = createTeachbackServiceFromDeps(deps);

    const launched = await service.launch(SCOPE, COURSE_ID);

    expect(launched.latestDiagnosis).toEqual({
      observationId: OBSERVATION_ID,
      assistance: "hinted",
      result: {
        version: "teachback-arena-v1",
        challengeId: "closed-interval-binary-search-v1",
        submission: {
          challengeId: "closed-interval-binary-search-v1",
          stepId: "advance",
          selectedRepairId: "exclude-mid",
          invariantRuleId: "shrinking-candidates",
        },
        evaluatedAt: "2026-11-28T11:30:00.000Z",
        verdict: "full_rebuttal_verified",
      },
      feedback: buildTeachbackFeedback("full_rebuttal_verified"),
    });
  });

  it("throws 404 NOT_FOUND when the course is missing or not owned without querying retest windows", async () => {
    const deps = makeDeps({ readOwnedCourse: vi.fn(async () => null) });
    const service = createTeachbackServiceFromDeps(deps);

    await expect(service.launch(SCOPE, COURSE_ID)).rejects.toMatchObject({
      code: "NOT_FOUND",
      status: 404,
    });
    expect(deps.listActiveRetestWindows).not.toHaveBeenCalled();
  });

  it("blocks launch with 409 ActiveRetestWindowConflict when an active delayed retest window overlaps", async () => {
    const windows: TeachbackRetestWindow[] = [
      {
        courseId: COURSE_ID,
        requirementKey: null,
        status: "accepted",
        times: { deadlineAt: "2026-11-28T12:00:29.999Z" },
      },
    ];
    const service = createTeachbackServiceFromDeps(
      makeDeps({ listActiveRetestWindows: vi.fn(async () => windows) }),
    );

    await expect(service.launch(SCOPE, COURSE_ID)).rejects.toMatchObject({
      code: "ACTIVE_RETEST_WINDOW_CONFLICT",
      httpStatus: 409,
      retryAfter: 30,
    });
  });

  it("preserves null retryAfter for an open-ended active retest window", async () => {
    const windows: TeachbackRetestWindow[] = [
      {
        courseId: COURSE_ID,
        requirementKey: "req-1",
        status: "in_progress",
        times: { deadlineAt: null },
      },
    ];
    const service = createTeachbackServiceFromDeps(
      makeDeps({ listActiveRetestWindows: vi.fn(async () => windows) }),
    );

    await expect(service.launch(SCOPE, COURSE_ID, { requirementKey: "req-1" })).rejects.toMatchObject({
      code: "ACTIVE_RETEST_WINDOW_CONFLICT",
      httpStatus: 409,
      retryAfter: null,
    });
  });

  it.each([
    [
      { stepId: "advance", selectedRepairId: "exclude-mid", invariantRuleId: "shrinking-candidates" },
      "full_rebuttal_verified",
      "完整反驳已确认",
      "correct",
    ],
    [
      { stepIndex: 2, selectedRepairId: "exclude-mid", invariantRuleId: "shrinking-candidates" },
      "full_rebuttal_verified",
      "完整反驳已确认",
      "correct",
    ],
    [
      { stepId: "conclude", selectedRepairId: "exclude-mid", invariantRuleId: "shrinking-candidates" },
      "symptom_step_trapped",
      "停留在后续症状步骤",
      "incorrect",
    ],
    [
      { stepId: "advance", selectedRepairId: "limit", invariantRuleId: "shrinking-candidates" },
      "right_step_wrong_repair",
      "找对出错步，修复或理由不匹配",
      "incorrect",
    ],
    [
      { stepId: "bounds", selectedRepairId: "exclude-mid", invariantRuleId: "shrinking-candidates" },
      "missed_flaw",
      "尚未命中出错步骤",
      "incorrect",
    ],
  ] as const)(
    "evaluates diagnosis %o as %s, persists observation as %s with masteryEstablished=false, and returns plain Chinese feedback",
    async (selection, expectedVerdict, expectedLabel, expectedOutcome) => {
      const deps = makeDeps();
      const service = createTeachbackServiceFromDeps(deps);

      const response = await service.diagnose(SCOPE, COURSE_ID, {
        challengeId: "closed-interval-binary-search-v1",
        ...selection,
      });

      expect(response.result.verdict).toBe(expectedVerdict);
      expect(response.result.evaluatedAt).toBe(NOW.toISOString());
      expect(response.feedback.verdictLabel).toBe(expectedLabel);
      expect(response.feedback.summary.length).toBeGreaterThan(0);
      expect(response.feedback.nextHint.length).toBeGreaterThan(0);
      expect(response.feedback.summary).not.toContain("不变量");
      expect(response.feedback.nextHint).not.toContain("不变量");
      expect(response.evidence).toEqual({
        observationId: OBSERVATION_ID,
        assistance: "independent",
        requirementKey: DEFAULT_TEACHBACK_REQUIREMENT_KEY,
        masteryEstablished: false,
      });

      expect(deps.createTeachbackSession).toHaveBeenCalledWith(SCOPE, {
        courseId: COURSE_ID,
        skillLabel: TEACHBACK_SKILL_LABEL,
      });
      expect(deps.insertObservation).toHaveBeenCalledWith(
        SCOPE,
        expect.objectContaining({
          sessionId: SESSION_ID,
          courseId: COURSE_ID,
          skillLabel: TEACHBACK_SKILL_LABEL,
          sourceIds: [],
          outcome: expectedOutcome,
          assistance: "independent",
          clientKey: `teachback:${COURSE_ID}:generated-key-1`,
        }),
        { requirementKey: DEFAULT_TEACHBACK_REQUIREMENT_KEY },
      );
      const insertedArg = vi.mocked(deps.insertObservation).mock.calls[0]![1];
      expect(JSON.parse(insertedArg.answer)).toEqual({
        kind: "teachback_diagnosis",
        version: "teachback-arena-v1",
        challengeId: "closed-interval-binary-search-v1",
        requirementKey: DEFAULT_TEACHBACK_REQUIREMENT_KEY,
        submission: {
          challengeId: "closed-interval-binary-search-v1",
          ...selection,
        },
        verdict: expectedVerdict,
        evaluatedAt: NOW.toISOString(),
      });
    },
  );

  it("records first unaided diagnosis as independent and forces second attempt after feedback to hinted while ignoring client-claimed assistance", async () => {
    const stored: StoredTeachbackObservation[] = [];
    const deps = makeDeps({
      findTeachbackSession: vi
        .fn<TeachbackServiceDeps["findTeachbackSession"]>()
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce(SESSION_ID),
      listTeachbackObservations: vi.fn(async (_scope, _courseId, options) =>
        stored.filter((row) => !options.excludeClientKey || row.clientKey !== options.excludeClientKey),
      ),
      findObservationByClientKey: vi.fn(async (_scope, key) => stored.find((row) => row.clientKey === key) ?? null),
      insertObservation: vi.fn(async (_scope, input, opts) => {
        const id = stored.length === 0 ? OBSERVATION_ID : "88888888-8888-4888-8888-888888888888";
        stored.unshift({
          id,
          sessionId: input.sessionId,
          courseId: input.courseId,
          requirementKey: opts.requirementKey,
          answer: input.answer,
          assistance: input.assistance,
          clientKey: input.clientKey,
          occurredAt: NOW.toISOString(),
        });
        return { id, assistance: input.assistance };
      }),
    });
    const service = createTeachbackServiceFromDeps(deps);

    const first = await service.diagnose(SCOPE, COURSE_ID, {
      challengeId: "closed-interval-binary-search-v1",
      stepId: "conclude",
      selectedRepairId: "exclude-mid",
      invariantRuleId: "shrinking-candidates",
      clientKey: "teachback:attempt-1",
    });
    expect(first.evidence).toEqual({
      observationId: OBSERVATION_ID,
      assistance: "independent",
      requirementKey: DEFAULT_TEACHBACK_REQUIREMENT_KEY,
      masteryEstablished: false,
    });

    const second = await service.diagnose(SCOPE, COURSE_ID, {
      challengeId: "closed-interval-binary-search-v1",
      stepId: "advance",
      selectedRepairId: "exclude-mid",
      invariantRuleId: "shrinking-candidates",
      clientKey: "teachback:attempt-2",
      assistance: "independent",
    });
    expect(second.evidence).toEqual({
      observationId: "88888888-8888-4888-8888-888888888888",
      assistance: "hinted",
      requirementKey: DEFAULT_TEACHBACK_REQUIREMENT_KEY,
      masteryEstablished: false,
    });
    expect(deps.createTeachbackSession).toHaveBeenCalledTimes(1);
    expect(vi.mocked(deps.insertObservation).mock.calls[1]![1].assistance).toBe("hinted");
  });

  it("forces assistance to hinted when course has a delivered non-instruction help exposure", async () => {
    const deps = makeDeps({
      hasDeliveredCourseHelpExposure: vi.fn(async () => true),
      findTeachbackSession: vi.fn(async () => SESSION_ID),
    });
    const service = createTeachbackServiceFromDeps(deps);

    const response = await service.diagnose(SCOPE, COURSE_ID, {
      challengeId: "closed-interval-binary-search-v1",
      stepId: "advance",
      selectedRepairId: "exclude-mid",
      invariantRuleId: "shrinking-candidates",
      nodeId: NODE_ID.toUpperCase(),
    });

    expect(response.evidence.assistance).toBe("hinted");
    expect(response.evidence.masteryEstablished).toBe(false);
    expect(deps.createTeachbackSession).not.toHaveBeenCalled();
    expect(deps.insertObservation).toHaveBeenCalledWith(
      SCOPE,
      expect.objectContaining({
        sessionId: SESSION_ID,
        assistance: "hinted",
        nodeId: NODE_ID,
        dimension: "explain",
      }),
      { requirementKey: DEFAULT_TEACHBACK_REQUIREMENT_KEY },
    );
  });

  it("supports idempotent replay with the same clientKey even when server time advances", async () => {
    const initialTime = "2026-11-28T12:00:00.000Z";
    const replayTime = new Date("2026-11-28T12:05:00.000Z");
    const savedAnswer = JSON.stringify({
      kind: "teachback_diagnosis",
      version: "teachback-arena-v1",
      challengeId: "closed-interval-binary-search-v1",
      requirementKey: DEFAULT_TEACHBACK_REQUIREMENT_KEY,
      submission: {
        challengeId: "closed-interval-binary-search-v1",
        stepId: "advance",
        selectedRepairId: "exclude-mid",
        invariantRuleId: "shrinking-candidates",
      },
      verdict: "full_rebuttal_verified",
      evaluatedAt: initialTime,
    });
    const existingRow: StoredTeachbackObservation = {
      id: OBSERVATION_ID,
      sessionId: SESSION_ID,
      courseId: COURSE_ID,
      requirementKey: DEFAULT_TEACHBACK_REQUIREMENT_KEY,
      answer: savedAnswer,
      assistance: "independent",
      clientKey: "teachback:idempotent-1",
      occurredAt: initialTime,
    };
    const deps = makeDeps({
      now: () => replayTime,
      findObservationByClientKey: vi.fn(async () => existingRow),
      hasDeliveredCourseHelpExposure: vi.fn(async () => true),
      insertObservation: vi.fn(async (_scope, input) => ({
        id: OBSERVATION_ID,
        assistance: input.assistance,
      })),
    });
    const service = createTeachbackServiceFromDeps(deps);

    const replayed = await service.diagnose(SCOPE, COURSE_ID, {
      challengeId: "closed-interval-binary-search-v1",
      stepId: "advance",
      selectedRepairId: "exclude-mid",
      invariantRuleId: "shrinking-candidates",
      clientKey: "teachback:idempotent-1",
    });

    expect(replayed.result.evaluatedAt).toBe(initialTime);
    expect(replayed.evidence).toEqual({
      observationId: OBSERVATION_ID,
      assistance: "independent",
      requirementKey: DEFAULT_TEACHBACK_REQUIREMENT_KEY,
      masteryEstablished: false,
    });
    expect(deps.insertObservation).toHaveBeenCalledWith(
      SCOPE,
      expect.objectContaining({
        sessionId: SESSION_ID,
        answer: savedAnswer,
        assistance: "independent",
        clientKey: "teachback:idempotent-1",
      }),
      { requirementKey: DEFAULT_TEACHBACK_REQUIREMENT_KEY },
    );
  });

  it("re-loads fresh active retest windows on submit and blocks even after a clear launch", async () => {
    const listActiveRetestWindows = vi
      .fn<TeachbackServiceDeps["listActiveRetestWindows"]>()
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([
        {
          courseId: COURSE_ID,
          requirementKey: null,
          status: "in_progress",
          times: { deadlineAt: "2026-11-28T12:01:59.999Z" },
        },
      ]);
    const deps = makeDeps({ listActiveRetestWindows });
    const service = createTeachbackServiceFromDeps(deps);

    const launched = await service.launch(SCOPE, COURSE_ID);
    expect(launched.challenge.challengeId).toBe("closed-interval-binary-search-v1");

    await expect(
      service.diagnose(SCOPE, COURSE_ID, {
        challengeId: launched.challenge.challengeId,
        stepId: "advance",
        selectedRepairId: "exclude-mid",
        invariantRuleId: "shrinking-candidates",
      }),
    ).rejects.toSatisfy((err: unknown) => {
      return err instanceof ActiveRetestWindowConflict && err.httpStatus === 409 && err.retryAfter === 120;
    });
    expect(listActiveRetestWindows).toHaveBeenCalledTimes(2);
    expect(deps.insertObservation).not.toHaveBeenCalled();
  });

  it("rejects mismatched challengeId with 400 VALIDATION when retest window is clear", async () => {
    const deps = makeDeps();
    const service = createTeachbackServiceFromDeps(deps);

    await expect(
      service.diagnose(SCOPE, COURSE_ID, {
        challengeId: "other-challenge-v9",
        stepId: "advance",
        selectedRepairId: "exclude-mid",
        invariantRuleId: "shrinking-candidates",
      }),
    ).rejects.toMatchObject({
      code: "VALIDATION",
      status: 400,
      message: "提交的题目编号与当前「讲给我听」练习不匹配。",
    });
    expect(deps.insertObservation).not.toHaveBeenCalled();
  });

  it("enforces active retest window 409 before field validation on incomplete POST payloads", async () => {
    const windows: TeachbackRetestWindow[] = [
      {
        courseId: COURSE_ID,
        requirementKey: "req-1",
        status: "in_progress",
        times: { deadlineAt: "2026-11-28T12:01:00.000Z" },
      },
    ];
    const service = createTeachbackServiceFromDeps(
      makeDeps({ listActiveRetestWindows: vi.fn(async () => windows) }),
    );

    await expect(
      service.diagnose(SCOPE, COURSE_ID, {
        requirementKey: "req-1",
      }),
    ).rejects.toSatisfy((err: unknown) => {
      return err instanceof ActiveRetestWindowConflict && err.httpStatus === 409 && err.retryAfter === 61;
    });
  });

  it.each([
    [
      "out-of-range stepIndex",
      {
        challengeId: "closed-interval-binary-search-v1",
        stepIndex: 4,
        selectedRepairId: "exclude-mid",
        invariantRuleId: "shrinking-candidates",
      },
    ],
    [
      "unknown stepId",
      {
        challengeId: "closed-interval-binary-search-v1",
        stepId: "nonexistent-step",
        selectedRepairId: "exclude-mid",
        invariantRuleId: "shrinking-candidates",
      },
    ],
    [
      "conflicting stepId and stepIndex",
      {
        challengeId: "closed-interval-binary-search-v1",
        stepId: "advance",
        stepIndex: 0,
        selectedRepairId: "exclude-mid",
        invariantRuleId: "shrinking-candidates",
      },
    ],
    [
      "unknown selectedRepairId",
      {
        challengeId: "closed-interval-binary-search-v1",
        stepId: "advance",
        selectedRepairId: "unoffered-repair",
        invariantRuleId: "shrinking-candidates",
      },
    ],
    [
      "unknown invariantRuleId",
      {
        challengeId: "closed-interval-binary-search-v1",
        stepId: "advance",
        selectedRepairId: "exclude-mid",
        invariantRuleId: "unoffered-rule",
      },
    ],
  ])("rejects %s with 400 VALIDATION instead of returning missed_flaw", async (_label, payload) => {
    const service = createTeachbackServiceFromDeps(makeDeps());

    await expect(service.diagnose(SCOPE, COURSE_ID, payload)).rejects.toSatisfy((error: unknown) => {
      if (!(error instanceof Error)) return false;
      const err = error as Error & { code?: string; status?: number };
      return (
        err.code === "VALIDATION" &&
        err.status === 400 &&
        !err.message.includes("讲回") &&
        !err.message.includes("不变量")
      );
    });
  });

  it("keeps feedback copy plain without internal jargon across all verdicts", () => {
    const verdicts = [
      "full_rebuttal_verified",
      "symptom_step_trapped",
      "right_step_wrong_repair",
      "missed_flaw",
    ] as const;

    for (const verdict of verdicts) {
      const feedback = buildTeachbackFeedback(verdict);
      expect(feedback.summary).not.toContain("暴露");
      expect(feedback.summary).not.toContain("不变量");
      expect(feedback.nextHint).not.toContain("不变量");
    }
    expect(buildTeachbackFeedback("full_rebuttal_verified").summary).toContain("成立理由");
    expect(buildTeachbackFeedback("right_step_wrong_repair").summary).toContain("成立理由");
    expect(buildTeachbackFeedback("right_step_wrong_repair").nextHint).toContain("成立条件");
  });

  it("maps SQL rows for courses, retest windows, sessions, observations, and help exposures", async () => {
    const deadline = new Date("2026-11-28T13:00:00.000Z");
    const occurredAt = new Date("2026-11-28T12:00:00.000Z");
    const sqlMock = vi
      .fn()
      .mockResolvedValueOnce([{ id: COURSE_ID, title: "高等数学" }])
      .mockResolvedValueOnce([
        { course_id: COURSE_ID, requirement_key: "req-a", status: "accepted", deadline_at: deadline },
        { course_id: COURSE_ID, requirement_key: null, status: "in_progress", deadline_at: null },
      ])
      .mockResolvedValueOnce([{ id: SESSION_ID }])
      .mockResolvedValueOnce([
        {
          id: OBSERVATION_ID,
          session_id: SESSION_ID,
          course_id: COURSE_ID,
          requirement_key: "req-a",
          answer: "{}",
          assistance: "independent",
          client_key: "teachback:key-1",
          occurred_at: occurredAt,
        },
      ])
      .mockResolvedValueOnce([{ hit: 1 }]);
    const deps = createSqlTeachbackDeps(sqlMock as unknown as Parameters<typeof createSqlTeachbackDeps>[0]);

    expect(await deps.readOwnedCourse(SCOPE, COURSE_ID)).toEqual({ id: COURSE_ID, title: "高等数学" });
    expect(await deps.listActiveRetestWindows(SCOPE, COURSE_ID)).toEqual([
      {
        courseId: COURSE_ID,
        requirementKey: "req-a",
        status: "accepted",
        times: { deadlineAt: deadline.toISOString() },
      },
      {
        courseId: COURSE_ID,
        requirementKey: null,
        status: "in_progress",
        times: { deadlineAt: null },
      },
    ]);
    expect(await deps.findTeachbackSession(SCOPE, COURSE_ID, TEACHBACK_SKILL_LABEL)).toBe(SESSION_ID);
    expect(
      await deps.listTeachbackObservations(SCOPE, COURSE_ID, {
        skillLabel: TEACHBACK_SKILL_LABEL,
        requirementKey: "req-a",
        effectiveHeadsOnly: true,
      }),
    ).toEqual([
      {
        id: OBSERVATION_ID,
        sessionId: SESSION_ID,
        courseId: COURSE_ID,
        requirementKey: "req-a",
        answer: "{}",
        assistance: "independent",
        clientKey: "teachback:key-1",
        occurredAt: occurredAt.toISOString(),
      },
    ]);
    expect(await deps.hasDeliveredCourseHelpExposure(SCOPE, COURSE_ID)).toBe(true);
  });
});
