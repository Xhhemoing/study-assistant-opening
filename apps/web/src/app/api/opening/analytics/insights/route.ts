import { jsonError, mapDomainError } from "../../../../../features/auth/service";
import { createInsightsService } from "../../../../../features/opening/continuum/server/insights-service";
import { requireOpeningScope } from "../../../../../features/opening/runtime";

export async function GET(request: Request): Promise<Response> {
  try {
    const { scope, sql } = await requireOpeningScope(request);
    const { searchParams } = new URL(request.url);
    const insights = await createInsightsService(sql).getInsights(scope, {
      courseId: searchParams.get("courseId") ?? undefined,
      tz: searchParams.get("tz") ?? undefined,
    });
    return Response.json(insights, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    const response = jsonError(mapDomainError(error));
    response.headers.set("Cache-Control", "no-store");
    return response;
  }
}
