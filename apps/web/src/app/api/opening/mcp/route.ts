import { jsonError, mapDomainError } from "../../../../features/auth/service";
import { readOpeningJsonBody } from "../../../../features/opening/request-body";
import {
  authenticateProtocolBridgeRequest,
  handleInboundMcpRpc,
} from "../../../../features/opening/protocol-bridge/service";
import { getAuthRuntime } from "../../../../server/runtime";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function noStore(response: Response): Response {
  response.headers.set("Cache-Control", "no-store");
  return response;
}

export async function POST(request: Request): Promise<Response> {
  try {
    const { sql } = getAuthRuntime();
    const { auth, principal } = await authenticateProtocolBridgeRequest(sql, request);
    const body = await readOpeningJsonBody(request, 512 * 1024);
    const result = await handleInboundMcpRpc(sql, auth, principal, body);
    if (result.body === null) {
      return noStore(new Response(null, { status: result.status }));
    }
    return noStore(Response.json(result.body, { status: result.status }));
  } catch (error) {
    return noStore(jsonError(mapDomainError(error)));
  }
}
