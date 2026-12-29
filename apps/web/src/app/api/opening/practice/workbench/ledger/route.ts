import {
  buildWorkbenchLearnerHeaders,
  getDefaultWorkbenchLedgerStore,
  resolveWorkbenchLearnerIdentity,
} from "../../../../../../features/opening/practice/workbench-ledger-service";

/**
 * Read-only cross-device attempt ledger snapshot endpoint.
 * Authoritative writes occur exclusively inside POST /api/opening/practice/workbench/verify
 * from server-verified conclusions so clients can never forge ● mastery marks.
 */
export async function GET(request: Request): Promise<Response> {
  const identity = await resolveWorkbenchLearnerIdentity(request);
  if (identity instanceof Response) return identity;
  const { learnerKey, shouldSetCookie } = identity;
  const snapshot = getDefaultWorkbenchLedgerStore().getSnapshot(learnerKey);
  return Response.json(identity.workspaceId ? { ...snapshot, learnerKey: undefined } : snapshot, {
    status: 200,
    headers: buildWorkbenchLearnerHeaders(learnerKey, shouldSetCookie),
  });
}
