import { openingRedisEndpoint } from "@aistudy/database";
import Redis from "ioredis";
import { z } from "zod";
import { ApiError, jsonError, mapDomainError } from "../../../../../features/auth/service";
import {
  ANON_SEAL_TICKET_MAX_LENGTH,
  claimAnonSealHighWatermark,
  computeRequestClientBindHash,
  createPostgresAnonSealPersistence,
  type RedisSetNxAdapter,
} from "../../../../../features/opening/public-try/vellum-examples/anon-seal-ticket";
import { readOpeningRawBody } from "../../../../../features/opening/request-body";
import { requireOpeningScope } from "../../../../../features/opening/runtime";
import { assertAuthorized } from "../../../../../lib/authorization";
import { getSealClaimDepsForTests } from "./deps";

const headers = { "Cache-Control": "no-store" };

const sealClaimBodySchema = z
  .object({
    token: z.string().min(1).max(ANON_SEAL_TICKET_MAX_LENGTH),
  })
  .strict();

let sharedSealRedis: Redis | null = null;

function getDefaultRedisAdapter(): RedisSetNxAdapter | null {
  if (process.env.NODE_ENV === "test") return null;
  const rawRedisUrl = process.env.REDIS_URL?.trim();
  if (!rawRedisUrl) {
    if (process.env.NODE_ENV === "production") {
      throw new ApiError(
        "SERVICE_UNAVAILABLE",
        "当前环境未配置共享 Redis，暂不可完成跨实例防重放印章认领。",
        503,
      );
    }
    return null;
  }
  if (!sharedSealRedis) {
    sharedSealRedis = new Redis(openingRedisEndpoint(rawRedisUrl).url, {
      connectTimeout: 2_000,
      commandTimeout: 2_000,
      maxRetriesPerRequest: 1,
    });
    sharedSealRedis.on("error", () => undefined);
  }
  const client = sharedSealRedis;
  return {
    set: (key, value, mode, ttlSeconds, condition) =>
      client.set(key, value, mode, ttlSeconds, condition),
    del: (key) => client.del(key),
  };
}

async function readSealClaimJson(request: Request): Promise<unknown> {
  const bytes = await readOpeningRawBody(request, 16 * 1024);
  try {
    return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  } catch {
    throw new ApiError("VALIDATION", "请提交有效的 UTF-8 JSON。", 400);
  }
}

export async function POST(request: Request): Promise<Response> {
  try {
    const { sql, scope, principal } = await requireOpeningScope(request);
    assertAuthorized(principal, "cards.create", {
      type: "workspace",
      workspaceId: scope.workspaceId,
    });

    const { token } = sealClaimBodySchema.parse(await readSealClaimJson(request));
    const expectedClientBindHash = computeRequestClientBindHash(request);

    const testOverrides = getSealClaimDepsForTests();
    const persistence =
      testOverrides?.persistence ?? createPostgresAnonSealPersistence(sql);
    const redis =
      testOverrides && "redis" in testOverrides
        ? testOverrides.redis
        : getDefaultRedisAdapter();

    const result = await claimAnonSealHighWatermark({
      token,
      scope,
      persistence,
      expectedClientBindHash,
      redis,
    });

    return Response.json(result, {
      status: result.status === "claimed" ? 201 : 200,
      headers,
    });
  } catch (error) {
    return jsonError(mapDomainError(error));
  }
}
