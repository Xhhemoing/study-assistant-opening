import { createHash, randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Sql } from "postgres";
import { assertOpeningTestDatabase } from "@aistudy/config";
import { agentRunSnapshotSchema } from "@aistudy/contracts";
import {
  applyMigrations,
  createOpeningAgentRunRepository,
  createOpeningJobRepository,
  createSqlClient,
  type OpeningScope,
} from "@aistudy/database";
import { createAuthRuntime, type AuthRuntime } from "../../../../features/auth/service";
import { setAuthRuntimeForTests } from "../../../../server/runtime";
import { POST as postTurn } from "../turns/route";
import { GET as listAgentRuns, POST as postAgentRun } from "./route";
import { GET as getAgentRun } from "./[id]/route";
import { POST as postSteerRun } from "./[id]/steer/route";
import { POST as postCancelRun } from "./[id]/cancel/route";

const pgEnabled =
  process.env.OPENING_TEST_DB === "1" &&
  Boolean(process.env.OPENING_TEST_DATABASE_URL?.trim());

describe.runIf(pgEnabled)("opening agent-runs & turns API routes (PostgreSQL 16)", () => {
  const cookieName = "aistudy_session";
  let sql: Sql;
  let runtime: AuthRuntime;
  let ownerA: { scope: OpeningScope; cookie: string };
  let ownerB: { scope: OpeningScope; cookie: string };

  async function provisionUser(label: string) {
    const created = await runtime.identity.createUserWithWorkspace({
      email: `${label}-${randomUUID()}@example.com`,
      displayName: label,
      passwordHash: "test-hash",
    });
    const issued = await runtime.sessions.issue({
      userId: created.user.id,
      workspaceId: created.workspace.id,
    });
    return {
      scope: {
        workspaceId: created.workspace.id,
        ownerUserId: created.user.id,
      },
      cookie: `${cookieName}=${issued.token}`,
    };
  }

  function authedJson(
    url: string,
    cookie: string,
    method: "GET" | "POST",
    body?: unknown,
  ): Request {
    const headers = new Headers({ cookie });
    if (body !== undefined) headers.set("content-type", "application/json");
    return new Request(`http://localhost${url}`, {
      method,
      headers,
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
  }

  beforeAll(async () => {
    const validated = assertOpeningTestDatabase(
      process.env.OPENING_TEST_DATABASE_URL!,
      process.env.OPENING_TEST_DB,
    );
    sql = createSqlClient(validated.toString());
    await applyMigrations(sql);
    runtime = createAuthRuntime({
      databaseUrl: validated.toString(),
      authSecret: "agent-runs-pg-handler-secret-at-least-32chars!",
      sessionCookieSecure: false,
      sessionTtlSeconds: 3600,
      authCookieName: cookieName,
    });
    setAuthRuntimeForTests(runtime);
    ownerA = await provisionUser("owner-a");
    ownerB = await provisionUser("owner-b");
  });

  beforeEach(async () => {
    vi.stubEnv("OPENING_MODEL_DEFAULT_ID", "pg-handler-model");
    vi.stubEnv("OPENING_MODEL_DAILY_CAP_CENTS", "100000");
    vi.stubEnv("OPENING_PG_HANDLER_MODEL_KEY", "fixture-not-a-real-key");
    vi.stubEnv(
      "OPENING_MODEL_CATALOG",
      JSON.stringify([
        {
          id: "pg-handler-model",
          label: "PG Handler Fixture",
          providerId: "fixture-provider",
          providerLabel: "Fixture",
          modelName: "fixture-model",
          apiKeyEnv: "OPENING_PG_HANDLER_MODEL_KEY",
          baseUrl: "https://fixture.invalid/v1",
          inputCentsPerMillion: 100,
          outputCentsPerMillion: 100,
        },
      ]),
    );

    const wsIds = [ownerA.scope.workspaceId, ownerB.scope.workspaceId];
    await sql`DELETE FROM agent_runs WHERE workspace_id = ANY(${wsIds}::uuid[])`;
    await sql`DELETE FROM opening_outbox WHERE workspace_id = ANY(${wsIds}::uuid[])`;
    await sql`DELETE FROM opening_jobs WHERE workspace_id = ANY(${wsIds}::uuid[])`;
    await sql`DELETE FROM opening_tutor_jobs WHERE workspace_id = ANY(${wsIds}::uuid[])`;
    await sql`DELETE FROM opening_turns WHERE workspace_id = ANY(${wsIds}::uuid[])`;
    await sql`DELETE FROM opening_conversations WHERE workspace_id = ANY(${wsIds}::uuid[])`;
    await sql`DELETE FROM opening_privacy_exclusions WHERE workspace_id = ANY(${wsIds}::uuid[])`;
    await sql`DELETE FROM opening_sources WHERE workspace_id = ANY(${wsIds}::uuid[])`;
    await sql`DELETE FROM courses WHERE workspace_id = ANY(${wsIds}::uuid[])`;
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  afterAll(async () => {
    setAuthRuntimeForTests(null);
    if (sql && ownerA && ownerB) {
      await sql`DELETE FROM users WHERE id = ANY(${[
        ownerA.scope.ownerUserId,
        ownerB.scope.ownerUserId,
      ]}::uuid[])`;
    }
    await runtime?.close();
    await sql?.end({ timeout: 5 });
  });

  it("1) preserves legacy POST /api/opening/turns 201 contract and triggers agentRun when superAgent: true", async () => {
    const convId = randomUUID();
    await sql`
      INSERT INTO opening_conversations (id, workspace_id, owner_user_id, title)
      VALUES (${convId}, ${ownerA.scope.workspaceId}, ${ownerA.scope.ownerUserId}, 'Turns Compat')
    `;

    const legacyKey = `legacy-${randomUUID()}`;
    const legacyRes = await postTurn(
      authedJson("/api/opening/turns", ownerA.cookie, "POST", {
        conversationId: convId,
        text: "请解释进程与线程的区别",
        sourceIds: [],
        mode: "explain",
        privacy: "saved",
        clientKey: legacyKey,
      }),
    );
    expect(legacyRes.status).toBe(201);
    const legacyJson = (await legacyRes.json()) as Record<string, unknown>;
    expect(legacyJson).toEqual({
      jobId: expect.any(String),
      turnId: expect.any(String),
      replayed: false,
    });
    expect("agentRun" in legacyJson).toBe(false);
    expect(
      await sql`SELECT id FROM agent_runs WHERE source_turn_id = ${String(legacyJson.turnId)}`,
    ).toHaveLength(0);

    const superKey = `super-${randomUUID()}`;
    const superBody = {
      conversationId: convId,
      text: "帮我制定冲刺计划并出盲测题",
      sourceIds: [],
      mode: "explain",
      privacy: "saved",
      clientKey: superKey,
      superAgent: true,
    };
    const superRes = await postTurn(
      authedJson("/api/opening/turns", ownerA.cookie, "POST", superBody),
    );
    expect(superRes.status).toBe(201);
    const superJson = (await superRes.json()) as {
      jobId: string;
      turnId: string;
      replayed: boolean;
      agentRun: unknown;
    };
    expect(superJson.replayed).toBe(false);
    const parsedRun = agentRunSnapshotSchema.parse(superJson.agentRun);
    expect(parsedRun.sourceTurnId).toBe(superJson.turnId);
    expect(parsedRun.steps.map((s) => s.stepKind).sort()).toEqual([
      "blind_quiz",
      "sprint_draft",
    ]);

    // Replay same superAgent turn returns replayed: true without duplicate jobs.
    const superReplayRes = await postTurn(
      authedJson("/api/opening/turns", ownerA.cookie, "POST", superBody),
    );
    expect(superReplayRes.status).toBe(201);
    const superReplayJson = (await superReplayRes.json()) as {
      replayed: boolean;
      agentRun: { id: string };
    };
    expect(superReplayJson.replayed).toBe(true);
    expect(superReplayJson.agentRun.id).toBe(parsedRun.id);
    expect(
      await sql`SELECT id FROM opening_jobs WHERE run_id = ${parsedRun.id}`,
    ).toHaveLength(2);
  });

  it("2) creates and replays direct Agent-First and turn-bound runs atomically", async () => {
    const clientKey = `direct-${randomUUID()}`;
    const first = await postAgentRun(
      authedJson("/api/opening/agent-runs", ownerA.cookie, "POST", {
        text: "帮我制定复习计划并生成记忆闪卡",
        clientKey,
      }),
    );
    expect(first.status).toBe(201);
    const firstBody = (await first.json()) as {
      run: ReturnType<typeof agentRunSnapshotSchema.parse>;
      replayed: boolean;
      turnId: string;
      jobId: string;
    };
    expect(firstBody.replayed).toBe(false);
    expect(firstBody.turnId).toBe(firstBody.run.sourceTurnId);
    expect(firstBody.jobId).toBe(firstBody.run.steps[0]?.jobId);
    expect(firstBody.run.parentInteractionId).toBe(
      `agent-run:${firstBody.turnId}`,
    );
    expect(firstBody.run.steps.map((s) => s.stepKind).sort()).toEqual([
      "candidate_cards",
      "sprint_draft",
    ]);

    const second = await postAgentRun(
      authedJson("/api/opening/agent-runs", ownerA.cookie, "POST", {
        text: "帮我制定复习计划并生成记忆闪卡",
        clientKey,
      }),
    );
    expect(second.status).toBe(201);
    const secondBody = (await second.json()) as typeof firstBody;
    expect(secondBody.replayed).toBe(true);
    expect(secondBody.run.id).toBe(firstBody.run.id);
    expect(secondBody.run.conversationId).toBe(firstBody.run.conversationId);

    // Turn-bound creation & replay on an existing owned user turn.
    const turnId = randomUUID();
    await sql`
      INSERT INTO opening_turns (id, workspace_id, conversation_id, role, text, mode, status)
      VALUES (${turnId}, ${ownerA.scope.workspaceId}, ${firstBody.run.conversationId}, 'user', '盲测练习', 'explain', 'complete')
    `;
    const turnBound1 = await postAgentRun(
      authedJson("/api/opening/agent-runs", ownerA.cookie, "POST", {
        conversationId: firstBody.run.conversationId,
        sourceTurnId: turnId,
        goalSummary: "盲测练习",
      }),
    );
    expect(turnBound1.status).toBe(201);
    const tbBody1 = (await turnBound1.json()) as typeof firstBody;
    expect(tbBody1.replayed).toBe(false);
    expect(tbBody1.run.steps.map((s) => s.stepKind)).toEqual(["blind_quiz"]);

    const turnBound2 = await postAgentRun(
      authedJson("/api/opening/agent-runs", ownerA.cookie, "POST", {
        conversationId: firstBody.run.conversationId,
        sourceTurnId: turnId,
        goalSummary: "盲测练习",
      }),
    );
    expect(turnBound2.status).toBe(201);
    await expect(turnBound2.json()).resolves.toMatchObject({
      replayed: true,
      run: { id: tbBody1.run.id },
    });
  });

  it("3) rejects cross-tenant GET, steer, cancel, and POST with 403 FORBIDDEN and zero data leakage", async () => {
    const secret = `TENANT_A_CONFIDENTIAL_${randomUUID()}`;
    const [courseA] = await sql<{ id: string }[]>`
      INSERT INTO courses (workspace_id, title, slug)
      VALUES (${ownerA.scope.workspaceId}, ${secret}, ${randomUUID()})
      RETURNING id
    `;
    const sourceA = randomUUID();
    await sql`
      INSERT INTO opening_sources (id, workspace_id, name, mime, bytes, sha256, version, upload_state, parse_state)
      VALUES (${sourceA}, ${ownerA.scope.workspaceId}, ${secret}, 'text/markdown', 128, ${createHash("sha256").update(secret).digest("hex")}, 1, 'uploaded', 'ready')
    `;

    const createdRes = await postAgentRun(
      authedJson("/api/opening/agent-runs", ownerA.cookie, "POST", {
        text: `冲刺计划 ${secret}`,
        courseId: courseA!.id,
        sourceIds: [sourceA],
      }),
    );
    expect(createdRes.status).toBe(201);
    const { run } = (await createdRes.json()) as {
      run: ReturnType<typeof agentRunSnapshotSchema.parse>;
    };

    const crossChecks: Promise<Response>[] = [
      getAgentRun(
        authedJson(`/api/opening/agent-runs/${run.id}`, ownerB.cookie, "GET"),
        { params: Promise.resolve({ id: run.id }) },
      ),
      listAgentRuns(
        authedJson(
          `/api/opening/agent-runs?conversationId=${run.conversationId}`,
          ownerB.cookie,
          "GET",
        ),
      ),
      postSteerRun(
        authedJson(
          `/api/opening/agent-runs/${run.id}/steer`,
          ownerB.cookie,
          "POST",
          { instruction: "Steer foreign", expectedRevision: 1 },
        ),
        { params: Promise.resolve({ id: run.id }) },
      ),
      postCancelRun(
        authedJson(
          `/api/opening/agent-runs/${run.id}/cancel`,
          ownerB.cookie,
          "POST",
        ),
        { params: Promise.resolve({ id: run.id }) },
      ),
      postAgentRun(
        authedJson("/api/opening/agent-runs", ownerB.cookie, "POST", {
          conversationId: run.conversationId,
          sourceTurnId: run.sourceTurnId,
          goalSummary: "Attach to foreign turn",
        }),
      ),
      postAgentRun(
        authedJson("/api/opening/agent-runs", ownerB.cookie, "POST", {
          text: "Use foreign source",
          sourceIds: [sourceA],
        }),
      ),
    ];

    for (const check of crossChecks) {
      const res = await check;
      expect(res.status).toBe(403);
      const text = await res.text();
      expect(text).not.toContain(secret);
      expect(text).not.toContain(ownerA.scope.workspaceId);
    }

    const nonexistentId = randomUUID();
    const missing = await getAgentRun(
      authedJson(
        `/api/opening/agent-runs/${nonexistentId}`,
        ownerB.cookie,
        "GET",
      ),
      { params: Promise.resolve({ id: nonexistentId }) },
    );
    expect(missing.status).toBe(404);
  });

  it("4 & 5) steers active runs (incrementing revision, cancelling prior jobs, queueing outbox, enforcing 409) and cancels idempotently", async () => {
    const jobsRepo = createOpeningJobRepository(sql);

    const createdRes = await postAgentRun(
      authedJson("/api/opening/agent-runs", ownerA.cookie, "POST", {
        text: "帮我制定冲刺计划并出盲测题",
      }),
    );
    expect(createdRes.status).toBe(201);
    const { run: r1 } = (await createdRes.json()) as {
      run: ReturnType<typeof agentRunSnapshotSchema.parse>;
    };
    expect(r1.revision).toBe(1);
    expect(r1.steps).toHaveLength(2);

    const claimedR1 = await jobsRepo.claim(r1.steps[0]!.jobId);
    expect(claimedR1?.state).toBe("running");

    const steerRes = await postSteerRun(
      authedJson(
        `/api/opening/agent-runs/${r1.id}/steer`,
        ownerA.cookie,
        "POST",
        {
          instruction: "不要盲测了，改成提炼复习闪卡",
          expectedRevision: 1,
        },
      ),
      { params: Promise.resolve({ id: r1.id }) },
    );
    expect(steerRes.status).toBe(200);
    const { run: r2 } = (await steerRes.json()) as {
      run: ReturnType<typeof agentRunSnapshotSchema.parse>;
    };
    expect(r2.revision).toBe(2);
    expect(r2.parentInteractionId).toBe(r1.parentInteractionId);
    expect(r2.steps.map((s) => s.stepKind)).toEqual(["candidate_cards"]);
    expect(r2.steps[0]?.revision).toBe(2);

    // Prior revision-1 jobs are cancelled and their claim_token cleared.
    for (const oldStep of r1.steps) {
      const oldJob = await jobsRepo.get(ownerA.scope, oldStep.jobId);
      expect(oldJob.state).toBe("cancelled");
      expect(oldJob.claimToken).toBeUndefined();
    }

    // Outbox has the newly enqueued revision-2 step.
    const outboxR2 = await sql`
      SELECT payload FROM opening_outbox WHERE job_id = ${r2.steps[0]!.jobId}
    `;
    expect(outboxR2).toMatchObject([{ payload: { runRevision: 2 } }]);

    // Stale expectedRevision returns 409 CONFLICT.
    const staleSteer = await postSteerRun(
      authedJson(
        `/api/opening/agent-runs/${r1.id}/steer`,
        ownerA.cookie,
        "POST",
        { instruction: "再次改向", expectedRevision: 1 },
      ),
      { params: Promise.resolve({ id: r1.id }) },
    );
    expect(staleSteer.status).toBe(409);

    // Cancel with empty body succeeds (revision -> 3), and repeating cancel is idempotent.
    const cancel1 = await postCancelRun(
      authedJson(
        `/api/opening/agent-runs/${r1.id}/cancel`,
        ownerA.cookie,
        "POST",
      ),
      { params: Promise.resolve({ id: r1.id }) },
    );
    expect(cancel1.status).toBe(200);
    await expect(cancel1.json()).resolves.toMatchObject({
      replayed: false,
      run: { id: r1.id, revision: 3, status: "cancelled", steps: [] },
    });
    expect(
      (await jobsRepo.get(ownerA.scope, r2.steps[0]!.jobId)).state,
    ).toBe("cancelled");

    const cancel2 = await postCancelRun(
      authedJson(
        `/api/opening/agent-runs/${r1.id}/cancel`,
        ownerA.cookie,
        "POST",
      ),
      { params: Promise.resolve({ id: r1.id }) },
    );
    expect(cancel2.status).toBe(200);
    await expect(cancel2.json()).resolves.toMatchObject({
      replayed: true,
      run: { id: r1.id, revision: 3, status: "cancelled" },
    });
  });

  it("6) reloads active/completed runs from DB and strips private blind-quiz answer keys", async () => {
    const jobsRepo = createOpeningJobRepository(sql);
    const runsRepo = createOpeningAgentRunRepository(sql);

    const createdRes = await postAgentRun(
      authedJson("/api/opening/agent-runs", ownerA.cookie, "POST", {
        text: "给我出一套盲测题",
      }),
    );
    expect(createdRes.status).toBe(201);
    const { run } = (await createdRes.json()) as {
      run: ReturnType<typeof agentRunSnapshotSchema.parse>;
    };
    const step = run.steps[0]!;
    const claimed = (await jobsRepo.claim(step.jobId))!;

    const privateAnswer = `PRIVATE_ANSWER_${randomUUID()}`;
    const committed = await runsRepo.commitStepResult({
      scope: ownerA.scope,
      runId: run.id,
      expectedRevision: 1,
      jobId: step.jobId,
      stepKey: step.stepKey,
      claimToken: claimed.claimToken!,
      state: "succeeded",
      result: {
        summaryText: "盲测题已就绪",
        citations: [],
        proposalIds: [],
        artifactRefs: [],
        blindQuizQuestions: [
          {
            questionId: "q-1",
            prompt: "死锁的四个必要条件包括什么？",
            choices: ["互斥", "抢占"],
            answerKey: privateAnswer,
            explanation: privateAnswer,
          },
        ],
        privateGradingRubric: privateAnswer,
      },
    });
    expect(committed).toEqual({ committed: true, runStatus: "completed" });

    const detailRes = await getAgentRun(
      authedJson(`/api/opening/agent-runs/${run.id}`, ownerA.cookie, "GET"),
      { params: Promise.resolve({ id: run.id }) },
    );
    expect(detailRes.status).toBe(200);
    const detailRaw = await detailRes.text();
    expect(detailRaw).not.toContain(privateAnswer);
    const detailJson = JSON.parse(detailRaw) as {
      run: unknown;
      proposals: unknown[];
    };
    const reloaded = agentRunSnapshotSchema.parse(detailJson.run);
    expect(reloaded.status).toBe("completed");
    expect(reloaded.steps[0]?.result?.blindQuizQuestions).toEqual([
      {
        questionId: "q-1",
        prompt: "死锁的四个必要条件包括什么？",
        choices: ["互斥", "抢占"],
      },
    ]);

    const listRes = await listAgentRuns(
      authedJson(
        `/api/opening/agent-runs?conversationId=${run.conversationId}`,
        ownerA.cookie,
        "GET",
      ),
    );
    expect(listRes.status).toBe(200);
    const listRaw = await listRes.text();
    expect(listRaw).not.toContain(privateAnswer);
    const listJson = JSON.parse(listRaw) as { runs: unknown[] };
    expect(listJson.runs).toHaveLength(1);
    expect(agentRunSnapshotSchema.parse(listJson.runs[0])).toEqual(reloaded);
  });

  it("7) enforces 0115 read_only processing_policy and privacy-excluded source rejection (409 SOURCE_EXCLUDED)", async () => {
    const readOnlySource = randomUUID();
    const excludedSource = randomUUID();
    await sql`
      INSERT INTO opening_sources (id, workspace_id, name, mime, bytes, sha256, version, upload_state, parse_state, processing_policy)
      VALUES
        (${readOnlySource}, ${ownerA.scope.workspaceId}, 'Read Only Notes', 'text/markdown', 64, ${"a".repeat(64)}, 1, 'uploaded', 'ready', 'read_only'),
        (${excludedSource}, ${ownerA.scope.workspaceId}, 'Excluded Notes', 'text/markdown', 64, ${"b".repeat(64)}, 1, 'uploaded', 'ready', 'regional_cloud')
    `;
    await sql`
      INSERT INTO opening_privacy_exclusions (id, workspace_id, source_id, deleted_at, source_policy_managed)
      VALUES (${randomUUID()}, ${ownerA.scope.workspaceId}, ${excludedSource}, now(), false)
    `;

    for (const blockedSource of [readOnlySource, excludedSource]) {
      const res = await postAgentRun(
        authedJson("/api/opening/agent-runs", ownerA.cookie, "POST", {
          text: "结合资料给我出盲测题",
          sourceIds: [blockedSource],
        }),
      );
      expect(res.status).toBe(409);
      await expect(res.json()).resolves.toMatchObject({
        error: { code: "SOURCE_EXCLUDED" },
      });
    }

    expect(
      await sql`SELECT id FROM agent_runs WHERE workspace_id = ${ownerA.scope.workspaceId}`,
    ).toHaveLength(0);
    expect(
      await sql`SELECT id FROM opening_jobs WHERE workspace_id = ${ownerA.scope.workspaceId}`,
    ).toHaveLength(0);
  });
});
