import { z } from "zod";
import {
  runStudioAgentTurn,
  runStudioDeconstructExternalAi,
  runStudioExplainPassage,
  runStudioGenerateExploreTopic,
  runStudioInlineStepVerify,
  runStudioSuperAgentPlan,
} from "../../../../../../features/opening/practice/studio-agent-service";
import {
  activateLearnerClosedBook,
  exitLearnerClosedBookUnsolved,
  getLearnerClosedBookScope,
  markProblemExposedForLearner,
} from "../../../../../../features/opening/practice/studio-attempt-scope";
import { runStudioScratchProbe } from "../../../../../../features/opening/practice/studio-scratch-service";
import {
  buildWorkbenchLearnerHeaders,
  resolveWorkbenchLearnerIdentity,
} from "../../../../../../features/opening/practice/workbench-ledger-service";

const headers = { "Cache-Control": "no-store" };

const activeContextSchema = z
  .object({
    view: z.string().max(40),
    courseId: z.enum(["math", "cs408"]).optional(),
    moduleId: z.string().max(80).optional(),
    moduleTitle: z.string().max(120).optional(),
    sectionExcerpt: z.string().max(400).optional(),
    mediaTitle: z.string().max(120).optional(),
    mediaTimeLabel: z.string().max(24).optional(),
    mediaTranscript: z.string().max(400).optional(),
  })
  .strict();

const groundedSourceChunkSchema = z
  .object({
    title: z.string().min(1).max(120),
    heading: z.string().min(1).max(80),
    text: z.string().min(1).max(600),
    origin: z.enum(["uploaded", "textbook"]).optional(),
  })
  .strict();

const scratchProbeSchema = z.discriminatedUnion("mode", [
  z
    .object({
      action: z.literal("scratch_probe"),
      mode: z.literal("math_chain"),
      expressions: z.array(z.string().min(1).max(200)).min(2).max(10),
      approachPoint: z.number().finite().optional(),
      excludePoint: z.boolean().optional(),
      operation: z.enum(["equivalence", "derivative", "limit"]).optional(),
      activeSessionToken: z.string().max(16_384).optional(),
      closedBookMode: z.boolean().optional(),
    })
    .strict(),
  z
    .object({
      action: z.literal("scratch_probe"),
      mode: z.literal("c408_vm"),
      programId: z.enum(["pointer_alias", "uaf_dangling", "stack_push_pop"]),
      predictionId: z.string().min(1).max(48).optional(),
      mutationId: z.string().min(1).max(48).optional(),
      activeSessionToken: z.string().max(16_384).optional(),
      closedBookMode: z.boolean().optional(),
    })
    .strict(),
]);

const studioRequestSchema = z.union([
  scratchProbeSchema,
  z.discriminatedUnion("action", [
    z
      .object({
        action: z.literal("set_closed_book_state"),
        active: z.boolean().optional(),
        sessionToken: z.string().max(16_384).optional(),
        problemId: z.string().min(1).max(64).optional(),
        exposedProblemId: z.string().min(1).max(64).optional(),
      })
      .strict(),
    z
      .object({
        action: z.literal("agent_ask"),
        prompt: z.string().min(1).max(800),
        activeSessionToken: z.string().max(16_384).optional(),
        closedBookMode: z.boolean().optional(),
        peerView: z.string().max(40).optional(),
        mentionTopicId: z.string().max(64).optional(),
        activeContext: activeContextSchema.optional(),
        groundedSources: z.array(groundedSourceChunkSchema).max(12).optional(),
      })
      .strict(),
    z
      .object({
        action: z.literal("explain_passage"),
        selectionText: z.string().min(1).max(400),
        sourceView: z.string().max(40).default("explore"),
        activeSessionToken: z.string().max(16_384).optional(),
        closedBookMode: z.boolean().optional(),
        followUp: z.string().max(400).optional(),
        groundedSources: z.array(groundedSourceChunkSchema).max(12).optional(),
      })
      .strict(),
    z
      .object({
        action: z.literal("verify_inline_step"),
        leftExpr: z.string().min(1).max(200),
        candidateExpr: z.string().min(1).max(200),
        approachPoint: z.number().finite().optional(),
        activeSessionToken: z.string().max(16_384).optional(),
        closedBookMode: z.boolean().optional(),
      })
      .strict(),
    z
      .object({
        action: z.literal("deconstruct_external_ai"),
        pastedText: z.string().min(4).max(2000),
        activeSessionToken: z.string().max(16_384).optional(),
        closedBookMode: z.boolean().optional(),
      })
      .strict(),
    z
      .object({
        action: z.literal("generate_explore_topic"),
        topicQuery: z.string().min(2).max(200),
        activeSessionToken: z.string().max(16_384).optional(),
        closedBookMode: z.boolean().optional(),
      })
      .strict(),
    z
      .object({
        action: z.literal("super_agent_plan"),
        goal: z.string().min(2).max(240),
        activeSessionToken: z.string().max(16_384).optional(),
        closedBookMode: z.boolean().optional(),
      })
      .strict(),
  ]),
]);

export async function POST(request: Request): Promise<Response> {
  try {
    const raw = (await request.json()) as unknown;
    const parsed = studioRequestSchema.parse(raw);
    const identity = await resolveWorkbenchLearnerIdentity(request);
    if (identity instanceof Response) return identity;
    const { learnerKey, shouldSetCookie } = identity;
    const resHeaders = buildWorkbenchLearnerHeaders(learnerKey, shouldSetCookie);

    if (parsed.action === "set_closed_book_state") {
      if (parsed.exposedProblemId) {
        markProblemExposedForLearner(learnerKey, parsed.exposedProblemId);
      }
      if (parsed.active === true && parsed.sessionToken && parsed.problemId) {
        activateLearnerClosedBook(learnerKey, parsed.sessionToken, parsed.problemId);
      } else if (parsed.active === false) {
        // Exiting closed-book before solving permanently marks the active problem exposed (caps it at ○)
        // so leaving mid-exam to query Studio can NEVER launder ● on that problem!
        exitLearnerClosedBookUnsolved(learnerKey, { markExposedProblemId: parsed.exposedProblemId });
      }
      return Response.json(
        { ok: true, active: Boolean(getLearnerClosedBookScope(learnerKey)?.active) },
        { status: 200, headers: resHeaders },
      );
    }

    // Server-authoritative closed-book fence BEFORE any Studio dispatch (cannot be bypassed by omitting client fields!)
    const serverExam = getLearnerClosedBookScope(learnerKey);
    const enforcedClosedBook = Boolean(parsed.closedBookMode || serverExam?.active);
    const enforcedSessionToken = parsed.activeSessionToken ?? serverExam?.sessionToken;

    switch (parsed.action) {
      case "scratch_probe":
        return Response.json(
          runStudioScratchProbe({
            ...parsed,
            closedBookMode: enforcedClosedBook,
            activeSessionToken: enforcedSessionToken,
          }),
          { status: 200, headers: resHeaders },
        );
      case "agent_ask":
        return Response.json(
          runStudioAgentTurn({
            ...parsed,
            closedBookMode: enforcedClosedBook,
            activeSessionToken: enforcedSessionToken,
            groundedSources: parsed.groundedSources?.map(s => ({ ...s, origin: "uploaded" as const })),
          }),
          { status: 200, headers: resHeaders },
        );
      case "explain_passage":
        return Response.json(
          runStudioExplainPassage({
            ...parsed,
            closedBookMode: enforcedClosedBook,
            activeSessionToken: enforcedSessionToken,
            groundedSources: parsed.groundedSources?.map(s => ({ ...s, origin: "uploaded" as const })),
          }),
          { status: 200, headers: resHeaders },
        );
      case "verify_inline_step":
        return Response.json(
          runStudioInlineStepVerify({
            ...parsed,
            closedBookMode: enforcedClosedBook,
            activeSessionToken: enforcedSessionToken,
          }),
          { status: 200, headers: resHeaders },
        );
      case "deconstruct_external_ai":
        return Response.json(
          runStudioDeconstructExternalAi({
            ...parsed,
            closedBookMode: enforcedClosedBook,
            activeSessionToken: enforcedSessionToken,
          }),
          { status: 200, headers: resHeaders },
        );
      case "generate_explore_topic":
        return Response.json(
          runStudioGenerateExploreTopic({
            ...parsed,
            closedBookMode: enforcedClosedBook,
            activeSessionToken: enforcedSessionToken,
          }),
          { status: 200, headers: resHeaders },
        );
      case "super_agent_plan":
        return Response.json(
          runStudioSuperAgentPlan({
            ...parsed,
            closedBookMode: enforcedClosedBook,
            activeSessionToken: enforcedSessionToken,
          }),
          { status: 200, headers: resHeaders },
        );
    }
  } catch {
    return Response.json(
      { error: "无法处理这条请求，请检查输入内容后重试。" },
      { status: 400, headers },
    );
  }
}
