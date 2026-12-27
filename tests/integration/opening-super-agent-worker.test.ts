import { randomUUID } from "node:crypto";
import type { TransactionSql } from "postgres";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { AgentStepInput, AgentStepKind, ProviderInput } from "@aistudy/contracts";
import { createModelGateway, OpeningProviderError, planSuperAgentSteps } from "@aistudy/ai";
import {
  createOpeningAgentRunRepository, createOpeningAssistantProposalsRepository, createOpeningBudgetRepository,
  createOpeningJobRepository, createOpeningPlanningSettingsRepository, createOpeningPlansRepository, createSqlClient,
  lockWorkspaceLearningHistory,
} from "@aistudy/database";
import { createAgentStepHandler } from "../../apps/worker/src/jobs/agent-step";
import { reconcileAgentRunsForReadySource, reconcileDeferredReadyAgentRuns } from "../../apps/worker/src/jobs/agent-step-readiness";
import { createWorkerJobRepository, transactionClient } from "../../apps/worker/src/jobs/agent-step-transaction";
import { runJob } from "../../apps/worker/src/runtime/run-job";
import { createOpeningFixture, type OpeningFixture } from "./opening-fixture";
import { learningAttemptFixture } from "./opening-learning-attempt-fixture";
import { openRaceSession, track, waitUntilBlocked } from "./opening-race-helpers";

let fixture: OpeningFixture;
let other: ReturnType<typeof createSqlClient>;
beforeEach(async () => {
  fixture = await createOpeningFixture();
  other = createSqlClient(process.env.OPENING_TEST_DATABASE_URL!);
});
afterEach(async () => { await other?.end(); await fixture?.close(); });

const quiz = { questions: [{ prompt: "Which rule applies?", choices: ["A", "B"], answerKey: "PRIVATE", correctAnswer: "PRIVATE", solution: "PRIVATE", explanation: "PRIVATE" }] };
const cards = { summaryText: "Rules for review", cards: [{ front: "Which rule?", back: "First rule." }] };
const sprint = { summaryText: "Practice, review, then test.", sprintHeadline: "Study sprint" };
function providerResponse(input: ProviderInput): unknown {
  if (input.instruction.includes("sprintHeadline")) return sprint;
  if (input.instruction.includes('"questions"')) return quiz;
  if (input.instruction.includes('"cards"')) return cards;
  const { passages } = JSON.parse(input.text) as { passages: Array<{ id: string }> };
  return { summaryText: "Use the first rule.", citedPassageIds: passages.slice(0, 1).map(item => item.id) };
}

function workers(produce: (input: ProviderInput) => unknown = providerResponse, tokens: number | null = 1,
  beforeResolve?: () => Promise<void>, options: { sql?: OpeningFixture["sql"]; markUnknown?: ReturnType<typeof createOpeningBudgetRepository>["markUnknown"] } = {}) {
  const sent = vi.fn(async (input: ProviderInput) => ({
    text: JSON.stringify(await produce(input)), citedChunkIds: [], candidates: [], requestId: null, inputTokens: tokens, outputTokens: tokens,
  }));
  const snapshot = { id: "stub", providerId: "stub", modelName: "stub", inputCentsPerMillion: 100, outputCentsPerMillion: 100 };
  const create = (sql: OpeningFixture["sql"]) => {
    const budget = createOpeningBudgetRepository(sql, { envCapCents: 100_000, pricingConfigured: true });
    if (options.markUnknown) budget.markUnknown = options.markUnknown;
    const gateway = createModelGateway({ resolve: async () => {
      await beforeResolve?.();
      return { ...snapshot, modelSnapshot: snapshot, provider: { complete: sent } };
    } });
    const jobs = createWorkerJobRepository(sql);
    const handler = createAgentStepHandler({ sql, budget, gateway, now: () => new Date("2030-01-03T09:00:00.000Z") });
    return { run: (id: string) => runJob(jobs, id, handler), handler, jobs };
  };
  return { a: create(options.sql ?? fixture.sql), b: create(other), sent };
}

const repo = () => createOpeningAgentRunRepository(fixture.sql);
const stepId = (run: Awaited<ReturnType<ReturnType<typeof repo>["getRunSnapshot"]>>, kind: AgentStepKind) =>
  run.steps.find(step => step.stepKind === kind)!.jobId;

async function seed(kind: AgentStepKind[] = ["blind_quiz"], options: { study?: boolean; source?: boolean; delayed?: boolean; goalText?: string } = {}) {
  const { sql, scope } = fixture;
  const facts = options.study ? await learningAttemptFixture(fixture) : undefined;
  const observation = facts ? await facts.submit(await facts.start(), { outcome: "incorrect" }) : undefined;
  const sourceId = facts?.sourceId ?? (options.source ? randomUUID() : undefined);
  if (sourceId && !facts) {
    await sql`INSERT INTO opening_sources(id,workspace_id,name,mime,bytes,sha256,version,upload_state,parse_state)
      VALUES(${sourceId},${scope.workspaceId},'Lesson','application/pdf',1,${"0".repeat(64)},1,'uploaded','ready')`;
  }
  if (sourceId) {
    await sql`UPDATE opening_sources SET parse_state=${options.delayed ? "running" : "ready"} WHERE id=${sourceId}`;
    await sql`INSERT INTO opening_source_chunks(source_id,source_version,page,text)
      VALUES(${sourceId},1,7,'A page-level reference.') ON CONFLICT DO NOTHING`;
  }
  const conversationId = randomUUID(), sourceTurnId = randomUUID(), parentInteractionId = randomUUID();
  const courseId = facts?.courseId ?? null;
  const goalText = options.goalText ?? "Draft a sprint for 2030-01-03, make a quiz and flashcards, and answer with citations";
  const sourceIds = sourceId ? [sourceId] : [];
  const sourceVersions = sourceId ? { [sourceId]: 1 } : {};
  await sql`INSERT INTO opening_conversations(id,workspace_id,owner_user_id,title,course_id)
    VALUES(${conversationId},${scope.workspaceId},${scope.ownerUserId},'Study',${courseId})`;
  await sql`INSERT INTO opening_turns(id,workspace_id,conversation_id,role,text,mode,status,source_ids,source_versions)
    VALUES(${sourceTurnId},${scope.workspaceId},${conversationId},'user',${goalText},'explain','complete',${sourceIds},${sql.json(sourceVersions)})`;
  const context = { goalText, courseId, conversationId, sourceTurnId, parentInteractionId, sourceIds, sourceVersions,
    ...(observation ? { observationId: observation.id, mode: "hint" as const, contextAnchor: { purpose: "learning_help" as const, courseId } } : {}) };
  const steps = planSuperAgentSteps({ ...context, sourceStates: sourceId ? { [sourceId]: options.delayed ? "running" : "ready" } : {} })
    .filter(step => kind.includes(step.stepKind));
  const { run } = await repo().createOrReplayRun(scope, { conversationId, sourceTurnId, courseId, goalSummary: goalText.slice(0, 2000), parentInteractionId, steps, context });
  return { run, sourceId, context, scope, sql };
}

it("fans out atomically and executes overlapping steps on two worker connections", async () => {
  const { run, sourceId, scope, sql } = await seed([], { study: true, delayed: true });
  await createOpeningPlanningSettingsRepository(sql).set(scope, {
    weekOneMonday: "2029-12-31", periodTimes: {}, dailyWindow: { start: "08:00", end: "18:00" },
    lunch: { start: "12:00", end: "13:00" }, dinner: { start: "18:00", end: "19:00" }, sleep: { start: "23:00", end: "07:00" }, timeZone: "UTC",
  });
  const plans = createOpeningPlansRepository(sql);
  await plans.createTask(scope, { title: "Practice", minutes: 30, dueAt: null, priority: 1, candidateId: null });
  const fanOut = () => reconcileAgentRunsForReadySource(sql, scope, { sourceId: sourceId! });
  await fanOut();
  expect((await repo().getRunSnapshot(scope, run.id)).steps).toHaveLength(0);
  await sql`UPDATE opening_sources SET parse_state='ready' WHERE id=${sourceId!}`;
  await Promise.all([fanOut(), fanOut()]);
  const queued = await repo().getRunSnapshot(scope, run.id);
  await fanOut();
  expect(queued.steps).toHaveLength(4);
  expect(await sql`SELECT id FROM opening_outbox WHERE job_id=ANY(${queued.steps.map(step => step.jobId)}::uuid[])`).toHaveLength(4);
  const bothSending = Promise.withResolvers<void>();
  let running = 0;
  const { a, b, sent } = workers(async input => {
    running++;
    if (running === 2) bothSending.resolve();
    await bothSending.promise;
    return providerResponse(input);
  });
  await Promise.all([a.run(stepId(queued, "cited_answer")), b.run(stepId(queued, "blind_quiz"))]);
  await Promise.all([a.run(stepId(queued, "sprint_draft")), b.run(stepId(queued, "candidate_cards"))]);
  const completed = await repo().getRunSnapshot(scope, run.id);
  expect(completed.status).toBe("completed");
  expect(sent).toHaveBeenCalledTimes(4);
  expect(completed.steps.find(step => step.stepKind === "cited_answer")?.result?.citations)
    .toEqual([expect.objectContaining({ sourceId, sourceVersion: 1, page: expect.any(Number) })]);
  const quizResult = completed.steps.find(step => step.stepKind === "blind_quiz")?.result;
  expect(quizResult?.blindQuizQuestions).toHaveLength(1);
  expect(JSON.stringify(quizResult)).not.toMatch(/answerKey|correctAnswer|solution|explanation|PRIVATE/u);
  const proposals = createOpeningAssistantProposalsRepository(sql);
  const pending = await proposals.list(scope);
  expect(pending.map(proposal => proposal.tool.name).sort()).toEqual(["propose_card", "propose_plan_change"]);
  expect(completed.steps.flatMap(step => step.result?.proposalIds ?? []).sort()).toEqual(pending.map(proposal => proposal.id).sort());
  expect(await sql`SELECT id FROM cards WHERE workspace_id=${scope.workspaceId}`).toHaveLength(0);
  expect(await plans.getToday(scope, "2030-01-03")).toBeNull();
  expect(await sql`SELECT id FROM opening_help_exposures WHERE workspace_id=${scope.workspaceId} AND delivered`).toHaveLength(1);
  expect(await sql`SELECT id FROM opening_learning_observations WHERE workspace_id=${scope.workspaceId}`).toHaveLength(1);
  const card = pending.find(proposal => proposal.tool.name === "propose_card")!;
  await expect(proposals.decide(scope, card.id, { action: "accept", expectedVersion: 0, clientKey: randomUUID() }))
    .resolves.toMatchObject({ result: { kind: "card" } });
});

it("shares the durable provider-call limit across workers and steering revisions", async () => {
  const { run, scope, sql } = await seed(["blind_quiz", "candidate_cards"]);
  await sql`INSERT INTO opening_parent_interaction_budgets(workspace_id,id,budget_cents,max_provider_calls)
    VALUES(${scope.workspaceId},${run.parentInteractionId!},100,1)`;
  const { a, b, sent } = workers();
  await Promise.all([a.run(stepId(run, "blind_quiz")), b.run(stepId(run, "candidate_cards"))]);
  const settled = await repo().getRunSnapshot(scope, run.id);
  expect(settled.status).toBe("partial_failed");
  expect(settled.steps.find(step => step.state === "failed")?.result?.summaryText).toContain("预算");
  const steps: AgentStepInput[] = [{ stepKind: "blind_quiz", stepKey: "blind-quiz", title: "Quiz" }];
  const next = (await repo().steerRun(scope, { runId: run.id, expectedRevision: 1, instruction: "Make another quiz", steps })).run;
  await a.run(stepId(next, "blind_quiz"));
  expect((await repo().getRunSnapshot(scope, run.id)).status).toBe("failed");
  expect(sent).toHaveBeenCalledTimes(1);
});

it.each(["read_only", "excluded", "reversion"] as const)("drops only the affected result after source %s mid-flight", async change => {
  const { run, sourceId, scope, sql } = await seed(["cited_answer", "blind_quiz"], { source: true });
  const started = Promise.withResolvers<void>(), resume = Promise.withResolvers<void>();
  const { a, b } = workers(async input => {
    if (input.instruction.includes("citedPassageIds")) { started.resolve(); await resume.promise; }
    return providerResponse(input);
  });
  await a.run(stepId(run, "blind_quiz"));
  const answer = b.run(stepId(run, "cited_answer"));
  try {
    await started.promise;
    if (change === "excluded") await sql`INSERT INTO opening_privacy_exclusions(workspace_id,source_id) VALUES(${scope.workspaceId},${sourceId!})`;
    else if (change === "read_only") await sql`UPDATE opening_sources SET processing_policy='read_only',policy_revision=policy_revision+1 WHERE id=${sourceId!}`;
    else await sql`UPDATE opening_sources SET version=version+1 WHERE id=${sourceId!}`;
  } finally { resume.resolve(); await answer; }
  const current = await repo().getRunSnapshot(scope, run.id);
  expect(current.status).toBe("partial_failed");
  expect(current.steps.find(step => step.stepKind === "blind_quiz")?.result?.blindQuizQuestions).toHaveLength(1);
  expect(current.steps.find(step => step.stepKind === "cited_answer")).toMatchObject({ state: "failed", result: { citations: [], proposalIds: [] } });
});

it.each(["steer", "cancel"] as const)("%s rejects an in-flight step before proposal writes", async action => {
  const { run, scope, sql } = await seed(["candidate_cards"], { study: true });
  const started = Promise.withResolvers<void>(), resume = Promise.withResolvers<void>();
  const { a } = workers(async () => { started.resolve(); await resume.promise; return cards; });
  const claimed = (await a.jobs.claim(stepId(run, "candidate_cards")))!;
  const task = a.handler(claimed);
  try {
    await started.promise;
    if (action === "steer") await repo().steerRun(scope, { runId: run.id, expectedRevision: 1, instruction: "Make a quiz" });
    else await repo().cancelRun(scope, { runId: run.id, expectedRevision: 1 });
  } finally { resume.resolve(); }
  await expect(task).resolves.toEqual({ committed: false, reason: action === "steer" ? "stale_revision" : "cancelled" });
  expect(await sql`SELECT id FROM opening_assistant_proposals WHERE workspace_id=${scope.workspaceId}`).toHaveLength(0);
});

it("commits an unconfirmed provider outcome with a safe notice", async () => {
  const { run, scope } = await seed();
  const { a } = workers(() => { throw new OpeningProviderError("PROVIDER_TIMEOUT", "UNSAFE provider details"); });
  await a.run(stepId(run, "blind_quiz"));
  const current = await repo().getRunSnapshot(scope, run.id);
  expect(current.status).toBe("outcome_unknown");
  expect(current.steps[0]?.result?.outcomeUnknownNotice).toBeTruthy();
  expect(JSON.stringify(current)).not.toContain("UNSAFE");
});

it.each(["missing usage", "timeout"] as const)("fences the reservation when markUnknown fails after %s", async kind => {
  const { run, scope, sql } = await seed();
  const markUnknown = vi.fn().mockRejectedValue(new Error("Transient ledger error"));
  const { a, sent } = workers(input => {
    if (kind === "timeout") throw new OpeningProviderError("PROVIDER_TIMEOUT", "Provider timed out");
    return providerResponse(input);
  }, null, undefined, { markUnknown });
  const jobId = stepId(run, "blind_quiz");
  await a.run(jobId);
  expect(sent).toHaveBeenCalledOnce();
  expect(markUnknown).toHaveBeenCalledOnce();
  expect(await repo().getRunSnapshot(scope, run.id)).toMatchObject({
    status: "outcome_unknown", steps: [{ state: "outcome_unknown", result: { outcomeUnknownNotice: expect.any(String) } }],
  });
  expect(await sql`SELECT state FROM opening_jobs WHERE id=${jobId}`).toEqual([{ state: "outcome_unknown" }]);
  expect(await sql`SELECT state,outcome_unknown_at FROM opening_budget_reservations WHERE workspace_id=${scope.workspaceId}
    AND request_id=${`agent-step:${jobId}`}`).toEqual([{ state: "reserved", outcome_unknown_at: expect.any(Date) }]);
});

it.each(["send authorization", "first unknown writeback"] as const)("commits unknown cost when %s rolls back", async failure => {
  const { run, scope, sql } = await seed();
  const jobId = stepId(run, "blind_quiz");
  let failCommit = false;
  const rejectCommit = vi.fn(() => { throw new Error("DB commit dropped"); });
  const workerSql = new Proxy(sql, { get(target, key, receiver) {
    if (key !== "begin") return Reflect.get(target, key, receiver);
    return (callback: (tx: TransactionSql) => Promise<unknown>) => target.begin(async tx => {
      const result = await callback(tx);
      if (failCommit) {
        failCommit = false;
        rejectCommit();
      }
      return result;
    });
  } });
  const markUnknown = vi.fn(async () => {
    failCommit = true;
    throw new Error("Transient ledger error");
  });
  const { a, sent } = workers(input => {
    if (failure === "first unknown writeback") throw new OpeningProviderError("PROVIDER_TIMEOUT", "Provider timed out");
    failCommit = true;
    return providerResponse(input);
  }, 1, undefined, { sql: workerSql, ...(failure === "first unknown writeback" ? { markUnknown } : {}) });

  await expect(a.run(jobId)).resolves.toBe(true);
  expect(rejectCommit).toHaveBeenCalledOnce();
  expect(sent).toHaveBeenCalledOnce();
  if (failure === "first unknown writeback") {
    expect(markUnknown).toHaveBeenCalledOnce();
    expect(await a.jobs.get(scope, jobId)).toMatchObject({ result: { error: "Step execution was interrupted." } });
  }
  expect(await repo().getRunSnapshot(scope, run.id)).toMatchObject({
    status: "outcome_unknown", steps: [{ state: "outcome_unknown", result: { outcomeUnknownNotice: expect.any(String) } }],
  });
  expect(await sql`SELECT state,outcome_unknown_at FROM opening_budget_reservations WHERE workspace_id=${scope.workspaceId}
    AND request_id=${`agent-step:${jobId}`}`).toEqual([{ state: "reserved", outcome_unknown_at: expect.any(Date) }]);
});

it.each(["missing usage", "timeout"] as const)("keeps unknown cost after a privacy epoch change (%s)", async kind => {
  const { run, scope, sql } = await seed(["cited_answer"], { study: true });
  const { a } = workers(async input => {
    await sql`UPDATE workspaces SET privacy_epoch=privacy_epoch+1 WHERE id=${scope.workspaceId}`;
    if (kind === "timeout") throw new OpeningProviderError("PROVIDER_TIMEOUT", "Provider timed out");
    return providerResponse(input);
  }, kind === "missing usage" ? null : 1);
  await a.run(stepId(run, "cited_answer"));
  expect((await repo().getRunSnapshot(scope, run.id))).toMatchObject({
    status: "outcome_unknown", steps: [{ state: "outcome_unknown", result: { outcomeUnknownNotice: expect.any(String), citations: [] } }],
  });
});

it("only sends and cites public PDF passages", async () => {
  const { run, sourceId, scope, sql } = await seed(["cited_answer"], { source: true });
  await sql`UPDATE opening_source_chunks SET page=1 WHERE source_id=${sourceId!}`;
  await sql`INSERT INTO opening_source_chunks(source_id,source_version,page,text) VALUES
    (${sourceId!},1,2,'Answer Key: PRIVATE ANSWERS'),(${sourceId!},1,3,'UNSETTLED CONTINUATION')`;
  await sql`INSERT INTO opening_pdf_parse_segments(workspace_id,source_id,source_version,parser_profile,page_start,page_end,state,pages)
    VALUES(${scope.workspaceId},${sourceId!},1,'pdf-publication-page-seal-v1',3,3,'ready',
      ${sql.json([{ page: 3, text: "", imagePath: null, publicationSealUnknown: true, publicationSealCommitted: false }])})`;
  const { a, sent } = workers();
  await a.run(stepId(run, "cited_answer"));
  expect(sent).toHaveBeenCalledOnce();
  expect(JSON.parse(sent.mock.calls[0]![0].text).passages).toEqual([expect.objectContaining({ page: 1, text: "A page-level reference." })]);
  expect((await repo().getRunSnapshot(scope, run.id)).steps[0]?.result?.citations)
    .toEqual([expect.objectContaining({ page: 1, sourceId, sourceVersion: 1 })]);
});

it.each(["before send", "before writeback"] as const)("rejects a same-version chunk replacement %s", async phase => {
  const { run, sourceId, scope, sql } = await seed(["cited_answer"], { source: true });
  const replace = async () => {
    await sql.begin(async tx => {
      await tx`DELETE FROM opening_source_chunks WHERE source_id=${sourceId!} AND source_version=1`;
      await tx`INSERT INTO opening_source_chunks(source_id,source_version,page,text) VALUES(${sourceId!},1,7,'New passage')`;
    });
  };
  const { a, sent } = workers(async input => {
    if (phase === "before writeback") await replace();
    return providerResponse(input);
  }, 1, phase === "before send" ? replace : undefined);
  await a.run(stepId(run, "cited_answer"));
  expect(sent).toHaveBeenCalledTimes(phase === "before send" ? 0 : 1);
  expect((await repo().getRunSnapshot(scope, run.id)).steps[0]).toMatchObject({
    state: "failed", result: { summaryText: "Selected material is unavailable for this step or has changed.", citations: [] },
  });
});

it("does not start the provider when the claim expires waiting for a source lock", async () => {
  const { run, sourceId, sql } = await seed(["cited_answer"], { source: true });
  const session = openRaceSession();
  const resolving = Promise.withResolvers<void>(), authorize = Promise.withResolvers<void>();
  const { a, sent } = workers(providerResponse, 1, async () => {
    resolving.resolve();
    await authorize.promise;
  }, { sql: session.sql });
  let running: ReturnType<typeof a.handler> | undefined;
  try {
    await session.ready;
    const claim = (await a.jobs.claim(stepId(run, "cited_answer")))!;
    running = track(a.handler(claim));
    await Promise.race([resolving.promise, running.then(() => { throw new Error("Handler never reached model resolution"); })]);
    await sql.begin(async tx => {
      await tx`SELECT id FROM opening_sources WHERE id=${sourceId!} FOR UPDATE`;
      const [blocker] = await tx`SELECT pg_backend_pid() AS pid`;
      const [lease] = await other`UPDATE opening_jobs SET updated_at=clock_timestamp()-interval '4 minutes 56 seconds'
        WHERE id=${claim.id} RETURNING (updated_at + interval '5 minutes')::text AS expires_at`;
      authorize.resolve();
      await waitUntilBlocked(other, session.pid, blocker!.pid, "agent-step send authorization", /opening_sources/u);
      expect(await other`SELECT ${lease!.expires_at}::timestamptz > clock_timestamp() AS current`).toEqual([{ current: true }]);
      await tx`SELECT pg_sleep_until(${lease!.expires_at}::timestamptz + interval '1 millisecond')`;
    });
    await expect(running).resolves.toEqual({ committed: false, reason: "stale_claim" });
    expect(sent).not.toHaveBeenCalled();
    expect(await sql`SELECT state,release_reason FROM opening_budget_reservations WHERE request_id=${`agent-step:${claim.id}`}`)
      .toEqual([{ state: "released", release_reason: "not_sent" }]);
  } finally {
    authorize.resolve();
    await Promise.allSettled([running]);
    await session.sql.end({ timeout: 5 });
  }
}, 14_000);

it.each(["candidate_cards", "cited_answer"] as const)("records missing provider usage before writing %s effects", async kind => {
  const { run, scope, sql } = await seed([kind], { study: true });
  const { a, sent } = workers(providerResponse, null);
  await a.run(stepId(run, kind));
  expect(sent).toHaveBeenCalledOnce();
  const current = await repo().getRunSnapshot(scope, run.id);
  expect(current.status).toBe("outcome_unknown");
  expect(current.steps[0]).toMatchObject({ state: "outcome_unknown", result: { outcomeUnknownNotice: expect.any(String) } });
  expect(await sql`SELECT state FROM opening_jobs WHERE id=${stepId(run, kind)}`).toEqual([{ state: "outcome_unknown" }]);
  expect(await sql`SELECT id FROM opening_assistant_proposals WHERE workspace_id=${scope.workspaceId}`).toHaveLength(0);
  expect(await sql`SELECT id FROM opening_help_exposures WHERE workspace_id=${scope.workspaceId}`).toHaveLength(0);
});

it.each(["before send", "before writeback"] as const)("rechecks course purpose %s", async phase => {
  const { run, sourceId, scope, sql } = await seed(["candidate_cards"], { study: true });
  const restrict = async () => {
    await sql`UPDATE course_asset_memberships SET purpose='mock_exam' WHERE workspace_id=${scope.workspaceId} AND asset_id=${sourceId!}`;
  };
  const { a, sent } = workers(async input => {
    if (phase === "before writeback") await restrict();
    return providerResponse(input);
  }, 1, phase === "before send" ? restrict : undefined);
  await a.run(stepId(run, "candidate_cards"));
  expect(sent).toHaveBeenCalledTimes(phase === "before send" ? 0 : 1);
  expect((await repo().getRunSnapshot(scope, run.id)).steps[0]).toMatchObject({
    state: "failed", result: { summaryText: "Selected material is unavailable for this step or has changed.", proposalIds: [] },
  });
  expect(await sql`SELECT id FROM opening_assistant_proposals WHERE workspace_id=${scope.workspaceId}`).toHaveLength(0);
});

it.each(["notification", "sweep"] as const)("wakes a completed run after all deferred sources become ready via %s", async wake => {
  const { run, sourceId, scope, sql } = await seed([], { source: true, delayed: true,
    goalText: "Show my courses, draft a sprint, make a quiz and flashcards, and answer with citations" });
  const second = randomUUID();
  await sql`INSERT INTO opening_sources(id,workspace_id,name,mime,bytes,sha256,version,upload_state,parse_state)
    VALUES(${second},${scope.workspaceId},'Second lesson','application/pdf',1,${"1".repeat(64)},1,'uploaded','running')`;
  await sql`UPDATE agent_runs SET context_json=jsonb_set(context_json,'{sourceIds}',${sql.json([sourceId!, second])}) WHERE id=${run.id}`;
  const steps = planSuperAgentSteps({ goalText: run.goalSummary,
    sourceIds: [sourceId!, second], sourceStates: { [sourceId!]: "running", [second]: "running" } });
  const queued = (await repo().enqueueStepsForRevision(scope, { runId: run.id, expectedRevision: 1, steps })).run;
  await workers().a.run(stepId(queued, "system_query"));
  expect((await repo().getRunSnapshot(scope, run.id)).status).toBe("completed");
  const reconcile = (readyId: string) => wake === "sweep" ? reconcileDeferredReadyAgentRuns(sql)
    : reconcileAgentRunsForReadySource(sql, scope, { sourceId: readyId });
  await sql`UPDATE opening_sources SET parse_state='ready' WHERE id=${sourceId!}`;
  await reconcile(sourceId!);
  expect((await repo().getRunSnapshot(scope, run.id)).steps).toHaveLength(1);
  if (wake === "sweep") await sql`UPDATE agent_runs SET updated_at=now()-interval '72 hours' WHERE id=${run.id}`;
  await sql`UPDATE opening_sources SET parse_state='ready' WHERE id=${second}`;
  await reconcile(second);
  const resumed = await repo().getRunSnapshot(scope, run.id);
  expect(resumed.status).toBe("running");
  expect(resumed.steps).toHaveLength(5);
  expect(resumed.steps.find(step => step.stepKind === "system_query")?.state).toBe("succeeded");
  expect(resumed.steps.find(step => step.stepKind === "cited_answer")?.state).toBe("queued");
});

it("refreshes missing learning records inside the multi-step worker", async () => {
  const queryText = "我的作答核验了吗";
  const { run, scope, sql } = await seed([], { study: true, goalText: queryText });
  await sql`DELETE FROM opening_learning_eligibility WHERE workspace_id=${scope.workspaceId}`;
  const queued = (await repo().enqueueStepsForRevision(scope, { runId: run.id, expectedRevision: 1,
    steps: [{ stepKey: "check", stepKind: "system_query", title: "Study records", stepInput: { queryText } }] })).run;
  await workers().a.run(stepId(queued, "system_query"));
  const step = (await repo().getRunSnapshot(scope, run.id)).steps[0]!;
  expect(step.state).toBe("succeeded");
  expect(step.result?.summaryText).toContain("核验正确未知");
  expect(await sql`SELECT 1 FROM opening_learning_eligibility WHERE workspace_id=${scope.workspaceId}`).toHaveLength(1);
});

it("keeps an explicitly completed system query closed when its attached source is ready", async () => {
  const { run, sourceId, scope, sql } = await seed([], { source: true });
  const steps: AgentStepInput[] = [{ stepKey: "system-query", stepKind: "system_query", title: "Study records",
    stepInput: { queryText: "Show my courses" } }];
  const queued = (await repo().enqueueStepsForRevision(scope, { runId: run.id, expectedRevision: 1, steps })).run;
  await workers().a.run(stepId(queued, "system_query"));
  const completed = await repo().getRunSnapshot(scope, run.id);
  expect(completed.status).toBe("completed");
  await reconcileAgentRunsForReadySource(sql, scope, { sourceId: sourceId! });
  expect(await repo().getRunSnapshot(scope, run.id)).toEqual(completed);
  await reconcileDeferredReadyAgentRuns(sql);
  expect(await repo().getRunSnapshot(scope, run.id)).toEqual(completed);
});

it("does not wake an earlier revision's deferred quiz after steering to study records", async () => {
  const { run, sourceId, scope, sql } = await seed([], { source: true, delayed: true, goalText: "Make a quiz" });
  await sql`UPDATE agent_runs SET context_json=context_json || ${sql.json({ deferredKinds: ["blind_quiz"], deferredRevision: 1 })} WHERE id=${run.id}`;
  const instruction = "Show my courses";
  const { run: steered } = await repo().steerRun(scope, { runId: run.id, expectedRevision: 1, instruction,
    steps: planSuperAgentSteps({ goalText: instruction }) });
  await workers().a.run(stepId(steered, "system_query"));
  const completed = await repo().getRunSnapshot(scope, run.id);
  expect(completed).toMatchObject({ revision: 2, status: "completed", steps: [{ stepKind: "system_query", state: "succeeded" }] });
  await sql`UPDATE opening_sources SET parse_state='ready' WHERE id=${sourceId!}`;
  await reconcileAgentRunsForReadySource(sql, scope, { sourceId: sourceId! });
  expect(await repo().getRunSnapshot(scope, run.id)).toEqual(completed);
  await reconcileDeferredReadyAgentRuns(sql);
  expect(await repo().getRunSnapshot(scope, run.id)).toEqual(completed);
});

it("uses the recorded deferred kinds instead of inferring steps from the goal summary", async () => {
  const { run, scope, sql } = await seed([], { source: true });
  const steps = planSuperAgentSteps({ goalText: "Show my courses" });
  const queued = (await repo().enqueueStepsForRevision(scope, { runId: run.id, expectedRevision: 1, steps })).run;
  await workers().a.run(stepId(queued, "system_query"));
  await sql`UPDATE agent_runs SET context_json=context_json || ${sql.json({ deferredKinds: ["blind_quiz"], deferredRevision: 1 })} WHERE id=${run.id}`;
  await reconcileDeferredReadyAgentRuns(sql);
  expect((await repo().getRunSnapshot(scope, run.id)).steps.map(step => step.stepKind).sort())
    .toEqual(["blind_quiz", "system_query"]);
});

it("paginates past a deferred run with no source steps to enqueue", async () => {
  const { run: noOp, scope, sql } = await seed([], { source: true, goalText: "Show my courses" });
  const { run } = await seed([], { source: true, goalText: "Make a quiz" });
  // The sweep is global and other fixtures may still have deferred runs.
  // Put both rows first, one microsecond apart within the same millisecond.
  await sql`UPDATE agent_runs SET created_at=(SELECT date_trunc('milliseconds',min(created_at)) FROM agent_runs)
    - interval '1 second' + CASE WHEN id=${noOp.id} THEN interval '101 microseconds' ELSE interval '102 microseconds' END
    WHERE id IN (${noOp.id},${run.id})`;
  await reconcileDeferredReadyAgentRuns(sql, { limit: 1 });
  expect((await repo().getRunSnapshot(scope, run.id)).steps).toHaveLength(0);
  await reconcileDeferredReadyAgentRuns(sql, { limit: 1 });
  expect((await repo().getRunSnapshot(scope, run.id)).steps.map(step => step.stepKind)).toEqual(["blind_quiz"]);
  expect((await repo().getRunSnapshot(scope, noOp.id)).steps).toHaveLength(0);
});

it("leaves a completed explicit source step alone after a reparse", async () => {
  const { run, sourceId, scope, sql } = await seed(["blind_quiz"], { source: true });
  await workers().a.run(stepId(run, "blind_quiz"));
  const completed = await repo().getRunSnapshot(scope, run.id);
  expect(completed.status).toBe("completed");
  await sql`UPDATE opening_sources SET parse_state='running' WHERE id=${sourceId!}`;
  await sql`UPDATE opening_sources SET parse_state='ready' WHERE id=${sourceId!}`;
  await reconcileAgentRunsForReadySource(sql, scope, { sourceId: sourceId! });
  expect(await repo().getRunSnapshot(scope, run.id)).toEqual(completed);
});

it.each(["notification", "sweep"] as const)("preserves deferred kind suggestions through the %s", async wake => {
  const goalText = `${"Help with this material. ".repeat(90)}Focus on the second rule.`;
  const { run, sourceId, scope, sql } = await seed([], { source: true, delayed: true, goalText });
  await sql`UPDATE agent_runs SET context_json=context_json || ${sql.json({ suggestedKinds: ["blind_quiz"], sourceIds: [sourceId!.toUpperCase()] })}
    WHERE id=${run.id}`;
  const reconcile = () => wake === "sweep" ? reconcileDeferredReadyAgentRuns(sql)
    : reconcileAgentRunsForReadySource(sql, scope, { sourceId: sourceId! });
  await reconcile();
  expect((await repo().getRunSnapshot(scope, run.id)).steps).toHaveLength(0);
  await sql`UPDATE opening_sources SET parse_state='ready' WHERE id=${sourceId!}`;
  await reconcile();
  const [step] = (await repo().getRunSnapshot(scope, run.id)).steps;
  expect(step?.stepKind).toBe("blind_quiz");
  expect(await createOpeningJobRepository(sql).get(scope, step!.jobId)).toMatchObject({ payload: { goalText, sourceIds: [sourceId] } });
});

it("retries the readiness notification against the revision committed by a concurrent steer", async () => {
  const { run, sourceId, scope, sql } = await seed([], { source: true });
  const session = openRaceSession();
  let waking: Promise<void> | undefined;
  try {
    await session.ready;
    await sql.begin(async tx => {
      await lockWorkspaceLearningHistory(tx, scope);
      const [blocker] = await tx`SELECT pg_backend_pid() AS pid`;
      waking = track(reconcileAgentRunsForReadySource(session.sql, scope, { sourceId: sourceId! }));
      await waitUntilBlocked(other, session.pid, blocker!.pid, "ready-source fan-out", /opening_workspace_history_revisions/u);
      await createOpeningAgentRunRepository(transactionClient(tx)).steerRun(scope,
        { runId: run.id, expectedRevision: 1, instruction: "Only make a quiz" });
    });
    await waking;
    const steered = await repo().getRunSnapshot(scope, run.id);
    expect(steered.revision).toBe(2);
    expect(steered.steps.map(step => step.stepKind)).toEqual(["blind_quiz"]);
  } finally { await session.sql.end({ timeout: 5 }); }
}, 12_000);

it.each([true, false])("rejects mock-exam sources before sending with a course binding of %s", async withCourse => {
  const { run, sourceId, scope, sql } = await seed(["cited_answer"], { study: true });
  await sql`UPDATE course_asset_memberships SET purpose='mock_exam' WHERE workspace_id=${scope.workspaceId} AND asset_id=${sourceId!}`;
  if (!withCourse) await sql`UPDATE agent_runs SET course_id=NULL WHERE id=${run.id}`;
  const jobId = stepId(run, "cited_answer");
  await sql`UPDATE opening_jobs SET payload=payload-'contextAnchor'-'mode' WHERE id=${jobId}`;
  const { a, sent } = workers();
  await a.run(jobId);
  expect(sent).not.toHaveBeenCalled();
  const current = await repo().getRunSnapshot(scope, run.id);
  expect(current.status).toBe("failed");
  expect(current.steps[0]).toMatchObject({ state: "failed", result: { citations: [], proposalIds: [] } });
});

it("answers a system query from the scoped record authority without using a model", async () => {
  const { run, sourceId, scope, sql } = await seed([], { study: true });
  await sql`UPDATE courses SET title='Scope Course' WHERE id=${run.courseId}`;
  await sql`UPDATE opening_sources SET processing_policy='read_only' WHERE id=${sourceId!}`;
  const steps = planSuperAgentSteps({ goalText: "Show my courses", courseId: run.courseId }).map(step => ({
    ...step, stepInput: { ...step.stepInput, sourceIds: [sourceId!], mode: "hint",
      contextAnchor: { purpose: "learning_help", courseId: run.courseId, sourceId: sourceId!, sourceVersion: 1 } },
  }));
  const queued = (await repo().enqueueStepsForRevision(scope, { runId: run.id, expectedRevision: 1, steps })).run;
  const { a, sent } = workers();
  await expect(a.run(stepId(queued, "system_query"))).resolves.toBe(true);
  const completed = await repo().getRunSnapshot(scope, run.id);
  expect(completed.status).toBe("completed");
  expect(completed.steps[0]?.result?.summaryText).toContain("Scope Course");
  expect(sent).not.toHaveBeenCalled();
});

it.each(["notification", "sweep"] as const)("preserves recorded deferred kinds on a 0-job waiting run via %s", async wake => {
  const { run, sourceId, scope, sql } = await seed([], {
    source: true, delayed: true, goalText: "Draft a sprint and make a quiz",
  });
  await sql`UPDATE agent_runs
    SET context_json=context_json || ${sql.json({ deferredKinds: ["blind_quiz"], deferredRevision: 1 })}
    WHERE id=${run.id}`;
  expect((await repo().getRunSnapshot(scope, run.id)).steps).toHaveLength(0);
  const reconcile = () => wake === "sweep" ? reconcileDeferredReadyAgentRuns(sql)
    : reconcileAgentRunsForReadySource(sql, scope, { sourceId: sourceId! });
  await reconcile();
  expect((await repo().getRunSnapshot(scope, run.id)).steps).toHaveLength(0);
  await sql`UPDATE opening_sources SET parse_state='ready' WHERE id=${sourceId!}`;
  await reconcile();
  expect((await repo().getRunSnapshot(scope, run.id)).steps.map(step => step.stepKind)).toEqual(["blind_quiz"]);
});

it("accepts uppercase contextAnchor UUIDs for course membership and chunk selection", async () => {
  const { run, sourceId, scope, sql } = await seed(["cited_answer"], { study: true });
  const anchoredChunkId = `a${randomUUID().slice(1)}`;
  await sql`INSERT INTO opening_source_chunks(id,source_id,source_version,page,text) VALUES
    (${anchoredChunkId},${sourceId!},1,2,'Anchored page two passage.'),
    (${randomUUID()},${sourceId!},1,3,'Other page three passage.')`;
  const jobId = stepId(run, "cited_answer");
  await sql`UPDATE opening_jobs SET payload=jsonb_set(payload,'{contextAnchor}',${sql.json({
    purpose: "learning_help",
    courseId: run.courseId!.toUpperCase(),
    sourceId: sourceId!.toUpperCase(),
    page: 2,
    chunkId: anchoredChunkId.toUpperCase(),
  })}) WHERE id=${jobId}`;
  const { a, sent } = workers();
  await a.run(jobId);
  expect(sent).toHaveBeenCalledOnce();
  expect(JSON.parse(sent.mock.calls[0]![0].text).passages).toEqual([
    expect.objectContaining({ id: anchoredChunkId, page: 2, text: "Anchored page two passage." }),
  ]);
  const completed = await repo().getRunSnapshot(scope, run.id);
  expect(completed.status).toBe("completed");
  expect(completed.steps[0]?.result?.citations).toEqual([
    expect.objectContaining({ sourceId, sourceVersion: 1, page: 2 }),
  ]);
});
