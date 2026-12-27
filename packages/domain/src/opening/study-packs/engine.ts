import type {
  StudyPackIR,
  StudyPackItemStage,
  StudyPackProblemItem,
  StudyPackSealedAnswer,
  StudyPackUnit,
  StudyPackWitness,
} from "@aistudy/contracts";
import {
  normalizeLatexExpr,
  parseScalarExpr,
  verifyScalarEquivalence,
} from "../../symbolic-equivalence";
import { hasAmbiguousNumberJoin } from "../math1-exam-verifier";

export type LearnerRouteMode =
  | "fast_skip"
  | "verify_anti_guess"
  | "faded_practice"
  | "remediate_patch"
  | "guided_worked";

export type AnchorRouteDecision = {
  unitId: string;
  mode: LearnerRouteMode;
  collapsedBlocks: Array<"microPatch" | "worked">;
  mountedPatchIds: string[];
  diagnosedMisconceptionId: string | null;
  interleaveLockedForUnit: boolean;
  nextAction:
    | "trap_130_or_interleave"
    | "answer_anti_guess_probe"
    | "faded_completion"
    | "micro_patch_then_worked";
  reason: string;
};

export type PackAttemptInput = {
  itemId: string;
  /** For mcq items. */
  selectedOptionId?: string | null;
  /** For free_expr items. */
  submittedExpr?: string | null;
  /** For step_cloze items (slotId -> learner expression). */
  submittedSlots?: Record<string, string>;
  /** For spot_flaw items. */
  selectedFlawStepIndex?: number | null;
  selectedMisconceptionId?: string | null;
  /** For strategy-first items (IS01-IS03). */
  selectedStrategyId?: string | null;
  noIdea?: boolean;
  hintsUsed: number;
  workedExposed: boolean;
  microPatchExposed: boolean;
  isUnseenBlindRetest?: boolean;
  /** Cross-day elapsed hours since unit first seen; solid_badge strictly requires >= 24h cold retest. */
  hoursSinceFirstSeen?: number;
};

export type PackVisualMasteryState = "untested" | "hollow_ring" | "solid_badge";

export type PackAttemptEvaluation = {
  itemId: string;
  interactionKind: StudyPackProblemItem["interaction"]["kind"];
  correct: boolean;
  strategyCorrect: boolean | null;
  assisted: boolean;
  /** Dual-mastery zero-pollution: any assisted turn takes noEvidence short-circuit. */
  evidenceEligible: boolean;
  masteryImpact: "independent_credit" | "no_evidence_short_circuit" | "incorrect_diagnostic";
  visualState: PackVisualMasteryState;
  verifierTier: StudyPackProblemItem["verifier"]["tier"];
  verificationBadge: "verified_deterministic" | "verified_blind_solve" | "source_grounded_selfcheck";
  diagnosedMisconceptionId: string | null;
  recommendedPatchId: string | null;
  feedback: string;
  canonicalDisplay: string;
  witness: StudyPackWitness | null;
};

export type RetestScheduleMode = "normal" | "cram_sprint";

export type RetestScheduleResult = {
  mode: RetestScheduleMode;
  nextStage: "variant_1d" | "variant_3d" | "variant_7d" | "variant_21d" | "mastered_long_horizon";
  intervalDays: number;
  dueAt: string;
  regressed: boolean;
  reason: string;
};

export type VerifierDisputeDecision = {
  itemId: string;
  tier: StudyPackProblemItem["verifier"]["tier"];
  locked: boolean;
  canOverturnByDialogue: boolean;
  witness: StudyPackWitness | null;
  replyDirective: string;
};

const NORMAL_LADDER: ReadonlyArray<{
  stage: "variant_1d" | "variant_3d" | "variant_7d" | "variant_21d";
  days: number;
}> = [
  { stage: "variant_1d", days: 1 },
  { stage: "variant_3d", days: 3 },
  { stage: "variant_7d", days: 7 },
  { stage: "variant_21d", days: 21 },
];

const CRAM_LADDER: ReadonlyArray<{
  stage: "variant_1d" | "variant_3d" | "variant_7d" | "variant_21d";
  days: number;
}> = [
  { stage: "variant_1d", days: 0.25 },
  { stage: "variant_3d", days: 1 },
  { stage: "variant_7d", days: 3 },
  { stage: "variant_21d", days: 7 },
];

const KNOWN_FUNC_PAREN_RE =
  /\b(sin|cos|tan|sec|csc|cot|arcsin|arccos|arctan|sinh|cosh|tanh|sqrt|abs|ln|log|exp|det|tr|inv)(?=\s*\()/gi;

export function normalizeCaseAwareMathTarget(raw: string): string {
  if (hasAmbiguousNumberJoin(raw)) return "";
  return raw
    .trim()
    .replace(KNOWN_FUNC_PAREN_RE, (fn) => fn.toLowerCase())
    .replaceAll("−", "-")
    .replaceAll("–", "-")
    .replaceAll("·", "*")
    .replaceAll("×", "*")
    .replaceAll("÷", "/")
    .replaceAll("π", "pi")
    .replaceAll("∞", "oo")
    .replaceAll("²", "^2")
    .replaceAll("³", "^3")
    .replaceAll("⁴", "^4")
    .replaceAll("**", "^")
    .replace(/\s+/g, "")
    .replace(/^\+/, "");
}

export function normalizeMathExpr(raw: string): string {
  return normalizeCaseAwareMathTarget(raw).toLowerCase();
}

function stripKnownMathCommands(raw: string): string {
  return raw
    .replace(KNOWN_FUNC_PAREN_RE, "")
    .replace(/\\[A-Za-z]+|\b(?:sin|cos|tan|sec|csc|cot|arcsin|arccos|arctan|sinh|cosh|tanh|sqrt|abs|ln|log|exp|det|tr|inv|pi|oo)\b/gi, "");
}

function hasDistinctUppercaseIdentifiers(raw: string): boolean {
  return /[A-Z]/.test(stripKnownMathCommands(raw));
}

export function areScalarMathExpressionsEquivalent(submitted: string, expected: string): boolean {
  const sCase = normalizeCaseAwareMathTarget(submitted);
  const eCase = normalizeCaseAwareMathTarget(expected);
  if (!sCase || !eCase) return false;
  if (sCase.includes("=") !== eCase.includes("=")) return false;
  if (eCase.includes("=")) {
    return hasDistinctUppercaseIdentifiers(eCase)
      ? sCase === eCase
      : !hasDistinctUppercaseIdentifiers(sCase) && sCase.toLowerCase() === eCase.toLowerCase();
  }
  if (hasDistinctUppercaseIdentifiers(eCase)) {
    return sCase === eCase;
  }
  if (hasDistinctUppercaseIdentifiers(sCase)) {
    return false;
  }
  if (sCase.toLowerCase() === eCase.toLowerCase()) return true;

  const prep = (expr: string) => {
    const pre = expr
      .trim()
      .replace(KNOWN_FUNC_PAREN_RE, (fn) => fn.toLowerCase())
      .replaceAll("−", "-")
      .replaceAll("–", "-")
      .replaceAll("·", "*")
      .replaceAll("×", "*")
      .replaceAll("÷", "/")
      .replaceAll("²", "^2")
      .replaceAll("³", "^3")
      .replaceAll("⁴", "^4")
      .replaceAll("**", "^");
    return normalizeLatexExpr(pre) ?? pre;
  };
  try {
    const normSub = prep(submitted);
    const normExp = prep(expected);
    const vars = new Set<string>([
      ...[...stripKnownMathCommands(normSub).matchAll(/[a-z]/g)].map((m) => m[0]),
      ...[...stripKnownMathCommands(normExp).matchAll(/[a-z]/g)].map((m) => m[0]),
    ]);
    if (vars.size > 1) return false;
    const variable = vars.values().next().value ?? "x";
    const astSub = parseScalarExpr(normSub);
    const astExp = parseScalarExpr(normExp);
    if (!astSub || !astExp) return false;
    return verifyScalarEquivalence(astSub, astExp, { variable }).status === "equivalent";
  } catch {
    return false;
  }
}

function matchesAcceptedExpr(submitted: string, accepted: readonly string[], numericTarget?: number | null): boolean {
  const norm = normalizeMathExpr(submitted);
  if (!norm) return false;
  if (accepted.some((a) => areScalarMathExpressionsEquivalent(submitted, a))) return true;
  if (numericTarget !== undefined && numericTarget !== null) {
    // Support pure rational or decimal equivalence like "0.5" <-> "1/2"
    const fracMatch = /^([+-]?\d+)\/([+-]?\d+)$/.exec(norm);
    if (fracMatch) {
      const den = Number(fracMatch[2]);
      if (den !== 0 && Math.abs(Number(fracMatch[1]) / den - numericTarget) < 1e-6) return true;
    } else if (/^[+-]?(?:\d+\.?\d*|\.\d+)$/.test(norm)) {
      const val = Number(norm);
      if (Number.isFinite(val) && Math.abs(val - numericTarget) < 1e-4) return true;
    }
  }
  return false;
}

export function findStudyPackUnit(pack: StudyPackIR, unitId: string): StudyPackUnit | null {
  return pack.units.find((unit) => unit.id === unitId) ?? null;
}

export function findStudyPackItem(pack: StudyPackIR, itemId: string): StudyPackProblemItem | null {
  for (const unit of pack.units) {
    if (unit.anchorProbe.id === itemId) return unit.anchorProbe;
    if (unit.faded.id === itemId) return unit.faded;
    const variant = unit.variants.find((v) => v.id === itemId);
    if (variant) return variant;
  }
  for (const set of pack.interleaveSets) {
    const found = set.items.find((i) => i.id === itemId);
    if (found) return found;
  }
  return null;
}

/**
 * Zero-pretest adaptive routing (v2):
 * - Prevents 25% blind-guess fast_skip: when anchor has antiGuessProbe, requires BOTH anchor AND antiGuessProbe correct.
 * - Separates elementary gaps (distractor has patchId -> remediate_patch) from strategy/boundary slips (no patchId -> faded_practice).
 */
export function routeFromAnchorOutcome(
  pack: StudyPackIR,
  unitId: string,
  outcome: {
    selectedOptionId?: string | null;
    submittedExpr?: string | null;
    antiGuessSelectedIdx?: 0 | 1 | null;
    noIdea?: boolean;
    hintsUsed?: number;
  },
): AnchorRouteDecision {
  const unit = findStudyPackUnit(pack, unitId);
  if (!unit) throw new Error(`Unknown study pack unit: ${unitId}`);
  const sealed = pack.sealedAnswers[unit.anchorProbe.id];
  if (!sealed) throw new Error(`Missing sealed answer for anchor ${unit.anchorProbe.id}`);

  const hintsUsed = outcome.hintsUsed ?? 0;
  const anchorCorrect =
    !outcome.noIdea &&
    (unit.anchorProbe.interaction.kind === "mcq"
      ? outcome.selectedOptionId === sealed.canonicalOptionId
      : unit.anchorProbe.interaction.kind === "free_expr" && Boolean(outcome.submittedExpr)
        ? matchesAcceptedExpr(outcome.submittedExpr!, sealed.acceptedExprs ?? [], sealed.numericValue)
        : false);

  if (anchorCorrect && hintsUsed === 0) {
    if (unit.anchorProbe.antiGuessProbe) {
      if (outcome.antiGuessSelectedIdx === undefined || outcome.antiGuessSelectedIdx === null) {
        return {
          unitId,
          mode: "verify_anti_guess",
          collapsedBlocks: ["microPatch"],
          mountedPatchIds: [],
          diagnosedMisconceptionId: null,
          interleaveLockedForUnit: false,
          nextAction: "answer_anti_guess_probe",
          reason: "首题答对！请用 10 秒完成一句条件反问，确认真正理解后立刻跳过全部基础讲解。",
        };
      }
      if (outcome.antiGuessSelectedIdx !== sealed.antiGuessAnswerIdx) {
        return {
          unitId,
          mode: "faded_practice",
          collapsedBlocks: ["microPatch"],
          mountedPatchIds: [],
          diagnosedMisconceptionId: unit.misconceptionIds[0] ?? null,
          interleaveLockedForUnit: false,
          nextAction: "faded_completion",
          reason: "首题选对但条件反问露馅（疑似记忆或蒙对），跳过基础卡片，直接用半撤梯填空压实关键变形。",
        };
      }
    }
    return {
      unitId,
      mode: "fast_skip",
      collapsedBlocks: ["microPatch", "worked"],
      mountedPatchIds: [],
      diagnosedMisconceptionId: null,
      interleaveLockedForUnit: false,
      nextAction: "trap_130_or_interleave",
      reason: "首题与反盲猜追问双通过！已物理折叠基础微补丁与示范例题，直通高分坑点与去标签穿插。",
    };
  }

  if (outcome.noIdea || (!outcome.selectedOptionId && !outcome.submittedExpr)) {
    return {
      unitId,
      mode: "guided_worked",
      collapsedBlocks: [],
      mountedPatchIds: [...unit.requiredPatchIds.slice(0, 2)],
      diagnosedMisconceptionId: unit.misconceptionIds[0] ?? null,
      interleaveLockedForUnit: true,
      nextAction: "micro_patch_then_worked",
      reason: "先用 60 秒补齐前置核心变形，再看 3 句骨架示范与半撤梯填空；图式稳固后再开启混排。",
    };
  }

  const distractor = outcome.selectedOptionId
    ? unit.anchorProbe.distractorMap[outcome.selectedOptionId]
    : undefined;
  if (distractor?.patchId) {
    return {
      unitId,
      mode: "remediate_patch",
      collapsedBlocks: [],
      mountedPatchIds: [distractor.patchId],
      diagnosedMisconceptionId: distractor.misconceptionId,
      interleaveLockedForUnit: true,
      nextAction: "micro_patch_then_worked",
      reason: "错项暴露初等前置公式断层，已精准挂载对应 60 秒微补丁与认知示范。",
    };
  }

  return {
    unitId,
    mode: "faded_practice",
    collapsedBlocks: ["microPatch"],
    mountedPatchIds: [],
    diagnosedMisconceptionId: distractor?.misconceptionId ?? unit.misconceptionIds[0] ?? null,
    interleaveLockedForUnit: false,
    nextAction: "faded_completion",
    reason: "基础概念已具备，属于策略选法或边界系数失误：跳过零基础补丁，直切半撤梯关键步填空。",
  };
}

function badgeForTier(
  tier: StudyPackProblemItem["verifier"]["tier"],
): PackAttemptEvaluation["verificationBadge"] {
  if (tier === "V1_SYMPY_NUMERIC") return "verified_deterministic";
  if (tier === "V2_BLIND_SOLVE_RUBRIC") return "verified_blind_solve";
  return "source_grounded_selfcheck";
}

function resolveWitness(
  pack: StudyPackIR,
  sealed: StudyPackSealedAnswer,
  misconceptionId: string | null,
): StudyPackWitness | null {
  if (sealed.counterexampleWitness) return sealed.counterexampleWitness;
  if (!misconceptionId) return null;
  return pack.misconceptions.find((m) => m.id === misconceptionId)?.counterexampleWitness ?? null;
}

/**
 * Dual-ledger multi-modality evaluator (v2):
 * - Evaluates mcq, free_expr, step_cloze, spot_flaw AND active requireStrategyFirst selection.
 * - Assisted turns strictly take noEvidence short-circuit -> hollow_ring (zero negative XP frustration).
 * - Solid badge strictly requires BOTH unassisted unseen blind retest AND >= 24h cross-day delay (prevents same-day badge inflation).
 */
export function evaluatePackAttempt(pack: StudyPackIR, input: PackAttemptInput): PackAttemptEvaluation {
  const item = findStudyPackItem(pack, input.itemId);
  if (!item) throw new Error(`Unknown study pack item: ${input.itemId}`);
  const sealed = pack.sealedAnswers[item.id];
  if (!sealed) throw new Error(`Missing sealed answer for item: ${item.id}`);

  const assisted = input.hintsUsed > 0 || input.workedExposed || input.microPatchExposed;
  const kind = item.interaction.kind;

  // Grade strategy step first if required
  let strategyCorrect: boolean | null = null;
  if ((kind === "mcq" || kind === "free_expr") && item.interaction.requireStrategyFirst) {
    strategyCorrect = Boolean(input.selectedStrategyId && input.selectedStrategyId === sealed.canonicalStrategyId);
  }

  let bodyCorrect = false;
  let failureFeedback: string | null = null;
  let diagnosedMisconceptionId: string | null = null;
  let recommendedPatchId: string | null = null;

  if (!input.noIdea) {
    if (kind === "mcq") {
      bodyCorrect = input.selectedOptionId === sealed.canonicalOptionId;
      if (!bodyCorrect && input.selectedOptionId) {
        const diag = item.distractorMap[input.selectedOptionId];
        diagnosedMisconceptionId = diag?.misconceptionId ?? null;
        recommendedPatchId = diag?.patchId ?? null;
        failureFeedback = diag?.feedback ?? null;
      }
    } else if (kind === "free_expr") {
      bodyCorrect = Boolean(
        input.submittedExpr &&
          matchesAcceptedExpr(input.submittedExpr, sealed.acceptedExprs ?? [], sealed.numericValue),
      );
      if (hasAmbiguousNumberJoin(input.submittedExpr ?? "")) {
        failureFeedback = "请在相邻的数之间写明运算符，带分数可以写成整数加分数。";
      } else if (!bodyCorrect) {
        const unit = findStudyPackUnit(pack, item.unitId);
        diagnosedMisconceptionId = unit?.misconceptionIds[0] ?? null;
        failureFeedback = `提交表达式与标准值 ${sealed.canonicalDisplay} 不等价，请核对符号、阶数与外层常数因子。`;
      }
    } else if (kind === "step_cloze") {
      const slots = item.interaction.slots;
      const submitted = input.submittedSlots ?? {};
      const missingOrWrong = slots.filter(
        (s) => !matchesAcceptedExpr(submitted[s.id] ?? "", sealed.slotAccepted?.[s.id] ?? []),
      );
      bodyCorrect = missingOrWrong.length === 0;
      if (!bodyCorrect) {
        const unit = findStudyPackUnit(pack, item.unitId);
        diagnosedMisconceptionId = unit?.misconceptionIds[0] ?? null;
        failureFeedback = `关键中间步（${missingOrWrong.map((s) => s.label).join("、")}）变形有误，请先对照标准中间步再继续。`;
      }
    } else if (kind === "spot_flaw") {
      const stepOk = input.selectedFlawStepIndex === sealed.flawStepIndex;
      const misOk =
        !item.interaction.askMisconceptionCode ||
        input.selectedMisconceptionId === sealed.flawMisconceptionId;
      bodyCorrect = stepOk && misOk;
      if (!bodyCorrect) {
        diagnosedMisconceptionId = sealed.flawMisconceptionId ?? null;
        failureFeedback = !stepOk
          ? `首次出错并非第 ${(input.selectedFlawStepIndex ?? 0) + 1} 步，实际是从第 ${(sealed.flawStepIndex ?? 0) + 1} 步开始出现逻辑/变形漏洞。`
          : "出错步骤找对了，但对应的核心错因类型判断偏差，再对照错因卡片确认。";
      }
    }
  }

  const correct = bodyCorrect && (strategyCorrect === null || strategyCorrect);
  if (bodyCorrect && strategyCorrect === false) {
    failureFeedback = "数值算对了，但起手策略选偏！考试综合题换外壳后靠策略选法取胜，请核对最优起手路线。";
  }

  const witness = resolveWitness(pack, sealed, diagnosedMisconceptionId);

  if (correct && !assisted) {
    const crossDayQualified = (input.hoursSinceFirstSeen ?? 0) >= 24;
    const isDelayedBlind =
      Boolean(input.isUnseenBlindRetest) ||
      item.stage === "variant_1d" ||
      item.stage === "variant_3d" ||
      item.stage === "variant_7d" ||
      item.stage === "variant_21d";
    const visualState: PackVisualMasteryState =
      isDelayedBlind && crossDayQualified ? "solid_badge" : "hollow_ring";

    return {
      itemId: item.id,
      interactionKind: kind,
      correct: true,
      strategyCorrect,
      assisted: false,
      evidenceEligible: true,
      masteryImpact: "independent_credit",
      visualState,
      verifierTier: item.verifier.tier,
      verificationBadge: badgeForTier(item.verifier.tier),
      diagnosedMisconceptionId: null,
      recommendedPatchId: null,
      feedback:
        visualState === "solid_badge"
          ? "跨日无提示独立通过结构迁移盲测，正式升级实心掌握章！"
          : "当日独立做对，已点亮空心完成环；满 24 小时后无提示通过同型迁移盲测才升级实心章（杜绝短期记忆假懂）。",
      canonicalDisplay: sealed.canonicalDisplay,
      witness,
    };
  }

  if (correct && assisted) {
    return {
      itemId: item.id,
      interactionKind: kind,
      correct: true,
      strategyCorrect,
      assisted: true,
      evidenceEligible: false,
      masteryImpact: "no_evidence_short_circuit",
      visualState: "hollow_ring",
      verifierTier: item.verifier.tier,
      verificationBadge: badgeForTier(item.verifier.tier),
      diagnosedMisconceptionId: null,
      recommendedPatchId: null,
      feedback: "在提示辅助下完成，已点亮今日空心完成环（受助零权不计独立掌握）；24 小时后无提示变式盲测通过升级实心章。",
      canonicalDisplay: sealed.canonicalDisplay,
      witness,
    };
  }

  return {
    itemId: item.id,
    interactionKind: kind,
    correct: false,
    strategyCorrect,
    assisted,
    evidenceEligible: false,
    masteryImpact: assisted ? "no_evidence_short_circuit" : "incorrect_diagnostic",
    visualState: "untested",
    verifierTier: item.verifier.tier,
    verificationBadge: badgeForTier(item.verifier.tier),
    diagnosedMisconceptionId,
    recommendedPatchId,
    feedback:
      failureFeedback ??
      (input.noIdea
        ? "先不硬算，展开 60 秒前置速补与 3 句核心骨架把起手信号看清。"
        : "作答与标准不符，请对照反例见证与避坑规则定位出错步骤。"),
    canonicalDisplay: sealed.canonicalDisplay,
    witness,
  };
}

/**
 * A-layer expanding blind-retest schedule with normal (1d->3d->7d->21d) and cram_sprint (6h->1d->3d->7d)
 * modes, plus strict Orbit/Matuschak lapse regression on failure. Zero B-tier edits.
 */
export function scheduleNextRetest(
  currentStage: StudyPackItemStage,
  passedIndependently: boolean,
  nowIso: string,
  options: { mode?: RetestScheduleMode; daysToExam?: number } = {},
): RetestScheduleResult {
  const mode: RetestScheduleMode = options.mode ?? "normal";
  const ladder = mode === "cram_sprint" ? CRAM_LADDER : NORMAL_LADDER;
  const nowMs = Date.parse(nowIso);
  if (!Number.isFinite(nowMs)) throw new Error(`Invalid ISO timestamp: ${nowIso}`);

  const capDays = (rawDays: number) => {
    if (options.daysToExam !== undefined && options.daysToExam > 0) {
      return Math.min(rawDays, Math.max(0.25, Math.floor(options.daysToExam * 0.4 * 4) / 4));
    }
    return rawDays;
  };
  const addDays = (days: number) => new Date(nowMs + days * 86_400_000).toISOString();

  if (!passedIndependently) {
    const lapseDays = mode === "cram_sprint" ? 0.25 : 1;
    return {
      mode,
      nextStage: "variant_1d",
      intervalDays: lapseDays,
      dueAt: addDays(lapseDays),
      regressed: true,
      reason:
        mode === "cram_sprint"
          ? "急救盲测未过：6 小时后立刻退阶重测同型迁移题。"
          : "盲测未独立通过：按遗忘退阶规则锁定次日重测同型变式并收缩间隔。",
    };
  }

  const idx = ladder.findIndex((step) => step.stage === currentStage);
  if (idx === -1) {
    const days = capDays(ladder[0]!.days);
    return {
      mode,
      nextStage: "variant_1d",
      intervalDays: days,
      dueAt: addDays(days),
      regressed: false,
      reason: mode === "cram_sprint" ? "考前急救压缩排程：6 小时后首次无提示盲测。" : "首轮完成：24 小时后推送 T1 无提示盲测。",
    };
  }

  const next = ladder[idx + 1];
  if (!next) {
    const days = capDays(mode === "cram_sprint" ? 10 : 45);
    return {
      mode,
      nextStage: "mastered_long_horizon",
      intervalDays: days,
      dueAt: addDays(days),
      regressed: false,
      reason: "已连续独立通过 4 阶迁移盲测，进入考前低频保鲜队列。",
    };
  }

  const days = capDays(next.days);
  return {
    mode,
    nextStage: next.stage,
    intervalDays: days,
    dueAt: addDays(days),
    regressed: false,
    reason: `独立通过当前盲测，扩张至 ${days} 天后推送更高阶迁移变式。`,
  };
}

/** Anti-sycophancy deterministic lock for V1/V2 vs honest self-check boundary for V3. */
export function guardVerifierDispute(
  pack: StudyPackIR,
  itemId: string,
  learnerClaim: string,
): VerifierDisputeDecision {
  const item = findStudyPackItem(pack, itemId);
  if (!item) throw new Error(`Unknown study pack item: ${itemId}`);
  const sealed = pack.sealedAnswers[item.id];
  if (!sealed) throw new Error(`Missing sealed answer for item: ${item.id}`);

  const unit = findStudyPackUnit(pack, item.unitId);
  const witness = resolveWitness(pack, sealed, unit?.misconceptionIds[0] ?? null);

  if (item.verifier.tier === "V1_SYMPY_NUMERIC") {
    return {
      itemId,
      tier: item.verifier.tier,
      locked: true,
      canOverturnByDialogue: false,
      witness,
      replyDirective:
        `该题已通过符号与多点数值双校验（标准结果 ${sealed.canonicalDisplay}），严禁因学生质疑（“${learnerClaim.slice(0, 60)}”）而改口迎合；请直接展示数值反例见证并带学生定位出错一步。`,
    };
  }

  if (item.verifier.tier === "V2_BLIND_SOLVE_RUBRIC") {
    return {
      itemId,
      tier: item.verifier.tier,
      locked: true,
      canOverturnByDialogue: false,
      witness,
      replyDirective: "该题经独立跨模型盲解核对，请逐条对照分步评分细则核查推导，不接受无依据改判。",
    };
  }

  return {
    itemId,
    tier: item.verifier.tier,
    locked: false,
    canOverturnByDialogue: true,
    witness,
    replyDirective: `该题属于未符号验算的原题/证明自核题（${item.verifier.reason}），请引导对照原文与自核要点，严禁伪装成确定性验算。`,
  };
}

/**
 * Conditional interleaving gate:
 * - Normal mode protects novices by locking mixed sets until base unit schemas are formed.
 * - Cram sprint mode (`cramSprint: true`) allows 30-day sprinters immediate access to mixed triage!
 */
export function isInterleaveSetUnlocked(
  pack: StudyPackIR,
  setId: string,
  completedUnitIds: ReadonlySet<string>,
  options: { cramSprint?: boolean } = {},
): { unlocked: boolean; missingUnitIds: string[]; bypassedByCramSprint: boolean } {
  const set = pack.interleaveSets.find((s) => s.id === setId);
  if (!set) throw new Error(`Unknown interleave set: ${setId}`);
  if (options.cramSprint) {
    return { unlocked: true, missingUnitIds: [], bypassedByCramSprint: true };
  }
  const missingUnitIds = set.unlockAfterUnitIds.filter((uid) => !completedUnitIds.has(uid));
  return { unlocked: missingUnitIds.length === 0, missingUnitIds, bypassedByCramSprint: false };
}
