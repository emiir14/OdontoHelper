-- Conexión OAuth de Google Calendar por usuario/workspace.
-- El refresh token se guarda cifrado con AES-GCM (clave en GOOGLE_TOKEN_KEY).
CREATE TABLE IF NOT EXISTS google_calendar_connections (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  google_email TEXT,
  refresh_token_cipher TEXT NOT NULL,
  scopes TEXT NOT NULL,
  connected_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  UNIQUE(workspace_id, user_id)
);

-- Estados OAuth de un solo uso (PKCE + redirect_uri) entre /start y /callback.
CREATE TABLE IF NOT EXISTS google_oauth_states (
  state_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  workspace_id TEXT NOT NULL,
  code_verifier TEXT NOT NULL,
  redirect_uri TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  used_at INTEGER,
  created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_google_oauth_states_expires
  ON google_oauth_states(expires_at);
