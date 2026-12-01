/**
 * Sesión "invitado" de Supabase para la cuenta de prueba local (drtest).
 *
 * El usuario de prueba vive solo en localStorage (`testAuth`), sin JWT. El
 * proxy de Groq exige un token real de Supabase cuando
 * `GROQ_PROXY_REQUIRE_AUTH=1`, así que al iniciar como drtest creamos una
 * sesión anónima de Supabase únicamente para poder autenticar el proxy.
 *
 * Requisito en el proyecto Supabase:
 *   Authentication -> Sign In / Providers -> activar "Allow anonymous sign-ins".
 *
 * Si esa opción está deshabilitada, `ensureGuestCloudSession` devuelve
 * `anonymous_disabled` y la app cae a Whisper local sin romper nada.
 *
 * Nota de despliegue: este archivo activa el modo invitado en producción.
 */
import { getSupabaseClient, isSupabaseConfigured } from '../../adapters/supabase/supabaseClient';

export type GuestCloudSessionReason =
  | 'not_configured'
  | 'anonymous_disabled'
  | 'error';

export interface GuestCloudSessionResult {
  ok: boolean;
  reason?: GuestCloudSessionReason;
}

/** ¿La sesión actual de Supabase es de invitado (creada por signInAnonymously)? */
export function isAnonymousSupabaseUser(
  user: { is_anonymous?: boolean } | null | undefined
): boolean {
  return Boolean(user?.is_anonymous);
}

/**
 * Garantiza que haya un JWT de Supabase utilizable por el proxy.
 * Reutiliza la sesión existente si ya hay una (real o invitado).
 */
export async function ensureGuestCloudSession(): Promise<GuestCloudSessionResult> {
  if (!isSupabaseConfigured()) return { ok: false, reason: 'not_configured' };
  const client = getSupabaseClient();
  if (!client) return { ok: false, reason: 'not_configured' };

  try {
    const { data } = await client.auth.getSession();
    if (data.session?.access_token) return { ok: true };

    const { error } = await client.auth.signInAnonymously();
    if (error) {
      return { ok: false, reason: 'anonymous_disabled' };
    }
    return { ok: true };
  } catch {
    return { ok: false, reason: 'error' };
  }
}

/** Cierra la sesión invitado (no toca sesiones reales de Supabase). */
export async function clearGuestCloudSession(): Promise<void> {
  const client = getSupabaseClient();
  if (!client) return;
  try {
    const { data } = await client.auth.getSession();
    if (!isAnonymousSupabaseUser(data.session?.user)) return;
    await client.auth.signOut();
  } catch {
    // ignore
  }
}