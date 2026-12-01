import { z } from "zod";
import {
  agentRunSnapshotSchema,
  assistantProposalRecordSchema,
  cancelAgentRunResponseSchema,
  createAgentRunResponseSchema,
  steerAgentRunResponseSchema,
  type AgentRunSnapshot,
  type AgentStepInput,
  type AssistantProposalRecord,
  type CancelAgentRunRequest,
  type CancelAgentRunResponse,
  type CreateAgentRunRequest,
  type CreateAgentRunResponse,
  type SteerAgentRunRequest,
  type SteerAgentRunResponse,
  type StudyContextAnchor,
  type TutorMode,
} from "@aistudy/contracts";

export class AgentRunApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = "AgentRunApiError";
  }
}

export type DirectAgentRunInput = {
  text: string;
  conversationId?: string;
  courseId?: string | null;
  sourceIds?: string[];
  mode?: TutorMode;
  clientKey?: string;
  parentInteractionId?: string | null;
  contextAnchor?: StudyContextAnchor;
  context?: Record<string, unknown>;
  steps?: AgentStepInput[];
};

export type ListAgentRunsParams = {
  conversationId?: string;
  courseId?: string;
  sourceTurnId?: string;
  limit?: number;
};

const listRunsResponseSchema = z.object({
  runs: z.array(agentRunSnapshotSchema),
});

const getRunResponseSchema = z.object({
  run: agentRunSnapshotSchema,
  proposals: z.array(assistantProposalRecordSchema).default([]),
});

async function parseOrThrow<T>(
  response: Response,
  schema: z.ZodType<T>,
): Promise<T> {
  const payload = (await response.json().catch(() => null)) as
    | { error?: { code?: unknown; message?: unknown } }
    | null;
  if (!response.ok) {
    const code =
      typeof payload?.error?.code === "string"
        ? payload.error.code
        : "HTTP_ERROR";
    const message =
      typeof payload?.error?.message === "string"
        ? payload.error.message
        : "请求处理失败，请稍后重试。";
    throw new AgentRunApiError(response.status, code, message);
  }
  return schema.parse(payload);
}

export function createAgentRunsClient(fetchImpl: typeof fetch = fetch) {
  return {
    async createRun(
      input: CreateAgentRunRequest | DirectAgentRunInput,
    ): Promise<CreateAgentRunResponse> {
      const response = await fetchImpl("/api/opening/agent-runs", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(input),
      });
      return parseOrThrow(response, createAgentRunResponseSchema);
    },

    async listRuns(
      params: ListAgentRunsParams = {},
    ): Promise<{ runs: AgentRunSnapshot[] }> {
      const search = new URLSearchParams();
      if (params.conversationId) search.set("conversationId", params.conversationId);
      if (params.courseId) search.set("courseId", params.courseId);
      if (params.sourceTurnId) search.set("sourceTurnId", params.sourceTurnId);
      if (params.limit !== undefined) search.set("limit", String(params.limit));
      const qs = search.toString();
      const url = qs
        ? `/api/opening/agent-runs?${qs}`
        : "/api/opening/agent-runs";
      const response = await fetchImpl(url, { method: "GET" });
      return parseOrThrow(response, listRunsResponseSchema);
    },

    async getRun(
      runId: string,
    ): Promise<{ run: AgentRunSnapshot; proposals: AssistantProposalRecord[] }> {
      const response = await fetchImpl(
        `/api/opening/agent-runs/${encodeURIComponent(runId)}`,
        { method: "GET" },
      );
      return parseOrThrow(response, getRunResponseSchema);
    },

    async steerRun(
      runId: string,
      input: SteerAgentRunRequest,
    ): Promise<SteerAgentRunResponse> {
      const response = await fetchImpl(
        `/api/opening/agent-runs/${encodeURIComponent(runId)}/steer`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(input),
        },
      );
      return parseOrThrow(response, steerAgentRunResponseSchema);
    },

    async cancelRun(
      runId: string,
      input: CancelAgentRunRequest = {},
    ): Promise<CancelAgentRunResponse> {
      const response = await fetchImpl(
        `/api/opening/agent-runs/${encodeURIComponent(runId)}/cancel`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(input),
        },
      );
      return parseOrThrow(response, cancelAgentRunResponseSchema);
    },
  };
}

export type AgentRunsClient = ReturnType<typeof createAgentRunsClient>;
