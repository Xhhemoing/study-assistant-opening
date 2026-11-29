import { uuidSchema } from "@aistudy/contracts";
import { requireOpeningScope } from "../../../../../../features/opening/runtime";
import { examSprintResponse } from "../../../../../../features/opening/exam-sprint/http";
import { getSprintChecklistService } from "../../../../../../features/opening/exam-sprint/sprint-budget-runtime";
import { sprintPlanCommandSchema, sprintPlanResultSchema } from "../../../../../../features/opening/exam-sprint/sprint-close";

type Context = { params: Promise<{ id: string }> };

export const GET = (request: Request, context: Context) => examSprintResponse(async () => {
  const { scope, sql } = await requireOpeningScope(request);
  const courseId = uuidSchema.parse((await context.params).id).toLowerCase();
  return getSprintChecklistService(sql).read(scope, courseId);
});

export const POST = (request: Request, context: Context) => examSprintResponse(async () => {
  const { scope, sql } = await requireOpeningScope(request);
  const courseId = uuidSchema.parse((await context.params).id).toLowerCase();
  const command = sprintPlanCommandSchema.parse(await request.json());
  return sprintPlanResultSchema.parse(await getSprintChecklistService(sql).apply(scope, courseId, command));
});
