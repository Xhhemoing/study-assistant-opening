import { agentAppActionExecuteSchema } from "@aistudy/contracts";
import { getAuthRuntime } from "../../../../../../server/runtime";
import { requireOpeningScope } from "../../../../../../features/opening/runtime";
import { readOpeningJsonBody } from "../../../../../../features/opening/request-body";
import { agentRunErrorResponse, getAgentRunService, requestAgentCorrelationId } from "../../../../../../features/opening/agent-runs/http";
import { cookieAuthBaseUrl } from "../../../../../../middleware";
import { isAllowedCookieAuthOrigin } from "../../../../../../features/opening/access-policy";
import { executeVerifiedAgentAction } from "../../../../../../features/opening/server/execute-agent-action";

export async function POST(request: Request, context: { params: Promise<{ id: string }> }): Promise<Response> {
  let correlationId: string | null = null;
  try {
    correlationId = requestAgentCorrelationId(request);
    const baseUrl = cookieAuthBaseUrl(process.env, new URL(request.url).origin);
    if (!baseUrl || !isAllowedCookieAuthOrigin(request.headers.get("origin"), baseUrl) || request.headers.get("sec-fetch-site") === "cross-site") {
      return Response.json({ error: { code: "FORBIDDEN", message: "Same-origin Origin required" } }, { status: 403 });
    }
    const { principal, scope, sql } = await requireOpeningScope(request);
    const { id } = await context.params;
    const input = agentAppActionExecuteSchema.parse(await readOpeningJsonBody(request, 32_768));
    const result = await getAgentRunService(sql).getRun(scope, id);
    const receipt = await executeVerifiedAgentAction({
      sql,
      runtime: getAuthRuntime(),
      principal,
      scope,
      run: result.run,
      actionId: input.actionId,
    });
    return Response.json(receipt, {
      headers: { "Cache-Control": "no-store", "x-request-id": correlationId },
    });
  } catch (error) {
    return agentRunErrorResponse(error, correlationId);
  }
}
