import {
  ApiError,
  jsonError,
  registerUser,
  sessionCookieHeader,
} from "../../../../features/auth/service";
import {
  allowsPassCodeRegistration,
  isOpeningRelease,
} from "../../../../features/opening/access-policy";
import { passErrorResponse, registerWithSprintPass, requireSprintPass } from "../../../../features/auth/sprint-pass-redemption";
import { getAuthRuntime } from "../../../../server/runtime";
import { countTryStage } from "../../../../features/opening/public-try/partner-cohort";
import { enforceAuthRateLimit } from "../../../../server/auth-throttle";
import { readOpeningJsonBody } from "../../../../features/opening/request-body";

export async function POST(request: Request): Promise<Response> {
  try {
    const opening = isOpeningRelease();
    if (opening && !allowsPassCodeRegistration()) {
      return jsonError(
        new ApiError(
          "WORKSPACE_FORBIDDEN",
          "Public registration is disabled in opening release",
          403,
        ),
      );
    }
    const body = await readOpeningJsonBody(request, 8 * 1024);
    await enforceAuthRateLimit(request, body, "register");
    const pass = opening ? requireSprintPass(body) : null;
    const runtime = getAuthRuntime();
    const result = pass ? await registerWithSprintPass(runtime, body, pass) : await registerUser(runtime, body);
    countTryStage("registered", result.user.workspaceId);
    if (pass) {
      countTryStage("activated", result.user.workspaceId);
      if (pass.sku !== "trial_3") countTryStage("paid", result.user.workspaceId);
    }
    return Response.json(
      { user: result.user },
      {
        status: 201,
        headers: {
          "Set-Cookie": sessionCookieHeader(
            runtime,
            result.token,
            result.expiresAt,
          ),
        },
      },
    );
  } catch (error) {
    return passErrorResponse(error);
  }
}
