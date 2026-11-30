import { beforeEach, describe, expect, it, vi } from "vitest";
import { ZodError } from "zod";

const { requireScope, FakeApiError, makeConnectorReservationId } = vi.hoisted(() => {
  class FakeApiError extends Error {
    readonly code: string;
    readonly status: number;
    constructor(code: string, message: string, status: number) {
      super(message);
      this.name = "ApiError";
      this.code = code;
      this.status = status;
    }
  }
  const makeConnectorReservationId = (sourceId: string) => {
    const normalized = sourceId.toLowerCase();
    return normalized.slice(0, 14) + "8" + normalized.slice(15);
  };
  return {
    requireScope: vi.fn(),
    FakeApiError,
    makeConnectorReservationId,
  };
});

vi.mock("../../../../../../features/opening/runtime", () => ({ requireOpeningScope: requireScope }));
vi.mock("../../../../../../features/auth/service", () => ({
  ApiError: FakeApiError,
  mapDomainError: (error: unknown) => {
    if (error instanceof ZodError) return { status: 400, code: "VALIDATION", message: error.message };
    if (error instanceof FakeApiError) {
      return { status: error.status, code: error.code, message: error.message };
    }
    if (error instanceof Error && error.message === "Authentication required") {
      return { status: 401, code: "UNAUTHENTICATED", message: error.message };
    }
    return { status: 500, code: "INTERNAL", message: "internal error" };
  },
  jsonError: (err: { status: number; code: string; message: string }) =>
    Response.json({ error: { code: err.code, message: err.message } }, { status: err.status }),
}));

import { GET } from "./route";

const workspaceId = "10000000-0000-4000-8000-000000000001";
const ownerUserId = "20000000-0000-4000-8000-000000000002";
const sourceId = "30000000-0000-4000-8000-000000000003";

type QueryRecord = { sql: string; values: unknown[] };

function createMockSql(results: Array<Record<string, unknown>[]>) {
  const queries: QueryRecord[] = [];
  const fn = vi.fn((strings: TemplateStringsArray, ...values: unknown[]) => {
    queries.push({ sql: strings.join("?").replace(/\s+/g, " ").trim(), values });
    return Promise.resolve(results.shift() ?? []);
  });
  return { sql: fn, queries };
}

function makeRequest(id: string, query = "") {
  return new Request(`http://local.test/api/opening/sources/${id}/citation-status${query}`);
}

describe("GET /api/opening/sources/[id]/citation-status", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("rejects unauthenticated requests before touching the database", async () => {
    requireScope.mockRejectedValueOnce(new Error("Authentication required"));
    const response = await GET(makeRequest(sourceId), { params: Promise.resolve({ id: sourceId }) });
    expect(response.status).toBe(401);
  });

  it("rejects invalid UUIDs and invalid version parameters", async () => {
    const { sql } = createMockSql([]);
    requireScope.mockResolvedValue({
      principal: { userId: ownerUserId, workspaceId, sessionId: "sess-1" },
      scope: { workspaceId, ownerUserId },
      sql,
    });
    const badId = await GET(makeRequest("not-a-uuid"), { params: Promise.resolve({ id: "not-a-uuid" }) });
    expect(badId.status).toBe(400);
    const badVersion = await GET(makeRequest(sourceId, "?version=-1"), { params: Promise.resolve({ id: sourceId }) });
    expect(badVersion.status).toBe(400);
    expect(sql).not.toHaveBeenCalled();
  });

  it("enforces workspace ownership and reports available sources with version mismatch details", async () => {
    const { sql, queries } = createMockSql([
      [{ id: workspaceId }],
      [{ id: sourceId, version: 3, upload_state: "uploaded", parse_state: "ready" }],
    ]);
    requireScope.mockResolvedValueOnce({
      principal: { userId: ownerUserId, workspaceId, sessionId: "sess-1" },
      scope: { workspaceId, ownerUserId },
      sql,
    });

    const response = await GET(makeRequest(sourceId.toUpperCase(), "?version=1"), {
      params: Promise.resolve({ id: sourceId.toUpperCase() }),
    });
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(await response.json()).toEqual({
      status: "available",
      sourceId,
      currentVersion: 3,
      requestedVersion: 1,
      versionMismatch: true,
      uploadState: "uploaded",
      parseState: "ready",
    });
    expect(queries[0]?.sql).toContain("FROM workspaces");
    expect(queries[0]?.values).toEqual([workspaceId, ownerUserId]);
    expect(queries[1]?.sql).toContain("FROM opening_sources");
    expect(queries[1]?.values).toEqual([workspaceId, sourceId]);
  });

  it("reports upload_incomplete and version_unavailable distinctly without reporting deleted", async () => {
    const pendingDb = createMockSql([
      [{ id: workspaceId }],
      [{ id: sourceId, version: 1, upload_state: "pending", parse_state: "not_started" }],
    ]);
    requireScope.mockResolvedValueOnce({
      principal: { userId: ownerUserId, workspaceId, sessionId: "sess-1" },
      scope: { workspaceId, ownerUserId },
      sql: pendingDb.sql,
    });
    const pendingRes = await GET(makeRequest(sourceId, "?version=1"), { params: Promise.resolve({ id: sourceId }) });
    expect(pendingRes.status).toBe(200);
    expect(await pendingRes.json()).toEqual({
      status: "upload_incomplete",
      sourceId,
      currentVersion: 1,
      uploadState: "pending",
    });

    const lagDb = createMockSql([
      [{ id: workspaceId }],
      [{ id: sourceId, version: 1, upload_state: "uploaded", parse_state: "ready" }],
    ]);
    requireScope.mockResolvedValueOnce({
      principal: { userId: ownerUserId, workspaceId, sessionId: "sess-1" },
      scope: { workspaceId, ownerUserId },
      sql: lagDb.sql,
    });
    const lagRes = await GET(makeRequest(sourceId, "?version=4"), { params: Promise.resolve({ id: sourceId }) });
    expect(lagRes.status).toBe(200);
    expect(await lagRes.json()).toEqual({
      status: "version_unavailable",
      sourceId,
      currentVersion: 1,
      requestedVersion: 4,
    });
  });

  it("returns deleted ONLY when a durable workspace deletion tombstone exists in opening_privacy_exclusions", async () => {
    const deletedAt = "2026-11-28T08:30:00.000Z";
    const { sql, queries } = createMockSql([
      [{ id: workspaceId }],
      [],
      [{ id: "40000000-0000-4000-8000-000000000004", asset_deleted_at: deletedAt }],
    ]);
    requireScope.mockResolvedValueOnce({
      principal: { userId: ownerUserId, workspaceId, sessionId: "sess-1" },
      scope: { workspaceId, ownerUserId },
      sql,
    });

    const response = await GET(makeRequest(sourceId, "?version=2"), { params: Promise.resolve({ id: sourceId }) });
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(await response.json()).toEqual({
      status: "deleted",
      sourceId,
      deletedAt,
    });
    expect(queries[2]?.sql).toContain("FROM opening_privacy_exclusions");
    expect(queries[2]?.sql).toContain("asset_deleted_at IS NOT NULL");
    expect(queries[2]?.values).toEqual([workspaceId, sourceId]);
  });

  it("never misreports temporary connector reservations or foreign/unknown sources as deleted", async () => {
    const reservationDb = createMockSql([
      [{ id: workspaceId }],
      [],
      [{ id: makeConnectorReservationId(sourceId), asset_deleted_at: "2026-11-28T08:30:00.000Z" }],
    ]);
    requireScope.mockResolvedValueOnce({
      principal: { userId: ownerUserId, workspaceId, sessionId: "sess-1" },
      scope: { workspaceId, ownerUserId },
      sql: reservationDb.sql,
    });
    const reservationRes = await GET(makeRequest(sourceId), { params: Promise.resolve({ id: sourceId }) });
    expect(reservationRes.status).toBe(200);
    expect(await reservationRes.json()).toEqual({ status: "unavailable", sourceId });

    const foreignDb = createMockSql([
      [{ id: workspaceId }],
      [],
      [],
    ]);
    requireScope.mockResolvedValueOnce({
      principal: { userId: ownerUserId, workspaceId, sessionId: "sess-1" },
      scope: { workspaceId, ownerUserId },
      sql: foreignDb.sql,
    });
    const foreignRes = await GET(makeRequest(sourceId), { params: Promise.resolve({ id: sourceId }) });
    expect(foreignRes.status).toBe(200);
    expect(await foreignRes.json()).toEqual({ status: "unavailable", sourceId });
    for (const query of foreignDb.queries) {
      expect(query.values[0]).toBe(workspaceId);
    }
  });

  it("returns 404 when the workspace does not belong to the authenticated user", async () => {
    const { sql } = createMockSql([[]]);
    requireScope.mockResolvedValueOnce({
      principal: { userId: ownerUserId, workspaceId, sessionId: "sess-1" },
      scope: { workspaceId, ownerUserId },
      sql,
    });
    const response = await GET(makeRequest(sourceId), { params: Promise.resolve({ id: sourceId }) });
    expect(response.status).toBe(404);
    expect(sql).toHaveBeenCalledTimes(1);
  });
});
