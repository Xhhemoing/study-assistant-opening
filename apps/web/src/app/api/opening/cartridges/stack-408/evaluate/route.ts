import { jsonError, mapDomainError, requirePrincipal } from "../../../../../../features/auth/service";
import {
  Stack408ValidationError,
  evaluateStack408Submission,
} from "../../../../../../features/opening/cartridges/stack-408-service";
import { getAuthRuntime } from "../../../../../../server/runtime";

const MAX_EVALUATE_REQUEST_BYTES = 32_768;

export async function POST(request: Request): Promise<Response> {
  try {
    const principal = await requirePrincipal(getAuthRuntime(), request);
    const rawText = await request.text();
    if (Buffer.byteLength(rawText, "utf8") > MAX_EVALUATE_REQUEST_BYTES) {
      throw new Stack408ValidationError("请求体超出长度上限。");
    }
    const body: unknown = JSON.parse(rawText);
    const result = evaluateStack408Submission(body, {
      scope: { userId: principal.userId, workspaceId: principal.workspaceId },
    });
    const response = Response.json(result, { status: 200 });
    response.headers.set("Cache-Control", "no-store");
    return response;
  } catch (error) {
    const response = jsonError(mapDomainError(error));
    response.headers.set("Cache-Control", "no-store");
    return response;
  }
}
