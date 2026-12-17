import { requirePrincipal } from "../../../../features/auth/service";
import {
  claimSprintPassShareBonus,
  inspectWorkspaceSprintPass,
  passErrorResponse,
  redeemSprintPassForWorkspace,
} from "../../../../features/auth/sprint-pass-redemption";
import { isAllowedCookieAuthOrigin } from "../../../../features/opening/access-policy";
import { readOpeningJsonBody } from "../../../../features/opening/request-body";
import { cookieAuthBaseUrl } from "../../../../middleware";
import { getAuthRuntime } from "../../../../server/runtime";

export async function GET(request: Request) {
  try {
    const runtime = getAuthRuntime();
    const { workspaceId } = await requirePrincipal(runtime, request);
    return Response.json(await inspectWorkspaceSprintPass(runtime.sql, workspaceId));
  } catch (error) {
    return passErrorResponse(error);
  }
}

export async function POST(request: Request) {
  const baseUrl = cookieAuthBaseUrl(process.env, new URL(request.url).origin);
  if (!baseUrl || !isAllowedCookieAuthOrigin(request.headers.get("origin"), baseUrl) || request.headers.get("sec-fetch-site") === "cross-site") {
    return Response.json({ error: { code: "FORBIDDEN", message: "Same-origin Origin required" } }, { status: 403 });
  }
  try {
    const runtime = getAuthRuntime();
    const { workspaceId } = await requirePrincipal(runtime, request);
    const body = await readOpeningJsonBody(request, 8192);
    if (body && typeof body === "object" && "action" in body && body.action === "claim_share_bonus") {
      return Response.json(await claimSprintPassShareBonus(runtime.sql, workspaceId));
    }
    return Response.json(await redeemSprintPassForWorkspace(runtime.sql, workspaceId, body));
  } catch (error) {
    return passErrorResponse(error);
  }
}
