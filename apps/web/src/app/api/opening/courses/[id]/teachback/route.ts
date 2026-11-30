import { uuidSchema } from "@aistudy/contracts";
import { jsonError, mapDomainError, requirePrincipal } from "../../../../../../features/auth/service";
import { readOpeningJsonBody } from "../../../../../../features/opening/request-body";
import { ActiveRetestWindowConflict } from "../../../../../../features/opening/teachback/teachback-domain-bridge";
import {
  TeachbackServiceError,
  createTeachbackService,
} from "../../../../../../features/opening/teachback/teachback-service";
import { normalizeRequirementKey } from "../../../../../../features/opening/teachback/teachback-types";
import { getAuthRuntime } from "../../../../../../server/runtime";

type Context = { params: Promise<{ id: string }> };

const MAX_TEACHBACK_JSON_BODY_BYTES = 32_768;

function teachbackErrorResponse(error: unknown): Response {
  if (error instanceof ActiveRetestWindowConflict) {
    const headers = new Headers({ "Cache-Control": "no-store" });
    if (error.retryAfter !== null) {
      headers.set("Retry-After", String(error.retryAfter));
    }
    return Response.json(
      {
        error: {
          code: error.code,
          message: error.message,
          retryAfter: error.retryAfter,
        },
      },
      { status: error.httpStatus, headers },
    );
  }
  if (error instanceof TeachbackServiceError) {
    return Response.json(
      {
        error: {
          code: error.code,
          message: error.message,
        },
      },
      { status: error.status, headers: { "Cache-Control": "no-store" } },
    );
  }
  const response = jsonError(mapDomainError(error));
  response.headers.set("Cache-Control", "no-store");
  return response;
}

export async function GET(request: Request, context: Context): Promise<Response> {
  try {
    const runtime = getAuthRuntime();
    const principal = await requirePrincipal(runtime, request);
    const courseId = uuidSchema.parse((await context.params).id).toLowerCase();
    const url = new URL(request.url);
    const requirementKey = normalizeRequirementKey(url.searchParams.get("requirementKey"));
    const scope = {
      workspaceId: principal.workspaceId,
      ownerUserId: principal.userId,
    };
    const launched = await createTeachbackService(runtime.sql).launch(scope, courseId, {
      requirementKey,
    });
    return Response.json(launched, {
      status: 200,
      headers: { "Cache-Control": "no-store" },
    });
  } catch (error) {
    return teachbackErrorResponse(error);
  }
}

export async function POST(request: Request, context: Context): Promise<Response> {
  try {
    const runtime = getAuthRuntime();
    const principal = await requirePrincipal(runtime, request);
    const courseId = uuidSchema.parse((await context.params).id).toLowerCase();
    const body: unknown = await readOpeningJsonBody(request, MAX_TEACHBACK_JSON_BODY_BYTES);
    const scope = {
      workspaceId: principal.workspaceId,
      ownerUserId: principal.userId,
    };
    const evaluated = await createTeachbackService(runtime.sql).diagnose(scope, courseId, body);
    return Response.json(evaluated, {
      status: 200,
      headers: { "Cache-Control": "no-store" },
    });
  } catch (error) {
    return teachbackErrorResponse(error);
  }
}
