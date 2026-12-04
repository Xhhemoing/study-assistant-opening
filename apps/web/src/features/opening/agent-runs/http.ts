import "server-only";
import { randomUUID } from "node:crypto";
import type { Sql } from "postgres";
import {
  OpeningModelRoutingError,
  resolveFallbackModelForTask,
  resolveModelForTask,
  tutorModelTask,
} from "@aistudy/ai";
import { loadFeatureSwitches, loadOpeningModelCatalog } from "@aistudy/config";
import { uuidSchema, type AgentStepKind, type TutorMode } from "@aistudy/contracts";
import {
  OpeningAgentRunError,
  createOpeningAgentRunRepository,
  createOpeningBudgetRepository,
  loadOpeningRouting,
  type OpeningScope,
} from "@aistudy/database";
import { createDbModelGateway, scopeBudget } from "../../../../../worker/src/runtime/model-gateway";
import { jsonError, mapDomainError } from "../../auth/service";
import {
  OPENING_JSON_BODY_MAX_BYTES,
  readOpeningRawBody,
} from "../request-body";
import {
  AgentRunServiceError,
  createAgentRunService,
  createSqlAgentRunStore,
  type AgentRunService,
} from "./agent-run-service";
import { createProposalHydrator } from "./proposal-hydrator";
import { parseLlmPlannedKinds, type LlmStepPlanRequest } from "./step-planner";

export function requestAgentCorrelationId(request: Request): string {
  const value = request.headers.get("x-request-id");
  if (value === null) return randomUUID();
  if (!uuidSchema.safeParse(value).success) {
    throw new AgentRunServiceError("VALIDATION", "请求关联 ID 无效", 422);
  }
  return value;
}

export async function readOptionalOpeningJsonBody(
  request: Request,
  maxBytes = OPENING_JSON_BODY_MAX_BYTES,
): Promise<unknown> {
  const bytes = await readOpeningRawBody(request, maxBytes);
  if (bytes.byteLength === 0) return {};
  const text = new TextDecoder().decode(bytes).trim();
  if (!text) return {};
  return JSON.parse(text);
}

export function agentRunJsonResponse(
  body: unknown,
  options: { status?: number; correlationId?: string | null } = {},
): Response {
  const headers = new Headers({ "Cache-Control": "no-store" });
  if (options.correlationId) {
    headers.set("x-request-id", options.correlationId);
  }
  return Response.json(body, { status: options.status ?? 200, headers });
}

export function isOpeningAgentRunRepositoryError(
  error: unknown,
): error is OpeningAgentRunError {
  return error instanceof OpeningAgentRunError;
}

export function agentRunErrorResponse(
  error: unknown,
  correlationId?: string | null,
): Response {
  let response: Response;
  if (error instanceof AgentRunServiceError) {
    response = Response.json(
      { error: { code: error.code, message: error.message } },
      { status: error.status },
    );
  } else if (error instanceof OpeningAgentRunError) {
    const status =
      error.code === "FORBIDDEN"
        ? 403
        : error.code === "NOT_FOUND"
          ? 404
          : error.code === "CONFLICT"
            ? 409
            : 400;
    const message = error.code === "FORBIDDEN" ? "Access denied" : error.message;
    response = Response.json(
      { error: { code: error.code, message } },
      { status },
    );
  } else {
    response = jsonError(mapDomainError(error));
  }
  response.headers.set("Cache-Control", "no-store");
  if (correlationId) {
    response.headers.set("x-request-id", correlationId);
  }
  return response;
}

async function defaultAgentModelReady(
  sql: Sql,
  scope: OpeningScope,
  mode: TutorMode,
): Promise<boolean> {
  const task = tutorModelTask(mode);
  let routing: Awaited<ReturnType<typeof loadOpeningRouting>>;
  try {
    routing = await loadOpeningRouting(sql, scope, loadOpeningModelCatalog());
  } catch (error) {
    return !(error instanceof OpeningModelRoutingError);
  }
  try {
    resolveModelForTask(
      routing.merged.models,
      routing.settings,
      task,
      routing.merged.defaultModelId,
    );
    return true;
  } catch (error) {
    if (!(error instanceof OpeningModelRoutingError)) return true;
    try {
      return Boolean(
        resolveFallbackModelForTask(
          routing.merged.models,
          routing.settings,
          task,
        ),
      );
    } catch (fallbackError) {
      return !(fallbackError instanceof OpeningModelRoutingError);
    }
  }
}

const STEP_PLANNER_TIMEOUT_MS = 3_000;

async function defaultLlmStepKindPlanner(
  sql: Sql,
  scope: OpeningScope,
  request: LlmStepPlanRequest,
): Promise<readonly AgentStepKind[] | null> {
  try {
    const catalog = loadOpeningModelCatalog();
    const budget = createOpeningBudgetRepository(sql, {
      envCapCents: catalog.dailyCapCents,
      dailyQuotaMode: catalog.dailyQuotaMode,
      parentCapCents: catalog.parentCapCents,
      pricingConfigured: catalog.models.some(
        model => model.inputCentsPerMillion > 0 && model.outputCentsPerMillion > 0,
      ),
    });

    const allowed = request.systemQueryEnabled
      ? ["system_query", "sprint_draft", "blind_quiz", "candidate_cards", "cited_answer"]
      : ["sprint_draft", "blind_quiz", "candidate_cards", "cited_answer"];

    const prompt = [
      `Goal: ${request.goalText.slice(0, 800)}`,
      request.steerInstruction ? `Steer: ${request.steerInstruction.slice(0, 400)}` : null,
      `HasAttachedSources: ${request.hasSources}`,
      `AllowedSteps: ${allowed.join(", ")}`,
      `Return ONLY a JSON object {"steps":[...]} with 1 to 3 step kinds that best fulfill the user's intent.`,
    ]
      .filter(Boolean)
      .join("\n");

    let planned: AgentStepKind[] | null = null;
    await createDbModelGateway(sql).call(scope, "tutor.explain", {
      budget: scopeBudget(budget, scope),
      operationId: `agent-step-plan:${scope.workspaceId}:${randomUUID()}`,
      resultRef: "agent-step-plan",
      signal: AbortSignal.timeout(STEP_PLANNER_TIMEOUT_MS),
      input: {
        mode: "explain",
        outputFormat: "json",
        instruction:
          'You are a strict learning-agent step router. Choose the minimal necessary step kinds from AllowedSteps (system_query=read user progress/due reviews/schedule, sprint_draft=create study/exam sprint plan, blind_quiz=generate no-hint self-test questions, candidate_cards=extract flashcards into cold staging, cited_answer=explain/analyze/answer questions). Output JSON only: {"steps":["..."]}.',
        text: prompt,
        chunks: [],
        imageParts: [],
        audioParts: [],
        mediaCapability: "text_only",
        maxOutputTokens: 120,
      },
      persistResult: async output => {
        planned = parseLlmPlannedKinds(output.text);
      },
    });
    return planned;
  } catch {
    return null;
  }
}

export function getAgentRunService(sql: Sql): AgentRunService {
  return createAgentRunService({
    agentRuns: createOpeningAgentRunRepository(sql),
    store: createSqlAgentRunStore(sql),
    hydrator: createProposalHydrator(sql),
    systemQueryEnabled: () => loadFeatureSwitches().systemQuery,
    modelReady: (scope, mode) => defaultAgentModelReady(sql, scope, mode),
    planStepKinds: (scope, request) => defaultLlmStepKindPlanner(sql, scope, request),
  });
}
