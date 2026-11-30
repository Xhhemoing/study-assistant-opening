ALTER TABLE opening_sources
  ADD COLUMN processing_policy text NOT NULL DEFAULT 'regional_cloud'
    CHECK (processing_policy IN ('read_only', 'local_only', 'regional_cloud')),
  ADD COLUMN policy_revision bigint NOT NULL DEFAULT 0
    CHECK (policy_revision BETWEEN 0 AND 9007199254740991),
  ADD COLUMN processing_region text
    CHECK (length(processing_region) <= 64 AND processing_region ~ '^[a-z0-9]+(-[a-z0-9]+)*$');

-- Distinguish a policy-managed external-model exclusion from a legacy privacy
-- exclusion. An independent exclusion must never grant local inference.
ALTER TABLE opening_privacy_exclusions
  ADD COLUMN source_policy_managed boolean NOT NULL DEFAULT false;

UPDATE opening_sources s SET processing_policy = 'read_only'
WHERE EXISTS (SELECT 1 FROM opening_privacy_exclusions e
  WHERE e.workspace_id = s.workspace_id AND e.source_id = s.id);

-- Identify derived publications before removing the evidence used to classify them.
WITH derived_sources AS (
  SELECT s.id FROM opening_sources s
  WHERE s.processing_policy = 'read_only' AND (
    EXISTS (SELECT 1 FROM opening_source_visual_recognitions v WHERE v.source_id = s.id)
    OR EXISTS (SELECT 1 FROM opening_jobs j WHERE j.workspace_id = s.workspace_id
      AND lower(j.payload->>'sourceId') = s.id::text AND j.kind = 'parse-media'
      AND j.payload->>'receiptKind' = 'transcribe-chunk')
    OR EXISTS (SELECT 1 FROM opening_source_chunks c WHERE c.source_id = s.id AND (
      ((s.mime LIKE 'audio/%' OR s.mime LIKE 'video/%') AND c.start_ms IS NOT NULL
        AND c.image_object_key IS NULL AND c.text NOT LIKE '[no audio track; transcription skipped%')
      OR ((s.mime = 'application/pdf' OR s.mime LIKE 'image/%')
        AND (position('[视觉转写与描述]' in c.text) > 0 OR (c.image_object_key IS NOT NULL
          AND btrim(c.text) <> '' AND c.text !~ '^\[(原生提取|本地提取（可能含OCR）)\]')))
    ))
  )
), withdrawn AS (
  DELETE FROM opening_source_chunks c USING derived_sources d WHERE c.source_id = d.id
)
UPDATE opening_sources s SET parse_state = 'failed', error = '{"code":"PARSE_POLICY_CHANGED","message":"资料授权已变化，可重新提取原生文本。","retryable":true}'::jsonb
FROM derived_sources d WHERE s.id = d.id AND s.upload_state = 'uploaded';

DELETE FROM opening_source_visual_recognitions v USING opening_sources s
WHERE v.source_id = s.id AND s.processing_policy = 'read_only';

DELETE FROM opening_pdf_parse_segments p USING opening_sources s
WHERE p.source_id = s.id AND s.processing_policy = 'read_only';

DELETE FROM opening_jobs j USING opening_sources s
WHERE j.workspace_id = s.workspace_id AND lower(j.payload->>'sourceId') = s.id::text
  AND j.kind = 'parse-media' AND j.payload->>'receiptKind' = 'transcribe-chunk'
  AND s.processing_policy = 'read_only';

DELETE FROM opening_source_embeddings e USING opening_sources s
WHERE e.source_id = s.id AND s.processing_policy = 'read_only';
