import { createHash, randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { agentRunSnapshotSchema } from "@aistudy/contracts";
import {
  applyMigrations,
  createOpeningAgentRunRepository,
  createOpeningJobRepository,
  createSqlClient,
  type OpeningScope,
} from "@aistudy/database";
import { POST as postTurn } from "../../../apps/web/src/app/api/opening/turns/route";
import {
  GET as listAgentRuns,
  POST as postAgentRun,
} from "../../../apps/web/src/app/api/opening/agent-runs/route";
import { GET as getAgentRun } from "../../../apps/web/src/app/api/opening/agent-runs/[id]/route";
import { POST as postSteerRun } from "../../../apps/web/src/app/api/opening/agent-runs/[id]/steer/route";
import { POST as postCancelRun } from "../../../apps/web/src/app/api/opening/agent-runs/[id]/cancel/route";
import {
  createAuthRuntime,
  type AuthRuntime,
} from "../../../apps/web/src/features/auth/service";
import { setAuthRuntimeForTests } from "../../../apps/web/src/server/runtime";
import { useTutorModelFixture } from "./tutor-model-fixture";

useTutorModelFixture();

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) {
  throw new Error("DATABASE_URL is required for agent-runs handler tests");
}

const cookieName = "aistudy_session";
const sql = createSqlClient(databaseUrl);
let runtime: AuthRuntime | undefined;
let ownerA: { scope: OpeningScope; cookie: string };
let ownerB: { scope: OpeningScope; cookie: string };

async function provisionUser(label: string) {
  const created = await runtime!.identity.createUserWithWorkspace({
    email: `${label}-${randomUUID()}@example.com`,
    displayName: label,
    passwordHash: "test-hash",
  });
  const issued = await runtime!.sessions.issue({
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
  await applyMigrations(sql);
  runtime = createAuthRuntime({
    databaseUrl,
    authSecret:
      process.env.AUTH_SECRET ??
      "agent-runs-pg-handler-secret-at-least-32chars!",
    sessionCookieSecure: false,
    sessionTtlSeconds: 3600,
    authCookieName: cookieName,
  });
  setAuthRuntimeForTests(runtime);
  ownerA = await provisionUser("owner-a");
  ownerB = await provisionUser("owner-b");
});

beforeEach(async () => {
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

afterAll(async () => {
  setAuthRuntimeForTests(null);
  if (ownerA && ownerB) {
    await sql`DELETE FROM users WHERE id = ANY(${[
      ownerA.scope.ownerUserId,
      ownerB.scope.ownerUserId,
    ]}::uuid[])`;
  }
  await runtime?.close();
  await sql.end({ timeout: 5 });
});

describe("opening agent-runs & turns API routes (PostgreSQL 16)", () => {
  it("1) preserves legacy POST /api/opening/turns 201 contract, triggers agentRun on superAgent: true, and prevents partial commits", async () => {
    const convId = randomUUID();
    await sql`
      INSERT INTO opening_conversations (id, workspace_id, owner_user_id, title)
      VALUES (${convId}, ${ownerA.scope.workspaceId}, ${ownerA.scope.ownerUserId}, 'Turns Compat')
    `;

    // Whitespace-only text with superAgent: true rejects with 400 and commits zero turns/jobs.
    const whitespaceRes = await postTurn(
      authedJson("/api/opening/turns", ownerA.cookie, "POST", {
        conversationId: convId,
        text: "   ",
        sourceIds: [],
        mode: "explain",
        privacy: "saved",
        clientKey: `ws-${randomUUID()}`,
        superAgent: true,
      }),
    );
    expect(whitespaceRes.status).toBe(400);
    expect(
      await sql`SELECT id FROM opening_turns WHERE conversation_id = ${convId}`,
    ).toHaveLength(0);
    expect(
      await sql`SELECT id FROM opening_tutor_jobs WHERE conversation_id = ${convId}`,
    ).toHaveLength(0);

    // System query disabled: pure status query rejects in preflight with zero committed turns/jobs,
    // while purpose: "teach" mentioning "今天任务" routes to cited_answer and succeeds cleanly.
    vi.stubEnv("OPENING_SYSTEM_QUERY", "0");
    const blockedQueryRes = await postTurn(
      authedJson("/api/opening/turns", ownerA.cookie, "POST", {
        conversationId: convId,
        text: "查看我今天的学习进度",
        sourceIds: [],
        mode: "explain",
        privacy: "saved",
        clientKey: `sq-${randomUUID()}`,
        superAgent: true,
      }),
    );
    expect(blockedQueryRes.status).toBe(409);
    expect(
      await sql`SELECT id FROM opening_turns WHERE conversation_id = ${convId}`,
    ).toHaveLength(0);
    expect(
      await sql`SELECT id FROM opening_tutor_jobs WHERE conversation_id = ${convId}`,
    ).toHaveLength(0);

    const teachRes = await postTurn(
      authedJson("/api/opening/turns", ownerA.cookie, "POST", {
        conversationId: convId,
        text: "今天任务带我开始学习进程调度",
        purpose: "teach",
        sourceIds: [],
        mode: "explain",
        privacy: "saved",
        clientKey: `teach-${randomUUID()}`,
        superAgent: true,
      }),
    );
    expect(teachRes.status).toBe(201);
    const teachJson = (await teachRes.json()) as {
      agentRun: ReturnType<typeof agentRunSnapshotSchema.parse>;
    };
    expect(teachJson.agentRun.steps.map((s) => s.stepKind)).toEqual([
      "cited_answer",
    ]);
    vi.stubEnv("OPENING_SYSTEM_QUERY", "1");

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

    // orchestration: "tutor" strips orchestration and preserves exact legacy behavior.
    const tutorOrchRes = await postTurn(
      authedJson("/api/opening/turns", ownerA.cookie, "POST", {
        conversationId: convId,
        text: "请解释虚拟内存分页机制",
        sourceIds: [],
        mode: "explain",
        privacy: "saved",
        clientKey: `orch-tutor-${randomUUID()}`,
        orchestration: "tutor",
      }),
    );
    expect(tutorOrchRes.status).toBe(201);
    const tutorOrchJson = (await tutorOrchRes.json()) as Record<string, unknown>;
    expect("agentRun" in tutorOrchJson).toBe(false);
    expect(
      await sql`SELECT id FROM agent_runs WHERE source_turn_id = ${String(tutorOrchJson.turnId)}`,
    ).toHaveLength(0);

    // orchestration: "super_agent" triggers agentRun creation identically to superAgent: true.
    const superOrchRes = await postTurn(
      authedJson("/api/opening/turns", ownerA.cookie, "POST", {
        conversationId: convId,
        text: "帮我生成复习记忆闪卡",
        sourceIds: [],
        mode: "explain",
        privacy: "saved",
        clientKey: `orch-super-${randomUUID()}`,
        orchestration: "super_agent",
      }),
    );
    expect(superOrchRes.status).toBe(201);
    const superOrchJson = (await superOrchRes.json()) as {
      turnId: string;
      agentRun: unknown;
    };
    const parsedOrchRun = agentRunSnapshotSchema.parse(superOrchJson.agentRun);
    expect(parsedOrchRun.sourceTurnId).toBe(superOrchJson.turnId);
    expect(parsedOrchRun.steps.map((s) => s.stepKind)).toEqual([
      "candidate_cards",
    ]);

    // Conflicting orchestration + superAgent or non-boolean superAgent rejects with 422 VALIDATION.
    const conflictOrchRes = await postTurn(
      authedJson("/api/opening/turns", ownerA.cookie, "POST", {
        conversationId: convId,
        text: "冲突编排参数",
        sourceIds: [],
        mode: "explain",
        privacy: "saved",
        clientKey: `orch-conflict-${randomUUID()}`,
        orchestration: "tutor",
        superAgent: true,
      }),
    );
    expect(conflictOrchRes.status).toBe(422);

    const invalidSuperFlagRes = await postTurn(
      authedJson("/api/opening/turns", ownerA.cookie, "POST", {
        conversationId: convId,
        text: "非法编排开关",
        sourceIds: [],
        mode: "explain",
        privacy: "saved",
        clientKey: `super-invalid-${randomUUID()}`,
        superAgent: "yes",
      }),
    );
    expect(invalidSuperFlagRes.status).toBe(422);
    await expect(invalidSuperFlagRes.json()).resolves.toMatchObject({
      error: { code: "VALIDATION" },
    });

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

  it("3) rejects cross-tenant GET, steer, cancel, and POST (including nested stepInput anchors) with 403 FORBIDDEN and prevents stepInput forgery", async () => {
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
      postAgentRun(
        authedJson("/api/opening/agent-runs", ownerB.cookie, "POST", {
          text: "Smuggle foreign source & course in stepInput",
          steps: [
            {
              stepKey: "s1",
              stepKind: "cited_answer",
              title: "Read",
              stepInput: {
                parentInteractionId: "forged",
                conversationId: run.conversationId,
                contextAnchor: {
                  sourceId: sourceA,
                  courseId: courseA!.id,
                },
              },
            },
          ],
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

    // Verify server-authoritative fields overwrite untrusted stepInput keys in persisted opening_jobs.payload.
    const antiForgeRes = await postAgentRun(
      authedJson("/api/opening/agent-runs", ownerB.cookie, "POST", {
        text: "Legitimate tenant B goal",
        steps: [
          {
            stepKey: "s1",
            stepKind: "cited_answer",
            title: "Read",
            stepInput: {
              parentInteractionId: "forged-budget-key",
              conversationId: run.conversationId,
              workspaceId: ownerA.scope.workspaceId,
              questionCount: 4,
            },
          },
        ],
      }),
    );
    expect(antiForgeRes.status).toBe(201);
    const antiForgeBody = (await antiForgeRes.json()) as {
      run: ReturnType<typeof agentRunSnapshotSchema.parse>;
    };
    const [storedJob] = await sql<{ payload: Record<string, unknown> }[]>`
      SELECT payload FROM opening_jobs WHERE id = ${antiForgeBody.run.steps[0]!.jobId}
    `;
    expect(storedJob?.payload).toMatchObject({
      parentInteractionId: `agent-run:${antiForgeBody.run.sourceTurnId}`,
      conversationId: antiForgeBody.run.conversationId,
      questionCount: 4,
    });
    expect(storedJob?.payload.workspaceId).toBeUndefined();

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
    const sameTurnProposalId = randomUUID();
    const otherTurnId = randomUUID();
    const otherTurnProposalIds = Array.from({ length: 45 }, () => randomUUID());
    await sql`
      INSERT INTO opening_turns (id, workspace_id, conversation_id, role, text, mode, status)
      VALUES (${otherTurnId}, ${ownerA.scope.workspaceId}, ${run.conversationId}, 'user', 'Other turn', 'explain', 'complete')
    `;
    await sql`
      INSERT INTO opening_assistant_proposals (id, workspace_id, owner_user_id, source_turn_id, client_key, intent, context_source_refs, basis_version, privacy_epoch, created_at)
      VALUES (
        ${sameTurnProposalId},
        ${ownerA.scope.workspaceId},
        ${ownerA.scope.ownerUserId},
        ${run.sourceTurnId},
        ${`prop-same-${randomUUID()}`},
        ${sql.json({
          clientKey: "prop-same-123456",
          sourceTurnId: run.sourceTurnId,
          tool: {
            name: "propose_note",
            arguments: { title: "死锁总结", text: "四个必要条件" },
          },
        })},
        '[]'::jsonb,
        '1:privacy:0:prefs:none',
        0,
        now() - interval '10 minutes'
      )
    `;
    for (const [idx, otherProposalId] of otherTurnProposalIds.entries()) {
      await sql`
        INSERT INTO opening_assistant_proposals (id, workspace_id, owner_user_id, source_turn_id, client_key, intent, context_source_refs, basis_version, privacy_epoch, created_at)
        VALUES (
          ${otherProposalId},
          ${ownerA.scope.workspaceId},
          ${ownerA.scope.ownerUserId},
          ${otherTurnId},
          ${`prop-other-${idx}-${randomUUID()}`},
          ${sql.json({
            clientKey: `prop-other-key-${idx}`,
            sourceTurnId: otherTurnId,
            tool: {
              name: "propose_note",
              arguments: { title: `其他轮笔记 ${idx}`, text: "不应混入当前运行" },
            },
          })},
          '[]'::jsonb,
          '1:privacy:0:prefs:none',
          0,
          now() + (${idx + 1} * interval '1 second')
        )
      `;
    }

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
        proposalIds: [sameTurnProposalId, otherTurnProposalIds[0]!],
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
      proposals: Array<{ id: string; sourceTurnId: string }>;
    };
    expect(detailJson.proposals.map((p) => p.id)).toEqual([sameTurnProposalId]);
    expect(detailJson.proposals[0]?.sourceTurnId).toBe(run.sourceTurnId);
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

  it("7) enforces 0115 read_only processing_policy and privacy-excluded source rejection (409 SOURCE_EXCLUDED) on top-level and stepInput anchors", async () => {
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
      const topLevelRes = await postAgentRun(
        authedJson("/api/opening/agent-runs", ownerA.cookie, "POST", {
          text: "结合资料给我出盲测题",
          sourceIds: [blockedSource],
        }),
      );
      expect(topLevelRes.status).toBe(409);
      await expect(topLevelRes.json()).resolves.toMatchObject({
        error: { code: "SOURCE_EXCLUDED" },
      });

      const nestedStepRes = await postAgentRun(
        authedJson("/api/opening/agent-runs", ownerA.cookie, "POST", {
          text: "结合资料解答",
          steps: [
            {
              stepKey: "s1",
              stepKind: "cited_answer",
              title: "Read",
              stepInput: {
                contextAnchor: { sourceId: blockedSource },
              },
            },
          ],
        }),
      );
      expect(nestedStepRes.status).toBe(409);
      await expect(nestedStepRes.json()).resolves.toMatchObject({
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
