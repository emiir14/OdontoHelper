import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createNodeSqliteD1 } from '../worker/nodeSqliteD1';
import { handleWorkerRequest } from '../worker/router';
import {
  decryptGoogleRefreshToken,
  encryptGoogleRefreshToken,
  resolveGoogleOAuthConfig,
} from '../worker/googleCalendar';
import type { D1Database, WorkerEnv } from '../worker/types';

const TEST_CONFIG = {
  GOOGLE_OAUTH_CLIENT_ID: 'client-id-test.apps.googleusercontent.com',
  GOOGLE_OAUTH_CLIENT_SECRET: 'client-secret-test',
  GOOGLE_TOKEN_KEY: 'token-encryption-key-for-tests',
} as const;

function makeIdToken(payload: Record<string, unknown>): string {
  const encode = (value: unknown) =>
    Buffer.from(JSON.stringify(value)).toString('base64url');
  return `${encode({ alg: 'RS256', typ: 'JWT' })}.${encode(payload)}.signature`;
}

function buildEnv(db: D1Database, overrides: Partial<WorkerEnv> = {}): WorkerEnv {
  return {
    DB: db,
    GROQ_API_KEY: '',
    ALLOW_PUBLIC_SIGNUP: '1',
    ...TEST_CONFIG,
    ...overrides,
  };
}

async function callApi(
  env: WorkerEnv,
  urlPath: string,
  options: { method?: string; token?: string; body?: unknown; cookie?: string } = {}
): Promise<Response> {
  const headers = new Headers();
  if (options.token) headers.set('Authorization', `Bearer ${options.token}`);
  if (options.cookie) headers.set('Cookie', options.cookie);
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
  return handleWorkerRequest(req, env);
}

function firstCookiePair(setCookie: string | null): string {
  return (setCookie || '').split(';')[0] || '';
}

async function loginDemo(env: WorkerEnv): Promise<string> {
  const res = await callApi(env, '/api/auth/demo', { method: 'POST' });
  const data = (await res.json()) as { token?: string };
  if (!data.token) throw new Error('Demo login failed');
  return data.token;
}

interface MockFetchState {
  tokenCalls: Array<Record<string, string>>;
  revokeCalls: string[];
  refreshError?: 'invalid_grant';
}

function installGoogleFetchMock(state: MockFetchState): void {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input.toString();
      const bodyText = typeof init?.body === 'string' ? init.body : '';
      const params = Object.fromEntries(new URLSearchParams(bodyText).entries());

      if (url === 'https://oauth2.googleapis.com/token') {
        state.tokenCalls.push(params);
        if (params.grant_type === 'authorization_code') {
          return new Response(
            JSON.stringify({
              access_token: 'ya29.initial-access',
              refresh_token: '1//refresh-secret-value',
              expires_in: 3599,
              scope: 'openid email https://www.googleapis.com/auth/calendar.events',
              id_token: makeIdToken({ email: 'dra.demo@example.com' }),
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        if (params.grant_type === 'refresh_token') {
          if (state.refreshError === 'invalid_grant') {
            return new Response(JSON.stringify({ error: 'invalid_grant' }), {
              status: 400,
              headers: { 'Content-Type': 'application/json' },
            });
          }
          return new Response(
            JSON.stringify({
              access_token: 'ya29.refreshed-access',
              expires_in: 3600,
              scope: 'https://www.googleapis.com/auth/calendar.events',
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
      }
      if (url.startsWith('https://oauth2.googleapis.com/revoke')) {
        state.revokeCalls.push(url);
        return new Response('', { status: 200 });
      }
      if (url.startsWith('https://openidconnect.googleapis.com/v1/userinfo')) {
        return new Response(JSON.stringify({ email: 'dra.demo@example.com' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      throw new Error(`Unexpected fetch in test: ${url}`);
    })
  );
}

describe('Google Calendar OAuth server-side flow', () => {
  let db: D1Database;
  let env: WorkerEnv;
  let fetchState: MockFetchState;

  beforeEach(() => {
    db = createNodeSqliteD1(':memory:');
    env = buildEnv(db);
    fetchState = { tokenCalls: [], revokeCalls: [] };
    installGoogleFetchMock(fetchState);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('requires the three server secrets and encrypts refresh tokens at rest', async () => {
    expect(resolveGoogleOAuthConfig({ DB: db })).toBeNull();
    expect(resolveGoogleOAuthConfig(env)).not.toBeNull();

    const cipher = await encryptGoogleRefreshToken('1//super-secret', 'k');
    expect(cipher.startsWith('v1.')).toBe(true);
    expect(cipher).not.toContain('super-secret');
    expect(await decryptGoogleRefreshToken(cipher, 'k')).toBe('1//super-secret');
    expect(await decryptGoogleRefreshToken(cipher, 'other-key')).toBeNull();
    expect(await decryptGoogleRefreshToken('v1.bad.bad', 'k')).toBeNull();
  });

  it('reports unavailable when secrets are missing', async () => {
    const token = await loginDemo(env);
    const envNoConfig = buildEnv(db, {
      GOOGLE_OAUTH_CLIENT_ID: undefined,
      GOOGLE_OAUTH_CLIENT_SECRET: undefined,
      GOOGLE_TOKEN_KEY: undefined,
    });
    const statusRes = await callApi(envNoConfig, '/api/calendar/google/status', { token });
    const status = (await statusRes.json()) as {
      available: boolean;
      connected: boolean;
    };
    expect(status.available).toBe(false);
    expect(status.connected).toBe(false);

    const startRes = await callApi(envNoConfig, '/api/calendar/google/start', {
      method: 'POST',
      token,
    });
    expect(startRes.status).toBe(503);
  });

  it('connects once, stores an encrypted refresh token, refreshes silently and disconnects', async () => {
    const token = await loginDemo(env);

    const statusBefore = (await (
      await callApi(env, '/api/calendar/google/status', { token })
    ).json()) as { available: boolean; connected: boolean };
    expect(statusBefore).toEqual({
      ok: true,
      available: true,
      connected: false,
      email: null,
      connectedAt: null,
    });

    const startRes = await callApi(env, '/api/calendar/google/start', {
      method: 'POST',
      token,
    });
    const startPayload = (await startRes.json()) as { url: string };
    const authUrl = new URL(startPayload.url);
    expect(`${authUrl.origin}${authUrl.pathname}`).toBe(
      'https://accounts.google.com/o/oauth2/v2/auth'
    );
    expect(authUrl.searchParams.get('client_id')).toBe(TEST_CONFIG.GOOGLE_OAUTH_CLIENT_ID);
    expect(authUrl.searchParams.get('response_type')).toBe('code');
    expect(authUrl.searchParams.get('access_type')).toBe('offline');
    expect(authUrl.searchParams.get('prompt')).toBe('consent');
    expect(authUrl.searchParams.get('code_challenge_method')).toBe('S256');
    expect(authUrl.searchParams.get('code_challenge')?.length).toBeGreaterThan(20);
    expect(authUrl.searchParams.get('scope')).toContain(
      'https://www.googleapis.com/auth/calendar.events'
    );
    expect(authUrl.searchParams.get('redirect_uri')).toBe(
      'https://app.odontohelper.local/api/calendar/google/callback'
    );
    const state = authUrl.searchParams.get('state') || '';
    expect(state.length).toBeGreaterThan(20);
    const stateCookie = firstCookiePair(startRes.headers.get('set-cookie'));
    expect(stateCookie).toContain('odonto_google_oauth_state=');

    const callbackRes = await callApi(
      env,
      `/api/calendar/google/callback?state=${encodeURIComponent(state)}&code=auth-code-123`,
      { cookie: stateCookie }
    );
    expect(callbackRes.status).toBe(200);
    expect(callbackRes.headers.get('Content-Type')).toContain('text/html');
    const callbackHtml = await callbackRes.text();
    expect(callbackHtml).toContain('odontohelper:google-calendar');
    expect(callbackHtml).toContain('dra.demo@example.com');

    const exchangeCall = fetchState.tokenCalls.find(
      (call) => call.grant_type === 'authorization_code'
    );
    expect(exchangeCall?.code).toBe('auth-code-123');
    expect(exchangeCall?.code_verifier?.length).toBeGreaterThan(20);
    expect(exchangeCall?.redirect_uri).toBe(
      'https://app.odontohelper.local/api/calendar/google/callback'
    );

    const connection = await db
      .prepare(`SELECT google_email, refresh_token_cipher, scopes FROM google_calendar_connections`)
      .first<{ google_email: string; refresh_token_cipher: string; scopes: string }>();
    expect(connection?.google_email).toBe('dra.demo@example.com');
    expect(connection?.refresh_token_cipher.startsWith('v1.')).toBe(true);
    expect(connection?.refresh_token_cipher).not.toContain('refresh-secret-value');
    expect(connection?.scopes).toContain('calendar.events');

    // El state es de un solo uso: reutilizarlo no vuelve a canjear código.
    const replayRes = await callApi(
      env,
      `/api/calendar/google/callback?state=${encodeURIComponent(state)}&code=replay-code`,
      { cookie: stateCookie }
    );
    const replayHtml = await replayRes.text();
    expect(replayHtml).toContain('utilizada');
    expect(
      fetchState.tokenCalls.filter((call) => call.grant_type === 'authorization_code')
    ).toHaveLength(1);

    const statusAfter = (await (
      await callApi(env, '/api/calendar/google/status', { token })
    ).json()) as { connected: boolean; email: string | null };
    expect(statusAfter.connected).toBe(true);
    expect(statusAfter.email).toBe('dra.demo@example.com');

    const accessTokenRes = await callApi(env, '/api/calendar/google/access-token', {
      token,
    });
    expect(accessTokenRes.status).toBe(200);
    const accessTokenPayload = (await accessTokenRes.json()) as {
      accessToken: string;
      expiresAt: number;
      email: string;
    };
    expect(accessTokenPayload.accessToken).toBe('ya29.refreshed-access');
    expect(accessTokenPayload.expiresAt).toBeGreaterThan(Date.now());
    const refreshCall = fetchState.tokenCalls.find(
      (call) => call.grant_type === 'refresh_token'
    );
    expect(refreshCall?.refresh_token).toBe('1//refresh-secret-value');
    expect(refreshCall?.client_secret).toBe(TEST_CONFIG.GOOGLE_OAUTH_CLIENT_SECRET);

    const disconnectRes = await callApi(env, '/api/calendar/google/disconnect', {
      method: 'POST',
      token,
    });
    expect(disconnectRes.status).toBe(200);
    expect(fetchState.revokeCalls).toHaveLength(1);
    expect(fetchState.revokeCalls[0]).toContain(
      encodeURIComponent('1//refresh-secret-value')
    );
    const remaining = await db
      .prepare(`SELECT COUNT(*) AS cnt FROM google_calendar_connections`)
      .first<{ cnt: number }>();
    expect(Number(remaining?.cnt ?? 0)).toBe(0);
  });

  it('rejects expired or unknown states without contacting Google', async () => {
    const token = await loginDemo(env);
    const startRes = await callApi(env, '/api/calendar/google/start', {
      method: 'POST',
      token,
    });
    const startPayload = (await startRes.json()) as { url: string };
    const state = new URL(startPayload.url).searchParams.get('state') || '';
    const stateCookie = firstCookiePair(startRes.headers.get('set-cookie'));

    const unknownHtml = await (
      await callApi(env, '/api/calendar/google/callback?state=unknown-state&code=x', {
        cookie: 'odonto_google_oauth_state=unknown-state',
      })
    ).text();
    expect(unknownHtml).toContain('venció');

    await db.prepare(`UPDATE google_oauth_states SET expires_at = ?`).bind(Date.now() - 1000).run();
    const expiredHtml = await (
      await callApi(
        env,
        `/api/calendar/google/callback?state=${encodeURIComponent(state)}&code=x`,
        { cookie: stateCookie }
      )
    ).text();
    expect(expiredHtml).toContain('venció');
    expect(fetchState.tokenCalls).toHaveLength(0);
  });

  it('rejects an OAuth callback started in another browser (login CSRF)', async () => {
    const token = await loginDemo(env);
    const startRes = await callApi(env, '/api/calendar/google/start', {
      method: 'POST',
      token,
    });
    const startPayload = (await startRes.json()) as { url: string };
    const state = new URL(startPayload.url).searchParams.get('state') || '';

    const forgedRes = await callApi(
      env,
      `/api/calendar/google/callback?state=${encodeURIComponent(state)}&code=attacker-code`
    );
    const forgedHtml = await forgedRes.text();
    expect(forgedHtml).toContain('no corresponde a este navegador');
    expect(fetchState.tokenCalls).toHaveLength(0);
    const stored = await db
      .prepare(`SELECT COUNT(*) AS cnt FROM google_calendar_connections`)
      .first<{ cnt: number }>();
    expect(Number(stored?.cnt || 0)).toBe(0);
  });

  it('surfaces Google access_denied as a friendly cancellation page', async () => {
    const html = await (
      await callApi(env, '/api/calendar/google/callback?error=access_denied')
    ).text();
    expect(html).toContain('Cancelaste el acceso');
  });

  it('drops the stored connection when Google reports invalid_grant', async () => {
    const token = await loginDemo(env);
    const startRes = await callApi(env, '/api/calendar/google/start', {
      method: 'POST',
      token,
    });
    const startPayload = (await startRes.json()) as { url: string };
    const state = new URL(startPayload.url).searchParams.get('state') || '';
    const stateCookie = firstCookiePair(startRes.headers.get('set-cookie'));
    await callApi(
      env,
      `/api/calendar/google/callback?state=${encodeURIComponent(state)}&code=ok-code`,
      { cookie: stateCookie }
    );

    fetchState.refreshError = 'invalid_grant';
    const refreshRes = await callApi(env, '/api/calendar/google/access-token', { token });
    expect(refreshRes.status).toBe(409);
    const payload = (await refreshRes.json()) as { code?: string; error?: string };
    expect(payload.code).toBe('GOOGLE_REAUTH_REQUIRED');
    expect(payload.error).toContain('Volvé a conectarte');

    const remaining = await db
      .prepare(`SELECT COUNT(*) AS cnt FROM google_calendar_connections`)
      .first<{ cnt: number }>();
    expect(Number(remaining?.cnt ?? 0)).toBe(0);
  });

  it('requires an authenticated session for calendar routes', async () => {
    for (const [method, path] of [
      ['GET', '/api/calendar/google/status'],
      ['POST', '/api/calendar/google/start'],
      ['GET', '/api/calendar/google/access-token'],
      ['POST', '/api/calendar/google/disconnect'],
    ] as const) {
      const res = await callApi(env, path, { method });
      expect(res.status).toBe(401);
    }
  });
});
