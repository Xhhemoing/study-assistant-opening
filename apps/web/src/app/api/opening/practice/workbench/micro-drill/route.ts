import { z } from "zod";
import {
  buildZeroCollisionMicroDrill,
  gradeMicroDrillChoice,
} from "../../../../../../features/opening/practice/micro-drill-service";

const headers = { "Cache-Control": "no-store" };

const subjectEnum = z.enum(["math_lf1", "math_lf2", "math_lf3", "cs408_pages", "cs408_tcp"]);

const fetchDrillSchema = z
  .object({
    action: z.literal("fetch").optional(),
    subject: subjectEnum,
    excludeProblemIds: z.array(z.string().min(1).max(64)).max(96).optional(),
    preferredErrorSignature: z.string().max(80).optional(),
  })
  .strict();

const gradeDrillSchema = z
  .object({
    action: z.literal("grade"),
    drillId: z.string().min(1).max(80),
    subject: subjectEnum,
    choiceId: z.string().min(1).max(32),
  })
  .strict();

const requestSchema = z.union([gradeDrillSchema, fetchDrillSchema]);

export async function POST(request: Request): Promise<Response> {
  try {
    const raw = (await request.json()) as unknown;
    const parsed = requestSchema.parse(raw);
    if (parsed.action === "grade") {
      const graded = gradeMicroDrillChoice(parsed);
      return Response.json(graded, { status: 200, headers });
    }
    const result = buildZeroCollisionMicroDrill(parsed);
    return Response.json(result, { status: 200, headers });
  } catch {
    return Response.json(
      { error: "无法处理同源微练请求，请重试。" },
      { status: 400, headers },
    );
  }
}
