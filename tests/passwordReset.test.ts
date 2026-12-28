import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createNodeSqliteD1 } from '../worker/nodeSqliteD1';
import { handleWorkerRequest } from '../worker/router';
import type { D1Database, WorkerEnv } from '../worker/types';

const RESEND_URL = 'https://api.resend.com/emails';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function buildEnv(db: D1Database, overrides: Partial<WorkerEnv> = {}): WorkerEnv {
  return {
    DB: db,
    GROQ_API_KEY: '',
    ADMIN_API_TOKEN: 'admin-test-token',
    SITE_URL: 'https://odontohelper.app',
    ...overrides,
  };
}

async function callApi(
  env: WorkerEnv,
  urlPath: string,
  options: {
    method?: string;
    token?: string;
    adminToken?: string;
    body?: unknown;
  } = {}
): Promise<Response> {
  const headers = new Headers();
  if (options.token) headers.set('Authorization', `Bearer ${options.token}`);
  if (options.adminToken) headers.set('x-admin-token', options.adminToken);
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

async function createUserViaInvitation(
  env: WorkerEnv,
  email = 'reset@clinica.uy'
): Promise<{ token: string; fullName: string }> {
  const created = await callApi(env, '/api/admin/invitations', {
    method: 'POST',
    adminToken: 'admin-test-token',
    body: { email, fullName: 'Dra. Reset' },
  });
  expect(created.status).toBe(201);
  const createdData = (await created.json()) as { inviteUrl: string };
  const inviteToken = new URL(createdData.inviteUrl).searchParams.get('invite') || '';

  const accepted = await callApi(env, '/api/auth/register', {
    method: 'POST',
    body: {
      inviteToken,
      fullName: 'Dra. Reset',
      clinicName: 'Consultorio Reset',
      email,
      password: 'password123',
    },
  });
  expect(accepted.status).toBe(201);
  const acceptedData = (await accepted.json()) as { token: string };
  return { token: acceptedData.token, fullName: 'Dra. Reset' };
}

function installResendMock() {
  const fetchMock = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) =>
    jsonResponse({ id: 'email_reset_123' })
  );
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

function installFailingResendMock() {
  const fetchMock = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) =>
    jsonResponse({ message: 'error' }, 500)
  );
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

function extractResetToken(fetchMock: ReturnType<typeof vi.fn>): string {
  const call = fetchMock.mock.calls.find(
    ([url]) => String(url) === RESEND_URL
  );
  expect(call).toBeTruthy();
  const init = call?.[1] as RequestInit | undefined;
  const payload = JSON.parse(String(init?.body)) as { text: string; to: string[] };
  const match = payload.text.match(/\/restablecer\?token=([A-Za-z0-9_-]+)/);
  expect(match).toBeTruthy();
  return match?.[1] || '';
}

describe('Recuperación de contraseña', () => {
  let db: D1Database;
  let env: WorkerEnv;

  beforeEach(() => {
    db = createNodeSqliteD1(':memory:');
    env = buildEnv(db);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('responde genéricamente para correos inexistentes y no envía email', async () => {
    const fetchMock = installResendMock();
    const res = await callApi(env, '/api/auth/forgot-password', {
      method: 'POST',
      body: { email: 'nadie@clinica.uy' },
    });
    expect(res.status).toBe(200);
    const data = (await res.json()) as { ok: boolean; message: string };
    expect(data.ok).toBe(true);
    expect(data.message).toContain('Si existe una cuenta con ese correo');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('rechaza un email con formato inválido', async () => {
    const res = await callApi(env, '/api/auth/forgot-password', {
      method: 'POST',
      body: { email: 'sin-arroba' },
    });
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: string }).error).toContain('correo electrónico válido');
  });

  it('envía el link de recuperación por Resend y devuelve la misma respuesta genérica', async () => {
    const email = 'reset@clinica.uy';
    await createUserViaInvitation(env, email);
    const fetchMock = installResendMock();
    env.RESEND_API_KEY = 're_test_key';
    env.EMAIL_FROM = 'OdontoHelper <hola@odontohelper.app>';

    const existing = await callApi(env, '/api/auth/forgot-password', {
      method: 'POST',
      body: { email: email.toUpperCase() },
    });
    expect(existing.status).toBe(200);
    const existingData = (await existing.json()) as { ok: boolean; message: string };
    expect(existingData.message).toContain('Si existe una cuenta con ese correo');

    const missing = await callApi(env, '/api/auth/forgot-password', {
      method: 'POST',
      body: { email: 'otra@clinica.uy' },
    });
    const missingData = (await missing.json()) as { message: string };
    expect(missingData.message).toBe(existingData.message);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [, init] = fetchMock.mock.calls[0];
    const payload = JSON.parse(String(init?.body)) as {
      from: string;
      to: string[];
      subject: string;
      text: string;
    };
    expect(payload.from).toBe('OdontoHelper <hola@odontohelper.app>');
    expect(payload.to).toEqual([email]);
    expect(payload.subject).toBe('Restablecé tu contraseña de OdontoHelper');
    expect(payload.text).toContain('https://odontohelper.app/restablecer?token=');
    const token = extractResetToken(fetchMock);
    expect(token.length).toBeGreaterThan(20);

    const info = await callApi(
      env,
      `/api/auth/password-reset?token=${encodeURIComponent(token)}`
    );
    expect(info.status).toBe(200);
    const infoData = (await info.json()) as {
      ok: boolean;
      reset: { email: string; fullName: string; expiresAt: number };
    };
    expect(infoData.ok).toBe(true);
    expect(infoData.reset.email).toBe(email);
    expect(infoData.reset.fullName).toBe('Dra. Reset');
    expect(infoData.reset.expiresAt).toBeGreaterThan(Date.now());
  });

  it('mantiene la respuesta genérica si Resend falla', async () => {
    const email = 'falla@clinica.uy';
    await createUserViaInvitation(env, email);
    installFailingResendMock();
    env.RESEND_API_KEY = 're_test_key';

    const res = await callApi(env, '/api/auth/forgot-password', {
      method: 'POST',
      body: { email },
    });
    expect(res.status).toBe(200);
    const data = (await res.json()) as { ok: boolean; message: string };
    expect(data.ok).toBe(true);
    expect(data.message).toContain('Si existe una cuenta con ese correo');

    const stored = await db
      .prepare(`SELECT COUNT(*) AS count FROM password_reset_tokens`)
      .first<{ count: number }>();
    expect(Number(stored?.count || 0)).toBe(1);
  });

  it('permite restablecer la contraseña una sola vez y cierra las sesiones activas', async () => {
    const email = 'restablece@clinica.uy';
    const user = await createUserViaInvitation(env, email);
    const fetchMock = installResendMock();
    env.RESEND_API_KEY = 're_test_key';

    await callApi(env, '/api/auth/forgot-password', {
      method: 'POST',
      body: { email },
    });
    const token = extractResetToken(fetchMock);

    const short = await callApi(env, '/api/auth/password-reset', {
      method: 'POST',
      body: { token, password: '1234567' },
    });
    expect(short.status).toBe(400);
    expect(((await short.json()) as { error: string }).error).toContain('8 caracteres');

    const wrongToken = await callApi(env, '/api/auth/password-reset', {
      method: 'POST',
      body: { token: 'token-invalido', password: 'NuevaClave123!' },
    });
    expect(wrongToken.status).toBe(404);

    const changed = await callApi(env, '/api/auth/password-reset', {
      method: 'POST',
      body: { token, password: 'NuevaClave123!' },
    });
    expect(changed.status).toBe(200);
    const changedData = (await changed.json()) as { ok: boolean; message: string };
    expect(changedData.ok).toBe(true);
    expect(changedData.message).toContain('Tu contraseña se actualizó');

    const meAfter = await callApi(env, '/api/auth/me', { token: user.token });
    expect(meAfter.status).toBe(401);

    const oldLogin = await callApi(env, '/api/auth/login', {
      method: 'POST',
      body: { identifier: email, password: 'password123' },
    });
    expect(oldLogin.status).toBe(401);

    const newLogin = await callApi(env, '/api/auth/login', {
      method: 'POST',
      body: { identifier: email, password: 'NuevaClave123!' },
    });
    expect(newLogin.status).toBe(200);

    const reuse = await callApi(env, '/api/auth/password-reset', {
      method: 'POST',
      body: { token, password: 'OtraClave123!' },
    });
    expect(reuse.status).toBe(409);

    const infoAfter = await callApi(
      env,
      `/api/auth/password-reset?token=${encodeURIComponent(token)}`
    );
    expect(infoAfter.status).toBe(409);
  });

  it('invalida links anteriores cuando se pide uno nuevo y rechaza links vencidos', async () => {
    const email = 'doble@clinica.uy';
    await createUserViaInvitation(env, email);
    const fetchMock = installResendMock();
    env.RESEND_API_KEY = 're_test_key';

    await callApi(env, '/api/auth/forgot-password', {
      method: 'POST',
      body: { email },
    });
    const firstToken = extractResetToken(fetchMock);

    await callApi(env, '/api/auth/forgot-password', {
      method: 'POST',
      body: { email },
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    const secondInit = fetchMock.mock.calls[1][1] as RequestInit;
    const secondText = (JSON.parse(String(secondInit.body)) as { text: string }).text;
    const secondToken = secondText.match(/\/restablecer\?token=([A-Za-z0-9_-]+)/)?.[1] || '';
    expect(secondToken).toBeTruthy();
    expect(secondToken).not.toBe(firstToken);

    const oldAttempt = await callApi(env, '/api/auth/password-reset', {
      method: 'POST',
      body: { token: firstToken, password: 'NuevaClave123!' },
    });
    expect(oldAttempt.status).toBe(409);

    await db
      .prepare(`UPDATE password_reset_tokens SET expires_at = ? WHERE used_at IS NULL`)
      .bind(Date.now() - 1000)
      .run();
    const expiredInfo = await callApi(
      env,
      `/api/auth/password-reset?token=${encodeURIComponent(secondToken)}`
    );
    expect(expiredInfo.status).toBe(410);
    const expiredAttempt = await callApi(env, '/api/auth/password-reset', {
      method: 'POST',
      body: { token: secondToken, password: 'NuevaClave123!' },
    });
    expect(expiredAttempt.status).toBe(410);
  });

  it('limita solicitudes repetidas de recuperación por IP', async () => {
    let lastStatus = 0;
    for (let attempt = 0; attempt < 11; attempt += 1) {
      const res = await callApi(env, '/api/auth/forgot-password', {
        method: 'POST',
        body: { email: 'nadie@clinica.uy' },
      });
      lastStatus = res.status;
      if (attempt < 10) expect(res.status).toBe(200);
    }
    expect(lastStatus).toBe(429);
  });

  it('exige al menos 8 caracteres al cambiar la contraseña desde la sesión', async () => {
    const email = 'cambio@clinica.uy';
    const user = await createUserViaInvitation(env, email);
    const res = await callApi(env, '/api/auth/change-password', {
      method: 'POST',
      token: user.token,
      body: { currentPassword: 'password123', newPassword: '1234567' },
    });
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: string }).error).toContain('8 caracteres');
  });
});
