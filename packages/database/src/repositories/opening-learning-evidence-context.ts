import { teachingQuestionIdentityMatches } from "./opening-teaching-question";
import { unchangedTeachingQuestionHelpMatches } from "./opening-teaching-question-help";
import { parseOpeningSpanExercise } from "./opening-span-attempt";
import { aiEvaluationSchema, serverEvaluationSchema, type LearningObservation, type Scope } from "@aistudy/contracts";
import { SPAN_REQUIREMENT_KEY, evaluateEvidenceEligibility, examAttemptExposureQualification, parseCanonicalMatrixExercise, parseExamChoiceSpec, type EvidenceObservation, type EvidenceEligibilityContext } from "@aistudy/domain";
import { mapLearningObservation, type LearningSql } from "./opening-learning-facts";
import { openingExamIdentityStateQuery } from "./opening-exam-skill-identity";
import { OpeningExamSprintRepositoryError, parseExamSprintSnapshot } from "./opening-exam-sprint-snapshot";
import { readExamSourceExposure } from "./opening-exam-source-exposure";
import { openingHelpCourseAndDomainMatches, openingRetestAnswerAt, openingRetestHelpMatches, openingUnboundHelpScopeMatches } from "./opening-retest-help-match";

type Row = Record<string, unknown>;
function possibleOpenAttemptOnly(row: Row): boolean {
  const intent = row.release_intent as { possibleOpenAttemptOnly?: boolean; originReference?: { possibleOpenAttemptOnly?: boolean } } | null;
  return intent?.possibleOpenAttemptOnly === true || intent?.originReference?.possibleOpenAttemptOnly === true;
}
export type OpeningEvidenceDependencies = {
  helpRevision: number;
  itemMatches: boolean;
  sourceStates: Array<{ sourceId: string; version: number | null; uploaded: boolean; historicalUnavailable: boolean }>;
  privacySourceIds: string[];
};
export type OpeningEvidenceInput = {
  observation: EvidenceObservation;
  context: EvidenceEligibilityContext;
  dependencies: OpeningEvidenceDependencies;
  delayedBaseline?: { id: string; rootObservationId: string };
};

/** Attribution/check-only revisions retain the last answer event; descendants never qualify ancestors. */
function revisedAnswerRecordedAt(record: LearningObservation, chain: readonly Row[]): number | null | undefined {
  if (chain.length === 1 && String(chain[0]!.id) === record.id) {
    return record.id === record.rootObservationId ? undefined : null;
  }
  const rows = new Map(chain.map(row => [String(row.id), row]));
  const visited = new Set<string>();
  let current = rows.get(record.id);
  while (current && current.id !== record.rootObservationId) {
    const id = String(current.id);
    if (visited.has(id)) return null;
    visited.add(id);
    const previous = rows.get(String(current.revises_observation_id));
    if (!previous) return null;
    if (current.answer !== previous.answer) {
      const recordedAt = current.recorded_at ? new Date(current.recorded_at as string | Date).getTime() : Number.NaN;
      return Number.isFinite(recordedAt) ? recordedAt : null;
    }
    current = previous;
  }
  return current ? undefined : null;
}

/** A changed choice cannot inherit the original attempt's independence, even after changing back. */
function examAnswerUnchanged(record: LearningObservation, chain: readonly Row[], capturedAnswer: unknown): boolean | null {
  if (typeof capturedAnswer !== "string") return null;
  if (record.answer !== capturedAnswer) return false;
  const rootId = record.rootObservationId ?? record.id;
  if (chain.length === 1 && String(chain[0]!.id) === record.id && record.id === rootId) {
    return typeof chain[0]!.answer === "string" ? chain[0]!.answer === capturedAnswer : null;
  }
  const rows = new Map(chain.map(row => [String(row.id), row]));
  const visited = new Set<string>();
  let current = rows.get(record.id);
  while (current) {
    const id = String(current.id);
    if (visited.has(id) || typeof current.answer !== "string") return null;
    visited.add(id);
    if (current.answer !== capturedAnswer) return false;
    if (id === rootId) return true;
    current = rows.get(String(current.revises_observation_id));
  }
  return null;
}

function answerEventRevision(record: LearningObservation, chain: readonly Row[]): number | null {
  if (chain.length === 1 && String(chain[0]!.id) === record.id) {
    const revision = Number(chain[0]!.workspace_history_revision);
    return Number.isSafeInteger(revision) && revision > 0 ? revision : null;
  }
  const rows = new Map(chain.map(row => [String(row.id), row]));
  const seen = new Set<string>();
  let current = rows.get(record.id);
  while (current) {
    if (seen.has(String(current.id))) return null;
    seen.add(String(current.id));
    const previous = rows.get(String(current.revises_observation_id));
    if (!previous || current.answer !== previous.answer) {
      const revision = Number(current.workspace_history_revision);
      return Number.isSafeInteger(revision) && revision > 0 ? revision : null;
    }
    current = previous;
  }
  return null;
}

function catalogueSpec(value: unknown) {
  const matrix = parseCanonicalMatrixExercise(value);
  if (matrix) return matrix;
  return parseOpeningSpanExercise(value) ? value as Record<string, unknown> : null;
}

function references(row: { sourceIds: readonly string[]; sourceVersions?: Record<string, number> | null; referenceSourceId?: string | null; referenceCheck?: { referenceId?: string | null } | null }): string[] {
  const versionKeys = row.sourceVersions ? Object.keys(row.sourceVersions) : null;
  const refA = row.referenceSourceId ?? null;
  const refB = row.referenceCheck?.referenceId ?? null;
  if (
    row.sourceIds.length === 1 &&
    (!versionKeys || (versionKeys.length === 1 && versionKeys[0] === row.sourceIds[0])) &&
    (!refA || refA === row.sourceIds[0]) &&
    (!refB || refB === row.sourceIds[0])
  ) {
    return [row.sourceIds[0]!];
  }
  const ids = new Set<string>(row.sourceIds);
  if (versionKeys) for (const key of versionKeys) ids.add(key);
  if (refA) ids.add(refA);
  if (refB) ids.add(refB);
  return [...ids].sort();
}

function hasAiGradingIntent(raw: Row | undefined): boolean {
  const intent = raw?.submitted_intent;
  return raw?.has_ai_grading === true || (intent != null && typeof intent === "object" && !Array.isArray(intent) && "aiGrading" in intent);
}

export type EvidenceReadOptions = {
  /** Current heads of one course, loaded in the same repeatable-read snapshot. */
  courseHeads?: {
    courseId: string;
    rowsById: ReadonlyMap<string, Row>;
  };
};

/** One bounded set of queries for the whole batch, including fixed-R historical heads. */
export async function readOpeningLearningEvidenceContexts(
  db: LearningSql, scope: Scope, records: readonly LearningObservation[], includeRetestProtocols = true,
  options?: EvidenceReadOptions,
): Promise<Record<string, OpeningEvidenceInput>> {
  if (!records.length) return {};
  const courseHeads = options?.courseHeads;
  const sessionIdSet = new Set<string>();
  const attemptIdSet = new Set<string>();
  const problemIdSet = new Set<string>();
  const repeatedProblems = new Set<string>();
  const rootIdSet = new Set<string>();
  const itemIdSet = new Set<string>();
  const retestIdSet = new Set<string>();
  const recordSourceIdSet = new Set<string>();
  const skillLabelSet = new Set<string>();
  const revisedRootIds = new Set<string>();
  let hasArithmetic = false;
  for (let i = 0; i < records.length; i++) {
    const row = records[i]!;
    const rootId = row.rootObservationId ?? row.id;
    sessionIdSet.add(row.sessionId);
    if (row.attemptId) attemptIdSet.add(row.attemptId);
    if (row.problemId) {
      if (problemIdSet.has(row.problemId)) repeatedProblems.add(row.problemId);
      problemIdSet.add(row.problemId);
    }
    rootIdSet.add(rootId);
    if (row.itemVersionId) itemIdSet.add(row.itemVersionId);
    if (row.retestId) retestIdSet.add(row.retestId);
    if (row.requirementKey === "arithmetic") hasArithmetic = true;
    for (let j = 0; j < row.sourceIds.length; j++) recordSourceIdSet.add(row.sourceIds[j]!);
    skillLabelSet.add(row.skillLabel);
    if (courseHeads && (row.revisesObservationId != null || rootId !== row.id || (row.effectiveHeadId != null && row.effectiveHeadId !== row.id))) {
      revisedRootIds.add(rootId);
    }
  }
  const sessionIds = [...sessionIdSet];
  const retestIds = [...retestIdSet];
  const itemIds = [...itemIdSet];
  const attemptIds = courseHeads ? [] : [...attemptIdSet];
  const problemIds = courseHeads ? [] : [...problemIdSet];
  const rootIds = courseHeads ? [] : [...rootIdSet];
  const recordSourceIds = courseHeads ? [] : [...recordSourceIdSet];
  const skillLabels = courseHeads ? [] : [...skillLabelSet];
  const answerConditions = attemptIdSet.size ? (courseHeads
    ? await db`SELECT e.attempt_id,
        bool_or(COALESCE(e.payload->'signals' ? 'copied_answer',FALSE)) AS copied_answer,
        bool_or(COALESCE(e.payload->'signals' ? 'guessed',FALSE)) AS reported_guess
      FROM opening_study_intent_events e
      JOIN opening_learning_sessions s ON s.id=e.session_id
        AND s.workspace_id=e.workspace_id AND s.owner_user_id=e.owner_user_id
      WHERE e.workspace_id=${scope.workspaceId} AND e.owner_user_id=${scope.ownerUserId}
        AND s.course_id=${courseHeads.courseId} AND e.attempt_id IS NOT NULL
      GROUP BY e.attempt_id`
    : await db`SELECT attempt_id,
        bool_or(COALESCE(payload->'signals' ? 'copied_answer',FALSE)) AS copied_answer,
        bool_or(COALESCE(payload->'signals' ? 'guessed',FALSE)) AS reported_guess
      FROM opening_study_intent_events WHERE workspace_id=${scope.workspaceId} AND owner_user_id=${scope.ownerUserId}
        AND attempt_id=ANY(${attemptIds}::uuid[]) GROUP BY attempt_id`) : [];
  const sessions = await db`SELECT id,course_id FROM opening_learning_sessions
    WHERE workspace_id=${scope.workspaceId} AND owner_user_id=${scope.ownerUserId} AND id =ANY(${sessionIds}::uuid[])`;
  const origins = new Map(sessions.map(row => [String(row.id), String(row.course_id)]));
  const courseIds = [...new Set(origins.values())];
  const observationIds = courseHeads ? [] : records.map(record => record.id);
  // Keep direct receipts and cross-publication associations in one snapshot read.
  // The target tag is internal only: it must not rebind the immutable raw receipt.
  let help: Row[] = [];
  let crossRevisionHelp: Row[] = [];
  if (courseHeads) {
    help = await db`SELECT h.id,h.session_id,h.attempt_id,h.problem_id,h.level,h.kind,h.delivered,h.delivered_at,
        h.history_revision,h.workspace_history_revision,h.support_domain,h.context_anchor,h.release_intent,
        COALESCE(h.course_id,l.course_id) AS course_id,
        h.owner_user_id AS raw_owner_user_id,h.course_id AS raw_course_id,
        NULL::uuid AS target_item_id,h.created_at,
        CASE WHEN h.attempt_id IS NULL AND h.problem_id IS NULL THEN ARRAY(
          SELECT o.id FROM opening_learning_observations o
          WHERE o.course_id=${courseHeads.courseId} AND o.workspace_id=h.workspace_id
            AND o.owner_user_id=${scope.ownerUserId}
            AND (o.session_id=h.session_id OR o.retest_id IS NOT NULL)
            AND ${openingHelpCourseAndDomainMatches(db)} AND ${openingUnboundHelpScopeMatches(db)}
        ) END AS scoped_observation_ids
      FROM opening_help_exposures h LEFT JOIN opening_learning_sessions l ON l.id=h.session_id AND l.workspace_id=h.workspace_id
      WHERE h.workspace_id=${scope.workspaceId} AND COALESCE(h.owner_user_id,l.owner_user_id)=${scope.ownerUserId}
        AND h.delivered=TRUE AND (COALESCE(h.course_id,l.course_id)=${courseHeads.courseId} OR (h.course_id IS NULL AND h.session_id IS NULL))
      ORDER BY h.created_at,h.id`;
  } else {
    const helpRows = courseIds.length || itemIds.length ? await db`SELECT h.id,h.session_id,h.attempt_id,h.problem_id,h.level,h.kind,h.delivered,h.delivered_at,h.history_revision,h.workspace_history_revision,h.support_domain,h.context_anchor,h.release_intent,COALESCE(h.course_id,l.course_id) AS course_id,
        NULL::uuid AS target_item_id,h.created_at,
        CASE WHEN h.attempt_id IS NULL AND h.problem_id IS NULL THEN ARRAY(
          SELECT o.id FROM opening_learning_observations o
          WHERE o.id=ANY(${observationIds}::uuid[]) AND o.workspace_id=h.workspace_id
            AND o.owner_user_id=${scope.ownerUserId}
            AND (o.session_id=h.session_id OR o.retest_id IS NOT NULL)
            AND ${openingHelpCourseAndDomainMatches(db)} AND ${openingUnboundHelpScopeMatches(db)}
        ) END AS scoped_observation_ids
      FROM opening_help_exposures h LEFT JOIN opening_learning_sessions l ON l.id=h.session_id AND l.workspace_id=h.workspace_id
      WHERE ${courseIds.length > 0} AND h.workspace_id=${scope.workspaceId} AND COALESCE(h.owner_user_id,l.owner_user_id)=${scope.ownerUserId}
        AND h.delivered=TRUE AND (COALESCE(h.course_id,l.course_id) =ANY(${courseIds}::uuid[]) OR (h.course_id IS NULL AND h.session_id IS NULL))
        AND (${attemptIds.length ? db`h.attempt_id =ANY(${attemptIds}::uuid[])` : db`FALSE`}
          OR ${problemIds.length ? db`h.problem_id =ANY(${problemIds}::uuid[])` : db`FALSE`}
          OR (h.attempt_id IS NULL AND h.problem_id IS NULL AND h.session_id =ANY(${sessionIds}::uuid[]))
          OR EXISTS(SELECT 1 FROM opening_learning_item_versions v WHERE v.id=ANY(${itemIds}::uuid[])
            AND v.workspace_id=${scope.workspaceId} AND v.owner_user_id=${scope.ownerUserId} AND v.teaching_revision_id IS NOT NULL
            AND h.context_anchor->>'activityId'=v.activity_id::text
            AND h.context_anchor->>'blockId'=v.evaluation_spec->>'blockId'
            AND h.context_anchor->>'contentVersion'=v.evaluation_spec->>'contentVersion')
          OR (h.attempt_id IS NULL AND h.problem_id IS NULL AND EXISTS(SELECT 1 FROM opening_learning_item_versions v
            WHERE v.id=ANY(${itemIds}::uuid[]) AND v.workspace_id=${scope.workspaceId} AND v.owner_user_id=${scope.ownerUserId}
              AND v.source_id::text=h.context_anchor->>'sourceId' AND v.source_version::text=h.context_anchor->>'sourceVersion'
              AND (h.context_anchor->>'page' IS NULL OR v.physical_page::text=h.context_anchor->>'page')
              AND (h.context_anchor->>'chunkId' IS NULL OR v.chunk_id::text=h.context_anchor->>'chunkId'))
            OR (h.attempt_id IS NULL AND h.problem_id IS NULL AND h.release_intent->'originReference'->>'skillLabel'=ANY(${skillLabels}::text[])
              AND EXISTS(SELECT 1 FROM jsonb_array_elements(COALESCE(h.release_intent->'originReference'->'sourceRefs','[]'::jsonb)) ref
                WHERE ref->>'sourceId'=ANY(${recordSourceIds}::text[])))))
      UNION ALL
      SELECT h.id,h.session_id,h.attempt_id,
        v.problem_id,h.level,h.kind,h.delivered,h.delivered_at,h.history_revision,
        h.workspace_history_revision,h.support_domain,h.context_anchor,h.release_intent,
        v.course_id,v.id AS target_item_id,h.created_at,NULL::uuid[] AS scoped_observation_ids
      FROM opening_learning_item_versions v JOIN opening_help_exposures h
        ON h.workspace_id=v.workspace_id AND h.owner_user_id=v.owner_user_id AND h.course_id=v.course_id AND h.delivered=TRUE
      WHERE v.id=ANY(${itemIds}::uuid[]) AND v.workspace_id=${scope.workspaceId} AND v.owner_user_id=${scope.ownerUserId}
        AND v.teaching_revision_id IS NOT NULL AND ${unchangedTeachingQuestionHelpMatches(db)}
      ORDER BY created_at,id` : [];
    help = helpRows.filter(row => row.target_item_id == null);
    crossRevisionHelp = helpRows.filter(row => row.target_item_id != null);
  }
  const courseRetestRows = retestIds.length || hasArithmetic ? await db`SELECT l.id AS session_id,
      a.goal_json->'reservedPracticeOnly'='true'::jsonb AS practice_only, q.id AS reserved_id,
      q.pre_issue_history_revision,q.issued_item_version_id, original.id AS original_observation_id
    FROM opening_learning_sessions l JOIN opening_teaching_activities a ON a.id=l.activity_id
      AND a.workspace_id=l.workspace_id AND a.owner_user_id=l.owner_user_id AND a.course_id=l.course_id
    LEFT JOIN opening_course_reserved_questions q ON q.reserved_activity_id=a.id AND q.workspace_id=a.workspace_id
      AND q.owner_user_id=a.owner_user_id AND q.state='issued'
    LEFT JOIN opening_learning_attempts canonical ON canonical.session_id=l.id AND canonical.item_version_id=q.issued_item_version_id
      AND canonical.workspace_id=q.workspace_id AND canonical.owner_user_id=q.owner_user_id AND canonical.client_key='reserved-issued:'||q.id::text
    LEFT JOIN opening_learning_observations original ON original.id=canonical.observation_id AND original.attempt_id=canonical.id
    WHERE l.workspace_id=${scope.workspaceId} AND l.owner_user_id=${scope.ownerUserId} AND l.id=ANY(${sessionIds}::uuid[])
      AND (a.goal_json ? 'reservedStart' OR q.id IS NOT NULL)` : [];
  const retestProtocols = includeRetestProtocols && retestIds.length ? await db`SELECT r.id,r.candidate_id,r.candidate_reference_id,r.course_id,r.skill_label,r.requirement_key,r.not_before_at,r.accepted_at,
      r.learning_protocol AS protocol,to_jsonb(baseline) AS baseline_record,baseline.id AS baseline_id,baseline.recorded_at AS baseline_recorded_at,baseline.submitted_at AS baseline_submitted_at,
      baseline.course_id AS baseline_course_id,baseline.requirement_key AS baseline_requirement_key,
      root.id AS baseline_root_id,COALESCE(root.effective_head_id,root.id)=baseline.id AND COALESCE(baseline.revision_kind,'original')<>'retract' AS baseline_current
    FROM opening_retest_activities r
    JOIN opening_learning_observations baseline ON baseline.id::text=r.learning_protocol->>'baselineObservationId'
      AND baseline.workspace_id=r.workspace_id AND baseline.owner_user_id=r.owner_user_id
    JOIN opening_learning_observations root ON root.id=COALESCE(baseline.root_observation_id,baseline.id)
      AND root.workspace_id=baseline.workspace_id AND root.owner_user_id=baseline.owner_user_id
    WHERE r.workspace_id=${scope.workspaceId} AND r.owner_user_id=${scope.ownerUserId} AND r.purpose='retest'
      AND (r.id=ANY(${retestIds}::uuid[]) OR r.candidate_id=ANY(${retestIds}::uuid[]) OR r.candidate_reference_id=ANY(${retestIds}::uuid[]))` : [];
  const baselineRecords = [...new Map(retestProtocols.map(row => [String(row.baseline_id), mapLearningObservation(row.baseline_record as Row)])).values()];
  const baselineEvidence = baselineRecords.length ? await readOpeningLearningEvidenceContexts(db, scope, baselineRecords, false) : {};
  const baselineEligibility = new Map(Object.entries(baselineEvidence).map(([id, evidence]) => [id, evaluateEvidenceEligibility(evidence.observation, evidence.context)]));
  // Baseline reads stop protocol recursion, but still need hints delivered during that answer.
  const intervalExposures = retestIds.length ? await db`SELECT r.id AS retest_id,o.id AS observation_id,count(h.id)::int AS recorded_count,
      ${openingRetestAnswerAt(db)} AS answer_at,
      jsonb_agg(to_jsonb(h)) FILTER (WHERE h.id IS NOT NULL AND
        r.learning_protocol->>'protocolId'='course-route-delayed-v1' AND
        COALESCE(h.released_at,h.delivered_at,h.created_at)>=a.started_at) AS answer_help,
      (SELECT count(*)::int FROM opening_learning_attempts practice WHERE practice.workspace_id=o.workspace_id AND practice.owner_user_id=o.owner_user_id
        AND practice.course_id=o.course_id AND practice.requirement_key IS NOT DISTINCT FROM o.requirement_key AND practice.id<>o.attempt_id
        AND practice.started_at>baseline.recorded_at AND practice.started_at<a.started_at) AS recorded_practice_count
    FROM opening_learning_observations o JOIN opening_retest_activities r ON r.id=o.retest_id AND r.workspace_id=o.workspace_id
      AND r.owner_user_id=o.owner_user_id AND r.course_id=o.course_id
    JOIN opening_learning_attempts a ON a.id=o.attempt_id AND a.workspace_id=o.workspace_id AND a.owner_user_id=o.owner_user_id AND a.course_id=o.course_id
    JOIN opening_learning_observations baseline ON baseline.id::text=r.learning_protocol->>'baselineObservationId'
      AND baseline.workspace_id=o.workspace_id AND baseline.owner_user_id=o.owner_user_id
    LEFT JOIN LATERAL (
      SELECT h.* FROM opening_help_exposures h
      LEFT JOIN opening_learning_sessions l ON l.id=h.session_id AND l.workspace_id=h.workspace_id AND l.owner_user_id=o.owner_user_id
      WHERE ${openingRetestHelpMatches(db)}
    ) h ON TRUE
    WHERE o.workspace_id=${scope.workspaceId} AND o.owner_user_id=${scope.ownerUserId} AND o.id=ANY(${observationIds}::uuid[])
    GROUP BY r.id,o.id,a.id,baseline.recorded_at` : [];
  const intervalByObservation = new Map(intervalExposures.map(row => [String(row.observation_id), row]));
  // Catalogue help is a retrievable receipt, not an invented assistant turn.
  // Keep the immutable exposure/protocol link even if the observation is revised.
  const examRows = courseIds.length && (attemptIdSet.size || problemIdSet.size)
    ? await db`SELECT e.id AS exam_link_id,
        e.learning_attempt_id AS attempt_id,e.exam_attempt_id,e.first_family_exposure,e.delayed_earliest_at,e.submitted_answer,
        a.session_id,a.course_id,a.problem_id,a.item_version_id,
        s.pack_snapshot->>'id' AS exam_pack_id,s.pack_snapshot->>'version' AS exam_pack_version,
        s.id AS exam_sprint_id,s.pack_snapshot AS exam_pack_snapshot,s.state AS exam_sprint_state,
        h.id AS receipt_id,h.kind,h.delivered_at,h.history_revision
      FROM opening_exam_attempt_links e
      JOIN opening_exam_sprints s ON s.id=e.sprint_id
      JOIN opening_learning_attempts a ON a.id=e.learning_attempt_id
        AND a.workspace_id=s.workspace_id AND a.owner_user_id=s.owner_user_id
      JOIN opening_learning_sessions l ON l.id=a.session_id AND l.workspace_id=a.workspace_id
        AND l.owner_user_id=a.owner_user_id AND l.course_id=a.course_id
      LEFT JOIN opening_exam_help_receipts h ON h.attempt_link_id=e.id
      WHERE s.workspace_id=${scope.workspaceId} AND s.owner_user_id=${scope.ownerUserId}
        AND a.course_id =ANY(${courseIds}::uuid[])
        ${courseHeads ? db`` : db`AND (${attemptIds.length ? db`a.id =ANY(${attemptIds}::uuid[])` : db`FALSE`}
          OR ${problemIds.length ? db`a.problem_id =ANY(${problemIds}::uuid[])` : db`FALSE`})`}
      ORDER BY e.id,h.delivered_at,h.id` : [];
  const relevantExamRows = courseHeads && examRows.length
    ? examRows.filter(row => attemptIdSet.has(String(row.attempt_id)) || (row.problem_id != null && problemIdSet.has(String(row.problem_id))))
    : examRows;
  const examLinks = new Map(relevantExamRows.map(row => [String(row.attempt_id), row]));
  const examSnapshots = new Map<string, ReturnType<typeof parseExamSprintSnapshot> | null>();
  for (const row of relevantExamRows) {
    if (row.exam_sprint_state !== undefined && !examSnapshots.has(String(row.exam_sprint_id))) {
      try {
        examSnapshots.set(String(row.exam_sprint_id), parseExamSprintSnapshot(row.exam_pack_snapshot, row.exam_sprint_state));
      } catch (error) {
        if (!(error instanceof OpeningExamSprintRepositoryError)) throw error;
        // An unprovable Sprint reference is unknown evidence, never proof of no help.
        examSnapshots.set(String(row.exam_sprint_id), null);
      }
    }
  }
  const chains = new Map<string, Row[]>();
  if (courseHeads) {
    const revisions = await db`SELECT id,root_observation_id,revises_observation_id
      FROM opening_learning_observations WHERE workspace_id=${scope.workspaceId} AND owner_user_id=${scope.ownerUserId}
        AND revises_observation_id IS NOT NULL`;
    for (const row of revisions) {
      if (row.revises_observation_id === null) continue;
      const rootId = String(row.root_observation_id ?? row.id);
      if (rootIdSet.has(rootId)) revisedRootIds.add(rootId);
    }
    if (revisedRootIds.size > 0) {
      const revisedList = [...revisedRootIds];
      const chain = await db`SELECT id,root_observation_id,revises_observation_id,answer,recorded_at,workspace_history_revision,source_ids,source_versions,reference_source_id,reference_check
        FROM opening_learning_observations WHERE workspace_id=${scope.workspaceId} AND owner_user_id=${scope.ownerUserId}
          AND (root_observation_id =ANY(${revisedList}::uuid[]) OR id =ANY(${revisedList}::uuid[]))`;
      for (const row of chain) {
        const rootId = String(row.root_observation_id ?? row.id);
        const entries = chains.get(rootId) ?? [];
        entries.push(row); chains.set(rootId, entries);
      }
    }
    for (const record of records) {
      const rootId = record.rootObservationId ?? record.id;
      if (revisedRootIds.has(rootId)) continue;
      const raw = courseHeads.rowsById.get(record.id);
      if (raw) chains.set(rootId, [raw]);
    }
  } else {
    const chain = await db`SELECT id,root_observation_id,revises_observation_id,answer,recorded_at,workspace_history_revision,source_ids,source_versions,reference_source_id,reference_check
      FROM opening_learning_observations WHERE workspace_id=${scope.workspaceId} AND owner_user_id=${scope.ownerUserId}
        AND COALESCE(root_observation_id,id) =ANY(${rootIds}::uuid[])`;
    for (const row of chain) {
      const rootId = String(row.root_observation_id ?? row.id);
      const entries = chains.get(rootId) ?? [];
      entries.push(row); chains.set(rootId, entries);
    }
  }
  const examIdentities = await db`SELECT * FROM (${openingExamIdentityStateQuery(db, scope)}) identity
    WHERE ${courseHeads ? db`EXISTS (SELECT 1 FROM opening_learning_observations o
      WHERE o.workspace_id=${scope.workspaceId} AND o.owner_user_id=${scope.ownerUserId} AND o.course_id=${courseHeads.courseId}
        AND (o.attempt_id=identity.attempt_id OR COALESCE(o.root_observation_id,o.id)=identity.observation_id))`
      : db`identity.attempt_id=ANY(${attemptIds}::uuid[]) OR identity.observation_id=ANY(${rootIds}::uuid[])`}`;
  const identitiesByAttempt = new Map(examIdentities.filter(row => row.attempt_id != null).map(row => [String(row.attempt_id), row]));
  const identitiesByRoot = new Map(examIdentities.filter(row => row.observation_id != null).map(row => [String(row.observation_id), row]));
  const examHelp: Row[] = relevantExamRows.filter(row => row.receipt_id != null).map(row => ({
    id: `exam-help:${row.receipt_id}`, session_id: row.session_id, attempt_id: row.attempt_id,
    problem_id: row.problem_id, course_id: row.course_id,
    kind: row.kind === "solution" ? "solution" : "hint",
    level: row.kind === "solution" ? "revealed" : "hinted", delivered: true,
    delivered_at: row.delivered_at, history_revision: row.history_revision,
  }));
  const recordSources = new Map<string, string[]>();
  const sourceIdSet = new Set<string>();
  for (let i = 0; i < records.length; i++) {
    const row = records[i]!;
    const ids = references(row);
    recordSources.set(row.id, ids);
    for (const id of ids) sourceIdSet.add(id);
  }
  const sourceIds = [...sourceIdSet].sort();
  const privacyIdSet = new Set(sourceIds);
  const privacyByRoot = new Map<string, string[]>();
  for (const rootId of courseHeads ? revisedRootIds : rootIdSet) {
    const entries = chains.get(rootId) ?? [];
    const merged = new Set<string>();
    for (const row of entries) {
      const ids = references({
        sourceIds: (row.source_ids ?? []) as string[], sourceVersions: row.source_versions as Record<string, number> | null,
        referenceSourceId: row.reference_source_id as string | null, referenceCheck: row.reference_check as { referenceId?: string } | null,
      });
      for (const id of ids) { merged.add(id); privacyIdSet.add(id); }
    }
    privacyByRoot.set(rootId, [...merged].sort());
  }
  const privacyIds = [...privacyIdSet];
  const excludedRows = privacyIds.length ? await db`SELECT source_id FROM opening_privacy_exclusions
    WHERE workspace_id=${scope.workspaceId} AND source_id =ANY(${privacyIds}::uuid[])` : [];
  const excluded = new Set(excludedRows.map(row => String(row.source_id)));
  const sources = sourceIds.length ? await db`SELECT id,version,upload_state FROM opening_sources
    WHERE workspace_id=${scope.workspaceId} AND id =ANY(${sourceIds}::uuid[])` : [];
  const sourceById = new Map(sources.map(row => [String(row.id), row]));
  const versions = sourceIds.length ? await db`SELECT source_id,version,availability FROM opening_source_versions
    WHERE workspace_id=${scope.workspaceId} AND source_id =ANY(${sourceIds}::uuid[])` : [];
  const unavailableVersions = new Set(versions.filter(row => row.availability === "unavailable").map(row => `${row.source_id}:${row.version}`));
  const items: Row[] = [];
  const itemsById = new Map<string, Row>();
  if (itemIds.length) {
    const itemQuery = (byCourse: boolean, ids: string[]) => db`SELECT v.id,p.problem_id,v.course_id,v.evaluation_spec,v.source_id,v.source_version,v.physical_page,v.chunk_id,v.teaching_revision_id,v.teaching_block_id FROM opening_learning_item_versions v
        LEFT JOIN opening_problem_refs p ON p.problem_id=v.problem_id AND p.workspace_id=v.workspace_id
          AND p.source_id IS NOT DISTINCT FROM v.source_id AND p.source_version IS NOT DISTINCT FROM v.source_version AND p.stem_snapshot=v.stem_snapshot
          AND p.teaching_revision_id IS NOT DISTINCT FROM v.teaching_revision_id AND p.teaching_block_id IS NOT DISTINCT FROM v.teaching_block_id
          AND ${teachingQuestionIdentityMatches(db)}
          AND p.chunk_id IS NOT DISTINCT FROM v.chunk_id AND p.physical_page IS NOT DISTINCT FROM v.physical_page AND p.artifact_kind=v.artifact_kind
        WHERE v.workspace_id=${scope.workspaceId} AND v.owner_user_id=${scope.ownerUserId} AND ${byCourse && courseHeads
          ? db`v.course_id=${courseHeads.courseId}` : db`v.id =ANY(${ids}::uuid[])`}`;
    const appendItems = (rows: Row[]) => {
      for (const row of rows) {
        const id = String(row.id);
        if (!itemIdSet.has(id)) continue;
        items.push(row);
        itemsById.set(id, row);
      }
    };
    appendItems(await itemQuery(Boolean(courseHeads), itemIds));
    // Historical observations may still point at an item moved out of this course.
    if (courseHeads && itemsById.size !== itemIds.length) {
      const missing = itemIds.filter(id => !itemsById.has(id));
      if (missing.length) appendItems(await itemQuery(false, missing));
    }
  }
  const teachingItems: Row[] = [];
  const teachingItemIds: string[] = [];
  const examItems = new Map<string, NonNullable<ReturnType<typeof parseExamChoiceSpec>>>();
  const catalogueItems = new Map<string, { spec: NonNullable<ReturnType<typeof catalogueSpec>>; courseId: string }>();
  for (let i = 0; i < items.length; i++) {
    const row = items[i]!;
    if (row.teaching_revision_id != null) {
      teachingItemIds.push(String(row.id));
      if (row.teaching_block_id != null) teachingItems.push(row);
    }
    if (row.evaluation_spec != null) {
      const examSpec = parseExamChoiceSpec(row.evaluation_spec);
      if (examSpec) examItems.set(String(row.id), examSpec);
      const spec = catalogueSpec(row.evaluation_spec);
      if (spec && row.course_id) catalogueItems.set(String(row.id), { spec, courseId: String(row.course_id) });
    }
  }
  if (courseHeads && teachingItemIds.length && help.some(row => row.raw_owner_user_id === scope.ownerUserId && row.raw_course_id === courseHeads.courseId)) {
    crossRevisionHelp = await db`SELECT h.id,h.session_id,h.attempt_id,
        v.problem_id,h.level,h.kind,h.delivered,h.delivered_at,h.history_revision,
        h.workspace_history_revision,h.support_domain,h.context_anchor,h.release_intent,
        v.course_id,v.id AS target_item_id,h.created_at,NULL::uuid[] AS scoped_observation_ids
      FROM opening_learning_item_versions v JOIN opening_help_exposures h
        ON h.workspace_id=v.workspace_id AND h.owner_user_id=v.owner_user_id AND h.course_id=v.course_id AND h.delivered=TRUE
      WHERE v.id=ANY(${teachingItemIds}::uuid[]) AND v.workspace_id=${scope.workspaceId} AND v.owner_user_id=${scope.ownerUserId}
        AND v.teaching_revision_id IS NOT NULL AND ${unchangedTeachingQuestionHelpMatches(db)}
      ORDER BY h.created_at,h.id`;
  }
  // One row per item version (primary key) and per attempt (GROUP BY).
  // A course summary may visit every observation, including repeated versions.
  const conditionsByAttempt = new Map(answerConditions.map(row => [row.attempt_id, row] as const));
  const catalogueSpecs = catalogueItems.size
    ? [...new Map([...catalogueItems.values()].map(item => [JSON.stringify(item.spec), item.spec])).values()]
    : [];
  const catalogueCourses = catalogueItems.size
    ? [...new Set([...catalogueItems.values()].map(item => item.courseId))]
    : [];
  // First two original feedback events per canonical question suffice: exclude this
  // attempt, then use the earliest other event. Revisions never erase past delivery.
  const automaticFeedback = catalogueSpecs.length ? await db`WITH ranked AS (
    SELECT o.id,o.attempt_id,o.problem_id,o.recorded_at,v.course_id,v.evaluation_spec,
      row_number() OVER (PARTITION BY v.course_id,v.evaluation_spec ORDER BY o.recorded_at,o.id) AS feedback_rank
    FROM opening_learning_observations o
    JOIN opening_learning_item_versions v ON v.id=o.item_version_id AND v.workspace_id=o.workspace_id AND v.owner_user_id=o.owner_user_id
    WHERE o.workspace_id=${scope.workspaceId} AND o.owner_user_id=${scope.ownerUserId}
      AND v.course_id =ANY(${catalogueCourses}::uuid[])
      AND v.evaluation_spec IN (SELECT value FROM jsonb_array_elements(${JSON.stringify(catalogueSpecs)}::text::jsonb))
      AND o.verdict_source='deterministic' AND o.server_evaluation->>'decision' IN ('correct','incorrect')
      AND o.attempt_id IS NOT NULL AND o.recorded_at IS NOT NULL
  ) SELECT * FROM ranked WHERE feedback_rank<=2` : [];
  const feedbackByCatalogue = new Map<string, Row[]>();
  for (const row of automaticFeedback) {
    const spec = catalogueSpec(row.evaluation_spec);
    if (!spec) continue;
    const key = `${row.course_id}:${JSON.stringify(spec)}`;
    const entries = feedbackByCatalogue.get(key) ?? [];
    entries.push(row); feedbackByCatalogue.set(key, entries);
  }
  // Controlled teaching verdicts never enter AI grading, so later fallback answers to the same pinned question must inherit that feedback here.
  const teachingFeedback = teachingItems.length ? await db`WITH ranked AS (
    SELECT o.id,o.attempt_id,o.problem_id,o.recorded_at,o.course_id,v.teaching_revision_id,v.teaching_block_id,
      row_number() OVER (PARTITION BY o.course_id,v.teaching_revision_id,v.teaching_block_id ORDER BY o.recorded_at,o.id) AS feedback_rank
    FROM opening_learning_observations o
    JOIN opening_learning_item_versions v ON v.id=o.item_version_id AND v.workspace_id=o.workspace_id AND v.owner_user_id=o.owner_user_id
    WHERE o.workspace_id=${scope.workspaceId} AND o.owner_user_id=${scope.ownerUserId}
      AND o.course_id =ANY(${courseHeads ? [courseHeads.courseId] : [...new Set(records.map(row => row.courseId))]}::uuid[])
      AND v.teaching_revision_id =ANY(${teachingItems.map(row => String(row.teaching_revision_id))}::uuid[])
      AND v.teaching_block_id =ANY(${teachingItems.map(row => String(row.teaching_block_id))}::uuid[])
      AND o.verdict_source='deterministic' AND o.server_evaluation->>'evaluatorVersion'='teaching-key-exact-v1'
      AND o.server_evaluation->>'decision' IN ('correct','incorrect')
      AND o.attempt_id IS NOT NULL AND o.recorded_at IS NOT NULL
  ) SELECT * FROM ranked WHERE feedback_rank<=2` : [];
  const teachingFeedbackByKey = new Map<string, Row[]>();
  for (const prior of teachingFeedback) {
    const key = `${prior.course_id}:${prior.teaching_revision_id}:${prior.teaching_block_id}`;
    const entries = teachingFeedbackByKey.get(key) ?? [];
    entries.push(prior); teachingFeedbackByKey.set(key, entries);
  }
  // Reference comparisons expose answers even when low-trust or subsequently revised.
  // Read immutable events, not only current heads: corrections cannot erase exposure.
  const priorsByProblem = new Map<string, Row[]>();
  const reusedHeadIds = new Set<string>();
  const addPrior = (row: Row) => {
    const key = String(row.problem_id);
    if (!problemIdSet.has(key)) return;
    const entries = priorsByProblem.get(key) ?? [];
    entries.push(row); priorsByProblem.set(key, entries);
  };
  if (courseHeads && problemIdSet.size) {
    for (let i = 0; i < records.length; i++) {
      const record = records[i]!;
      if (!record.attemptId || !record.problemId || record.revisionKind === "retract") continue;
      const raw = courseHeads.rowsById.get(record.id);
      const aiFeedback = record.verdictSource === "ai_graded" || hasAiGradingIntent(raw);
      if (record.verdictSource !== "reference_checked" && record.referenceCheck == null && !aiFeedback) continue;
      if (record.revisesObservationId || record.id !== record.rootObservationId) reusedHeadIds.add(record.id);
      // A sole self-check cannot be prior help for a different attempt.
      // AI feedback, even on the same attempt, remains an exposure.
      if (!aiFeedback && !repeatedProblems.has(record.problemId)) continue;
      addPrior({
        id: record.id,
        attempt_id: record.attemptId,
        problem_id: record.problemId,
        item_version_id: record.itemVersionId,
        verdict_source: record.verdictSource,
        submitted_at: raw?.submitted_at ?? record.submittedAt,
        recorded_at: raw?.recorded_at ?? record.recordedAt,
        workspace_history_revision: raw?.workspace_history_revision,
        ai_feedback: aiFeedback,
      });
    }
  }
  const priorReferenceHeads = problemIdSet.size ? await db`SELECT o.id,o.attempt_id,o.problem_id,o.item_version_id,o.verdict_source,
      o.submitted_at,o.recorded_at,o.workspace_history_revision,
      (o.verdict_source='ai_graded' OR o.submitted_intent ? 'aiGrading') AS ai_feedback
    FROM opening_learning_observations o
    WHERE o.workspace_id=${scope.workspaceId} AND o.owner_user_id=${scope.ownerUserId}
      AND o.attempt_id IS NOT NULL AND o.problem_id IS NOT NULL AND o.revision_kind IS DISTINCT FROM 'retract'
      AND (o.verdict_source IN ('reference_checked','ai_graded') OR o.reference_check IS NOT NULL OR o.submitted_intent ? 'aiGrading')
      AND ${courseHeads ? db`(
        (o.course_id=${courseHeads.courseId} AND (o.revises_observation_id IS NOT NULL
          OR (o.root_observation_id IS NOT NULL AND o.id <> o.root_observation_id)
          OR (o.effective_head_id IS NOT NULL AND o.effective_head_id <> o.id)))
        OR (o.course_id <> ${courseHeads.courseId} AND EXISTS (
          SELECT 1 FROM opening_learning_observations local
          WHERE local.workspace_id=o.workspace_id AND local.owner_user_id=o.owner_user_id
            AND local.course_id=${courseHeads.courseId} AND local.problem_id=o.problem_id))
      )` : db`o.problem_id =ANY(${problemIds}::uuid[])`}` : [];
  // Pre-upgrade teaching attempts did not share a canonical problem. Their
  // delivered answers remain exposure to this exact activity/block/version.
  const legacyTeachingFeedback = teachingItemIds.length ? await db`SELECT DISTINCT
      o.id,o.attempt_id,v.problem_id,v.id AS item_version_id,o.verdict_source,o.submitted_at,o.recorded_at,o.workspace_history_revision,
      (o.verdict_source='ai_graded' OR o.submitted_intent ? 'aiGrading') AS ai_feedback
    FROM opening_learning_item_versions v
    JOIN opening_learning_attempts a ON a.activity_id=v.activity_id AND a.workspace_id=v.workspace_id AND a.owner_user_id=v.owner_user_id
      AND a.create_intent->'teachingBlock'->>'blockId'=v.evaluation_spec->>'blockId'
      AND a.create_intent->'teachingBlock'->>'contentVersion'=v.evaluation_spec->>'contentVersion'
    JOIN opening_learning_observations o ON o.attempt_id=a.id AND o.workspace_id=a.workspace_id AND o.owner_user_id=a.owner_user_id
    WHERE v.id=ANY(${teachingItemIds}::uuid[]) AND v.workspace_id=${scope.workspaceId} AND v.owner_user_id=${scope.ownerUserId}
      AND v.teaching_revision_id IS NOT NULL AND a.problem_id IS DISTINCT FROM v.problem_id
      AND (o.verdict_source IN ('reference_checked','ai_graded') OR o.reference_check IS NOT NULL OR o.submitted_intent ? 'aiGrading')
      AND o.revision_kind IS DISTINCT FROM 'retract'` : [];
  for (const row of priorReferenceHeads) if (!reusedHeadIds.has(String(row.id))) addPrior(row);
  for (const row of legacyTeachingFeedback) addPrior(row);
  const helpByAttempt = new Map<string, Row[]>(), helpByProblem = new Map<string, Row[]>(), legacyHelp = new Map<string, Row[]>();
  const sourceHelpByKey = new Map<string, Row[]>(), uncertainHelpBySkill = new Map<string, Row[]>();
  const teachingHelpByKey = new Map<string, Row[]>(), crossRevisionHelpByItem = new Map<string, Row[]>();
  const add = (map: Map<string, Row[]>, key: string, row: Row) => { const entries = map.get(key) ?? []; entries.push(row); map.set(key, entries); };
  const scopedIds = new Map<Row, Set<string>>();
  for (const row of help) {
    if (Array.isArray(row.scoped_observation_ids)) scopedIds.set(row, new Set(row.scoped_observation_ids));
    if (row.attempt_id) add(helpByAttempt, `${row.course_id}:${row.attempt_id}`, row);
    if (row.problem_id && !possibleOpenAttemptOnly(row)) add(helpByProblem, `${row.course_id}:${row.problem_id}`, row);
    if (row.attempt_id == null && row.problem_id == null) {
      add(legacyHelp, String(row.session_id), row);
      const anchor = row.context_anchor as { sourceId?: string; sourceVersion?: number } | null;
      if (anchor?.sourceId != null && anchor.sourceVersion != null) add(sourceHelpByKey, `${anchor.sourceId}:${anchor.sourceVersion}`, row);
      const ref = (row.release_intent as { originReference?: { skillLabel?: string } } | null)?.originReference;
      if (ref?.skillLabel) add(uncertainHelpBySkill, ref.skillLabel, row);
    }
    const anchor = row.context_anchor as { activityId?: string; blockId?: string; contentVersion?: number } | null;
    if (anchor?.activityId != null && anchor.blockId != null && anchor.contentVersion != null) {
      add(teachingHelpByKey, `${anchor.activityId}:${anchor.blockId}:${anchor.contentVersion}`, row);
    }
  }
  for (const row of examHelp) {
    if (row.attempt_id) add(helpByAttempt, `${row.course_id}:${row.attempt_id}`, row);
    if (row.problem_id && !possibleOpenAttemptOnly(row)) add(helpByProblem, `${row.course_id}:${row.problem_id}`, row);
  }
  for (const row of crossRevisionHelp) add(crossRevisionHelpByItem, String(row.target_item_id), row);
  const courseRetestBySession = new Map<string, Row>();
  for (const row of courseRetestRows) {
    const key = String(row.session_id);
    if (!courseRetestBySession.has(key)) courseRetestBySession.set(key, row);
  }
  const retestProtocolsByKey = new Map<string, Row[]>();
  const addRetestProtocol = (key: unknown, row: Row) => {
    if (key == null) return;
    const str = String(key);
    const entries = retestProtocolsByKey.get(str);
    if (!entries) retestProtocolsByKey.set(str, [row]);
    else if (!entries.includes(row)) entries.push(row);
  };
  for (const row of retestProtocols) {
    addRetestProtocol(row.id, row);
    addRetestProtocol(row.candidate_id, row);
    addRetestProtocol(row.candidate_reference_id, row);
  }
  const result: Record<string, OpeningEvidenceInput> = {};
  for (const record of records) {
    const origin = origins.get(record.sessionId);
    const interval = intervalByObservation.get(record.id);
    const item = record.itemVersionId ? itemsById.get(record.itemVersionId) : undefined;
    const unboundScopeMatches = (row: Row) => scopedIds.get(row)?.has(record.id) === true;
    const sourceCandidates = item && item.source_id != null && item.source_version != null
      ? sourceHelpByKey.get(`${item.source_id}:${Number(item.source_version)}`) : undefined;
    const sourceHelp = sourceCandidates ? sourceCandidates.filter(row => {
      if (row.course_id != null && row.course_id !== record.courseId) return false;
      const anchor = row.context_anchor as { sourceId?: string; sourceVersion?: number; page?: number | null; chunkId?: string | null } | null;
      return anchor != null && anchor.sourceId === item!.source_id && anchor.sourceVersion === Number(item!.source_version)
        && (anchor.page == null || anchor.page === item!.physical_page) && (anchor.chunkId == null || anchor.chunkId === item!.chunk_id);
    }) : [];
    const uncertainCandidates = uncertainHelpBySkill.get(record.skillLabel);
    const uncertainSourceHelp = uncertainCandidates ? uncertainCandidates.filter(row => {
      if (row.course_id != null && row.course_id !== record.courseId) return false;
      const ref = (row.release_intent as { originReference?: { skillLabel?: string; requirementKey?: string; sourceRefs?: Array<{ sourceId: string; sourceVersion: number | null }> } } | null)?.originReference;
      return ref?.skillLabel === record.skillLabel && (!ref.requirementKey || ref.requirementKey === record.requirementKey)
        && Boolean(ref.sourceRefs?.some(source => record.sourceIds.includes(source.sourceId)
          && (source.sourceVersion == null || source.sourceVersion === record.sourceVersions?.[source.sourceId])));
    }) : [];
    const teachingSpec = item?.teaching_revision_id ? item.evaluation_spec as { activityId: string; blockId: string; contentVersion: number } : null;
    const teachingCandidates = teachingSpec ? teachingHelpByKey.get(`${teachingSpec.activityId}:${teachingSpec.blockId}:${teachingSpec.contentVersion}`) : undefined;
    const teachingHelp: Row[] = teachingCandidates ? teachingCandidates.filter(row => {
      const anchor = row.context_anchor as { activityId?: string; blockId?: string; contentVersion?: number } | null;
      return anchor?.activityId === teachingSpec!.activityId && anchor.blockId === teachingSpec!.blockId && anchor.contentVersion === teachingSpec!.contentVersion;
    }).map(row => ({ ...row, problem_id: record.problemId, same_question: true })) : [];
    const crossCandidates = record.itemVersionId ? crossRevisionHelpByItem.get(record.itemVersionId) : undefined;
    const matchedHistory = [
      ...[...sourceHelp, ...uncertainSourceHelp].filter(row => !record.retestId || unboundScopeMatches(row)),
      ...(crossCandidates ? crossCandidates.map((row): Row => ({ ...row, same_question: true })) : []),
      ...(record.attemptId ? helpByAttempt.get(`${origin}:${record.attemptId}`) ?? [] : []),
      ...(record.problemId ? helpByProblem.get(`${origin}:${record.problemId}`) ?? [] : []),
      ...(legacyHelp.get(record.sessionId) ?? []).filter(unboundScopeMatches), ...teachingHelp,
    ];
    const scopedHistory = record.retestId ? matchedHistory.filter(row =>
      (row.course_id == null || row.course_id === record.courseId)
      // A retry may change the attempt, but an exact teaching-question receipt still belongs to this item.
      && (row.attempt_id === record.attemptId
        || !possibleOpenAttemptOnly(row) && (row.attempt_id == null || row.same_question === true))) : matchedHistory;
    // The interval predicate has already associated these delivered hints with
    // this open answer, including receipts with only an activity anchor.
    const answerHelp = (interval?.answer_help as Row[] | null | undefined)?.map((row): Row => ({
      ...row, attempt_id: record.attemptId, problem_id: record.problemId,
      delivered_at: row.released_at ?? row.delivered_at ?? row.created_at, retest_answer_help: true,
    })) ?? [];
    const history = scopedHistory.length || answerHelp.length
      ? [...new Map([...scopedHistory, ...answerHelp].map(row => [String(row.id), row])).values()]
      : [];
    if (record.problemId) {
      for (const prior of priorsByProblem.get(record.problemId) ?? []) {
        if (String(prior.id) === record.id) continue;
        const aiFeedback = prior.ai_feedback === true || prior.verdict_source === "ai_graded";
        if (record.attemptId && prior.attempt_id === record.attemptId && !aiFeedback) continue;
        if (record.itemVersionId && prior.item_version_id && String(prior.item_version_id) !== record.itemVersionId) continue;
        // A check revision retains the original submission time. Its exposure
        // happened when the check was recorded, not at that earlier submission.
        const checkedAt = prior.recorded_at;
        const checkedMs = checkedAt ? new Date(checkedAt as string | Date).getTime() : Number.NaN;
        // Keep concurrent checks too. The domain distinguishes prior exposure,
        // help during this answer and checks delivered after its capture time.
        history.push({
          id: `prior-reference:${prior.id}`,
          attempt_id: prior.attempt_id,
          problem_id: prior.problem_id,
          level: aiFeedback ? "hinted" : "revealed",
          kind: aiFeedback ? "evaluation_feedback" : "solution",
          ...(aiFeedback ? { same_question: true, workspace_history_revision: prior.workspace_history_revision } : {}),
          delivered: true,
          delivered_at: Number.isFinite(checkedMs) ? checkedAt : null,
          history_revision: 0,
        });
      }
    }
    const catalogue = record.itemVersionId ? catalogueItems.get(record.itemVersionId) : undefined;
    for (const prior of catalogue ? feedbackByCatalogue.get(`${catalogue.courseId}:${JSON.stringify(catalogue.spec)}`) ?? [] : []) {
      if (prior.attempt_id === record.attemptId) continue;
      history.push({ id: `catalogue-feedback:${prior.id}`, attempt_id: prior.attempt_id, problem_id: prior.problem_id,
        kind: "evaluation_feedback", same_question: true, level: "hinted", delivered: true,
        delivered_at: prior.recorded_at, history_revision: 0 });
    }
    const teachingPriors = item?.teaching_revision_id != null && item.teaching_block_id != null
      ? (teachingFeedbackByKey.get(`${record.courseId}:${item.teaching_revision_id}:${item.teaching_block_id}`) ?? []).filter(prior => prior.attempt_id !== record.attemptId)
      : [];
    for (const prior of teachingPriors) {
      history.push({ id: `teaching-feedback:${prior.id}`, attempt_id: prior.attempt_id, problem_id: prior.problem_id,
        kind: "evaluation_feedback", same_question: true, level: "hinted", delivered: true,
        delivered_at: prior.recorded_at, history_revision: 0 });
    }
    const observation: EvidenceObservation = {
      observationId: record.id, attemptId: record.attemptId ?? null, problemId: record.problemId ?? null, itemVersionId: record.itemVersionId ?? null,
      assessmentDomain: record.requirementKey?.startsWith("language:") ? "language" : "math",
      courseId: record.courseId, requirementKey: record.requirementKey ?? null,
      startedAt: record.startedAt ? Date.parse(record.startedAt) : null, submittedAt: record.submittedAt ? Date.parse(record.submittedAt) : null,
      assistance: record.assistance, outcome: record.outcome, verdictSource: record.verdictSource,
    };
    const rootId = record.rootObservationId ?? record.id;
    const recordChain = chains.get(rootId) ?? [];
    let cachedAnswerRevision: number | null | undefined;
    const getAnswerRevision = () => cachedAnswerRevision === undefined
      ? (cachedAnswerRevision = answerEventRevision(record, recordChain))
      : cachedAnswerRevision;
    const declaredConditions = conditionsByAttempt.get(record.attemptId);
    const context: EvidenceEligibilityContext = {
      selfReportedAnswerConditions: { copiedAnswer: declaredConditions?.copied_answer === true, reportedGuess: declaredConditions?.reported_guess === true },
      serverEvaluation: record.serverEvaluation == null ? null : serverEvaluationSchema.safeParse(record.serverEvaluation).data ?? null,
      aiEvaluation: record.aiEvaluation == null ? null : aiEvaluationSchema.safeParse(record.aiEvaluation).data ?? null,
      // Every existing manual-check write is learner-owned. Persisted JSON and
      // historical checker ids cannot grant independent-review authority.
      referenceCheckAuthority: "learner",
      helpHistory: { complete: Boolean(record.attemptId), exposures: history.length ? history.map(row => {
        const rev = row.workspace_history_revision != null ? getAnswerRevision() : null;
        return {
          ...(row.support_domain === "language" || row.support_domain === "math" || row.support_domain === "unknown" ? { supportDomain: row.support_domain } : {}),
          ...(rev != null ? { serverOrder: Number(row.workspace_history_revision) < rev ? "before_answer" as const : "after_answer" as const } : {}),
          attemptId: row.attempt_id as string | null,
          problemId: possibleOpenAttemptOnly(row) && row.retest_answer_help !== true ? null : row.problem_id as string | null,
          level: row.level as "hinted" | "revealed",
          kind: (row.kind as "instruction" | "hint" | "solution" | "evaluation_feedback" | null | undefined) ?? "hint",
          ...(row.same_question === true ? { sameQuestion: true } : {}),
          delivered: row.delivered as boolean | null,
          deliveredAt: row.delivered_at ? new Date(row.delivered_at as string | Date).getTime() : null,
        };
      }) : [] }, referenceCheck: record.referenceCheck ?? null, version: { applicability: "version_unknown" }, delayedCheck: null,
    };
    let delayedBaseline: OpeningEvidenceInput["delayedBaseline"];
    const courseRetest = courseRetestBySession.get(record.sessionId);
    const qualifiedReserved = courseRetest?.pre_issue_history_revision != null && courseRetest.original_observation_id === record.id
      && courseRetest.issued_item_version_id === record.itemVersionId && record.serverEvaluation?.reasonCodes.includes("reserved_blind_solve");
    if (courseRetest?.practice_only) context.courseRetestEvidence = "practice_only";
    else if (courseRetest && !qualifiedReserved) context.courseRetestEvidence = "unqualified_reserved";
    if (record.retestId && (record.requirementKey === SPAN_REQUIREMENT_KEY || qualifiedReserved) && record.attemptId) {
      const matchingRetests = retestProtocolsByKey.get(record.retestId) ?? [];
      const retest = matchingRetests.length === 1 ? matchingRetests[0] : undefined;
      const protocol = retest?.protocol as { protocolId?: string; baselineObservationId?: string; baselineRootId?: string; priorAnswerPolicy?: string } | undefined;
      const earliestAt = retest?.not_before_at == null ? NaN : new Date(retest.not_before_at as Date).getTime();
      const baselineAt = retest?.baseline_recorded_at == null || retest.baseline_submitted_at == null ? NaN
        : Math.max(new Date(retest.baseline_recorded_at as Date).getTime(), new Date(retest.baseline_submitted_at as Date).getTime());
      if (retest?.accepted_at && protocol && (qualifiedReserved ? protocol.protocolId === "course-route-delayed-v1"
        : protocol.protocolId === "span-delayed-3d-v1" && protocol.priorAnswerPolicy === "require_unseen_problem")
        && protocol.baselineObservationId === retest.baseline_id && protocol.baselineRootId === retest.baseline_root_id && retest.baseline_current === true
        && retest.course_id === record.courseId && retest.baseline_course_id === record.courseId && retest.skill_label === record.skillLabel
        && retest.requirement_key === record.requirementKey && retest.baseline_requirement_key === record.requirementKey
        && Number.isFinite(earliestAt) && Number.isFinite(baselineAt) && earliestAt >= baselineAt + 3 * 24 * 60 * 60 * 1000) {
        const baseline = baselineEligibility.get(String(retest.baseline_id));
        delayedBaseline = { id: String(retest.baseline_id), rootObservationId: String(retest.baseline_root_id) };
        const answerAt = interval?.answer_at ? new Date(interval.answer_at as Date).getTime() : NaN;
        const startedAt = record.startedAt ? Date.parse(record.startedAt) : NaN;
        context.delayedCheck = { protocolId: protocol.protocolId, attemptId: record.attemptId, earliestAt, priorAnswerPolicy: "require_unseen_problem",
          baselineEstablished: baseline?.independentAttempt === "yes" && baseline.verifiedCorrect === "yes" && baseline.usableForCurrentVersion === "yes",
          ...(qualifiedReserved ? { interveningExposurePolicy: "require_clean_interval" as const } : {}),
          ...(record.startedAt ? { intervalExposure: { from: baselineAt,
            to: Number.isFinite(answerAt) ? answerAt : startedAt,
            // Only the course retest protocol attests this in-product interval.
            complete: Boolean(qualifiedReserved && interval && startedAt >= baselineAt && answerAt >= startedAt),
            recordedCount: Number(interval?.recorded_count ?? 0),
            recordedPracticeCount: Number(interval?.recorded_practice_count ?? 0) } } : {}) };
      }
    }
    if (context.serverEvaluation?.evaluatorVersion === "span-exact-v1") {
      const span = parseOpeningSpanExercise(item?.evaluation_spec);
      if (!span || record.requirementKey !== SPAN_REQUIREMENT_KEY) {
        context.serverEvaluation = null;
        context.helpHistory!.complete = false;
      }
    }
    const examSpec = record.itemVersionId ? examItems.get(record.itemVersionId) : undefined;
    const examLink = record.attemptId ? examLinks.get(record.attemptId) : undefined;
    const examSnapshot = examLink ? examSnapshots.get(String(examLink.exam_sprint_id)) : undefined;
    const examCapture = examSnapshot?.state.attempts.find(attempt => attempt.id === examLink?.exam_attempt_id);
    const examQualification = examSnapshot && examCapture
      ? examAttemptExposureQualification(examCapture, examSnapshot.state, examSnapshot.pack) : undefined;
    const examIdentity = (record.attemptId ? identitiesByAttempt.get(record.attemptId) : undefined)
      ?? identitiesByRoot.get(record.rootObservationId ?? record.id);
    const identityCurrent = examIdentity ? examIdentity.identity_current === true && examIdentity.requirement_key === record.requirementKey
      : !(examSpec || examLink || record.serverEvaluation?.evaluatorVersion === "exam-choice-exact-v1"
        || record.requirementKey?.startsWith("exam-skill:"));
    const linkedExam = examSpec && examLink && examLink.session_id === record.sessionId
      && examLink.problem_id === record.problemId && examLink.item_version_id === record.itemVersionId
      && examLink.exam_pack_id === examSpec.packId && examLink.exam_pack_version === examSpec.packVersion
      && (!examSnapshot || examCapture?.questionId === examSpec.questionId)
      && typeof examLink.first_family_exposure === "boolean";
    if (linkedExam) {
      let exposureCoverage: "legacy_untracked_source" | "unverifiable" | undefined = examSnapshot === null ? "unverifiable" : undefined;
      if (examCapture?.exposureCoverage && examSnapshot) {
        const coverage = examCapture.exposureCoverage;
        const classification = await readExamSourceExposure(db, scope, String(examLink.exam_sprint_id), examSnapshot.pack, examCapture.id);
        exposureCoverage = coverage.kind === "legacy_untracked_source" && classification?.kind === "legacy_untracked_source"
          && coverage.packSourceId === classification.packSourceId && coverage.sourceVersion === classification.sourceVersion
          ? "legacy_untracked_source" : "unverifiable";
      }
      context.examAttempt = {
        firstFamilyExposure: examQualification ? examQualification.firstFamilyExposure : examSnapshot === null
          ? null : examLink.first_family_exposure as boolean,
        ...(examSnapshot !== undefined ? {
          lessonAssistance: examQualification?.lessonAssistance ?? null,
          partialExample: examQualification?.partialExample ?? null,
        } : {}),
        ...(exposureCoverage ? { exposureCoverage } : {}),
        answerUnchanged: examAnswerUnchanged(record, chains.get(record.rootObservationId ?? record.id) ?? [], examLink.submitted_answer),
      };
      const earliestAt = examLink.delayed_earliest_at == null ? Number.NaN : new Date(examLink.delayed_earliest_at as string | Date).getTime();
      if (Number.isFinite(earliestAt)) context.delayedCheck = {
        protocolId: "exam-sprint-24h-v1", attemptId: record.attemptId!, earliestAt, priorAnswerPolicy: "require_unseen_problem",
      };
    } else if (examSpec || record.serverEvaluation?.evaluatorVersion === "exam-choice-exact-v1" || examLink) {
      // A detached/mismatched catalogue item cannot prove complete exposure history.
      context.helpHistory!.complete = false;
      if (context.serverEvaluation?.evaluatorVersion === "exam-choice-exact-v1") context.serverEvaluation = null;
    }
    const rootIdForPrivacy = record.rootObservationId ?? record.id;
    if (record.revisesObservationId || record.id !== rootIdForPrivacy) context.helpHistory!.answerRecordedAt = revisedAnswerRecordedAt(record, chains.get(rootIdForPrivacy) ?? []);
    const ids = recordSources.get(record.id)!;
    const chainPrivacy = privacyByRoot.get(rootIdForPrivacy);
    const privacySourceIds = courseHeads && !revisedRootIds.has(rootIdForPrivacy)
      ? ids
      : chainPrivacy && chainPrivacy.length
        ? (ids.length === chainPrivacy.length && ids.every((id, idx) => id === chainPrivacy[idx]) ? ids : [...new Set([...ids, ...chainPrivacy])].sort())
        : ids;
    const sourceStates = ids.map(sourceId => {
      const source = sourceById.get(sourceId);
      return { sourceId, version: source ? Number(source.version) : null, uploaded: source?.upload_state === "uploaded",
        historicalUnavailable: unavailableVersions.has(`${sourceId}:${record.sourceVersions?.[sourceId]}`) };
    });
    // For paper registrations without an item, this existing cache dependency also
    // records their explicit skill identity. Historical item matching stays unchanged.
    const itemMatches = Boolean(record.itemVersionId ? item?.problem_id != null : examIdentity) && identityCurrent;
    if (privacySourceIds.some(id => excluded.has(id))) context.version = { applicability: "privacy_excluded" };
    else if (ids.length) {
      if (sourceStates.some(source => !source.uploaded)) context.version = { applicability: "unavailable" };
      else if (record.sourceVersions && ids.every(id => Number.isInteger(record.sourceVersions?.[id]))) {
        if (sourceStates.some(source => source.historicalUnavailable)) context.version = { applicability: "unavailable" };
        else if (sourceStates.some(source => source.version !== record.sourceVersions![source.sourceId])) context.version = { applicability: "changed_needs_check" };
        else if (record.itemVersionId && record.problemId) context.version = itemMatches
          ? { applicability: "exact", currentItemVersionId: record.itemVersionId } : { applicability: "changed_needs_check" };
      }
    }
    else if (record.itemVersionId && record.problemId && item && item.source_id == null) {
      context.version = itemMatches ? { applicability: "exact", currentItemVersionId: record.itemVersionId }
        : { applicability: "changed_needs_check" };
    }
    if (!identityCurrent && context.version?.applicability !== "privacy_excluded") context.version = { applicability: "unavailable" };
    result[record.id] = { observation, context, ...(delayedBaseline ? { delayedBaseline } : {}), dependencies: {
      helpRevision: history.reduce((latest, row) => Math.max(latest, Number(row.history_revision ?? 0)), 0),
      itemMatches, sourceStates, privacySourceIds,
    } };
  }
  return result;
}

/** Scalar callers share the batch semantic owner; mutable data never supplies missing historical identity. */
export async function readOpeningLearningEvidenceContext(db: LearningSql, scope: Scope, record: LearningObservation): Promise<OpeningEvidenceInput> {
  return (await readOpeningLearningEvidenceContexts(db, scope, [record]))[record.id]!;
}
