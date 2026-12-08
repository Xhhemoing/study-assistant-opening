import {
  aiGradingInputSchema,
  aiGradingStatusSchema,
  conversationCreateInputSchema,
  courseKnowledgeRecordResponseSchema,
  jobStatusResponseSchema,
  knowledgeSnapshotSchema,
  learningAttemptCreateInputSchema,
  learningAttemptSchema,
  learningAttemptSubmitInputSchema,
  learningObservationSchema,
  learningSessionCreateInputSchema,
  sourceVersionsSchema,
  studyContextAnchorSchema,
  teachingHintRequestSchema,
  teachingHintResponseSchema,
  turnInputSchema,
  turnRecordSchema,
  uuidSchema,
  type AiGradingStatus,
  type CourseKnowledgeRecordResponse,
  type JobStatusResponse,
  type KnowledgeSnapshot,
  type LearningAttempt,
  type LearningAttemptCreateInput,
  type LearningAttemptSubmitInput,
  type LearningObservation,
  type LearningSessionCreateInput,
  type StudyContextAnchor,
  type TurnRecord,
  type TutorMode,
} from "@aistudy/contracts";
import { z } from "zod";
import { OpeningApiError } from "../client/api";
import { createSessionFetch } from "../../auth/session-expiry";
import { acknowledgeStudyExposureHeaders } from "../assistant/study-exposure-ack";
import {
  courseGraphLayoutSchema,
  openingAnalyticsInsightsResponseSchema,
  type CourseGraphLayoutV1,
  type OpeningAnalyticsInsightsResponse,
} from "./insights-types";
import {
  continuumWorkspaceStatePatchSchema,
  continuumWorkspaceStateSchema,
  type ContinuumCourseAssembly,
  type ContinuumWorkspaceBootstrap,
  type ContinuumWorkspaceState,
  type ContinuumWorkspaceStatePatch,
  type ZipperHintStage,
  type ZipperReleasedHint,
} from "./types";

export type FetchLike = typeof fetch;

export type TodayPlanBlock = {
  taskId: string;
  start: string;
  end: string;
  reason: string;
};

export type TodayHardBlock = {
  start: string;
  end: string;
  kind: "class" | "sleep" | "meal" | "locked" | "free";
};

export type TodayPlanSnapshot = {
  date: string;
  acceptedVersion: number;
  blocks: TodayPlanBlock[];
  hardBlocks: TodayHardBlock[];
  unplannedPendingCount?: number;
  hasNewerSuggestion?: boolean;
};

export type ContinuumTaskSummary = {
  id: string;
  title: string;
  status: string;
  courseId?: string | null;
  estimateMin?: number | null;
  dueAt?: string | null;
};

export type ContinuumCompanionAnchor = {
  courseId?: string | null;
  nodeId?: string | null;
  nodeLabel?: string | null;
  sourceId?: string | null;
  activityId?: string | null;
  attemptId?: string | null;
  spoilerFence?: boolean;
};

export type SendTutorTurnInput = {
  conversationId: string;
  text: string;
  mode?: TutorMode;
  clientKey?: string;
  contextAnchor?: ContinuumCompanionAnchor;
};

export type SubmitStudyAttemptResult = LearningObservation & {
  allowsIndependent: boolean;
};

const todayPlanResponseSchema = z.object({
  date: z.string(),
  acceptedVersion: z.number().int().nonnegative(),
  blocks: z.array(
    z.object({
      taskId: z.string(),
      start: z.string(),
      end: z.string(),
      reason: z.string(),
    }),
  ),
  hardBlocks: z.array(
    z.object({
      start: z.string(),
      end: z.string(),
      kind: z.enum(["class", "sleep", "meal", "locked", "free"]),
    }),
  ),
  unplannedPendingCount: z.number().int().nonnegative().optional(),
  hasNewerSuggestion: z.boolean().optional(),
});

const taskListResponseSchema = z.object({
  tasks: z.array(
    z.object({
      id: z.string(),
      title: z.string(),
      status: z.string(),
      courseId: z.string().nullable().optional(),
      estimateMin: z.number().nullable().optional(),
      dueAt: z.string().nullable().optional(),
    }),
  ),
});

function isUuid(value: string | null | undefined): value is string {
  return typeof value === "string" && uuidSchema.safeParse(value).success;
}

export function createClientKey(prefix: string): string {
  const randomPart =
    typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
      ? crypto.randomUUID()
      : `${Date.now()}-${Math.random().toString(36).slice(2, 12)}`;
  return `${prefix}-${randomPart}`.slice(0, 180);
}

function readApiError(body: unknown, status: number): OpeningApiError {
  if (body && typeof body === "object" && "error" in body) {
    const err = (body as { error?: { message?: unknown; code?: unknown; reason?: unknown } }).error;
    if (err && typeof err.message === "string") {
      return new OpeningApiError(
        status,
        err.message,
        typeof err.code === "string" ? err.code : null,
        typeof err.reason === "string" ? err.reason : null,
      );
    }
  }
  return new OpeningApiError(status, `请求失败（${status}）`);
}

async function requestJson(
  path: string,
  init: RequestInit | undefined,
  transport: FetchLike = fetch,
): Promise<unknown> {
  const fetchImpl = createSessionFetch(transport);
  const res = await fetchImpl(path, {
    ...init,
    headers: {
      ...(init?.body !== undefined ? { "content-type": "application/json" } : {}),
      ...(init?.headers ?? {}),
    },
  });
  const text = await res.text();
  let body: unknown = null;
  if (text) {
    try {
      body = JSON.parse(text);
    } catch {
      body = null;
    }
  }
  if (!res.ok) {
    throw readApiError(body, res.status);
  }
  if (body !== null) {
    acknowledgeStudyExposureHeaders(res, fetchImpl);
  }
  return body;
}

export async function fetchWorkspaceBootstrap(
  transport: FetchLike = fetch,
  signal?: AbortSignal,
): Promise<ContinuumWorkspaceBootstrap> {
  const body = await requestJson(
    "/api/opening/continuum/workspace",
    { method: "GET", cache: "no-store", signal },
    transport,
  );
  return body as ContinuumWorkspaceBootstrap;
}

export async function fetchTodayPlan(
  date: string,
  transport: FetchLike = fetch,
  signal?: AbortSignal,
): Promise<TodayPlanSnapshot | null> {
  const query = `date=${encodeURIComponent(date)}`;
  try {
    const body = await requestJson(
      `/api/opening/today?${query}`,
      { method: "GET", cache: "no-store", signal },
      transport,
    );
    return todayPlanResponseSchema.parse(body);
  } catch (error) {
    if (
      error instanceof OpeningApiError &&
      (error.status === 404 || error.status === 405)
    ) {
      const prepared = await requestJson(
        `/api/opening/today?${query}`,
        { method: "POST", signal },
        transport,
      );
      return todayPlanResponseSchema.parse(prepared);
    }
    throw error;
  }
}

export async function fetchOpeningTasks(
  transport: FetchLike = fetch,
  signal?: AbortSignal,
): Promise<ContinuumTaskSummary[]> {
  const body = await requestJson(
    "/api/opening/tasks",
    { method: "GET", cache: "no-store", signal },
    transport,
  );
  return taskListResponseSchema.parse(body).tasks;
}

export async function fetchCourseAssembly(
  courseId: string,
  transport: FetchLike = fetch,
  signal?: AbortSignal,
): Promise<ContinuumCourseAssembly> {
  const body = await requestJson(
    `/api/opening/continuum/course/${encodeURIComponent(courseId)}`,
    { method: "GET", cache: "no-store", signal },
    transport,
  );
  return body as ContinuumCourseAssembly;
}

export async function patchCourseState(
  courseId: string,
  patch: ContinuumWorkspaceStatePatch,
  transport: FetchLike = fetch,
): Promise<ContinuumWorkspaceState> {
  const validated = continuumWorkspaceStatePatchSchema.parse(patch);
  const body = await requestJson(
    `/api/opening/continuum/course/${encodeURIComponent(courseId)}/state`,
    {
      method: "PATCH",
      body: JSON.stringify(validated),
    },
    transport,
  );
  const unwrapped =
    body && typeof body === "object" && "state" in body
      ? (body as { state: unknown }).state
      : body;
  return continuumWorkspaceStateSchema.parse(unwrapped);
}

export async function createStudySession(
  input: LearningSessionCreateInput,
  transport: FetchLike = fetch,
): Promise<{ id: string }> {
  const payload = learningSessionCreateInputSchema.parse(input);
  const body = await requestJson(
    "/api/opening/learning-sessions",
    { method: "POST", body: JSON.stringify(payload) },
    transport,
  );
  return z.object({ id: uuidSchema }).parse(body);
}

export async function createStudyAttempt(
  input: LearningAttemptCreateInput,
  transport: FetchLike = fetch,
): Promise<LearningAttempt> {
  const payload = learningAttemptCreateInputSchema.parse(input);
  const body = await requestJson(
    "/api/opening/attempts",
    { method: "POST", body: JSON.stringify(payload) },
    transport,
  );
  return learningAttemptSchema.parse(body);
}

export async function submitStudyAttempt(
  attemptId: string,
  input: LearningAttemptSubmitInput,
  transport: FetchLike = fetch,
): Promise<SubmitStudyAttemptResult> {
  const payload = learningAttemptSubmitInputSchema.parse(input);
  const body = await requestJson(
    `/api/opening/attempts/${encodeURIComponent(attemptId)}/submit`,
    { method: "POST", body: JSON.stringify(payload) },
    transport,
  );
  return learningObservationSchema.extend({ allowsIndependent: z.boolean() }).parse(body);
}

export async function triggerGrading(
  observationId: string,
  transport: FetchLike = fetch,
): Promise<AiGradingStatus> {
  const payload = aiGradingInputSchema.parse({ observationId });
  const body = await requestJson(
    "/api/opening/observations/grade",
    { method: "POST", body: JSON.stringify(payload) },
    transport,
  );
  return aiGradingStatusSchema.parse(body);
}

export async function pollGradingStatus(
  observationId: string,
  transport: FetchLike = fetch,
  signal?: AbortSignal,
): Promise<AiGradingStatus> {
  const payload = aiGradingInputSchema.parse({ observationId });
  const body = await requestJson(
    `/api/opening/observations/grade?observationId=${encodeURIComponent(payload.observationId)}`,
    { method: "GET", cache: "no-store", signal },
    transport,
  );
  return aiGradingStatusSchema.parse(body);
}

export async function fetchObservationVerdict(
  observationId: string,
  transport: FetchLike = fetch,
  signal?: AbortSignal,
): Promise<{ outcome: string; assistance: string; evidenceVerdict?: string } | null> {
  const body = await requestJson(
    `/api/opening/observations/${encodeURIComponent(observationId)}/history`,
    { method: "GET", cache: "no-store", signal },
    transport,
  );
  const parsed = z
    .object({
      head: z.object({
        outcome: z.string(),
        assistance: z.string(),
        evidenceVerdict: z.string().optional(),
      }),
    })
    .safeParse(body);
  if (parsed.success) return parsed.data.head;
  const arrayParsed = z
    .object({
      revisions: z.array(
        z.object({
          outcome: z.string(),
          assistance: z.string(),
          evidenceVerdict: z.string().optional(),
        }),
      ),
    })
    .safeParse(body);
  return arrayParsed.success ? (arrayParsed.data.revisions.at(-1) ?? null) : null;
}

export async function requestTeachingHint(
  attemptId: string,
  level: ZipperHintStage,
  transport: FetchLike = fetch,
): Promise<ZipperReleasedHint> {
  const payload = teachingHintRequestSchema.parse({ attemptId, level });
  const body = await requestJson(
    "/api/opening/teaching/hint",
    { method: "POST", body: JSON.stringify(payload) },
    transport,
  );
  const parsed = teachingHintResponseSchema.safeParse(body);
  if (parsed.success) {
    return {
      level: parsed.data.level,
      layerKind: parsed.data.layerKind,
      text: parsed.data.text,
      referenceSourceId: parsed.data.referenceSourceId,
      releasedAt: parsed.data.exposureReceipt.releasedAt ?? undefined,
    };
  }
  const fallback = z
    .object({
      level: z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4)]),
      layerKind: z.string().optional(),
      text: z.string().min(1),
      referenceSourceId: z.string().nullable().optional(),
      releasedAt: z.string().optional(),
    })
    .parse(body);
  return {
    level: fallback.level,
    layerKind: fallback.layerKind,
    text: fallback.text,
    referenceSourceId: fallback.referenceSourceId ?? null,
    releasedAt: fallback.releasedAt,
  };
}

export async function readReleasedHints(
  attemptId: string,
  transport: FetchLike = fetch,
  signal?: AbortSignal,
): Promise<ZipperReleasedHint[]> {
  const validId = uuidSchema.parse(attemptId);
  const body = await requestJson(
    `/api/opening/teaching/hint?attemptId=${encodeURIComponent(validId)}`,
    { method: "GET", cache: "no-store", signal },
    transport,
  );
  const rawHints =
    body && typeof body === "object" && "hints" in body && Array.isArray((body as { hints: unknown }).hints)
      ? (body as { hints: unknown[] }).hints
      : [];
  const results: ZipperReleasedHint[] = [];
  for (const item of rawHints) {
    const parsed = teachingHintResponseSchema.safeParse(item);
    if (parsed.success) {
      results.push({
        level: parsed.data.level,
        layerKind: parsed.data.layerKind,
        text: parsed.data.text,
        referenceSourceId: parsed.data.referenceSourceId,
        releasedAt: parsed.data.exposureReceipt.releasedAt ?? undefined,
      });
      continue;
    }
    const fallback = z
      .object({
        level: z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4)]),
        layerKind: z.string().optional(),
        text: z.string().min(1),
        referenceSourceId: z.string().nullable().optional(),
        releasedAt: z.string().optional(),
      })
      .safeParse(item);
    if (fallback.success) {
      results.push({
        level: fallback.data.level,
        layerKind: fallback.data.layerKind,
        text: fallback.data.text,
        referenceSourceId: fallback.data.referenceSourceId ?? null,
        releasedAt: fallback.data.releasedAt,
      });
    }
  }
  return results.sort((a, b) => a.level - b.level);
}

export async function createConversation(
  input: { title: string; courseId: string | null },
  transport: FetchLike = fetch,
): Promise<{ id: string; title: string; courseId: string | null }> {
  const payload = conversationCreateInputSchema.parse({
    title: input.title.trim().slice(0, 200) || "暖纸伴学对话",
    courseId: isUuid(input.courseId) ? input.courseId : null,
  });
  const body = await requestJson(
    "/api/opening/conversations",
    { method: "POST", body: JSON.stringify(payload) },
    transport,
  );
  return z
    .object({
      id: uuidSchema,
      title: z.string().min(1),
      courseId: uuidSchema.nullable(),
    })
    .parse(body);
}

export async function listConversationTurns(
  conversationId: string,
  transport: FetchLike = fetch,
  signal?: AbortSignal,
): Promise<TurnRecord[]> {
  const body = await requestJson(
    `/api/opening/conversations/${encodeURIComponent(conversationId)}/turns`,
    { method: "GET", cache: "no-store", signal },
    transport,
  );
  return z.array(turnRecordSchema).parse(body);
}

export async function getTutorJobStatus(
  jobId: string,
  transport: FetchLike = fetch,
  signal?: AbortSignal,
): Promise<JobStatusResponse> {
  const body = await requestJson(
    `/api/opening/jobs/${encodeURIComponent(jobId)}`,
    { method: "GET", cache: "no-store", signal },
    transport,
  );
  return jobStatusResponseSchema.parse(body);
}

function buildValidStudyAnchor(anchor?: ContinuumCompanionAnchor): StudyContextAnchor | undefined {
  if (!anchor) return undefined;
  const courseId = isUuid(anchor.courseId) ? anchor.courseId : undefined;
  const sourceId = isUuid(anchor.sourceId) ? anchor.sourceId : undefined;
  const activityId = isUuid(anchor.activityId) ? anchor.activityId : undefined;
  const attemptId = isUuid(anchor.attemptId) ? anchor.attemptId : undefined;
  if (!courseId && !sourceId && !activityId && !attemptId) return undefined;
  return studyContextAnchorSchema.parse({
    purpose: attemptId || activityId ? "learning_help" : sourceId ? "material_read" : "learning_help",
    ...(courseId ? { courseId } : {}),
    ...(sourceId ? { sourceId } : {}),
    ...(activityId ? { activityId } : {}),
    ...(attemptId ? { attemptId } : {}),
  });
}

export async function sendTutorTurn(
  input: SendTutorTurnInput,
  transport: FetchLike = fetch,
): Promise<{ jobId: string; turnId: string; replayed?: boolean }> {
  const spoilerFence = input.contextAnchor?.spoilerFence ?? true;
  const validSourceId = isUuid(input.contextAnchor?.sourceId) ? input.contextAnchor.sourceId : null;
  const contextAnchor = buildValidStudyAnchor(input.contextAnchor);

  // Enforce spoiler-fenced Socratic mode by never switching to answer-revealing explain mode
  // when spoilerFence is enabled, while preserving a schema-valid StudyContextAnchor.
  const effectiveMode: TutorMode =
    spoilerFence && (!input.mode || input.mode === "explain")
      ? "hint"
      : (input.mode ?? "hint");

  const nodeTag = input.contextAnchor?.nodeLabel?.trim() || input.contextAnchor?.nodeId?.trim();
  const outboundText =
    spoilerFence && nodeTag && !input.text.includes(nodeTag)
      ? `[当前焦点：${nodeTag}｜请循序引导，不要直接剧透最终答案]\n${input.text.trim()}`
      : input.text.trim();

  const payload = turnInputSchema.parse({
    conversationId: input.conversationId,
    text: outboundText,
    sourceIds: validSourceId ? [validSourceId] : [],
    sourceSelection: validSourceId ? "selected" : "auto",
    mode: effectiveMode,
    clientKey: input.clientKey ?? createClientKey("continuum-turn"),
    privacy: "saved",
    ...(contextAnchor ? { contextAnchor } : {}),
  });

  const body = await requestJson(
    "/api/opening/turns",
    { method: "POST", body: JSON.stringify(payload) },
    transport,
  );
  return z
    .object({
      jobId: uuidSchema,
      turnId: uuidSchema,
      replayed: z.boolean().optional(),
    })
    .parse(body);
}

export type FetchAnalyticsInsightsOptions = {
  courseId?: string | null;
  tz?: string | null;
};

export async function fetchAnalyticsInsights(
  options: FetchAnalyticsInsightsOptions = {},
  transport: FetchLike = fetch,
  signal?: AbortSignal,
): Promise<OpeningAnalyticsInsightsResponse> {
  const params = new URLSearchParams();
  if (isUuid(options.courseId)) {
    params.set("courseId", options.courseId);
  }
  const tz = options.tz?.trim();
  if (tz) {
    params.set("tz", tz);
  }
  const query = params.toString();
  const body = await requestJson(
    query ? `/api/opening/analytics/insights?${query}` : "/api/opening/analytics/insights",
    { method: "GET", cache: "no-store", signal },
    transport,
  );
  return openingAnalyticsInsightsResponseSchema.parse(body);
}

export async function fetchGraphLayout(
  courseId: string,
  transport: FetchLike = fetch,
  signal?: AbortSignal,
): Promise<CourseGraphLayoutV1> {
  const body = await requestJson(
    `/api/opening/continuum/course/${encodeURIComponent(courseId)}/graph-layout`,
    { method: "GET", cache: "no-store", signal },
    transport,
  );
  return courseGraphLayoutSchema.parse(body);
}

export type PutGraphLayoutInput = {
  expectedRevision: number;
  layout: Omit<CourseGraphLayoutV1, "layoutRevision"> & { layoutRevision?: number };
};

const putGraphLayoutInputSchema = z
  .object({
    expectedRevision: courseGraphLayoutSchema.shape.layoutRevision,
    layout: courseGraphLayoutSchema.partial({ layoutRevision: true }),
  })
  .strict();

export async function putGraphLayout(
  courseId: string,
  input: PutGraphLayoutInput,
  transport: FetchLike = fetch,
): Promise<CourseGraphLayoutV1> {
  const payload = putGraphLayoutInputSchema.parse(input);
  const body = await requestJson(
    `/api/opening/continuum/course/${encodeURIComponent(courseId)}/graph-layout`,
    {
      method: "PUT",
      body: JSON.stringify(payload),
    },
    transport,
  );
  return courseGraphLayoutSchema.parse(body);
}

export async function fetchCourseKnowledge(
  courseId: string,
  transport: FetchLike = fetch,
  signal?: AbortSignal,
): Promise<CourseKnowledgeRecordResponse> {
  const body = await requestJson(
    `/api/opening/courses/${encodeURIComponent(courseId)}/knowledge`,
    { method: "GET", cache: "no-store", signal },
    transport,
  );
  return courseKnowledgeRecordResponseSchema.parse(body);
}

export type ReplaceCourseKnowledgeInput = {
  expectedVersion: number;
  snapshot: KnowledgeSnapshot;
  sourceVersions?: Record<string, number>;
};

const replaceCourseKnowledgeInputSchema = z
  .object({
    expectedVersion: z.number().int().nonnegative(),
    snapshot: knowledgeSnapshotSchema,
    sourceVersions: sourceVersionsSchema.default({}),
  })
  .strict();

export async function replaceCourseKnowledge(
  courseId: string,
  input: ReplaceCourseKnowledgeInput,
  transport: FetchLike = fetch,
): Promise<CourseKnowledgeRecordResponse> {
  const payload = replaceCourseKnowledgeInputSchema.parse(input);
  const body = await requestJson(
    `/api/opening/courses/${encodeURIComponent(courseId)}/knowledge`,
    {
      method: "PUT",
      body: JSON.stringify(payload),
    },
    transport,
  );
  return courseKnowledgeRecordResponseSchema.parse(body);
}
