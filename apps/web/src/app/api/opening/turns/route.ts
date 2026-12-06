import { jsonError, mapDomainError } from "../../../../features/auth/service";
import {
  getTutorService,
  requireOpeningScope,
} from "../../../../features/opening/runtime";
import { readOpeningJsonBody } from "../../../../features/opening/request-body";
import { TutorServiceError } from "../../../../features/opening/tutor/tutor-service";
import { AgentRunServiceError } from "../../../../features/opening/agent-runs/agent-run-service";
import {
  getAgentRunService,
  isOpeningAgentRunRepositoryError,
} from "../../../../features/opening/agent-runs/http";
import {
  composerPurposeSchema,
  studyContextAnchorSchema,
  tutorModeSchema,
  uuidSchema,
} from "@aistudy/contracts";
import { randomUUID } from "node:crypto";
import { isOpeningDataError } from "../../../../features/opening/server/data-services";

function requestCorrelationId(request: Request): string {
  const value = request.headers.get("x-request-id");
  if (value === null) return randomUUID();
  if (!uuidSchema.safeParse(value).success) {
    throw new TutorServiceError("VALIDATION", "请求关联 ID 无效", 422);
  }
  return value;
}

function resolveTurnOrchestration(record: Record<string, unknown>): {
  useSuperAgent: boolean;
  turnBody: Record<string, unknown>;
} {
  const { superAgent, orchestration, ...turnBody } = record;

  if (superAgent !== undefined && typeof superAgent !== "boolean") {
    throw new TutorServiceError("VALIDATION", "请求编排开关无效", 422);
  }
  if (
    orchestration !== undefined &&
    orchestration !== "super_agent" &&
    orchestration !== "tutor"
  ) {
    throw new TutorServiceError("VALIDATION", "请求编排模式无效", 422);
  }
  if (
    typeof superAgent === "boolean" &&
    orchestration !== undefined &&
    (orchestration === "super_agent") !== superAgent
  ) {
    throw new TutorServiceError(
      "VALIDATION",
      "请求编排模式与开关不一致",
      422,
    );
  }

  return {
    useSuperAgent: orchestration === "super_agent" || superAgent === true,
    turnBody,
  };
}

function tutorError(error: unknown): Response {
  if (error instanceof TutorServiceError || error instanceof AgentRunServiceError) {
    return Response.json(
      { error: { code: error.code, message: error.message } },
      { status: error.status },
    );
  }
  if (isOpeningAgentRunRepositoryError(error)) {
    const status =
      error.code === "FORBIDDEN"
        ? 403
        : error.code === "NOT_FOUND"
          ? 404
          : error.code === "CONFLICT"
            ? 409
            : 400;
    return Response.json(
      {
        error: {
          code: error.code,
          message: error.code === "FORBIDDEN" ? "Access denied" : error.message,
        },
      },
      { status },
    );
  }
  if (isOpeningDataError(error, "conversation")) {
    return Response.json(
      { error: { code: error.code, message: error.message } },
      {
        status:
          error.code === "NOT_FOUND"
            ? 404
            : error.code === "CONFLICT"
              ? 409
              : 400,
      },
    );
  }
  return jsonError(mapDomainError(error));
}

export async function POST(request: Request): Promise<Response> {
  let correlationId: string | null = null;
  try {
    correlationId = requestCorrelationId(request);
    const { scope, sql } = await requireOpeningScope(request);
    const body = await readOpeningJsonBody(request);

    if (
      body !== null &&
      typeof body === "object" &&
      !Array.isArray(body) &&
      ("superAgent" in body || "orchestration" in body)
    ) {
      const { useSuperAgent, turnBody } = resolveTurnOrchestration(
        body as Record<string, unknown>,
      );
      if (useSuperAgent) {
        const agentRuns = getAgentRunService(sql);
        const preflightOut: { steps?: import("@aistudy/contracts").AgentStepInput[] } = {};
        await agentRuns.preflightSuperAgentTurn(scope, turnBody, preflightOut);
        const result = await getTutorService(sql).submitTurn(scope, turnBody);
        const modeParsed = tutorModeSchema.safeParse(turnBody.mode);
        const purposeParsed = composerPurposeSchema.safeParse(turnBody.purpose);
        const anchorParsed = studyContextAnchorSchema.safeParse(
          turnBody.contextAnchor,
        );
        const sourceIds = Array.isArray(turnBody.sourceIds)
          ? turnBody.sourceIds.filter(
              (id): id is string => uuidSchema.safeParse(id).success,
            )
          : [];
        const runResult = await agentRuns.createOrReplayForSubmittedTurn(scope, {
          turnId: result.turnId,
          conversationId: String(turnBody.conversationId),
          text: String(turnBody.text),
          sourceIds,
          ...(modeParsed.success ? { mode: modeParsed.data } : {}),
          ...(purposeParsed.success ? { purpose: purposeParsed.data } : {}),
          ...(typeof turnBody.querySystem === "boolean"
            ? { querySystem: turnBody.querySystem }
            : {}),
          ...(anchorParsed.success ? { contextAnchor: anchorParsed.data } : {}),
          ...(preflightOut.steps ? { steps: preflightOut.steps } : {}),
        });
        return Response.json(
          {
            jobId: result.jobId,
            turnId: result.turnId,
            replayed: result.replayed,
            agentRun: runResult.run,
          },
          { status: 201, headers: { "x-request-id": correlationId } },
        );
      }
      const result = await getTutorService(sql).submitTurn(scope, turnBody);
      return Response.json(
        { jobId: result.jobId, turnId: result.turnId, replayed: result.replayed },
        { status: 201, headers: { "x-request-id": correlationId } },
      );
    }

    const result = await getTutorService(sql).submitTurn(scope, body);
    return Response.json(
      { jobId: result.jobId, turnId: result.turnId, replayed: result.replayed },
      { status: 201, headers: { "x-request-id": correlationId } },
    );
  } catch (error) {
    const response = tutorError(error);
    if (correlationId) response.headers.set("x-request-id", correlationId);
    return response;
  }
}
