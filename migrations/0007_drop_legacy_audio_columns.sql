-- Elimina columnas legacy de audio en la nube / dispositivo grabador que no
-- tienen uso en código ni respaldo en producción.

ALTER TABLE settings DROP COLUMN audio_cloud_tier;
ALTER TABLE settings DROP COLUMN audio_cloud_auto_sync;

ALTER TABLE sessions DROP COLUMN recorded_device_id;
ALTER TABLE sessions DROP COLUMN recorded_device_label;
ALTER TABLE sessions DROP COLUMN audio_cloud_status;
ALTER TABLE sessions DROP COLUMN audio_cloud_key;
ALTER TABLE sessions DROP COLUMN audio_cloud_bytes;
ALTER TABLE sessions DROP COLUMN audio_cloud_codec;
ALTER TABLE sessions DROP COLUMN audio_cloud_duration_sec;
