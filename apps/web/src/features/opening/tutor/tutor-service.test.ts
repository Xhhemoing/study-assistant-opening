import { describe, expect, it, vi } from "vitest";
import {
  createTutorService,
  exposureLevelForMode,
  mapPageSelectionToHttp,
} from "./tutor-service";
import { conversationResumeSchema, shouldCreateLearningSession } from "@aistudy/contracts";
import { messagesFromResume } from "../assistant/message-model";

const S = "22222222-2222-4222-8222-222222222222";
const OTHER_SOURCE = "33333333-3333-4333-8333-333333333333";
const C = "44444444-4444-4444-8444-444444444444";
const CONVERSATION = "11111111-1111-4111-8111-111111111111";
const COURSE = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const scope = { workspaceId: "55555555-5555-4555-8555-555555555555", ownerUserId: "66666666-6666-4666-8666-666666666666" };

function createService(opts?: {
  courseId?: string | null;
  listReadySourceIdsForCourse?: ReturnType<typeof vi.fn>;
  tutorModelReady?: ReturnType<typeof vi.fn>;
  attempts?: Parameters<typeof createTutorService>[0]["attempts"];
  systemQueryEnabled?: () => boolean;
  readFailedTurnRetry?: Parameters<typeof createTutorService>[0]["readFailedTurnRetry"];
}) {
  const conversations = {
    getOwned: vi.fn(async () => ({
      id: CONVERSATION,
      title: "t",
      courseId: opts?.courseId === undefined ? null : opts.courseId,
      updatedAt: "2026-09-20T00:00:00.000Z",
    })),
    loadContinuityTurns: vi.fn(async () => []),
    releaseReturnedTurnIds: vi.fn<Parameters<typeof createTutorService>[0]["conversations"]["releaseReturnedTurnIds"]>(async () => undefined),
    appendSavedTurn: vi.fn(async () => ({ turnId: "77777777-7777-4777-8777-777777777777", jobId: "88888888-8888-4888-8888-888888888888", assistantTurnId: "99999999-9999-4999-8999-999999999999" })),
    findTurnByClientKey: vi.fn(async () => null),
  };
  const sourceChunks = {
    listForSources: vi.fn(async () => [
      { id: C, sourceId: S, sourceVersion: 1, page: 4, slideLabel: null, startMs: null, endMs: null, text: "page four", imageObjectKey: null },
      { id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", sourceId: OTHER_SOURCE, sourceVersion: 1, page: 9, slideLabel: null, startMs: null, endMs: null, text: "other", imageObjectKey: null },
    ]),
  };
  const readSelection = vi.fn(async () => ({ sourceIds: [S], currentPage: 4, chunkId: C }));
  const listReadySourceIdsForCourse = opts?.listReadySourceIdsForCourse;
  return {
    service: createTutorService({
      conversations,
      sourceChunks,
      readSelection,
      systemQueryEnabled: opts?.systemQueryEnabled,
      readFailedTurnRetry: opts?.readFailedTurnRetry,
      ...(listReadySourceIdsForCourse ? { listReadySourceIdsForCourse } : {}),
      ...(opts?.tutorModelReady ? { tutorModelReady: opts.tutorModelReady } : {}),
      attempts: opts?.attempts,
    }),
    conversations,
    sourceChunks,
    readSelection,
    listReadySourceIdsForCourse,
  };
}

describe("tutor-service RU-04 / continuity hooks", () => {
  it("authorizes submitted pages from scope-owned source chunks", async () => {
    const { service, conversations, sourceChunks } = createService();
    await expect(service.submitTurn(scope, {
      conversationId: CONVERSATION,
      text: "explain page four",
      sourceIds: [S],
      mode: "explain",
      clientKey: "client-key-1",
      privacy: "saved",
      currentPage: 4,
    })).resolves.toMatchObject({ jobId: "88888888-8888-4888-8888-888888888888" });
    expect(sourceChunks.listForSources).toHaveBeenCalledWith(scope, [S]);
    expect(conversations.appendSavedTurn).toHaveBeenCalled();
  });

  it.each([{ chunks: [] }, { chunks: [{ id: C, sourceId: S, sourceVersion: 1, page: 4, slideLabel: null, startMs: null, endMs: null, text: " \t", imageObjectKey: null }] }])("refuses a missing selected material even without a requested page (%#)", async ({ chunks }) => {
    const { service, conversations, sourceChunks } = createService();
    sourceChunks.listForSources.mockResolvedValueOnce(chunks);
    await expect(service.submitTurn(scope, { conversationId: CONVERSATION, text: "read both", sourceIds: [S, OTHER_SOURCE], mode: "explain", clientKey: "missing-material", privacy: "saved" }))
      .rejects.toMatchObject({ code: "SOURCE_UNAVAILABLE", status: 422 });
    expect(conversations.appendSavedTurn).not.toHaveBeenCalled();
  });
  it("accepts image-only selected material (empty text + imageObjectKey) for cite path", async () => {
    const { service, conversations, sourceChunks } = createService();
    sourceChunks.listForSources.mockResolvedValueOnce([{
      id: C, sourceId: S, sourceVersion: 1, page: 1, slideLabel: null, startMs: null, endMs: null,
      text: "", imageObjectKey: "sources/photo.png",
    }]);
    await expect(service.submitTurn(scope, {
      conversationId: CONVERSATION,
      text: "what is on this photo",
      sourceIds: [S],
      mode: "explain",
      clientKey: "image-only-material",
      privacy: "saved",
      currentPage: 1,
    })).resolves.toMatchObject({ jobId: "88888888-8888-4888-8888-888888888888" });
    expect(conversations.appendSavedTurn).toHaveBeenCalled();
  });
  it("replays a saved turn after its source version no longer has the selected page", async () => {
    const { service, conversations, sourceChunks } = createService();
    sourceChunks.listForSources.mockResolvedValueOnce([]);
    conversations.findTurnByClientKey.mockResolvedValueOnce({
      userTurnId: "77777777-7777-4777-8777-777777777777",
      jobId: "88888888-8888-4888-8888-888888888888",
      assistantTurnId: "99999999-9999-4999-8999-999999999999",
      learningSessionId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    });

    await expect(service.submitTurn(scope, {
      conversationId: CONVERSATION,
      text: "explain page four",
      sourceIds: [S],
      mode: "explain",
      clientKey: "client-replay-1",
      privacy: "saved",
      currentPage: 4,
      chunkId: C,
    })).resolves.toMatchObject({
      jobId: "88888888-8888-4888-8888-888888888888",
      learningSessionId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    });
    expect(conversations.appendSavedTurn).toHaveBeenCalledWith(expect.objectContaining({
      learningSessionId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    }));
    expect(sourceChunks.listForSources).not.toHaveBeenCalled();
  });

  it("rejects a page or chunk outside the requested sources", async () => {
    const { service } = createService();
    await expect(service.submitTurn(scope, {
      conversationId: CONVERSATION,
      text: "explain",
      sourceIds: [S],
      mode: "explain",
      clientKey: "client-key-2",
      privacy: "saved",
      currentPage: 9,
    })).rejects.toMatchObject({ code: "page_not_in_sources", status: 422 });
    await expect(service.submitTurn(scope, {
      conversationId: CONVERSATION,
      text: "explain",
      sourceIds: [S],
      mode: "explain",
      clientKey: "client-key-3",
      privacy: "saved",
      chunkId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    })).rejects.toMatchObject({ code: "chunk_not_in_sources", status: 422 });
  });

  it("keeps citations on resume after schema parse into chat messages", async () => {
    const citation = {
      chunkId: C,
      sourceId: S,
      sourceVersion: 1,
      label: "p.4",
    };
    const { service, conversations } = createService();
    conversations.loadContinuityTurns.mockResolvedValueOnce([
      { role: "user", text: "q", citations: [] },
      { role: "assistant", text: "a", citations: [citation] },
    ]);
    const parsed = conversationResumeSchema.parse(
      await service.resumeConversation(scope, CONVERSATION),
    );
    const { messages } = messagesFromResume(parsed);
    expect(parsed.boundedHistory[1]?.citations).toEqual([citation]);
    expect(messages[1]?.citations).toEqual([citation]);
    expect(messages[1]?.citationLabels).toEqual(["p.4"]);
    expect(messages[0]?.citations).toEqual([]);
  });

  it("restores the last saved selection when refresh supplies no client hints", async () => {
    const { service } = createService();
    expect(await service.resumeConversation(scope, CONVERSATION)).toMatchObject({
      sourceIds: [S], currentPage: 4, chunkId: C,
    });
  });

  it("clears stale saved page and chunk while preserving readable history", async () => {
    const { service, sourceChunks } = createService();
    sourceChunks.listForSources.mockResolvedValueOnce([]);
    expect(await service.resumeConversation(scope, CONVERSATION)).toMatchObject({
      sourceIds: [], currentPage: null, chunkId: null, boundedHistory: [],
    });
  });
  it("revalidates a sticky resume page against source chunks", async () => {
    const { service, sourceChunks } = createService();
    await expect(service.resumeConversation(scope, CONVERSATION, {
      sticky: { sourceIds: [S], currentPage: 4, chunkId: null },
    })).resolves.toMatchObject({ currentPage: 4, sourceIds: [S] });
    expect(sourceChunks.listForSources).toHaveBeenCalledWith(scope, [S]);
  });

  it("maps page selection failures to HTTP 422 codes", () => {
    for (const code of [
      "page_not_in_sources",
      "chunk_not_in_sources",
      "page_chunk_mismatch",
    ] as const) {
      const err = mapPageSelectionToHttp(code);
      expect(err.status).toBe(422);
      expect(err.code).toBe(code);
    }
  });

  it("does not invent a learning session when the caller has not created one", async () => {
    const { service, conversations } = createService();
    await expect(service.submitTurn(scope, {
      conversationId: CONVERSATION,
      text: "explain without a session",
      sourceIds: [],
      mode: "explain",
      clientKey: "client-no-session",
      privacy: "saved",
    })).resolves.toMatchObject({ learningSessionId: null });
    expect(conversations.appendSavedTurn).toHaveBeenCalledWith(
      expect.objectContaining({ learningSessionId: null }),
    );
  });

  it("creates learning sessions only for hint/explain", () => {
    expect(shouldCreateLearningSession("hint")).toBe(true);
    expect(shouldCreateLearningSession("explain")).toBe(true);
    expect(shouldCreateLearningSession("listen")).toBe(false);
    expect(shouldCreateLearningSession("think_together")).toBe(false);
  });

  it("exposureLevelForMode only when delivered", () => {
    expect(exposureLevelForMode("explain", true)).toBe("revealed");
    expect(exposureLevelForMode("hint", true)).toBe("hinted");
    expect(exposureLevelForMode("explain", false)).toBeNull();
    expect(exposureLevelForMode("listen", true)).toBeNull();
  });
});

describe("tutor-service Package B course pool fill", () => {
  it("fills ready course sourceIds when client sends empty and conversation has courseId", async () => {
    const listReady = vi.fn(async () => [S, OTHER_SOURCE]);
    const { service, conversations, sourceChunks, listReadySourceIdsForCourse } = createService({
      courseId: COURSE,
      listReadySourceIdsForCourse: listReady,
    });
    sourceChunks.listForSources.mockResolvedValueOnce([
      { id: C, sourceId: S, sourceVersion: 1, page: 4, slideLabel: null, startMs: null, endMs: null, text: "page four", imageObjectKey: null },
      { id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", sourceId: OTHER_SOURCE, sourceVersion: 1, page: 9, slideLabel: null, startMs: null, endMs: null, text: "other", imageObjectKey: null },
    ]);
    await expect(service.submitTurn(scope, {
      conversationId: CONVERSATION,
      text: "explain from course pool",
      sourceIds: [],
      mode: "explain",
      clientKey: "course-fill-1",
      privacy: "saved",
    })).resolves.toMatchObject({ jobId: "88888888-8888-4888-8888-888888888888" });
    expect(listReadySourceIdsForCourse).toHaveBeenCalledWith(scope, COURSE);
    expect(sourceChunks.listForSources).toHaveBeenCalledWith(scope, [S, OTHER_SOURCE]);
    expect(conversations.appendSavedTurn).toHaveBeenCalledWith(
      expect.objectContaining({ sourceIds: [S, OTHER_SOURCE] }),
    );
  });

  it("keeps explicit client sourceIds and does not call the course pool helper", async () => {
    const listReady = vi.fn(async () => [OTHER_SOURCE]);
    const { service, conversations, listReadySourceIdsForCourse } = createService({
      courseId: COURSE,
      listReadySourceIdsForCourse: listReady,
    });
    await expect(service.submitTurn(scope, {
      conversationId: CONVERSATION,
      text: "explain selected only",
      sourceIds: [S],
      mode: "explain",
      clientKey: "course-fill-explicit",
      privacy: "saved",
      currentPage: 4,
    })).resolves.toMatchObject({ jobId: "88888888-8888-4888-8888-888888888888" });
    expect(listReadySourceIdsForCourse).not.toHaveBeenCalled();
    expect(conversations.appendSavedTurn).toHaveBeenCalledWith(
      expect.objectContaining({ sourceIds: [S] }),
    );
  });

  it("skips pool helper when courseId is null and client sourceIds are empty", async () => {
    const listReady = vi.fn(async () => [S]);
    const { service, conversations, listReadySourceIdsForCourse } = createService({
      courseId: null,
      listReadySourceIdsForCourse: listReady,
    });
    await expect(service.submitTurn(scope, {
      conversationId: CONVERSATION,
      text: "free chat",
      sourceIds: [],
      mode: "explain",
      clientKey: "course-fill-null",
      privacy: "saved",
    })).resolves.toMatchObject({ learningSessionId: null });
    expect(listReadySourceIdsForCourse).not.toHaveBeenCalled();
    expect(conversations.appendSavedTurn).toHaveBeenCalledWith(
      expect.objectContaining({ sourceIds: [] }),
    );
  });

  it("appends with empty sourceIds when course pool returns [] (no throw)", async () => {
    const listReady = vi.fn(async () => []);
    const { service, conversations, sourceChunks, listReadySourceIdsForCourse } = createService({
      courseId: COURSE,
      listReadySourceIdsForCourse: listReady,
    });
    await expect(service.submitTurn(scope, {
      conversationId: CONVERSATION,
      text: "course with empty pool",
      sourceIds: [],
      mode: "explain",
      clientKey: "course-fill-empty-pool",
      privacy: "saved",
    })).resolves.toMatchObject({ jobId: "88888888-8888-4888-8888-888888888888" });
    expect(listReadySourceIdsForCourse).toHaveBeenCalledWith(scope, COURSE);
    expect(sourceChunks.listForSources).not.toHaveBeenCalled();
    expect(conversations.appendSavedTurn).toHaveBeenCalledWith(
      expect.objectContaining({ sourceIds: [] }),
    );
  });
});

describe("tutor-service Package C thin pick", () => {
  const poolIds = Array.from({ length: 8 }, (_, i) => `cccccccc-cccc-4ccc-8ccc-cccccccccc${i}${i}`);

  it("keeps the readable course pool for downstream semantic retrieval", async () => {
    const listReady = vi.fn(async () => poolIds);
    const { service, conversations, sourceChunks } = createService({
      courseId: COURSE,
      listReadySourceIdsForCourse: listReady,
    });
    sourceChunks.listForSources.mockImplementation(async (_scope: unknown, ids: string[]) =>
      ids.map((sourceId, index) => ({
        id: `dddddddd-dddd-4ddd-8ddd-dddddddddd${index}${index}`,
        sourceId,
        sourceVersion: 1,
        page: 1,
        slideLabel: null,
        startMs: null,
        endMs: null,
        text: index === 2 ? "unique keyword zeta matching the question" : `filler material ${index}`,
        imageObjectKey: null,
      })),
    );
    await expect(service.submitTurn(scope, {
      conversationId: CONVERSATION,
      text: "zeta",
      sourceIds: [],
      mode: "explain",
      clientKey: "pkg-c-pick-1",
      privacy: "saved",
    })).resolves.toMatchObject({ jobId: "88888888-8888-4888-8888-888888888888" });
    const savedIds = conversations.appendSavedTurn.mock.calls[0][0].sourceIds as string[];
    expect(savedIds).toEqual(poolIds);
  });

  it("does not narrow an explicit large client selection", async () => {
    const listReady = vi.fn(async () => poolIds);
    const explicit = poolIds.slice(0, 7);
    const { service, conversations, sourceChunks, listReadySourceIdsForCourse } = createService({
      courseId: COURSE,
      listReadySourceIdsForCourse: listReady,
    });
    sourceChunks.listForSources.mockImplementation(async (_scope: unknown, ids: string[]) =>
      ids.map((sourceId, index) => ({
        id: `eeeeeeee-eeee-4eee-8eee-eeeeeeeeee${index}${index}`,
        sourceId,
        sourceVersion: 1,
        page: 1,
        slideLabel: null,
        startMs: null,
        endMs: null,
        text: `readable ${index}`,
        imageObjectKey: null,
      })),
    );
    await expect(service.submitTurn(scope, {
      conversationId: CONVERSATION,
      text: "use all selected",
      sourceIds: explicit,
      mode: "explain",
      clientKey: "pkg-c-explicit-large",
      privacy: "saved",
    })).resolves.toMatchObject({ jobId: "88888888-8888-4888-8888-888888888888" });
    expect(listReadySourceIdsForCourse).not.toHaveBeenCalled();
    expect(conversations.appendSavedTurn).toHaveBeenCalledWith(
      expect.objectContaining({ sourceIds: explicit }),
    );
  });
});


it("releases only resume messages that actually fit in the returned history", async () => {
  const { service, conversations } = createService();
  const turns = Array.from({ length: 45 }, (_, index) => ({ id: `turn-${index}`, role: "assistant" as const, text: `message ${index}`, citations: [] }));
  conversations.loadContinuityTurns.mockResolvedValueOnce(turns);
  const resumed = await service.resumeConversation(scope, CONVERSATION);
  expect(resumed.boundedHistory).toHaveLength(40);
  expect(conversations.releaseReturnedTurnIds).toHaveBeenCalledWith(scope, CONVERSATION, turns.slice(5).map(turn => turn.id));
});

it("returns the redacted version when a resume answer is withdrawn before receipt release", async () => {
  const { service, conversations } = createService();
  const turn = { id: "withdrawn-turn", role: "assistant" as const, text: "stale answer" };
  const withdrawn = { ...turn, text: "关联学习记录已更新或撤回，此回答内容不再显示。", citations: [] };
  conversations.loadContinuityTurns.mockResolvedValueOnce([{ ...turn, citations: [{ quote: "stale quote" }] }] as never);
  conversations.releaseReturnedTurnIds.mockResolvedValueOnce([withdrawn]);
  await expect(service.resumeConversation(scope, CONVERSATION)).resolves.toMatchObject({
    boundedHistory: [{ role: "assistant", text: withdrawn.text, citations: [] }],
  });
  expect(conversations.releaseReturnedTurnIds).toHaveBeenCalledWith(scope, CONVERSATION, [turn.id]);
});

it("does not release resume help when sticky selection validation refuses the response", async () => {
  const { service, conversations } = createService();
  conversations.loadContinuityTurns.mockResolvedValueOnce([{ id: "unreleased-turn", role: "assistant", text: "a hint", citations: [] }]);
  await expect(service.resumeConversation(scope, CONVERSATION, { sticky: { sourceIds: [S], currentPage: 999, chunkId: null } })).rejects.toMatchObject({ code: "page_not_in_sources" });
  expect(conversations.releaseReturnedTurnIds).not.toHaveBeenCalled();
});

describe("explicit source selection intent", () => {
  it("does not load the course pool or source chunks for no-material discussion", async () => {
    const listReady = vi.fn(async () => [S]);
    const f = createService({ courseId: COURSE, listReadySourceIdsForCourse: listReady });
    await f.service.submitTurn(scope, { conversationId: CONVERSATION, text: "general discussion", sourceIds: [], sourceSelection: "none", mode: "listen", clientKey: "no-material-intent", privacy: "saved" });
    expect(listReady).not.toHaveBeenCalled();
    expect(f.sourceChunks.listForSources).not.toHaveBeenCalled();
    expect(f.conversations.appendSavedTurn).toHaveBeenCalledWith(expect.objectContaining({ sourceIds: [] }));
  });
  it("keeps an explicit selected set instead of adding other course sources", async () => {
    const listReady = vi.fn(async () => [S, OTHER_SOURCE]);
    const f = createService({ courseId: COURSE, listReadySourceIdsForCourse: listReady });
    await f.service.submitTurn(scope, { conversationId: CONVERSATION, text: "selected", sourceIds: [S], sourceSelection: "selected", mode: "listen", clientKey: "selected-intent-key", privacy: "saved" });
    expect(listReady).not.toHaveBeenCalled();
    expect(f.conversations.appendSavedTurn).toHaveBeenCalledWith(expect.objectContaining({ sourceIds: [S] }));
  });
  it.each([{ sourceSelection: "selected", sourceIds: [] }, { sourceSelection: "none", sourceIds: [S] }, { sourceSelection: "auto", sourceIds: [S] }, { sourceSelection: "none", sourceIds: [], currentPage: 1 }, { sourceSelection: "none", sourceIds: [], contextAnchor: { sourceId: S } }, { sourceSelection: "none", sourceIds: [], contextAnchor: { attemptId: S } }, { sourceSelection: "none", sourceIds: [], contextAnchor: { page: 1 } }])("rejects contradictory material intent before writing: %j", async selection => {
    const f = createService();
    await expect(f.service.submitTurn(scope, { conversationId: CONVERSATION, text: "invalid", mode: "listen", clientKey: "invalid-intent-key", privacy: "saved", ...selection })).rejects.toThrow();
    expect(f.conversations.appendSavedTurn).not.toHaveBeenCalled();
  });
});

it("queues default-answer status reads without consulting selected PDFs", async () => {
  const f = createService({ courseId: COURSE });
  const service = createTutorService({ conversations: f.conversations, sourceChunks: f.sourceChunks, readSelection: f.readSelection, systemQueryEnabled: () => true });
  await service.submitTurn(scope, { conversationId: CONVERSATION, purpose: "answer", text: "高数进度怎么样", sourceIds: [S], mode: "listen", privacy: "saved", clientKey: "automatic-status" });
  expect(f.conversations.appendSavedTurn).toHaveBeenCalledWith(expect.objectContaining({ purpose: "query", querySystem: true, sourceIds: [], learningSessionId: null }));
  expect(f.sourceChunks.listForSources).not.toHaveBeenCalled();
});
it("routes a continued saved query from prior user intent rather than assistant prose", async () => {
  const f = createService({ courseId: COURSE });
  f.conversations.loadContinuityTurns.mockResolvedValue([{ role: "user", text: "高数进度怎么样", citations: [] }] as never);
  const service = createTutorService({ conversations: f.conversations, sourceChunks: f.sourceChunks, readSelection: f.readSelection, systemQueryEnabled: () => true });
  await service.submitTurn(scope, { conversationId: CONVERSATION, text: "那练习情况呢", sourceIds: [], mode: "listen", privacy: "saved", clientKey: "followup-status" });
  expect(f.conversations.appendSavedTurn).toHaveBeenCalledWith(expect.objectContaining({ querySystem: true }));
});

describe("exam-help admission", () => {
  const attemptId = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
  const request = { conversationId: CONVERSATION, text: "Help with this exam", sourceIds: [S], privacy: "saved",
    clientKey: "exam-help-admission", currentPage: 4, chunkId: C, contextAnchor: { purpose: "exam_help", attemptId } };

  it.each([
    [{ text: "高数进度怎么样" }, "query"],
    [{ querySystem: true }, "query"],
    [{ purpose: "plan" }, "plan"],
    [{ purpose: "query" }, "query"],
    [{ purpose: "explain_state" }, "explain_state"],
    [{ purpose: "answer" }, "answer"],
    [{ purpose: "teach" }, "teach"],
  ])("applies material and attempt admission to %j", async (intent, purpose) => {
    const assertAccess = vi.fn(async () => ({ id: attemptId, sessionId: S }));
    const f = createService({ attempts: { assertAccess }, systemQueryEnabled: () => true });

    await expect(f.service.submitTurn(scope, { ...request, ...intent })).resolves.toMatchObject({ learningSessionId: S });
    expect(f.sourceChunks.listForSources).toHaveBeenCalledWith(scope, [S]);
    expect(assertAccess).toHaveBeenCalledWith(scope, attemptId);
    expect(f.conversations.appendSavedTurn).toHaveBeenCalledWith(expect.objectContaining({
      attemptId, learningSessionId: S, sourceIds: [S], currentPage: 4, chunkId: C, purpose,
    }));
    expect(f.conversations.appendSavedTurn).not.toHaveBeenCalledWith(expect.objectContaining({ querySystem: true }));
  });

  it.each([
    ["SOURCE_UNAVAILABLE", 422, { sourceIds: [COURSE] }],
    ["page_not_in_sources", 422, { currentPage: 9 }],
    ["NOT_FOUND", 404, {}],
  ])("rejects a record-style exam request when admission fails with %s", async (code, status, changes) => {
    const assertAccess = vi.fn(async () => null);
    const f = createService({ attempts: { assertAccess }, systemQueryEnabled: () => true });

    await expect(f.service.submitTurn(scope, { ...request, ...changes, text: "高数进度怎么样" }))
      .rejects.toMatchObject({ code, status });
    expect(f.conversations.appendSavedTurn).not.toHaveBeenCalled();
  });

  it("preserves the read-only plan purpose for new guidance and legacy replay", async () => {
    const f = createService({ attempts: { assertAccess: vi.fn(async () => ({ id: attemptId, sessionId: S })) } });
    await expect(f.service.submitTurn(scope, { ...request, purpose: "plan" })).resolves.toMatchObject({ replayed: false });
    expect(f.conversations.appendSavedTurn).toHaveBeenCalledWith(expect.objectContaining({ purpose: "plan",
      examHelpReplay: expect.objectContaining({ requested: { purpose: "plan", querySystem: undefined }, legacyPurpose: "plan" }) }));
  });

  it.each([{ querySystem: true }, { purpose: "query" }, { purpose: "explain_state" },
    { purpose: "query", querySystem: false }, { purpose: "explain_state", querySystem: false },
  ])("replays a historical exam record query %j without starting a new query", async intent => {
    const assertAccess = vi.fn(async () => null);
    const systemQueryEnabled = vi.fn(() => false);
    const f = createService({ systemQueryEnabled, attempts: { assertAccess } });
    Object.assign(f.conversations, { findTurnByClientKey: vi.fn(async () => ({ mode: "hint", querySystem: true,
      purpose: intent.purpose ?? "query", learningSessionId: null })) });
    await expect(f.service.submitTurn(scope, { ...request, ...intent })).resolves.toMatchObject({ replayed: true, learningSessionId: null });
    expect(assertAccess).not.toHaveBeenCalled();
    expect(systemQueryEnabled).not.toHaveBeenCalled();
    expect(f.conversations.appendSavedTurn).toHaveBeenCalledWith(expect.objectContaining({ examHelpReplay: expect.objectContaining({ replayOnly: true,
      legacyQuery: { purpose: intent.purpose ?? "query", text: request.text, mode: "hint", sourceIds: [], currentPage: 4 } }) }));
  });

  it("preserves a verified failed exam plan and repeats source, page and attempt admission", async () => {
    const readFailedTurnRetry = vi.fn(async () => ({ text: request.text, purpose: "plan" as const, mode: "hint" as const,
      currentPage: 4, chunkId: C, sourceIds: [S], sourceVersions: { [S]: 1 }, learningSessionId: S,
      attemptId, strategyTemplateId: null, contextAnchor: { purpose: "exam_help" as const, attemptId } }));
    const assertAccess = vi.fn(async () => ({ id: attemptId, sessionId: S }));
    const f = createService({ readFailedTurnRetry, attempts: { assertAccess } });
    const clientKey = `retry-${C}`;
    await expect(f.service.submitTurn(scope, { ...request, clientKey, purpose: "query" })).resolves.toMatchObject({ replayed: false, learningSessionId: S });
    expect(readFailedTurnRetry).toHaveBeenCalledExactlyOnceWith(scope, CONVERSATION, C);
    expect(f.sourceChunks.listForSources).toHaveBeenCalledWith(scope, [S]);
    expect(assertAccess).toHaveBeenCalledWith(scope, attemptId);
    expect(f.conversations.appendSavedTurn).toHaveBeenCalledWith(expect.objectContaining({ clientKey, purpose: "plan", chunkId: C, currentPage: 4 }));
  });

  it("loads user-only continuity for exam_help follow-ups without reading assistant memory authority", async () => {
    const assertAccess = vi.fn(async () => ({ id: attemptId, sessionId: S }));
    const f = createService({ attempts: { assertAccess }, systemQueryEnabled: () => true });
    f.conversations.loadContinuityTurns.mockResolvedValueOnce([
      { role: "user", text: "高数进度怎么样", citations: [] },
    ] as never);
    await expect(f.service.submitTurn(scope, {
      ...request,
      clientKey: "exam-followup-record",
      text: "那练习情况呢",
    })).resolves.toMatchObject({ replayed: false, learningSessionId: S });
    expect(f.conversations.loadContinuityTurns).toHaveBeenCalledExactlyOnceWith(
      scope,
      CONVERSATION,
      undefined,
      { userOnly: true },
    );
    expect(f.conversations.appendSavedTurn).toHaveBeenCalledWith(expect.objectContaining({
      purpose: "query",
      examHelpReplay: expect.objectContaining({
        legacyPurpose: "query",
        legacyQuery: expect.objectContaining({ purpose: "query", text: "那练习情况呢" }),
      }),
    }));

    f.conversations.loadContinuityTurns.mockClear();
    f.conversations.loadContinuityTurns.mockResolvedValueOnce([
      { role: "user", text: "给我完整答案", citations: [] },
    ] as never);
    await expect(f.service.submitTurn(scope, {
      ...request,
      clientKey: "exam-followup-answer",
      text: "给我完整答案",
    })).resolves.toMatchObject({ replayed: false, learningSessionId: S });
    expect(f.conversations.loadContinuityTurns).toHaveBeenCalledExactlyOnceWith(
      scope,
      CONVERSATION,
      { attemptId, activityId: undefined, blockId: undefined, contentVersion: undefined },
      { userOnly: true },
    );
    expect(f.conversations.appendSavedTurn).toHaveBeenLastCalledWith(expect.objectContaining({
      mode: "explain",
    }));
  });
});

describe("tutor model readiness at send time", () => {
  const send = { conversationId: CONVERSATION, text: "为什么？", sourceIds: [], sourceSelection: "none" as const, mode: "hint" as const, privacy: "saved" as const };
  it("admits a discussion only with a distinct reviewer and a regular saved question", async () => {
    const tutorModelReady = vi.fn().mockResolvedValueOnce(false).mockResolvedValue(true);
    const f = createService({ tutorModelReady });
    const input = { ...send, mode: "think_together", purpose: "answer", clientKey: "discuss-key-1", strategyTemplateId: "discussion-3" };
    await expect(f.service.submitTurn(scope, { ...input, contextAnchor: { purpose: "exam_help" } })).rejects.toMatchObject({ code: "VALIDATION" });
    await expect(f.service.submitTurn(scope, { ...input, text: "3/4+1/4=2\n哪一行开始错了？只问我一句，不要给答案。" })).rejects.toMatchObject({ code: "VALIDATION" });
    expect(tutorModelReady).not.toHaveBeenCalled();
    await expect(f.service.submitTurn(scope, input)).rejects.toThrow(/两个不同/);
    expect(tutorModelReady).toHaveBeenCalledWith(scope, "think_together", true);
    expect(f.conversations.appendSavedTurn).not.toHaveBeenCalled();
    await f.service.submitTurn(scope, input);
    expect(f.conversations.appendSavedTurn).toHaveBeenCalledWith(expect.objectContaining({ strategyTemplateId: "discussion-3" }));
  });
  it("refuses a new turn with AI_MODEL_UNAVAILABLE before queueing a job when no model can serve it", async () => {
    const tutorModelReady = vi.fn(async () => false);
    const f = createService({ tutorModelReady });
    await expect(f.service.submitTurn(scope, { ...send, clientKey: "no-model-key-1", contextAnchor: { purpose: "learning_help" } })).rejects.toMatchObject({
      code: "AI_MODEL_UNAVAILABLE", status: 409, message: "还没有配置可用的 AI 模型，去设置里配置。",
    });
    expect(tutorModelReady).toHaveBeenCalledWith(scope, "hint");
    expect(f.conversations.appendSavedTurn).not.toHaveBeenCalled();
  });
  it.each([null, C])("queues exam guidance with attempt %s even when no model is configured", async attemptId => {
    const tutorModelReady = vi.fn(async () => false);
    const assertAccess = vi.fn(async () => ({ sessionId: S }));
    const f = createService({ tutorModelReady, attempts: { assertAccess } });
    const contextAnchor = { purpose: "exam_help", ...(attemptId ? { attemptId } : {}) };
    await expect(f.service.submitTurn(scope, { ...send, sourceSelection: undefined, contextAnchor, clientKey: "exam-without-model" }))
      .resolves.toMatchObject({ replayed: false, learningSessionId: attemptId ? S : null });
    expect(assertAccess).toHaveBeenCalledTimes(attemptId ? 1 : 0);
    expect(tutorModelReady).not.toHaveBeenCalled();
    expect(f.conversations.appendSavedTurn).toHaveBeenCalledWith(expect.objectContaining({ contextAnchor, attemptId }));
  });
  it("rejects an inaccessible exam attempt before enqueueing", async () => {
    const tutorModelReady = vi.fn(async () => false);
    const f = createService({ tutorModelReady, attempts: { assertAccess: vi.fn(async () => null) } });
    await expect(f.service.submitTurn(scope, { ...send, sourceSelection: undefined, clientKey: "exam-bad-attempt",
      contextAnchor: { purpose: "exam_help", attemptId: C } })).rejects.toMatchObject({ code: "NOT_FOUND", status: 404 });
    expect(tutorModelReady).not.toHaveBeenCalled();
    expect(f.conversations.appendSavedTurn).not.toHaveBeenCalled();
  });
  it("never blocks a replay of an already-queued turn, and queues normally when a model is usable", async () => {
    const blocked = createService({ tutorModelReady: vi.fn(async () => false) });
    blocked.conversations.findTurnByClientKey.mockResolvedValueOnce({ userTurnId: "77777777-7777-4777-8777-777777777777",
      jobId: "88888888-8888-4888-8888-888888888888", assistantTurnId: "99999999-9999-4999-8999-999999999999", learningSessionId: null } as never);
    await expect(blocked.service.submitTurn(scope, { ...send, clientKey: "replayed-key-1" })).resolves.toMatchObject({ replayed: true });
    const ready = createService({ tutorModelReady: vi.fn(async () => true) });
    await expect(ready.service.submitTurn(scope, { ...send, clientKey: "ready-key-1" })).resolves.toMatchObject({ replayed: false });
  });
});
