import { jsonError, mapDomainError } from "../../../../features/auth/service";
import { readOpeningJsonBody } from "../../../../features/opening/request-body";
import { requireOpeningScope } from "../../../../features/opening/runtime";
import { createOpeningSnippetService } from "../../../../features/opening/snippets/snippet-service";
import { isOpeningDataError } from "../../../../features/opening/server/data-services";

const noStore = { "Cache-Control": "no-store" };

function snippetError(error: unknown): Response {
  const response = isOpeningDataError(error, "note")
    ? Response.json({ error: { code: error.code, message: error.message } }, { status: error.code === "NOT_FOUND" ? 404 : 409 })
    : jsonError(mapDomainError(error));
  response.headers.set("Cache-Control", "no-store");
  return response;
}

export async function GET(request: Request): Promise<Response> {
  try {
    const { principal, sql } = await requireOpeningScope(request);
    const snippets = await createOpeningSnippetService(sql).list(principal);
    return Response.json(snippets, { headers: noStore });
  } catch (error) {
    return snippetError(error);
  }
}

export async function POST(request: Request): Promise<Response> {
  try {
    const { principal, sql } = await requireOpeningScope(request);
    const saved = await createOpeningSnippetService(sql).save(principal, await readOpeningJsonBody(request));
    return Response.json(saved, { status: 201, headers: noStore });
  } catch (error) {
    return snippetError(error);
  }
}

export async function DELETE(request: Request): Promise<Response> {
  try {
    const { principal, sql } = await requireOpeningScope(request);
    const undone = await createOpeningSnippetService(sql).undo(principal, await readOpeningJsonBody(request));
    return Response.json(undone, { headers: noStore });
  } catch (error) {
    return snippetError(error);
  }
}
