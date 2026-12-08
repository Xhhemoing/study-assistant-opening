import { z } from "zod";
import { ApiError, jsonError, mapDomainError } from "../../../../../../features/auth/service";
import { requireOpeningScope } from "../../../../../../features/opening/runtime";
import { assertAuthorized, boundWorkspaceId } from "../../../../../../lib/authorization";
import { buildIcebreakerPackFromPages } from "../../../../../../features/opening/vellum/pdf-icebreaker";
import {
  icebreakerPackSchema,
  type IcebreakerPack,
} from "../../../../../../features/opening/vellum/stage-types";

const sourceIdParamSchema = z.string().uuid();
const querySchema = z.object({
  version: z.coerce.number().int().nonnegative().optional(),
});

const NO_STORE_HEADERS = { "cache-control": "private, no-store" } as const;

/**
 * 90-second self-uploaded PDF symbol icebreaker endpoint (zero new DDL tables):
 * - Reads `opening_sources` + first 3 pages of `opening_source_chunks`
 * - Checks existing `agent_runs` idempotency key `icebreaker:${sourceId}:v${version}`
 * - Returns `pending` (parsing in progress), `skipped` (scan with 0 text chars),
 *   or `ready` (<= 3 `SymbolPerspectiveAnchor` + 1 hidden-premise starter blind card)
 */
export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  try {
    const { principal, scope, sql } = await requireOpeningScope(request);
    assertAuthorized(principal, "source.read", {
      type: "workspace",
      workspaceId: boundWorkspaceId(principal),
    });

    const sourceId = sourceIdParamSchema.parse((await context.params).id).toLowerCase();
    const url = new URL(request.url);
    const rawVersion = url.searchParams.get("version");
    const { version: requestedVersion } = querySchema.parse({
      version: rawVersion === null || rawVersion === "" ? undefined : rawVersion,
    });

    const sourceRows = await sql`
      SELECT s.id, s.version, s.upload_state, s.parse_state
      FROM opening_sources s
      JOIN workspaces w ON w.id = s.workspace_id AND w.owner_user_id = ${scope.ownerUserId}
      WHERE s.workspace_id = ${scope.workspaceId}
        AND s.id = ${sourceId}
        AND NOT EXISTS (
          SELECT 1 FROM opening_privacy_exclusions e
          WHERE e.workspace_id = s.workspace_id AND e.source_id = s.id
        )
        AND NOT EXISTS (
          SELECT 1 FROM course_asset_memberships m
          WHERE m.workspace_id = s.workspace_id
            AND m.asset_type = 'source'
            AND m.asset_id = s.id
            AND m.purpose = 'mock_exam'
        )
      LIMIT 1
    `;
    const source = sourceRows[0];
    if (!source) {
      throw new ApiError("NOT_FOUND", "Source not found", 404);
    }

    const currentVersion = Number(source.version);
    const effectiveVersion = requestedVersion ?? currentVersion;
    if (effectiveVersion > currentVersion) {
      throw new ApiError("NOT_FOUND", "Source version not found", 404);
    }

    const uploadState = String(source.upload_state);
    const parseState = String(source.parse_state);

    // Check existing idempotent icebreaker record in `agent_runs` (zero new DDL tables).
    const clientKey = `icebreaker:${sourceId}:v${effectiveVersion}`;
    let existingRunId: string | undefined;
    try {
      const existingRunRows = await sql`
        SELECT id, context_json
        FROM agent_runs
        WHERE workspace_id = ${scope.workspaceId}
          AND user_id = ${scope.ownerUserId}
          AND context_json->>'icebreakerClientKey' = ${clientKey}
        ORDER BY created_at DESC
        LIMIT 1
      `;
      const existingRun = existingRunRows[0];
      if (existingRun) {
        existingRunId = String(existingRun.id);
        const cached = (existingRun.context_json as { icebreakerPack?: unknown } | null)
          ?.icebreakerPack;
        const parsedCached = icebreakerPackSchema.safeParse(cached);
        if (parsedCached.success && parsedCached.data.status === "ready") {
          return Response.json(parsedCached.data, { headers: NO_STORE_HEADERS });
        }
      }
    } catch {
      // Fall through cleanly to deterministic first-3-page extraction.
    }

    // Read only pages 1..3 chunks for the 90-second icebreaker fast path.
    const chunkRows = await sql`
      SELECT id, page, text
      FROM opening_source_chunks
      WHERE source_id = ${sourceId}
        AND source_version = ${effectiveVersion}
        AND (page IS NULL OR page <= 3)
      ORDER BY page NULLS LAST, created_at ASC, id ASC
      LIMIT 60
    `;

    if (chunkRows.length === 0) {
      const stillParsing =
        uploadState !== "uploaded" ||
        parseState === "not_started" ||
        parseState === "queued" ||
        parseState === "running";
      const body: IcebreakerPack = icebreakerPackSchema.parse({
        sourceId,
        sourceVersion: effectiveVersion,
        status: stillParsing ? "pending" : "skipped",
        symbols: [],
        starterBlindCard: null,
      });
      return Response.json(body, { headers: NO_STORE_HEADERS });
    }

    const pages = chunkRows.map((row, index) => ({
      page: row.page == null ? 1 : Math.max(1, Number(row.page)),
      segId: `chunk-${String(row.id ?? index + 1)}`,
      text: String(row.text ?? ""),
    }));

    const pack = buildIcebreakerPackFromPages({
      sourceId,
      sourceVersion: effectiveVersion,
      pages,
      runId: existingRunId,
    });

    return Response.json(pack, { headers: NO_STORE_HEADERS });
  } catch (error) {
    return jsonError(mapDomainError(error));
  }
}
