import { jsonError, mapDomainError } from "../../../../../features/auth/service";
import {
  clearExplanationProfile,
  patchExplanationProfile,
  readExplanationProfile,
} from "../../../../../features/opening/preferences/explanation-profile-service";
import { readOpeningJsonBody } from "../../../../../features/opening/request-body";
import { requireOpeningScope } from "../../../../../features/opening/runtime";

async function handle(request: Request, method: "GET" | "PATCH" | "DELETE"): Promise<Response> {
  let response: Response;
  try {
    const { sql, scope } = await requireOpeningScope(request);
    const result =
      method === "GET"
        ? await readExplanationProfile(sql, scope)
        : method === "DELETE"
          ? await clearExplanationProfile(sql, scope)
          : await patchExplanationProfile(sql, scope, await readOpeningJsonBody(request, 16_384));
    response = Response.json(result);
  } catch (error) {
    response = jsonError(mapDomainError(error));
  }
  response.headers.set("Cache-Control", "no-store");
  return response;
}

export const GET = (request: Request) => handle(request, "GET");
export const PATCH = (request: Request) => handle(request, "PATCH");
export const DELETE = (request: Request) => handle(request, "DELETE");
