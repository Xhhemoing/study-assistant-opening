import {
  conversationCreateInputSchema,
  isRecordFollowup,
  shouldCreateLearningSession,
  turnInputSchema,
  type ConversationCreateInput,
  type ConversationResume,
  type ConversationSummary,
  type TurnInput,
  type TurnRecord,
  type StudyContextAnchor,
  type StudyIntentEvent,
  type QueryHistory,
  type TutorMode,
} from "@aistudy/contracts";
import { composerMessageText, inferComposerIntent, requestsFinalAnswer, requestsOneTutorQuestion, resolveStrategyTemplate, TUTOR_MODEL_SETUP_MESSAGE } from "@aistudy/domain";
import { readOpeningSavedTurnRetry, savedTurnRetryAssistantId } from "@aistudy/database";
import type {
  OpeningConversationRepository,
  OpeningConversationScope,
  OpeningSourceChunksRepository,
} from "@aistudy/database";
import {
  buildBoundedHistory, buildConversationResume, revalidateSavedSelection,
  toConversationSummary,
} from "./conversation-continuity";
import {
  validatePageSelection,
  type AuthorizedChunk, type PageSelectionInput,
  type PageSelectionCode,
} from "./page-selection";

export type TutorHttpErrorCode =
  | PageSelectionCode
  | "NOT_FOUND"
  | "SOURCE_UNAVAILABLE"
  | "VALIDATION"
  | "CONFLICT"
  | "AI_MODEL_UNAVAILABLE";

export class TutorServiceError extends Error {
  readonly code: TutorHttpErrorCode;
  readonly status: number;
  constructor(code: TutorHttpErrorCode, message: string, status = 422) {
    super(message);
    this.name = "TutorServiceError";
    this.code = code;
    this.status = status;
  }
}

export function mapPageSelectionToHttp(code: PageSelectionCode): TutorServiceError {
  return new TutorServiceError(code, code, 422);
}

/** Pure helper for L01 HelpExposure persistence later. */
export function exposureLevelForMode(
  mode: TurnInput["mode"],
  delivered: boolean,
  options?: { studyAnchored?: boolean },
): "hinted" | "revealed" | null {
  if (!delivered) return null;
  if (mode === "explain") return "revealed";
  if (mode === "hint") return "hinted";
  if (options?.studyAnchored) return "hinted";
  return null;
}

export function createTutorService(deps: {
  systemQueryEnabled?: () => boolean;
  conversations: OpeningConversationRepository;
  readFailedTurnRetry?: (scope: OpeningConversationScope, conversationId: string, assistantTurnId: string) => ReturnType<typeof readOpeningSavedTurnRetry>;
  sourceChunks: OpeningSourceChunksRepository;
  studyContext?: {
    sessionIntent(scope: OpeningConversationScope, anchor: StudyContextAnchor): Promise<StudyIntentEvent | null>;
    resolve?(scope: OpeningConversationScope, anchor: StudyContextAnchor, expected?: { courseId?: string | null; sourceIds?: readonly string[] }): Promise<StudyContextAnchor>;
  };
  attempts?: { assertAccess(scope: OpeningConversationScope, id: string): Promise<{ id: string; sessionId: string }> };
  readSelection(scope: OpeningConversationScope, conversationId: string): Promise<PageSelectionInput | null>;
  /**
   * Whether the worker could route this tutor mode to any usable model (primary or the user's
   * fallback). Checked before a new turn is queued so a missing key fails at send time with
   * AI_MODEL_UNAVAILABLE instead of leaving a job for the worker to fail later.
   */
  tutorModelReady?(scope: OpeningConversationScope, mode: TutorMode, discussion?: boolean): Promise<boolean>;
  /** Course membership ready pool (Data). Caps 32 + privacy exclusions inside Data. */
  listReadySourceIdsForCourse?(
    scope: OpeningConversationScope,
    courseId: string,
  ): Promise<string[]>;
}) {
  async function authorizedChunksFor(
    scope: OpeningConversationScope,
    sourceIds: readonly string[],
    anchor?: StudyContextAnchor,
  ): Promise<AuthorizedChunk[]> {
    if (sourceIds.length === 0) return [];
    let chunks = await deps.sourceChunks.listForSources(scope, [...sourceIds]);
    if (anchor?.sourceId && anchor.sourceVersion != null && sourceIds.includes(anchor.sourceId)) {
      const pinned = await deps.sourceChunks.listChunksAtVersion(scope, anchor.sourceId, anchor.sourceVersion);
      chunks = [...chunks.filter(chunk => chunk.sourceId !== anchor.sourceId), ...pinned];
    }
    // Allow image-only chunks (photo sources) for cite/selection; worker enforces VISION_REQUIRED.
    return chunks
      .filter((chunk) => Boolean(chunk.text.trim()) || Boolean(chunk.imageObjectKey?.trim()))
      .map(({ id, sourceId, page }) => ({ id, sourceId, page }));
  }

  return {
    async listConversations(
      scope: OpeningConversationScope,
      includeAgentRuns = false,
    ): Promise<ConversationSummary[]> {
      const rows = await deps.conversations.listSummaries(scope);
      return rows.map((row) => {
        const summary: ConversationSummary = toConversationSummary(row);
        if (includeAgentRuns && row.agentRun) {
          summary.agentRun = row.agentRun;
        }
        return summary;
      });
    },

    async createConversation(
      scope: OpeningConversationScope,
      body: unknown,
    ): Promise<{ id: string; title: string; courseId: string | null }> {
      const input = conversationCreateInputSchema.parse(
        body,
      ) as ConversationCreateInput;
      return deps.conversations.create(scope, input);
    },

    async resumeConversation(
      scope: OpeningConversationScope,
      conversationId: string,
      opts?: {
        sticky?: {
          sourceIds: string[];
          currentPage?: number | null;
          chunkId?: string | null;
        };
      },
    ): Promise<ConversationResume> {
      const owned = await deps.conversations.getOwned(scope, conversationId);
      const turns = await deps.conversations.loadContinuityTurns(
        scope,
        conversationId,
      );
      const saved = opts?.sticky ?? await deps.readSelection(scope, conversationId);
      const authorizedChunks = await authorizedChunksFor(scope, saved?.sourceIds ?? []);
      const sticky = opts?.sticky ?? revalidateSavedSelection(saved, authorizedChunks);
      const sourceIds = sticky.sourceIds;
      const built = buildConversationResume({
        conversationId,
        courseId: owned.courseId,
        sourceIds,
        turns,
        sticky,
        authorizedChunks,
      });
      if (!built.ok) {
        throw mapPageSelectionToHttp(built.selection.code);
      }
      const returnedTurns = built.resume.boundedHistory.length ? turns.slice(-built.resume.boundedHistory.length) : [];
      const returnedIds = returnedTurns.flatMap(turn => turn.id ? [turn.id] : []);
      const current = await deps.conversations.releaseReturnedTurnIds?.(scope, conversationId, returnedIds);
      return current ? { ...built.resume, boundedHistory: buildBoundedHistory(current).boundedHistory } : built.resume;
    },

    async listTurns(
      scope: OpeningConversationScope,
      conversationId: string,
    ): Promise<TurnRecord[]> {
      return deps.conversations.listTurns(scope, conversationId);
    },

    async submitTurn(
      scope: OpeningConversationScope,
      body: unknown,
    ): Promise<{ jobId: string; turnId: string; learningSessionId: string | null; replayed: boolean }> {
      let request = turnInputSchema.parse(body);
      if (request.privacy !== "saved") {
        throw new TutorServiceError(
          "VALIDATION",
          "only privacy=saved is accepted on this path",
          400,
        );
      }

      const owned = await deps.conversations.getOwned(scope, request.conversationId);
      const retryAssistantId = savedTurnRetryAssistantId(request.clientKey);
      const retryIntent = retryAssistantId
        ? await deps.readFailedTurnRetry?.(scope, request.conversationId, retryAssistantId)
        : null;
      if (retryAssistantId && !retryIntent) {
        throw new TutorServiceError("CONFLICT", "原失败轮无法核实，或资料已不可用于 AI；本次未重试。", 409);
      }
      if (retryIntent) {
        request = turnInputSchema.parse({
          conversationId: request.conversationId, clientKey: request.clientKey, privacy: "saved",
          text: retryIntent.text, mode: retryIntent.mode, sourceIds: retryIntent.sourceIds,
          ...(retryIntent.sourceIds.length ? { sourceSelection: "selected" } : {}),
          currentPage: retryIntent.currentPage, chunkId: retryIntent.chunkId,
          learningSessionId: retryIntent.learningSessionId, attemptId: retryIntent.attemptId,
          ...(retryIntent.strategyTemplateId ? { strategyTemplateId: retryIntent.strategyTemplateId } : {}),
          ...(retryIntent.contextAnchor ? { contextAnchor: retryIntent.contextAnchor } : {}),
          ...(retryIntent.purpose ? { purpose: retryIntent.purpose } : {}),
        });
      }
      const existing = await deps.conversations.findTurnByClientKey(scope, request.clientKey, request.conversationId);
      const examHelp = request.contextAnchor?.purpose === "exam_help";
      let queryHistory: QueryHistory = [];
      if (!existing?.mode && isRecordFollowup(composerMessageText(request.text))) {
        queryHistory = examHelp
          ? await deps.conversations.loadContinuityTurns(scope, request.conversationId, undefined, { userOnly: true })
          : await deps.conversations.loadContinuityTurns(scope, request.conversationId);
      } else if (!existing?.mode && request.mode === undefined && requestsFinalAnswer(request.text)) {
        const anchor = request.contextAnchor;
        const attemptId = request.attemptId ?? anchor?.attemptId;
        if (!attemptId && !anchor) {
          queryHistory = examHelp
            ? await deps.conversations.loadContinuityTurns(scope, request.conversationId, undefined, { userOnly: true })
            : await deps.conversations.loadContinuityTurns(scope, request.conversationId);
        } else if (attemptId || anchor?.blockId) {
          // A second request belongs to the same issued question, never a different block or attempt.
          const question = {
            attemptId, activityId: anchor?.activityId, blockId: anchor?.blockId, contentVersion: anchor?.contentVersion,
          };
          queryHistory = examHelp
            ? await deps.conversations.loadContinuityTurns(scope, request.conversationId, question, { userOnly: true })
            : await deps.conversations.loadContinuityTurns(scope, request.conversationId, question);
        }
      }
      const resolved = inferComposerIntent({ ...request, history: queryHistory,
        mode: request.mode ?? existing?.mode,
        practiceMode: Boolean(request.attemptId || request.contextAnchor?.attemptId || request.contextAnchor?.activityId),
      });
      if (retryIntent) {
        resolved.mode = retryIntent.mode;
        resolved.purpose = retryIntent.purpose ?? "answer";
        resolved.querySystem = false;
      }
      // A retry reuses the original resolved defaults even if history/preferences changed.
      if (existing?.mode && request.purpose === undefined && request.querySystem === undefined) {
        resolved.purpose = existing.purpose ?? "answer";
        resolved.querySystem = existing.querySystem === true || ["query", "explain_state"].includes(resolved.purpose);
      }
      const requestedPurpose = retryIntent ? retryIntent.purpose ?? undefined
        : request.purpose ?? (existing?.mode ? existing.purpose : resolved.purpose === "answer" ? undefined : resolved.purpose);
      const purpose = examHelp && !retryIntent && resolved.querySystem && requestedPurpose !== "explain_state"
        ? "query" : requestedPurpose;
      let input = { ...request, mode: resolved.mode, purpose };
      const discussion = resolveStrategyTemplate(input.strategyTemplateId).discussionRounds;
      if (discussion && (request.mode !== "think_together" || purpose !== "answer" || resolved.querySystem ||
        examHelp || request.attemptId || request.contextAnchor?.attemptId || request.contextAnchor?.activityId)) {
        throw new TutorServiceError("VALIDATION", "请在普通学习对话里发起多模型讨论。");
      }
      if (!existing && discussion && requestsOneTutorQuestion(input.text)) {
        throw new TutorServiceError("VALIDATION", "只问一句时，请先关闭多模型讨论。");
      }
      const queryIntent = resolved.querySystem ? {
        text: composerMessageText(input.text), mode: input.mode,
        sourceIds: input.sourceSelection !== "none" && /哪页|原文|材料|source|page/i.test(input.text) ? input.sourceIds : [],
        purpose: (requestedPurpose === "explain_state" ? "explain_state" : "query") as "explain_state" | "query",
        currentPage: input.currentPage ?? null,
      } : undefined;
      const examHelpReplay = examHelp && !retryIntent ? {
        requested: { purpose: request.purpose, querySystem: request.querySystem }, legacyPurpose: requestedPurpose,
        legacyQuery: queryIntent,
      } : undefined;
      if (examHelpReplay && existing?.querySystem) {
        const saved = await deps.conversations.appendSavedTurn({ scope, conversationId: input.conversationId,
          text: input.text, mode: input.mode, clientKey: input.clientKey, contextAnchor: input.contextAnchor,
          sourceIds: input.sourceIds, learningSessionId: null, currentPage: input.currentPage ?? null, chunkId: null,
          examHelpReplay: { ...examHelpReplay, replayOnly: true },
        });
        return { jobId: saved.jobId, turnId: saved.turnId, learningSessionId: null, replayed: true };
      }
      if (!examHelp && queryIntent) {
        if (!deps.systemQueryEnabled?.()) throw new TutorServiceError("VALIDATION", "系统记录查询暂未开启。", 409);
        const saved = await deps.conversations.appendSavedTurn({ ...queryIntent, scope, conversationId: input.conversationId,
          clientKey: input.clientKey, privacy: "saved", querySystem: true, contextAnchor: input.contextAnchor,
          learningSessionId: null, attemptId: null, chunkId: null });
        return { jobId: saved.jobId, turnId: saved.turnId, learningSessionId: null, replayed: Boolean(existing) };
      }
      if (request.mode === undefined && !existing?.mode && deps.studyContext) {
        const anchor = request.contextAnchor ?? (request.attemptId ? { purpose: "learning_help" as const, attemptId: request.attemptId } : undefined);
        if (anchor) input = { ...input, mode: inferComposerIntent({ ...request, history: queryHistory,
          practiceMode: Boolean(request.attemptId || anchor.attemptId || anchor.activityId),
          studyIntent: await deps.studyContext.sessionIntent(scope, anchor),
        }).mode };
      }

      // Explicit client sourceIds outrank course pool. Empty + courseId → Data ready membership fill.
      const clientSourceIds = [...input.sourceIds];
      const effectiveCourseId = owned.courseId ?? input.contextAnchor?.courseId ?? null;
      let effectiveSourceIds = retryIntent ? [...retryIntent.sourceIds]
        : input.sourceSelection === "none" ? [] : clientSourceIds.length === 0 && input.contextAnchor?.sourceId ? [input.contextAnchor.sourceId] : [...clientSourceIds];
      if (
        !retryIntent && effectiveSourceIds.length === 0
        && input.sourceSelection !== "none" && input.sourceSelection !== "selected"
        && effectiveCourseId
        && deps.listReadySourceIdsForCourse
      ) {
        effectiveSourceIds = await deps.listReadySourceIdsForCourse(
          scope,
          effectiveCourseId,
        );
      }

      if (!existing && input.contextAnchor && deps.studyContext?.resolve) {
        try {
          await deps.studyContext.resolve(scope, input.contextAnchor, {
            courseId: effectiveCourseId,
          });
        } catch (error) {
          const code = error && typeof error === "object" && "code" in error ? String(error.code) : "";
          const message = error instanceof Error ? error.message : "study context validation failed";
          if (code === "NOT_FOUND") throw new TutorServiceError("NOT_FOUND", message, 404);
          if (code === "VALIDATION") throw new TutorServiceError("VALIDATION", message, 400);
          if (code === "CONFLICT") throw new TutorServiceError("CONFLICT", message, 409);
          throw error;
        }
      }

      if (!existing) {
        const authorized = await authorizedChunksFor(scope, effectiveSourceIds, input.contextAnchor);
        if (clientSourceIds.length === 0) {
          // Keep the full readable pool so semantic retrieval can find differently worded material.
          effectiveSourceIds = effectiveSourceIds.filter(id =>
            authorized.some(chunk => chunk.sourceId === id),
          );
        } else if (effectiveSourceIds.some(id => !authorized.some(chunk => chunk.sourceId === id))) {
          throw new TutorServiceError("SOURCE_UNAVAILABLE", "所选材料尚无可读正文，请检查解析内容或取消选择后重试。", 422);
        }
        const selection = validatePageSelection(
          {
            sourceIds: effectiveSourceIds,
            currentPage: input.currentPage ?? input.contextAnchor?.page,
            chunkId: input.chunkId ?? input.contextAnchor?.chunkId,
          },
          authorized,
        );
        if (!selection.ok) {
          throw mapPageSelectionToHttp(selection.code);
        }
      }

      const attemptId = input.attemptId ?? input.contextAnchor?.attemptId;
      if (input.attemptId && input.contextAnchor?.attemptId && input.attemptId !== input.contextAnchor.attemptId) throw new TutorServiceError("VALIDATION", "context attempt mismatch", 400);
      const attempt = attemptId && deps.attempts ? await deps.attempts.assertAccess(scope, attemptId) : null;
      if (attemptId && !attempt) throw new TutorServiceError("NOT_FOUND", "attempt not found", 404);
      if (attempt && input.learningSessionId && input.learningSessionId !== attempt.sessionId) throw new TutorServiceError("VALIDATION", "attempt/session mismatch", 400);
      let learningSessionId = retryIntent ? retryIntent.learningSessionId
        : attempt?.sessionId ?? existing?.learningSessionId ?? input.learningSessionId ?? null;
      const unboundStudyAnchor = !examHelp && Boolean(
        input.contextAnchor?.blockId
        || input.contextAnchor?.itemVersionId
        || input.contextAnchor?.activityId,
      );
      if (!retryIntent && !attempt && (!shouldCreateLearningSession(input.mode) || (!existing && unboundStudyAnchor))) {
        learningSessionId = null;
      }

      // Replays keep their original job, and exam guidance does not need a model.
      if (!existing && discussion) {
        if (!await deps.tutorModelReady?.(scope, input.mode, true)) {
          throw new TutorServiceError("CONFLICT", "讨论需要两个不同的模型。请在设置里为「辅导 · 共同思考」选好主模型和备用模型。", 409);
        }
      } else if (!existing && !examHelp && deps.tutorModelReady && !await deps.tutorModelReady(scope, input.mode)) {
        throw new TutorServiceError("AI_MODEL_UNAVAILABLE", TUTOR_MODEL_SETUP_MESSAGE, 409);
      }
      const saved = await deps.conversations.appendSavedTurn({
        scope,
        conversationId: input.conversationId,
        text: input.text,
        mode: input.mode,
        clientKey: input.clientKey,
        privacy: "saved",
        sourceIds: effectiveSourceIds,
        learningSessionId,
        contextAnchor: input.contextAnchor, purpose: input.purpose,
        attemptId: attemptId ?? null,
        currentPage: input.currentPage ?? input.contextAnchor?.page ?? null,
        chunkId: input.chunkId ?? input.contextAnchor?.chunkId ?? null,
        strategyTemplateId: input.strategyTemplateId ?? null,
        ...(examHelpReplay ? { examHelpReplay } : {}),
      });

      return {
        jobId: saved.jobId,
        turnId: saved.turnId,
        learningSessionId: saved.learningSessionId === undefined ? learningSessionId : saved.learningSessionId,
        replayed: saved.replayed ?? Boolean(existing),
      };
    },
  };
}

export type TutorService = ReturnType<typeof createTutorService>;
