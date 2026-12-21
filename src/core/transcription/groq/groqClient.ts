/**
 * Cliente HTTP de transcripción en la nube (Groq).
 *
 * El navegador llama a `/api/groq-transcribe` en Cloudflare Workers y el
 * servidor utiliza `GROQ_API_KEY`. La clave nunca llega al cliente.
 */

import { getCloudflareAuthToken } from '../../../adapters/cloudflare/CloudflareClient';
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
    // non-JSON response
  }
  return bodyText.slice(0, 400);
}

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
  if (/tope mensual|límite mensual|MONTHLY_RECORDING_QUOTA_EXCEEDED/i.test(message)) {
    return new GroqApiError(
      message || 'Alcanzaste el tope mensual de grabación de tu plan actual.',
      'rate_limit',
      status,
      { scope: 'unknown', retryAfterSec }
    );
  }
  if (/no hay cupo suficiente|INSUFFICIENT_RECORDING_QUOTA/i.test(message)) {
    return new GroqApiError(
      message || 'No hay cupo suficiente de grabación para transcribir este bloque.',
      'rate_limit',
      status,
      { scope: 'unknown', retryAfterSec }
    );
  }
  if (/tope diario|límite diario|DAILY_RECORDING_QUOTA_EXCEEDED|mes gratis promocional/i.test(message)) {
    return new GroqApiError(
      message ||
        'Alcanzaste el tope diario de 1 hora (60 minutos) de grabación del mes gratis promocional.',
      'rate_limit',
      status,
      { scope: 'day', limitSeconds: 3600, usedSeconds: 3600, retryAfterSec }
    );
  }

  const details = parseGroqRateLimitMessage(message) || { scope: 'unknown' as const };
  details.retryAfterSec = retryAfterSec;

  let friendly: string;
  if (details.scope === 'day') {
    friendly =
      'Se agotó el cupo gratuito diario de Groq (8 horas). Se reanuda a las 21:00 de Uruguay.';
  } else if (details.scope === 'hour') {
    friendly =
      'Se agotó el cupo gratuito por hora de Groq (2 horas). Esperá unos minutos e intentá de nuevo.';
  } else {
    friendly = 'Groq limitó temporalmente las solicitudes. Esperá un momento y volvé a intentar.';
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
      'El endpoint de transcripción Groq no está disponible.',
      'server',
      status
    );
  }
  if (status === 429) {
    return buildRateLimitError(message, status, retryAfterSec);
  }
  if (status === 413) {
    return new GroqApiError(
      'El bloque de audio excede el tamaño máximo permitido.',
      'payload',
      status
    );
  }
  if (status === 503) {
    return new GroqApiError(
      'El servidor no tiene configurada la clave GROQ_API_KEY.',
      'server',
      status
    );
  }
  if (status >= 500) {
    return new GroqApiError(
      'Groq no respondió correctamente. Volvé a intentar en unos instantes.',
      'server',
      status
    );
  }
  return new GroqApiError(
    message || `El servicio Groq respondió con un error (${status}).`,
    'unknown',
    status
  );
}

export interface ValidateGroqKeyResult {
  ok: boolean;
  message: string;
  models?: string[];
}

export async function validateGroqServerConnection(
  signal?: AbortSignal
): Promise<ValidateGroqKeyResult> {
  try {
    const headers: Record<string, string> = { Accept: 'application/json' };
    const authToken = getCloudflareAuthToken();
    if (authToken) headers.Authorization = `Bearer ${authToken}`;
    const response = await fetch(GROQ_PROXY_ENDPOINT, {
      method: 'GET',
      headers,
      credentials: 'include',
      signal,
    });
    const data = (await response.json().catch(() => null)) as
      | { ok?: boolean; message?: string; error?: string; models?: string[] }
      | null;

    if (!response.ok) {
      setGroqServerAvailable(false);
      if (response.status === 503) {
        return {
          ok: false,
          message: 'El servidor no tiene configurada la clave GROQ_API_KEY.',
        };
      }
      return {
        ok: false,
        message:
          data?.message ||
          data?.error ||
          `El servidor de transcripción respondió ${response.status}.`,
      };
    }

    const ok = data?.ok === true;
    setGroqServerAvailable(ok);
    return {
      ok,
      message:
        data?.message ||
        (ok ? 'Conexión con Groq verificada.' : 'No se pudo verificar Groq.'),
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
  const authToken = getCloudflareAuthToken();
  if (authToken) {
    headers.Authorization = `Bearer ${authToken}`;
  }

  let response: Response;
  try {
    response = await fetch(GROQ_PROXY_ENDPOINT, {
      method: 'POST',
      headers,
      body: form,
      credentials: 'include',
      signal,
    });
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw new GroqApiError('Transcripción cancelada por el usuario', 'cancelled');
    }
    throw new GroqApiError(
      'No se pudo conectar con el servidor de transcripción Groq.',
      'network'
    );
  }

  const retryAfterHeader = response.headers.get('retry-after');
  const retryAfterSec = retryAfterHeader ? Number.parseInt(retryAfterHeader, 10) : undefined;

  if (!response.ok) {
    const body = await response.text().catch(() => '');
    throw mapHttpError(response.status, extractErrorMessage(body), retryAfterSec);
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

export function toSingleSegment(
  text: string,
  startSec: number,
  endSec: number
): GroqSegment[] {
  const trimmed = (text || '').trim();
  if (!trimmed) return [];
  return [{ start: startSec, end: endSec, text: trimmed }];
}
