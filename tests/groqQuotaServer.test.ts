import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createNodeSqliteD1 } from '../worker/nodeSqliteD1';
import { handleWorkerRequest } from '../worker/router';
import type { D1Database, WorkerEnv } from '../worker/types';

function buildEnv(db: D1Database, overrides: Partial<WorkerEnv> = {}): WorkerEnv {
  return {
    DB: db,
    GROQ_API_KEY: 'gsk_test_server_secret',
    ALLOW_PUBLIC_SIGNUP: '1',
    // Aun con el flag en 0 la autenticación debe seguir siendo obligatoria.
    GROQ_PROXY_REQUIRE_AUTH: '0',
    ...overrides,
  };
}

async function callApi(
  env: WorkerEnv,
  urlPath: string,
  options: { method?: string; token?: string; body?: unknown } = {}
): Promise<Response> {
  const headers = new Headers();
  if (options.token) {
    headers.set('Authorization', `Bearer ${options.token}`);
  }
  let body: string | undefined;
  if (options.body !== undefined) {
    headers.set('Content-Type', 'application/json');
    body = JSON.stringify(options.body);
  }
  const req = new Request(`https://app.odontohelper.local${urlPath}`, {
    method: options.method || 'GET',
    headers,
    body,
  });
  const res = await handleWorkerRequest(req, env);
  if (!res) throw new Error(`Unhandled route: ${urlPath}`);
  return res;
}

function makeWavBytes(
  seconds: number,
  options: {
    sampleRate?: number;
    channels?: number;
    bitsPerSample?: number;
    audioFormat?: number;
  } = {}
): Uint8Array<ArrayBuffer> {
  const sampleRate = options.sampleRate ?? 16000;
  const channels = options.channels ?? 1;
  const bitsPerSample = options.bitsPerSample ?? 16;
  const audioFormat = options.audioFormat ?? 1;
  const sampleCount = Math.round(seconds * sampleRate);
  const blockAlign = channels * (bitsPerSample / 8);
  const dataBytes = sampleCount * blockAlign;
  const bytes = new Uint8Array(new ArrayBuffer(44 + dataBytes));
  const view = new DataView(bytes.buffer);
  const writeAscii = (offset: number, text: string) => {
    for (let i = 0; i < text.length; i++) bytes[offset + i] = text.charCodeAt(i);
  };
  writeAscii(0, 'RIFF');
  view.setUint32(4, 36 + dataBytes, true);
  writeAscii(8, 'WAVE');
  writeAscii(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, audioFormat, true);
  view.setUint16(22, channels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * blockAlign, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, bitsPerSample, true);
  writeAscii(36, 'data');
  view.setUint32(40, dataBytes, true);
  // Tono suave para que el contenido no sea todo ceros.
  for (let i = 0; i < dataBytes && bitsPerSample === 16; i += 2) {
    const sample = Math.round(Math.sin((2 * Math.PI * 220 * i) / (sampleRate * 2)) * 8000);
    view.setInt16(44 + i, sample, true);
  }
  return bytes;
}

async function transcribe(
  env: WorkerEnv,
  token: string | null,
  wav: Uint8Array<ArrayBuffer>,
  extraFields: Record<string, string> = {}
): Promise<Response> {
  const form = new FormData();
  form.append('file', new File([wav], 'consulta.wav', { type: 'audio/wav' }));
  form.append('model', 'whisper-large-v3-turbo');
  form.append('language', 'es');
  for (const [key, value] of Object.entries(extraFields)) {
    form.append(key, value);
  }
  const headers = new Headers();
  if (token) headers.set('Authorization', `Bearer ${token}`);
  const req = new Request('https://app.odontohelper.local/api/groq-transcribe', {
    method: 'POST',
    headers,
    body: form,
  });
  const res = await handleWorkerRequest(req, env);
  if (!res) throw new Error('Unhandled route: /api/groq-transcribe');
  return res;
}

async function registerFounder(env: WorkerEnv, idx = 1): Promise<string> {
  const res = await callApi(env, '/api/auth/register', {
    method: 'POST',
    body: {
      fullName: `Dr. Cuota ${idx}`,
      clinicName: `Consultorio Cuota ${idx}`,
      email: `cuota${idx}@clinica.uy`,
      password: 'password123',
    },
  });
  expect(res.status).toBe(201);
  const data = (await res.json()) as { token: string };
  return data.token;
}

async function getQuota(env: WorkerEnv, token: string) {
  const res = await callApi(env, '/api/recording-quota', { token });
  expect(res.status).toBe(200);
  const data = (await res.json()) as {
    recordingQuota: {
      usedSecondsToday: number;
      remainingSecondsToday: number | null;
      usedSecondsThisMonth: number;
      blocked: boolean;
      blockedReason: string | null;
    };
  };
  return data.recordingQuota;
}

describe('Groq proxy: server-side recording quota accounting', () => {
  let db: D1Database;
  let env: WorkerEnv;

  beforeEach(() => {
    db = createNodeSqliteD1(':memory:');
    env = buildEnv(db);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('always requires authentication, even when GROQ_PROXY_REQUIRE_AUTH=0', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch');
    const post = await transcribe(env, null, makeWavBytes(7));
    expect(post.status).toBe(401);
    const get = await callApi(env, '/api/groq-transcribe');
    expect(get.status).toBe(401);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('rejects non-WAV or non-PCM files without calling Groq or debiting quota', async () => {
    const token = await registerFounder(env);
    const fetchMock = vi.spyOn(globalThis, 'fetch');
    const bad = await transcribe(env, token, new TextEncoder().encode('no soy un wav'));
    expect(bad.status).toBe(400);
    expect((await bad.json()) as { error: string }).toMatchObject({
      error: expect.stringContaining('WAV PCM válido'),
    });

    // WAV con formato comprimido (no PCM): también se rechaza.
    const floatWav = makeWavBytes(7, { audioFormat: 3, bitsPerSample: 32 });
    const badFormat = await transcribe(env, token, floatWav);
    expect(badFormat.status).toBe(400);

    expect(fetchMock).not.toHaveBeenCalled();
    expect((await getQuota(env, token)).usedSecondsToday).toBe(0);
  });

  it('debits the real WAV duration (min 10 s) on success and ignores client-declared seconds', async () => {
    const token = await registerFounder(env);
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => {
      return new Response(
        JSON.stringify({
          text: 'Paciente estable.',
          duration: 7,
          language: 'es',
          segments: [{ start: 0, end: 7, text: 'Paciente estable.' }],
        }),
        {
          status: 200,
          headers: {
            'Content-Type': 'application/json',
            'x-ratelimit-limit-audio-seconds': '7200',
            'x-ratelimit-remaining-audio-seconds': '7190',
          },
        }
      );
    });

    // 7 s reales: Groq factura el mínimo de 10 s aunque el cliente declare 999.
    const first = await transcribe(env, token, makeWavBytes(7), { consumeSeconds: '999' });
    expect(first.status).toBe(200);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect((await getQuota(env, token)).usedSecondsToday).toBe(10);

    // 12,1 s reales: se redondea hacia arriba (13 s), total 23 s.
    const second = await transcribe(env, token, makeWavBytes(12.1));
    expect(second.status).toBe(200);
    expect((await getQuota(env, token)).usedSecondsToday).toBe(23);
  });

  it('clamps an oversized Whisper prompt to Groq\'s 896-byte UTF-8 limit before forwarding', async () => {
    const token = await registerFounder(env);
    let forwardedPrompt = '';
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (_input, init) => {
      const body = init?.body as FormData | undefined;
      forwardedPrompt = String(body?.get('prompt') || '');
      return new Response(
        JSON.stringify({
          text: 'Paciente estable.',
          duration: 7,
          language: 'es',
          segments: [{ start: 0, end: 7, text: 'Paciente estable.' }],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    });

    const oversized = `${'contexto clínico inicial '.repeat(60)}último bloque clínico`;
    const res = await transcribe(env, token, makeWavBytes(7), { prompt: oversized });
    expect(res.status).toBe(200);
    expect(new TextEncoder().encode(forwardedPrompt).length).toBeLessThanOrEqual(896);
    expect(forwardedPrompt.endsWith('último bloque clínico')).toBe(true);
  });

  it('rejects a block when remaining quota is lower than its cost without partial debit', async () => {
    const token = await registerFounder(env);
    const preConsume = await callApi(env, '/api/recording-quota/consume', {
      method: 'POST',
      token,
      body: { seconds: 3595 },
    });
    expect(preConsume.status).toBe(200);

    const fetchMock = vi.spyOn(globalThis, 'fetch');
    const res = await transcribe(env, token, makeWavBytes(7)); // cuesta 10 s, quedan 5 s
    expect(res.status).toBe(429);
    const data = (await res.json()) as {
      code: string;
      error: string;
      recordingQuota: { usedSecondsToday: number; blocked: boolean };
    };
    expect(data.code).toBe('INSUFFICIENT_RECORDING_QUOTA');
    expect(data.error).toContain('10 s');
    expect(data.error).toContain('5 s');
    expect(fetchMock).not.toHaveBeenCalled();

    const quota = await getQuota(env, token);
    expect(quota.usedSecondsToday).toBe(3595);
    expect(quota.blocked).toBe(false);
  });

  it('allows a block that fits exactly and blocks when the quota is already exhausted', async () => {
    const token = await registerFounder(env);
    await callApi(env, '/api/recording-quota/consume', {
      method: 'POST',
      token,
      body: { seconds: 3590 },
    });
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => {
      return new Response(JSON.stringify({ text: 'ok', segments: [] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    });

    const exact = await transcribe(env, token, makeWavBytes(7)); // cuesta 10 s, quedan 10 s
    expect(exact.status).toBe(200);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const afterExact = await getQuota(env, token);
    expect(afterExact.usedSecondsToday).toBe(3600);
    expect(afterExact.remainingSecondsToday).toBe(0);
    expect(afterExact.blocked).toBe(true);

    const callsBeforeBlocked = fetchMock.mock.calls.length;
    const blocked = await transcribe(env, token, makeWavBytes(7));
    expect(blocked.status).toBe(429);
    const blockedData = (await blocked.json()) as { code: string };
    expect(blockedData.code).toBe('DAILY_RECORDING_QUOTA_EXCEEDED');
    expect(fetchMock).toHaveBeenCalledTimes(callsBeforeBlocked);
    expect((await getQuota(env, token)).usedSecondsToday).toBe(3600);
  });

  it('refunds the reserved seconds when Groq fails or the network call throws', async () => {
    const token = await registerFounder(env);
    const fetchMock = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(new Response('upstream error', { status: 500 }))
      .mockRejectedValueOnce(new Error('network down'));

    const upstreamError = await transcribe(env, token, makeWavBytes(25));
    expect(upstreamError.status).toBe(500);
    expect((await getQuota(env, token)).usedSecondsToday).toBe(0);

    const networkError = await transcribe(env, token, makeWavBytes(25));
    expect(networkError.status).toBe(502);
    expect((await getQuota(env, token)).usedSecondsToday).toBe(0);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});
