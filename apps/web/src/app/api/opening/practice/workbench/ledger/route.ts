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
  const { learnerKey, shouldSetCookie } = resolveWorkbenchLearnerIdentity(request);
  const snapshot = getDefaultWorkbenchLedgerStore().getSnapshot(learnerKey);
  return Response.json(snapshot, {
    status: 200,
    headers: buildWorkbenchLearnerHeaders(learnerKey, shouldSetCookie),
  });
}
