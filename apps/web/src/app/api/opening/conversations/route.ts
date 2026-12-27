import { jsonError, mapDomainError } from "../../../../features/auth/service";
import {
  getTutorService,
  requireOpeningScope,
} from "../../../../features/opening/runtime";
import { readOpeningJsonBody } from "../../../../features/opening/request-body";
import { TutorServiceError } from "../../../../features/opening/tutor/tutor-service";
import { isOpeningDataError } from "../../../../features/opening/server/data-services";

function tutorError(error: unknown): Response {
  if (error instanceof TutorServiceError) {
    return Response.json(
      { error: { code: error.code, message: error.message } },
      { status: error.status },
    );
  }
  if (isOpeningDataError(error, "conversation")) {
    const status =
      error.code === "NOT_FOUND" ? 404 : error.code === "VALIDATION" ? 400 : 409;
    return Response.json(
      { error: { code: error.code, message: error.message } },
      { status },
    );
  }
  return jsonError(mapDomainError(error));
}

export async function GET(request: Request): Promise<Response> {
  try {
    const { scope, sql } = await requireOpeningScope(request);
    // Older clients validate a strict five-field summary.
    const includeAgentRuns = new URL(request.url).searchParams.get("includeAgentRuns") === "1";
    const rows = await getTutorService(sql).listConversations(scope, includeAgentRuns);
    return Response.json(rows);
  } catch (error) {
    return tutorError(error);
  }
}

export async function POST(request: Request): Promise<Response> {
  try {
    const { scope, sql } = await requireOpeningScope(request);
    const body = await readOpeningJsonBody(request);
    const created = await getTutorService(sql).createConversation(scope, body);
    return Response.json(created, { status: 201 });
  } catch (error) {
    return tutorError(error);
  }
}
