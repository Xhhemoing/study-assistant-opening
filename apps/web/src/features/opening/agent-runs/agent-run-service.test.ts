import { randomUUID } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import type { AgentRunSnapshot, AgentStepInput } from "@aistudy/contracts";
import {
  OpeningAgentRunError,
  type OpeningAgentRunCreateInput,
  type OpeningAgentRunRepository,
  type OpeningAgentRunSteerInput,
  type OpeningScope,
} from "@aistudy/database";
import {
  createAgentRunService,
  type AgentRunStorePort,
  type InspectedConversation,
  type InspectedCourse,
  type InspectedRunHeader,
  type InspectedSource,
  type InspectedTurn,
} from "./agent-run-service";

const NOW = "2026-11-30T12:00:00.000Z";

function createMemoryHarness() {
  const scopeA: OpeningScope = {
    workspaceId: "11111111-1111-4111-8111-111111111111",
    ownerUserId: "22222222-2222-4222-8222-222222222222",
  };
  const scopeB: OpeningScope = {
    workspaceId: "33333333-3333-4333-8333-333333333333",
    ownerUserId: "44444444-4444-4444-8444-444444444444",
  };

  const conversations = new Map<string, InspectedConversation>();
  const turns = new Map<string, InspectedTurn & { clientKey?: string | null }>();
  const courses = new Map<string, InspectedCourse>();
  const sources = new Map<string, InspectedSource>();
  const runs = new Map<
    string,
    { snapshot: AgentRunSnapshot; contextJson: Record<string, unknown> }
  >();
  const capturedCreates: OpeningAgentRunCreateInput[] = [];
  const capturedSteers: OpeningAgentRunSteerInput[] = [];

  const toSnapshotSteps = (
    runId: string,
    revision: number,
    steps: readonly AgentStepInput[],
  ): AgentRunSnapshot["steps"] =>
    steps.map((step) => ({
      jobId: randomUUID(),
      runId,
      revision,
      stepKey: step.stepKey,
      stepKind: step.stepKind,
      title: step.title,
      state: "queued",
      result: null,
      error: null,
      createdAt: NOW,
      updatedAt: NOW,
    }));

  const store: AgentRunStorePort = {
    inspectConversation: async (id) => conversations.get(id) ?? null,
    inspectTurn: async (id) => turns.get(id) ?? null,
    inspectCourse: async (id) => courses.get(id) ?? null,
    inspectSources: async (ids) =>
      ids
        .map((id) => sources.get(id))
        .filter((item): item is InspectedSource => Boolean(item)),
    inspectRunHeader: async (id): Promise<InspectedRunHeader | null> => {
      const entry = runs.get(id);
      if (!entry) return null;
      const r = entry.snapshot;
      return {
        id: r.id,
        workspaceId: r.workspaceId,
        userId: r.userId,
        conversationId: r.conversationId,
        sourceTurnId: r.sourceTurnId,
        courseId: r.courseId,
        revision: r.revision,
        status: r.status,
        goalSummary: r.goalSummary,
        parentInteractionId: r.parentInteractionId,
        contextJson: entry.contextJson,
      };
    },
    findDirectTurnByClientKey: async (workspaceId, clientKey) => {
      for (const t of turns.values()) {
        if (t.workspaceId === workspaceId && t.clientKey === clientKey) return t;
      }
      return null;
    },
    ensureDirectTurn: async (scope, input) => {
      if (input.clientKey) {
        const existing = await store.findDirectTurnByClientKey(
          scope.workspaceId,
          input.clientKey,
        );
        if (existing) {
          return {
            conversationId: existing.conversationId,
            turnId: existing.id,
            courseId: existing.courseId,
            replayed: true,
          };
        }
      }
      if (input.createConversationIfMissing) {
        conversations.set(input.conversationId, {
          id: input.conversationId,
          workspaceId: scope.workspaceId,
          ownerUserId: scope.ownerUserId,
          courseId: input.courseId,
        });
      }
      const existingConv = conversations.get(input.conversationId);
      const effectiveCourseId = input.courseId ?? existingConv?.courseId ?? null;
      turns.set(input.turnId, {
        id: input.turnId,
        workspaceId: scope.workspaceId,
        conversationId: input.conversationId,
        ownerUserId: scope.ownerUserId,
        courseId: effectiveCourseId,
        text: input.text,
        sourceIds: [...input.sourceIds],
        mode: input.mode,
        clientKey: input.clientKey,
      });
      return {
        conversationId: input.conversationId,
        turnId: input.turnId,
        courseId: effectiveCourseId,
        replayed: false,
      };
    },
  };

  const agentRuns: OpeningAgentRunRepository = {
    async createOrReplayRun(scope, input) {
      capturedCreates.push(input);
      for (const entry of runs.values()) {
        if (
          entry.snapshot.workspaceId === scope.workspaceId &&
          entry.snapshot.userId === scope.ownerUserId &&
          entry.snapshot.sourceTurnId === input.sourceTurnId
        ) {
          return { run: entry.snapshot, replayed: true };
        }
      }
      const runId = randomUUID();
      const snapshot: AgentRunSnapshot = {
        id: runId,
        workspaceId: scope.workspaceId,
        userId: scope.ownerUserId,
        conversationId: input.conversationId,
        sourceTurnId: input.sourceTurnId,
        courseId: input.courseId ?? null,
        revision: 1,
        status: "queued",
        goalSummary: input.goalSummary,
        steerInstruction: null,
        parentInteractionId: input.parentInteractionId ?? null,
        steps: toSnapshotSteps(runId, 1, input.steps ?? []),
        createdAt: NOW,
        updatedAt: NOW,
      };
      runs.set(runId, { snapshot, contextJson: input.context ?? {} });
      return { run: snapshot, replayed: false };
    },
    async enqueueStepsForRevision() {
      throw new Error("unused in unit harness");
    },
    async steerRun(scope, input) {
      capturedSteers.push(input);
      const entry = runs.get(input.runId);
      if (
        !entry ||
        entry.snapshot.workspaceId !== scope.workspaceId ||
        entry.snapshot.userId !== scope.ownerUserId
      ) {
        throw new OpeningAgentRunError("NOT_FOUND", "Run not found");
      }
      if (
        entry.snapshot.status === "cancelled" ||
        (input.expectedRevision !== undefined &&
          input.expectedRevision !== entry.snapshot.revision)
      ) {
        throw new OpeningAgentRunError("CONFLICT", "Run was cancelled or revised");
      }
      const nextRevision = entry.snapshot.revision + 1;
      const updated: AgentRunSnapshot = {
        ...entry.snapshot,
        revision: nextRevision,
        status: "queued",
        steerInstruction: input.instruction,
        steps: toSnapshotSteps(input.runId, nextRevision, input.steps ?? []),
      };
      runs.set(input.runId, { snapshot: updated, contextJson: input.context ?? entry.contextJson });
      return { run: updated };
    },
    async cancelRun(scope, input) {
      const entry = runs.get(input.runId);
      if (
        !entry ||
        entry.snapshot.workspaceId !== scope.workspaceId ||
        entry.snapshot.userId !== scope.ownerUserId
      ) {
        throw new OpeningAgentRunError("NOT_FOUND", "Run not found");
      }
      if (entry.snapshot.status === "cancelled") {
        return { run: entry.snapshot, replayed: true };
      }
      if (
        input.expectedRevision !== undefined &&
        input.expectedRevision !== entry.snapshot.revision
      ) {
        throw new OpeningAgentRunError("CONFLICT", "Run was cancelled or revised");
      }
      const cancelled: AgentRunSnapshot = {
        ...entry.snapshot,
        revision: entry.snapshot.revision + 1,
        status: "cancelled",
        steps: [],
      };
      runs.set(input.runId, {
        snapshot: cancelled,
        contextJson: entry.contextJson,
      });
      return { run: cancelled, replayed: false };
    },
    async commitStepResult() {
      throw new Error("unused in unit harness");
    },
    async getRunSnapshot(scope, runId) {
      const entry = runs.get(runId);
      if (
        !entry ||
        entry.snapshot.workspaceId !== scope.workspaceId ||
        entry.snapshot.userId !== scope.ownerUserId
      ) {
        throw new OpeningAgentRunError("NOT_FOUND", "Run not found");
      }
      return entry.snapshot;
    },
    async getRunBySourceTurn(scope, sourceTurnId) {
      for (const entry of runs.values()) {
        if (
          entry.snapshot.workspaceId === scope.workspaceId &&
          entry.snapshot.userId === scope.ownerUserId &&
          entry.snapshot.sourceTurnId === sourceTurnId
        ) {
          return entry.snapshot;
        }
      }
      return null;
    },
    async listRuns(scope, filter = {}) {
      return [...runs.values()]
        .map((e) => e.snapshot)
        .filter(
          (r) =>
            r.workspaceId === scope.workspaceId &&
            r.userId === scope.ownerUserId &&
            (!filter.conversationId ||
              r.conversationId === filter.conversationId) &&
            (!filter.courseId || r.courseId === filter.courseId),
        )
        .slice(0, filter.limit ?? 50);
    },
  };

  const modelReady = vi.fn(async () => true);
  const systemQueryEnabled = vi.fn(() => true);
  const hydrateForRun = vi.fn(async () => []);

  const service = createAgentRunService({
    agentRuns,
    store,
    hydrator: { hydrateForRun },
    modelReady,
    systemQueryEnabled,
  });

  return {
    scopeA,
    scopeB,
    store,
    conversations,
    turns,
    courses,
    sources,
    runs,
    capturedCreates,
    capturedSteers,
    modelReady,
    systemQueryEnabled,
    hydrateForRun,
    service,
  };
}

describe("agent-run-service", () => {
  it("supports direct Agent-First dispatch, plans steps, sets default parentInteractionId, and replays by clientKey", async () => {
    const h = createMemoryHarness();
    const created = await h.service.createRun(h.scopeA, {
      text: "帮我制定冲刺计划并出盲测题",
      clientKey: "client-key-direct-1",
    });
    expect(created.replayed).toBe(false);
    expect(created.turnId).toBe(created.run.sourceTurnId);
    expect(created.jobId).toBe(created.run.steps[0]?.jobId);
    expect(created.run.parentInteractionId).toBe(
      `agent-run:${created.run.sourceTurnId}`,
    );
    expect(created.run.steps.map((s) => s.stepKind)).toEqual([
      "sprint_draft",
      "blind_quiz",
    ]);

    // Replay succeeds even if model becomes unavailable later.
    h.modelReady.mockResolvedValueOnce(false);
    const replayed = await h.service.createRun(h.scopeA, {
      text: "帮我制定冲刺计划并出盲测题",
      clientKey: "client-key-direct-1",
    });
    expect(replayed.replayed).toBe(true);
    expect(replayed.run.id).toBe(created.run.id);

    // Reusing clientKey with different text rejects with 409 CONFLICT.
    await expect(
      h.service.createRun(h.scopeA, {
        text: "另一个不同目标",
        clientKey: "client-key-direct-1",
      }),
    ).rejects.toMatchObject({ code: "CONFLICT", status: 409 });
  });

  it("rejects cross-tenant access with 403 FORBIDDEN and zero data leakage across all operations", async () => {
    const h = createMemoryHarness();
    const secretTitle = "PRIVATE_TENANT_A_SECRET";
    const created = await h.service.createRun(h.scopeA, {
      text: `冲刺计划 ${secretTitle}`,
    });
    const runId = created.run.id;

    for (const op of [
      () => h.service.getRun(h.scopeB, runId),
      () =>
        h.service.steerRun(h.scopeB, runId, {
          instruction: "Steal run",
          expectedRevision: 1,
        }),
      () => h.service.cancelRun(h.scopeB, runId, {}),
      () =>
        h.service.listRuns(h.scopeB, {
          conversationId: created.run.conversationId,
        }),
      () =>
        h.service.createRun(h.scopeB, {
          conversationId: created.run.conversationId,
          sourceTurnId: created.run.sourceTurnId,
          goalSummary: "Cross-tenant turn-bound",
        }),
    ]) {
      await expect(op()).rejects.toSatisfy((err: unknown) => {
        const e = err as { code?: string; status?: number; message?: string };
        return (
          e.code === "FORBIDDEN" &&
          e.status === 403 &&
          !String(e.message).includes(secretTitle) &&
          !String(e.message).includes(h.scopeA.workspaceId)
        );
      });
    }

    // Nonexistent UUID returns 404 NOT_FOUND.
    await expect(h.service.getRun(h.scopeB, randomUUID())).rejects.toMatchObject({
      code: "NOT_FOUND",
      status: 404,
    });
  });

  it("enforces 0115 read_only and privacy-excluded source preflight with 409 SOURCE_EXCLUDED", async () => {
    const h = createMemoryHarness();
    const readOnlySourceId = randomUUID();
    const excludedSourceId = randomUUID();
    const foreignSourceId = randomUUID();

    h.sources.set(readOnlySourceId, {
      id: readOnlySourceId,
      workspaceId: h.scopeA.workspaceId,
      version: 1,
      uploadState: "uploaded",
      parseState: "ready",
      processingPolicy: "read_only",
      privacyExcluded: false,
    });
    h.sources.set(excludedSourceId, {
      id: excludedSourceId,
      workspaceId: h.scopeA.workspaceId,
      version: 1,
      uploadState: "uploaded",
      parseState: "ready",
      processingPolicy: "regional_cloud",
      privacyExcluded: true,
    });
    h.sources.set(foreignSourceId, {
      id: foreignSourceId,
      workspaceId: h.scopeB.workspaceId,
      version: 1,
      uploadState: "uploaded",
      parseState: "ready",
      processingPolicy: "regional_cloud",
      privacyExcluded: false,
    });

    await expect(
      h.service.createRun(h.scopeA, {
        text: "帮我出盲测题",
        sourceIds: [readOnlySourceId],
      }),
    ).rejects.toMatchObject({ code: "SOURCE_EXCLUDED", status: 409 });

    await expect(
      h.service.createRun(h.scopeA, {
        text: "查看今天学习进度",
        sourceIds: [excludedSourceId],
      }),
    ).rejects.toMatchObject({ code: "SOURCE_EXCLUDED", status: 409 });

    await expect(
      h.service.createRun(h.scopeA, {
        text: "帮我出盲测题",
        sourceIds: [foreignSourceId],
      }),
    ).rejects.toMatchObject({ code: "FORBIDDEN", status: 403 });

    expect(h.runs.size).toBe(0);
  });

  it("prevents stepInput forgery of parentInteractionId/conversationId and validates nested contextAnchor sourceId/courseId", async () => {
    const h = createMemoryHarness();
    const otherConvId = randomUUID();
    const ownedCourseA = randomUUID();
    const ownedCourseA2 = randomUUID();
    const crossTenantCourseB = randomUUID();
    const excludedSourceA = randomUUID();
    const crossTenantSourceB = randomUUID();

    h.courses.set(ownedCourseA, {
      id: ownedCourseA,
      workspaceId: h.scopeA.workspaceId,
    });
    h.courses.set(ownedCourseA2, {
      id: ownedCourseA2,
      workspaceId: h.scopeA.workspaceId,
    });
    h.courses.set(crossTenantCourseB, {
      id: crossTenantCourseB,
      workspaceId: h.scopeB.workspaceId,
    });
    h.sources.set(excludedSourceA, {
      id: excludedSourceA,
      workspaceId: h.scopeA.workspaceId,
      version: 1,
      uploadState: "uploaded",
      parseState: "ready",
      processingPolicy: "read_only",
      privacyExcluded: false,
    });
    h.sources.set(crossTenantSourceB, {
      id: crossTenantSourceB,
      workspaceId: h.scopeB.workspaceId,
      version: 1,
      uploadState: "uploaded",
      parseState: "ready",
      processingPolicy: "regional_cloud",
      privacyExcluded: false,
    });

    // Cross-tenant source inside steps[].stepInput.contextAnchor -> 403 FORBIDDEN
    await expect(
      h.service.createRun(h.scopeA, {
        text: "Read material",
        steps: [
          {
            stepKey: "s1",
            stepKind: "cited_answer",
            title: "Read",
            stepInput: {
              parentInteractionId: "forged",
              conversationId: otherConvId,
              contextAnchor: {
                sourceId: crossTenantSourceB,
                courseId: ownedCourseA,
              },
            },
          },
        ],
      }),
    ).rejects.toMatchObject({ code: "FORBIDDEN", status: 403 });

    // Cross-tenant course inside steps[].stepInput.contextAnchor -> 403 FORBIDDEN
    await expect(
      h.service.createRun(h.scopeA, {
        text: "Read material",
        steps: [
          {
            stepKey: "s1",
            stepKind: "cited_answer",
            title: "Read",
            stepInput: {
              parentInteractionId: "forged",
              conversationId: otherConvId,
              contextAnchor: {
                courseId: crossTenantCourseB,
              },
            },
          },
        ],
      }),
    ).rejects.toMatchObject({ code: "FORBIDDEN", status: 403 });

    // Excluded/read_only source inside steps[].stepInput.contextAnchor -> 409 SOURCE_EXCLUDED
    await expect(
      h.service.createRun(h.scopeA, {
        text: "Read material",
        steps: [
          {
            stepKey: "s1",
            stepKind: "cited_answer",
            title: "Read",
            stepInput: {
              parentInteractionId: "forged",
              conversationId: otherConvId,
              contextAnchor: {
                sourceId: excludedSourceA,
              },
            },
          },
        ],
      }),
    ).rejects.toMatchObject({ code: "SOURCE_EXCLUDED", status: 409 });

    // Mismatched top-level courseId vs nested contextAnchor.courseId -> 409 CONFLICT
    await expect(
      h.service.createRun(h.scopeA, {
        text: "Read material",
        courseId: ownedCourseA,
        steps: [
          {
            stepKey: "s1",
            stepKind: "cited_answer",
            title: "Read",
            stepInput: {
              contextAnchor: { courseId: ownedCourseA2 },
            },
          },
        ],
      }),
    ).rejects.toMatchObject({ code: "CONFLICT", status: 409 });

    // Cross-workspace 403 FORBIDDEN MUST take precedence over any 409 course/conversation/revision conflict!
    const convWithCourseA = randomUUID();
    h.conversations.set(convWithCourseA, {
      id: convWithCourseA,
      workspaceId: h.scopeA.workspaceId,
      ownerUserId: h.scopeA.ownerUserId,
      courseId: ownedCourseA,
    });
    await expect(
      h.service.createRun(h.scopeA, {
        text: "Course conflict + foreign nested course",
        conversationId: convWithCourseA,
        courseId: ownedCourseA2,
        steps: [
          {
            stepKey: "s1",
            stepKind: "cited_answer",
            title: "Read",
            stepInput: {
              contextAnchor: { courseId: crossTenantCourseB },
            },
          },
        ],
      }),
    ).rejects.toMatchObject({ code: "FORBIDDEN", status: 403 });

    await expect(
      h.service.createRun(h.scopeA, {
        text: "Course conflict + foreign source",
        courseId: ownedCourseA,
        sourceIds: [crossTenantSourceB],
        steps: [
          {
            stepKey: "s1",
            stepKind: "cited_answer",
            title: "Read",
            stepInput: {
              contextAnchor: { courseId: ownedCourseA2 },
            },
          },
        ],
      }),
    ).rejects.toMatchObject({ code: "FORBIDDEN", status: 403 });

    // Malformed UUID in nested stepInput.contextAnchor.sourceId -> 400 VALIDATION
    await expect(
      h.service.createRun(h.scopeA, {
        text: "Read material",
        steps: [
          {
            stepKey: "s1",
            stepKind: "cited_answer",
            title: "Read",
            stepInput: {
              contextAnchor: { sourceId: "not-a-uuid" },
            },
          },
        ],
      }),
    ).rejects.toMatchObject({ code: "VALIDATION", status: 400 });

    // Benign options survive while forged parentInteractionId/conversationId are overwritten
    const ok = await h.service.createRun(h.scopeA, {
      text: "Read material",
      courseId: ownedCourseA,
      steps: [
        {
          stepKey: "s1",
          stepKind: "cited_answer",
          title: "Read",
          stepInput: {
            parentInteractionId: "forged",
            conversationId: otherConvId,
            workspaceId: h.scopeB.workspaceId,
            questionCount: 3,
          },
        },
      ],
    });
    const savedStepInput = h.capturedCreates.at(-1)?.steps?.[0]?.stepInput;
    expect(savedStepInput).toMatchObject({
      parentInteractionId: `agent-run:${ok.run.sourceTurnId}`,
      conversationId: ok.run.conversationId,
      courseId: ownedCourseA,
      questionCount: 3,
    });
    expect(savedStepInput?.workspaceId).toBeUndefined();
  });

  it("preflights superAgent turns before submitTurn so whitespace text or readiness errors never commit partial turns", async () => {
    const h = createMemoryHarness();
    const convId = randomUUID();
    h.conversations.set(convId, {
      id: convId,
      workspaceId: h.scopeA.workspaceId,
      ownerUserId: h.scopeA.ownerUserId,
      courseId: null,
    });

    // Whitespace-only text rejected before submitTurn
    await expect(
      h.service.preflightSuperAgentTurn(h.scopeA, {
        conversationId: convId,
        text: "   ",
        sourceIds: [],
        privacy: "saved",
        clientKey: "whitespace-key-123",
      }),
    ).rejects.toMatchObject({ code: "VALIDATION", status: 400 });

    // System query disabled: pure status query rejects in preflight, while purpose: "teach" + "今天任务" succeeds
    h.systemQueryEnabled.mockReturnValue(false);
    await expect(
      h.service.preflightSuperAgentTurn(h.scopeA, {
        conversationId: convId,
        text: "查看我今天的学习进度",
        sourceIds: [],
        privacy: "saved",
        clientKey: "sysquery-blocked-key",
      }),
    ).rejects.toMatchObject({ code: "VALIDATION", status: 409 });

    await expect(
      h.service.preflightSuperAgentTurn(h.scopeA, {
        conversationId: convId,
        text: "今天任务带我开始学习操作系统",
        purpose: "teach",
        sourceIds: [],
        privacy: "saved",
        clientKey: "teach-allowed-key",
      }),
    ).resolves.toBeUndefined();

    // >2,100-char prompt with record-query keyword after char 2,000 plans identically
    // in preflightSuperAgentTurn and createOrReplayForSubmittedTurn even when modelReady=false.
    h.systemQueryEnabled.mockReturnValue(true);
    h.modelReady.mockResolvedValue(false);
    const longPrompt = `${"背景材料铺垫".repeat(350)}，查看我今天的待复习内容`;
    expect(longPrompt.length).toBeGreaterThan(2100);
    expect(longPrompt.indexOf("待复习")).toBeGreaterThan(2000);

    await expect(
      h.service.preflightSuperAgentTurn(h.scopeA, {
        conversationId: convId,
        text: longPrompt,
        sourceIds: [],
        privacy: "saved",
        clientKey: "long-prompt-key-123",
      }),
    ).resolves.toBeUndefined();

    const submittedTurnId = randomUUID();
    h.turns.set(submittedTurnId, {
      id: submittedTurnId,
      workspaceId: h.scopeA.workspaceId,
      conversationId: convId,
      ownerUserId: h.scopeA.ownerUserId,
      courseId: null,
      text: longPrompt,
      sourceIds: [],
      mode: "explain",
    });

    const handoff = await h.service.createOrReplayForSubmittedTurn(h.scopeA, {
      turnId: submittedTurnId,
      conversationId: convId,
      text: longPrompt,
      sourceIds: [],
      mode: "explain",
    });
    expect(handoff.run.goalSummary).toHaveLength(2000);
    expect(handoff.run.steps.map((s) => s.stepKind)).toEqual(["system_query"]);
    expect(h.capturedCreates.at(-1)?.steps?.[0]?.stepInput?.goalText).toBe(
      longPrompt,
    );
  });

  it("steers and cancels runs atomically while enforcing expectedRevision conflicts", async () => {
    const h = createMemoryHarness();
    const sourceId = randomUUID();
    h.sources.set(sourceId, {
      id: sourceId,
      workspaceId: h.scopeA.workspaceId,
      version: 2,
      uploadState: "uploaded",
      parseState: "ready",
      processingPolicy: "regional_cloud",
      privacyExcluded: false,
    });

    const created = await h.service.createRun(h.scopeA, {
      text: "制定冲刺计划",
      sourceIds: [sourceId],
    });
    const runId = created.run.id;

    const steered = await h.service.steerRun(h.scopeA, runId, {
      instruction: "改成制作复习闪卡",
      expectedRevision: 1,
    });
    expect(steered.run.revision).toBe(2);
    expect(steered.run.steerInstruction).toBe("改成制作复习闪卡");
    expect(steered.run.steps.map((s) => s.stepKind)).toEqual(["candidate_cards"]);

    // Stale expectedRevision rejects with 409 CONFLICT.
    await expect(
      h.service.steerRun(h.scopeA, runId, {
        instruction: "过期改向",
        expectedRevision: 1,
      }),
    ).rejects.toMatchObject({ code: "CONFLICT", status: 409 });

    const cancelled = await h.service.cancelRun(h.scopeA, runId, {
      expectedRevision: 2,
    });
    expect(cancelled).toMatchObject({
      replayed: false,
      run: { revision: 3, status: "cancelled", steps: [] },
    });

    const replayedCancel = await h.service.cancelRun(h.scopeA, runId, {});
    expect(replayedCancel).toMatchObject({
      replayed: true,
      run: { revision: 3, status: "cancelled" },
    });
  });

  it("checks AI_MODEL_UNAVAILABLE for model steps while allowing system_query when model is unconfigured", async () => {
    const h = createMemoryHarness();
    h.modelReady.mockResolvedValue(false);

    await expect(
      h.service.createRun(h.scopeA, { text: "帮我出3道盲测题" }),
    ).rejects.toMatchObject({ code: "AI_MODEL_UNAVAILABLE", status: 409 });

    const sysRun = await h.service.createRun(h.scopeA, {
      text: "查看我今天的学习进度",
    });
    expect(sysRun.run.steps.map((s) => s.stepKind)).toEqual(["system_query"]);
  });

  it("uses persisted turn.text authoritatively in createTurnBoundRun, createOrReplayForSubmittedTurn, and steerRun fallback", async () => {
    const h = createMemoryHarness();
    const convId = randomUUID();
    h.conversations.set(convId, {
      id: convId,
      workspaceId: h.scopeA.workspaceId,
      ownerUserId: h.scopeA.ownerUserId,
      courseId: null,
    });

    // (a) createTurnBoundRun ignores caller context.goalText and plans from persisted turn.text.
    const turnIdA = randomUUID();
    const persistedGoalA = "帮我制定冲刺计划并出盲测题";
    h.turns.set(turnIdA, {
      id: turnIdA,
      workspaceId: h.scopeA.workspaceId,
      conversationId: convId,
      ownerUserId: h.scopeA.ownerUserId,
      courseId: null,
      text: persistedGoalA,
      sourceIds: [],
      mode: "explain",
    });

    const turnBound = await h.service.createRun(h.scopeA, {
      conversationId: convId,
      sourceTurnId: turnIdA,
      goalSummary: "简短摘要",
      context: {
        goalText: "制作复习闪卡",
        customTag: "keep-me",
      },
    });
    expect(turnBound.run.steps.map((s) => s.stepKind)).toEqual([
      "sprint_draft",
      "blind_quiz",
    ]);
    const savedCreate = h.capturedCreates.at(-1);
    expect(savedCreate?.context).toMatchObject({
      goalText: persistedGoalA,
      customTag: "keep-me",
    });
    expect(savedCreate?.steps?.[0]?.stepInput?.goalText).toBe(persistedGoalA);

    // Handoff (createOrReplayForSubmittedTurn) also prefers persisted turn.text over caller input.text.
    const turnIdB = randomUUID();
    h.turns.set(turnIdB, {
      id: turnIdB,
      workspaceId: h.scopeA.workspaceId,
      conversationId: convId,
      ownerUserId: h.scopeA.ownerUserId,
      courseId: null,
      text: "帮我出盲测题",
      sourceIds: [],
      mode: "explain",
    });
    const handoff = await h.service.createOrReplayForSubmittedTurn(h.scopeA, {
      turnId: turnIdB,
      conversationId: convId,
      text: "制作复习闪卡",
      sourceIds: [],
      mode: "explain",
    });
    expect(handoff.run.goalSummary).toBe("帮我出盲测题");
    expect(handoff.run.steps.map((s) => s.stepKind)).toEqual(["blind_quiz"]);
    expect(h.capturedCreates.at(-1)?.context?.goalText).toBe("帮我出盲测题");

    // (b) steerRun recovers full turn.text via inspectTurn when context.goalText is absent.
    const longTurnText = `${"背景材料铺垫".repeat(350)}，帮我制定冲刺计划并出盲测题`;
    expect(longTurnText.length).toBeGreaterThan(2100);
    expect(longTurnText.indexOf("冲刺计划")).toBeGreaterThan(2000);

    const legacyDirect = await h.service.createRun(h.scopeA, {
      text: longTurnText,
      conversationId: convId,
    });
    const legacyEntry = h.runs.get(legacyDirect.run.id)!;
    expect(legacyEntry.snapshot.goalSummary).toHaveLength(2000);
    expect(legacyEntry.snapshot.goalSummary).not.toContain("冲刺计划");

    // Simulate an older agent_runs row whose context_json lacks goalText.
    h.runs.set(legacyDirect.run.id, {
      snapshot: legacyEntry.snapshot,
      contextJson: { mode: "explain" },
    });

    const inspectTurnSpy = vi.spyOn(h.store, "inspectTurn");
    const steered = await h.service.steerRun(h.scopeA, legacyDirect.run.id, {
      instruction: "再加一组复习闪卡",
      expectedRevision: 1,
    });
    expect(inspectTurnSpy).toHaveBeenCalledWith(legacyDirect.run.sourceTurnId);
    expect(steered.run.steps.map((s) => s.stepKind)).toEqual([
      "sprint_draft",
      "blind_quiz",
      "candidate_cards",
    ]);
    expect(h.capturedSteers.at(-1)?.steps?.[0]?.stepInput?.goalText).toBe(
      longTurnText,
    );
  });

  it("reuses preflight-validated steps in createOrReplayForSubmittedTurn without calling non-deterministic LLM planner a second time", async () => {
    const h = createMemoryHarness();
    const convId = randomUUID();
    const readOnlySourceId = randomUUID();
    h.conversations.set(convId, {
      id: convId,
      workspaceId: h.scopeA.workspaceId,
      ownerUserId: h.scopeA.ownerUserId,
      courseId: null,
    });
    h.sources.set(readOnlySourceId, {
      id: readOnlySourceId,
      workspaceId: h.scopeA.workspaceId,
      version: 1,
      uploadState: "uploaded",
      parseState: "ready",
      processingPolicy: "read_only",
      privacyExcluded: false,
    });

    const planStepKinds = vi
      .fn<
        NonNullable<
          Parameters<typeof createAgentRunService>[0]["planStepKinds"]
        >
      >()
      .mockResolvedValueOnce(["system_query"])
      .mockResolvedValueOnce(["cited_answer"]);

    const customService = createAgentRunService({
      agentRuns: {
        createOrReplayRun: (s, i) =>
          h.service
            ? (async () => {
                h.capturedCreates.push(i);
                const runId = randomUUID();
                const snapshot: AgentRunSnapshot = {
                  id: runId,
                  workspaceId: s.workspaceId,
                  userId: s.ownerUserId,
                  conversationId: i.conversationId,
                  sourceTurnId: i.sourceTurnId,
                  courseId: i.courseId ?? null,
                  revision: 1,
                  status: "queued",
                  goalSummary: i.goalSummary,
                  steerInstruction: null,
                  parentInteractionId: i.parentInteractionId ?? null,
                  steps: (i.steps ?? []).map((step) => ({
                    jobId: randomUUID(),
                    runId,
                    revision: 1,
                    stepKey: step.stepKey,
                    stepKind: step.stepKind,
                    title: step.title,
                    state: "queued",
                    result: null,
                    error: null,
                    createdAt: NOW,
                    updatedAt: NOW,
                  })),
                  createdAt: NOW,
                  updatedAt: NOW,
                };
                h.runs.set(runId, { snapshot, contextJson: i.context ?? {} });
                return { run: snapshot, replayed: false };
              })()
            : Promise.reject(new Error("unreachable")),
        enqueueStepsForRevision: async () => {
          throw new Error("unused");
        },
        steerRun: async () => {
          throw new Error("unused");
        },
        cancelRun: async () => {
          throw new Error("unused");
        },
        commitStepResult: async () => {
          throw new Error("unused");
        },
        getRunSnapshot: async () => {
          throw new Error("unused");
        },
        getRunBySourceTurn: async () => null,
        listRuns: async () => [],
      },
      store: h.store,
      hydrator: { hydrateForRun: h.hydrateForRun },
      modelReady: h.modelReady,
      systemQueryEnabled: h.systemQueryEnabled,
      planStepKinds,
    });

    const turnBody = {
      conversationId: convId,
      text: "查看我今天的学习进度",
      sourceIds: [readOnlySourceId],
      mode: "explain" as const,
      clientKey: "ck-preflight-once",
      privacy: "saved" as const,
    };

    const preflightOut: { steps?: import("@aistudy/contracts").AgentStepInput[] } = {};
    await expect(
      customService.preflightSuperAgentTurn(h.scopeA, turnBody, preflightOut),
    ).resolves.toBeUndefined();
    expect(planStepKinds).toHaveBeenCalledTimes(1);
    expect(preflightOut.steps?.map((s) => s.stepKind)).toEqual(["system_query"]);

    const submittedTurnId = randomUUID();
    h.turns.set(submittedTurnId, {
      id: submittedTurnId,
      workspaceId: h.scopeA.workspaceId,
      conversationId: convId,
      ownerUserId: h.scopeA.ownerUserId,
      courseId: null,
      text: turnBody.text,
      sourceIds: [readOnlySourceId],
      mode: "explain",
      clientKey: turnBody.clientKey,
    });

    const created = await customService.createOrReplayForSubmittedTurn(
      h.scopeA,
      {
        turnId: submittedTurnId,
        conversationId: convId,
        text: turnBody.text,
        sourceIds: [readOnlySourceId],
        mode: "explain",
        steps: preflightOut.steps,
      },
    );

    // Planner was NOT called a second time (which would have returned cited_answer and failed 409 on read_only source).
    expect(planStepKinds).toHaveBeenCalledTimes(1);
    expect(created.run.steps.map((s) => s.stepKind)).toEqual(["system_query"]);
    expect(h.capturedCreates.at(-1)?.steps?.[0]?.stepInput?.sourceTurnId).toBe(
      submittedTurnId,
    );
  });

  it("defers unparsed sources across create and steer while rejecting failed/unsupported with 422 SOURCE_UNAVAILABLE", async () => {
    const h = createMemoryHarness();
    const mkSource = (parseState: string) => {
      const id = randomUUID();
      h.sources.set(id, { id, workspaceId: h.scopeA.workspaceId, version: 1, uploadState: "uploaded", parseState, processingPolicy: "regional_cloud", privacyExcluded: false });
      return id;
    };
    const queuedId = mkSource("queued"), failedId = mkSource("failed"), unsupportedId = mkSource("unsupported");
    await expect(h.service.createRun(h.scopeA, { text: "分析这份讲义", sourceIds: [failedId] })).rejects.toMatchObject({ code: "SOURCE_UNAVAILABLE", status: 422 });
    await expect(h.service.createRun(h.scopeA, { text: "分析这份讲义", sourceIds: [unsupportedId] })).rejects.toMatchObject({ code: "SOURCE_UNAVAILABLE", status: 422 });

    const deferred = await h.service.createRun(h.scopeA, { text: "请结合上传的题目或材料进行解析与讲解", sourceIds: [queuedId] });
    expect(deferred.run.status).toBe("queued");
    expect(deferred.run.steps).toEqual([]);
    expect(h.capturedCreates.at(-1)?.context).toMatchObject({ deferredKinds: ["blind_quiz", "candidate_cards", "cited_answer"], deferredRevision: 1 });

    const steered = await h.service.steerRun(h.scopeA, deferred.run.id, { instruction: "也查看我的学习进度并分析这份讲义", expectedRevision: 1 });
    expect(steered.run.steps.map((s) => s.stepKind)).toEqual(["system_query"]);
    expect(h.capturedSteers.at(-1)?.steps?.[0]?.stepInput?.deferredKinds).toEqual(["blind_quiz", "candidate_cards", "cited_answer"]);
    expect(h.capturedSteers.at(-1)?.context).toMatchObject({ deferredKinds: ["blind_quiz", "candidate_cards", "cited_answer"], deferredRevision: 2 });

    await h.service.steerRun(h.scopeA, deferred.run.id, { instruction: "继续补充讲解" });
    expect(h.capturedSteers.at(-1)?.expectedRevision).toBe(2);

    const convId = randomUUID(), turnId = randomUUID();
    h.conversations.set(convId, { id: convId, workspaceId: h.scopeA.workspaceId, ownerUserId: h.scopeA.ownerUserId, courseId: null });
    h.turns.set(turnId, { id: turnId, workspaceId: h.scopeA.workspaceId, conversationId: convId, ownerUserId: h.scopeA.ownerUserId, courseId: null, text: "一键深度分析", sourceIds: [queuedId], mode: "explain" });
    const turnDeferred = await h.service.createRun(h.scopeA, { conversationId: convId, sourceTurnId: turnId, goalSummary: "分析" });
    expect(turnDeferred.run.steps).toEqual([]);
    expect(h.capturedCreates.at(-1)?.context).toMatchObject({ deferredKinds: ["blind_quiz", "candidate_cards", "cited_answer"], deferredRevision: 1 });
  });
});
