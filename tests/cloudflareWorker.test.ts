import fs from 'node:fs';
import path from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { createNodeSqliteD1 } from '../worker/nodeSqliteD1';
import { handleWorkerRequest } from '../worker/router';
import type { D1Database, WorkerEnv } from '../worker/types';

function buildEnv(db: D1Database, overrides: Partial<WorkerEnv> = {}): WorkerEnv {
  return {
    DB: db,
    GROQ_API_KEY: '',
    ALLOW_PUBLIC_SIGNUP: '1',
    ...overrides,
  };
}

async function callApi(
  env: WorkerEnv,
  urlPath: string,
  options: { method?: string; token?: string; body?: unknown } = {}
): Promise<Response> {
  const headers = new Headers();
  if (options.token) {
    headers.set('Authorization', `Bearer ${options.token}`);
  }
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

describe('Cloudflare Worker + D1 Multi-Tenant Backend & 2-Patient / 1-Provider Seed', () => {
  let db: D1Database;
  let env: WorkerEnv;

  beforeEach(() => {
    db = createNodeSqliteD1(':memory:');
    env = buildEnv(db);
  });

  it('matches D1 SQL migrations cleanly and seeds strictly 2 complete patients and 1 complete provider', async () => {
    // Also verify raw migration SQL files apply cleanly to an empty SQLite database
    const migrationDb = createNodeSqliteD1(':memory:');
    const initSql = fs.readFileSync(path.resolve(process.cwd(), 'migrations/0001_init.sql'), 'utf8');
    const seedSql = fs.readFileSync(path.resolve(process.cwd(), 'migrations/0002_seed.sql'), 'utf8');
    await migrationDb.exec(initSql);
    await migrationDb.exec(seedSql);

    const migPatients = await migrationDb.prepare('SELECT id FROM patients').all<{ id: string }>();
    const migProviders = await migrationDb.prepare('SELECT id FROM providers').all<{ id: string }>();
    expect(migPatients.results.map((r) => r.id)).toEqual(['pat_seed_01', 'pat_seed_02']);
    expect(migProviders.results.map((r) => r.id)).toEqual(['prov_seed_01']);

    // Health check reports odontohelper-cloudflare service and D1 readiness
    const healthRes = await callApi(env, '/api/health');
    expect(healthRes.status).toBe(200);
    const health = (await healthRes.json()) as {
      ok: boolean;
      service: string;
      databaseReady: boolean;
      groqProxyConfigured: boolean;
    };
    expect(health.ok).toBe(true);
    expect(health.service).toBe('odontohelper-cloudflare');
    expect(health.databaseReady).toBe(true);
    expect(health.groqProxyConfigured).toBe(false);

    // Demo login & bootstrap
    const demoRes = await callApi(env, '/api/auth/demo', { method: 'POST' });
    expect(demoRes.status).toBe(200);
    const demoAuth = (await demoRes.json()) as {
      token: string;
      user: { username: string };
      workspace: { id: string };
    };
    expect(demoAuth.token).toBeTruthy();
    expect(demoAuth.user.username).toBe('drtest');

    const bootRes = await callApi(env, '/api/bootstrap', { token: demoAuth.token });
    expect(bootRes.status).toBe(200);
    const boot = (await bootRes.json()) as {
      patients: Array<Record<string, unknown>>;
      providers: Array<Record<string, unknown>>;
      professionals: Array<Record<string, unknown>>;
      glossary: Array<Record<string, unknown>>;
      settings: Record<string, unknown>;
      appointments: Array<Record<string, unknown>>;
    };

    expect(boot.patients).toHaveLength(2);
    expect(boot.providers).toHaveLength(1);
    expect(boot.professionals.length).toBeGreaterThanOrEqual(1);
    expect(boot.glossary.length).toBeGreaterThan(5);
    expect(boot.settings.currency).toBe('UYU');

    // Every field of both seeded patients and the seeded provider must be populated
    for (const patient of boot.patients) {
      expect(patient.fullName).toBeTruthy();
      expect(patient.dni).toBeTruthy();
      expect(patient.birthDate).toBeTruthy();
      expect(patient.phone).toBeTruthy();
      expect(patient.email).toBeTruthy();
      expect(patient.address).toBeTruthy();
      expect(patient.insuranceProvider).toBeTruthy();
      expect(patient.allergies).toBeTruthy();
      expect(patient.medicalHistory).toBeTruthy();
      expect(patient.chiefComplaint).toBeTruthy();
      expect(patient.nextControlDate).toBeTruthy();
      expect(patient.anamnesis).toBeTruthy();
      expect(patient.physicalExam).toBeTruthy();
    }

    const provider = boot.providers[0];
    expect(provider.name).toBeTruthy();
    expect(provider.category).toBeTruthy();
    expect(provider.contactName).toBeTruthy();
    expect(provider.taxId).toBeTruthy();
    expect(provider.phone).toBeTruthy();
    expect(provider.email).toBeTruthy();
    expect(provider.address).toBeTruthy();
    expect(provider.specialtyOrProducts).toBeTruthy();
    expect(provider.paymentTerms).toBeTruthy();
  });

  it('enforces strict multi-tenant workspace isolation across workspaces and protects share previews', async () => {
    const demoRes = await callApi(env, '/api/auth/demo', { method: 'POST' });
    const demo = (await demoRes.json()) as { token: string; workspace: { id: string } };

    // Register a completely separate tenant workspace B
    const regBRes = await callApi(env, '/api/auth/register', {
      method: 'POST',
      body: {
        fullName: 'Dra. Lucía Cabrera',
        clinicName: 'Consultorio Cabrera',
        email: 'lucia@cabrera.uy',
        password: 'password123',
      },
    });
    expect(regBRes.status).toBe(201);
    const tenantB = (await regBRes.json()) as { token: string; workspace: { id: string } };
    expect(tenantB.workspace.id).not.toBe(demo.workspace.id);

    // Tenant B starts clean with 0 patients and 0 providers and cannot see Tenant A's data
    const bootBRes = await callApi(env, '/api/bootstrap', { token: tenantB.token });
    const bootB = (await bootBRes.json()) as {
      patients: Array<{ id: string }>;
      providers: Array<{ id: string }>;
    };
    expect(bootB.patients).toHaveLength(0);
    expect(bootB.providers).toHaveLength(0);

    // Tenant B cannot read or mutate Tenant A's pat_seed_01
    const crossGet = await callApi(env, '/api/patients/pat_seed_01', { token: tenantB.token });
    expect(crossGet.status).toBe(404);

    const crossPatch = await callApi(env, '/api/patients/pat_seed_01', {
      method: 'PATCH',
      token: tenantB.token,
      body: { fullName: 'Hacked Name' },
    });
    expect(crossPatch.status).toBe(404);

    // Verify pat_seed_01 remained untouched in Tenant A
    const checkARes = await callApi(env, '/api/patients/pat_seed_01', { token: demo.token });
    const checkA = (await checkARes.json()) as { patient: { fullName: string } };
    expect(checkA.patient.fullName).toBe('Valentina Sofía Rodríguez Méndez');

    // Tenant A shares pat_seed_01 -> preview works publicly without leaking finances/budgets
    const shareRes = await callApi(env, '/api/shares', {
      method: 'POST',
      token: demo.token,
      body: {
        id: 'shr_test_1',
        ownerWorkspaceId: demo.workspace.id,
        ownerName: 'Dr. Test',
        patientId: 'pat_seed_01',
        patientNameSnapshot: 'Valentina Sofía Rodríguez Méndez',
        inviteToken: 'tok_share_abc123',
        status: 'pending',
        referralNote: 'Evaluación endodóntica pieza 3.6',
      },
    });
    expect(shareRes.status).toBe(201);
    const createdShare = (await shareRes.json()) as {
      share: { id: string; inviteToken: string };
    };
    const shareToken = createdShare.share.inviteToken;
    expect(shareToken).toBeTruthy();

    const unauthPreview = await callApi(env, `/api/shares/preview/${shareToken}`);
    expect(unauthPreview.status).toBe(401);

    const previewRes = await callApi(env, `/api/shares/preview/${shareToken}`, {
      token: tenantB.token,
    });
    expect(previewRes.status).toBe(200);
    const previewData = (await previewRes.json()) as {
      preview: {
        patientNameSnapshot: string;
        referralNote: string;
        isOwnShare: boolean;
        treatmentPlans?: unknown;
        financialTransactions?: unknown;
      };
    };
    expect(previewData.preview.patientNameSnapshot).toBe('Valentina Sofía Rodríguez Méndez');
    expect(previewData.preview.referralNote).toBe('Evaluación endodóntica pieza 3.6');
    expect(previewData.preview.isOwnShare).toBe(false);
    expect(previewData.preview.treatmentPlans).toBeUndefined();
    expect(previewData.preview.financialTransactions).toBeUndefined();

    // Tenant B cannot revoke Tenant A's share
    const crossDelete = await callApi(env, `/api/shares/${createdShare.share.id}`, {
      method: 'DELETE',
      token: tenantB.token,
    });
    expect(crossDelete.status).toBe(403);
  });

  it('requires authentication on /api/groq-transcribe and serves valid ICS calendar feeds', async () => {
    const unauthGroq = await callApi(env, '/api/groq-transcribe', { method: 'POST' });
    expect(unauthGroq.status).toBe(401);

    const demoRes = await callApi(env, '/api/auth/demo', { method: 'POST' });
    const demo = (await demoRes.json()) as { token: string; workspace: { id: string } };

    // Authenticated request without GROQ_API_KEY configured fails cleanly with 503
    const noKeyGroq = await callApi(env, '/api/groq-transcribe', {
      method: 'POST',
      token: demo.token,
    });
    expect(noKeyGroq.status).toBe(503);

    // Configure calendar feed token & create an appointment, then fetch /api/agenda-feed.ics
    const feedToken = 'tok_feed_test_0123456789abcdef';
    await callApi(env, '/api/settings', {
      method: 'PATCH',
      token: demo.token,
      body: { calendarFeedToken: feedToken },
    });

    await callApi(env, '/api/appointments', {
      method: 'POST',
      token: demo.token,
      body: {
        id: 'apt_ics_1',
        workspaceId: demo.workspace.id,
        patientId: 'pat_seed_01',
        patientName: 'Valentina Sofía Rodríguez Méndez',
        date: '2026-12-22',
        startTime: '10:30',
        durationMin: 45,
        procedure: 'Control pieza 3.6',
        status: 'scheduled',
      },
    });

    const icsRes = await callApi(env, `/api/agenda-feed.ics?token=${feedToken}`);
    expect(icsRes.status).toBe(200);
    expect(icsRes.headers.get('content-type')).toContain('text/calendar');
    const icsText = await icsRes.text();
    expect(icsText).toContain('BEGIN:VCALENDAR');
    expect(icsText).toContain('Valentina Sofía Rodríguez Méndez');
    expect(icsText).toContain('Control pieza 3.6');
    expect(icsText).toContain('END:VCALENDAR');
  });
});
