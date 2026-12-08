import { jsonError, mapDomainError } from "../../../../../../../features/auth/service";
import { createContinuumMediaService } from "../../../../../../../features/opening/continuum/server/media-service";
import { readOpeningJsonBody } from "../../../../../../../features/opening/request-body";
import { requireOpeningScope } from "../../../../../../../features/opening/runtime";

type Context = { params: Promise<{ sourceId: string }> };
const headers = { "Cache-Control": "no-store" };

function dualInkError(error: unknown): Response {
  const response = jsonError(mapDomainError(error));
  response.headers.set("Cache-Control", "no-store");
  return response;
}

export async function POST(request: Request, context: Context): Promise<Response> {
  try {
    const { scope, sql } = await requireOpeningScope(request);
    const { sourceId } = await context.params;
    const body = await readOpeningJsonBody(request);
    const merged = await createContinuumMediaService(sql).mergeDualInkRecording(
      scope,
      sourceId,
      body,
    );
    return Response.json(merged, { status: 200, headers });
  } catch (error) {
    return dualInkError(error);
  }
}

export async function PATCH(request: Request, context: Context): Promise<Response> {
  try {
    const { scope, sql } = await requireOpeningScope(request);
    const { sourceId } = await context.params;
    const body = await readOpeningJsonBody(request);
    const adopted = await createContinuumMediaService(sql).adoptDualInkBlock(
      scope,
      sourceId,
      body,
    );
    return Response.json(adopted, { status: 200, headers });
  } catch (error) {
    return dualInkError(error);
  }
}
