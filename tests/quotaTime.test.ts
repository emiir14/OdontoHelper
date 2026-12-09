import { describe, expect, it } from 'vitest';
import {
  QUOTA_UTC_OFFSET_MINUTES,
  getNextQuotaMidnightIso,
  getNextQuotaMonthStartIso,
  getQuotaDayKey,
  getQuotaMonthKey,
} from '../worker/quotaTime';

const at = (iso: string) => Date.parse(iso);

describe('Frontera del tope diario en hora de Argentina (UTC-3)', () => {
  it('usa un offset fijo de -180 minutos', () => {
    expect(QUOTA_UTC_OFFSET_MINUTES).toBe(-180);
  });

  it('a las 23:30 locales todavía pertenece al día anterior', () => {
    // 2026-12-08T02:30Z = 2026-12-07 23:30 en Argentina
    const now = at('2026-12-08T02:30:00.000Z');
    expect(getQuotaDayKey(now)).toBe('2026-12-07');
    expect(getNextQuotaMidnightIso(now)).toBe('2026-12-08T03:00:00.000Z');
  });

  it('a las 00:00 locales ya empieza el día nuevo', () => {
    // 2026-12-08T03:00Z = 2026-12-08 00:00 en Argentina
    const now = at('2026-12-08T03:00:00.000Z');
    expect(getQuotaDayKey(now)).toBe('2026-12-08');
    expect(getNextQuotaMidnightIso(now)).toBe('2026-12-09T03:00:00.000Z');
  });

  it('no regala una hora extra entre las 21:00 y las 24:00 locales', () => {
    const before = at('2026-12-09T00:00:00.000Z'); // 2026-12-08 21:00 local
    const after = at('2026-12-09T02:59:00.000Z'); // 2026-12-08 23:59 local
    expect(getQuotaDayKey(before)).toBe('2026-12-08');
    expect(getQuotaDayKey(after)).toBe('2026-12-08');
  });

  it('cambia de mes a medianoche local del último día', () => {
    // 2026-01-01T02:00Z = 2025-12-31 23:00 en Argentina
    const now = at('2026-01-01T02:00:00.000Z');
    expect(getQuotaMonthKey(now)).toBe('2025-12');
    expect(getNextQuotaMonthStartIso(now)).toBe('2026-01-01T03:00:00.000Z');
    expect(getQuotaMonthKey(at('2026-01-01T03:00:00.000Z'))).toBe('2026-01');
  });
});
