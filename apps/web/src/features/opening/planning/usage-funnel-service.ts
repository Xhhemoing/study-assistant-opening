import "server-only";
import type { Sql } from "postgres";
import { loopMetricsQuerySchema, type Scope } from "@aistudy/contracts";
import { readOpeningUsageFunnel } from "@aistudy/database";

export async function getOpeningUsageFunnel(sql: Sql, scope: Scope, days: unknown) {
  const parsed = loopMetricsQuerySchema.parse({ days });
  return readOpeningUsageFunnel(sql, scope, parsed);
}
