import { beforeEach, describe, expect, it, vi } from "vitest";

const { requireScope, assertAuthorized, boundWorkspaceId, mapDomainError, jsonError } = vi.hoisted(() => ({
  requireScope: vi.fn(),
  assertAuthorized: vi.fn(),
  boundWorkspaceId: vi.fn(),
  mapDomainError: vi.fn(),
  jsonError: vi.fn(),
}));

vi.mock("../../../../../../features/opening/runtime", () => ({
  requireOpeningScope: requireScope,
}));

vi.mock("../../../../../../lib/authorization", () => ({
  assertAuthorized,
  boundWorkspaceId,
}));

vi.mock("../../../../../../features/auth/service", () => ({
  ApiError: class ApiError extends Error {
    code: string;
    status: number;
    constructor(code: string, message: string, status: number) {
      super(message);
      this.code = code;
      this.status = status;
    }
  },
  mapDomainError,
  jsonError,
}));

import { GET } from "./route";

const SOURCE_ID = "10000000-0000-4000-8000-000000000001";
const WORKSPACE_ID = "20000000-0000-4000-8000-000000000002";
const USER_ID = "30000000-0000-4000-8000-000000000003";

function makeSqlStub(responses: Array<unknown[]>) {
  let idx = 0;
  return vi.fn(async () => responses[idx++] ?? []);
}

const makeRequest = (query = "") =>
  new Request(`http://local.test/api/opening/sources/${SOURCE_ID}/icebreaker${query}`);
const context = { params: Promise.resolve({ id: SOURCE_ID }) };

beforeEach(() => {
  vi.clearAllMocks();
  boundWorkspaceId.mockReturnValue(WORKSPACE_ID);
  mapDomainError.mockImplementation((err: unknown) => {
    const status = (err as { status?: number })?.status ?? 500;
    return { status, message: (err as Error)?.message ?? "error" };
  });
  jsonError.mockImplementation((mapped: { status: number; message?: string }) =>
    Response.json({ error: mapped.message ?? "error" }, { status: mapped.status }),
  );
});

describe("GET /api/opening/sources/[id]/icebreaker", () => {
  it("returns pending while pages 1-3 are still parsing", async () => {
    const sql = makeSqlStub([
      [{ id: SOURCE_ID, version: 1, upload_state: "uploaded", parse_state: "running" }],
      [], // agent_runs lookup
      [], // chunks lookup
    ]);
    requireScope.mockResolvedValue({
      principal: { userId: USER_ID },
      scope: { workspaceId: WORKSPACE_ID, ownerUserId: USER_ID },
      sql,
    });

    const response = await GET(makeRequest("?version=1"), context);
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(await response.json()).toEqual({
      sourceId: SOURCE_ID,
      sourceVersion: 1,
      status: "pending",
      symbols: [],
      starterBlindCard: null,
    });
  });

  it("returns skipped when a ready scan PDF has zero extracted text characters", async () => {
    const sql = makeSqlStub([
      [{ id: SOURCE_ID, version: 0, upload_state: "uploaded", parse_state: "ready" }],
      [], // agent_runs lookup
      [{ id: "c1", page: 1, text: "   \n  " }],
    ]);
    requireScope.mockResolvedValue({
      principal: { userId: USER_ID },
      scope: { workspaceId: WORKSPACE_ID, ownerUserId: USER_ID },
      sql,
    });

    const response = await GET(makeRequest(), context);
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      sourceId: SOURCE_ID,
      sourceVersion: 0,
      status: "skipped",
      symbols: [],
      starterBlindCard: null,
    });
  });

  it("returns ready with <=3 SymbolPerspectiveAnchors and 1 starter blind card from pages 1-3", async () => {
    const sql = makeSqlStub([
      [{ id: SOURCE_ID, version: 2, upload_state: "uploaded", parse_state: "ready" }],
      [], // agent_runs lookup
      [
        {
          id: "c1",
          page: 1,
          text: "其中 α 表示缩放步长，令 λ 表示正则化系数。",
        },
        {
          id: "c2",
          page: 2,
          text: "where d_k denotes the dimension of keys in scaled dot-product attention.",
        },
      ],
    ]);
    requireScope.mockResolvedValue({
      principal: { userId: USER_ID },
      scope: { workspaceId: WORKSPACE_ID, ownerUserId: USER_ID },
      sql,
    });

    const response = await GET(makeRequest("?version=2"), context);
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    const body = await response.json();
    expect(body.status).toBe("ready");
    expect(body.symbols.length).toBeGreaterThanOrEqual(1);
    expect(body.symbols.length).toBeLessThanOrEqual(3);
    expect(body.starterBlindCard).not.toBeNull();
    expect(body.starterBlindCard.prompt.length).toBeGreaterThan(0);
  });

  it("returns 404 when source does not exist in workspace scope", async () => {
    const sql = makeSqlStub([[]]);
    requireScope.mockResolvedValue({
      principal: { userId: USER_ID },
      scope: { workspaceId: WORKSPACE_ID, ownerUserId: USER_ID },
      sql,
    });

    const response = await GET(makeRequest(), context);
    expect(response.status).toBe(404);
  });
});
