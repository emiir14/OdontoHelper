import { describe, expect, it, beforeEach } from 'vitest';
import {
  durationSeconds,
  encodeWav16BitMono,
  GROQ_PROXY_MAX_CHUNK_SECONDS,
  GROQ_PROXY_MAX_UPLOAD_BYTES,
  GROQ_SAMPLE_RATE,
  splitAudioForUpload,
  trimSilence,
} from '../src/core/transcription/groq/groqAudio';
import {
  buildHistory,
  buildQuotaSnapshot,
  computeQuotaUsage,
  DEFAULT_GROQ_QUOTA_LIMITS,
  formatQuotaDuration,
  formatQuotaHours,
  getGroqQuotaSnapshot,
  nextUtcMidnight,
  resetGroqQuota,
  resolveHourlyUsage,
  syncGroqHourlyQuota,
  utcDayKey,
} from '../src/core/transcription/groq/groqQuota';
import { parseGroqRateLimitMessage } from '../src/core/transcription/groq/groqClient';
import {
  isGroqReady,
  maskGroqKey,
  normalizeGroqConfig,
  resolveGroqTransport,
  setGroqServerAvailable,
} from '../src/core/transcription/groq/groqConfig';
import type {
  GroqHourlySync,
  GroqQuotaEvent,
} from '../src/core/transcription/groq/groqQuota';

function makeTone(seconds: number, amplitude = 0.3): Float32Array {
  const length = Math.floor(seconds * GROQ_SAMPLE_RATE);
  const samples = new Float32Array(length);
  for (let i = 0; i < length; i++) {
    samples[i] = Math.sin((2 * Math.PI * 220 * i) / GROQ_SAMPLE_RATE) * amplitude;
  }
  return samples;
}

function makeSilence(seconds: number): Float32Array {
  return new Float32Array(Math.floor(seconds * GROQ_SAMPLE_RATE));
}

function concat(parts: Float32Array[]): Float32Array {
  const total = parts.reduce((sum, part) => sum + part.length, 0);
  const merged = new Float32Array(total);
  let offset = 0;
  for (const part of parts) {
    merged.set(part, offset);
    offset += part.length;
  }
  return merged;
}

describe('groqAudio', () => {
  it('codifica un WAV PCM 16 bits mono con cabecera válida', async () => {
    const samples = makeTone(1);
    const blob = encodeWav16BitMono(samples);

    expect(blob.type).toBe('audio/wav');
    expect(blob.size).toBe(44 + samples.length * 2);

    const buffer = await blob.arrayBuffer();
    const view = new DataView(buffer);
    const ascii = (offset: number, length: number) =>
      String.fromCharCode(...Array.from({ length }, (_, i) => view.getUint8(offset + i)));

    expect(ascii(0, 4)).toBe('RIFF');
    expect(ascii(8, 4)).toBe('WAVE');
    expect(ascii(12, 4)).toBe('fmt ');
    expect(view.getUint16(20, true)).toBe(1); // PCM
    expect(view.getUint16(22, true)).toBe(1); // mono
    expect(view.getUint32(24, true)).toBe(GROQ_SAMPLE_RATE);
    expect(view.getUint16(34, true)).toBe(16);
    expect(ascii(36, 4)).toBe('data');
    expect(view.getUint32(40, true)).toBe(samples.length * 2);
  });

  it('recorta silencio de los extremos y conserva el centro', () => {
    const audio = concat([makeSilence(2), makeTone(1), makeSilence(2)]);
    const result = trimSilence(audio, { padSec: 0.2 });

    expect(result.wasTrimmed).toBe(true);
    expect(result.startSec).toBeGreaterThan(1.5);
    expect(result.startSec).toBeLessThan(2);
    expect(result.endSec).toBeLessThan(3.5);
    expect(result.samples.length).toBeLessThan(audio.length);
    // Conserva al menos el segundo de voz.
    expect(durationSeconds(result.samples)).toBeGreaterThan(1);
  });

  it('no recorta un audio completamente silencioso', () => {
    const audio = makeSilence(1);
    const result = trimSilence(audio);
    expect(result.wasTrimmed).toBe(false);
    expect(result.samples.length).toBe(audio.length);
  });

  it('divide el audio en bloques con desplazamiento correcto', () => {
    const audio = makeTone(1500); // 25 minutos
    const chunks = splitAudioForUpload(audio, GROQ_SAMPLE_RATE, 600);

    expect(chunks).toHaveLength(3);
    expect(chunks[0].offsetSec).toBe(0);
    expect(chunks[1].offsetSec).toBe(600);
    expect(chunks[2].offsetSec).toBe(1200);
    expect(chunks[2].samples.length).toBe(Math.floor(300 * GROQ_SAMPLE_RATE));
    const totalSamples = chunks.reduce((sum, chunk) => sum + chunk.samples.length, 0);
    expect(totalSamples).toBe(audio.length);
  });

  it('usa bloques de 2 minutos que entran en el límite del proxy de Vercel', async () => {
    const audio = makeTone(300); // 5 minutos
    const chunks = splitAudioForUpload(audio, GROQ_SAMPLE_RATE, GROQ_PROXY_MAX_CHUNK_SECONDS);

    expect(chunks).toHaveLength(3);
    expect(chunks[0].offsetSec).toBe(0);
    expect(chunks[1].offsetSec).toBe(120);
    expect(chunks[2].offsetSec).toBe(240);

    for (const chunk of chunks) {
      const blob = encodeWav16BitMono(chunk.samples);
      expect(blob.size).toBeLessThan(GROQ_PROXY_MAX_UPLOAD_BYTES);
    }
  });
});

describe('parseGroqRateLimitMessage', () => {
  it('detecta el límite diario y los segundos usados', () => {
    const message =
      'Rate limit reached for model whisper-large-v3 in organization org_x on seconds of audio per day (ASPD): Limit 28800, Used 4847, Requested 7199. Please try again in 40m22.583s.';
    expect(parseGroqRateLimitMessage(message)).toEqual({
      scope: 'day',
      usedSeconds: 4847,
      limitSeconds: 28800,
    });
  });

  it('detecta el límite por hora', () => {
    const message =
      'Rate limit reached ... on seconds of audio per hour (ASPH): Limit 7200, Used 7190, Requested 30.';
    expect(parseGroqRateLimitMessage(message)).toEqual({
      scope: 'hour',
      usedSeconds: 7190,
      limitSeconds: 7200,
    });
  });

  it('devuelve null para mensajes que no son de límite', () => {
    expect(parseGroqRateLimitMessage('Invalid API Key')).toBeNull();
  });
});

describe('groqQuota', () => {
  const now = Date.UTC(2026, 10, 29, 12, 0, 0);
  const events: GroqQuotaEvent[] = [
    { t: now - 30 * 60_000, seconds: 1800, model: 'whisper-large-v3-turbo', kind: 'usage' },
    { t: now - 2 * 3_600_000, seconds: 3600, model: 'whisper-large-v3-turbo', kind: 'usage' },
    { t: now - 30 * 60_000, seconds: 999, model: 'whisper-large-v3', kind: 'usage' },
  ];

  it('calcula el uso del día y de la última hora por modelo', () => {
    expect(computeQuotaUsage(events, now, 'whisper-large-v3-turbo')).toEqual({
      todaySeconds: 5400,
      hourSeconds: 1800,
    });
    expect(computeQuotaUsage(events, now, 'whisper-large-v3')).toEqual({
      todaySeconds: 999,
      hourSeconds: 999,
    });
  });

  it('construye el snapshot con cupo restante y tono', () => {
    const snapshot = buildQuotaSnapshot(
      events,
      DEFAULT_GROQ_QUOTA_LIMITS,
      now,
      'whisper-large-v3-turbo'
    );

    expect(snapshot.remainingSecondsToday).toBe(28800 - 5400);
    expect(snapshot.remainingSecondsThisHour).toBe(7200 - 1800);
    expect(snapshot.dailyLimitSeconds).toBe(28800);
    expect(snapshot.tone).toBe('ok');
    expect(snapshot.dailyResetAt).toBe(Date.UTC(2026, 10, 30, 0, 0, 0));
    expect(snapshot.history).toHaveLength(7);
    expect(snapshot.history[6].dayKey).toBe(utcDayKey(now));
  });

  it('marca el cupo como agotado al llegar al límite diario', () => {
    const full: GroqQuotaEvent[] = [
      { t: now, seconds: 28800, model: 'whisper-large-v3-turbo', kind: 'usage' },
    ];
    const snapshot = buildQuotaSnapshot(
      full,
      DEFAULT_GROQ_QUOTA_LIMITS,
      now,
      'whisper-large-v3-turbo'
    );
    expect(snapshot.remainingSecondsToday).toBe(0);
    expect(snapshot.tone).toBe('empty');
  });

  it('acumula el historial de 7 días', () => {
    const history = buildHistory(events, now, 'whisper-large-v3-turbo');
    expect(history).toHaveLength(7);
    expect(history[6].seconds).toBe(5400);
    expect(history.slice(0, 6).every((day) => day.seconds === 0)).toBe(true);
  });

  it('reinicia a la medianoche UTC siguiente', () => {
    expect(nextUtcMidnight(now)).toBe(Date.UTC(2026, 10, 30, 0, 0, 0));
    expect(nextUtcMidnight(Date.UTC(2026, 10, 29, 23, 59, 59))).toBe(
      Date.UTC(2026, 10, 30, 0, 0, 0)
    );
  });

  it('usa el dato autoritativo de Groq y suma el uso posterior', () => {
    const sync: GroqHourlySync = { remaining: 5400, limit: 7200, at: now - 10 * 60_000 };
    const withLaterUsage: GroqQuotaEvent[] = events.concat({
      t: now - 5 * 60_000,
      seconds: 600,
      model: 'whisper-large-v3-turbo',
      kind: 'usage',
    });

    const result = resolveHourlyUsage(withLaterUsage, now, 'whisper-large-v3-turbo', sync);
    // 7200 - 5400 = 1800 ya consumidos al momento del header + 600 posteriores.
    expect(result).toEqual({ seconds: 2400, authoritative: true });

    const snapshot = buildQuotaSnapshot(
      withLaterUsage,
      DEFAULT_GROQ_QUOTA_LIMITS,
      now,
      'whisper-large-v3-turbo',
      sync
    );
    expect(snapshot.remainingSecondsThisHour).toBe(7200 - 2400);
    expect(snapshot.hourlyIsAuthoritative).toBe(true);
  });

  it('descarta un dato horario viejo y vuelve a la estimación local', () => {
    const stale: GroqHourlySync = { remaining: 100, limit: 7200, at: now - 2 * 3_600_000 };
    const result = resolveHourlyUsage(events, now, 'whisper-large-v3-turbo', stale);
    expect(result).toEqual({ seconds: 1800, authoritative: false });

    const snapshot = buildQuotaSnapshot(
      events,
      DEFAULT_GROQ_QUOTA_LIMITS,
      now,
      'whisper-large-v3-turbo',
      stale
    );
    expect(snapshot.hourlyIsAuthoritative).toBe(false);
    expect(snapshot.remainingSecondsThisHour).toBe(7200 - 1800);
  });

  it('sincroniza el cupo horario con los headers de Groq', () => {
    resetGroqQuota(now);
    const snapshot = syncGroqHourlyQuota(5000, 7200, 'whisper-large-v3-turbo', now);
    expect(snapshot.remainingSecondsThisHour).toBe(5000);
    expect(snapshot.hourlyLimitSeconds).toBe(7200);
    expect(snapshot.hourlyIsAuthoritative).toBe(true);
    expect(snapshot.remainingSecondsToday).toBe(28800);
  });

  it('no cuenta dos veces el audio enviado en la misma medición', () => {
    resetGroqQuota(now);
    // Groq ya descontó el bloque: quedan 7.080 s de 7.200 s.
    syncGroqHourlyQuota(7080, 7200, 'whisper-large-v3-turbo', now);
    const snapshot = getGroqQuotaSnapshot('whisper-large-v3-turbo', now);
    expect(snapshot.usedSecondsLastHour).toBe(120);
    expect(snapshot.remainingSecondsThisHour).toBe(7080);
  });

  it('registra uso real en el almacenamiento local del contador', () => {
    resetGroqQuota(now);
    expect(getGroqQuotaSnapshot('whisper-large-v3-turbo', now).usedSecondsToday).toBe(0);
  });

  it('formatea duraciones para la interfaz', () => {
    expect(formatQuotaDuration(0)).toBe('0 min');
    expect(formatQuotaDuration(30)).toBe('menos de 1 min');
    expect(formatQuotaDuration(38 * 60)).toBe('38 min');
    expect(formatQuotaDuration(3600)).toBe('1 h');
    expect(formatQuotaDuration(23400)).toBe('6 h 30 min');
    expect(formatQuotaHours(3600)).toBe('1 h');
    expect(formatQuotaHours(28800)).toBe('8 h');
    expect(formatQuotaHours(23400)).toBe('6,5 h');
  });
});

describe('groqConfig', () => {
  beforeEach(() => {
    setGroqServerAvailable(false);
  });

  it('normaliza configuraciones parciales o inválidas', () => {
    expect(normalizeGroqConfig(null)).toMatchObject({
      enabled: false,
      apiKey: '',
      model: 'whisper-large-v3-turbo',
      consentAccepted: false,
    });
    expect(
      normalizeGroqConfig({ enabled: true, apiKey: '  gsk_test  ', model: 'otro' })
    ).toMatchObject({
      enabled: true,
      apiKey: 'gsk_test',
      model: 'whisper-large-v3-turbo',
    });
  });

  it('solo está listo con clave, consentimiento y motor activo', () => {
    expect(isGroqReady(normalizeGroqConfig({}))).toBe(false);
    expect(
      isGroqReady(
        normalizeGroqConfig({
          enabled: true,
          apiKey: 'gsk_abc',
          consentAccepted: true,
        })
      )
    ).toBe(true);
  });

  it('está listo sin clave personal si el servidor tiene GROQ_API_KEY', () => {
    const config = normalizeGroqConfig({ enabled: true, consentAccepted: true });
    expect(isGroqReady(config)).toBe(false);

    setGroqServerAvailable(true);
    expect(isGroqReady(config)).toBe(true);
  });

  it('usa la clave personal si existe y el proxy si no', () => {
    const withKey = normalizeGroqConfig({
      enabled: true,
      consentAccepted: true,
      apiKey: 'gsk_personal',
    });
    expect(resolveGroqTransport(withKey)).toBe('direct');

    const withoutKey = normalizeGroqConfig({ enabled: true, consentAccepted: true });
    expect(resolveGroqTransport(withoutKey)).toBe('proxy');
  });

  it('enmascara la clave sin exponerla completa', () => {
    const masked = maskGroqKey('gsk_1234567890abcdefghij');
    expect(masked.startsWith('gsk_12')).toBe(true);
    expect(masked).toContain('••');
    expect(masked).not.toContain('7890abcdefghij');
  });
});
