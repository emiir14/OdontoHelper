-- OdontoHelper · índices de rendimiento y metadata de esquema
-- Evita full table scans en D1 a medida que crecen transcripciones y actividad.

CREATE TABLE IF NOT EXISTS app_meta (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_segments_ws
  ON transcript_segments(workspace_id, start_sec);

CREATE INDEX IF NOT EXISTS idx_activity_logs_ws
  ON activity_logs(workspace_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_glossary_ws
  ON glossary_entries(workspace_id, created_at);
