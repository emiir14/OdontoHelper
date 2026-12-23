import { beforeEach, describe, expect, it } from 'vitest';
import { COMMON_DENTAL_PROCEDURES } from '../src/core/clinic/clinicHelpers';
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
  return handleWorkerRequest(req, env);
}

async function registerUser(
  env: WorkerEnv,
  idx: number
): Promise<{
  token: string;
  foundingSlot: number | null;
  workspace: { id: string; name: string };
  subscription: {
    isFoundingPromo?: boolean;
    foundingSlot?: number | null;
    trialStartsAt?: number;
    trialEndsAt?: number;
    dailyRecordingLimitSec?: number | null;
  };
  recordingQuota: {
    isFoundingPromo: boolean;
    foundingSlot: number | null;
    dailyLimitSec: number | null;
    usedSecondsToday: number;
    remainingSecondsToday: number | null;
    blocked: boolean;
  };
}> {
  const res = await callApi(env, '/api/auth/register', {
    method: 'POST',
    body: {
      fullName: `Dr. Fundador ${idx}`,
      clinicName: `Consultorio ${idx}`,
      email: `fundador${idx}@clinica.uy`,
      password: 'password123',
    },
  });
  expect(res.status).toBe(201);
  return (await res.json()) as ReturnType<typeof registerUser> extends Promise<infer T> ? T : never;
}

describe('Founding-5 Promo, 1h/Day Recording Cap, Treatment Catalog & 10% Delegation Commissions', () => {
  let db: D1Database;
  let env: WorkerEnv;

  beforeEach(() => {
    db = createNodeSqliteD1(':memory:');
    env = buildEnv(db);
  });

  it('grants 1 free month + 1h/day recording cap to the first 5 registered users only (excluding demo)', async () => {
    const initialPromoRes = await callApi(env, '/api/promo-status');
    expect(initialPromoRes.status).toBe(200);
    const initialPromo = (await initialPromoRes.json()) as {
      slotsTotal: number;
      slotsUsed: number;
      slotsRemaining: number;
      freeDays: number;
      dailyLimitSec: number;
    };
    expect(initialPromo).toMatchObject({
      slotsTotal: 5,
      slotsUsed: 0,
      slotsRemaining: 5,
      freeDays: 30,
      dailyLimitSec: 3600,
    });

    // Demo login does not consume a founding slot and has no daily recording cap
    const demoRes = await callApi(env, '/api/auth/demo', { method: 'POST' });
    expect(demoRes.status).toBe(200);
    const demoAuth = (await demoRes.json()) as { token: string };
    const demoQuotaRes = await callApi(env, '/api/recording-quota', { token: demoAuth.token });
    const demoQuota = (await demoQuotaRes.json()) as {
      recordingQuota: { dailyLimitSec: number | null; isFoundingPromo: boolean; blocked: boolean };
    };
    expect(demoQuota.recordingQuota.dailyLimitSec).toBeNull();
    expect(demoQuota.recordingQuota.isFoundingPromo).toBe(false);
    expect(demoQuota.recordingQuota.blocked).toBe(false);

    const promoAfterDemo = (await (await callApi(env, '/api/promo-status')).json()) as {
      slotsRemaining: number;
    };
    expect(promoAfterDemo.slotsRemaining).toBe(5);

    const dayMs = 24 * 60 * 60 * 1000;

    // Register first 5 users -> each gets foundingSlot 1..5, 30-day free trial, 3600 sec/day limit
    for (let slot = 1; slot <= 5; slot++) {
      const reg = await registerUser(env, slot);
      expect(reg.foundingSlot).toBe(slot);
      expect(reg.recordingQuota.dailyLimitSec).toBe(3600);
      expect(reg.recordingQuota.remainingSecondsToday).toBe(3600);
      expect(reg.recordingQuota.blocked).toBe(false);

      const bootRes = await callApi(env, '/api/bootstrap', { token: reg.token });
      expect(bootRes.status).toBe(200);
      const boot = (await bootRes.json()) as {
        subscription: {
          isFoundingPromo?: boolean;
          foundingSlot?: number | null;
          trialStartsAt?: number;
          trialEndsAt?: number;
          dailyRecordingLimitSec?: number | null;
        };
      };
      expect(boot.subscription.isFoundingPromo).toBe(true);
      expect(boot.subscription.foundingSlot).toBe(slot);
      expect(boot.subscription.dailyRecordingLimitSec).toBe(3600);
      expect((boot.subscription.trialEndsAt || 0) - (boot.subscription.trialStartsAt || 0)).toBe(30 * dayMs);
    }

    const promoAfterFive = (await (await callApi(env, '/api/promo-status')).json()) as {
      slotsUsed: number;
      slotsRemaining: number;
    };
    expect(promoAfterFive.slotsUsed).toBe(5);
    expect(promoAfterFive.slotsRemaining).toBe(0);

    // 6th user gets standard 7-day trial (no founding promo) with the same 1h/day cap
    const sixth = await registerUser(env, 6);
    expect(sixth.foundingSlot).toBeNull();
    expect(sixth.recordingQuota.dailyLimitSec).toBe(3600);
    expect(sixth.recordingQuota.blocked).toBe(false);

    const sixthBoot = (await (await callApi(env, '/api/bootstrap', { token: sixth.token })).json()) as {
      subscription: {
        isFoundingPromo?: boolean;
        foundingSlot?: number | null;
        trialStartsAt?: number;
        trialEndsAt?: number;
        dailyRecordingLimitSec?: number | null;
      };
    };
    expect(sixthBoot.subscription.isFoundingPromo).toBe(false);
    expect(sixthBoot.subscription.foundingSlot ?? null).toBeNull();
    expect(sixthBoot.subscription.dailyRecordingLimitSec).toBe(3600);
    expect((sixthBoot.subscription.trialEndsAt || 0) - (sixthBoot.subscription.trialStartsAt || 0)).toBe(7 * dayMs);

    // The 7-day trial is also hard-capped at 1h/day once 3600s are consumed.
    const sixthConsume = await callApi(env, '/api/recording-quota/consume', {
      method: 'POST',
      token: sixth.token,
      body: { seconds: 3600 },
    });
    expect(sixthConsume.status).toBe(200);
    const sixthBlockedConsume = await callApi(env, '/api/recording-quota/consume', {
      method: 'POST',
      token: sixth.token,
      body: { seconds: 30 },
    });
    expect(sixthBlockedConsume.status).toBe(429);
    const sixthBlocked = (await sixthBlockedConsume.json()) as { code: string };
    expect(sixthBlocked.code).toBe('DAILY_RECORDING_QUOTA_EXCEEDED');
  });

  it('asigna cupos Fundadores de forma atómica ante registros concurrentes', async () => {
    for (let i = 1; i <= 4; i++) {
      await registerUser(env, i);
    }
    const payloads = [5, 6].map((idx) => ({
      fullName: `Dr. Fundador ${idx}`,
      clinicName: `Consultorio ${idx}`,
      email: `fundador${idx}@clinica.uy`,
      password: 'password123',
    }));
    const responses = await Promise.all(
      payloads.map((body) => callApi(env, '/api/auth/register', { method: 'POST', body }))
    );
    expect(responses.map((res) => res.status)).toEqual([201, 201]);
    const results = (await Promise.all(responses.map((res) => res.json()))) as Array<{
      foundingSlot: number | null;
    }>;
    const assignedSlots = results
      .map((result) => result.foundingSlot)
      .filter((slot): slot is number => typeof slot === 'number');
    expect(assignedSlots).toEqual([5]);
    expect(results.filter((result) => result.foundingSlot === null)).toHaveLength(1);

    const rows = await db
      .prepare(
        `SELECT COUNT(*) AS cnt, COUNT(DISTINCT founding_slot) AS distinct_cnt
         FROM users WHERE founding_slot IS NOT NULL AND id != ?`
      )
      .bind('usr_drtest')
      .first<{ cnt: number; distinct_cnt: number }>();
    expect(Number(rows?.cnt || 0)).toBe(5);
    expect(Number(rows?.distinct_cnt || 0)).toBe(5);
  });

  it('rechaza con 409 un segundo registro simultáneo con el mismo email', async () => {
    const body = {
      fullName: 'Dra. Duplicada',
      clinicName: 'Consultorio Duplicado',
      email: 'duplicado@clinica.uy',
      password: 'password123',
    };
    const [first, second] = await Promise.all([
      callApi(env, '/api/auth/register', { method: 'POST', body }),
      callApi(env, '/api/auth/register', { method: 'POST', body }),
    ]);
    expect([first.status, second.status].sort((a, b) => a - b)).toEqual([201, 409]);
    const count = await db
      .prepare(`SELECT COUNT(*) AS cnt FROM users WHERE lower(email) = ?`)
      .bind('duplicado@clinica.uy')
      .first<{ cnt: number }>();
    expect(Number(count?.cnt || 0)).toBe(1);
  });

  it('tracks daily recording seconds and blocks Founding-5 users with 429 once 3600 sec/day is reached', async () => {
    const user1 = await registerUser(env, 1);

    const firstConsume = await callApi(env, '/api/recording-quota/consume', {
      method: 'POST',
      token: user1.token,
      body: { seconds: 1800 },
    });
    expect(firstConsume.status).toBe(200);
    const firstData = (await firstConsume.json()) as {
      acceptedSeconds: number;
      recordingQuota: { usedSecondsToday: number; remainingSecondsToday: number; blocked: boolean };
    };
    expect(firstData.acceptedSeconds).toBe(1800);
    expect(firstData.recordingQuota.usedSecondsToday).toBe(1800);
    expect(firstData.recordingQuota.remainingSecondsToday).toBe(1800);
    expect(firstData.recordingQuota.blocked).toBe(false);

    // Second consume pushes usage to exact 3600s cap (partially accepting 1800 of 2000s)
    const secondConsume = await callApi(env, '/api/recording-quota/consume', {
      method: 'POST',
      token: user1.token,
      body: { seconds: 2000 },
    });
    expect(secondConsume.status).toBe(200);
    const secondData = (await secondConsume.json()) as {
      acceptedSeconds: number;
      recordingQuota: { usedSecondsToday: number; remainingSecondsToday: number; blocked: boolean };
    };
    expect(secondData.acceptedSeconds).toBe(1800);
    expect(secondData.recordingQuota.usedSecondsToday).toBe(3600);
    expect(secondData.recordingQuota.remainingSecondsToday).toBe(0);
    expect(secondData.recordingQuota.blocked).toBe(true);

    // Any further consume request while blocked must return 429 DAILY_RECORDING_QUOTA_EXCEEDED
    const blockedConsume = await callApi(env, '/api/recording-quota/consume', {
      method: 'POST',
      token: user1.token,
      body: { seconds: 30 },
    });
    expect(blockedConsume.status).toBe(429);
    const blockedData = (await blockedConsume.json()) as {
      ok: boolean;
      code: string;
      recordingQuota: { blocked: boolean; remainingSecondsToday: number };
    };
    expect(blockedData.ok).toBe(false);
    expect(blockedData.code).toBe('DAILY_RECORDING_QUOTA_EXCEEDED');
    expect(blockedData.recordingQuota.blocked).toBe(true);
    expect(blockedData.recordingQuota.remainingSecondsToday).toBe(0);
  });

  it('contabiliza consumos concurrentes de cuota sin superar el tope diario', async () => {
    const user = await registerUser(env, 1);
    const responses = await Promise.all(
      Array.from({ length: 10 }, () =>
        callApi(env, '/api/recording-quota/consume', {
          method: 'POST',
          token: user.token,
          body: { seconds: 400 },
        })
      )
    );
    let accepted = 0;
    for (const res of responses) {
      const data = (await res.json()) as { acceptedSeconds?: number; code?: string };
      if (res.status === 200) {
        accepted += Number(data.acceptedSeconds || 0);
      } else {
        expect(res.status).toBe(429);
        expect(data.code).toBe('DAILY_RECORDING_QUOTA_EXCEEDED');
      }
    }
    expect(accepted).toBe(3600);
    const quota = (await (
      await callApi(env, '/api/recording-quota', { token: user.token })
    ).json()) as {
      recordingQuota: {
        usedSecondsToday: number;
        remainingSecondsToday: number;
        blocked: boolean;
      };
    };
    expect(quota.recordingQuota.usedSecondsToday).toBe(3600);
    expect(quota.recordingQuota.remainingSecondsToday).toBe(0);
    expect(quota.recordingQuota.blocked).toBe(true);
  });

  it('enforces 50 h/month limit on Plan Base (base) and expands to 75 h/month on Plan Pro (pro)', async () => {
    const proUser = await registerUser(env, 1);

    // Upgrade workspace to Plan Base (base) without daily Founding cap
    await db
      .prepare(
        `UPDATE workspace_subscriptions
         SET plan_tier = 'base', status = 'active', is_founding_promo = 0, daily_recording_limit_sec = NULL
         WHERE workspace_id = ?`
      )
      .bind(proUser.workspace.id)
      .run();

    const baseQuotaRes = await callApi(env, '/api/recording-quota', { token: proUser.token });
    expect(baseQuotaRes.status).toBe(200);
    const baseQuota = (await baseQuotaRes.json()) as {
      recordingQuota: {
        planTier: string;
        monthKey: string;
        dailyLimitSec: number | null;
        monthlyLimitSec: number | null;
        remainingSecondsThisMonth: number | null;
        blocked: boolean;
      };
    };
    expect(baseQuota.recordingQuota.planTier).toBe('base');
    expect(baseQuota.recordingQuota.dailyLimitSec).toBeNull();
    expect(baseQuota.recordingQuota.monthlyLimitSec).toBe(50 * 3600);
    expect(baseQuota.recordingQuota.remainingSecondsThisMonth).toBe(50 * 3600);
    expect(baseQuota.recordingQuota.blocked).toBe(false);

    // Seed 49.5 hours of prior usage in the same UTC month
    const priorSeconds = 49.5 * 3600;
    await db
      .prepare(
        `INSERT INTO recording_usage_daily (workspace_id, day_key, used_seconds, updated_at)
         VALUES (?, ?, ?, ?)`
      )
      .bind(proUser.workspace.id, `${baseQuota.recordingQuota.monthKey}-00`, priorSeconds, Date.now())
      .run();

    // Consuming 2000s accepts only remaining 1800s (reaching exact 50h = 180,000s) and blocks
    const consumeLastHalfHour = await callApi(env, '/api/recording-quota/consume', {
      method: 'POST',
      token: proUser.token,
      body: { seconds: 2000 },
    });
    expect(consumeLastHalfHour.status).toBe(200);
    const consumedData = (await consumeLastHalfHour.json()) as {
      acceptedSeconds: number;
      recordingQuota: {
        usedSecondsThisMonth: number;
        remainingSecondsThisMonth: number;
        blocked: boolean;
        blockedReason: string | null;
      };
    };
    expect(consumedData.acceptedSeconds).toBe(1800);
    expect(consumedData.recordingQuota.usedSecondsThisMonth).toBe(50 * 3600);
    expect(consumedData.recordingQuota.remainingSecondsThisMonth).toBe(0);
    expect(consumedData.recordingQuota.blocked).toBe(true);
    expect(consumedData.recordingQuota.blockedReason).toBe('monthly');

    // Further recording consumption is rejected with 429 MONTHLY_RECORDING_QUOTA_EXCEEDED + 75 h/mes upgrade hint
    const over50h = await callApi(env, '/api/recording-quota/consume', {
      method: 'POST',
      token: proUser.token,
      body: { seconds: 60 },
    });
    expect(over50h.status).toBe(429);
    const over50hData = (await over50h.json()) as {
      ok: boolean;
      code: string;
      error: string;
    };
    expect(over50hData.ok).toBe(false);
    expect(over50hData.code).toBe('MONTHLY_RECORDING_QUOTA_EXCEEDED');
    expect(over50hData.error).toContain('75 h/mes');

    // Upgrade same workspace to Plan Pro (75 h/mes) -> unlocks 25 extra hours immediately
    await db
      .prepare(`UPDATE workspace_subscriptions SET plan_tier = 'pro' WHERE workspace_id = ?`)
      .bind(proUser.workspace.id)
      .run();

    const proQuotaRes = await callApi(env, '/api/recording-quota', { token: proUser.token });
    const proQuota = (await proQuotaRes.json()) as {
      recordingQuota: {
        planTier: string;
        monthlyLimitSec: number | null;
        remainingSecondsThisMonth: number | null;
        blocked: boolean;
      };
    };
    expect(proQuota.recordingQuota.planTier).toBe('pro');
    expect(proQuota.recordingQuota.monthlyLimitSec).toBe(75 * 3600);
    expect(proQuota.recordingQuota.remainingSecondsThisMonth).toBe(25 * 3600);
    expect(proQuota.recordingQuota.blocked).toBe(false);
  });

  it('keeps the default treatment catalog only in the demo test profile', async () => {
    const tenant = await registerUser(env, 1);
    const tenantCatalog = (await (
      await callApi(env, '/api/treatment-catalog', { token: tenant.token })
    ).json()) as { items: Array<{ id: string; code?: string }> };
    expect(tenantCatalog.items).toHaveLength(0);

    const demoLogin = await callApi(env, '/api/auth/demo', { method: 'POST' });
    expect(demoLogin.status).toBe(200);
    const demoAuth = (await demoLogin.json()) as { token: string };
    const demoCatalog = (await (
      await callApi(env, '/api/treatment-catalog', { token: demoAuth.token })
    ).json()) as { items: Array<{ id: string; code?: string }> };
    expect(demoCatalog.items).toHaveLength(COMMON_DENTAL_PROCEDURES.length);
    expect(new Set(demoCatalog.items.map((item) => item.code))).toEqual(
      new Set(COMMON_DENTAL_PROCEDURES.map((proc) => proc.code))
    );
  });

  it('supports doctor-managed treatment catalog CRUD with strict tenant isolation', async () => {
    const tenantA = await registerUser(env, 1);
    const tenantB = await registerUser(env, 2);

    const initialA = (await (await callApi(env, '/api/treatment-catalog', { token: tenantA.token })).json()) as {
      items: Array<{ id: string }>;
    };
    const initialCountA = initialA.items.length;
    expect(initialCountA).toBe(0);

    const createRes = await callApi(env, '/api/treatment-catalog', {
      method: 'POST',
      token: tenantA.token,
      body: {
        name: 'Mantenimiento periodontal',
        category: 'Periodoncia',
        defaultPrice: 3000,
        currency: 'UYU',
        isActive: true,
      },
    });
    expect(createRes.status).toBe(201);
    const created = (await createRes.json()) as {
      item: { id: string; name: string; defaultPrice: number; currency: string; isActive: boolean };
    };
    expect(created.item.name).toBe('Mantenimiento periodontal');
    expect(created.item.defaultPrice).toBe(3000);
    expect(created.item.currency).toBe('UYU');
    expect(created.item.isActive).toBe(true);

    // Duplicate names (case/whitespace-insensitive) are rejected within the same workspace
    const duplicateRes = await callApi(env, '/api/treatment-catalog', {
      method: 'POST',
      token: tenantA.token,
      body: { name: '  mantenimiento PERIODONTAL ', defaultPrice: 100 },
    });
    expect(duplicateRes.status).toBe(409);
    const emptyNamePatch = await callApi(env, `/api/treatment-catalog/${created.item.id}`, {
      method: 'PATCH',
      token: tenantA.token,
      body: { name: '   ' },
    });
    expect(emptyNamePatch.status).toBe(400);

    // Tenant B does not see Tenant A's newly created item and cannot patch it
    const listB = (await (await callApi(env, '/api/treatment-catalog', { token: tenantB.token })).json()) as {
      items: Array<{ id: string }>;
    };
    expect(listB.items.some((it) => it.id === created.item.id)).toBe(false);

    const crossPatch = await callApi(env, `/api/treatment-catalog/${created.item.id}`, {
      method: 'PATCH',
      token: tenantB.token,
      body: { defaultPrice: 1 },
    });
    expect(crossPatch.status).toBe(404);

    // Tenant A updates price
    const patchRes = await callApi(env, `/api/treatment-catalog/${created.item.id}`, {
      method: 'PATCH',
      token: tenantA.token,
      body: { defaultPrice: 3500, isActive: false },
    });
    expect(patchRes.status).toBe(200);
    const patched = (await patchRes.json()) as {
      item: { defaultPrice: number; isActive: boolean };
    };
    expect(patched.item.defaultPrice).toBe(3500);
    expect(patched.item.isActive).toBe(false);

    // Tenant A deletes item -> returns to initial count (new profiles start with an empty catalog)
    const delRes = await callApi(env, `/api/treatment-catalog/${created.item.id}`, {
      method: 'DELETE',
      token: tenantA.token,
    });
    expect(delRes.status).toBe(200);

    const listA = (await (await callApi(env, '/api/treatment-catalog', { token: tenantA.token })).json()) as {
      items: Array<{ id: string }>;
    };
    expect(listA.items).toHaveLength(initialCountA);
    expect(listA.items.some((it) => it.id === created.item.id)).toBe(false);
  });

  it('accrues 10% commission in USD on future delegated treatments with a strict USD 100 cumulative cap', async () => {
    const owner = await registerUser(env, 1);
    const recipient = await registerUser(env, 2);

    // Owner creates patient and shares via delegation link
    const patRes = await callApi(env, '/api/patients', {
      method: 'POST',
      token: owner.token,
      body: {
        fullName: 'María Candelaria Rodríguez',
        dni: '41234567',
        phone: '099111222',
      },
    });
    expect(patRes.status).toBe(201);
    const { patient } = (await patRes.json()) as { patient: { id: string } };

    const shareRes = await callApi(env, '/api/shares', {
      method: 'POST',
      token: owner.token,
      body: {
        patientId: patient.id,
        referralNote: 'Evaluación periodontal e implantes',
        commissionPct: 25,
        commissionCapUsd: 500,
      },
    });
    expect(shareRes.status).toBe(201);
    const { share } = (await shareRes.json()) as {
      share: { id: string; inviteToken: string; commissionPct: number; commissionCapUsd: number };
    };
    expect(share.commissionPct).toBe(10);
    expect(share.commissionCapUsd).toBe(100);

    // Recipient accepts invitation and sets USD exchange rate to 40 UYU/USD
    const acceptRes = await callApi(env, '/api/shares/accept', {
      method: 'POST',
      token: recipient.token,
      body: { token: share.inviteToken },
    });
    expect(acceptRes.status).toBe(200);

    const rateRes = await callApi(env, '/api/settings', {
      method: 'PATCH',
      token: recipient.token,
      body: { currency: 'UYU', usdExchangeRate: 40 },
    });
    expect(rateRes.status).toBe(200);

    // 1) Recipient charges 12,000 UYU (= 300 USD -> 10% = 30 USD)
    const tx1Res = await callApi(env, '/api/transactions', {
      method: 'POST',
      token: recipient.token,
      body: {
        type: 'charge',
        concept: 'Mantenimiento periodontal',
        amount: 12000,
        currency: 'UYU',
        patientId: patient.id,
        patientName: 'María Candelaria Rodríguez',
      },
    });
    expect(tx1Res.status).toBe(201);
    const tx1 = (await tx1Res.json()) as {
      accruedCommission: { commissionUsd: number; usdAmount: number } | null;
      updatedShare: { commissionEarnedUsd: number } | null;
    };
    expect(tx1.accruedCommission).not.toBeNull();
    expect(tx1.accruedCommission?.usdAmount).toBe(300);
    expect(tx1.accruedCommission?.commissionUsd).toBe(30);
    expect(tx1.updatedShare?.commissionEarnedUsd).toBe(30);

    // 2) Payment from patient does NOT accrue commission
    const payRes = await callApi(env, '/api/transactions', {
      method: 'POST',
      token: recipient.token,
      body: {
        type: 'payment',
        concept: 'Abono paciente',
        amount: 12000,
        currency: 'UYU',
        patientId: patient.id,
        patientName: 'María Candelaria Rodríguez',
      },
    });
    expect(payRes.status).toBe(201);
    const payData = (await payRes.json()) as { accruedCommission: unknown };
    expect(payData.accruedCommission).toBeNull();

    // 3) Owner's own charge on the same patient does NOT accrue commission
    const ownerTxRes = await callApi(env, '/api/transactions', {
      method: 'POST',
      token: owner.token,
      body: {
        type: 'charge',
        concept: 'Control propio',
        amount: 4000,
        currency: 'UYU',
        patientId: patient.id,
      },
    });
    expect(ownerTxRes.status).toBe(201);
    const ownerTxData = (await ownerTxRes.json()) as { accruedCommission: unknown };
    expect(ownerTxData.accruedCommission).toBeNull();

    // 4) Recipient charges USD 900 (10% = USD 90, but only USD 70 remains under USD 100 cap)
    const tx2Res = await callApi(env, '/api/transactions', {
      method: 'POST',
      token: recipient.token,
      body: {
        type: 'charge',
        concept: 'Implante dental oseointegrado',
        amount: 900,
        currency: 'USD',
        patientId: patient.id,
        patientName: 'María Candelaria Rodríguez',
      },
    });
    expect(tx2Res.status).toBe(201);
    const tx2 = (await tx2Res.json()) as {
      accruedCommission: { commissionUsd: number } | null;
      updatedShare: { commissionEarnedUsd: number } | null;
    };
    expect(tx2.accruedCommission?.commissionUsd).toBe(70);
    expect(tx2.updatedShare?.commissionEarnedUsd).toBe(100);

    // 5) Further charges once USD 100 cap is reached accrue nothing
    const tx3Res = await callApi(env, '/api/transactions', {
      method: 'POST',
      token: recipient.token,
      body: {
        type: 'charge',
        concept: 'Corona definitiva',
        amount: 500,
        currency: 'USD',
        patientId: patient.id,
        patientName: 'María Candelaria Rodríguez',
      },
    });
    expect(tx3Res.status).toBe(201);
    const tx3 = (await tx3Res.json()) as { accruedCommission: unknown };
    expect(tx3.accruedCommission).toBeNull();

    // Both owner and recipient see the 2 commission entries summing USD 100
    const ownerCommsRes = await callApi(env, '/api/commissions', { token: owner.token });
    const recipientCommsRes = await callApi(env, '/api/commissions', { token: recipient.token });
    const ownerComms = (await ownerCommsRes.json()) as { commissions: Array<{ commissionUsd: number }> };
    const recipientComms = (await recipientCommsRes.json()) as { commissions: Array<{ commissionUsd: number }> };
    expect(ownerComms.commissions).toHaveLength(2);
    expect(recipientComms.commissions).toHaveLength(2);
    const totalUsd = ownerComms.commissions.reduce((acc, c) => acc + c.commissionUsd, 0);
    expect(totalUsd).toBe(100);
  });

  it('no supera el tope de USD 100 cuando dos cobros derivados se registran en paralelo', async () => {
    const owner = await registerUser(env, 101);
    const recipient = await registerUser(env, 102);
    const patRes = await callApi(env, '/api/patients', {
      method: 'POST',
      token: owner.token,
      body: { fullName: 'Paciente Concurrente', dni: '42345678', phone: '099222333' },
    });
    expect(patRes.status).toBe(201);
    const { patient } = (await patRes.json()) as { patient: { id: string } };
    const shareRes = await callApi(env, '/api/shares', {
      method: 'POST',
      token: owner.token,
      body: { patientId: patient.id, referralNote: 'Derivación concurrente' },
    });
    expect(shareRes.status).toBe(201);
    const { share } = (await shareRes.json()) as { share: { inviteToken: string } };
    const acceptRes = await callApi(env, '/api/shares/accept', {
      method: 'POST',
      token: recipient.token,
      body: { token: share.inviteToken },
    });
    expect(acceptRes.status).toBe(200);

    const charges = await Promise.all(
      ['Implante A', 'Implante B'].map((concept) =>
        callApi(env, '/api/transactions', {
          method: 'POST',
          token: recipient.token,
          body: {
            type: 'charge',
            concept,
            amount: 600,
            currency: 'USD',
            patientId: patient.id,
            patientName: 'Paciente Concurrente',
          },
        })
      )
    );
    expect(charges.map((res) => res.status)).toEqual([201, 201]);
    const payloads = (await Promise.all(charges.map((res) => res.json()))) as Array<{
      accruedCommission: { commissionUsd: number } | null;
      updatedShare: { commissionEarnedUsd: number } | null;
    }>;
    const accrued = payloads
      .map((payload) => payload.accruedCommission?.commissionUsd || 0)
      .sort((a, b) => a - b);
    expect(accrued).toEqual([40, 60]);

    const comms = (await (await callApi(env, '/api/commissions', { token: owner.token })).json()) as {
      commissions: Array<{ commissionUsd: number }>;
    };
    expect(comms.commissions).toHaveLength(2);
    expect(comms.commissions.reduce((acc, c) => acc + c.commissionUsd, 0)).toBe(100);
    const shares = (await (await callApi(env, '/api/shares', { token: owner.token })).json()) as {
      shares: Array<{ commissionEarnedUsd: number }>;
    };
    expect(shares.shares[0]?.commissionEarnedUsd).toBe(100);
  });
});
