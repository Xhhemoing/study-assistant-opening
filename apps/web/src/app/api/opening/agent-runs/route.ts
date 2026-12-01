import { requireOpeningScope } from "../../../../features/opening/runtime";
import { readOpeningJsonBody } from "../../../../features/opening/request-body";
import {
  agentRunErrorResponse,
  agentRunJsonResponse,
  getAgentRunService,
  requestAgentCorrelationId,
} from "../../../../features/opening/agent-runs/http";

export async function GET(request: Request): Promise<Response> {
  let correlationId: string | null = null;
  try {
    correlationId = requestAgentCorrelationId(request);
    const { scope, sql } = await requireOpeningScope(request);
    const query = Object.fromEntries(new URL(request.url).searchParams);
    const result = await getAgentRunService(sql).listRuns(scope, query);
    return agentRunJsonResponse(result, { status: 200, correlationId });
  } catch (error) {
    return agentRunErrorResponse(error, correlationId);
  }
}

export async function POST(request: Request): Promise<Response> {
  let correlationId: string | null = null;
  try {
    correlationId = requestAgentCorrelationId(request);
    const { scope, sql } = await requireOpeningScope(request);
    const body = await readOpeningJsonBody(request);
    const result = await getAgentRunService(sql).createRun(scope, body);
    return agentRunJsonResponse(result, { status: 201, correlationId });
  } catch (error) {
    return agentRunErrorResponse(error, correlationId);
  }
}
