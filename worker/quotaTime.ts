/**
 * Frontera del "día" y del "mes" para las cuotas de grabación.
 *
 * El tope diario se reinicia a medianoche de Argentina (UTC-3), no a medianoche UTC.
 * Con UTC, un consultorio que dicta a las 21:00 ya entraba en el día siguiente y podía
 * consumir hasta 2 h en un mismo día calendario local.
 *
 * Argentina no aplica horario de verano, así que un offset fijo es exacto. Si algún día
 * se vende en otro país con DST, reemplazar por `Intl.DateTimeFormat` con zona IANA.
 *
 * IMPORTANTE: `scripts/usage-report.mjs` repite este valor para calcular "hoy".
 * Si lo cambiás acá, cambialo también allá (o pasá `--tz-offset` al reporte).
 */
export const QUOTA_UTC_OFFSET_MINUTES = -180;

const OFFSET_MS = QUOTA_UTC_OFFSET_MINUTES * 60_000;

function shifted(now: number): Date {
  return new Date(now + OFFSET_MS);
}

export function getQuotaDayKey(now = Date.now()): string {
  return shifted(now).toISOString().slice(0, 10);
}

export function getQuotaMonthKey(now = Date.now()): string {
  return shifted(now).toISOString().slice(0, 7);
}

export function getNextQuotaMidnightIso(now = Date.now()): string {
  const d = shifted(now);
  const next = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1, 0, 0, 0, 0);
  return new Date(next - OFFSET_MS).toISOString();
}

export function getNextQuotaMonthStartIso(now = Date.now()): string {
  const d = shifted(now);
  const next = Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1, 0, 0, 0, 0);
  return new Date(next - OFFSET_MS).toISOString();
}
