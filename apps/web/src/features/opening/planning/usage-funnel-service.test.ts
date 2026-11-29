import type { Sql } from "postgres";
import { beforeEach, expect, it, vi } from "vitest";
import { getOpeningUsageFunnel } from "./usage-funnel-service";

const { read } = vi.hoisted(() => ({ read: vi.fn() }));
vi.mock("@aistudy/database", () => ({ readOpeningUsageFunnel: read }));

const scope = { workspaceId: "workspace", ownerUserId: "owner" };
const sql = {} as Sql;
beforeEach(() => read.mockReset());

it.each([[undefined, 7], ["1", 1], ["90", 90]])("normalizes days %j and forwards the scoped report", async (input, days) => {
  const report = { windowDays: days };
  read.mockResolvedValue(report);
  await expect(getOpeningUsageFunnel(sql, scope, input)).resolves.toEqual(report);
  expect(read).toHaveBeenCalledExactlyOnceWith(sql, scope, { days });
});

it("rejects fractional days before calling the repository", async () => {
  await expect(getOpeningUsageFunnel(sql, scope, "1.5")).rejects.toMatchObject({ name: "ZodError" });
  expect(read).not.toHaveBeenCalled();
});
