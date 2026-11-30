import {
  tutorEscalationMutationInputSchema,
  tutorEscalationStatusSchema,
  tutorEscalationTransitionInputSchema,
  uuidSchema,
} from "@aistudy/contracts";
// eslint-disable-next-line @typescript-eslint/no-restricted-imports -- Wave A-4a keeps server repository wiring inside this route handler to avoid shared service/runtime file conflicts.
import {
  createOpeningTutorEscalationsRepository,
  OpeningTutorEscalationError,
} from "@aistudy/database";
import { jsonError, mapDomainError } from "../../../../../../features/auth/service";
import { readOpeningJsonBody } from "../../../../../../features/opening/request-body";
import { requireOpeningScope } from "../../../../../../features/opening/runtime";

type Context = { params: Promise<{ id: string }> };

const MAX_ESCALATION_JSON_BODY_BYTES = 32_768;

function escalationErrorResponse(error: unknown): Response {
  if (error instanceof OpeningTutorEscalationError) {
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
    const { scope, sql } = await requireOpeningScope(request);
    const courseId = uuidSchema.parse((await context.params).id).toLowerCase();
    const url = new URL(request.url);
    const rawStatus = url.searchParams.get("status");
    const status = rawStatus ? tutorEscalationStatusSchema.parse(rawStatus) : undefined;
    const rawTargetKey = url.searchParams.get("targetKey");
    const targetKey = rawTargetKey && rawTargetKey.trim().length > 0 ? rawTargetKey.trim() : undefined;

    const repo = createOpeningTutorEscalationsRepository(sql);
    const queue = await repo.listByCourse(scope, courseId, { status, targetKey });
    return Response.json(queue, {
      status: 200,
      headers: { "Cache-Control": "no-store" },
    });
  } catch (error) {
    return escalationErrorResponse(error);
  }
}

export async function POST(request: Request, context: Context): Promise<Response> {
  try {
    const { scope, sql } = await requireOpeningScope(request);
    const courseId = uuidSchema.parse((await context.params).id).toLowerCase();
    const rawBody: unknown = await readOpeningJsonBody(request, MAX_ESCALATION_JSON_BODY_BYTES);
    const parsed = tutorEscalationMutationInputSchema.parse(rawBody);
    const repo = createOpeningTutorEscalationsRepository(sql);

    if (parsed.action === "evaluate_attempt") {
      const result = await repo.evaluateAttempt(scope, courseId, parsed);
      return Response.json(result, {
        status: 200,
        headers: { "Cache-Control": "no-store" },
      });
    }

    if (parsed.action === "respond_probe") {
      const result = await repo.respondToProbe(scope, courseId, parsed);
      return Response.json(result, {
        status: 200,
        headers: { "Cache-Control": "no-store" },
      });
    }

    const result = await repo.transitionStatus(scope, courseId, parsed);
    return Response.json(result, {
      status: 200,
      headers: { "Cache-Control": "no-store" },
    });
  } catch (error) {
    return escalationErrorResponse(error);
  }
}

export async function PATCH(request: Request, context: Context): Promise<Response> {
  try {
    const { scope, sql } = await requireOpeningScope(request);
    const courseId = uuidSchema.parse((await context.params).id).toLowerCase();
    const rawBody: unknown = await readOpeningJsonBody(request, MAX_ESCALATION_JSON_BODY_BYTES);
    const parsed = tutorEscalationTransitionInputSchema.parse(rawBody);
    const repo = createOpeningTutorEscalationsRepository(sql);
    const result = await repo.transitionStatus(scope, courseId, parsed);
    return Response.json(result, {
      status: 200,
      headers: { "Cache-Control": "no-store" },
    });
  } catch (error) {
    return escalationErrorResponse(error);
  }
}
