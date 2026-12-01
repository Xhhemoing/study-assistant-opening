import { requireOpeningScope } from "../../../../../../features/opening/runtime";
import {
  agentRunErrorResponse,
  agentRunJsonResponse,
  getAgentRunService,
  readOptionalOpeningJsonBody,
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
    const body = await readOptionalOpeningJsonBody(request);
    const result = await getAgentRunService(sql).cancelRun(scope, id, body);
    return agentRunJsonResponse(result, { status: 200, correlationId });
  } catch (error) {
    return agentRunErrorResponse(error, correlationId);
  }
}
