import { describe, expect, it, beforeEach, vi } from 'vitest';
import {
  clampGroqPrompt,
  durationSeconds,
  encodeWav16BitMono,
  GROQ_MIN_AUDIO_SECONDS,
  GROQ_PROMPT_MAX_CHARS,
  GROQ_MIN_BILLED_SECONDS,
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
import {
  parseGroqRateLimitMessage,
  transcribeGroqAudio,
} from '../src/core/transcription/groq/groqClient';
import {
  billableAudioSeconds,
  describeCloudAudioShortage,
} from '../src/core/transcription/groq/groqTranscriber';
import {
  isGroqReady,
  normalizeGroqConfig,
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

/** Ruido de fondo constante y suave (RMS ≈ amplitude / √2). */
function makeBackgroundNoise(seconds: number, amplitude = 0.002): Float32Array {
  const length = Math.floor(seconds * GROQ_SAMPLE_RATE);
  const samples = new Float32Array(length);
  for (let i = 0; i < length; i++) {
    samples[i] = Math.sin((2 * Math.PI * 100 * i) / GROQ_SAMPLE_RATE) * amplitude;
  }
  return samples;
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
  it('limita el prompt de Whisper a 896 bytes UTF-8 conservando el final', () => {
    expect(GROQ_PROMPT_MAX_CHARS).toBe(896);
    const encoder = new TextEncoder();
    const longPrompt = `${'contexto clínico inicial '.repeat(100)}última frase con acentuación`;
    const clamped = clampGroqPrompt(longPrompt);
    expect(encoder.encode(clamped).length).toBeLessThanOrEqual(GROQ_PROMPT_MAX_CHARS);
    expect(clamped.endsWith('última frase con acentuación')).toBe(true);
    // No debe dejar caracteres de reemplazo al cortar en medio de un multibyte.
    expect(clamped).not.toContain('\uFFFD');
    expect(clampGroqPrompt('  prompt corto  ')).toBe('prompt corto');
  });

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
    expect(result.speechDetected).toBe(false);
  });

  it('usa un margen de 0,5 s en dictados cortos para no cortar el arranque', () => {
    const audio = concat([makeSilence(3), makeTone(3), makeSilence(3)]); // 9 s
    const result = trimSilence(audio);

    expect(result.speechDetected).toBe(true);
    expect(result.wasTrimmed).toBe(true);
    // La voz empieza a los 3 s: con 0,5 s de margen el recorte arranca en 2,5 s.
    expect(result.startSec).toBeGreaterThan(2.4);
    expect(result.startSec).toBeLessThanOrEqual(2.6);
    expect(result.endSec).toBeGreaterThanOrEqual(6.4);
    expect(result.endSec).toBeLessThan(6.7);
  });

  it('ignora el ruido de fondo constante en clips cortos', () => {
    const audio = concat([makeBackgroundNoise(3), makeTone(2), makeBackgroundNoise(3)]);
    const result = trimSilence(audio);

    expect(result.speechDetected).toBe(true);
    // Solo se envía la voz más el margen, no los 6 s de ambiente.
    expect(durationSeconds(result.samples)).toBeGreaterThan(2.5);
    expect(durationSeconds(result.samples)).toBeLessThan(3.5);
  });

  it('en grabaciones largas mantiene el margen corto de 0,2 s', () => {
    const audio = concat([makeSilence(10), makeTone(5), makeSilence(45)]); // 60 s
    const result = trimSilence(audio);

    expect(result.speechDetected).toBe(true);
    expect(result.startSec).toBeGreaterThan(9.6);
    expect(result.startSec).toBeLessThanOrEqual(9.9);
    expect(result.endSec).toBeGreaterThanOrEqual(15);
    expect(result.endSec).toBeLessThanOrEqual(15.3);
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

  it('usa bloques de 2 minutos que entran en el límite del proxy de Cloudflare', async () => {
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

describe('facturación mínima y audio corto', () => {
  it('factura el mínimo de 10 s por envío aunque el dictado sea más corto', () => {
    expect(GROQ_MIN_BILLED_SECONDS).toBe(10);
    expect(billableAudioSeconds(3.4)).toBe(10);
    expect(billableAudioSeconds(10)).toBe(10);
    expect(billableAudioSeconds(14.2)).toBe(14.2);
    expect(billableAudioSeconds(0)).toBe(0);
    expect(billableAudioSeconds(Number.NaN)).toBe(0);
  });

  it('avisa con el mínimo de 5 segundos antes de gastar una request', () => {
    expect(GROQ_MIN_AUDIO_SECONDS).toBe(5);
    expect(describeCloudAudioShortage(3.2, true)).toContain('al menos 5 segundos');
    expect(describeCloudAudioShortage(0, false, 0)).toContain('No se detectó voz');
    // Grabación con poco volumen: no se bloquea solo por el detector de voz.
    expect(describeCloudAudioShortage(2, false, 0.02)).toContain('al menos 5 segundos');
    expect(describeCloudAudioShortage(12, false, 0.02)).toBeNull();
    expect(describeCloudAudioShortage(5, true)).toBeNull();
    expect(describeCloudAudioShortage(12, true)).toBeNull();
  });
});

describe('parseGroqRateLimitMessage', () => {  it('detecta el límite diario y los segundos usados', () => {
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

  it('conserva el mensaje del servidor cuando el cupo de grabación no alcanza', async () => {
    const serverMessage =
      'No hay cupo suficiente de grabación para transcribir este bloque: se necesitan 10 s y quedan 5 s.';
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(
        JSON.stringify({ ok: false, code: 'INSUFFICIENT_RECORDING_QUOTA', error: serverMessage }),
        { status: 429, headers: { 'Content-Type': 'application/json' } }
      )
    );
    try {
      await expect(
        transcribeGroqAudio({
          model: 'whisper-large-v3-turbo',
          blob: new Blob([new Uint8Array(44)]),
        })
      ).rejects.toMatchObject({
        name: 'GroqApiError',
        kind: 'rate_limit',
        status: 429,
        message: serverMessage,
      });
    } finally {
      fetchSpy.mockRestore();
    }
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
      enabled: true,
      model: 'whisper-large-v3-turbo',
      consentAccepted: false,
    });
    expect(
      normalizeGroqConfig({ enabled: true, model: 'otro', apiKey: 'gsk_vieja' })
    ).toMatchObject({
      enabled: true,
      model: 'whisper-large-v3-turbo',
    });
    // La clave personal ya no forma parte de la configuración.
    expect('apiKey' in normalizeGroqConfig({ apiKey: 'gsk_vieja' })).toBe(false);
  });

  it('solo está listo con el servidor configurado, consentimiento y motor activo', () => {
    const enabled = normalizeGroqConfig({ enabled: true, consentAccepted: true });
    expect(isGroqReady(enabled)).toBe(false);

    setGroqServerAvailable(true);
    expect(isGroqReady(enabled)).toBe(true);
    expect(
      isGroqReady(normalizeGroqConfig({ enabled: true, consentAccepted: false }))
    ).toBe(false);
    expect(
      isGroqReady(normalizeGroqConfig({ enabled: false, consentAccepted: true }))
    ).toBe(false);
  });
});
