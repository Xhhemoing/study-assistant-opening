import { parseOpeningResponse } from "./parse-response";
import { getVerifiedSessionIdentity, type SessionIdentity } from "../../auth/session-identity";
import { uploadIdentityHeaders } from "../inbox/upload-identity";
import { readServerEvents } from "./sse";
import { acknowledgeStudyExposureHeaders } from "../assistant/study-exposure-ack";
import { createSessionFetch } from "../../auth/session-expiry";
import { createAssistantProposalClient } from "./assistant-proposal-client";
import { createOpeningCoachClient } from "./coach-client";
import {
  snippetCreateInputSchema,
  snippetCreateResponseSchema,
  type SnippetCreateInput,
  type SnippetCreateResponse,
  conversationCreateInputSchema,
  conversationResumeSchema,
  conversationSummarySchema,
  jobStatusResponseSchema,
  sourceRecordSchema,
  turnInputSchema,
  turnRecordSchema,
  uploadInputSchema,
  uploadTicketSchema,
  type ConversationCreateInput,
  type ConversationResume,
  type ConversationSummary,
  type JobStatusResponse,
  type SourceRecord,
  type TurnInput,
  type TurnRecord,
  type UploadInput,
  type UploadTicket,
  type AssistantCandidateRecord,
  type EphemeralTurnInput,
  type MemoryDecision,
  type MemoryCandidateDecision,
  type MemoryItem,
  type AcceptPlanInput,
  type PlanDraft,
  type TaskItem,
  type TaskCreateInput,
  type TaskStatusUpdateInput,
  type TaskDeferInput,
  type CandidateRef,
  type OpeningAdaptivePrefsPatch,
  type OpeningAdaptivePrefsResponse,
  taskCreateInputSchema,
  taskStatusUpdateInputSchema,
  taskDeferInputSchema,
  planFeedbackSummarySchema,
  loopMetricsReportSchema,
  suggestionFeedbackInputSchema, suggestionFeedbackResultSchema, type SuggestionFeedbackInput,
  conversationPlanInspectionSchema, conversationPlanInputSchema, conversationPlanResultSchema,
  type ConversationPlanInput,
  localReplanInputSchema, localReplanResultSchema, replanOfferSchema,
  type LocalReplanInput,
  openingAdaptivePrefsPatchSchema,
  openingAdaptivePrefsResponseSchema,
  taskCreateResultSchema,
  taskItemSchema,
  type EphemeralTurnResponse,
  ephemeralTurnResponseSchema,
  assistantCandidateRecordSchema,
  memoryItemSchema,
  planDraftSchema,
  reminderListSchema,
  reminderSchema,
  reminderEnqueueInputSchema,
  learningSummarySchema,
  knowledgeSnapshotSchema,
  actionDigestSchema,
  actionCandidateSchema,
  connectionViewSchema,
  imapSetupInputSchema,
  mediaSegmentsResponseSchema,
  type ReminderList,
  type KnowledgeSnapshot,
  type ActionDigest,
  type ActionCandidate,
  type ConnectionView,
  type ImapSetupInput,
  type MediaSegmentsResponse,
  teachingActivitySchema,
  teachingActivityCreateInputSchema,
  teachingActivityAssociateCourseInputSchema,
  activitySpecClientInitSchema,
  activitySpecSchema,
  type ActivitySpec,
  interventionSettingsResponseSchema,
  interventionPrefsSchema,
  interventionPrefsPatchSchema,
  teachingCommandRequestSchema,
  teachingCommandResponseSchema,
  learningResumeSchema,
  teachingCheckpointSaveInputSchema,
  teachingCheckpointSaveResultSchema,
  teachingActivityStatusUpdateInputSchema,
  type TeachingActivity,
  type TeachingActivityCreateInput,
  type TeachingActivityAssociateCourseInput,
  type ActivitySpecClientInit,
  type InterventionSettingsResponse,
  type InterventionPrefs,
  type InterventionPrefsPatch,
  type TeachingCommandRequest,
  type TeachingCommandResponse,
  type LearningResume,
  type TeachingCheckpointSaveInput,
  type TeachingCheckpointSaveResult,
  type TeachingActivityStatusUpdateInput,
  openingPlanningSettingsSchema,
  openingPlanningSettingsResponseSchema,
  type OpeningPlanningSettings,
  type OpeningPlanningSettingsResponse,
} from "@aistudy/contracts";
import { z } from "zod";
import { retestReviewSchema } from "../planning/review-types";

export type { JobStatusResponse } from "@aistudy/contracts";

const scopedJobLookupResponseSchema = jobStatusResponseSchema.extend({
  clientKey: z.string().min(1).max(200).optional(),
}).strict();

export type ScopedJobLookupResponse = z.infer<typeof scopedJobLookupResponseSchema>;

const thinTutorActionSchema = z.object({
  kind: z.enum(["clarify", "guided", "worked_example", "independent_variant", "delayed_retest"]),
  skillLabel: z.string().min(1).max(200),
  currentPage: z.number().int().positive().nullable(),
  nodeId: z.string().uuid().nullable(),
  problemRef: z.string().max(240).nullable(),
  reason: z.string().min(1).max(2000),
  evidenceIds: z.array(z.string()).max(200),
});

export type ThinTutorActionView = z.infer<typeof thinTutorActionSchema>;

export class OpeningApiError extends Error {
  readonly status: number;
  readonly code: string | null;
  /** Machine-readable cause the server attached (e.g. a plan-accept conflict reason). */
  readonly reason: string | null;
  constructor(status: number, message: string, code: string | null = null, reason: string | null = null) {
    super(message);
    this.name = "OpeningApiError";
    this.status = status;
    this.code = code;
    this.reason = reason;
  }
}

type FetchLike = typeof fetch;

async function parseJson(res: Response): Promise<unknown> {
  try {
    return await res.json();
  } catch {
    return null;
  }
}

function readError(body: unknown): { message: string; code: string | null; reason: string | null } {
  if (
    body &&
    typeof body === "object" &&
    "error" in body &&
    body.error &&
    typeof body.error === "object"
  ) {
    const err = body.error as { message?: unknown; code?: unknown; reason?: unknown };
    const message =
      typeof err.message === "string" ? err.message : "request failed";
    const code = typeof err.code === "string" ? err.code : null;
    const reason = typeof err.reason === "string" ? err.reason : null;
    return { message, code, reason };
  }
  return { message: "request failed", code: null, reason: null };
}

async function request(
  path: string,
  init: RequestInit | undefined,
  fetchImpl: FetchLike,
): Promise<unknown> {
  const res = await fetchImpl(path, {
    ...init,
    headers: {
      "content-type": "application/json",
      ...(init?.headers ?? {}),
    },
  });
  const body = await parseJson(res);
  if (!res.ok) {
    const { message, code, reason } = readError(body);
    throw new OpeningApiError(
      res.status,
      message === "request failed" ? `request failed (${res.status})` : message,
      code,
      reason,
    );
  }
  acknowledgeStudyExposureHeaders(res, fetchImpl);
  return body;
}

export async function requestOpeningJson(
  path: string,
  init?: RequestInit,
  fetchImpl: FetchLike = fetch,
): Promise<unknown> {
  return request(path, init, fetchImpl);
}

/** Only these read-only lesson endpoints may retry; never replay an answer or save. */
async function readTeaching(path: string, fetchImpl: FetchLike): Promise<unknown> {
  try {
    return await request(path, { method: "GET" }, fetchImpl);
  } catch (error) {
    const transient = error instanceof TypeError
      || error instanceof OpeningApiError && [502, 503, 504].includes(error.status);
    if (!transient) throw error;
    await new Promise(resolve => setTimeout(resolve, 250));
    return request(path, { method: "GET" }, fetchImpl);
  }
}

const teachingActivityListSchema = z.array(teachingActivitySchema);
const summaryListSchema = z.array(conversationSummarySchema);
const turnListSchema = z.array(turnRecordSchema);
const sourceListSchema = z.array(sourceRecordSchema);
const memoryCardSchema = memoryItemSchema.extend({ why: z.array(z.string()), when: z.string() });
const dailyDraftSkippedReasonSchema = z.enum(["accepted", "rejected", "no_settings"]);
const todayPlanSchema = z.object({
  date: z.string(),
  acceptedVersion: z.number().int().nonnegative(),
  blocks: z.array(z.object({ taskId: z.string().uuid(), start: z.string(), end: z.string(), reason: z.string() })),
  hardBlocks: z.array(z.object({ start: z.string(), end: z.string(), kind: z.enum(["class", "sleep", "meal", "locked", "free"]) })),
  dailyDraft: planDraftSchema.nullable().optional(),
  dailyDraftSkippedReason: dailyDraftSkippedReasonSchema.nullable().optional(),
  unplannedPendingCount: z.number().int().nonnegative().optional(),
  hasNewerSuggestion: z.boolean().optional(),
  replanOffer: replanOfferSchema.optional(),
});
export type TodayPlanRead = z.infer<typeof todayPlanSchema>;
const taskListSchema = z.object({ tasks: z.array(taskItemSchema) });

/** Local opening staging PUT path (T03 sources HTTP). */
export function stagingPutUrl(sourceId: string): string {
  return `/api/opening/sources/${sourceId}/staging`;
}

export function resolveUploadPutUrl(ticket: UploadTicket): string {
  // Browser must never PUT to MinIO/presign hosts; always same-origin staging.
  return stagingPutUrl(ticket.source.id);
}


/** Same-origin binary download path (session cookies). Never fetch JSON then open MinIO. */
export function sourceDownloadHref(sourceId: string, version: number): string {
  return `/api/opening/sources/${sourceId}/download?version=${version}`;
}

export function createOpeningApi(transport: FetchLike = fetch) {
  const fetchImpl = createSessionFetch(transport);
  return {
    ...createOpeningCoachClient(fetchImpl),
    ...createAssistantProposalClient(fetchImpl),
    async listConversations(options?: { includeAgentRuns?: boolean }): Promise<ConversationSummary[]> {
      const endpoint = options?.includeAgentRuns ? "/api/opening/conversations?includeAgentRuns=1" : "/api/opening/conversations";
      const body = await request(endpoint, { method: "GET" }, fetchImpl);
      return parseOpeningResponse(summaryListSchema, body);
    },

    async createConversation(
      input: ConversationCreateInput,
    ): Promise<{ id: string; title: string; courseId: string | null }> {
      const payload = conversationCreateInputSchema.parse(input);
      const body = await request(
        "/api/opening/conversations",
        { method: "POST", body: JSON.stringify(payload) },
        fetchImpl,
      );
      return parseOpeningResponse(z
        .object({
          id: z.string().uuid(),
          title: z.string().min(1),
          courseId: z.string().uuid().nullable(),
        }), body);
    },

    async resumeConversation(id: string, signal?: AbortSignal): Promise<ConversationResume> {
      const body = await request(
        `/api/opening/conversations/${id}/resume`,
        { method: "GET", signal },
        fetchImpl,
      );
      return parseOpeningResponse(conversationResumeSchema, body);
    },

    async listTurns(conversationId: string, signal?: AbortSignal): Promise<TurnRecord[]> {
      const body = await request(
        `/api/opening/conversations/${conversationId}/turns`,
        { method: "GET", signal },
        fetchImpl,
      );
      return parseOpeningResponse(turnListSchema, body);
    },

    async getJob(jobId: string, signal?: AbortSignal): Promise<JobStatusResponse> {
      const body = await request(
        `/api/opening/jobs/${jobId}`,
        { method: "GET", signal },
        fetchImpl,
      );
      return parseOpeningResponse(jobStatusResponseSchema, body);
    },

    async cancelJob(jobId: string): Promise<JobStatusResponse> {
      const body = await request(`/api/opening/jobs/${jobId}`, { method: "DELETE" }, fetchImpl);
      return parseOpeningResponse(jobStatusResponseSchema, body);
    },

    async getPendingJob(
      conversationId: string,
      signal?: AbortSignal,
      options?: { clientKey?: string },
    ): Promise<ScopedJobLookupResponse | null> {
      const query = options?.clientKey ? `?clientKey=${encodeURIComponent(options.clientKey)}` : "";
      const body = await request(
        `/api/opening/conversations/${conversationId}/pending-job${query}`,
        { method: "GET", signal },
        fetchImpl,
      );
      return parseOpeningResponse(
        options?.clientKey ? scopedJobLookupResponseSchema.nullable() : jobStatusResponseSchema.nullable(),
        body,
      );
    },

    async replyEphemeral(
      input: EphemeralTurnInput,
      signal?: AbortSignal,
      onDelta?: (delta: string) => void,
    ): Promise<EphemeralTurnResponse> {
      if (onDelta) {
        const response = await fetchImpl("/api/opening/ephemeral", {
          method: "POST", body: JSON.stringify(input), signal,
          headers: { "content-type": "application/json", accept: "text/event-stream" },
        });
        if (!response.ok) {
          const { message, code, reason } = readError(await parseJson(response));
          throw new OpeningApiError(response.status, message, code, reason);
        }
        acknowledgeStudyExposureHeaders(response, fetchImpl);
        if (!response.headers.get("content-type")?.includes("text/event-stream")) {
          return parseOpeningResponse(ephemeralTurnResponseSchema, await parseJson(response));
        }
        let completed: EphemeralTurnResponse | undefined;
        await readServerEvents(response, (event) => {
          const body: unknown = JSON.parse(event.data);
          if (event.event === "delta") {
            const { delta } = z.object({ delta: z.string() }).parse(body);
            onDelta(delta);
          } else if (event.event === "complete") {
            completed = parseOpeningResponse(ephemeralTurnResponseSchema, body);
            return false;
          } else if (event.event === "error") {
            const { message, code, reason } = readError(body);
            throw new OpeningApiError(502, message, code, reason);
          }
        }, signal);
        if (!completed) throw new OpeningApiError(502, "回答连接中断，本轮尚未完成；问题已保留，请重试。", "STREAM_INCOMPLETE");
        return completed;
      }
      const body = await request(
        "/api/opening/ephemeral",
        { method: "POST", body: JSON.stringify(input), signal },
        fetchImpl,
      );
      return parseOpeningResponse(ephemeralTurnResponseSchema, body);
    },

    async createSnippet(input: SnippetCreateInput): Promise<SnippetCreateResponse> {
      const payload = snippetCreateInputSchema.parse(input);
      const identity = getVerifiedSessionIdentity();
      const body = await request(
        "/api/opening/snippets",
        {
          method: "POST",
          body: JSON.stringify(payload),
          headers: identity ? { "x-opening-session-namespace": `${identity.id}:${identity.workspaceId}` } : undefined,
        },
        fetchImpl,
      );
      return parseOpeningResponse(snippetCreateResponseSchema, body);
    },

    async submitTurn(
      input: TurnInput,
    ): Promise<{ jobId: string; turnId: string; replayed?: boolean }> {
      const payload = turnInputSchema.parse(input);
      if (payload.privacy !== "saved") {
        throw new OpeningApiError(400, "thin chat only accepts privacy=saved");
      }
      const body = await request(
        "/api/opening/turns",
        { method: "POST", body: JSON.stringify(payload) },
        fetchImpl,
      );
      return parseOpeningResponse(z
        .object({ jobId: z.string().uuid(), turnId: z.string().uuid(), replayed: z.boolean().optional() }), body);
    },

    async listSources(): Promise<SourceRecord[]> {
      const body = await request("/api/opening/sources", { method: "GET" }, fetchImpl);
      return parseOpeningResponse(sourceListSchema, body);
    },

    async beginUpload(input: UploadInput, expectedIdentity?: SessionIdentity | null, signal?: AbortSignal): Promise<UploadTicket> {
      const payload = uploadInputSchema.parse(input);
      const body = await request(
        "/api/opening/sources",
        { method: "POST", body: JSON.stringify(payload), headers: uploadIdentityHeaders(expectedIdentity), signal },
        fetchImpl,
      );
      return parseOpeningResponse(uploadTicketSchema, body);
    },

    async completeUpload(sourceId: string, expectedIdentity?: SessionIdentity | null): Promise<SourceRecord> {
      const body = await request(
        `/api/opening/sources/${sourceId}/complete`,
        { method: "POST", body: JSON.stringify({}), headers: uploadIdentityHeaders(expectedIdentity) },
        fetchImpl,
      );
      return parseOpeningResponse(sourceRecordSchema, body);
    },

    async retryParse(sourceId: string): Promise<SourceRecord> {
      const body = await request(
        `/api/opening/sources/${sourceId}/retry`,
        { method: "POST", body: JSON.stringify({}) },
        fetchImpl,
      );
      return parseOpeningResponse(sourceRecordSchema, body);
    },

    async reindexSource(sourceId: string): Promise<void> {
      await request(`/api/opening/sources/${sourceId}/reindex`, { method: "POST", body: JSON.stringify({}) }, fetchImpl);
    },

    async refreshUploadTicket(sourceId: string, expectedIdentity?: SessionIdentity | null, signal?: AbortSignal): Promise<UploadTicket> {
      const body = await request(
        `/api/opening/sources/${sourceId}/upload-ticket`,
        { method: "POST", body: JSON.stringify({}), headers: uploadIdentityHeaders(expectedIdentity), signal },
        fetchImpl,
      );
      return parseOpeningResponse(uploadTicketSchema, body);
    },

    async listMemory(courseId: string | null = null): Promise<{ items: MemoryItem[]; context: MemoryItem[]; review: MemoryItem[] }> {
      const query = courseId ? `?courseId=${encodeURIComponent(courseId)}` : "";
      const body = await request(`/api/opening/memory${query}`, { method: "GET" }, fetchImpl);
      return parseOpeningResponse(z.object({ items: z.array(memoryCardSchema), context: z.array(memoryCardSchema), review: z.array(memoryCardSchema) }), body);
    },

    async decideMemory(input: MemoryDecision): Promise<MemoryItem> {
      const body = await request(`/api/opening/memory/${input.id}/decision`, {
        method: "POST", body: JSON.stringify(input),
      }, fetchImpl);
      return parseOpeningResponse(memoryCardSchema, body);
    },

    async decideMemoryCandidate(input: MemoryCandidateDecision): Promise<MemoryItem> {
      const body = await request(`/api/opening/candidates/${input.id}/memory-decision`, {
        method: "POST", body: JSON.stringify(input),
      }, fetchImpl);
      return parseOpeningResponse(memoryCardSchema, body);
    },

    async listCandidates(): Promise<AssistantCandidateRecord[]> {
      const body = await request("/api/opening/candidates", { method: "GET" }, fetchImpl);
      return parseOpeningResponse(z.array(assistantCandidateRecordSchema), body);
    },

    async createTask(input: TaskCreateInput) {
      const body = await request("/api/opening/tasks", { method: "POST", body: JSON.stringify(taskCreateInputSchema.parse(input)) }, fetchImpl);
      return parseOpeningResponse(taskCreateResultSchema, body);
    },

    async updateTaskStatus(taskId: string, input: TaskStatusUpdateInput) {
      const body = await request(`/api/opening/tasks/${taskId}`, {
        method: "PATCH", body: JSON.stringify(taskStatusUpdateInputSchema.parse(input)),
      }, fetchImpl);
      return parseOpeningResponse(taskListSchema.shape.tasks.element, body);
    },

    /** Defer a pending task until notBefore (null clears it). */
    async deferTask(taskId: string, input: TaskDeferInput) {
      const body = await request(`/api/opening/tasks/${taskId}`, {
        method: "PATCH", body: JSON.stringify(taskDeferInputSchema.parse(input)),
      }, fetchImpl);
      return parseOpeningResponse(taskListSchema.shape.tasks.element, body);
    },

    async listRetestCandidates() {
      const body = await request("/api/opening/retests", { method: "GET" }, fetchImpl);
      return parseOpeningResponse(z.array(retestReviewSchema), body);
    },

    async acceptRetest(id: string, clientKey: string) {
      const body = await request(`/api/opening/retests/${id}/accept`, { method: "POST", body: JSON.stringify({ clientKey }) }, fetchImpl);
      return parseOpeningResponse(z.object({ taskId: z.string().uuid(), accepted: z.literal(true), scheduled: z.literal(false) }), body);
    },

    async discardCandidate(ref: CandidateRef, clientKey: string) {
      if (ref.kind === "memory") throw new Error("记忆建议请使用记忆决定接口。");
      const path = ref.origin === "assistant" ? `/api/opening/candidates/${ref.id}/discard` : `/api/opening/retests/${ref.id}/discard`;
      const body = await request(path, { method: "POST", body: JSON.stringify({ candidateRef: ref, clientKey }) }, fetchImpl);
      return parseOpeningResponse(z.object({ id: z.string().uuid(), status: z.literal("discarded") }), body);
    },
    async listTutorActions(input: {
      courseId: string;
      skillLabel: string;
      sessionId?: string | null;
      currentPage?: number | null;
      nodeId?: string | null;
      sourceIds?: string[];
    }): Promise<ThinTutorActionView[]> {
      const params = new URLSearchParams({ skillLabel: input.skillLabel });
      if (input.sessionId) params.set("sessionId", input.sessionId);
      if (input.currentPage != null) params.set("currentPage", String(input.currentPage));
      if (input.nodeId) params.set("nodeId", input.nodeId);
      if (input.sourceIds?.length) params.set("sourceIds", input.sourceIds.join(","));
      const body = await request(
        `/api/opening/courses/${input.courseId}/tutor-actions?${params}`,
        { method: "GET" },
        fetchImpl,
      );
      return parseOpeningResponse(z.object({ actions: z.array(thinTutorActionSchema) }), body).actions;
    },

    async getCourseKnowledge(courseId: string): Promise<{
      version: number;
      snapshot: KnowledgeSnapshot;
      sourceVersions: Record<string, number>;
    }> {
      const body = await request(
        `/api/opening/courses/${courseId}/knowledge`,
        { method: "GET" },
        fetchImpl,
      );
      return parseOpeningResponse(z
        .object({
          version: z.number().int().nonnegative(),
          snapshot: knowledgeSnapshotSchema,
          sourceVersions: z.record(z.string(), z.number().int().nonnegative()),
        }), body);
    },

    async confirmKnowledgeNode(courseId: string, input: {
      nodeId: string; expectedVersion: number; sourceVersions: Record<string, number>;
    }) {
      const body = await request(`/api/opening/courses/${courseId}/knowledge/confirm`, {
        method: "POST", body: JSON.stringify(input),
      }, fetchImpl);
      return parseOpeningResponse(z.object({
        version: z.number().int().nonnegative(),
        snapshot: knowledgeSnapshotSchema,
        sourceVersions: z.record(z.string(), z.number().int().nonnegative()),
      }), body);
    },

    async getLearning(courseId: string) {
      const body = await request(`/api/opening/courses/${courseId}/learning`, { method: "GET" }, fetchImpl);
      return parseOpeningResponse(z.array(learningSummarySchema), body);
    },

    async requestTaskReminder(input: { clientKey: string; channel?: "in_app" | "feishu"; taskId: string; expectedVersion: number }) {
      const payload = reminderEnqueueInputSchema.parse(input);
      const body = await request("/api/opening/reminders", { method: "POST", body: JSON.stringify(payload) }, fetchImpl);
      return parseOpeningResponse(z.object({ reminders: z.array(reminderSchema).length(1) }).strict().refine(result => {
        const reminder = result.reminders[0];
        return Boolean(reminder && reminder.taskId === input.taskId && reminder.taskVersion === input.expectedVersion && reminder.channel === payload.channel);
      }, "reminder response does not match the requested task and version"), body);
    },
    async listReminders(): Promise<ReminderList> {
      const body = await request("/api/opening/reminders", { method: "GET" }, fetchImpl);
      return parseOpeningResponse(reminderListSchema, body);
    },

    async getPlanningSettings(): Promise<OpeningPlanningSettingsResponse> {
      const body = await request("/api/opening/planning-settings", { method: "GET" }, fetchImpl);
      return parseOpeningResponse(openingPlanningSettingsResponseSchema, body);
    },

    async putPlanningSettings(
      settings: OpeningPlanningSettings | null,
    ): Promise<OpeningPlanningSettingsResponse> {
      const payload = settings === null ? null : openingPlanningSettingsSchema.parse(settings);
      const body = await request(
        "/api/opening/planning-settings",
        { method: "PUT", body: JSON.stringify(payload) },
        fetchImpl,
      );
      return parseOpeningResponse(openingPlanningSettingsResponseSchema, body);
    },

    async getAdaptivePrefs(): Promise<OpeningAdaptivePrefsResponse> {
      const body = await request("/api/opening/adaptive-planning", { method: "GET" }, fetchImpl);
      return parseOpeningResponse(openingAdaptivePrefsResponseSchema, body);
    },

    async patchAdaptivePrefs(patch: OpeningAdaptivePrefsPatch): Promise<OpeningAdaptivePrefsResponse> {
      const body = await request("/api/opening/adaptive-planning", {
        method: "PATCH", body: JSON.stringify(openingAdaptivePrefsPatchSchema.parse(patch)),
      }, fetchImpl);
      return parseOpeningResponse(openingAdaptivePrefsResponseSchema, body);
    },

    /** Draft generation and replacement are explicit POSTs. Ordinary plan reads are GETs. */
    async getToday(date: string, options: { prepareDraft?: boolean; refreshSuggestions?: boolean } = {}): Promise<TodayPlanRead> {
      const refresh = options.refreshSuggestions ? "&refresh=suggestions" : "";
      const method = options.prepareDraft || options.refreshSuggestions ? "POST" : "GET";
      const body = await request(`/api/opening/today?date=${encodeURIComponent(date)}${refresh}`, { method }, fetchImpl);
      return parseOpeningResponse(todayPlanSchema, body);
    },

    async getPlanFeedbackSummary(days = 7) {
      const body = await request(`/api/opening/plans/feedback?days=${encodeURIComponent(days)}`, { method: "GET" }, fetchImpl);
      return parseOpeningResponse(planFeedbackSummarySchema, body);
    },

    async inspectConversationPlan(candidateId: string) {
      const body = await request(`/api/opening/plans/from-candidate?candidateId=${encodeURIComponent(candidateId)}`, { method: "GET" }, fetchImpl);
      return parseOpeningResponse(conversationPlanInspectionSchema, body);
    },
    async proposeConversationPlan(input: ConversationPlanInput) {
      const body = await request("/api/opening/plans/from-candidate", { method: "POST", body: JSON.stringify(conversationPlanInputSchema.parse(input)) }, fetchImpl);
      return parseOpeningResponse(conversationPlanResultSchema, body);
    },

    async submitSuggestionFeedback(input: SuggestionFeedbackInput) {
      const body = await request("/api/opening/plans/suggestions/feedback", { method: "POST", body: JSON.stringify(suggestionFeedbackInputSchema.parse(input)) }, fetchImpl);
      return parseOpeningResponse(suggestionFeedbackResultSchema, body);
    },

    async getLoopMetrics(days = 7) {
      const body = await request(`/api/opening/plans/metrics?days=${encodeURIComponent(days)}`, { method: "GET" }, fetchImpl);
      return parseOpeningResponse(loopMetricsReportSchema, body);
    },

    async proposeLocalReplan(input: LocalReplanInput) {
      const body = await request("/api/opening/plans/replan", { method: "POST", body: JSON.stringify(localReplanInputSchema.parse(input)) }, fetchImpl);
      return parseOpeningResponse(localReplanResultSchema, body);
    },

    async listTasks(): Promise<{ tasks: TaskItem[] }> {
      const body = await request("/api/opening/tasks", { method: "GET" }, fetchImpl);
      return parseOpeningResponse(taskListSchema, body);
    },

    async proposePlan(input: unknown): Promise<PlanDraft> {
      const body = await request("/api/opening/plans", { method: "POST", body: JSON.stringify(input) }, fetchImpl);
      return parseOpeningResponse(planDraftSchema, body);
    },

    async acceptPlan(input: AcceptPlanInput): Promise<PlanDraft> {
      const body = await request(`/api/opening/plans/${input.draftId}/accept`, { method: "POST", body: JSON.stringify(input) }, fetchImpl);
      return parseOpeningResponse(planDraftSchema, body);
    },

    async rejectPlan(draftId: string): Promise<PlanDraft> {
      const body = await request(`/api/opening/plans/${draftId}/reject`, { method: "POST", body: JSON.stringify({}) }, fetchImpl);
      return parseOpeningResponse(planDraftSchema, body);
    },

    async getActionDigest(): Promise<ActionDigest> {
      const body = await request("/api/opening/action-digest", { method: "GET" }, fetchImpl);
      return parseOpeningResponse(actionDigestSchema, body);
    },

    async decideActionDigest(input: {
      decision: "accept" | "reject";
      candidateId: string;
      clientKey: string;
    }): Promise<{ candidate: ActionCandidate; digest: ActionDigest }> {
      const body = await request(
        "/api/opening/action-digest",
        { method: "POST", body: JSON.stringify(input) },
        fetchImpl,
      );
      return parseOpeningResponse(z
        .object({
          candidate: actionCandidateSchema,
          digest: actionDigestSchema,
        })
        .strict(), body);
    },

    async listConnections(): Promise<ConnectionView[]> {
      const body = await request("/api/opening/connections", { method: "GET" }, fetchImpl);
      const rows = Array.isArray(body)
        ? body
        : Array.isArray((body as { connections?: unknown } | null)?.connections)
          ? (body as { connections: unknown[] }).connections
          : [];
      return parseOpeningResponse(z.array(connectionViewSchema), rows);
    },

    async createImapConnection(input: ImapSetupInput): Promise<ConnectionView> {
      const payload = imapSetupInputSchema.parse(input);
      const body = await request(
        "/api/opening/connections/imap",
        { method: "POST", body: JSON.stringify(payload) },
        fetchImpl,
      );
      return parseOpeningResponse(connectionViewSchema, body);
    },

    async putConnectionCredential(
      connectionId: string,
      input: { secret: string; clientKey: string },
    ): Promise<void> {
      await request(
        `/api/opening/connections/${connectionId}/credential`,
        { method: "PUT", body: JSON.stringify(input) },
        fetchImpl,
      );
    },

    async syncConnection(
      connectionId: string,
      input: { clientKey: string },
    ): Promise<unknown> {
      return request(
        `/api/opening/connections/${connectionId}/sync`,
        { method: "POST", body: JSON.stringify(input) },
        fetchImpl,
      );
    },

    async revokeConnection(
      connectionId: string,
      input: { expectedVersion: number; clientKey: string },
    ): Promise<ConnectionView> {
      const body = await request(
        `/api/opening/connections/${connectionId}/revoke`,
        { method: "POST", body: JSON.stringify(input) },
        fetchImpl,
      );
      return parseOpeningResponse(connectionViewSchema, body);
    },

    async importEmailManual(file: File): Promise<unknown> {
      const form = new FormData();
      form.append("file", file, file.name);
      const res = await fetchImpl("/api/opening/imports/email", { method: "POST", body: form });
      const body = await parseJson(res);
      if (!res.ok) {
        const { message, code } = readError(body);
        throw new OpeningApiError(
          res.status,
          message === "request failed" ? `request failed (${res.status})` : message,
          code,
        );
      }
      return body;
    },

    async listTeachingActivities(): Promise<TeachingActivity[]> {
      const body = await readTeaching("/api/opening/teaching-activities", fetchImpl);
      return parseOpeningResponse(teachingActivityListSchema, body);
    },

    async createTeachingActivity(input: TeachingActivityCreateInput): Promise<TeachingActivity> {
      const payload = teachingActivityCreateInputSchema.parse(input);
      const body = await request(
        "/api/opening/teaching-activities",
        { method: "POST", body: JSON.stringify(payload) },
        fetchImpl,
      );
      return parseOpeningResponse(teachingActivitySchema, body);
    },

    async getTeachingActivity(id: string): Promise<TeachingActivity> {
      const body = await readTeaching(
        `/api/opening/teaching-activities/${id}`,
        fetchImpl,
      );
      return parseOpeningResponse(teachingActivitySchema, body);
    },

    /** Queue AI 主讲 generation; returns the activity now `queued`. */
    async requestTeachingCompile(id: string, clientKey: string): Promise<TeachingActivity> {
      const body = await request(
        `/api/opening/teaching-activities/${id}/compile`,
        { method: "POST", body: JSON.stringify({ clientKey }) },
        fetchImpl,
      );
      return parseOpeningResponse(z.object({ activity: teachingActivitySchema }), body).activity;
    },

    async associateTeachingActivityCourse(
      id: string,
      input: TeachingActivityAssociateCourseInput,
    ): Promise<TeachingActivity> {
      const payload = teachingActivityAssociateCourseInputSchema.parse(input);
      const body = await request(
        `/api/opening/teaching-activities/${id}/associate-course`,
        { method: "POST", body: JSON.stringify(payload) },
        fetchImpl,
      );
      return parseOpeningResponse(teachingActivitySchema, body);
    },


    async adoptTeachingReferenceRevision(
      activityId: string,
      input: { expectedContentVersion: number; expectedRevisionNumber: number; revisionNumber: number },
    ): Promise<ActivitySpec> {
      const id = z.string().uuid().parse(activityId);
      const payload = z.object({
        expectedContentVersion: z.number().int().positive().max(Number.MAX_SAFE_INTEGER - 1),
        expectedRevisionNumber: z.number().int().positive().safe(),
        revisionNumber: z.number().int().positive().safe(),
      }).strict().parse(input);
      const body = await request(
        `/api/opening/teaching-activities/${id}/reference-revision`,
        { method: "POST", body: JSON.stringify(payload) },
        fetchImpl,
      );
      return parseOpeningResponse(activitySpecSchema.refine(spec =>
        spec.activityId === id && spec.version === payload.expectedContentVersion + 1
        && spec.revisionNumber === payload.revisionNumber,
      ), body);
    },

    async getTeachingClientInit(activityId: string): Promise<ActivitySpecClientInit> {
      const body = await readTeaching(
        `/api/opening/teaching-activities/${activityId}/client-init`,
        fetchImpl,
      );
      return parseOpeningResponse(activitySpecClientInitSchema, body);
    },

    async getSourceSegments(sourceId: string): Promise<MediaSegmentsResponse> {
      const body = await request(
        `/api/opening/sources/${sourceId}/segments`,
        { method: "GET" },
        fetchImpl,
      );
      return parseOpeningResponse(mediaSegmentsResponseSchema, body);
    },

    /**
     * V2-11 — GET /api/opening/intervention-settings
     * Optional courseId / activityId query for course overlay + session temp layers.
     */
    async getInterventionSettings(options?: {
      courseId?: string;
      activityId?: string;
    }): Promise<InterventionSettingsResponse> {
      const params = new URLSearchParams();
      if (options?.courseId) params.set("courseId", options.courseId);
      if (options?.activityId) params.set("activityId", options.activityId);
      const qs = params.toString();
      const path = qs
        ? `/api/opening/intervention-settings?${qs}`
        : "/api/opening/intervention-settings";
      const body = await request(path, { method: "GET" }, fetchImpl);
      return parseOpeningResponse(interventionSettingsResponseSchema, body);
    },

    /**
     * V2-11 — PUT /api/opening/intervention-settings
     * Body: full prefs (global), patch (course/session), or null to reset/clear.
     * Session writes require activityId; optional expectedUpdatedAt for CAS.
     */
    /**
     * V2-12 — POST /api/opening/teaching/activities/{id}/commands
     * Returns discriminated success|conflict. HTTP 409 with structured conflict
     * body is a normal result (ok:false) — never silent LWW overwrite.
     */

    /**
     * V2-14 — GET /api/opening/teaching/activities/{id}/resume
     * Full LearningResume package (not ConversationResume).
     */
    async getTeachingResume(activityId: string): Promise<LearningResume> {
      const body = await readTeaching(
        `/api/opening/teaching/activities/${activityId}/resume`,
        fetchImpl,
      );
      return parseOpeningResponse(learningResumeSchema, body);
    },

    /**
     * V2-14 — POST /api/opening/teaching/activities/{id}/checkpoint
     * CAS expectedVersion; 409 with draft_anchor_lost is a structured result.
     */
    async postTeachingCheckpoint(
      activityId: string,
      input: TeachingCheckpointSaveInput,
    ): Promise<TeachingCheckpointSaveResult> {
      const payload = teachingCheckpointSaveInputSchema.parse(input);
      const res = await fetchImpl(
        `/api/opening/teaching/activities/${activityId}/checkpoint`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(payload),
        },
      );
      const body = await parseJson(res);
      if (res.ok || res.status === 409) {
        return parseOpeningResponse(teachingCheckpointSaveResultSchema, body);
      }
      const { message, code } = readError(body);
      throw new OpeningApiError(
        res.status,
        message === "request failed" ? `request failed (${res.status})` : message,
        code,
      );
    },

    /**
     * V2-14 — PATCH /api/opening/teaching-activities/{id}/status
     * active ↔ paused only.
     */
    async patchTeachingActivityStatus(
      activityId: string,
      input: TeachingActivityStatusUpdateInput,
    ): Promise<TeachingActivity> {
      const payload = teachingActivityStatusUpdateInputSchema.parse(input);
      const body = await request(
        `/api/opening/teaching-activities/${activityId}/status`,
        { method: "PATCH", body: JSON.stringify(payload) },
        fetchImpl,
      );
      return parseOpeningResponse(teachingActivitySchema, body);
    },

    async postTeachingCommand(
      activityId: string,
      input: TeachingCommandRequest,
    ): Promise<TeachingCommandResponse> {
      const payload = teachingCommandRequestSchema.parse(input);
      const res = await fetchImpl(
        `/api/opening/teaching/activities/${activityId}/commands`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(payload),
        },
      );
      const body = await parseJson(res);
      if (res.ok || res.status === 409) {
        return parseOpeningResponse(teachingCommandResponseSchema, body);
      }
      const { message, code } = readError(body);
      throw new OpeningApiError(
        res.status,
        message === "request failed" ? `request failed (${res.status})` : message,
        code,
      );
    },

    async putInterventionSettings(
      value: InterventionPrefs | InterventionPrefsPatch | null,
      options?: {
        courseId?: string;
        activityId?: string;
        expectedUpdatedAt?: string;
      },
    ): Promise<InterventionSettingsResponse> {
      const params = new URLSearchParams();
      if (options?.courseId) params.set("courseId", options.courseId);
      if (options?.activityId) params.set("activityId", options.activityId);
      if (options?.expectedUpdatedAt) {
        params.set("expectedUpdatedAt", options.expectedUpdatedAt);
      }
      const qs = params.toString();
      const path = qs
        ? `/api/opening/intervention-settings?${qs}`
        : "/api/opening/intervention-settings";
      // Validate when non-null: prefer full prefs; patch allowed for overlays.
      if (value !== null) {
        const asFull = interventionPrefsSchema.safeParse(value);
        if (!asFull.success) {
          interventionPrefsPatchSchema.parse(value);
        }
      }
      const body = await request(
        path,
        { method: "PUT", body: JSON.stringify(value) },
        fetchImpl,
      );
      return parseOpeningResponse(interventionSettingsResponseSchema, body);
    },
  };
}

export type OpeningApi = ReturnType<typeof createOpeningApi>;
