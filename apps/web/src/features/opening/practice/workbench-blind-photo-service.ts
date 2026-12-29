import "server-only";

import crypto from "node:crypto";
import { z } from "zod";
import {
  callWorkbenchBlindPhotoGateway,
  type WorkbenchBlindPhotoResult,
} from "../../../../../worker/src/runtime/model-gateway";
import {
  consumeHandwrittenDiagnosisQuota,
  inspectWorkspaceSprintPass,
  readSprintPassChannelMeta,
  releaseHandwrittenDiagnosisQuota,
  type WorkspaceSprintPassStatus,
} from "../../auth/sprint-pass-redemption";
import { tryResolveMath1TutorContext } from "./math1-cloud-service";
import { signWorkbenchState, transcriptFingerprint, verifyWorkbenchState } from "./workbench-session-token";
import { workbenchAccountKey } from "./workbench-ledger-service";

export const blindPhotoRequestSchema = z
  .object({
    photoHash: z.string().trim().min(1).max(128).optional(),
    sessionToken: z.string().min(16).max(16_384).optional(),
    imageDataUrl: z.string().min(32).max(11_500_000),
    subjectHint: z.enum(["math", "cs408"]).optional(),
  })
  .strict();

export type WorkbenchBlindPhotoApiReply =
  | Readonly<{
      ok: true;
      source: "vision_gateway" | "manual_confirm_fallback";
      firstRead?: { image: string; token: string };
      stepBoxes?: WorkbenchBlindPhotoResult["stepBoxes"];
      steps: readonly string[];
      finalAnswer: string;
      uncertainties: readonly string[];
      passStatus: WorkspaceSprintPassStatus;
    }>
  | Readonly<{
      ok: false;
      code: "AUTH_REQUIRED" | "CLIMAX_PAYWALL" | "FIREWALL_CAP" | "INVALID_IMAGE";
      message: string;
      passStatus?: WorkspaceSprintPassStatus;
      checkoutUrl?: string | null;
      contactWechat?: string | null;
    }>;

function parseDataUrlMediaType(dataUrl: string): "image/png" | "image/jpeg" | "image/webp" | null {
  if (dataUrl.startsWith("data:image/png;base64,")) return "image/png";
  if (dataUrl.startsWith("data:image/jpeg;base64,")) return "image/jpeg";
  if (dataUrl.startsWith("data:image/webp;base64,")) return "image/webp";
  return null;
}

export function computeServerImageDigest(imageDataUrl: string): string {
  return crypto.createHash("sha256").update(imageDataUrl).digest("hex").slice(0, 32);
}

type CachedVisionPayload = Readonly<{
  stepBoxes?: WorkbenchBlindPhotoResult["stepBoxes"];
  steps: readonly string[];
  finalAnswer: string;
  uncertainties: readonly string[];
}>;

const completedCache = new Map<string, CachedVisionPayload>();
const inFlightByPhoto = new Map<string, Promise<{ status: number; body: WorkbenchBlindPhotoApiReply }>>();

function rememberCompleted(cacheKey: string, value: CachedVisionPayload) {
  if (completedCache.size >= 128) {
    const oldest = completedCache.keys().next().value;
    if (oldest) completedCache.delete(oldest);
  }
  completedCache.set(cacheKey, value);
}

export function clearBlindPhotoCacheForTests(): void {
  completedCache.clear();
  inFlightByPhoto.clear();
}

export interface BlindPhotoServiceDeps {
  resolveContext?: typeof tryResolveMath1TutorContext;
  consumeQuota?: typeof consumeHandwrittenDiagnosisQuota;
  releaseQuota?: typeof releaseHandwrittenDiagnosisQuota;
  inspectPass?: typeof inspectWorkspaceSprintPass;
  callGateway?: typeof callWorkbenchBlindPhotoGateway;
}

export async function transcribeWorkbenchBlindPhoto(
  request: Request,
  rawBody: unknown,
  deps: BlindPhotoServiceDeps = {},
): Promise<{ status: number; body: WorkbenchBlindPhotoApiReply }> {
  const parsed = blindPhotoRequestSchema.safeParse(rawBody);
  if (!parsed.success) {
    return {
      status: 400,
      body: { ok: false, code: "INVALID_IMAGE", message: "草稿图片格式无法读取，请重新选择清晰的 JPG、PNG 或 WebP 照片。" },
    };
  }
  const mediaType = parseDataUrlMediaType(parsed.data.imageDataUrl);
  if (!mediaType) {
    return {
      status: 400,
      body: { ok: false, code: "INVALID_IMAGE", message: "暂只支持 JPG、PNG 或 WebP 手写草稿照片。" },
    };
  }

  const resolveContext = deps.resolveContext ?? tryResolveMath1TutorContext;
  const ctx = await resolveContext(request);
  if (!ctx.sql || !ctx.scope) {
    const channel = readSprintPassChannelMeta();
    return {
      status: 401,
      body: {
        ok: false,
        code: "AUTH_REQUIRED",
        message: "凭激活码注册或登录后，即可免费体验 3 次本人手写草稿无答案盲认与错步定位。",
        ...channel,
      },
    };
  }

  const sql = ctx.sql;
  const scope = ctx.scope;
  const expected = request.headers.get("x-opening-session-namespace");
  if (expected !== null && expected !== `${scope.ownerUserId}:${scope.workspaceId}`) {
    return { status: 401, body: { ok: false, code: "AUTH_REQUIRED", message: "账号已切换，请回到原账号后再上传。" } };
  }
  // Keep the problem and the answer key out of the vision request.
  let session: ReturnType<typeof verifyWorkbenchState> | undefined;
  if (parsed.data.sessionToken) {
    try {
      session = verifyWorkbenchState(parsed.data.sessionToken);
      if (session.ledgerOwner !== workbenchAccountKey(scope)) {
        return { status: 401, body: { ok: false, code: "AUTH_REQUIRED", message: "请用打开这道题的账号重新进入。" } };
      }
    }
    catch {
      return { status: 400, body: { ok: false, code: "INVALID_IMAGE", message: "本题已过期，请重新打开题目后拍照。" } };
    }
  }
  // Server-authoritative SHA-256 over image bytes prevents client photoHash spoofing across distinct photos!
  const serverDigest = computeServerImageDigest(parsed.data.imageDataUrl);
  const dedupKey = `${scope.workspaceId}:${serverDigest}:${parsed.data.subjectHint ?? "math"}`;

  const cached = completedCache.get(dedupKey);
  if (cached) {
    const inspectPass = deps.inspectPass ?? inspectWorkspaceSprintPass;
    const passStatus = await inspectPass(sql, scope.workspaceId);
    return {
      status: 200,
      body: { ok: true, source: "vision_gateway", ...cached, passStatus },
    };
  }

  const existingFlight = inFlightByPhoto.get(dedupKey);
  if (existingFlight) {
    const result = await existingFlight;
    return result.body.ok ? { ...result, body: { ...result.body, firstRead: undefined } } : result;
  }

  const taskPromise = (async (): Promise<{ status: number; body: WorkbenchBlindPhotoApiReply }> => {
    const consumeQuota = deps.consumeQuota ?? consumeHandwrittenDiagnosisQuota;
    const releaseQuota = deps.releaseQuota ?? releaseHandwrittenDiagnosisQuota;
    const quota = await consumeQuota(sql, scope.workspaceId, serverDigest);
    if (!quota.allowed) {
      return {
        status: 402,
        body: {
          ok: false,
          code: "CLIMAX_PAYWALL",
          message: `前 ${quota.status.handwrittenTrialLimit} 次免费手写草稿盲认排错已用完，激活冲刺卡密或分享反差体检单即可继续。`,
          passStatus: quota.status,
          checkoutUrl: quota.status.checkoutUrl,
          contactWechat: quota.status.contactWechat,
        },
      };
    }

    const callGateway = deps.callGateway ?? callWorkbenchBlindPhotoGateway;
    let gatewayRes: WorkbenchBlindPhotoResult;
    try {
      gatewayRes = await callGateway({
        sql,
        scope,
        operationId: `wb-blind-photo:${scope.workspaceId}:${serverDigest}`,
        imageDataUrl: parsed.data.imageDataUrl,
        mediaType,
        subjectHint: parsed.data.subjectHint,
      });
    } catch (err) {
      if (quota.newlyReserved) {
        await releaseQuota(sql, scope.workspaceId, serverDigest).catch(() => undefined);
      }
      throw err;
    }

    const succeeded =
      gatewayRes.source === "vision_gateway" &&
      (gatewayRes.steps.length > 0 || gatewayRes.finalAnswer.length > 0);

    let passStatus = quota.status;
    if (!succeeded && quota.newlyReserved) {
      // Report the balance after releasing this reservation. Other photos may
      // have completed concurrently, so the pre-release count is stale.
      await releaseQuota(sql, scope.workspaceId, serverDigest);
      passStatus = await (deps.inspectPass ?? inspectWorkspaceSprintPass)(sql, scope.workspaceId);
    }

    if (gatewayRes.blockedReason === "monthly_firewall" || gatewayRes.blockedReason === "daily_budget") {
      return {
        status: 429,
        body: {
          ok: false,
          code: "FIREWALL_CAP",
          message: "当前周期视觉盲认额度已达上限，可在冲刺卡面板续期或直接在照片下方填写关键步骤。",
          passStatus,
          checkoutUrl: passStatus.checkoutUrl,
          contactWechat: passStatus.contactWechat,
        },
      };
    }

    if (succeeded) {
      const payload: CachedVisionPayload = {
        stepBoxes: gatewayRes.stepBoxes,
        steps: gatewayRes.steps,
        finalAnswer: gatewayRes.finalAnswer,
        uncertainties: gatewayRes.uncertainties,
      };
      rememberCompleted(dedupKey, payload);
      const firstRead = session && (quota.newlyReserved || quota.status.hasUnlimitedPass) && session.sessionId && !session.hasSubmitted &&
        !session.blindTranscript && session.verifiedByRules && !session.librarySpoilerRevealed &&
        !session.helpReleases.length && session.unlockedHint === 0 && session.subject.startsWith("math_") &&
        payload.steps.length && payload.finalAnswer && !payload.uncertainties.length
        ? { image: serverDigest, token: signWorkbenchState({ ...session,
          blindTranscript: transcriptFingerprint(scope.workspaceId, serverDigest, payload.steps, payload.finalAnswer) }) }
        : undefined;
      return {
        status: 200,
        body: {
          ok: true,
          source: "vision_gateway",
          firstRead,
          ...payload,
          passStatus,
        },
      };
    }

    return {
      status: 200,
      body: {
        ok: true,
        source: "manual_confirm_fallback",
        steps: [],
        finalAnswer: "",
        uncertainties: ["当前未检出自动视觉转写结果，请直接在照片下方填写关键化简步后做规则排错。"],
        passStatus,
      },
    };
  })();

  inFlightByPhoto.set(dedupKey, taskPromise);
  try {
    return await taskPromise;
  } finally {
    inFlightByPhoto.delete(dedupKey);
  }
}
