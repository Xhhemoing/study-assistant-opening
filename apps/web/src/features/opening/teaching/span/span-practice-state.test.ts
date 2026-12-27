// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { LearningAttempt, LearningObservation, SpanHintLevel, StudySessionIntent } from "@aistudy/contracts";
import { createSpanStudySession } from "../../study-session/adapters/span";
import { primaryAction } from "../../study-session/model";
import { practiceScope } from "../../learning/practice-draft";
import { emptyPracticeDraft, readPracticeDraft, writePracticeDraft } from "../../learning/practice-draft-storage";
import { spanPracticeScope, spanScaffoldPolicyFromObservations, spanStartsWithHint } from "./span-practice";
import type { SpanLessonDetails } from "./span-session-client";

const mocks = vi.hoisted(() => ({ read: vi.fn(), getAttemptContext: vi.fn(), createAttempt: vi.fn(), submitAttempt: vi.fn(), ack: vi.fn(), haptic: vi.fn() }));
vi.mock("../../design/haptics", () => ({ successfulInteractionHaptic: mocks.haptic }));
vi.mock("../../client/learning-client", () => ({ createOpeningLearningClient: () => mocks }));
vi.mock("../../assistant/study-exposure-ack", () => ({ acknowledgeStudyExposure: mocks.ack }));
vi.mock("../../learning/practice-draft", async original => ({ ...await original<typeof import("../../learning/practice-draft")>(), readPracticeRecord: mocks.read }));
import { getSpanProblem, nextLearningStep } from "@aistudy/domain";
import { spanLessonDetailsSchema } from "./span-session-client";
import { createSpanLessonSessionService } from "./lesson-session-service";
import type { Sql } from "postgres";
const recovery = vi.hoisted(() => ({ get: vi.fn(), agendaGet: vi.fn(), list: vi.fn(), deliver: vi.fn(), assertAccess: vi.fn() }));
vi.mock("@aistudy/database", async original => ({
  ...await original<typeof import("@aistudy/database")>(),
  createOpeningPlansRepository: () => ({ listTasks: async () => [] }),
  createOpeningSpanSessionRepository: () => ({ get: recovery.get, deliveredHintLevels: async () => ({}) }),
  createOpeningLearningAgendaRepository: () => ({ get: recovery.agendaGet }),
  createOpeningLearningDecisionsRepository: () => ({ list: recovery.list }),
  createOpeningLearningAttemptRepository: () => ({ listByActivity: async () => [], assertAccess: recovery.assertAccess }),
  createOpeningStudyExposureRepository: () => ({ deliver: recovery.deliver }),
  readOpeningSpanRepair: async () => null,
  readOpeningSpanPrerequisiteRepair: async () => null,
  readOpeningSpanCourseBinding: async () => null,
  readOpeningCourseObservationHeads: async () => [],
  createOpeningStudyIntentRepository: () => ({ latest: async () => null }),
  readOpeningSpanTutorOriginChange: async () => undefined,
}));
import { createSpanHintService } from "./hint-service";
const id = "11111111-1111-4111-8111-111111111111";
const attempt: LearningAttempt = { id, workspaceId: id, sessionId: id, courseId: id, skillLabel: "span", problemId: id, itemVersionId: id,
  requirementKey: null, historyRevision: 0, sourceIds: [id], sourceVersions: { [id]: 1 }, startedAt: "2026-10-21T00:00:00Z", submittedAt: null, observationId: null, spanExercise: getSpanProblem("span-independent-3d")! };
const record = { id, answer: JSON.stringify({ membership: "in_span" }), assistance: "hinted" } as LearningObservation;
function response(level: SpanHintLevel) {
  return Response.json({ attemptId: id, level, text: `server hint ${level}`, exposureReceipt: { id, releaseKey: level === 4 ? `span-feedback:${id}` : `span-hint-v1:${id}:${level}`,
    contextAnchor: { attemptId: id, itemVersionId: id, courseId: id, purpose: level === 4 ? "history_solution" : "learning_help" }, origin: level === 4 ? "history_solution" : "assistant", supportDomain: level === 4 ? "unknown" : "math",
    generatedAt: "2026-10-21T00:00:00Z", releasedAt: "2026-10-21T00:00:00Z", acknowledgedAt: null, historyRevision: level } });
}

const intent: StudySessionIntent = { purpose: "self_study", timeBudgetMinutes: 15, language: "zh", pace: "normal", continuous: true, selfReportedFatigue: "unknown" };
function lesson(moveId = "self-independent"): SpanLessonDetails {
  return { session: { activityId: crypto.randomUUID(), sessionId: id, courseId: id, sourceIds: [id], intent: { ...intent }, moveId, status: "active", revision: 2, retestId: null,
    createdAt: attempt.startedAt, updatedAt: attempt.startedAt }, attempts: [], observations: [], hintLevels: {}, assistance: {}, intentEvent: null };
}
const open = (details: SpanLessonDetails) => createSpanStudySession(details, vi.fn());
function storageKey(details: SpanLessonDetails, problem = attempt.spanExercise!.id, event?: string) {
  return spanPracticeScope(id, undefined, event, details.session!.activityId, problem);
}
function draft(details: SpanLessonDetails, problem?: string) {
  return readPracticeDraft(storageKey(details, problem), sessionStorage)!;
}
const faded = { ...attempt, spanExercise: getSpanProblem("span-faded-3d")! };
beforeEach(() => {
  sessionStorage.clear(); vi.resetAllMocks();
  mocks.read.mockResolvedValue({ observation: null, deliveredAssistance: "none" });
  mocks.createAttempt.mockResolvedValue(attempt); mocks.submitAttempt.mockResolvedValue(record);
  mocks.getAttemptContext.mockResolvedValue({ attempt }); mocks.ack.mockResolvedValue(undefined);
  vi.stubGlobal("fetch", vi.fn(async (url, init) => String(url).endsWith("/hint")
    ? response(JSON.parse(String(init?.body)).level)
    : Response.json({ activityDecision: { id, reasonCodes: [], dataAsOf: attempt.startedAt } })));
});
afterEach(() => vi.unstubAllGlobals());

it.each(["consolidate", undefined] as const)("faded practice respects phase %s before help and records explicitly requested help", async learningPhase => {
  const details = lesson("self-faded"); details.session!.intent.learningPhase = learningPhase;
  mocks.createAttempt.mockResolvedValue(faded);
  const port = open(details); const view = await port.load();
  expect(view.help.hints).toHaveLength(learningPhase ? 0 : 1);
  expect(fetch).toHaveBeenCalledTimes(learningPhase ? 1 : 2);
  expect(mocks.ack).toHaveBeenCalledTimes(learningPhase ? 0 : 1);
  expect(draft(details, faded.spanExercise.id).fields.assistance).toBe(learningPhase ? "independent" : "hinted");
  if (learningPhase) {
    expect((await port.help()).help.hints).toHaveLength(1);
    expect(mocks.ack).toHaveBeenCalledOnce();
    expect(draft(details, faded.spanExercise.id).fields).toMatchObject({ assistance: "hinted", deliveredAssistance: "hinted" });
  }
});
it.each(["explicit", "automatic"] as const)("starts a fresh %s consolidation draft without prefilled help", async source => {
  const details = lesson("self-faded");
  if (source === "explicit") details.session!.intent.learningPhase = "consolidate";
  details.executionPhase = { phase: "consolidate", source };
  mocks.createAttempt.mockResolvedValue(faded);
  expect((await open(details).load()).help.hints).toEqual([]);
  expect(draft(details, faded.spanExercise.id).fields.assistance).toBe("independent");
});
it("restores the executed automatic policy through the lesson into real practice and delivers help only on request", async () => {
  const decision = nextLearningStep({ observations: [{ id, usableForCurrentVersion: "yes", verifiedCorrect: "yes", assistance: "hinted", independentAttempt: "no" }], status: "observed_assisted", wantsFullExplanation: false, dueRetest: false });
  expect(decision).toMatchObject({ phase: "consolidate", phaseSource: "automatic", activityKind: "reduced_help_practice" });
  const session = { activityId: id, sessionId: id, courseId: id, sourceIds: [id], intent, moveId: "self-faded", status: "active", revision: 2, retestId: null, createdAt: attempt.startedAt, updatedAt: attempt.startedAt };
  recovery.get.mockResolvedValue(session);
  recovery.agendaGet.mockResolvedValue(null);
  recovery.list.mockResolvedValue([{ policyVersion: "span-teaching-v2" }, { policyVersion: "next-learning-step-2/span-tutor-execution-2", intentVersion: JSON.stringify({ ruleDecision: decision, execution: { kind: "create", moveId: "self-faded" } }) }]);
  const details = spanLessonDetailsSchema.parse(await createSpanLessonSessionService({} as Sql).read({ workspaceId: id, ownerUserId: id }, id, id));
  expect(recovery.agendaGet).toHaveBeenCalledExactlyOnceWith({ workspaceId: id, ownerUserId: id }, id, id);
  expect(details.session!.intent).not.toHaveProperty("learningPhase");
  expect(details.executionPhase).toEqual({ phase: "consolidate", source: "automatic" });
  mocks.createAttempt.mockResolvedValue(faded);
  recovery.assertAccess.mockResolvedValue(faded);
  recovery.deliver.mockImplementation(async (_scope, value) => (await response(value.hintStage).json()).exposureReceipt);
  vi.mocked(fetch).mockImplementation(async (url, init) => String(url).endsWith("/hint") ? Response.json(await createSpanHintService({} as Sql).read({ workspaceId: id, ownerUserId: id }, JSON.parse(String(init?.body)))) : Response.json({ activityDecision: { id, reasonCodes: [], dataAsOf: attempt.startedAt } }));
  const port = open(details);
  expect((await port.load()).help.level).toBe("none");
  expect(draft(details, faded.spanExercise.id).fields.assistance).toBe("independent");
  expect(fetch).toHaveBeenCalledTimes(1); expect(recovery.deliver).not.toHaveBeenCalled(); expect(mocks.ack).not.toHaveBeenCalled();
  await port.help();
  expect(recovery.deliver).toHaveBeenCalledWith({ workspaceId: id, ownerUserId: id }, expect.objectContaining({ kind: "hint", level: "hinted", supportDomain: "math", hintStage: 1 }));
  expect(draft(details, faded.spanExercise.id).fields).toMatchObject({ assistance: "hinted", deliveredAssistance: "hinted" });
  expect(mocks.ack).toHaveBeenCalledOnce();
  expect(() => port.setAssistance!("independent")).toThrow("提示");
});

it("retains the answer and current level on failed delivery, then records only the accepted hint", async () => {
  const details = lesson(), port = open(details);
  expect((await port.load()).help.next?.label).toBe("方向提示");
  port.edit({ membership: "in_span" });
  const first = draft(details).fields.answer;
  vi.mocked(fetch).mockRejectedValueOnce(new Error("offline"));
  await expect(port.help()).rejects.toThrow();
  expect(draft(details).fields).toMatchObject({ assistance: "independent", answer: first }); expect(mocks.ack).not.toHaveBeenCalled();
  const help = (await port.help()).help;
  expect(help.hints.map(hint => hint.text)).toEqual(["server hint 1"]); expect(help.next?.label).toBe("定义提醒");
  expect(draft(details).fields).toMatchObject({ assistance: "hinted", answer: first });
  expect(mocks.ack).toHaveBeenCalledOnce(); expect(mocks.haptic).not.toHaveBeenCalled(); expect(fetch).toHaveBeenCalledTimes(3);
});
it("keeps full demonstration disabled until the durable original is read and preserves that original", async () => {
  const details = lesson(), port = open(details); await port.load();
  port.edit({ membership: "in_span" });
  await port.help(); await port.help();
  expect((await port.help()).help.blockedReason).toContain("先提交");
  const calls = vi.mocked(fetch).mock.calls.length; await port.help(); expect(fetch).toHaveBeenCalledTimes(calls);
  mocks.read.mockResolvedValue({ observation: record, deliveredAssistance: "hinted" });
  expect((await port.primary()).help.next?.label).toBe("完整示范");
  expect((await port.help()).help.next).toBeNull();
  expect(draft(details).fields.deliveredAssistance).toBe("revealed");
  expect(port.currentWork()?.record).toBe(record);
  expect(record.assistance).toBe("hinted"); expect(mocks.submitAttempt).toHaveBeenCalledOnce(); expect(mocks.haptic).toHaveBeenCalledOnce();
});
it("restores the original sealed answer and only the exact previously released hint levels", async () => {
  const source = crypto.randomUUID(), details = lesson();
  details.session!.sourceIds.push(source); details.attempts = [{ ...attempt, sourceIds: [source] }]; details.hintLevels[id] = [2];
  mocks.read.mockResolvedValue({ observation: record, originalObservation: { ...record, answer: "sealed first answer" }, deliveredAssistance: "hinted" });
  const port = open(details); const view = await port.load();
  expect(mocks.createAttempt).not.toHaveBeenCalled(); expect(mocks.submitAttempt).not.toHaveBeenCalled();
  expect(port.currentWork()?.record).toBe(record);
  expect(view.help.hints.map(hint => hint.label)).toEqual(["定义提醒"]); expect(view.help.next?.label).toBe("第一步");
  expect(vi.mocked(fetch).mock.calls.map(call => JSON.parse(String(call[1]?.body)))).toEqual([{ attemptId: id, level: 2 }]);
  expect(draft(details).attemptId).toBe(id); expect(draft(details).fields).toMatchObject({ sourceId: source, deliveredAssistance: "hinted" });
  expect(view.answerSummary).toBe("sealed first answer"); expect(mocks.haptic).not.toHaveBeenCalled();
});
it.each(["teaching", "validation", "retest"])("restores only reserved %s identities into reserved:auto", async purpose => {
  const details = lesson("self_study-reserved");
  const restored = { ...attempt, spanExercise: { ...attempt.spanExercise!, id: `span-reserved-generated-${purpose}-independent-2d-1729-0` } };
  details.attempts = [restored];
  const port = open(details);
  if (purpose === "teaching") {
    vi.mocked(fetch).mockResolvedValueOnce(Response.json({ error: { message: "未发放" } }, { status: 409 }));
    expect((await port.load()).blocked).toBe("未发放");
    expect(mocks.read).not.toHaveBeenCalled(); expect(draft(details, "reserved:auto").attemptId).toBeNull();
  } else {
    await port.load(); expect(mocks.read).toHaveBeenCalledOnce(); expect(draft(details, "reserved:auto").attemptId).toBe(restored.id);
    expect(fetch).not.toHaveBeenCalled();
  }
});
it.each([false, true])("recovers the exact restored attempt with an existing durable start (sealed=%s)", async sealed => {
  const details = lesson();
  const saved = emptyPracticeDraft(storageKey(details), { sourceId: id, skillLabel: "线性组合与 span", assistance: "independent", spanProblemId: attempt.spanExercise!.id, answer: "saved learner answer" });
  saved.start = { clientKey: `original-start:${id}`, sessionId: id,
    sessionInput: { courseId: id, activityId: details.session!.activityId, sourceIds: [id], skillLabel: "线性组合与 span" }, createInput: { sessionId: id, clientKey: `original-start:${id}`, spanExercise: { sourceId: id, problemId: attempt.spanExercise!.id, version: 1 } } };
  saved.attemptId = id;
  if (sealed) saved.submission = { attemptId: id, input: { clientKey: `original-submit:${id}`, answer: saved.fields.answer, assistance: "independent", outcome: "unverified", verdictSource: "self_report" } };
  expect(writePracticeDraft(saved, sessionStorage)).toBe(true);
  if (sealed) {
    const invalid = structuredClone(saved);
    invalid.submission!.input.answer = "not the saved answer";
    expect(writePracticeDraft(invalid, sessionStorage)).toBe(false);
    expect(writePracticeDraft(saved, sessionStorage)).toBe(true);
  }
  const port = open(details); expect((await port.load()).sealed).toBe(sealed);
  expect(mocks.read).toHaveBeenCalledExactlyOnceWith(mocks, id, attempt, null);
  expect(port.currentWork()?.attempt).toBe(attempt);
  expect(mocks.createAttempt).not.toHaveBeenCalled(); expect(fetch).not.toHaveBeenCalled();
  expect(draft(details)).toMatchObject({ fields: { answer: saved.fields.answer }, submission: saved.submission, start: { clientKey: `original-start:${id}` } });
});
it("blocks a definite 409 without repeating question creation", async () => {
  vi.mocked(fetch).mockResolvedValueOnce(Response.json({ error: { message: "授权或课程状态已变化，请重新读取。" } }, { status: 409 }));
  const port = open(lesson());
  expect((await port.load()).blocked).toBe("授权或课程状态已变化，请重新读取。");
  await port.primary(); await port.help();
  expect(mocks.createAttempt).not.toHaveBeenCalled(); expect(fetch).toHaveBeenCalledTimes(1);
});
it("blocks a mismatched restored attempt without replacing the original sealed draft", async () => {
  const details = lesson(), port = open(details);
  await port.load(); port.edit({ membership: "in_span" });
  mocks.submitAttempt.mockRejectedValueOnce(new Error("offline"));
  await expect(port.primary()).rejects.toThrow("offline");
  const original = structuredClone(draft(details)); expect(original.submission).toBeTruthy();
  vi.clearAllMocks(); mocks.getAttemptContext.mockResolvedValue({ attempt: { ...attempt, id: crypto.randomUUID() } });
  await expect(open(details).load()).rejects.toThrow("身份");
  expect(mocks.read).not.toHaveBeenCalled(); expect(mocks.createAttempt).not.toHaveBeenCalled();
  expect(draft(details)).toEqual(original);
});
it("isolates a practice draft by lesson, step and exact new-evidence event", () => {
  const activity = "22222222-2222-4222-8222-222222222222";
  const other = "33333333-3333-4333-8333-333333333333";
  const scope = spanPracticeScope(id, undefined, undefined, activity, "span-independent-3d");
  expect(scope).not.toBe(spanPracticeScope(id, undefined, undefined, other, "span-independent-3d"));
  expect(scope).not.toBe(spanPracticeScope(id, undefined, undefined, activity, "span-faded-3d"));
  expect(scope).not.toBe(spanPracticeScope(id, undefined, other, activity, "span-independent-3d"));
  expect(spanPracticeScope(id)).toBe(practiceScope(id, "span", null));
});
it("does not reuse the old reserved draft after a new-evidence event", async () => {
  const details = lesson("self_study-reserved");
  const reserved = { ...attempt, spanExercise: { ...attempt.spanExercise!, id: "span-reserved-fraction" } };
  details.attempts = [reserved]; const prior = open(details);
  await prior.load(); prior.edit({ membership: "in_span" });
  const priorAnswer = draft(details, "reserved:auto").fields.answer;
  const event = crypto.randomUUID();
  const next = createSpanStudySession(details, vi.fn(), { newEvidenceEventId: event });
  vi.mocked(fetch).mockResolvedValueOnce(Response.json({ error: { message: "等待新题" } }, { status: 409 }));
  expect((await next.load()).blocked).toBe("等待新题");
  expect(mocks.getAttemptContext).not.toHaveBeenCalled();
  expect(draft(details, "reserved:auto").fields.answer).toBe(priorAnswer);
  expect(readPracticeDraft(storageKey(details, "reserved:auto", event), sessionStorage)?.attemptId).toBeNull();
});
it("labels unverified restored attempts before submission", async () => {
  mocks.createAttempt.mockResolvedValue({ ...attempt, spanValidation: { eligible: false, firstFamilyExposure: false, reasonCode: "restored_identity_unverified" } });
  const port = open(lesson()); const view = await port.load();
  expect(port.currentWork()?.attempt.id).toBe(attempt.id);
  expect(primaryAction(view, false).label).toBe("提交答案（稍后核对）");
});
it("uses external help on submission and cannot downgrade a delivered hint", async () => {
  const port = open(lesson()); await port.load();
  port.edit({ membership: "in_span" }); await port.help();
  expect(() => port.setAssistance!("independent")).toThrow("提示");
  port.setAssistance!("revealed");
  mocks.read.mockResolvedValue({ observation: { ...record, assistance: "revealed" }, deliveredAssistance: "hinted" });
  await port.primary();
  expect(mocks.submitAttempt).toHaveBeenCalledWith(id, expect.objectContaining({ assistance: "revealed" }));
  expect(() => port.setAssistance!("independent")).toThrow();
});
it("withdraws faded hints only after five eligible independent answers and reinstates them after an ungraded answer", async () => {
  const fiveIndependent = Array.from({ length: 5 }, (_, idx) => ({
    ...record,
    id: `55555555-5555-4555-8555-55555555550${idx}`,
    problemId: `66666666-6666-4666-8666-66666666660${idx}`,
    assistance: "independent",
    submittedAt: new Date(Date.parse("2026-10-21T00:00:00Z") + idx * 60_000).toISOString(),
    occurredAt: new Date(Date.parse("2026-10-21T00:00:00Z") + idx * 60_000).toISOString(),
    eligibility: {
      independentAttempt: "yes",
      verifiedCorrect: "yes",
      usableForCurrentVersion: "yes",
      reasonCodes: [],
    },
  })) as unknown as LearningObservation[];

  expect(spanScaffoldPolicyFromObservations(fiveIndependent)).toMatchObject({ mode: "push_limit", reinstatedByRecentErrors: false });
  expect(spanStartsWithHint("span-faded-3d", intent, undefined, "standard")).toBe(true);
  expect(spanStartsWithHint("span-faded-3d", intent, undefined, "push_limit")).toBe(false);
  mocks.createAttempt.mockResolvedValue(faded);
  const preview = async (observations: LearningObservation[]) => (await open({ ...lesson("self-faded"), observations }).load()).help.hints;
  expect(await preview(fiveIndependent)).toHaveLength(0);
  const withoutSubmittedAt = fiveIndependent.map(row => ({ ...row, submittedAt: null }));
  expect(spanScaffoldPolicyFromObservations(withoutSubmittedAt).mode).toBe("standard");
  expect(await preview(withoutSubmittedAt)).toHaveLength(1);
  const ungradedTailTime = new Date(Date.parse("2026-10-21T00:00:00Z") + 6 * 60_000).toISOString();
  for (const usableForCurrentVersion of ["no", "yes"] as const) {
    const withNewerUngraded = [
      ...fiveIndependent,
      {
        ...record,
        id: "55555555-5555-4555-8555-555555555599",
        problemId: "66666666-6666-4666-8666-666666666699",
        assistance: "independent",
        outcome: "unverified",
        submittedAt: ungradedTailTime,
        occurredAt: ungradedTailTime,
        eligibility: {
          independentAttempt: "yes",
          verifiedCorrect: "unknown",
          usableForCurrentVersion,
          reasonCodes: [],
        },
      } as unknown as LearningObservation,
    ];
    expect(spanScaffoldPolicyFromObservations(withNewerUngraded).mode).toBe("standard");
    expect(await preview(withNewerUngraded)).toHaveLength(1);
  }
});
