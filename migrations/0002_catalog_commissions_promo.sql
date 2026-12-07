-- OdontoHelper Migration 0002: Treatment Catalog, Delegation Commissions, Founding 5 Promo & Daily Recording Quota

ALTER TABLE users ADD COLUMN founding_slot INTEGER;

ALTER TABLE settings ADD COLUMN usd_exchange_rate REAL NOT NULL DEFAULT 42;
ALTER TABLE settings ADD COLUMN catalog_seeded INTEGER NOT NULL DEFAULT 0;

ALTER TABLE patient_shares ADD COLUMN commission_pct REAL NOT NULL DEFAULT 10;
ALTER TABLE patient_shares ADD COLUMN commission_cap_usd REAL NOT NULL DEFAULT 100;
ALTER TABLE patient_shares ADD COLUMN commission_earned_usd REAL NOT NULL DEFAULT 0;

ALTER TABLE workspace_subscriptions ADD COLUMN is_founding_promo INTEGER NOT NULL DEFAULT 0;
ALTER TABLE workspace_subscriptions ADD COLUMN founding_slot INTEGER;
ALTER TABLE workspace_subscriptions ADD COLUMN daily_recording_limit_sec INTEGER;

CREATE TABLE IF NOT EXISTS treatment_catalog (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL,
  code TEXT,
  name TEXT NOT NULL,
  category TEXT,
  default_price REAL NOT NULL DEFAULT 0,
  currency TEXT NOT NULL DEFAULT 'UYU',
  default_duration_min INTEGER,
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  deleted_at INTEGER
);

CREATE TABLE IF NOT EXISTS referral_commissions (
  id TEXT PRIMARY KEY,
  share_id TEXT NOT NULL,
  patient_id TEXT NOT NULL,
  patient_name TEXT NOT NULL,
  owner_workspace_id TEXT NOT NULL,
  owner_name TEXT,
  recipient_workspace_id TEXT NOT NULL,
  recipient_name TEXT,
  source_type TEXT NOT NULL,
  source_id TEXT NOT NULL,
  treatment_concept TEXT NOT NULL,
  original_amount REAL NOT NULL,
  original_currency TEXT NOT NULL,
  exchange_rate_used REAL NOT NULL,
  usd_amount REAL NOT NULL,
  commission_pct REAL NOT NULL DEFAULT 10,
  commission_usd REAL NOT NULL,
  status TEXT NOT NULL DEFAULT 'accrued',
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS recording_usage_daily (
  workspace_id TEXT NOT NULL,
  day_key TEXT NOT NULL,
  used_seconds INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (workspace_id, day_key)
);

CREATE INDEX IF NOT EXISTS idx_treatment_catalog_ws ON treatment_catalog(workspace_id, deleted_at, name);
CREATE UNIQUE INDEX IF NOT EXISTS idx_referral_commissions_source ON referral_commissions(share_id, source_type, source_id);
CREATE INDEX IF NOT EXISTS idx_referral_commissions_owner ON referral_commissions(owner_workspace_id, created_at);
CREATE INDEX IF NOT EXISTS idx_referral_commissions_recipient ON referral_commissions(recipient_workspace_id, created_at);
