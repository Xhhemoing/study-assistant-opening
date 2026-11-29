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

DELETE FROM opening_source_visual_recognitions v USING opening_sources s
WHERE v.source_id = s.id AND s.processing_policy = 'read_only';

DELETE FROM opening_pdf_parse_segments p USING opening_sources s
WHERE p.source_id = s.id AND s.processing_policy = 'read_only';

DELETE FROM opening_jobs j USING opening_sources s
WHERE j.workspace_id = s.workspace_id AND j.payload->>'sourceId' = s.id::text
  AND j.kind = 'parse-media' AND j.payload->>'receiptKind' = 'transcribe-chunk'
  AND s.processing_policy = 'read_only';

-- Old parse publications do not distinguish deterministic and model-derived
-- text. Withdraw the mixed publication while keeping the original available.
DELETE FROM opening_source_chunks c USING opening_sources s
WHERE c.source_id = s.id AND s.processing_policy = 'read_only'
  AND (s.mime = 'application/pdf' OR s.mime LIKE 'image/%'
    OR s.mime LIKE 'audio/%' OR s.mime LIKE 'video/%');

UPDATE opening_sources SET parse_state = 'failed', error = '{"code":"PARSE_POLICY_CHANGED","message":"资料授权已变化，可重新提取原生文本。","retryable":true}'::jsonb
WHERE processing_policy = 'read_only' AND upload_state = 'uploaded'
  AND (mime = 'application/pdf' OR mime LIKE 'image/%' OR mime LIKE 'audio/%' OR mime LIKE 'video/%');
