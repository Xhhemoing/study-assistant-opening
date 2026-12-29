import { z } from "zod";
import {
  requestWorkbenchFormulaPeek,
  requestWorkbenchHint,
} from "../../../../../../features/opening/practice/lf1-verifier-service";
import { markProblemExposedForLearner } from "../../../../../../features/opening/practice/studio-attempt-scope";
import {
  buildWorkbenchLearnerHeaders,
  resolveWorkbenchLearnerIdentity,
} from "../../../../../../features/opening/practice/workbench-ledger-service";
import { verifyWorkbenchState } from "../../../../../../features/opening/practice/workbench-session-token";

const headers = { "Cache-Control": "no-store" };

const hintSchema = z
  .object({
    action: z.enum(["hint", "formula_peek"]).optional(),
    sessionToken: z.string().min(16).max(16_384),
    learnerKey: z.string().max(64).optional(),
    voluntaryNoIdea: z.boolean().optional(),
    confirmFullSolution: z.boolean().optional(),
  })
  .strict();

export async function POST(request: Request): Promise<Response> {
  try {
    const raw = (await request.json()) as unknown;
    const parsed = hintSchema.parse(raw);
    const identity = await resolveWorkbenchLearnerIdentity(request, parsed.learnerKey, parsed.sessionToken);
    if (identity instanceof Response) return identity;
    const { learnerKey, shouldSetCookie } = identity;
    const result = parsed.action === "formula_peek"
      ? requestWorkbenchFormulaPeek({ sessionToken: parsed.sessionToken })
      : requestWorkbenchHint(parsed);
    // Only a released hint or formula counts. A blocked request reveals no new information.
    if ("card" in result || (!result.blockedReason && result.hintState.unlockedLevel > 0)) {
      markProblemExposedForLearner(learnerKey, verifyWorkbenchState(result.sessionToken).problemId);
    }
    return Response.json(result, {
      status: 200,
      headers: buildWorkbenchLearnerHeaders(learnerKey, shouldSetCookie),
    });
  } catch (err) {
    const isTokenErr = err instanceof Error && err.message === "INVALID_WORKBENCH_TOKEN";
    return Response.json(
      { error: isTokenErr ? "当前做题状态已过期，请刷新题目后重试。" : "暂时无法读取提示，请重试。" },
      { status: isTokenErr ? 401 : 400, headers },
    );
  }
}
