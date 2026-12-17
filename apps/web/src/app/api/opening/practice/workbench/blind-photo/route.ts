import { transcribeWorkbenchBlindPhoto } from "../../../../../../features/opening/practice/workbench-blind-photo-service";

export const runtime = "nodejs";
const headers = { "Cache-Control": "private, no-store" };

export async function POST(request: Request): Promise<Response> {
  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return Response.json(
      { ok: false, code: "INVALID_IMAGE", message: "请求内容无法读取，请重新选择清晰的手写草稿照片。" },
      { status: 400, headers },
    );
  }
  const result = await transcribeWorkbenchBlindPhoto(request, rawBody);
  return Response.json(result.body, { status: result.status, headers });
}
