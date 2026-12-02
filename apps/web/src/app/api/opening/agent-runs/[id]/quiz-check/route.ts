import { blindQuizCheckRequestSchema, blindQuizReferenceSchema, uuidSchema } from "@aistudy/contracts";
import { requireOpeningScope } from "../../../../../../features/opening/runtime";
import { agentRunErrorResponse, agentRunJsonResponse, readOptionalOpeningJsonBody } from "../../../../../../features/opening/agent-runs/http";

export async function POST(request: Request, context: { params: Promise<{ id: string }> }): Promise<Response> {
  try {
    const { scope, sql } = await requireOpeningScope(request);
    const runId = uuidSchema.parse((await context.params).id);
    const { stepJobId, answers } = blindQuizCheckRequestSchema.parse(await readOptionalOpeningJsonBody(request));
    const submitted = new Map(answers.map(item => [item.questionId, item.answer]));
    if (submitted.size !== answers.length || !answers.some(item => item.answer.trim())) {
      return agentRunJsonResponse({ error: { code: "VALIDATION", message: "请先填写至少一道题的答案。" } }, { status: 422 });
    }
    const [row] = await sql<{ refs: unknown }[]>`SELECT j.result->'quizReferences' AS refs
      FROM opening_jobs j JOIN agent_runs r ON r.id=j.run_id AND r.workspace_id=j.workspace_id AND r.user_id=j.owner_user_id
      JOIN workspaces w ON w.id=r.workspace_id AND w.owner_user_id=r.user_id
      WHERE r.id=${runId} AND r.workspace_id=${scope.workspaceId} AND r.user_id=${scope.ownerUserId}
        AND j.id=${stepJobId} AND j.run_revision=r.revision AND j.kind='agent-step'
        AND j.payload->>'stepKind'='blind_quiz' AND j.state='succeeded' AND r.status<>'cancelled'
        AND j.privacy_epoch=w.privacy_epoch AND r.privacy_epoch=w.privacy_epoch`;
    if (!row) return agentRunJsonResponse({ error: { code: "NOT_FOUND", message: "此练习已不可用。" } }, { status: 404 });
    const refs = blindQuizReferenceSchema.array().max(12).safeParse(row.refs);
    if (!refs.success) return agentRunJsonResponse({ feedback: [] });
    const feedback = refs.data.filter(reference => submitted.has(reference.questionId)).map(reference => ({
      ...reference,
      correct: reference.correctChoice === undefined ? null : submitted.get(reference.questionId)?.trim() === reference.correctChoice,
    }));
    return agentRunJsonResponse({ feedback });
  } catch (error) {
    return agentRunErrorResponse(error);
  }
}
