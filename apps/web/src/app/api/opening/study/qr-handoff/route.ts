import { z } from "zod";
import { jsonError, mapDomainError } from "../../../../../features/auth/service";
import { requireOpeningScope } from "../../../../../features/opening/runtime";
import {
  issueStudyQrHandoff,
  pollStudyQrHandoff,
} from "../../../../../features/opening/study-session/study-qr-handoff-service";

const headers = { "Cache-Control": "private, no-store" };

const issueBodySchema = z
  .object({
    attemptId: z.string().min(1).max(120).optional(),
    revision: z.number().int().nonnegative().optional(),
  })
  .strict();

export async function POST(request: Request): Promise<Response> {
  try {
    const { scope } = await requireOpeningScope(request);
    const rawBody: unknown = await request.json().catch(() => ({}));
    const parsed = issueBodySchema.safeParse(rawBody ?? {});
    if (!parsed.success) {
      return Response.json({ error: "无法创建手机拍草稿连接，请重试。" }, { status: 400, headers });
    }
    return Response.json(issueStudyQrHandoff(scope, parsed.data), { status: 201, headers });
  } catch (error) {
    return jsonError(mapDomainError(error));
  }
}

export async function GET(request: Request): Promise<Response> {
  try {
    const { scope } = await requireOpeningScope(request);
    const url = new URL(request.url);
    const token = url.searchParams.get("token") ?? "";
    const readToken = request.headers.get("x-qr-read-token") ?? undefined;
    const expectedAttemptId = url.searchParams.get("attemptId") ?? undefined;
    const revRaw = url.searchParams.get("revision");
    const expectedRevision = revRaw !== null && /^\d+$/.test(revRaw) ? Number(revRaw) : undefined;
    return Response.json(
      pollStudyQrHandoff(scope, { token, readToken, expectedAttemptId, expectedRevision }),
      { status: 200, headers },
    );
  } catch (error) {
    return jsonError(mapDomainError(error));
  }
}
