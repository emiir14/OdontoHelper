/**
 * Scopes de Google Calendar solicitados por OdontoHelper.
 * Se mantienen en un módulo sin dependencias de navegador para que el Worker
 * y el cliente compartan exactamente el mismo valor.
 */
export const GOOGLE_CALENDAR_SCOPES = [
  'https://www.googleapis.com/auth/calendar.events',
] as const;

/** Scopes básicos para obtener el email de la cuenta conectada. */
export const GOOGLE_CALENDAR_IDENTITY_SCOPES = ['openid', 'email'] as const;

export const GOOGLE_CALENDAR_ALL_SCOPES = [
  ...GOOGLE_CALENDAR_IDENTITY_SCOPES,
  ...GOOGLE_CALENDAR_SCOPES,
] as const;
