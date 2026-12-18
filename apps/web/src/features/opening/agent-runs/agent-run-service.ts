import "server-only";
import { randomUUID } from "node:crypto";
import type { Sql } from "postgres";
import { z } from "zod";
import {
  agentRunSnapshotSchema,
  agentStepInputSchema,
  cancelAgentRunRequestSchema,
  cancelAgentRunResponseSchema,
  composerPurposeSchema,
  createAgentRunRequestSchema,
  createAgentRunResponseSchema,
  steerAgentRunRequestSchema,
  steerAgentRunResponseSchema,
  studyContextAnchorSchema,
  turnInputSchema,
  tutorModeSchema,
  uuidSchema,
  type AgentRunSnapshot,
  type AgentRunStatus,
  type AgentStepInput,
  type AgentStepKind,
  type AssistantProposalRecord,
  type CancelAgentRunResponse,
  type ComposerPurpose,
  type CreateAgentRunResponse,
  type SteerAgentRunResponse,
  type StudyContextAnchor,
  type TutorMode,
} from "@aistudy/contracts";
import { TUTOR_MODEL_SETUP_MESSAGE } from "@aistudy/domain";
import {
  OpeningAgentRunError,
  lockWorkspaceLearningHistory,
  type OpeningAgentRunRepository,
  type OpeningScope,
} from "@aistudy/database";
import type { AgentRunProposalHydrator } from "./proposal-hydrator";
import {
  clipAgentGoalSummary,
  defaultAgentParentInteractionId,
  deriveAgentConversationTitle,
  normalizeExplicitAgentSteps,
  planAgentStepsWithLlm,
  requiresAiProcessingSources,
  requiresModelReadiness,
  stripUndefinedJsonObject,
  type LlmStepPlanRequest,
  type PlanAgentStepsContext,
} from "./step-planner";

export type AgentRunHttpErrorCode =
  | "VALIDATION"
  | "NOT_FOUND"
  | "FORBIDDEN"
  | "CONFLICT"
  | "SOURCE_EXCLUDED"
  | "SOURCE_UNAVAILABLE"
  | "AI_MODEL_UNAVAILABLE";

export class AgentRunServiceError extends Error {
  constructor(
    readonly code: AgentRunHttpErrorCode,
    message: string,
    readonly status: number,
  ) {
    super(message);
    this.name = "AgentRunServiceError";
  }
}

export const directCreateAgentRunRequestSchema = z.strictObject({
  text: z.string().trim().min(1).max(20_000),
  conversationId: uuidSchema.optional(),
  courseId: uuidSchema.nullish(),
  sourceIds: z.array(uuidSchema).max(32).optional(),
  mode: tutorModeSchema.optional(),
  purpose: composerPurposeSchema.optional(),
  querySystem: z.boolean().optional(),
  clientKey: z.string().trim().min(1).max(200).optional(),
  parentInteractionId: z.string().trim().min(1).max(200).nullish(),
  contextAnchor: studyContextAnchorSchema.optional(),
  context: z.record(z.string(), z.json()).optional(),
  steps: z.array(agentStepInputSchema).optional(),
});

export type DirectCreateAgentRunRequest = z.infer<
  typeof directCreateAgentRunRequestSchema
>;

export const listAgentRunsQuerySchema = z.strictObject({
  conversationId: uuidSchema.optional(),
  courseId: uuidSchema.optional(),
  sourceTurnId: uuidSchema.optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
});

export type ListAgentRunsQuery = z.infer<typeof listAgentRunsQuerySchema>;

export type InspectedConversation = {
  id: string;
  workspaceId: string;
  ownerUserId: string;
  courseId: string | null;
};

export type InspectedTurn = {
  id: string;
  workspaceId: string;
  conversationId: string;
  ownerUserId: string;
  courseId: string | null;
  text: string;
  sourceIds: string[];
  mode: TutorMode;
};

export type InspectedCourse = {
  id: string;
  workspaceId: string;
};

export type InspectedSource = {
  id: string;
  workspaceId: string;
  version: number;
  uploadState: string;
  parseState: string;
  processingPolicy: string;
  privacyExcluded: boolean;
};

export type InspectedRunHeader = {
  id: string;
  workspaceId: string;
  userId: string;
  conversationId: string;
  sourceTurnId: string;
  courseId: string | null;
  revision: number;
  status: AgentRunStatus;
  goalSummary: string;
  parentInteractionId: string | null;
  contextJson: Record<string, unknown>;
};

export type EnsureDirectTurnInput = {
  conversationId: string;
  createConversationIfMissing: boolean;
  conversationTitle: string;
  courseId: string | null;
  turnId: string;
  text: string;
  mode: TutorMode;
  clientKey: string | null;
  sourceIds: string[];
  sourceVersions: Record<string, number>;
  querySystem: boolean;
  contextAnchor?: StudyContextAnchor;
};

export type EnsureDirectTurnResult = {
  conversationId: string;
  turnId: string;
  courseId: string | null;
  replayed: boolean;
};

export type AgentRunStorePort = {
  inspectConversation(id: string): Promise<InspectedConversation | null>;
  inspectTurn(id: string): Promise<InspectedTurn | null>;
  inspectCourse(id: string): Promise<InspectedCourse | null>;
  inspectSources(ids: readonly string[]): Promise<InspectedSource[]>;
  inspectRunHeader(id: string): Promise<InspectedRunHeader | null>;
  findDirectTurnByClientKey(
    workspaceId: string,
    clientKey: string,
  ): Promise<InspectedTurn | null>;
  ensureDirectTurn(
    scope: OpeningScope,
    input: EnsureDirectTurnInput,
  ): Promise<EnsureDirectTurnResult>;
};

function sameSortedIds(a: readonly string[], b: readonly string[]): boolean {
  const left = [...new Set(a.map((id) => id.toLowerCase()))].sort();
  const right = [...new Set(b.map((id) => id.toLowerCase()))].sort();
  return (
    left.length === right.length &&
    left.every((item, index) => item === right[index])
  );
}

export function createSqlAgentRunStore(sql: Sql): AgentRunStorePort {
  return {
    async inspectConversation(id) {
      const [row] = await sql`
        SELECT id, workspace_id, owner_user_id, course_id
        FROM opening_conversations
        WHERE id = ${id}
        LIMIT 1
      `;
      if (!row) return null;
      return {
        id: String(row.id),
        workspaceId: String(row.workspace_id),
        ownerUserId: String(row.owner_user_id),
        courseId: (row.course_id as string | null) ?? null,
      };
    },

    async inspectTurn(id) {
      const [row] = await sql`
        SELECT t.id, t.workspace_id, t.conversation_id, t.text, t.source_ids, t.mode,
               c.owner_user_id, c.course_id
        FROM opening_turns t
        JOIN opening_conversations c
          ON c.id = t.conversation_id AND c.workspace_id = t.workspace_id
        WHERE t.id = ${id}
        LIMIT 1
      `;
      if (!row) return null;
      const modeParsed = tutorModeSchema.safeParse(row.mode);
      return {
        id: String(row.id),
        workspaceId: String(row.workspace_id),
        conversationId: String(row.conversation_id),
        ownerUserId: String(row.owner_user_id),
        courseId: (row.course_id as string | null) ?? null,
        text: String(row.text ?? ""),
        sourceIds: Array.isArray(row.source_ids)
          ? row.source_ids.map((item) => String(item))
          : [],
        mode: modeParsed.success ? modeParsed.data : "explain",
      };
    },

    async inspectCourse(id) {
      const [row] = await sql`
        SELECT id, workspace_id
        FROM courses
        WHERE id = ${id}
        LIMIT 1
      `;
      if (!row) return null;
      return {
        id: String(row.id),
        workspaceId: String(row.workspace_id),
      };
    },

    async inspectSources(ids) {
      const uniqueIds = [...new Set(ids)];
      if (!uniqueIds.length) return [];
      const rows = await sql`
        SELECT s.id, s.workspace_id, s.version, s.upload_state, s.parse_state, s.processing_policy,
               EXISTS (
                 SELECT 1 FROM opening_privacy_exclusions e
                 WHERE e.workspace_id = s.workspace_id AND e.source_id = s.id
               ) AS privacy_excluded
        FROM opening_sources s
        WHERE s.id = ANY(${uniqueIds}::uuid[])
      `;
      return rows.map((row) => ({
        id: String(row.id),
        workspaceId: String(row.workspace_id),
        version: Number(row.version),
        uploadState: String(row.upload_state),
        parseState: String(row.parse_state),
        processingPolicy: String(row.processing_policy ?? "regional_cloud"),
        privacyExcluded: Boolean(row.privacy_excluded),
      }));
    },

    async inspectRunHeader(id) {
      const [row] = await sql`
        SELECT id, workspace_id, user_id, conversation_id, source_turn_id, course_id,
               revision, status, goal_summary, parent_interaction_id, context_json
        FROM agent_runs
        WHERE id = ${id}
        LIMIT 1
      `;
      if (!row) return null;
      const contextRaw = row.context_json;
      const contextJson =
        contextRaw &&
        typeof contextRaw === "object" &&
        !Array.isArray(contextRaw)
          ? (contextRaw as Record<string, unknown>)
          : {};
      return {
        id: String(row.id),
        workspaceId: String(row.workspace_id),
        userId: String(row.user_id),
        conversationId: String(row.conversation_id),
        sourceTurnId: String(row.source_turn_id),
        courseId: (row.course_id as string | null) ?? null,
        revision: Number(row.revision),
        status: row.status as AgentRunStatus,
        goalSummary: String(row.goal_summary),
        parentInteractionId:
          (row.parent_interaction_id as string | null) ?? null,
        contextJson,
      };
    },

    async findDirectTurnByClientKey(workspaceId, clientKey) {
      const [row] = await sql`
        SELECT t.id, t.workspace_id, t.conversation_id, t.text, t.source_ids, t.mode,
               c.owner_user_id, c.course_id
        FROM opening_turns t
        JOIN opening_conversations c
          ON c.id = t.conversation_id AND c.workspace_id = t.workspace_id
        WHERE t.workspace_id = ${workspaceId}
          AND t.client_key = ${clientKey}
          AND t.role = 'user'
        LIMIT 1
      `;
      if (!row) return null;
      const modeParsed = tutorModeSchema.safeParse(row.mode);
      return {
        id: String(row.id),
        workspaceId: String(row.workspace_id),
        conversationId: String(row.conversation_id),
        ownerUserId: String(row.owner_user_id),
        courseId: (row.course_id as string | null) ?? null,
        text: String(row.text ?? ""),
        sourceIds: Array.isArray(row.source_ids)
          ? row.source_ids.map((item) => String(item))
          : [],
        mode: modeParsed.success ? modeParsed.data : "explain",
      };
    },

    async ensureDirectTurn(scope, input) {
      const sortedSourceIds = [...new Set(input.sourceIds)].sort();
      return sql.begin(async (tx) => {
        try {
          await lockWorkspaceLearningHistory(tx, scope);
        } catch (error) {
          if (
            error instanceof Error &&
            "code" in error &&
            error.code === "NOT_FOUND"
          ) {
            throw new AgentRunServiceError("FORBIDDEN", "Access denied", 403);
          }
          throw error;
        }
        const [ws] = await tx`
          SELECT owner_user_id
          FROM workspaces
          WHERE id = ${scope.workspaceId} AND owner_user_id = ${scope.ownerUserId}
          FOR SHARE
        `;
        if (!ws) {
          throw new AgentRunServiceError("FORBIDDEN", "Access denied", 403);
        }

        const readExistingByClientKey = async () => {
          if (!input.clientKey) return null;
          const [existing] = await tx`
            SELECT t.id, t.conversation_id, t.text, t.source_ids, c.owner_user_id, c.course_id
            FROM opening_turns t
            JOIN opening_conversations c
              ON c.id = t.conversation_id AND c.workspace_id = t.workspace_id
            WHERE t.workspace_id = ${scope.workspaceId}
              AND t.client_key = ${input.clientKey}
              AND t.role = 'user'
            FOR UPDATE OF t
          `;
          return existing ?? null;
        };

        const resolveExisting = (
          existing: Record<string, unknown>,
        ): EnsureDirectTurnResult => {
          if (String(existing.owner_user_id) !== scope.ownerUserId) {
            throw new AgentRunServiceError("FORBIDDEN", "Access denied", 403);
          }
          const existingConvId = String(existing.conversation_id);
          if (
            !input.createConversationIfMissing &&
            existingConvId !== input.conversationId
          ) {
            throw new AgentRunServiceError(
              "CONFLICT",
              "该请求标识已用于其他会话。",
              409,
            );
          }
          const savedSources = Array.isArray(existing.source_ids)
            ? existing.source_ids.map((id) => String(id))
            : [];
          if (
            String(existing.text) !== input.text ||
            !sameSortedIds(savedSources, sortedSourceIds)
          ) {
            throw new AgentRunServiceError(
              "CONFLICT",
              "该请求标识已绑定不同内容，请更换标识后重试。",
              409,
            );
          }
          return {
            conversationId: existingConvId,
            turnId: String(existing.id),
            courseId: (existing.course_id as string | null) ?? input.courseId,
            replayed: true,
          };
        };

        const existingBefore = await readExistingByClientKey();
        if (existingBefore) {
          return resolveExisting(existingBefore);
        }

        let effectiveCourseId = input.courseId;
        if (input.createConversationIfMissing) {
          await tx`
            INSERT INTO opening_conversations (id, workspace_id, owner_user_id, title, course_id)
            VALUES (${input.conversationId}, ${scope.workspaceId}, ${scope.ownerUserId}, ${input.conversationTitle}, ${input.courseId})
          `;
        } else {
          const [conv] = await tx`
            SELECT id, workspace_id, owner_user_id, course_id
            FROM opening_conversations
            WHERE id = ${input.conversationId}
            FOR UPDATE
          `;
          if (!conv) {
            throw new AgentRunServiceError("NOT_FOUND", "会话不存在。", 404);
          }
          if (
            String(conv.workspace_id) !== scope.workspaceId ||
            String(conv.owner_user_id) !== scope.ownerUserId
          ) {
            throw new AgentRunServiceError("FORBIDDEN", "Access denied", 403);
          }
          const convCourseId = (conv.course_id as string | null) ?? null;
          if (input.courseId && convCourseId && convCourseId !== input.courseId) {
            throw new AgentRunServiceError(
              "CONFLICT",
              "所选课程与当前会话绑定的课程不一致。",
              409,
            );
          }
          effectiveCourseId = input.courseId ?? convCourseId;
        }

        const anchorJson = input.contextAnchor
          ? stripUndefinedJsonObject(
              input.contextAnchor as Record<string, unknown>,
            )
          : null;
        const inserted = await tx`
          INSERT INTO opening_turns (
            id, workspace_id, conversation_id, role, text, mode, status,
            client_key, source_ids, source_versions, query_system, context_anchor
          ) VALUES (
            ${input.turnId}, ${scope.workspaceId}, ${input.conversationId},
            'user', ${input.text}, ${input.mode}, 'complete',
            ${input.clientKey}, ${sortedSourceIds}, ${tx.json(input.sourceVersions)},
            ${input.querySystem}, ${anchorJson ? tx.json(anchorJson) : null}
          )
          ON CONFLICT (workspace_id, client_key) WHERE client_key IS NOT NULL
          DO NOTHING
          RETURNING id
        `;
        if (!inserted.length) {
          const raced = await readExistingByClientKey();
          if (!raced) {
            throw new AgentRunServiceError(
              "CONFLICT",
              "请求标识冲突，请重试。",
              409,
            );
          }
          return resolveExisting(raced);
        }

        await tx`
          UPDATE opening_conversations
          SET updated_at = now()
          WHERE id = ${input.conversationId} AND workspace_id = ${scope.workspaceId}
        `;

        return {
          conversationId: input.conversationId,
          turnId: input.turnId,
          courseId: effectiveCourseId,
          replayed: false,
        };
      });
    },
  };
}

function parseValidation<T>(schema: z.ZodType<T>, raw: unknown): T {
  const parsed = schema.safeParse(raw);
  if (!parsed.success) {
    throw new AgentRunServiceError("VALIDATION", "请求参数格式无效。", 400);
  }
  return parsed.data;
}

function parseStrictOptionalUuid(value: unknown): string | undefined {
  if (value === undefined || value === null) return undefined;
  const parsed = uuidSchema.safeParse(value);
  if (!parsed.success) {
    throw new AgentRunServiceError("VALIDATION", "请求参数格式无效。", 400);
  }
  return parsed.data;
}

function parseStrictOptionalUuidList(value: unknown): string[] {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value) || value.length > 32) {
    throw new AgentRunServiceError("VALIDATION", "请求参数格式无效。", 400);
  }
  return value.map((item) => {
    const parsed = uuidSchema.safeParse(item);
    if (!parsed.success) {
      throw new AgentRunServiceError("VALIDATION", "请求参数格式无效。", 400);
    }
    return parsed.data;
  });
}

function extractBagEntityRefs(bag?: Record<string, unknown>): {
  sourceIds: string[];
  courseIds: string[];
} {
  if (!bag) return { sourceIds: [], courseIds: [] };
  const sourceIds: string[] = [...parseStrictOptionalUuidList(bag.sourceIds)];
  const directSourceId = parseStrictOptionalUuid(bag.sourceId);
  if (directSourceId) sourceIds.push(directSourceId);

  const courseIds: string[] = [];
  const directCourseId = parseStrictOptionalUuid(bag.courseId);
  if (directCourseId) courseIds.push(directCourseId);

  if (bag.contextAnchor !== undefined && bag.contextAnchor !== null) {
    if (
      typeof bag.contextAnchor !== "object" ||
      Array.isArray(bag.contextAnchor)
    ) {
      throw new AgentRunServiceError("VALIDATION", "请求参数格式无效。", 400);
    }
    const anchor = bag.contextAnchor as Record<string, unknown>;
    const anchorSourceId = parseStrictOptionalUuid(anchor.sourceId);
    if (anchorSourceId) sourceIds.push(anchorSourceId);
    const anchorCourseId = parseStrictOptionalUuid(anchor.courseId);
    if (anchorCourseId) courseIds.push(anchorCourseId);
  }

  return { sourceIds, courseIds };
}

function collectReferencedEntityIds(input: {
  baseSourceIds?: readonly string[];
  topLevelAnchor?: StudyContextAnchor;
  context?: Record<string, unknown>;
  steps?: readonly AgentStepInput[];
}): { sourceIds: string[]; nestedCourseIds: string[] } {
  const sourceIds: string[] = [...(input.baseSourceIds ?? [])];
  const nestedCourseIds: string[] = [];

  if (input.topLevelAnchor?.sourceId) {
    sourceIds.push(input.topLevelAnchor.sourceId);
  }
  if (input.topLevelAnchor?.courseId) {
    nestedCourseIds.push(input.topLevelAnchor.courseId);
  }

  const fromContext = extractBagEntityRefs(input.context);
  sourceIds.push(...fromContext.sourceIds);
  nestedCourseIds.push(...fromContext.courseIds);

  if (input.steps) {
    for (const step of input.steps) {
      const fromStep = extractBagEntityRefs(step.stepInput);
      sourceIds.push(...fromStep.sourceIds);
      nestedCourseIds.push(...fromStep.courseIds);
    }
  }

  return {
    sourceIds: [...new Set(sourceIds)],
    nestedCourseIds: [...new Set(nestedCourseIds)],
  };
}

function extractStoredContextExtras(contextJson: Record<string, unknown>): {
  goalText?: string;
  mode?: TutorMode;
  purpose?: ComposerPurpose;
  querySystem?: boolean;
  contextAnchor?: StudyContextAnchor;
} {
  const modeParsed = tutorModeSchema.safeParse(contextJson.mode);
  const purposeParsed = composerPurposeSchema.safeParse(contextJson.purpose);
  const anchorParsed = studyContextAnchorSchema.safeParse(
    contextJson.contextAnchor,
  );
  const goalText =
    typeof contextJson.goalText === "string" && contextJson.goalText.trim()
      ? contextJson.goalText.trim()
      : undefined;
  return {
    ...(goalText ? { goalText } : {}),
    ...(modeParsed.success ? { mode: modeParsed.data } : {}),
    ...(purposeParsed.success ? { purpose: purposeParsed.data } : {}),
    ...(typeof contextJson.querySystem === "boolean"
      ? { querySystem: contextJson.querySystem }
      : {}),
    ...(anchorParsed.success ? { contextAnchor: anchorParsed.data } : {}),
  };
}

function resolveCourseConsistency(options: {
  explicitCourseId?: string | null;
  inheritedCourseId?: string | null;
  nestedCourseIds: readonly string[];
}): string | null {
  if (
    options.explicitCourseId &&
    options.inheritedCourseId &&
    options.explicitCourseId !== options.inheritedCourseId
  ) {
    throw new AgentRunServiceError(
      "CONFLICT",
      "所选课程与当前会话绑定的课程不一致。",
      409,
    );
  }

  const pinnedCourseId =
    options.explicitCourseId ?? options.inheritedCourseId ?? null;
  if (pinnedCourseId) {
    for (const nestedId of options.nestedCourseIds) {
      if (nestedId !== pinnedCourseId) {
        throw new AgentRunServiceError(
          "CONFLICT",
          "上下文关联的课程与当前任务课程不一致。",
          409,
        );
      }
    }
    return pinnedCourseId;
  }

  if (options.nestedCourseIds.length > 1) {
    throw new AgentRunServiceError(
      "CONFLICT",
      "上下文包含多个不一致的课程标识。",
      409,
    );
  }

  return options.nestedCourseIds[0] ?? null;
}

const UNREADY_PARSE_STATES: ReadonlySet<string> = new Set([
  "not_started",
  "queued",
  "running",
]);

function partitionDeferredSteps(
  sourceIds: readonly string[],
  sourcesById: Map<string, InspectedSource>,
  steps: readonly AgentStepInput[],
  targetRevision: number,
): {
  stepsToEnqueue: AgentStepInput[];
  deferredKinds: AgentStepKind[];
  deferredRevision?: number;
} {
  const hasUnreadySource = sourceIds.some((id) => {
    const row = sourcesById.get(id.toLowerCase());
    return row ? UNREADY_PARSE_STATES.has(row.parseState) : false;
  });
  const deferredSteps = hasUnreadySource
    ? steps.filter((step) => step.stepKind !== "system_query")
    : [];
  if (deferredSteps.length === 0) {
    return { stepsToEnqueue: [...steps], deferredKinds: [] };
  }
  const deferredKinds = [...new Set(deferredSteps.map((step) => step.stepKind))];
  const immediateSteps = steps
    .filter((step) => step.stepKind === "system_query")
    .map((step) => ({
      ...step,
      stepInput: stripUndefinedJsonObject({
        ...(step.stepInput ?? {}),
        deferredKinds,
      }),
    }));
  return {
    stepsToEnqueue: immediateSteps,
    deferredKinds,
    deferredRevision: targetRevision,
  };
}

function stripDeferredKeys(
  context?: Record<string, unknown>,
): Record<string, unknown> {
  if (!context) return {};
  const {
    deferredKinds: _deferredKinds,
    deferredRevision: _deferredRevision,
    ...rest
  } = context;
  return rest;
}

function mapRepoError(error: unknown): never {
  if (error instanceof AgentRunServiceError) throw error;
  if (error instanceof OpeningAgentRunError) {
    const status =
      error.code === "FORBIDDEN"
        ? 403
        : error.code === "NOT_FOUND"
          ? 404
          : error.code === "CONFLICT"
            ? 409
            : 400;
    const safeMessage =
      error.code === "FORBIDDEN" ? "Access denied" : error.message;
    throw new AgentRunServiceError(error.code, safeMessage, status);
  }
  throw error;
}

export function createAgentRunService(deps: {
  agentRuns: OpeningAgentRunRepository;
  store: AgentRunStorePort;
  hydrator: AgentRunProposalHydrator;
  systemQueryEnabled?: () => boolean;
  modelReady?: (scope: OpeningScope, mode: TutorMode) => Promise<boolean>;
  planStepKinds?: (
    scope: OpeningScope,
    request: LlmStepPlanRequest,
  ) => Promise<readonly import("@aistudy/contracts").AgentStepKind[] | null>;
}) {
  /**
   * Loads all referenced courses & sources and enforces cross-workspace 403 FORBIDDEN
   * before any missing-entity 404 or consistency-conflict 409 can fire.
   */
  async function loadAndAssertNoForeignEntities(
    scope: OpeningScope,
    courseIds: readonly (string | null | undefined)[],
    sourceIds: readonly string[],
  ): Promise<{
    coursesById: Map<string, InspectedCourse | null>;
    sourcesById: Map<string, InspectedSource>;
  }> {
    const uniqueCourses = [
      ...new Set(courseIds.filter((id): id is string => Boolean(id))),
    ];
    const uniqueSources = [...new Set(sourceIds)];

    const courseEntries = await Promise.all(
      uniqueCourses.map(async (id) => [
        id.toLowerCase(),
        await deps.store.inspectCourse(id),
      ] as const),
    );
    const coursesById = new Map<string, InspectedCourse | null>(courseEntries);

    const sourceRows = uniqueSources.length
      ? await deps.store.inspectSources(uniqueSources)
      : [];
    const sourcesById = new Map(
      sourceRows.map((row) => [row.id.toLowerCase(), row]),
    );

    for (const course of coursesById.values()) {
      if (course && course.workspaceId !== scope.workspaceId) {
        throw new AgentRunServiceError("FORBIDDEN", "Access denied", 403);
      }
    }
    for (const id of uniqueSources) {
      const source = sourcesById.get(id.toLowerCase());
      if (source && source.workspaceId !== scope.workspaceId) {
        throw new AgentRunServiceError("FORBIDDEN", "Access denied", 403);
      }
    }

    return { coursesById, sourcesById };
  }

  function assertEntitiesExist(
    courseIds: readonly (string | null | undefined)[],
    sourceIds: readonly string[],
    loaded: {
      coursesById: Map<string, InspectedCourse | null>;
      sourcesById: Map<string, InspectedSource>;
    },
  ): void {
    for (const rawId of courseIds) {
      if (!rawId) continue;
      if (!loaded.coursesById.get(rawId.toLowerCase())) {
        throw new AgentRunServiceError("NOT_FOUND", "课程不存在。", 404);
      }
    }
    for (const rawId of sourceIds) {
      if (!loaded.sourcesById.has(rawId.toLowerCase())) {
        throw new AgentRunServiceError("NOT_FOUND", "所选材料不存在。", 404);
      }
    }
  }

  function assertSourcesPolicyAndVersions(
    sourceIds: readonly string[],
    sourcesById: Map<string, InspectedSource>,
    steps: readonly Pick<AgentStepInput, "stepKind">[],
  ): Record<string, number> {
    const uniqueIds = [...new Set(sourceIds)];
    if (!uniqueIds.length) return {};

    const needsAiProcessing = requiresAiProcessingSources(steps);
    const versions: Record<string, number> = {};

    for (const id of uniqueIds) {
      const row = sourcesById.get(id.toLowerCase())!;
      if (
        row.privacyExcluded ||
        (needsAiProcessing && row.processingPolicy === "read_only")
      ) {
        throw new AgentRunServiceError(
          "SOURCE_EXCLUDED",
          "所选材料已停止供 AI 使用或处于仅阅读模式，请调整授权或取消选择后重试。",
          409,
        );
      }
      if (row.uploadState !== "uploaded") {
        throw new AgentRunServiceError(
          "SOURCE_UNAVAILABLE",
          "所选材料尚未完成上传，请稍后重试。",
          422,
        );
      }
      if (row.parseState === "failed" || row.parseState === "unsupported") {
        throw new AgentRunServiceError(
          "SOURCE_UNAVAILABLE",
          "所选材料解析失败或暂不支持该格式，请在资料库重试解析或更换文件。",
          422,
        );
      }
      versions[row.id] = row.version;
    }

    return versions;
  }

  async function assertExecutionReadiness(
    scope: OpeningScope,
    steps: readonly Pick<AgentStepInput, "stepKind">[],
    mode: TutorMode = "explain",
  ): Promise<void> {
    if (
      steps.some((step) => step.stepKind === "system_query") &&
      deps.systemQueryEnabled &&
      !deps.systemQueryEnabled()
    ) {
      throw new AgentRunServiceError(
        "VALIDATION",
        "系统记录查询暂未开启。",
        409,
      );
    }
    if (requiresModelReadiness(steps) && deps.modelReady) {
      const ready = await deps.modelReady(scope, mode);
      if (!ready) {
        throw new AgentRunServiceError(
          "AI_MODEL_UNAVAILABLE",
          TUTOR_MODEL_SETUP_MESSAGE,
          409,
        );
      }
    }
  }

  async function resolveSteps(
    scope: OpeningScope,
    explicitSteps: readonly AgentStepInput[] | undefined,
    context: PlanAgentStepsContext,
    preplannedKinds?: readonly import("@aistudy/contracts").AgentStepKind[],
  ): Promise<AgentStepInput[]> {
    const withSwitch: PlanAgentStepsContext = {
      ...context,
      ...(deps.systemQueryEnabled
        ? { systemQueryEnabled: deps.systemQueryEnabled() }
        : {}),
    };
    if (explicitSteps && explicitSteps.length > 0) {
      return normalizeExplicitAgentSteps(explicitSteps, withSwitch);
    }
    return planAgentStepsWithLlm(
      withSwitch,
      deps.planStepKinds
        ? (request) => deps.planStepKinds!(scope, request)
        : undefined,
      preplannedKinds,
    );
  }

  function formatCreateResponse(
    run: AgentRunSnapshot,
    replayed: boolean,
  ): CreateAgentRunResponse {
    const firstJobId = run.steps[0]?.jobId;
    return createAgentRunResponseSchema.parse({
      run,
      replayed,
      turnId: run.sourceTurnId,
      ...(firstJobId ? { jobId: firstJobId } : {}),
    });
  }

  async function createTurnBoundRun(
    scope: OpeningScope,
    rawBody: unknown,
    options?: { deriveGoalSummaryFromTurn?: boolean },
  ): Promise<CreateAgentRunResponse> {
    const data = parseValidation(createAgentRunRequestSchema, rawBody);
    const { sourceIds: extraSources, nestedCourseIds } =
      collectReferencedEntityIds({
        context: data.context,
        steps: data.steps,
      });

    const [turn, conv] = await Promise.all([
      deps.store.inspectTurn(data.sourceTurnId),
      deps.store.inspectConversation(data.conversationId),
    ]);

    if (
      turn &&
      (turn.workspaceId !== scope.workspaceId ||
        turn.ownerUserId !== scope.ownerUserId)
    ) {
      throw new AgentRunServiceError("FORBIDDEN", "Access denied", 403);
    }
    if (
      conv &&
      (conv.workspaceId !== scope.workspaceId ||
        conv.ownerUserId !== scope.ownerUserId)
    ) {
      throw new AgentRunServiceError("FORBIDDEN", "Access denied", 403);
    }

    const sourceIds = [...new Set([...(turn?.sourceIds ?? []), ...extraSources])];
    const allCourseRefs = [data.courseId, turn?.courseId, ...nestedCourseIds];
    const loaded = await loadAndAssertNoForeignEntities(
      scope,
      allCourseRefs,
      sourceIds,
    );

    if (!turn) {
      throw new AgentRunServiceError("NOT_FOUND", "提问记录不存在。", 404);
    }
    if (turn.conversationId !== data.conversationId) {
      assertEntitiesExist(allCourseRefs, sourceIds, loaded);
      throw new AgentRunServiceError(
        "CONFLICT",
        "提问记录与指定会话不匹配。",
        409,
      );
    }

    const existing = await deps.agentRuns.getRunBySourceTurn(
      scope,
      data.sourceTurnId,
    );
    if (existing) {
      assertEntitiesExist([data.courseId, ...nestedCourseIds], extraSources, loaded);
      resolveCourseConsistency({
        explicitCourseId: data.courseId,
        inheritedCourseId: turn.courseId,
        nestedCourseIds,
      });
      return formatCreateResponse(existing, true);
    }

    assertEntitiesExist(allCourseRefs, sourceIds, loaded);
    const effectiveCourseId = resolveCourseConsistency({
      explicitCourseId: data.courseId,
      inheritedCourseId: turn.courseId,
      nestedCourseIds,
    });

    const parentInteractionId =
      data.parentInteractionId ??
      defaultAgentParentInteractionId(data.sourceTurnId);
    const contextExtras = data.context
      ? extractStoredContextExtras(data.context)
      : {};
    const effectiveMode = contextExtras.mode ?? turn.mode;
    const effectiveGoalText = turn.text.trim() || data.goalSummary;

    const planContext: PlanAgentStepsContext = {
      goalText: effectiveGoalText,
      sourceIds,
      courseId: effectiveCourseId,
      conversationId: data.conversationId,
      sourceTurnId: data.sourceTurnId,
      parentInteractionId,
      mode: effectiveMode,
      ...(contextExtras.purpose ? { purpose: contextExtras.purpose } : {}),
      ...(contextExtras.querySystem !== undefined
        ? { querySystem: contextExtras.querySystem }
        : {}),
      ...(contextExtras.contextAnchor
        ? { contextAnchor: contextExtras.contextAnchor }
        : {}),
    };
    const steps = await resolveSteps(scope, data.steps, planContext);

    assertSourcesPolicyAndVersions(sourceIds, loaded.sourcesById, steps);
    await assertExecutionReadiness(scope, steps, effectiveMode);

    const { stepsToEnqueue, deferredKinds, deferredRevision } =
      partitionDeferredSteps(sourceIds, loaded.sourcesById, steps, 1);

    const enrichedContext = stripUndefinedJsonObject({
      ...stripDeferredKeys(data.context),
      goalText: effectiveGoalText,
      sourceIds,
      mode: effectiveMode,
      ...(effectiveCourseId ? { courseId: effectiveCourseId } : {}),
      ...(deferredKinds.length > 0 && deferredRevision !== undefined
        ? { deferredKinds, deferredRevision }
        : {}),
    });

    try {
      const effectiveGoalSummary = options?.deriveGoalSummaryFromTurn
        ? clipAgentGoalSummary(effectiveGoalText)
        : data.goalSummary;
      const created = await deps.agentRuns.createOrReplayRun(scope, {
        conversationId: data.conversationId,
        sourceTurnId: data.sourceTurnId,
        goalSummary: effectiveGoalSummary,
        courseId: effectiveCourseId,
        parentInteractionId,
        context: enrichedContext,
        steps: stepsToEnqueue,
      });
      return formatCreateResponse(created.run, created.replayed);
    } catch (error) {
      mapRepoError(error);
    }
  }

  async function createDirectRun(
    scope: OpeningScope,
    rawBody: unknown,
  ): Promise<CreateAgentRunResponse> {
    const data = parseValidation(directCreateAgentRunRequestSchema, rawBody);

    const { sourceIds, nestedCourseIds } = collectReferencedEntityIds({
      baseSourceIds: data.sourceIds,
      topLevelAnchor: data.contextAnchor,
      context: data.context,
      steps: data.steps,
    });

    const conv = data.conversationId
      ? await deps.store.inspectConversation(data.conversationId)
      : null;
    if (
      conv &&
      (conv.workspaceId !== scope.workspaceId ||
        conv.ownerUserId !== scope.ownerUserId)
    ) {
      throw new AgentRunServiceError("FORBIDDEN", "Access denied", 403);
    }

    const existingTurn = data.clientKey
      ? await deps.store.findDirectTurnByClientKey(
          scope.workspaceId,
          data.clientKey,
        )
      : null;
    if (existingTurn && existingTurn.ownerUserId !== scope.ownerUserId) {
      throw new AgentRunServiceError("FORBIDDEN", "Access denied", 403);
    }

    const inheritedConvCourseId = conv?.courseId ?? null;
    const allCourseRefs = [
      data.courseId,
      inheritedConvCourseId,
      ...nestedCourseIds,
    ];
    const loaded = await loadAndAssertNoForeignEntities(
      scope,
      allCourseRefs,
      sourceIds,
    );

    if (data.conversationId && !conv) {
      throw new AgentRunServiceError("NOT_FOUND", "会话不存在。", 404);
    }

    if (existingTurn) {
      if (
        data.conversationId &&
        existingTurn.conversationId !== data.conversationId
      ) {
        assertEntitiesExist(allCourseRefs, sourceIds, loaded);
        throw new AgentRunServiceError(
          "CONFLICT",
          "该请求标识已用于其他会话。",
          409,
        );
      }
      if (
        existingTurn.text !== data.text ||
        !sameSortedIds(existingTurn.sourceIds, sourceIds)
      ) {
        assertEntitiesExist(allCourseRefs, sourceIds, loaded);
        throw new AgentRunServiceError(
          "CONFLICT",
          "该请求标识已绑定不同内容，请更换标识后重试。",
          409,
        );
      }
      const existingRun = await deps.agentRuns.getRunBySourceTurn(
        scope,
        existingTurn.id,
      );
      if (existingRun) {
        resolveCourseConsistency({
          explicitCourseId: data.courseId,
          inheritedCourseId: inheritedConvCourseId ?? existingTurn.courseId,
          nestedCourseIds,
        });
        return formatCreateResponse(existingRun, true);
      }
    }

    assertEntitiesExist(allCourseRefs, sourceIds, loaded);
    const resolvedCourseId = resolveCourseConsistency({
      explicitCourseId: data.courseId,
      inheritedCourseId: inheritedConvCourseId,
      nestedCourseIds,
    });

    const effectiveMode: TutorMode = data.mode ?? "explain";
    const provisionalTurnId = randomUUID();
    const provisionalConvId = data.conversationId ?? randomUUID();
    const provisionalParentId =
      data.parentInteractionId ??
      defaultAgentParentInteractionId(provisionalTurnId);

    const provisionalSteps = await resolveSteps(scope, data.steps, {
      goalText: data.text,
      sourceIds,
      courseId: resolvedCourseId,
      conversationId: provisionalConvId,
      sourceTurnId: provisionalTurnId,
      parentInteractionId: provisionalParentId,
      mode: effectiveMode,
      ...(data.purpose ? { purpose: data.purpose } : {}),
      ...(data.querySystem !== undefined
        ? { querySystem: data.querySystem }
        : {}),
      ...(data.contextAnchor ? { contextAnchor: data.contextAnchor } : {}),
    });

    const sourceVersions = assertSourcesPolicyAndVersions(
      sourceIds,
      loaded.sourcesById,
      provisionalSteps,
    );
    await assertExecutionReadiness(scope, provisionalSteps, effectiveMode);

    const isPureSystemQuery = provisionalSteps.every(
      (step) => step.stepKind === "system_query",
    );

    const ensured = await deps.store.ensureDirectTurn(scope, {
      conversationId: provisionalConvId,
      createConversationIfMissing: !data.conversationId,
      conversationTitle: deriveAgentConversationTitle(data.text),
      courseId: resolvedCourseId,
      turnId: provisionalTurnId,
      text: data.text,
      mode: effectiveMode,
      clientKey: data.clientKey ?? null,
      sourceIds,
      sourceVersions,
      querySystem: isPureSystemQuery,
      ...(data.contextAnchor ? { contextAnchor: data.contextAnchor } : {}),
    });

    const finalParentId =
      data.parentInteractionId ??
      defaultAgentParentInteractionId(ensured.turnId);
    const finalSteps = await resolveSteps(
      scope,
      data.steps,
      {
        goalText: data.text,
        sourceIds,
        courseId: ensured.courseId,
        conversationId: ensured.conversationId,
        sourceTurnId: ensured.turnId,
        parentInteractionId: finalParentId,
        mode: effectiveMode,
        ...(data.purpose ? { purpose: data.purpose } : {}),
        ...(data.querySystem !== undefined
          ? { querySystem: data.querySystem }
          : {}),
        ...(data.contextAnchor ? { contextAnchor: data.contextAnchor } : {}),
      },
      provisionalSteps.map((step) => step.stepKind),
    );

    const { stepsToEnqueue, deferredKinds, deferredRevision } =
      partitionDeferredSteps(sourceIds, loaded.sourcesById, finalSteps, 1);

    const enrichedContext = stripUndefinedJsonObject({
      ...stripDeferredKeys(data.context),
      goalText: data.text.trim(),
      sourceIds,
      mode: effectiveMode,
      ...(ensured.courseId ? { courseId: ensured.courseId } : {}),
      ...(data.purpose ? { purpose: data.purpose } : {}),
      ...(data.querySystem !== undefined
        ? { querySystem: data.querySystem }
        : {}),
      ...(data.contextAnchor ? { contextAnchor: data.contextAnchor } : {}),
      ...(deferredKinds.length > 0 && deferredRevision !== undefined
        ? { deferredKinds, deferredRevision }
        : {}),
    });

    try {
      const created = await deps.agentRuns.createOrReplayRun(scope, {
        conversationId: ensured.conversationId,
        sourceTurnId: ensured.turnId,
        goalSummary: clipAgentGoalSummary(data.text),
        courseId: ensured.courseId,
        parentInteractionId: finalParentId,
        context: enrichedContext,
        steps: stepsToEnqueue,
      });
      return formatCreateResponse(
        created.run,
        ensured.replayed || created.replayed,
      );
    } catch (error) {
      mapRepoError(error);
    }
  }

  return {
    async createRun(
      scope: OpeningScope,
      rawBody: unknown,
    ): Promise<CreateAgentRunResponse> {
      if (!rawBody || typeof rawBody !== "object" || Array.isArray(rawBody)) {
        throw new AgentRunServiceError("VALIDATION", "请求参数格式无效。", 400);
      }
      if (
        "sourceTurnId" in rawBody &&
        (rawBody as { sourceTurnId?: unknown }).sourceTurnId !== undefined
      ) {
        return createTurnBoundRun(scope, rawBody);
      }
      return createDirectRun(scope, rawBody);
    },

    async preflightSuperAgentTurn(
      scope: OpeningScope,
      rawTurnBody: unknown,
      out?: { steps?: AgentStepInput[] },
    ): Promise<void> {
      if (
        !rawTurnBody ||
        typeof rawTurnBody !== "object" ||
        Array.isArray(rawTurnBody)
      ) {
        return;
      }
      const record = rawTurnBody as Record<string, unknown>;
      if (typeof record.text === "string" && !record.text.trim()) {
        throw new AgentRunServiceError(
          "VALIDATION",
          "请输入有效的学习目标或问题。",
          400,
        );
      }

      const parsed = turnInputSchema.safeParse(rawTurnBody);
      if (!parsed.success || parsed.data.privacy !== "saved") {
        // Defer structural schema / privacy rejection to submitTurn before any DB write.
        return;
      }
      const input = parsed.data;

      const [existingTurn, conv] = await Promise.all([
        deps.store.findDirectTurnByClientKey(scope.workspaceId, input.clientKey),
        deps.store.inspectConversation(input.conversationId),
      ]);

      if (existingTurn && existingTurn.ownerUserId !== scope.ownerUserId) {
        throw new AgentRunServiceError("FORBIDDEN", "Access denied", 403);
      }
      if (
        conv &&
        (conv.workspaceId !== scope.workspaceId ||
          conv.ownerUserId !== scope.ownerUserId)
      ) {
        throw new AgentRunServiceError("FORBIDDEN", "Access denied", 403);
      }

      const { sourceIds, nestedCourseIds } = collectReferencedEntityIds({
        baseSourceIds: input.sourceIds,
        topLevelAnchor: input.contextAnchor,
      });
      const allCourseRefs = [conv?.courseId ?? null, ...nestedCourseIds];
      const loaded = await loadAndAssertNoForeignEntities(
        scope,
        allCourseRefs,
        sourceIds,
      );

      if (existingTurn) {
        if (existingTurn.conversationId !== input.conversationId) {
          assertEntitiesExist(allCourseRefs, sourceIds, loaded);
          throw new AgentRunServiceError(
            "CONFLICT",
            "该请求标识已用于其他会话。",
            409,
          );
        }
        const existingRun = await deps.agentRuns.getRunBySourceTurn(
          scope,
          existingTurn.id,
        );
        if (existingRun) {
          return;
        }
      }

      assertEntitiesExist(allCourseRefs, sourceIds, loaded);
      const effectiveCourseId = resolveCourseConsistency({
        inheritedCourseId: conv?.courseId ?? null,
        nestedCourseIds,
      });

      const effectiveMode: TutorMode = input.mode ?? "explain";
      const placeholderId = "00000000-0000-4000-8000-000000000000";
      const steps = await resolveSteps(scope, undefined, {
        goalText: input.text,
        sourceIds,
        courseId: effectiveCourseId,
        conversationId: input.conversationId,
        sourceTurnId: placeholderId,
        mode: effectiveMode,
        ...(input.purpose ? { purpose: input.purpose } : {}),
        ...(input.querySystem !== undefined
          ? { querySystem: input.querySystem }
          : {}),
        ...(input.contextAnchor ? { contextAnchor: input.contextAnchor } : {}),
      });

      assertSourcesPolicyAndVersions(sourceIds, loaded.sourcesById, steps);
      await assertExecutionReadiness(scope, steps, effectiveMode);
      if (out) {
        out.steps = steps;
      }
    },

    async createOrReplayForSubmittedTurn(
      scope: OpeningScope,
      input: {
        turnId: string;
        conversationId: string;
        text: string;
        sourceIds?: readonly string[];
        mode?: TutorMode;
        purpose?: ComposerPurpose;
        querySystem?: boolean;
        contextAnchor?: StudyContextAnchor;
        steps?: readonly AgentStepInput[];
      },
    ): Promise<{ run: AgentRunSnapshot; replayed: boolean }> {
      const response = await createTurnBoundRun(
        scope,
        {
          conversationId: input.conversationId,
          sourceTurnId: input.turnId,
          goalSummary: clipAgentGoalSummary(input.text),
          parentInteractionId: defaultAgentParentInteractionId(input.turnId),
          ...(input.steps && input.steps.length > 0
            ? { steps: [...input.steps] }
            : {}),
          context: stripUndefinedJsonObject({
            sourceIds: [...new Set(input.sourceIds ?? [])],
            ...(input.mode ? { mode: input.mode } : {}),
            ...(input.purpose ? { purpose: input.purpose } : {}),
            ...(input.querySystem !== undefined
              ? { querySystem: input.querySystem }
              : {}),
            ...(input.contextAnchor ? { contextAnchor: input.contextAnchor } : {}),
          }),
        },
        { deriveGoalSummaryFromTurn: true },
      );
      return { run: response.run, replayed: response.replayed };
    },

    async listRuns(
      scope: OpeningScope,
      rawQuery: unknown = {},
    ): Promise<{ runs: AgentRunSnapshot[] }> {
      const query = parseValidation(listAgentRunsQuerySchema, rawQuery);

      if (query.conversationId) {
        const conv = await deps.store.inspectConversation(query.conversationId);
        if (
          conv &&
          (conv.workspaceId !== scope.workspaceId ||
            conv.ownerUserId !== scope.ownerUserId)
        ) {
          throw new AgentRunServiceError("FORBIDDEN", "Access denied", 403);
        }
      }
      if (query.courseId) {
        const course = await deps.store.inspectCourse(query.courseId);
        if (course && course.workspaceId !== scope.workspaceId) {
          throw new AgentRunServiceError("FORBIDDEN", "Access denied", 403);
        }
      }
      if (query.sourceTurnId) {
        const turn = await deps.store.inspectTurn(query.sourceTurnId);
        if (
          turn &&
          (turn.workspaceId !== scope.workspaceId ||
            turn.ownerUserId !== scope.ownerUserId)
        ) {
          throw new AgentRunServiceError("FORBIDDEN", "Access denied", 403);
        }
        const single = await deps.agentRuns.getRunBySourceTurn(
          scope,
          query.sourceTurnId,
        );
        const matches =
          single &&
          (!query.conversationId ||
            single.conversationId === query.conversationId) &&
          (!query.courseId || single.courseId === query.courseId);
        return { runs: matches ? [single] : [] };
      }

      try {
        const runs = await deps.agentRuns.listRuns(scope, {
          conversationId: query.conversationId,
          courseId: query.courseId,
          limit: query.limit,
        });
        return { runs };
      } catch (error) {
        mapRepoError(error);
      }
    },

    async getRun(
      scope: OpeningScope,
      rawRunId: unknown,
    ): Promise<{
      run: AgentRunSnapshot;
      proposals: AssistantProposalRecord[];
    }> {
      const runId = parseValidation(uuidSchema, rawRunId);
      try {
        const run = await deps.agentRuns.getRunSnapshot(scope, runId);
        const validatedRun = agentRunSnapshotSchema.parse(run);
        const proposals = await deps.hydrator.hydrateForRun(scope, validatedRun);
        return { run: validatedRun, proposals };
      } catch (error) {
        if (
          error instanceof OpeningAgentRunError &&
          error.code === "NOT_FOUND"
        ) {
          const header = await deps.store.inspectRunHeader(runId);
          if (header) {
            throw new AgentRunServiceError("FORBIDDEN", "Access denied", 403);
          }
          throw new AgentRunServiceError("NOT_FOUND", "运行记录不存在。", 404);
        }
        mapRepoError(error);
      }
    },

    async steerRun(
      scope: OpeningScope,
      rawRunId: unknown,
      rawBody: unknown,
    ): Promise<SteerAgentRunResponse> {
      const runId = parseValidation(uuidSchema, rawRunId);
      const data = parseValidation(steerAgentRunRequestSchema, rawBody);

      const header = await deps.store.inspectRunHeader(runId);
      if (!header) {
        throw new AgentRunServiceError("NOT_FOUND", "运行记录不存在。", 404);
      }
      if (
        header.workspaceId !== scope.workspaceId ||
        header.userId !== scope.ownerUserId
      ) {
        throw new AgentRunServiceError("FORBIDDEN", "Access denied", 403);
      }

      const storedExtras = extractStoredContextExtras(header.contextJson);
      const { sourceIds, nestedCourseIds } = collectReferencedEntityIds({
        context: header.contextJson,
        steps: data.steps,
      });
      const allCourseRefs = [header.courseId, ...nestedCourseIds];
      const loaded = await loadAndAssertNoForeignEntities(
        scope,
        allCourseRefs,
        sourceIds,
      );
      assertEntitiesExist(allCourseRefs, sourceIds, loaded);

      if (
        header.status === "cancelled" ||
        (data.expectedRevision !== undefined &&
          data.expectedRevision !== header.revision)
      ) {
        throw new AgentRunServiceError(
          "CONFLICT",
          "当前运行状态已更新或已取消，请刷新后重试。",
          409,
        );
      }

      const effectiveCourseId = resolveCourseConsistency({
        inheritedCourseId: header.courseId,
        nestedCourseIds,
      });

      const parentInteractionId =
        header.parentInteractionId ??
        defaultAgentParentInteractionId(header.sourceTurnId);
      const effectiveMode = storedExtras.mode ?? "explain";
      let fullGoalText = storedExtras.goalText;
      if (!fullGoalText) {
        const sourceTurn = await deps.store.inspectTurn(header.sourceTurnId);
        const turnText =
          sourceTurn &&
          sourceTurn.workspaceId === scope.workspaceId &&
          sourceTurn.ownerUserId === scope.ownerUserId
            ? sourceTurn.text.trim()
            : "";
        fullGoalText = turnText || header.goalSummary;
      }

      const steps = await resolveSteps(scope, data.steps, {
        goalText: fullGoalText,
        steerInstruction: data.instruction,
        sourceIds,
        courseId: effectiveCourseId,
        conversationId: header.conversationId,
        sourceTurnId: header.sourceTurnId,
        parentInteractionId,
        mode: effectiveMode,
        ...(storedExtras.purpose ? { purpose: storedExtras.purpose } : {}),
        ...(storedExtras.querySystem !== undefined
          ? { querySystem: storedExtras.querySystem }
          : {}),
        ...(storedExtras.contextAnchor
          ? { contextAnchor: storedExtras.contextAnchor }
          : {}),
      });

      assertSourcesPolicyAndVersions(sourceIds, loaded.sourcesById, steps);
      await assertExecutionReadiness(scope, steps, effectiveMode);

      const { stepsToEnqueue, deferredKinds, deferredRevision } =
        partitionDeferredSteps(
          sourceIds,
          loaded.sourcesById,
          steps,
          header.revision + 1,
        );
      const nextContext = stripUndefinedJsonObject({
        ...stripDeferredKeys(header.contextJson),
        goalText: fullGoalText,
        sourceIds,
        mode: effectiveMode,
        ...(effectiveCourseId ? { courseId: effectiveCourseId } : {}),
        ...(deferredKinds.length > 0 && deferredRevision !== undefined
          ? { deferredKinds, deferredRevision }
          : {}),
      });

      try {
        const steered = await deps.agentRuns.steerRun(scope, {
          runId,
          instruction: data.instruction,
          ...(data.expectedRevision !== undefined
            ? { expectedRevision: data.expectedRevision }
            : {}),
          context: nextContext,
          steps: stepsToEnqueue,
        });
        return steerAgentRunResponseSchema.parse(steered);
      } catch (error) {
        mapRepoError(error);
      }
    },

    async cancelRun(
      scope: OpeningScope,
      rawRunId: unknown,
      rawBody: unknown = {},
    ): Promise<CancelAgentRunResponse> {
      const runId = parseValidation(uuidSchema, rawRunId);
      const data = parseValidation(cancelAgentRunRequestSchema, rawBody ?? {});

      const header = await deps.store.inspectRunHeader(runId);
      if (!header) {
        throw new AgentRunServiceError("NOT_FOUND", "运行记录不存在。", 404);
      }
      if (
        header.workspaceId !== scope.workspaceId ||
        header.userId !== scope.ownerUserId
      ) {
        throw new AgentRunServiceError("FORBIDDEN", "Access denied", 403);
      }

      try {
        const cancelled = await deps.agentRuns.cancelRun(scope, {
          runId,
          ...(data.expectedRevision !== undefined
            ? { expectedRevision: data.expectedRevision }
            : {}),
        });
        return cancelAgentRunResponseSchema.parse(cancelled);
      } catch (error) {
        mapRepoError(error);
      }
    },
  };
}

export type AgentRunService = ReturnType<typeof createAgentRunService>;
