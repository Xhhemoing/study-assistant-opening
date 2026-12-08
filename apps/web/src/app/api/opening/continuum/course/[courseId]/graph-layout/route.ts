import { jsonError, mapDomainError } from "../../../../../../../features/auth/service";
import { createGraphLayoutService } from "../../../../../../../features/opening/continuum/server/graph-layout-service";
import { readOpeningJsonBody } from "../../../../../../../features/opening/request-body";
import { requireOpeningScope } from "../../../../../../../features/opening/runtime";

type Context = { params: Promise<{ courseId: string }> };
const headers = { "Cache-Control": "no-store" };

function layoutError(error: unknown) {
  const response = jsonError(mapDomainError(error));
  response.headers.set("Cache-Control", "no-store");
  return response;
}

export async function GET(request: Request, context: Context): Promise<Response> {
  try {
    const { scope, sql } = await requireOpeningScope(request);
    const { courseId } = await context.params;
    const layout = await createGraphLayoutService(sql).getGraphLayout(scope, courseId);
    return Response.json(layout, { headers });
  } catch (error) {
    return layoutError(error);
  }
}

export async function PUT(request: Request, context: Context): Promise<Response> {
  try {
    const { scope, sql } = await requireOpeningScope(request);
    const { courseId } = await context.params;
    const layout = await createGraphLayoutService(sql).putGraphLayout(scope, courseId, await readOpeningJsonBody(request));
    return Response.json(layout, { headers });
  } catch (error) {
    return layoutError(error);
  }
}
