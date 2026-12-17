import "server-only";

import crypto from "node:crypto";
import { z } from "zod";
import {
  callWorkbenchBlindPhotoGateway,
  type WorkbenchBlindPhotoResult,
} from "../../../../../worker/src/runtime/model-gateway";
import {
  consumeHandwrittenDiagnosisQuota,
  readSprintPassChannelMeta,
  type WorkspaceSprintPassStatus,
} from "../../auth/sprint-pass-redemption";
import { tryResolveMath1TutorContext } from "./math1-cloud-service";

export const blindPhotoRequestSchema = z
  .object({
    photoHash: z.string().trim().min(4).max(128),
    imageDataUrl: z.string().min(32).max(11_500_000),
    subjectHint: z.enum(["math", "cs408"]).optional(),
  })
  .strict();

export type WorkbenchBlindPhotoApiReply =
  | Readonly<{
      ok: true;
      source: "vision_gateway" | "manual_confirm_fallback";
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

export interface BlindPhotoServiceDeps {
  resolveContext?: typeof tryResolveMath1TutorContext;
  consumeQuota?: typeof consumeHandwrittenDiagnosisQuota;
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

  const consumeQuota = deps.consumeQuota ?? consumeHandwrittenDiagnosisQuota;
  const quota = await consumeQuota(ctx.sql, ctx.scope.workspaceId, parsed.data.photoHash);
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
  const gatewayRes: WorkbenchBlindPhotoResult = await callGateway({
    sql: ctx.sql,
    scope: ctx.scope,
    operationId: `wb-blind-photo:${parsed.data.photoHash}:${crypto.randomUUID()}`,
    imageDataUrl: parsed.data.imageDataUrl,
    mediaType,
    subjectHint: parsed.data.subjectHint,
  });

  if (gatewayRes.blockedReason === "monthly_firewall" || gatewayRes.blockedReason === "daily_budget") {
    return {
      status: 429,
      body: {
        ok: false,
        code: "FIREWALL_CAP",
        message: "当前周期视觉盲认额度已达上限，可在冲刺卡面板续期或直接在照片下方填写关键步骤。",
        passStatus: quota.status,
        checkoutUrl: quota.status.checkoutUrl,
        contactWechat: quota.status.contactWechat,
      },
    };
  }

  if (gatewayRes.source === "vision_gateway" && (gatewayRes.steps.length > 0 || gatewayRes.finalAnswer.length > 0)) {
    return {
      status: 200,
      body: {
        ok: true,
        source: "vision_gateway",
        steps: gatewayRes.steps,
        finalAnswer: gatewayRes.finalAnswer,
        uncertainties: gatewayRes.uncertainties,
        passStatus: quota.status,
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
      passStatus: quota.status,
    },
  };
}
