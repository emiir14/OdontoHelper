/**
 * Cliente HTTP de transcripción en la nube.
 *
 * El navegador llama a `/api/groq-transcribe` y el servidor usa
 * `GROQ_API_KEY`. La clave nunca llega al cliente ni se guarda en el navegador.
 */

import { getSupabaseClient } from '../../../adapters/supabase/supabaseClient';
import { isTestAuthActive } from '../../auth/testAuth';
import { ensureGuestCloudSession } from '../../auth/guestCloudSession';
import { GroqModelId, setGroqServerAvailable } from './groqConfig';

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
      'Se agotó el cupo gratuito diario del servicio en la nube (8 horas). Se reanuda a las 21:00 de Uruguay.';
  } else if (details.scope === 'hour') {
    friendly =
      'Se agotó el cupo gratuito por hora del servicio en la nube (2 horas). Esperá unos minutos o usá el motor local.';
  } else {
    friendly = 'El servicio en la nube limitó las solicitudes. Esperá un momento y volvé a intentar.';
  }

  return new GroqApiError(friendly, 'rate_limit', status, details);
}

function mapHttpError(
  status: number,
  message: string,
  retryAfterSec?: number
): GroqApiError {
  if (status === 401 || status === 403) {
    return new GroqApiError(
      'La sesión del profesional no es válida o expiró. Volvé a iniciar sesión.',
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
      'El audio es demasiado grande para el servicio en la nube. Se dividirá automáticamente.',
      'payload',
      status
    );
  }
  if (status === 503) {
    return new GroqApiError(
      'El servidor no tiene configurada la clave del servicio en la nube. Se usará el motor local.',
      'server',
      status
    );
  }
  if (status >= 500) {
    return new GroqApiError(
      'El servicio en la nube no está respondiendo correctamente. Se usará el motor local.',
      'server',
      status
    );
  }
  return new GroqApiError(
    message || `El servicio en la nube respondió con un error (${status}).`,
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
      setGroqServerAvailable(false);
      if (response.status === 503) {
        return {
          ok: false,
          message: 'El servidor no tiene configurada la clave del servicio en la nube.',
        };
      }
      return {
        ok: false,
        message:
          data?.message ||
          `El servidor de transcripción respondió ${response.status}.`,
      };
    }

    const ok = data?.ok === true;
    // Si la prueba real funciona, el proxy está operativo aunque /api/health
    // haya fallado antes por un arranque en frío.
    setGroqServerAvailable(ok);
    return {
      ok,
      message:
        data?.message ||
        (ok ? 'Conexión con la nube verificada.' : 'El servidor no pudo verificar el servicio en la nube.'),
      models: data?.models,
    };
  } catch {
    return {
      ok: false,
      message: 'No se pudo conectar con el servidor de transcripción.',
    };
  }
}

export interface TranscribeGroqParams {
  model: GroqModelId;
  blob: Blob;
  prompt?: string;
  language?: string;
  signal?: AbortSignal;
}

/**
 * Token para el proxy: la sesión real de Supabase o, en la cuenta de prueba
 * local (drtest), una sesión invitado creada solo para autenticar la nube.
 */
async function resolveProxyAuthToken(): Promise<string | null> {
  const client = getSupabaseClient();
  if (!client) return null;
  try {
    const session = (await client.auth.getSession()).data.session;
    if (session?.access_token) return session.access_token;
    if (!isTestAuthActive()) return null;
    const guest = await ensureGuestCloudSession();
    if (!guest.ok) return null;
    const retry = (await client.auth.getSession()).data.session;
    return retry?.access_token ?? null;
  } catch {
    return null;
  }
}

/** Envía un bloque de audio al proxy y devuelve texto + segmentos con tiempos. */
export async function transcribeGroqAudio(
  params: TranscribeGroqParams
): Promise<GroqTranscriptionResponse> {
  const { model, blob, prompt, language = 'es', signal } = params;

  const form = new FormData();
  form.append('file', blob, 'consulta.wav');
  form.append('model', model);
  form.append('language', language);
  form.append('response_format', 'verbose_json');
  form.append('temperature', '0');
  if (prompt) form.append('prompt', prompt);

  const headers: Record<string, string> = {};
  // Si hay sesión de Supabase, el proxy puede exigirla (GROQ_PROXY_REQUIRE_AUTH=1).
  const authToken = await resolveProxyAuthToken();
  if (authToken) {
    headers.Authorization = `Bearer ${authToken}`;
  }

  let response: Response;
  try {
    response = await fetch(GROQ_PROXY_ENDPOINT, {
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
      'No se pudo conectar con el servidor de transcripción. Se usará el motor local.',
      'network'
    );
  }

  const retryAfterHeader = response.headers.get('retry-after');
  const retryAfterSec = retryAfterHeader ? Number.parseInt(retryAfterHeader, 10) : undefined;

  if (!response.ok) {
    const body = await response.text().catch(() => '');
    if (response.status === 401 && !authToken) {
      throw new GroqApiError(
        isTestAuthActive()
          ? 'La nube necesita una sesión verificada: habilitá los accesos anónimos en Supabase o iniciá sesión con una cuenta real. Se usará el motor local.'
          : 'La sesión del profesional no es válida o expiró. Volvé a iniciar sesión.',
        'auth',
        response.status
      );
    }
    throw mapHttpError(response.status, extractErrorMessage(body), retryAfterSec);
  }

  let raw: GroqRawResponse;
  try {
    raw = (await response.json()) as GroqRawResponse;
  } catch {
    throw new GroqApiError('El servicio en la nube devolvió una respuesta ilegible.', 'server', response.status);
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
