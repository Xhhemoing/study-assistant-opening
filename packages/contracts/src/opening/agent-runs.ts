import { z } from "zod";

const id = z.string().uuid();
const revision = z.number().int().positive();
const text = z.string().trim().min(1);
const instruction = text.max(2000);
const stepKey = text.max(120);
const jsonObject = z.record(z.string(), z.json());

export const openingJobKindSchema = z.enum([
  "parse", "tutor", "retest", "remind", "build-course-knowledge", "parse-media", "extract-study-actions",
  "compile-teaching-unit", "index-source", "tutor-metadata", "recognize-photo-question", "grade-observation", "agent-step",
]);
export const agentStepKindSchema = z.enum(["sprint_draft", "blind_quiz", "candidate_cards", "cited_answer", "system_query"]);
export const agentRunStatusSchema = z.enum(["queued", "running", "completed", "partial_failed", "failed", "cancelled", "outcome_unknown"]);
export const agentStepStateSchema = z.enum(["queued", "running", "succeeded", "failed", "cancelled", "outcome_unknown"]);

export const agentStepCitationSchema = z.strictObject({
  sourceId: id, sourceVersion: z.number().int().nonnegative(), page: revision.optional(), label: text, excerpt: text.optional(),
});
export const agentStepArtifactRefSchema = z.strictObject({
  kind: z.enum(["citation", "candidate_cards", "sprint_draft", "blind_quiz", "learning_receipt", "proposal"]),
  targetId: text, sourceId: id.optional(), sourceVersion: z.number().int().nonnegative().optional(),
  page: revision.optional(), proposalId: id.optional(), label: text.optional(),
});
export const blindQuizPublicQuestionSchema = z.strictObject({
  questionId: text, prompt: text, choices: z.array(text).optional(), difficulty: text.optional(), conceptKey: text.optional(),
});
export const blindQuizReferenceSchema = z.strictObject({
  questionId: text.max(200), answer: text.max(4000),
  keyPoints: z.array(text.max(500)).max(8).optional(),
  correctChoice: text.max(4000).optional(),
});
export const blindQuizCheckRequestSchema = z.strictObject({
  stepJobId: id,
  answers: z.array(z.strictObject({ questionId: text.max(200), answer: z.string().max(4000) })).min(1).max(12),
});
export const blindQuizCheckResponseSchema = z.strictObject({
  feedback: z.array(blindQuizReferenceSchema.extend({ correct: z.boolean().nullable() })).max(12),
});
export const agentCandidateCardSchema = z.object({ front: text.max(4000), back: text.max(4000) });
const actionIdentity = { id: text.max(200), label: text.max(240) } as const;
const optionalCourseId = id.optional();
const appActionBase = z.object(actionIdentity).strict();
const internalOpeningHref = z.string().trim().min(1).max(500).regex(/^\/opening\/[^\\\s]*$/u).refine(value => {
  try {
    const parsed = new URL(value, "https://opening.invalid");
    return parsed.origin === "https://opening.invalid" && parsed.pathname.startsWith("/opening/")
      && !value.includes("\\") && !parsed.pathname.includes("\\") && !parsed.pathname.split("/").includes("..") && !/%2e|%2f|%5c/i.test(value);
  } catch { return false; }
}, "href must be an internal opening route");
export const agentAppActionSchema = z.discriminatedUnion("kind", [
  appActionBase.extend({ kind: z.literal("create_course"), title: text.max(240), goal: text.max(2000).optional(), examDate: z.string().date().optional() }),
  appActionBase.extend({ kind: z.literal("attach_material_to_course"), courseId: id, sourceId: id, role: z.enum(["core", "optional", "reference", "archive"]).optional() }),
  appActionBase.extend({ kind: z.literal("organize_course_from_materials"), title: text.max(240), goal: text.max(2000).optional(), sourceIds: z.array(id).min(1).max(32), startLearning: z.boolean().optional() }),
  appActionBase.extend({ kind: z.literal("create_review_cards"), cards: z.array(agentCandidateCardSchema).min(1).max(8), courseId: optionalCourseId }),
  appActionBase.extend({ kind: z.literal("create_study_note"), title: text.max(240), content: text.max(12000), courseId: optionalCourseId }),
  appActionBase.extend({ kind: z.literal("create_study_task"), title: text.max(240), minutes: z.number().int().positive().max(1440).optional(), courseId: optionalCourseId, dueDate: z.string().datetime().optional() }),
  appActionBase.extend({ kind: z.literal("save_memory"), text: text.max(4000), courseId: optionalCourseId }),
  appActionBase.extend({ kind: z.literal("open_route"), href: internalOpeningHref }),
]);
export const agentThinkingTraceSchema = z.strictObject({ phase: text.max(240), detail: text.max(2000).optional(), at: z.iso.datetime().optional() });
export const agentAppActionExecuteSchema = z.strictObject({ actionId: text.max(200) });
export const agentStepPublicResultSchema = z.strictObject({
  summaryText: z.string(), citations: z.array(agentStepCitationSchema), proposalIds: z.array(id),
  artifactRefs: z.array(agentStepArtifactRefSchema), blindQuizQuestions: z.array(blindQuizPublicQuestionSchema).optional(),
  sprintHeadline: text.optional(), candidateCardCount: z.number().int().nonnegative().optional(), outcomeUnknownNotice: text.optional(),
  candidateCards: z.array(agentCandidateCardSchema.strict()).max(8).optional(),
  appActions: z.array(agentAppActionSchema).max(8).optional(),
  thinkingTrace: z.array(agentThinkingTraceSchema).max(16).optional(),
});

// Stored worker results may contain private siblings at any object level. Use the
// same field definitions as the public wire schema and strip at every object boundary.
const storedPublicResult = agentStepPublicResultSchema.strip().extend({
  citations: z.array(agentStepCitationSchema.strip()).default([]),
  proposalIds: z.array(id).default([]),
  artifactRefs: z.array(agentStepArtifactRefSchema.strip()).default([]),
  blindQuizQuestions: z.array(blindQuizPublicQuestionSchema.strip()).optional(),
  candidateCards: z.array(agentCandidateCardSchema).max(8).optional(),
  appActions: z.array(z.discriminatedUnion("kind", [
    appActionBase.extend({ kind: z.literal("create_course"), title: text.max(240), goal: text.max(2000).optional(), examDate: z.string().date().optional() }).strip(),
    appActionBase.extend({ kind: z.literal("attach_material_to_course"), courseId: id, sourceId: id, role: z.enum(["core", "optional", "reference", "archive"]).optional() }).strip(),
    appActionBase.extend({ kind: z.literal("organize_course_from_materials"), title: text.max(240), goal: text.max(2000).optional(), sourceIds: z.array(id).min(1).max(32), startLearning: z.boolean().optional() }).strip(),
    appActionBase.extend({ kind: z.literal("create_review_cards"), cards: z.array(agentCandidateCardSchema.strip()).min(1).max(8), courseId: optionalCourseId }).strip(),
    appActionBase.extend({ kind: z.literal("create_study_note"), title: text.max(240), content: text.max(12000), courseId: optionalCourseId }).strip(),
    appActionBase.extend({ kind: z.literal("create_study_task"), title: text.max(240), minutes: z.number().int().positive().max(1440).optional(), courseId: optionalCourseId, dueDate: z.string().datetime().optional() }).strip(),
    appActionBase.extend({ kind: z.literal("save_memory"), text: text.max(4000), courseId: optionalCourseId }).strip(),
    appActionBase.extend({ kind: z.literal("open_route"), href: internalOpeningHref }).strip(),
  ])).max(8).optional(),
  thinkingTrace: z.array(agentThinkingTraceSchema.strip()).max(16).optional(),
});
export function sanitizeAgentStepPublicResult(raw: unknown): AgentStepPublicResult | null {
  const projected = storedPublicResult.safeParse(raw);
  return projected.success ? projected.data : null;
}

export const agentStepInputSchema = z.strictObject({
  stepKey, stepKind: agentStepKindSchema, title: text, stepInput: jsonObject.optional(),
});
export const agentStepSnapshotSchema = z.strictObject({
  jobId: id, runId: id, revision, stepKey, stepKind: agentStepKindSchema, title: text, state: agentStepStateSchema,
  result: agentStepPublicResultSchema.nullable(),
  error: z.strictObject({ code: text, message: text, retryable: z.boolean().optional() }).nullable(),
  createdAt: z.iso.datetime(), updatedAt: z.iso.datetime(),
});
export const agentRunSnapshotSchema = z.strictObject({
  id, workspaceId: id, userId: id, conversationId: id, sourceTurnId: id, courseId: id.nullable(), revision,
  status: agentRunStatusSchema, goalSummary: instruction, steerInstruction: instruction.nullable(),
  parentInteractionId: text.max(200).nullable(), steps: z.array(agentStepSnapshotSchema),
  createdAt: z.iso.datetime(), updatedAt: z.iso.datetime(),
});

export const createAgentRunRequestSchema = z.strictObject({
  conversationId: id, sourceTurnId: id, goalSummary: instruction, courseId: id.nullish(),
  parentInteractionId: text.max(200).nullish(), context: jsonObject.optional(), steps: z.array(agentStepInputSchema).optional(),
});
export const createAgentRunResponseSchema = z.strictObject({
  run: agentRunSnapshotSchema, replayed: z.boolean(), turnId: id.optional(), jobId: id.optional(),
});
export const steerAgentRunRequestSchema = z.strictObject({
  instruction, expectedRevision: revision.optional(), steps: z.array(agentStepInputSchema).optional(),
});
export const steerAgentRunResponseSchema = z.strictObject({ run: agentRunSnapshotSchema });
export const cancelAgentRunRequestSchema = z.strictObject({ expectedRevision: revision.optional() });
export const cancelAgentRunResponseSchema = z.strictObject({ run: agentRunSnapshotSchema, replayed: z.boolean() });

export type OpeningJobKind = z.infer<typeof openingJobKindSchema>;
export type AgentStepKind = z.infer<typeof agentStepKindSchema>;
export type AgentRunStatus = z.infer<typeof agentRunStatusSchema>;
export type AgentStepState = z.infer<typeof agentStepStateSchema>;
export type AgentStepCitation = z.infer<typeof agentStepCitationSchema>;
export type AgentStepArtifactRef = z.infer<typeof agentStepArtifactRefSchema>;
export type BlindQuizPublicQuestion = z.infer<typeof blindQuizPublicQuestionSchema>;
export type AgentStepPublicResult = z.infer<typeof agentStepPublicResultSchema>;
export type AgentAppAction = z.infer<typeof agentAppActionSchema>;
export type AgentThinkingTrace = z.infer<typeof agentThinkingTraceSchema>;
export type AgentAppActionExecute = z.infer<typeof agentAppActionExecuteSchema>;
export type AgentStepInput = z.infer<typeof agentStepInputSchema>;
export type AgentStepSnapshot = z.infer<typeof agentStepSnapshotSchema>;
export type AgentRunSnapshot = z.infer<typeof agentRunSnapshotSchema>;
export type CreateAgentRunRequest = z.infer<typeof createAgentRunRequestSchema>;
export type CreateAgentRunResponse = z.infer<typeof createAgentRunResponseSchema>;
export type SteerAgentRunRequest = z.infer<typeof steerAgentRunRequestSchema>;
export type SteerAgentRunResponse = z.infer<typeof steerAgentRunResponseSchema>;
export type CancelAgentRunRequest = z.infer<typeof cancelAgentRunRequestSchema>;
export type CancelAgentRunResponse = z.infer<typeof cancelAgentRunResponseSchema>;
