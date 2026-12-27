CREATE TABLE opening_conversation_canvases (
  workspace_id uuid NOT NULL,
  conversation_id uuid NOT NULL,
  revision integer NOT NULL CHECK (revision > 0),
  sheet jsonb NOT NULL CHECK (jsonb_typeof(sheet) = 'object'),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (workspace_id, conversation_id),
  FOREIGN KEY (workspace_id, conversation_id)
    REFERENCES opening_conversations(workspace_id, id) ON DELETE CASCADE
);
