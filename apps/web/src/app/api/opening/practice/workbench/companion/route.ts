import { z } from "zod";
import { askWorkbenchCompanion } from "../../../../../../features/opening/practice/lf1-verifier-service";

const headers = { "Cache-Control": "no-store" };

const companionSchema = z
  .object({
    sessionToken: z.string().min(16).max(16_384),
    question: z.string().min(1).max(600),
    claimedExpression: z.string().max(240).optional(),
  })
  .strict();

export async function POST(request: Request): Promise<Response> {
  try {
    const raw = (await request.json()) as unknown;
    const parsed = companionSchema.parse(raw);
    const result = askWorkbenchCompanion(parsed);
    return Response.json(result, { status: 200, headers });
  } catch (err) {
    const isTokenErr = err instanceof Error && err.message === "INVALID_WORKBENCH_TOKEN";
    return Response.json(
      { error: isTokenErr ? "当前做题状态已过期，请刷新题目后重试。" : "追问内容无法读取，请重试。" },
      { status: isTokenErr ? 401 : 400, headers },
    );
  }
}
