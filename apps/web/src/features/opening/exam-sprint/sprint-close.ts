import { isoDateTimeSchema, plannedBlockSchema, uuidSchema } from "@aistudy/contracts";
import { z } from "zod";
import { courseSprintBlockSchema, courseSprintSelectedBlocksSchema, sprintTiers } from "../../../../../../packages/domain/src/opening/sprint-budget";

export { buildSprintChecklist, sprintTiers } from "../../../../../../packages/domain/src/opening/sprint-budget";
export type { SprintChecklistCandidate, SprintChecklistEdit } from "../../../../../../packages/domain/src/opening/sprint-budget";

export const sprintMinutes = z.number().int().min(0).max(2880);
const keysAreUnique = (items: { key: string }[]) => new Set(items.map(item => item.key)).size === items.length;
const idsAreUnique = (items: string[]) => new Set(items).size === items.length;
const editsSchema = z.array(z.object({
  key: z.string().uuid(),
  tier: z.enum(sprintTiers).optional(),
  minutes: z.number().int().min(1).max(1440).optional(),
}).strict()).max(2000).refine(keysAreUnique);
const taskIds = uuidSchema.array().max(2000).refine(idsAreUnique);
const version = z.number().int().nonnegative();
const selectionSchema = z.object({
  minutes: sprintMinutes, edits: editsSchema, taskIds, blocks: courseSprintSelectedBlocksSchema.default([]),
}).strict();
const asset = z.object({ id: uuidSchema, title: z.string(), kind: z.enum(["correction", "note", "cited_work", "card"]) });
const plan = z.object({
  version, selection: selectionSchema.nullable(),
  archived: z.object({ at: isoDateTimeSchema, assets: asset.array() }).nullable(),
});
const candidate = z.object({
  key: uuidSchema, title: z.string(), minutes: z.number().int().positive().max(1440),
  dueAt: isoDateTimeSchema.nullable(), notBefore: isoDateTimeSchema.nullable(),
  requirement: z.enum(["required", "optional"]).nullable(), goalPriority: z.number().int().nullable(),
  evidence: z.enum(["needs_correction", "unverified"]).nullable(),
  taskId: uuidSchema.nullable(), protected: z.boolean(),
});

export const sprintPlanSchema = z.object({
  courseId: uuidSchema, targetDate: z.string().nullable(), examReached: z.boolean(),
  window: z.object({ start: isoDateTimeSchema, end: isoDateTimeSchema, timeZone: z.string() }),
  defaultMinutes: sprintMinutes, plan, candidates: candidate.array(), windowBlocks: courseSprintBlockSchema.array(),
});
export const sprintPlanCommandSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("save"), expectedVersion: version, selection: selectionSchema }).strict(),
  z.object({ action: z.literal("preview_archive"), examEndedConfirmed: z.boolean().optional() }).strict(),
  z.object({ action: z.literal("preview_restore") }).strict(),
  z.object({ action: z.literal("archive"), previewId: uuidSchema, assetIds: uuidSchema.array().refine(idsAreUnique),
    examEndedConfirmed: z.boolean().optional() }).strict(),
  z.object({ action: z.literal("restore"), previewId: uuidSchema }).strict(),
]);
export const sprintPlanResultSchema = z.object({ plan, preview: z.object({
  id: uuidSchema, action: z.enum(["archive", "restore"]),
  tasks: z.object({ id: uuidSchema, title: z.string() }).array(),
  blocks: plannedBlockSchema.array(), assets: asset.array(),
}).nullable() });

export type SprintPlan = z.infer<typeof sprintPlanSchema>;
export type SprintPlanCommand = z.infer<typeof sprintPlanCommandSchema>;
export type SprintPlanResult = z.infer<typeof sprintPlanResultSchema>;
