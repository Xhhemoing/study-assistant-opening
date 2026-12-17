import { isAllowedCookieAuthOrigin } from "../../../../../../features/opening/access-policy";
import { transcribeWorkbenchBlindPhoto } from "../../../../../../features/opening/practice/workbench-blind-photo-service";
import { cookieAuthBaseUrl } from "../../../../../../middleware";

export const runtime = "nodejs";
const headers = { "Cache-Control": "private, no-store" };

export async function POST(request: Request): Promise<Response> {
  const baseUrl = cookieAuthBaseUrl(process.env, new URL(request.url).origin);
  if (
    !baseUrl ||
    !isAllowedCookieAuthOrigin(request.headers.get("origin"), baseUrl) ||
    request.headers.get("sec-fetch-site") === "cross-site"
  ) {
    return Response.json(
      { ok: false, code: "FORBIDDEN", message: "请求来源未通过同源安全检查，请刷新页面后重试。" },
      { status: 403, headers },
    );
  }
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
