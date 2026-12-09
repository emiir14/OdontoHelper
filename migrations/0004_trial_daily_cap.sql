-- Tope diario de 1 hora para todos los workspaces en prueba.
-- Evita que registros nuevos consuman el cupo de Groq de toda la organización.
-- Los planes pagos no llevan tope diario (quedan con su límite mensual).

UPDATE workspace_subscriptions
SET daily_recording_limit_sec = 3600
WHERE plan_tier = 'trial'
  AND (daily_recording_limit_sec IS NULL OR daily_recording_limit_sec <= 0);
