import { requireOpeningScope } from "../../../../../../features/opening/runtime";
import { readOpeningJsonBody } from "../../../../../../features/opening/request-body";
import {
  agentRunErrorResponse,
  agentRunJsonResponse,
  getAgentRunService,
  requestAgentCorrelationId,
} from "../../../../../../features/opening/agent-runs/http";

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  let correlationId: string | null = null;
  try {
    correlationId = requestAgentCorrelationId(request);
    const { scope, sql } = await requireOpeningScope(request);
    const { id } = await context.params;
    const body = await readOpeningJsonBody(request);
    const result = await getAgentRunService(sql).steerRun(scope, id, body);
    return agentRunJsonResponse(result, { status: 200, correlationId });
  } catch (error) {
    return agentRunErrorResponse(error, correlationId);
  }
}
