import { z } from "zod";
import {
  agentRunSnapshotSchema,
  assistantProposalDecisionSchema,
  assistantProposalRecordSchema,
  blindQuizCheckRequestSchema,
  blindQuizCheckResponseSchema,
  cancelAgentRunResponseSchema,
  createAgentRunResponseSchema,
  pendingAssistantProposalsResponseSchema,
  sourceRecordSchema,
  steerAgentRunResponseSchema,
  studyContextAnchorSchema,
  tutorModeSchema,
  type AgentRunSnapshot,
  type AgentRunStatus,
  type AssistantProposalDecision,
  type AssistantProposalRecord,
  type CancelAgentRunResponse,
  type CreateAgentRunResponse,
  type SourceRecord,
  type SteerAgentRunResponse,
  type StudyContextAnchor,
  type TutorMode,
  type UploadTicket,
} from "@aistudy/contracts";
import { createSessionFetch } from "../../auth/session-expiry";
import { getVerifiedSessionIdentity, type SessionIdentity } from "../../auth/session-identity";
import { createOpeningApi, OpeningApiError, resolveUploadPutUrl } from "../client/api";
import { parseOpeningResponse } from "../client/parse-response";
import { safeRandomUUID, safeSha256Hex } from "../../../lib/client-crypto";
import { uploadIdentityHeaders } from "../inbox/upload-identity";
import { resolveUploadMime, unsupportedUploadMessage } from "../inbox/upload-state";
import { createOpeningCardsClient, type OpeningCreateCardInput } from "../cards/cards-client";
import { createMaterialOrganizationClient } from "../library/material-organization-client";

export type DispatchAgentRunInput = {
  text: string;
  conversationId?: string;
  courseId?: string;
  sourceIds?: string[];
  mode?: TutorMode;
  clientKey?: string;
  contextAnchor?: StudyContextAnchor;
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
export type AgentActionResponse = { ok: true; message: string; href?: string; createdIds?: string[] };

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

async function readFileBytes(file: File): Promise<Uint8Array> {
  if (typeof file.arrayBuffer === "function") {
    return new Uint8Array(await file.arrayBuffer());
  }
  return new Uint8Array(await new Response(file).arrayBuffer());
}

export type SuperAgentApiOptions = {
  getSessionIdentity?: () => SessionIdentity | null;
};

type UploadProgress = {
  uploadId: string;
  ticket?: UploadTicket;
  staged?: boolean;
};

export function createSuperAgentApi(
  transport: typeof fetch = fetch,
  options: SuperAgentApiOptions = {},
) {
  const fetchImpl = createSessionFetch(transport);
  const openingApi = createOpeningApi(transport);
  const completedUploads = new WeakMap<File, SourceRecord>();
  const uploadProgress = new WeakMap<File, UploadProgress>();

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

  async function listSourcesInternal(signal?: AbortSignal): Promise<SourceRecord[]> {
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
  }

  return {
    async uploadAttachment(file: File, signal?: AbortSignal): Promise<SourceRecord> {
      const cached = completedUploads.get(file);
      if (cached) return cached;

      const mime = resolveUploadMime({ name: file.name, type: file.type });
      if (!mime) {
        throw new OpeningApiError(
          400,
          unsupportedUploadMessage({ name: file.name, type: file.type }),
          "UNSUPPORTED_MEDIA_TYPE",
        );
      }
      const bytes = await readFileBytes(file);
      if (bytes.byteLength === 0) {
        throw new OpeningApiError(
          400,
          `文件「${file.name}」为空，请选择有内容的文件。`,
          "EMPTY_FILE",
        );
      }
      const identity = options.getSessionIdentity?.() ?? getVerifiedSessionIdentity();
      let entry = uploadProgress.get(file);
      if (!entry) {
        entry = { uploadId: safeRandomUUID() };
        uploadProgress.set(file, entry);
      }

      let sha256Cache: string | undefined;
      const getSha256 = async () => {
        sha256Cache ??= await safeSha256Hex(bytes);
        return sha256Cache;
      };

      const findUploadedSource = async (
        ...candidateIds: Array<string | undefined>
      ): Promise<SourceRecord | undefined> => {
        const ids = new Set(candidateIds.filter((id): id is string => Boolean(id)));
        if (ids.size === 0) return undefined;
        return (await listSourcesInternal(signal)).find(
          item => ids.has(item.id) && item.uploadState === "uploaded",
        );
      };

      const finalizeCompleted = (completed: SourceRecord): SourceRecord => {
        completedUploads.set(file, completed);
        uploadProgress.delete(file);
        if (completed.parseState === "not_started") {
          void openingApi.retryParse(completed.id).catch(() => undefined);
        }
        return completed;
      };

      const requestTicket = async (): Promise<UploadTicket> => {
        try {
          const begun = await openingApi.beginUpload(
            {
              name: file.name.slice(0, 180),
              mime,
              bytes: bytes.byteLength,
              sha256: await getSha256(),
              uploadId: entry.uploadId,
            },
            identity,
            signal,
          );
          entry.ticket = begun;
          if (begun.source.uploadState === "uploaded") {
            entry.staged = true;
          }
          return begun;
        } catch (cause) {
          if (
            cause instanceof OpeningApiError &&
            (cause.status === 400 ||
              cause.status === 413 ||
              cause.status === 415 ||
              cause.status === 422)
          ) {
            uploadProgress.delete(file);
          }
          throw cause;
        }
      };

      const stagePut = async (ticket: UploadTicket): Promise<Response> => {
        const putUrl = resolveUploadPutUrl(ticket);
        return fetchImpl(putUrl, {
          method: "PUT",
          headers: {
            "content-type": mime,
            ...uploadIdentityHeaders(identity),
          },
          body: bytes as unknown as BodyInit,
          signal,
        });
      };

      if (!entry.ticket) {
        try {
          await requestTicket();
        } catch (cause) {
          if (cause instanceof OpeningApiError && cause.status === 409) {
            const existing = await findUploadedSource(entry.uploadId);
            if (existing) {
              return finalizeCompleted(existing);
            }
          }
          throw cause;
        }
      }

      if (!entry.staged && entry.ticket) {
        let putResponse = await stagePut(entry.ticket);
        if (!putResponse.ok && putResponse.status === 409) {
          const priorSourceId = entry.ticket.source.id;
          entry.ticket = undefined;
          try {
            const renewed = await requestTicket();
            if (!entry.staged) {
              putResponse = await stagePut(renewed);
            }
          } catch (cause) {
            if (cause instanceof OpeningApiError && cause.status === 409) {
              const existing = await findUploadedSource(priorSourceId, entry.uploadId);
              if (existing) {
                return finalizeCompleted(existing);
              }
            }
            throw cause;
          }
        }
        if (!entry.staged) {
          if (!putResponse.ok) {
            if (putResponse.status === 404) {
              const existing = await findUploadedSource(entry.ticket?.source.id, entry.uploadId);
              if (existing) {
                return finalizeCompleted(existing);
              }
            }
            if (
              putResponse.status === 400 ||
              putResponse.status === 404 ||
              putResponse.status === 409
            ) {
              entry.ticket = undefined;
            }
            const body = await parseJsonSafe(putResponse);
            const { message, code, reason } = readErrorPayload(body);
            throw new OpeningApiError(
              putResponse.status,
              message || `上传文件「${file.name}」失败，请重试。`,
              code,
              reason,
            );
          }
          entry.staged = true;
        }
      }

      const activeTicket = entry.ticket;
      if (!activeTicket) {
        throw new OpeningApiError(500, `上传文件「${file.name}」失败，请重试。`, "MISSING_TICKET");
      }

      let completed: SourceRecord;
      try {
        completed = await openingApi.completeUpload(activeTicket.source.id, identity);
      } catch (cause) {
        if (cause instanceof OpeningApiError && cause.status === 409) {
          const existing = await findUploadedSource(activeTicket.source.id);
          if (existing) {
            completed = existing;
          } else {
            throw cause;
          }
        } else {
          throw cause;
        }
      }

      return finalizeCompleted(completed);
    },

    async dispatchRun(input: DispatchAgentRunInput): Promise<CreateAgentRunResponse> {
      const validatedMode = input.mode !== undefined ? tutorModeSchema.parse(input.mode) : undefined;
      const validatedAnchor =
        input.contextAnchor !== undefined
          ? studyContextAnchorSchema.parse(input.contextAnchor)
          : undefined;
      const resolvedClientKey =
        typeof input.clientKey === "string" && input.clientKey.trim().length > 0
          ? input.clientKey.trim()
          : `agent-run-${safeRandomUUID()}`;

      const payload: DispatchAgentRunInput = {
        text: input.text.trim(),
        ...(input.conversationId ? { conversationId: input.conversationId } : {}),
        ...(input.courseId ? { courseId: input.courseId } : {}),
        ...(input.sourceIds && input.sourceIds.length > 0 ? { sourceIds: input.sourceIds } : {}),
        ...(validatedMode !== undefined ? { mode: validatedMode } : {}),
        clientKey: resolvedClientKey,
        ...(validatedAnchor !== undefined ? { contextAnchor: validatedAnchor } : {}),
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

    async executeAction(runId: string, actionId: string): Promise<AgentActionResponse> {
      const body = await requestJson(`/api/opening/agent-runs/${encodeURIComponent(runId)}/actions`, {
        method: "POST", body: JSON.stringify({ actionId }),
      });
      return z.object({ ok: z.literal(true), message: z.string(), href: z.string().optional(), createdIds: z.array(z.string()).optional() }).parse(body);
    },

    openRunStream(runId: string, handlers: { onEvent: (type: string, data: unknown) => void; onError?: () => void }): () => void {
      if (typeof EventSource === "undefined") return () => undefined;
      const source = new EventSource(`/api/opening/agent-runs/${encodeURIComponent(runId)}/stream`);
      const types = ["thinking", "tool", "step"];
      for (const type of types) source.addEventListener(type, event => {
        try { handlers.onEvent(type, JSON.parse((event as MessageEvent).data)); } catch { /* ignore malformed progress */ }
      });
      source.onerror = () => handlers.onError?.();
      return () => source.close();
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
      return listSourcesInternal(signal);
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

    async ensureCourseMaterials(courseId: string, sourceIds: readonly string[]): Promise<void> {
      const uniqueIds = [...new Set(sourceIds.filter(Boolean))];
      if (!courseId || uniqueIds.length === 0) return;
      const orgClient = createMaterialOrganizationClient(fetchImpl);
      let missingIds = uniqueIds;
      try {
        const current = await orgClient.read();
        const attached = new Set(
          current.memberships
            .filter(item => item.courseId === courseId)
            .map(item => item.sourceId),
        );
        missingIds = uniqueIds.filter(id => !attached.has(id));
      } catch {
        // Fall through to addToCourse, which reconciles 409 already-attached conflicts.
      }
      if (missingIds.length === 0) return;
      const result = await orgClient.addToCourse(courseId, missingIds, "core");
      if (result.failed.length > 0) {
        throw new OpeningApiError(409, result.failed[0]!.message, "CONFLICT");
      }
    },

  };
}

export function saveOpeningCard(input: OpeningCreateCardInput, transport: typeof fetch = fetch) {
  return createOpeningCardsClient(transport).createCard(input);
}

export async function checkBlindQuiz(runId: string, input: z.input<typeof blindQuizCheckRequestSchema>, transport: typeof fetch = fetch) {
  const response = await createSessionFetch(transport)(`/api/opening/agent-runs/${encodeURIComponent(runId)}/quiz-check`, {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify(blindQuizCheckRequestSchema.parse(input)),
  });
  const body = await parseJsonSafe(response);
  if (!response.ok) {
    const { message, code, reason } = readErrorPayload(body);
    throw new OpeningApiError(response.status, message, code, reason);
  }
  return parseOpeningResponse(blindQuizCheckResponseSchema, body).feedback;
}

type CreatedSuperAgentApi = ReturnType<typeof createSuperAgentApi>;
export type SuperAgentApi = Omit<CreatedSuperAgentApi, "executeAction" | "openRunStream" | "ensureCourseMaterials"> &
  Partial<Pick<CreatedSuperAgentApi, "executeAction" | "openRunStream" | "ensureCourseMaterials">>;
