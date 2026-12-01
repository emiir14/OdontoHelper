/**
 * Proxy de transcripción con Groq para producción.
 *
 * El navegador envía el bloque de audio (multipart/form-data) a este endpoint y
 * el servidor lo reenvía a Groq usando `GROQ_API_KEY`. Así la clave de la
 * organización nunca llega al cliente ni queda en localStorage.
 *
 * Límites:
 *  - Vercel acepta hasta 4,5 MB por request (plan Hobby); el cliente parte el
 *    audio en bloques de 2 minutos (≈ 3,8 MB) cuando usa este proxy.
 *  - Solo se aceptan pedidos del mismo origen.
 *  - Si `GROQ_PROXY_REQUIRE_AUTH=1`, se exige un token de Supabase válido.
 */

interface VercelReq {
  method?: string;
  headers?: Record<string, string | string[] | undefined>;
  body?: unknown;
  [Symbol.asyncIterator]?: () => AsyncIterator<Uint8Array>;
}

interface VercelRes {
  status: (code: number) => VercelRes;
  send: (body: string) => void;
  json: (body: unknown) => void;
  setHeader: (name: string, value: string) => void;
  end: () => void;
}

const GROQ_TRANSCRIPTIONS_URL = 'https://api.groq.com/openai/v1/audio/transcriptions';
/** 4,5 MB: límite de request body de Vercel Functions. */
const MAX_BODY_BYTES = 4.5 * 1024 * 1024;

/** Headers de Groq que el cliente usa para el contador de cupo. */
const FORWARDED_RESPONSE_HEADERS = [
  'content-type',
  'retry-after',
  'x-ratelimit-limit-audio-seconds',
  'x-ratelimit-remaining-audio-seconds',
  'x-ratelimit-reset-audio-seconds',
  'x-ratelimit-limit-requests',
  'x-ratelimit-remaining-requests',
  'x-ratelimit-reset-requests',
];

function readHeader(req: VercelReq, name: string): string {
  const raw = req.headers?.[name] ?? req.headers?.[name.toLowerCase()];
  if (Array.isArray(raw)) return (raw[0] || '').trim();
  return (raw || '').trim();
}

function sendJson(res: VercelRes, status: number, body: unknown): void {
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.status(status).json(body);
}

/** Solo se aceptan pedidos del mismo origen (evita que otros sitios usen la clave). */
function isSameOrigin(req: VercelReq): boolean {
  const origin = readHeader(req, 'origin');
  if (!origin) return true; // Sin Origin: navegación directa o cliente no-browser.
  const host = (readHeader(req, 'x-forwarded-host') || readHeader(req, 'host'))
    .split(',')[0]
    .trim();
  if (!host) return false;
  try {
    return new URL(origin).host === host;
  } catch {
    return false;
  }
}

/**
 * Devuelve el cuerpo crudo. Vercel no parsea multipart/form-data: el stream
 * sigue disponible y lo reenviamos tal cual para conservar el boundary.
 * Si el entorno ya pre-parseó el cuerpo, usamos ese valor como respaldo.
 */
async function readRawBody(req: VercelReq): Promise<Uint8Array | null> {
  if (typeof req[Symbol.asyncIterator] === 'function') {
    const chunks: Uint8Array[] = [];
    let total = 0;
    for await (const chunk of req as AsyncIterable<Uint8Array>) {
      total += chunk.length;
      if (total > MAX_BODY_BYTES) {
        throw new Error('payload_too_large');
      }
      chunks.push(chunk);
    }
    if (total > 0) {
      const merged = new Uint8Array(total);
      let offset = 0;
      for (const chunk of chunks) {
        merged.set(chunk, offset);
        offset += chunk.length;
      }
      return merged;
    }
  }

  const body = req.body;
  if (body !== undefined && body !== null) {
    if (typeof body === 'string') return new TextEncoder().encode(body);
    if (body instanceof Uint8Array) return body;
    if (body instanceof ArrayBuffer) return new Uint8Array(body);
    // Formato inesperado: no podemos reenviarlo como multipart.
    return null;
  }

  return null;
}

/** Valida el token de Supabase cuando la autenticación es obligatoria. */
async function isAuthorized(req: VercelReq): Promise<boolean> {
  if ((process.env.GROQ_PROXY_REQUIRE_AUTH || '').trim() !== '1') return true;

  const auth = readHeader(req, 'authorization');
  const token = auth.toLowerCase().startsWith('bearer ') ? auth.slice(7).trim() : '';
  if (!token) return false;

  const supabaseUrl = (
    process.env.SUPABASE_URL ||
    process.env.VITE_SUPABASE_URL ||
    ''
  )
    .trim()
    .replace(/\/+$/, '');
  const anonKey = (
    process.env.SUPABASE_ANON_KEY ||
    process.env.VITE_SUPABASE_ANON_KEY ||
    ''
  ).trim();
  if (!supabaseUrl || !anonKey) return false;

  try {
    const response = await fetch(`${supabaseUrl}/auth/v1/user`, {
      headers: {
        apikey: anonKey,
        Authorization: `Bearer ${token}`,
      },
    });
    return response.ok;
  } catch {
    return false;
  }
}

export default async function handler(req: VercelReq, res: VercelRes) {
  const method = (req.method || 'GET').toUpperCase();

  if (method === 'GET') {
    // Prueba de conexión desde Ajustes: valida la clave del servidor contra
    // /models. No consume cupo de audio.
    if (!isSameOrigin(req)) {
      return sendJson(res, 403, { error: 'Origen no autorizado.' });
    }
    const apiKey = (process.env.GROQ_API_KEY || '').trim();
    if (!apiKey) {
      return sendJson(res, 503, {
        ok: false,
        message: 'El servidor no tiene configurada la clave del servicio en la nube.',
        code: 'groq_not_configured',
      });
    }
    try {
      const response = await fetch('https://api.groq.com/openai/v1/models', {
        headers: { Authorization: `Bearer ${apiKey}` },
      });
      if (!response.ok) {
        return sendJson(res, 502, {
          ok: false,
          message: `El servicio en la nube respondió ${response.status} al verificar la clave del servidor.`,
        });
      }
      const data = (await response.json()) as { data?: Array<{ id?: string }> };
      const models = (data.data || [])
        .map((model) => model.id)
        .filter((id): id is string => Boolean(id));
      const hasWhisper = models.some((id) => id.includes('whisper'));
      return sendJson(res, 200, {
        ok: hasWhisper,
        message: hasWhisper
          ? 'Conexión verificada con la clave del servidor. Whisper está disponible.'
          : 'La clave del servidor funciona pero no tiene acceso a Whisper.',
        models,
      });
    } catch {
      return sendJson(res, 502, {
        ok: false,
        message: 'No se pudo conectar con el servicio en la nube desde el servidor.',
      });
    }
  }

  if (method !== 'POST') {
    res.setHeader('Allow', 'GET, POST');
    return sendJson(res, 405, { error: 'Method not allowed' });
  }

  if (!isSameOrigin(req)) {
    return sendJson(res, 403, { error: 'Origen no autorizado.' });
  }

  const apiKey = (process.env.GROQ_API_KEY || '').trim();
  if (!apiKey) {
    return sendJson(res, 503, {
      error: 'El servidor no tiene configurada la clave del servicio en la nube.',
      code: 'groq_not_configured',
    });
  }

  if (!(await isAuthorized(req))) {
    return sendJson(res, 401, { error: 'Sesión no válida o expirada.' });
  }

  const contentType = readHeader(req, 'content-type');
  if (!contentType.toLowerCase().startsWith('multipart/form-data')) {
    return sendJson(res, 415, {
      error: 'Se esperaba multipart/form-data con el archivo de audio.',
    });
  }

  const declaredLength = Number.parseInt(readHeader(req, 'content-length'), 10);
  if (Number.isFinite(declaredLength) && declaredLength > MAX_BODY_BYTES) {
    return sendJson(res, 413, { error: 'El bloque de audio supera el límite del servidor.' });
  }

  let body: Uint8Array | null;
  try {
    body = await readRawBody(req);
  } catch (err) {
    if (err instanceof Error && err.message === 'payload_too_large') {
      return sendJson(res, 413, { error: 'El bloque de audio supera el límite del servidor.' });
    }
    return sendJson(res, 400, { error: 'No se pudo leer el audio enviado.' });
  }

  if (!body || body.length === 0) {
    return sendJson(res, 400, { error: 'Falta el archivo de audio.' });
  }
  if (body.length > MAX_BODY_BYTES) {
    return sendJson(res, 413, { error: 'El bloque de audio supera el límite del servidor.' });
  }

  let groqResponse: Response;
  try {
    groqResponse = await fetch(GROQ_TRANSCRIPTIONS_URL, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': contentType,
      },
      body: body as unknown as BodyInit,
    });
  } catch {
    return sendJson(res, 502, {
      error: 'No se pudo conectar con el servicio en la nube.',
      code: 'groq_unreachable',
    });
  }

  // Un 401/403 de Groq significa que la clave del servidor es inválida; no es
  // un problema de sesión del profesional. Lo devolvemos como error de servidor.
  if (groqResponse.status === 401 || groqResponse.status === 403) {
    return sendJson(res, 502, {
      error: 'La clave del servicio en la nube del servidor no es válida o fue revocada.',
      code: 'groq_auth_failed',
    });
  }

  for (const name of FORWARDED_RESPONSE_HEADERS) {
    const value = groqResponse.headers.get(name);
    if (value) res.setHeader(name, value);
  }
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');

  const text = await groqResponse.text().catch(() => '');
  res.status(groqResponse.status).send(text);
}
