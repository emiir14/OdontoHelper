-- Protección de la base de datos ante respaldos completos repetidos.
-- 1) Límite de frecuencia por consultorio para exportaciones masivas.
-- 2) Versión barata de transcripciones para responder ETag/304 sin releer
--    todos los segmentos cuando no hubo cambios.

CREATE TABLE IF NOT EXISTS export_rate_limits (
  workspace_id TEXT NOT NULL,
  action TEXT NOT NULL,
  window_start INTEGER NOT NULL,
  request_count INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (workspace_id, action)
);

CREATE INDEX IF NOT EXISTS idx_export_rate_limits_updated
  ON export_rate_limits(updated_at);

CREATE INDEX IF NOT EXISTS idx_segments_ws_updated
  ON transcript_segments(workspace_id, updated_at);
