import "server-only";
import crypto from "node:crypto";
import { createOpeningAiSettingsRepository } from "@aistudy/database";
import {
  MATH1_TUTOR_EXPLAIN_PROMPT,
  MATH1_TUTOR_HINT_PROMPT,
} from "@aistudy/domain/opening/ai-policy";
import { prepareTurnExplanationContract } from "../../../../../worker/src/runtime/compliant-explanation-gate";
import {
  callMath1TutorGateway,
  isOpeningCatalogTutorReady,
  type Math1TutorBlockedReason,
  type Math1TutorTask,
} from "../../../../../worker/src/runtime/model-gateway";
export type { Math1TutorBlockedReason };
import { tryResolveMath1TutorContext } from "./math1-cloud-service";

function systemPromptForMath1Task(task: Math1TutorTask): string {
  return task === "tutor.explain" ? MATH1_TUTOR_EXPLAIN_PROMPT : MATH1_TUTOR_HINT_PROMPT;
}

export function isMath1LiveModelReady(): boolean {
  return isOpeningCatalogTutorReady();
}

export async function askMath1LiveTutor(input: {
  request: Request;
  task: Math1TutorTask;
  problemTitle: string;
  promptEn: string;
  l1Hint: string;
  l2Hint: string;
  trapNote: string;
  question: string;
  userDraft?: string;
  forbiddenAnswerTokens?: readonly string[];
}): Promise<{ text: string | null; firewallBlocked: boolean; blockedReason: Math1TutorBlockedReason }> {
  const ctx = await tryResolveMath1TutorContext(input.request);
  const mode = input.task === "tutor.hint" ? "hint" : "explain";
  const settingsRepo = ctx.sql ? createOpeningAiSettingsRepository(ctx.sql) : null;
  const prepared = await prepareTurnExplanationContract({
    store: settingsRepo
      ? {
          get: (scope) => settingsRepo.getExplanationProfile(scope),
          patch: (scope, mutator) => settingsRepo.patchExplanationProfile(scope, mutator),
        }
      : null,
    scope: ctx.scope,
    userMessage: input.question,
    mode,
    format: "markdown",
    domainScope: "math",
    spoilerGuard: {
      enabled: mode === "hint",
      ...(input.forbiddenAnswerTokens?.length ? { forbiddenTokens: input.forbiddenAnswerTokens } : {}),
    },
    // Single-problem practice tutor reads workspace preferences without silently mutating global habits.
    allowPersist: false,
  });
  const userPrompt = [
    `Problem: ${input.problemTitle}`,
    `Statement: ${input.promptEn}`,
    `Key direction (L1): ${input.l1Hint}`,
    `Theorem/Formula (L2): ${input.l2Hint}`,
    `Exam trap: ${input.trapNote}`,
    input.userDraft ? `Student current draft: ${input.userDraft}` : "",
    `Student question: ${input.question}`,
  ]
    .filter(Boolean)
    .join("\n");

  return callMath1TutorGateway({
    sql: ctx.sql,
    scope: ctx.scope,
    task: input.task,
    operationId: `math1:${input.task}:${crypto.randomUUID()}`,
    systemPrompt: systemPromptForMath1Task(input.task),
    userPrompt,
    learnerQuestion: input.question,
    maxOutputTokens: input.task === "tutor.explain" ? 1100 : 750,
    timeoutMs: 35_000,
    explanationContract: prepared.contract,
    hintLeadFallback: input.l1Hint,
  });
}
