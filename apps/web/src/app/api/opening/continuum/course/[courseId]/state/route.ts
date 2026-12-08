import { jsonError, mapDomainError } from "../../../../../../../features/auth/service";
import { createContinuumService } from "../../../../../../../features/opening/continuum/server/continuum-service";
import { readOpeningJsonBody } from "../../../../../../../features/opening/request-body";
import { requireOpeningScope } from "../../../../../../../features/opening/runtime";

type Context = { params: Promise<{ courseId: string }> };

export async function PATCH(request: Request, context: Context): Promise<Response> {
  try {
    const { scope, sql } = await requireOpeningScope(request);
    const { courseId } = await context.params;
    const state = await createContinuumService(sql).patchCourseState(scope, courseId, await readOpeningJsonBody(request));
    return Response.json(state, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    const response = jsonError(mapDomainError(error));
    response.headers.set("Cache-Control", "no-store");
    return response;
  }
}
