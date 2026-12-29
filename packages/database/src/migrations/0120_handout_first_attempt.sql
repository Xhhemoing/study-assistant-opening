-- Keep the first response distinct from a corrected retry. Existing plans are practice only.
ALTER TABLE opening_handout_retests
  ADD COLUMN condition_key text,
  ADD COLUMN source_assisted boolean,
  ADD COLUMN first_result text CHECK (first_result IN ('independent', 'missed', 'assisted', 'practice')),
  ADD COLUMN first_at timestamptz,
  ADD CONSTRAINT handout_first_result_consistent CHECK (
    (condition_key IS NULL) = (source_assisted IS NULL) AND
    (first_result IS NULL) = (first_at IS NULL) AND
    (first_at IS NULL OR (condition_key IS NOT NULL AND first_at >= due_at))
  );
CREATE INDEX opening_handout_retests_condition ON opening_handout_retests
  (workspace_id, owner_user_id, condition_key) WHERE condition_key IS NOT NULL;
