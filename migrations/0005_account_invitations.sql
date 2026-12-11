-- Alta de cuentas por invitación.
-- El token se guarda hasheado (SHA-256); el link con el token en claro solo se muestra una vez.

CREATE TABLE IF NOT EXISTS account_invitations (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL,
  full_name TEXT,
  token_hash TEXT NOT NULL UNIQUE,
  intended_plan TEXT,
  intended_cycle TEXT,
  expires_at INTEGER NOT NULL,
  used_at INTEGER,
  created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_account_invitations_email
  ON account_invitations(email);
