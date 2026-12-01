import { z } from "zod";
import {
  agentRunSnapshotSchema,
  assistantProposalDecisionSchema,
  assistantProposalRecordSchema,
  cancelAgentRunResponseSchema,
  createAgentRunResponseSchema,
  pendingAssistantProposalsResponseSchema,
  sourceRecordSchema,
  steerAgentRunResponseSchema,
  type AgentRunSnapshot,
  type AgentRunStatus,
  type AssistantProposalDecision,
  type AssistantProposalRecord,
  type CancelAgentRunResponse,
  type CreateAgentRunResponse,
  type SourceRecord,
  type SteerAgentRunResponse,
} from "@aistudy/contracts";
import { createSessionFetch } from "../../auth/session-expiry";
import { OpeningApiError } from "../client/api";
import { parseOpeningResponse } from "../client/parse-response";

export type DispatchAgentRunInput = {
  text: string;
  conversationId?: string;
  courseId?: string;
  sourceIds?: string[];
  mode?: "explain" | "hint" | "quiz" | "plan" | "auto";
  clientKey?: string;
  contextAnchor?: Record<string, string | number | boolean | null>;
};

export type CoursePickItem = {
  id: string;
  title: string;
  archivedAt?: string | null;
};

export type AgentRunDetailResponse = {
  run: AgentRunSnapshot;
  proposals: AssistantProposalRecord[];
};

const listRunsResponseSchema = z.object({
  runs: z.array(agentRunSnapshotSchema),
});

const getRunResponseSchema = z.object({
  run: agentRunSnapshotSchema,
  proposals: z.array(assistantProposalRecordSchema).optional().default([]),
});

const proposalDecisionResponseSchema = z.object({
  proposal: assistantProposalRecordSchema,
});

const coursePickSchema = z.object({
  id: z.string().uuid(),
  title: z.string().min(1),
  archivedAt: z.string().nullable().optional(),
});

const coursesListResponseSchema = z.union([
  z.array(coursePickSchema),
  z.object({ courses: z.array(coursePickSchema) }),
]);

export function isAgentRunActive(status: AgentRunStatus): boolean {
  return status === "queued" || status === "running";
}

function readErrorPayload(body: unknown): { message: string; code: string | null; reason: string | null } {
  if (body && typeof body === "object" && "error" in body && body.error && typeof body.error === "object") {
    const err = body.error as { message?: unknown; code?: unknown; reason?: unknown };
    return {
      message: typeof err.message === "string" && err.message.trim() ? err.message : "请求暂时无法完成，请稍后重试。",
      code: typeof err.code === "string" ? err.code : null,
      reason: typeof err.reason === "string" ? err.reason : null,
    };
  }
  return { message: "请求暂时无法完成，请稍后重试。", code: null, reason: null };
}

async function parseJsonSafe(response: Response): Promise<unknown> {
  try {
    return await response.json();
  } catch {
    return null;
  }
}

export function createSuperAgentApi(transport: typeof fetch = fetch) {
  const fetchImpl = createSessionFetch(transport);

  async function requestJson(path: string, init?: RequestInit): Promise<unknown> {
    const response = await fetchImpl(path, {
      cache: "no-store",
      ...init,
      headers: {
        ...(init?.body !== undefined ? { "content-type": "application/json" } : {}),
        ...(init?.headers ?? {}),
      },
    });
    const body = await parseJsonSafe(response);
    if (!response.ok) {
      const { message, code, reason } = readErrorPayload(body);
      throw new OpeningApiError(response.status, message, code, reason);
    }
    return body;
  }

  return {
    async dispatchRun(input: DispatchAgentRunInput): Promise<CreateAgentRunResponse> {
      const payload: DispatchAgentRunInput = {
        text: input.text.trim(),
        ...(input.conversationId ? { conversationId: input.conversationId } : {}),
        ...(input.courseId ? { courseId: input.courseId } : {}),
        ...(input.sourceIds && input.sourceIds.length > 0 ? { sourceIds: input.sourceIds } : {}),
        ...(input.mode ? { mode: input.mode } : {}),
        clientKey: input.clientKey ?? `agent-run-${crypto.randomUUID()}`,
        ...(input.contextAnchor ? { contextAnchor: input.contextAnchor } : {}),
      };
      const body = await requestJson("/api/opening/agent-runs", {
        method: "POST",
        body: JSON.stringify(payload),
      });
      return parseOpeningResponse(createAgentRunResponseSchema, body);
    },

    async listRuns(limit = 5, signal?: AbortSignal): Promise<AgentRunSnapshot[]> {
      try {
        const response = await fetchImpl(`/api/opening/agent-runs?limit=${encodeURIComponent(limit)}`, {
          method: "GET",
          cache: "no-store",
          signal,
        });
        if (response.status === 404 || response.status === 405 || response.status === 501) {
          return [];
        }
        const body = await parseJsonSafe(response);
        if (!response.ok) return [];
        const parsed = listRunsResponseSchema.safeParse(body);
        return parsed.success ? parsed.data.runs : [];
      } catch {
        return [];
      }
    },

    async getRun(runId: string, signal?: AbortSignal): Promise<AgentRunDetailResponse> {
      const body = await requestJson(`/api/opening/agent-runs/${encodeURIComponent(runId)}`, {
        method: "GET",
        signal,
      });
      return parseOpeningResponse(getRunResponseSchema, body);
    },

    async steerRun(
      runId: string,
      input: { instruction: string; expectedRevision: number },
    ): Promise<SteerAgentRunResponse> {
      const body = await requestJson(`/api/opening/agent-runs/${encodeURIComponent(runId)}/steer`, {
        method: "POST",
        body: JSON.stringify({
          instruction: input.instruction.trim(),
          expectedRevision: input.expectedRevision,
        }),
      });
      return parseOpeningResponse(steerAgentRunResponseSchema, body);
    },

    async cancelRun(
      runId: string,
      input: { expectedRevision: number },
    ): Promise<CancelAgentRunResponse> {
      const body = await requestJson(`/api/opening/agent-runs/${encodeURIComponent(runId)}/cancel`, {
        method: "POST",
        body: JSON.stringify({ expectedRevision: input.expectedRevision }),
      });
      return parseOpeningResponse(cancelAgentRunResponseSchema, body);
    },

    async decideProposal(
      proposalId: string,
      input: AssistantProposalDecision,
    ): Promise<AssistantProposalRecord> {
      const parsedInput = assistantProposalDecisionSchema.parse(input);
      const body = await requestJson(
        `/api/opening/assistant-proposals/${encodeURIComponent(proposalId)}/decision`,
        {
          method: "POST",
          body: JSON.stringify(parsedInput),
        },
      );
      const result = parseOpeningResponse(proposalDecisionResponseSchema, body).proposal;
      if (typeof window !== "undefined") {
        window.dispatchEvent(new Event("opening:reviews-changed"));
      }
      return result;
    },

    async listPendingProposals(
      conversationId?: string,
      signal?: AbortSignal,
    ): Promise<AssistantProposalRecord[]> {
      try {
        const params = new URLSearchParams({ status: "draft" });
        if (conversationId) params.set("conversationId", conversationId);
        const response = await fetchImpl(`/api/opening/assistant-proposals?${params}`, {
          method: "GET",
          cache: "no-store",
          signal,
        });
        if (!response.ok) return [];
        const body = await parseJsonSafe(response);
        const parsed = pendingAssistantProposalsResponseSchema.safeParse(body);
        return parsed.success ? parsed.data.proposals : [];
      } catch {
        return [];
      }
    },

    async listSources(signal?: AbortSignal): Promise<SourceRecord[]> {
      try {
        const response = await fetchImpl("/api/opening/sources", {
          method: "GET",
          cache: "no-store",
          signal,
        });
        if (!response.ok) return [];
        const body = await parseJsonSafe(response);
        const parsed = z.array(sourceRecordSchema).safeParse(body);
        return parsed.success ? parsed.data : [];
      } catch {
        return [];
      }
    },

    async listCourses(signal?: AbortSignal): Promise<CoursePickItem[]> {
      try {
        const response = await fetchImpl("/api/courses", {
          method: "GET",
          cache: "no-store",
          signal,
        });
        if (!response.ok) return [];
        const body = await parseJsonSafe(response);
        const parsed = coursesListResponseSchema.safeParse(body);
        if (!parsed.success) return [];
        const rows = Array.isArray(parsed.data) ? parsed.data : parsed.data.courses;
        return rows.filter(course => !course.archivedAt);
      } catch {
        return [];
      }
    },
  };
}

export type SuperAgentApi = ReturnType<typeof createSuperAgentApi>;
