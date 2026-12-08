import { jsonError, mapDomainError } from "../../../../../../features/auth/service";
import { createContinuumService } from "../../../../../../features/opening/continuum/server/continuum-service";
import { requireOpeningScope } from "../../../../../../features/opening/runtime";

type Context = { params: Promise<{ courseId: string }> };

export async function GET(request: Request, context: Context): Promise<Response> {
  try {
    const { scope, sql } = await requireOpeningScope(request);
    const { courseId } = await context.params;
    const course = await createContinuumService(sql).getCourseAssembly(scope, courseId);
    return Response.json(course, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    const response = jsonError(mapDomainError(error));
    response.headers.set("Cache-Control", "no-store");
    return response;
  }
}
