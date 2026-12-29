import { z } from "zod";
import {
  extractVerifiedLedgerFact,
  planWorkbenchRetest,
  verifyWorkbenchSubmission,
} from "../../../../../../features/opening/practice/lf1-verifier-service";
import {
  isProblemExposedForLearner,
  releaseLearnerClosedBookOnSolve,
} from "../../../../../../features/opening/practice/studio-attempt-scope";
import {
  buildWorkbenchLearnerHeaders,
  getDefaultWorkbenchLedgerStore,
  resolveWorkbenchLearnerIdentity,
} from "../../../../../../features/opening/practice/workbench-ledger-service";

const errorHeaders = { "Cache-Control": "no-store" };

const verifySchema = z
  .object({
    sessionToken: z.string().min(16).max(16_384),
    submissionId: z.string().min(6).max(128).optional(),
    learnerKey: z.string().max(64).optional(),
    preservePracticeCap: z.boolean().optional(),
    draftMode: z.enum(["paper", "typed", "fallback", "ipad_ink"]),
    verifiedByRules: z.boolean().optional(),
    isOcrMetadataEdit: z.boolean().optional(),
    ocrSign: z.enum(["-", "+"]).optional(),
    customPhotoHash: z.string().min(4).max(128).optional(),
    forceLowCohortGate: z.boolean().optional(),
    steps: z.array(z.string().max(400)).max(24).optional(),
    limitValue: z.string().max(64).optional(),
    cs408Claims: z.array(z.enum(["mapped", "unmapped", "walk", "hit", "fault"])).max(12).optional(),
    cs408TcpClaims: z
      .array(
        z
          .object({
            cwnd: z.number().int().min(1).max(65535),
            ssthresh: z.number().int().min(2).max(65535),
            recovery: z.boolean(),
          })
          .strict(),
      )
      .max(12)
      .optional(),
  })
  .strict();

export async function POST(request: Request): Promise<Response> {
  try {
    const receivedAt = Date.now();
    const raw = (await request.json()) as unknown;
    const parsed = verifySchema.parse(raw);
    const identity = await resolveWorkbenchLearnerIdentity(request, parsed.learnerKey, parsed.sessionToken);
    if (identity instanceof Response) return identity;
    const { learnerKey, shouldSetCookie } = identity;
    const result = verifyWorkbenchSubmission({
      ...parsed,
      photoWorkspaceId: identity.workspaceId,
      serverExposedCheck: problemId => parsed.preservePracticeCap === true || isProblemExposedForLearner(learnerKey, problemId),
    });
    const fact = extractVerifiedLedgerFact(result, {
      submissionId: parsed.submissionId,
      customPhotoHash: parsed.customPhotoHash,
    });
    const receipt = fact && getDefaultWorkbenchLedgerStore().recordAttempt({
      learnerKey,
      ...fact,
      nowMs: receivedAt,
    });
    if (result.finding.kind === "valid" && fact) {
      releaseLearnerClosedBookOnSolve(learnerKey, fact.problemId);
    }
    const retest = receipt?.retestDueAt != null
      ? planWorkbenchRetest(result.sessionToken, receipt.retestDueAt)
      : undefined;
    return Response.json(receipt ? { ...result, submittedAtMs: receipt.submittedAt, retest } : result, {
      status: 200,
      headers: buildWorkbenchLearnerHeaders(learnerKey, shouldSetCookie),
    });
  } catch (err) {
    const isTokenErr = err instanceof Error && err.message === "INVALID_WORKBENCH_TOKEN";
    return Response.json(
      { error: isTokenErr ? "当前做题状态已过期，请刷新题目后重试。" : "提交内容格式无法读取，请检查后重试。" },
      { status: isTokenErr ? 401 : 400, headers: errorHeaders },
    );
  }
}
