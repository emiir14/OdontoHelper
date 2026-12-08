-- OdontoHelper Cloudflare D1 Multi-Tenant Schema

CREATE TABLE IF NOT EXISTS workspaces (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  slug TEXT NOT NULL,
  owner_user_id TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  username TEXT UNIQUE,
  password_hash TEXT NOT NULL,
  full_name TEXT NOT NULL,
  default_workspace_id TEXT NOT NULL,
  founding_slot INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS workspace_members (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'owner',
  created_at INTEGER NOT NULL,
  UNIQUE(workspace_id, user_id)
);

CREATE TABLE IF NOT EXISTS auth_sessions (
  id TEXT PRIMARY KEY,
  token_hash TEXT NOT NULL UNIQUE,
  user_id TEXT NOT NULL,
  workspace_id TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS settings (
  workspace_id TEXT PRIMARY KEY,
  theme TEXT NOT NULL DEFAULT 'system',
  transcription_mode TEXT NOT NULL DEFAULT 'dental',
  currency_display TEXT NOT NULL DEFAULT 'UYU',
  show_currency_code INTEGER NOT NULL DEFAULT 0,
  noise_suppression INTEGER NOT NULL DEFAULT 1,
  selected_audio_device_id TEXT,
  require_consent INTEGER NOT NULL DEFAULT 1,
  auto_transcribe INTEGER NOT NULL DEFAULT 1,
  sample_rate INTEGER NOT NULL DEFAULT 16000,
  active_professional_id TEXT,
  onboarding_completed INTEGER NOT NULL DEFAULT 1,
  calendar_feed_token TEXT,
  audio_cloud_tier TEXT NOT NULL DEFAULT 'free',
  audio_cloud_auto_sync INTEGER NOT NULL DEFAULT 0,
  usd_exchange_rate REAL NOT NULL DEFAULT 42,
  catalog_seeded INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS glossary_entries (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL,
  incorrect TEXT NOT NULL,
  correct TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS patients (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL,
  full_name TEXT NOT NULL,
  dni TEXT,
  birth_date TEXT,
  age TEXT,
  gender TEXT,
  phone TEXT,
  secondary_phone TEXT,
  email TEXT,
  address TEXT,
  group_tag TEXT,
  photo_data_url TEXT,
  insurance_provider TEXT,
  insurance_number TEXT,
  document_type TEXT,
  occupation TEXT,
  marital_status TEXT,
  emergency_contact_name TEXT,
  emergency_contact_phone TEXT,
  allergies TEXT,
  medical_history TEXT,
  chief_complaint TEXT,
  notes TEXT,
  next_control_date TEXT,
  next_control_note TEXT,
  anamnesis_json TEXT NOT NULL DEFAULT '{}',
  physical_exam_json TEXT NOT NULL DEFAULT '{}',
  source_session_id TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  deleted_at INTEGER
);

CREATE TABLE IF NOT EXISTS providers (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL,
  name TEXT NOT NULL,
  category TEXT NOT NULL,
  contact_name TEXT,
  tax_id TEXT,
  phone TEXT,
  email TEXT,
  address TEXT,
  specialty_or_products TEXT,
  payment_terms TEXT,
  notes TEXT,
  source_session_id TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  deleted_at INTEGER
);

CREATE TABLE IF NOT EXISTS appointments (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL,
  patient_id TEXT,
  patient_name TEXT NOT NULL,
  provider_id TEXT,
  provider_name TEXT,
  professional_id TEXT,
  professional_name TEXT,
  date TEXT NOT NULL,
  start_time TEXT NOT NULL,
  duration_min INTEGER NOT NULL,
  procedure TEXT NOT NULL,
  status TEXT NOT NULL,
  notes TEXT,
  source_session_id TEXT,
  auto_captured INTEGER NOT NULL DEFAULT 0,
  google_event_id TEXT,
  google_synced_at INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  deleted_at INTEGER
);

CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL,
  title TEXT NOT NULL,
  reference TEXT,
  patient_id TEXT,
  intake_target TEXT,
  status TEXT NOT NULL,
  transcription_mode TEXT,
  duration_sec INTEGER NOT NULL DEFAULT 0,
  consent_given INTEGER NOT NULL DEFAULT 0,
  clinical_note_json TEXT,
  audio_file_name TEXT,
  recorded_device_id TEXT,
  recorded_device_label TEXT,
  audio_deleted INTEGER NOT NULL DEFAULT 0,
  audio_cloud_status TEXT,
  audio_cloud_key TEXT,
  audio_cloud_bytes INTEGER,
  audio_cloud_codec TEXT,
  audio_cloud_duration_sec INTEGER,
  error TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  deleted_at INTEGER
);

CREATE TABLE IF NOT EXISTS transcript_segments (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL,
  session_id TEXT NOT NULL,
  start_sec REAL NOT NULL,
  end_sec REAL NOT NULL,
  text TEXT NOT NULL,
  original_text TEXT,
  speaker TEXT,
  edited INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS activity_logs (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL,
  action_type TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  entity_id TEXT,
  summary TEXT NOT NULL,
  details TEXT,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS clinic_professionals (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL,
  name TEXT NOT NULL,
  specialty TEXT,
  license_number TEXT,
  role TEXT NOT NULL,
  email TEXT,
  phone TEXT,
  color TEXT NOT NULL,
  can_view_finance INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  deleted_at INTEGER
);

CREATE TABLE IF NOT EXISTS clinical_evolutions (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL,
  patient_id TEXT NOT NULL,
  date TEXT NOT NULL,
  tooth_fdi TEXT,
  procedure TEXT NOT NULL,
  description TEXT NOT NULL,
  highlight_color TEXT NOT NULL DEFAULT 'default',
  professional_id TEXT,
  professional_name TEXT,
  author_user_id TEXT,
  author_workspace_id TEXT,
  session_id TEXT,
  source_treatment_plan_id TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  deleted_at INTEGER
);

CREATE TABLE IF NOT EXISTS odontograms (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL,
  patient_id TEXT NOT NULL,
  label TEXT NOT NULL,
  dentition TEXT NOT NULL DEFAULT 'adulto',
  teeth_json TEXT NOT NULL DEFAULT '{}',
  notes TEXT,
  created_by TEXT,
  author_user_id TEXT,
  author_workspace_id TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  deleted_at INTEGER
);

CREATE TABLE IF NOT EXISTS periodontograms (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL,
  patient_id TEXT NOT NULL,
  label TEXT NOT NULL,
  sites_json TEXT NOT NULL DEFAULT '{}',
  notes TEXT,
  created_by TEXT,
  author_user_id TEXT,
  author_workspace_id TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  deleted_at INTEGER
);

CREATE TABLE IF NOT EXISTS treatment_plans (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL,
  patient_id TEXT NOT NULL,
  patient_name TEXT NOT NULL,
  title TEXT NOT NULL,
  items_json TEXT NOT NULL DEFAULT '[]',
  currency TEXT NOT NULL DEFAULT 'UYU',
  status TEXT NOT NULL,
  professional_id TEXT,
  professional_name TEXT,
  notes TEXT,
  valid_until TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  deleted_at INTEGER
);

CREATE TABLE IF NOT EXISTS financial_transactions (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL,
  date TEXT NOT NULL,
  type TEXT NOT NULL,
  concept TEXT NOT NULL,
  amount REAL NOT NULL,
  currency TEXT NOT NULL DEFAULT 'UYU',
  payment_method TEXT NOT NULL,
  patient_id TEXT,
  patient_name TEXT,
  receipt_number TEXT,
  treatment_plan_id TEXT,
  source_treatment_item_id TEXT,
  professional_id TEXT,
  professional_name TEXT,
  notes TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  deleted_at INTEGER
);

CREATE TABLE IF NOT EXISTS lab_orders (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL,
  patient_id TEXT,
  patient_name TEXT NOT NULL,
  provider_id TEXT,
  provider_name TEXT,
  work_type TEXT NOT NULL,
  tooth_fdi TEXT,
  shade TEXT,
  status TEXT NOT NULL,
  sent_date TEXT,
  due_date TEXT,
  received_date TEXT,
  cost REAL,
  currency TEXT NOT NULL DEFAULT 'UYU',
  notes TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  deleted_at INTEGER
);

CREATE TABLE IF NOT EXISTS patient_files (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL,
  patient_id TEXT NOT NULL,
  name TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  size_bytes INTEGER NOT NULL,
  category TEXT NOT NULL,
  captured_at TEXT NOT NULL,
  data_url TEXT,
  r2_key TEXT,
  notes TEXT,
  uploaded_by TEXT,
  author_user_id TEXT,
  author_workspace_id TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS patient_shares (
  id TEXT PRIMARY KEY,
  owner_workspace_id TEXT NOT NULL,
  owner_user_id TEXT,
  owner_name TEXT NOT NULL,
  owner_specialty TEXT,
  owner_license TEXT,
  patient_id TEXT NOT NULL,
  patient_name_snapshot TEXT NOT NULL,
  invite_token TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL,
  referral_note TEXT,
  recipient_workspace_id TEXT,
  recipient_user_id TEXT,
  recipient_name TEXT,
  recipient_specialty TEXT,
  recipient_license TEXT,
  commission_pct REAL NOT NULL DEFAULT 10,
  commission_cap_usd REAL NOT NULL DEFAULT 100,
  commission_earned_usd REAL NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  accepted_at INTEGER,
  revoked_at INTEGER,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS workspace_subscriptions (
  workspace_id TEXT PRIMARY KEY,
  plan_tier TEXT NOT NULL,
  billing_cycle TEXT NOT NULL,
  status TEXT NOT NULL,
  trial_starts_at INTEGER NOT NULL,
  trial_ends_at INTEGER NOT NULL,
  current_period_start INTEGER,
  current_period_end INTEGER,
  is_indefinite INTEGER NOT NULL DEFAULT 0,
  is_founding_promo INTEGER NOT NULL DEFAULT 0,
  founding_slot INTEGER,
  daily_recording_limit_sec INTEGER,
  last_payment_method TEXT NOT NULL DEFAULT 'bank_transfer',
  pending_transfer_id TEXT,
  notes TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS subscription_transfer_requests (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL,
  user_id TEXT,
  requested_tier TEXT NOT NULL,
  billing_cycle TEXT NOT NULL,
  amount_usd REAL NOT NULL,
  payer_name TEXT NOT NULL,
  bank_name TEXT NOT NULL,
  transfer_reference TEXT NOT NULL,
  notes TEXT,
  status TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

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

CREATE INDEX IF NOT EXISTS idx_auth_sessions_token ON auth_sessions(token_hash);
CREATE INDEX IF NOT EXISTS idx_patients_ws ON patients(workspace_id, deleted_at);
CREATE INDEX IF NOT EXISTS idx_providers_ws ON providers(workspace_id, deleted_at);
CREATE INDEX IF NOT EXISTS idx_appointments_ws_date ON appointments(workspace_id, deleted_at, date);
CREATE INDEX IF NOT EXISTS idx_sessions_ws ON sessions(workspace_id, deleted_at, created_at);
CREATE INDEX IF NOT EXISTS idx_segments_session ON transcript_segments(session_id, start_sec);
CREATE INDEX IF NOT EXISTS idx_evolutions_ws_pat ON clinical_evolutions(workspace_id, patient_id, deleted_at);
CREATE INDEX IF NOT EXISTS idx_evolutions_pat ON clinical_evolutions(patient_id, deleted_at);
CREATE INDEX IF NOT EXISTS idx_odontograms_ws_pat ON odontograms(workspace_id, patient_id, deleted_at);
CREATE INDEX IF NOT EXISTS idx_odontograms_pat ON odontograms(patient_id, deleted_at);
CREATE INDEX IF NOT EXISTS idx_periodontograms_ws_pat ON periodontograms(workspace_id, patient_id, deleted_at);
CREATE INDEX IF NOT EXISTS idx_periodontograms_pat ON periodontograms(patient_id, deleted_at);
CREATE INDEX IF NOT EXISTS idx_plans_ws_pat ON treatment_plans(workspace_id, patient_id, deleted_at);
CREATE INDEX IF NOT EXISTS idx_tx_ws_date ON financial_transactions(workspace_id, deleted_at, date);
CREATE INDEX IF NOT EXISTS idx_lab_ws ON lab_orders(workspace_id, deleted_at);
CREATE INDEX IF NOT EXISTS idx_files_ws_pat ON patient_files(workspace_id, patient_id);
CREATE INDEX IF NOT EXISTS idx_files_pat ON patient_files(patient_id, created_at);
CREATE INDEX IF NOT EXISTS idx_shares_owner ON patient_shares(owner_workspace_id, patient_id);
CREATE INDEX IF NOT EXISTS idx_shares_recipient ON patient_shares(recipient_workspace_id, status);
CREATE INDEX IF NOT EXISTS idx_shares_patient_rec ON patient_shares(patient_id, recipient_workspace_id, status);
CREATE INDEX IF NOT EXISTS idx_settings_feed_token ON settings(calendar_feed_token);
CREATE INDEX IF NOT EXISTS idx_treatment_catalog_ws ON treatment_catalog(workspace_id, deleted_at, name);
CREATE UNIQUE INDEX IF NOT EXISTS idx_referral_commissions_source ON referral_commissions(share_id, source_type, source_id);
CREATE INDEX IF NOT EXISTS idx_referral_commissions_owner ON referral_commissions(owner_workspace_id, created_at);
CREATE INDEX IF NOT EXISTS idx_referral_commissions_recipient ON referral_commissions(recipient_workspace_id, created_at);
