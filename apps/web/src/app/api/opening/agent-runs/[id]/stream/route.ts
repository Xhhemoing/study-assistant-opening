import { requireOpeningScope } from "../../../../../../features/opening/runtime";
import { agentRunErrorResponse, getAgentRunService, requestAgentCorrelationId } from "../../../../../../features/opening/agent-runs/http";
import { openAgentRunStream } from "../../../../../../features/opening/server/agent-run-stream";

export async function GET(request: Request, context: { params: Promise<{ id: string }> }): Promise<Response> {
  let correlationId: string | null = null;
  try {
    correlationId = requestAgentCorrelationId(request);
    const { scope, sql } = await requireOpeningScope(request);
    const { id } = await context.params;
    const initial = await getAgentRunService(sql).getRun(scope, id);
    return openAgentRunStream({
      workspaceId: scope.workspaceId,
      runId: id,
      initialRun: initial.run,
      signal: request.signal,
    });
  } catch (error) {
    return agentRunErrorResponse(error, correlationId);
  }
}
