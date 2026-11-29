import { createHash } from "node:crypto";
import type { Scope } from "@aistudy/contracts";
import type { Sql, TransactionSql } from "postgres";
import { assembleLearnerState, evaluateEvidenceEligibility, type LearnerState, type LearnerMeasurementFeature, type LearnerUnsubmittedHelp, spanProblemStem, type TransferSpecification } from "@aistudy/domain";
import { mapLearningObservation, learningError } from "./opening-learning-facts";
import { parseOpeningSpanExercise } from "./opening-span-attempt";
import { parseMeasurementItem } from "./opening-measurement-facts";
import { readOpeningLearningEvidenceContexts } from "./opening-learning-evidence-context";

/** Caller owns the read-only repeatable-read transaction; this function never repairs projections. */
export async function readOpeningLearnerState(tx: TransactionSql, scope: Scope,
  input: { courseId?: string; limit?: number } = {}): Promise<LearnerState> {
  const [owner] = await tx`SELECT id,clock_timestamp() AS data_as_of FROM workspaces WHERE id=${scope.workspaceId} AND owner_user_id=${scope.ownerUserId}`;
  if (!owner) throw learningError("NOT_FOUND", "workspace not found");
  if (input.courseId) {
    const [course] = await tx`SELECT id FROM courses WHERE id=${input.courseId} AND workspace_id=${scope.workspaceId} AND archived_at IS NULL`;
    if (!course) throw learningError("NOT_FOUND", "course not found");
  }
  const rows = await tx`SELECT o.* FROM opening_learning_observations o
    JOIN opening_learning_observations root ON root.id=COALESCE(o.root_observation_id,o.id)
      AND root.workspace_id=o.workspace_id AND root.owner_user_id=o.owner_user_id
      AND COALESCE(root.effective_head_id,root.id)=o.id
    JOIN courses c ON c.id=o.course_id AND c.workspace_id=o.workspace_id AND c.archived_at IS NULL
    WHERE o.workspace_id=${scope.workspaceId} AND o.owner_user_id=${scope.ownerUserId}
      AND COALESCE(o.revision_kind,'original')<>'retract'
      AND ${input.courseId ? tx`o.course_id=${input.courseId}` : tx`TRUE`}
    ORDER BY o.submitted_at NULLS FIRST,o.occurred_at,o.id`;
  const mapped = rows.map(mapLearningObservation);
  const contexts = await readOpeningLearningEvidenceContexts(tx, scope, mapped);
  const observations = mapped.filter(row => contexts[row.id]?.context.version?.applicability !== "privacy_excluded");
  const evidenceContexts = Object.fromEntries(observations.map(row => [row.id, contexts[row.id]!]));
  const dataAsOf = new Date(owner.data_as_of as Date).toISOString();
  // Match the accepted-retest queue's time floors in the same evidence snapshot.
  // A proposal, a completed task, or an inferred review interval is never due.
  const dueRows = await tx`SELECT a.course_id,a.requirement_key,a.skill_label FROM opening_retest_activities a
    JOIN opening_tasks t ON t.id=a.task_id AND t.workspace_id=a.workspace_id AND t.owner_user_id=a.owner_user_id
      AND t.status='pending' AND (t.not_before IS NULL OR t.not_before <= ${dataAsOf})
    JOIN courses c ON c.id=a.course_id AND c.workspace_id=a.workspace_id AND c.archived_at IS NULL
    WHERE a.workspace_id=${scope.workspaceId} AND a.owner_user_id=${scope.ownerUserId}
      AND a.status IN ('accepted','in_progress') AND a.purpose='retest'
      AND COALESCE(a.scheduled_start_at,a.recommended_at) IS NOT NULL
      AND COALESCE(a.scheduled_start_at,a.recommended_at) <= ${dataAsOf}
      AND (a.not_before_at IS NULL OR a.not_before_at <= ${dataAsOf})
      AND (a.snoozed_until IS NULL OR a.snoozed_until <= ${dataAsOf})
      AND ${input.courseId ? tx`a.course_id=${input.courseId}` : tx`TRUE`}
    ORDER BY a.course_id,a.requirement_key,a.id`;
  const dueRetests = dueRows.map(row => ({ courseId: String(row.course_id),
    requirementKey: row.requirement_key == null ? null : String(row.requirement_key), skillLabel: String(row.skill_label) }));
  // Show actual help received on open attempts without manufacturing an answer or reviving a retracted one.
  const openHelp = await tx`SELECT DISTINCT ON (a.course_id,a.requirement_key)
      a.course_id,a.requirement_key,a.skill_label,h.delivered_at,
      EXISTS (SELECT 1 FROM opening_sources s WHERE s.workspace_id=a.workspace_id
        AND s.id=ANY(a.source_ids) AND jsonb_typeof(a.source_versions->s.id::text)='number'
        AND to_jsonb(s.version)>(a.source_versions->s.id::text)) AS materials_updated
    FROM opening_help_exposures h
    JOIN opening_learning_attempts a ON a.id=h.attempt_id AND a.workspace_id=h.workspace_id
      AND a.owner_user_id=h.owner_user_id AND a.course_id=h.course_id AND a.session_id=h.session_id
      AND a.item_version_id IS NOT DISTINCT FROM h.item_version_id
    JOIN courses c ON c.id=a.course_id AND c.workspace_id=a.workspace_id AND c.archived_at IS NULL
    WHERE h.workspace_id=${scope.workspaceId} AND h.owner_user_id=${scope.ownerUserId}
      AND a.submitted_at IS NULL AND a.observation_id IS NULL AND a.requirement_key IS NOT NULL
      AND h.delivered IS TRUE AND h.delivered_at IS NOT NULL AND h.kind IN ('hint','solution')
      AND (h.support_domain IS DISTINCT FROM 'language' OR a.requirement_key LIKE 'language:%')
      AND NOT EXISTS (SELECT 1 FROM opening_privacy_exclusions e
        WHERE e.workspace_id=a.workspace_id AND (e.source_id=ANY(a.source_ids) OR a.source_versions ? e.source_id::text))
      AND ${input.courseId ? tx`a.course_id=${input.courseId}` : tx`TRUE`}
    ORDER BY a.course_id,a.requirement_key,h.delivered_at DESC,h.id DESC`;
  const unsubmittedHelp: LearnerUnsubmittedHelp[] = openHelp.map(row => ({ courseId: String(row.course_id),
    requirementKey: String(row.requirement_key), skillLabel: String(row.skill_label),
    deliveredAt: new Date(row.delivered_at as Date).toISOString(), materialsUpdated: row.materials_updated === true }));
  const sourceIds = [...new Set(observations.flatMap(row => [...row.sourceIds, ...Object.keys(row.sourceVersions ?? {})]))];
  const currentSources = sourceIds.length ? await tx`SELECT id,version FROM opening_sources s WHERE workspace_id=${scope.workspaceId}
    AND id=ANY(${sourceIds}::uuid[]) AND NOT EXISTS (SELECT 1 FROM opening_privacy_exclusions e WHERE e.workspace_id=s.workspace_id AND e.source_id=s.id) ORDER BY s.id` : [];
  const currentSourceVersions = Object.fromEntries(currentSources.map(row => [String(row.id), Number(row.version)]));
  const historicallyMatchingItems = new Set(observations.filter(row => {
    const facts = evidenceContexts[row.id];
    return facts?.context.version?.applicability === "changed_needs_check" && facts.dependencies.itemMatches
      && facts.dependencies.sourceStates.length > 0 && facts.dependencies.sourceStates.every(source => {
        const captured = row.sourceVersions?.[source.sourceId];
        return captured != null && source.version != null && source.version >= captured
          && source.uploaded && !source.historicalUnavailable;
      }) && facts.dependencies.sourceStates.some(source => (source.version ?? -Infinity) > (row.sourceVersions?.[source.sourceId] ?? Infinity));
  }).map(row => row.id));
  const staleRetests = observations.filter(row => {
    const delayed = evidenceContexts[row.id]?.context.delayedCheck;
    return row.retestId && historicallyMatchingItems.has(row.id) && delayed?.protocolId === "course-route-delayed-v1"
      && delayed.baselineEstablished === false && delayed.intervalExposure?.complete === true;
  });
  const historicalRetestBaselines = new Set<string>();
  if (staleRetests.length) {
    // The course-route scheduler checked the baseline's version before persisting this exact head.
    // Reuse that binding and recheck independence and correctness against the captured item.
    const links = await tx`SELECT id,course_id,requirement_key,learning_protocol->>'baselineObservationId' AS baseline_id,
        learning_protocol->>'baselineRootId' AS baseline_root_id
      FROM opening_retest_activities WHERE workspace_id=${scope.workspaceId} AND owner_user_id=${scope.ownerUserId}
        AND id=ANY(${staleRetests.map(row => row.retestId!)}::uuid[]) AND accepted_at IS NOT NULL AND purpose='retest'
        AND learning_protocol->>'protocolId'='course-route-delayed-v1'`;
    const byId = new Map(observations.map(row => [row.id, row]));
    const byRetest = new Map(links.map(link => [String(link.id), link]));
    for (const row of staleRetests) {
      const link = byRetest.get(row.retestId!);
      if (!link) continue;
      const baseline = byId.get(String(link.baseline_id));
      if (!baseline?.itemVersionId || !historicallyMatchingItems.has(baseline.id) || baseline.id === row.id
        || link.baseline_root_id !== (baseline.rootObservationId ?? baseline.id)
        || link.course_id !== row.courseId || baseline.courseId !== row.courseId
        || link.requirement_key !== row.requirementKey || baseline.requirementKey !== row.requirementKey
        || baseline.problemId === row.problemId) continue;
      const facts = evidenceContexts[baseline.id]!;
      const interval = evidenceContexts[row.id]?.context.delayedCheck?.intervalExposure;
      const baselineAt = Math.max(Date.parse(baseline.submittedAt ?? ""), Date.parse(baseline.recordedAt ?? ""));
      if (interval?.from !== baselineAt || baseline.itemVersionId !== facts.observation.itemVersionId) continue;
      const eligibility = evaluateEvidenceEligibility(facts.observation, {
        ...facts.context, version: { applicability: "exact", currentItemVersionId: baseline.itemVersionId },
      });
      if (eligibility.independentAttempt === "yes" && eligibility.verifiedCorrect === "yes"
        && !eligibility.reasonCodes.includes("prior_answer_exposure")) historicalRetestBaselines.add(row.id);
    }
  }
  const itemIds = observations.flatMap(row => row.itemVersionId ? [row.itemVersionId] : []);
  const items = itemIds.length ? await tx`SELECT id,evaluation_spec,stem_snapshot FROM opening_learning_item_versions
    WHERE workspace_id=${scope.workspaceId} AND owner_user_id=${scope.ownerUserId} AND id=ANY(${itemIds}::uuid[])` : [];
  const transferSpecifications: Record<string, TransferSpecification> = {}, observationFamilies: Record<string, string> = {};
  for (const item of items) {
    const spec = item.evaluation_spec as { kind?: string; problemId?: string; version?: number; familyId?: string; transfer?: { fromFamilyId: string; changes: string[] } | null; knowledgeComponents?: string[] } | null;
    const problem = parseOpeningSpanExercise(item.evaluation_spec);
    if (!problem || problem.familyId !== spec?.familyId || item.stem_snapshot !== spanProblemStem(problem)) continue;
    for (const observation of observations.filter(row => row.itemVersionId === item.id)) {
      observationFamilies[observation.id] = problem.familyId;
      if (spec?.transfer && Array.isArray(spec.knowledgeComponents)
        && spec.transfer.fromFamilyId === problem.transfer?.fromFamilyId
        && JSON.stringify(spec.transfer.changes) === JSON.stringify(problem.transfer.changes)
        && JSON.stringify(spec.knowledgeComponents) === JSON.stringify(problem.knowledgeComponents)) {
        transferSpecifications[observation.id] = { ...spec.transfer, familyId: problem.familyId, knowledgeComponents: spec.knowledgeComponents };
      }
    }
  }
  const visibleHeads = observations.map(row => row.id);
  const projections = await tx`SELECT count(*)::int AS count FROM opening_learning_eligibility p
    JOIN opening_learning_observations o ON o.id=p.head_observation_id AND o.workspace_id=p.workspace_id AND o.owner_user_id=p.owner_user_id
    WHERE p.workspace_id=${scope.workspaceId} AND p.owner_user_id=${scope.ownerUserId}
      AND p.head_observation_id=ANY(${visibleHeads}::uuid[])
      AND ${input.courseId ? tx`o.course_id=${input.courseId}` : tx`TRUE`}`;
  const measurements = await tx`SELECT a.*,t.course_id,t.protocol_version,t.bank_version FROM opening_measurement_attempts a
    JOIN opening_measurement_trials t ON t.id=a.trial_id JOIN courses c ON c.id=t.course_id AND c.workspace_id=t.workspace_id AND c.archived_at IS NULL
    WHERE t.workspace_id=${scope.workspaceId} AND t.owner_user_id=${scope.ownerUserId}
      AND ${input.courseId ? tx`t.course_id=${input.courseId}` : tx`TRUE`} ORDER BY a.presented_at,a.ordinal,a.id`;
  const measurementFeatures: LearnerMeasurementFeature[] = measurements.map(row => {
    const item = parseMeasurementItem(row.item_snapshot);
    return { attemptId: String(row.id), trialId: String(row.trial_id), courseId: String(row.course_id), ordinal: Number(row.ordinal),
      itemId: item.id, itemVersion: item.version, skillId: item.skillId, familyId: item.familyId, phase: item.phase,
      protocolVersion: String(row.protocol_version), bankVersion: String(row.bank_version), presentedAt: new Date(row.presented_at as Date).toISOString(),
      answeredAt: row.answered_at == null ? null : new Date(row.answered_at as Date).toISOString(), outcome: row.outcome as LearnerMeasurementFeature["outcome"],
      firstAttempt: Boolean(row.first_attempt), helpEvents: row.help_events as unknown[], retractedAt: row.retracted_at == null ? null : new Date(row.retracted_at as Date).toISOString() };
  });
  // Source/privacy/help changes can bypass a course history counter. Bind the version to
  // the actual qualified read inputs, so an old decision cannot survive those changes.
  const stateVersion = createHash("sha256").update(JSON.stringify({ observations, evidenceContexts, measurementFeatures, currentSourceVersions, transferSpecifications, observationFamilies, dueRetests,
    historicallyMatchingItems: [...historicallyMatchingItems], historicalRetestBaselines: [...historicalRetestBaselines] })).digest("hex");
  return assembleLearnerState({ evidence: { observations, evidenceContexts }, scope: { ...scope, courseId: input.courseId }, stateVersion,
    dataAsOf, persistedRows: Number(projections[0]?.count ?? 0), limit: input.limit, measurementFeatures, currentSourceVersions, transferSpecifications, observationFamilies, dueRetests, unsubmittedHelp,
    historicallyMatchingItems, historicalRetestBaselines });
}

export function createOpeningLearnerStateService(sql: Sql) {
  return { read: (scope: Scope, input: { courseId?: string; limit?: number } = {}): Promise<LearnerState> =>
    sql.begin("isolation level repeatable read read only", tx => readOpeningLearnerState(tx, scope, input)) as Promise<LearnerState> };
}
