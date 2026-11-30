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

ALTER TABLE opening_source_chunks ADD COLUMN native_extraction boolean NOT NULL DEFAULT false;

UPDATE opening_sources s SET processing_policy = 'read_only'
WHERE EXISTS (SELECT 1 FROM opening_privacy_exclusions e
  WHERE e.workspace_id = s.workspace_id AND e.source_id = s.id);

-- Existing PDF and media chunks have no trustworthy provenance.
WITH withdrawn AS (
  DELETE FROM opening_source_chunks c USING opening_sources s
  WHERE s.id=c.source_id AND s.processing_policy='read_only'
    AND (s.mime='application/pdf' OR s.mime LIKE 'audio/%' OR s.mime LIKE 'video/%'
      OR (s.mime LIKE 'image/%' AND c.text <> ''))
  RETURNING s.id,s.workspace_id,c.image_object_key
), cleanup AS (
  INSERT INTO opening_jobs(workspace_id,owner_user_id,key,kind,payload,state)
  SELECT DISTINCT d.workspace_id,w.owner_user_id,d.image_object_key,'parse-media',
    jsonb_build_object('sourceId', d.id, 'receiptKind', 'keyframe-cleanup'),'succeeded'
  FROM withdrawn d JOIN workspaces w ON w.id=d.workspace_id
  WHERE lower(d.image_object_key) ~ ('^opening/sources/' || d.id::text || '/v[0-9]+/frames/[0-9]+[.]png$')
  ON CONFLICT(workspace_id,key) DO UPDATE SET payload=EXCLUDED.payload, updated_at=now()
)
UPDATE opening_sources s SET parse_state = 'failed', error = '{"code":"PARSE_POLICY_CHANGED","message":"资料授权已变化，可重新提取原生文本。","retryable":true}'::jsonb
WHERE s.upload_state='uploaded' AND EXISTS (SELECT 1 FROM withdrawn d WHERE d.id=s.id);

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
