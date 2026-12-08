import type { Sql } from "postgres";
import { requireOpeningScope } from "../../../../../../features/opening/runtime";
import {
  agentRunErrorResponse,
  getAgentRunService,
  requestAgentCorrelationId,
} from "../../../../../../features/opening/agent-runs/http";
import {
  SEAL_SESSION_COMPANION_PAUSED_MESSAGE,
  isSealSessionRequest,
} from "../../../../../../features/opening/agent-runs/vellum-runtime-controls";
import { openSubscribedAgentRunStream } from "../../../../../../features/opening/server/agent-run-stream";

async function readRunLastFlushedSeq(
  sql: Sql,
  workspaceId: string,
  ownerUserId: string,
  runId: string,
): Promise<number> {
  if (typeof sql !== "function") return 0;
  try {
    const rows = await sql`
      SELECT context_json
      FROM agent_runs
      WHERE id = ${runId}
        AND workspace_id = ${workspaceId}
        AND user_id = ${ownerUserId}
      LIMIT 1
    `;
    const ctx = rows[0]?.context_json;
    if (ctx && typeof ctx === "object" && !Array.isArray(ctx)) {
      const seq = (ctx as Record<string, unknown>).lastFlushedSeq;
      if (typeof seq === "number" && Number.isInteger(seq) && seq >= 0) {
        return seq;
      }
    }
  } catch {
    /* fallback to 0 when context_json is absent */
  }
  return 0;
}

export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  let correlationId: string | null = null;
  try {
    correlationId = requestAgentCorrelationId(request);
    if (isSealSessionRequest(request)) {
      return Response.json(
        {
          error: {
            code: "SEAL_SESSION_ACTIVE",
            message: SEAL_SESSION_COMPANION_PAUSED_MESSAGE,
          },
        },
        {
          status: 409,
          headers: {
            "Cache-Control": "no-store",
            "x-request-id": correlationId,
          },
        },
      );
    }

    const { scope, sql } = await requireOpeningScope(request);
    const { id } = await context.params;
    return await openSubscribedAgentRunStream({
      workspaceId: scope.workspaceId,
      runId: id,
      signal: request.signal,
      readSnapshotAfterSubscribe: async () => {
        const initial = await getAgentRunService(sql).getRun(scope, id);
        const lastFlushedSeq = await readRunLastFlushedSeq(
          sql,
          scope.workspaceId,
          scope.ownerUserId,
          id,
        );
        return { run: initial.run, lastFlushedSeq };
      },
    });
  } catch (error) {
    return agentRunErrorResponse(error, correlationId);
  }
}
