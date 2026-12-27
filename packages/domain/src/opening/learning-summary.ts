import type { LearningObservation, LearningSummary } from "@aistudy/contracts";
import { evaluateEvidenceEligibility } from "./evidence-eligibility";
import type { EvidenceEligibility, EvidenceEligibilityContext, EvidenceObservation, EvidenceVersionApplicability } from "./evidence-eligibility";

export type ObservationEligibilityInput = {
  observation: EvidenceObservation;
  context: EvidenceEligibilityContext;
};

export type CourseEvidence = {
  observations: LearningObservation[];
  evidenceContexts: Record<string, ObservationEligibilityInput>;
};

export type RetestEvidenceIdentity = { courseId: string; requirementKey: string | null; skillLabel: string };

export type SummarizeOptions = {
  /** Due/accepted evidence remains scoped to its course and requirement. */
  dueRetests?: ReadonlyArray<RetestEvidenceIdentity>;
  /** Server-owned identity, timing, help, and version facts for each observation. */
  evidenceContexts?: Readonly<Record<string, ObservationEligibilityInput>>;
};

export type QualifiedLearningSummary = LearningSummary & {
  courseId: string;
  requirementKey: string | null;
  evidenceEligibility: Array<{ observationId: string; eligibility: EvidenceEligibility; versionApplicability?: EvidenceVersionApplicability }>;
};

/** Captured facts remain visible even when their current applicability is unknown. */
export function summarizeObservations(
  observations: ReadonlyArray<LearningObservation>,
  _now: string,
  opts: SummarizeOptions = {},
): QualifiedLearningSummary[] {
  const groups = new Map<string, LearningObservation[]>();
  for (const row of observations) {
    const requirementKey = opts.evidenceContexts?.[row.id]?.observation.requirementKey ?? null;
    const key = JSON.stringify([row.workspaceId, row.courseId, requirementKey, row.skillLabel]);
    const rows = groups.get(key) ?? [];
    rows.push(row);
    groups.set(key, rows);
  }

  return [...groups.values()].map((rows): QualifiedLearningSummary => {
    const first = rows[0]!;
    const requirementKey = opts.evidenceContexts?.[first.id]?.observation.requirementKey ?? null;
    const due = opts.dueRetests?.some((entry) => entry.courseId === first.courseId && entry.requirementKey === requirementKey && entry.skillLabel === first.skillLabel);
    const evidenceEligibility: QualifiedLearningSummary["evidenceEligibility"] = new Array(rows.length);
    const attemptTimes: number[] = new Array(rows.length);
    const evidenceIds: string[] = new Array(rows.length);
    const sourceSet = new Set<LearningObservation["verdictSource"]>();
    let latestTime = -Infinity;
    let unverifiedCount = 0;
    let lastObservedAt: string | null = null;
    for (let i = 0; i < rows.length; i++) {
      const row = rows[i]!;
      const input = opts.evidenceContexts?.[row.id];
      // Legacy facts are not upgraded using today's mutable problem or source.
      const observation: EvidenceObservation = input?.observation ?? {
        courseId: row.courseId,
        problemId: row.problemId,
        assistance: row.assistance,
        outcome: row.outcome,
        verdictSource: row.verdictSource,
      };
      const eligibility = evaluateEvidenceEligibility(observation, input?.context ?? {});
      evidenceEligibility[i] = { observationId: row.id, eligibility, versionApplicability: input?.context.version?.applicability ?? "version_unknown" };
      if (eligibility.verifiedCorrect === "unknown") unverifiedCount++;
      // Revisions retain the original attempt time; recordedAt is not a new performance.
      const time = input?.observation.submittedAt ?? Date.parse(row.submittedAt ?? row.occurredAt);
      attemptTimes[i] = time;
      latestTime = Math.max(latestTime, time);
      evidenceIds[i] = row.id;
      sourceSet.add(row.verdictSource);
      if (lastObservedAt === null || row.occurredAt > lastObservedAt) lastObservedAt = row.occurredAt;
    }
    const latest: QualifiedLearningSummary["evidenceEligibility"] = [];
    let historicalIncorrectCount = 0;
    for (let i = 0; i < evidenceEligibility.length; i++) {
      const entry = evidenceEligibility[i]!;
      const time = attemptTimes[i]!;
      if (time === latestTime) latest.push(entry);
      else if (time < latestTime && entry.eligibility.verifiedCorrect === "no") historicalIncorrectCount++;
    }
    // A display label alone cannot establish compatibility between unknown requirements.
    const relevant = requirementKey ? latest : evidenceEligibility;
    const independent = relevant.length > 0 && relevant.every(({ eligibility }) =>
      eligibility.independentAttempt === "yes" &&
      eligibility.verifiedCorrect === "yes" &&
      eligibility.usableForCurrentVersion === "yes",
    );
    const performanceStatus = independent ? "observed_independent" : "needs_check";
    return {
      courseId: first.courseId,
      requirementKey,
      skillLabel: first.skillLabel,
      status: due ? "needs_review" : performanceStatus,
      ...(requirementKey ? { recentPerformance: { status: performanceStatus, evidenceIds: latest.map(({ observationId }) => observationId) } } : {}),
      historicalIncorrectCount,
      unverifiedCount,
      evidenceIds,
      evidenceSources: [...sourceSet],
      evidenceEligibility,
      sampleCount: rows.length,
      lastObservedAt,
    };
  }).sort((a, b) => a.courseId.localeCompare(b.courseId) || a.skillLabel.localeCompare(b.skillLabel) || (a.requirementKey ?? "").localeCompare(b.requirementKey ?? ""));
}
