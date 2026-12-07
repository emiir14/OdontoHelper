import { beforeEach, describe, expect, it } from 'vitest';
import { createNodeSqliteD1 } from '../worker/nodeSqliteD1';
import { handleWorkerRequest } from '../worker/router';
import type { D1Database, WorkerEnv } from '../worker/types';

function buildEnv(db: D1Database, overrides: Partial<WorkerEnv> = {}): WorkerEnv {
  return {
    DB: db,
    GROQ_API_KEY: '',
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

    // 6th user gets standard 7-day trial, no founding promo, no daily recording cap
    const sixth = await registerUser(env, 6);
    expect(sixth.foundingSlot).toBeNull();
    expect(sixth.recordingQuota.dailyLimitSec).toBeNull();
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
    expect(sixthBoot.subscription.dailyRecordingLimitSec ?? null).toBeNull();
    expect((sixthBoot.subscription.trialEndsAt || 0) - (sixthBoot.subscription.trialStartsAt || 0)).toBe(7 * dayMs);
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

  it('supports doctor-managed treatment catalog CRUD with strict tenant isolation', async () => {
    const tenantA = await registerUser(env, 1);
    const tenantB = await registerUser(env, 2);

    const initialA = (await (await callApi(env, '/api/treatment-catalog', { token: tenantA.token })).json()) as {
      items: Array<{ id: string }>;
    };
    const initialCountA = initialA.items.length;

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

    // Tenant A deletes item -> returns to initial seeded count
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
});
