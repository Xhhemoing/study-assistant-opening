import { z } from "zod";
import {
  requestWorkbenchFormulaPeek,
  requestWorkbenchHint,
} from "../../../../../../features/opening/practice/lf1-verifier-service";

const headers = { "Cache-Control": "no-store" };

const hintSchema = z
  .object({
    action: z.enum(["hint", "formula_peek"]).optional(),
    sessionToken: z.string().min(16).max(16_384),
    voluntaryNoIdea: z.boolean().optional(),
    confirmFullSolution: z.boolean().optional(),
  })
  .strict();

export async function POST(request: Request): Promise<Response> {
  try {
    const raw = (await request.json()) as unknown;
    const parsed = hintSchema.parse(raw);
    if (parsed.action === "formula_peek") {
      const peekResult = requestWorkbenchFormulaPeek({ sessionToken: parsed.sessionToken });
      return Response.json(peekResult, { status: 200, headers });
    }
    const result = requestWorkbenchHint(parsed);
    return Response.json(result, { status: 200, headers });
  } catch (err) {
    const isTokenErr = err instanceof Error && err.message === "INVALID_WORKBENCH_TOKEN";
    return Response.json(
      { error: isTokenErr ? "当前做题状态已过期，请刷新题目后重试。" : "暂时无法读取提示，请重试。" },
      { status: isTokenErr ? 401 : 400, headers },
    );
  }
}
