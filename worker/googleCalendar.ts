import { GOOGLE_CALENDAR_ALL_SCOPES } from '../src/core/calendar/googleCalendarScopes.ts';
import { generateOpaqueToken } from './crypto.ts';
import type { WorkerEnv } from './types.ts';

/**
 * Flujo OAuth 2.0 de Google Calendar del lado servidor:
 * - authorization code + PKCE (S256) + state de un solo uso persistido en D1;
 * - el refresh token se guarda cifrado con AES-GCM usando GOOGLE_TOKEN_KEY;
 * - el Worker renueva access tokens sin intervención del usuario.
 */

export const GOOGLE_OAUTH_AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
export const GOOGLE_OAUTH_TOKEN_URL = 'https://oauth2.googleapis.com/token';
export const GOOGLE_OAUTH_REVOKE_URL = 'https://oauth2.googleapis.com/revoke';
export const GOOGLE_USERINFO_URL = 'https://openidconnect.googleapis.com/v1/userinfo';
export const GOOGLE_OAUTH_STATE_TTL_MS = 10 * 60 * 1000;
export const GOOGLE_CALENDAR_CALLBACK_PATH = '/api/calendar/google/callback';

export interface GoogleOAuthConfig {
  clientId: string;
  clientSecret: string;
  tokenKey: string;
}

export function resolveGoogleOAuthConfig(env: WorkerEnv): GoogleOAuthConfig | null {
  const clientId = env.GOOGLE_OAUTH_CLIENT_ID?.trim();
  const clientSecret = env.GOOGLE_OAUTH_CLIENT_SECRET?.trim();
  const tokenKey = env.GOOGLE_TOKEN_KEY?.trim();
  if (!clientId || !clientSecret || !tokenKey) return null;
  return { clientId, clientSecret, tokenKey };
}

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function base64UrlToBytes(value: string): Uint8Array | null {
  if (!value) return null;
  const normalized = value.replace(/-/g, '+').replace(/_/g, '/');
  const padded = normalized + '='.repeat((4 - (normalized.length % 4)) % 4);
  try {
    const binary = atob(padded);
    const out = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      out[i] = binary.charCodeAt(i);
    }
    return out;
  } catch {
    return null;
  }
}

async function importTokenKey(tokenKey: string): Promise<CryptoKey> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(tokenKey));
  return crypto.subtle.importKey('raw', digest, { name: 'AES-GCM' }, false, [
    'encrypt',
    'decrypt',
  ]);
}

export async function encryptGoogleRefreshToken(
  refreshToken: string,
  tokenKey: string
): Promise<string> {
  const key = await importTokenKey(tokenKey);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const cipher = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv: iv as unknown as BufferSource },
    key,
    new TextEncoder().encode(refreshToken)
  );
  return `v1.${bytesToBase64Url(iv)}.${bytesToBase64Url(new Uint8Array(cipher))}`;
}

export async function decryptGoogleRefreshToken(
  cipherText: string,
  tokenKey: string
): Promise<string | null> {
  const parts = cipherText.split('.');
  if (parts.length !== 3 || parts[0] !== 'v1') return null;
  const iv = base64UrlToBytes(parts[1]);
  const data = base64UrlToBytes(parts[2]);
  if (!iv || !data) return null;
  try {
    const key = await importTokenKey(tokenKey);
    const plain = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: iv as unknown as BufferSource },
      key,
      data as unknown as BufferSource
    );
    return new TextDecoder().decode(plain);
  } catch {
    return null;
  }
}

export async function createPkcePair(): Promise<{ verifier: string; challenge: string }> {
  const verifier = generateOpaqueToken(48);
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
  return { verifier, challenge: bytesToBase64Url(new Uint8Array(digest)) };
}

export function buildGoogleCalendarAuthUrl(input: {
  clientId: string;
  redirectUri: string;
  state: string;
  codeChallenge: string;
}): string {
  const params = new URLSearchParams({
    client_id: input.clientId,
    redirect_uri: input.redirectUri,
    response_type: 'code',
    scope: GOOGLE_CALENDAR_ALL_SCOPES.join(' '),
    access_type: 'offline',
    prompt: 'consent',
    include_granted_scopes: 'false',
    state: input.state,
    code_challenge: input.codeChallenge,
    code_challenge_method: 'S256',
  });
  return `${GOOGLE_OAUTH_AUTH_URL}?${params.toString()}`;
}

interface GoogleTokenPayload {
  access_token?: string;
  refresh_token?: string;
  id_token?: string;
  expires_in?: number;
  scope?: string;
  error?: string;
  error_description?: string;
}

export type GoogleCodeExchangeResult =
  | {
      ok: true;
      accessToken: string;
      refreshToken: string;
      idToken: string | null;
      scopes: string;
    }
  | { ok: false; error: string };

export async function exchangeGoogleAuthCode(input: {
  clientId: string;
  clientSecret: string;
  code: string;
  redirectUri: string;
  codeVerifier: string;
}): Promise<GoogleCodeExchangeResult> {
  const body = new URLSearchParams({
    grant_type: 'authorization_code',
    code: input.code,
    client_id: input.clientId,
    client_secret: input.clientSecret,
    redirect_uri: input.redirectUri,
    code_verifier: input.codeVerifier,
  });
  try {
    const res = await fetch(GOOGLE_OAUTH_TOKEN_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
    });
    const payload = (await res.json().catch(() => null)) as GoogleTokenPayload | null;
    if (!res.ok || !payload?.access_token || !payload.refresh_token) {
      const detail =
        payload?.error_description || payload?.error || `HTTP ${res.status}`;
      return {
        ok: false,
        error: `Google no devolvió un token válido (${detail}). Volvé a intentar.`,
      };
    }
    return {
      ok: true,
      accessToken: payload.access_token,
      refreshToken: payload.refresh_token,
      idToken: payload.id_token || null,
      scopes: payload.scope || GOOGLE_CALENDAR_ALL_SCOPES.join(' '),
    };
  } catch {
    return { ok: false, error: 'No se pudo contactar a Google para completar la conexión.' };
  }
}

export type GoogleTokenRefreshResult =
  | { ok: true; accessToken: string; expiresIn: number; scopes: string }
  | { ok: false; error: 'invalid_grant' | 'server_error'; message: string };

export async function refreshGoogleAccessToken(input: {
  clientId: string;
  clientSecret: string;
  refreshToken: string;
}): Promise<GoogleTokenRefreshResult> {
  const body = new URLSearchParams({
    grant_type: 'refresh_token',
    refresh_token: input.refreshToken,
    client_id: input.clientId,
    client_secret: input.clientSecret,
  });
  try {
    const res = await fetch(GOOGLE_OAUTH_TOKEN_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
    });
    const payload = (await res.json().catch(() => null)) as GoogleTokenPayload | null;
    if (res.ok && payload?.access_token) {
      return {
        ok: true,
        accessToken: payload.access_token,
        expiresIn: Number(payload.expires_in) > 0 ? Number(payload.expires_in) : 3600,
        scopes: payload.scope || GOOGLE_CALENDAR_ALL_SCOPES.join(' '),
      };
    }
    if (payload?.error === 'invalid_grant') {
      return {
        ok: false,
        error: 'invalid_grant',
        message: 'Tu acceso a Google Calendar venció o fue revocado. Volvé a conectarte.',
      };
    }
    return {
      ok: false,
      error: 'server_error',
      message: `Google rechazó la renovación del acceso (${payload?.error || res.status}).`,
    };
  } catch {
    return {
      ok: false,
      error: 'server_error',
      message: 'No se pudo contactar a Google para renovar el acceso a Calendar.',
    };
  }
}

/** Revoca el token en Google; es best-effort (no bloquea la desconexión local). */
export async function revokeGoogleToken(token: string): Promise<void> {
  if (!token) return;
  try {
    await fetch(`${GOOGLE_OAUTH_REVOKE_URL}?token=${encodeURIComponent(token)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    });
  } catch {
    // La desconexión local se completa igual.
  }
}

export function readEmailFromIdToken(idToken: string | null | undefined): string | null {
  if (!idToken) return null;
  const parts = idToken.split('.');
  if (parts.length < 2) return null;
  const payloadBytes = base64UrlToBytes(parts[1]);
  if (!payloadBytes) return null;
  try {
    const payload = JSON.parse(new TextDecoder().decode(payloadBytes)) as { email?: unknown };
    return typeof payload.email === 'string' && payload.email.includes('@')
      ? payload.email
      : null;
  } catch {
    return null;
  }
}

export async function fetchGoogleUserEmail(accessToken: string): Promise<string | null> {
  try {
    const res = await fetch(GOOGLE_USERINFO_URL, {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    if (!res.ok) return null;
    const payload = (await res.json().catch(() => null)) as { email?: unknown } | null;
    return typeof payload?.email === 'string' && payload.email.includes('@')
      ? payload.email
      : null;
  } catch {
    return null;
  }
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * Página de cierre del popup OAuth. Avisa al opener con postMessage (mismo origen)
 * y, si no hay opener (flujo con redirección completa), vuelve a la agenda.
 */
export function buildGoogleCalendarCallbackHtml(input: {
  ok: boolean;
  message: string;
  siteOrigin: string;
}): string {
  const payload = JSON.stringify({
    type: 'odontohelper:google-calendar',
    ok: input.ok,
    message: input.message,
  }).replace(/</g, '\\u003c');
  const targetOrigin = JSON.stringify(input.siteOrigin).replace(/</g, '\\u003c');
  const redirectPath = input.ok ? '/agenda?googleCalendar=connected' : '/agenda?googleCalendar=error';
  const redirectUrl = JSON.stringify(`${input.siteOrigin}${redirectPath}`).replace(/</g, '\\u003c');
  const title = input.ok ? 'Google Calendar conectado' : 'No se pudo conectar Google Calendar';
  return `<!doctype html>
<html lang="es">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)}</title>
</head>
<body style="font-family:system-ui,sans-serif;padding:24px;color:#0f172a">
<p>${escapeHtml(input.message)}</p>
<p><a href="${escapeHtml(`${input.siteOrigin}/agenda`)}">Volver a OdontoHelper</a></p>
<script>
(function () {
  var payload = ${payload};
  var targetOrigin = ${targetOrigin};
  try {
    if (window.opener && !window.opener.closed) {
      window.opener.postMessage(payload, targetOrigin);
      window.close();
      return;
    }
  } catch (e) {}
  if (${input.ok ? 'true' : 'false'}) {
    window.location.replace(${redirectUrl});
  }
})();
</script>
</body>
</html>`;
}
