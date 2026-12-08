import { jsonError, mapDomainError } from "../../../../../../../features/auth/service";
import {
  createContinuumMediaService,
  matchesIfNoneMatch,
} from "../../../../../../../features/opening/continuum/server/media-service";
import { requireOpeningScope } from "../../../../../../../features/opening/runtime";
import { isOpeningDataError } from "../../../../../../../features/opening/server/data-services";

type Context = { params: Promise<{ id: string; chunkId: string }> };

function buildKeyframeHeaders(etag: string): Headers {
  return new Headers({
    "Content-Type": "image/png",
    "Cache-Control": "private, max-age=3600",
    ETag: etag,
    Vary: "Cookie, Authorization",
    "X-Content-Type-Options": "nosniff",
    "Cross-Origin-Resource-Policy": "same-origin",
  });
}

function frameError(error: unknown): Response {
  if (isOpeningDataError(error, "storage")) {
    return Response.json(
      { error: { code: error.code, message: error.message } },
      {
        status: error.code === "NOT_FOUND" ? 404 : 503,
        headers: { "Cache-Control": "no-store" },
      },
    );
  }
  const response = jsonError(mapDomainError(error));
  response.headers.set("Cache-Control", "no-store");
  return response;
}

export async function GET(request: Request, context: Context): Promise<Response> {
  try {
    const { scope, sql } = await requireOpeningScope(request);
    const { id, chunkId } = await context.params;
    const service = createContinuumMediaService(sql);
    const target = await service.resolveAuthorizedKeyframe(scope, id, chunkId);
    const headers = buildKeyframeHeaders(target.etag);

    if (matchesIfNoneMatch(request.headers.get("if-none-match"), target.etag)) {
      headers.delete("Content-Type");
      return new Response(null, { status: 304, headers });
    }

    const object = await service.openKeyframeStream(target.imageObjectKey);
    if (request.signal.aborted) {
      await object.body.cancel().catch(() => undefined);
      return new Response(null, { status: 499, headers: { "Cache-Control": "no-store" } });
    }
    if (
      object.contentLength !== undefined &&
      Number.isSafeInteger(object.contentLength) &&
      object.contentLength >= 0
    ) {
      headers.set("Content-Length", String(object.contentLength));
    }
    return new Response(object.body, { status: 200, headers });
  } catch (error) {
    return frameError(error);
  }
}
