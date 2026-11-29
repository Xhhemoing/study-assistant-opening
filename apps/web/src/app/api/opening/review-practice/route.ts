import { z } from "zod";
import { jsonError, mapDomainError } from "../../../../features/auth/service";
import { readOpeningJsonBody } from "../../../../features/opening/request-body";
import { requireOpeningScope } from "../../../../features/opening/runtime";
import {
  getServerReviewPracticeCase,
  listPublicReviewPracticeCases,
  type ReviewPracticeStage,
} from "../../../../features/opening/server/review-practice-cases";
import { evaluateReviewPracticeSubmission } from "../../../../features/opening/server/review-practice-score";

const MAX_REVIEW_SUBMISSION_BYTES = 32_768;

const reviewStageSchema = z.enum(["core", "followup"]);

const reviewClaimDecisionSchema = z
  .object({
    claimId: z.string().trim().min(1).max(64),
    verdict: z.enum(["supported", "contradicted", "insufficient"]),
    action: z.enum(["keep", "revise", "accept_both", "abstain"]),
    selectedSourceIds: z.array(z.string().trim().min(1).max(64)).max(20),
  })
  .strict();

const reviewPracticeSubmitSchema = z
  .object({
    caseId: z.string().trim().min(1).max(64),
    elapsedMs: z.number().finite().min(0).max(86_400_000),
    decisions: z.array(reviewClaimDecisionSchema).min(1).max(30),
  })
  .strict();

function withPrivateNoStore(response: Response): Response {
  response.headers.set("Cache-Control", "private, no-store");
  return response;
}

function validationError(message: string): Response {
  return withPrivateNoStore(
    Response.json({ error: { code: "VALIDATION", message } }, { status: 400 }),
  );
}

export async function GET(request: Request): Promise<Response> {
  try {
    await requireOpeningScope(request);

    const url = new URL(request.url);
    for (const key of url.searchParams.keys()) {
      if (key !== "stage") {
        return validationError("包含不支持的查询参数，仅支持 stage 参数。");
      }
    }

    const stageValues = url.searchParams.getAll("stage");
    if (stageValues.length > 1) {
      return validationError("练习阶段参数不能重复传入。");
    }

    let stage: ReviewPracticeStage | undefined;
    if (stageValues.length === 1) {
      const parsedStage = reviewStageSchema.safeParse(stageValues[0]);
      if (!parsedStage.success) {
        return validationError("练习阶段参数无效，仅支持 core 或 followup。");
      }
      stage = parsedStage.data;
    }

    return withPrivateNoStore(
      Response.json({ cases: listPublicReviewPracticeCases(stage) }, { status: 200 }),
    );
  } catch (error) {
    return withPrivateNoStore(jsonError(mapDomainError(error)));
  }
}

export async function POST(request: Request): Promise<Response> {
  try {
    await requireOpeningScope(request);

    let rawBody: unknown;
    try {
      rawBody = await readOpeningJsonBody(request, MAX_REVIEW_SUBMISSION_BYTES);
    } catch (error) {
      if (error instanceof SyntaxError) {
        return validationError("请求体不是有效的 JSON。");
      }
      throw error;
    }

    const parsed = reviewPracticeSubmitSchema.safeParse(rawBody);
    if (!parsed.success) {
      return validationError("审校练习提交参数格式不正确。");
    }

    const serverCase = getServerReviewPracticeCase(parsed.data.caseId);
    if (!serverCase) {
      return withPrivateNoStore(
        Response.json(
          { error: { code: "NOT_FOUND", message: "未找到对应的审校练习稿件。" } },
          { status: 404 },
        ),
      );
    }

    const expectedClaimIds = new Set(serverCase.claims.map((claim) => claim.claimId));
    const validSourceIds = new Set(serverCase.sources.map((source) => source.sourceId));
    const seenClaimIds = new Set<string>();

    for (const decision of parsed.data.decisions) {
      if (!expectedClaimIds.has(decision.claimId)) {
        return validationError("提交包含不属于本篇练习稿件的断言。");
      }
      if (seenClaimIds.has(decision.claimId)) {
        return validationError("同一条断言不能重复提交多次判定。");
      }
      seenClaimIds.add(decision.claimId);

      for (const sourceId of decision.selectedSourceIds) {
        if (!validSourceIds.has(sourceId)) {
          return validationError("提交包含不属于本篇练习稿件的资料引用。");
        }
      }
    }

    if (seenClaimIds.size !== expectedClaimIds.size) {
      return validationError("请完成本篇稿件的全部断言判定后再提交。");
    }

    const evaluation = evaluateReviewPracticeSubmission(serverCase, parsed.data);
    return withPrivateNoStore(Response.json(evaluation, { status: 200 }));
  } catch (error) {
    return withPrivateNoStore(jsonError(mapDomainError(error)));
  }
}
