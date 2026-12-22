import { beforeEach, describe, expect, it } from 'vitest';
import { createNodeSqliteD1 } from '../worker/nodeSqliteD1';
import { handleWorkerRequest } from '../worker/router';
import type { D1Database, WorkerEnv } from '../worker/types';

function buildEnv(db: D1Database): WorkerEnv {
  return {
    DB: db,
    GROQ_API_KEY: '',
    ADMIN_API_TOKEN: 'admin-test-token',
    SITE_URL: 'https://app.odontohelper.local',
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

describe('Alta de cuentas por invitación', () => {
  let db: D1Database;
  let env: WorkerEnv;

  beforeEach(() => {
    db = createNodeSqliteD1(':memory:');
    env = buildEnv(db);
  });

  it('bloquea el registro público cuando no hay invitación', async () => {
    const res = await callApi(env, '/api/auth/register', {
      method: 'POST',
      body: {
        fullName: 'Dra. Pública',
        clinicName: 'Consultorio Público',
        email: 'publica@clinica.uy',
        password: 'password123',
      },
    });
    expect(res.status).toBe(403);
    const data = (await res.json()) as { code?: string };
    expect(data.code).toBe('SIGNUP_INVITE_REQUIRED');
  });

  it('crea una invitación, valida el link y permite activar la cuenta una sola vez', async () => {
    const unauthorized = await callApi(env, '/api/admin/invitations', {
      method: 'POST',
      body: { email: 'nueva@clinica.uy' },
    });
    expect(unauthorized.status).toBe(401);

    const created = await callApi(env, '/api/admin/invitations', {
      method: 'POST',
      adminToken: 'admin-test-token',
      body: {
        email: 'nueva@clinica.uy',
        fullName: 'Dra. Nueva',
        intendedPlan: 'pro',
        intendedCycle: 'annual',
      },
    });
    expect(created.status).toBe(201);
    const createdData = (await created.json()) as {
      inviteUrl: string;
      emailStatus: string;
      expiresAt: number;
    };
    expect(createdData.inviteUrl).toContain('/registro?invite=');
    expect(createdData.emailStatus).toBe('not-configured');
    expect(createdData.expiresAt).toBeGreaterThan(Date.now());

    const inviteToken = new URL(createdData.inviteUrl).searchParams.get('invite') || '';

    const infoRes = await callApi(
      env,
      `/api/auth/invitation?token=${encodeURIComponent(inviteToken)}`
    );
    expect(infoRes.status).toBe(200);
    const info = (await infoRes.json()) as {
      invitation: { email: string; intendedPlan: string; intendedCycle: string };
    };
    expect(info.invitation.email).toBe('nueva@clinica.uy');
    expect(info.invitation.intendedPlan).toBe('pro');
    expect(info.invitation.intendedCycle).toBe('annual');

    const accepted = await callApi(env, '/api/auth/register', {
      method: 'POST',
      body: {
        inviteToken,
        fullName: 'Dra. Nueva',
        clinicName: 'Consultorio Nueva',
        email: 'nueva@clinica.uy',
        password: 'password123',
      },
    });
    expect(accepted.status).toBe(201);
    const acceptedData = (await accepted.json()) as {
      token: string;
      workspace: { name: string };
    };
    expect(acceptedData.token).toBeTruthy();
    expect(acceptedData.workspace.name).toBe('Consultorio Nueva');

    const login = await callApi(env, '/api/auth/login', {
      method: 'POST',
      body: { identifier: 'nueva@clinica.uy', password: 'password123' },
    });
    expect(login.status).toBe(200);

    const reuse = await callApi(env, '/api/auth/register', {
      method: 'POST',
      body: {
        inviteToken,
        fullName: 'Otra Persona',
        clinicName: 'Otro Consultorio',
        email: 'nueva@clinica.uy',
        password: 'password123',
      },
    });
    expect(reuse.status).toBe(409);
  });

  it('respalda en el servidor nombre obligatorio, contraseña de 8+ y consultorio opcional', async () => {
    const created = await callApi(env, '/api/admin/invitations', {
      method: 'POST',
      adminToken: 'admin-test-token',
      body: { email: 'respaldo@clinica.uy' },
    });
    expect(created.status).toBe(201);
    const createdData = (await created.json()) as { inviteUrl: string };
    const inviteToken = new URL(createdData.inviteUrl).searchParams.get('invite') || '';

    const shortPassword = await callApi(env, '/api/auth/register', {
      method: 'POST',
      body: {
        inviteToken,
        fullName: 'Dra. Respaldo',
        email: 'respaldo@clinica.uy',
        password: '1234567',
      },
    });
    expect(shortPassword.status).toBe(400);
    expect(((await shortPassword.json()) as { error: string }).error).toContain(
      '8 caracteres'
    );

    const missingName = await callApi(env, '/api/auth/register', {
      method: 'POST',
      body: {
        inviteToken,
        fullName: '   ',
        email: 'respaldo@clinica.uy',
        password: 'Password123!',
      },
    });
    expect(missingName.status).toBe(400);
    expect(((await missingName.json()) as { error: string }).error).toContain(
      'nombre completo'
    );

    const accepted = await callApi(env, '/api/auth/register', {
      method: 'POST',
      body: {
        inviteToken,
        fullName: 'Dra. Respaldo',
        email: 'respaldo@clinica.uy',
        password: 'Password123!',
      },
    });
    expect(accepted.status).toBe(201);
    const acceptedData = (await accepted.json()) as { workspace: { name: string } };
    expect(acceptedData.workspace.name).toBe('Consultorio Dra. Respaldo');
  });

  it('rechaza invitaciones vencidas', async () => {
    const created = await callApi(env, '/api/admin/invitations', {
      method: 'POST',
      adminToken: 'admin-test-token',
      body: { email: 'vence@clinica.uy', expiresInDays: 1 },
    });
    const createdData = (await created.json()) as { inviteUrl: string };
    const inviteToken = new URL(createdData.inviteUrl).searchParams.get('invite') || '';

    await db
      .prepare(`UPDATE account_invitations SET expires_at = ? WHERE email = ?`)
      .bind(Date.now() - 1000, 'vence@clinica.uy')
      .run();

    const infoRes = await callApi(
      env,
      `/api/auth/invitation?token=${encodeURIComponent(inviteToken)}`
    );
    expect(infoRes.status).toBe(410);
  });
});
