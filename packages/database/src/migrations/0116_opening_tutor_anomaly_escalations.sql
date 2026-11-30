-- Wave A-4a: Two-Stage Wheel-Spinning Micro-Probe & Tutor Anomaly Escalation Desk.
-- Stores de-identified operational escalation state scoped to workspace, course, and learner.
CREATE TABLE opening_tutor_anomaly_escalations (
  id uuid PRIMARY KEY,
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  course_id uuid NOT NULL,
  learner_user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  target_key text NOT NULL CHECK (btrim(target_key) <> '' AND char_length(target_key) <= 160),
  target_label text NOT NULL CHECK (btrim(target_label) <> '' AND char_length(target_label) <= 240),
  dedupe_key text NOT NULL CHECK (btrim(dedupe_key) <> '' AND char_length(dedupe_key) <= 200),
  status text NOT NULL CHECK (status IN ('pending_probe', 'escalated', 'acknowledged', 'resolved', 'dismissed')),
  category text NOT NULL CHECK (category IN ('prerequisite_gap', 'prompt_misread', 'cognitive_overload', 'compound_stall')),
  stage smallint NOT NULL CHECK (stage IN (1, 2)),
  consecutive_failures integer NOT NULL CHECK (consecutive_failures >= 1),
  active_dwell_ms integer NOT NULL DEFAULT 0 CHECK (active_dwell_ms >= 0),
  hint_escalations integer NOT NULL DEFAULT 0 CHECK (hint_escalations >= 0),
  probe_prompt text NOT NULL CHECK (btrim(probe_prompt) <> '' AND char_length(probe_prompt) <= 500),
  probe_choice text CHECK (
    probe_choice IS NULL
    OR probe_choice IN ('prerequisite_gap', 'prompt_misread', 'cognitive_overload', 'still_blocked', 'self_resolved')
  ),
  escalation_trigger text CHECK (
    escalation_trigger IS NULL
    OR escalation_trigger IN ('probe_confirmed_blocker', 'post_probe_repeated_failure')
  ),
  redacted_summary text NOT NULL CHECK (char_length(redacted_summary) <= 1000),
  recommended_action text NOT NULL CHECK (btrim(recommended_action) <> '' AND char_length(recommended_action) <= 500),
  signals_json jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(signals_json) = 'object'),
  resolution_note text CHECK (resolution_note IS NULL OR char_length(resolution_note) <= 500),
  source_ids uuid[] NOT NULL DEFAULT '{}',
  privacy_epoch integer NOT NULL DEFAULT 0 CHECK (privacy_epoch >= 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  probe_answered_at timestamptz,
  escalated_at timestamptz,
  acknowledged_at timestamptz,
  resolved_at timestamptz,
  dismissed_at timestamptz,
  CONSTRAINT opening_tutor_anomaly_escalations_workspace_owner_fk
    FOREIGN KEY (workspace_id, learner_user_id)
    REFERENCES workspaces(id, owner_user_id) ON DELETE CASCADE,
  CONSTRAINT opening_tutor_anomaly_escalations_course_fk
    FOREIGN KEY (workspace_id, course_id)
    REFERENCES courses(workspace_id, id) ON DELETE CASCADE,
  CONSTRAINT opening_tutor_anomaly_escalations_dedupe_uidx
    UNIQUE (workspace_id, course_id, learner_user_id, privacy_epoch, dedupe_key),
  CONSTRAINT opening_tutor_anomaly_escalations_stage_trigger_chk
    CHECK ((stage = 1 AND escalation_trigger IS NULL) OR (stage = 2 AND escalation_trigger IS NOT NULL)),
  CONSTRAINT opening_tutor_anomaly_escalations_probe_choice_chk
    CHECK ((probe_choice IS NULL AND probe_answered_at IS NULL) OR (probe_choice IS NOT NULL AND probe_answered_at IS NOT NULL)),
  CONSTRAINT opening_tutor_anomaly_escalations_lifecycle_chk
    CHECK (
      (status = 'pending_probe' AND stage = 1 AND escalated_at IS NULL AND acknowledged_at IS NULL AND resolved_at IS NULL AND dismissed_at IS NULL)
      OR (status = 'escalated' AND stage = 2 AND escalated_at IS NOT NULL AND acknowledged_at IS NULL AND resolved_at IS NULL AND dismissed_at IS NULL)
      OR (status = 'acknowledged' AND stage = 2 AND escalated_at IS NOT NULL AND acknowledged_at IS NOT NULL AND resolved_at IS NULL AND dismissed_at IS NULL)
      OR (status = 'resolved' AND resolved_at IS NOT NULL AND dismissed_at IS NULL)
      OR (status = 'dismissed' AND dismissed_at IS NOT NULL AND resolved_at IS NULL)
    )
);

-- At most one active episode per learning target in a course; resolved/dismissed episodes allow future detections.
CREATE UNIQUE INDEX opening_tutor_anomaly_escalations_active_target_uidx
  ON opening_tutor_anomaly_escalations (workspace_id, course_id, learner_user_id, target_key)
  WHERE status IN ('pending_probe', 'escalated', 'acknowledged');

CREATE INDEX opening_tutor_anomaly_escalations_course_queue_idx
  ON opening_tutor_anomaly_escalations (workspace_id, learner_user_id, course_id, updated_at DESC, id DESC);

-- Rollback: disable /api/opening/courses/[id]/escalations and UI entrypoints first while retaining
-- opening_tutor_anomaly_escalations and schema_migrations (older migration runners reject unknown history).
-- If schema retirement is explicitly approved after stopping writers, DROP INDEXES and
-- DROP TABLE opening_tutor_anomaly_escalations via an approved forward/registry procedure.
