import "server-only";
import { randomUUID } from "node:crypto";
import type { Sql } from "postgres";
import { z } from "zod";
import {
  agentRunSnapshotSchema,
  agentStepInputSchema,
  cancelAgentRunRequestSchema,
  cancelAgentRunResponseSchema,
  createAgentRunRequestSchema,
  createAgentRunResponseSchema,
  steerAgentRunRequestSchema,
  steerAgentRunResponseSchema,
  studyContextAnchorSchema,
  tutorModeSchema,
  uuidSchema,
  type AgentRunSnapshot,
  type AgentRunStatus,
  type AgentStepInput,
  type AssistantProposalRecord,
  type CancelAgentRunResponse,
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
  planAgentSteps,
  requiresAiProcessingSources,
  requiresModelReadiness,
  stripUndefinedJsonObject,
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
        contextRaw && typeof contextRaw === "object" && !Array.isArray(contextRaw)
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
        parentInteractionId: (row.parent_interaction_id as string | null) ?? null,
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
          if (error instanceof Error && "code" in error && error.code === "NOT_FOUND") {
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

        const resolveExisting = (existing: Record<string, unknown>): EnsureDirectTurnResult => {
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
          ? stripUndefinedJsonObject(input.contextAnchor as Record<string, unknown>)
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

function extractContextSourceIds(
  context?: Record<string, unknown>,
  steps?: readonly AgentStepInput[],
): string[] {
  const collected: string[] = [];
  const rawList = context?.sourceIds;
  if (Array.isArray(rawList)) {
    for (const item of rawList) {
      const parsed = uuidSchema.safeParse(item);
      if (parsed.success) collected.push(parsed.data);
    }
  }
  if (steps) {
    for (const step of steps) {
      const stepSources = step.stepInput?.sourceIds;
      if (Array.isArray(stepSources)) {
        for (const item of stepSources) {
          const parsed = uuidSchema.safeParse(item);
          if (parsed.success) collected.push(parsed.data);
        }
      }
    }
  }
  return [...new Set(collected)];
}

function extractStoredContextExtras(contextJson: Record<string, unknown>): {
  sourceIds: string[];
  mode?: TutorMode;
  contextAnchor?: StudyContextAnchor;
} {
  const sourceIds = extractContextSourceIds(contextJson);
  const modeParsed = tutorModeSchema.safeParse(contextJson.mode);
  const anchorParsed = studyContextAnchorSchema.safeParse(contextJson.contextAnchor);
  return {
    sourceIds,
    ...(modeParsed.success ? { mode: modeParsed.data } : {}),
    ...(anchorParsed.success ? { contextAnchor: anchorParsed.data } : {}),
  };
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
}) {
  async function assertOwnedCourseIfProvided(
    scope: OpeningScope,
    courseId?: string | null,
  ): Promise<void> {
    if (!courseId) return;
    const course = await deps.store.inspectCourse(courseId);
    if (!course) {
      throw new AgentRunServiceError("NOT_FOUND", "课程不存在。", 404);
    }
    if (course.workspaceId !== scope.workspaceId) {
      throw new AgentRunServiceError("FORBIDDEN", "Access denied", 403);
    }
  }

  async function assertSourcesPreflight(
    scope: OpeningScope,
    sourceIds: readonly string[],
    steps: readonly Pick<AgentStepInput, "stepKind">[],
  ): Promise<Record<string, number>> {
    const uniqueIds = [...new Set(sourceIds)];
    if (!uniqueIds.length) return {};

    const inspected = await deps.store.inspectSources(uniqueIds);
    const byId = new Map(inspected.map((row) => [row.id.toLowerCase(), row]));
    const needsAiProcessing = requiresAiProcessingSources(steps);
    const versions: Record<string, number> = {};

    // Check existence and workspace ownership first so foreign source state never leaks.
    for (const id of uniqueIds) {
      const row = byId.get(id.toLowerCase());
      if (!row) {
        throw new AgentRunServiceError("NOT_FOUND", "所选材料不存在。", 404);
      }
      if (row.workspaceId !== scope.workspaceId) {
        throw new AgentRunServiceError("FORBIDDEN", "Access denied", 403);
      }
    }

    for (const id of uniqueIds) {
      const row = byId.get(id.toLowerCase())!;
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

  function resolveSteps(
    explicitSteps: readonly AgentStepInput[] | undefined,
    context: PlanAgentStepsContext,
  ): AgentStepInput[] {
    if (explicitSteps && explicitSteps.length > 0) {
      return normalizeExplicitAgentSteps(explicitSteps, context);
    }
    return planAgentSteps(context);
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
  ): Promise<CreateAgentRunResponse> {
    const data = parseValidation(createAgentRunRequestSchema, rawBody);

    const turn = await deps.store.inspectTurn(data.sourceTurnId);
    if (!turn) {
      throw new AgentRunServiceError("NOT_FOUND", "提问记录不存在。", 404);
    }
    if (
      turn.workspaceId !== scope.workspaceId ||
      turn.ownerUserId !== scope.ownerUserId
    ) {
      throw new AgentRunServiceError("FORBIDDEN", "Access denied", 403);
    }

    const conv = await deps.store.inspectConversation(data.conversationId);
    if (
      conv &&
      (conv.workspaceId !== scope.workspaceId ||
        conv.ownerUserId !== scope.ownerUserId)
    ) {
      throw new AgentRunServiceError("FORBIDDEN", "Access denied", 403);
    }
    if (turn.conversationId !== data.conversationId) {
      throw new AgentRunServiceError(
        "CONFLICT",
        "提问记录与指定会话不匹配。",
        409,
      );
    }

    await assertOwnedCourseIfProvided(scope, data.courseId);

    const existing = await deps.agentRuns.getRunBySourceTurn(
      scope,
      data.sourceTurnId,
    );
    if (existing) {
      return formatCreateResponse(existing, true);
    }

    const effectiveCourseId = data.courseId ?? turn.courseId ?? null;
    const parentInteractionId =
      data.parentInteractionId ??
      defaultAgentParentInteractionId(data.sourceTurnId);
    const contextSourceIds = extractContextSourceIds(data.context, data.steps);
    const sourceIds = [
      ...new Set([...turn.sourceIds, ...contextSourceIds]),
    ];
    const modeParsed = tutorModeSchema.safeParse(data.context?.mode);
    const anchorParsed = studyContextAnchorSchema.safeParse(
      data.context?.contextAnchor,
    );
    const effectiveMode = modeParsed.success ? modeParsed.data : turn.mode;

    const planContext: PlanAgentStepsContext = {
      goalText: data.goalSummary,
      sourceIds,
      courseId: effectiveCourseId,
      conversationId: data.conversationId,
      sourceTurnId: data.sourceTurnId,
      parentInteractionId,
      mode: effectiveMode,
      ...(anchorParsed.success ? { contextAnchor: anchorParsed.data } : {}),
    };
    const steps = resolveSteps(data.steps, planContext);

    await assertSourcesPreflight(scope, sourceIds, steps);
    await assertExecutionReadiness(scope, steps, effectiveMode);

    const enrichedContext = stripUndefinedJsonObject({
      ...(data.context ?? {}),
      sourceIds,
      mode: effectiveMode,
    });

    try {
      const created = await deps.agentRuns.createOrReplayRun(scope, {
        conversationId: data.conversationId,
        sourceTurnId: data.sourceTurnId,
        goalSummary: data.goalSummary,
        courseId: effectiveCourseId,
        parentInteractionId,
        context: enrichedContext,
        steps,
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

    if (data.conversationId) {
      const conv = await deps.store.inspectConversation(data.conversationId);
      if (!conv) {
        throw new AgentRunServiceError("NOT_FOUND", "会话不存在。", 404);
      }
      if (
        conv.workspaceId !== scope.workspaceId ||
        conv.ownerUserId !== scope.ownerUserId
      ) {
        throw new AgentRunServiceError("FORBIDDEN", "Access denied", 403);
      }
      if (data.courseId && conv.courseId && conv.courseId !== data.courseId) {
        throw new AgentRunServiceError(
          "CONFLICT",
          "所选课程与当前会话绑定的课程不一致。",
          409,
        );
      }
    }

    await assertOwnedCourseIfProvided(scope, data.courseId);

    const explicitSources = [
      ...(data.sourceIds ?? []),
      ...(data.contextAnchor?.sourceId ? [data.contextAnchor.sourceId] : []),
      ...extractContextSourceIds(data.context, data.steps),
    ];
    const sourceIds = [...new Set(explicitSources)];
    const effectiveMode: TutorMode = data.mode ?? "explain";

    if (data.clientKey) {
      const existingTurn = await deps.store.findDirectTurnByClientKey(
        scope.workspaceId,
        data.clientKey,
      );
      if (existingTurn) {
        if (existingTurn.ownerUserId !== scope.ownerUserId) {
          throw new AgentRunServiceError("FORBIDDEN", "Access denied", 403);
        }
        if (
          data.conversationId &&
          existingTurn.conversationId !== data.conversationId
        ) {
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
          return formatCreateResponse(existingRun, true);
        }
      }
    }

    const provisionalTurnId = randomUUID();
    const provisionalConvId = data.conversationId ?? randomUUID();
    const provisionalParentId =
      data.parentInteractionId ??
      defaultAgentParentInteractionId(provisionalTurnId);

    const provisionalSteps = resolveSteps(data.steps, {
      goalText: data.text,
      sourceIds,
      courseId: data.courseId ?? null,
      conversationId: provisionalConvId,
      sourceTurnId: provisionalTurnId,
      parentInteractionId: provisionalParentId,
      mode: effectiveMode,
      ...(data.contextAnchor ? { contextAnchor: data.contextAnchor } : {}),
    });

    const sourceVersions = await assertSourcesPreflight(
      scope,
      sourceIds,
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
      courseId: data.courseId ?? null,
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
    const finalSteps = resolveSteps(data.steps, {
      goalText: data.text,
      sourceIds,
      courseId: ensured.courseId,
      conversationId: ensured.conversationId,
      sourceTurnId: ensured.turnId,
      parentInteractionId: finalParentId,
      mode: effectiveMode,
      ...(data.contextAnchor ? { contextAnchor: data.contextAnchor } : {}),
    });

    const enrichedContext = stripUndefinedJsonObject({
      ...(data.context ?? {}),
      sourceIds,
      mode: effectiveMode,
      ...(data.contextAnchor ? { contextAnchor: data.contextAnchor } : {}),
    });

    try {
      const created = await deps.agentRuns.createOrReplayRun(scope, {
        conversationId: ensured.conversationId,
        sourceTurnId: ensured.turnId,
        goalSummary: clipAgentGoalSummary(data.text),
        courseId: ensured.courseId,
        parentInteractionId: finalParentId,
        context: enrichedContext,
        steps: finalSteps,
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
    ): Promise<void> {
      if (
        !rawTurnBody ||
        typeof rawTurnBody !== "object" ||
        Array.isArray(rawTurnBody)
      ) {
        return;
      }
      const record = rawTurnBody as Record<string, unknown>;
      if (typeof record.clientKey === "string" && record.clientKey.trim()) {
        const existing = await deps.store.findDirectTurnByClientKey(
          scope.workspaceId,
          record.clientKey.trim(),
        );
        if (existing && existing.ownerUserId === scope.ownerUserId) {
          return;
        }
      }
      const rawText = typeof record.text === "string" ? record.text.trim() : "";
      const rawSources = Array.isArray(record.sourceIds)
        ? record.sourceIds.filter(
            (id): id is string => uuidSchema.safeParse(id).success,
          )
        : [];
      const anchorParsed = studyContextAnchorSchema.safeParse(
        record.contextAnchor,
      );
      const sourceIds = [
        ...new Set([
          ...rawSources,
          ...(anchorParsed.success && anchorParsed.data.sourceId
            ? [anchorParsed.data.sourceId]
            : []),
        ]),
      ];
      if (!sourceIds.length || !rawText) return;

      const placeholderId = "00000000-0000-4000-8000-000000000000";
      const steps = planAgentSteps({
        goalText: rawText,
        sourceIds,
        conversationId: placeholderId,
        sourceTurnId: placeholderId,
      });
      await assertSourcesPreflight(scope, sourceIds, steps);
    },

    async createOrReplayForSubmittedTurn(
      scope: OpeningScope,
      input: {
        turnId: string;
        conversationId: string;
        text: string;
        sourceIds?: readonly string[];
        mode?: TutorMode;
        contextAnchor?: StudyContextAnchor;
      },
    ): Promise<{ run: AgentRunSnapshot; replayed: boolean }> {
      const response = await createTurnBoundRun(scope, {
        conversationId: input.conversationId,
        sourceTurnId: input.turnId,
        goalSummary: clipAgentGoalSummary(input.text),
        parentInteractionId: defaultAgentParentInteractionId(input.turnId),
        context: stripUndefinedJsonObject({
          sourceIds: [...new Set(input.sourceIds ?? [])],
          ...(input.mode ? { mode: input.mode } : {}),
          ...(input.contextAnchor ? { contextAnchor: input.contextAnchor } : {}),
        }),
      });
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

      const storedExtras = extractStoredContextExtras(header.contextJson);
      const stepSourceIds = extractContextSourceIds(undefined, data.steps);
      const sourceIds = [
        ...new Set([...storedExtras.sourceIds, ...stepSourceIds]),
      ];
      const parentInteractionId =
        header.parentInteractionId ??
        defaultAgentParentInteractionId(header.sourceTurnId);
      const effectiveMode = storedExtras.mode ?? "explain";

      const steps = resolveSteps(data.steps, {
        goalText: header.goalSummary,
        steerInstruction: data.instruction,
        sourceIds,
        courseId: header.courseId,
        conversationId: header.conversationId,
        sourceTurnId: header.sourceTurnId,
        parentInteractionId,
        mode: effectiveMode,
        ...(storedExtras.contextAnchor
          ? { contextAnchor: storedExtras.contextAnchor }
          : {}),
      });

      await assertSourcesPreflight(scope, sourceIds, steps);
      await assertExecutionReadiness(scope, steps, effectiveMode);

      try {
        const steered = await deps.agentRuns.steerRun(scope, {
          runId,
          instruction: data.instruction,
          ...(data.expectedRevision !== undefined
            ? { expectedRevision: data.expectedRevision }
            : {}),
          steps,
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
