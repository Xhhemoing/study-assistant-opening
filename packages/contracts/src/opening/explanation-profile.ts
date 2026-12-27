import { z } from "zod";

/** Eight high-comprehension explanation modalities across Kaoyan Math & CS 408. */
export const EXPLANATION_FORMS = [
  "analogy",
  "comparison_table",
  "flow_diagram",
  "state_trace",
  "tiny_example",
  "symbol_translation",
  "pitfall_card",
  "feynman_check",
] as const;

export const explanationFormSchema = z.enum(EXPLANATION_FORMS);
export type ExplanationForm = z.infer<typeof explanationFormSchema>;

export const emphasisLevelSchema = z.enum(["normal", "emphasized", "hard_locked"]);
export type ExplanationEmphasisLevel = z.infer<typeof emphasisLevelSchema>;

export const explanationRuleScopeSchema = z.enum(["global", "math", "cs408"]);
export type ExplanationRuleScope = z.infer<typeof explanationRuleScopeSchema>;

export const NEGATIVE_RULE_CODES = [
  "no_formula_first",
  "no_rhetorical_questions",
  "no_pure_english",
  "no_wall_of_text",
  "no_skip_steps",
  "no_jargon_without_plain",
  "no_sycophancy_fluff",
] as const;

export const negativeRuleCodeSchema = z.enum(NEGATIVE_RULE_CODES);
export type NegativeRuleCode = z.infer<typeof negativeRuleCodeSchema>;

export const explanationConflictTagSchema = z.enum([
  "opening_lead",
  "heading_policy",
  "length_budget",
  "language_policy",
  "questioning_style",
  "modality_density",
]);
export type ExplanationConflictTag = z.infer<typeof explanationConflictTagSchema>;

export const explanationOpeningLeadSchema = z.enum([
  "direct_answer",
  "intuition_first",
  "analogy_hook",
  "example_first",
]);
export type ExplanationOpeningLead = z.infer<typeof explanationOpeningLeadSchema>;

export const explanationDensityValueSchema = z.enum(["concise", "balanced", "deep"]);
export type ExplanationDensityValue = z.infer<typeof explanationDensityValueSchema>;

export const explanationLanguageValueSchema = z.enum(["zh-CN", "en", "bilingual_zh_main"]);
export type ExplanationLanguageValue = z.infer<typeof explanationLanguageValueSchema>;

/** Four learner mastery/preparation stages that adapt explanation altitude, prerequisite bridge & pacing. */
export const LEARNER_STAGES = [
  "foundation",
  "standard",
  "intensive",
  "sprint",
] as const;

export const learnerStageSchema = z.enum(LEARNER_STAGES);
export type LearnerStage = z.infer<typeof learnerStageSchema>;

export const lockedFormRuleSchema = z
  .object({
    form: explanationFormSchema,
    scope: explanationRuleScopeSchema,
    emphasisLevel: emphasisLevelSchema,
    hitCount: z.number().int().min(1).max(999),
    updatedAt: z.string().datetime({ offset: true }),
  })
  .strict();
export type LockedFormRule = z.infer<typeof lockedFormRuleSchema>;

export const lockedNegativeRuleSchema = z
  .object({
    code: negativeRuleCodeSchema,
    scope: explanationRuleScopeSchema,
    emphasisLevel: emphasisLevelSchema,
    conflictTags: z.array(explanationConflictTagSchema).max(4),
    hitCount: z.number().int().min(1).max(999),
    updatedAt: z.string().datetime({ offset: true }),
  })
  .strict();
export type LockedNegativeRule = z.infer<typeof lockedNegativeRuleSchema>;

export const pinnedDirectiveSchema = z
  .object({
    id: z.string().regex(/^[a-zA-Z0-9_-]{4,36}$/),
    scope: explanationRuleScopeSchema,
    directive: z.string().trim().min(2).max(120),
    emphasisLevel: emphasisLevelSchema,
    conflictTags: z.array(explanationConflictTagSchema).max(4),
    enabled: z.boolean(),
    updatedAt: z.string().datetime({ offset: true }),
  })
  .strict();
export type PinnedExplanationDirective = z.infer<typeof pinnedDirectiveSchema>;

export const explanationStructureSchema = z
  .object({
    openingLead: explanationOpeningLeadSchema.optional(),
    allowHeadings: z.boolean().optional(),
    emphasisLevel: emphasisLevelSchema,
  })
  .strict();
export type ExplanationStructurePref = z.infer<typeof explanationStructureSchema>;

export const explanationProfileSchema = z
  .object({
    schemaVersion: z.literal(1),
    preferredForms: z.array(lockedFormRuleSchema).max(8),
    forbiddenRules: z.array(lockedNegativeRuleSchema).max(7),
    structure: explanationStructureSchema.optional(),
    learnerStage: z
      .object({
        value: learnerStageSchema,
        emphasisLevel: emphasisLevelSchema,
      })
      .strict()
      .optional(),
    density: z
      .object({
        value: explanationDensityValueSchema,
        emphasisLevel: emphasisLevelSchema,
      })
      .strict()
      .optional(),
    language: z
      .object({
        primary: explanationLanguageValueSchema,
        keepEnglishTerms: z.boolean(),
        emphasisLevel: emphasisLevelSchema,
      })
      .strict()
      .optional(),
    pinnedDirectives: z.array(pinnedDirectiveSchema).max(5),
    autoJingwei: z.boolean(),
    updatedAt: z.string().datetime({ offset: true }),
  })
  .strict();

export type ExplanationProfileV1 = z.infer<typeof explanationProfileSchema>;

/** Narrow write contract for PATCH /api/opening/preferences/explanation-profile. */
export const explanationProfilePatchRequestSchema = z
  .object({
    addForms: z
      .array(
        z
          .object({
            form: explanationFormSchema,
            scope: explanationRuleScopeSchema.default("global"),
            emphasisLevel: emphasisLevelSchema.default("emphasized"),
          })
          .strict(),
      )
      .max(8)
      .optional(),
    removeForms: z.array(explanationFormSchema).max(8).optional(),
    addForbidden: z
      .array(
        z
          .object({
            code: negativeRuleCodeSchema,
            scope: explanationRuleScopeSchema.default("global"),
            emphasisLevel: emphasisLevelSchema.default("emphasized"),
          })
          .strict(),
      )
      .max(7)
      .optional(),
    removeForbidden: z.array(negativeRuleCodeSchema).max(7).optional(),
    structure: explanationStructureSchema.nullable().optional(),
    learnerStage: z
      .object({
        value: learnerStageSchema,
        emphasisLevel: emphasisLevelSchema.default("emphasized"),
      })
      .strict()
      .nullable()
      .optional(),
    density: z
      .object({
        value: explanationDensityValueSchema,
        emphasisLevel: emphasisLevelSchema.default("emphasized"),
      })
      .strict()
      .nullable()
      .optional(),
    language: z
      .object({
        primary: explanationLanguageValueSchema,
        keepEnglishTerms: z.boolean().default(true),
        emphasisLevel: emphasisLevelSchema.default("emphasized"),
      })
      .strict()
      .nullable()
      .optional(),
    addPinnedDirective: z
      .object({
        directive: z.string().trim().min(2).max(120),
        scope: explanationRuleScopeSchema.default("global"),
        emphasisLevel: emphasisLevelSchema.default("emphasized"),
      })
      .strict()
      .optional(),
    removePinnedDirectiveId: z.string().regex(/^[a-zA-Z0-9_-]{4,36}$/).optional(),
    togglePinnedDirective: z
      .object({
        id: z.string().regex(/^[a-zA-Z0-9_-]{4,36}$/),
        enabled: z.boolean(),
      })
      .strict()
      .optional(),
    autoJingwei: z.boolean().optional(),
    resetAll: z.boolean().optional(),
  })
  .strict();

export type ExplanationProfilePatchRequest = z.infer<typeof explanationProfilePatchRequestSchema>;

/** Transient compiled contract passed through ProviderInput for prompt serialization & verification. */
export const compiledExplanationContractSchema = z
  .object({
    activeConflictTags: z.array(explanationConflictTagSchema).max(6),
    mustForms: z.array(explanationFormSchema).max(4),
    mustNotCodes: z.array(negativeRuleCodeSchema).max(7),
    hardLockedForms: z.array(explanationFormSchema).max(4),
    hardLockedForbidden: z.array(negativeRuleCodeSchema).max(7),
    openingLead: explanationOpeningLeadSchema,
    learnerStage: learnerStageSchema,
    allowHeadings: z.boolean(),
    density: explanationDensityValueSchema,
    language: explanationLanguageValueSchema,
    keepEnglishTerms: z.boolean(),
    pinnedDirectives: z.array(z.string().min(1).max(120)).max(5),
    skeletonSlots: z.array(z.string().min(1).max(240)).max(5),
    systemContractSuffix: z.string().max(8000),
    turnRecencyAnchor: z.string().max(1200),
    requiresPrefixGate: z.boolean(),
    requiresFullBufferBeforeFlush: z.boolean(),
    maxCallouts: z.number().int().min(0).max(3),
    maxCharBudget: z.number().int().min(120).max(2400),
    maxSentences: z.number().int().min(1).max(5).optional(),
    reviewReasoning: z.boolean().optional(),
    activeRuleLabels: z.array(z.string().min(1).max(80)).max(12),
    spoilerForbiddenTokens: z.array(z.string().min(1).max(120)).max(12).optional(),
  })
  .strict();

export type CompiledExplanationContract = z.infer<typeof compiledExplanationContractSchema>;

/** Single-turn transient override extracted from the current message or a re-explain chip. */
export type TurnExplanationOverride = {
  forms?: readonly ExplanationForm[];
  forbidden?: readonly NegativeRuleCode[];
  openingLead?: ExplanationOpeningLead;
  learnerStage?: LearnerStage;
  allowHeadings?: boolean;
  density?: ExplanationDensityValue;
  language?: ExplanationLanguageValue;
  keepEnglishTerms?: boolean;
  customNote?: string;
  exemptHardLocks?: boolean;
};

/** Persistent diff produced by extractExplanationDirectives when the user states/emphasizes a habit. */
export type ExplanationProfilePatch = {
  scope: ExplanationRuleScope;
  emphasisLevel: ExplanationEmphasisLevel;
  addForms: readonly ExplanationForm[];
  removeForms: readonly ExplanationForm[];
  addForbidden: readonly NegativeRuleCode[];
  removeForbidden: readonly NegativeRuleCode[];
  structure?: ExplanationStructurePref | null;
  learnerStage?: { value: LearnerStage; emphasisLevel: ExplanationEmphasisLevel } | null;
  density?: { value: ExplanationDensityValue; emphasisLevel: ExplanationEmphasisLevel } | null;
  language?: {
    primary: ExplanationLanguageValue;
    keepEnglishTerms: boolean;
    emphasisLevel: ExplanationEmphasisLevel;
  } | null;
  addPinnedDirectives: readonly string[];
  resetAll?: boolean;
};

export type ExplanationReceipt = {
  activeLabels: readonly string[];
  newlyLockedLabels: readonly string[];
  removedLabels: readonly string[];
  blockedRedlineReason?: string;
  autoJingwei: boolean;
};
