import { describe, expect, it, vi } from "vitest";
import { createOpeningAttemptService } from "./attempt-service";
vi.mock("./auto-grade-policy", () => ({ resolveAutoGradePolicy: async () => ({ enabled: true, modelAvailable: true, dailyCap: 50 }) }));

const NODE = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1";
const COURSE = "00000000-0000-4000-8000-0000000000c1";
const SESSION = "00000000-0000-4000-8000-0000000000s1";
const ATTEMPT = "00000000-0000-4000-8000-0000000000a1";
const RETEST = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1";
const SOURCE = "00000000-0000-4000-8000-0000000000f1";
let reservedReplay = false;

vi.mock("@aistudy/database", () => ({
  createOpeningLearningAttemptRepository: () => ({
    create: vi.fn(),
    get: vi.fn(),
    assertAccess: vi.fn(async () => ({
      id: ATTEMPT,
      sessionId: SESSION,
      courseId: COURSE,
      skillLabel: "chain rule",
      sourceIds: [SOURCE],
      problemId: null,
      ...(reservedReplay ? { reservedRetestQualification: {}, submittedAt: "2026-09-02T00:00:00.000Z" } : {}),
    })),
  }),
  createOpeningLearningRepository: () => ({
    listDeliveredExposures: vi.fn(async () => reservedReplay ? ["hinted"] : []),
    insertObservation: insertObservationMock,
  }),
  createOpeningKnowledgeRepository: () => ({
    get: vi.fn(async () => ({
      snapshot: { nodes: [{ id: NODE, label: "chain rule" }], edges: [], courseId: COURSE, version: 1 },
    })),
  }),
}));

const insertObservationMock = vi.fn(async (_scope: unknown, input: unknown) => input);

vi.mock("@aistudy/domain", async () => {
  const actual = await vi.importActual<typeof import("@aistudy/domain")>("@aistudy/domain");
  return {
    ...actual,
    resolveAssistance: actual.resolveAssistance,
  };
});

/** Tagged-template sql mock returning past earliest floors so submit proceeds. */
function sqlPastRetest() {
  const fn = async () => [
    {
      not_before_at: "2026-09-01T00:00:00.000Z",
      recommended_at: "2026-09-01T00:00:00.000Z",
      scheduled_start_at: null,
    },
  ];
  return fn as never;
}

describe("attempt submit retest SkillEvidence enrichment", () => {
  it("adds nodeId+dimension transfer on independent retest submit", async () => {
    insertObservationMock.mockClear();
    const service = createOpeningAttemptService(sqlPastRetest());
    const scope = {
      workspaceId: "00000000-0000-4000-8000-0000000000w1",
      ownerUserId: "00000000-0000-4000-8000-0000000000u1",
    };
    await service.submit(scope, ATTEMPT, {
      clientKey: "retest-close-key-1",
      answer: "42",
      outcome: "correct",
      assistance: "independent",
      retestId: RETEST,
    });
    expect(insertObservationMock).toHaveBeenCalledWith(
      scope,
      expect.objectContaining({
        retestId: RETEST,
        nodeId: NODE,
        dimension: "transfer",
        assistance: "independent",
        skillLabel: "chain rule",
      }),
      { autoGrade: { enabled: true, modelAvailable: true, dailyCap: 50 }, workSource: undefined },
    );
  });
  it("passes the original declaration and live assistance separately on reserved retest replay", async () => {
    reservedReplay = true;
    try {
      const service = createOpeningAttemptService(sqlPastRetest());
      const scope = { workspaceId: "workspace", ownerUserId: "owner" };
      await service.submit(scope, ATTEMPT, { clientKey: "reserved-replay-key", answer: "42", outcome: "correct",
        assistance: "independent", retestId: RETEST });
      expect(insertObservationMock).toHaveBeenLastCalledWith(scope,
        expect.objectContaining({ assistance: "hinted", retestId: RETEST }),
        expect.objectContaining({ submittedAssistance: "independent" }));
      expect(insertObservationMock.mock.lastCall?.[1]).not.toHaveProperty("nodeId");
    } finally {
      reservedReplay = false;
    }
  });

  it.each([true, false])("rejects a changed replay retestId before validation (missing: %s)", async retestMissing => {
    insertObservationMock.mockClear();
    const changedRetestId = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb2";
    const clientKey = "reserved-replay-key";
    const scope = { workspaceId: "workspace", ownerUserId: "owner" };
    const sql = vi.fn(async (_query: TemplateStringsArray, ..._args: unknown[]) => [{
      retest_missing: retestMissing,
      retest_conflict: true,
      not_before_at: "2999-01-01T00:00:00.000Z",
      recommended_at: null,
      scheduled_start_at: null,
    }]);
    const service = createOpeningAttemptService(sql as never);

    await expect(service.submit(scope, ATTEMPT, { clientKey, answer: "42", outcome: "correct",
      assistance: "independent", retestId: changedRetestId })).rejects.toMatchObject({ code: "CONFLICT" });
    expect(sql).toHaveBeenCalledWith(expect.any(Array), scope.workspaceId, scope.ownerUserId, clientKey,
      scope.workspaceId, scope.ownerUserId, changedRetestId, changedRetestId, changedRetestId);
    expect(insertObservationMock).not.toHaveBeenCalled();
  });
});
