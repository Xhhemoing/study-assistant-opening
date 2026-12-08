import { z } from "zod";
import { agentAppActionExecuteSchema } from "@aistudy/contracts";
import { getAuthRuntime } from "../../../../../../server/runtime";
import { requireOpeningScope } from "../../../../../../features/opening/runtime";
import { readOpeningJsonBody } from "../../../../../../features/opening/request-body";
import {
  agentRunErrorResponse,
  getAgentRunService,
  requestAgentCorrelationId,
} from "../../../../../../features/opening/agent-runs/http";
import { cookieAuthBaseUrl } from "../../../../../../middleware";
import { isAllowedCookieAuthOrigin } from "../../../../../../features/opening/access-policy";
import {
  executeVerifiedAgentAction,
  undoVerifiedAgentAction,
} from "../../../../../../features/opening/server/execute-agent-action";
import { isSealSessionRequest } from "../../../../../../features/opening/agent-runs/vellum-runtime-controls";

const sovereignUndoActionBodySchema = z.strictObject({
  operation: z.literal("undo"),
  actionId: z.string().trim().min(1).max(200),
  expectedAppliedRev: z.number().int().positive(),
  currentContent: z.string().max(50_000).optional(),
  currentContentHash: z.string().trim().min(16).max(128).optional(),
});

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  let correlationId: string | null = null;
  try {
    correlationId = requestAgentCorrelationId(request);
    const baseUrl = cookieAuthBaseUrl(process.env, new URL(request.url).origin);
    if (
      !baseUrl ||
      !isAllowedCookieAuthOrigin(request.headers.get("origin"), baseUrl) ||
      request.headers.get("sec-fetch-site") === "cross-site"
    ) {
      return Response.json(
        { error: { code: "FORBIDDEN", message: "Same-origin Origin required" } },
        { status: 403 },
      );
    }

    if (isSealSessionRequest(request)) {
      return Response.json(
        {
          error: {
            code: "SEAL_SESSION_ACTIVE",
            message: "合卷静思中，伴学与验算暂歇；交卷后立刻为你展开。",
          },
        },
        {
          status: 409,
          headers: { "Cache-Control": "no-store", "x-request-id": correlationId },
        },
      );
    }

    const { principal, scope, sql } = await requireOpeningScope(request);
    const { id } = await context.params;
    const rawBody = await readOpeningJsonBody(request, 65_536);

    if (
      rawBody &&
      typeof rawBody === "object" &&
      !Array.isArray(rawBody) &&
      (rawBody as Record<string, unknown>).operation === "undo"
    ) {
      const undoParsed = sovereignUndoActionBodySchema.safeParse(rawBody);
      if (!undoParsed.success) {
        return Response.json(
          { error: { code: "VALIDATION", message: "Invalid sovereign undo payload" } },
          {
            status: 400,
            headers: { "Cache-Control": "no-store", "x-request-id": correlationId },
          },
        );
      }
      const result = await getAgentRunService(sql).getRun(scope, id);
      const undoReceipt = await undoVerifiedAgentAction({
        sql,
        scope,
        run: result.run,
        actionId: undoParsed.data.actionId,
        expectedAppliedRev: undoParsed.data.expectedAppliedRev,
        currentContent: undoParsed.data.currentContent,
        currentContentHash: undoParsed.data.currentContentHash,
      });
      return Response.json(undoReceipt, {
        status: undoReceipt.reverted ? 200 : 409,
        headers: { "Cache-Control": "no-store", "x-request-id": correlationId },
      });
    }

    const input = agentAppActionExecuteSchema.parse(rawBody);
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
    if ((error as { code?: string })?.code === "VALIDATION") {
      return Response.json(
        {
          error: {
            code: "VALIDATION",
            message: error instanceof Error ? error.message : "Validation failed",
          },
        },
        {
          status: 400,
          headers: {
            "Cache-Control": "no-store",
            ...(correlationId ? { "x-request-id": correlationId } : {}),
          },
        },
      );
    }
    return agentRunErrorResponse(error, correlationId);
  }
}
