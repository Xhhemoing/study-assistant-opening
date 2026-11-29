import { jsonError, mapDomainError, requirePrincipal } from "../../../../../../features/auth/service";
import {
  Stack408ConfigError,
  evaluateStack408Submission,
} from "../../../../../../features/opening/cartridges/stack-408-service";
import { readOpeningJsonBody } from "../../../../../../features/opening/request-body";
import { getAuthRuntime } from "../../../../../../server/runtime";

const MAX_EVALUATE_REQUEST_BYTES = 32_768;

export async function POST(request: Request): Promise<Response> {
  try {
    const principal = await requirePrincipal(getAuthRuntime(), request);
    const body = await readOpeningJsonBody(request, MAX_EVALUATE_REQUEST_BYTES);
    const result = evaluateStack408Submission(body, {
      scope: { userId: principal.userId, workspaceId: principal.workspaceId },
    });
    const response = Response.json(result, { status: 200 });
    response.headers.set("Cache-Control", "no-store");
    return response;
  } catch (error) {
    if (error instanceof Stack408ConfigError) {
      const response = Response.json(
        {
          error: {
            code: "CONFIGURATION_ERROR",
            message: "服务密钥配置无效，暂时无法评估练习。",
          },
        },
        { status: 500 },
      );
      response.headers.set("Cache-Control", "no-store");
      return response;
    }
    const response = jsonError(mapDomainError(error));
    response.headers.set("Cache-Control", "no-store");
    return response;
  }
}
