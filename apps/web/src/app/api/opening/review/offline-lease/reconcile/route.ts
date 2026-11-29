import { ApiError, jsonError, mapDomainError, requirePrincipal } from "../../../../../../features/auth/service";
import { parseOfflineLeaseReconcile, reconcileOfflineLease, withOfflineLeaseScope } from "../../../../../../features/opening/review/offline-lease-service";
import { getAuthRuntime } from "../../../../../../server/runtime";

export async function POST(request: Request): Promise<Response> {
  try {
    const runtime = getAuthRuntime();
    const principal = await requirePrincipal(runtime, request);
    const body: unknown = await request.json().catch(() => {
      throw new ApiError("VALIDATION", "无法读取离线复习记录。", 400);
    });
    const parsed = parseOfflineLeaseReconcile(principal, body);
    const summary = await withOfflineLeaseScope(runtime, principal, (tx, store) => reconcileOfflineLease(tx, store, principal, parsed));
    return Response.json(summary, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    return jsonError(mapDomainError(error));
  }
}
