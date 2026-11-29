import { jsonError, mapDomainError, requirePrincipal } from "../../../../../features/auth/service";
import { issueOfflineLease, parseOfflineLeaseIssue, withOfflineLeaseScope } from "../../../../../features/opening/review/offline-lease-service";
import { getAuthRuntime } from "../../../../../server/runtime";

export async function POST(request: Request): Promise<Response> {
  try {
    const runtime = getAuthRuntime();
    const principal = await requirePrincipal(runtime, request);
    parseOfflineLeaseIssue(principal, await request.json());
    const issued = await withOfflineLeaseScope(runtime, principal, (tx, store) => issueOfflineLease(tx, store, principal));
    return Response.json(issued, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    return jsonError(mapDomainError(error));
  }
}
