import { z } from "zod";
import { learningAgendaSchema } from "./learning-agenda";
import { calendarDateSchema, isoDateTimeSchema, ordinaryPlanClientKeySchema, uuidSchema } from "./foundation";
import { planDraftSchema, plannedBlockSchema } from "./planning";
import { taskItemSchema } from "./planning-tasks";
import { learningGoalSchema } from "./learning-goals";

export const learningManagementSettingsSchema = z.object({ dailyMinutes: z.number().int().min(1).max(600), bufferMinutes: z.number().int().min(0).max(120), revision: z.number().int().positive(), updatedAt: isoDateTimeSchema }).strict().refine(value => value.bufferMinutes < value.dailyMinutes, "Buffer must be smaller than daily budget");
export const learningActivityBudgetSchema = z.object({ localDate: calendarDateSchema, timeZone: z.string().min(1).max(80), minutes: z.number().finite().positive().max(1440),
  budgetRevision: z.number().int().positive().optional(), goalId: uuidSchema.optional(), goalIds: z.array(uuidSchema).max(200).optional(), goalRevision: z.number().int().positive().optional() }).strict();
export const learningManagementCommandSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("settings"), dailyMinutes: z.number().int().min(1).max(600), bufferMinutes: z.number().int().min(0).max(120), expectedRevision: z.number().int().nonnegative() }).strict(),
  z.object({ action: z.literal("preview"), date: calendarDateSchema, expectedAcceptedVersion: z.number().int().nonnegative(), expectedBudgetRevision: z.number().int().positive(), clientKey: ordinaryPlanClientKeySchema }).strict(),
  z.object({ action: z.literal("confirm"), draftId: uuidSchema, expectedBaseVersion: z.number().int().nonnegative(), clientKey: z.string().min(8).max(200) }).strict(),
]);
export const debtWriteDownOptionsSchema = z.object({
  enabled: z.boolean(),
  spreadDays: z.number().int().min(1).max(90).optional(),
  dailyCapCards: z.number().int().min(1).max(200).optional(),
}).strict();
export const debtWriteDownDaySliceSchema = z.object({
  dayOffset: z.number().int().nonnegative(),
  localDate: calendarDateSchema,
  count: z.number().int().nonnegative(),
}).strict();
export const debtWriteDownSummarySchema = z.object({
  enabled: z.boolean(),
  evaluatedOverdueCards: z.number().int().nonnegative(),
  rescheduledCards: z.number().int().nonnegative(),
  retainedTodayCards: z.number().int().nonnegative(),
  spreadDays: z.number().int().min(1).max(90),
  dailyCapCards: z.number().int().min(1).max(200),
  scheduleByDay: z.array(debtWriteDownDaySliceSchema),
  preservedStabilityGuaranteed: z.literal(true),
  executedAt: isoDateTimeSchema,
}).strict();
export const woopPlanSchema = z.object({
  wish: z.string().trim().min(1).max(500),
  outcome: z.string().trim().min(1).max(500),
  obstacle: z.string().trim().min(1).max(500),
  ifThenPlan: z.string().trim().min(1).max(500),
}).strict();
export const synthesisArtifactKindSchema = z.enum([
  "structured_critique_note",
  "teach_back_recording",
  "runnable_verified_solution",
  "multi_draft_essay",
]);
export const synthesisArtifactStatusSchema = z.enum(["planned", "in_progress", "completed"]);
export const synthesisArtifactCycleSchema = z.object({
  artifactKind: synthesisArtifactKindSchema,
  cycleStartDate: calendarDateSchema,
  dueDate: calendarDateSchema,
  title: z.string().trim().min(1).max(240),
  status: synthesisArtifactStatusSchema,
  summary: z.string().trim().max(2000).optional(),
}).strict().refine(
  value => value.dueDate >= value.cycleStartDate,
  "Artifact cycle dueDate must not precede cycleStartDate",
);
export const goalHibernationInputSchema = z.object({
  hibernating: z.boolean().optional(),
  reason: z.string().trim().max(500).nullable().optional(),
}).strict();
export const goalHibernationStateSchema = z.object({
  hibernating: z.boolean(),
  hibernatedAt: isoDateTimeSchema.nullable(),
  resumedAt: isoDateTimeSchema.nullable(),
  reason: z.string().trim().max(500).nullable().optional(),
}).strict();
export const goalLongTermCommitmentSchema = z.object({
  goalId: uuidSchema,
  title: z.string(),
  courseIds: z.array(uuidSchema),
  revision: z.number().int().positive(),
  lifecycle: z.enum(["active", "maintenance", "reduced", "paused", "archived", "stopped"]),
  maintenanceIntervalDays: z.number().int().min(1).max(365).nullable(),
  hibernation: goalHibernationStateSchema,
  woop: woopPlanSchema.nullable(),
  artifactCycle: synthesisArtifactCycleSchema.nullable(),
  lastDebtWriteDown: debtWriteDownSummarySchema.nullable(),
}).strict();
export const learningRecoveryCommandSchema = z.object({ action: z.enum(["continue", "shorten", "replan"]), activityId: uuidSchema.nullable(), taskId: uuidSchema.nullable(), minutes: z.number().int().min(5).max(240).optional(), date: calendarDateSchema, expectedAcceptedVersion: z.number().int().nonnegative(), expectedBudgetRevision: z.number().int().nonnegative(), clientKey: ordinaryPlanClientKeySchema }).strict();
export const learningLifecycleQuerySchema = z.object({
  action: z.literal("list"),
  courseId: uuidSchema.optional(),
  goalId: uuidSchema.optional(),
}).strict();
export const learningLifecycleWriteCommandSchema = z.object({
  goalId: uuidSchema,
  expectedRevision: z.number().int().nonnegative(),
  lifecycle: z.enum(["active", "maintenance", "reduced", "paused", "archived", "stopped"]),
  maintenanceIntervalDays: z.number().int().min(1).max(365).nullable().optional(),
  acceptedPolicy: z.literal("keep"),
  hibernation: goalHibernationInputSchema.optional(),
  debtWriteDown: debtWriteDownOptionsSchema.optional(),
  woop: woopPlanSchema.nullable().optional(),
  artifactCycle: synthesisArtifactCycleSchema.nullable().optional(),
  includeCommitment: z.boolean().optional(),
  clientKey: z.string().min(8).max(200).optional(),
}).strict();
export const learningLifecycleCommandSchema = z.union([
  learningLifecycleWriteCommandSchema,
  learningLifecycleQuerySchema,
]);
export const learningCardSessionCommandSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("start"), budgetMinutes: z.number().int().min(1).max(120), cardIds: z.array(uuidSchema).min(1).max(200), goalIds: z.array(uuidSchema).max(40).default([]), clientKey: z.string().min(8).max(200) }).strict(),
  z.object({ action: z.literal("stop"), activityId: uuidSchema, expectedRevision: z.number().int().positive(), elapsedSeconds: z.number().int().min(0).max(43200), reviewedCardIds: z.array(uuidSchema).max(200), reason: z.enum(["time_used", "finished", "pause"]) }).strict(),
]);
export const learningCardSessionSchema = z.object({ activityId: uuidSchema, status: z.enum(["active", "paused", "completed"]), revision: z.number().int().positive(), cardIds: z.array(uuidSchema), reviewedCardIds: z.array(uuidSchema), budgetMinutes: z.number().int().positive(), elapsedSeconds: z.number().int().nonnegative(), startedAt: isoDateTimeSchema, stoppedAt: isoDateTimeSchema.nullable(), href: z.string() }).strict();
export const learningManagementOverviewSchema = z.object({
  date: calendarDateSchema, timeZone: z.string(), budget: learningManagementSettingsSchema.nullable(), acceptedVersion: z.number().int().nonnegative(),
  acceptedBlocks: z.array(plannedBlockSchema), committedMinutes: z.number().nonnegative(), remainingMinutes: z.number().nonnegative(), overcommittedMinutes: z.number().nonnegative(),
  tasks: z.array(taskItemSchema), recovery: z.object({ kind: z.enum(["continue", "replan", "none"]), activityId: uuidSchema.nullable(), taskId: uuidSchema.nullable(), href: z.string().nullable(), agenda: learningAgendaSchema.nullable().optional() }).strict(),
  warnings: z.array(z.string()), cardSessions: z.array(learningCardSessionSchema),
  maintenanceTasks: z.array(z.object({ taskId: uuidSchema, goalId: uuidSchema, requirementId: uuidSchema, version: z.number().int().positive() }).strict()).default([]),
}).strict();
export const learningMaintenanceStartSchema = z.object({ taskId: uuidSchema, expectedVersion: z.number().int().positive(), clientKey: z.string().min(8).max(200) }).strict();
export const learningManagementResultSchema = z.object({ overview: learningManagementOverviewSchema, draft: planDraftSchema.nullable() }).strict();
export const learningRecoveryResultSchema = z.union([learningManagementResultSchema, z.object({ href: z.string(), activityId: uuidSchema.nullable(), taskId: uuidSchema.nullable() }).strict()]);
export const learningLifecycleCommitmentsResultSchema = z.object({
  commitments: z.array(goalLongTermCommitmentSchema),
}).strict();
export const learningLifecycleResultSchema = z.object({
  goal: learningGoalSchema,
  acceptedPolicy: z.literal("keep"),
  message: z.string(),
  hibernation: goalHibernationStateSchema.optional(),
  woop: woopPlanSchema.nullable().optional(),
  artifactCycle: synthesisArtifactCycleSchema.nullable().optional(),
  debtWriteDown: debtWriteDownSummarySchema.nullable().optional(),
}).strict();
export const learningManagementDraftMetadataSchema = z.object({ budgetRevision: z.number().positive().int(), localDate: calendarDateSchema,
  goalRevisions: z.array(z.object({ goalId: uuidSchema, revision: z.number().int().positive() }).strict()).max(200),
}).strict();
export type LearningManagementSettings = z.infer<typeof learningManagementSettingsSchema>;
export type LearningManagementOverview = z.infer<typeof learningManagementOverviewSchema>;
export type LearningCardSession = z.infer<typeof learningCardSessionSchema>;
export type DebtWriteDownOptions = z.infer<typeof debtWriteDownOptionsSchema>;
export type DebtWriteDownSummary = z.infer<typeof debtWriteDownSummarySchema>;
export type WoopPlan = z.infer<typeof woopPlanSchema>;
export type SynthesisArtifactKind = z.infer<typeof synthesisArtifactKindSchema>;
export type SynthesisArtifactStatus = z.infer<typeof synthesisArtifactStatusSchema>;
export type SynthesisArtifactCycle = z.infer<typeof synthesisArtifactCycleSchema>;
export type GoalHibernationState = z.infer<typeof goalHibernationStateSchema>;
export type GoalLongTermCommitment = z.infer<typeof goalLongTermCommitmentSchema>;
export type LearningLifecycleQuery = z.infer<typeof learningLifecycleQuerySchema>;
export type LearningLifecycleWriteCommand = z.infer<typeof learningLifecycleWriteCommandSchema>;
export type LearningLifecycleCommand = z.infer<typeof learningLifecycleCommandSchema>;
export type LearningLifecycleCommitmentsResult = z.infer<typeof learningLifecycleCommitmentsResultSchema>;
export type LearningLifecycleResult = z.infer<typeof learningLifecycleResultSchema>;
