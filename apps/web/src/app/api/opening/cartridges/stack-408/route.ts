import { jsonError, mapDomainError, requirePrincipal } from "../../../../../features/auth/service";
import { getStack408WorkbenchPayload } from "../../../../../features/opening/cartridges/stack-408-service";
import { getAuthRuntime } from "../../../../../server/runtime";

export async function GET(request: Request): Promise<Response> {
  try {
    await requirePrincipal(getAuthRuntime(), request);
    const response = Response.json(getStack408WorkbenchPayload());
    response.headers.set("Cache-Control", "no-store");
    return response;
  } catch (error) {
    const response = jsonError(mapDomainError(error));
    response.headers.set("Cache-Control", "no-store");
    return response;
  }
}
