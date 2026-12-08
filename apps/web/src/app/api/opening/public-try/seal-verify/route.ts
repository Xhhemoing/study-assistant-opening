import { builtinVellumExampleIdSchema } from "@aistudy/contracts";
import { z } from "zod";
import { ApiError, jsonError, mapDomainError } from "../../../../../features/auth/service";
import { allowsPublicTryChallenge } from "../../../../../features/opening/access-policy";
import { readOpeningRawBody } from "../../../../../features/opening/request-body";
import {
  computeRequestClientBindHash,
  signAnonSealClaimTicket,
} from "../../../../../features/opening/public-try/vellum-examples/anon-seal-ticket";
import { gradeBuiltinVellumBlindAnswer } from "../../../../../features/opening/public-try/vellum-examples/builtin-examples";

const headers = { "Cache-Control": "no-store" };

const sealVerifyBodySchema = z
  .object({
    exampleId: builtinVellumExampleIdSchema,
    selectedOptionId: z.string().min(1).max(64),
    followupChoiceId: z.string().min(1).max(64).optional(),
    locale: z.enum(["zh", "en"]).optional(),
  })
  .strict();

async function readSealVerifyJson(request: Request): Promise<unknown> {
  const bytes = await readOpeningRawBody(request, 16 * 1024);
  try {
    return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  } catch {
    throw new ApiError("VALIDATION", "请提交有效的 UTF-8 JSON。", 400);
  }
}

export async function POST(request: Request): Promise<Response> {
  try {
    if (!allowsPublicTryChallenge()) {
      throw new ApiError("NOT_FOUND", "内置精读挑战暂未开放。", 404);
    }

    const parsed = sealVerifyBodySchema.parse(await readSealVerifyJson(request));
    const evaluated = gradeBuiltinVellumBlindAnswer(parsed);
    if (!evaluated) {
      throw new ApiError("VALIDATION", "请选择有效的内置精读范例与盲测答案。", 400);
    }

    if (!evaluated.passed) {
      return Response.json(
        {
          passed: false,
          sealState: evaluated.sealState,
          rubric: evaluated.rubric,
          followupDecision: evaluated.followupDecision,
          errorClassification: evaluated.errorClassification,
          diagnosis: evaluated.diagnosis,
          token: null,
          ticket: null,
        },
        { status: 200, headers },
      );
    }

    const clientBindHash = computeRequestClientBindHash(request);
    const { token, ticket } = signAnonSealClaimTicket({
      exampleId: evaluated.exampleId,
      atomId: evaluated.atomId,
      clientBindHash,
    });

    return Response.json(
      {
        passed: true,
        sealState: evaluated.sealState,
        rubric: evaluated.rubric,
        followupDecision: evaluated.followupDecision,
        errorClassification: null,
        diagnosis: evaluated.diagnosis,
        token,
        ticket,
      },
      { status: 201, headers },
    );
  } catch (error) {
    return jsonError(mapDomainError(error));
  }
}
