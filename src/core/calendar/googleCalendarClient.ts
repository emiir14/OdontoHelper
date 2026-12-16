import type { Appointment } from '../types';
import { apiRequest } from '../../adapters/cloudflare/CloudflareClient';
import { GOOGLE_CALENDAR_SCOPES } from './googleCalendarScopes';

/**
 * Google Calendar API client.
 * OAuth 2.0 se resuelve en el Worker (authorization code + PKCE + refresh token
 * cifrado en D1). El navegador solo recibe access tokens de corta duración,
 * cacheados en memoria (nunca en localStorage/sessionStorage).
 */
export { GOOGLE_CALENDAR_SCOPES };

const GOOGLE_CALENDAR_API_BASE = 'https://www.googleapis.com/calendar/v3/calendars/primary/events';

export interface GoogleCalendarConnectionStatus {
  available: boolean;
  connected: boolean;
  email: string | null;
  connectedAt: number | null;
}

export type GoogleCalendarConnectResult =
  | { status: 'connected'; email: string | null }
  | { status: 'cancelled' }
  | { status: 'redirecting' }
  | { status: 'error'; message: string };

let cachedAccessToken: { token: string; expiresAt: number } | null = null;
let pendingAccessToken: Promise<string | null> | null = null;

export function clearGoogleCalendarTokenCache(): void {
  cachedAccessToken = null;
}

export async function fetchGoogleCalendarStatus(): Promise<GoogleCalendarConnectionStatus> {
  const res = await apiRequest<{
    available?: boolean;
    connected?: boolean;
    email?: string | null;
    connectedAt?: number | null;
  }>('/api/calendar/google/status', { method: 'GET' });
  const available = Boolean(res.available);
  return {
    available,
    connected: Boolean(available && res.connected),
    email: res.email ?? null,
    connectedAt: typeof res.connectedAt === 'number' ? res.connectedAt : null,
  };
}

export async function disconnectGoogleCalendarConnection(): Promise<void> {
  clearGoogleCalendarTokenCache();
  await apiRequest('/api/calendar/google/disconnect', { method: 'POST' });
}

function waitForGoogleCalendarPopup(
  popup: Window
): Promise<{ ok: boolean; reason: 'closed' | 'error'; message?: string }> {
  return new Promise((resolve) => {
    let settled = false;
    let poll: number | null = null;
    let closeTimer: number | null = null;

    const cleanup = () => {
      window.removeEventListener('message', onMessage);
      if (poll !== null) window.clearInterval(poll);
      if (closeTimer !== null) window.clearTimeout(closeTimer);
    };
    const finish = (result: { ok: boolean; reason: 'closed' | 'error'; message?: string }) => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(result);
    };
    const onMessage = (event: MessageEvent) => {
      if (event.origin !== window.location.origin) return;
      const data = event.data as { type?: unknown; ok?: unknown; message?: unknown } | null;
      if (!data || data.type !== 'odontohelper:google-calendar') return;
      finish({
        ok: Boolean(data.ok),
        reason: 'error',
        message: typeof data.message === 'string' ? data.message : undefined,
      });
    };

    poll = window.setInterval(() => {
      if (settled || !popup.closed) return;
      if (poll !== null) {
        window.clearInterval(poll);
        poll = null;
      }
      // Dar margen a que llegue el postMessage que se envía justo antes de cerrar.
      closeTimer = window.setTimeout(() => finish({ ok: false, reason: 'closed' }), 400);
    }, 400);
    window.addEventListener('message', onMessage);
  });
}

/**
 * Abre el popup de Google (debe llamarse dentro del gesto del usuario).
 * Si el navegador bloquea el popup, cae a redirección completa.
 */
export async function connectGoogleCalendarPopup(): Promise<GoogleCalendarConnectResult> {
  const popup =
    typeof window !== 'undefined'
      ? window.open(
          'about:blank',
          'odontohelper_google_calendar',
          'width=520,height=680,resizable=yes,scrollbars=yes'
        )
      : null;

  let authUrl = '';
  try {
    const res = await apiRequest<{ url?: string }>('/api/calendar/google/start', {
      method: 'POST',
    });
    authUrl = res.url || '';
  } catch (err) {
    try {
      popup?.close();
    } catch {
      // ignore
    }
    throw err;
  }
  if (!authUrl) {
    try {
      popup?.close();
    } catch {
      // ignore
    }
    throw new Error('No se pudo iniciar la conexión con Google Calendar.');
  }

  if (!popup || typeof window === 'undefined') {
    if (typeof window !== 'undefined') window.location.assign(authUrl);
    return { status: 'redirecting' };
  }

  try {
    popup.location.href = authUrl;
  } catch {
    window.location.assign(authUrl);
    return { status: 'redirecting' };
  }

  const result = await waitForGoogleCalendarPopup(popup);
  if (!result.ok) {
    if (result.reason === 'closed') return { status: 'cancelled' };
    return {
      status: 'error',
      message: result.message || 'No se pudo conectar con Google Calendar.',
    };
  }
  const status = await fetchGoogleCalendarStatus();
  return { status: 'connected', email: status.email };
}

/**
 * Devuelve un access token vigente para Google Calendar.
 * El Worker renueva el token con el refresh token guardado; si la conexión
 * ya no existe devuelve null.
 */
export async function getGoogleCalendarAccessToken(): Promise<string | null> {
  if (cachedAccessToken && cachedAccessToken.expiresAt - 60_000 > Date.now()) {
    return cachedAccessToken.token;
  }
  if (!pendingAccessToken) {
    pendingAccessToken = (async (): Promise<string | null> => {
      try {
        const res = await apiRequest<{ accessToken?: string; expiresAt?: number }>(
          '/api/calendar/google/access-token',
          { method: 'GET' }
        );
        if (!res.accessToken) {
          throw new Error('Google Calendar no devolvió un token de acceso.');
        }
        const expiresAt =
          typeof res.expiresAt === 'number' && Number.isFinite(res.expiresAt)
            ? res.expiresAt
            : Date.now() + 55 * 60 * 1000;
        cachedAccessToken = { token: res.accessToken, expiresAt };
        return res.accessToken;
      } catch (err) {
        cachedAccessToken = null;
        if (err && typeof err === 'object' && (err as { status?: number }).status === 404) {
          return null;
        }
        throw err;
      } finally {
        pendingAccessToken = null;
      }
    })();
  }
  return pendingAccessToken;
}

export interface GoogleCalendarEventItem {
  id: string;
  summary: string;
  description?: string;
  startIso: string;
  endIso: string;
  date: string; // YYYY-MM-DD
  startTime: string; // HH:mm
  durationMin: number;
  htmlLink?: string;
  isAllDay: boolean;
  odontohelperAppointmentId?: string;
}

function getLocalTimezoneName(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'America/Montevideo';
  } catch {
    return 'America/Montevideo';
  }
}

function formatLocalIsoOffset(dateStr: string, timeStr: string, addMinutes = 0): string {
  const dt = new Date(`${dateStr}T${timeStr || '09:00'}:00`);
  if (Number.isNaN(dt.getTime())) {
    return new Date().toISOString();
  }
  dt.setMinutes(dt.getMinutes() + addMinutes);
  const pad = (n: number) => String(n).padStart(2, '0');
  const tzMin = -dt.getTimezoneOffset();
  const sign = tzMin >= 0 ? '+' : '-';
  const absMin = Math.abs(tzMin);
  const offH = pad(Math.floor(absMin / 60));
  const offM = pad(absMin % 60);
  return `${dt.getFullYear()}-${pad(dt.getMonth() + 1)}-${pad(dt.getDate())}T${pad(
    dt.getHours()
  )}:${pad(dt.getMinutes())}:00${sign}${offH}:${offM}`;
}

export function buildGoogleCalendarEventBody(
  appt: Appointment,
  timeZone: string = getLocalTimezoneName()
) {
  const duration = Math.max(5, Number(appt.durationMin) || 30);
  const startDateTime = formatLocalIsoOffset(appt.date, appt.startTime, 0);
  const endDateTime = formatLocalIsoOffset(appt.date, appt.startTime, duration);
  const description = [
    `Paciente: ${appt.patientName}`,
    `Tratamiento: ${appt.procedure}`,
    appt.professionalName ? `Profesional: ${appt.professionalName}` : '',
    appt.notes ? `Notas: ${appt.notes}` : '',
    '',
    'Sincronizado desde OdontoHelper',
  ]
    .filter((line, idx, arr) => line !== '' || (idx > 0 && idx < arr.length - 1))
    .join('\n');

  return {
    summary: `OdontoHelper · ${appt.patientName} — ${appt.procedure}`,
    description,
    status: appt.status === 'cancelled' ? 'cancelled' : 'confirmed',
    start: {
      dateTime: startDateTime,
      timeZone,
    },
    end: {
      dateTime: endDateTime,
      timeZone,
    },
    extendedProperties: {
      private: {
        odontohelperAppointmentId: appt.id,
        odontohelperWorkspaceId: appt.workspaceId,
      },
    },
  };
}

interface GoogleEventApiShape {
  id?: string;
  summary?: string;
  description?: string;
  htmlLink?: string;
  status?: string;
  start?: { dateTime?: string; date?: string };
  end?: { dateTime?: string; date?: string };
  extendedProperties?: { private?: Record<string, string> };
}

export function mapGoogleApiEvent(raw: GoogleEventApiShape): GoogleCalendarEventItem | null {
  if (!raw.id || raw.status === 'cancelled') return null;
  const startDateTime = raw.start?.dateTime;
  const startDateOnly = raw.start?.date;
  const endDateTime = raw.end?.dateTime;
  const endDateOnly = raw.end?.date;
  const startRaw = startDateTime || startDateOnly;
  const endRaw = endDateTime || endDateOnly || startRaw;
  if (!startRaw || !endRaw) return null;

  const isAllDay = Boolean(!startDateTime && startDateOnly);
  let date = startDateOnly || '';
  let startTime = '09:00';
  let durationMin = 60;

  if (startDateTime) {
    const startDt = new Date(startDateTime);
    const endDt = new Date(endDateTime || startDateTime);
    const pad = (n: number) => String(n).padStart(2, '0');
    if (!Number.isNaN(startDt.getTime())) {
      date = `${startDt.getFullYear()}-${pad(startDt.getMonth() + 1)}-${pad(startDt.getDate())}`;
      startTime = `${pad(startDt.getHours())}:${pad(startDt.getMinutes())}`;
    }
    if (!Number.isNaN(startDt.getTime()) && !Number.isNaN(endDt.getTime())) {
      durationMin = Math.max(15, Math.round((endDt.getTime() - startDt.getTime()) / 60000));
    }
  }

  return {
    id: raw.id,
    summary: raw.summary || '(Sin título en Google Calendar)',
    description: raw.description,
    startIso: startRaw,
    endIso: endRaw,
    date,
    startTime,
    durationMin,
    htmlLink: raw.htmlLink,
    isAllDay,
    odontohelperAppointmentId: raw.extendedProperties?.private?.odontohelperAppointmentId,
  };
}

export async function listGoogleCalendarEvents(
  accessToken: string,
  timeMinIso: string,
  timeMaxIso: string
): Promise<GoogleCalendarEventItem[]> {
  const params = new URLSearchParams({
    singleEvents: 'true',
    orderBy: 'startTime',
    maxResults: '100',
    timeMin: timeMinIso,
    timeMax: timeMaxIso,
  });

  const res = await fetch(`${GOOGLE_CALENDAR_API_BASE}?${params.toString()}`, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });

  if (res.status === 401) {
    cachedAccessToken = null;
    throw new Error('Tu sesión de Google Calendar expiró. Volvé a conectarte.');
  }
  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`No se pudieron leer eventos de Google Calendar (${res.status}). ${errText}`);
  }

  const data = (await res.json()) as { items?: GoogleEventApiShape[] };
  return (data.items || [])
    .map(mapGoogleApiEvent)
    .filter((item): item is GoogleCalendarEventItem => Boolean(item));
}

export async function upsertAppointmentToGoogleCalendar(
  accessToken: string,
  appt: Appointment
): Promise<{ googleEventId: string; htmlLink?: string; syncedAt: number }> {
  const body = buildGoogleCalendarEventBody(appt);

  if (appt.googleEventId) {
    const patchRes = await fetch(
      `${GOOGLE_CALENDAR_API_BASE}/${encodeURIComponent(appt.googleEventId)}`,
      {
        method: 'PATCH',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(body),
      }
    );

    if (patchRes.status === 401) {
      cachedAccessToken = null;
      throw new Error('Tu sesión de Google Calendar expiró. Volvé a conectarte.');
    }

    if (patchRes.ok) {
      const updated = (await patchRes.json()) as GoogleEventApiShape;
      return {
        googleEventId: updated.id || appt.googleEventId,
        htmlLink: updated.htmlLink,
        syncedAt: Date.now(),
      };
    }

    // If not 404/410, surface error rather than silently duplicating
    if (patchRes.status !== 404 && patchRes.status !== 410) {
      const errText = await patchRes.text().catch(() => '');
      throw new Error(`Error actualizando evento en Google Calendar (${patchRes.status}). ${errText}`);
    }
  }

  const createRes = await fetch(GOOGLE_CALENDAR_API_BASE, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
  });

  if (createRes.status === 401) {
    cachedAccessToken = null;
    throw new Error('Tu sesión de Google Calendar expiró. Volvé a conectarte.');
  }
  if (!createRes.ok) {
    const errText = await createRes.text().catch(() => '');
    throw new Error(`No se pudo crear el evento en Google Calendar (${createRes.status}). ${errText}`);
  }

  const created = (await createRes.json()) as GoogleEventApiShape;
  if (!created.id) {
    throw new Error('Google Calendar no devolvió ID de evento.');
  }

  return {
    googleEventId: created.id,
    htmlLink: created.htmlLink,
    syncedAt: Date.now(),
  };
}

export async function deleteGoogleCalendarEvent(
  accessToken: string,
  googleEventId: string
): Promise<void> {
  const res = await fetch(
    `${GOOGLE_CALENDAR_API_BASE}/${encodeURIComponent(googleEventId)}`,
    {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${accessToken}` },
    }
  );
  if (res.status === 401) {
    cachedAccessToken = null;
    throw new Error('Tu sesión de Google Calendar expiró. Volvé a conectarte.');
  }
  if (!res.ok && res.status !== 404 && res.status !== 410) {
    const errText = await res.text().catch(() => '');
    throw new Error(`No se pudo eliminar el evento en Google Calendar (${res.status}). ${errText}`);
  }
}
