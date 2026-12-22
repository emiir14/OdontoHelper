import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createNodeSqliteD1 } from '../worker/nodeSqliteD1';
import { handleWorkerRequest } from '../worker/router';
import { sendTransactionalEmail } from '../worker/email';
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
  email = 'cambia@clinica.uy'
): Promise<string> {
  const created = await callApi(env, '/api/admin/invitations', {
    method: 'POST',
    adminToken: 'admin-test-token',
    body: { email, fullName: 'Dra. Cambia', intendedPlan: 'base' },
  });
  expect(created.status).toBe(201);
  const createdData = (await created.json()) as { inviteUrl: string };
  const inviteToken = new URL(createdData.inviteUrl).searchParams.get('invite') || '';

  const accepted = await callApi(env, '/api/auth/register', {
    method: 'POST',
    body: {
      inviteToken,
      fullName: 'Dra. Cambia',
      clinicName: 'Consultorio Cambia',
      email,
      password: 'password123',
    },
  });
  expect(accepted.status).toBe(201);
  const acceptedData = (await accepted.json()) as { token: string };
  return acceptedData.token;
}

describe('Emails transaccionales con Resend', () => {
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

  it('no llama a Resend si falta la API key o el destinatario es inválido', async () => {
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => jsonResponse({ id: 'unused' }));
    vi.stubGlobal('fetch', fetchMock);

    const withoutKey = await sendTransactionalEmail(env, {
      to: 'destino@example.com',
      subject: 'Asunto',
      text: 'Cuerpo',
    });
    expect(withoutKey).toEqual({ sent: false, reason: 'not-configured' });

    const withKey = buildEnv(db, { RESEND_API_KEY: 're_test_key' });
    const invalid = await sendTransactionalEmail(withKey, {
      to: 'sin-arroba',
      subject: 'Asunto',
      text: 'Cuerpo',
    });
    expect(invalid).toEqual({ sent: false, reason: 'invalid-recipient' });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('envía el mail por la API de Resend con remitente, destinatario y texto', async () => {
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => jsonResponse({ id: 'email_test_123' }));
    vi.stubGlobal('fetch', fetchMock);
    const emailEnv = buildEnv(db, {
      RESEND_API_KEY: 're_test_key',
      EMAIL_FROM: 'OdontoHelper <hola@odontohelper.app>',
    });

    const result = await sendTransactionalEmail(emailEnv, {
      to: 'destino@example.com',
      subject: 'Asunto de prueba',
      text: 'Cuerpo de prueba',
      html: '<p>Cuerpo de prueba</p>',
    });
    expect(result).toEqual({ sent: true });
    expect(fetchMock).toHaveBeenCalledTimes(1);

    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe(RESEND_URL);
    expect(init?.method).toBe('POST');
    const headers = init?.headers as Record<string, string>;
    expect(headers.Authorization).toBe('Bearer re_test_key');
    expect(headers['Content-Type']).toBe('application/json');
    expect(JSON.parse(String(init?.body))).toEqual({
      from: 'OdontoHelper <hola@odontohelper.app>',
      to: ['destino@example.com'],
      subject: 'Asunto de prueba',
      text: 'Cuerpo de prueba',
      html: '<p>Cuerpo de prueba</p>',
    });
  });

  it('devuelve failed sin lanzar error si Resend responde con error o falla la red', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => jsonResponse({ message: 'error' }, 500))
    );
    const emailEnv = buildEnv(db, { RESEND_API_KEY: 're_test_key' });
    const input = { to: 'destino@example.com', subject: 'Asunto', text: 'Cuerpo' };
    await expect(sendTransactionalEmail(emailEnv, input)).resolves.toEqual({
      sent: false,
      reason: 'failed',
    });

    vi.stubGlobal(
      'fetch',
      vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => {
        throw new Error('network down');
      })
    );
    await expect(sendTransactionalEmail(emailEnv, input)).resolves.toEqual({
      sent: false,
      reason: 'failed',
    });
  });

  it('envía la invitación por Resend y devuelve emailStatus sent', async () => {
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => jsonResponse({ id: 'email_invite_123' }));
    vi.stubGlobal('fetch', fetchMock);
    env = buildEnv(db, {
      RESEND_API_KEY: 're_test_key',
      EMAIL_FROM: 'OdontoHelper <hola@odontohelper.app>',
    });

    const created = await callApi(env, '/api/admin/invitations', {
      method: 'POST',
      adminToken: 'admin-test-token',
      body: { email: 'invitada@clinica.uy', fullName: 'Dra. Invitada' },
    });
    expect(created.status).toBe(201);
    const data = (await created.json()) as {
      inviteUrl: string;
      emailStatus: string;
    };
    expect(data.emailStatus).toBe('sent');
    expect(data.inviteUrl).toContain('https://odontohelper.app/registro?invite=');
    expect(fetchMock).toHaveBeenCalledTimes(1);

    const [, init] = fetchMock.mock.calls[0];
    const payload = JSON.parse(String(init?.body)) as {
      from: string;
      to: string[];
      subject: string;
      text: string;
    };
    expect(payload.from).toBe('OdontoHelper <hola@odontohelper.app>');
    expect(payload.to).toEqual(['invitada@clinica.uy']);
    expect(payload.subject).toBe('Tu invitación a OdontoHelper');
    expect(payload.text).toContain(data.inviteUrl);
  });

  it('crea la invitación aunque Resend falle y devuelve emailStatus failed', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => jsonResponse({ message: 'error' }, 500))
    );
    env = buildEnv(db, { RESEND_API_KEY: 're_test_key' });

    const created = await callApi(env, '/api/admin/invitations', {
      method: 'POST',
      adminToken: 'admin-test-token',
      body: { email: 'falla@clinica.uy' },
    });
    expect(created.status).toBe(201);
    const data = (await created.json()) as { inviteUrl: string; emailStatus: string };
    expect(data.inviteUrl).toContain('/registro?invite=');
    expect(data.emailStatus).toBe('failed');
  });

  it('avisa por Resend al cambiar la contraseña y mantiene el cambio', async () => {
    const email = 'cambia@clinica.uy';
    const token = await createUserViaInvitation(env, email);
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => jsonResponse({ id: 'email_password_123' }));
    vi.stubGlobal('fetch', fetchMock);
    env.RESEND_API_KEY = 're_test_key';
    env.EMAIL_FROM = 'OdontoHelper <hola@odontohelper.app>';

    const changed = await callApi(env, '/api/auth/change-password', {
      method: 'POST',
      token,
      body: { currentPassword: 'password123', newPassword: 'NuevaClave123!' },
    });
    expect(changed.status).toBe(200);
    const data = (await changed.json()) as { ok: boolean; emailStatus: string };
    expect(data.ok).toBe(true);
    expect(data.emailStatus).toBe('sent');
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
    expect(payload.subject).toBe('Tu contraseña de OdontoHelper cambió');
    expect(payload.text).toContain(email);
    expect(payload.text).toContain('contraseña');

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
  });

  it('cambia la contraseña aunque falle el aviso por email', async () => {
    const email = 'sinmail@clinica.uy';
    const token = await createUserViaInvitation(env, email);
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => jsonResponse({ message: 'error' }, 500))
    );
    env.RESEND_API_KEY = 're_test_key';

    const changed = await callApi(env, '/api/auth/change-password', {
      method: 'POST',
      token,
      body: { currentPassword: 'password123', newPassword: 'NuevaClave123!' },
    });
    expect(changed.status).toBe(200);
    const data = (await changed.json()) as { ok: boolean; emailStatus: string };
    expect(data.ok).toBe(true);
    expect(data.emailStatus).toBe('failed');

    const newLogin = await callApi(env, '/api/auth/login', {
      method: 'POST',
      body: { identifier: email, password: 'NuevaClave123!' },
    });
    expect(newLogin.status).toBe(200);
  });
});
