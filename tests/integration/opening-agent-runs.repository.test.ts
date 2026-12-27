import { randomUUID } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { Sql, TransactionSql } from "postgres";
import { assertOpeningTestDatabase } from "@aistudy/config";
import type { AgentStepInput } from "@aistudy/contracts";
import { createOpeningAgentRunRepository, createOpeningConversationRepository, createOpeningJobRepository, createSqlClient, readOpeningWorkerBacklog, type OpeningScope } from "@aistudy/database";
import { createOpeningFixture, type OpeningFixture } from "./opening-fixture";
import { openRaceSession, waitUntilBlocked, track } from "./opening-race-helpers";

let fixture: OpeningFixture;
beforeAll(async () => { fixture = await createOpeningFixture(); });
afterAll(async () => { await fixture?.close(); });
const quiz: AgentStepInput = { stepKey: "quiz", stepKind: "blind_quiz", title: "Practice quiz" };
const cards: AgentStepInput = { stepKey: "cards", stepKind: "candidate_cards", title: "Review cards" };
async function turn(scope: OpeningScope) {
  const conversationId = randomUUID(), sourceTurnId = randomUUID();
  await fixture.sql`INSERT INTO opening_conversations(id,workspace_id,owner_user_id,title)
    VALUES (${conversationId},${scope.workspaceId},${scope.ownerUserId},'Session')`;
  await fixture.sql`INSERT INTO opening_turns(id,workspace_id,conversation_id,role,text,mode,status)
    VALUES (${sourceTurnId},${scope.workspaceId},${conversationId},'user','practice','explain','complete')`;
  return { conversationId, sourceTurnId };
}
async function seed(steps: AgentStepInput[] = [quiz]) {
  const { sql, scope } = fixture;
  const repo = createOpeningAgentRunRepository(sql), jobs = createOpeningJobRepository(sql);
  const input = { ...await turn(scope), goalSummary: "Practice", parentInteractionId: "shared-budget", steps };
  const { run } = await repo.createOrReplayRun(scope, input);
  const jobId = run.steps.find(s => s.stepKey === quiz.stepKey)!.jobId;
  return { repo, jobs, run, input, jobId, scope, sql };
}
function insertMarker(title: string) {
  return async (tx: TransactionSql) => {
    const { scope } = fixture;
    await tx`INSERT INTO opening_conversations(id,workspace_id,owner_user_id,title)
      VALUES (${randomUUID()},${scope.workspaceId},${scope.ownerUserId},${title})`;
  };
}

describe("opening agent runs", () => {
  it("links only the owner's latest turn to its own run in history", async () => {
    const { run, scope, sql, repo, input } = await seed();
    const history = createOpeningConversationRepository(sql);
    const row = async () => (await history.listSummaries(scope)).find(item => item.id === run.conversationId);
    expect((await row())?.agentRun).toEqual({ id: run.id, status: run.status });
    expect((await history.listSummaries(fixture.otherScope)).some(item => item.id === run.conversationId)).toBe(false);
    const pair = await history.appendSavedTurn({ scope, conversationId: run.conversationId, text: "second task", mode: "explain",
      clientKey: randomUUID(), sourceIds: [], learningSessionId: null, currentPage: null, chunkId: null });
    const { run: second } = await repo.createOrReplayRun(scope, { ...input, sourceTurnId: pair.turnId });
    await sql`UPDATE opening_turns SET created_at=now()+interval '100 milliseconds' WHERE id=${pair.assistantTurnId}`;
    expect((await row())?.agentRun?.id).toBe(second.id);
    await sql`INSERT INTO opening_turns(id,workspace_id,conversation_id,role,text,mode,status,created_at)
      VALUES (${randomUUID()},${scope.workspaceId},${run.conversationId},'user','follow-up','explain','complete',now()+interval '1 second')`;
    expect(await row()).toMatchObject({ lastTurnPreview: "follow-up" });
    expect((await row())?.agentRun).toBeUndefined();
  });

  it("rejects late writes and leaves an expired step for recovery", async () => {
    const { repo, jobs, jobId, run, sql, scope } = await seed();
    const token = (await jobs.claim(jobId))!.claimToken!;
    expect(await jobs.heartbeat(jobId, token, scope)).toBe(true);
    await sql`UPDATE opening_jobs SET updated_at=now()-interval '6 minutes' WHERE id=${jobId}`;
    const marker = randomUUID(), sideEffects = vi.fn(insertMarker(marker));
    const commit = await repo.commitStepResult({ scope, jobId, runId: run.id, expectedRevision: 1,
      stepKey: quiz.stepKey, claimToken: token, state: "succeeded", result: {}, sideEffects });
    expect(commit).toEqual({ committed: false, reason: "stale_claim" });
    expect(await jobs.heartbeat(jobId, token, scope)).toBe(false);
    expect(sideEffects).not.toHaveBeenCalled();
    expect(await sql`SELECT id FROM opening_conversations WHERE title=${marker}`).toHaveLength(0);
    expect(await jobs.finish(jobId, "succeeded", { ok: true }, token)).toBe(false);
    expect(await jobs.finish(jobId, "failed", { error: "late" }, token)).toBe(false);
    expect(await jobs.finish(jobId, "outcome_unknown", { error: "late" }, token)).toBe(false);
    expect(await jobs.get(scope, jobId)).toMatchObject({ state: "running", claimToken: token, result: null });
    expect((await repo.getRunSnapshot(scope, run.id)).status).toBe("running");
    expect(await jobs.recoverExpired()).toBeGreaterThanOrEqual(1);
    const recovered = await jobs.get(scope, jobId);
    expect(recovered.state).toBe("outcome_unknown");
    expect(recovered.claimToken).toBeUndefined();
    expect((await repo.getRunSnapshot(scope, run.id)).status).toBe("outcome_unknown");
  });

  it.each(["sole", "succeeded", "outcome_unknown", "failed"] as const)("aggregates individual cancellation with %s sibling outcome", async other => {
    const { repo, jobs, jobId, run, scope } = await seed(other === "sole" ? [quiz] : [quiz, cards]);
    await jobs.cancel(scope, jobId);
    if (other !== "sole") {
      expect((await repo.getRunSnapshot(scope, run.id)).status).toBe("running");
      const sibling = run.steps.find(step => step.stepKey === cards.stepKey)!;
      const claimed = (await jobs.claim(sibling.jobId))!;
      await repo.commitStepResult({ scope, jobId: claimed.id, runId: run.id, expectedRevision: 1, stepKey: cards.stepKey,
        claimToken: claimed.claimToken!, state: other, result: {} });
    }
    const expected = { sole: "cancelled", succeeded: "partial_failed", outcome_unknown: "outcome_unknown", failed: "failed" };
    expect((await repo.getRunSnapshot(scope, run.id)).status).toBe(expected[other]);
  });

  it("normalizes a step on insert, replay and dispatch and maps alternate-key collisions to CONFLICT", async () => {
    const { repo, jobs, run, scope, sql } = await seed();
    const payload = { runId: run.id, runRevision: 1, ...cards, source: "notes" };
    const input = { key: randomUUID(), kind: "agent-step", runId: run.id, runRevision: 1, privacyEpoch: 0, payload };
    const job = await jobs.createOnce(scope, { ...input, payload: { ...payload, stepKey: " cards ", title: " Review cards " } });
    expect(job.payload).toEqual(payload);
    expect((await jobs.createOnce(scope, input)).id).toBe(job.id);
    await expect(jobs.createOnce(scope, { ...input, key: randomUUID() })).rejects.toMatchObject({ code: "CONFLICT" });
    expect(await sql`SELECT payload->>'stepKey' AS key FROM opening_outbox WHERE job_id=${job.id}`).toEqual([{ key: "cards" }]);
    const step = (await repo.getRunSnapshot(scope, run.id)).steps.find(s => s.jobId === job.id)!;
    expect(step).toMatchObject({ stepKey: "cards", title: "Review cards" });
    const token = (await jobs.claim(job.id))!.claimToken!;
    expect(await repo.commitStepResult({ scope, runId: run.id, jobId: job.id, expectedRevision: 1, stepKey: step.stepKey,
      claimToken: token, state: "succeeded", result: {} })).toMatchObject({ committed: true });
  });

  it("replays a legacy job after owner remapping and rejects changed kind or payload", async () => {
    const { scope, otherScope, sql } = fixture;
    const jobs = createOpeningJobRepository(sql);
    const input = { key: randomUUID(), kind: "parse", payload: {}, privacyEpoch: 0 };
    const job = await jobs.createOnce(scope, input);
    await sql`UPDATE opening_jobs SET owner_user_id=${otherScope.ownerUserId} WHERE id=${job.id}`;
    expect((await jobs.createOnce(scope, input)).id).toBe(job.id);
    await expect(jobs.createOnce(scope, { ...input, kind: "remind" })).rejects.toMatchObject({ code: "CONFLICT" });
    await expect(jobs.createOnce(scope, { ...input, payload: { changed: true } })).rejects.toMatchObject({ code: "CONFLICT" });
  });

  it("upgrades a populated 0116 database and preserves legacy jobs", async () => {
    const url = assertOpeningTestDatabase(process.env.OPENING_TEST_DATABASE_URL!, process.env.OPENING_TEST_DB);
    const dbName = "agent_upgrade_" + randomUUID().replaceAll("-", "");
    await fixture.sql`CREATE DATABASE ${fixture.sql(dbName)}`;
    url.pathname = "/" + dbName;
    const sql = createSqlClient(url.toString(), { max: 1 });
    try {
      const dir = new URL("../../packages/database/src/migrations/", import.meta.url);
      const files = (await readdir(dir)).filter(f => /^\d{4}_.*\.sql$/.test(f)).sort();
      const prefix = files.filter(f => Number(f.slice(0, 4)) <= 116);
      expect(prefix).toHaveLength(116);
      for (const file of prefix) await sql.unsafe(await readFile(new URL(file, dir), "utf8"));
      const { workspaceId, ownerUserId } = fixture.scope;
      await sql`INSERT INTO users(id,email,display_name,password_hash) VALUES (${ownerUserId},'test@example.com','test','test')`;
      await sql`INSERT INTO workspaces(id,owner_user_id) VALUES (${workspaceId},${ownerUserId})`;
      await sql`INSERT INTO opening_jobs(workspace_id,owner_user_id,key,kind,payload)
        VALUES (${workspaceId},${ownerUserId},'legacy','grade-observation','{}')`;
      await sql.unsafe(await readFile(new URL("0117_opening_agent_runs.sql", dir), "utf8"));
      expect(await sql`SELECT key,kind,run_id,run_revision FROM opening_jobs`)
        .toEqual([{ key: "legacy", kind: "grade-observation", run_id: null, run_revision: null }]);
      await expect(sql`UPDATE opening_jobs SET kind='agent-step'`).rejects.toMatchObject({ code: "23514" });
    } finally {
      await sql.end();
      await fixture.sql`DROP DATABASE ${fixture.sql(dbName)}`;
    }
  }, 60000);

  it("serializes source-turn replay, rejects foreign inputs and creates each step and outbox once", async () => {
    const { scope, otherScope, sql } = fixture;
    const repo = createOpeningAgentRunRepository(sql);
    const input = { ...await turn(scope), goalSummary: "Practice", steps: [quiz] };
    const outcomes = await Promise.all([repo.createOrReplayRun(scope, input), repo.createOrReplayRun(scope, input)]);
    expect(outcomes.map(r => r.replayed).sort()).toEqual([false, true]);
    const run = outcomes[0]!.run;
    const fanout = { runId: run.id, expectedRevision: 1, steps: [cards] };
    expect((await repo.enqueueStepsForRevision(scope, fanout)).replayed).toBe(false);
    expect((await repo.enqueueStepsForRevision(scope, fanout)).replayed).toBe(true);
    await expect(repo.enqueueStepsForRevision(scope, { ...fanout, steps: [quiz, { ...cards, title: "changed" }] }))
      .rejects.toMatchObject({ code: "CONFLICT" });
    const outbox = await sql`SELECT o.payload,j.key FROM opening_outbox o JOIN opening_jobs j ON j.id=o.job_id WHERE j.run_id=${run.id}`;
    expect(outbox).toHaveLength(2);
    for (const { payload, key } of outbox) {
      expect(payload).toMatchObject({ kind: "agent-step", runId: run.id, runRevision: 1, jobId: expect.any(String) });
      expect(key).toBe("agent-step:" + run.id + ":r1:" + payload.stepKey);
    }
    await expect(repo.createOrReplayRun(otherScope, input)).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(repo.createOrReplayRun(scope, { ...input, conversationId: randomUUID() })).rejects.toMatchObject({ code: "CONFLICT" });
    const [course] = await sql`INSERT INTO courses(workspace_id,title,slug) VALUES (${otherScope.workspaceId},'Other',${randomUUID()}) RETURNING id`;
    await expect(repo.createOrReplayRun(scope, { ...input, ...await turn(scope), courseId: course!.id })).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(await repo.getRunBySourceTurn(otherScope, input.sourceTurnId)).toBeNull();
    expect(await repo.listRuns(otherScope, { conversationId: input.conversationId })).toEqual([]);
    await expect(repo.getRunSnapshot(otherScope, run.id)).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("rolls back a failed steer and cancels all superseded claims and jobs on successful steer and cancel", async () => {
    const { repo, jobs, run, jobId, scope, sql } = await seed([quiz, cards]);
    await jobs.claim(jobId);
    const steer = { runId: run.id, instruction: "Change direction", expectedRevision: 1 };
    await expect(repo.steerRun(scope, { ...steer, steps: [quiz, { ...quiz, title: "conflict" }] })).rejects.toMatchObject({ code: "CONFLICT" });
    expect((await repo.getRunSnapshot(scope, run.id)).revision).toBe(1);
    expect((await jobs.get(scope, jobId)).state).toBe("running");
    const next = (await repo.steerRun(scope, { ...steer, steps: [quiz] })).run;
    expect(next).toMatchObject({ revision: 2, parentInteractionId: "shared-budget", steps: [{ stepKey: "quiz", revision: 2 }] });
    for (const step of run.steps) expect(await jobs.get(scope, step.jobId)).toMatchObject({
      state: "cancelled", result: { supersededByRevision: 2 },
    });
    expect(await sql`SELECT id FROM opening_outbox
      WHERE job_id = ANY(${run.steps.map(step => step.jobId)}::uuid[]) AND state IN ('pending','failed')`).toHaveLength(0);
    expect(await sql`SELECT payload FROM opening_outbox WHERE job_id=${next.steps[0]!.jobId}`).toMatchObject([{ payload: { runRevision: 2 } }]);
    await expect(repo.steerRun(scope, steer)).rejects.toMatchObject({ code: "CONFLICT" });
    const claimed = await jobs.claim(next.steps[0]!.jobId);
    const cancel = { runId: run.id, expectedRevision: 2 };
    expect(await repo.cancelRun(scope, cancel)).toMatchObject({ replayed: false, run: { revision: 3, status: "cancelled", steps: [] } });
    expect(await repo.cancelRun(scope, cancel)).toMatchObject({ replayed: true, run: { revision: 3 } });
    expect(await jobs.get(scope, claimed!.id)).toMatchObject({ state: "cancelled" });
    expect((await jobs.get(scope, claimed!.id)).claimToken).toBeUndefined();
    expect(await sql`SELECT id FROM opening_outbox WHERE job_id=${claimed!.id} AND state IN ('pending','failed')`).toHaveLength(0);
    await expect(repo.enqueueStepsForRevision(scope, { runId: run.id, expectedRevision: 3, steps: [cards] })).rejects.toMatchObject({ code: "CONFLICT" });
  });

  it("counts the latest queued backlog separately for tutoring and distinct delayed materials", async () => {
    const isolated = await createOpeningFixture();
    const jobIds: string[] = [];
    const stale = new Date(Date.now() - 16 * 60 * 1000);
    try {
      const before = await readOpeningWorkerBacklog(isolated.sql);
      const insertJob = async (state: string, key: string, kind = "parse") => {
        const [row] = await isolated.sql`INSERT INTO opening_jobs
          (workspace_id,owner_user_id,key,kind,payload,state,created_at)
          VALUES (${isolated.scope.workspaceId},${isolated.scope.ownerUserId},${key},${kind},${isolated.sql.json({})},${state},now())
          RETURNING id`;
        jobIds.push(String(row!.id));
        return String(row!.id);
      };
      const insertOutbox = async (jobId: string, state: string, createdAt: Date) => {
        await isolated.sql`INSERT INTO opening_outbox(workspace_id,job_id,topic,payload,state,created_at,updated_at)
          VALUES (${isolated.scope.workspaceId},${jobId},'opening.job.enqueue',${isolated.sql.json({})},${state},${createdAt},${createdAt})`;
      };

      for (const state of ["cancelled", "succeeded", "failed"]) {
        const finished = await insertJob(state, `backlog-${state}`);
        await insertOutbox(finished, "pending", stale);
        await insertOutbox(finished, "failed", stale);
      }

      const superseded = await insertJob("queued", "backlog-superseded");
      await insertOutbox(superseded, "pending", stale);
      await insertOutbox(superseded, "failed", stale);
      await isolated.sql`INSERT INTO opening_outbox(workspace_id,job_id,topic,payload,state,created_at,updated_at)
        VALUES (${isolated.scope.workspaceId},${superseded},'opening.job.enqueue',${isolated.sql.json({})},'published',now(),now())`;

      for (const kind of ["parse", "tutor"]) {
        const pending = await insertJob("queued", `backlog-pending-${kind}`, kind);
        await insertOutbox(pending, "pending", stale);
        if (kind === "parse") await isolated.sql`UPDATE opening_jobs SET created_at = ${stale} WHERE id = ${pending}`;
        const failedLatest = await insertJob("queued", `backlog-failed-latest-${kind}`, kind);
        await insertOutbox(failedLatest, "failed", stale);
      }

      await expect(readOpeningWorkerBacklog(isolated.sql)).resolves.toEqual({
        stale_pending: before.stale_pending + 1,
        stale_queued: before.stale_queued,
        failed_outbox: before.failed_outbox + 1,
        delayed_materials: before.delayed_materials + 2,
      });
    } finally {
      if (jobIds.length) await isolated.sql`DELETE FROM opening_outbox WHERE job_id = ANY(${jobIds}::uuid[])`;
      if (jobIds.length) await isolated.sql`DELETE FROM opening_jobs WHERE id = ANY(${jobIds}::uuid[])`;
      await isolated.close();
    }
  });

  it.each(["steer", "claim"] as const)("fences a worker blocked behind a concurrent %s before any side effect", async change => {
    const { repo, jobs, jobId, run, scope, sql } = await seed();
    const current = (await jobs.claim(jobId))!;
    const gate = openRaceSession(), writer = openRaceSession(), observer = openRaceSession();
    const marker = randomUUID(), effect = vi.fn(insertMarker(marker));
    const commit = () => createOpeningAgentRunRepository(writer.sql).commitStepResult({
      scope, runId: run.id, jobId, expectedRevision: 1, stepKey: "quiz", claimToken: current.claimToken!,
      state: "succeeded", result: { summaryText: "late" }, sideEffects: effect,
    });
    let pending: ReturnType<typeof commit> | undefined;
    try {
      await Promise.all([gate.ready, writer.ready, observer.ready]);
      await gate.sql.begin(async tx => {
        // Exercise the real steer transaction while holding its commit until the worker is waiting.
        if (change === "steer") {
          const bound = new Proxy(gate.sql, { get(target, key) {
            return key === "begin" ? (fn: (sql: TransactionSql) => Promise<unknown>) => fn(tx) : Reflect.get(target, key);
          } }) as Sql;
          await createOpeningAgentRunRepository(bound).steerRun(scope, { runId: run.id, instruction: "Replan", steps: [cards] });
        } else {
          await tx`UPDATE opening_jobs SET claim_token=${randomUUID()} WHERE id=${jobId}`;
        }
        pending = track(commit());
        await waitUntilBlocked(observer.sql, writer.pid, gate.pid, change);
      });
      expect(await pending).toEqual({ committed: false, reason: change === "steer" ? "stale_revision" : "stale_claim" });
      expect(effect).not.toHaveBeenCalled();
      expect(await sql`SELECT id FROM opening_conversations WHERE title=${marker}`).toHaveLength(0);
      expect((await repo.getRunSnapshot(scope, run.id)).revision).toBe(change === "steer" ? 2 : 1);
    } finally {
      if (pending) await Promise.allSettled([pending]);
      await Promise.all([gate.sql.end(), writer.sql.end(), observer.sql.end()]);
    }
  });

  it("rolls back side effects on error, projects only public quiz fields and preserves successful siblings after failure", async () => {
    const { repo, jobs, run, jobId, scope, sql } = await seed([quiz, cards]);
    const claimed = (await jobs.claim(jobId))!, marker = randomUUID();
    const commit = { scope, runId: run.id, jobId, expectedRevision: 1, stepKey: "quiz", claimToken: claimed.claimToken!,
      state: "succeeded" as const, result: { summaryText: "Quiz ready", blindQuizQuestions: [{
        questionId: "q", prompt: "Which?", choices: ["A", "B"], answerKey: "private", explanation: "private",
      }], privateAnswerKeys: ["private"] } };
    await expect(repo.commitStepResult({ ...commit, sideEffects: async tx => { await insertMarker(marker)(tx); throw new Error("abort"); } }))
      .rejects.toThrow("abort");
    expect(await sql`SELECT id FROM opening_conversations WHERE title=${marker}`).toHaveLength(0);
    expect((await jobs.get(scope, jobId)).state).toBe("running");
    expect(await repo.commitStepResult({ ...commit, sideEffects: insertMarker(marker) })).toEqual({ committed: true, runStatus: "running" });
    expect(await sql`SELECT id FROM opening_conversations WHERE title=${marker}`).toHaveLength(1);
    const card = (await jobs.claim(run.steps.find(s => s.stepKey === "cards")!.jobId))!;
    expect(await jobs.finish(card.id, "failed", { error: "worker failed" }, card.claimToken)).toBe(true);
    const snapshot = await repo.getRunSnapshot(scope, run.id);
    expect(snapshot.status).toBe("partial_failed");
    expect(snapshot.steps.find(s => s.jobId === jobId)).toMatchObject({
      state: "succeeded", result: { blindQuizQuestions: [{ questionId: "q", prompt: "Which?", choices: ["A", "B"] }] },
    });
    expect(JSON.stringify(snapshot)).not.toContain("private");
    expect(await repo.getRunBySourceTurn(scope, run.sourceTurnId)).toEqual(snapshot);
    expect(await repo.listRuns(scope, { conversationId: run.conversationId })).toEqual([snapshot]);
  });

  it("fences a privacy change and reconciles the expired claim as unknown", async () => {
    const { repo, jobs, run, jobId, scope, sql } = await seed();
    const claimed = (await jobs.claim(jobId))!, sideEffects = vi.fn();
    await sql`UPDATE workspaces SET privacy_epoch=privacy_epoch+1 WHERE id=${scope.workspaceId}`;
    expect(await repo.commitStepResult({ scope, runId: run.id, expectedRevision: 1, jobId, stepKey: "quiz",
      claimToken: claimed.claimToken!, state: "succeeded", result: {}, sideEffects })).toEqual({ committed: false, reason: "privacy_fenced" });
    expect(sideEffects).not.toHaveBeenCalled();
    await sql`UPDATE opening_jobs SET updated_at=now()-interval '10 minutes' WHERE id=${jobId}`;
    expect(await jobs.recoverExpired()).toBeGreaterThanOrEqual(1);
    expect(await repo.getRunSnapshot(scope, run.id)).toMatchObject({ status: "outcome_unknown", steps: [{ state: "outcome_unknown" }] });
    expect((await jobs.get(scope, jobId)).claimToken).toBeUndefined();
  });
});
