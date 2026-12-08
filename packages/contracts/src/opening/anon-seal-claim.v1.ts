import { z } from "zod";
import { uuidSchema } from "./foundation";

export const sealVisualStateSchema = z.enum([
  "unverified",
  "assisted_hollow",
  "exam_amber",
  "verified_celadon",
]);
export type SealVisualState = z.infer<typeof sealVisualStateSchema>;

export const MAX_ICEBREAKER_SEALS_PER_ACCOUNT = 2 as const;
export const ANON_SEAL_CLAIM_TICKET_TTL_SECONDS = 86_400 as const;
export const ANON_SEAL_CLAIM_TICKET_TTL_MS = ANON_SEAL_CLAIM_TICKET_TTL_SECONDS * 1_000;

export const builtinVellumExampleIdSchema = z.enum([
  "cn-green-theorem",
  "global-transformer-eq1",
]);
export type BuiltinVellumExampleId = z.infer<typeof builtinVellumExampleIdSchema>;

export const anonSealClaimTicketSchema = z
  .object({
    v: z.literal(1),
    jti: uuidSchema,
    exampleId: z.string().regex(/^[a-z][a-z0-9_-]{1,63}$/),
    atomId: z.string().regex(/^[a-z][a-z0-9_:-]{1,95}$/),
    sealState: z.literal("verified_celadon"),
    issuedAt: z.number().int().nonnegative(),
    expiresAt: z.number().int().positive(),
    clientBindHash: z.string().regex(/^[a-f0-9]{16,64}$/i),
  })
  .strict()
  .refine(
    (ticket) =>
      ticket.expiresAt > ticket.issuedAt &&
      ticket.expiresAt - ticket.issuedAt <= ANON_SEAL_CLAIM_TICKET_TTL_MS,
    "ticket expiry must be after issuedAt and within 24h TTL",
  );

export type AnonSealClaimTicket = z.infer<typeof anonSealClaimTicketSchema>;

export const RUBRIC_DIMENSIONS = [
  "core_mechanism",
  "boundary_condition",
  "intuitive_explanation",
] as const;

export const rubricDimensionSchema = z.enum(RUBRIC_DIMENSIONS);
export type RubricDimension = z.infer<typeof rubricDimensionSchema>;

export const rubricCheckPointSchema = z
  .object({
    id: rubricDimensionSchema,
    passed: z.boolean(),
    label: z.string().trim().min(1).max(200),
    explanation: z.string().trim().min(1).max(1_000),
    evidenceQuote: z.string().trim().min(1).max(500).optional(),
  })
  .strict();

export type RubricCheckPoint = z.infer<typeof rubricCheckPointSchema>;

export const errorClassificationSchema = z.enum(["slip", "misconception"]);
export type ErrorClassification = z.infer<typeof errorClassificationSchema>;

export const microFollowupDecisionSchema = z.discriminatedUnion("outcome", [
  z
    .object({
      outcome: z.literal("award_celadon_seal"),
      sealState: z.literal("verified_celadon"),
      missingPoint: z.null(),
      followupWindowSeconds: z.null(),
      writesMisconceptionMemory: z.literal(false),
    })
    .strict(),
  z
    .object({
      outcome: z.literal("trigger_micro_followup"),
      sealState: z.literal("unverified"),
      missingPoint: rubricDimensionSchema,
      followupWindowSeconds: z.literal(15),
      promptHint: z.string().trim().min(1).max(500),
      writesMisconceptionMemory: z.literal(false),
    })
    .strict(),
  z
    .object({
      outcome: z.literal("needs_review"),
      sealState: z.enum(["unverified", "assisted_hollow"]),
      missingPoints: z.array(rubricDimensionSchema).min(1).max(3),
      errorClassification: errorClassificationSchema,
      writesMisconceptionMemory: z.boolean(),
    })
    .strict()
    .refine(
      (value) =>
        value.writesMisconceptionMemory === (value.errorClassification === "misconception"),
      "only genuine misconceptions enter bitemporal misconception memory; slips never do",
    ),
]);

export type MicroFollowupDecision = z.infer<typeof microFollowupDecisionSchema>;

/**
 * Evaluates transparent 3-point rubric results (Master Bible v3.0 Ch. 8.2.3):
 * - 3/3 -> award solid celadon seal
 * - 2/3 (first attempt) -> trigger single 15s targeted micro-followup
 * - <2/3 (or post-followup miss) -> classify slip vs misconception
 */
export function evaluateRubricMicroFollowup(input: {
  checkpoints: readonly RubricCheckPoint[];
  followupAlreadyUsed?: boolean;
  followupPrompts?: Partial<Record<RubricDimension, string>>;
  errorClassification?: ErrorClassification;
  assistedExposed?: boolean;
}): MicroFollowupDecision {
  const seen = new Set<RubricDimension>();
  for (const cp of input.checkpoints) {
    rubricCheckPointSchema.parse(cp);
    seen.add(cp.id);
  }
  if (seen.size !== RUBRIC_DIMENSIONS.length) {
    throw new Error("All 3 transparent rubric points are required");
  }

  const missing = input.checkpoints.filter((cp) => !cp.passed).map((cp) => cp.id);
  if (missing.length === 0) {
    return {
      outcome: "award_celadon_seal",
      sealState: "verified_celadon",
      missingPoint: null,
      followupWindowSeconds: null,
      writesMisconceptionMemory: false,
    };
  }

  if (missing.length === 1 && !input.followupAlreadyUsed) {
    const missingPoint = missing[0]!;
    const promptHint =
      input.followupPrompts?.[missingPoint] ??
      `One quick check on ${missingPoint.replace(/_/g, " ")} to complete your celadon seal.`;
    return {
      outcome: "trigger_micro_followup",
      sealState: "unverified",
      missingPoint,
      followupWindowSeconds: 15,
      promptHint,
      writesMisconceptionMemory: false,
    };
  }

  const classification = input.errorClassification ?? "misconception";
  return {
    outcome: "needs_review",
    sealState: input.assistedExposed ? "assisted_hollow" : "unverified",
    missingPoints: missing,
    errorClassification: classification,
    writesMisconceptionMemory: classification === "misconception",
  };
}
