import { z } from "zod";
import { ApiError, jsonError, mapDomainError } from "../../../../../../features/auth/service";
import { requireOpeningScope } from "../../../../../../features/opening/runtime";
import { assertAuthorized, boundWorkspaceId } from "../../../../../../lib/authorization";

const sourceIdParamSchema = z.string().uuid();
const querySchema = z.object({
  version: z.coerce.number().int().nonnegative().optional(),
});

const NO_STORE_HEADERS = { "cache-control": "private, no-store" } as const;

/** Temporary connector upload reservations use the source UUID with version nibble 8 (never a user deletion tombstone). */
function connectorReservationUuid(sourceId: string): string {
  const normalized = sourceId.toLowerCase();
  return `${normalized.slice(0, 14)}8${normalized.slice(15)}`;
}

export type CitationSourceStatusResponse =
  | {
      status: "available";
      sourceId: string;
      currentVersion: number;
      requestedVersion: number;
      versionMismatch: boolean;
      uploadState: "uploaded";
      parseState: string;
    }
  | {
      status: "upload_incomplete";
      sourceId: string;
      currentVersion: number;
      uploadState: string;
    }
  | {
      status: "version_unavailable";
      sourceId: string;
      currentVersion: number;
      requestedVersion: number;
    }
  | {
      status: "deleted";
      sourceId: string;
      deletedAt: string;
    }
  | {
      status: "unavailable";
      sourceId: string;
    };

/**
 * Workspace-scoped citation source status probe.
 * Confirms "deleted" ONLY when this workspace owns a durable deletion tombstone
 * in `opening_privacy_exclusions` (excluding temporary connector reservations).
 * Never probes across workspaces or reveals foreign source existence.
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

    const workspaceRows = await sql`
      SELECT id FROM workspaces
      WHERE id = ${scope.workspaceId} AND owner_user_id = ${scope.ownerUserId}
      LIMIT 1
    `;
    if (!workspaceRows.length) {
      throw new ApiError("NOT_FOUND", "Workspace not found", 404);
    }

    const sourceRows = await sql`
      SELECT id, version, upload_state, parse_state
      FROM opening_sources
      WHERE workspace_id = ${scope.workspaceId} AND id = ${sourceId}
      LIMIT 1
    `;
    if (sourceRows.length > 0) {
      const row = sourceRows[0]!;
      const currentVersion = Number(row.version);
      const uploadState = String(row.upload_state);
      const parseState = String(row.parse_state);
      if (uploadState !== "uploaded") {
        const body: CitationSourceStatusResponse = {
          status: "upload_incomplete",
          sourceId,
          currentVersion,
          uploadState,
        };
        return Response.json(body, { headers: NO_STORE_HEADERS });
      }
      if (requestedVersion !== undefined && requestedVersion > currentVersion) {
        const body: CitationSourceStatusResponse = {
          status: "version_unavailable",
          sourceId,
          currentVersion,
          requestedVersion,
        };
        return Response.json(body, { headers: NO_STORE_HEADERS });
      }
      const effectiveVersion = requestedVersion ?? currentVersion;
      const body: CitationSourceStatusResponse = {
        status: "available",
        sourceId,
        currentVersion,
        requestedVersion: effectiveVersion,
        versionMismatch: requestedVersion !== undefined && requestedVersion !== currentVersion,
        uploadState: "uploaded",
        parseState,
      };
      return Response.json(body, { headers: NO_STORE_HEADERS });
    }

    const deletionRows = await sql`
      SELECT id, asset_deleted_at
      FROM opening_privacy_exclusions
      WHERE workspace_id = ${scope.workspaceId}
        AND source_id = ${sourceId}
        AND asset_deleted_at IS NOT NULL
      LIMIT 1
    `;
    const deletion = deletionRows[0];
    if (
      deletion
      && deletion.asset_deleted_at != null
      && String(deletion.id ?? "").toLowerCase() !== connectorReservationUuid(sourceId)
    ) {
      const body: CitationSourceStatusResponse = {
        status: "deleted",
        sourceId,
        deletedAt: new Date(deletion.asset_deleted_at as string | Date).toISOString(),
      };
      return Response.json(body, { headers: NO_STORE_HEADERS });
    }

    const body: CitationSourceStatusResponse = {
      status: "unavailable",
      sourceId,
    };
    return Response.json(body, { headers: NO_STORE_HEADERS });
  } catch (error) {
    return jsonError(mapDomainError(error));
  }
}
