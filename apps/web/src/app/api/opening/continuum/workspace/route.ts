import { jsonError, mapDomainError } from "../../../../../features/auth/service";
import { createContinuumService } from "../../../../../features/opening/continuum/server/continuum-service";
import { requireOpeningScope } from "../../../../../features/opening/runtime";

export async function GET(request: Request): Promise<Response> {
  try {
    const { scope, sql } = await requireOpeningScope(request);
    const workspace = await createContinuumService(sql).getWorkspaceBootstrap(scope);
    return Response.json(workspace, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    const response = jsonError(mapDomainError(error));
    response.headers.set("Cache-Control", "no-store");
    return response;
  }
}
