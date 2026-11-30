import { z } from "zod";
import { isoDateTimeSchema, uuidSchema } from "./foundation";

export const TUTOR_ESCALATION_STATUSES = [
  "pending_probe",
  "escalated",
  "acknowledged",
  "resolved",
  "dismissed",
] as const;

export type TutorEscalationStatus = (typeof TUTOR_ESCALATION_STATUSES)[number];
export const tutorEscalationStatusSchema = z.enum(TUTOR_ESCALATION_STATUSES);

export const TUTOR_ANOMALY_CATEGORIES = [
  "prerequisite_gap",
  "prompt_misread",
  "cognitive_overload",
  "compound_stall",
] as const;

export type TutorAnomalyCategory = (typeof TUTOR_ANOMALY_CATEGORIES)[number];
export const tutorAnomalyCategorySchema = z.enum(TUTOR_ANOMALY_CATEGORIES);

export const TUTOR_MICRO_PROBE_CHOICES = [
  "prerequisite_gap",
  "prompt_misread",
  "cognitive_overload",
  "still_blocked",
  "self_resolved",
] as const;

export type TutorMicroProbeChoice = (typeof TUTOR_MICRO_PROBE_CHOICES)[number];
export const tutorMicroProbeChoiceSchema = z.enum(TUTOR_MICRO_PROBE_CHOICES);

export const TUTOR_ESCALATION_TRIGGERS = [
  "probe_confirmed_blocker",
  "post_probe_repeated_failure",
] as const;

export type TutorEscalationTrigger = (typeof TUTOR_ESCALATION_TRIGGERS)[number];
export const tutorEscalationTriggerSchema = z.enum(TUTOR_ESCALATION_TRIGGERS);

export const TUTOR_ESCALATION_TARGET_KINDS = [
  "goal",
  "requirement",
  "activity",
  "block",
  "course",
  "manual",
] as const;

export type TutorEscalationTargetKind = (typeof TUTOR_ESCALATION_TARGET_KINDS)[number];
export const tutorEscalationTargetKindSchema = z.enum(TUTOR_ESCALATION_TARGET_KINDS);

export const TUTOR_ESCALATION_INPUT_SOURCE_LIMIT = 20 as const;
export const TUTOR_ESCALATION_RECORD_SOURCE_LIMIT = 100 as const;

export const tutorEscalationAttemptEventSchema = z.object({
  timestampMs: z.number().finite(),
  isCorrect: z.boolean(),
  assisted: z.boolean(),
  hasValidIntermediateSteps: z.boolean(),
  dwellMs: z.number().finite().min(0).max(86_400_000),
  latencyMs: z.number().finite().min(0).max(86_400_000).optional(),
  hintEscalations: z.number().int().min(0).max(50).optional(),
  bottomOutReached: z.boolean().optional(),
});

export type TutorEscalationAttemptEvent = z.infer<typeof tutorEscalationAttemptEventSchema>;

export const tutorEscalationSignalsSchema = z.object({
  repeatedFailure: z.boolean(),
  dwellStall: z.boolean(),
  hintSaturation: z.boolean(),
  lowVelocity: z.boolean(),
  trailingNonProductiveErrors: z.number().int().min(0),
  activeWindowDwellMs: z.number().int().min(0),
  hintEscalationCount: z.number().int().min(0),
});

export type TutorEscalationSignals = z.infer<typeof tutorEscalationSignalsSchema>;

export const tutorAnomalyEscalationRecordSchema = z.object({
  id: uuidSchema,
  courseId: uuidSchema,
  targetKey: z.string().trim().min(1).max(160),
  targetLabel: z.string().trim().min(1).max(240),
  dedupeKey: z.string().trim().min(1).max(200),
  status: tutorEscalationStatusSchema,
  category: tutorAnomalyCategorySchema,
  stage: z.union([z.literal(1), z.literal(2)]),
  consecutiveFailures: z.number().int().min(1),
  activeDwellMs: z.number().int().min(0),
  hintEscalations: z.number().int().min(0),
  probePrompt: z.string().trim().min(1).max(500),
  probeChoice: tutorMicroProbeChoiceSchema.nullable(),
  escalationTrigger: tutorEscalationTriggerSchema.nullable(),
  redactedSummary: z.string().max(1000),
  recommendedAction: z.string().trim().min(1).max(500),
  signals: tutorEscalationSignalsSchema,
  resolutionNote: z.string().max(500).nullable(),
  sourceIds: z.array(uuidSchema).max(TUTOR_ESCALATION_RECORD_SOURCE_LIMIT),
  createdAt: isoDateTimeSchema,
  updatedAt: isoDateTimeSchema,
  probeAnsweredAt: isoDateTimeSchema.nullable(),
  escalatedAt: isoDateTimeSchema.nullable(),
  acknowledgedAt: isoDateTimeSchema.nullable(),
  resolvedAt: isoDateTimeSchema.nullable(),
  dismissedAt: isoDateTimeSchema.nullable(),
});

export const tutorEscalationRecordSchema = tutorAnomalyEscalationRecordSchema;
export type TutorAnomalyEscalationRecord = z.infer<typeof tutorAnomalyEscalationRecordSchema>;

export const tutorEscalationCountsSchema = z.object({
  pendingProbe: z.number().int().min(0),
  escalated: z.number().int().min(0),
  acknowledged: z.number().int().min(0),
  resolved: z.number().int().min(0),
  dismissed: z.number().int().min(0),
  activeTotal: z.number().int().min(0),
});

export type TutorEscalationCounts = z.infer<typeof tutorEscalationCountsSchema>;

export const tutorEscalationQueueResponseSchema = z.object({
  courseId: uuidSchema,
  courseTitle: z.string(),
  counts: tutorEscalationCountsSchema,
  items: z.array(tutorAnomalyEscalationRecordSchema),
});

export type TutorEscalationQueueResponse = z.infer<typeof tutorEscalationQueueResponseSchema>;

export const tutorEscalationEvaluateInputSchema = z.object({
  action: z.literal("evaluate_attempt"),
  targetKey: z.string().trim().min(1).max(160),
  targetKind: tutorEscalationTargetKindSchema.optional(),
  targetId: uuidSchema.optional(),
  goalId: uuidSchema.optional(),
  requirementId: uuidSchema.optional(),
  activityId: uuidSchema.optional(),
  targetLabel: z.string().trim().min(1).max(240),
  dedupeKey: z.string().trim().min(1).max(200),
  nowMs: z.number().finite().optional(),
  events: z.array(tutorEscalationAttemptEventSchema).min(1).max(50),
  learnerContextNote: z.string().max(400).optional(),
  sourceIds: z.array(uuidSchema).max(TUTOR_ESCALATION_INPUT_SOURCE_LIMIT).optional(),
});

export type TutorEscalationEvaluateInput = z.infer<typeof tutorEscalationEvaluateInputSchema>;

export const tutorEscalationRespondProbeInputSchema = z.object({
  action: z.literal("respond_probe"),
  escalationId: uuidSchema,
  probeChoice: tutorMicroProbeChoiceSchema,
  learnerNote: z.string().max(400).optional(),
});

export type TutorEscalationRespondProbeInput = z.infer<typeof tutorEscalationRespondProbeInputSchema>;

export const tutorEscalationTransitionTargetStatusSchema = z.enum([
  "acknowledged",
  "resolved",
  "dismissed",
]);

export type TutorEscalationTransitionTargetStatus = z.infer<
  typeof tutorEscalationTransitionTargetStatusSchema
>;

export const tutorEscalationTransitionInputSchema = z.object({
  action: z.literal("transition_status").optional(),
  escalationId: uuidSchema,
  nextStatus: tutorEscalationTransitionTargetStatusSchema,
  resolutionNote: z.string().max(500).optional(),
});

export type TutorEscalationTransitionInput = z.infer<typeof tutorEscalationTransitionInputSchema>;

export const tutorEscalationMutationInputSchema = z.discriminatedUnion("action", [
  tutorEscalationEvaluateInputSchema,
  tutorEscalationRespondProbeInputSchema,
  z.object({
    action: z.literal("transition_status"),
    escalationId: uuidSchema,
    nextStatus: tutorEscalationTransitionTargetStatusSchema,
    resolutionNote: z.string().max(500).optional(),
  }),
]);

export type TutorEscalationMutationInput = z.infer<typeof tutorEscalationMutationInputSchema>;

export const tutorEscalationMutationOutcomeSchema = z.enum([
  "no_anomaly",
  "stage1_probe_issued",
  "stage2_escalated",
  "probe_self_resolved",
  "status_updated",
  "existing_active",
]);

export type TutorEscalationMutationOutcome = z.infer<typeof tutorEscalationMutationOutcomeSchema>;

export const tutorEscalationMutationResponseSchema = z.object({
  outcome: tutorEscalationMutationOutcomeSchema,
  record: tutorAnomalyEscalationRecordSchema.nullable(),
});

export type TutorEscalationMutationResponse = z.infer<typeof tutorEscalationMutationResponseSchema>;
