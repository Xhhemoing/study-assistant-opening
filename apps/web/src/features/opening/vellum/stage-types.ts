import { z } from "zod";

/**
 * V1.0 minimal 4-field structural anchor `{ srcId, page, segId?, eqHash? }`
 * with forward-compatible optional V1.1 slots (`v`, `bbox`, `t`, `sheet`).
 */
export const vellumAnchorV1Schema = z.object({
  srcId: z.string().uuid(),
  page: z.number().int().positive(),
  segId: z.string().min(1).max(120).optional(),
  eqHash: z
    .string()
    .regex(/^[a-f0-9]{8,64}$/i)
    .optional(),
  // V1.1 reserved optional slots (accepted by validation, unused for sync V1.0 DOM jumps)
  v: z.number().int().nonnegative().optional(),
  bbox: z.tuple([z.number(), z.number(), z.number(), z.number()]).optional(),
  t: z.number().int().nonnegative().optional(),
  sheet: z.string().max(120).optional(),
});

export type VellumAnchorV1 = z.infer<typeof vellumAnchorV1Schema>;

/** Alias aligned with Master Bible v3.0 naming. */
export const sourceAnchorV1Schema = vellumAnchorV1Schema;
export type SourceAnchorV1 = VellumAnchorV1;

export const symbolPerspectiveAnchorSchema = z.object({
  id: z.string().min(1).max(64),
  symbol: z.string().min(1).max(32),
  definition: z.string().min(1).max(400),
  latex: z.string().min(1).max(240).optional(),
  anchor: vellumAnchorV1Schema,
});

export type SymbolPerspectiveAnchor = z.infer<typeof symbolPerspectiveAnchorSchema>;

export const starterBlindCardSchema = z.object({
  questionId: z.string().min(1).max(120),
  prompt: z.string().min(1).max(500),
  choices: z.array(z.string().min(1)).min(2).max(4).optional(),
  runId: z.string().uuid(),
  stepJobId: z.string().uuid(),
});

export type StarterBlindCard = z.infer<typeof starterBlindCardSchema>;

export const icebreakerPackSchema = z.object({
  sourceId: z.string().uuid(),
  sourceVersion: z.number().int().nonnegative(),
  status: z.enum(["pending", "ready", "skipped"]),
  symbols: z.array(symbolPerspectiveAnchorSchema).max(3),
  starterBlindCard: starterBlindCardSchema.nullable(),
});

export type IcebreakerPack = z.infer<typeof icebreakerPackSchema>;

export const stageSubModeSchema = z.enum(["original", "reading", "graph"]);
export type StageSubMode = z.infer<typeof stageSubModeSchema>;

export const readingSegmentBlockSchema = z.object({
  segId: z.string().min(1).max(120),
  page: z.number().int().positive(),
  kind: z.enum(["paragraph", "heading", "display_equation"]),
  sourceText: z.string(),
  translatedText: z.string().optional(),
  eqHash: z
    .string()
    .regex(/^[a-f0-9]{8,64}$/i)
    .optional(),
  latex: z.string().optional(),
  lowConfidenceOcr: z.boolean().optional(),
});

export type ReadingSegmentBlock = z.infer<typeof readingSegmentBlockSchema>;

export const presetLabIdSchema = z.enum(["attention-eq1", "greens-singularity"]);
export type PresetLabId = z.infer<typeof presetLabIdSchema>;

export const portalPayloadSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("symbol"),
    item: symbolPerspectiveAnchorSchema,
  }),
  z.object({
    kind: z.literal("equation"),
    eqHash: z.string().min(1).max(64),
    latex: z.string().min(1).max(2000),
    anchor: vellumAnchorV1Schema,
    presetLabId: presetLabIdSchema.optional(),
  }),
  z.object({
    kind: z.literal("citation"),
    label: z.string().min(1).max(240),
    excerpt: z.string().min(1).max(2000),
    anchor: vellumAnchorV1Schema,
  }),
  z.object({
    kind: z.literal("ocr_suspect"),
    segId: z.string().min(1).max(120),
    rawText: z.string().min(1).max(2000),
    anchor: vellumAnchorV1Schema,
  }),
]);

export type PortalPayload = z.infer<typeof portalPayloadSchema>;

/** Normalized 0..1000 crop coordinates for zero-inline-style SVG overlays. */
export const normalizedCropRectSchema = z.object({
  page: z.number().int().positive(),
  x: z.number().min(0).max(1000),
  y: z.number().min(0).max(1000),
  w: z.number().min(0).max(1000),
  h: z.number().min(0).max(1000),
});

export type NormalizedCropRect = z.infer<typeof normalizedCropRectSchema>;
