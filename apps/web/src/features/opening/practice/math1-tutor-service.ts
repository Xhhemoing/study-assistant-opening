import "server-only";
import crypto from "node:crypto";
import {
  callMath1TutorGateway,
  isOpeningCatalogTutorReady,
  type Math1TutorTask,
} from "../../../../../worker/src/runtime/model-gateway";
import { tryResolveMath1TutorContext } from "./math1-cloud-service";

const MATH1_TUTOR_SYSTEM_PROMPT =
  "You are a rigorous Mathematics I (Calculus of Several Variables, Units 7–12) final-exam tutor. Answer in concise Chinese with exact English mathematical terms/hypotheses. Never flatter wrong steps. Guide the student without dumping the final numeric answer unless they explicitly ask for verification of a theorem statement.";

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
}): Promise<{ text: string | null; firewallBlocked: boolean }> {
  const ctx = await tryResolveMath1TutorContext(input.request);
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
    systemPrompt: MATH1_TUTOR_SYSTEM_PROMPT,
    userPrompt,
    maxOutputTokens: 450,
    timeoutMs: 12_000,
  });
}
