import { jsonError, mapDomainError } from "../../../../../features/auth/service";
import { requireOpeningScope } from "../../../../../features/opening/runtime";
import { readOpeningJsonBody } from "../../../../../features/opening/request-body";
import {
  deleteProtocolBridgeItem,
  runConnectorAction,
} from "../../../../../features/opening/protocol-bridge/service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function noStore(response: Response): Response {
  response.headers.set("Cache-Control", "no-store");
  return response;
}

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  try {
    const { sql, principal } = await requireOpeningScope(request);
    const { id } = await context.params;
    const body = await readOpeningJsonBody(request, 64 * 1024);
    const result = await runConnectorAction(sql, principal, id, body);
    return noStore(Response.json(result));
  } catch (error) {
    return noStore(jsonError(mapDomainError(error)));
  }
}

export async function DELETE(
  request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  try {
    const { sql, scope } = await requireOpeningScope(request);
    const { id } = await context.params;
    const result = await deleteProtocolBridgeItem(sql, scope, id);
    return noStore(Response.json(result));
  } catch (error) {
    return noStore(jsonError(mapDomainError(error)));
  }
}
