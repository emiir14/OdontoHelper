/**
 * Cliente HTTP de Groq para transcripción de audio.
 *
 * Dos transportes:
 *  - `direct`: el navegador llama a api.groq.com con la clave personal.
 *  - `proxy`: el navegador llama a `/api/groq-transcribe` y el servidor usa
 *    `GROQ_API_KEY`. La clave del servidor nunca llega al cliente.
 */

import { getSupabaseClient } from '../../../adapters/supabase/supabaseClient';
import { GroqModelId, GroqTransport } from './groqConfig';

export const GROQ_API_BASE = 'https://api.groq.com/openai/v1';
export const GROQ_PROXY_ENDPOINT = '/api/groq-transcribe';

export type GroqErrorKind =
  | 'auth'
  | 'rate_limit'
  | 'payload'
  | 'network'
  | 'server'
  | 'cancelled'
  | 'unknown';

export interface GroqRateLimitDetails {
  scope: 'hour' | 'day' | 'requests' | 'unknown';
  usedSeconds?: number;
  limitSeconds?: number;
  retryAfterSec?: number;
}

export class GroqApiError extends Error {
  public readonly kind: GroqErrorKind;
  public readonly status: number;
  public readonly details?: GroqRateLimitDetails;

  constructor(
    message: string,
    kind: GroqErrorKind,
    status = 0,
    details?: GroqRateLimitDetails
  ) {
    super(message);
    this.name = 'GroqApiError';
    this.kind = kind;
    this.status = status;
    this.details = details;
  }
}

export interface GroqSegment {
  start: number;
  end: number;
  text: string;
}

export interface GroqTranscriptionResponse {
  text: string;
  segments: GroqSegment[];
  durationSec?: number;
  language?: string;
  /** Límites informados por Groq en los headers de la respuesta. */
  limits: {
    hourlySeconds?: number;
    hourlyRemainingSeconds?: number;
    requestsPerDay?: number;
    requestsRemaining?: number;
  };
}

interface GroqRawSegment {
  start?: number;
  end?: number;
  text?: string;
}

interface GroqRawResponse {
  text?: string;
  duration?: number;
  language?: string;
  segments?: GroqRawSegment[];
}

function readHeaderNumber(headers: Headers, name: string): number | undefined {
  const raw = headers.get(name);
  if (!raw) return undefined;
  const parsed = Number.parseFloat(raw);
  return Number.isFinite(parsed) ? parsed : undefined;
}

function extractErrorMessage(bodyText: string): string {
  if (!bodyText) return '';
  try {
    const parsed = JSON.parse(bodyText) as {
      error?: { message?: string } | string;
      message?: string;
    };
    if (typeof parsed.error === 'string') return parsed.error;
    if (parsed.error && typeof parsed.error.message === 'string') return parsed.error.message;
    if (typeof parsed.message === 'string') return parsed.message;
  } catch {
    // El cuerpo no era JSON: devolvemos el texto plano recortado.
  }
  return bodyText.slice(0, 400);
}

/**
 * Extrae del mensaje de Groq el alcance y los segundos reales consumidos.
 * Ejemplo: "Rate limit reached ... on seconds of audio per day (ASPD):
 * Limit 28800, Used 4847, Requested 7199."
 */
export function parseGroqRateLimitMessage(message: string): GroqRateLimitDetails | null {
  const text = message || '';
  const scopeMatch = /seconds of audio per (hour|day)/i.exec(text);
  const isRequestLimit = /requests per (minute|day)/i.test(text);
  if (!scopeMatch && !isRequestLimit) return null;

  const usedMatch = /Used\s+(\d+)/i.exec(text);
  const limitMatch = /Limit\s+(\d+)/i.exec(text);

  return {
    scope: scopeMatch ? (scopeMatch[1].toLowerCase() === 'hour' ? 'hour' : 'day') : 'requests',
    usedSeconds: usedMatch ? Number(usedMatch[1]) : undefined,
    limitSeconds: limitMatch ? Number(limitMatch[1]) : undefined,
  };
}

function buildRateLimitError(
  message: string,
  status: number,
  retryAfterSec?: number
): GroqApiError {
  const details = parseGroqRateLimitMessage(message) || { scope: 'unknown' as const };
  details.retryAfterSec = retryAfterSec;

  let friendly: string;
  if (details.scope === 'day') {
    friendly =
      'Se agotó el cupo gratuito diario de Groq (8 horas). Se reanuda a las 21:00 de Uruguay.';
  } else if (details.scope === 'hour') {
    friendly =
      'Se agotó el cupo gratuito por hora de Groq (2 horas). Esperá unos minutos o usá el motor local.';
  } else {
    friendly = 'Groq limitó las solicitudes. Esperá un momento y volvé a intentar.';
  }

  return new GroqApiError(friendly, 'rate_limit', status, details);
}

function mapHttpError(
  status: number,
  message: string,
  retryAfterSec?: number,
  isProxy = false
): GroqApiError {
  if (status === 401 || status === 403) {
    return new GroqApiError(
      isProxy
        ? 'La sesión del profesional no es válida o expiró. Volvé a iniciar sesión.'
        : 'La API key de Groq no es válida o fue revocada. Verificala en Ajustes.',
      'auth',
      status
    );
  }
  if (status === 404) {
    return new GroqApiError(
      'El servidor de transcripción no está disponible. Se usará el motor local.',
      'server',
      status
    );
  }
  if (status === 429) {
    return buildRateLimitError(message, status, retryAfterSec);
  }
  if (status === 413) {
    return new GroqApiError(
      'El audio es demasiado grande para Groq. Se dividirá automáticamente.',
      'payload',
      status
    );
  }
  if (status === 503) {
    return new GroqApiError(
      'El servidor no tiene configurada la clave de Groq. Se usará el motor local.',
      'server',
      status
    );
  }
  if (status >= 500) {
    return new GroqApiError(
      'Groq no está respondiendo correctamente. Se usará el motor local.',
      'server',
      status
    );
  }
  return new GroqApiError(
    message || `Groq respondió con un error (${status}).`,
    'unknown',
    status
  );
}

export interface ValidateGroqKeyResult {
  ok: boolean;
  message: string;
  models?: string[];
}

/**
 * Prueba la clave configurada en el servidor (`GROQ_API_KEY`) a través del
 * proxy. No envía audio ni consume cupo.
 */
export async function validateGroqServerConnection(
  signal?: AbortSignal
): Promise<ValidateGroqKeyResult> {
  try {
    const response = await fetch(GROQ_PROXY_ENDPOINT, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      signal,
    });
    const data = (await response.json().catch(() => null)) as
      | { ok?: boolean; message?: string; models?: string[] }
      | null;

    if (!response.ok) {
      if (response.status === 503) {
        return {
          ok: false,
          message: 'El servidor no tiene configurada la clave de Groq.',
        };
      }
      return {
        ok: false,
        message:
          data?.message ||
          `El servidor de transcripción respondió ${response.status}.`,
      };
    }

    return {
      ok: data?.ok === true,
      message:
        data?.message ||
        (data?.ok ? 'Conexión con Groq verificada.' : 'El servidor no pudo verificar Groq.'),
      models: data?.models,
    };
  } catch {
    return {
      ok: false,
      message: 'No se pudo conectar con el servidor de transcripción.',
    };
  }
}

/** Verifica la clave contra /models. No consume cupo de audio. */
export async function validateGroqKey(
  apiKey: string,
  signal?: AbortSignal
): Promise<ValidateGroqKeyResult> {
  try {
    const response = await fetch(`${GROQ_API_BASE}/models`, {
      method: 'GET',
      headers: { Authorization: `Bearer ${apiKey}` },
      signal,
    });

    if (!response.ok) {
      const body = await response.text().catch(() => '');
      if (response.status === 401 || response.status === 403) {
        return { ok: false, message: 'La clave fue rechazada por Groq (401). Revisá que esté completa.' };
      }
      if (response.status === 429) {
        return {
          ok: false,
          message: 'La clave es válida pero Groq está limitando solicitudes ahora mismo. Probá en un minuto.',
        };
      }
      return {
        ok: false,
        message: extractErrorMessage(body) || `Groq respondió ${response.status}.`,
      };
    }

    const data = (await response.json()) as { data?: Array<{ id?: string }> };
    const models = (data.data || [])
      .map((model) => model.id)
      .filter((id): id is string => Boolean(id));
    const hasWhisper = models.some((id) => id.includes('whisper'));
    if (!hasWhisper) {
      return {
        ok: false,
        message: 'La clave funciona pero no tiene acceso a los modelos Whisper.',
        models,
      };
    }
    return {
      ok: true,
      message: 'Conexión con Groq verificada. La clave tiene acceso a Whisper.',
      models,
    };
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      return { ok: false, message: 'Verificación cancelada.' };
    }
    return {
      ok: false,
      message:
        'No se pudo conectar con Groq. Revisá tu conexión a internet o si el navegador bloqueó la solicitud (CORS).',
    };
  }
}

export interface TranscribeGroqParams {
  /** Clave personal (gsk_...). Obligatoria solo en transporte `direct`. */
  apiKey: string;
  model: GroqModelId;
  blob: Blob;
  prompt?: string;
  language?: string;
  signal?: AbortSignal;
  /** `direct` (clave en el navegador) o `proxy` (clave del servidor). */
  transport?: GroqTransport;
}

/** Envía un bloque de audio y devuelve texto + segmentos con tiempos. */
export async function transcribeGroqAudio(
  params: TranscribeGroqParams
): Promise<GroqTranscriptionResponse> {
  const { apiKey, model, blob, prompt, language = 'es', signal, transport = 'direct' } = params;
  const isProxy = transport === 'proxy';

  const form = new FormData();
  form.append('file', blob, 'consulta.wav');
  form.append('model', model);
  form.append('language', language);
  form.append('response_format', 'verbose_json');
  form.append('temperature', '0');
  if (prompt) form.append('prompt', prompt);

  const headers: Record<string, string> = {};
  let endpoint: string;
  if (isProxy) {
    endpoint = GROQ_PROXY_ENDPOINT;
    // Si hay sesión de Supabase, el proxy puede exigirla (GROQ_PROXY_REQUIRE_AUTH=1).
    try {
      const client = getSupabaseClient();
      const session = client ? (await client.auth.getSession()).data.session : null;
      if (session?.access_token) {
        headers.Authorization = `Bearer ${session.access_token}`;
      }
    } catch {
      // Sin sesión seguimos: el proxy decide si la autenticación es obligatoria.
    }
  } else {
    endpoint = `${GROQ_API_BASE}/audio/transcriptions`;
    headers.Authorization = `Bearer ${apiKey}`;
  }

  let response: Response;
  try {
    response = await fetch(endpoint, {
      method: 'POST',
      headers,
      body: form,
      signal,
    });
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw new GroqApiError('Transcripción cancelada por el usuario', 'cancelled');
    }
    throw new GroqApiError(
      isProxy
        ? 'No se pudo conectar con el servidor de transcripción. Se usará el motor local.'
        : 'No se pudo conectar con Groq. Se usará el motor local.',
      'network'
    );
  }

  const retryAfterHeader = response.headers.get('retry-after');
  const retryAfterSec = retryAfterHeader ? Number.parseInt(retryAfterHeader, 10) : undefined;

  if (!response.ok) {
    const body = await response.text().catch(() => '');
    throw mapHttpError(response.status, extractErrorMessage(body), retryAfterSec, isProxy);
  }

  let raw: GroqRawResponse;
  try {
    raw = (await response.json()) as GroqRawResponse;
  } catch {
    throw new GroqApiError('Groq devolvió una respuesta ilegible.', 'server', response.status);
  }

  const text = (raw.text || '').trim();
  const segments: GroqSegment[] = (raw.segments || [])
    .map((segment) => ({
      start: typeof segment.start === 'number' ? segment.start : 0,
      end: typeof segment.end === 'number' ? segment.end : 0,
      text: (segment.text || '').trim(),
    }))
    .filter((segment) => segment.text.length > 0);

  // Groq informa el cupo por hora directamente (7.200 s en el plan gratuito)
  // y cuánto queda en la ventana móvil actual.
  const hourlySeconds = readHeaderNumber(response.headers, 'x-ratelimit-limit-audio-seconds');
  const hourlyRemainingSeconds = readHeaderNumber(
    response.headers,
    'x-ratelimit-remaining-audio-seconds'
  );
  const requestsPerDay = readHeaderNumber(response.headers, 'x-ratelimit-limit-requests');
  const requestsRemaining = readHeaderNumber(
    response.headers,
    'x-ratelimit-remaining-requests'
  );

  return {
    text,
    segments,
    durationSec: typeof raw.duration === 'number' ? raw.duration : undefined,
    language: raw.language,
    limits: {
      hourlySeconds: hourlySeconds !== undefined ? Math.round(hourlySeconds) : undefined,
      hourlyRemainingSeconds:
        hourlyRemainingSeconds !== undefined ? Math.round(hourlyRemainingSeconds) : undefined,
      requestsPerDay:
        requestsPerDay !== undefined ? Math.round(requestsPerDay) : undefined,
      requestsRemaining:
        requestsRemaining !== undefined ? Math.round(requestsRemaining) : undefined,
    },
  };
}

/** Fallback cuando Groq no devuelve segmentos: un único bloque con todo el texto. */
export function toSingleSegment(
  text: string,
  startSec: number,
  endSec: number
): GroqSegment[] {
  const trimmed = (text || '').trim();
  if (!trimmed) return [];
  return [{ start: startSec, end: endSec, text: trimmed }];
}
