import { describe, expect, it, vi } from "vitest";
import {
  ActiveRetestWindowConflict,
  type TeachbackRetestWindow,
} from "./teachback-domain-bridge";
import {
  TeachbackServiceError,
  createSqlTeachbackDeps,
  createTeachbackServiceFromDeps,
  deriveTeachbackSigningKey,
  doesKnowledgeNodeMatchTeachbackChallenge,
  serializeTeachbackAnswer,
  type StoredTeachbackObservation,
  type TeachbackServiceDeps,
} from "./teachback-service";
import {
  DEFAULT_TEACHBACK_REQUIREMENT_KEY,
  TEACHBACK_SKILL_LABEL,
  buildTeachbackFeedback,
} from "./teachback-types";

const COURSE_ID = "11111111-1111-4111-8111-111111111111";
const OTHER_COURSE_ID = "11111111-1111-4111-8111-222222222222";
const SESSION_ID = "44444444-4444-4444-8444-444444444444";
const OBSERVATION_ID = "55555555-5555-4555-8555-555555555555";
const NODE_ID = "66666666-6666-4666-8666-666666666666";
const OTHER_NODE_ID = "77777777-7777-4777-8777-777777777777";
const SCOPE = {
  workspaceId: "22222222-2222-4222-8222-222222222222",
  ownerUserId: "33333333-3333-4333-8333-333333333333",
};
const OTHER_SCOPE = {
  workspaceId: "22222222-2222-4222-8222-222222222222",
  ownerUserId: "33333333-3333-4333-8333-999999999999",
};
const NOW = new Date("2026-11-28T12:00:00.000Z");
const TEST_AUTH_SECRET = "teachback-signing-key-material-9f8e7d6c5b4a3210";
const TEST_SIGNING_KEY = deriveTeachbackSigningKey(TEST_AUTH_SECRET);

function makeSignedAnswer(
  overrides: {
    scope?: typeof SCOPE;
    courseId?: string;
    requirementKey?: string;
    clientKey?: string;
    sessionId?: string;
    assistance?: "independent" | "hinted";
    evaluatedAt?: string;
    verdict?: "full_rebuttal_verified" | "symptom_step_trapped" | "right_step_wrong_repair" | "missed_flaw";
    stepId?: string;
    selectedRepairId?: string;
    invariantRuleId?: string;
    nodeId?: string;
  } = {},
): string {
  return serializeTeachbackAnswer(
    {
      kind: "teachback_diagnosis",
      version: "teachback-arena-v1",
      challengeId: "closed-interval-binary-search-v1",
      requirementKey: overrides.requirementKey ?? DEFAULT_TEACHBACK_REQUIREMENT_KEY,
      clientKey: overrides.clientKey ?? "teachback:client:1",
      sessionId: overrides.sessionId ?? SESSION_ID,
      assistance: overrides.assistance ?? "hinted",
      submission: {
        challengeId: "closed-interval-binary-search-v1",
        stepId: overrides.stepId ?? "advance",
        selectedRepairId: overrides.selectedRepairId ?? "exclude-mid",
        invariantRuleId: overrides.invariantRuleId ?? "shrinking-candidates",
      },
      verdict: overrides.verdict ?? "full_rebuttal_verified",
      evaluatedAt: overrides.evaluatedAt ?? "2026-11-28T11:30:00.000Z",
      ...(overrides.nodeId ? { nodeId: overrides.nodeId } : {}),
    },
    {
      scope: overrides.scope ?? SCOPE,
      courseId: overrides.courseId ?? COURSE_ID,
      signingKey: TEST_SIGNING_KEY,
    },
  );
}

function makeDeps(overrides: Partial<TeachbackServiceDeps> = {}): TeachbackServiceDeps {
  return {
    readOwnedCourse: vi.fn(async () => ({ id: COURSE_ID, title: "算法与数据结构" })),
    listActiveRetestWindows: vi.fn(async () => []),
    findTeachbackSession: vi.fn(async () => null),
    createTeachbackSession: vi.fn(async () => ({ id: SESSION_ID })),
    listTeachbackObservations: vi.fn(async () => []),
    findObservationByClientKey: vi.fn(async () => null),
    hasDeliveredCourseHelpExposure: vi.fn(async () => false),
    findCourseKnowledgeNode: vi.fn(async (_scope, _courseId, nodeId) =>
      nodeId === NODE_ID ? { id: NODE_ID, label: "闭区间二分查找边界更新" } : null,
    ),
    insertObservation: vi.fn(async (_scope, input) => ({
      id: OBSERVATION_ID,
      assistance: input.assistance,
    })),
    authSecret: TEST_AUTH_SECRET,
    now: () => NOW,
    generateId: () => "generated-key-1",
    ...overrides,
  };
}

describe("teachback-service", () => {
  it("launches the teachback arena for an owned course without leaking rubric, uses authoritative requirementKey, and returns null latestDiagnosis when empty", async () => {
    const deps = makeDeps();
    const service = createTeachbackServiceFromDeps(deps);

    const launched = await service.launch(SCOPE, COURSE_ID, { requirementKey: "  interval-req  " });

    expect(deps.readOwnedCourse).toHaveBeenCalledWith(SCOPE, COURSE_ID);
    expect(deps.listActiveRetestWindows).toHaveBeenCalledWith(SCOPE, COURSE_ID);
    expect(deps.listTeachbackObservations).toHaveBeenCalledWith(SCOPE, COURSE_ID, {
      skillLabel: TEACHBACK_SKILL_LABEL,
      requirementKey: DEFAULT_TEACHBACK_REQUIREMENT_KEY,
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

  it("restores latestDiagnosis on launch from the newest valid signed original observation head", async () => {
    const validAnswer = makeSignedAnswer();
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
        revisionKind: "original",
        revisesObservationId: null,
        effectiveHeadId: "77777777-7777-4777-8777-777777777777",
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
        revisionKind: "original",
        revisesObservationId: null,
        effectiveHeadId: OBSERVATION_ID,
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

  it("rejects forged, unsigned, tampered, or cross-user signed answers when restoring latestDiagnosis on GET", async () => {
    const unsignedForged = JSON.stringify({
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
      evaluatedAt: "2026-11-28T11:50:00.000Z",
    });

    const signedWrongVerdict = JSON.parse(
      makeSignedAnswer({
        clientKey: "forged-2",
        assistance: "independent",
        verdict: "missed_flaw",
      }),
    ) as Record<string, unknown>;
    signedWrongVerdict.verdict = "full_rebuttal_verified";
    const tamperedAnswer = JSON.stringify(signedWrongVerdict);

    const crossUserAnswer = makeSignedAnswer({
      scope: OTHER_SCOPE,
      clientKey: "forged-3",
      assistance: "independent",
    });
    const crossCourseAnswer = makeSignedAnswer({
      courseId: OTHER_COURSE_ID,
      clientKey: "forged-4",
      assistance: "independent",
    });

    const rows: StoredTeachbackObservation[] = [
      {
        id: "77777777-7777-4777-8777-777777777701",
        sessionId: SESSION_ID,
        courseId: COURSE_ID,
        requirementKey: DEFAULT_TEACHBACK_REQUIREMENT_KEY,
        answer: unsignedForged,
        assistance: "independent",
        clientKey: "forged-1",
        occurredAt: "2026-11-28T11:50:00.000Z",
      },
      {
        id: "77777777-7777-4777-8777-777777777702",
        sessionId: SESSION_ID,
        courseId: COURSE_ID,
        requirementKey: DEFAULT_TEACHBACK_REQUIREMENT_KEY,
        answer: tamperedAnswer,
        assistance: "independent",
        clientKey: "forged-2",
        occurredAt: "2026-11-28T11:49:00.000Z",
      },
      {
        id: "77777777-7777-4777-8777-777777777703",
        sessionId: SESSION_ID,
        courseId: COURSE_ID,
        requirementKey: DEFAULT_TEACHBACK_REQUIREMENT_KEY,
        answer: crossUserAnswer,
        assistance: "independent",
        clientKey: "forged-3",
        occurredAt: "2026-11-28T11:48:00.000Z",
      },
      {
        id: "77777777-7777-4777-8777-777777777704",
        sessionId: SESSION_ID,
        courseId: COURSE_ID,
        requirementKey: DEFAULT_TEACHBACK_REQUIREMENT_KEY,
        answer: crossCourseAnswer,
        assistance: "independent",
        clientKey: "forged-4",
        occurredAt: "2026-11-28T11:47:00.000Z",
      },
    ];

    const service = createTeachbackServiceFromDeps(
      makeDeps({ listTeachbackObservations: vi.fn(async () => rows) }),
    );
    const launched = await service.launch(SCOPE, COURSE_ID);
    expect(launched.latestDiagnosis).toBeNull();
  });

  it("ignores learner-revised or retracted observations even if their answer contains a valid HMAC signature", async () => {
    const validSigned = makeSignedAnswer({
      clientKey: "revised-head-1",
      assistance: "independent",
    });
    const retractedSigned = makeSignedAnswer({
      clientKey: "retracted-head-1",
      assistance: "independent",
    });
    const supersededSigned = makeSignedAnswer({
      clientKey: "superseded-original-1",
      assistance: "independent",
    });
    const rows: StoredTeachbackObservation[] = [
      {
        id: "77777777-7777-4777-8777-777777777711",
        sessionId: SESSION_ID,
        courseId: COURSE_ID,
        requirementKey: DEFAULT_TEACHBACK_REQUIREMENT_KEY,
        answer: validSigned,
        assistance: "independent",
        clientKey: "revised-head-1",
        occurredAt: "2026-11-28T11:55:00.000Z",
        revisionKind: "replace",
        revisesObservationId: OBSERVATION_ID,
        effectiveHeadId: "77777777-7777-4777-8777-777777777711",
      },
      {
        id: "77777777-7777-4777-8777-777777777712",
        sessionId: SESSION_ID,
        courseId: COURSE_ID,
        requirementKey: DEFAULT_TEACHBACK_REQUIREMENT_KEY,
        answer: retractedSigned,
        assistance: "independent",
        clientKey: "retracted-head-1",
        occurredAt: "2026-11-28T11:54:00.000Z",
        revisionKind: "retract",
        revisesObservationId: OBSERVATION_ID,
        effectiveHeadId: "77777777-7777-4777-8777-777777777712",
      },
      {
        id: OBSERVATION_ID,
        sessionId: SESSION_ID,
        courseId: COURSE_ID,
        requirementKey: DEFAULT_TEACHBACK_REQUIREMENT_KEY,
        answer: supersededSigned,
        assistance: "independent",
        clientKey: "superseded-original-1",
        occurredAt: "2026-11-28T11:53:00.000Z",
        revisionKind: "original",
        revisesObservationId: null,
        effectiveHeadId: "77777777-7777-4777-8777-777777777712",
      },
    ];

    const service = createTeachbackServiceFromDeps(
      makeDeps({ listTeachbackObservations: vi.fn(async () => rows) }),
    );
    const launched = await service.launch(SCOPE, COURSE_ID);
    expect(launched.latestDiagnosis).toBeNull();
  });

  it("rejects GET restoration when a retracted signed answer is copied into a new original row with a different clientKey, sessionId, or assistance", async () => {
    const retractedOriginalAnswer = makeSignedAnswer({
      clientKey: "teachback:retracted-original-key",
      sessionId: SESSION_ID,
      assistance: "hinted",
    });
    const rows: StoredTeachbackObservation[] = [
      {
        id: "77777777-7777-4777-8777-777777777721",
        sessionId: SESSION_ID,
        courseId: COURSE_ID,
        requirementKey: DEFAULT_TEACHBACK_REQUIREMENT_KEY,
        answer: retractedOriginalAnswer,
        assistance: "independent",
        clientKey: "learner-forged-new-client-key-1",
        occurredAt: "2026-11-28T11:59:00.000Z",
        revisionKind: "original",
        revisesObservationId: null,
        effectiveHeadId: "77777777-7777-4777-8777-777777777721",
      },
      {
        id: "77777777-7777-4777-8777-777777777722",
        sessionId: "44444444-4444-4444-8444-999999999999",
        courseId: COURSE_ID,
        requirementKey: DEFAULT_TEACHBACK_REQUIREMENT_KEY,
        answer: retractedOriginalAnswer,
        assistance: "hinted",
        clientKey: "teachback:retracted-original-key",
        occurredAt: "2026-11-28T11:58:00.000Z",
        revisionKind: "original",
        revisesObservationId: null,
        effectiveHeadId: "77777777-7777-4777-8777-777777777722",
      },
      {
        id: "77777777-7777-4777-8777-777777777723",
        sessionId: SESSION_ID,
        courseId: COURSE_ID,
        requirementKey: DEFAULT_TEACHBACK_REQUIREMENT_KEY,
        answer: retractedOriginalAnswer,
        assistance: "independent",
        clientKey: "teachback:retracted-original-key",
        occurredAt: "2026-11-28T11:57:00.000Z",
        revisionKind: "original",
        revisesObservationId: null,
        effectiveHeadId: "77777777-7777-4777-8777-777777777723",
      },
    ];

    const service = createTeachbackServiceFromDeps(
      makeDeps({ listTeachbackObservations: vi.fn(async () => rows) }),
    );
    const launched = await service.launch(SCOPE, COURSE_ID);
    expect(launched.latestDiagnosis).toBeNull();
  });

  it.each([
    ["missing", ""],
    ["too short", "short-secret-1234567890"],
    ["low entropy", "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"],
    ["change-me placeholder", "change-me-0123456789abcdefghijklmnopqrstuvwxyz"],
    ["dummy-secret placeholder", "dummy-secret-0123456789abcdefghijklmnop"],
    ["placeholder keyword", "my-placeholder-key-0123456789abcdef"],
  ])("throws 500 CONFIGURATION_ERROR when AUTH_SECRET is %s", async (_label, badSecret) => {
    const service = createTeachbackServiceFromDeps(makeDeps({ authSecret: badSecret }));

    await expect(service.launch(SCOPE, COURSE_ID)).rejects.toSatisfy(
      (error: unknown) =>
        error instanceof TeachbackServiceError &&
        error.code === "CONFIGURATION_ERROR" &&
        error.status === 500,
    );

    await expect(
      service.diagnose(SCOPE, COURSE_ID, {
        challengeId: "closed-interval-binary-search-v1",
        stepId: "advance",
        selectedRepairId: "exclude-mid",
        invariantRuleId: "shrinking-candidates",
      }),
    ).rejects.toSatisfy(
      (error: unknown) =>
        error instanceof TeachbackServiceError &&
        error.code === "CONFIGURATION_ERROR" &&
        error.status === 500,
    );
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
    "evaluates diagnosis %o as %s, persists HMAC-signed observation as %s with masteryEstablished=false, and returns plain Chinese feedback",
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
      const parsedInserted = JSON.parse(insertedArg.answer) as Record<string, unknown>;
      expect(parsedInserted).toEqual({
        kind: "teachback_diagnosis",
        version: "teachback-arena-v1",
        challengeId: "closed-interval-binary-search-v1",
        requirementKey: DEFAULT_TEACHBACK_REQUIREMENT_KEY,
        clientKey: `teachback:${COURSE_ID}:generated-key-1`,
        sessionId: SESSION_ID,
        assistance: "independent",
        submission: {
          challengeId: "closed-interval-binary-search-v1",
          ...selection,
        },
        verdict: expectedVerdict,
        evaluatedAt: NOW.toISOString(),
        sig: expect.stringMatching(/^[A-Za-z0-9_-]{43}$/),
      });
    },
  );

  it("forces second attempt to hinted even when client changes requirementKey or claims independent", async () => {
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
          revisionKind: "original",
          revisesObservationId: null,
          effectiveHeadId: id,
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
      requirementKey: "client-req-alpha",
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
      requirementKey: "client-req-beta",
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
    expect(vi.mocked(deps.insertObservation).mock.calls[1]![2]).toEqual({
      requirementKey: DEFAULT_TEACHBACK_REQUIREMENT_KEY,
    });
  });

  it("serializes concurrent Promise.all replays with the same clientKey without 409 CONFLICT or duplicate inserts", async () => {
    const stored: StoredTeachbackObservation[] = [];
    let tick = 0;
    const deps = makeDeps({
      now: () => new Date(NOW.getTime() + tick++ * 5_000),
      findTeachbackSession: vi.fn(async () => (stored.length > 0 ? SESSION_ID : null)),
      findObservationByClientKey: vi.fn(async (_scope, key) => {
        await new Promise((resolve) => setTimeout(resolve, 10));
        return stored.find((row) => row.clientKey === key) ?? null;
      }),
      listTeachbackObservations: vi.fn(async (_scope, _courseId, options) =>
        stored.filter((row) => !options.excludeClientKey || row.clientKey !== options.excludeClientKey),
      ),
      insertObservation: vi.fn(async (_scope, input, opts) => {
        await new Promise((resolve) => setTimeout(resolve, 15));
        if (stored.some((row) => row.clientKey === input.clientKey)) {
          throw new TeachbackServiceError("CONFLICT", "duplicate clientKey", 409);
        }
        stored.push({
          id: OBSERVATION_ID,
          sessionId: input.sessionId,
          courseId: input.courseId,
          requirementKey: opts.requirementKey,
          answer: input.answer,
          assistance: input.assistance,
          clientKey: input.clientKey,
          occurredAt: NOW.toISOString(),
          revisionKind: "original",
          revisesObservationId: null,
          effectiveHeadId: OBSERVATION_ID,
        });
        return { id: OBSERVATION_ID, assistance: input.assistance };
      }),
    });
    const service = createTeachbackServiceFromDeps(deps);
    const payload = {
      challengeId: "closed-interval-binary-search-v1",
      stepId: "advance",
      selectedRepairId: "exclude-mid",
      invariantRuleId: "shrinking-candidates",
      clientKey: "teachback:concurrent-key-1",
    };

    const [first, second] = await Promise.all([
      service.diagnose(SCOPE, COURSE_ID, payload),
      service.diagnose(SCOPE, COURSE_ID, payload),
    ]);

    expect(first).toEqual(second);
    expect(first.evidence.observationId).toBe(OBSERVATION_ID);
    expect(first.evidence.assistance).toBe("independent");
    expect(deps.insertObservation).toHaveBeenCalledTimes(1);
    expect(deps.createTeachbackSession).toHaveBeenCalledTimes(1);
  });

  it("throws 409 CONFLICT when the same clientKey is reused with a different submission payload", async () => {
    const savedAnswer = makeSignedAnswer({
      clientKey: "teachback:conflict-key-1",
      assistance: "independent",
      stepId: "conclude",
      verdict: "symptom_step_trapped",
      evaluatedAt: "2026-11-28T12:00:00.000Z",
    });
    const existingRow: StoredTeachbackObservation = {
      id: OBSERVATION_ID,
      sessionId: SESSION_ID,
      courseId: COURSE_ID,
      requirementKey: DEFAULT_TEACHBACK_REQUIREMENT_KEY,
      answer: savedAnswer,
      assistance: "independent",
      clientKey: "teachback:conflict-key-1",
      occurredAt: "2026-11-28T12:00:00.000Z",
      revisionKind: "original",
      revisesObservationId: null,
      effectiveHeadId: OBSERVATION_ID,
    };
    const deps = makeDeps({
      findObservationByClientKey: vi.fn(async () => existingRow),
    });
    const service = createTeachbackServiceFromDeps(deps);

    await expect(
      service.diagnose(SCOPE, COURSE_ID, {
        challengeId: "closed-interval-binary-search-v1",
        stepId: "advance",
        selectedRepairId: "exclude-mid",
        invariantRuleId: "shrinking-candidates",
        clientKey: "teachback:conflict-key-1",
      }),
    ).rejects.toSatisfy(
      (error: unknown) =>
        error instanceof TeachbackServiceError &&
        error.code === "CONFLICT" &&
        error.status === 409,
    );
    expect(deps.insertObservation).not.toHaveBeenCalled();
  });

  it("links nodeId with dimension=explain only when the course knowledge snapshot binds nodeId to the binary search target", async () => {
    const deps = makeDeps({
      hasDeliveredCourseHelpExposure: vi.fn(async () => true),
      findTeachbackSession: vi.fn(async () => SESSION_ID),
      findCourseKnowledgeNode: vi.fn(async (_scope, _courseId, nodeId) =>
        nodeId === NODE_ID ? { id: NODE_ID, label: "Closed Interval Binary Search" } : null,
      ),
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
    expect(deps.findCourseKnowledgeNode).toHaveBeenCalledWith(SCOPE, COURSE_ID, NODE_ID);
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

  it("rejects unrelated, loose-substring, or missing course knowledge nodeId with 400 VALIDATION before inserting", async () => {
    for (const label of [
      "二叉树中序遍历",
      "第3章：排序与二分查找对比",
      "线性查找与二分查找时间复杂度对比",
      "二分查找树与红黑树",
    ]) {
      const unrelatedDeps = makeDeps({
        findCourseKnowledgeNode: vi.fn(async () => ({
          id: OTHER_NODE_ID,
          label,
        })),
      });
      const unrelatedService = createTeachbackServiceFromDeps(unrelatedDeps);

      await expect(
        unrelatedService.diagnose(SCOPE, COURSE_ID, {
          challengeId: "closed-interval-binary-search-v1",
          stepId: "advance",
          selectedRepairId: "exclude-mid",
          invariantRuleId: "shrinking-candidates",
          nodeId: OTHER_NODE_ID,
        }),
      ).rejects.toSatisfy(
        (error: unknown) =>
          error instanceof TeachbackServiceError &&
          error.code === "VALIDATION" &&
          error.status === 400,
      );
      expect(unrelatedDeps.insertObservation).not.toHaveBeenCalled();
    }

    const missingSnapshotDeps = makeDeps({
      findCourseKnowledgeNode: vi.fn(async () => null),
    });
    const missingSnapshotService = createTeachbackServiceFromDeps(missingSnapshotDeps);

    await expect(
      missingSnapshotService.diagnose(SCOPE, COURSE_ID, {
        challengeId: "closed-interval-binary-search-v1",
        stepId: "advance",
        selectedRepairId: "exclude-mid",
        invariantRuleId: "shrinking-candidates",
        nodeId: OTHER_NODE_ID,
      }),
    ).rejects.toSatisfy(
      (error: unknown) =>
        error instanceof TeachbackServiceError &&
        error.code === "VALIDATION" &&
        error.status === 400,
    );
    expect(missingSnapshotDeps.insertObservation).not.toHaveBeenCalled();

    expect(doesKnowledgeNodeMatchTeachbackChallenge("二分查找", "closed-interval-binary-search-v1")).toBe(true);
    expect(doesKnowledgeNodeMatchTeachbackChallenge("二分查找边界更新", "closed-interval-binary-search-v1")).toBe(true);
    expect(doesKnowledgeNodeMatchTeachbackChallenge("binary_search", "closed-interval-binary-search-v1")).toBe(true);
    expect(doesKnowledgeNodeMatchTeachbackChallenge("讲给我听 · 二分查找边界更新", "closed-interval-binary-search-v1")).toBe(true);
    expect(doesKnowledgeNodeMatchTeachbackChallenge("第3章：排序与二分查找对比", "closed-interval-binary-search-v1")).toBe(false);
    expect(doesKnowledgeNodeMatchTeachbackChallenge("二叉树遍历", "closed-interval-binary-search-v1")).toBe(false);
    expect(doesKnowledgeNodeMatchTeachbackChallenge("二分查找", "other-challenge-v1")).toBe(false);
  });

  it("supports idempotent replay with the same clientKey without re-inserting even when server time advances", async () => {
    const initialTime = "2026-11-28T12:00:00.000Z";
    const replayTime = new Date("2026-11-28T12:05:00.000Z");
    const savedAnswer = makeSignedAnswer({
      clientKey: "teachback:idempotent-1",
      assistance: "independent",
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
      revisionKind: "original",
      revisesObservationId: null,
      effectiveHeadId: OBSERVATION_ID,
    };
    const deps = makeDeps({
      now: () => replayTime,
      findObservationByClientKey: vi.fn(async () => existingRow),
      hasDeliveredCourseHelpExposure: vi.fn(async () => true),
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
    expect(deps.insertObservation).not.toHaveBeenCalled();
  });

  it("blocks POST with 409 ACTIVE_RETEST_WINDOW_CONFLICT when an active retest window commits while waiting on the workspace history lock", async () => {
    const activeWindows: TeachbackRetestWindow[] = [];
    let releaseLock!: () => void;
    const lockHeld = new Promise<void>((resolve) => {
      releaseLock = resolve;
    });
    const enteredWait = vi.fn();

    const baseDeps = makeDeps({
      listActiveRetestWindows: vi.fn(async () => [...activeWindows]),
    });
    const deps = makeDeps({
      ...baseDeps,
      runExclusive: vi.fn(async (_scope, fn) => {
        enteredWait();
        await lockHeld;
        return fn(baseDeps);
      }),
    });
    const service = createTeachbackServiceFromDeps(deps);

    const diagnosePromise = service.diagnose(SCOPE, COURSE_ID, {
      challengeId: "closed-interval-binary-search-v1",
      stepId: "advance",
      selectedRepairId: "exclude-mid",
      invariantRuleId: "shrinking-candidates",
    });

    // Wait until diagnose is queued behind the workspace history lock.
    await Promise.resolve();
    await Promise.resolve();
    expect(enteredWait).toHaveBeenCalledTimes(1);
    expect(baseDeps.listActiveRetestWindows).not.toHaveBeenCalled();

    // Retest acceptance commits under the lock right before diagnose enters the critical section.
    activeWindows.push({
      courseId: COURSE_ID,
      requirementKey: null,
      status: "accepted",
      times: { deadlineAt: "2026-11-28T12:01:29.999Z" },
    });
    releaseLock();

    await expect(diagnosePromise).rejects.toSatisfy(
      (err: unknown) =>
        err instanceof ActiveRetestWindowConflict && err.httpStatus === 409 && err.retryAfter === 90,
    );
    expect(baseDeps.listActiveRetestWindows).toHaveBeenCalledTimes(1);
    expect(baseDeps.insertObservation).not.toHaveBeenCalled();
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

  it("maps SQL rows and enforces original-head, full-course prior history, knowledge node lookup, and workspace-locked transaction", async () => {
    const deadline = new Date("2026-11-28T13:00:00.000Z");
    const occurredAt = new Date("2026-11-28T12:00:00.000Z");
    const capturedQueries: string[] = [];
    const sqlMock = vi.fn((strings: TemplateStringsArray) => {
      capturedQueries.push(strings.join("?"));
      return Promise.resolve([]);
    });
    sqlMock
      .mockImplementationOnce((strings: TemplateStringsArray) => {
        capturedQueries.push(strings.join("?"));
        return Promise.resolve([{ id: COURSE_ID, title: "高等数学" }]);
      })
      .mockImplementationOnce((strings: TemplateStringsArray) => {
        capturedQueries.push(strings.join("?"));
        return Promise.resolve([
          { course_id: COURSE_ID, requirement_key: "req-a", status: "accepted", deadline_at: deadline },
          { course_id: COURSE_ID, requirement_key: null, status: "in_progress", deadline_at: null },
        ]);
      })
      .mockImplementationOnce((strings: TemplateStringsArray) => {
        capturedQueries.push(strings.join("?"));
        return Promise.resolve([{ id: SESSION_ID }]);
      })
      .mockImplementationOnce((strings: TemplateStringsArray) => {
        capturedQueries.push(strings.join("?"));
        return Promise.resolve([
          {
            id: OBSERVATION_ID,
            session_id: SESSION_ID,
            course_id: COURSE_ID,
            requirement_key: DEFAULT_TEACHBACK_REQUIREMENT_KEY,
            answer: "{}",
            assistance: "independent",
            client_key: "teachback:key-1",
            occurred_at: occurredAt,
            revision_kind: "original",
            revises_observation_id: null,
            effective_head_id: OBSERVATION_ID,
          },
        ]);
      })
      .mockImplementationOnce((strings: TemplateStringsArray) => {
        capturedQueries.push(strings.join("?"));
        return Promise.resolve([{ hit: 1 }]);
      })
      .mockImplementationOnce((strings: TemplateStringsArray) => {
        capturedQueries.push(strings.join("?"));
        return Promise.resolve([{ hit: 1 }]);
      })
      .mockImplementationOnce((strings: TemplateStringsArray) => {
        capturedQueries.push(strings.join("?"));
        return Promise.resolve([
          {
            snapshot: {
              nodes: [{ id: NODE_ID, label: "二分查找边界更新" }],
            },
          },
        ]);
      });

    const txQueries: string[] = [];
    const txMock = vi.fn((strings: TemplateStringsArray) => {
      const q = strings.join("?");
      txQueries.push(q);
      if (q.includes("FROM workspaces WHERE id=")) {
        return Promise.resolve([{ id: SCOPE.workspaceId }]);
      }
      if (q.includes("opening_workspace_history_revisions")) {
        return Promise.resolve([{ revision: 1 }]);
      }
      return Promise.resolve([]);
    });
    Object.assign(txMock, {
      savepoint: vi.fn(async (cb: (nested: unknown) => Promise<unknown>) => cb(txMock)),
    });
    Object.assign(sqlMock, {
      begin: vi.fn(async (cb: (tx: unknown) => Promise<unknown>) => cb(txMock)),
    });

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
        requirementKey: DEFAULT_TEACHBACK_REQUIREMENT_KEY,
        effectiveHeadsOnly: true,
      }),
    ).toEqual([
      {
        id: OBSERVATION_ID,
        sessionId: SESSION_ID,
        courseId: COURSE_ID,
        requirementKey: DEFAULT_TEACHBACK_REQUIREMENT_KEY,
        answer: "{}",
        assistance: "independent",
        clientKey: "teachback:key-1",
        occurredAt: occurredAt.toISOString(),
        revisionKind: "original",
        revisesObservationId: null,
        effectiveHeadId: OBSERVATION_ID,
      },
    ]);
    expect(capturedQueries[3]).toContain("COALESCE(o.revision_kind, 'original') = 'original'");
    expect(capturedQueries[3]).toContain("o.revises_observation_id IS NULL");
    expect(capturedQueries[3]).toContain("COALESCE(root.effective_head_id, root.id) = o.id");

    expect(
      await deps.hasPriorTeachbackDiagnosis!(SCOPE, COURSE_ID, {
        skillLabel: TEACHBACK_SKILL_LABEL,
        challengeId: "closed-interval-binary-search-v1",
        excludeClientKey: "teachback:current",
      }),
    ).toBe(true);
    expect(capturedQueries[4]).not.toContain("requirement_key");
    expect(capturedQueries[4]).not.toContain("LIMIT 50");

    expect(await deps.hasDeliveredCourseHelpExposure(SCOPE, COURSE_ID)).toBe(true);
    expect(await deps.findCourseKnowledgeNode(SCOPE, COURSE_ID, NODE_ID.toUpperCase())).toEqual({
      id: NODE_ID,
      label: "二分查找边界更新",
    });

    await deps.runExclusive!(SCOPE, async (scopedDeps) => {
      await scopedDeps.listActiveRetestWindows(SCOPE, COURSE_ID);
      await scopedDeps.findObservationByClientKey(SCOPE, "teachback:tx-key");
      return "ok";
    });
    const lockIdx = txQueries.findIndex(
      (q) => q.includes("opening_workspace_history_revisions") && q.includes("FOR UPDATE"),
    );
    const retestIdx = txQueries.findIndex((q) => q.includes("FROM opening_retest_activities"));
    const replayIdx = txQueries.findIndex((q) => q.includes("o.client_key ="));
    expect(lockIdx).toBeGreaterThanOrEqual(0);
    expect(retestIdx).toBeGreaterThan(lockIdx);
    expect(replayIdx).toBeGreaterThan(retestIdx);
  });
});
