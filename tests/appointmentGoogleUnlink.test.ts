import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createNodeSqliteD1 } from '../worker/nodeSqliteD1';
import { handleWorkerRequest } from '../worker/router';
import type { D1Database, WorkerEnv } from '../worker/types';

function buildEnv(db: D1Database): WorkerEnv {
  return {
    DB: db,
    GROQ_API_KEY: '',
    ALLOW_PUBLIC_SIGNUP: '1',
  };
}

async function callApi(
  env: WorkerEnv,
  urlPath: string,
  options: { method?: string; token?: string; body?: unknown } = {}
): Promise<Response> {
  const headers = new Headers();
  if (options.token) headers.set('Authorization', `Bearer ${options.token}`);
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

async function loginDemo(env: WorkerEnv): Promise<string> {
  const res = await callApi(env, '/api/auth/demo', { method: 'POST' });
  const data = (await res.json()) as { token?: string };
  if (!data.token) throw new Error('Demo login failed');
  return data.token;
}

describe('Appointment Google Calendar unlink persistence', () => {
  let db: D1Database;
  let env: WorkerEnv;
  let token: string;

  beforeEach(async () => {
    db = createNodeSqliteD1(':memory:');
    env = buildEnv(db);
    token = await loginDemo(env);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('clears googleEventId and googleSyncedAt when PATCH receives explicit null', async () => {
    const createdRes = await callApi(env, '/api/appointments', {
      method: 'POST',
      token,
      body: {
        id: 'appt_unlink_persist_test',
        patientName: 'Paciente Prueba',
        date: '2027-02-10',
        startTime: '10:30',
        durationMin: 30,
        procedure: 'Control',
        status: 'confirmed',
        googleEventId: 'gevt_persist_1',
        googleSyncedAt: 1797000000000,
      },
    });
    expect(createdRes.status).toBe(201);

    // PATCH con null explícito (lo que ahora envía el cliente al quitar de Google).
    const unlinkRes = await callApi(env, '/api/appointments/appt_unlink_persist_test', {
      method: 'PATCH',
      token,
      body: { googleEventId: null, googleSyncedAt: null },
    });
    expect(unlinkRes.status).toBe(200);
    const unlinkPayload = (await unlinkRes.json()) as {
      appointment: { googleEventId?: string | null; googleSyncedAt?: number | null };
    };
    expect(unlinkPayload.appointment.googleEventId ?? null).toBeNull();
    expect(unlinkPayload.appointment.googleSyncedAt ?? null).toBeNull();

    const row = await db
      .prepare(
        `SELECT google_event_id, google_synced_at FROM appointments WHERE id = ?`
      )
      .bind('appt_unlink_persist_test')
      .first<{ google_event_id: string | null; google_synced_at: number | null }>();
    expect(row?.google_event_id).toBeNull();
    expect(row?.google_synced_at).toBeNull();

    // Simula recarga de la app: el listado ya no debe devolver el vínculo viejo.
    const listRes = await callApi(env, '/api/appointments', { token });
    const listPayload = (await listRes.json()) as {
      appointments: Array<{
        id: string;
        googleEventId?: string | null;
        googleSyncedAt?: number | null;
      }>;
    };
    const reloaded = listPayload.appointments.find(
      (appointment) => appointment.id === 'appt_unlink_persist_test'
    );
    expect(reloaded).toBeTruthy();
    expect(reloaded?.googleEventId ?? null).toBeNull();
    expect(reloaded?.googleSyncedAt ?? null).toBeNull();
  });

  it('keeps the Google link when an unrelated field is updated', async () => {
    await callApi(env, '/api/appointments', {
      method: 'POST',
      token,
      body: {
        id: 'appt_unlink_keep_test',
        patientName: 'Paciente Prueba',
        date: '2027-02-10',
        startTime: '10:30',
        durationMin: 30,
        procedure: 'Control',
        status: 'confirmed',
        googleEventId: 'gevt_keep_1',
        googleSyncedAt: 1797000000000,
      },
    });

    const patchRes = await callApi(env, '/api/appointments/appt_unlink_keep_test', {
      method: 'PATCH',
      token,
      body: { startTime: '11:15' },
    });
    expect(patchRes.status).toBe(200);

    const row = await db
      .prepare(
        `SELECT start_time, google_event_id, google_synced_at FROM appointments WHERE id = ?`
      )
      .bind('appt_unlink_keep_test')
      .first<{
        start_time: string;
        google_event_id: string | null;
        google_synced_at: number | null;
      }>();
    expect(row?.start_time).toBe('11:15');
    expect(row?.google_event_id).toBe('gevt_keep_1');
    expect(row?.google_synced_at).toBe(1797000000000);
  });
});
