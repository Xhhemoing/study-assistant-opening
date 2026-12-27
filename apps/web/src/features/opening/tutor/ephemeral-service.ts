import { randomUUID } from "node:crypto";
import { EphemeralProvenanceError, mergeContextProvenanceRefs, type EphemeralProvenanceRepository } from "@aistudy/database";
import {
  providerOutputSchema,
  type StudyContextAnchor,
  type StudyExposureReceipt,
  type StudyIntentEvent,
  type EphemeralTurnInput,
  type EphemeralTurnResponse,
  type ProviderInput,
  type OpeningModelSnapshot,
  type ProviderOutput,
  type SourceChunk,
  type TutorMode,
  type TutorLearnerContext,
} from "@aistudy/contracts";
import { composerMessageText, inferComposerIntent, learningContinuationIntent, tutorLearnerContextInstruction, makeStudyLanguageSupport, studyIntentForMessage, studyIntentInstruction } from "@aistudy/domain";
import type { EphemeralSystemQueryService } from "../../../../../worker/src/runtime/system-query";
import { replyEphemeralSystemQuery } from "./ephemeral-system-query";
import { EphemeralServiceError } from "./ephemeral-error";
export { EphemeralServiceError } from "./ephemeral-error";
import {
  assertEphemeralInput,
  canProposeTask,
  ConversationPolicyError,
  renumberInlineCitations,
  resolveCitations,
  selectContext,
  stripEphemeralCandidates,
  tutorCitationsFromMarkdown,
} from "@aistudy/ai";
import { OpeningProviderError } from "@aistudy/ai";
import {
  actualCentsForOutput,
  isNotSentFailure,
  isBudgetReplayError,
  reservationCentsForInput,
  reservationTerms,
  runBudgetedCallWithReceipt,
  withModelFallback,
  type BudgetedRepository,
  type ReservationTerms,
  type ResolvedTaskModel,
  type ParentInteractionBudget,
} from "@aistudy/ai";
import {
  isImageOnlySourceChunks,
  makeTutorInstruction,
  VISION_REQUIRED_MESSAGE,
} from "../../../../../worker/src/jobs/tutor-turn";
import {
  enforceExplanationComplianceOnce,
  generateMissingSlotAppend,
  prepareTurnExplanationContract,
  type ExplanationProfileStore,
} from "../../../../../worker/src/runtime/compliant-explanation-gate";
import { runTutorGraphForTurn } from "../../../../../../packages/ai/src/tutor-graph";
import {
  validatePageSelection,
  type AuthorizedChunk,
} from "./page-selection";

export type EphemeralScope = { workspaceId: string; ownerUserId: string };

type CompleteWithSignal = (
  input: ProviderInput,
  signal?: AbortSignal,
  onTextDelta?: (delta: string) => void | Promise<void>,
) => Promise<ProviderOutput>;

export type EphemeralProvider = {
  complete: CompleteWithSignal;
};

export type EphemeralTutorDeps = {
  retrieveContext?: import("@aistudy/ai").MaterialRetriever;
  explanationProfile?: ExplanationProfileStore;
  learnerContext?: { read(scope: EphemeralScope, input: { courseId?: string | null; sourceIds: readonly string[] }): Promise<TutorLearnerContext | null>;
    assertCurrent(scope: EphemeralScope, context: TutorLearnerContext): Promise<void> };
  studyContext?: { resolve(scope: EphemeralScope, anchor: StudyContextAnchor, expected?: { courseId?: string | null; sourceIds?: readonly string[] }): Promise<StudyContextAnchor>; languageSupport?(scope: EphemeralScope, anchor: StudyContextAnchor): Promise<string | null>; sessionIntent?(scope: EphemeralScope, anchor: StudyContextAnchor): Promise<StudyIntentEvent | null> };
  exposures?: { deliver(scope: EphemeralScope, input: { releaseKey: string; contextAnchor: StudyContextAnchor; origin: "assistant"; kind: "hint" | "solution"; level: "hinted" | "revealed"; supportDomain: "unknown" | "language" }): Promise<StudyExposureReceipt> };
  systemQuery?: EphemeralSystemQueryService;
  sources: { listOwnedIds(scope: EphemeralScope, sourceIds: string[]): Promise<string[]> };
  chunks: { listForSources(scope: EphemeralScope, sourceIds: string[]): Promise<SourceChunk[]>; listChunksAtVersion?(scope: EphemeralScope, sourceId: string, version: number): Promise<SourceChunk[]> };
  privacy: {
    snapshot(scope: EphemeralScope): Promise<{ epoch: number; excludedSourceIds: string[] }>;
    currentEpoch(scope: EphemeralScope): Promise<number>;
  };
  provenance?: EphemeralProvenanceRepository;
  budget: BudgetedRepository;
  provider: EphemeralProvider | null;
  modelSnapshot?: OpeningModelSnapshot;
  resolveModel?: (scope: EphemeralScope, mode: TutorMode) => Promise<ResolvedTaskModel>;
  /** The user's explicit fallback for this mode's task; used only after a not-sent failure. */
  resolveFallbackModel?: (scope: EphemeralScope, mode: TutorMode) => Promise<ResolvedTaskModel | null>;
  pageImages?: (scope: EphemeralScope, input: { sourceIds: string[]; sourceVersions: Record<string, number>; physicalPage: number }) => Promise<ProviderInput["imageParts"]>;
  /** Package B/C: course membership ready pool when client sourceIds empty + courseId. */
  listReadySourceIdsForCourse?(scope: EphemeralScope, courseId: string): Promise<string[]>;
  config: {
    maxContextCharacters: number;
    reservedCents: number;
    maxOutputTokens: number;
    inputCentsPerMillion: number;
    outputCentsPerMillion: number;
  };
  now?: () => number;
  requestKey?: () => string;
};

function instructionFor(mode: TutorMode, message: Parameters<typeof makeTutorInstruction>[1]): string {
  const base = makeTutorInstruction(mode, message);
  if (!canProposeTask(mode)) return `${base} Do not create tasks.`;
  return base;
}

export function ephemeralExposureForMode(
  mode: TutorMode,
): { kind: "hint" | "solution"; level: "hinted" | "revealed" } {
  return mode === "explain"
    ? { kind: "solution", level: "revealed" }
    : { kind: "hint", level: "hinted" };
}

/** Known learning-context changes should invite a fresh question, not appear as a server failure. */
async function withLearnerContextError<T>(operation: () => Promise<T>): Promise<T> {
  try { return await operation(); } catch (error) {
    const code = error && typeof error === "object" && "code" in error ? error.code : null;
    if (code === "NOT_FOUND" || code === "CONFLICT") {
      throw new EphemeralServiceError("CONFLICT", "课程、学习记录或资料已变化，请重新发送问题。", 409);
    }
    throw error;
  }
}

export function createEphemeralTutorService(deps: EphemeralTutorDeps) {
  return {
    async replyEphemeral(
      scope: EphemeralScope,
      request: EphemeralTurnInput,
      signal?: AbortSignal,
      onTextDelta?: (delta: string) => void | Promise<void>,
    ): Promise<EphemeralTurnResponse> {
      try {
        assertEphemeralInput(request);
      } catch (error) {
        if (error instanceof ConversationPolicyError) {
          throw new EphemeralServiceError("VALIDATION", error.message, error.status);
        }
        throw error;
      }
      if (signal?.aborted) {
        throw new EphemeralServiceError("ABORTED", "ephemeral request aborted", 499);
      }
      const resolved = inferComposerIntent({ ...request,
        purpose: request.purpose ?? (learningContinuationIntent(request.text) ? "answer" : undefined),
        practiceMode: Boolean(request.contextAnchor?.attemptId || request.contextAnchor?.activityId),
      });
      let input = { ...request, ...resolved };
      const examHelp = request.contextAnchor?.purpose === "exam_help";
      if (!examHelp && ["plan", "teach"].includes(resolved.purpose)) throw new EphemeralServiceError("VALIDATION", "规划与教学提案需要切换到保存的对话后创建。", 409);
      if (!examHelp && resolved.querySystem) {
        if (!deps.systemQuery?.enabled() || !deps.provenance) throw new EphemeralServiceError("SYSTEM_QUERY_DISABLED", "系统记录查询暂未开启。", 409);
        return replyEphemeralSystemQuery({ systemQuery: deps.systemQuery, provenance: deps.provenance, requestId: deps.requestKey }, scope, { ...input, text: composerMessageText(input.text) }, signal);
      }
      if (input.contextAnchor && !deps.studyContext) throw new EphemeralServiceError("VALIDATION", "study context resolver unavailable", 409);
      const contextAnchor = input.contextAnchor ? await deps.studyContext!.resolve(scope, input.contextAnchor, { courseId: input.courseId }) : undefined;
      const sessionIntent = contextAnchor ? await deps.studyContext?.sessionIntent?.(scope, contextAnchor) : null;
      if (request.mode === undefined) input = { ...input, mode: inferComposerIntent({ ...request,
        practiceMode: Boolean(contextAnchor?.attemptId || contextAnchor?.activityId), studyIntent: sessionIntent,
      }).mode };
      const requiresExposureRecorder = Boolean(
        contextAnchor?.attemptId
        || contextAnchor?.itemVersionId
        || contextAnchor?.activityId
        || contextAnchor?.blockId,
      );
      if (requiresExposureRecorder && !deps.exposures) throw new EphemeralServiceError("VALIDATION", "help delivery recorder unavailable", 409);
      if (contextAnchor?.purpose === "language_support") {
        if (!deps.exposures) throw new EphemeralServiceError("VALIDATION", "language delivery recorder unavailable", 409);
        const canonicalQuestion = await deps.studyContext?.languageSupport?.(scope, contextAnchor) ?? null;
        const privacy = await deps.privacy.snapshot(scope);
        const exposureReceipt = await deps.exposures.deliver(scope, { releaseKey: `ephemeral:${input.clientKey ?? deps.requestKey?.() ?? randomUUID()}`,
          contextAnchor, origin: "assistant", supportDomain: "language", kind: "hint", level: "hinted" });
        return { text: makeStudyLanguageSupport(canonicalQuestion), contextAnchor, exposureReceipt, citedChunkIds: [], candidates: [],
          requestId: null, inputTokens: 0, outputTokens: 0, citations: [], provenanceId: null, privacyEpoch: privacy.epoch, historyDiscarded: input.history.length > 0 };
      }
      if (examHelp || contextAnchor?.purpose === "exam_help") {
        const resolvedExamAnchor: StudyContextAnchor = contextAnchor ?? {
          purpose: "exam_help",
          ...(input.courseId ? { courseId: input.courseId } : {}),
        };
        const examGraph = runTutorGraphForTurn({
          originalQuestion: input.text,
          currentAnswer: null,
          effectiveGrading: null,
          anchorPurpose: "exam_help",
          tutorMode: input.mode,
        });
        const examText = examGraph.kind === "pure_short_circuit" ? examGraph.text : "";
        const privacy = await deps.privacy.snapshot(scope);
        if (signal?.aborted) throw new EphemeralServiceError("ABORTED", "ephemeral request aborted", 499);
        const exposureReceipt = deps.exposures
          ? await deps.exposures.deliver(scope, {
              releaseKey: `ephemeral:${input.clientKey ?? deps.requestKey?.() ?? randomUUID()}`,
              contextAnchor: resolvedExamAnchor,
              origin: "assistant",
              supportDomain: "unknown",
              kind: "hint",
              level: "hinted",
            })
          : undefined;
        if (onTextDelta && examText) {
          if (signal?.aborted) throw new EphemeralServiceError("ABORTED", "ephemeral request aborted", 499);
          if (await deps.privacy.currentEpoch(scope) !== privacy.epoch) {
            throw new EphemeralServiceError("PRIVACY_CHANGED", "隐私设置已变化，本次回答已停止。", 409);
          }
          await onTextDelta(examText);
        }
        return {
          text: examText,
          contextAnchor: resolvedExamAnchor,
          ...(exposureReceipt ? { exposureReceipt } : {}),
          citedChunkIds: [],
          candidates: [],
          requestId: null,
          inputTokens: 0,
          outputTokens: 0,
          citations: [],
          provenanceId: null,
          privacyEpoch: privacy.epoch,
          historyDiscarded: input.history.length > 0,
        };
      }
      const clientSourceIds = [...input.sourceIds];
      const effectiveCourseId = input.courseId ?? contextAnchor?.courseId ?? undefined;
      // Explicit client sourceIds outrank course pool. Empty + courseId → membership fill.
      let resolvedSourceIds = input.sourceSelection === "none" ? [] : clientSourceIds.length === 0 && contextAnchor?.sourceId ? [contextAnchor.sourceId] : [...clientSourceIds];
      if (
        resolvedSourceIds.length === 0
        && input.sourceSelection !== "none" && input.sourceSelection !== "selected"
        && effectiveCourseId
        && deps.listReadySourceIdsForCourse
      ) {
        resolvedSourceIds = await deps.listReadySourceIdsForCourse(scope, effectiveCourseId);
      }
      const owned = new Set(resolvedSourceIds.length
        ? await deps.sources.listOwnedIds(scope, resolvedSourceIds)
        : []);
      const missing = resolvedSourceIds.filter((id) => !owned.has(id));
      if (missing.length) {
        throw new EphemeralServiceError("NOT_FOUND", "source is not in this workspace", 404);
      }
      const privacy = await deps.privacy.snapshot(scope);
      const excluded = new Set(privacy.excludedSourceIds.map(id => id.toLowerCase()));
      let allowedSourceIds = resolvedSourceIds.filter(id => !excluded.has(id.toLowerCase()));
      if (resolvedSourceIds.length && !allowedSourceIds.length) {
        throw new EphemeralServiceError("SOURCE_EXCLUDED", "所选材料已停止供 AI 使用，请取消选择后重试。", 409);
      }
      const epochChanged = input.history.length > 0 && input.historyPrivacyEpoch !== privacy.epoch;
      let chunks = (allowedSourceIds.length
        ? await deps.chunks.listForSources(scope, allowedSourceIds)
        : []).filter((chunk) => Boolean(chunk.text.trim()) || Boolean(chunk.imageObjectKey?.trim()));
      if (contextAnchor?.sourceId && contextAnchor.sourceVersion != null) {
        if (!allowedSourceIds.includes(contextAnchor.sourceId)) throw new EphemeralServiceError("CONFLICT", "selected anchor material is outside request sources", 409);
        if (chunks.some(chunk => chunk.sourceId === contextAnchor.sourceId && chunk.sourceVersion !== contextAnchor.sourceVersion) || !chunks.some(chunk => chunk.sourceId === contextAnchor.sourceId)) {
          if (!deps.chunks.listChunksAtVersion) throw new EphemeralServiceError("CONFLICT", "selected material version unavailable", 409);
          const pinned = await deps.chunks.listChunksAtVersion(scope, contextAnchor.sourceId, contextAnchor.sourceVersion);
          if (!pinned.length || pinned.some(chunk => chunk.sourceVersion !== contextAnchor.sourceVersion)) throw new EphemeralServiceError("CONFLICT", "selected material version unavailable", 409);
          chunks = [...chunks.filter(chunk => chunk.sourceId !== contextAnchor.sourceId), ...pinned];
        }
      }
      const selectedPage = input.currentPage ?? contextAnchor?.page;
      const selectedChunk = input.chunkId ?? contextAnchor?.chunkId;
      if (input.currentPage != null && contextAnchor?.page != null && input.currentPage !== contextAnchor.page
        || input.chunkId != null && contextAnchor?.chunkId != null && input.chunkId !== contextAnchor.chunkId) throw new EphemeralServiceError("CONFLICT", "page selection differs from study context", 409);
      if (clientSourceIds.length === 0) {
        // Auto/course-pool path: drop unreadables instead of failing the whole pool.
        allowedSourceIds = allowedSourceIds.filter(id =>
          chunks.some(chunk => chunk.sourceId === id),
        );
      } else if (allowedSourceIds.some(id => !chunks.some(chunk => chunk.sourceId === id))) {
        throw new EphemeralServiceError("SOURCE_UNAVAILABLE", "所选材料尚无可读正文，请检查解析内容或取消选择后重试。", 422);
      }
      const authorized: AuthorizedChunk[] = chunks.map(({ id, sourceId, page }) => ({ id, sourceId, page }));
      const selection = validatePageSelection(
        { ...input, sourceIds: allowedSourceIds, currentPage: selectedPage, chunkId: selectedChunk },
        authorized,
      );
      if (!selection.ok) {
        throw new EphemeralServiceError(selection.code, selection.code, 422);
      }
      const imageOnlySources = isImageOnlySourceChunks(chunks);
      const preferPage = selectedPage ?? (imageOnlySources ? 1 : undefined);
      const requestId = input.clientKey ? `eph:${input.clientKey}` : deps.requestKey?.() ?? `eph:${randomUUID()}`;
      // Preserve the key older deployments can read. The ledger uses this
      // encoded family when the globally unique key belongs to another turn.
      const alternateRequestFamily = input.clientKey
        ? `eph-v2:${scope.workspaceId}:${Buffer.from(input.clientKey, "utf16le").toString("base64url")}`
        : undefined;
      const parentBudget: ParentInteractionBudget = { id: `study-ephemeral:${scope.workspaceId}:${input.clientKey ?? requestId}` };
      const retrievalInput = {
        // The repository validates ownership for this selected course; materialUse
        // is chosen here, never read from the client request or model output.
        courseContext: { courseId: contextAnchor?.courseId ?? input.courseId ?? null,
          materialUse: contextAnchor?.attemptId || contextAnchor?.itemVersionId ? "practice" as const : "citation" as const },
        chunks,
        sourceIds: allowedSourceIds,
        query: input.text,
        maxCharacters: deps.config.maxContextCharacters,
        preferChunkId: selectedChunk ?? undefined,
        preferPage,
        // Embedding has one exact attempt and keeps its original replay key.
        operationId: requestId,
        parentBudget,
        signal,
      };
      if (allowedSourceIds.length && !deps.retrieveContext) throw new EphemeralServiceError("CONFLICT", "资料用途校验暂不可用，请稍后重试。", 409);
      const retrieved = deps.retrieveContext ? await withLearnerContextError(() => deps.retrieveContext!(scope, retrievalInput)) : null;
      if (allowedSourceIds.length && !retrieved?.assertCurrent) throw new EphemeralServiceError("CONFLICT", "资料用途凭据不可用，请重新发送问题。", 409);
      const assertMaterialsCurrent = () => withLearnerContextError(async () => { await retrieved?.assertCurrent?.(); });
      const context = retrieved?.chunks ?? selectContext(retrievalInput);
      const historyToResolve = epochChanged ? [] : input.history;
      const historyRefs = historyToResolve.length ? await deps.provenance?.resolveHistory(scope, historyToResolve, privacy.epoch) ?? null : null;
      const historyDiscarded = epochChanged || (historyToResolve.length > 0 && historyRefs === null);
      const history = historyDiscarded ? [] : historyToResolve;
      const assertHistoryCurrent = async () => {
        if (history.length && await deps.provenance!.resolveHistory(scope, history, privacy.epoch) === null) {
          throw new EphemeralServiceError("PRIVACY_CHANGED", "关联学习记忆已不可用，请重新提问。", 409);
        }
      };
      // Discarded/unverified temporary history cannot turn a first request into a repeat.
      if (request.mode === undefined) input = { ...input, mode: inferComposerIntent({ ...request, history,
        practiceMode: Boolean(contextAnchor?.attemptId || contextAnchor?.activityId), studyIntent: sessionIntent,
      }).mode };
      const learnerContext = deps.learnerContext ? await withLearnerContextError(() => deps.learnerContext!.read(scope, {
        courseId: input.courseId ?? contextAnchor?.courseId, sourceIds: allowedSourceIds })) : null;
      let streamedExposure: StudyExposureReceipt | undefined;
      const deliverHelp = async () => {
        if (!streamedExposure && contextAnchor && deps.exposures) {
          const exposure = ephemeralExposureForMode(input.mode);
          streamedExposure = await deps.exposures.deliver(scope, {
            releaseKey: `ephemeral:${input.clientKey ?? requestId}`,
            contextAnchor,
            origin: "assistant",
            supportDomain: "unknown",
            kind: exposure.kind,
            level: exposure.level,
          });
        }
        return streamedExposure;
      };
      const emitText = onTextDelta ? async (delta: string) => {
        if (!delta) return;
        if (signal?.aborted) throw new EphemeralServiceError("ABORTED", "ephemeral request aborted", 499);
        await assertMaterialsCurrent();
        if (await deps.privacy.currentEpoch(scope) !== privacy.epoch) {
          throw new EphemeralServiceError("PRIVACY_CHANGED", "隐私设置已变化，本次回答已停止。", 409);
        }
        await assertHistoryCurrent();
        // A partial hint already shown to the learner must count even if the stream later fails.
        await deliverHelp();
        await assertMaterialsCurrent();
        await assertHistoryCurrent();
        await onTextDelta(delta);
      } : undefined;
      let selected: ResolvedTaskModel | undefined;
      let selectedRequestId = requestId;
      try {
        selected = await deps.resolveModel?.(scope, input.mode);
      } catch (error) {
        const fallback = isNotSentFailure(error) && deps.resolveFallbackModel ? await deps.resolveFallbackModel(scope, input.mode) : null;
        if (!fallback) throw error;
        selected = fallback;
        // Tell the ledger this is the fallback route. The ledger keeps this
        // suffix as the real attempt when it starts a family, while fencing
        // the canonical and alternate keys for older readers.
        selectedRequestId = `${requestId}:fallback`;
      }
      if (imageOnlySources && selected?.supportsVision !== true) {
        throw new EphemeralServiceError("VISION_REQUIRED", VISION_REQUIRED_MESSAGE, 422);
      }
      const pageForImages = selectedPage ?? (imageOnlySources ? 1 : null);
      const imageSourceVersions = new Map(chunks.filter(chunk => allowedSourceIds.includes(chunk.sourceId))
        .map(chunk => [chunk.sourceId, chunk.sourceVersion]));
      const sourceVersions = Object.fromEntries(imageSourceVersions);
      const imageParts = selected?.supportsVision && pageForImages != null && deps.pageImages
        ? await deps.pageImages(scope, { sourceIds: allowedSourceIds, sourceVersions, physicalPage: pageForImages }) : [];
      const imageSourceRefs = imageParts.map(image => {
        const sourceId = image.sourceId;
        const sourceVersion = sourceId === undefined ? undefined : imageSourceVersions.get(sourceId);
        if (sourceId === undefined || sourceVersion === undefined) {
          throw new EphemeralServiceError("SOURCE_UNAVAILABLE", "图片来源不可用，请重新选择材料后重试。", 422);
        }
        return { sourceId, sourceVersion };
      });
      const contextSourceRefs = mergeContextProvenanceRefs(
        context.map(({ sourceId, sourceVersion }) => ({ sourceId, sourceVersion })), imageSourceRefs,
        historyRefs ?? [], learnerContext?.sourceRefs ?? [],
      );
      const preparedExplanation = await prepareTurnExplanationContract({
        store: deps.explanationProfile ?? null,
        scope,
        userMessage: composerMessageText(input.text),
        previousQuestion: history.filter(item => item.role === "user").at(-1)?.text,
        mode: input.mode,
        format: onTextDelta ? "markdown" : "answer",
        courseTitle: learnerContext?.title ?? null,
        spoilerGuard: { enabled: input.mode === "hint" },
        // Ephemeral turns NEVER persist user text or directives to database.
        allowPersist: false,
      });
      const explanationContract = preparedExplanation.contract;
      const shouldBufferEphemeralStream = Boolean(onTextDelta && explanationContract.requiresFullBufferBeforeFlush);
      const providerInput: ProviderInput = {
        instruction: instructionFor(input.mode, { text: input.text })+tutorLearnerContextInstruction(learnerContext)+studyIntentInstruction(studyIntentForMessage(sessionIntent, composerMessageText(input.text))),
        text: input.text,
        history: history.map(({ role, text }) => ({ role, text })),
        chunks: context,
        mode: input.mode,
        maxOutputTokens: deps.config.maxOutputTokens,
        mediaCapability: imageParts.length ? "text_plus_page_images" : "text_only",
        imageParts,
        ...(onTextDelta ? { outputFormat: "markdown" as const } : {}),
        explanationContract,
      };
      const confirmedNotSentFailures = new Set<unknown>();
      const authorizeEphemeralSend = async () => {
        await assertMaterialsCurrent();
        if (learnerContext) await withLearnerContextError(() => deps.learnerContext!.assertCurrent(scope, learnerContext));
        const epoch = await deps.privacy.currentEpoch(scope);
        if (epoch !== privacy.epoch) {
          throw new EphemeralServiceError("PRIVACY_CHANGED", "隐私设置已变化，本次未发送。请确认材料后重新提问。", 409);
        }
        if (signal?.aborted) {
          throw new EphemeralServiceError("ABORTED", "ephemeral request aborted before sending", 499);
        }
        await assertMaterialsCurrent();
        await assertHistoryCurrent();
      };
      const callWith = async (model: ResolvedTaskModel | undefined, callRequestId: string) => {
        const terms: ReservationTerms = model
          ? reservationTerms(model, providerInput, deps.config.reservedCents)
          : (() => {
              const rates = { inputCentsPerMillion: deps.config.inputCentsPerMillion, outputCentsPerMillion: deps.config.outputCentsPerMillion };
              return {
                reservedCents: Math.max(deps.config.reservedCents, reservationCentsForInput(JSON.stringify(providerInput), providerInput.maxOutputTokens, rates)),
                actualCents: (settled: ProviderOutput) => actualCentsForOutput(settled, rates),
              };
            })();
        let releasedNotSent = false;
        return runBudgetedCallWithReceipt({
          provider: model?.provider ?? deps.provider,
          modelSnapshot: model?.modelSnapshot ?? deps.modelSnapshot,
          budget: {
            ...deps.budget,
            release: async (operationId, reason) => {
              const result = await deps.budget.release(operationId, reason);
              if (reason === "not_sent") releasedNotSent = true;
              return result;
            },
          },
          input: providerInput,
          parentBudget,
          requestId: callRequestId,
          requestFamily: requestId,
          alternateRequestFamily,
          resultRef: `ephemeral:${requestId}`,
          reservedCents: terms.reservedCents,
          // Paid calls settle at least 1 cent; free-tier calls settle at zero.
          actualCents: (settled) => terms.requestCapPerDay ? 0 : Math.max(1, terms.actualCents(settled)),
          ...(terms.requestCapPerDay ? { requestCapPerDay: terms.requestCapPerDay } : {}),
          signal,
          ...(emitText && !shouldBufferEphemeralStream ? { onTextDelta: emitText } : {}),
          beforeSend: authorizeEphemeralSend,
        }).catch((error: unknown) => {
          // Keep fallback semantics; only an acknowledged pre-send release may
          // authorize a later explicit user attempt.
          if (releasedNotSent && error instanceof OpeningProviderError && isNotSentFailure(error)) {
            confirmedNotSentFailures.add(error);
          }
          throw error;
        });
      };
      let completed: Awaited<ReturnType<typeof callWith>>;
      let activeModel = selected;
      let activeRequestId = selectedRequestId;
      try {
        completed = selected && deps.resolveFallbackModel && selectedRequestId === requestId
          ? await withModelFallback({
              primary: async () => selected!,
              fallback: () => deps.resolveFallbackModel!(scope, input.mode),
              operationId: requestId,
              run: (model, operationId) => {
                activeModel = model;
                activeRequestId = operationId;
                return callWith(model, operationId);
              },
            })
          : await callWith(selected, selectedRequestId);
      } catch (error) {
        const childNotSent = confirmedNotSentFailures.has(error) || isBudgetReplayError(error)
          && error.disposition.kind === "released"
          && ["not_sent", "cancelled"].includes(error.disposition.reason ?? "");
        if (childNotSent && await deps.budget.isParentNotSent?.(parentBudget.id) === true) {
          throw new EphemeralServiceError("EPHEMERAL_REQUEST_NOT_SENT",
            "这次临时请求确定未发送。问题已保留；修复模型设置或稍后再次点击发送，将作为一次新尝试。", 409);
        }
        if (isBudgetReplayError(error)) throw new EphemeralServiceError(error.code,
          error.disposition.kind === "completed" ? "这次临时请求已完成；为保护临时内容，服务器未保存可重放的正文。请确认后另发一条新请求。" : "这次临时请求已发送或结果尚未确认，请勿自动重发。", 409);
        if (error instanceof OpeningProviderError) throw error;
        throw error;
      }
      await assertMaterialsCurrent();
      let validated = providerOutputSchema.parse(completed.output);
      const repairProvider = activeModel?.provider ?? deps.provider;
      const runEphemeralRepair = repairProvider
        ? async (repairPrompt: { system: string; user: string; maxOutputTokens: number }) => {
            const repairInput: ProviderInput = {
              instruction: repairPrompt.system,
              text: repairPrompt.user,
              mode: input.mode,
              chunks: [],
              imageParts: [],
              mediaCapability: "text_only",
              outputFormat: "markdown",
              maxOutputTokens: repairPrompt.maxOutputTokens,
            };
            const repairTerms: ReservationTerms = activeModel
              ? reservationTerms(activeModel, repairInput, deps.config.reservedCents)
              : (() => {
                  const rates = { inputCentsPerMillion: deps.config.inputCentsPerMillion, outputCentsPerMillion: deps.config.outputCentsPerMillion };
                  return {
                    reservedCents: Math.max(deps.config.reservedCents, reservationCentsForInput(JSON.stringify(repairInput), repairInput.maxOutputTokens, rates)),
                    actualCents: (settled: ProviderOutput) => actualCentsForOutput(settled, rates),
                  };
                })();
            // Workspace-isolated repair key avoids cross-workspace UNIQUE(request_id) collisions
            // when two workspaces supply the same clientKey, while staying distinct from primary family.
            const fallbackTag = activeRequestId.endsWith(":fallback") ? ":fallback" : "";
            const repairCallId = alternateRequestFamily
              ? `${alternateRequestFamily}${fallbackTag}:compliance-repair`
              : `${activeRequestId}:compliance-repair`;
            const repaired = await runBudgetedCallWithReceipt({
              provider: repairProvider,
              modelSnapshot: activeModel?.modelSnapshot ?? deps.modelSnapshot,
              budget: deps.budget,
              input: repairInput,
              parentBudget,
              requestId: repairCallId,
              requestFamily: repairCallId,
              resultRef: `ephemeral:${requestId}:repair`,
              reservedCents: repairTerms.reservedCents,
              actualCents: (settled) => repairTerms.requestCapPerDay ? 0 : Math.max(1, repairTerms.actualCents(settled)),
              ...(repairTerms.requestCapPerDay ? { requestCapPerDay: repairTerms.requestCapPerDay } : {}),
              signal,
              beforeSend: authorizeEphemeralSend,
            });
            return repaired.output.text.trim() || null;
          }
        : undefined;
      if (!onTextDelta || shouldBufferEphemeralStream) {
        const enforced = await enforceExplanationComplianceOnce({
          draftText: validated.text,
          question: input.text.slice(-3000),
          history,
          contract: explanationContract,
          mode: input.mode,
          runRepairCall: runEphemeralRepair,
        });
        validated = { ...validated, text: enforced.text };
        if (emitText && shouldBufferEphemeralStream) {
          await emitText(validated.text);
        }
      } else {
        const { addition } = await generateMissingSlotAppend({
          streamedText: validated.text,
          contract: explanationContract,
          mode: input.mode,
          runAppendCall: runEphemeralRepair,
        });
        if (addition) {
          if (emitText) await emitText(`\n\n${addition}`);
          validated = { ...validated, text: `${validated.text.trimEnd()}\n\n${addition}` };
        }
      }
      const streamedCitations = onTextDelta ? tutorCitationsFromMarkdown(validated.text, context) : null;
      if (signal?.aborted) throw new EphemeralServiceError("ABORTED", "ephemeral request aborted", 499);
      let provenanceId: string | null = null;
      try {
        await assertHistoryCurrent();
        provenanceId = await deps.provenance?.record(scope, {
          reservationId: completed.reservation.id, requestId: completed.reservation.requestId, privacyEpoch: privacy.epoch, contextSourceRefs,
          ...(history.length && !historyRefs?.verifiedLineage ? { verifiedLineage: false as const } : {}),
          ...(historyRefs?.originTurnIds?.length ? { originTurnIds: historyRefs.originTurnIds } : {}),
        }) ?? null;
      } catch (error) {
        if (error instanceof EphemeralProvenanceError) {
          throw new EphemeralServiceError(error.code, error.code === "PRIVACY_CHANGED" ? "隐私设置已变化，本轮内容未保存。请确认材料后重新提问。" : "临时来源凭据不可用。", error.code === "NOT_FOUND" ? 404 : 409);
        }
        throw error;
      }
      const allowed = new Set(context.map((chunk) => chunk.id));
      const citedChunkIds = (streamedCitations?.citedChunkIds ?? validated.citedChunkIds).filter((id) => allowed.has(id));
      // Soft-filter unknown ids first; resolve only authorized context chunks (never fabricate).
      const citations = resolveCitations(citedChunkIds, context);
      // Echo effectiveSourceIds only when server changed selection vs client input.
      const selectionChanged =
        clientSourceIds.length === 0 && allowedSourceIds.length > 0;
      const exposureReceipt = await deliverHelp();
      await assertMaterialsCurrent();
      await assertHistoryCurrent();
      return {
        ...(contextAnchor ? { contextAnchor } : {}),
        ...(exposureReceipt ? { exposureReceipt } : {}),
        ...stripEphemeralCandidates({
          ...validated,
          // Model markers index its own (unfiltered) list.
          text: streamedCitations?.text ?? renumberInlineCitations(validated.text, validated.citedChunkIds, citations),
          citedChunkIds,
        }),
        citations,
        provenanceId,
        privacyEpoch: privacy.epoch,
        historyDiscarded,
        ...(selectionChanged ? { effectiveSourceIds: allowedSourceIds } : {}),
      };
    },
  };
}

export type EphemeralTutorService = ReturnType<typeof createEphemeralTutorService>;
