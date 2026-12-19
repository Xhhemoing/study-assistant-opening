import { jsonError, mapDomainError } from "../../../../features/auth/service";
import { requireOpeningScope } from "../../../../features/opening/runtime";
import { readOpeningJsonBody } from "../../../../features/opening/request-body";
import {
  createProtocolBridgeItem,
  deleteProtocolBridgeItem,
  listProtocolBridgeState,
} from "../../../../features/opening/protocol-bridge/service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function noStore(response: Response): Response {
  response.headers.set("Cache-Control", "no-store");
  return response;
}

export async function GET(request: Request): Promise<Response> {
  try {
    const { sql, scope } = await requireOpeningScope(request);
    const data = await listProtocolBridgeState(sql, scope);
    return noStore(Response.json(data));
  } catch (error) {
    return noStore(jsonError(mapDomainError(error)));
  }
}

export async function POST(request: Request): Promise<Response> {
  try {
    const { sql, scope } = await requireOpeningScope(request);
    const body = await readOpeningJsonBody(request, 32 * 1024);
    const created = await createProtocolBridgeItem(sql, scope, body);
    return noStore(Response.json(created, { status: 201 }));
  } catch (error) {
    return noStore(jsonError(mapDomainError(error)));
  }
}

export async function DELETE(request: Request): Promise<Response> {
  try {
    const { sql, scope } = await requireOpeningScope(request);
    const id = new URL(request.url).searchParams.get("id") ?? "";
    const result = await deleteProtocolBridgeItem(sql, scope, id);
    return noStore(Response.json(result));
  } catch (error) {
    return noStore(jsonError(mapDomainError(error)));
  }
}
