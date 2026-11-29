import { describe, expect, it, vi } from "vitest";
import {
  ActiveRetestWindowConflict,
  type TeachbackRetestWindow,
} from "./teachback-domain-bridge";
import {
  createSqlTeachbackDeps,
  createTeachbackServiceFromDeps,
  type TeachbackServiceDeps,
} from "./teachback-service";

const COURSE_ID = "11111111-1111-4111-8111-111111111111";
const SCOPE = {
  workspaceId: "22222222-2222-4222-8222-222222222222",
  ownerUserId: "33333333-3333-4333-8333-333333333333",
};
const NOW = new Date("2026-11-28T12:00:00.000Z");

function makeDeps(overrides: Partial<TeachbackServiceDeps> = {}): TeachbackServiceDeps {
  return {
    readOwnedCourse: vi.fn(async () => ({ id: COURSE_ID, title: "算法与数据结构" })),
    listActiveRetestWindows: vi.fn(async () => []),
    now: () => NOW,
    ...overrides,
  };
}

describe("teachback-service", () => {
  it("launches the teachback arena for an owned course without leaking rubric", async () => {
    const deps = makeDeps();
    const service = createTeachbackServiceFromDeps(deps);

    const launched = await service.launch(SCOPE, COURSE_ID, { requirementKey: "  interval-req  " });

    expect(deps.readOwnedCourse).toHaveBeenCalledWith(SCOPE, COURSE_ID);
    expect(deps.listActiveRetestWindows).toHaveBeenCalledWith(SCOPE, COURSE_ID);
    expect(launched.courseId).toBe(COURSE_ID);
    expect(launched.courseTitle).toBe("算法与数据结构");
    expect(launched.challenge.challengeId).toBe("closed-interval-binary-search-v1");
    expect(launched.challenge.steps.length).toBeGreaterThan(0);
    expect(launched.challenge.repairs.length).toBeGreaterThan(0);
    expect(launched.challenge.invariantRules.length).toBeGreaterThan(0);
    expect("rubric" in launched.challenge).toBe(false);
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
    ],
    [
      { stepIndex: 2, selectedRepairId: "exclude-mid", invariantRuleId: "shrinking-candidates" },
      "full_rebuttal_verified",
      "完整反驳已确认",
    ],
    [
      { stepId: "conclude", selectedRepairId: "exclude-mid", invariantRuleId: "shrinking-candidates" },
      "symptom_step_trapped",
      "停留在后续症状步骤",
    ],
    [
      { stepId: "advance", selectedRepairId: "limit", invariantRuleId: "shrinking-candidates" },
      "right_step_wrong_repair",
      "找对出错步，修复或理由不匹配",
    ],
    [
      { stepId: "bounds", selectedRepairId: "exclude-mid", invariantRuleId: "shrinking-candidates" },
      "missed_flaw",
      "尚未命中出错步骤",
    ],
  ] as const)(
    "evaluates diagnosis %o as %s with learner-facing Chinese coaching feedback",
    async (selection, expectedVerdict, expectedLabel) => {
      const service = createTeachbackServiceFromDeps(makeDeps());

      const response = await service.diagnose(SCOPE, COURSE_ID, {
        challengeId: "closed-interval-binary-search-v1",
        ...selection,
      });

      expect(response.result.verdict).toBe(expectedVerdict);
      expect(response.result.evaluatedAt).toBe(NOW.toISOString());
      expect(response.feedback.verdictLabel).toBe(expectedLabel);
      expect(response.feedback.summary.length).toBeGreaterThan(0);
      expect(response.feedback.nextHint.length).toBeGreaterThan(0);
    },
  );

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
    const service = createTeachbackServiceFromDeps(makeDeps({ listActiveRetestWindows }));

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
  });

  it("rejects mismatched challengeId with 400 VALIDATION when retest window is clear", async () => {
    const service = createTeachbackServiceFromDeps(makeDeps());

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

  it("keeps symptom_step_trapped learner copy free of internal jargon", async () => {
    const service = createTeachbackServiceFromDeps(makeDeps());
    const response = await service.diagnose(SCOPE, COURSE_ID, {
      challengeId: "closed-interval-binary-search-v1",
      stepId: "conclude",
      selectedRepairId: "exclude-mid",
      invariantRuleId: "shrinking-candidates",
    });

    expect(response.feedback.summary).not.toContain("暴露");
  });

  it("maps SQL rows from opening_retest_activities into TeachbackRetestWindow snapshots", async () => {
    const deadline = new Date("2026-11-28T13:00:00.000Z");
    const sqlMock = vi
      .fn()
      .mockResolvedValueOnce([{ id: COURSE_ID, title: "高等数学" }])
      .mockResolvedValueOnce([
        { course_id: COURSE_ID, requirement_key: "req-a", status: "accepted", deadline_at: deadline },
        { course_id: COURSE_ID, requirement_key: null, status: "in_progress", deadline_at: null },
      ]);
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
  });
});
