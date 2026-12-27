import { ApiError, jsonError, mapDomainError } from "../../../../../../features/auth/service";
import { canvasLimit } from "../../../../../../features/opening/assistant/canvas-schema";
import { readOpeningJsonBody } from "../../../../../../features/opening/request-body";
import { requireOpeningScope } from "../../../../../../features/opening/runtime";
import { syncConversationCanvas } from "../../../../../../features/opening/server/canvas-service";

async function handle(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const { scope, sql } = await requireOpeningScope(request);
    if (request.headers.get("x-opening-session-namespace") !== `${scope.ownerUserId}:${scope.workspaceId}`) {
      throw new ApiError("UNAUTHENTICATED", "登录账户已变更，请重新验证。", 401);
    }
    const body = request.method === "PUT" ? await readOpeningJsonBody(request, canvasLimit) : undefined;
    const { status, data } = await syncConversationCanvas(sql, scope, (await context.params).id, body);
    return Response.json(data, { status, headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    const response = jsonError(mapDomainError(error));
    response.headers.set("Cache-Control", "no-store");
    return response;
  }
}

export { handle as GET, handle as PUT };
