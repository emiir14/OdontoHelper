-- Almacenamiento de archivos clínicos en Cloudflare R2.
-- sha256 habilita deduplicación por paciente; thumb_key guarda la miniatura
-- optimizada de fotos clínicas. Las filas existentes conservan data_url en D1.

ALTER TABLE patient_files ADD COLUMN sha256 TEXT;
ALTER TABLE patient_files ADD COLUMN thumb_key TEXT;
ALTER TABLE patient_files ADD COLUMN thumb_mime_type TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS idx_files_dedup
  ON patient_files(workspace_id, patient_id, sha256)
  WHERE sha256 IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_files_ws_created
  ON patient_files(workspace_id, created_at DESC);
