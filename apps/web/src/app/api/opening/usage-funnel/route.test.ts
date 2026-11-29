import { beforeEach, expect, it, vi } from "vitest";
import { ApiError } from "../../../../features/auth/service";
import { GET } from "./route";

const { read, requireScope } = vi.hoisted(() => ({ read: vi.fn(), requireScope: vi.fn() }));
vi.mock("@aistudy/database", async original => ({ ...await original<typeof import("@aistudy/database")>(), readOpeningUsageFunnel: read }));
vi.mock("../../../../features/opening/runtime", () => ({ requireOpeningScope: requireScope }));

const scope = { workspaceId: "workspace", ownerUserId: "owner" };
const sql = {};
const endpoint = "http://x/api/opening/usage-funnel";
const report = { windowDays: 7, sources: { uploaded: 2, ready: 1, failed: 0 } };
beforeEach(() => {
  read.mockReset().mockResolvedValue(report);
  requireScope.mockReset().mockResolvedValue({ scope, sql });
});

it("returns the report with no-store and uses only the authenticated scope", async () => {
  const response = await GET(new Request(`${endpoint}?workspaceId=foreign&ownerUserId=foreign`));
  expect(response.status).toBe(200);
  expect(response.headers.get("cache-control")).toBe("no-store");
  expect(await response.json()).toEqual(report);
  expect(read).toHaveBeenCalledExactlyOnceWith(sql, scope, { days: 7 });
});

it.each(["0", "91", "1.2", "NaN", ""])("returns a no-store 400 for days %j without reading usage", async days => {
  const response = await GET(new Request(`${endpoint}?days=${days}`));
  expect(response.status).toBe(400);
  expect(response.headers.get("cache-control")).toBe("no-store");
  expect(read).not.toHaveBeenCalled();
});

it("returns a no-store 401 without reading usage for an unauthenticated caller", async () => {
  requireScope.mockRejectedValue(new ApiError("UNAUTHENTICATED", "Authentication required", 401));
  const response = await GET(new Request(endpoint));
  expect(response.status).toBe(401);
  expect(response.headers.get("cache-control")).toBe("no-store");
  expect(await response.json()).toMatchObject({ error: { code: "UNAUTHENTICATED" } });
  expect(read).not.toHaveBeenCalled();
});
