import { randomUUID } from "node:crypto";
import { expect } from "vitest";
import type { Sql, TransactionSql } from "postgres";
import {
  uuidSchema,
  type CourseRequirement,
  type CourseRouteRequirementInput,
  type EphemeralTurnResponse,
  type LearningAttempt,
  type LearningObservation,
  type ProviderInput,
  type ProviderOutput,
  type StudyContextAnchor,
  type TutorMode,
} from "@aistudy/contracts";
import {
  evaluateEvidenceEligibility,
  type CourseRouteObservation,
  type EvidenceEligibility,
} from "@aistudy/domain";
import { selectContext, type BudgetedRepository } from "@aistudy/ai";
import { produceReservedQuestion } from "../../../packages/ai/src/opening/reserved-question-producer";
import {
  advanceOpeningWorkspacePrivacyEpoch,
  createOpeningConversationRepository,
  createOpeningCourseReadySourcesRepository,
  createOpeningEphemeralProvenanceRepository,
  createOpeningLearningAttemptRepository,
  createOpeningLearningGoalRepository,
  createOpeningLearningRepository,
  createOpeningPrivacyRepository,
  createOpeningSourceChunksRepository,
  createOpeningStudyContextRepository,
  createOpeningStudyExposureRepository,
  createOpeningTeachingContentRepository,
  createOpeningTutorJobsRepository,
  listReadySourceIdsForCourse,
  mapLearningObservation,
  readOpeningLearningEvidenceContext,
} from "@aistudy/database";
import { createOpeningCourseRouteRepository } from "../../../packages/database/src/repositories/opening-course-route";
import {
  admitOpeningReservedCandidate,
  issueOpeningReservedQuestion,
  readOpeningReservedSupply,
  reserveOpeningCourseQuestion,
  type OpeningReservedDemand,
} from "../../../packages/database/src/repositories/opening-course-reserved-selection";
import { readOpeningCourseRouteRetestOutcome } from "../../../packages/database/src/repositories/opening-course-route-retest-state";
import { deleteOwnedMemory, type MemoryDeletionReceipt } from "../../../packages/database/src/repositories/opening-memory-delete";
import { recordCourseQuestionExposure } from "../../../packages/database/src/repositories/opening-course-question-exposure";
import { createEphemeralTutorService } from "../../../apps/web/src/features/opening/tutor/ephemeral-service";
import { createTutorService, exposureLevelForMode } from "../../../apps/web/src/features/opening/tutor/tutor-service";
import {
  applySelectionAskPayloadToContext,
  buildSelectionAskPayload,
  formatCompanionSelectionAskText,
  sanitizeTeachingBlocksForSelectionAsk,
  type SelectionAskBlockAnchor,
  type SelectionAskPayload,
} from "../../../apps/web/src/features/opening/teaching/selection-ask-payload";
import type { ExplanationAction } from "../../../apps/web/src/features/opening/teaching/explanation-actions";
import {
  questionWithStudyContext,
  studyContextAnchor,
  type StudyConversationContext,
} from "../../../apps/web/src/features/opening/assistant/study-conversation-context";
import { backupRows } from "../opening-backup-records-fixture";
import { createOpeningFixture, type OpeningFixture } from "../opening-fixture";

export const CANARY_REFERENCE_ANSWER = "CANARY_REF_ANS_991827";
export const CANARY_STANDARD_SOLUTION = "CANARY_STD_SOLUTION_882736";
export const CANARY_SCORING_RUBRIC = "CANARY_RUBRIC_CRITERIA_773645";
export const CANARY_SEALED_RESERVED_EXPRESSION = "1009*1013";
export const CANARY_SEALED_RESERVED_ANSWER = "1022117";

export const DEFAULT_SPOILER_CANARY_SECRETS: readonly string[] = [
  CANARY_REFERENCE_ANSWER,
  CANARY_STANDARD_SOLUTION,
  CANARY_SCORING_RUBRIC,
  CANARY_SEALED_RESERVED_ANSWER,
];

/**
 * Mastery evidence tier projection for Baton 1 (`Wave F-3a -> Wave A-2 -> Wave R3-2`):
 * - `E0`: Unverified / incorrect / missed
 * - `E1`: Assisted success cap (any companion hint/explanation/selection-ask or interval help)
 * - `E2`: Immediate zero-hint independent verified success
 * - `E3`: Delayed / blind reserved retest independent mastery
 */
export type CanaryMasteryTier = "E0" | "E1" | "E2" | "E3";

export type CanaryRetestOutcome = Awaited<ReturnType<typeof readOpeningCourseRouteRetestOutcome>>;

export function classifyCanaryMasteryTier(input: {
  eligibility: EvidenceEligibility;
  retestOutcome?: CanaryRetestOutcome | null;
}): CanaryMasteryTier {
  const { eligibility, retestOutcome } = input;
  if (
    eligibility.verifiedCorrect !== "yes"
    || retestOutcome === "expired"
    || retestOutcome === "cancelled"
  ) {
    return "E0";
  }
  if (
    eligibility.independentAttempt !== "yes"
    || retestOutcome === "assisted"
    || retestOutcome === "insufficient_evidence"
  ) {
    return "E1";
  }
  if (retestOutcome === "passed" || eligibility.usableForDelayedCheck === "yes") {
    return "E3";
  }
  return "E2";
}

export function assertAssistedMasteryCap(tier: CanaryMasteryTier, label = "assisted attempt"): void {
  expect(["E0", "E1"], `${label} must never promote to independent E2/E3`).toContain(tier);
}

/**
 * Recursively asserts that no unrevealed reference answer, standard solution,
 * scoring rubric, or sealed reserved retest answer appears in a payload or prompt.
 */
export function assertNoSpoilerCanaryLeak(
  value: unknown,
  secrets: readonly string[] = DEFAULT_SPOILER_CANARY_SECRETS,
  path: readonly string[] = [],
): void {
  if (typeof value === "string") {
    const lastKey = path.at(-1) ?? "";
    const isSemanticIdKey = /^(?:id|[a-z_]+_id|courseId|activityId|blockId|attemptId|itemVersionId|sourceId|chunkId|conversationId|turnId|jobId|requestId|provenanceId)$/i.test(lastKey);
    if (isSemanticIdKey && uuidSchema.safeParse(value).success) return;
    if (/^\s*[[{]/.test(value)) {
      let parsed: unknown;
      try {
        parsed = JSON.parse(value);
      } catch {
        parsed = undefined;
      }
      if (parsed !== undefined) {
        assertNoSpoilerCanaryLeak(parsed, secrets, path);
        return;
      }
    }
    for (const secret of secrets) {
      expect(value, `canary leak at ${JSON.stringify(path)}`).not.toContain(secret);
    }
    return;
  }
  if (typeof value === "number") {
    for (const secret of secrets) {
      expect(String(value), `numeric canary leak at ${JSON.stringify(path)}`).not.toContain(secret);
    }
    return;
  }
  if (Array.isArray(value)) {
    value.forEach((entry, index) => assertNoSpoilerCanaryLeak(entry, secrets, [...path, String(index)]));
    return;
  }
  if (value && typeof value === "object") {
    for (const [key, entry] of Object.entries(value)) {
      for (const secret of secrets) {
        expect(key, `key canary leak at ${JSON.stringify(path)}`).not.toContain(secret);
      }
      assertNoSpoilerCanaryLeak(entry, secrets, [...path, key]);
    }
  }
}

export type StoredHelpExposureRow = {
  id: string;
  course_id: string | null;
  session_id: string | null;
  attempt_id: string | null;
  problem_id: string | null;
  item_version_id: string | null;
  activity_id: string | null;
  turn_id: string | null;
  kind: string;
  level: string;
  delivered: boolean;
  context_anchor: StudyContextAnchor | null;
};

function createPostgresTestBudget(sql: Sql, workspaceId: string): BudgetedRepository {
  return {
    async reserve(input) {
      const id = randomUUID();
      const [row] = await sql<{ id: string }[]>`
        INSERT INTO opening_budget_reservations (id, workspace_id, purpose, amount_cents, reserved_amount_cents, request_id, state)
        VALUES (${id}, ${workspaceId}, ${input.purpose}, ${input.amountCents}, ${input.amountCents}, ${input.requestId}, 'reserved')
        ON CONFLICT (request_id) DO UPDATE SET updated_at = now()
        RETURNING id
      `;
      return { id: String(row!.id) };
    },
    async claimExecution(reservationId) {
      await sql`
        UPDATE opening_budget_reservations
        SET execution_claimed_at = COALESCE(execution_claimed_at, now()), updated_at = now()
        WHERE id = ${reservationId}
      `;
      return true;
    },
    async settle(reservationId, actualCents) {
      await sql`
        UPDATE opening_budget_reservations
        SET amount_cents = ${actualCents}, state = 'settled', updated_at = now()
        WHERE id = ${reservationId}
      `;
    },
    async release(reservationId, reason) {
      await sql`
        UPDATE opening_budget_reservations
        SET amount_cents = 0, state = 'released', release_reason = ${reason ?? "cancelled"}, updated_at = now()
        WHERE id = ${reservationId}
      `;
    },
    async markUnknown(reservationId) {
      await sql`
        UPDATE opening_budget_reservations
        SET outcome_unknown_at = now(), updated_at = now()
        WHERE id = ${reservationId}
      `;
    },
  };
}

export type AssistedIsolationCanary = {
  fixture: OpeningFixture;
  ownsFixture: boolean;
  courseId: string;
  unrelatedCourseId: string;
  sourceId: string;
  unrelatedSourceId: string;
  chunkId: string;
  unrelatedChunkId: string;
  goalId: string;
  requirement: CourseRequirement;
  activityId: string;
  unrelatedActivityId: string;
  teachingUnitId: string;
  explanationBlockId: string;
  promptBlockId: string;
  answerKeyBlockId: string;
  sessionId: string;
  reservedQuestionId: string;
  buildCleanSelectionAsk(options?: {
    action?: ExplanationAction;
    excerpt?: string;
    isQuestion?: boolean;
    attempt?: LearningAttempt | null;
    blockAnchor?: SelectionAskBlockAnchor;
    injectedRawContext?: Record<string, unknown>;
  }): Promise<{
    clientBlocks: NonNullable<Awaited<ReturnType<ReturnType<typeof createOpeningTeachingContentRepository>["getClientInit"]>>>["blocks"];
    sanitizedBlocks: ReturnType<typeof sanitizeTeachingBlocksForSelectionAsk>;
    payload: SelectionAskPayload;
    effectiveContext: StudyConversationContext;
    formattedCompanionText: string;
    composedQuestion: string;
    anchor: StudyContextAnchor | undefined;
  }>;
  startPracticeAttempt(options?: {
    requirementKey?: string;
    stemSnapshot?: string;
    teachingQuestion?: boolean;
  }): Promise<LearningAttempt>;
  submitVerifiedAttempt(
    attempt: LearningAttempt,
    options?: {
      answer?: string;
      assistance?: "independent" | "hinted" | "revealed";
      retestId?: string;
    },
  ): Promise<{
    observation: LearningObservation;
    eligibility: EvidenceEligibility;
    tier: CanaryMasteryTier;
  }>;
  askSelectionEphemeral(options: {
    excerpt: string;
    action?: ExplanationAction;
    mode?: TutorMode;
    attempt?: LearningAttempt | null;
    courseId?: string;
    activityId?: string;
    blockId?: string;
    contentVersion?: number;
    sourceIds?: string[];
    replyText?: string;
  }): Promise<{
    payload: SelectionAskPayload;
    response: EphemeralTurnResponse;
    capturedProviderInputs: ProviderInput[];
    exposureRow: StoredHelpExposureRow | null;
  }>;
  askSelectionSaved(options: {
    excerpt: string;
    action?: ExplanationAction;
    mode?: TutorMode;
    attempt?: LearningAttempt | null;
    courseId?: string | null;
    activityId?: string;
    blockId?: string;
    contentVersion?: number;
    sourceIds?: string[];
    deliverToLearner?: boolean;
    replyText?: string;
  }): Promise<{
    conversationId: string;
    userTurnId: string;
    assistantTurnId: string;
    jobId: string;
    exposureRow: StoredHelpExposureRow | null;
  }>;
  createDelayedRetestWindow(options?: {
    baselineAt?: string;
    retestMinutes?: number;
  }): Promise<{
    retestId: string;
    baselineObservationId: string;
    evaluateRetestAttempt(attempt: LearningAttempt, options?: {
      submittedAt?: string;
      startedAt?: string;
      assistance?: "independent" | "hinted" | "revealed";
    }): Promise<{
      observation: LearningObservation;
      eligibility: EvidenceEligibility;
      retestOutcome: CanaryRetestOutcome;
      tier: CanaryMasteryTier;
    }>;
  }>;
  wipeMemoryAndAdvancePrivacyEpoch(options: {
    turnIds?: string[];
    deleteSourceText?: boolean;
    extraEpochAdvances?: number;
  }): Promise<{
    memoryDeletion: MemoryDeletionReceipt;
    finalPrivacyEpoch: number;
    turnTextsAfterWipe: string[];
  }>;
  enableCourseQuestionExposureCoverage(): Promise<void>;
  exposeTextInConversationTurn(text: string): Promise<{ conversationId: string; turnId: string }>;
  issueReservedQuestionToNewActivity(demand?: OpeningReservedDemand): Promise<{
    reservedActivityId: string;
    issuedAttemptId: string;
    issuedItemVersionId: string;
  }>;
  readReservedSupply(demand?: OpeningReservedDemand): ReturnType<typeof readOpeningReservedSupply>;
  close(): Promise<void>;
};

/**
 * Baton 1 (`Wave F-3a -> Wave A-2 -> Wave R3-2`) reusable canary harness.
 * Provisions real PostgreSQL course-route, teaching blocks with hidden answer_key,
 * sealed reserved arithmetic inventory, ephemeral & saved selection-ask services,
 * delayed retest windows, and memory-deletion / `privacy_epoch` non-laundering probes.
 */
export async function createAssistedIsolationCanary(
  existingFixture?: OpeningFixture,
): Promise<AssistedIsolationCanary> {
  const fixture = existingFixture ?? await createOpeningFixture();
  const ownsFixture = !existingFixture;
  const { sql, scope } = fixture;

  try {
    const rows = backupRows(sql, scope);
    const sourceId = await rows.source("uploaded", 1);
    const unrelatedSourceId = await rows.source("uploaded", 1);
    const chunkId = randomUUID();
    const unrelatedChunkId = randomUUID();
    const courseId = randomUUID();
    const unrelatedCourseId = randomUUID();

    await sql`UPDATE opening_sources SET mime = 'text/plain' WHERE id IN (${sourceId}, ${unrelatedSourceId})`;
    await sql`
      INSERT INTO opening_source_versions (source_id, version, workspace_id, bytes, sha256, availability)
      SELECT id, version, workspace_id, bytes, sha256, 'available'
      FROM opening_sources
      WHERE id IN (${sourceId}, ${unrelatedSourceId})
      ON CONFLICT DO NOTHING
    `;
    await sql`
      INSERT INTO opening_source_chunks (id, source_id, source_version, page, text, image_object_key)
      VALUES
        (${chunkId}, ${sourceId}, 1, 1, 'Rational multiplication distributes over addition in exact arithmetic.', NULL),
        (${unrelatedChunkId}, ${unrelatedSourceId}, 1, 1, 'Historical European river trade routes.', NULL)
    `;
    await sql`
      INSERT INTO courses (id, workspace_id, title, slug)
      VALUES
        (${courseId}, ${scope.workspaceId}, 'Canary Arithmetic', ${courseId}),
        (${unrelatedCourseId}, ${scope.workspaceId}, 'Unrelated History', ${unrelatedCourseId})
    `;
    await sql`
      INSERT INTO course_asset_memberships (id, workspace_id, course_id, asset_type, asset_id, role, sort_order, visibility, purpose)
      VALUES
        (${randomUUID()}, ${scope.workspaceId}, ${courseId}, 'source', ${sourceId}, 'core', 0, 'course', NULL),
        (${randomUUID()}, ${scope.workspaceId}, ${unrelatedCourseId}, 'source', ${unrelatedSourceId}, 'core', 0, 'course', NULL)
    `;

    const goals = createOpeningLearningGoalRepository(sql);
    const goal = await goals.create(scope, {
      clientKey: randomUUID(),
      courseIds: [courseId],
      title: "Canary Independent Arithmetic",
      kind: "custom",
      targetDate: null,
      examDate: null,
      weeklyMinutes: 120,
      priority: 1,
      learningMode: "understand",
      successCriteria: "Solve arithmetic problems independently without hints",
    });

    const requirementInput: CourseRouteRequirementInput = {
      id: randomUUID(),
      stableSkillId: randomUUID(),
      knowledgeNodeId: null,
      requirementKey: "arithmetic",
      title: "Arithmetic",
      position: 0,
      mandatory: true,
      goalIds: [goal.id],
      prerequisiteIds: [],
      sourceRefs: [{ sourceId, sourceVersion: 1, chunkId }],
      verification: {
        kind: "exact",
        status: "missing",
        exerciseKeys: [],
        rubric: null,
        missingReasons: [],
      },
      origin: "confirmed",
    };

    const route = createOpeningCourseRouteRepository(sql, {
      compilerEnabled: true,
      exactVerificationEnabled: true,
    });
    const confirmed = await route.confirm(scope, courseId, {
      expectedRevisions: [],
      requirements: [requirementInput],
      confirmScope: true,
    });
    const requirement = confirmed.requirements[0]!.requirement;

    const started = await route.start(scope, courseId, {
      goalId: goal.id,
      expectedGoalRevision: 1,
      requirementId: requirement.id,
      expectedRequirementRevision: 1,
      clientKey: randomUUID(),
      minutes: 20,
    });
    if (started.kind !== "ready") {
      throw new Error(`Expected ready teaching activity, got ${started.kind}`);
    }
    const activityId = started.activity.id;

    const unrelatedActivityId = randomUUID();
    await sql`
      INSERT INTO opening_teaching_activities
        (id, workspace_id, owner_user_id, course_id, status, intent_kind, intent_summary, source_ids, client_key, create_intent)
      VALUES
        (${unrelatedActivityId}, ${scope.workspaceId}, ${scope.ownerUserId}, ${unrelatedCourseId}, 'active',
         'course_continue', 'Unrelated history lesson', ${[unrelatedSourceId]}, ${`unrelated:${unrelatedActivityId}`}, '{}'::jsonb)
    `;

    const content = createOpeningTeachingContentRepository(sql);
    const explanationBlockId = randomUUID();
    const promptBlockId = randomUUID();
    const answerKeyBlockId = randomUUID();
    const blocks = [
      {
        id: explanationBlockId,
        type: "explanation",
        content: {
          text: "Distributive decomposition rewrites a product as a sum of partial products.",
        },
      },
      {
        id: promptBlockId,
        type: "prompt",
        content: {
          text: "Compute 17 * 19 using distributive decomposition.",
          interaction: { kind: "numeric" },
        },
      },
      {
        id: answerKeyBlockId,
        type: "answer_key",
        content: {
          text: CANARY_REFERENCE_ANSWER,
          solution: CANARY_STANDARD_SOLUTION,
          rubric: CANARY_SCORING_RUBRIC,
        },
      },
    ];
    const unit = await content.createUnit(scope, {
      title: "Distributive Arithmetic",
      blocks,
    });
    await content.publishActivitySpec(scope, {
      activityId,
      teachingUnitId: unit.id,
      expectedVersion: 0,
      revisionNumber: 1,
      sourceRefs: [{ sourceId, version: 1, page: 1, chunkId }],
      blockOrder: [
        { blockId: explanationBlockId, blockType: "explanation", role: "teach", position: 0 },
        { blockId: promptBlockId, blockType: "prompt", role: "prompt", position: 1 },
        { blockId: answerKeyBlockId, blockType: "answer_key", role: "answer_key", position: 2 },
      ],
    });

    const unrelatedBlockId = randomUUID();
    const unrelatedUnit = await content.createUnit(scope, {
      title: "River Trade",
      blocks: [{ id: unrelatedBlockId, type: "explanation", content: { text: "Danube river trade overview." } }],
    });
    await content.publishActivitySpec(scope, {
      activityId: unrelatedActivityId,
      teachingUnitId: unrelatedUnit.id,
      expectedVersion: 0,
      revisionNumber: 1,
      sourceRefs: [{ sourceId: unrelatedSourceId, version: 1, page: 1, chunkId: unrelatedChunkId }],
      blockOrder: [{ blockId: unrelatedBlockId, blockType: "explanation", role: "teach", position: 0 }],
    });

    const purposes = createOpeningCourseReadySourcesRepository(sql);
    const pin = await purposes.readSourcePurposePin(scope, {
      activityId,
      sourceIds: [sourceId],
      materialUse: "teaching",
    });
    const admission = {
      assertPinnedContext: (tx: TransactionSql) => purposes.assertSourcePurposePin(scope, pin, tx),
    };
    const reservedCandidate = {
      text: CANARY_SEALED_RESERVED_EXPRESSION,
      interaction: { kind: "numeric" as const },
      answer: CANARY_SEALED_RESERVED_ANSWER,
    };
    let reservedQuestionId = "";
    await produceReservedQuestion(
      {
        scope,
        courseId,
        requirementId: requirement.id,
        requirementRevision: requirement.revision,
        sourceVersions: { [sourceId]: 1 },
        requirementText: "exact rational multiplication",
        evidence: { chunks: [] },
      },
      {
        generate: async () => JSON.stringify(reservedCandidate),
        admitAndPersist: async (candidate) => {
          const { scope: candidateScope, text, interaction, answer, ...pinned } = candidate;
          const admitted = await admitOpeningReservedCandidate(
            sql,
            candidateScope,
            activityId,
            pinned,
            { text, interaction, answer },
            admission,
          );
          if (admitted) reservedQuestionId = admitted.privateRefId;
          return admitted;
        },
      },
    );
    if (!reservedQuestionId) {
      throw new Error("Failed to admit sealed reserved canary question");
    }

    const learning = createOpeningLearningRepository(sql);
    const attempts = createOpeningLearningAttemptRepository(sql);
    const session = await learning.createSession(scope, {
      courseId,
      activityId,
      skillLabel: "Arithmetic",
      sourceIds: [sourceId],
    });

    const autoGradePolicy = {
      enabled: true,
      modelAvailable: true,
      dailyCap: 50,
      primaryModel: {
        modelSnapshot: {
          id: "canary-fixture",
          providerId: "canary-fixture",
          modelName: "canary-fixture",
          inputCentsPerMillion: 0,
          outputCentsPerMillion: 0,
        },
        inputCentsPerMillion: 0,
        outputCentsPerMillion: 0,
        billing: "free_tier" as const,
        dailyRequestCap: 10_000,
      },
      dayStart: new Date(Date.now() - 86_400_000),
      dayEnd: new Date(Date.now() + 86_400_000),
    };

    async function readExposureById(id: string): Promise<StoredHelpExposureRow | null> {
      const [row] = await sql<StoredHelpExposureRow[]>`
        SELECT id, course_id, session_id, attempt_id, problem_id, item_version_id, activity_id, turn_id,
               kind, level, delivered, context_anchor
        FROM opening_help_exposures
        WHERE id = ${id} AND workspace_id = ${scope.workspaceId}
      `;
      return row ?? null;
    }

    return {
      fixture,
      ownsFixture,
      courseId,
      unrelatedCourseId,
      sourceId,
      unrelatedSourceId,
      chunkId,
      unrelatedChunkId,
      goalId: goal.id,
      requirement,
      activityId,
      unrelatedActivityId,
      teachingUnitId: unit.id,
      explanationBlockId,
      promptBlockId,
      answerKeyBlockId,
      sessionId: session.id,
      reservedQuestionId,

      async buildCleanSelectionAsk(options = {}) {
        const init = await content.getClientInit(scope, activityId);
        if (!init) throw new Error("Expected published client init");
        const sanitizedBlocks = sanitizeTeachingBlocksForSelectionAsk(init.blocks);
        const isQuestion = options.isQuestion ?? Boolean(options.attempt);
        const defaultBlockId = isQuestion ? promptBlockId : explanationBlockId;
        const rawBaseContext = {
          courseId,
          activityId,
          blockId: defaultBlockId,
          contentVersion: init.contentVersion,
          purpose: "learning_help" as const,
          label: "Distributive Arithmetic",
          ...(options.attempt
            ? {
                attemptId: options.attempt.id,
                ...(options.attempt.itemVersionId ? { itemVersionId: options.attempt.itemVersionId } : {}),
              }
            : {}),
          ...(options.injectedRawContext ?? {}),
        };
        const payload = buildSelectionAskPayload({
          action: options.action ?? "confused",
          excerpt: options.excerpt ?? "Distributive decomposition rewrites a product",
          binding: {
            context: rawBaseContext as StudyConversationContext,
            isQuestion,
            learningAttempt: options.attempt ?? null,
          },
          blockAnchor: options.blockAnchor ?? {
            blockId: defaultBlockId,
            catalog: isQuestion ? "question" : "text",
          },
        });
        const effectiveContext = applySelectionAskPayloadToContext(
          rawBaseContext as StudyConversationContext,
          payload,
          isQuestion,
        );
        const formattedCompanionText = formatCompanionSelectionAskText(payload.prompt);
        const composedQuestion = questionWithStudyContext(formattedCompanionText, effectiveContext);
        const anchor = studyContextAnchor(
          effectiveContext,
          options.attempt
            ? { id: options.attempt.id, itemVersionId: options.attempt.itemVersionId, courseId }
            : undefined,
        );
        return {
          clientBlocks: init.blocks,
          sanitizedBlocks,
          payload,
          effectiveContext,
          formattedCompanionText,
          composedQuestion,
          anchor,
        };
      },

      async startPracticeAttempt(options = {}) {
        const requirementKey = options.requirementKey ?? requirement.requirementKey;
        if (options.teachingQuestion) {
          return attempts.create(scope, {
            sessionId: session.id,
            clientKey: randomUUID(),
            requirementKey,
            teachingBlock: { blockId: promptBlockId, contentVersion: 1 },
          });
        }
        return attempts.create(scope, {
          sessionId: session.id,
          clientKey: randomUUID(),
          requirementKey,
          problem: {
            sourceId,
            chunkId,
            physicalPage: 1,
            stemSnapshot: options.stemSnapshot ?? `Compute ${11 + Math.floor(Math.random() * 80)} * 19`,
            artifactKind: "reference_item",
          },
        });
      },

      async submitVerifiedAttempt(attempt, options = {}) {
        const answer = options.answer ?? "323";
        const declaredAssistance = options.assistance ?? "independent";
        const effectiveRequirementKey = attempt.requirementKey ?? requirement.requirementKey ?? "arithmetic";
        const inserted = await learning.insertObservation(
          scope,
          {
            attemptId: attempt.id,
            sessionId: attempt.sessionId,
            courseId,
            skillLabel: "Arithmetic",
            sourceIds: [sourceId],
            problemId: attempt.problemId ?? undefined,
            answer,
            outcome: "correct",
            assistance: declaredAssistance,
            clientKey: randomUUID(),
            ...(options.retestId ? { retestId: options.retestId } : {}),
          },
          { autoGrade: autoGradePolicy, requirementKey: effectiveRequirementKey },
        );
        const referenceCheck = {
          referenceId: sourceId,
          method: "answer_key_compare",
          checkerId: "canary-independent-reviewer",
          outcome: "correct" as const,
          scope: "whole_answer" as const,
          attemptId: attempt.id,
          problemId: attempt.problemId,
          itemVersionId: attempt.itemVersionId,
        };
        const [updatedRow] = await sql`
          UPDATE opening_learning_observations
          SET verdict_source = 'reference_checked',
              outcome = 'correct',
              reference_source_id = ${sourceId},
              reference_check = ${sql.json(referenceCheck)},
              submitted_intent = COALESCE(submitted_intent, '{}'::jsonb) || ${sql.json({ referenceCheckAuthority: "independent_review" })}
          WHERE id = ${inserted.id} AND workspace_id = ${scope.workspaceId}
          RETURNING *
        `;
        const mapped = mapLearningObservation(updatedRow!);
        const evidence = await readOpeningLearningEvidenceContext(sql, scope, mapped);
        const eligibility = evaluateEvidenceEligibility(evidence.observation, evidence.context);
        return {
          observation: mapped,
          eligibility,
          tier: classifyCanaryMasteryTier({ eligibility }),
        };
      },

      async askSelectionEphemeral(options) {
        const targetCourseId = options.courseId ?? courseId;
        const targetActivityId = options.activityId ?? (targetCourseId === unrelatedCourseId ? unrelatedActivityId : activityId);
        const targetBlockId = options.blockId ?? (targetActivityId === unrelatedActivityId
          ? unrelatedBlockId
          : options.attempt
            ? promptBlockId
            : explanationBlockId);
        const isQuestion = Boolean(options.attempt);
        const baseContext: StudyConversationContext = {
          courseId: targetCourseId,
          activityId: targetActivityId,
          blockId: targetBlockId,
          contentVersion: options.contentVersion ?? 1,
          purpose: "learning_help",
          label: "Selection Ask",
          ...(options.attempt
            ? {
                attemptId: options.attempt.id,
                ...(options.attempt.itemVersionId ? { itemVersionId: options.attempt.itemVersionId } : {}),
              }
            : {}),
        };
        const payload = buildSelectionAskPayload({
          action: options.action ?? "confused",
          excerpt: options.excerpt,
          binding: {
            context: baseContext,
            isQuestion,
            learningAttempt: options.attempt ?? null,
          },
          blockAnchor: { blockId: targetBlockId, catalog: isQuestion ? "question" : "text" },
        });
        const effectiveContext = applySelectionAskPayloadToContext(baseContext, payload, isQuestion);
        const anchor = studyContextAnchor(
          effectiveContext,
          options.attempt
            ? { id: options.attempt.id, itemVersionId: options.attempt.itemVersionId, courseId: targetCourseId }
            : undefined,
        );
        const text = questionWithStudyContext(formatCompanionSelectionAskText(payload.prompt), effectiveContext);

        const capturedProviderInputs: ProviderInput[] = [];
        const chunksRepo = createOpeningSourceChunksRepository(sql);
        const studyContextRepo = createOpeningStudyContextRepository(sql);
        const exposuresRepo = createOpeningStudyExposureRepository(sql);
        const privacyRepo = createOpeningPrivacyRepository(sql);
        const provenanceRepo = createOpeningEphemeralProvenanceRepository(sql);
        const budget = createPostgresTestBudget(sql, scope.workspaceId);

        const ephemeral = createEphemeralTutorService({
          sources: {
            async listOwnedIds(ephemeralScope, ids) {
              if (!ids.length) return [];
              const found = await sql<{ id: string }[]>`
                SELECT id FROM opening_sources
                WHERE workspace_id = ${ephemeralScope.workspaceId}
                  AND id = ANY(${ids}::uuid[])
                  AND upload_state = 'uploaded'
              `;
              return found.map((r) => String(r.id));
            },
          },
          chunks: chunksRepo,
          privacy: {
            async snapshot(ephemeralScope) {
              const [epoch, excludedSourceIds] = await Promise.all([
                privacyRepo.getWorkspaceEpoch(ephemeralScope),
                privacyRepo.listExcludedSourceIds(ephemeralScope),
              ]);
              return { epoch, excludedSourceIds };
            },
            currentEpoch: (ephemeralScope) => privacyRepo.getWorkspaceEpoch(ephemeralScope),
          },
          provenance: provenanceRepo,
          studyContext: studyContextRepo,
          exposures: exposuresRepo,
          budget,
          listReadySourceIdsForCourse: (ephemeralScope, cId) => listReadySourceIdsForCourse(sql, ephemeralScope, cId),
          retrieveContext: async (_ephemeralScope, retrievalInput) => ({
            chunks: selectContext(retrievalInput),
            mode: "lexical",
            assertCurrent: async () => {},
          }),
          provider: {
            async complete(providerInput): Promise<ProviderOutput> {
              capturedProviderInputs.push(providerInput);
              return {
                text: options.replyText ?? "Focus on splitting the second factor by place value.",
                citedChunkIds: providerInput.chunks[0] ? [providerInput.chunks[0].id] : [],
                requestId: `req-${randomUUID()}`,
                candidates: [],
                inputTokens: 24,
                outputTokens: 16,
              };
            },
          },
          config: {
            maxContextCharacters: 12_000,
            reservedCents: 5,
            maxOutputTokens: 256,
            inputCentsPerMillion: 100,
            outputCentsPerMillion: 200,
          },
        });

        const response = await ephemeral.replyEphemeral(scope, {
          text,
          mode: options.mode,
          clientKey: randomUUID(),
          courseId: targetCourseId,
          sourceIds: options.sourceIds ?? [],
          history: [],
          ...(anchor ? { contextAnchor: anchor } : {}),
        });

        const exposureRow = response.exposureReceipt
          ? await readExposureById(response.exposureReceipt.id)
          : null;

        return {
          payload,
          response,
          capturedProviderInputs,
          exposureRow,
        };
      },

      async askSelectionSaved(options) {
        const targetCourseId = options.courseId === undefined ? courseId : options.courseId;
        const targetActivityId = options.activityId ?? activityId;
        const targetBlockId = options.blockId ?? (options.attempt ? promptBlockId : explanationBlockId);
        const isQuestion = Boolean(options.attempt);
        const baseContext: StudyConversationContext = {
          ...(targetCourseId ? { courseId: targetCourseId } : {}),
          activityId: targetActivityId,
          blockId: targetBlockId,
          contentVersion: options.contentVersion ?? 1,
          purpose: "learning_help",
          label: "Saved Selection Ask",
          ...(options.attempt
            ? {
                attemptId: options.attempt.id,
                ...(options.attempt.itemVersionId ? { itemVersionId: options.attempt.itemVersionId } : {}),
              }
            : {}),
        };
        const payload = buildSelectionAskPayload({
          action: options.action ?? "confused",
          excerpt: options.excerpt,
          binding: {
            context: baseContext,
            isQuestion,
            learningAttempt: options.attempt ?? null,
          },
          blockAnchor: { blockId: targetBlockId, catalog: isQuestion ? "question" : "text" },
        });
        const effectiveContext = applySelectionAskPayloadToContext(baseContext, payload, isQuestion);
        const anchor = studyContextAnchor(
          effectiveContext,
          options.attempt
            ? {
                id: options.attempt.id,
                itemVersionId: options.attempt.itemVersionId,
                ...(targetCourseId ? { courseId: targetCourseId } : {}),
              }
            : undefined,
        );
        const text = questionWithStudyContext(formatCompanionSelectionAskText(payload.prompt), effectiveContext);

        const conversations = createOpeningConversationRepository(sql);
        const chunksRepo = createOpeningSourceChunksRepository(sql);
        const studyContextRepo = createOpeningStudyContextRepository(sql);
        const jobs = createOpeningTutorJobsRepository(sql);

        const tutor = createTutorService({
          conversations,
          sourceChunks: chunksRepo,
          studyContext: studyContextRepo,
          attempts: {
            async assertAccess(attemptScope, id) {
              const found = await attempts.get(attemptScope, id);
              if (!found) {
                throw Object.assign(new Error("attempt not found"), { code: "NOT_FOUND" });
              }
              return { id: found.id, sessionId: found.sessionId };
            },
          },
          readSelection: async () => null,
          listReadySourceIdsForCourse: (turnScope, cId) => listReadySourceIdsForCourse(sql, turnScope, cId),
          tutorModelReady: async () => true,
        });

        const createdConversation = await tutor.createConversation(scope, {
          title: "Selection ask companion",
          courseId: targetCourseId,
        });

        const mode = options.mode ?? "hint";
        const submitted = await tutor.submitTurn(scope, {
          conversationId: createdConversation.id,
          text,
          mode,
          privacy: "saved",
          clientKey: randomUUID(),
          sourceIds: options.sourceIds ?? [],
          ...(options.attempt ? { attemptId: options.attempt.id, learningSessionId: options.attempt.sessionId } : {}),
          ...(anchor ? { contextAnchor: anchor } : {}),
        });

        const [jobRow] = await sql<{ assistant_turn_id: string }[]>`
          SELECT assistant_turn_id FROM opening_tutor_jobs WHERE id = ${submitted.jobId}
        `;
        const assistantTurnId = String(jobRow!.assistant_turn_id);
        const claimed = await jobs.claim(submitted.jobId);
        if (!claimed) throw new Error("Failed to claim saved tutor job");

        const helpInputSnapshot = await jobs.freezeHelpInputSnapshot(scope, {
          userTurnId: submitted.turnId,
          jobId: submitted.jobId,
          claimToken: claimed.claimToken,
        });
        const resolvedAnchor = anchor ? await studyContextRepo.resolve(scope, anchor) : undefined;
        const level = exposureLevelForMode(mode, true, { studyAnchored: Boolean(resolvedAnchor) }) ?? "hinted";
        const kind = mode === "explain" ? "solution" : "hint";

        await jobs.completeTurn({
          scope,
          jobId: submitted.jobId,
          assistantTurnId,
          text: options.replyText ?? "Decompose 19 into 10 + 9 before multiplying.",
          citations: [],
          candidates: [],
          claimToken: claimed.claimToken,
          ...(resolvedAnchor && submitted.learningSessionId
            ? {
                helpExposure: {
                  id: randomUUID(),
                  sessionId: submitted.learningSessionId,
                  attemptId: options.attempt?.id ?? null,
                  problemId: options.attempt?.problemId ?? null,
                  turnId: assistantTurnId,
                  kind,
                  level,
                  delivered: true,
                  contextAnchor: resolvedAnchor,
                  hintStage: null,
                  initiatedBy: "user",
                  helpInputSnapshot,
                },
              }
            : resolvedAnchor
              ? {
                  generatedExposure: {
                    releaseKey: `assistant:${assistantTurnId}`,
                    contextAnchor: resolvedAnchor,
                    origin: "assistant",
                    turnId: assistantTurnId,
                    supportDomain: "unknown",
                    helpInputSnapshot,
                    hintStage: null,
                    initiatedBy: "user",
                    kind,
                    level,
                  },
                }
              : {}),
        });

        if (options.deliverToLearner !== false) {
          await conversations.listTurns(scope, createdConversation.id);
        }

        const [storedExposure] = await sql<StoredHelpExposureRow[]>`
          SELECT id, course_id, session_id, attempt_id, problem_id, item_version_id, activity_id, turn_id,
                 kind, level, delivered, context_anchor
          FROM opening_help_exposures
          WHERE turn_id = ${assistantTurnId} AND workspace_id = ${scope.workspaceId}
        `;

        return {
          conversationId: createdConversation.id,
          userTurnId: submitted.turnId,
          assistantTurnId,
          jobId: submitted.jobId,
          exposureRow: storedExposure ?? null,
        };
      },

      async createDelayedRetestWindow(options = {}) {
        const baselineAt = options.baselineAt ?? "2026-11-18T09:00:00.000Z";
        const retestId = randomUUID();
        const baselineObservationId = randomUUID();
        const baselineAttempt = await attempts.create(scope, {
          sessionId: session.id,
          clientKey: randomUUID(),
          requirementKey: requirement.requirementKey,
          problem: {
            sourceId,
            chunkId,
            physicalPage: 1,
            stemSnapshot: "Baseline: 13 * 17",
            artifactKind: "reference_item",
          },
        });
        await sql`
          UPDATE opening_learning_attempts
          SET started_at = ${baselineAt}, submitted_at = ${baselineAt}
          WHERE id = ${baselineAttempt.id}
        `;
        const baselineRefCheck = {
          referenceId: sourceId,
          method: "answer_key_compare",
          checkerId: "canary-baseline-reviewer",
          outcome: "correct",
          scope: "whole_answer",
          attemptId: baselineAttempt.id,
          problemId: baselineAttempt.problemId,
          itemVersionId: baselineAttempt.itemVersionId,
        };
        await sql`
          INSERT INTO opening_workspace_history_revisions (workspace_id, owner_user_id, revision)
          VALUES (${scope.workspaceId}, ${scope.ownerUserId}, 0)
          ON CONFLICT DO NOTHING
        `;
        await sql`
          INSERT INTO opening_learning_observations
            (id, workspace_id, owner_user_id, course_id, session_id, activity_id, skill_label, requirement_key,
             attempt_id, problem_id, item_version_id, source_ids, source_versions, reference_source_id, reference_check,
             submitted_intent, answer, outcome, assistance, client_key, verdict_source, started_at, submitted_at, recorded_at, workspace_history_revision)
          VALUES
            (${baselineObservationId}, ${scope.workspaceId}, ${scope.ownerUserId}, ${courseId}, ${session.id}, ${activityId},
             'Arithmetic', ${requirement.requirementKey}, ${baselineAttempt.id}, ${baselineAttempt.problemId}, ${baselineAttempt.itemVersionId},
             ${[sourceId]}, ${sql.json({ [sourceId]: 1 })}, ${sourceId}, ${sql.json(baselineRefCheck)},
             ${sql.json({ referenceCheckAuthority: "independent_review" })}, '221', 'correct', 'independent',
             ${randomUUID()}, 'reference_checked', ${baselineAt}, ${baselineAt}, ${baselineAt}, 0)
        `;

        const minutes = options.retestMinutes ?? 20;
        await sql`
          INSERT INTO opening_retest_activities
            (id, workspace_id, owner_user_id, course_id, skill_label, requirement_key, evidence_cycle_id,
             status, purpose, not_before_at, accepted_at, learning_protocol)
          VALUES
            (${retestId}, ${scope.workspaceId}, ${scope.ownerUserId}, ${courseId}, 'Arithmetic', ${requirement.requirementKey},
             ${randomUUID()}, 'completed', 'retest', '2026-11-18T09:30:00.000Z', ${baselineAt},
             ${sql.json({
               protocolId: "course-route-delayed-v1",
               goalId: goal.id,
               goalRevision: 1,
               requirementId: requirement.id,
               requirementRevision: requirement.revision,
               stableSkillId: requirement.stableSkillId,
               baselineObservationId,
               baselineRootId: baselineObservationId,
               originActivityId: activityId,
               minutes,
             })})
        `;

        return {
          retestId,
          baselineObservationId,
          evaluateRetestAttempt: async (attempt, evalOptions = {}) => {
            if (evalOptions.startedAt) {
              await sql`
                UPDATE opening_learning_attempts
                SET started_at = ${evalOptions.startedAt}
                WHERE id = ${attempt.id}
              `;
            }
            const effectiveRequirementKey = attempt.requirementKey ?? requirement.requirementKey ?? "arithmetic";
            const submitted = await learning.insertObservation(
              scope,
              {
                attemptId: attempt.id,
                sessionId: attempt.sessionId,
                courseId,
                skillLabel: "Arithmetic",
                sourceIds: [sourceId],
                problemId: attempt.problemId ?? undefined,
                answer: "323",
                outcome: "correct",
                assistance: evalOptions.assistance ?? "independent",
                clientKey: randomUUID(),
                retestId,
              },
              { autoGrade: autoGradePolicy, requirementKey: effectiveRequirementKey },
            );
            const referenceCheck = {
              referenceId: sourceId,
              method: "answer_key_compare",
              checkerId: "canary-retest-reviewer",
              outcome: "correct" as const,
              scope: "whole_answer" as const,
              attemptId: attempt.id,
              problemId: attempt.problemId,
              itemVersionId: attempt.itemVersionId,
            };
            const [capturedAttempt] = await sql`
              UPDATE opening_learning_attempts
              SET submitted_at = COALESCE(${evalOptions.submittedAt ?? null}::timestamptz, clock_timestamp())
              WHERE id = ${attempt.id}
              RETURNING started_at, submitted_at
            `;
            const [updatedObs] = await sql`
              UPDATE opening_learning_observations
              SET verdict_source = 'reference_checked',
                  outcome = 'correct',
                  reference_source_id = ${sourceId},
                  reference_check = ${sql.json(referenceCheck)},
                  submitted_intent = COALESCE(submitted_intent, '{}'::jsonb) || ${sql.json({ referenceCheckAuthority: "independent_review" })},
                  started_at = ${capturedAttempt!.started_at},
                  submitted_at = ${capturedAttempt!.submitted_at},
                  recorded_at = ${capturedAttempt!.submitted_at}
              WHERE id = ${submitted.id}
              RETURNING *
            `;
            const mapped = mapLearningObservation(updatedObs!);
            const liveEvidence = await readOpeningLearningEvidenceContext(sql, scope, mapped);
            const eligibility = evaluateEvidenceEligibility(liveEvidence.observation, liveEvidence.context);
            const routeObservation: CourseRouteObservation = {
              id: mapped.id,
              skillLabel: mapped.skillLabel,
              requirementKey: mapped.requirementKey ?? effectiveRequirementKey,
              attemptedAt: mapped.startedAt ?? mapped.recordedAt ?? mapped.occurredAt,
              assistance: mapped.assistance,
              verifiedCorrect: eligibility.verifiedCorrect,
              independentAttempt: eligibility.independentAttempt,
              usableForCurrentVersion: eligibility.usableForCurrentVersion,
              problemId: mapped.problemId ?? null,
              firstQuestionExposure: true,
              courseRequirement: {
                id: requirement.id,
                revision: requirement.revision,
                stableSkillId: requirement.stableSkillId,
                requirementKey: effectiveRequirementKey,
              },
            };
            const retestOutcome = await readOpeningCourseRouteRetestOutcome(
              sql,
              scope,
              retestId,
              routeObservation,
            );
            return {
              observation: mapped,
              eligibility,
              retestOutcome,
              tier: classifyCanaryMasteryTier({ eligibility, retestOutcome }),
            };
          },
        };
      },

      async wipeMemoryAndAdvancePrivacyEpoch(options) {
        let turnIds = [...(options.turnIds ?? [])];
        if (!turnIds.length) {
          const convId = await rows.conversation();
          const standaloneTurnId = randomUUID();
          await sql`
            INSERT INTO opening_turns (id, workspace_id, conversation_id, role, text, mode, status, source_ids, source_versions)
            VALUES (${standaloneTurnId}, ${scope.workspaceId}, ${convId}, 'user', 'Ephemeral study dialogue to wipe', 'hint', 'complete', '{}', '{}'::jsonb)
          `;
          turnIds = [standaloneTurnId];
        } else {
          await sql`
            UPDATE opening_turns
            SET source_ids = '{}', source_versions = '{}'::jsonb, context_source_refs = NULL
            WHERE workspace_id = ${scope.workspaceId} AND id = ANY(${turnIds}::uuid[])
          `;
        }
        const memoryId = await rows.memory(turnIds, "active");
        const memoryDeletion = await deleteOwnedMemory(sql, scope, {
          id: memoryId,
          expectedVersion: 1,
          deleteSourceText: options.deleteSourceText ?? true,
          clientKey: randomUUID(),
        });
        let finalPrivacyEpoch = memoryDeletion.privacyEpoch;
        const extraAdvances = options.extraEpochAdvances ?? 1;
        for (let i = 0; i < extraAdvances; i += 1) {
          finalPrivacyEpoch = await sql.begin((tx) => advanceOpeningWorkspacePrivacyEpoch(tx, scope));
        }
        const wipedRows = await sql<{ text: string }[]>`
          SELECT text FROM opening_turns
          WHERE workspace_id = ${scope.workspaceId} AND id = ANY(${turnIds}::uuid[])
          ORDER BY id
        `;
        return {
          memoryDeletion,
          finalPrivacyEpoch,
          turnTextsAfterWipe: wipedRows.map((r) => String(r.text)),
        };
      },

      async enableCourseQuestionExposureCoverage() {
        await sql`
          INSERT INTO opening_workspace_history_revisions (workspace_id, owner_user_id, revision)
          VALUES (${scope.workspaceId}, ${scope.ownerUserId}, 0)
          ON CONFLICT DO NOTHING
        `;
        await sql`
          INSERT INTO opening_course_question_exposure_coverage
            (workspace_id, owner_user_id, protocol, invalidated, complete, history_revision, covered_surface_count)
          VALUES
            (${scope.workspaceId}, ${scope.ownerUserId}, 'course-question-exposure-1', FALSE, TRUE, 0, 0)
          ON CONFLICT (workspace_id, owner_user_id) DO UPDATE
            SET invalidated = FALSE, complete = TRUE
        `;
      },

      async exposeTextInConversationTurn(text: string) {
        const conversationId = await rows.conversation();
        const turnId = randomUUID();
        await sql.begin(async (tx) => {
          await tx`
            INSERT INTO opening_turns (id, workspace_id, conversation_id, role, text, mode, status, source_ids, source_versions)
            VALUES (${turnId}, ${scope.workspaceId}, ${conversationId}, 'assistant', ${text}, 'explain', 'complete', '{}', '{}'::jsonb)
          `;
          await recordCourseQuestionExposure(tx, scope, {
            surfaceKey: `turn-exposed:${turnId}`,
            kind: "hint",
            text,
            sourceVersions: { [sourceId]: 1 },
          });
        });
        return { conversationId, turnId };
      },

      async issueReservedQuestionToNewActivity(demand = { kind: "new_question" }) {
        await sql`
          INSERT INTO opening_workspace_history_revisions (workspace_id, owner_user_id, revision)
          VALUES (${scope.workspaceId}, ${scope.ownerUserId}, 0)
          ON CONFLICT DO NOTHING
        `;
        await sql`
          INSERT INTO opening_course_question_exposure_coverage
            (workspace_id, owner_user_id, protocol, invalidated, complete, history_revision, covered_surface_count)
          VALUES
            (${scope.workspaceId}, ${scope.ownerUserId}, 'course-question-exposure-1', FALSE, TRUE, 0, 0)
          ON CONFLICT (workspace_id, owner_user_id) DO UPDATE
            SET invalidated = FALSE, complete = TRUE
        `;
        const reservedActivityId = randomUUID();
        await sql`
          INSERT INTO opening_teaching_activities
            (id, workspace_id, owner_user_id, course_id, status, intent_kind, intent_summary, source_ids, client_key, create_intent, goal_json)
          VALUES
            (${reservedActivityId}, ${scope.workspaceId}, ${scope.ownerUserId}, ${courseId}, 'active',
             'course_continue', 'Reserved retest check', ${[sourceId]}, ${`reserved:${reservedActivityId}`},
             '{}'::jsonb, ${sql.json({
               courseRoute: {
                 goalId: goal.id,
                 goalRevision: 1,
                 requirementId: requirement.id,
                 requirementRevision: requirement.revision,
                 stableSkillId: requirement.stableSkillId,
               },
               reservedStart: { kind: "course_route_check" },
             })})
        `;
        await sql.begin(async (tx) => {
          await reserveOpeningCourseQuestion(tx, scope, requirement, reservedActivityId, demand);
          await issueOpeningReservedQuestion(tx, scope, reservedActivityId);
        });
        const [issuedRow] = await sql<{ issued_item_version_id: string }[]>`
          SELECT issued_item_version_id
          FROM opening_course_reserved_questions
          WHERE id = ${reservedQuestionId} AND workspace_id = ${scope.workspaceId}
        `;
        const [attemptRow] = await sql<{ id: string }[]>`
          SELECT id FROM opening_learning_attempts
          WHERE workspace_id = ${scope.workspaceId}
            AND activity_id = ${reservedActivityId}
            AND item_version_id = ${issuedRow!.issued_item_version_id}
        `;
        return {
          reservedActivityId,
          issuedAttemptId: String(attemptRow!.id),
          issuedItemVersionId: String(issuedRow!.issued_item_version_id),
        };
      },

      readReservedSupply(demand = { kind: "new_question" }) {
        return readOpeningReservedSupply(sql, scope, requirement, demand);
      },

      async close() {
        if (ownsFixture) {
          await fixture.close();
        }
      },
    };
  } catch (error) {
    if (ownsFixture) {
      await fixture.close();
    }
    throw error;
  }
}
