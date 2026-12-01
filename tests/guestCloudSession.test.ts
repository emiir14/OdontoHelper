import { beforeEach, describe, expect, it, vi } from 'vitest';

interface FakeSession {
  access_token: string;
  user: { id: string; is_anonymous?: boolean };
}

const state = vi.hoisted(() => ({
  configured: true,
  session: null as FakeSession | null,
  anonymousError: null as { message: string } | null,
  signOutCalls: 0,
  anonymousCalls: 0,
}));

vi.mock('../src/adapters/supabase/supabaseClient', () => ({
  isSupabaseConfigured: () => state.configured,
  getSupabaseClient: () =>
    state.configured
      ? {
          auth: {
            getSession: async () => ({ data: { session: state.session }, error: null }),
            signInAnonymously: async () => {
              state.anonymousCalls += 1;
              if (state.anonymousError) {
                return { data: { user: null, session: null }, error: state.anonymousError };
              }
              state.session = {
                access_token: 'anon-token',
                user: { id: 'anon-user', is_anonymous: true },
              };
              return { data: { user: state.session.user, session: state.session }, error: null };
            },
            signOut: async () => {
              state.signOutCalls += 1;
              state.session = null;
              return { error: null };
            },
          },
        }
      : null,
}));

async function loadModule() {
  return import('../src/core/auth/guestCloudSession');
}

describe('guest cloud session para la cuenta de prueba', () => {
  beforeEach(() => {
    state.configured = true;
    state.session = null;
    state.anonymousError = null;
    state.signOutCalls = 0;
    state.anonymousCalls = 0;
    vi.resetModules();
  });

  it('reutiliza la sesión de Supabase existente sin crear una invitado', async () => {
    state.session = { access_token: 'real-token', user: { id: 'user-real' } };
    const mod = await loadModule();

    const result = await mod.ensureGuestCloudSession();

    expect(result.ok).toBe(true);
    expect(state.anonymousCalls).toBe(0);
  });

  it('crea una sesión invitado cuando no hay sesión previa', async () => {
    const mod = await loadModule();

    const result = await mod.ensureGuestCloudSession();

    expect(result.ok).toBe(true);
    expect(state.anonymousCalls).toBe(1);
    expect(state.session?.access_token).toBe('anon-token');
    expect(mod.isAnonymousSupabaseUser(state.session?.user)).toBe(true);
  });

  it('informa cuando el proyecto no permite accesos anónimos', async () => {
    state.anonymousError = { message: 'Anonymous sign-ins are disabled' };
    const mod = await loadModule();

    const result = await mod.ensureGuestCloudSession();

    expect(result).toEqual({ ok: false, reason: 'anonymous_disabled' });
  });

  it('no intenta nada si Supabase no está configurado', async () => {
    state.configured = false;
    const mod = await loadModule();

    const result = await mod.ensureGuestCloudSession();

    expect(result).toEqual({ ok: false, reason: 'not_configured' });
  });

  it('cierra solo las sesiones invitado', async () => {
    state.session = { access_token: 'anon-token', user: { id: 'anon-user', is_anonymous: true } };
    const mod = await loadModule();

    await mod.clearGuestCloudSession();

    expect(state.signOutCalls).toBe(1);
  });

  it('no cierra una sesión real de un profesional', async () => {
    state.session = { access_token: 'real-token', user: { id: 'user-real' } };
    const mod = await loadModule();

    await mod.clearGuestCloudSession();

    expect(state.signOutCalls).toBe(0);
  });
});