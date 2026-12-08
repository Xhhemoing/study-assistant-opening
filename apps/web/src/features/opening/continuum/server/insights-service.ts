import "server-only";
import { uuidSchema, type Scope } from "@aistudy/contracts";
import type { Sql } from "postgres";
import { circadianBuckets, type CircadianBucket, type OpeningAnalyticsInsightsResponse, type RootCauseBucket } from "../insights-types";
import { requireOwnedContinuumCourse } from "./graph-layout-service";

type Insights = OpeningAnalyticsInsightsResponse;
type LedgerRow = {
  group_key: string;
  label: string;
  total_count: number;
  independent_established_count: number;
  assisted_pass_count: number;
};
type Decay = Insights["decayHorizon48h"];
type DecayRow = {
  active_srs_cards: number;
  breach_count: number;
  curve_points: Decay["curvePoints"];
  at_risk_cards: Decay["atRiskCards"];
};
type MatrixGroup = Insights["rootCauseMatrix"]["rows"][number];
type MatrixRow = {
  group_key: string;
  label: string;
  bucket: RootCauseBucket | null;
  cnt: number;
  latest_sample: NonNullable<MatrixGroup["topSamples"][RootCauseBucket]> | null;
};
type Flow = Insights["effectiveFlow"];
type Bucket = Flow["goldenWindow"]["buckets"][number];
type FlowRow = {
  calendar_28d: Array<Omit<Flow["calendar28d"][number], "level">>;
  total_minutes: number;
  circadian_buckets: Array<Bucket & { scoredCount: number }>;
};
type FunnelTrack = Insights["digestionFunnel"]["tracks"][number];
type FunnelRow = {
  media_track: FunnelTrack["mediaTrack"];
  uploaded_count: number;
  parsed_count: number;
  linked_count: number;
  independent_pass_count: number;
};

function queryScope(sql: Sql, scope: Scope, courseId: string | null) {
  return sql`SELECT ${scope.workspaceId}::uuid AS workspace_id, ${scope.ownerUserId}::uuid AS owner_user_id, ${courseId}::uuid AS course_id`;
}

function observationHeads(sql: Sql) {
  return sql`
    SELECT o.*, root.id AS chain_id
    FROM opening_learning_observations o
    JOIN args a ON a.workspace_id = o.workspace_id AND a.owner_user_id = o.owner_user_id
    JOIN opening_learning_observations root ON root.id = COALESCE(o.root_observation_id, o.id)
      AND root.workspace_id = o.workspace_id AND root.owner_user_id = o.owner_user_id
    WHERE (a.course_id IS NULL OR o.course_id = a.course_id)
      AND COALESCE(o.revision_kind, 'original') <> 'retract'
      AND (
        (root.effective_head_id IS NOT NULL AND root.effective_head_id = o.id)
        OR (root.effective_head_id IS NULL AND NOT EXISTS (
          SELECT 1 FROM opening_learning_observations r
          WHERE r.workspace_id = o.workspace_id AND r.owner_user_id = o.owner_user_id
            AND r.revises_observation_id = o.id
        ))
      )`;
}

function hasAssistance(sql: Sql) {
  return sql`
    (LOWER(TRIM(o.assistance)) NOT IN ('none', 'independent', 'unassisted', '') OR EXISTS (
      SELECT 1 FROM opening_help_exposures h
      WHERE h.workspace_id = o.workspace_id AND (h.owner_user_id IS NULL OR h.owner_user_id = o.owner_user_id)
        AND h.delivered = TRUE
        AND (
          (o.attempt_id IS NOT NULL AND h.attempt_id = o.attempt_id)
          OR (o.attempt_id IS NULL AND o.problem_id IS NOT NULL AND h.session_id = o.session_id AND h.problem_id = o.problem_id)
        )
    ))`;
}

function passed(sql: Sql) {
  return sql`LOWER(TRIM(o.outcome)) IN ('correct', 'pass', 'passed', 'mastered')`;
}

function independentEstablished(sql: Sql) {
  return sql`(${passed(sql)} AND NOT ${hasAssistance(sql)} AND (o.evidence_verdict IN ('LEARNING_EFFECT_OBSERVED', 'FLOW_VERIFIED') OR o.verdict_source IN ('deterministic', 'reference_checked', 'ai_graded')))`;
}

function readLedger(sql: Sql, scope: Scope, courseId: string | null) {
  return sql<LedgerRow[]>`
    WITH args AS (${queryScope(sql, scope, courseId)}),
    head_obs AS (${observationHeads(sql)})
    SELECT
      CASE WHEN a.course_id IS NOT NULL THEN o.skill_label ELSE COALESCE(o.course_id::text, 'unassigned') END AS group_key,
      CASE WHEN a.course_id IS NOT NULL THEN o.skill_label ELSE COALESCE(c.title, '未归入课程') END AS label,
      COUNT(*)::int AS total_count,
      COUNT(*) FILTER (WHERE ${independentEstablished(sql)})::int AS independent_established_count,
      COUNT(*) FILTER (
        WHERE ${hasAssistance(sql)} AND (${passed(sql)} OR LOWER(TRIM(o.outcome)) = 'partial')
      )::int AS assisted_pass_count
    FROM head_obs o CROSS JOIN args a
    LEFT JOIN courses c ON c.workspace_id = o.workspace_id AND c.id = o.course_id
    GROUP BY 1, 2
    ORDER BY total_count DESC, group_key ASC`;
}

function readDecay(sql: Sql, scope: Scope, courseId: string | null, now: string) {
  return sql<DecayRow[]>`
    WITH args AS (${queryScope(sql, scope, courseId)}),
    clock AS (SELECT ${now}::timestamptz AS at),
    saved_states AS (
      SELECT c.id AS card_id, c.course_id, c.skill_label, LEFT(c.front, 120) AS front_preview,
        crs.due_at, crs.updated_at, crs.interval_days, clock.at,
        COALESCE(crs.fsrs_state->>'stability', crs.fsrs_state->>'s') AS stability,
        COALESCE(crs.fsrs_state->>'lastReview', crs.fsrs_state->>'last_review') AS last_review
      FROM card_review_states crs
      JOIN args a ON a.workspace_id = crs.workspace_id AND a.owner_user_id = crs.owner_user_id
      JOIN cards c ON c.workspace_id = crs.workspace_id AND c.owner_user_id = crs.owner_user_id AND c.id = crs.card_id
      CROSS JOIN clock
      WHERE (a.course_id IS NULL OR c.course_id = a.course_id)
        AND NOT c.archived AND NOT c.auto_paused AND NOT c.exclude_from_assessment
        AND (c.paused_until IS NULL OR c.paused_until <= clock.at) AND crs.reps >= 1
    ),
    active_cards AS (
      SELECT saved_states.*,
        GREATEST(0.1, COALESCE(
          CASE WHEN stability ~ '^[+-]?[0-9.]+([eE][+-]?[0-9]+)?$'
            AND pg_input_is_valid(stability, 'double precision') THEN stability::double precision END,
          NULLIF(interval_days, 0)::double precision, 0.5
        )) AS s_days,
        GREATEST(0, EXTRACT(EPOCH FROM (at - COALESCE(
          CASE WHEN last_review ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}'
            AND pg_input_is_valid(last_review, 'timestamp with time zone') THEN last_review::timestamptz END,
          updated_at
        ))) / 86400.0)::double precision AS t_now_days
      FROM saved_states
    ),
    decay AS (
      SELECT card_id, offset_hours, 1.0 / (1.0 + (t_now_days + offset_hours / 24.0) / (9.0 * s_days)) AS r
      FROM active_cards CROSS JOIN generate_series(0, 48, 6) AS grid(offset_hours)
    ),
    curve AS (
      SELECT offset_hours, AVG(r) AS mean_r, PERCENTILE_CONT(0.25) WITHIN GROUP (ORDER BY r) AS p25_r
      FROM decay GROUP BY offset_hours
    ),
    breaches AS (
      SELECT ac.*, current_decay.r AS r_now, future_decay.r AS r_48h,
        LEAST(48.0, GREATEST(0.0, (9.0 * s_days * (1.0 / 0.85 - 1) - t_now_days) * 24.0)) AS hours_until_85
      FROM active_cards ac
      JOIN decay current_decay ON current_decay.card_id = ac.card_id AND current_decay.offset_hours = 0
      JOIN decay future_decay ON future_decay.card_id = ac.card_id AND future_decay.offset_hours = 48
      WHERE future_decay.r < 0.85
    ),
    at_risk AS (SELECT * FROM breaches ORDER BY r_48h, due_at, card_id LIMIT 12)
    SELECT
      (SELECT COUNT(*)::int FROM active_cards) AS active_srs_cards,
      (SELECT COUNT(*)::int FROM breaches) AS breach_count,
      COALESCE((SELECT jsonb_agg(jsonb_build_object(
        'offsetHours', offset_hours, 'meanRetrievability', mean_r, 'p25Retrievability', p25_r
      ) ORDER BY offset_hours) FROM curve), '[]'::jsonb) AS curve_points,
      COALESCE((SELECT jsonb_agg(jsonb_build_object(
        'cardId', card_id, 'courseId', course_id, 'skillLabel', skill_label, 'frontPreview', front_preview,
        'stabilityDays', s_days, 'elapsedDaysNow', t_now_days, 'rNow', r_now, 'r48h', r_48h,
        'hoursUntil85Pct', hours_until_85, 'dueAt', due_at
      ) ORDER BY r_48h, due_at, card_id) FROM at_risk), '[]'::jsonb) AS at_risk_cards`;
}

function readRootCauses(sql: Sql, scope: Scope, courseId: string | null) {
  return sql<MatrixRow[]>`
    WITH args AS (${queryScope(sql, scope, courseId)}),
    head_obs AS (${observationHeads(sql)}),
    failures AS (
      SELECT o.id, o.problem_id, o.occurred_at, LEFT(pr.stem_snapshot, 140) AS stem_preview,
        CASE WHEN a.course_id IS NOT NULL THEN o.skill_label ELSE COALESCE(o.course_id::text, 'unassigned') END AS group_key,
        CASE WHEN a.course_id IS NOT NULL THEN o.skill_label ELSE COALESCE(c.title, '未归入课程') END AS label,
        (
          SELECT LOWER(TRIM(tag)) FROM (
            VALUES (1, o.server_evaluation), (2, o.ai_evaluation)
          ) AS evaluations(priority, evaluation)
          CROSS JOIN LATERAL (VALUES
            (1, evaluation->>'rootCause'), (2, evaluation->>'errorCategory'),
            (3, evaluation->>'misconceptionKind'), (4, evaluation#>>'{diagnosis,category}')
          ) AS tags(tag_priority, tag)
          WHERE jsonb_typeof(evaluation) = 'object' AND TRIM(tag) <> ''
          ORDER BY priority, tag_priority LIMIT 1
        ) AS raw_tag
      FROM head_obs o CROSS JOIN args a
      LEFT JOIN courses c ON c.workspace_id = o.workspace_id AND c.id = o.course_id
      LEFT JOIN opening_problem_refs pr ON pr.workspace_id = o.workspace_id
        AND pr.problem_id = o.problem_id AND pr.session_id = o.session_id
      WHERE NOT (${passed(sql)}) AND LOWER(TRIM(o.outcome)) <> 'unverified'
    ),
    classified AS (
      SELECT failures.*, CASE
        WHEN raw_tag IN ('concept_boundary', 'premise_omission', 'algebraic_slip', 'representation_gap') THEN raw_tag
        WHEN raw_tag ~ '(concept|boundary|definition|scope|equiv|misconception)' THEN 'concept_boundary'
        WHEN raw_tag ~ '(premise|condition|domain|constraint|assumption|omission|edge)' THEN 'premise_omission'
        WHEN raw_tag ~ '(algebra|calc|arithmetic|sign|slip|syntax|mechanical)' THEN 'algebraic_slip'
        WHEN raw_tag ~ '(represent|graph|diagram|translate|formulat|model|mapping)' THEN 'representation_gap'
      END AS bucket
      FROM failures
    ),
    ranked AS (
      SELECT classified.*, COUNT(*) OVER (PARTITION BY group_key, bucket)::int AS cnt,
        ROW_NUMBER() OVER (PARTITION BY group_key, bucket ORDER BY occurred_at DESC, id DESC) AS sample_rank
      FROM classified
    )
    SELECT group_key, label, bucket, cnt,
      CASE WHEN bucket IS NOT NULL THEN jsonb_build_object(
        'observationId', id, 'problemId', problem_id, 'stemPreview', stem_preview, 'occurredAt', occurred_at
      ) END AS latest_sample
    FROM ranked WHERE sample_rank = 1
    ORDER BY group_key, bucket`;
}

function readFlow(sql: Sql, scope: Scope, courseId: string | null, timeZone: string, now: string) {
  return sql<FlowRow[]>`
    WITH args AS (${queryScope(sql, scope, courseId)}),
    clock AS (
      SELECT ${now}::timestamptz AS at, ${timeZone}::text AS tz
    ),
    bounds AS (SELECT at, tz, (at AT TIME ZONE tz)::date AS today FROM clock),
    head_obs AS (${observationHeads(sql)}),
    raw_attempts AS (
      SELECT a.id, a.started_at, COALESCE(a.submitted_at, original.submitted_at, original.occurred_at) AS end_at,
        o.id IS NOT NULL AS is_scored,
        ${independentEstablished(sql)} AS is_ind_established
      FROM opening_learning_attempts a
      JOIN args s ON s.workspace_id = a.workspace_id AND s.owner_user_id = a.owner_user_id
      CROSS JOIN bounds b
      LEFT JOIN opening_learning_observations original
        ON original.id = a.observation_id AND original.workspace_id = a.workspace_id AND original.owner_user_id = a.owner_user_id
      LEFT JOIN head_obs o ON o.chain_id = COALESCE(original.root_observation_id, original.id)
      WHERE (s.course_id IS NULL OR a.course_id = s.course_id)
        AND a.started_at >= ((b.today - 27)::timestamp AT TIME ZONE b.tz)
        AND a.started_at <= b.at
    ),
    capped_attempts AS (
      SELECT id, (started_at AT TIME ZONE b.tz)::date AS local_date,
        EXTRACT(HOUR FROM (started_at AT TIME ZONE b.tz))::int AS local_hour,
        LEAST(2700, GREATEST(5, EXTRACT(EPOCH FROM (end_at - started_at)))) / 60.0 AS eff_minutes,
        is_scored, is_ind_established
      FROM raw_attempts CROSS JOIN bounds b
      WHERE end_at >= started_at
    ),
    days AS (
      SELECT today - offset_days AS local_date FROM bounds CROSS JOIN generate_series(27, 0, -1) AS grid(offset_days)
    ),
    daily AS (
      SELECT days.local_date, COALESCE(ROUND(SUM(ca.eff_minutes))::int, 0) AS minutes, COUNT(ca.id)::int AS attempts
      FROM days LEFT JOIN capped_attempts ca USING (local_date)
      GROUP BY days.local_date
    ),
    circadian AS (
      SELECT CASE
        WHEN local_hour >= 6 AND local_hour < 12 THEN 'morning'
        WHEN local_hour >= 12 AND local_hour < 18 THEN 'afternoon'
        WHEN local_hour >= 18 AND local_hour < 23 THEN 'evening'
        ELSE 'late_night'
      END AS bucket,
      ROUND(SUM(eff_minutes))::int AS minutes, COUNT(*)::int AS attempts,
      COUNT(*) FILTER (WHERE is_scored)::int AS scored,
      COALESCE(ROUND(100.0 * COUNT(*) FILTER (WHERE is_ind_established) / NULLIF(COUNT(*) FILTER (WHERE is_scored), 0))::int, 0) AS yield_pct
      FROM capped_attempts GROUP BY 1
    )
    SELECT (SELECT jsonb_agg(jsonb_build_object(
        'localDate', TO_CHAR(local_date, 'YYYY-MM-DD'), 'effectiveMinutes', minutes, 'attemptCount', attempts
      ) ORDER BY local_date) FROM daily) AS calendar_28d,
      (SELECT COALESCE(SUM(eff_minutes), 0)::double precision FROM capped_attempts) AS total_minutes,
      COALESCE((SELECT jsonb_agg(jsonb_build_object(
        'bucket', bucket, 'effectiveMinutes', minutes, 'attemptCount', attempts,
        'scoredCount', scored, 'independentYieldPct', yield_pct
      )) FROM circadian), '[]'::jsonb) AS circadian_buckets`;
}

function readFunnel(sql: Sql, scope: Scope, courseId: string | null) {
  return sql<FunnelRow[]>`
    WITH args AS (${queryScope(sql, scope, courseId)}),
    head_obs AS (${observationHeads(sql)}),
    sessions AS (
      SELECT ls.id, ls.source_ids FROM opening_learning_sessions ls JOIN args a
        ON a.workspace_id = ls.workspace_id AND a.owner_user_id = ls.owner_user_id
      WHERE a.course_id IS NULL OR a.course_id = ls.course_id
    ),
    active_cards AS (
      SELECT c.source_ids FROM cards c JOIN args a ON a.workspace_id = c.workspace_id AND a.owner_user_id = c.owner_user_id
      WHERE NOT c.archived AND (a.course_id IS NULL OR a.course_id = c.course_id)
    ),
    lesson_sources AS (
      SELECT UNNEST(source_ids) AS source_id FROM sessions
      UNION SELECT UNNEST(source_ids) FROM active_cards
    ),
    scoped_sources AS (
      SELECT s.id AS source_id,
        CASE WHEN LOWER(s.mime) LIKE 'video/%' THEN 'video'
          WHEN LOWER(s.mime) LIKE 'audio/%' THEN 'audio' ELSE 'document' END AS media_track,
        s.parse_state IN ('parsed', 'ready', 'completed') AS parsed
      FROM opening_sources s JOIN args a ON a.workspace_id = s.workspace_id
      JOIN workspaces w ON w.id = s.workspace_id AND w.owner_user_id = a.owner_user_id
      WHERE s.upload_state = 'uploaded'
        AND (
          a.course_id IS NULL OR s.text_capture_intent->>'courseId' = a.course_id::text
          OR EXISTS (
            SELECT 1 FROM course_asset_memberships m
            WHERE m.workspace_id = s.workspace_id AND m.course_id = a.course_id
              AND m.asset_type = 'source' AND m.asset_id = s.id
          )
          OR EXISTS (SELECT 1 FROM lesson_sources ls WHERE ls.source_id = s.id)
        )
    ),
    linked_ids AS (
      SELECT source_id FROM lesson_sources
      UNION SELECT UNNEST(t.source_ids) FROM opening_learning_attempts t JOIN args a
        ON a.workspace_id = t.workspace_id AND a.owner_user_id = t.owner_user_id
        WHERE a.course_id IS NULL OR a.course_id = t.course_id
      UNION SELECT UNNEST(o.source_ids) FROM head_obs o
      UNION SELECT o.reference_source_id FROM head_obs o WHERE o.reference_source_id IS NOT NULL
      UNION SELECT pr.source_id FROM opening_problem_refs pr
        JOIN sessions ls ON pr.session_id = ls.id JOIN args a ON a.workspace_id = pr.workspace_id
        WHERE pr.source_id IS NOT NULL
      UNION SELECT l.asset_id FROM opening_learning_asset_links l
        JOIN args a ON a.workspace_id = l.workspace_id AND a.owner_user_id = l.owner_user_id
        WHERE l.asset_type = 'source' AND l.status = 'active' AND (a.course_id IS NULL OR a.course_id = l.course_id)
    ),
    mastered_ids AS (
      SELECT DISTINCT src.source_id FROM head_obs o
      CROSS JOIN LATERAL UNNEST(
        CASE WHEN o.reference_source_id IS NULL THEN o.source_ids ELSE ARRAY_APPEND(o.source_ids, o.reference_source_id) END
      ) AS src(source_id)
      WHERE ${independentEstablished(sql)}
    )
    SELECT ss.media_track,
      COUNT(*)::int AS uploaded_count,
      COUNT(*) FILTER (WHERE ss.parsed)::int AS parsed_count,
      COUNT(*) FILTER (WHERE ss.parsed AND li.source_id IS NOT NULL)::int AS linked_count,
      COUNT(*) FILTER (WHERE ss.parsed AND li.source_id IS NOT NULL AND mi.source_id IS NOT NULL)::int AS independent_pass_count
    FROM scoped_sources ss
    LEFT JOIN linked_ids li ON li.source_id = ss.source_id
    LEFT JOIN mastered_ids mi ON mi.source_id = ss.source_id
    GROUP BY ss.media_track ORDER BY ss.media_track`;
}

function largestRemainder(counts: [number, number, number], total: number): [number, number, number] {
  const exact = counts.map(count => 100 * count / total);
  const result = [Math.floor(exact[0]!), Math.floor(exact[1]!), Math.floor(exact[2]!)] as [number, number, number];
  const remainder = 100 - result[0] - result[1] - result[2];
  const order = ([0, 1, 2] as const).map(index => ({ index, fraction: exact[index]! - result[index] }))
    .sort((left, right) => right.fraction - left.fraction);
  for (const { index } of order.slice(0, remainder)) result[index]++;
  return result;
}

function ledgerWidget(rows: LedgerRow[]): Insights["dualLedger"] {
  const totalHeadObservations = rows.reduce((sum, row) => sum + row.total_count, 0);
  const ready = totalHeadObservations >= 5;
  return {
    status: ready ? "ready" : "insufficient_data", minRequiredObservations: 5, totalHeadObservations,
    rows: ready ? rows.map(row => {
      const { group_key, label, total_count, independent_established_count, assisted_pass_count } = row;
      const weak = total_count - independent_established_count - assisted_pass_count;
      const [independentPct, assistedWaterPct, weakPct] = largestRemainder([independent_established_count, assisted_pass_count, weak], total_count);
      return {
        groupKey: group_key, label, totalCount: total_count, independentEstablishedCount: independent_established_count,
        assistedPassCount: assisted_pass_count, unestablishedOrFailCount: weak, independentPct, assistedWaterPct, weakPct,
      };
    }) : [],
  };
}

function decayWidget(row: DecayRow): Decay {
  const ready = row.active_srs_cards >= 3;
  const round = (value: number) => Number(value.toFixed(4));
  return {
    status: ready ? "ready" : "insufficient_data", minRequiredCards: 3,
    activeSrsCards: row.active_srs_cards, breachWithin48hCount: row.breach_count,
    curvePoints: ready ? row.curve_points.map(point => ({
      ...point, meanRetrievability: round(point.meanRetrievability), p25Retrievability: round(point.p25Retrievability),
    })) : [],
    atRiskCards: ready ? row.at_risk_cards.map(card => ({
      ...card, stabilityDays: Number(card.stabilityDays.toFixed(3)), elapsedDaysNow: Number(card.elapsedDaysNow.toFixed(3)),
      dueAt: new Date(card.dueAt).toISOString(),
    })) : [],
  };
}

function matrixWidget(rows: MatrixRow[]): Insights["rootCauseMatrix"] {
  const groups = new Map<string, MatrixGroup>();
  let classifiedFailures = 0;
  let unclassifiedFailures = 0;
  for (const { group_key, label, bucket, cnt, latest_sample } of rows) {
    if (!bucket) {
      unclassifiedFailures += cnt;
      continue;
    }
    classifiedFailures += cnt;
    let group = groups.get(group_key);
    if (!group) {
      group = { groupKey: group_key, label, counts: { concept_boundary: 0, premise_omission: 0, algebraic_slip: 0, representation_gap: 0 }, topSamples: {} };
      groups.set(group_key, group);
    }
    group.counts[bucket] = cnt;
    if (latest_sample) group.topSamples[bucket] = { ...latest_sample, occurredAt: new Date(latest_sample.occurredAt).toISOString() };
  }
  const ready = classifiedFailures >= 4;
  return {
    status: ready ? "ready" : "insufficient_data", minRequiredFailures: 4, classifiedFailures, unclassifiedFailures,
    rows: ready ? [...groups.values()] : [],
  };
}

function flowLevel(minutes: number): Flow["calendar28d"][number]["level"] {
  if (minutes >= 90) return 4;
  if (minutes >= 45) return 3;
  if (minutes >= 20) return 2;
  return minutes > 0 ? 1 : 0;
}

function flowWidget(row: FlowRow): Flow {
  const validAttempts = row.calendar_28d.reduce((sum, day) => sum + day.attemptCount, 0);
  const ready = validAttempts >= 5 && row.total_minutes >= 15;
  const totals = new Map(row.circadian_buckets.map(bucket => [bucket.bucket, bucket]));
  const scored = row.circadian_buckets.filter(bucket => bucket.scoredCount > 0);
  const goldenReady = ready && scored.length >= 2 && scored.reduce((sum, bucket) => sum + bucket.scoredCount, 0) >= 8;
  const eligibleBuckets = circadianBuckets.flatMap(bucket => {
    const data = totals.get(bucket);
    return data && data.scoredCount > 0 ? [data] : [];
  });
  const peakBucket: CircadianBucket | null = goldenReady
    ? eligibleBuckets.sort((left, right) => right.independentYieldPct - left.independentYieldPct || right.scoredCount - left.scoredCount)[0]!.bucket
    : null;
  return {
    status: ready ? "ready" : "insufficient_data", minRequiredAttempts: 5, minRequiredMinutes: 15,
    validAttempts, totalEffectiveMinutes: Math.round(row.total_minutes),
    calendar28d: ready ? row.calendar_28d.map(day => ({ ...day, level: flowLevel(day.effectiveMinutes) })) : [],
    goldenWindow: {
      status: goldenReady ? "ready" : "insufficient_data",
      peakBucket,
      buckets: goldenReady ? circadianBuckets.map(bucket => {
        const data = totals.get(bucket);
        return { bucket, effectiveMinutes: data?.effectiveMinutes ?? 0, attemptCount: data?.attemptCount ?? 0, independentYieldPct: data?.independentYieldPct ?? 0 };
      }) : [],
    },
  };
}

function funnelWidget(rows: FunnelRow[]): Insights["digestionFunnel"] {
  const totalSources = rows.reduce((sum, row) => sum + row.uploaded_count, 0);
  return {
    status: totalSources >= 1 ? "ready" : "insufficient_data", minRequiredSources: 1, totalSources,
    tracks: rows.map(row => {
      const { media_track, uploaded_count, parsed_count, linked_count, independent_pass_count } = row;
      const drops = [
        { stage: "parse", loss: uploaded_count - parsed_count },
        { stage: "link", loss: parsed_count - linked_count },
        { stage: "mastery", loss: linked_count - independent_pass_count },
      ] as const;
      const bottleneck = drops.reduce((largest, drop) => drop.loss > largest.loss ? drop : largest);
      return {
        mediaTrack: media_track, uploadedCount: uploaded_count, parsedCount: parsed_count,
        linkedCount: linked_count, independentPassCount: independent_pass_count, bottleneckStage: bottleneck.loss > 0 ? bottleneck.stage : null,
      };
    }),
  };
}

function resolveTimeZone(tz: string | undefined) {
  try {
    const requested = tz ?? "UTC";
    new Intl.DateTimeFormat(undefined, { timeZone: requested });
    // Intl also accepts offset identifiers on newer Node versions. The API uses IANA names.
    return /^[+-]/.test(requested) ? "UTC" : requested;
  } catch (error) {
    if (!(error instanceof RangeError)) throw error;
    return "UTC";
  }
}

export function createInsightsService(sql: Sql) {
  return {
    async getInsights(scope: Scope, options: { courseId?: string; tz?: string }): Promise<Insights> {
      const courseId = options.courseId === undefined ? null : uuidSchema.parse(options.courseId);
      const timeZone = resolveTimeZone(options.tz);
      if (courseId) await requireOwnedContinuumCourse(sql, scope, courseId);

      const generatedAt = new Date().toISOString();
      const [ledger, [decay], rootCauses, [flow], funnel] = await Promise.all([
        readLedger(sql, scope, courseId),
        readDecay(sql, scope, courseId, generatedAt),
        readRootCauses(sql, scope, courseId),
        readFlow(sql, scope, courseId, timeZone, generatedAt),
        readFunnel(sql, scope, courseId),
      ]);
      return {
        generatedAt, scope: { workspaceId: scope.workspaceId, courseId, timeZone },
        dualLedger: ledgerWidget(ledger), decayHorizon48h: decayWidget(decay!),
        rootCauseMatrix: matrixWidget(rootCauses), effectiveFlow: flowWidget(flow!),
        digestionFunnel: funnelWidget(funnel),
      };
    },
  };
}
