import { uuidSchema } from "@aistudy/contracts";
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
    const overview = await getLongTermPlanningService(sql).read(scope);
    const commitments = (overview.goalCommitments ?? []).filter(
      (item) =>
        (!courseId || item.courseIds.includes(courseId))
        && (!goalId || item.goalId === goalId),
    );
    return Response.json({ commitments }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return jsonError(mapDomainError(error));
  }
}

export async function POST(request: Request) {
  try {
    const { scope, sql } = await requireOpeningScope(request);
    return Response.json(
      await getLongTermPlanningService(sql).lifecycle(scope, await readOpeningJsonBody(request)),
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    return jsonError(mapDomainError(error));
  }
}
