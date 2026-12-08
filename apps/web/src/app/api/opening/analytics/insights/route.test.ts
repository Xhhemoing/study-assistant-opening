import { beforeEach, expect, it, vi } from "vitest";
import { ApiError } from "../../../../../features/auth/service";
import { GET } from "./route";

const requireScope = vi.hoisted(() => vi.fn());
vi.mock("../../../../../features/opening/runtime", () => ({ requireOpeningScope: requireScope }));

const url = "http://localhost/api/opening/analytics/insights";
const scope = {
  workspaceId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
  ownerUserId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
};

beforeEach(() => {
  requireScope.mockReset().mockResolvedValue({
    scope,
    sql: async (strings: TemplateStringsArray) => {
      const query = strings.join("");
      if (query.includes("AS active_srs_cards")) return [{ active_srs_cards: 0, breach_count: 0, curve_points: [], at_risk_cards: [] }];
      if (query.includes("AS calendar_28d")) return [{ calendar_28d: [], total_minutes: 0, circadian_buckets: [] }];
      return [];
    },
  });
});

it("serializes an empty authorized workspace with no-store and timezone fallback", async () => {
  const response = await GET(new Request(`${url}?tz=invalid`));
  expect(response.status).toBe(200);
  expect(response.headers.get("Cache-Control")).toBe("no-store");
  await expect(response.json()).resolves.toMatchObject({
    scope: { workspaceId: scope.workspaceId, timeZone: "UTC", courseId: null },
    dualLedger: { status: "insufficient_data" },
    digestionFunnel: { status: "insufficient_data" },
  });
});

it.each([
  ["?courseId=invalid", 400, "VALIDATION"],
  ["?courseId=cccccccc-cccc-4ccc-8ccc-cccccccccccc", 404, "NOT_FOUND"],
])("returns no-store error for %s", async (query, status, code) => {
  const response = await GET(new Request(`${url}${query}`));
  expect(response.status).toBe(status);
  expect(response.headers.get("Cache-Control")).toBe("no-store");
  await expect(response.json()).resolves.toMatchObject({ error: { code } });
});

it("requires authentication", async () => {
  requireScope.mockRejectedValue(new ApiError("UNAUTHENTICATED", "请先登录", 401));
  const response = await GET(new Request(url));
  expect(response.status).toBe(401);
  expect(response.headers.get("Cache-Control")).toBe("no-store");
});
