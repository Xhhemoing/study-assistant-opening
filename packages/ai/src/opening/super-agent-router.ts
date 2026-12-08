import {
  agentStepInputSchema, agentStepKindSchema, hasRecordReadDemand, studyContextAnchorSchema, tutorModeSchema, uuidSchema,
  type AgentStepInput, type AgentStepKind,
} from "@aistudy/contracts";
import { z } from "zod";

const suggestedKindsSchema = z.array(agentStepKindSchema).min(1).max(5);
export const superAgentToolPlanSchema = z.object({
  steps: suggestedKindsSchema,
  queryText: z.string().trim().min(1).max(8000).optional(),
});
export type SuperAgentToolPlan = z.infer<typeof superAgentToolPlanSchema>;

export function parseSuperAgentToolCall(raw: unknown): SuperAgentToolPlan | null {
  const parsed = superAgentToolPlanSchema.safeParse(raw);
  return parsed.success ? parsed.data : null;
}

export const superAgentStepContextSchema = z.object({
  goalText: z.string().trim().min(1).max(20000).optional(),
  steerInstruction: z.string().trim().min(1).max(2000).nullish(),
  sourceIds: z.array(uuidSchema).max(32).default([]),
  sourceVersions: z.record(uuidSchema, z.number().int().nonnegative()).optional(),
  sourceVersion: z.number().int().nonnegative().optional(),
  courseId: uuidSchema.nullish(),
  conversationId: uuidSchema.nullish(),
  sourceTurnId: uuidSchema.nullish(),
  parentInteractionId: z.string().max(200).nullish(),
  mode: tutorModeSchema.optional(),
  contextAnchor: studyContextAnchorSchema.nullish(),
  observationId: uuidSchema.optional(),
  queryText: z.string().trim().min(1).max(8000).optional(),
  suggestedKinds: suggestedKindsSchema.optional(),
  toolPlan: superAgentToolPlanSchema.optional(),
  deferredKinds: z.array(agentStepKindSchema).max(4).optional(),
  deferredRevision: z.number().int().positive().optional(),
});

type StepContext = z.input<typeof superAgentStepContextSchema>;
export type SuperAgentPlanInput = StepContext & {
  goalText: string;
  sourceStates?: Readonly<Record<string, string>>;
};

const kinds = {
  sprint_draft: { stepKey: "sprint-draft", title: "Sprint draft" },
  blind_quiz: { stepKey: "blind-quiz", title: "Blind quiz" },
  candidate_cards: { stepKey: "candidate-cards", title: "Candidate cards" },
  cited_answer: { stepKey: "cited-answer", title: "Cited answer" },
  system_query: { stepKey: "system-query", title: "Study records" },
} satisfies Record<AgentStepKind, { stepKey: string; title: string }>;

function deterministicRoute(text: string) {
  const selected: AgentStepKind[] = [], queries: string[] = [];
  for (const clause of text.split(/[,;，；。!?？\n]|\band\b|并且|以及/iu).map(part => part.trim()).filter(Boolean)) {
    const dueReview = /\b(?:overdue reviews?|due reviews?|reviews? due|review queue)\b|到期复习|待复习/u.test(clause);
    const read = hasRecordReadDemand(clause) || dueReview || /\b(?:job status|learning status|progress)\b|任务状态/iu.test(clause);
    const appControl = /整理.*(?:课程|资料)|(?:创建|新建).*(?:课程|笔记|任务|卡片)|归入课程|保存到知识库|加入今日计划|记住|一键/iu.test(clause);
    const sprint = /\b(?:sprint|study plan|revision plan|study schedule)\b|冲刺|制定.*计划|复习计划/iu.test(clause);
    if (read || !sprint && /\b(?:schedule|timetable)\b|日程/iu.test(clause)) {
      selected.push("system_query");
      queries.push(dueReview ? `${clause} review queue` : clause);
      continue;
    }
    if (sprint) selected.push("sprint_draft");
    if (appControl) selected.push("cited_answer");
    if (/\b(?:quiz|test me|practice questions)\b|测验|小测|出题|考我|练习题/iu.test(clause)) selected.push("blind_quiz");
    if (/\b(?:flashcards?|candidate cards?|review cards?|cards)\b|闪卡|卡片/iu.test(clause)) selected.push("candidate_cards");
    if (/\b(?:citations?|cite|cited|explain|answer|summari[sz]e)\b|引用|解答|解释|讲解|总结/iu.test(clause)) selected.push("cited_answer");
  }
  return { selected, queries };
}

export function superAgentSourceIds(context: Pick<StepContext, "sourceIds" | "contextAnchor">): string[] {
  const ids = [...(context.sourceIds ?? []), ...(context.contextAnchor?.sourceId ? [context.contextAnchor.sourceId] : [])];
  return [...new Set(ids.map(id => id.toLowerCase()))].sort();
}

/** A structured planner can suggest kinds for ambiguous goals. All job data comes from the caller. */
export function planSuperAgentSteps(input: SuperAgentPlanInput, suggestedKinds?: unknown): AgentStepInput[] {
  return buildSteps(input, suggestedKinds);
}

function normalizeSourceStates(sourceStates?: Readonly<Record<string, string>>): Record<string, string> {
  return sourceStates ? Object.fromEntries(Object.entries(sourceStates).map(([key, value]) => [key.toLowerCase(), value])) : {};
}

function buildSteps(input: SuperAgentPlanInput, suggestedKinds?: unknown, onlyKinds?: AgentStepKind[]): AgentStepInput[] {
  const { deferredKinds: _deferredKinds, deferredRevision: _deferredRevision, ...context } = superAgentStepContextSchema.parse(input);
  const sourceIds = superAgentSourceIds(context);
  const sourceStates = normalizeSourceStates(input.sourceStates);
  const steered = deterministicRoute(context.steerInstruction ?? input.goalText);
  const toolPlan = parseSuperAgentToolCall(context.toolPlan);
  const suggested = suggestedKindsSchema.safeParse(suggestedKinds ?? context.suggestedKinds);
  const route = !steered.selected.length && !suggested.success && !toolPlan && context.steerInstruction
    ? deterministicRoute(input.goalText)
    : steered;
  const selected = onlyKinds ?? (toolPlan?.steps ?? (route.selected.length ? route.selected : suggested.data ?? ["cited_answer"]));
  const ready = sourceIds.every(id => sourceStates[id] === "ready");
  const deferredKinds = ready ? [] : [...new Set(selected.filter(kind => kind !== "system_query"))];
  const stepInput = Object.fromEntries(Object.entries({ ...context, sourceIds, suggestedKinds: suggested.data })
    .filter(([, value]) => value !== undefined));
  return Object.entries(kinds).flatMap(([key, definition]) => {
    const stepKind = agentStepKindSchema.parse(key);
    if (!selected.includes(stepKind)) return [];
    if (stepKind !== "system_query" && !ready) return [];
    // Record queries use the scoped authority and require no source content.
    return [agentStepInputSchema.parse({ ...definition, stepKind,
      stepInput: stepKind === "system_query" ? { goalText: context.goalText ?? input.goalText, steerInstruction: context.steerInstruction ?? null,
        courseId: context.courseId ?? null, sourceIds: [], conversationId: context.conversationId ?? null,
        sourceTurnId: context.sourceTurnId ?? null, parentInteractionId: context.parentInteractionId ?? null,
        ...(suggested.success ? { suggestedKinds: suggested.data } : {}),
        ...(deferredKinds.length ? { deferredKinds } : {}),
        queryText: (toolPlan?.queryText || route.queries.join("，") || context.steerInstruction || input.goalText).slice(0, 8000) }
        : stepInput,
    })];
  });
}

/** Call when the source readiness notification arrives. The repository admits the expected
 * revision and commits deduplicated jobs and outbox rows together. */
export async function fanOutWhenSourcesReady<T>(
  input: Omit<SuperAgentPlanInput, "sourceStates"> & { runId: string; expectedRevision: number },
  readSourceStates: (sourceIds: string[]) => Promise<Readonly<Record<string, string>>>,
  enqueueStepsForRevision: (input: { runId: string; expectedRevision: number; steps: AgentStepInput[] }) => Promise<T>,
): Promise<T | null> {
  const { runId, expectedRevision, deferredKinds, ...context } = input;
  const sourceIds = superAgentSourceIds(context);
  const sourceStates = normalizeSourceStates(sourceIds.length ? await readSourceStates(sourceIds) : undefined);
  if (!sourceIds.every(id => sourceStates[id] === "ready")) return null;
  const steps = buildSteps({ ...context, sourceStates }, context.suggestedKinds, deferredKinds)
    .filter(step => step.stepKind !== "system_query");
  return steps.length ? enqueueStepsForRevision({ runId, expectedRevision, steps }) : null;
}
