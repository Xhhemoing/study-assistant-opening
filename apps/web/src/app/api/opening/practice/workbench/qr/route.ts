import { z } from "zod";
import {
  commitQrUploadImage,
  inspectQrUploadTicket,
  issueQrUploadTicket,
} from "../../../../../../features/opening/practice/qr-upload-service";

const headers = { "Cache-Control": "no-store" };

const issueSchema = z
  .object({
    attemptId: z.string().min(1).max(120),
    revision: z.number().int().nonnegative(),
  })
  .strict();

const commitSchema = z
  .object({
    token: z.string().min(12).max(120),
    uploadRequestId: z.string().min(4).max(120),
    imageDataUrl: z.string().min(16).max(1_000_000),
    imageWidth: z.number().int().min(16).max(8000),
    imageHeight: z.number().int().min(16).max(8000),
  })
  .strict();

export async function GET(request: Request): Promise<Response> {
  const url = new URL(request.url);
  const token = url.searchParams.get("token");
  if (!token) {
    return Response.json({ status: "expired" }, { status: 200, headers });
  }
  const readToken = request.headers.get("x-qr-read-token") ?? url.searchParams.get("readToken") ?? undefined;
  const expectedAttemptId = url.searchParams.get("attemptId") ?? undefined;
  const revRaw = url.searchParams.get("revision");
  const expectedRevision = revRaw !== null && /^\d+$/.test(revRaw) ? Number(revRaw) : undefined;
  return Response.json(
    inspectQrUploadTicket({ token, readToken, expectedAttemptId, expectedRevision }),
    { status: 200, headers },
  );
}

export async function POST(request: Request): Promise<Response> {
  try {
    const parsed = issueSchema.parse((await request.json()) as unknown);
    return Response.json(issueQrUploadTicket(parsed), { status: 201, headers });
  } catch {
    return Response.json({ error: "无法创建传图二维码，请重试。" }, { status: 400, headers });
  }
}

export async function PUT(request: Request): Promise<Response> {
  try {
    const parsed = commitSchema.parse((await request.json()) as unknown);
    const status = commitQrUploadImage(parsed);
    return Response.json(status, { status: status.status === "ready" ? 200 : 409, headers });
  } catch {
    return Response.json({ error: "草稿图片格式不支持或超出大小限制。" }, { status: 400, headers });
  }
}
