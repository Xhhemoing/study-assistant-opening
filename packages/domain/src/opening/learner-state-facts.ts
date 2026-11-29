import { evaluateEvidenceEligibility } from "./evidence-eligibility";
import type { LearnerStateFeature } from "./learner-state";
import type { CourseEvidence, RetestEvidenceIdentity } from "./learning-summary";

type DatedFact = { kind: "hint" | "practice" | "independent" | "retained"; at: string };
type ReceiptFact = DatedFact | { kind: "independent_unconfirmed" | "retention_unconfirmed" };
type Requirement = { courseId: string; requirementKey: string; skillLabel: string };
export type LearnerRequirementFacts = Requirement & {
  badge: "unverified" | "practiced" | "independent" | "retained";
  reminders: { reviewDue: boolean; materialsUpdated: boolean };
  receipt: ReceiptFact[];
};
export type LearnerUnsubmittedHelp = Requirement & { deliveredAt: string; materialsUpdated: boolean };

type EvidenceGroup = Requirement & {
  observations: LearnerStateFeature[];
  unsubmittedHelp?: LearnerUnsubmittedHelp;
};

const requirementIdentity = (courseId: string, requirementKey: string) => JSON.stringify([courseId, requirementKey]);

function observedHint(feature: LearnerStateFeature, evidenceContexts: CourseEvidence["evidenceContexts"]): string | undefined {
  const facts = evidenceContexts[feature.observationId];
  if (!facts?.observation.attemptId) return;
  let latest: number | undefined;
  for (const exposure of facts.context.helpHistory?.exposures ?? []) {
    if (exposure.attemptId !== facts.observation.attemptId || exposure.delivered !== true
      || exposure.kind === "instruction" || exposure.kind === "evaluation_feedback"
      || exposure.supportDomain === "language" && facts.observation.assessmentDomain !== "language"
      || exposure.deliveredAt == null || !Number.isFinite(exposure.deliveredAt)) continue;
    latest = Math.max(latest ?? -Infinity, exposure.deliveredAt);
  }
  return latest === undefined ? undefined : new Date(latest).toISOString();
}

/** Facts are additive to the legacy latest-attempt presentation and never write learning state. */
export function projectLearnerRequirementFacts(input: {
  features: readonly LearnerStateFeature[];
  evidenceContexts: CourseEvidence["evidenceContexts"];
  currentSourceVersions: Record<string, number>;
  historicallyMatchingItems?: ReadonlySet<string>;
  historicalRetestBaselines?: ReadonlySet<string>;
  dueRetests: readonly RetestEvidenceIdentity[];
  unsubmittedHelp: readonly LearnerUnsubmittedHelp[];
}): LearnerRequirementFacts[] {
  const groups = new Map<string, EvidenceGroup>();
  for (const feature of input.features) {
    const facts = input.evidenceContexts[feature.observationId];
    if (!feature.requirementKey || facts?.observation.courseId !== feature.courseId
      || facts.context.version?.applicability === "privacy_excluded") continue;
    const key = requirementIdentity(feature.courseId, feature.requirementKey);
    const group = groups.get(key) ?? { courseId: feature.courseId, requirementKey: feature.requirementKey,
      skillLabel: feature.skillLabel, observations: [] };
    group.observations.push(feature);
    group.skillLabel = feature.skillLabel;
    groups.set(key, group);
  }
  for (const help of input.unsubmittedHelp) {
    const key = requirementIdentity(help.courseId, help.requirementKey);
    const group = groups.get(key) ?? { courseId: help.courseId, requirementKey: help.requirementKey,
      skillLabel: help.skillLabel, observations: [] };
    if (!group.unsubmittedHelp || Date.parse(help.deliveredAt) > Date.parse(group.unsubmittedHelp.deliveredAt)) group.unsubmittedHelp = help;
    groups.set(key, group);
  }
  const due = new Set(input.dueRetests.flatMap(row =>
    row.requirementKey ? [requirementIdentity(row.courseId, row.requirementKey)] : []));

  return Array.from(groups, ([key, group]) => {
    const { observations, unsubmittedHelp } = group;
    const newestFirst = [...observations].reverse();
    const independent = newestFirst.filter(({ eligibility, availability }) => eligibility.independentAttempt === "yes"
      && eligibility.verifiedCorrect === "yes" && !eligibility.reasonCodes.includes("prior_answer_exposure")
      && (eligibility.usableForCurrentVersion === "yes" || availability === "stale"));
    const retained = independent.find(row => {
      const { observationId, eligibility, retention } = row;
      const facts = input.evidenceContexts[observationId];
      const delayed = facts?.context.delayedCheck;
      if (!facts || delayed?.priorAnswerPolicy !== "require_unseen_problem" || retention.intervalExposureComplete !== true
        || retention.recordedIntervalSupportCount !== 0 || delayed.intervalExposure?.recordedPracticeCount !== 0) return false;
      if (eligibility.usableForCurrentVersion === "yes") {
        return delayed.baselineEstablished === true && eligibility.usableForDelayedCheck === "yes";
      }
      if (row.availability !== "stale" || !row.itemVersionId || row.itemVersionId !== facts.observation.itemVersionId
        || !input.historicallyMatchingItems?.has(observationId)) return false;
      const versions = Object.entries(row.sourceVersions);
      if (!versions.some(([id, version]) => (input.currentSourceVersions[id] ?? -Infinity) > version)
        || !row.sourceIds.every(id => Number.isInteger(row.sourceVersions[id]))
        || !versions.every(([id, version]) => Number.isInteger(version) && (input.currentSourceVersions[id] ?? -Infinity) >= version)) return false;
      if (delayed.baselineEstablished !== true && !input.historicalRetestBaselines?.has(observationId)) return false;
      return evaluateEvidenceEligibility(facts.observation, {
        ...facts.context, version: { applicability: "exact", currentItemVersionId: row.itemVersionId },
        delayedCheck: { ...delayed, baselineEstablished: true },
      }).usableForDelayedCheck === "yes";
    });
    const latestIndependent = independent.find(row => row.observationId !== retained?.observationId);
    const practice = newestFirst.find(row => {
      const observed = input.evidenceContexts[row.observationId]?.observation;
      return row.observationId !== retained?.observationId && row.observationId !== latestIndependent?.observationId
        && observed?.attemptId != null && observed.submittedAt != null;
    });
    let hintAt = unsubmittedHelp?.deliveredAt;
    for (const row of observations) {
      const at = observedHint(row, input.evidenceContexts);
      if (at && (!hintAt || Date.parse(at) > Date.parse(hintAt))) hintAt = at;
    }

    const strongest = retained ?? latestIndependent;
    const latest = observations.at(-1);
    const sourceChanged = (row: LearnerStateFeature) => row.availability === "stale"
      || Object.entries(row.sourceVersions).some(([id, version]) => (input.currentSourceVersions[id] ?? version) > version);
    const materialsUpdated = Boolean((strongest && sourceChanged(strongest)) || (latest && sourceChanged(latest))
      || (unsubmittedHelp?.materialsUpdated && (!latest || Date.parse(unsubmittedHelp.deliveredAt) >= Date.parse(latest.attemptedAt))));
    const receipt: ReceiptFact[] = [];
    if (retained) receipt.push({ kind: "retained", at: retained.attemptedAt });
    if (latestIndependent) receipt.push({ kind: "independent", at: latestIndependent.attemptedAt });
    if (hintAt) receipt.push({ kind: "hint", at: hintAt });
    else if (practice) receipt.push({ kind: "practice", at: practice.attemptedAt });
    if (!retained) receipt.push({ kind: latestIndependent ? "retention_unconfirmed" : "independent_unconfirmed" });

    return { courseId: group.courseId, requirementKey: group.requirementKey, skillLabel: group.skillLabel,
      badge: retained ? "retained" : latestIndependent ? "independent" : hintAt || practice ? "practiced" : "unverified",
      reminders: { reviewDue: due.has(key), materialsUpdated }, receipt };
  });
}
