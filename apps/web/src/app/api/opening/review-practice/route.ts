import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { jsonError, mapDomainError } from "../../../../features/auth/service";
import { readOpeningJsonBody } from "../../../../features/opening/request-body";
import { requireOpeningScope } from "../../../../features/opening/runtime";
import {
  getServerReviewPracticeCase,
  listPublicReviewPracticeCases,
  type ReviewPracticeStage,
} from "../../../../features/opening/server/review-practice-cases";
import {
  evaluateReviewPracticeSubmission,
  readSharedFirstCoreMs,
  recordSharedFirstCoreMs,
  ReviewPracticeGateUnavailableError,
  type ReviewPracticeGateScope,
} from "../../../../features/opening/server/review-practice-score";

const MAX_REVIEW_SUBMISSION_BYTES = 32_768;
const FOLLOWUP_GATE_COOKIE_NAME = "aistudy_review_practice_gate";
const FOLLOWUP_GATE_COOKIE_VERSION = "v1";
const FOLLOWUP_UNLOCK_DELAY_MS = 7 * 24 * 60 * 60 * 1000;
const FOLLOWUP_GATE_COOKIE_MAX_AGE_SECONDS = 31_536_000;
const MAX_CLOCK_SKEW_MS = 60_000;
const MIN_AUTH_SECRET_LENGTH = 16;

type GateScope = ReviewPracticeGateScope;

type FollowupGateState = {
  unlocked: boolean;
  unlockAt: string | null;
  serverNowMs: number;
};

async function resolveEarliestFirstCoreAtMs(
  request: Request,
  scope: GateScope,
  nowMs: number,
  secret: Buffer,
): Promise<{ earliestMs: number | null; cookieFirstCoreMs: number | null }> {
  const cookieFirstCoreMs = readVerifiedFirstCoreCompletedAtMs(request, scope, nowMs, secret);
  const earliestMs = await readSharedFirstCoreMs(scope, cookieFirstCoreMs);
  return { earliestMs, cookieFirstCoreMs };
}

let devFallbackGateSecret: Buffer | null = null;

function resolveGateSecret(): Buffer {
  const configured = process.env.AUTH_SECRET?.trim();
  if (configured && configured.length >= MIN_AUTH_SECRET_LENGTH) {
    return createHmac("sha256", configured)
      .update("aistudy:review-practice-followup-gate:v1")
      .digest();
  }
  if (process.env.NODE_ENV === "production") {
    throw new Error("AUTH_SECRET is required to sign the review practice followup gate.");
  }
  if (!devFallbackGateSecret) {
    devFallbackGateSecret = randomBytes(32);
  }
  return devFallbackGateSecret;
}

function signGateTimestamp(secret: Buffer, scope: GateScope, firstCoreCompletedAtMs: number): string {
  const payload = `${FOLLOWUP_GATE_COOKIE_VERSION}:${scope.workspaceId}:${scope.ownerUserId}:${firstCoreCompletedAtMs}`;
  return createHmac("sha256", secret).update(payload).digest("hex");
}

function readCookieValue(cookieHeader: string | null, name: string): string | null {
  if (!cookieHeader) return null;
  for (const part of cookieHeader.split(";")) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    const eqIndex = trimmed.indexOf("=");
    if (eqIndex <= 0) continue;
    if (trimmed.slice(0, eqIndex).trim() === name) {
      return trimmed.slice(eqIndex + 1).trim();
    }
  }
  return null;
}

function readVerifiedFirstCoreCompletedAtMs(
  request: Request,
  scope: GateScope,
  nowMs: number,
  secret: Buffer,
): number | null {
  const raw = readCookieValue(request.headers.get("cookie"), FOLLOWUP_GATE_COOKIE_NAME);
  if (!raw) return null;

  const segments = raw.split(".");
  if (segments.length !== 3) return null;
  const [version, timestampStr, sigHex] = segments;
  if (version !== FOLLOWUP_GATE_COOKIE_VERSION) return null;
  if (!timestampStr || !/^\d+$/.test(timestampStr)) return null;
  if (!sigHex || !/^[0-9a-f]{64}$/.test(sigHex)) return null;

  const timestampMs = Number(timestampStr);
  if (!Number.isSafeInteger(timestampMs) || timestampMs <= 0 || timestampMs > nowMs + MAX_CLOCK_SKEW_MS) {
    return null;
  }

  const expectedHex = signGateTimestamp(secret, scope, timestampMs);
  const actualBuf = Buffer.from(sigHex, "hex");
  const expectedBuf = Buffer.from(expectedHex, "hex");
  if (actualBuf.length !== expectedBuf.length || !timingSafeEqual(actualBuf, expectedBuf)) {
    return null;
  }

  return timestampMs;
}

function computeFollowupGate(firstCoreCompletedAtMs: number | null, nowMs: number): FollowupGateState {
  if (firstCoreCompletedAtMs === null) {
    return { unlocked: false, unlockAt: null, serverNowMs: nowMs };
  }
  const unlockAtMs = firstCoreCompletedAtMs + FOLLOWUP_UNLOCK_DELAY_MS;
  return {
    unlocked: nowMs - firstCoreCompletedAtMs >= FOLLOWUP_UNLOCK_DELAY_MS,
    unlockAt: new Date(unlockAtMs).toISOString(),
    serverNowMs: nowMs,
  };
}

function buildGateCookieHeader(
  scope: GateScope,
  firstCoreCompletedAtMs: number,
  secret: Buffer,
  secure: boolean,
): string {
  const sigHex = signGateTimestamp(secret, scope, firstCoreCompletedAtMs);
  const value = `${FOLLOWUP_GATE_COOKIE_VERSION}.${firstCoreCompletedAtMs}.${sigHex}`;
  const parts = [
    `${FOLLOWUP_GATE_COOKIE_NAME}=${value}`,
    "HttpOnly",
    "Path=/api/opening/review-practice",
    "SameSite=Lax",
    `Max-Age=${FOLLOWUP_GATE_COOKIE_MAX_AGE_SECONDS}`,
  ];
  if (secure) {
    parts.push("Secure");
  }
  return parts.join("; ");
}

const reviewStageSchema = z.enum(["core", "followup"]);

const reviewClaimDecisionSchema = z
  .object({
    claimId: z.string().trim().min(1).max(64),
    verdict: z.enum(["supported", "contradicted", "insufficient"]),
    action: z.enum(["keep", "revise", "accept_both", "abstain"]),
    selectedSourceIds: z.array(z.string().trim().min(1).max(64)).max(20),
  })
  .strict();

const reviewPracticeSubmitSchema = z
  .object({
    caseId: z.string().trim().min(1).max(64),
    elapsedMs: z.number().finite().min(0).max(86_400_000),
    decisions: z.array(reviewClaimDecisionSchema).min(1).max(30),
  })
  .strict();

function withPrivateNoStore(response: Response): Response {
  response.headers.set("Cache-Control", "private, no-store");
  return response;
}

function validationError(message: string): Response {
  return withPrivateNoStore(
    Response.json({ error: { code: "VALIDATION", message } }, { status: 400 }),
  );
}

function followupLockedError(message: string, followupGate: FollowupGateState): Response {
  return withPrivateNoStore(
    Response.json(
      { error: { code: "FOLLOWUP_LOCKED", message }, followupGate },
      { status: 403 },
    ),
  );
}

function mapRouteError(error: unknown): Response {
  if (error instanceof ReviewPracticeGateUnavailableError) {
    return withPrivateNoStore(
      Response.json(
        {
          error: {
            code: "SERVICE_UNAVAILABLE",
            message: "审校练习复测状态服务暂时不可用，请稍后重试。",
          },
        },
        { status: 503 },
      ),
    );
  }
  return withPrivateNoStore(jsonError(mapDomainError(error)));
}

export async function GET(request: Request): Promise<Response> {
  try {
    const auth = await requireOpeningScope(request);

    const url = new URL(request.url);
    for (const key of url.searchParams.keys()) {
      if (key !== "stage") {
        return validationError("包含不支持的查询参数，仅支持 stage 参数。");
      }
    }

    const stageValues = url.searchParams.getAll("stage");
    if (stageValues.length > 1) {
      return validationError("练习阶段参数不能重复传入。");
    }

    let stage: ReviewPracticeStage | undefined;
    if (stageValues.length === 1) {
      const parsedStage = reviewStageSchema.safeParse(stageValues[0]);
      if (!parsedStage.success) {
        return validationError("练习阶段参数无效，仅支持 core 或 followup。");
      }
      stage = parsedStage.data;
    }

    const nowMs = Date.now();
    const secret = resolveGateSecret();
    const { earliestMs: firstCoreCompletedAtMs, cookieFirstCoreMs } =
      await resolveEarliestFirstCoreAtMs(request, auth.scope, nowMs, secret);
    const followupGate = computeFollowupGate(firstCoreCompletedAtMs, nowMs);

    const healCookieHeader =
      firstCoreCompletedAtMs !== null
      && cookieFirstCoreMs !== null
      && firstCoreCompletedAtMs < cookieFirstCoreMs
        ? buildGateCookieHeader(
            auth.scope,
            firstCoreCompletedAtMs,
            secret,
            Boolean(auth.runtime?.sessionCookieSecure),
          )
        : null;

    if (stage === "followup" && !followupGate.unlocked) {
      const lockedResponse = followupLockedError(
        "完成任一核心练习满 7 天后方可开启隔周陌生材料复测。",
        followupGate,
      );
      if (healCookieHeader) {
        lockedResponse.headers.set("Set-Cookie", healCookieHeader);
      }
      return lockedResponse;
    }

    const effectiveStage = stage ?? (followupGate.unlocked ? undefined : "core");
    const response = withPrivateNoStore(
      Response.json(
        {
          cases: listPublicReviewPracticeCases(effectiveStage),
          followupGate,
        },
        { status: 200 },
      ),
    );
    if (healCookieHeader) {
      response.headers.set("Set-Cookie", healCookieHeader);
    }
    return response;
  } catch (error) {
    return mapRouteError(error);
  }
}

export async function POST(request: Request): Promise<Response> {
  try {
    const auth = await requireOpeningScope(request);

    let rawBody: unknown;
    try {
      rawBody = await readOpeningJsonBody(request, MAX_REVIEW_SUBMISSION_BYTES);
    } catch (error) {
      if (error instanceof SyntaxError) {
        return validationError("请求体不是有效的 JSON。");
      }
      throw error;
    }

    const parsed = reviewPracticeSubmitSchema.safeParse(rawBody);
    if (!parsed.success) {
      return validationError("审校练习提交参数格式不正确。");
    }

    const serverCase = getServerReviewPracticeCase(parsed.data.caseId);
    if (!serverCase) {
      return withPrivateNoStore(
        Response.json(
          { error: { code: "NOT_FOUND", message: "未找到对应的审校练习稿件。" } },
          { status: 404 },
        ),
      );
    }

    const nowMs = Date.now();
    const secret = resolveGateSecret();
    const { earliestMs: existingFirstCoreAtMs, cookieFirstCoreMs } =
      await resolveEarliestFirstCoreAtMs(request, auth.scope, nowMs, secret);
    const currentGate = computeFollowupGate(existingFirstCoreAtMs, nowMs);

    if (serverCase.stage === "followup" && !currentGate.unlocked) {
      const lockedResponse = followupLockedError("隔周陌生材料复测尚未到解锁时间。", currentGate);
      if (
        existingFirstCoreAtMs !== null
        && cookieFirstCoreMs !== null
        && existingFirstCoreAtMs < cookieFirstCoreMs
      ) {
        lockedResponse.headers.set(
          "Set-Cookie",
          buildGateCookieHeader(
            auth.scope,
            existingFirstCoreAtMs,
            secret,
            Boolean(auth.runtime?.sessionCookieSecure),
          ),
        );
      }
      return lockedResponse;
    }

    const expectedClaimIds = new Set(serverCase.claims.map((claim) => claim.claimId));
    const validSourceIds = new Set(serverCase.sources.map((source) => source.sourceId));
    const seenClaimIds = new Set<string>();

    for (const decision of parsed.data.decisions) {
      if (!expectedClaimIds.has(decision.claimId)) {
        return validationError("提交包含不属于本篇练习稿件的断言。");
      }
      if (seenClaimIds.has(decision.claimId)) {
        return validationError("同一条断言不能重复提交多次判定。");
      }
      seenClaimIds.add(decision.claimId);

      for (const sourceId of decision.selectedSourceIds) {
        if (!validSourceIds.has(sourceId)) {
          return validationError("提交包含不属于本篇练习稿件的资料引用。");
        }
      }
    }

    if (seenClaimIds.size !== expectedClaimIds.size) {
      return validationError("请完成本篇稿件的全部断言判定后再提交。");
    }

    const evaluation = evaluateReviewPracticeSubmission(serverCase, parsed.data, new Date(nowMs));
    let responseGate = currentGate;
    let setCookieHeader: string | null = null;

    if (serverCase.stage === "core") {
      const nextFirstCoreAtMs = await recordSharedFirstCoreMs(
        auth.scope,
        existingFirstCoreAtMs !== null ? Math.min(existingFirstCoreAtMs, nowMs) : nowMs,
      );
      responseGate = computeFollowupGate(nextFirstCoreAtMs, nowMs);
      setCookieHeader = buildGateCookieHeader(
        auth.scope,
        nextFirstCoreAtMs,
        secret,
        Boolean(auth.runtime?.sessionCookieSecure),
      );
    } else if (
      existingFirstCoreAtMs !== null
      && cookieFirstCoreMs !== null
      && existingFirstCoreAtMs < cookieFirstCoreMs
    ) {
      setCookieHeader = buildGateCookieHeader(
        auth.scope,
        existingFirstCoreAtMs,
        secret,
        Boolean(auth.runtime?.sessionCookieSecure),
      );
    }

    const response = withPrivateNoStore(
      Response.json({ ...evaluation, followupGate: responseGate }, { status: 200 }),
    );
    if (setCookieHeader) {
      response.headers.set("Set-Cookie", setCookieHeader);
    }
    return response;
  } catch (error) {
    return mapRouteError(error);
  }
}
