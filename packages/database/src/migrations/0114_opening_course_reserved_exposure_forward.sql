-- Ordinary edits are not deletion gaps in the question-source and issuance ledger.
-- Existing invalidations remain sticky. There is no historical backfill.
DROP TRIGGER opening_course_question_history_invalidate ON library_revisions;
DROP TRIGGER opening_course_question_history_invalidate ON library_blocks;
DROP TRIGGER opening_course_question_history_invalidate ON cards;
DROP TRIGGER opening_course_question_history_invalidate ON opening_teaching_activities;
DROP TRIGGER opening_course_question_history_invalidate ON opening_learning_observations;
DROP TRIGGER opening_course_question_history_invalidate ON opening_turns;

ALTER TABLE opening_course_reserved_questions
  ADD COLUMN reservation_demand jsonb CHECK (reservation_demand IS NULL OR reserved_at IS NOT NULL),
  ADD COLUMN pre_issue_history_revision bigint CHECK (pre_issue_history_revision IS NULL OR
    (issued_at IS NOT NULL AND pre_issue_history_revision >= 0 AND reservation_demand IS NOT NULL));

-- Each receipt is set only at its own transition. Legacy issued rows retain NULL.
CREATE OR REPLACE FUNCTION opening_reserved_question_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE mutable_columns text[] := ARRAY['state','reservation_key','reserved_activity_id','reserved_at',
  'issued_item_version_id','issued_at','revoked_at'];
BEGIN
  IF OLD.state='available' AND NEW.state='reserved' AND OLD.reservation_demand IS NULL THEN
    mutable_columns := array_append(mutable_columns,'reservation_demand');
  END IF;
  IF OLD.state='reserved' AND NEW.state='issued' AND OLD.pre_issue_history_revision IS NULL THEN
    mutable_columns := array_append(mutable_columns,'pre_issue_history_revision');
  END IF;
  IF (to_jsonb(NEW) - mutable_columns) IS DISTINCT FROM (to_jsonb(OLD) - mutable_columns) THEN
    RAISE EXCEPTION 'reserved question content is immutable' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END $$;

-- Retain removed arithmetic even if it disappeared between scans. The private
-- ledger receives arithmetic inputs for the existing parser, never note prose.
-- These appends do not acquire the history or coverage write locks.
CREATE FUNCTION opening_removed_question_inputs(body jsonb) RETURNS jsonb LANGUAGE plpgsql IMMUTABLE AS $$
DECLARE entry record; value_text text COLLATE "C"; expression text; inputs jsonb := '[]';
  -- ECMAScript whitespace and word boundaries are independent of the database locale.
  whitespace constant text := U&'\0009\000A\000B\000C\000D\0020\00A0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\2028\2029\202F\205F\3000\FEFF';
  space_pattern constant text := '[' || whitespace || ']';
  example_prefix constant text := '^(example|hint|例题|例|示例|提示)' || space_pattern || '*[:：]' || space_pattern || '*';
  arithmetic_prefix constant text := '^(计算|求值|(calculate|evaluate)(?![A-Za-z0-9_]))' || space_pattern || '*[:：]?' || space_pattern || '*';
  unresolved_pattern constant text := '[+*/×÷·−=$^<>≤≥{}\\]'
    || '|[0-9]' || space_pattern || '*x(?=' || space_pattern || '|[0-9]|[^A-Za-z0-9_]|$)'
    || '|(^|[^A-Za-z0-9_])x' || space_pattern || '*[0-9]'
    || '|[0-9]' || space_pattern || '*-|-' || space_pattern || '*[0-9]|[a-z]' || space_pattern || '*-' || space_pattern || '*[a-z]'
    || '|[0-9].*[()]|[()].*[0-9]|未解|未知|截断|未完成|图中|见图|条件|truncated|unsolved|unknown|pending|streaming|figure|diagram';
BEGIN
  CASE jsonb_typeof(body)
  WHEN 'array' THEN
    FOR entry IN SELECT elem FROM jsonb_array_elements(body) AS a(elem) LOOP
      inputs := inputs || opening_removed_question_inputs(entry.elem);
    END LOOP;
  WHEN 'object' THEN
    FOR entry IN SELECT * FROM jsonb_each(body) LOOP
      IF (entry.key ~* 'image|figure|vector|drawing|photo|attachment' AND entry.value NOT IN ('null','""','[]'))
        OR (entry.key='status' AND entry.value IN ('"outcome_unknown"','"pending"','"streaming"')) THEN
        RETURN '[null]'::jsonb;
      END IF;
      inputs := inputs || opening_removed_question_inputs(entry.value);
    END LOOP;
  WHEN 'string' THEN
    value_text := btrim(body #>> '{}', whitespace);
    IF value_text ~* '^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$'
      OR value_text ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9:.]+(Z|[+-][0-9]{2}:[0-9]{2})$' THEN RETURN inputs; END IF;
    expression := regexp_replace(value_text, example_prefix, '', 'i');
    expression := regexp_replace(expression, arithmetic_prefix, '', 'i');
    expression := regexp_replace(expression, '([0-9])' || space_pattern || '*[xX]' || space_pattern || '*(?=[0-9])', '\1*', 'g');
    IF expression ~ '[0-9]' AND length(value_text)<=400 AND
      (value_text !~* example_prefix AND value_text !~* arithmetic_prefix OR expression ~ '[+*/×÷·−-]|\\(dfrac|tfrac|frac|times|div)') AND
      translate(regexp_replace(expression, '\\(dfrac|tfrac|frac|times|div)', '', 'g'),
        $math$0123456789.()+*/-×÷·−=$?？。{}\[]$math$ || whitespace, '') = '' THEN
      inputs := jsonb_build_array(expression);
    ELSIF value_text ~* unresolved_pattern
      OR value_text ~* example_prefix OR value_text ~* arithmetic_prefix THEN
      RETURN '[null]'::jsonb;
    END IF;
  ELSE NULL;
  END CASE;
  RETURN inputs;
END $$;

CREATE FUNCTION opening_capture_removed_question() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE old_body jsonb; new_body jsonb; inputs jsonb; owner_id uuid;
  whitespace constant text := U&'\0009\000A\000B\000C\000D\0020\00A0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\2028\2029\202F\205F\3000\FEFF';
BEGIN
  SELECT jsonb_object_agg(key,value) INTO old_body FROM jsonb_each(to_jsonb(OLD)) WHERE key=ANY(TG_ARGV);
  IF TG_OP='UPDATE' THEN
    SELECT jsonb_object_agg(key,value) INTO new_body FROM jsonb_each(to_jsonb(NEW)) WHERE key=ANY(TG_ARGV);
    IF old_body IS NOT DISTINCT FROM new_body THEN RETURN NEW; END IF;
    -- In-flight tutor status alone is live. Completing a blank draft leaves
    -- the final body available to scans without discarding earlier evidence.
    IF TG_TABLE_NAME='opening_turns' AND old_body->>'status' IN ('pending','streaming') THEN
      IF new_body->>'status' IN ('pending','streaming') AND old_body-'status'=new_body-'status' THEN
        RETURN NEW;
      END IF;
      IF new_body->>'status'='complete' AND btrim(COALESCE(new_body->>'text',''), whitespace) <> ''
        AND (btrim(COALESCE(old_body->>'text',''), whitespace) = '' OR old_body->'text'=new_body->'text')
        AND (old_body->'help_input_snapshot' IN ('null','{}','[]') OR old_body->'help_input_snapshot'=new_body->'help_input_snapshot') THEN
        RETURN NEW;
      END IF;
    END IF;
  END IF;
  inputs := opening_removed_question_inputs(old_body);
  IF inputs <> '[]' THEN
    SELECT owner_user_id INTO owner_id FROM workspaces WHERE id=OLD.workspace_id;
    IF FOUND THEN
      INSERT INTO opening_course_question_exposures(id,workspace_id,owner_user_id,surface_key,kind,exact_content,source_versions,history_revision)
        VALUES(gen_random_uuid(),OLD.workspace_id,owner_id,'removed:'||gen_random_uuid(),'teaching',
          jsonb_build_object('removedArithmeticInputs',inputs),'{}',
          COALESCE((SELECT revision FROM opening_workspace_history_revisions WHERE workspace_id=OLD.workspace_id AND owner_user_id=owner_id),0));
    END IF;
  END IF;
  RETURN NULL;
END $$;
CREATE TRIGGER opening_capture_removed_question AFTER UPDATE OF content OR DELETE ON library_blocks
  FOR EACH ROW EXECUTE FUNCTION opening_capture_removed_question('content');
CREATE TRIGGER opening_capture_removed_question AFTER UPDATE OR DELETE ON cards
  FOR EACH ROW EXECUTE FUNCTION opening_capture_removed_question('front','back','tags','skill_label');
CREATE TRIGGER opening_capture_removed_question AFTER UPDATE OF checkpoint_json OR DELETE ON opening_teaching_activities
  FOR EACH ROW EXECUTE FUNCTION opening_capture_removed_question('checkpoint_json');
CREATE TRIGGER opening_capture_removed_question AFTER UPDATE OF answer OR DELETE ON opening_learning_observations
  FOR EACH ROW EXECUTE FUNCTION opening_capture_removed_question('answer');
CREATE TRIGGER opening_capture_removed_question AFTER UPDATE OF text,help_input_snapshot,status OR DELETE ON opening_turns
  FOR EACH ROW EXECUTE FUNCTION opening_capture_removed_question('text','help_input_snapshot','status');
