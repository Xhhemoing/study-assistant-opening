CREATE TABLE agent_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  conversation_id uuid NOT NULL,
  source_turn_id uuid NOT NULL UNIQUE REFERENCES opening_turns(id) ON DELETE CASCADE,
  course_id uuid REFERENCES courses(id) ON DELETE SET NULL,
  revision integer NOT NULL DEFAULT 1 CHECK (revision >= 1),
  status text NOT NULL DEFAULT 'queued' CHECK (status IN
    ('queued','running','completed','partial_failed','failed','cancelled','outcome_unknown')),
  goal_summary text NOT NULL CHECK (btrim(goal_summary) <> '' AND char_length(goal_summary) <= 2000),
  steer_instruction text CHECK (btrim(steer_instruction) <> '' AND char_length(steer_instruction) <= 2000),
  parent_interaction_id text CHECK (btrim(parent_interaction_id) <> '' AND char_length(parent_interaction_id) <= 200),
  context_json jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(context_json) = 'object'),
  privacy_epoch integer NOT NULL DEFAULT 0 CHECK (privacy_epoch >= 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (workspace_id, id),
  FOREIGN KEY (workspace_id, user_id) REFERENCES workspaces(id, owner_user_id) ON DELETE CASCADE,
  FOREIGN KEY (workspace_id, conversation_id) REFERENCES opening_conversations(workspace_id, id) ON DELETE CASCADE
);
CREATE INDEX agent_runs_conversation_updated_idx
  ON agent_runs (workspace_id, user_id, conversation_id, updated_at DESC, id DESC);

ALTER TABLE opening_jobs
  ADD COLUMN run_id uuid,
  ADD COLUMN run_revision integer CHECK (run_revision IS NULL OR run_revision >= 1),
  ADD CONSTRAINT opening_jobs_run_pair_check CHECK ((run_id IS NULL) = (run_revision IS NULL)),
  ADD CONSTRAINT opening_jobs_agent_run_fk FOREIGN KEY (workspace_id, run_id)
    REFERENCES agent_runs(workspace_id, id) ON DELETE CASCADE,
  DROP CONSTRAINT opening_jobs_kind_check,
  ADD CONSTRAINT opening_jobs_kind_check CHECK (kind IN (
    'parse','tutor','retest','remind','build-course-knowledge','parse-media','extract-study-actions',
    'compile-teaching-unit','index-source','tutor-metadata','recognize-photo-question','grade-observation','agent-step')),
  ADD CONSTRAINT opening_jobs_agent_step_payload_check CHECK (kind <> 'agent-step' OR (
    run_id IS NOT NULL AND run_revision IS NOT NULL AND jsonb_typeof(payload) = 'object'
    AND jsonb_typeof(payload->'stepKey') = 'string'
    AND btrim(COALESCE(payload->>'stepKey','')) <> '' AND char_length(payload->>'stepKey') <= 120));
CREATE UNIQUE INDEX opening_jobs_agent_run_step_uidx ON opening_jobs (run_id, run_revision, (payload->>'stepKey'))
  WHERE run_id IS NOT NULL;
CREATE INDEX opening_jobs_agent_run_lookup_idx ON opening_jobs (workspace_id, run_id, run_revision, created_at ASC, id ASC)
  WHERE run_id IS NOT NULL;

-- Rollback: stop run creation, steering, enqueue and agent-step consumers. Drain in-flight
-- transactions and reconcile unknown outcomes before resuming any execution. Keep the
-- migration registry, run rows, linked jobs, outbox and both nullable columns intact.
-- Roll back the application with agent-step dispatch disabled; older consumers must
-- never claim pending agent steps. Retain the expanded kind constraint and resume
-- delivery only with a compatible worker. No down migration or replay is needed.
