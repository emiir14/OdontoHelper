import { beforeEach, describe, expect, it } from 'vitest';
import { createNodeSqliteD1 } from '../worker/nodeSqliteD1';
import { handleWorkerRequest } from '../worker/router';
import type { D1Database, WorkerEnv } from '../worker/types';

const ADMIN_TOKEN = 'admin-security-test-token';
const ORIGIN = 'https://app.odontohelper.local';

function buildEnv(db: D1Database): WorkerEnv {
  return {
    DB: db,
    GROQ_API_KEY: '',
    ADMIN_API_TOKEN: ADMIN_TOKEN,
    SITE_URL: ORIGIN,
  };
}

async function callApi(
  env: WorkerEnv,
  urlPath: string,
  options: {
    method?: string;
    token?: string;
    cookie?: string;
    origin?: string;
    adminToken?: string;
    body?: unknown;
  } = {}
): Promise<Response> {
  const headers = new Headers();
  if (options.token) headers.set('Authorization', `Bearer ${options.token}`);
  if (options.cookie) headers.set('Cookie', options.cookie);
  if (options.origin) headers.set('Origin', options.origin);
  if (options.adminToken) headers.set('x-admin-token', options.adminToken);
  let body: string | undefined;
  if (options.body !== undefined) {
    headers.set('Content-Type', 'application/json');
    body = JSON.stringify(options.body);
  }
  const req = new Request(`${ORIGIN}${urlPath}`, {
    method: options.method || 'GET',
    headers,
    body,
  });
  const res = await handleWorkerRequest(req, env);
  if (!res) throw new Error(`Unhandled route: ${urlPath}`);
  return res;
}

async function createWorkspaceUser(
  env: WorkerEnv,
  input: { email: string; fullName: string; clinicName: string; password: string }
): Promise<{ token: string; userId: string; workspaceId: string }> {
  const inviteRes = await callApi(env, '/api/admin/invitations', {
    method: 'POST',
    adminToken: ADMIN_TOKEN,
    body: { email: input.email, fullName: input.fullName },
  });
  expect(inviteRes.status).toBe(201);
  const invite = (await inviteRes.json()) as { inviteUrl: string };
  const inviteToken = new URL(invite.inviteUrl).searchParams.get('invite') || '';
  expect(inviteToken).toBeTruthy();

  const registerRes = await callApi(env, '/api/auth/register', {
    method: 'POST',
    body: {
      inviteToken,
      fullName: input.fullName,
      clinicName: input.clinicName,
      email: input.email,
      password: input.password,
    },
  });
  expect(registerRes.status).toBe(201);
  const registered = (await registerRes.json()) as {
    token: string;
    user: { id: string };
    workspace: { id: string };
  };
  return {
    token: registered.token,
    userId: registered.user.id,
    workspaceId: registered.workspace.id,
  };
}

async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest))
    .map((byte) => byte.toString(16).padStart(2, '0'))
    .join('');
}

describe('Seguridad y operación del Worker', () => {
  let db: D1Database;
  let env: WorkerEnv;

  beforeEach(() => {
    db = createNodeSqliteD1(':memory:');
    env = buildEnv(db);
  });

  it('exige sesión válida en todas las rutas privadas y rechaza tokens inválidos', async () => {
    const privateRoutes: Array<{ method: string; path: string }> = [
      { method: 'GET', path: '/api/auth/me' },
      { method: 'GET', path: '/api/bootstrap' },
      { method: 'GET', path: '/api/patients' },
      { method: 'GET', path: '/api/patients/pat_seed_01' },
      { method: 'POST', path: '/api/patients' },
      { method: 'PATCH', path: '/api/patients/pat_seed_01' },
      { method: 'DELETE', path: '/api/patients/pat_seed_01' },
      { method: 'GET', path: '/api/appointments' },
      { method: 'POST', path: '/api/appointments' },
      { method: 'PATCH', path: '/api/appointments/appt_x' },
      { method: 'DELETE', path: '/api/appointments/appt_x' },
      { method: 'GET', path: '/api/calendar/google/status' },
      { method: 'POST', path: '/api/calendar/google/start' },
      { method: 'GET', path: '/api/calendar/google/access-token' },
      { method: 'POST', path: '/api/calendar/google/disconnect' },
      { method: 'GET', path: '/api/settings' },
      { method: 'GET', path: '/api/sessions' },
    ];

    for (const route of privateRoutes) {
      const withoutToken = await callApi(env, route.path, { method: route.method });
      expect(withoutToken.status, `${route.method} ${route.path} sin token`).toBe(401);
      expect(withoutToken.headers.get('Cache-Control')).toBe('no-store');

      const withInvalidToken = await callApi(env, route.path, {
        method: route.method,
        token: 'x'.repeat(48),
      });
      expect(withInvalidToken.status, `${route.method} ${route.path} con token inválido`).toBe(
        401
      );
    }

    const wrongAdmin = await callApi(env, '/api/admin/invitations', {
      method: 'POST',
      adminToken: 'token-incorrecto',
      body: { email: 'nadie@example.com' },
    });
    expect(wrongAdmin.status).toBe(401);
  });

  it('invalida la sesión al cerrar sesión y rechaza sesiones vencidas', async () => {
    const user = await createWorkspaceUser(env, {
      email: 'sesion@clinica.uy',
      fullName: 'Dra. Sesión',
      clinicName: 'Consultorio Sesión',
      password: 'password123',
    });

    const meBefore = await callApi(env, '/api/auth/me', { token: user.token });
    expect(meBefore.status).toBe(200);
    expect(meBefore.headers.get('Cache-Control')).toBe('no-store');

    const logout = await callApi(env, '/api/auth/logout', {
      method: 'POST',
      token: user.token,
    });
    expect(logout.status).toBe(200);

    const meAfterLogout = await callApi(env, '/api/auth/me', { token: user.token });
    expect(meAfterLogout.status).toBe(401);

    // Nueva sesión y vencimiento forzado en D1.
    const login = await callApi(env, '/api/auth/login', {
      method: 'POST',
      body: { identifier: 'sesion@clinica.uy', password: 'password123' },
    });
    expect(login.status).toBe(200);
    const loginData = (await login.json()) as { token: string };
    expect((await callApi(env, '/api/auth/me', { token: loginData.token })).status).toBe(200);

    const tokenHash = await sha256Hex(loginData.token);
    await db
      .prepare(`UPDATE auth_sessions SET expires_at = ? WHERE token_hash = ?`)
      .bind(Date.now() - 1000, tokenHash)
      .run();

    const expired = await callApi(env, '/api/auth/me', { token: loginData.token });
    expect(expired.status).toBe(401);
  });

  it('bloquea mutaciones por cookie desde un origen ajeno (protección CSRF)', async () => {
    const user = await createWorkspaceUser(env, {
      email: 'csrf@clinica.uy',
      fullName: 'Dr. CSRF',
      clinicName: 'Consultorio CSRF',
      password: 'password123',
    });
    void user;

    const login = await callApi(env, '/api/auth/login', {
      method: 'POST',
      body: { identifier: 'csrf@clinica.uy', password: 'password123' },
    });
    const setCookie = login.headers.get('Set-Cookie') || '';
    expect(setCookie).toContain('oh_session=');
    expect(setCookie).toContain('HttpOnly');
    const cookiePair = setCookie.split(';')[0];

    const evilMutation = await callApi(env, '/api/appointments', {
      method: 'POST',
      cookie: cookiePair,
      origin: 'https://evil.example',
      body: {
        patientName: 'Turno CSRF',
        date: '2027-03-01',
        startTime: '09:00',
      },
    });
    expect(evilMutation.status).toBe(401);

    const sameOriginMutation = await callApi(env, '/api/appointments', {
      method: 'POST',
      cookie: cookiePair,
      origin: ORIGIN,
      body: {
        patientName: 'Turno legítimo',
        date: '2027-03-01',
        startTime: '09:00',
      },
    });
    expect(sameOriginMutation.status).toBe(201);
  });

  it('aísla turnos y pacientes entre dos consultorios', async () => {
    const tenantA = await createWorkspaceUser(env, {
      email: 'tenant-a@clinica.uy',
      fullName: 'Dra. A',
      clinicName: 'Consultorio A',
      password: 'password123',
    });
    const tenantB = await createWorkspaceUser(env, {
      email: 'tenant-b@clinica.uy',
      fullName: 'Dr. B',
      clinicName: 'Consultorio B',
      password: 'password123',
    });

    const createApptRes = await callApi(env, '/api/appointments', {
      method: 'POST',
      token: tenantA.token,
      body: {
        patientName: 'Paciente de A',
        date: '2027-04-15',
        startTime: '10:00',
        durationMin: 30,
        procedure: 'Control',
        status: 'confirmed',
      },
    });
    expect(createApptRes.status).toBe(201);
    const createdAppt = (await createApptRes.json()) as {
      appointment: { id: string };
    };
    const apptId = createdAppt.appointment.id;

    const createPatientRes = await callApi(env, '/api/patients', {
      method: 'POST',
      token: tenantA.token,
      body: {
        id: 'pat_tenant_a_secret',
        fullName: 'Paciente Secreto A',
        dni: '1.111.111-1',
        phone: '099 000 000',
      },
    });
    expect(createPatientRes.status).toBe(201);

    // B no ve el turno ni el paciente de A.
    const listB = await callApi(env, '/api/appointments', { token: tenantB.token });
    expect(listB.status).toBe(200);
    const listBData = (await listB.json()) as { appointments: unknown[] };
    expect(listBData.appointments).toHaveLength(0);

    const patientB = await callApi(env, '/api/patients/pat_tenant_a_secret', {
      token: tenantB.token,
    });
    expect(patientB.status).toBe(404);

    const crossPatch = await callApi(env, `/api/appointments/${apptId}`, {
      method: 'PATCH',
      token: tenantB.token,
      body: { startTime: '23:59' },
    });
    expect(crossPatch.status).toBe(404);

    // El DELETE es idempotente y responde 200 aunque no toque filas ajenas:
    // el filtro por workspace_id impide modificar el turno de A.
    const crossDelete = await callApi(env, `/api/appointments/${apptId}`, {
      method: 'DELETE',
      token: tenantB.token,
    });
    expect(crossDelete.status).toBe(200);

    // El turno de A permanece intacto.
    const listA = await callApi(env, '/api/appointments', { token: tenantA.token });
    const listAData = (await listA.json()) as {
      appointments: Array<{ id: string; startTime: string; deletedAt?: number | null }>;
    };
    const apptA = listAData.appointments.find((item) => item.id === apptId);
    expect(apptA).toBeTruthy();
    expect(apptA?.startTime).toBe('10:00');
    expect(apptA?.deletedAt ?? null).toBeNull();
  });

  it('protege archivos de pacientes sin R2: rechaza data URL demasiado grande y guarda los chicos', async () => {
    const demoRes = await callApi(env, '/api/auth/demo', { method: 'POST' });
    expect(demoRes.status).toBe(200);
    const demo = (await demoRes.json()) as { token: string };

    const tooBig = await callApi(env, '/api/patient-files', {
      method: 'POST',
      token: demo.token,
      body: {
        id: 'pfile_too_big_test',
        patientId: 'pat_seed_01',
        name: 'estudio-grande.png',
        mimeType: 'image/png',
        dataUrl: `data:image/png;base64,${'A'.repeat(1_850_000)}`,
      },
    });
    expect(tooBig.status).toBe(413);
    const tooBigPayload = (await tooBig.json()) as { error?: string };
    expect(tooBigPayload.error).toContain('R2');
    const notInserted = await db
      .prepare(`SELECT id FROM patient_files WHERE id = ? LIMIT 1`)
      .bind('pfile_too_big_test')
      .first();
    expect(notInserted).toBeNull();

    const okDataUrl = 'data:image/png;base64,iVBORw0KGgo=';
    const small = await callApi(env, '/api/patient-files', {
      method: 'POST',
      token: demo.token,
      body: {
        id: 'pfile_small_ok_test',
        patientId: 'pat_seed_01',
        name: 'radiografia-chica.png',
        mimeType: 'image/png',
        dataUrl: okDataUrl,
      },
    });
    expect(small.status).toBe(201);
    const stored = await db
      .prepare(`SELECT data_url, r2_key FROM patient_files WHERE id = ? LIMIT 1`)
      .bind('pfile_small_ok_test')
      .first<{ data_url: string | null; r2_key: string | null }>();
    expect(stored?.data_url).toBe(okDataUrl);
    expect(stored?.r2_key).toBeNull();
  });

  it('expone un health check operativo sin datos sensibles', async () => {
    const health = await callApi(env, '/api/health');
    expect(health.status).toBe(200);
    expect(health.headers.get('Cache-Control')).toBe('no-store');
    const data = (await health.json()) as Record<string, unknown>;
    expect(data.ok).toBe(true);
    expect(data.service).toBe('odontohelper-cloudflare');
    expect(data.databaseReady).toBe(true);
    expect(JSON.stringify(data)).not.toContain('ADMIN');
    expect(JSON.stringify(data)).not.toContain('GROQ_API_KEY');
  });
});
