import { execFileSync } from 'node:child_process';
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
    // Also verify all raw migration SQL files apply cleanly in order to an empty SQLite database
    const migrationDb = createNodeSqliteD1(':memory:');
    const migrationsDir = path.resolve(process.cwd(), 'migrations');
    const migrationFiles = fs
      .readdirSync(migrationsDir)
      .filter((file) => file.endsWith('.sql'))
      .sort();
    for (const file of migrationFiles) {
      const sql = fs.readFileSync(path.join(migrationsDir, file), 'utf8');
      await migrationDb.exec(sql);
    }

    const migPatients = await migrationDb.prepare('SELECT id FROM patients').all<{ id: string }>();
    const migProviders = await migrationDb.prepare('SELECT id FROM providers').all<{ id: string }>();
    expect(migPatients.results.map((r) => r.id)).toEqual(['pat_seed_01', 'pat_seed_02']);
    expect(migProviders.results.map((r) => r.id)).toEqual(['prov_seed_01']);

    const tableColumns = async (table: string) =>
      (
        await migrationDb.prepare(`PRAGMA table_info(${table})`).all<{ name: string }>()
      ).results.map((c) => c.name);
    expect(await tableColumns('clinical_evolutions')).toContain('source_treatment_item_id');
    const settingsColumns = await tableColumns('settings');
    expect(settingsColumns).not.toContain('audio_cloud_tier');
    expect(settingsColumns).not.toContain('audio_cloud_auto_sync');
    const sessionColumns = await tableColumns('sessions');
    for (const legacyCol of [
      'recorded_device_id',
      'recorded_device_label',
      'audio_cloud_status',
      'audio_cloud_key',
      'audio_cloud_bytes',
      'audio_cloud_codec',
      'audio_cloud_duration_sec',
    ]) {
      expect(sessionColumns).not.toContain(legacyCol);
    }
    const indexNames = (
      await migrationDb
        .prepare(`SELECT name FROM sqlite_master WHERE type = 'index'`)
        .all<{ name: string }>()
    ).results.map((r) => r.name);
    expect(indexNames).toContain('idx_treatment_catalog_unique_name');
    expect(indexNames).toContain('idx_evolutions_source_item');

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

  it('keeps worker/schema.ts generated from the SQL migrations', () => {
    const output = execFileSync(process.execPath, ['scripts/sync-schema.mjs', '--check'], {
      cwd: process.cwd(),
      encoding: 'utf8',
    });
    expect(output).toContain('sincronizado');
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

  it('atomically records treatments, validates FDI and enforces unique catalog names', async () => {
    const demoRes = await callApi(env, '/api/auth/demo', { method: 'POST' });
    const demo = (await demoRes.json()) as { token: string; workspace: { id: string } };

    // Validation rejects invalid FDI before writing anything
    const invalidTreatment = await callApi(env, '/api/treatments/record', {
      method: 'POST',
      token: demo.token,
      body: {
        transaction: {
          patientId: 'pat_seed_01',
          patientName: 'Valentina Sofía Rodríguez Méndez',
          type: 'charge',
          concept: 'Resina inválida',
          amount: 1200,
          currency: 'UYU',
        },
        evolution: { procedure: 'Resina', description: 'Test', toothFdi: '49' },
      },
    });
    expect(invalidTreatment.status).toBe(400);
    let countRow = await env.DB.prepare(
      `SELECT COUNT(*) AS cnt FROM financial_transactions WHERE concept = ?`
    )
      .bind('Resina inválida')
      .first<{ cnt: number }>();
    expect(countRow?.cnt).toBe(0);

    // Evolution creation persists sourceTreatmentItemId and normalizes FDI
    const seedEvo = await callApi(env, '/api/evolutions', {
      method: 'POST',
      token: demo.token,
      body: {
        patientId: 'pat_seed_01',
        procedure: 'Control',
        description: 'Control inicial',
        toothFdi: '36',
        sourceTreatmentPlanId: 'plan_atomic',
        sourceTreatmentItemId: 'item_atomic',
      },
    });
    expect(seedEvo.status).toBe(201);
    const seededEvolution = (await seedEvo.json()) as {
      evolution: { toothFdi: string; sourceTreatmentItemId: string };
    };
    expect(seededEvolution.evolution.toothFdi).toBe('3.6');
    expect(seededEvolution.evolution.sourceTreatmentItemId).toBe('item_atomic');

    // Unique conflict in the evolution insert rolls back the charge in the same batch
    const failedRecord = await callApi(env, '/api/treatments/record', {
      method: 'POST',
      token: demo.token,
      body: {
        transaction: {
          patientId: 'pat_seed_01',
          patientName: 'Valentina Sofía Rodríguez Méndez',
          type: 'charge',
          concept: 'Cargo que debe revertirse',
          amount: 2000,
          currency: 'UYU',
          sourceTreatmentPlanId: 'plan_atomic',
          sourceTreatmentItemId: 'item_atomic',
        },
        evolution: {
          patientId: 'pat_seed_01',
          procedure: 'Control',
          description: 'Duplicado',
          toothFdi: '3.6',
          sourceTreatmentPlanId: 'plan_atomic',
          sourceTreatmentItemId: 'item_atomic',
        },
      },
    });
    expect(failedRecord.status).toBe(409);
    countRow = await env.DB.prepare(
      `SELECT COUNT(*) AS cnt FROM financial_transactions WHERE concept = ?`
    )
      .bind('Cargo que debe revertirse')
      .first<{ cnt: number }>();
    expect(countRow?.cnt).toBe(0);

    // Successful atomic record creates charge + linked evolution
    const okRecord = await callApi(env, '/api/treatments/record', {
      method: 'POST',
      token: demo.token,
      body: {
        transaction: {
          patientId: 'pat_seed_01',
          patientName: 'Valentina Sofía Rodríguez Méndez',
          type: 'charge',
          concept: 'Resina pieza 16',
          amount: 2500,
          currency: 'UYU',
          paymentMethod: 'cargo_clinico',
          date: '2026-12-15',
          sourceTreatmentPlanId: 'plan_atomic',
          sourceTreatmentItemId: 'item_ok',
        },
        evolution: {
          procedure: 'Resina',
          description: 'Restauración realizada',
          toothFdi: '16',
          sourceTreatmentPlanId: 'plan_atomic',
          sourceTreatmentItemId: 'item_ok',
        },
      },
    });
    expect(okRecord.status).toBe(201);
    const recorded = (await okRecord.json()) as {
      transaction: {
        id: string;
        concept: string;
        amount: number;
        sourceTreatmentItemId: string;
      };
      evolution: { toothFdi: string; sourceTreatmentItemId: string; procedure: string };
    };
    expect(recorded.transaction.concept).toBe('Resina pieza 16');
    expect(recorded.transaction.amount).toBe(2500);
    expect(recorded.transaction.sourceTreatmentItemId).toBe('item_ok');
    expect(recorded.evolution.toothFdi).toBe('1.6');
    expect(recorded.evolution.sourceTreatmentItemId).toBe('item_ok');

    // Same plan item cannot create a second evolution
    const duplicateEvo = await callApi(env, '/api/evolutions', {
      method: 'POST',
      token: demo.token,
      body: {
        patientId: 'pat_seed_01',
        procedure: 'Resina',
        description: 'Otra',
        sourceTreatmentPlanId: 'plan_atomic',
        sourceTreatmentItemId: 'item_ok',
      },
    });
    expect(duplicateEvo.status).toBe(409);

    // Treatment plan items validate and normalize FDI
    const invalidPlan = await callApi(env, '/api/treatment-plans', {
      method: 'POST',
      token: demo.token,
      body: {
        patientId: 'pat_seed_01',
        title: 'Plan FDI inválida',
        items: [{ id: 'i1', procedure: 'Resina', toothFdi: '19' }],
      },
    });
    expect(invalidPlan.status).toBe(400);
    const validPlan = await callApi(env, '/api/treatment-plans', {
      method: 'POST',
      token: demo.token,
      body: {
        patientId: 'pat_seed_01',
        title: 'Plan FDI normalizada',
        items: [
          {
            id: 'i1',
            procedure: 'Resina',
            toothFdi: '26',
            quantity: 1,
            unitPrice: 1000,
            completed: false,
          },
        ],
      },
    });
    expect(validPlan.status).toBe(201);
    const planBody = (await validPlan.json()) as {
      plan: { items: Array<{ toothFdi?: string }> };
    };
    expect(planBody.plan.items[0].toothFdi).toBe('2.6');

    // Lab orders validate and normalize FDI on create and patch
    const invalidLab = await callApi(env, '/api/lab-orders', {
      method: 'POST',
      token: demo.token,
      body: {
        patientName: 'Valentina Sofía Rodríguez Méndez',
        workType: 'Corona',
        toothFdi: '59',
      },
    });
    expect(invalidLab.status).toBe(400);
    const validLab = await callApi(env, '/api/lab-orders', {
      method: 'POST',
      token: demo.token,
      body: {
        patientName: 'Valentina Sofía Rodríguez Méndez',
        workType: 'Corona',
        toothFdi: '48',
      },
    });
    expect(validLab.status).toBe(201);
    const labBody = (await validLab.json()) as {
      order: { id: string; toothFdi?: string };
    };
    expect(labBody.order.toothFdi).toBe('4.8');
    const invalidLabPatch = await callApi(env, `/api/lab-orders/${labBody.order.id}`, {
      method: 'PATCH',
      token: demo.token,
      body: { toothFdi: '50' },
    });
    expect(invalidLabPatch.status).toBe(400);

    // Treatment catalog blocks duplicate active names (case/space-insensitive)
    const catCreate = await callApi(env, '/api/treatment-catalog', {
      method: 'POST',
      token: demo.token,
      body: { name: 'Resina unica test', defaultPrice: 1000, currency: 'UYU' },
    });
    expect(catCreate.status).toBe(201);
    const catItem = (await catCreate.json()) as { item: { id: string } };
    const catDuplicate = await callApi(env, '/api/treatment-catalog', {
      method: 'POST',
      token: demo.token,
      body: { name: '  RESINA UNICA TEST  ', defaultPrice: 1500, currency: 'UYU' },
    });
    expect(catDuplicate.status).toBe(409);
    const catSecond = await callApi(env, '/api/treatment-catalog', {
      method: 'POST',
      token: demo.token,
      body: { name: 'Otra prestacion test', defaultPrice: 800, currency: 'UYU' },
    });
    expect(catSecond.status).toBe(201);
    const catSecondBody = (await catSecond.json()) as { item: { id: string } };
    const catPatchDuplicate = await callApi(
      env,
      `/api/treatment-catalog/${catSecondBody.item.id}`,
      {
        method: 'PATCH',
        token: demo.token,
        body: { name: 'resina unica test' },
      }
    );
    expect(catPatchDuplicate.status).toBe(409);
    const catIdCollision = await callApi(env, '/api/treatment-catalog', {
      method: 'POST',
      token: demo.token,
      body: { id: catItem.item.id, name: 'Nombre distinto test', defaultPrice: 100, currency: 'UYU' },
    });
    expect(catIdCollision.status).toBe(409);
  });

  it('requires authentication on /api/groq-transcribe and serves valid ICS calendar feeds', async () => {
    const unauthGroq = await callApi(env, '/api/groq-transcribe', { method: 'POST' });
    expect(unauthGroq.status).toBe(401);
    const unauthGroqCheck = await callApi(env, '/api/groq-transcribe', { method: 'GET' });
    expect(unauthGroqCheck.status).toBe(401);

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
