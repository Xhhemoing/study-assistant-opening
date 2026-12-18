import { buildA2aAgentCard } from "../../../../../features/opening/protocol-bridge/service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request): Promise<Response> {
  const origin = new URL(request.url).origin;
  const response = Response.json(buildA2aAgentCard(origin));
  response.headers.set("Cache-Control", "no-store");
  return response;
}
