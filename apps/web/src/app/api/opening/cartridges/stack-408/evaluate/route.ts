import { jsonError, mapDomainError, requirePrincipal } from "../../../../../../features/auth/service";
import { evaluateStack408Submission } from "../../../../../../features/opening/cartridges/stack-408-service";
import { getAuthRuntime } from "../../../../../../server/runtime";

export async function POST(request: Request): Promise<Response> {
  try {
    await requirePrincipal(getAuthRuntime(), request);
    const body = await request.json();
    const result = evaluateStack408Submission(body);
    const response = Response.json(result, { status: 200 });
    response.headers.set("Cache-Control", "no-store");
    return response;
  } catch (error) {
    const response = jsonError(mapDomainError(error));
    response.headers.set("Cache-Control", "no-store");
    return response;
  }
}
