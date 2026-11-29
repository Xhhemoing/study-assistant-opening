import type { Sql } from "postgres";
import { loopMetricsQuerySchema, type Scope } from "@aistudy/contracts";
import { addLocalDays, evaluateEvidenceEligibility, localDateKeyInZone, resolveLocalDayBounds, resolveWorkspaceTimeZone } from "@aistudy/domain";
import { readOpeningLearningEvidenceContexts } from "./opening-learning-evidence-context";
import { mapLearningObservation, type LearningSql } from "./opening-learning-facts";
import { OpeningPlanError } from "./opening-plan-error";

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

function rate(numerator: number, denominator: number): number | null {
  return denominator === 0 ? null : numerator / denominator;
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

    // Evaluate live evidence eligibility inside the same read-only snapshot in bounded
    // keyset batches by root.id so large 90-day windows stay linear in time and memory,
    // while invalidated eligibility cache rows and privacy-excluded observations stay accurate.
    let cursorRootId: string | null = null;
    let submissions = 0;
    let verifiedCorrect = 0;
    let unverified = 0;
    for (;;) {
      const batch = cursorRootId === null
        ? await tx`SELECT head.*, root.id AS cohort_root_id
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
        : await tx`SELECT head.*, root.id AS cohort_root_id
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
      const mapped = batch.map(mapLearningObservation);
      const contexts = await readOpeningLearningEvidenceContexts(tx as unknown as LearningSql, scope, mapped);
      for (const observation of mapped) {
        const input = contexts[observation.id];
        if (!input || input.context.version?.applicability === "privacy_excluded") continue;
        submissions++;
        const eligibility = evaluateEvidenceEligibility(input.observation, input.context);
        if (eligibility.verifiedCorrect === "yes") verifiedCorrect++;
        else if (eligibility.verifiedCorrect === "unknown") unverified++;
      }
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
