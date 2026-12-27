import { ephemeralTurnInputSchema, type TutorMode } from "@aistudy/contracts";
import { composerMessageText, inferComposerIntent } from "@aistudy/domain";
import "server-only";
import { createOpeningAttemptService } from "./learning/attempt-service";
import { createOpeningTeachingActivityService } from "./teaching/activity-service";
import { createOpeningTeachingContentService } from "./teaching/teaching-content-service";
import { createOpeningTeachingCommandService } from "./teaching/command-service";
import { createOpeningTeachingResumeService } from "./teaching/resume-service";
import {
  createOpeningTutorLearnerContextRepository, createOpeningConversationRepository, readOpeningConversationSelection, readOpeningSavedTurnRetry,
  createOpeningStudyContextRepository, createOpeningStudyExposureRepository,
  createOpeningLearningRepository, createOpeningLearningAttemptRepository, readOpeningCourseEvidence, readOpeningCourseObservationHeads,
  createOpeningSourceChunksRepository,
  createOpeningCourseReadySourcesRepository,
  type OpeningConversationRepository,
  type OpeningConversationScope,
  type OpeningSourceChunksRepository,
} from "@aistudy/database";
import type { Sql } from "postgres";
import { getAuthRuntime } from "../../server/runtime";
import { requirePrincipal } from "../auth/service";
import { createOpeningObservationService } from "./learning/observation-service";
import { createOpeningLearningReadService } from "./learning/read-service";
import { createTutorService, type TutorService } from "./tutor/tutor-service";
import { createOpeningPlanService } from "./planning/plan-service";
import { createSqlLearnerSnapshotService } from "./planning/learner-snapshot-runtime";
import {
  createEphemeralTutorService,
  EphemeralServiceError,
  type EphemeralScope,
  type EphemeralProvider,
  type EphemeralTutorService,
} from "./tutor/ephemeral-service";
import {
  createOpeningAiSettingsRepository,
  createOpeningBudgetRepository,
  createOpeningEphemeralProvenanceRepository,
  createOpeningPrivacyRepository,
  createOpeningSourceRepository,
  createOpeningSourceEmbeddingsRepository,
} from "@aistudy/database";
import { loadFeatureSwitches, loadOpeningEmbeddingConfig, loadOpeningModelCatalog, loadOpeningTutorConfig, loadOpeningUploadQuota } from "@aistudy/config";
import { createOpeningMaterialRetriever, retrievalBudgetId } from "../../../../worker/src/runtime/material-retrieval";
import { distinctTutorModels, resolveTutorFallbackModel, resolveTutorModel } from "../../../../worker/src/runtime/model-gateway";
import { createSourcePageImages, openingPageStorage } from "../../../../worker/src/runtime/source-page-images";
import { createDbSystemQueryService } from "../../../../worker/src/runtime/system-query";
import { replyEphemeralSystemQuery } from "./tutor/ephemeral-system-query";
import { OpeningModelRoutingError, type SystemQueryPlanner } from "@aistudy/ai";

export async function requireOpeningScope(request: Request) {
  const runtime = getAuthRuntime();
  const principal = await requirePrincipal(runtime, request);
  return {
    runtime,
    principal,
    scope: {
      workspaceId: principal.workspaceId,
      ownerUserId: principal.userId,
    },
    sql: runtime.sql,
  };
}

export function getTutorService(sql: Sql): TutorService {
  const conversations: OpeningConversationRepository =
    createOpeningConversationRepository(sql);
  const sourceChunks: OpeningSourceChunksRepository =
    createOpeningSourceChunksRepository(sql);
  return createTutorService({ conversations, sourceChunks, attempts: createOpeningLearningAttemptRepository(sql),
    readFailedTurnRetry: (scope, conversationId, assistantTurnId) => readOpeningSavedTurnRetry(sql, scope, conversationId, assistantTurnId),
    studyContext: createOpeningStudyContextRepository(sql),
    systemQueryEnabled: () => loadFeatureSwitches().systemQuery,
    readSelection: (scope, id) => readOpeningConversationSelection(sql, scope, id),
    listReadySourceIdsForCourse: (scope, courseId) =>
      createOpeningCourseReadySourcesRepository(sql).listReadySourceIdsForCourse(scope, courseId),
    tutorModelReady: (scope, mode, discussion) => tutorModelReady(sql, scope, mode, discussion),
  });
}

/**
 * Same routing the worker uses (resolveTutorModel → user fallback). Only a routing verdict
 * (missing key, removed/unavailable model) blocks the send; anything else is left to the
 * worker so a transient lookup problem never turns into a false "not configured".
 */
async function tutorModelReady(sql: Sql, scope: OpeningConversationScope, mode: TutorMode, discussion = false): Promise<boolean> {
  try {
    const primary = await resolveTutorModel(sql, scope, mode);
    if (discussion) {
      const reviewer = await resolveTutorFallbackModel(sql, scope, mode);
      return Boolean(reviewer && distinctTutorModels(primary, reviewer));
    }
    return true;
  } catch (error) {
    if (discussion) {
      if (error instanceof OpeningModelRoutingError) return false;
      throw error;
    }
    if (!(error instanceof OpeningModelRoutingError)) return true;
    try {
      return Boolean(await resolveTutorFallbackModel(sql, scope, mode));
    } catch (fallbackError) {
      return !(fallbackError instanceof OpeningModelRoutingError);
    }
  }
}

export function getObservationService(sql: Sql) {
  return createOpeningObservationService(
    createOpeningLearningRepository(sql),
  );
}

export function getLearningReadService(sql: Sql) {
  const repo = createOpeningLearningRepository(sql);
  return createOpeningLearningReadService({
    assertOwnedCourse: (scope, courseId) => repo.assertOwnedCourse(scope, courseId),
    readCourseEvidence: (scope, courseId) => readOpeningCourseEvidence(sql, scope, courseId),
    readCourseObservationHeads: (scope, courseId) => readOpeningCourseObservationHeads(sql, scope, courseId),
  });
}

export function getPlanService(sql: import("postgres").Sql) {
  const snapshots = createSqlLearnerSnapshotService(sql);
  return createOpeningPlanService(sql, {
    adaptive: {
      enabled: () => loadFeatureSwitches().adaptivePlanning,
      readSnapshot: (scope, input) => snapshots.read(scope, input),
      onSnapshotFailure: () => console.warn("Opening adaptive draft fell back to rule planning"),
    },
  });
}

type EphemeralConfig = {
  maxContextCharacters: number;
  reservedCents: number;
  maxOutputTokens: number;
  inputCentsPerMillion: number;
  outputCentsPerMillion: number;
};

let ephemeralOverride: { provider: EphemeralProvider | null; config: EphemeralConfig } | null = null;

/** Test seam. Production uses loadOpeningModel and never claims vendor zero-retention. */
export function setEphemeralTutorDepsForTests(
  deps: { provider: EphemeralProvider | null; config: EphemeralConfig } | null,
): void {
  ephemeralOverride = deps;
}

export function getEphemeralTutorService(sql: Sql, options: { queryPlanner?: SystemQueryPlanner } = {}): EphemeralTutorService {
  return { replyEphemeral(scope, input, signal, onTextDelta) {
    const request = ephemeralTurnInputSchema.parse(input);
    const resolved = inferComposerIntent(request);
    if (resolved.querySystem) return replyEphemeralSystemQuery({ systemQuery: createDbSystemQueryService(sql, "web", { planner: options.queryPlanner }),
      provenance: createOpeningEphemeralProvenanceRepository(sql) }, scope, { ...request, ...resolved, text: composerMessageText(request.text) }, signal);
    return getModelEphemeralTutorService(sql).replyEphemeral(scope, request, signal, onTextDelta);
  } };
}

function getModelEphemeralTutorService(sql: Sql): EphemeralTutorService {
  const override = ephemeralOverride;
  const catalog = override ? null : loadOpeningModelCatalog();
  const embeddingConfig = override ? null : loadOpeningEmbeddingConfig();
  const tutor = override?.config ?? { ...loadOpeningTutorConfig(), inputCentsPerMillion: 0, outputCentsPerMillion: 0 };
  const budgetRepo = createOpeningBudgetRepository(sql, {
    envCapCents: catalog?.dailyCapCents ?? 100_000, dailyQuotaMode: catalog?.dailyQuotaMode ?? "limited", parentCapCents: catalog?.parentCapCents ?? 2000,
    pricingConfigured: Boolean(embeddingConfig && embeddingConfig.inputCentsPerMillion > 0 || catalog?.models.some(m => m.inputCentsPerMillion > 0 && m.outputCentsPerMillion > 0)),
  });
  const sources = createOpeningSourceRepository(sql, { quota: loadOpeningUploadQuota() });
  const embeddings = createOpeningSourceEmbeddingsRepository(sql);
  const chunks = createOpeningSourceChunksRepository(sql);
  const privacySnapshot = (scope: EphemeralScope) => sql.begin("isolation level repeatable read read only", async tx => {
    const owners = await tx`SELECT id FROM workspaces WHERE id=${scope.workspaceId} AND owner_user_id=${scope.ownerUserId}`;
    if (!owners.length) throw new EphemeralServiceError("NOT_FOUND", "workspace not found", 404);
    const privacy = createOpeningPrivacyRepository(tx);
    return {
      epoch: await privacy.getWorkspaceEpoch(scope),
      excludedSourceIds: await privacy.listExcludedSourceIds(scope),
    };
  });
  return {
    replyEphemeral(scope, input, signal, onTextDelta) {

      const aiSettingsRepo = createOpeningAiSettingsRepository(sql);
      return createEphemeralTutorService({
        retrieveContext: createOpeningMaterialRetriever(sql, budgetRepo, embeddingConfig),
        explanationProfile: {
          get: (ownedScope) => aiSettingsRepo.getExplanationProfile(ownedScope),
          patch: async (_ownedScope, prev) => prev(undefined),
        },
        learnerContext: createOpeningTutorLearnerContextRepository(sql),
        sources: {
          listOwnedIds: async (ownedScope, sourceIds) => {
            const found: string[] = [];
            for (const id of sourceIds) {
              try {
                await sources.get(ownedScope, id);
                found.push(id);
              } catch {
                /* missing or foreign source stays unauthorized */
              }
            }
            return found;
          },
        },
        chunks,
        studyContext: createOpeningStudyContextRepository(sql),
        exposures: createOpeningStudyExposureRepository(sql),
        pageImages: createSourcePageImages(sql, openingPageStorage()),
        provenance: createOpeningEphemeralProvenanceRepository(sql),
        privacy: {
          snapshot: privacySnapshot,
          currentEpoch: async ownedScope => (await privacySnapshot(ownedScope)).epoch,
        },
        budget: {
          reserve: (entry) => budgetRepo.reserve(scope, entry),
          isParentNotSent: parentId => embeddings.isTurnWithRetrievalNotSent(scope, parentId, retrievalBudgetId(parentId)),
          release: (requestId, reason) => budgetRepo.release(scope, requestId, reason),
          claimExecution: (reservationId) => budgetRepo.claimExecution(scope, reservationId),
          settle: (...args) => budgetRepo.settle(scope, ...args),
          markUnknown: (reservationId) => budgetRepo.markUnknown(scope, reservationId),
        },
        listReadySourceIdsForCourse: (ownedScope, courseId) =>
          createOpeningCourseReadySourcesRepository(sql).listReadySourceIdsForCourse(ownedScope, courseId),
        provider: override?.provider ?? null,
        resolveModel: override ? undefined : (ownedScope, mode) => resolveTutorModel(sql, ownedScope, mode),
        resolveFallbackModel: override ? undefined : (ownedScope, mode) => resolveTutorFallbackModel(sql, ownedScope, mode),
        config: tutor,
      }).replyEphemeral(scope, input, signal, onTextDelta);
    },
  };
}

export function getAttemptService(sql: Sql) { return createOpeningAttemptService(sql); }

export function getTeachingActivityService(sql: Sql) {
  return createOpeningTeachingActivityService(sql);
}

export function getTeachingContentService(sql: Sql) {
  return createOpeningTeachingContentService(sql);
}

export function getTeachingCommandService(sql: Sql) {
  return createOpeningTeachingCommandService(sql);
}

export function getTeachingResumeService(sql: Sql) {
  return createOpeningTeachingResumeService(sql);
}
