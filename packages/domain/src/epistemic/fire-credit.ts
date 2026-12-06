import type { RequirementProfileKind } from "@aistudy/contracts";
import {
  effectiveRetrievability,
  MAX_IMPLICIT_LOG_CREDIT,
  retrievability,
  withBeliefBounds,
  type SkillBeliefV1,
} from "./belief";
import {
  conditionalSuccessProbability,
  updateBeliefWithEvidence,
  type BeliefEvidenceUpdate,
  type EvidenceChannel,
  type EvidenceObservation,
  type SkillItemModel,
} from "./gauss-hermite";

export type { EvidenceChannel } from "./gauss-hermite";

export function deriveSessionScaffoldingAbility(input: {
  belief: SkillBeliefV1;
  item: SkillItemModel;
  atMs: number;
  retryIndex?: number;
  etaH?: number;
  hMax?: number;
  tauHMs?: number;
}): number {
  const delta = input.belief.lastDirectRecallAtMs == null ? 0 : Math.max(0, input.atMs - input.belief.lastDirectRecallAtMs);
  const q = conditionalSuccessProbability(input.item, input.belief.abilityMean);
  const retry = Math.min(1, Math.max(0, input.retryIndex ?? 0) / 2);
  const credit = Math.min(input.hMax ?? 0.5, (input.etaH ?? 0.5) * (1 - q) * (1 - Math.exp(-retry)) * Math.exp(-delta / (input.tauHMs ?? 3 * 60 * 60 * 1000)));
  return input.belief.abilityMean + credit;
}

export function applyEvidenceChannel({ belief, item, atMs, ...observation }: EvidenceObservation & {
  belief: SkillBeliefV1;
  channel: EvidenceChannel;
  atMs: number;
  item: SkillItemModel;
}): Pick<BeliefEvidenceUpdate, "belief" | "directRetrievability" | "posteriorMass"> {
  const result = updateBeliefWithEvidence({ belief, item, observation, atMs });
  return { belief: result.belief, directRetrievability: result.directRetrievability, posteriorMass: result.posteriorMass };
}

export function prerequisiteInspectionWeights(input: {
  localizedFailures: readonly { skillId: string; likelihoodRatio: number; h: number }[];
  kappa?: number;
}): ReadonlyArray<readonly [string, number]> {
  const weighted = input.localizedFailures.map(row => [row.skillId, Math.max(0, row.likelihoodRatio - 1) * Math.max(0, row.h)] as const);
  const total = weighted.reduce((sum, [, value]) => sum + value, 0);
  if (!(total > 0)) return [];
  const kappa = Math.max(0, input.kappa ?? 1);
  return weighted.map(([id, value]) => [id, value / (kappa + total)] as const);
}

export type FireTarget = {
  belief: SkillBeliefV1;
  edgeWeight: number;
  covered: boolean;
  stepPassed: boolean;
  activeMandatoryRetest?: boolean;
  recentLapse?: boolean;
};

export type FireDomainDiscipline = "stem" | "non_stem";
export type FirePropagationBlockedReason = "non_stem_domain_forbidden" | "duplicate_attempt" | null;

export function isFireCreditAllowedForDiscipline(input: {
  discipline?: FireDomainDiscipline;
  profileKind?: RequirementProfileKind | null;
}): boolean {
  if (input.discipline !== undefined && input.discipline !== "stem") return false;
  if (input.profileKind !== undefined && input.profileKind !== null) {
    return input.profileKind === "mathematical-procedural" || input.profileKind === "programming-project";
  }
  return true;
}

export function propagateFireCredit(input: {
  sourceSkillId: string;
  attemptId: string;
  atMs: number;
  source: SkillBeliefV1;
  targets: Readonly<Record<string, FireTarget>>;
  discipline?: FireDomainDiscipline;
  profileKind?: RequirementProfileKind | null;
  rhoPlus?: number;
  etaEncompassing?: number;
  minimumRetrievability?: number;
  maxEventBudget?: number;
  seenAttemptIds?: readonly string[];
}): {
  targets: Record<string, FireTarget>;
  propagatedSkillIds: string[];
  implicitCreditGranted: boolean;
  blockedReason: FirePropagationBlockedReason;
} {
  if (!isFireCreditAllowedForDiscipline({ discipline: input.discipline, profileKind: input.profileKind })) {
    return {
      targets: { ...input.targets },
      propagatedSkillIds: [],
      implicitCreditGranted: false,
      blockedReason: "non_stem_domain_forbidden",
    };
  }
  const result: Record<string, FireTarget> = {};
  const propagatedSkillIds: string[] = [];
  const duplicate = input.seenAttemptIds?.includes(input.attemptId) ?? false;
  const maxCreditCap = MAX_IMPLICIT_LOG_CREDIT;
  const eventBudget = Math.max(0, input.maxEventBudget ?? maxCreditCap);
  const rhoPlus = Math.min(1, Math.max(0, input.rhoPlus ?? 1));
  const eta = Math.max(0, input.etaEncompassing ?? 0.2);

  const rawBySkill = new Map<string, number>();
  let totalRaw = 0;
  for (const [skillId, target] of Object.entries(input.targets)) {
    if (skillId === input.sourceSkillId) continue;
    const direct = retrievability(target.belief, input.atMs);
    const gated = !duplicate && target.edgeWeight > 0 && target.edgeWeight <= 1 && target.covered && target.stepPassed
      && target.belief.lastDirectRecallAtMs != null && !target.activeMandatoryRetest && !target.recentLapse && direct >= (input.minimumRetrievability ?? 0.1);
    if (!gated) continue;
    const raw = target.edgeWeight * eta * rhoPlus * (1 - direct);
    if (raw > 0) {
      rawBySkill.set(skillId, raw);
      totalRaw += raw;
    }
  }
  // Conserve total per-event credit across star-graph fan-out: sum(delta_i) <= eventBudget.
  const scale = totalRaw > eventBudget && totalRaw > 0 ? eventBudget / totalRaw : 1;

  for (const [skillId, target] of Object.entries(input.targets)) {
    const raw = rawBySkill.get(skillId);
    if (raw === undefined) { result[skillId] = target; continue; }
    const headroom = Math.max(0, maxCreditCap - target.belief.implicitLogCredit);
    const delta = Math.min(headroom, raw * scale);
    if (delta <= 0) { result[skillId] = target; continue; }
    result[skillId] = { ...target, belief: withBeliefBounds(target.belief, { implicitLogCredit: target.belief.implicitLogCredit + delta }) };
    propagatedSkillIds.push(skillId);
  }
  return {
    targets: result,
    propagatedSkillIds,
    implicitCreditGranted: propagatedSkillIds.length > 0,
    blockedReason: duplicate ? "duplicate_attempt" : null,
  };
}

export { effectiveRetrievability };
