import type { Sql } from "postgres";
import { aiEvaluationSchema, loopMetricsQuerySchema, serverEvaluationSchema, type LearningObservation, type Scope } from "@aistudy/contracts";
import {
  SPAN_REQUIREMENT_KEY, addLocalDays, evaluateEvidenceEligibility, localDateKeyInZone, parseExamChoiceSpec,
  resolveLocalDayBounds, resolveWorkspaceTimeZone, type EvidenceEligibilityContext, type EvidenceObservation,
} from "@aistudy/domain";
import { OpeningExamSprintRepositoryError, parseExamSprintSnapshot } from "./opening-exam-sprint-snapshot";
import { mapLearningObservation, type LearningSql } from "./opening-learning-facts";
import { OpeningPlanError } from "./opening-plan-error";
import { parseOpeningSpanExercise } from "./opening-span-attempt";

export interface OpeningUsageFunnelReport {
  asOf: string;
  windowStart: string;
  windowDays: number;
  timeZone: string;
  sources: { uploaded: number; ready: number; failed: number };
  conversations: { active: number };
  turns: { user: number; assistant: number };
  activities: { created: number; completed: number };
  observations: { submissions: number; verifiedCorrect: number; unverified: number };
  jobs: { queued: number; running: number; succeeded: number; failed: number; cancelled: number; outcome_unknown: number };
  derived: {
    sourceReadyRate: number | null;
    activityCompletionRate: number | null;
    verifiedCorrectRate: number | null;
    jobSuccessRate: number | null;
  };
}

export const USAGE_FUNNEL_OBSERVATION_BATCH_SIZE = 200;

type Row = Record<string, unknown>;
type CachedExamSprint = {
  packId: string;
  packVersion: string;
  questionIdByAttemptId: Map<string, string> | null;
} | null;

function rate(numerator: number, denominator: number): number | null {
  return denominator === 0 ? null : numerator / denominator;
}

function sourceReferences(row: {
  sourceIds: readonly string[];
  sourceVersions?: Record<string, number> | null;
  referenceSourceId?: string | null;
  referenceCheck?: { referenceId?: string | null } | null;
}): string[] {
  return [...new Set([
    ...row.sourceIds,
    ...Object.keys(row.sourceVersions ?? {}),
    ...[row.referenceSourceId, row.referenceCheck?.referenceId].filter((id): id is string => Boolean(id)),
  ])].sort();
}

/**
 * Reads only the per-root facts needed for privacy exclusion and verifiedCorrect
 * qualification inside the funnel's read-only snapshot, staying O(batch) even when
 * many attempts share the same problem_id.
 */
async function evaluateFunnelObservationBatch(
  tx: LearningSql,
  scope: Scope,
  records: readonly LearningObservation[],
  examSprintCache: Map<string, CachedExamSprint>,
): Promise<{ submissions: number; verifiedCorrect: number; unverified: number }> {
  if (!records.length) return { submissions: 0, verifiedCorrect: 0, unverified: 0 };

  const rootIds = [...new Set(records.map(row => row.rootObservationId ?? row.id))];
  // Split into indexed root_observation_id and PK id lookups to avoid COALESCE full-history scans.
  const chainRows = await tx`SELECT id,root_observation_id,source_ids,source_versions,reference_source_id,reference_check
    FROM opening_learning_observations
    WHERE workspace_id=${scope.workspaceId} AND owner_user_id=${scope.ownerUserId}
      AND root_observation_id=ANY(${rootIds}::uuid[])
    UNION ALL
    SELECT id,root_observation_id,source_ids,source_versions,reference_source_id,reference_check
    FROM opening_learning_observations
    WHERE workspace_id=${scope.workspaceId} AND owner_user_id=${scope.ownerUserId}
      AND root_observation_id IS NULL AND id=ANY(${rootIds}::uuid[])`;

  const privacyByRoot = new Map<string, Set<string>>();
  for (const row of chainRows) {
    const rootId = String(row.root_observation_id ?? row.id);
    const set = privacyByRoot.get(rootId) ?? new Set<string>();
    for (const id of sourceReferences({
      sourceIds: (row.source_ids ?? []) as string[],
      sourceVersions: row.source_versions as Record<string, number> | null,
      referenceSourceId: row.reference_source_id as string | null,
      referenceCheck: row.reference_check as { referenceId?: string | null } | null,
    })) set.add(id);
    privacyByRoot.set(rootId, set);
  }

  const privacyIds = [...new Set([
    ...records.flatMap(record => sourceReferences(record)),
    ...[...privacyByRoot.values()].flatMap(set => [...set]),
  ])];
  const excludedRows = privacyIds.length
    ? await tx`SELECT source_id FROM opening_privacy_exclusions
        WHERE workspace_id=${scope.workspaceId} AND source_id=ANY(${privacyIds}::uuid[])`
    : [];
  const excluded = new Set(excludedRows.map(row => String(row.source_id)));

  const parsedServerEvals = new Map(records.map(record => [record.id, serverEvaluationSchema.safeParse(record.serverEvaluation).data ?? null]));
  const specialItemIds = [...new Set(records.flatMap(record => {
    const version = parsedServerEvals.get(record.id)?.evaluatorVersion;
    return record.itemVersionId && (version === "span-exact-v1" || version === "exam-choice-exact-v1") ? [record.itemVersionId] : [];
  }))];
  const itemRows = specialItemIds.length
    ? await tx`SELECT id,evaluation_spec FROM opening_learning_item_versions
        WHERE workspace_id=${scope.workspaceId} AND owner_user_id=${scope.ownerUserId}
          AND id=ANY(${specialItemIds}::uuid[])`
    : [];
  const itemsById = new Map(itemRows.map(row => [String(row.id), row]));

  const examAttemptIds = [...new Set(records.flatMap(record =>
    record.attemptId && parsedServerEvals.get(record.id)?.evaluatorVersion === "exam-choice-exact-v1" ? [record.attemptId] : [],
  ))];
  const examLinkRows = examAttemptIds.length
    ? await tx`SELECT e.learning_attempt_id AS attempt_id,e.exam_attempt_id,e.first_family_exposure,
        e.sprint_id AS exam_sprint_id,a.session_id,a.problem_id,a.item_version_id
      FROM opening_exam_attempt_links e
      JOIN opening_exam_sprints s ON s.id=e.sprint_id
      JOIN opening_learning_attempts a ON a.id=e.learning_attempt_id
        AND a.workspace_id=s.workspace_id AND a.owner_user_id=s.owner_user_id
      JOIN opening_learning_sessions l ON l.id=a.session_id AND l.workspace_id=a.workspace_id
        AND l.owner_user_id=a.owner_user_id AND l.course_id=a.course_id
      WHERE s.workspace_id=${scope.workspaceId} AND s.owner_user_id=${scope.ownerUserId}
        AND a.id=ANY(${examAttemptIds}::uuid[])`
    : [];
  const examLinks = new Map(examLinkRows.map(row => [String(row.attempt_id), row]));
  const missingSprintIds = [...new Set(examLinkRows.map(row => String(row.exam_sprint_id)))]
    .filter(sprintId => !examSprintCache.has(sprintId));
  if (missingSprintIds.length) {
    const sprintRows = await tx`SELECT id,pack_snapshot,state
      FROM opening_exam_sprints
      WHERE workspace_id=${scope.workspaceId} AND owner_user_id=${scope.ownerUserId}
        AND id=ANY(${missingSprintIds}::uuid[])`;
    for (const row of sprintRows) {
      const sprintId = String(row.id);
      const packMeta = row.pack_snapshot as { id?: unknown; version?: unknown } | null;
      const packId = typeof packMeta?.id === "string" ? packMeta.id : "";
      const packVersion = typeof packMeta?.version === "string" ? packMeta.version : "";
      try {
        const snapshot = parseExamSprintSnapshot(row.pack_snapshot, row.state);
        examSprintCache.set(sprintId, {
          packId,
          packVersion,
          questionIdByAttemptId: new Map(snapshot.state.attempts.map(attempt => [attempt.id, attempt.questionId])),
        });
      } catch (error) {
        if (!(error instanceof OpeningExamSprintRepositoryError)) throw error;
        examSprintCache.set(sprintId, { packId, packVersion, questionIdByAttemptId: null });
      }
    }
    for (const sprintId of missingSprintIds) {
      if (!examSprintCache.has(sprintId)) examSprintCache.set(sprintId, null);
    }
  }

  let submissions = 0;
  let verifiedCorrect = 0;
  let unverified = 0;
  for (const record of records) {
    const rootId = record.rootObservationId ?? record.id;
    const recordPrivacyIds = new Set([...sourceReferences(record), ...(privacyByRoot.get(rootId) ?? [])]);
    if ([...recordPrivacyIds].some(id => excluded.has(id))) continue;

    submissions++;
    let serverEvaluation = parsedServerEvals.get(record.id) ?? null;
    const item = record.itemVersionId ? itemsById.get(record.itemVersionId) : undefined;
    if (serverEvaluation?.evaluatorVersion === "span-exact-v1") {
      if (!parseOpeningSpanExercise(item?.evaluation_spec) || record.requirementKey !== SPAN_REQUIREMENT_KEY) {
        serverEvaluation = null;
      }
    }
    if (serverEvaluation?.evaluatorVersion === "exam-choice-exact-v1") {
      const examSpec = item ? parseExamChoiceSpec(item.evaluation_spec) : null;
      const examLink = record.attemptId ? examLinks.get(record.attemptId) : undefined;
      const examSprint = examLink ? examSprintCache.get(String(examLink.exam_sprint_id)) : undefined;
      const captureQuestionId = examSprint?.questionIdByAttemptId?.get(String(examLink?.exam_attempt_id));
      const linkedExam = Boolean(
        examSpec && examLink && examSprint
        && examLink.session_id === record.sessionId
        && examLink.problem_id === record.problemId
        && examLink.item_version_id === record.itemVersionId
        && examSprint.packId === examSpec.packId
        && examSprint.packVersion === examSpec.packVersion
        && (!examSprint.questionIdByAttemptId || captureQuestionId === examSpec.questionId)
        && typeof examLink.first_family_exposure === "boolean",
      );
      if (!linkedExam) serverEvaluation = null;
    }

    const observation: EvidenceObservation = {
      observationId: record.id,
      attemptId: record.attemptId ?? null,
      problemId: record.problemId ?? null,
      itemVersionId: record.itemVersionId ?? null,
      assessmentDomain: record.requirementKey?.startsWith("language:") ? "language" : "math",
      courseId: record.courseId,
      requirementKey: record.requirementKey ?? null,
      startedAt: record.startedAt ? Date.parse(record.startedAt) : null,
      submittedAt: record.submittedAt ? Date.parse(record.submittedAt) : null,
      assistance: record.assistance,
      outcome: record.outcome,
      verdictSource: record.verdictSource,
    };
    const context: EvidenceEligibilityContext = {
      serverEvaluation,
      aiEvaluation: aiEvaluationSchema.safeParse(record.aiEvaluation).data ?? null,
      referenceCheckAuthority: "learner",
      helpHistory: { complete: false, exposures: [] },
      referenceCheck: record.referenceCheck ?? null,
      version: { applicability: "version_unknown" },
      delayedCheck: null,
    };
    const eligibility = evaluateEvidenceEligibility(observation, context);
    if (eligibility.verifiedCorrect === "yes") verifiedCorrect++;
    else if (eligibility.verifiedCorrect === "unknown") unverified++;
  }
  return { submissions, verifiedCorrect, unverified };
}

export async function readOpeningUsageFunnel(sql: Sql, scope: Scope, options: { days?: unknown; now?: Date } = {}): Promise<OpeningUsageFunnelReport> {
  const { days } = loopMetricsQuerySchema.parse({ days: options.days });
  const now = options.now ?? new Date();
  return sql.begin("isolation level repeatable read read only", async tx => {
    const [workspace] = await tx`SELECT p.planning_settings FROM workspaces w
      LEFT JOIN workspace_preferences p ON p.workspace_id=w.id
      WHERE w.id=${scope.workspaceId} AND w.owner_user_id=${scope.ownerUserId}`;
    if (!workspace) throw new OpeningPlanError("NOT_FOUND", "workspace not found");
    const settings = workspace.planning_settings as { timeZone?: unknown } | null;
    const storedZone = settings?.timeZone;
    if (storedZone != null && typeof storedZone !== "string") throw new OpeningPlanError("VALIDATION", "invalid workspace time zone");
    const timeZone = resolveWorkspaceTimeZone(storedZone);
    const today = localDateKeyInZone(now, timeZone);
    const from = resolveLocalDayBounds(addLocalDays(today, 1 - days), timeZone).dayStart;

    // Sources, activities and jobs use creation cohorts and their state in this snapshot.
    // Submissions use the original submission time and the current, unretracted head.
    const [counts] = await tx<[Record<string, number>]>`WITH bounds AS (
      SELECT ${scope.workspaceId}::uuid AS workspace_id, ${scope.ownerUserId}::uuid AS owner_user_id,
        ${from}::timestamptz AS window_start, ${now}::timestamptz AS as_of
    ), sources AS (
      SELECT count(*)::int AS uploaded,
        count(*) FILTER(WHERE s.parse_state='ready')::int AS ready,
        count(*) FILTER(WHERE s.parse_state='failed')::int AS failed
      FROM opening_sources s JOIN bounds b ON b.workspace_id=s.workspace_id
      WHERE s.upload_state='uploaded' AND s.created_at>=b.window_start AND s.created_at<b.as_of
    ), turns AS (
      SELECT count(DISTINCT t.conversation_id)::int AS active,
        count(*) FILTER(WHERE t.role='user')::int AS user_turns,
        count(*) FILTER(WHERE t.role='assistant')::int AS assistant_turns
      FROM opening_turns t JOIN opening_conversations c ON c.id=t.conversation_id AND c.workspace_id=t.workspace_id
      JOIN bounds b ON b.workspace_id=c.workspace_id AND b.owner_user_id=c.owner_user_id
      WHERE t.created_at>=b.window_start AND t.created_at<b.as_of
    ), activities AS (
      SELECT count(*)::int AS created, count(*) FILTER(WHERE a.status='completed')::int AS completed
      FROM opening_teaching_activities a JOIN bounds b ON b.workspace_id=a.workspace_id AND b.owner_user_id=a.owner_user_id
      WHERE a.created_at>=b.window_start AND a.created_at<b.as_of
    ), jobs AS (
      SELECT count(*) FILTER(WHERE j.state='queued')::int AS queued,
        count(*) FILTER(WHERE j.state='running')::int AS running,
        count(*) FILTER(WHERE j.state='succeeded')::int AS succeeded,
        count(*) FILTER(WHERE j.state='failed')::int AS jobs_failed,
        count(*) FILTER(WHERE j.state='cancelled')::int AS cancelled,
        count(*) FILTER(WHERE j.state='outcome_unknown')::int AS outcome_unknown
      FROM opening_jobs j JOIN bounds b ON b.workspace_id=j.workspace_id AND b.owner_user_id=j.owner_user_id
      WHERE j.created_at>=b.window_start AND j.created_at<b.as_of
    ) SELECT sources.*, turns.*, activities.*, jobs.*
      FROM sources CROSS JOIN turns CROSS JOIN activities CROSS JOIN jobs`;

    // Keyset-paginate observations by unique primary key root.id inside this same
    // repeatable-read snapshot, reading only privacy + correctness facts per page.
    let cursorRootId: string | null = null;
    const examSprintCache = new Map<string, CachedExamSprint>();
    let submissions = 0;
    let verifiedCorrect = 0;
    let unverified = 0;
    for (;;) {
      const batch: Row[] = cursorRootId === null
        ? await tx<Row[]>`SELECT head.*, root.id AS cohort_root_id
            FROM opening_learning_observations root
            JOIN opening_learning_observations head ON head.id=COALESCE(root.effective_head_id,root.id)
              AND head.workspace_id=root.workspace_id AND head.owner_user_id=root.owner_user_id
              AND COALESCE(head.root_observation_id,head.id)=root.id
            WHERE root.workspace_id=${scope.workspaceId} AND root.owner_user_id=${scope.ownerUserId}
              AND COALESCE(root.root_observation_id,root.id)=root.id
              AND COALESCE(head.revision_kind,'original')<>'retract'
              AND COALESCE(root.submitted_at,root.occurred_at)>=${from}
              AND COALESCE(root.submitted_at,root.occurred_at)<${now}
            ORDER BY root.id
            LIMIT ${USAGE_FUNNEL_OBSERVATION_BATCH_SIZE}`
        : await tx<Row[]>`SELECT head.*, root.id AS cohort_root_id
            FROM opening_learning_observations root
            JOIN opening_learning_observations head ON head.id=COALESCE(root.effective_head_id,root.id)
              AND head.workspace_id=root.workspace_id AND head.owner_user_id=root.owner_user_id
              AND COALESCE(head.root_observation_id,head.id)=root.id
            WHERE root.workspace_id=${scope.workspaceId} AND root.owner_user_id=${scope.ownerUserId}
              AND COALESCE(root.root_observation_id,root.id)=root.id
              AND COALESCE(head.revision_kind,'original')<>'retract'
              AND COALESCE(root.submitted_at,root.occurred_at)>=${from}
              AND COALESCE(root.submitted_at,root.occurred_at)<${now}
              AND root.id>${cursorRootId}::uuid
            ORDER BY root.id
            LIMIT ${USAGE_FUNNEL_OBSERVATION_BATCH_SIZE}`;
      if (!batch.length) break;
      const totals = await evaluateFunnelObservationBatch(tx as unknown as LearningSql, scope, batch.map(mapLearningObservation), examSprintCache);
      submissions += totals.submissions;
      verifiedCorrect += totals.verifiedCorrect;
      unverified += totals.unverified;
      if (batch.length < USAGE_FUNNEL_OBSERVATION_BATCH_SIZE) break;
      cursorRootId = String(batch[batch.length - 1]!.cohort_root_id);
    }

    const sources = { uploaded: Number(counts.uploaded), ready: Number(counts.ready), failed: Number(counts.failed) };
    const activities = { created: Number(counts.created), completed: Number(counts.completed) };
    const observations = { submissions, verifiedCorrect, unverified };
    const jobs = { queued: Number(counts.queued), running: Number(counts.running), succeeded: Number(counts.succeeded),
      failed: Number(counts.jobs_failed), cancelled: Number(counts.cancelled), outcome_unknown: Number(counts.outcome_unknown) };
    return {
      asOf: now.toISOString(), windowStart: from.toISOString(), windowDays: days, timeZone,
      sources, conversations: { active: Number(counts.active) },
      turns: { user: Number(counts.user_turns), assistant: Number(counts.assistant_turns) },
      activities, observations, jobs,
      derived: {
        sourceReadyRate: rate(sources.ready, sources.uploaded),
        activityCompletionRate: rate(activities.completed, activities.created),
        verifiedCorrectRate: rate(observations.verifiedCorrect, observations.submissions),
        jobSuccessRate: rate(jobs.succeeded, Object.values(jobs).reduce((sum, count) => sum + count, 0)),
      },
    };
  });
}
