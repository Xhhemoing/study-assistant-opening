import { learningLifecycleWriteCommandSchema, uuidSchema } from "@aistudy/contracts";
import { jsonError, mapDomainError } from "../../../../../../features/auth/service";
import { requireOpeningScope } from "../../../../../../features/opening/runtime";
import { readOpeningJsonBody } from "../../../../../../features/opening/request-body";
import { getLongTermPlanningService } from "../../../../../../features/opening/planning/long-term-runtime";

export async function GET(request: Request) {
  try {
    const { scope, sql } = await requireOpeningScope(request);
    const params = new URL(request.url).searchParams;
    const rawCourseId = params.get("courseId");
    const rawGoalId = params.get("goalId");
    const courseId = rawCourseId ? uuidSchema.parse(rawCourseId) : undefined;
    const goalId = rawGoalId ? uuidSchema.parse(rawGoalId) : undefined;
    return Response.json(
      await getLongTermPlanningService(sql).lifecycle(scope, {
        action: "list",
        ...(courseId ? { courseId } : {}),
        ...(goalId ? { goalId } : {}),
      }),
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    return jsonError(mapDomainError(error));
  }
}

export async function POST(request: Request) {
  try {
    const { scope, sql } = await requireOpeningScope(request);
    const body = learningLifecycleWriteCommandSchema.parse(await readOpeningJsonBody(request));
    return Response.json(
      await getLongTermPlanningService(sql).lifecycle(scope, body),
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    return jsonError(mapDomainError(error));
  }
}
