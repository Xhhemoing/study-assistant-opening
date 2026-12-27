CREATE TABLE opening_handout_retests (
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  owner_user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  pack_id text NOT NULL CHECK (length(pack_id) BETWEEN 1 AND 80),
  item_id text NOT NULL CHECK (length(item_id) BETWEEN 1 AND 32),
  title text NOT NULL CHECK (length(title) BETWEEN 1 AND 160),
  due_at timestamptz NOT NULL,
  vault_token text,
  state text NOT NULL DEFAULT 'ready' CHECK (state IN ('ready', 'assisted', 'retry', 'complete')),
  PRIMARY KEY (workspace_id, owner_user_id, pack_id, item_id),
  CHECK ((state = 'complete') = (vault_token IS NULL))
);
