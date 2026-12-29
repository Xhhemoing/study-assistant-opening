import crypto from "node:crypto";
import { z } from "zod";
import { requirePrincipal } from "../../../../../features/auth/service";
import { getAuthRuntime } from "../../../../../server/runtime";
import { cookieAuthBaseUrl } from "../../../../../middleware";
import { isAllowedCookieAuthOrigin } from "../../../../../features/opening/access-policy";
import { inspectWorkspaceSprintPass } from "../../../../../features/auth/sprint-pass-redemption";
import { challenges, GAUNTLET_PACK_KEYS, gradeTry, TRY_GAUNTLET_PACKS } from "../../../../../features/opening/public-try/challenges";
import {
  getCohortReportSummary,
  isRegisteredPartnerRef,
  normalizePartnerRef,
  recordCohortAttempt,
  recordCohortCtaClick,
  countTryStage,
} from "../../../../../features/opening/public-try/partner-cohort";

export const runtime = "nodejs";
const headers = { "Cache-Control": "no-store" };

const postSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("visit"), stage: z.enum(["opened", "imported", "registeredPage"]),
    clientKey: z.string().regex(/^[a-z0-9]{8,32}$/) }).strict(),
  z.object({ kind: z.literal("paywall") }).strict(),
  z
    .object({
      kind: z.literal("attempt"),
      ref: z.string().min(2).max(40),
      packId: z.enum(GAUNTLET_PACK_KEYS),
      challengeId: z.string().min(1).max(64),
      step: z.number().int().min(0).max(8),
      reason: z.number().int().min(0).max(5),
      clientKey: z.string().max(48).optional(),
    })
    .strict(),
  z
    .object({
      kind: z.literal("cta_click"),
      ref: z.string().min(2).max(40),
      clientKey: z.string().max(48).optional(),
    })
    .strict(),
]);

function deriveAnonymousVisitorHash(request: Request, clientKey?: string): string {
  if (clientKey && clientKey !== "ephemeral") return crypto.createHash("sha256").update(clientKey).digest("hex").slice(0, 24);
  const cookie = request.headers.get("cookie") ?? "";
  const learnerMatch = /(?:^|;\s*)aistudy_wb_learner=([^;]+)/.exec(cookie)?.[1] ?? "";
  const ip =
    request.headers.get("x-real-ip")?.trim() ??
    request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ??
    "anon";
  const raw = `${learnerMatch}|${clientKey ?? ""}|${ip}`;
  return crypto.createHash("sha256").update(raw).digest("hex").slice(0, 24);
}

export async function GET(request: Request): Promise<Response> {
  const url = new URL(request.url);
  const safeRef = normalizePartnerRef(url.searchParams.get("ref"));
  if (!safeRef) {
    return Response.json({ error: "缺少合法的渠道标识 ref" }, { status: 400, headers });
  }
  return Response.json({ ok: true, summary: getCohortReportSummary(safeRef) }, { headers });
}

export async function POST(request: Request): Promise<Response> {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "请求格式错误" }, { status: 400, headers });
  }
  const parsed = postSchema.safeParse(body);
  if (!parsed.success) {
    return Response.json({ error: "参数校验未通过" }, { status: 400, headers });
  }
  const data = parsed.data;
  if (data.kind === "visit") {
    countTryStage(data.stage, deriveAnonymousVisitorHash(request, data.clientKey));
    return Response.json({ ok: true }, { headers });
  }
  if (data.kind === "paywall") {
    const base = cookieAuthBaseUrl(process.env, new URL(request.url).origin);
    if (!base || !isAllowedCookieAuthOrigin(request.headers.get("origin"), base) || request.headers.get("sec-fetch-site") === "cross-site")
      return Response.json({ ok: false }, { status: 403, headers });
    const runtime = getAuthRuntime();
    const principal = await requirePrincipal(runtime, request).catch(() => null);
    if (!principal) return Response.json({ ok: false }, { status: 401, headers });
    const pass = await inspectWorkspaceSprintPass(runtime.sql, principal.workspaceId);
    if (!pass.hasUnlimitedPass && pass.handwrittenTrialUsed === 3 && pass.handwrittenTrialLimit === 3)
      countTryStage("paywall", principal.workspaceId);
    return Response.json({ ok: true }, { headers });
  }
  const safeRef = normalizePartnerRef(data.ref);
  if (!safeRef || !isRegisteredPartnerRef(safeRef)) {
    return Response.json({ error: "非法或未登记的渠道标识" }, { status: 400, headers });
  }
  const visitorKey = deriveAnonymousVisitorHash(request, data.clientKey);

  if (data.kind === "cta_click") {
    recordCohortCtaClick({ ref: safeRef, visitorKey });
    return Response.json({ ok: true }, { headers });
  }

  const question = challenges.find(c => c.id === data.challengeId);
  if (
    !question ||
    !TRY_GAUNTLET_PACKS[data.packId].challengeIds.some(id => id === question.id) ||
    data.step >= question.steps.length ||
    data.reason >= question.reasons.length
  ) {
    return Response.json({ error: "题目参数超出范围" }, { status: 400, headers });
  }
  const { stepCorrect, reasonCorrect } = gradeTry(question, data.step, data.reason);
  recordCohortAttempt({
    ref: safeRef,
    packId: data.packId,
    challengeId: question.id,
    step: data.step,
    reason: data.reason,
    stepCorrect,
    reasonCorrect,
    visitorKey,
  });
  return Response.json({ ok: true }, { headers });
}
