import { beforeEach, describe, expect, it } from 'vitest';
import { DAY_MS } from '../src/core/clinic/subscriptionPlans';
import { createNodeSqliteD1 } from '../worker/nodeSqliteD1';
import { handleWorkerRequest } from '../worker/router';
import type { D1Database, WorkerEnv } from '../worker/types';

function buildEnv(db: D1Database, overrides: Partial<WorkerEnv> = {}): WorkerEnv {
  return { DB: db, GROQ_API_KEY: '', ALLOW_PUBLIC_SIGNUP: '1', ...overrides };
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

async function registerWorkspace(env: WorkerEnv): Promise<{ token: string; workspaceId: string }> {
  const res = await callApi(env, '/api/auth/register', {
    method: 'POST',
    body: {
      fullName: 'Dra. Vencimiento',
      clinicName: 'Consultorio Vencimiento',
      email: 'vencimiento@clinica.uy',
      password: 'password123',
    },
  });
  expect(res.status).toBe(201);
  const data = (await res.json()) as { token: string; workspace: { id: string } };
  return { token: data.token, workspaceId: data.workspace.id };
}

async function setSubscription(
  db: D1Database,
  workspaceId: string,
  patch: {
    tier?: string;
    status?: string;
    trialEndsAt?: number;
    currentPeriodEnd?: number | null;
    isIndefinite?: boolean;
  }
): Promise<void> {
  const now = Date.now();
  await db
    .prepare(
      `UPDATE workspace_subscriptions
       SET plan_tier = ?, status = ?, trial_ends_at = ?, current_period_end = ?,
           is_indefinite = ?, is_founding_promo = 0, founding_slot = NULL,
           daily_recording_limit_sec = NULL, updated_at = ?
       WHERE workspace_id = ?`
    )
    .bind(
      patch.tier ?? 'trial',
      patch.status ?? 'expired',
      patch.trialEndsAt ?? now - 1000,
      patch.currentPeriodEnd ?? null,
      patch.isIndefinite ? 1 : 0,
      now,
      workspaceId
    )
    .run();
}

describe('Vencimiento de suscripción: cuenta en modo solo lectura', () => {
  let db: D1Database;
  let env: WorkerEnv;

  beforeEach(() => {
    db = createNodeSqliteD1(':memory:');
    env = buildEnv(db);
  });

  it('permite leer y exportar pero bloquea escrituras cuando el mes gratis venció', async () => {
    const { token, workspaceId } = await registerWorkspace(env);

    // Con la promo activa se puede escribir.
    const settingsOk = await callApi(env, '/api/settings', {
      method: 'PATCH',
      token,
      body: { theme: 'dark' },
    });
    expect(settingsOk.status).toBe(200);

    // Vence el mes gratis promocional (30 días).
    await setSubscription(db, workspaceId, { status: 'expired', trialEndsAt: Date.now() - 1000 });

    const blockedSettings = await callApi(env, '/api/settings', {
      method: 'PATCH',
      token,
      body: { theme: 'light' },
    });
    expect(blockedSettings.status).toBe(403);
    const blockedPayload = (await blockedSettings.json()) as { code: string; error: string };
    expect(blockedPayload.code).toBe('SUBSCRIPTION_EXPIRED');
    expect(blockedPayload.error).toContain('solo lectura');

    const blockedConsume = await callApi(env, '/api/recording-quota/consume', {
      method: 'POST',
      token,
      body: { seconds: 30 },
    });
    expect(blockedConsume.status).toBe(403);

    // Lectura: sigue funcionando.
    const bootstrap = await callApi(env, '/api/bootstrap', { token });
    expect(bootstrap.status).toBe(200);
    const bootstrapData = (await bootstrap.json()) as {
      patients: unknown[];
      subscription: { planTier: string };
    };
    expect(Array.isArray(bootstrapData.patients)).toBe(true);
    expect(bootstrapData.subscription.planTier).toBe('trial');

    const settingsRead = await callApi(env, '/api/settings', { token });
    expect(settingsRead.status).toBe(200);

    // Renovar siempre está permitido.
    const transfer = await callApi(env, '/api/subscriptions/transfer', {
      method: 'POST',
      token,
      body: {
        requestedTier: 'base',
        billingCycle: 'monthly',
        amountUsd: 30,
        payerName: 'Dra. Vencimiento',
        bankName: 'Banco Demo',
        transferReference: 'TRF-0001',
      },
    });
    expect(transfer.status).toBe(201);

    // Logout y login siguen habilitados.
    const logout = await callApi(env, '/api/auth/logout', { method: 'POST', token });
    expect(logout.status).toBe(200);
  });

  it('un plan pago vencido también pasa a solo lectura, y se reactiva al renovar', async () => {
    const { token, workspaceId } = await registerWorkspace(env);

    const now = Date.now();
    await setSubscription(db, workspaceId, {
      tier: 'base',
      status: 'active',
      currentPeriodEnd: now + 20 * DAY_MS,
    });

    const activeWrite = await callApi(env, '/api/settings', {
      method: 'PATCH',
      token,
      body: { theme: 'dark' },
    });
    expect(activeWrite.status).toBe(200);

    await setSubscription(db, workspaceId, {
      tier: 'base',
      status: 'active',
      currentPeriodEnd: now - 1000,
    });

    const expiredWrite = await callApi(env, '/api/settings', {
      method: 'PATCH',
      token,
      body: { theme: 'light' },
    });
    expect(expiredWrite.status).toBe(403);

    // Renovación: nueva vigencia a 30 días.
    await setSubscription(db, workspaceId, {
      tier: 'base',
      status: 'active',
      currentPeriodEnd: now + 30 * DAY_MS,
    });
    const renewedWrite = await callApi(env, '/api/settings', {
      method: 'PATCH',
      token,
      body: { theme: 'light' },
    });
    expect(renewedWrite.status).toBe(200);
  });

  it('un plan indefinido (demo) nunca queda en solo lectura', async () => {
    const demo = (await (
      await callApi(env, '/api/auth/demo', { method: 'POST' })
    ).json()) as { token: string };

    const write = await callApi(env, '/api/settings', {
      method: 'PATCH',
      token: demo.token,
      body: { theme: 'dark' },
    });
    expect(write.status).toBe(200);
  });
});
