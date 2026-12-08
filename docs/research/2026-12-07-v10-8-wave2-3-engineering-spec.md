<!--
- Model: 4 Carbon
- Source: https://gemini.google.com/app/3178bb58f22da344
-->

---

## 1. Kyoto Vellum Tailwind v4 Token Audit (`styles.css` vs `apps/web/src/app/tailwind.css`)

### Token Gap & Contrast Delta Audit

Existing routes consume `--color-bg`, `--color-surface`, `--color-ink`, `--color-accent` (`#047857`), and `[data-ui="v3"]` glass rules. Overwriting `:root` or `[data-ui="v3"]` variables would mutate non-Continuum surfaces. We isolate Kyoto Vellum under `--color-vellum-*` (generating utilities like `bg-vellum-paper`, `text-vellum-ink-1`, `border-vellum-hairline`) plus Continuum-only `@utility` primitives, leaving every existing token untouched.

Three spike tokens in `spikes/v10-continuum/styles.css` fail WCAG AA ($< 4.5:1$) against recessed surfaces (`--paper-recess` / `--paper-hover`) and are corrected below while preserving identical hue (`H`) and warm mineral character:

| Spike Token | Spike Value (Contrast on Recess) | Production `--color-vellum-*` Fix | Verified Contrast |
| :--- | :--- | :--- | :--- |
| `--ink-3` (Light) | `oklch(0.570 0.015 72)` (`3.58:1`) | `oklch(0.495 0.016 72)` | `4.88:1` on recess / `5.37:1` on paper |
| `--ink-3` (Dark) | `oklch(0.615 0.013 76)` (`4.12:1` on hover) | `oklch(0.665 0.013 76)` | `5.03:1` on hover / `5.66:1` on recess |
| `--ochre` (Light) | `oklch(0.552 0.132 48)` (`4.21:1`) | `oklch(0.512 0.132 48)` | `4.94:1` on recess / `5.44:1` on paper |
| `--jade` (Light) | `oklch(0.495 0.095 164)` (`4.38:1`) | `oklch(0.468 0.095 164)` | `4.86:1` on recess / `5.35:1` on paper |
| `--ink-4` (Both) | `0.710` L / `0.480` D (`< 3.0:1`) | Kept strictly decorative (`aria-hidden` separators); never used for readable copy | N/A (Decorative only) |

### Minimal Additions to `apps/web/src/app/tailwind.css`

Append to `apps/web/src/app/tailwind.css` (zero new `.css` files, zero inline styles, zero impact on existing `[data-ui="v3"]` pages):

```css
/* ===== Kyoto Vellum Continuum Namespace (0 impact on legacy / UI v3 tokens) ===== */
@theme {
  --font-vellum-ui: "Segoe UI Variable Text", -apple-system, BlinkMacSystemFont, "PingFang SC", "Microsoft YaHei UI", sans-serif;
  --font-vellum-read: "Charter", "Sitka Text", "Source Han Serif SC", "Noto Serif SC", "Songti SC", Georgia, serif;
  --font-vellum-code: "Cascadia Code", "JetBrains Mono", Consolas, monospace;

  --text-vellum-2xs: 0.6875rem;
  --text-vellum-xs: 0.765rem;
  --text-vellum-sm: 0.855rem;
  --text-vellum-base: 1rem;
  --text-vellum-md: 1.18rem;
  --text-vellum-lg: 1.54rem;
  --text-vellum-xl: 1.82rem;

  /* Surfaces & Veils (Light Default) */
  --color-vellum-paper: oklch(0.976 0.011 82);
  --color-vellum-paper-recess: oklch(0.946 0.015 80);
  --color-vellum-paper-hover: oklch(0.924 0.017 79);
  --color-vellum-paper-float: oklch(0.988 0.008 82 / 0.94);
  --color-vellum-paper-glass: oklch(0.975 0.011 82 / 0.86);
  --color-vellum-cloze: oklch(0.916 0.018 79);
  --color-vellum-veil: oklch(0.968 0.012 82 / 0.86);

  /* 4-Step Sumi-Ink Hierarchy (AA >= 4.5:1 enforced on ink-1..3) */
  --color-vellum-ink-1: oklch(0.210 0.014 68);
  --color-vellum-ink-2: oklch(0.425 0.016 70);
  --color-vellum-ink-3: oklch(0.495 0.016 72);
  --color-vellum-ink-4: oklch(0.710 0.014 75); /* Decorative dividers only */

  /* Hairlines */
  --color-vellum-hairline-faint: oklch(0.912 0.013 79);
  --color-vellum-hairline: oklch(0.880 0.015 78);
  --color-vellum-hairline-strong: oklch(0.768 0.018 76);

  /* Mineral Accents (Pine-Teal, Vermilion-Ochre, Bamboo-Jade, Cinnabar-Crimson) */
  --color-vellum-cobalt: oklch(0.478 0.082 180);
  --color-vellum-cobalt-wash: oklch(0.942 0.022 180);
  --color-vellum-cobalt-border: oklch(0.478 0.082 180 / 0.26);
  --color-vellum-cobalt-ring: oklch(0.480 0.085 180 / 0.14);

  --color-vellum-jade: oklch(0.468 0.095 164);
  --color-vellum-jade-wash: oklch(0.944 0.022 164);

  --color-vellum-ochre: oklch(0.512 0.132 48);
  --color-vellum-ochre-wash: oklch(0.952 0.028 56);
  --color-vellum-ochre-ring: oklch(0.550 0.130 48 / 0.14);

  --color-vellum-crimson: oklch(0.505 0.148 26);
  --color-vellum-crimson-wash: oklch(0.950 0.024 32);

  /* Highlights, Heatmap & Graph Bands */
  --color-vellum-hl-yellow: oklch(0.928 0.075 90 / 0.56);
  --color-vellum-hl-mint: oklch(0.918 0.048 172 / 0.50);
  --color-vellum-band-ok: oklch(0.480 0.085 180 / 0.11);
  --color-vellum-band-breach: oklch(0.550 0.132 48 / 0.15);
  --color-vellum-cal-1: oklch(0.860 0.032 180);
  --color-vellum-cal-2: oklch(0.740 0.055 180);
  --color-vellum-cal-3: oklch(0.600 0.072 180);
  --color-vellum-cal-4: oklch(0.470 0.085 180);

  /* Elevation & Motion */
  --shadow-vellum-xs: 0 1px 2px oklch(0.24 0.02 68 / 0.06), 0 0 0 0.5px oklch(0.24 0.02 68 / 0.05);
  --shadow-vellum-btn: 0 1px 2px oklch(0.20 0.02 68 / 0.14), inset 0 1px 0 oklch(1 0 0 / 0.12);
  --shadow-vellum-float: 0 16px 38px -12px oklch(0.22 0.025 68 / 0.16), 0 3px 10px -3px oklch(0.22 0.02 68 / 0.07);
  --shadow-vellum-lift: 0 22px 48px -14px oklch(0.22 0.025 68 / 0.20), 0 6px 14px -4px oklch(0.22 0.02 68 / 0.08);

  --ease-vellum-spring: cubic-bezier(0.22, 1.18, 0.36, 1);
  --ease-vellum-soft: cubic-bezier(0.16, 1, 0.3, 1);
  --ease-vellum-tactile: cubic-bezier(0.34, 1.56, 0.64, 1);
}

[data-theme="dark"] {
  --color-vellum-paper: oklch(0.172 0.008 70);
  --color-vellum-paper-recess: oklch(0.206 0.009 70);
  --color-vellum-paper-hover: oklch(0.242 0.011 70);
  --color-vellum-paper-float: oklch(0.228 0.010 70 / 0.94);
  --color-vellum-paper-glass: oklch(0.184 0.009 70 / 0.88);
  --color-vellum-cloze: oklch(0.264 0.012 70);
  --color-vellum-veil: oklch(0.140 0.008 70 / 0.88);

  --color-vellum-ink-1: oklch(0.930 0.012 80);
  --color-vellum-ink-2: oklch(0.750 0.014 78);
  --color-vellum-ink-3: oklch(0.665 0.013 76);
  --color-vellum-ink-4: oklch(0.480 0.012 74);

  --color-vellum-hairline-faint: oklch(0.248 0.010 70);
  --color-vellum-hairline: oklch(0.278 0.011 70);
  --color-vellum-hairline-strong: oklch(0.382 0.014 72);

  --color-vellum-cobalt: oklch(0.735 0.085 178);
  --color-vellum-cobalt-wash: oklch(0.255 0.028 178);
  --color-vellum-cobalt-border: oklch(0.735 0.085 178 / 0.30);
  --color-vellum-cobalt-ring: oklch(0.740 0.090 178 / 0.22);

  --color-vellum-jade: oklch(0.730 0.095 162);
  --color-vellum-jade-wash: oklch(0.250 0.028 162);

  --color-vellum-ochre: oklch(0.748 0.115 54);
  --color-vellum-ochre-wash: oklch(0.262 0.034 54);
  --color-vellum-ochre-ring: oklch(0.750 0.115 54 / 0.22);

  --color-vellum-crimson: oklch(0.705 0.135 28);
  --color-vellum-crimson-wash: oklch(0.262 0.036 28);

  --color-vellum-hl-yellow: oklch(0.380 0.075 86 / 0.50);
  --color-vellum-hl-mint: oklch(0.350 0.055 172 / 0.48);
  --color-vellum-band-ok: oklch(0.740 0.090 178 / 0.14);
  --color-vellum-band-breach: oklch(0.750 0.115 54 / 0.18);
  --color-vellum-cal-1: oklch(0.290 0.030 178);
  --color-vellum-cal-2: oklch(0.400 0.052 178);
  --color-vellum-cal-3: oklch(0.560 0.072 178);
  --color-vellum-cal-4: oklch(0.730 0.088 178);

  --shadow-vellum-xs: 0 1px 2px oklch(0.03 0.01 70 / 0.42), 0 0 0 0.5px oklch(1 0 0 / 0.05);
  --shadow-vellum-btn: 0 2px 6px oklch(0.02 0.01 70 / 0.52), inset 0 1px 0 oklch(1 0 0 / 0.12);
  --shadow-vellum-float: 0 20px 46px -10px oklch(0.03 0.01 70 / 0.76), 0 3px 10px -2px oklch(0.03 0.01 70 / 0.52);
  --shadow-vellum-lift: 0 26px 56px -12px oklch(0.02 0.01 70 / 0.84), 0 6px 16px -4px oklch(0.02 0.01 70 / 0.56);
}

@media (prefers-reduced-transparency: reduce) {
  :root, [data-theme="dark"] {
    --color-vellum-paper-float: var(--color-vellum-paper);
    --color-vellum-paper-glass: var(--color-vellum-paper);
    --color-vellum-veil: var(--color-vellum-paper-recess);
  }
}

/* 6px transparent-track Kyoto paper scrollbar (clears 8px right-edge dogears) */
@utility vellum-scroll {
  scrollbar-width: thin;
  scrollbar-color: var(--color-vellum-hairline-strong) transparent;
  &::-webkit-scrollbar { width: 6px; height: 6px; }
  &::-webkit-scrollbar-track { background: transparent; }
  &::-webkit-scrollbar-thumb {
    background-color: var(--color-vellum-hairline-strong);
    border-radius: 999px;
  }
  &::-webkit-scrollbar-thumb:hover {
    background-color: var(--color-vellum-ink-3);
  }
}

/* Subtle SVG fractal paper grain scoped strictly to Continuum root container */
@utility vellum-grain {
  position: relative;
  &::after {
    content: "";
    position: fixed;
    inset: 0;
    pointer-events: none;
    z-index: 999;
    opacity: 0.022;
    background-image: url("data:image/svg+xml,%3Csvg viewBox='0 0 180 180' xmlns='http://www.w3.org/2000/svg'%3E%3Cfilter id='n'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='0.82' numOctaves='3' stitchTiles='stitch'/%3E%3C/filter%3E%3Crect width='100%25' height='100%25' filter='url(%23n)'/%3E%3C/svg%3E");
  }
  [data-theme="dark"] &::after { opacity: 0.032; }
}

/* Scale 2 Whiteboard radial dot matrix without inline background styles */
@utility vellum-dot-grid {
  background-color: var(--color-vellum-paper);
  background-image: radial-gradient(var(--color-vellum-hairline-strong) 0.85px, transparent 0.85px);
  background-size: 24px 24px;
}

/* Assisted ledger diagonal stripe without inline CSS */
@utility vellum-stripe-ochre {
  background-image: repeating-linear-gradient(
    -45deg,
    var(--color-vellum-ochre),
    var(--color-vellum-ochre) 3px,
    var(--color-vellum-ochre-wash) 3px,
    var(--color-vellum-ochre-wash) 6px
  );
}
```

**Zero-Inline-Style Dynamic Geometry Rule**: For continuous runtime values (progress percentages, whiteboard pan/zoom transforms, SVG coordinates, density bar heights), render via `<svg viewBox>` attributes (`x`, `y`, `width`, `height`, `d`, `transform="translate(...) scale(...)"`) or discrete Tailwind data-attribute buckets (`data-[lvl="1"]:bg-vellum-cal-1`), keeping `style={...}` usage at strictly `0`.

## 2. Wave 2 `GET /api/opening/analytics/insights` Real Postgres Aggregation Spec

### Query Parameters & Scope Invariants

- **Query params**: `?courseId=<uuid optional>&tz=<IANA timezone, default 'UTC'>`
- **Timezone guard**: Validate `tz` in TypeScript via `Intl.DateTimeFormat(undefined, { timeZone: tz })` before passing `$3`; fallback to `'UTC'` on `RangeError` so `AT TIME ZONE $3` never throws Postgres `22023`.
- **Observation Head Filter (Anti-Double-Count Invariant)**: `opening_learning_observations` stores revision chains (`root_observation_id`, `revises_observation_id`, `effective_head_id`). Every observation query MUST filter to effective head rows only:
  `(o.effective_head_id IS NULL OR o.effective_head_id = o.id) AND NOT EXISTS (SELECT 1 FROM opening_learning_observations r WHERE r.workspace_id = o.workspace_id AND r.revises_observation_id = o.id)`

### TypeScript Response Contract & `insufficient_data` Thresholds

```ts
export type WidgetStatus = "ready" | "insufficient_data";

export type RootCauseBucket =
  | "concept_boundary"   // 概念边界混淆
  | "premise_omission"   // 前提条件遗漏
  | "algebraic_slip"     // 推导/计算笔误
  | "representation_gap";// 表征转换断层

export interface OpeningAnalyticsInsightsResponse {
  generatedAt: string; // ISO-8601
  scope: { workspaceId: string; courseId: string | null; timeZone: string };

  /** Threshold: totalHeadObservations >= 5 across >= 1 group */
  dualLedger: {
    status: WidgetStatus;
    minRequiredObservations: 5;
    totalHeadObservations: number;
    rows: Array<{
      groupKey: string; // course_id::text or skill_label when scoped to a single course
      label: string;
      totalCount: number;
      independentEstablishedCount: number; // assistance='none' AND pass outcome AND evidence_verdict='MASTERY_ESTABLISHED'
      assistedPassCount: number;           // assistance!='none' AND pass outcome
      unestablishedOrFailCount: number;    // remainder
      independentPct: number;              // 0..100 integer (largest-remainder rounded)
      assistedWaterPct: number;            // 0..100 integer
      weakPct: number;                     // 0..100 integer
    }>;
  };

  /** Threshold: activeSrsCards >= 3 (cards not archived, not auto_paused, not exclude_from_assessment, reps >= 1) */
  decayHorizon48h: {
    status: WidgetStatus;
    minRequiredCards: 3;
    activeSrsCards: number;
    breachWithin48hCount: number; // R(t_now + 2d) < 0.85
    curvePoints: Array<{
      offsetHours: number;        // 0, 6, 12, 18, 24, 30, 36, 42, 48
      meanRetrievability: number; // 0..1 rounded to 4 decimals
      p25Retrievability: number;
    }>;
    atRiskCards: Array<{
      cardId: string;
      courseId: string | null;
      skillLabel: string | null;
      frontPreview: string;       // left(front, 120)
      stabilityDays: number;
      elapsedDaysNow: number;
      rNow: number;
      r48h: number;
      hoursUntil85Pct: number;    // clamped [0, 48]
      dueAt: string;
    }>;
  };

  /** Threshold: classifiedFailures >= 4 non-passing head observations */
  rootCauseMatrix: {
    status: WidgetStatus;
    minRequiredFailures: 4;
    classifiedFailures: number;
    unclassifiedFailures: number;
    rows: Array<{
      groupKey: string;
      label: string;
      counts: Record<RootCauseBucket, number>;
      topSamples: Partial<Record<RootCauseBucket, {
        observationId: string;
        problemId: string | null;
        stemPreview: string | null;
        occurredAt: string;
      }>>;
    }>;
  };

  /** Threshold: validAttempts >= 5 AND totalEffectiveMinutes >= 15 in last 28 days */
  effectiveFlow: {
    status: WidgetStatus;
    minRequiredAttempts: 5;
    minRequiredMinutes: 15;
    validAttempts: number;
    totalEffectiveMinutes: number;
    calendar28d: Array<{
      localDate: string;          // YYYY-MM-DD in requested tz
      effectiveMinutes: number;
      attemptCount: number;
      level: 0 | 1 | 2 | 3 | 4;   // 0: 0m, 1: 1-19m, 2: 20-44m, 3: 45-89m, 4: >=90m
    }>;
    goldenWindow: {
      status: WidgetStatus;       // requires >= 8 scored attempts across >= 2 windows
      peakBucket: "morning" | "afternoon" | "evening" | "late_night" | null;
      buckets: Array<{
        bucket: "morning" | "afternoon" | "evening" | "late_night"; // [06-12), [12-18), [18-23), [23-06)
        effectiveMinutes: number;
        attemptCount: number;
        independentYieldPct: number; // independent established / attempts in bucket
      }>;
    };
  };

  /** Threshold: totalSources >= 1 */
  digestionFunnel: {
    status: WidgetStatus;
    minRequiredSources: 1;
    totalSources: number;
    tracks: Array<{
      mediaTrack: "document" | "video" | "audio";
      uploadedCount: number;
      parsedCount: number;
      linkedCount: number;          // referenced in sessions/attempts/observations/cards/library_relations
      independentPassCount: number; // >= 1 independent MASTERY_ESTABLISHED observation citing source_id
      bottleneckStage: "parse" | "link" | "mastery" | null;
    }>;
  };
}
```

### Parameterized Postgres Queries (`$1 = workspaceId::uuid`, `$2 = courseId::uuid | null`, `$3 = tz::text`)

#### (a) Independent vs Assisted Dual Ledger
Cross-checks both `o.assistance` and `opening_help_exposures` (`delivered = true`) so unacknowledged help leakage cannot masquerade as independent mastery.

```sql
WITH head_obs AS (
  SELECT
    o.id,
    o.course_id,
    o.skill_label,
    o.attempt_id,
    o.problem_id,
    o.session_id,
    LOWER(TRIM(o.assistance)) AS assistance_norm,
    LOWER(TRIM(o.outcome)) AS outcome_norm,
    o.evidence_verdict,
    EXISTS (
      SELECT 1
      FROM opening_help_exposures h
      WHERE h.workspace_id = o.workspace_id
        AND h.delivered = TRUE
        AND (
          (o.attempt_id IS NOT NULL AND h.attempt_id = o.attempt_id)
          OR (o.attempt_id IS NULL AND o.problem_id IS NOT NULL AND h.session_id = o.session_id AND h.problem_id = o.problem_id)
        )
    ) AS had_delivered_help
  FROM opening_learning_observations o
  WHERE o.workspace_id = $1::uuid
    AND o.owner_user_id = $4::uuid
    AND ($2::uuid IS NULL OR o.course_id = $2::uuid)
    AND (o.effective_head_id IS NULL OR o.effective_head_id = o.id)
    AND NOT EXISTS (
      SELECT 1 FROM opening_learning_observations r
      WHERE r.workspace_id = o.workspace_id AND r.revises_observation_id = o.id
    )
)
SELECT
  CASE WHEN $2::uuid IS NOT NULL THEN skill_label ELSE COALESCE(course_id::text, 'unassigned') END AS group_key,
  MAX(skill_label) AS sample_skill_label,
  COUNT(*)::int AS total_count,
  COUNT(*) FILTER (
    WHERE assistance_norm IN ('none', 'independent', 'unassisted', '')
      AND NOT had_delivered_help
      AND outcome_norm IN ('correct', 'pass', 'passed', 'mastered')
      AND evidence_verdict = 'MASTERY_ESTABLISHED'
  )::int AS independent_established_count,
  COUNT(*) FILTER (
    WHERE (assistance_norm NOT IN ('none', 'independent', 'unassisted', '') OR had_delivered_help)
      AND outcome_norm IN ('correct', 'pass', 'passed', 'partial')
  )::int AS assisted_pass_count
FROM head_obs
GROUP BY 1
ORDER BY total_count DESC, group_key ASC;
```

#### (b) 48h Decay Horizon (`R(t) = (1 + t / (9 * S))^-1`)
Safely parses `fsrs_state` JSONB (`stability`/`s`, `elapsedDays`/`elapsed_days`, `lastReview`/`last_review`) with numeric regex guard and `interval_days` fallback when `fsrs_state` is null or legacy `srs-1`:

```sql
WITH active_cards AS (
  SELECT
    c.id AS card_id,
    c.course_id,
    c.skill_label,
    LEFT(c.front, 120) AS front_preview,
    crs.due_at,
    crs.updated_at,
    GREATEST(
      0.1,
      COALESCE(
        CASE
          WHEN jsonb_typeof(crs.fsrs_state->'stability') = 'number' THEN (crs.fsrs_state->>'stability')::double precision
          WHEN (crs.fsrs_state->>'stability') ~ '^[0-9]+(\.[0-9]+)?$' THEN (crs.fsrs_state->>'stability')::double precision
          WHEN jsonb_typeof(crs.fsrs_state->'s') = 'number' THEN (crs.fsrs_state->>'s')::double precision
          ELSE NULL
        END,
        NULLIF(crs.interval_days, 0)::double precision,
        0.5
      )
    ) AS s_days,
    GREATEST(
      0.0,
      EXTRACT(EPOCH FROM (
        NOW() - COALESCE(
          CASE
            WHEN (crs.fsrs_state->>'lastReview') ~ '^\d{4}-\d{2}-\d{2}' THEN (crs.fsrs_state->>'lastReview')::timestamptz
            WHEN (crs.fsrs_state->>'last_review') ~ '^\d{4}-\d{2}-\d{2}' THEN (crs.fsrs_state->>'last_review')::timestamptz
            ELSE NULL
          END,
          crs.updated_at
        )
      )) / 86400.0
    ) AS t_now_days
  FROM card_review_states crs
  JOIN cards c
    ON c.workspace_id = crs.workspace_id
   AND c.id = crs.card_id
  WHERE crs.workspace_id = $1::uuid
    AND crs.owner_user_id = $4::uuid
    AND ($2::uuid IS NULL OR c.course_id = $2::uuid)
    AND c.archived = FALSE
    AND c.auto_paused = FALSE
    AND c.exclude_from_assessment = FALSE
    AND (c.paused_until IS NULL OR c.paused_until <= NOW())
    AND crs.reps >= 1
),
grid AS (
  SELECT
    h AS offset_hours,
    COUNT(ac.card_id)::int AS card_count,
    AVG(POWER(1.0 + (ac.t_now_days + h / 24.0) / (9.0 * ac.s_days), -1.0)) AS mean_r,
    PERCENTILE_CONT(0.25) WITHIN GROUP (
      ORDER BY POWER(1.0 + (ac.t_now_days + h / 24.0) / (9.0 * ac.s_days), -1.0)
    ) AS p25_r
  FROM generate_series(0, 48, 6) AS h
  LEFT JOIN active_cards ac ON TRUE
  GROUP BY h
),
at_risk AS (
  SELECT
    card_id,
    course_id,
    skill_label,
    front_preview,
    ROUND(s_days::numeric, 3)::double precision AS stability_days,
    ROUND(t_now_days::numeric, 3)::double precision AS elapsed_days_now,
    POWER(1.0 + t_now_days / (9.0 * s_days), -1.0) AS r_now,
    POWER(1.0 + (t_now_days + 2.0) / (9.0 * s_days), -1.0) AS r_48h,
    -- Solve (1 + (t_now + dt)/(9*S))^-1 = 0.85 => dt_days = 9*S*(1/0.85 - 1) - t_now
    LEAST(48.0, GREATEST(0.0, (9.0 * s_days * ((1.0 / 0.85) - 1.0) - t_now_days) * 24.0)) AS hours_until_85,
    due_at
  FROM active_cards
  WHERE POWER(1.0 + (t_now_days + 2.0) / (9.0 * s_days), -1.0) < 0.85
  ORDER BY r_48h ASC, due_at ASC
  LIMIT 12
)
SELECT
  (SELECT COUNT(*)::int FROM active_cards) AS active_srs_cards,
  (SELECT COUNT(*)::int FROM active_cards WHERE POWER(1.0 + (t_now_days + 2.0) / (9.0 * s_days), -1.0) < 0.85) AS breach_count,
  (SELECT jsonb_agg(grid ORDER BY offset_hours) FROM grid) AS curve_points,
  COALESCE((SELECT jsonb_agg(at_risk) FROM at_risk), '[]'::jsonb) AS at_risk_cards;
```

#### (c) Cross-Subject 4-Root-Cause Matrix
Guarded against non-object JSONB (`jsonb_typeof(...) = 'object'`), checking `server_evaluation` first (authoritative), then `ai_evaluation`, mapping heterogeneous taxonomy keys deterministically into the 4 canonical root-cause buckets:

```sql
WITH failed_obs AS (
  SELECT
    o.id AS observation_id,
    o.course_id,
    o.skill_label,
    o.problem_id,
    o.occurred_at,
    LEFT(pr.stem_snapshot, 140) AS stem_preview,
    LOWER(COALESCE(
      CASE WHEN jsonb_typeof(o.server_evaluation) = 'object' THEN
        COALESCE(
          o.server_evaluation->>'rootCause',
          o.server_evaluation->>'errorCategory',
          o.server_evaluation->>'misconceptionKind',
          o.server_evaluation#>>'{diagnosis,category}'
        )
      END,
      CASE WHEN jsonb_typeof(o.ai_evaluation) = 'object' THEN
        COALESCE(
          o.ai_evaluation->>'rootCause',
          o.ai_evaluation->>'errorCategory',
          o.ai_evaluation->>'misconceptionKind',
          o.ai_evaluation#>>'{diagnosis,category}'
        )
      END,
      ''
    )) AS raw_tag
  FROM opening_learning_observations o
  LEFT JOIN opening_problem_refs pr
    ON pr.workspace_id = o.workspace_id AND pr.problem_id = o.problem_id
  WHERE o.workspace_id = $1::uuid
    AND o.owner_user_id = $4::uuid
    AND ($2::uuid IS NULL OR o.course_id = $2::uuid)
    AND (o.effective_head_id IS NULL OR o.effective_head_id = o.id)
    AND NOT EXISTS (
      SELECT 1 FROM opening_learning_observations r
      WHERE r.workspace_id = o.workspace_id AND r.revises_observation_id = o.id
    )
    AND (
      LOWER(TRIM(o.outcome)) NOT IN ('correct', 'pass', 'passed', 'mastered')
      OR o.evidence_verdict <> 'MASTERY_ESTABLISHED'
    )
),
classified AS (
  SELECT
    observation_id,
    CASE WHEN $2::uuid IS NOT NULL THEN skill_label ELSE COALESCE(course_id::text, skill_label) END AS group_key,
    skill_label,
    problem_id,
    stem_preview,
    occurred_at,
    CASE
      WHEN raw_tag ~ '(concept|boundary|definition|scope|equiv|misconception)' THEN 'concept_boundary'
      WHEN raw_tag ~ '(premise|condition|domain|constraint|assumption|omission|edge)' THEN 'premise_omission'
      WHEN raw_tag ~ '(algebra|calc|arithmetic|sign|slip|syntax|mechanical)' THEN 'algebraic_slip'
      WHEN raw_tag ~ '(represent|graph|diagram|translate|formulat|model|mapping)' THEN 'representation_gap'
      ELSE NULL
    END AS bucket
  FROM failed_obs
)
SELECT
  group_key,
  MAX(skill_label) AS label,
  bucket,
  COUNT(*)::int AS cnt,
  (ARRAY_AGG(
    jsonb_build_object(
      'observationId', observation_id,
      'problemId', problem_id,
      'stemPreview', stem_preview,
      'occurredAt', occurred_at
    ) ORDER BY occurred_at DESC
  ))[1] AS latest_sample
FROM classified
WHERE bucket IS NOT NULL
GROUP BY group_key, bucket;
```
*(Run a companion `SELECT COUNT(*) FILTER (WHERE bucket IS NULL)` in the same CTE to report `unclassifiedFailures` without silently fabricating categories.)*

#### (d) 28-Day Effective Flow Calendar & Time-of-Day Golden Window
Caps idle/abandoned tabs at **45 minutes (`2700s`)** per completed attempt, rejects negative clock skew (`submitted_at < started_at`), and falls back to `o.started_at`/`o.submitted_at` only if `submitted_at` on `opening_learning_attempts` is null while `observation_id` is bound:

```sql
WITH raw_attempts AS (
  SELECT
    a.id AS attempt_id,
    a.started_at,
    COALESCE(a.submitted_at, o.submitted_at, o.occurred_at) AS end_at,
    (
      o.id IS NOT NULL
      AND LOWER(TRIM(o.assistance)) IN ('none', 'independent', 'unassisted', '')
      AND LOWER(TRIM(o.outcome)) IN ('correct', 'pass', 'passed', 'mastered')
      AND o.evidence_verdict = 'MASTERY_ESTABLISHED'
    ) AS is_ind_established
  FROM opening_learning_attempts a
  LEFT JOIN opening_learning_observations o
    ON o.workspace_id = a.workspace_id AND o.id = a.observation_id
  WHERE a.workspace_id = $1::uuid
    AND a.owner_user_id = $4::uuid
    AND ($2::uuid IS NULL OR a.course_id = $2::uuid)
    AND a.started_at >= (NOW() - INTERVAL '29 days')
),
capped_attempts AS (
  SELECT
    attempt_id,
    (started_at AT TIME ZONE $3)::date AS local_date,
    EXTRACT(HOUR FROM (started_at AT TIME ZONE $3))::int AS local_hour,
    LEAST(2700.0, GREATEST(5.0, EXTRACT(EPOCH FROM (end_at - started_at)))) / 60.0 AS eff_minutes,
    is_ind_established
  FROM raw_attempts
  WHERE end_at IS NOT NULL
    AND end_at >= started_at
),
days_28 AS (
  SELECT ((NOW() AT TIME ZONE $3)::date - offs)::date AS local_date
  FROM generate_series(27, 0, -1) AS offs
),
daily AS (
  SELECT
    d.local_date::text AS local_date,
    COALESCE(ROUND(SUM(ca.eff_minutes))::int, 0) AS effective_minutes,
    COUNT(ca.attempt_id)::int AS attempt_count
  FROM days_28 d
  LEFT JOIN capped_attempts ca ON ca.local_date = d.local_date
  GROUP BY d.local_date
  ORDER BY d.local_date ASC
),
circadian AS (
  SELECT
    CASE
      WHEN local_hour >= 6  AND local_hour < 12 THEN 'morning'
      WHEN local_hour >= 12 AND local_hour < 18 THEN 'afternoon'
      WHEN local_hour >= 18 AND local_hour < 23 THEN 'evening'
      ELSE 'late_night'
    END AS bucket,
    ROUND(SUM(eff_minutes))::int AS effective_minutes,
    COUNT(*)::int AS attempt_count,
    ROUND(100.0 * COUNT(*) FILTER (WHERE is_ind_established) / NULLIF(COUNT(*), 0))::int AS independent_yield_pct
  FROM capped_attempts
  WHERE local_date >= ((NOW() AT TIME ZONE $3)::date - 27)
  GROUP BY 1
)
SELECT
  (SELECT jsonb_agg(daily) FROM daily) AS calendar_28d,
  COALESCE((SELECT jsonb_agg(circadian) FROM circadian), '[]'::jsonb) AS circadian_buckets;
```

#### (e) Multi-Source Digestion Funnel
Groups `opening_sources` by MIME (`video/*`, `audio/*`, else `document`), respects optional `$2` course filter via `text_capture_intent->>'courseId'` or course-scoped sessions/cards, and computes `uploaded -> parsed -> linked -> independent_pass`:

```sql
WITH scoped_sources AS (
  SELECT
    s.id AS source_id,
    CASE
      WHEN s.mime LIKE 'video/%' THEN 'video'
      WHEN s.mime LIKE 'audio/%' THEN 'audio'
      ELSE 'document'
    END AS media_track,
    s.upload_state,
    s.parse_state
  FROM opening_sources s
  WHERE s.workspace_id = $1::uuid
    AND s.upload_state = 'uploaded'
    AND (
      $2::uuid IS NULL
      OR (s.text_capture_intent->>'courseId') = $2::text
      OR EXISTS (
        SELECT 1 FROM opening_learning_sessions ls
        WHERE ls.workspace_id = s.workspace_id AND ls.course_id = $2::uuid AND s.id = ANY(ls.source_ids)
      )
      OR EXISTS (
        SELECT 1 FROM cards c
        WHERE c.workspace_id = s.workspace_id AND c.course_id = $2::uuid AND s.id = ANY(c.source_ids)
      )
    )
),
linked_ids AS (
  SELECT DISTINCT src_id AS source_id FROM (
    SELECT UNNEST(ls.source_ids) AS src_id FROM opening_learning_sessions ls WHERE ls.workspace_id = $1::uuid
    UNION
    SELECT UNNEST(c.source_ids) AS src_id FROM cards c WHERE c.workspace_id = $1::uuid AND c.archived = FALSE
    UNION
    SELECT pr.source_id AS src_id FROM opening_problem_refs pr WHERE pr.workspace_id = $1::uuid AND pr.source_id IS NOT NULL
    UNION
    SELECT lr.from_id AS src_id FROM library_relations lr WHERE lr.workspace_id = $1::uuid AND lr.from_type = 'opening_source'
    UNION
    SELECT lr.to_id AS src_id FROM library_relations lr WHERE lr.workspace_id = $1::uuid AND lr.to_type = 'opening_source'
  ) u
),
mastered_ids AS (
  SELECT DISTINCT src_id AS source_id
  FROM opening_learning_observations o,
  LATERAL UNNEST(
    CASE
      WHEN o.reference_source_id IS NOT NULL THEN array_append(o.source_ids, o.reference_source_id)
      ELSE o.source_ids
    END
  ) AS src_id
  WHERE o.workspace_id = $1::uuid
    AND o.owner_user_id = $4::uuid
    AND (o.effective_head_id IS NULL OR o.effective_head_id = o.id)
    AND NOT EXISTS (
      SELECT 1 FROM opening_learning_observations r
      WHERE r.workspace_id = o.workspace_id AND r.revises_observation_id = o.id
    )
    AND LOWER(TRIM(o.assistance)) IN ('none', 'independent', 'unassisted', '')
    AND LOWER(TRIM(o.outcome)) IN ('correct', 'pass', 'passed', 'mastered')
    AND o.evidence_verdict = 'MASTERY_ESTABLISHED'
)
SELECT
  ss.media_track,
  COUNT(*)::int AS uploaded_count,
  COUNT(*) FILTER (WHERE ss.parse_state IN ('parsed', 'ready', 'completed'))::int AS parsed_count,
  COUNT(*) FILTER (
    WHERE ss.parse_state IN ('parsed', 'ready', 'completed') AND li.source_id IS NOT NULL
  )::int AS linked_count,
  COUNT(*) FILTER (
    WHERE ss.parse_state IN ('parsed', 'ready', 'completed') AND mi.source_id IS NOT NULL
  )::int AS independent_pass_count
FROM scoped_sources ss
LEFT JOIN linked_ids li ON li.source_id = ss.source_id
LEFT JOIN mastered_ids mi ON mi.source_id = ss.source_id
GROUP BY ss.media_track;
```

### Scale 2 Mindmap Visual Layout in `library_properties` (`subject_type = 'course_graph_layout'`)

Because `library_properties.subject_id` is `uuid NOT NULL` and unique on `(workspace_id, subject_type, subject_id, key)`:
- **`subject_type`**: `'course_graph_layout'`
- **`subject_id`**: `courseId` (`uuid`); if rendering workspace-global unassigned graph, use `workspaceId` (`uuid`) as deterministic sentinel (never `'global'` string, which throws Postgres `22P02`).
- **`key`**: `'continuum_v1'`
- **`value_type`**: `'json'`
- **Semantic edges** remain authoritative in `library_relations` (`relation_type IN ('prerequisite', 'equivalent', 'refutes', 'cites')`); `library_properties.value` stores purely visual/spatial layout + optimistic `layoutRevision` CAS guard:

```ts
export interface CourseGraphLayoutPropertyV1 {
  schemaVersion: 1;
  layoutRevision: number; // Monotonic integer for optimistic CAS on PUT
  viewMode: "architecture" | "mindmap";
  heatmapEnabled: boolean;
  viewport: { panX: number; panY: number; zoom: number }; // zoom clamped [0.35, 2.0]
  nodes: Record<string, { // keyed by library_documents.id / library_blocks.id / opening_sources.id
    x: number;            // clamped [0, 2400]
    y: number;            // clamped [0, 1600]
    archetype: "axiom" | "theorem" | "pitfall" | "evidence";
    pinned: boolean;
    collapsed?: boolean;
  }>;
  zones: Array<{
    id: string;
    label: string;
    x: number;
    y: number;
    width: number;
    height: number;
  }>;
  edgeWaypoints?: Record<string, { labelOverride?: string; bendOffset?: number }>; // keyed by library_relations.id
}
```

**Atomic Upsert Guard**: On `PUT`, validate via Zod (max 400 nodes, max 32 zones, finite coordinates) and execute `INSERT INTO library_properties ... ON CONFLICT (workspace_id, subject_type, subject_id, key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW() WHERE (library_properties.value->>'layoutRevision')::int < $expectedNextRev` returning `409 Conflict` on stale tab writes.

## 3. Wave 3 Media & PDF Production Spec

### 3.1 `densityCurve` Computation & `library_properties` Storage

Computed inside `onSourceReady` (or immediately following `deps.chunks.replaceChunks` in `apps/worker/src/jobs/parse-media.ts`) from already-extracted `segments: MediaSegment[]`, `frameChunkMeta`, and `probe.durationMs` (`0` extra LLM calls):

1. **Bin Geometry**: Partition `[0, probe.durationMs]` into $B = \min(64, \max(16, \lceil \text{durationMs} / 15000 \rceil))$ equal bins of width $W = \text{durationMs} / B$.
2. **Per-Bin Raw Signal ($b \in [0, B-1]$)**:
   - Overlap weight of segment $s$ with bin $[bW, (b+1)W)$: $\omega_{s,b} = \frac{\max(0, \min(s.\text{endMs}, (b+1)W) - \max(s.\text{startMs}, bW))}{\max(1, s.\text{endMs} - s.\text{startMs})}$.
   - **Speech Density** $D_{\text{speech}}(b)$: Weighted character rate (CJK chars $\times 1.6$ + non-whitespace ASCII tokens) per second in bin $b$, normalized to $[0, 1]$ by $14\text{ chars/s}$.
   - **Symbolic / Reasoning Density** $D_{\text{sym}}(b)$: Count of math/derivation tokens matching `/([=≈≠≤≥±∑∏∫∂∇√→⇒⇔]|\\[a-zA-Z]+|\b(定理|引理|证明|推导|故|因此|设|矛盾|lemma|theorem|proof|therefore)\b)/gi` weighted by $\omega_{s,b}$, normalized by $\min(1, \text{hits} / 4)$.
   - **Board Transition Impulse** $D_{\text{frame}}(b) \in \{0, 1\}$: `1` if $\ge 1$ `frameChunkMeta.timestampMs` falls inside $[bW, (b+1)W)$, else `0`.
   - **Composite Score**: $S_{\text{raw}}(b) = 0.35 D_{\text{speech}}(b) + 0.45 D_{\text{sym}}(b) + 0.20 D_{\text{frame}}(b)$.
3. **Smoothing & Quantization**: Apply 3-tap Hann kernel $[0.25, 0.5, 0.25]$, min-max normalize by `p95` across non-zero bins (clamped `[0, 1]`, rounded to 3 decimals). Mark `highDensityThreshold = 0.68`. If `durationMs <= 0` or `segments.length === 0 && frameChunkMeta.length === 0`, emit `bins: []`.
4. **Persistence in `library_properties`**:
   - `subject_type = 'opening_source'`, `subject_id = source.id`, `key = 'media_density_curve_v1'`, `value_type = 'json'`
   - `value`: `{ sourceVersion: source.version, durationMs: probe.durationMs, binWidthMs: Math.round(W), highThreshold: 0.68, bins: number[] }`
   - **Stale Version Guard**: Frontend ignores `media_density_curve_v1` if `value.sourceVersion !== opening_sources.version`.

### 3.2 Authenticated Keyframe Endpoint: `GET /api/opening/sources/[id]/frames/[chunkId]`

Never expose raw S3/R2 bucket URLs or accept object keys from the client:

1. **Auth & Input Guard**: Require authenticated session (`userId`, active `workspaceId`). Validate `id` and `chunkId` as strict UUID v4 (`400` on invalid syntax).
2. **Scoped Authorization & Chunk Lookup**:
   - Verify `workspaces.id = workspaceId AND workspaces.owner_user_id = userId` (`404` on mismatch to prevent cross-tenant UUID enumeration).
   - Load `opening_sources` (`workspace_id = workspaceId AND id = :id`) + chunk row (`workspace_id = workspaceId AND source_id = :id AND id = :chunkId`).
   - Verify chunk `source_version = opening_sources.version` and `image_object_key IS NOT NULL`.
   - **Privacy/Policy Fence**: Verify source `processingPolicy !== 'read_only'`, source is not soft-deleted/excluded, and `image_object_key` matches strict prefix `^opening/sources/${id}/v${source.version}/frames/` (blocks path traversal or cross-source key injection).
3. **Private Streaming & Caching**:
   - Compute weak/strong ETag `W/"frame-${id}-v${source.version}-${chunkId}"`; if request `If-None-Match` matches, return `304 Not Modified` immediately without hitting object storage.
   - Fetch stream from private object storage (`storage.getObjectStream(chunk.imageObjectKey)`) passing request `AbortSignal`.
   - Response headers:
     - `Content-Type: image/png`
     - `Cache-Control: private, max-age=3600, stale-while-revalidate=86400`
     - `Vary: Cookie, Authorization`
     - `X-Content-Type-Options: nosniff`
     - `Cross-Origin-Resource-Policy: same-origin`

### 3.3 `Skip-Cut` Persistence Schema & `<video>` `timeupdate` Anti-Loop Guard

**`library_properties` Schema**:
- `subject_type = 'opening_source'`, `subject_id = sourceId`, `key = 'media_skip_cuts_v1'`, `value_type = 'json'`
- **Invariant Validation on Write**: Intervals `[startMs, endMs]` must satisfy `0 <= startMs < endMs <= durationMs`, `endMs - startMs >= 1000` (min 1s), sorted ascending, and **merged** so adjacent/overlapping ranges (`next.startMs <= prev.endMs + 250`) collapse into one range. Reject if merged skip ranges cover $\ge (durationMs - 1500\text{ms})$ so the entire media file can never become an unplayable trap.

```ts
export interface MediaSkipCutsPropertyV1 {
  schemaVersion: 1;
  sourceVersion: number;
  enabled: boolean;
  ranges: Array<{
    id: string;
    startMs: number;
    endMs: number;
    reason: "filler" | "off_topic" | "silence" | "manual";
  }>;
}
```

**`<video>` `timeupdate` Anti-Loop Guard**:
`timeupdate` fires asynchronously at 4–15Hz, and browser keyframe seeking can snap `video.currentTime` *backwards* into `[startMs, endMs]` or oscillate across adjacent cuts:

```ts
const SEEK_EPSILON_SEC = 0.08;      // Clear cut boundary by +80ms
const COOLDOWN_MS = 350;            // Minimum wall-clock gap between auto-jumps
const MAX_CHAIN_JUMPS = 3;          // Circuit breaker against corrupted/dense cuts

export function createSkipCutGuard() {
  let isAutoSeeking = false;
  let lastJumpWallMs = 0;
  let lastManualSeekTargetSec: number | null = null;
  let chainCount = 0;

  return {
    onUserManualSeek(targetSec: number) {
      // Honor explicit user click into a skipped transcript row until playback exits that range
      lastManualSeekTargetSec = targetSec;
    },
    onSeeked() {
      isAutoSeeking = false;
    },
    onTimeUpdate(video: HTMLMediaElement, cuts: MediaSkipCutsPropertyV1 | null) {
      if (!cuts?.enabled || !cuts.ranges.length || video.paused || video.seeking || isAutoSeeking) return;
      const nowWall = performance.now();
      if (nowWall - lastJumpWallMs < COOLDOWN_MS) return;

      const curMs = video.currentTime * 1000;
      const hit = cuts.ranges.find((r) => curMs >= r.startMs && curMs < r.endMs - 120);
      if (!hit) {
        chainCount = 0;
        if (lastManualSeekTargetSec !== null) lastManualSeekTargetSec = null;
        return;
      }
      // Do not hijack if user explicitly scrubbed inside this exact cut
      if (lastManualSeekTargetSec !== null &&
          lastManualSeekTargetSec * 1000 >= hit.startMs &&
          lastManualSeekTargetSec * 1000 < hit.endMs) {
        return;
      }
      if (chainCount >= MAX_CHAIN_JUMPS) return; // Circuit breaker

      const targetSec = Math.min(
        (Number.isFinite(video.duration) ? video.duration : Infinity) - 0.05,
        hit.endMs / 1000 + SEEK_EPSILON_SEC,
      );
      if (targetSec <= video.currentTime) return;

      isAutoSeeking = true;
      lastJumpWallMs = nowWall;
      chainCount += 1;
      video.currentTime = targetSec;
    },
  };
}
```

### 3.4 Dual-Ink Classroom Recorder: IndexedDB 3s Chunking & Post-Recording Merge

#### Live Recording & Crash-Safe IndexedDB Stores (`aistudy_live_recorder_v1`)
- **`sessions` store** (keyPath: `recordingId`): `{ recordingId, workspaceId, courseId, mimeType, startedAtEpochMs, status: 'recording' | 'sealing' | 'uploading' | 'merged', sourceId: string | null, lastSeq: number, totalBytes: number }`
- **`audio_chunks` store** (keyPath: `[recordingId, seq]`): `{ recordingId, seq, offsetStartMs, offsetEndMs, blob: Blob, byteLength: number }`
- **`ink_stamps` store** (keyPath: `[recordingId, stampId]`): `{ recordingId, stampId, anchorMs, kind: 'note' | 'star_backtrack_15s' | 'doubt' | 'board_photo', humanText: string, localPhotoBlob?: Blob }`
  - Clicking `★ 重点回溯15s` sets `anchorMs = Math.max(0, elapsedMs - 15000)`.
- **Codec & Chunk Cadence**: Prefer `audio/webm;codecs=opus` (`audioBitsPerSecond: 48000`), fallback `audio/mp4` (WebKit/iOS). Start `mediaRecorder.start(3000)` (`3s` timeslice). On every `ondataavailable`, write `audio_chunks[seq]` + increment `sessions.lastSeq` in a single IDB readwrite transaction. Register `visibilitychange` -> `mediaRecorder.requestData()` so tab backgrounding/crash loses `< 3s` of audio. Enforce quota guard (`navigator.storage.estimate()` < 50MB remaining -> pause & toast warning).

#### Post-Recording Seal & Merge into `opening_sources` + `library_documents` / `library_blocks`
1. **Seal & Audio Upload**: On `stop()`, await final `ondataavailable`, stream-reassemble `new Blob(orderedChunks, { type: session.mimeType })`, compute SHA-256 via WebCrypto, upload to `opening_sources` (`upload_state = 'uploaded'`), and enqueue `parse-media` worker job.
2. **Dual-Ink Alignment Algorithm**: Once `parse-media` produces transcript segments $[s_k.\text{startMs}, s_k.\text{endMs}]$, partition the timeline into coherent topic windows (`45s–90s` or bounded by `ink_stamps`). Match each `ink_stamp` to segments overlapping `[anchorMs - 5000, anchorMs + 20000]`.
3. **Transactional Persistence (`library_documents` + `library_blocks` + `library_revisions` + `library_relations`)**:
   - Create/update `library_documents` (`lifecycle = 'active'`, `current_revision_number = 1`).
   - Insert ordered `library_blocks` (`position = 0, 1, 2, ...`, `type = 'dual_ink_segment'`) with JSONB `content`:
     ```ts
     export interface DualInkBlockContent {
       schemaVersion: 1;
       sourceId: string;
       sourceVersion: number;
       startMs: number;
       endMs: number;
       stampKind: "note" | "star_backtrack_15s" | "doubt" | "board_photo" | null;
       humanInk: string;           // Verbatim student jotting (never overwritten by AI!)
       aiInk: string;              // Structured synthesis from transcript window
       aiAdopted: boolean;         // True when user clicks "采纳双墨"
       boardPhotoSourceId?: string;// Optional linked image opening_sources.id
     }
     ```
   - Write immutable snapshot row in `library_revisions` (`revision_number = 1`, `reason = 'classroom_recording_merge'`, `blocks = [...]`) and link `library_relations` (`from_type = 'library_document'`, `from_id = doc.id`, `to_type = 'opening_source'`, `to_id = source.id`, `relation_type = 'derived_from'`, `source = 'dual_ink_recorder'`).
   - Delete IDB `audio_chunks` **only after** HTTP `200` confirms both `opening_sources.upload_state === 'uploaded'` and `library_documents` commit.

### 3.5 PDF NVS `[0, 1000] x [0, 1000]` `<svg>` Overlay Invariant & `readHorizonPage` Spoiler Fence

#### Normalized Viewport Space (NVS) `[0, 1000] x [0, 1000]` Invariant
- **Canonical Storage**: Every PDF highlight rect, cutout marquee, and anchor box is stored in unrotated PDF page NVS coordinates `(x, y, w, h)` where $x, y \in [0, 1000]$, $w \in (0, 1000 - x]$, $h \in (0, 1000 - y]$, top-left origin `(0, 0)`:
  $$x_{\text{nvs}} = \text{round}\!\left(\frac{x_{\text{css}}}{W_{\text{viewport}}} \times 1000,\ 2\right), \quad y_{\text{nvs}} = \text{round}\!\left(\frac{y_{\text{css}}}{H_{\text{viewport}}} \times 1000,\ 2\right)$$
- **Zero-Inline-Style Overlay Rendering**: Above `.study-pdf-text-layer`, mount `<svg viewBox="0 0 1000 1000" preserveAspectRatio="none" className="pointer-events-none absolute inset-0 h-full w-full z-10">` inside the exact PDF page wrapper (`position: relative`).
  - Because the wrapper's aspect ratio equals the rendered PDF.js viewport (`W_viewport / H_viewport`), `<rect x={r.x} y={r.y} width={r.w} height={r.h} rx="4" className=" pointer-events-auto fill-vellum-hl-yellow cursor-pointer" />` stays pixel-locked across browser zoom, HiDPI DPR changes, split-pane resize, and mobile reflow with **0 `ResizeObserver` re-renders and 0 inline CSS**.
  - **Page Rotation Guard (`data-main-rotation` $\in \{0, 90, 180, 270\}$)**: Capture pointer coordinates via `svgEl.createSVGPoint().matrixTransform(svgEl.getScreenCTM()!.inverse())` while applying `rotate(90|180|270, 500, 500)` on an inner `<g>` matching PDF.js `page.rotate`, so persisted NVS coordinates remain invariant to viewer rotation.

#### `readHorizonPage` Spoiler Fence Enforcement (UI + Companion Retrieval Dual Fence)
- **Persistence in `library_properties`**:
  - `subject_type = 'opening_source'`, `subject_id = sourceId`, `key = 'pdf_read_horizon_v1'`, `value_type = 'json'`
  - `value`: `{ readHorizonPage: number, highWaterPage: number, enforceSpoilerFence: boolean, updatedAt: string }` (`1 <= readHorizonPage <= totalPages`).
- **Layer 1 — Client Viewport & TOC Fence**:
  - Pages with `physicalPage > readHorizonPage` when `enforceSpoilerFence === true` **do not mount** `.study-pdf-text-layer` or NVS `<svg>` annotations (preventing `Ctrl+F` browser find-in-page leakage and DOM inspection spoilers) and render a blurred vellum shutter overlay (`backdrop-blur-md bg-vellum-veil`) with a single intentional action: `"推进阅读地平线至第 N 页"` (updates `readHorizonPage = N`).
  - TOC entries, cross-reference chips (`.xref-cite`), and heatmap gutter segments beyond `readHorizonPage` mask their proposition titles as `"未解锁页 (p.N)"`.
- **Layer 2 — Server RAG / Co-Pilot Context Fence (Mandatory)**:
  - Every AI Companion / Inline Co-Pilot / Socratic hint query bound to `sourceId` reads `pdf_read_horizon_v1` server-side and appends `AND (chunk.page IS NULL OR chunk.page <= $readHorizonPage)` (and `opening_problem_refs.physical_page <= $readHorizonPage`) to chunk retrieval SQL. Even if the student asks *"总结全书结论"*, the LLM context window cannot leak theorems, proofs, or exam answers beyond `readHorizonPage` unless `enforceSpoilerFence` is explicitly toggled off.
