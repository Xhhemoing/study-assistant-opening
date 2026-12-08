import { jsonError, mapDomainError } from "../../../../../../../features/auth/service";
import { createContinuumMediaService } from "../../../../../../../features/opening/continuum/server/media-service";
import { readOpeningJsonBody } from "../../../../../../../features/opening/request-body";
import { requireOpeningScope } from "../../../../../../../features/opening/runtime";

type Context = { params: Promise<{ sourceId: string }> };
const headers = { "Cache-Control": "no-store" };

function mediaStateError(error: unknown): Response {
  const response = jsonError(mapDomainError(error));
  response.headers.set("Cache-Control", "no-store");
  return response;
}

export async function GET(request: Request, context: Context): Promise<Response> {
  try {
    const { scope, sql } = await requireOpeningScope(request);
    const { sourceId } = await context.params;
    const state = await createContinuumMediaService(sql).getSourceMediaState(scope, sourceId);
    return Response.json(state, { headers });
  } catch (error) {
    return mediaStateError(error);
  }
}

export async function PATCH(request: Request, context: Context): Promise<Response> {
  try {
    const { scope, sql } = await requireOpeningScope(request);
    const { sourceId } = await context.params;
    const body = await readOpeningJsonBody(request);
    const state = await createContinuumMediaService(sql).patchSourceMediaState(
      scope,
      sourceId,
      body,
    );
    return Response.json(state, { headers });
  } catch (error) {
    return mediaStateError(error);
  }
}
