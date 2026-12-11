import { z } from "zod";

export const STUDY_PACK_IR_VERSION = 2 as const;

const identifier = z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,95}$/u);
const nonEmptyText = z.string().trim().min(1).max(4000);

export const studyPackExamScopeSchema = z.enum(["math-1", "math-2", "math-3", "cs-408", "general"]);
export type StudyPackExamScope = z.infer<typeof studyPackExamScopeSchema>;

export const studyPackTrackSchema = z.enum(["official", "user_compiled"]);
export type StudyPackTrack = z.infer<typeof studyPackTrackSchema>;

export const studyPackCompassStepSchema = z
  .object({
    step: z.number().int().min(1).max(6),
    cue: z.string().trim().min(1).max(120),
    action: z.string().trim().min(1).max(260),
    branchHint: z.string().trim().min(1).max(260),
  })
  .strict();
export type StudyPackCompassStep = z.infer<typeof studyPackCompassStepSchema>;

export const studyPackManifestSchema = z
  .object({
    id: identifier,
    version: z.string().regex(/^\d+\.\d+\.\d+$/u),
    irVersion: z.literal(STUDY_PACK_IR_VERSION),
    title: z.string().trim().min(1).max(160),
    subtitle: z.string().trim().min(1).max(320),
    domain: z.string().trim().min(1).max(64),
    examScope: z.array(studyPackExamScopeSchema).min(1).max(5),
    track: studyPackTrackSchema,
    syllabusTags: z.array(z.string().trim().min(1).max(80)).min(1).max(32),
    estimatedMinutes: z.number().int().min(10).max(1200),
    cramSprintMinutes: z.number().int().min(10).max(300),
    decisionCompass: z.array(studyPackCompassStepSchema).min(3).max(6),
    limitations: z.array(z.string().trim().min(1).max(400)).min(1).max(12),
  })
  .strict();
export type StudyPackManifest = z.infer<typeof studyPackManifestSchema>;

export const studyPackChoiceOptionSchema = z
  .object({
    id: identifier,
    label: z.string().trim().min(1).max(300),
    math: z.string().trim().min(1).max(400).optional(),
  })
  .strict();
export type StudyPackChoiceOption = z.infer<typeof studyPackChoiceOptionSchema>;

export const studyPackMicroPatchSchema = z
  .object({
    id: identifier,
    title: z.string().trim().min(1).max(120),
    gapTag: z.string().trim().min(1).max(80),
    estimatedSeconds: z.number().int().min(15).max(180),
    whyItMatters: nonEmptyText,
    intuition: nonEmptyText,
    coreIdentities: z.array(z.string().trim().min(1).max(300)).min(1).max(8),
    microCheck: z
      .object({
        id: identifier,
        prompt: z.string().trim().min(1).max(600),
        promptMath: z.string().trim().min(1).max(400).optional(),
        options: z.array(studyPackChoiceOptionSchema).min(2).max(4),
        answerId: identifier,
        explanation: nonEmptyText,
      })
      .strict(),
  })
  .strict();
export type StudyPackMicroPatch = z.infer<typeof studyPackMicroPatchSchema>;

export const studyPackWitnessSchema = z
  .object({
    expression: z.string().trim().min(1).max(400),
    sympyExpr: z.string().trim().min(1).max(400).optional(),
    testPoint: z.number().finite(),
    wrongClaim: z.string().trim().min(1).max(200),
    wrongNumeric: z.number().finite().nullable().optional(),
    trueNumeric: z.number().finite(),
    deltaSummary: z.string().trim().min(1).max(400),
  })
  .strict();
export type StudyPackWitness = z.infer<typeof studyPackWitnessSchema>;

export const studyPackVisualDiagramIdSchema = z.enum([
  "svg_m01_taylor_gap",
  "svg_m06_neg_root_fold",
  "svg_m07_onesided_cliff",
  "svg_m08_partial_tangent",
]);
export type StudyPackVisualDiagramId = z.infer<typeof studyPackVisualDiagramIdSchema>;

export const studyPackMisconceptionSchema = z
  .object({
    id: identifier,
    code: z.string().regex(/^M\d{2}_[A-Z0-9_]+$/u),
    name: z.string().trim().min(1).max(120),
    symptom: nonEmptyText,
    whyItFails: nonEmptyText,
    counterexampleWitness: studyPackWitnessSchema,
    visualDiagramId: studyPackVisualDiagramIdSchema.optional(),
    fixRule: nonEmptyText,
    remediationPatchId: identifier.optional(),
  })
  .strict();
export type StudyPackMisconception = z.infer<typeof studyPackMisconceptionSchema>;

/** Multi-modality interaction spec eliminating 100% static MCQ illusion. */
export const studyPackInteractionSpecSchema = z.discriminatedUnion("kind", [
  z
    .object({
      kind: z.literal("mcq"),
      requireStrategyFirst: z.boolean().optional(),
    })
    .strict(),
  z
    .object({
      kind: z.literal("free_expr"),
      inputPlaceholder: z.string().trim().min(1).max(160),
      quickTokens: z.array(z.string().trim().min(1).max(24)).min(2).max(10).optional(),
      requireStrategyFirst: z.boolean().optional(),
    })
    .strict(),
  z
    .object({
      kind: z.literal("step_cloze"),
      givenSteps: z.array(z.string().trim().min(1).max(400)).min(1).max(6),
      slots: z
        .array(
          z
            .object({
              id: identifier,
              label: z.string().trim().min(1).max(160),
              placeholder: z.string().trim().min(1).max(120),
            })
            .strict(),
        )
        .min(1)
        .max(2),
    })
    .strict(),
  z
    .object({
      kind: z.literal("spot_flaw"),
      derivationSteps: z.array(z.string().trim().min(1).max(400)).min(3).max(5),
      askMisconceptionCode: z.boolean(),
    })
    .strict(),
]);
export type StudyPackInteractionSpec = z.infer<typeof studyPackInteractionSpecSchema>;

export const studyPackVerifierSpecSchema = z.discriminatedUnion("tier", [
  z
    .object({
      tier: z.literal("V1_SYMPY_NUMERIC"),
      limitVar: z.string().regex(/^[a-zA-Z]$/u),
      limitPoint: z.string().trim().min(1).max(64),
      direction: z.enum(["+-", "+", "-"]),
      sympyExpr: z.string().trim().min(1).max(500),
      /** Server-only reference for inverse-parameter checks; stripped in client projection. */
      expectedSympy: z.string().trim().min(1).max(300).optional(),
      numericProbes: z.array(z.number().finite()).min(2).max(8).optional(),
      tolerance: z.number().positive().max(1e-1).optional(),
      antiSycophancyLock: z.literal(true),
    })
    .strict(),
  z
    .object({
      tier: z.literal("V2_BLIND_SOLVE_RUBRIC"),
      rubricSteps: z.array(z.string().trim().min(1).max(300)).min(2).max(8),
      requiresCrossFamilyBlindSolve: z.literal(true),
      antiSycophancyLock: z.literal(true),
    })
    .strict(),
  z
    .object({
      tier: z.literal("V3_SOURCE_GROUNDED"),
      reason: z.string().trim().min(1).max(300),
      sourceRefs: z
        .array(
          z
            .object({
              title: z.string().trim().min(1).max(160),
              page: z.number().int().positive().optional(),
              chunkId: z.string().trim().min(1).max(160).optional(),
            })
            .strict(),
        )
        .min(1)
        .max(8),
      selfCheckCriteria: z.array(z.string().trim().min(1).max(300)).min(2).max(8),
    })
    .strict(),
]);
export type StudyPackVerifierSpec = z.infer<typeof studyPackVerifierSpecSchema>;

export const studyPackItemStageSchema = z.enum([
  "anchor",
  "faded",
  "variant_1d",
  "variant_3d",
  "variant_7d",
  "variant_21d",
  "trap_130",
  "interleave",
]);
export type StudyPackItemStage = z.infer<typeof studyPackItemStageSchema>;

export const studyPackTransferTierSchema = z.enum([
  "T0_ANCHOR",
  "T1_PARAM_PERTURB",
  "T2_SPOT_FLAW_TRANSFER",
  "T3_SHELL_OR_INVERSE",
  "T4_CROSS_METHOD_SYNTHESIS",
]);
export type StudyPackTransferTier = z.infer<typeof studyPackTransferTierSchema>;

export const studyPackDistractorDiagnosisSchema = z
  .object({
    misconceptionId: identifier,
    /** Only bind patchId when error reveals a true elementary gap; omit for strategy slips so faded_practice triggers. */
    patchId: identifier.optional(),
    feedback: nonEmptyText,
  })
  .strict();
export type StudyPackDistractorDiagnosis = z.infer<typeof studyPackDistractorDiagnosisSchema>;

export const studyPackAntiGuessProbeClientSchema = z
  .object({
    prompt: nonEmptyText,
    options: z.tuple([z.string().trim().min(1).max(200), z.string().trim().min(1).max(200)]),
  })
  .strict();
export type StudyPackAntiGuessProbeClient = z.infer<typeof studyPackAntiGuessProbeClientSchema>;

export const studyPackProblemItemSchema = z
  .object({
    id: identifier,
    unitId: identifier,
    stage: studyPackItemStageSchema,
    transferTier: studyPackTransferTierSchema.optional(),
    prompt: nonEmptyText,
    promptMath: z.string().trim().min(1).max(500),
    hideMethodLabel: z.boolean().optional(),
    interaction: studyPackInteractionSpecSchema,
    strategyChoices: z.array(studyPackChoiceOptionSchema).min(2).max(6).optional(),
    /** Present for mcq; omitted for free_expr, step_cloze, spot_flaw. */
    options: z.array(studyPackChoiceOptionSchema).min(2).max(5).optional(),
    /** Present on anchors to prevent 25% blind-guess fast_skip; answerIdx lives only in sealedAnswers. */
    antiGuessProbe: studyPackAntiGuessProbeClientSchema.optional(),
    /** L1 (direction) -> L2 (key identity/step) -> L3 (setup before final value; NEVER contains canonicalDisplay). */
    hints: z.tuple([nonEmptyText, nonEmptyText, nonEmptyText]),
    /** Server-only distractor diagnostics; stripped in projectClientSafeStudyPack to prevent answer deduction. */
    distractorMap: z.record(identifier, studyPackDistractorDiagnosisSchema),
    verifier: studyPackVerifierSpecSchema,
    estimatedSeconds: z.number().int().min(20).max(600),
  })
  .strict();
export type StudyPackProblemItem = z.infer<typeof studyPackProblemItemSchema>;

export const studyPackWorkedExampleSchema = z
  .object({
    title: z.string().trim().min(1).max(160),
    promptMath: z.string().trim().min(1).max(500),
    compassStepIndex: z.number().int().min(1).max(6),
    /** 3-line scannable cognitive skeleton shown by default before expanding details. */
    skeleton3Lines: z.tuple([nonEmptyText, nonEmptyText, nonEmptyText]),
    strategyWhy: nonEmptyText,
    /** Explicit contrast showing where the tempting wrong instinct blows up. */
    rejectedPath: z
      .object({
        temptingMove: z.string().trim().min(1).max(200),
        blowUpStep: nonEmptyText,
      })
      .strict(),
    steps: z
      .array(
        z
          .object({
            label: z.string().trim().min(1).max(80),
            math: z.string().trim().min(1).max(400),
            why: nonEmptyText,
          })
          .strict(),
      )
      .min(2)
      .max(8),
    visualDiagramId: studyPackVisualDiagramIdSchema.optional(),
    sanityCheck: nonEmptyText,
  })
  .strict();
export type StudyPackWorkedExample = z.infer<typeof studyPackWorkedExampleSchema>;

export const studyPackFamilyTemplateSchema = z
  .object({
    templateId: identifier,
    patternDescription: nonEmptyText,
    sympyTemplate: z.string().trim().min(1).max(500),
    parameterRanges: z.record(z.string().min(1), z.string().min(1).max(120)),
    /** Only binds variants genuinely parameterized by sympyTemplate (never fake-binds trap_130). */
    variantBindings: z
      .array(
        z
          .object({
            variantId: identifier,
            stage: z.enum(["variant_1d", "variant_3d", "variant_7d", "variant_21d"]),
            params: z.record(z.string().min(1), z.number().finite()),
          })
          .strict(),
      )
      .max(8),
  })
  .strict();
export type StudyPackFamilyTemplate = z.infer<typeof studyPackFamilyTemplateSchema>;

export const studyPackUnitSchema = z
  .object({
    id: identifier,
    order: z.number().int().positive(),
    title: z.string().trim().min(1).max(160),
    methodFamily: z.string().trim().min(1).max(80),
    examFrequencyTag: z.enum(["必考核心", "高频拉分", "压轴大题"]),
    cognitiveTarget: nonEmptyText,
    requiredPatchIds: z.array(identifier).max(6),
    misconceptionIds: z.array(identifier).min(1).max(6),
    anchorProbe: studyPackProblemItemSchema,
    worked: studyPackWorkedExampleSchema,
    faded: studyPackProblemItemSchema,
    familyTemplate: studyPackFamilyTemplateSchema,
    variants: z.array(studyPackProblemItemSchema).min(4).max(8),
  })
  .strict();
export type StudyPackUnit = z.infer<typeof studyPackUnitSchema>;

export const studyPackInterleaveSetSchema = z
  .object({
    id: identifier,
    title: z.string().trim().min(1).max(160),
    unlockAfterUnitIds: z.array(identifier).min(1).max(16),
    instruction: nonEmptyText,
    items: z.array(studyPackProblemItemSchema).min(2).max(12),
  })
  .strict();
export type StudyPackInterleaveSet = z.infer<typeof studyPackInterleaveSetSchema>;

/** Server-only sealed answer entry; never delivered to clients before reveal. */
export const studyPackSealedAnswerSchema = z
  .object({
    itemId: identifier,
    canonicalOptionId: identifier.optional(),
    canonicalDisplay: z.string().trim().min(1).max(300),
    sympyCanonical: z.string().trim().min(1).max(300).optional(),
    /** Normalized accepted string forms for free_expr items (e.g. ["-e/2", "-0.5*e", "-1/2*e"]). */
    acceptedExprs: z.array(z.string().trim().min(1).max(200)).min(1).max(12).optional(),
    /** Canonical SymPy expressions for step_cloze intermediate slots (keyed by slot id). */
    slotSympy: z.record(identifier, z.string().trim().min(1).max(300)).optional(),
    /** Canonical accepted normalized texts per step_cloze slot (for fast deterministic matching). */
    slotAccepted: z.record(identifier, z.array(z.string().trim().min(1).max(200)).min(1).max(10)).optional(),
    /** 0-based first faulty step index for spot_flaw items. */
    flawStepIndex: z.number().int().min(0).max(4).optional(),
    flawMisconceptionId: identifier.optional(),
    /** Required strategy option id when interaction.requireStrategyFirst is true. */
    canonicalStrategyId: identifier.optional(),
    /** Server-only answer index for anchor anti-guess follow-up probe. */
    antiGuessAnswerIdx: z.union([z.literal(0), z.literal(1)]).optional(),
    antiGuessExplanation: nonEmptyText.optional(),
    numericValue: z.number().finite().nullable().optional(),
    stepKey: z.array(z.string().trim().min(1).max(400)).min(1).max(8),
    explanation: nonEmptyText,
    counterexampleWitness: studyPackWitnessSchema.optional(),
  })
  .strict();
export type StudyPackSealedAnswer = z.infer<typeof studyPackSealedAnswerSchema>;

export const studyPackIRSchema = z
  .object({
    manifest: studyPackManifestSchema,
    microPatches: z.array(studyPackMicroPatchSchema).min(1).max(32),
    misconceptions: z.array(studyPackMisconceptionSchema).min(1).max(32),
    units: z.array(studyPackUnitSchema).min(1).max(24),
    interleaveSets: z.array(studyPackInterleaveSetSchema).max(12),
    sealedAnswers: z.record(identifier, studyPackSealedAnswerSchema),
  })
  .strict()
  .superRefine((pack, ctx) => {
    const patchIds = new Set(pack.microPatches.map((p) => p.id));
    const misconceptionIds = new Set(pack.misconceptions.map((m) => m.id));
    const unitIds = new Set(pack.units.map((u) => u.id));
    const allItems: StudyPackProblemItem[] = [];

    for (const m of pack.misconceptions) {
      if (m.remediationPatchId && !patchIds.has(m.remediationPatchId)) {
        ctx.addIssue({ code: "custom", message: `Unknown remediationPatchId ${m.remediationPatchId} on ${m.id}` });
      }
    }

    for (const unit of pack.units) {
      for (const pid of unit.requiredPatchIds) {
        if (!patchIds.has(pid)) ctx.addIssue({ code: "custom", message: `Unknown patchId ${pid} on ${unit.id}` });
      }
      for (const mid of unit.misconceptionIds) {
        if (!misconceptionIds.has(mid)) {
          ctx.addIssue({ code: "custom", message: `Unknown misconceptionId ${mid} on ${unit.id}` });
        }
      }
      if (unit.worked.promptMath.trim() === unit.anchorProbe.promptMath.trim()) {
        ctx.addIssue({ code: "custom", message: `Worked example duplicates anchor promptMath on ${unit.id}` });
      }
      const variantIdSet = new Set(unit.variants.map((v) => v.id));
      for (const binding of unit.familyTemplate.variantBindings) {
        if (!variantIdSet.has(binding.variantId)) {
          ctx.addIssue({ code: "custom", message: `Template binding ${binding.variantId} missing in ${unit.id}` });
        }
      }
      allItems.push(unit.anchorProbe, unit.faded, ...unit.variants);
    }

    for (const set of pack.interleaveSets) {
      for (const uid of set.unlockAfterUnitIds) {
        if (!unitIds.has(uid)) ctx.addIssue({ code: "custom", message: `Unknown unlockAfterUnitId ${uid} on ${set.id}` });
      }
      allItems.push(...set.items);
    }

    const seenItemIds = new Set<string>();
    for (const item of allItems) {
      if (seenItemIds.has(item.id)) {
        ctx.addIssue({ code: "custom", message: `Duplicate item id ${item.id}` });
      }
      seenItemIds.add(item.id);
      const sealed = pack.sealedAnswers[item.id];
      if (!sealed) {
        ctx.addIssue({ code: "custom", message: `Missing sealedAnswer for item ${item.id}` });
        continue;
      }

      // Enforce spoiler-free hints[2]
      if (item.hints[2].includes(`= ${sealed.canonicalDisplay}`) || item.hints[2].includes(`答案 =`)) {
        ctx.addIssue({ code: "custom", message: `hints[2] leaks canonical answer on ${item.id}` });
      }

      if (item.verifier.tier === "V1_SYMPY_NUMERIC" && !sealed.sympyCanonical) {
        ctx.addIssue({ code: "custom", message: `V1 item ${item.id} requires sealed sympyCanonical` });
      }

      if (item.antiGuessProbe && sealed.antiGuessAnswerIdx === undefined) {
        ctx.addIssue({ code: "custom", message: `antiGuessProbe on ${item.id} requires sealed antiGuessAnswerIdx` });
      }

      const kind = item.interaction.kind;
      if (kind === "mcq") {
        if (!item.options || !sealed.canonicalOptionId) {
          ctx.addIssue({ code: "custom", message: `mcq item ${item.id} requires options and canonicalOptionId` });
        } else {
          const optionIds = new Set(item.options.map((o) => o.id));
          if (!optionIds.has(sealed.canonicalOptionId)) {
            ctx.addIssue({ code: "custom", message: `canonicalOptionId not in options for ${item.id}` });
          }
          for (const [optId, diag] of Object.entries(item.distractorMap)) {
            if (!optionIds.has(optId) || optId === sealed.canonicalOptionId) {
              ctx.addIssue({ code: "custom", message: `Invalid distractor key ${optId} on ${item.id}` });
            }
            if (!misconceptionIds.has(diag.misconceptionId)) {
              ctx.addIssue({ code: "custom", message: `Unknown misconceptionId ${diag.misconceptionId} on ${item.id}` });
            }
            if (diag.patchId && !patchIds.has(diag.patchId)) {
              ctx.addIssue({ code: "custom", message: `Unknown patchId ${diag.patchId} on ${item.id}` });
            }
          }
        }
      } else if (kind === "free_expr") {
        if (!sealed.acceptedExprs?.length) {
          ctx.addIssue({ code: "custom", message: `free_expr item ${item.id} requires sealed acceptedExprs` });
        }
      } else if (kind === "step_cloze") {
        for (const slot of item.interaction.slots) {
          if (!sealed.slotSympy?.[slot.id] || !sealed.slotAccepted?.[slot.id]?.length) {
            ctx.addIssue({ code: "custom", message: `step_cloze slot ${slot.id} on ${item.id} missing sealed slotSympy/slotAccepted` });
          }
        }
      } else if (kind === "spot_flaw") {
        if (sealed.flawStepIndex === undefined || sealed.flawStepIndex >= item.interaction.derivationSteps.length) {
          ctx.addIssue({ code: "custom", message: `spot_flaw item ${item.id} missing valid flawStepIndex` });
        }
        if (item.interaction.askMisconceptionCode && (!sealed.flawMisconceptionId || !misconceptionIds.has(sealed.flawMisconceptionId))) {
          ctx.addIssue({ code: "custom", message: `spot_flaw item ${item.id} missing valid flawMisconceptionId` });
        }
      }

      if ((kind === "mcq" || kind === "free_expr") && item.interaction.requireStrategyFirst) {
        if (!item.strategyChoices?.length || !sealed.canonicalStrategyId) {
          ctx.addIssue({ code: "custom", message: `requireStrategyFirst item ${item.id} requires strategyChoices and canonicalStrategyId` });
        } else if (!item.strategyChoices.some((s) => s.id === sealed.canonicalStrategyId)) {
          ctx.addIssue({ code: "custom", message: `canonicalStrategyId ${sealed.canonicalStrategyId} missing from strategyChoices on ${item.id}` });
        }
      }
    }
  });
export type StudyPackIR = z.infer<typeof studyPackIRSchema>;

export type StudyPackClientVerifier =
  | {
      tier: "V1_SYMPY_NUMERIC";
      limitVar: string;
      limitPoint: string;
      direction: "+-" | "+" | "-";
      antiSycophancyLock: true;
    }
  | {
      tier: "V2_BLIND_SOLVE_RUBRIC";
      rubricSteps: string[];
      requiresCrossFamilyBlindSolve: true;
      antiSycophancyLock: true;
    }
  | {
      tier: "V3_SOURCE_GROUNDED";
      reason: string;
      sourceRefs: Array<{ title: string; page?: number; chunkId?: string }>;
      selfCheckCriteria: string[];
    };

/** Client-safe problem item — strips distractorMap AND verifier.expectedSympy/sympyExpr so answers cannot be deduced. */
export type StudyPackClientProblemItem = Omit<StudyPackProblemItem, "distractorMap" | "verifier"> & {
  verifier: StudyPackClientVerifier;
};

export type StudyPackClientUnit = Omit<StudyPackUnit, "anchorProbe" | "faded" | "variants" | "familyTemplate"> & {
  anchorProbe: StudyPackClientProblemItem;
  faded: StudyPackClientProblemItem;
  variants: StudyPackClientProblemItem[];
};

export type StudyPackClientInterleaveSet = Omit<StudyPackInterleaveSet, "items"> & {
  items: StudyPackClientProblemItem[];
};

export type StudyPackClientMicroPatch = Omit<StudyPackMicroPatch, "microCheck"> & {
  microCheck: Omit<StudyPackMicroPatch["microCheck"], "answerId" | "explanation"> & {
    revealed: { answerId: string; explanation: string } | null;
  };
};

/** Client-safe projection — physically strips ALL unrevealed sealed answers, distractorMaps, and verifier expectedSympy. */
export type StudyPackClientView = {
  manifest: StudyPackManifest;
  microPatches: StudyPackClientMicroPatch[];
  misconceptions: StudyPackMisconception[];
  units: StudyPackClientUnit[];
  interleaveSets: StudyPackClientInterleaveSet[];
  revealedAnswers: Record<string, StudyPackSealedAnswer>;
};

function stripVerifier(v: StudyPackVerifierSpec): StudyPackClientVerifier {
  if (v.tier === "V1_SYMPY_NUMERIC") {
    return {
      tier: "V1_SYMPY_NUMERIC",
      limitVar: v.limitVar,
      limitPoint: v.limitPoint,
      direction: v.direction,
      antiSycophancyLock: true,
    };
  }
  return v;
}

function stripProblemItem(item: StudyPackProblemItem): StudyPackClientProblemItem {
  const { distractorMap: _stripD, verifier, ...rest } = item;
  return { ...rest, verifier: stripVerifier(verifier) };
}

export function projectClientSafeStudyPack(
  pack: StudyPackIR,
  revealedItemIds: ReadonlySet<string> = new Set(),
  revealedPatchCheckIds: ReadonlySet<string> = new Set(),
): StudyPackClientView {
  const revealedAnswers: Record<string, StudyPackSealedAnswer> = {};
  for (const itemId of revealedItemIds) {
    const entry = pack.sealedAnswers[itemId];
    if (entry) revealedAnswers[itemId] = entry;
  }
  const microPatches: StudyPackClientMicroPatch[] = pack.microPatches.map((patch) => ({
    id: patch.id,
    title: patch.title,
    gapTag: patch.gapTag,
    estimatedSeconds: patch.estimatedSeconds,
    whyItMatters: patch.whyItMatters,
    intuition: patch.intuition,
    coreIdentities: patch.coreIdentities,
    microCheck: {
      id: patch.microCheck.id,
      prompt: patch.microCheck.prompt,
      promptMath: patch.microCheck.promptMath,
      options: patch.microCheck.options,
      revealed: revealedPatchCheckIds.has(patch.microCheck.id)
        ? { answerId: patch.microCheck.answerId, explanation: patch.microCheck.explanation }
        : null,
    },
  }));
  const units: StudyPackClientUnit[] = pack.units.map((u) => {
    const { familyTemplate: _stripTpl, anchorProbe, faded, variants, ...rest } = u;
    return {
      ...rest,
      anchorProbe: stripProblemItem(anchorProbe),
      faded: stripProblemItem(faded),
      variants: variants.map(stripProblemItem),
    };
  });
  const interleaveSets: StudyPackClientInterleaveSet[] = pack.interleaveSets.map((s) => ({
    ...s,
    items: s.items.map(stripProblemItem),
  }));
  return {
    manifest: pack.manifest,
    microPatches,
    misconceptions: pack.misconceptions,
    units,
    interleaveSets,
    revealedAnswers,
  };
}
