import {
  FORGOT_PASSWORD_EMAIL_INVALID_MESSAGE,
  isValidEmail,
  SIGNUP_MIN_PASSWORD_LENGTH,
} from '../src/core/auth/registrationValidation.ts';
import {
  buildWorkspaceCalendarFeedIcs,
  isValidCalendarFeedToken,
} from '../src/core/clinic/calendarFeed.ts';
import {
  FDI_TOOTH_ERROR_MESSAGE,
  normalizeFdiTooth,
} from '../src/core/clinical/fdi.ts';
import {
  detectAllowedPatientFileMime,
  HEIC_FORMAT_ERROR_MESSAGE,
  isHeicBytes,
  isPreviewablePatientFileMime,
  MAX_PATIENT_FILE_BYTES,
  MAX_PATIENT_FILE_THUMB_BYTES,
  normalizePatientFileName,
  PATIENT_FILE_FORMAT_ERROR_MESSAGE,
} from '../src/core/clinical/patientFiles.ts';
import {
  calculateDelegationCommissionUsd,
  DEFAULT_REFERRAL_COMMISSION_CAP_USD,
  DEFAULT_REFERRAL_COMMISSION_PCT,
  DEFAULT_USD_EXCHANGE_RATE,
} from '../src/core/clinic/clinicHelpers.ts';
import {
  clampGroqPrompt,
  parseWavAudioInfo,
} from '../src/core/transcription/groq/groqAudio.ts';
import {
  DAY_MS,
  evaluateSubscriptionStatus,
  FOUNDING_PROMO_DAILY_RECORDING_SEC,
  FOUNDING_PROMO_FREE_DAYS,
  FOUNDING_PROMO_MAX_SLOTS,
  getMonthlyRecordingLimitSecForPlan,
  TRIAL_DAILY_RECORDING_SEC,
} from '../src/core/clinic/subscriptionPlans.ts';
import type {
  CurrencyCode,
  FoundingPromoStatus,
  PatientShareLink,
  RecordingQuotaStatus,
  ReferralCommission,
  SubscriptionPlanTier,
} from '../src/core/types.ts';
import {
  generateOpaqueToken,
  generateRecordId,
  hashPassword,
  sha256Hex,
  sha256HexBytes,
  verifyPassword,
} from './crypto.ts';
import {
  getNextQuotaMidnightIso,
  getNextQuotaMonthStartIso,
  getQuotaDayKey,
  getQuotaMonthKey,
} from './quotaTime.ts';
import {
  mapActivityLogRow,
  mapAppointmentRow,
  mapEvolutionRow,
  mapGlossaryRow,
  mapLabOrderRow,
  mapOdontogramRow,
  mapPatientFileRow,
  mapPatientRow,
  mapPeriodontogramRow,
  mapProfessionalRow,
  mapProviderRow,
  mapReferralCommissionRow,
  mapSessionRow,
  mapSettingsRow,
  mapShareRow,
  mapSubscriptionRow,
  mapTranscriptSegmentRow,
  mapTransactionRow,
  mapTransferRequestRow,
  mapTreatmentCatalogRow,
  mapTreatmentPlanRow,
  mapWorkspaceRow,
} from './mappers.ts';
import {
  DEMO_USER_ID,
  ensureDatabaseReady,
  provisionWorkspaceDefaults,
  slugifyWorkspaceName,
} from './seed.ts';
import { sendTransactionalEmail } from './email.ts';
import {
  GOOGLE_CALENDAR_CALLBACK_PATH,
  GOOGLE_OAUTH_STATE_TTL_MS,
  buildGoogleCalendarAuthUrl,
  buildGoogleCalendarCallbackHtml,
  createPkcePair,
  decryptGoogleRefreshToken,
  encryptGoogleRefreshToken,
  exchangeGoogleAuthCode,
  fetchGoogleUserEmail,
  readEmailFromIdToken,
  refreshGoogleAccessToken,
  resolveGoogleOAuthConfig,
  revokeGoogleToken,
} from './googleCalendar.ts';
import type { AuthenticatedContext, D1Database, WorkerEnv } from './types.ts';

const SESSION_COOKIE_NAME = 'oh_session';
const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const PASSWORD_RESET_TTL_MS = 60 * 60 * 1000;
const GROQ_TRANSCRIPTION_URL = 'https://api.groq.com/openai/v1/audio/transcriptions';
const GROQ_MODELS_URL = 'https://api.groq.com/openai/v1/models';
const MAX_GROQ_UPLOAD_BYTES = 24 * 1024 * 1024;
/** Groq factura un mínimo de 10 s por request aunque el audio dure menos. */
const GROQ_PROXY_MIN_BILLED_SECONDS = 10;
/** Límite defensivo por bloque (el cliente envía bloques de hasta 120 s). */
const GROQ_PROXY_MAX_AUDIO_SECONDS = 600;
const ALLOWED_GROQ_MODELS = new Set(['whisper-large-v3-turbo', 'whisper-large-v3']);

/**
 * Protección de la base ante respaldos completos repetidos.
 * La descarga masiva de transcripciones es la única consulta pesada del
 * respaldo (el ZIP se arma en el navegador). Limitamos las descargas
 * completas por consultorio y también las revalidaciones condicionales.
 */
const TRANSCRIPTS_FULL_EXPORT_LIMIT = {
  action: 'transcripts_full',
  maxRequests: 3,
  windowMs: 10 * 60 * 1000,
} as const;
const TRANSCRIPTS_CHECK_LIMIT = {
  action: 'transcripts_check',
  maxRequests: 30,
  windowMs: 10 * 60 * 1000,
} as const;

type JsonObject = Record<string, unknown>;

function json(data: unknown, status = 200, extraHeaders: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      ...extraHeaders,
    },
  });
}

function errorJson(message: string, status = 400): Response {
  return json({ ok: false, error: message }, status);
}

async function readJsonBody(request: Request): Promise<JsonObject | null> {
  try {
    const data = (await request.json()) as unknown;
    return data && typeof data === 'object' && !Array.isArray(data) ? (data as JsonObject) : null;
  } catch {
    return null;
  }
}

function parseCookies(header: string | null): Record<string, string> {
  if (!header) return {};
  const result: Record<string, string> = {};
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (key) {
      try {
        result[key] = decodeURIComponent(val);
      } catch {
        // Cookie malformada (por ejemplo "%E0%A4%A"): no debe tumbar el request
        // con 500; se conserva el valor crudo para que falle la validación (401).
        result[key] = val;
      }
    }
  }
  return result;
}

const GOOGLE_OAUTH_STATE_COOKIE = 'odonto_google_oauth_state';

/**
 * Cookie de doble envío para atar el flujo OAuth al navegador que lo inició.
 * Evita que un tercero genere un `state` en su cuenta y haga que la víctima
 * complete el consentimiento de Google (CSRF de vinculación de cuenta).
 */
function buildGoogleOAuthStateCookie(
  request: Request,
  state: string,
  maxAgeSec: number
): string {
  const url = new URL(request.url);
  const isHttps =
    url.protocol === 'https:' || request.headers.get('x-forwarded-proto') === 'https';
  const parts = [
    `${GOOGLE_OAUTH_STATE_COOKIE}=${encodeURIComponent(state)}`,
    'Path=/api/calendar/google',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${maxAgeSec}`,
  ];
  if (isHttps) parts.push('Secure');
  return parts.join('; ');
}

function buildSessionCookieHeader(request: Request, token: string, maxAgeSec: number): string {
  const url = new URL(request.url);
  const isHttps =
    url.protocol === 'https:' || request.headers.get('x-forwarded-proto') === 'https';
  const parts = [
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}`,
    'Path=/',
    'HttpOnly',
    `Max-Age=${maxAgeSec}`,
  ];
  if (isHttps) {
    parts.push('SameSite=None', 'Secure', 'Partitioned');
  } else {
    parts.push('SameSite=Lax');
  }
  return parts.join('; ');
}

function isOriginAllowedForCookieMutation(request: Request): boolean {
  const method = request.method.toUpperCase();
  if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') return true;
  try {
    const reqUrl = new URL(request.url);
    const origin = request.headers.get('origin');
    if (origin) {
      const originUrl = new URL(origin);
      return originUrl.protocol === reqUrl.protocol && originUrl.host === reqUrl.host;
    }
    const referer = request.headers.get('referer');
    if (referer) {
      const refererUrl = new URL(referer);
      return refererUrl.protocol === reqUrl.protocol && refererUrl.host === reqUrl.host;
    }
  } catch {
    return false;
  }
  // Sin Origin ni Referer no se puede verificar que la mutación con cookie
  // provenga de la propia app: los navegadores envían al menos uno.
  return false;
}

async function createAuthSession(
  db: D1Database,
  userId: string,
  workspaceId: string
): Promise<string> {
  const token = generateOpaqueToken(32);
  const tokenHash = await sha256Hex(token);
  const now = Date.now();
  await db
    .prepare(
      `INSERT INTO auth_sessions (id, token_hash, user_id, workspace_id, expires_at, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`
    )
    .bind(generateRecordId('sessauth'), tokenHash, userId, workspaceId, now + SESSION_TTL_MS, now)
    .run();
  // Limpieza oportunista de sesiones vencidas para que la tabla no crezca
  // indefinidamente con logins antiguos.
  await db
    .prepare(`DELETE FROM auth_sessions WHERE expires_at <= ?`)
    .bind(now)
    .run();
  return token;
}

async function resolveAuth(
  request: Request,
  db: D1Database
): Promise<AuthenticatedContext | null> {
  const authHeader = request.headers.get('authorization') || '';
  let token = '';
  let authMethod: 'bearer' | 'cookie' = 'cookie';

  if (authHeader.toLowerCase().startsWith('bearer ')) {
    token = authHeader.slice(7).trim();
    authMethod = 'bearer';
  } else {
    const cookies = parseCookies(request.headers.get('cookie'));
    token = cookies[SESSION_COOKIE_NAME] || '';
    authMethod = 'cookie';
  }

  if (!token || token.length < 16) return null;

  if (authMethod === 'cookie' && !isOriginAllowedForCookieMutation(request)) {
    return null;
  }

  const tokenHash = await sha256Hex(token);
  const now = Date.now();
  const row = await db
    .prepare(
      `SELECT
         s.user_id, s.workspace_id, s.expires_at,
         u.email, u.username, u.full_name,
         w.name AS workspace_name,
         COALESCE(m.role, 'owner') AS role
       FROM auth_sessions s
       JOIN users u ON u.id = s.user_id
       JOIN workspaces w ON w.id = s.workspace_id
       LEFT JOIN workspace_members m ON m.workspace_id = s.workspace_id AND m.user_id = s.user_id
       WHERE s.token_hash = ? AND s.expires_at > ?
       LIMIT 1`
    )
    .bind(tokenHash, now)
    .first<Record<string, unknown>>();

  if (!row) return null;

  return {
    userId: String(row.user_id),
    email: String(row.email),
    username: row.username ? String(row.username) : null,
    fullName: String(row.full_name),
    workspaceId: String(row.workspace_id),
    workspaceName: String(row.workspace_name),
    role: String(row.role || 'owner'),
    authMethod,
    token,
  };
}

async function loadUserWorkspaceBundle(
  db: D1Database,
  userId: string,
  workspaceId: string
): Promise<{
  user: { id: string; email: string; username: string | null; fullName: string };
  workspace: ReturnType<typeof mapWorkspaceRow>;
  profile: {
    id: string;
    workspaceId: string;
    fullName: string;
    role: 'owner' | 'dentist' | 'assistant';
    createdAt: number;
    updatedAt: number;
  };
}> {
  const [userRow, wsRow, memberRow] = await db.batch<Record<string, unknown>>([
    db.prepare(`SELECT id, email, username, full_name, created_at, updated_at FROM users WHERE id = ?`).bind(userId),
    db.prepare(`SELECT * FROM workspaces WHERE id = ?`).bind(workspaceId),
    db
      .prepare(`SELECT role FROM workspace_members WHERE workspace_id = ? AND user_id = ?`)
      .bind(workspaceId, userId),
  ]);

  const u = userRow.results[0];
  const w = wsRow.results[0];
  const rawRole = String(memberRow.results[0]?.role || 'owner');
  const role: 'owner' | 'dentist' | 'assistant' =
    rawRole === 'assistant' ? 'assistant' : rawRole === 'dentist' ? 'dentist' : 'owner';

  return {
    user: {
      id: String(u.id),
      email: String(u.email),
      username: u.username ? String(u.username) : null,
      fullName: String(u.full_name),
    },
    workspace: mapWorkspaceRow(w),
    profile: {
      id: String(u.id),
      workspaceId,
      fullName: String(u.full_name),
      role,
      createdAt: Number(u.created_at),
      updatedAt: Number(u.updated_at),
    },
  };
}

async function hasPatientAccess(
  db: D1Database,
  workspaceId: string,
  patientId: string
): Promise<{ allowed: boolean; isOwner: boolean }> {
  const own = await db
    .prepare(`SELECT id FROM patients WHERE id = ? AND workspace_id = ? AND deleted_at IS NULL LIMIT 1`)
    .bind(patientId, workspaceId)
    .first();
  if (own) return { allowed: true, isOwner: true };

  const shared = await db
    .prepare(
      `SELECT s.id FROM patient_shares s
       JOIN patients p ON p.id = s.patient_id
       WHERE s.patient_id = ?
         AND s.recipient_workspace_id = ?
         AND s.status = 'accepted'
         AND s.owner_workspace_id = p.workspace_id
         AND p.deleted_at IS NULL
       LIMIT 1`
    )
    .bind(patientId, workspaceId)
    .first();
  return { allowed: Boolean(shared), isOwner: false };
}

function asOptStr(val: unknown): string | null {
  if (typeof val !== 'string') return null;
  const trimmed = val.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function asOptNum(val: unknown): number | null {
  if (val === null || val === undefined || val === '') return null;
  const parsed = typeof val === 'number' ? val : Number(val);
  return Number.isFinite(parsed) ? parsed : null;
}

function parseFdiField(value: unknown): { value: string | null; error: string | null } {
  const raw = asOptStr(value);
  if (!raw) return { value: null, error: null };
  const normalized = normalizeFdiTooth(raw);
  if (!normalized) return { value: null, error: FDI_TOOTH_ERROR_MESSAGE };
  return { value: normalized, error: null };
}

function normalizeTreatmentPlanItems(rawItems: unknown): {
  items: unknown[];
  error: string | null;
} {
  if (!Array.isArray(rawItems)) return { items: [], error: null };
  const items: unknown[] = [];
  for (const raw of rawItems) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      items.push(raw);
      continue;
    }
    const item: Record<string, unknown> = { ...(raw as Record<string, unknown>) };
    const parsed = parseFdiField(item.toothFdi);
    if (parsed.error) return { items: [], error: parsed.error };
    if (parsed.value) {
      item.toothFdi = parsed.value;
    } else if (typeof item.toothFdi === 'string') {
      delete item.toothFdi;
    }
    items.push(item);
  }
  return { items, error: null };
}

function isUniqueConstraintError(err: unknown): boolean {
  const seen = new Set<unknown>();
  let current: unknown = err;
  while (current && !seen.has(current)) {
    seen.add(current);
    let message = '';
    let code = '';
    if (typeof current === 'string') {
      message = current;
    } else if (current instanceof Error) {
      message = current.message;
    } else if (typeof current === 'object') {
      const record = current as Record<string, unknown>;
      if (typeof record.message === 'string') message = record.message;
      if (typeof record.code === 'string') code = record.code;
    }
    if (
      /unique constraint failed/i.test(message) ||
      /sqlite_constraint_unique/i.test(message) ||
      /unique/i.test(code)
    ) {
      return true;
    }
    current =
      typeof current === 'object' && current !== null && 'cause' in current
        ? (current as { cause?: unknown }).cause
        : null;
  }
  return false;
}

function decodeDataUrlToBytes(dataUrl: string): { bytes: Uint8Array; mimeType: string } | null {
  const match = /^data:([^;]+);base64,(.+)$/i.exec(dataUrl);
  if (!match) return null;
  try {
    const mimeType = match[1];
    const binary = atob(match[2]);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return { bytes, mimeType };
  } catch {
    return null;
  }
}

// Límite histórico de D1 sin R2 (una fila no puede superar ~2 MB con base64).
const MAX_D1_FILE_DATA_URL_LENGTH = 1_850_000;
const MAX_PATIENT_FILE_DATA_URL_LENGTH = 21 * 1024 * 1024;
const DEFAULT_PATIENT_FILES_QUOTA_BYTES = 1024 * 1024 * 1024; // 1 GiB por consultorio
const PATIENT_FILE_UPLOAD_WINDOW_MS = 10 * 60 * 1000;
const DEFAULT_PATIENT_FILE_UPLOAD_LIMIT = 60;
const PATIENT_FILE_CATEGORIES = new Set([
  'radiografia',
  'foto_clinica',
  'documento',
  'consentimiento',
]);

function parsePositiveIntEnv(raw: string | undefined, fallback: number): number {
  const parsed = Number.parseInt(String(raw ?? ''), 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

function buildPatientFileHeaders(
  mimeType: string,
  name: string,
  disposition: 'inline' | 'attachment',
  extraHeaders: Record<string, string> = {}
): Record<string, string> {
  const filename = normalizePatientFileName(name);
  const asciiFallback = filename
    .normalize('NFKD')
    .replace(/[^\x20-\x7e]/g, '_')
    .replace(/["\\]/g, '_');
  return {
    'Content-Type': mimeType,
    'Content-Disposition': `${disposition}; filename="${asciiFallback}"; filename*=UTF-8''${encodeURIComponent(filename)}`,
    'X-Content-Type-Options': 'nosniff',
    'Cross-Origin-Resource-Policy': 'same-origin',
    'Cache-Control': 'private, max-age=300, must-revalidate',
    'Accept-Ranges': 'bytes',
    ...extraHeaders,
  };
}

function buildPatientFileEtag(
  row: Record<string, unknown>,
  variant: 'content' | 'thumb'
): string {
  const raw = String(row.sha256 || row.id || 'file');
  return `"${raw}${variant === 'thumb' ? '-t' : ''}"`;
}

function parseRangeHeader(
  header: string | null,
  total: number
): { start: number; end: number } | 'invalid' | null {
  if (!header || !header.startsWith('bytes=')) return null;
  const spec = header.slice(6).split(',')[0]?.trim() || '';
  if (!spec || total <= 0) return 'invalid';
  const [startRaw, endRaw] = spec.split('-');
  if (startRaw === '' && endRaw) {
    const suffix = Number(endRaw);
    if (!Number.isFinite(suffix) || suffix <= 0) return 'invalid';
    const length = Math.min(total, Math.floor(suffix));
    return { start: total - length, end: total - 1 };
  }
  const start = Number(startRaw);
  if (!Number.isFinite(start) || start < 0 || start >= total) return 'invalid';
  let end = endRaw ? Number(endRaw) : total - 1;
  if (!Number.isFinite(end) || end < start) return 'invalid';
  end = Math.min(end, total - 1);
  return { start: Math.floor(start), end: Math.floor(end) };
}

/**
 * Responde el contenido de un archivo clínico con ETag/304, Range/206 y
 * streaming cuando el objeto viene de R2 (sin cargarlo entero en memoria).
 */
function buildPatientFileContentResponse(input: {
  row: Record<string, unknown>;
  variant: 'content' | 'thumb';
  mimeType: string;
  disposition: 'inline' | 'attachment';
  source: {
    kind: 'r2' | 'bytes';
    body?: ReadableStream;
    bytes?: Uint8Array | ArrayBuffer;
    contentType?: string;
  };
  request: Request;
  totalSize: number;
}): Response {
  const { row, variant, mimeType, disposition, source, request } = input;
  const etag = buildPatientFileEtag(row, variant);
  const filename =
    variant === 'thumb'
      ? `${String(row.name || 'archivo')}.thumb`
      : String(row.name || 'archivo');
  const ifNoneMatch = request.headers.get('If-None-Match');
  if (ifNoneMatchIncludes(ifNoneMatch, etag)) {
    return new Response(null, {
      status: 304,
      headers: {
        ETag: etag,
        'Cache-Control': 'private, max-age=300, must-revalidate',
        'Accept-Ranges': 'bytes',
      },
    });
  }

  const total = Math.max(0, input.totalSize);
  let range: { start: number; end: number } | null = null;
  const rawRange = request.headers.get('Range');
  if (rawRange) {
    const ifRange = request.headers.get('If-Range');
    if (!ifRange || ifRange.trim() === etag || ifRange.trim() === etag.replace(/"/g, '')) {
      const parsed = parseRangeHeader(rawRange, total);
      if (parsed === 'invalid') {
        return new Response(null, {
          status: 416,
          headers: {
            'Content-Range': `bytes */${total}`,
            'Accept-Ranges': 'bytes',
          },
        });
      }
      range = parsed;
    }
  }

  const headers = buildPatientFileHeaders(
    source.contentType || mimeType,
    filename,
    disposition,
    {
      ETag: etag,
      'Content-Length': String(range ? range.end - range.start + 1 : total),
      ...(range
        ? { 'Content-Range': `bytes ${range.start}-${range.end}/${total}` }
        : {}),
    }
  );

  if (source.kind === 'bytes') {
    const full = source.bytes instanceof Uint8Array
      ? source.bytes
      : new Uint8Array(source.bytes || new ArrayBuffer(0));
    const slice = range ? full.slice(range.start, range.end + 1) : full;
    return new Response(slice as unknown as BodyInit, {
      status: range ? 206 : 200,
      headers,
    });
  }

  // R2: el llamador ya pidió el rango correspondiente al bucket.
  return new Response(source.body ?? null, {
    status: range ? 206 : 200,
    headers,
  });
}

function buildRecordingQuotaBlockedPayload(quota: RecordingQuotaStatus) {
  if (quota.blockedReason === 'monthly') {
    const limitHours = Math.round((quota.monthlyLimitSec || 180_000) / 3600);
    const upgradeHint =
      quota.planTier === 'base'
        ? ' Podés ampliar al Plan Pro (75 h/mes) desde Configuración o esperar al próximo mes.'
        : ' El cupo mensual se renueva el próximo mes.';
    return {
      ok: false,
      code: 'MONTHLY_RECORDING_QUOTA_EXCEEDED',
      error: `Alcanzaste el tope mensual de ${limitHours} horas de grabación de tu plan actual.${upgradeHint}`,
      recordingQuota: quota,
    };
  }
  const dailyMinutes = Math.max(
    1,
    Math.round((quota.dailyLimitSec || TRIAL_DAILY_RECORDING_SEC) / 60)
  );
  const dailyLabel = dailyMinutes === 60 ? '1 hora (60 minutos)' : `${dailyMinutes} minutos`;
  return {
    ok: false,
    code: 'DAILY_RECORDING_QUOTA_EXCEEDED',
    error: `Alcanzaste el tope diario de ${dailyLabel} de grabación de tu plan actual. Podés volver a grabar mañana o activar un plan pago.`,
    recordingQuota: quota,
  };
}

async function getFoundingPromoStatus(db: D1Database): Promise<FoundingPromoStatus> {
  const row = await db
    .prepare(`SELECT COUNT(*) AS cnt FROM users WHERE founding_slot IS NOT NULL AND id != ?`)
    .bind(DEMO_USER_ID)
    .first<{ cnt: number }>();
  const slotsUsed = Math.min(FOUNDING_PROMO_MAX_SLOTS, Math.max(0, Number(row?.cnt || 0)));
  return {
    slotsTotal: FOUNDING_PROMO_MAX_SLOTS,
    slotsUsed,
    slotsRemaining: Math.max(0, FOUNDING_PROMO_MAX_SLOTS - slotsUsed),
    freeDays: FOUNDING_PROMO_FREE_DAYS,
    dailyLimitSec: FOUNDING_PROMO_DAILY_RECORDING_SEC,
  };
}

async function getWorkspaceRecordingQuota(
  db: D1Database,
  workspaceId: string,
  now = Date.now()
): Promise<RecordingQuotaStatus> {
  const dayKey = getQuotaDayKey(now);
  const monthKey = getQuotaMonthKey(now);
  const [subRes, usageDayRes, usageMonthRes] = await db.batch<Record<string, unknown>>([
    db
      .prepare(
        `SELECT plan_tier, is_founding_promo, founding_slot, daily_recording_limit_sec
         FROM workspace_subscriptions
         WHERE workspace_id = ?
         LIMIT 1`
      )
      .bind(workspaceId),
    db
      .prepare(
        `SELECT used_seconds FROM recording_usage_daily
         WHERE workspace_id = ? AND day_key = ?
         LIMIT 1`
      )
      .bind(workspaceId, dayKey),
    db
      .prepare(
        `SELECT COALESCE(SUM(used_seconds), 0) AS used_month
         FROM recording_usage_daily
         WHERE workspace_id = ? AND day_key LIKE ?`
      )
      .bind(workspaceId, `${monthKey}-%`),
  ]);

  const subRow = subRes.results[0];
  const usageDayRow = usageDayRes.results[0];
  const usageMonthRow = usageMonthRes.results[0];
  const rawTier = String(subRow?.plan_tier || 'trial');
  const planTier: SubscriptionPlanTier =
    rawTier === 'base' || rawTier === 'pro' ? rawTier : rawTier === 'extra' ? 'pro' : 'trial';
  const isFoundingPromo = Boolean(subRow && Number(subRow.is_founding_promo || 0) !== 0);
  const foundingSlot =
    subRow && subRow.founding_slot !== null && subRow.founding_slot !== undefined
      ? Number(subRow.founding_slot)
      : null;
  const rawLimit =
    subRow && subRow.daily_recording_limit_sec !== null && subRow.daily_recording_limit_sec !== undefined
      ? Number(subRow.daily_recording_limit_sec)
      : null;
  const dailyLimitSec =
    rawLimit && rawLimit > 0
      ? rawLimit
      : planTier === 'trial'
      ? TRIAL_DAILY_RECORDING_SEC
      : null;

  const monthlyLimitSec = getMonthlyRecordingLimitSecForPlan(planTier);

  const usedSecondsToday = Math.max(0, Math.round(Number(usageDayRow?.used_seconds || 0)));
  const remainingSecondsToday =
    dailyLimitSec !== null ? Math.max(0, dailyLimitSec - usedSecondsToday) : null;

  const usedSecondsThisMonth = Math.max(
    usedSecondsToday,
    Math.round(Number(usageMonthRow?.used_month || 0))
  );
  const remainingSecondsThisMonth =
    monthlyLimitSec !== null ? Math.max(0, monthlyLimitSec - usedSecondsThisMonth) : null;

  const dailyBlocked = dailyLimitSec !== null && usedSecondsToday >= dailyLimitSec;
  const monthlyBlocked = monthlyLimitSec !== null && usedSecondsThisMonth >= monthlyLimitSec;
  const blocked = dailyBlocked || monthlyBlocked;
  const blockedReason = dailyBlocked ? 'daily' : monthlyBlocked ? 'monthly' : null;

  return {
    workspaceId,
    dayKey,
    monthKey,
    planTier,
    isFoundingPromo,
    foundingSlot,
    dailyLimitSec,
    usedSecondsToday,
    remainingSecondsToday,
    monthlyLimitSec,
    usedSecondsThisMonth,
    remainingSecondsThisMonth,
    blockedReason,
    blocked,
    resetsAtIso: getNextQuotaMidnightIso(now),
    resetsMonthAtIso: getNextQuotaMonthStartIso(now),
  };
}

async function consumeWorkspaceRecordingSeconds(
  db: D1Database,
  workspaceId: string,
  rawSecondsDelta: number,
  now = Date.now()
): Promise<{ quota: RecordingQuotaStatus; acceptedSeconds: number; limitExceeded: boolean }> {
  const current = await getWorkspaceRecordingQuota(db, workspaceId, now);
  const delta = Math.max(0, Math.min(7200, Math.round(Number(rawSecondsDelta) || 0)));

  if (delta === 0) {
    return { quota: current, acceptedSeconds: 0, limitExceeded: current.blocked };
  }

  if (current.blocked) {
    return { quota: current, acceptedSeconds: 0, limitExceeded: true };
  }

  // Incremento atómico con tope diario y mensual dentro de la misma sentencia.
  // Evita perder actualizaciones (o pasarse del cupo) cuando dos pestañas o
  // reintentos consumen segundos casi al mismo tiempo.
  const dailyCap =
    typeof current.dailyLimitSec === 'number'
      ? current.dailyLimitSec
      : 9_000_000_000_000;
  const monthlyCap =
    typeof current.monthlyLimitSec === 'number'
      ? current.monthlyLimitSec
      : 9_000_000_000_000;
  const monthPattern = `${current.monthKey}-%`;
  const quotaBatch = await db.batch<Record<string, unknown>>([
    db
      .prepare(
        `INSERT OR IGNORE INTO recording_usage_daily (workspace_id, day_key, used_seconds, updated_at)
         VALUES (?, ?, 0, ?)`
      )
      .bind(workspaceId, current.dayKey, now),
    db
      .prepare(
        `SELECT used_seconds FROM recording_usage_daily WHERE workspace_id = ? AND day_key = ? LIMIT 1`
      )
      .bind(workspaceId, current.dayKey),
    db
      .prepare(
        `UPDATE recording_usage_daily
         SET used_seconds = MAX(
               used_seconds,
               MIN(
                 used_seconds + ?,
                 ?,
                 ? - (
                   SELECT COALESCE(SUM(other.used_seconds), 0)
                   FROM recording_usage_daily other
                   WHERE other.workspace_id = recording_usage_daily.workspace_id
                     AND other.day_key LIKE ?
                 ) + used_seconds
               )
             ),
             updated_at = ?
         WHERE workspace_id = ? AND day_key = ?`
      )
      .bind(
        delta,
        dailyCap,
        monthlyCap,
        monthPattern,
        now,
        workspaceId,
        current.dayKey
      ),
    db
      .prepare(
        `SELECT used_seconds FROM recording_usage_daily WHERE workspace_id = ? AND day_key = ? LIMIT 1`
      )
      .bind(workspaceId, current.dayKey),
  ]);
  const beforeRow = quotaBatch[1]?.results?.[0] as { used_seconds?: number } | undefined;
  const afterRow = quotaBatch[3]?.results?.[0] as { used_seconds?: number } | undefined;
  const secondsBefore = Math.max(0, Math.round(Number(beforeRow?.used_seconds || 0)));
  const secondsAfter = Math.max(secondsBefore, Math.round(Number(afterRow?.used_seconds || 0)));
  const acceptedSeconds = Math.max(0, Math.min(delta, secondsAfter - secondsBefore));

  const updated = await getWorkspaceRecordingQuota(db, workspaceId, now);
  return {
    quota: updated,
    acceptedSeconds,
    limitExceeded: updated.blocked && acceptedSeconds < delta,
  };
}

/**
 * Devuelve segundos previamente reservados cuando Groq no llegó a procesar el
 * audio (error de red, 4xx/5xx). Se usa el mismo day_key de la reserva para no
 * cruzar el cambio de día.
 */
async function refundWorkspaceRecordingSeconds(
  db: D1Database,
  workspaceId: string,
  rawSeconds: number,
  dayKey: string,
  now = Date.now()
): Promise<void> {
  const seconds = Math.max(0, Math.ceil(Number(rawSeconds) || 0));
  if (seconds <= 0) return;
  await db
    .prepare(
      `UPDATE recording_usage_daily
       SET used_seconds = MAX(0, used_seconds - ?), updated_at = ?
       WHERE workspace_id = ? AND day_key = ?`
    )
    .bind(seconds, now, workspaceId, dayKey)
    .run();
}

/**
 * Rechaza un bloque cuando no hay cupo completo para pagarlo. No descuenta nada:
 * si la reserva atómica alcanzó a descontar una parte, se devuelve.
 */
async function rejectInsufficientRecordingQuota(
  db: D1Database,
  workspaceId: string,
  reservation: { quota: RecordingQuotaStatus; acceptedSeconds: number },
  billableSeconds: number,
  reservedAt: number
): Promise<Response> {
  if (reservation.acceptedSeconds > 0) {
    await refundWorkspaceRecordingSeconds(
      db,
      workspaceId,
      reservation.acceptedSeconds,
      getQuotaDayKey(reservedAt),
      Date.now()
    );
  }
  const quota = await getWorkspaceRecordingQuota(db, workspaceId, Date.now());
  if (quota.blocked) {
    return json(buildRecordingQuotaBlockedPayload(quota), 429);
  }
  const candidates = [quota.remainingSecondsToday, quota.remainingSecondsThisMonth].filter(
    (value): value is number => typeof value === 'number'
  );
  const remaining = candidates.length > 0 ? Math.min(...candidates) : billableSeconds;
  return json(
    {
      ok: false,
      code: 'INSUFFICIENT_RECORDING_QUOTA',
      error: `No hay cupo suficiente de grabación para transcribir este bloque: se necesitan ${billableSeconds} s y quedan ${remaining} s.`,
      recordingQuota: quota,
    },
    429
  );
}

async function accrueDelegationCommissionIfEligible(
  db: D1Database,
  input: {
    recipientWorkspaceId: string;
    patientId: string;
    sourceType: 'transaction' | 'treatment_item';
    sourceId: string;
    treatmentConcept: string;
    amount: number;
    currency: string;
    now?: number;
  }
): Promise<{ commission: ReferralCommission; share: PatientShareLink } | null> {
  if (!input.patientId || input.amount <= 0) return null;

  const shareRow = await db
    .prepare(
      `SELECT * FROM patient_shares
       WHERE patient_id = ? AND recipient_workspace_id = ? AND status = 'accepted'
         AND owner_workspace_id != ?
       ORDER BY accepted_at DESC, created_at DESC
       LIMIT 1`
    )
    .bind(input.patientId, input.recipientWorkspaceId, input.recipientWorkspaceId)
    .first<Record<string, unknown>>();

  if (!shareRow) return null;
  const share = mapShareRow(shareRow);

  const existingCommission = await db
    .prepare(
      `SELECT * FROM referral_commissions
       WHERE share_id = ? AND source_type = ? AND source_id = ?
       LIMIT 1`
    )
    .bind(share.id, input.sourceType, input.sourceId)
    .first<Record<string, unknown>>();
  if (existingCommission) {
    return {
      commission: mapReferralCommissionRow(existingCommission),
      share,
    };
  }

  const [settingsRow, patientRow, ownerWsRow, recipientWsRow] = await db.batch<Record<string, unknown>>([
    db
      .prepare(`SELECT currency_display, usd_exchange_rate FROM settings WHERE workspace_id = ? LIMIT 1`)
      .bind(input.recipientWorkspaceId),
    db.prepare(`SELECT full_name FROM patients WHERE id = ? LIMIT 1`).bind(input.patientId),
    db.prepare(`SELECT name FROM workspaces WHERE id = ? LIMIT 1`).bind(share.ownerWorkspaceId),
    db.prepare(`SELECT name FROM workspaces WHERE id = ? LIMIT 1`).bind(input.recipientWorkspaceId),
  ]);

  const s = settingsRow.results[0];
  const configuredRate =
    s && Number(s.usd_exchange_rate) > 0 ? Number(s.usd_exchange_rate) : DEFAULT_USD_EXCHANGE_RATE;
  const workspaceCurrency = (s?.currency_display ? String(s.currency_display) : 'UYU') as CurrencyCode;

  // Calculamos el máximo teórico de esta prestación (sin descontar lo ya
  // acreditado). El tope real de USD 100 y el acumulado se aplican de forma
  // atómica en SQL, dentro del mismo batch, para que dos cobros concurrentes
  // no se pisen ni superen el límite.
  const calc = calculateDelegationCommissionUsd({
    amount: input.amount,
    currency: input.currency || workspaceCurrency,
    configuredUsdRate: configuredRate,
    workspaceCurrency,
    commissionPct: DEFAULT_REFERRAL_COMMISSION_PCT,
    commissionCapUsd: DEFAULT_REFERRAL_COMMISSION_CAP_USD,
    alreadyEarnedUsd: 0,
  });

  if (calc.commissionUsd <= 0) {
    return null;
  }

  const now = input.now ?? Date.now();
  const commId = generateRecordId('comm');
  const patientName = String(patientRow.results[0]?.full_name || share.patientNameSnapshot || 'Paciente');
  const ownerName = share.ownerName || String(ownerWsRow.results[0]?.name || 'Colega derivante');
  const recipientName = share.recipientName || String(recipientWsRow.results[0]?.name || 'Clínica tratante');

  const insertCommissionStmt = db
    .prepare(
      `INSERT INTO referral_commissions (
         id, share_id, patient_id, patient_name, owner_workspace_id, owner_name,
         recipient_workspace_id, recipient_name, source_type, source_id, treatment_concept,
         original_amount, original_currency, exchange_rate_used, usd_amount,
         commission_pct, commission_usd, status, created_at
       )
       SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?,
              MIN(?, MAX(0, ? - commission_earned_usd)), 'accrued', ?
       FROM patient_shares
       WHERE id = ? AND commission_earned_usd < ?`
    )
    .bind(
      commId,
      share.id,
      input.patientId,
      patientName,
      share.ownerWorkspaceId,
      ownerName,
      input.recipientWorkspaceId,
      recipientName,
      input.sourceType,
      input.sourceId,
      input.treatmentConcept,
      input.amount,
      input.currency || 'UYU',
      calc.exchangeRateUsed,
      calc.usdAmount,
      DEFAULT_REFERRAL_COMMISSION_PCT,
      calc.commissionUsd,
      DEFAULT_REFERRAL_COMMISSION_CAP_USD,
      now,
      share.id,
      DEFAULT_REFERRAL_COMMISSION_CAP_USD
    );

  const updateShareStmt = db
    .prepare(
      `UPDATE patient_shares
       SET commission_earned_usd = MIN(?, commission_earned_usd + ?),
           updated_at = ?
       WHERE id = ?`
    )
    .bind(
      DEFAULT_REFERRAL_COMMISSION_CAP_USD,
      calc.commissionUsd,
      now,
      share.id
    );

  try {
    await db.batch([insertCommissionStmt, updateShareStmt]);
  } catch (err) {
    if (!isUniqueConstraintError(err)) throw err;
  }

  const [commRow, updatedShareRow] = await db.batch<Record<string, unknown>>([
    db
      .prepare(
        `SELECT * FROM referral_commissions
         WHERE share_id = ? AND source_type = ? AND source_id = ?
         LIMIT 1`
      )
      .bind(share.id, input.sourceType, input.sourceId),
    db.prepare(`SELECT * FROM patient_shares WHERE id = ?`).bind(share.id),
  ]);

  const storedCommission = commRow.results[0];
  if (!storedCommission) {
    return null;
  }
  return {
    commission: mapReferralCommissionRow(storedCommission),
    share: updatedShareRow.results[0] ? mapShareRow(updatedShareRow.results[0]) : share,
  };
}

async function handleHealth(env: WorkerEnv): Promise<Response> {
  let databaseReady = false;
  try {
    await ensureDatabaseReady(env.DB);
    await env.DB.prepare('SELECT 1 AS ok').first();
    databaseReady = true;
  } catch {
    databaseReady = false;
  }

  return json({
    ok: databaseReady,
    status: databaseReady ? 'ok' : 'degraded',
    service: 'odontohelper-cloudflare',
    databaseReady,
    groqProxyConfigured: Boolean(env.GROQ_API_KEY && env.GROQ_API_KEY.trim().length > 0),
    timestamp: new Date().toISOString(),
  });
}

async function handleGroqTranscribe(request: Request, env: WorkerEnv): Promise<Response> {
  const apiKey = env.GROQ_API_KEY?.trim();

  // La autenticación es obligatoria (también en GET): la cuota de grabación se
  // descuenta por consultorio y no debe poder usar Groq un anónimo.
  const auth = await resolveAuth(request, env.DB);
  if (!auth) {
    return errorJson('Debés iniciar sesión para usar la transcripción en la nube.', 401);
  }

  if (request.method === 'GET') {
    if (!apiKey) {
      return errorJson('La transcripción en la nube aún no está configurada en el servidor.', 503);
    }
    try {
      const checkRes = await fetch(GROQ_MODELS_URL, {
        headers: { Authorization: `Bearer ${apiKey}` },
      });
      if (!checkRes.ok) {
        return errorJson(`Groq respondió con estado ${checkRes.status}.`, 502);
      }
      const data = (await checkRes.json().catch(() => null)) as {
        data?: Array<{ id?: string }>;
      } | null;
      const models = (data?.data || [])
        .map((m) => m.id)
        .filter((id): id is string => Boolean(id && id.toLowerCase().includes('whisper')));
      return json({ ok: true, message: 'Conexión con la nube verificada.', models });
    } catch {
      return errorJson('No se pudo verificar la conexión con Groq.', 502);
    }
  }

  if (request.method !== 'POST') {
    return errorJson('Método no permitido.', 405);
  }

  if (!apiKey) {
    return errorJson('La transcripción en la nube aún no está configurada en el servidor.', 503);
  }

  const contentLength = Number(request.headers.get('content-length') || '0');
  if (contentLength > MAX_GROQ_UPLOAD_BYTES) {
    return errorJson('El archivo de audio supera el límite permitido para un bloque.', 413);
  }

  let incomingForm: FormData;
  try {
    incomingForm = await request.formData();
  } catch {
    return errorJson('Se esperaba un formulario multipart válido con el archivo de audio.', 400);
  }

  const file = incomingForm.get('file');
  if (!file || typeof file === 'string') {
    return errorJson('Falta el archivo de audio en el campo "file".', 400);
  }

  const actualFileSize = typeof (file as File).size === 'number' ? (file as File).size : 0;
  if (actualFileSize > MAX_GROQ_UPLOAD_BYTES) {
    return errorJson('El archivo de audio supera el límite permitido para un bloque.', 413);
  }

  let wavDurationSec: number | null = null;
  try {
    const info = parseWavAudioInfo(new Uint8Array(await (file as File).arrayBuffer()));
    wavDurationSec = info?.durationSeconds ?? null;
  } catch {
    wavDurationSec = null;
  }
  if (wavDurationSec === null) {
    return errorJson('El archivo de audio debe ser un WAV PCM válido.', 400);
  }
  if (wavDurationSec > GROQ_PROXY_MAX_AUDIO_SECONDS) {
    return errorJson('El bloque de audio supera la duración máxima permitida.', 413);
  }

  // La cuota se descuenta acá, con la duración real del WAV enviado a Groq, y
  // no en el navegador: así un cliente no puede saltarse el tope llamando al
  // proxy directamente. Groq factura un mínimo de 10 s por request.
  const billableSeconds = Math.max(GROQ_PROXY_MIN_BILLED_SECONDS, Math.ceil(wavDurationSec));
  const reservedAt = Date.now();
  const reservation = await consumeWorkspaceRecordingSeconds(
    env.DB,
    auth.workspaceId,
    billableSeconds,
    reservedAt
  );
  if (reservation.acceptedSeconds < billableSeconds) {
    return rejectInsufficientRecordingQuota(
      env.DB,
      auth.workspaceId,
      reservation,
      billableSeconds,
      reservedAt
    );
  }
  const refundReservation = async (): Promise<void> => {
    try {
      await refundWorkspaceRecordingSeconds(
        env.DB,
        auth.workspaceId,
        billableSeconds,
        getQuotaDayKey(reservedAt),
        Date.now()
      );
    } catch (err) {
      console.error('No se pudo devolver la cuota de grabación tras fallo de Groq', err);
    }
  };

  const requestedModel = String(incomingForm.get('model') || 'whisper-large-v3-turbo');
  const model = ALLOWED_GROQ_MODELS.has(requestedModel)
    ? requestedModel
    : 'whisper-large-v3-turbo';
  const language = String(incomingForm.get('language') || 'es').slice(0, 12);
  const prompt = incomingForm.get('prompt');

  const forwardForm = new FormData();
  forwardForm.append('file', file, (file as File).name || 'consulta.wav');
  forwardForm.append('model', model);
  forwardForm.append('language', language);
  forwardForm.append('response_format', 'verbose_json');
  forwardForm.append('temperature', '0');
  if (typeof prompt === 'string' && prompt.trim()) {
    const safePrompt = clampGroqPrompt(prompt);
    if (safePrompt) {
      forwardForm.append('prompt', safePrompt);
    }
  }

  let upstreamRes: Response;
  try {
    upstreamRes = await fetch(GROQ_TRANSCRIPTION_URL, {
      method: 'POST',
      headers: { Authorization: `Bearer ${apiKey}` },
      body: forwardForm,
    });
  } catch {
    await refundReservation();
    return errorJson('Error de red al comunicarse con Groq.', 502);
  }

  if (!upstreamRes.ok) {
    // Groq rechazó el bloque (rate limit, error interno, etc.): no se cobra cupo.
    await refundReservation();
  }

  const buildProxyHeaders = (upstream: Response): Headers => {
    const headers = new Headers();
    headers.set(
      'Content-Type',
      upstream.headers.get('content-type') || 'application/json; charset=utf-8'
    );
    headers.set('Cache-Control', 'no-store');
    for (const h of [
      'retry-after',
      'x-ratelimit-limit-audio-seconds',
      'x-ratelimit-remaining-audio-seconds',
      'x-ratelimit-limit-requests',
      'x-ratelimit-remaining-requests',
    ]) {
      const val = upstream.headers.get(h);
      if (val) headers.set(h, val);
    }
    return headers;
  };

  return new Response(upstreamRes.body, {
    status: upstreamRes.status,
    headers: buildProxyHeaders(upstreamRes),
  });
}

async function handleBootstrap(db: D1Database, auth: AuthenticatedContext): Promise<Response> {
  const wsId = auth.workspaceId;
  const bundle = await loadUserWorkspaceBundle(db, auth.userId, wsId);

  const [
    settingsRes,
    glossaryRes,
    ownPatientsRes,
    providersRes,
    appointmentsRes,
    sessionsRes,
    activityRes,
    professionalsRes,
    evolutionsRes,
    odontogramsRes,
    periodontogramsRes,
    plansRes,
    transactionsRes,
    labOrdersRes,
    sharesRes,
    subscriptionRes,
    transfersRes,
    catalogRes,
    commissionsRes,
  ] = await db.batch<Record<string, unknown>>([
    db.prepare(`SELECT * FROM settings WHERE workspace_id = ? LIMIT 1`).bind(wsId),
    db.prepare(`SELECT * FROM glossary_entries WHERE workspace_id = ? ORDER BY created_at ASC`).bind(wsId),
    db
      .prepare(`SELECT * FROM patients WHERE workspace_id = ? AND deleted_at IS NULL ORDER BY created_at DESC`)
      .bind(wsId),
    db
      .prepare(`SELECT * FROM providers WHERE workspace_id = ? AND deleted_at IS NULL ORDER BY name ASC`)
      .bind(wsId),
    db
      .prepare(`SELECT * FROM appointments WHERE workspace_id = ? AND deleted_at IS NULL ORDER BY date ASC, start_time ASC`)
      .bind(wsId),
    db
      .prepare(`SELECT * FROM sessions WHERE workspace_id = ? AND deleted_at IS NULL ORDER BY created_at DESC`)
      .bind(wsId),
    db
      .prepare(`SELECT * FROM activity_logs WHERE workspace_id = ? ORDER BY created_at DESC LIMIT 200`)
      .bind(wsId),
    db
      .prepare(`SELECT * FROM clinic_professionals WHERE workspace_id = ? AND deleted_at IS NULL ORDER BY created_at ASC`)
      .bind(wsId),
    db
      .prepare(
        `SELECT * FROM clinical_evolutions
         WHERE deleted_at IS NULL
           AND (
             workspace_id = ?
             OR patient_id IN (SELECT id FROM patients WHERE workspace_id = ? AND deleted_at IS NULL)
           )
         ORDER BY date DESC, created_at DESC`
      )
      .bind(wsId, wsId),
    db
      .prepare(
        `SELECT * FROM odontograms
         WHERE deleted_at IS NULL
           AND (
             workspace_id = ?
             OR patient_id IN (SELECT id FROM patients WHERE workspace_id = ? AND deleted_at IS NULL)
           )
         ORDER BY updated_at DESC`
      )
      .bind(wsId, wsId),
    db
      .prepare(
        `SELECT * FROM periodontograms
         WHERE deleted_at IS NULL
           AND (
             workspace_id = ?
             OR patient_id IN (SELECT id FROM patients WHERE workspace_id = ? AND deleted_at IS NULL)
           )
         ORDER BY updated_at DESC`
      )
      .bind(wsId, wsId),
    db
      .prepare(`SELECT * FROM treatment_plans WHERE workspace_id = ? AND deleted_at IS NULL ORDER BY updated_at DESC`)
      .bind(wsId),
    db
      .prepare(`SELECT * FROM financial_transactions WHERE workspace_id = ? AND deleted_at IS NULL ORDER BY date DESC, created_at DESC`)
      .bind(wsId),
    db
      .prepare(`SELECT * FROM lab_orders WHERE workspace_id = ? AND deleted_at IS NULL ORDER BY updated_at DESC`)
      .bind(wsId),
    db
      .prepare(
        `SELECT * FROM patient_shares
         WHERE owner_workspace_id = ? OR recipient_workspace_id = ?
         ORDER BY created_at DESC`
      )
      .bind(wsId, wsId),
    db.prepare(`SELECT * FROM workspace_subscriptions WHERE workspace_id = ? LIMIT 1`).bind(wsId),
    db
      .prepare(`SELECT * FROM subscription_transfer_requests WHERE workspace_id = ? ORDER BY created_at DESC`)
      .bind(wsId),
    db
      .prepare(`SELECT * FROM treatment_catalog WHERE workspace_id = ? AND deleted_at IS NULL ORDER BY name ASC`)
      .bind(wsId),
    db
      .prepare(
        `SELECT * FROM referral_commissions
         WHERE owner_workspace_id = ? OR recipient_workspace_id = ?
         ORDER BY created_at DESC`
      )
      .bind(wsId, wsId),
  ]);

  const recordingQuota = await getWorkspaceRecordingQuota(db, wsId);

  const patientShares = sharesRes.results.map(mapShareRow);
  const acceptedIncomingShares = patientShares.filter(
    (s) => s.status === 'accepted' && s.recipientWorkspaceId === wsId && s.ownerWorkspaceId !== wsId
  );

  const ownPatients = ownPatientsRes.results.map(mapPatientRow);
  const ownPatientIds = new Set(ownPatients.map((p) => p.id));

  let sharedPatients: ReturnType<typeof mapPatientRow>[] = [];
  let sharedEvolutions: ReturnType<typeof mapEvolutionRow>[] = [];
  let sharedOdontograms: ReturnType<typeof mapOdontogramRow>[] = [];
  let sharedPeriodontograms: ReturnType<typeof mapPeriodontogramRow>[] = [];

  const incomingPatientIds = Array.from(
    new Set(acceptedIncomingShares.map((s) => s.patientId).filter((id) => !ownPatientIds.has(id)))
  );

  if (incomingPatientIds.length > 0) {
    for (let i = 0; i < incomingPatientIds.length; i += 50) {
      const chunk = incomingPatientIds.slice(i, i + 50);
      const placeholders = chunk.map(() => '?').join(', ');
      const [spRes, seRes, soRes, speRes] = await db.batch<Record<string, unknown>>([
        db
          .prepare(`SELECT * FROM patients WHERE id IN (${placeholders}) AND deleted_at IS NULL`)
          .bind(...chunk),
        db
          .prepare(
            `SELECT * FROM clinical_evolutions
             WHERE patient_id IN (${placeholders})
               AND deleted_at IS NULL
               AND EXISTS (SELECT 1 FROM patients p WHERE p.id = clinical_evolutions.patient_id AND p.deleted_at IS NULL)
             ORDER BY date DESC, created_at DESC`
          )
          .bind(...chunk),
        db
          .prepare(
            `SELECT * FROM odontograms
             WHERE patient_id IN (${placeholders})
               AND deleted_at IS NULL
               AND EXISTS (SELECT 1 FROM patients p WHERE p.id = odontograms.patient_id AND p.deleted_at IS NULL)
             ORDER BY updated_at DESC`
          )
          .bind(...chunk),
        db
          .prepare(
            `SELECT * FROM periodontograms
             WHERE patient_id IN (${placeholders})
               AND deleted_at IS NULL
               AND EXISTS (SELECT 1 FROM patients p WHERE p.id = periodontograms.patient_id AND p.deleted_at IS NULL)
             ORDER BY updated_at DESC`
          )
          .bind(...chunk),
      ]);
      sharedPatients.push(...spRes.results.map(mapPatientRow));
      sharedEvolutions.push(...seRes.results.map(mapEvolutionRow));
      sharedOdontograms.push(...soRes.results.map(mapOdontogramRow));
      sharedPeriodontograms.push(...speRes.results.map(mapPeriodontogramRow));
    }
  }

  const dedupeById = <T extends { id: string }>(arr: T[]): T[] => {
    const seen = new Set<string>();
    const out: T[] = [];
    for (const item of arr) {
      if (!seen.has(item.id)) {
        seen.add(item.id);
        out.push(item);
      }
    }
    return out;
  };

  return json({
    ok: true,
    user: bundle.user,
    workspace: bundle.workspace,
    profile: bundle.profile,
    settings: settingsRes.results[0]
      ? mapSettingsRow(settingsRes.results[0])
      : {
          id: wsId,
          workspaceId: wsId,
          noiseSuppression: true,
          requireConsent: true,
          autoTranscribeOnStop: true,
          transcriptionMode: 'dental',
          theme: 'system',
          currency: 'UYU',
          showCurrencyCode: false,
          usdExchangeRate: DEFAULT_USD_EXCHANGE_RATE,
          updatedAt: Date.now(),
        },
    glossary: glossaryRes.results.map(mapGlossaryRow),
    patients: dedupeById([...ownPatients, ...sharedPatients]),
    providers: providersRes.results.map(mapProviderRow),
    appointments: appointmentsRes.results.map(mapAppointmentRow),
    sessions: sessionsRes.results.map(mapSessionRow),
    activityLog: activityRes.results.map(mapActivityLogRow),
    professionals: professionalsRes.results.map(mapProfessionalRow),
    clinicalEvolutions: dedupeById([...evolutionsRes.results.map(mapEvolutionRow), ...sharedEvolutions]),
    odontograms: dedupeById([...odontogramsRes.results.map(mapOdontogramRow), ...sharedOdontograms]),
    periodontograms: dedupeById([
      ...periodontogramsRes.results.map(mapPeriodontogramRow),
      ...sharedPeriodontograms,
    ]),
    treatmentPlans: plansRes.results.map(mapTreatmentPlanRow),
    financialTransactions: transactionsRes.results.map(mapTransactionRow),
    labOrders: labOrdersRes.results.map(mapLabOrderRow),
    patientShares,
    subscription: subscriptionRes.results[0]
      ? mapSubscriptionRow(subscriptionRes.results[0])
      : null,
    transferRequests: transfersRes.results.map(mapTransferRequestRow),
    treatmentCatalog: catalogRes.results.map(mapTreatmentCatalogRow),
    referralCommissions: commissionsRes.results.map(mapReferralCommissionRow),
    recordingQuota,
  });
}

async function handleSoftDeleteById(
  db: D1Database,
  table: string,
  workspaceId: string,
  id: string
): Promise<Response> {
  const now = Date.now();
  await db
    .prepare(`UPDATE ${table} SET deleted_at = ?, updated_at = ? WHERE id = ? AND workspace_id = ?`)
    .bind(now, now, id, workspaceId)
    .run();
  return json({ ok: true });
}

/**
 * Borra los archivos clínicos propios de un consultorio para los pacientes
 * indicados: filas en D1 y objetos (contenido + miniatura) en R2. Se usa al
 * eliminar pacientes para no dejar datos huérfanos consumiendo cuota.
 */
async function purgePatientFilesForPatients(
  env: WorkerEnv,
  _workspaceId: string,
  patientIds: string[]
): Promise<number> {
  const uniqueIds = Array.from(new Set(patientIds.filter(Boolean)));
  if (uniqueIds.length === 0) return 0;
  // Se purgan los archivos de todas las sedes vinculadas al paciente (incluye
  // los subidos por colegas derivados) y se trocea el IN para respetar el
  // límite de parámetros de D1.
  const rows: Array<{ id: string; r2_key: string | null; thumb_key: string | null }> = [];
  for (let i = 0; i < uniqueIds.length; i += 80) {
    const chunk = uniqueIds.slice(i, i + 80);
    const placeholders = chunk.map(() => '?').join(', ');
    const found = await env.DB
      .prepare(
        `SELECT id, r2_key, thumb_key FROM patient_files
         WHERE patient_id IN (${placeholders})`
      )
      .bind(...chunk)
      .all<{ id: string; r2_key: string | null; thumb_key: string | null }>();
    if (found.results.length > 0) {
      await env.DB
        .prepare(`DELETE FROM patient_files WHERE patient_id IN (${placeholders})`)
        .bind(...chunk)
        .run();
      rows.push(...found.results);
    }
  }
  if (env.FILES_BUCKET) {
    for (const row of rows) {
      if (row.r2_key) await env.FILES_BUCKET.delete(row.r2_key).catch(() => undefined);
      if (row.thumb_key) await env.FILES_BUCKET.delete(row.thumb_key).catch(() => undefined);
    }
  }
  return rows.length;
}

/**
 * Reconciliación de objetos huérfanos en R2: elimina contenido/miniaturas que
 * no tienen fila en D1 (por ejemplo si una subida falló entre el PUT a R2 y el
 * INSERT en D1). Solo toca objetos con más antigüedad que la ventana de gracia
 * para no competir con subidas en curso. Devuelve la cantidad eliminada.
 */
export async function reconcileOrphanedPatientFiles(
  env: WorkerEnv,
  options: { graceMs?: number; maxObjects?: number } = {}
): Promise<number> {
  const bucket = env.FILES_BUCKET;
  if (!bucket || typeof bucket.list !== 'function') return 0;
  const graceMs = Math.max(0, options.graceMs ?? 60 * 60 * 1000);
  const maxObjects = Math.max(1, options.maxObjects ?? 5000);
  const cutoff = Date.now() - graceMs;
  let deleted = 0;
  let scanned = 0;
  let cursor: string | undefined;
  do {
    const page = await bucket.list({ limit: 1000, cursor });
    const pageObjects = page.objects || [];
    if (pageObjects.length === 0) break;
    // D1 limita la cantidad de parámetros enlazados por consulta: agrupamos.
    const liveKeys = new Set<string>();
    for (let i = 0; i < pageObjects.length; i += 40) {
      const chunk = pageObjects.slice(i, i + 40).map((o) => o.key);
      const placeholders = chunk.map(() => '?').join(', ');
      const referenced = await env.DB
        .prepare(
          `SELECT r2_key, thumb_key FROM patient_files
           WHERE r2_key IN (${placeholders}) OR thumb_key IN (${placeholders})`
        )
        .bind(...chunk, ...chunk)
        .all<{ r2_key: string | null; thumb_key: string | null }>();
      for (const row of referenced.results) {
        if (row.r2_key) liveKeys.add(row.r2_key);
        if (row.thumb_key) liveKeys.add(row.thumb_key);
      }
    }
    for (const obj of pageObjects) {
      scanned += 1;
      if (scanned > maxObjects) break;
      if (liveKeys.has(obj.key)) continue;
      if (graceMs > 0 && obj.uploaded && obj.uploaded.getTime() > cutoff) continue;
      await bucket.delete(obj.key).catch(() => undefined);
      deleted += 1;
    }
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor && scanned < maxObjects);
  return deleted;
}

/** Estado de la ventana de límite de frecuencia para exportaciones. */
interface ExportRateLimitState {
  allowed: boolean;
  limit: number;
  remaining: number;
  resetAt: number;
  retryAfterSeconds: number;
}

function exportRateLimitHeaders(state: ExportRateLimitState): Record<string, string> {
  return {
    'X-RateLimit-Limit': String(state.limit),
    'X-RateLimit-Remaining': String(state.remaining),
    'X-RateLimit-Reset': String(Math.ceil(state.resetAt / 1000)),
  };
}

function exportRateLimitResponse(
  state: ExportRateLimitState,
  code: string,
  message: string
): Response {
  return json(
    {
      ok: false,
      code,
      error: message,
      retryAfterSeconds: state.retryAfterSeconds,
    },
    429,
    {
      'Retry-After': String(state.retryAfterSeconds),
      ...exportRateLimitHeaders(state),
    }
  );
}

/**
 * Consume un cupo de la ventana fija por consultorio/acción.
 * El UPSERT es atómico y la lectura posterior se hace en el mismo batch.
 */
async function consumeExportRateLimit(
  db: D1Database,
  workspaceId: string,
  action: string,
  maxRequests: number,
  windowMs: number,
  now = Date.now()
): Promise<ExportRateLimitState> {
  const results = await db.batch<Record<string, unknown>>([
    db
      .prepare(
        `INSERT INTO export_rate_limits (workspace_id, action, window_start, request_count, updated_at)
         VALUES (?, ?, ?, 1, ?)
         ON CONFLICT(workspace_id, action) DO UPDATE SET
           request_count = CASE
             WHEN excluded.window_start - export_rate_limits.window_start >= ? THEN 1
             ELSE export_rate_limits.request_count + 1
           END,
           window_start = CASE
             WHEN excluded.window_start - export_rate_limits.window_start >= ? THEN excluded.window_start
             ELSE export_rate_limits.window_start
           END,
           updated_at = excluded.updated_at`
      )
      .bind(workspaceId, action, now, now, windowMs, windowMs),
    db
      .prepare(
        `SELECT window_start, request_count
         FROM export_rate_limits
         WHERE workspace_id = ? AND action = ?`
      )
      .bind(workspaceId, action),
  ]);
  const row = results[1]?.results[0] as
    | { window_start?: number; request_count?: number }
    | undefined;
  const windowStart = Number(row?.window_start ?? now);
  const requestCount = Number(row?.request_count ?? 1);
  const resetAt = windowStart + windowMs;
  const allowed = requestCount <= maxRequests;
  return {
    allowed,
    limit: maxRequests,
    remaining: Math.max(0, maxRequests - requestCount),
    resetAt,
    retryAfterSeconds: allowed ? 0 : Math.max(1, Math.ceil((resetAt - now) / 1000)),
  };
}

function getClientIpForRateLimit(request: Request): string {
  const cfIp = request.headers.get('cf-connecting-ip');
  if (cfIp && cfIp.trim()) return cfIp.trim();
  const forwarded = request.headers.get('x-forwarded-for');
  if (forwarded) {
    const first = forwarded.split(',')[0]?.trim();
    if (first) return first;
  }
  return 'unknown';
}

/**
 * Límite de intentos por IP para endpoints públicos de autenticación
 * (fuerza bruta de contraseñas y creación masiva de cuentas demo/registro).
 * Reutiliza export_rate_limits con una clave de workspace sintética.
 */
async function enforceAuthRateLimit(
  db: D1Database,
  request: Request,
  action: string,
  maxRequests: number,
  windowMs: number,
  message: string
): Promise<Response | null> {
  const key = `auth-ip:${getClientIpForRateLimit(request)}`;
  const state = await consumeExportRateLimit(db, key, action, maxRequests, windowMs);
  if (state.allowed) return null;
  return exportRateLimitResponse(state, 'AUTH_RATE_LIMITED', message);
}

/**
 * Versión barata de las transcripciones del consultorio. Se calcula con un
 * agregado (sin leer el texto de los segmentos) para responder ETag/304.
 */
async function getWorkspaceTranscriptsEtag(
  db: D1Database,
  workspaceId: string
): Promise<{ etag: string; count: number; maxUpdatedAt: number }> {
  const row = await db
    .prepare(
      `SELECT COUNT(*) AS segment_count, COALESCE(MAX(ts.updated_at), 0) AS max_updated_at
       FROM transcript_segments ts
       INNER JOIN sessions s ON s.id = ts.session_id
       WHERE ts.workspace_id = ? AND s.workspace_id = ? AND s.deleted_at IS NULL`
    )
    .bind(workspaceId, workspaceId)
    .first<{ segment_count: number; max_updated_at: number }>();
  const count = Number(row?.segment_count ?? 0);
  const maxUpdatedAt = Number(row?.max_updated_at ?? 0);
  return { etag: `W/"ts-${count}-${maxUpdatedAt}"`, count, maxUpdatedAt };
}

function ifNoneMatchIncludes(header: string | null, etag: string): boolean {
  if (!header) return false;
  const normalize = (value: string) => value.trim().replace(/^W\//, '');
  const target = normalize(etag);
  return header.split(',').some((part) => {
    const candidate = part.trim();
    return candidate === '*' || normalize(candidate) === target;
  });
}

const WRITE_PATHS_ALLOWED_WHEN_EXPIRED = new Set([
  '/api/auth/login',
  '/api/auth/register',
  '/api/auth/demo',
  '/api/auth/logout',
  '/api/auth/change-password',
  '/api/auth/forgot-password',
  '/api/auth/password-reset',
  '/api/admin/invitations',
  // Permite informar la transferencia y reactivar el plan.
  '/api/subscriptions/transfer',
  // Desconectar Google Calendar siempre debe estar disponible.
  '/api/calendar/google/disconnect',
]);

async function getWorkspaceSubscriptionAccess(
  db: D1Database,
  workspaceId: string,
  now = Date.now()
): Promise<{
  subscription: ReturnType<typeof mapSubscriptionRow>;
  evaluation: ReturnType<typeof evaluateSubscriptionStatus>;
} | null> {
  const row = await db
    .prepare(`SELECT * FROM workspace_subscriptions WHERE workspace_id = ? LIMIT 1`)
    .bind(workspaceId)
    .first<Record<string, unknown>>();
  if (!row) return null;
  const subscription = mapSubscriptionRow(row);
  return { subscription, evaluation: evaluateSubscriptionStatus(subscription, now) };
}

export async function handleWorkerRequest(request: Request, env: WorkerEnv): Promise<Response> {
  const url = new URL(request.url);
  const path = url.pathname.replace(/\/+$/, '') || '/';
  const method = request.method.toUpperCase();

  // Rutas con escapes porcentuales inválidos (p. ej. /api/patients/%E0%A4%A):
  // los handlers decodifican segmentos con decodeURIComponent. Se responde 400
  // en vez de dejar escapar un URIError como 500.
  try {
    decodeURIComponent(path);
  } catch {
    return errorJson('Ruta inválida.', 400);
  }

  if (method === 'OPTIONS') {
    return new Response(null, { status: 204 });
  }

  // Public health check
  if (path === '/api/health') {
    return handleHealth(env);
  }

  // Ensure schema & clean seed exist
  await ensureDatabaseReady(env.DB);

  // Suscripción vencida = solo lectura: se permiten GET/HEAD (consultar y exportar)
  // y las rutas de auth/renovación. El resto de las escrituras se rechaza sin tocar D1.
  if (method !== 'GET' && method !== 'HEAD' && !WRITE_PATHS_ALLOWED_WHEN_EXPIRED.has(path)) {
    const gateAuth = await resolveAuth(request, env.DB);
    if (gateAuth) {
      const access = await getWorkspaceSubscriptionAccess(env.DB, gateAuth.workspaceId);
      if (access?.evaluation.readOnly) {
        return json(
          {
            ok: false,
            code: 'SUBSCRIPTION_EXPIRED',
            error:
              'Tu suscripción venció. La cuenta quedó en modo solo lectura: podés consultar y exportar tus datos, y renovar por transferencia desde Configuración.',
            subscription: access.subscription,
            subscriptionStatus: {
              isExpired: true,
              expiresAt: access.evaluation.expiresAt,
              alertLevel: access.evaluation.alertLevel,
              remainingLabel: access.evaluation.remainingLabel,
            },
          },
          403
        );
      }
    }
  }

  // Public token-authenticated ICS calendar feed
  if (path === '/api/agenda-feed.ics' && method === 'GET') {
    const token = url.searchParams.get('token')?.trim() || '';
    if (!isValidCalendarFeedToken(token)) {
      return new Response('Invalid feed token', { status: 400 });
    }
    const settingRow = await env.DB
      .prepare(`SELECT workspace_id FROM settings WHERE calendar_feed_token = ? LIMIT 1`)
      .bind(token)
      .first<{ workspace_id: string }>();
    if (!settingRow) {
      return new Response('Calendar feed not found', { status: 404 });
    }
    const [wsRow, apptsRes] = await env.DB.batch<Record<string, unknown>>([
      env.DB.prepare(`SELECT name FROM workspaces WHERE id = ? LIMIT 1`).bind(settingRow.workspace_id),
      env.DB
        .prepare(
          `SELECT * FROM appointments WHERE workspace_id = ? AND deleted_at IS NULL ORDER BY date ASC, start_time ASC`
        )
        .bind(settingRow.workspace_id),
    ]);
    const clinicName = String(wsRow.results[0]?.name || 'OdontoHelper');
    const ics = buildWorkspaceCalendarFeedIcs(apptsRes.results.map(mapAppointmentRow), clinicName);
    return new Response(ics, {
      status: 200,
      headers: {
        'Content-Type': 'text/calendar; charset=utf-8',
        'Content-Disposition': 'inline; filename="odontohelper-agenda.ics"',
        'Cache-Control': 'no-cache, max-age=0',
      },
    });
  }

  // Google Calendar OAuth callback (público: valida el state de un solo uso en D1)
  if (path === GOOGLE_CALENDAR_CALLBACK_PATH && method === 'GET') {
    const origin = url.origin;
    const htmlResponse = (
      ok: boolean,
      message: string,
      extraHeaders: Record<string, string> = {}
    ) =>
      new Response(buildGoogleCalendarCallbackHtml({ ok, message, siteOrigin: origin }), {
        status: 200,
        headers: {
          'Content-Type': 'text/html; charset=utf-8',
          'Cache-Control': 'no-store',
          ...extraHeaders,
        },
      });

    const oauthError = url.searchParams.get('error');
    if (oauthError) {
      const denied = oauthError === 'access_denied';
      return htmlResponse(
        false,
        denied
          ? 'Cancelaste el acceso a Google Calendar. Podés volver a intentar cuando quieras.'
          : 'Google no completó la autorización. Volvé a intentar.'
      );
    }

    const state = url.searchParams.get('state')?.trim() || '';
    const code = url.searchParams.get('code')?.trim() || '';
    if (!state || state.length > 256 || !code) {
      return htmlResponse(false, 'La respuesta de Google está incompleta. Volvé a intentar.');
    }

    const stateCookie = parseCookies(request.headers.get('cookie'))[GOOGLE_OAUTH_STATE_COOKIE] || '';
    const stateHash = await sha256Hex(state);
    if (!stateCookie || (await sha256Hex(stateCookie)) !== stateHash) {
      return htmlResponse(
        false,
        'La solicitud de conexión no corresponde a este navegador. Iniciá la conexión nuevamente desde OdontoHelper.'
      );
    }
    const clearStateCookieHeader = {
      'Set-Cookie': buildGoogleOAuthStateCookie(request, '', 0),
    };
    const now = Date.now();
    const stateRow = await env.DB
      .prepare(
        `SELECT user_id, workspace_id, code_verifier, redirect_uri, expires_at, used_at
         FROM google_oauth_states WHERE state_hash = ? LIMIT 1`
      )
      .bind(stateHash)
      .first<{
        user_id: string;
        workspace_id: string;
        code_verifier: string;
        redirect_uri: string;
        expires_at: number;
        used_at: number | null;
      }>();
    if (!stateRow || stateRow.used_at || Number(stateRow.expires_at) < now) {
      return htmlResponse(
        false,
        'La solicitud de conexión venció o ya fue utilizada. Volvé a intentar desde OdontoHelper.',
        clearStateCookieHeader
      );
    }

    const claim = await env.DB
      .prepare(`UPDATE google_oauth_states SET used_at = ? WHERE state_hash = ? AND used_at IS NULL`)
      .bind(now, stateHash)
      .run();
    if (Number(claim.meta?.changes || 0) !== 1) {
      return htmlResponse(
        false,
        'La solicitud de conexión ya fue utilizada. Volvé a intentar desde OdontoHelper.',
        clearStateCookieHeader
      );
    }

    const googleConfig = resolveGoogleOAuthConfig(env);
    if (!googleConfig) {
      return htmlResponse(
        false,
        'La configuración de Google Calendar no está disponible en el servidor.'
      );
    }

    const exchanged = await exchangeGoogleAuthCode({
      clientId: googleConfig.clientId,
      clientSecret: googleConfig.clientSecret,
      code,
      redirectUri: stateRow.redirect_uri,
      codeVerifier: stateRow.code_verifier,
    });
    if (!exchanged.ok) {
      return htmlResponse(false, exchanged.error, clearStateCookieHeader);
    }

    const googleEmail =
      readEmailFromIdToken(exchanged.idToken) || (await fetchGoogleUserEmail(exchanged.accessToken));
    const encryptedRefreshToken = await encryptGoogleRefreshToken(
      exchanged.refreshToken,
      googleConfig.tokenKey
    );
    const connectedAt = Date.now();
    await env.DB
      .prepare(
        `INSERT INTO google_calendar_connections
           (id, workspace_id, user_id, google_email, refresh_token_cipher, scopes, connected_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(workspace_id, user_id) DO UPDATE SET
           google_email = excluded.google_email,
           refresh_token_cipher = excluded.refresh_token_cipher,
           scopes = excluded.scopes,
           connected_at = excluded.connected_at,
           updated_at = excluded.updated_at`
      )
      .bind(
        generateRecordId('gcal'),
        stateRow.workspace_id,
        stateRow.user_id,
        googleEmail,
        encryptedRefreshToken,
        exchanged.scopes,
        connectedAt,
        connectedAt
      )
      .run();

    return htmlResponse(
      true,
      `Google Calendar conectado${googleEmail ? ` (${googleEmail})` : ''}. Ya podés cerrar esta ventana.`,
      clearStateCookieHeader
    );
  }

  // Groq transcription proxy: requiere sesión autenticada siempre y descuenta
  // la cuota de grabación del workspace en el servidor antes de llamar a Groq.
  if (path === '/api/groq-transcribe') {
    return handleGroqTranscribe(request, env);
  }

  // Public promo availability (Founding 5: 1 month free + 1h/day recording quota)
  if (path === '/api/promo-status' && method === 'GET') {
    const promo = await getFoundingPromoStatus(env.DB);
    return json({ ok: true, ...promo });
  }

  // Auth routes
  if (path === '/api/auth/invitation' && method === 'GET') {
    const token = (url.searchParams.get('token') || '').trim();
    if (!token) return errorJson('Falta el código de invitación.');
    const tokenHash = await sha256Hex(token);
    const row = await env.DB
      .prepare(
        `SELECT id, email, full_name, intended_plan, intended_cycle, expires_at, used_at
         FROM account_invitations WHERE token_hash = ? LIMIT 1`
      )
      .bind(tokenHash)
      .first<{
        id: string;
        email: string;
        full_name: string | null;
        intended_plan: string | null;
        intended_cycle: string | null;
        expires_at: number;
        used_at: number | null;
      }>();
    if (!row) return errorJson('La invitación no es válida.', 404);
    if (row.used_at) return errorJson('Esta invitación ya fue utilizada.', 409);
    if (Number(row.expires_at) < Date.now()) {
      return errorJson('La invitación venció. Pedí una nueva al equipo de OdontoHelper.', 410);
    }
    return json({
      ok: true,
      invitation: {
        email: row.email,
        fullName: row.full_name,
        intendedPlan: row.intended_plan,
        intendedCycle: row.intended_cycle,
        expiresAt: Number(row.expires_at),
      },
    });
  }

  if (path === '/api/auth/forgot-password' && method === 'POST') {
    const limited = await enforceAuthRateLimit(
      env.DB,
      request,
      'forgot-password',
      10,
      15 * 60 * 1000,
      'Demasiadas solicitudes de recuperación desde esta conexión. Esperá unos minutos antes de reintentar.'
    );
    if (limited) return limited;
    const body = await readJsonBody(request);
    if (!body) return errorJson('Datos inválidos.');
    const email = (asOptStr(body.email) || '').toLowerCase();
    if (!email || !isValidEmail(email)) {
      return errorJson(FORGOT_PASSWORD_EMAIL_INVALID_MESSAGE);
    }

    const genericMessage =
      'Si existe una cuenta con ese correo, te enviamos un link para restablecer tu contraseña. Revisá también la carpeta de spam.';
    const user = await env.DB
      .prepare(`SELECT id, email, full_name FROM users WHERE lower(email) = ? LIMIT 1`)
      .bind(email)
      .first<{ id: string; email: string; full_name: string | null }>();

    if (user) {
      const now = Date.now();
      const token = generateOpaqueToken(32);
      const tokenHash = await sha256Hex(token);
      const expiresAt = now + PASSWORD_RESET_TTL_MS;
      await env.DB
        .prepare(`UPDATE password_reset_tokens SET used_at = ? WHERE user_id = ? AND used_at IS NULL`)
        .bind(now, user.id)
        .run();
      await env.DB
        .prepare(
          `INSERT INTO password_reset_tokens
             (id, user_id, token_hash, expires_at, used_at, created_at)
           VALUES (?, ?, ?, ?, NULL, ?)`
        )
        .bind(generateRecordId('prst'), user.id, tokenHash, expiresAt, now)
        .run();

      const siteUrl = (env.SITE_URL || url.origin).replace(/\/+$/, '');
      const resetUrl = `${siteUrl}/restablecer?token=${encodeURIComponent(token)}`;
      try {
        await sendTransactionalEmail(env, {
          to: user.email,
          subject: 'Restablecé tu contraseña de OdontoHelper',
          text: [
            `Hola${user.full_name ? ` ${user.full_name}` : ''}:`,
            '',
            'Recibimos una solicitud para restablecer la contraseña de tu cuenta en OdontoHelper.',
            'Creá una nueva contraseña desde este link:',
            resetUrl,
            '',
            'El link vence en 1 hora y se puede usar una sola vez.',
            'Si no solicitaste este cambio, ignorá este mensaje: tu contraseña actual sigue funcionando.',
          ].join('\n'),
        });
      } catch {
        // La respuesta sigue siendo genérica para no filtrar si el correo existe.
      }
    }

    return json({ ok: true, message: genericMessage });
  }

  if (path === '/api/auth/password-reset' && method === 'GET') {
    const token = (url.searchParams.get('token') || '').trim();
    if (!token) return errorJson('Falta el código de recuperación.');
    const tokenHash = await sha256Hex(token);
    const row = await env.DB
      .prepare(
        `SELECT u.email, u.full_name, t.expires_at, t.used_at
         FROM password_reset_tokens t
         INNER JOIN users u ON u.id = t.user_id
         WHERE t.token_hash = ?
         LIMIT 1`
      )
      .bind(tokenHash)
      .first<{
        email: string;
        full_name: string | null;
        expires_at: number;
        used_at: number | null;
      }>();
    if (!row) return errorJson('El link de recuperación no es válido.', 404);
    if (row.used_at) {
      return errorJson('Este link de recuperación ya fue utilizado. Pedí uno nuevo.', 409);
    }
    if (Number(row.expires_at) < Date.now()) {
      return errorJson('El link de recuperación venció. Pedí uno nuevo.', 410);
    }
    return json({
      ok: true,
      reset: {
        email: row.email,
        fullName: row.full_name,
        expiresAt: Number(row.expires_at),
      },
    });
  }

  if (path === '/api/auth/password-reset' && method === 'POST') {
    const limited = await enforceAuthRateLimit(
      env.DB,
      request,
      'password-reset',
      20,
      15 * 60 * 1000,
      'Demasiados intentos de recuperación desde esta conexión. Esperá unos minutos antes de reintentar.'
    );
    if (limited) return limited;
    const body = await readJsonBody(request);
    if (!body) return errorJson('Datos inválidos.');
    const token = asOptStr(body.token) || '';
    const password = typeof body.password === 'string' ? body.password : '';
    if (!token) return errorJson('Falta el código de recuperación.');
    if (password.length < SIGNUP_MIN_PASSWORD_LENGTH) {
      return errorJson(
        `La contraseña debe tener al menos ${SIGNUP_MIN_PASSWORD_LENGTH} caracteres.`
      );
    }

    const tokenHash = await sha256Hex(token);
    const now = Date.now();
    const row = await env.DB
      .prepare(
        `SELECT id, user_id, expires_at, used_at
         FROM password_reset_tokens
         WHERE token_hash = ?
         LIMIT 1`
      )
      .bind(tokenHash)
      .first<{
        id: string;
        user_id: string;
        expires_at: number;
        used_at: number | null;
      }>();
    if (!row) return errorJson('El link de recuperación no es válido.', 404);
    if (row.used_at) {
      return errorJson('Este link de recuperación ya fue utilizado. Pedí uno nuevo.', 409);
    }
    if (Number(row.expires_at) < now) {
      return errorJson('El link de recuperación venció. Pedí uno nuevo.', 410);
    }

    const nextHash = await hashPassword(password);
    const claim = await env.DB
      .prepare(`UPDATE password_reset_tokens SET used_at = ? WHERE id = ? AND used_at IS NULL`)
      .bind(now, row.id)
      .run();
    if (Number(claim.meta?.changes || 0) !== 1) {
      return errorJson('Este link de recuperación ya fue utilizado. Pedí uno nuevo.', 409);
    }

    await env.DB.batch([
      env.DB
        .prepare(`UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?`)
        .bind(nextHash, now, row.user_id),
      env.DB.prepare(`DELETE FROM auth_sessions WHERE user_id = ?`).bind(row.user_id),
      env.DB
        .prepare(`UPDATE password_reset_tokens SET used_at = ? WHERE user_id = ? AND used_at IS NULL`)
        .bind(now, row.user_id),
    ]);

    return json({
      ok: true,
      message: 'Tu contraseña se actualizó. Ya podés iniciar sesión con la nueva.',
    });
  }

  if (path === '/api/admin/invitations' && method === 'POST') {
    const adminToken = env.ADMIN_API_TOKEN?.trim();
    if (!adminToken) {
      return errorJson(
        'La creación de invitaciones no está configurada en el servidor (falta ADMIN_API_TOKEN).',
        503
      );
    }
    const provided = (request.headers.get('x-admin-token') || '').trim();
    if (provided !== adminToken) {
      return errorJson('No autorizado.', 401);
    }

    const body = await readJsonBody(request);
    if (!body) return errorJson('Datos inválidos.');
    const email = (asOptStr(body.email) || '').toLowerCase();
    const fullName = asOptStr(body.fullName) || null;
    const intendedPlan = body.intendedPlan === 'pro' ? 'pro' : body.intendedPlan === 'base' ? 'base' : null;
    const intendedCycle =
      body.intendedCycle === 'quarterly' || body.intendedCycle === 'annual'
        ? body.intendedCycle
        : body.intendedCycle === 'monthly'
        ? 'monthly'
        : null;
    const expiresInDays = Math.min(30, Math.max(1, Number(body.expiresInDays) || 7));

    if (!email || !email.includes('@')) {
      return errorJson('Ingresá un email válido.');
    }

    const existingUser = await env.DB
      .prepare(`SELECT id FROM users WHERE lower(email) = ? LIMIT 1`)
      .bind(email)
      .first<{ id: string }>();
    if (existingUser) {
      return errorJson('Ya existe una cuenta registrada con ese correo electrónico.', 409);
    }

    const token = generateOpaqueToken(32);
    const tokenHash = await sha256Hex(token);
    const now = Date.now();
    const expiresAt = now + expiresInDays * DAY_MS;
    const invitationId = generateRecordId('inv');

    await env.DB
      .prepare(
        `INSERT INTO account_invitations
           (id, email, full_name, token_hash, intended_plan, intended_cycle, expires_at, used_at, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, NULL, ?)`
      )
      .bind(invitationId, email, fullName, tokenHash, intendedPlan, intendedCycle, expiresAt, now)
      .run();

    const siteUrl = (env.SITE_URL || url.origin).replace(/\/+$/, '');
    const inviteUrl = `${siteUrl}/registro?invite=${encodeURIComponent(token)}`;

    let emailStatus = 'not-configured';
    try {
      const result = await sendTransactionalEmail(env, {
        to: email,
        subject: 'Tu invitación a OdontoHelper',
        text: [
          `Hola${fullName ? ` ${fullName}` : ''}:`,
          '',
          'Tu acceso a OdontoHelper está listo. Creá tu contraseña desde este link:',
          inviteUrl,
          '',
          `El link vence el ${new Date(expiresAt).toLocaleDateString('es-UY')} (${expiresInDays} días).`,
          'Si no solicitaste esta invitación, ignorá este mensaje.',
        ].join('\n'),
      });
      emailStatus = result.sent ? 'sent' : result.reason || 'not-configured';
    } catch {
      emailStatus = 'failed';
    }

    return json(
      {
        ok: true,
        invitationId,
        inviteUrl,
        expiresAt,
        emailStatus,
      },
      201
    );
  }

  if (path === '/api/auth/register' && method === 'POST') {
    const limited = await enforceAuthRateLimit(
      env.DB,
      request,
      'register',
      20,
      60 * 60 * 1000,
      'Demasiados intentos de registro desde esta conexión. Esperá unos minutos antes de reintentar.'
    );
    if (limited) return limited;
    const body = await readJsonBody(request);
    if (!body) return errorJson('Datos inválidos.');
    const inviteToken = asOptStr(body.inviteToken) || '';

    let invitation: {
      id: string;
      email: string;
      full_name: string | null;
      intended_plan: string | null;
      intended_cycle: string | null;
      expires_at: number;
      used_at: number | null;
    } | null = null;

    if (inviteToken) {
      const tokenHash = await sha256Hex(inviteToken);
      invitation = await env.DB
        .prepare(
          `SELECT id, email, full_name, intended_plan, intended_cycle, expires_at, used_at
           FROM account_invitations WHERE token_hash = ? LIMIT 1`
        )
        .bind(tokenHash)
        .first<{
          id: string;
          email: string;
          full_name: string | null;
          intended_plan: string | null;
          intended_cycle: string | null;
          expires_at: number;
          used_at: number | null;
        }>();
      if (!invitation) return errorJson('La invitación no es válida.', 404);
      if (invitation.used_at) return errorJson('Esta invitación ya fue utilizada.', 409);
      if (Number(invitation.expires_at) < Date.now()) {
        return errorJson('La invitación venció. Pedí una nueva al equipo de OdontoHelper.', 410);
      }
    } else if (env.ALLOW_PUBLIC_SIGNUP !== '1') {
      return json(
        {
          ok: false,
          code: 'SIGNUP_INVITE_REQUIRED',
          error:
            'El alta de cuentas es por invitación. Agendá una demo y te enviamos tu acceso personal.',
        },
        403
      );
    }

    const requestedEmail = (asOptStr(body.email) || '').toLowerCase();
    const email = invitation ? invitation.email.toLowerCase() : requestedEmail;
    if (
      invitation &&
      requestedEmail &&
      requestedEmail !== invitation.email.toLowerCase()
    ) {
      return errorJson('El email no coincide con la invitación.', 400);
    }
    const fullName = asOptStr(body.fullName) || invitation?.full_name || '';
    const clinicName =
      asOptStr(body.clinicName) ||
      (fullName ? `Consultorio ${fullName}` : 'Consultorio Odontológico');
    const password = typeof body.password === 'string' ? body.password : '';
    const intendedPlan =
      asOptStr(body.intendedPlan) || invitation?.intended_plan || undefined;
    const intendedCycle =
      asOptStr(body.intendedCycle) || invitation?.intended_cycle || undefined;

    if (!fullName) {
      return errorJson('Ingresá tu nombre completo.');
    }
    if (!email || !email.includes('@')) {
      return errorJson('Ingresá un email válido.');
    }
    if (password.length < SIGNUP_MIN_PASSWORD_LENGTH) {
      return errorJson(
        `La contraseña debe tener al menos ${SIGNUP_MIN_PASSWORD_LENGTH} caracteres.`
      );
    }

    const existing = await env.DB
      .prepare(`SELECT id FROM users WHERE lower(email) = ? LIMIT 1`)
      .bind(email)
      .first();
    if (existing) {
      return errorJson('Ya existe una cuenta registrada con ese correo electrónico.', 409);
    }

    const now = Date.now();
    const userId = generateRecordId('usr');
    const workspaceId = generateRecordId('ws');
    const ownerProfId = generateRecordId('prof');
    const passwordHash = await hashPassword(password);

    let invitationClaimedAt: number | null = null;
    if (invitation) {
      invitationClaimedAt = now;
      const claimed = await env.DB
        .prepare(`UPDATE account_invitations SET used_at = ? WHERE id = ? AND used_at IS NULL`)
        .bind(invitationClaimedAt, invitation.id)
        .run();
      if (Number(claimed.meta.changes || 0) === 0) {
        return errorJson('Esta invitación ya fue utilizada.', 409);
      }
    }

    // El cupo Fundadores se asigna dentro del mismo INSERT (atómico en D1):
    // dos altas concurrentes no pueden obtener el mismo número ni superar 5.
    try {
      await env.DB
        .prepare(
          `INSERT INTO users (id, email, username, password_hash, full_name, default_workspace_id, founding_slot, created_at, updated_at)
           SELECT ?, ?, NULL, ?, ?, ?,
                  CASE
                    WHEN (SELECT COUNT(*) FROM users WHERE founding_slot IS NOT NULL AND id != ?) < ?
                     AND COALESCE((SELECT MAX(founding_slot) FROM users WHERE id != ?), 0) < ?
                    THEN COALESCE((SELECT MAX(founding_slot) FROM users WHERE id != ?), 0) + 1
                    ELSE NULL
                  END,
                  ?, ?`
        )
        .bind(
          userId,
          email,
          passwordHash,
          fullName,
          workspaceId,
          DEMO_USER_ID,
          FOUNDING_PROMO_MAX_SLOTS,
          DEMO_USER_ID,
          FOUNDING_PROMO_MAX_SLOTS,
          DEMO_USER_ID,
          now,
          now
        )
        .run();
    } catch (err) {
      if (invitation && invitationClaimedAt !== null) {
        await env.DB
          .prepare(
            `UPDATE account_invitations SET used_at = NULL WHERE id = ? AND used_at = ?`
          )
          .bind(invitation.id, invitationClaimedAt)
          .run()
          .catch(() => undefined);
      }
      if (isUniqueConstraintError(err)) {
        return errorJson('Ya existe una cuenta registrada con ese correo electrónico.', 409);
      }
      throw err;
    }

    const promoRow = await env.DB
      .prepare(`SELECT founding_slot FROM users WHERE id = ? LIMIT 1`)
      .bind(userId)
      .first<{ founding_slot: number | null }>();
    const foundingSlotRaw = promoRow?.founding_slot;
    const foundingSlot =
      foundingSlotRaw !== null && foundingSlotRaw !== undefined && Number(foundingSlotRaw) > 0
        ? Number(foundingSlotRaw)
        : null;

    await provisionWorkspaceDefaults(env.DB, {
      workspaceId,
      workspaceName: clinicName,
      ownerUserId: userId,
      ownerFullName: fullName,
      ownerEmail: email,
      ownerProfessionalId: ownerProfId,
      isDemoWorkspace: false,
      foundingSlot,
      intendedPlan,
      intendedCycle,
      now,
    });

    const token = await createAuthSession(env.DB, userId, workspaceId);
    const bundle = await loadUserWorkspaceBundle(env.DB, userId, workspaceId);
    const recordingQuota = await getWorkspaceRecordingQuota(env.DB, workspaceId, now);
    return json(
      { ok: true, token, ...bundle, recordingQuota, foundingSlot },
      201,
      { 'Set-Cookie': buildSessionCookieHeader(request, token, Math.floor(SESSION_TTL_MS / 1000)) }
    );
  }

  if (path === '/api/auth/login' && method === 'POST') {
    const limited = await enforceAuthRateLimit(
      env.DB,
      request,
      'login',
      30,
      10 * 60 * 1000,
      'Demasiados intentos de inicio de sesión desde esta conexión. Esperá unos minutos antes de reintentar.'
    );
    if (limited) return limited;
    const body = await readJsonBody(request);
    if (!body) return errorJson('Datos inválidos.');
    const identifier = (asOptStr(body.identifier) || asOptStr(body.email) || '').toLowerCase();
    const password = typeof body.password === 'string' ? body.password : '';
    if (!identifier || !password) {
      return errorJson('Ingresá tu usuario/email y contraseña.');
    }

    const userRow = await env.DB
      .prepare(
        `SELECT id, password_hash, default_workspace_id FROM users
         WHERE lower(email) = ? OR lower(username) = ?
         LIMIT 1`
      )
      .bind(identifier, identifier)
      .first<{ id: string; password_hash: string; default_workspace_id: string }>();

    if (!userRow || !(await verifyPassword(password, userRow.password_hash))) {
      return errorJson('Credenciales incorrectas. Revisá tu email/usuario y contraseña.', 401);
    }

    const token = await createAuthSession(env.DB, userRow.id, userRow.default_workspace_id);
    const bundle = await loadUserWorkspaceBundle(env.DB, userRow.id, userRow.default_workspace_id);
    return json(
      { ok: true, token, ...bundle },
      200,
      { 'Set-Cookie': buildSessionCookieHeader(request, token, Math.floor(SESSION_TTL_MS / 1000)) }
    );
  }

  if (path === '/api/auth/demo' && method === 'POST') {
    if (env.ALLOW_DEMO_LOGIN === '0') {
      return errorJson('El ingreso demo está deshabilitado en este entorno.', 404);
    }
    const limited = await enforceAuthRateLimit(
      env.DB,
      request,
      'demo',
      30,
      10 * 60 * 1000,
      'Demasiados ingresos demo desde esta conexión. Esperá unos minutos antes de reintentar.'
    );
    if (limited) return limited;
    const demoUser = await env.DB
      .prepare(`SELECT id, default_workspace_id FROM users WHERE id = ? LIMIT 1`)
      .bind(DEMO_USER_ID)
      .first<{ id: string; default_workspace_id: string }>();
    if (!demoUser) {
      return errorJson('La cuenta demo no está disponible.', 500);
    }
    const token = await createAuthSession(env.DB, demoUser.id, demoUser.default_workspace_id);
    const bundle = await loadUserWorkspaceBundle(env.DB, demoUser.id, demoUser.default_workspace_id);
    return json(
      { ok: true, token, ...bundle },
      200,
      { 'Set-Cookie': buildSessionCookieHeader(request, token, Math.floor(SESSION_TTL_MS / 1000)) }
    );
  }

  if (path === '/api/auth/logout' && method === 'POST') {
    const auth = await resolveAuth(request, env.DB);
    if (auth) {
      const tokenHash = await sha256Hex(auth.token);
      await env.DB.prepare(`DELETE FROM auth_sessions WHERE token_hash = ?`).bind(tokenHash).run();
    }
    return json(
      { ok: true },
      200,
      { 'Set-Cookie': buildSessionCookieHeader(request, '', 0) }
    );
  }

  // Protected API routes below require authentication
  const auth = await resolveAuth(request, env.DB);
  if (!auth) {
    return errorJson('Sesión no iniciada o expirada.', 401);
  }
  const wsId = auth.workspaceId;

  if (path === '/api/auth/me' && method === 'GET') {
    const bundle = await loadUserWorkspaceBundle(env.DB, auth.userId, wsId);
    return json({ ok: true, authenticated: true, ...bundle });
  }

  if (path === '/api/auth/change-password' && method === 'POST') {
    const body = await readJsonBody(request);
    if (!body) return errorJson('Datos inválidos.');
    const currentPassword = typeof body.currentPassword === 'string' ? body.currentPassword : '';
    const newPassword = typeof body.newPassword === 'string' ? body.newPassword : '';
    if (newPassword.length < SIGNUP_MIN_PASSWORD_LENGTH) {
      return errorJson(
        `La nueva contraseña debe tener al menos ${SIGNUP_MIN_PASSWORD_LENGTH} caracteres.`
      );
    }
    const row = await env.DB
      .prepare(`SELECT password_hash FROM users WHERE id = ? LIMIT 1`)
      .bind(auth.userId)
      .first<{ password_hash: string }>();
    if (!row || !(await verifyPassword(currentPassword, row.password_hash))) {
      return errorJson('La contraseña actual es incorrecta.', 401);
    }
    const nextHash = await hashPassword(newPassword);
    const now = Date.now();
    await env.DB
      .prepare(`UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?`)
      .bind(nextHash, now, auth.userId)
      .run();

    const changedAt = new Date(now).toLocaleString('es-UY', {
      timeZone: 'America/Montevideo',
      dateStyle: 'short',
      timeStyle: 'short',
    });
    const emailResult = await sendTransactionalEmail(env, {
      to: auth.email,
      subject: 'Tu contraseña de OdontoHelper cambió',
      text: [
        `Hola${auth.fullName ? ` ${auth.fullName}` : ''}:`,
        '',
        `Te avisamos que la contraseña de tu cuenta (${auth.email}) se cambió correctamente el ${changedAt} (hora de Uruguay).`,
        '',
        'Si fuiste vos, no tenés que hacer nada.',
        'Si no reconocés este cambio, respondé a este correo o restablecé tu contraseña cuanto antes.',
      ].join('\n'),
    });
    const emailStatus = emailResult.sent
      ? 'sent'
      : emailResult.reason || 'not-configured';
    return json({ ok: true, emailStatus });
  }

  if (path === '/api/bootstrap' && method === 'GET') {
    return handleBootstrap(env.DB, auth);
  }

  // Workspace update
  if (path === '/api/workspace' && method === 'PATCH') {
    const body = await readJsonBody(request);
    if (!body) return errorJson('Datos inválidos.');
    const name = asOptStr(body.name);
    if (!name) return errorJson('El nombre de la clínica es obligatorio.');
    const now = Date.now();
    await env.DB
      .prepare(`UPDATE workspaces SET name = ?, slug = ?, updated_at = ? WHERE id = ?`)
      .bind(name, slugifyWorkspaceName(name, wsId), now, wsId)
      .run();
    const row = await env.DB.prepare(`SELECT * FROM workspaces WHERE id = ?`).bind(wsId).first();
    return json({ ok: true, workspace: row ? mapWorkspaceRow(row) : null });
  }

  // Settings
  if (path === '/api/settings') {
    if (method === 'GET') {
      const row = await env.DB.prepare(`SELECT * FROM settings WHERE workspace_id = ?`).bind(wsId).first();
      return json({ ok: true, settings: row ? mapSettingsRow(row) : null });
    }
    if (method === 'PATCH') {
      const body = await readJsonBody(request);
      if (!body) return errorJson('Datos inválidos.');
      const existing = await env.DB
        .prepare(`SELECT * FROM settings WHERE workspace_id = ?`)
        .bind(wsId)
        .first<Record<string, unknown>>();
      const current = existing ? mapSettingsRow(existing) : null;
      const now = Date.now();
      const theme = asOptStr(body.theme) || current?.theme || 'system';
      const transcriptionMode = 'dental';
      const currency = asOptStr(body.currency) || current?.currency || 'UYU';
      const showCurrencyCode =
        typeof body.showCurrencyCode === 'boolean'
          ? body.showCurrencyCode
          : (current?.showCurrencyCode ?? false);
      const noiseSuppression =
        typeof body.noiseSuppression === 'boolean'
          ? body.noiseSuppression
          : (current?.noiseSuppression ?? true);
      const selectedAudioDeviceId =
        'selectedAudioDeviceId' in body
          ? asOptStr(body.selectedAudioDeviceId)
          : (current?.selectedAudioDeviceId ?? null);
      const requireConsent =
        typeof body.requireConsent === 'boolean'
          ? body.requireConsent
          : (current?.requireConsent ?? true);
      const autoTranscribe =
        typeof body.autoTranscribeOnStop === 'boolean'
          ? body.autoTranscribeOnStop
          : (current?.autoTranscribeOnStop ?? true);
      const calendarFeedToken =
        'calendarFeedToken' in body
          ? asOptStr(body.calendarFeedToken)
          : (current?.calendarFeedToken ?? null);
      const rawUsdRate = asOptNum(body.usdExchangeRate);
      const usdExchangeRate =
        rawUsdRate && rawUsdRate > 0
          ? rawUsdRate
          : (current?.usdExchangeRate ?? DEFAULT_USD_EXCHANGE_RATE);

      await env.DB
        .prepare(
          `UPDATE settings SET
             theme = ?, transcription_mode = ?, currency_display = ?, show_currency_code = ?,
             noise_suppression = ?, selected_audio_device_id = ?, require_consent = ?,
             auto_transcribe = ?, calendar_feed_token = ?, usd_exchange_rate = ?, updated_at = ?
           WHERE workspace_id = ?`
        )
        .bind(
          theme,
          transcriptionMode,
          currency,
          showCurrencyCode ? 1 : 0,
          noiseSuppression ? 1 : 0,
          selectedAudioDeviceId,
          requireConsent ? 1 : 0,
          autoTranscribe ? 1 : 0,
          calendarFeedToken,
          usdExchangeRate,
          now,
          wsId
        )
        .run();

      const updated = await env.DB.prepare(`SELECT * FROM settings WHERE workspace_id = ?`).bind(wsId).first();
      return json({ ok: true, settings: updated ? mapSettingsRow(updated) : null });
    }
  }

  // Recording Quota (Founding 5 Promo 1h/day limit)
  if (path === '/api/recording-quota' && method === 'GET') {
    const quota = await getWorkspaceRecordingQuota(env.DB, wsId);
    return json({ ok: true, recordingQuota: quota });
  }

  if (path === '/api/recording-quota/consume' && method === 'POST') {
    const body = await readJsonBody(request);
    const seconds = asOptNum(body?.seconds) ?? 0;
    const result = await consumeWorkspaceRecordingSeconds(env.DB, wsId, seconds);
    if (result.limitExceeded && seconds > 0 && result.acceptedSeconds === 0) {
      return json(buildRecordingQuotaBlockedPayload(result.quota), 429);
    }
    return json({
      ok: true,
      acceptedSeconds: result.acceptedSeconds,
      recordingQuota: result.quota,
    });
  }

  // Treatment Catalog (doctor-managed preloaded treatments & prices)
  if (path === '/api/treatment-catalog') {
    if (method === 'GET') {
      const res = await env.DB
        .prepare(
          `SELECT * FROM treatment_catalog WHERE workspace_id = ? AND deleted_at IS NULL ORDER BY name ASC`
        )
        .bind(wsId)
        .all();
      return json({ ok: true, items: res.results.map(mapTreatmentCatalogRow) });
    }
    if (method === 'POST') {
      const body = await readJsonBody(request);
      if (!body) return errorJson('Datos inválidos.');
      const name = asOptStr(body.name);
      const defaultPrice = asOptNum(body.defaultPrice) ?? 0;
      if (!name) return errorJson('El nombre del tratamiento es obligatorio.');
      const duplicate = await env.DB
        .prepare(
          `SELECT id FROM treatment_catalog
           WHERE workspace_id = ? AND deleted_at IS NULL AND lower(trim(name)) = lower(?)
           LIMIT 1`
        )
        .bind(wsId, name)
        .first<{ id: string }>();
      if (duplicate) {
        return errorJson('Ya tenés un tratamiento con ese nombre en tu arancel.', 409);
      }
      const requestedId = asOptStr(body.id);
      if (requestedId) {
        const existingById = await env.DB
          .prepare(`SELECT id FROM treatment_catalog WHERE id = ? LIMIT 1`)
          .bind(requestedId)
          .first<{ id: string }>();
        if (existingById) {
          return errorJson('Ya existe un tratamiento con ese identificador.', 409);
        }
      }
      const now = Date.now();
      const id = requestedId || generateRecordId('tcat');
      try {
        await env.DB
          .prepare(
            `INSERT INTO treatment_catalog (
               id, workspace_id, code, name, category, default_price, currency,
               default_duration_min, is_active, created_at, updated_at, deleted_at
             ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)`
          )
          .bind(
            id,
            wsId,
            asOptStr(body.code),
            name,
            asOptStr(body.category) || 'General',
            Math.max(0, defaultPrice),
            asOptStr(body.currency) || 'UYU',
            asOptNum(body.defaultDurationMin),
            body.isActive === false ? 0 : 1,
            asOptNum(body.createdAt) || now,
            now
          )
          .run();
      } catch (err) {
        if (isUniqueConstraintError(err)) {
          return errorJson('Ya tenés un tratamiento con ese nombre en tu arancel.', 409);
        }
        throw err;
      }
      const row = await env.DB.prepare(`SELECT * FROM treatment_catalog WHERE id = ?`).bind(id).first();
      return json({ ok: true, item: row ? mapTreatmentCatalogRow(row) : null }, 201);
    }
  }

  const catalogMatch = /^\/api\/treatment-catalog\/([^/]+)$/.exec(path);
  if (catalogMatch) {
    const id = decodeURIComponent(catalogMatch[1]);
    if (method === 'PATCH') {
      const existingRow = await env.DB
        .prepare(`SELECT * FROM treatment_catalog WHERE id = ? AND workspace_id = ? AND deleted_at IS NULL LIMIT 1`)
        .bind(id, wsId)
        .first<Record<string, unknown>>();
      if (!existingRow) return errorJson('Tratamiento no encontrado en tu arancel.', 404);
      const body = await readJsonBody(request);
      if (!body) return errorJson('Datos inválidos.');
      const curr = mapTreatmentCatalogRow(existingRow);
      const merged = { ...curr, ...body, id, workspaceId: wsId, updatedAt: Date.now() };
      const cleanName = asOptStr(merged.name);
      if (!cleanName) return errorJson('El nombre del tratamiento es obligatorio.');
      const duplicate = await env.DB
        .prepare(
          `SELECT id FROM treatment_catalog
           WHERE workspace_id = ? AND deleted_at IS NULL AND id != ?
             AND lower(trim(name)) = lower(?)
           LIMIT 1`
        )
        .bind(wsId, id, cleanName)
        .first<{ id: string }>();
      if (duplicate) {
        return errorJson('Ya tenés un tratamiento con ese nombre en tu arancel.', 409);
      }
      try {
        await env.DB
          .prepare(
            `UPDATE treatment_catalog SET
               code = ?, name = ?, category = ?, default_price = ?, currency = ?,
               default_duration_min = ?, is_active = ?, updated_at = ?
             WHERE id = ? AND workspace_id = ?`
          )
          .bind(
            asOptStr(merged.code),
            cleanName,
            asOptStr(merged.category) || 'General',
            Math.max(0, Number(merged.defaultPrice) || 0),
            merged.currency || 'UYU',
            asOptNum(merged.defaultDurationMin),
            merged.isActive ? 1 : 0,
            merged.updatedAt,
            id,
            wsId
          )
          .run();
      } catch (err) {
        if (isUniqueConstraintError(err)) {
          return errorJson('Ya tenés un tratamiento con ese nombre en tu arancel.', 409);
        }
        throw err;
      }
      const updated = await env.DB.prepare(`SELECT * FROM treatment_catalog WHERE id = ?`).bind(id).first();
      return json({ ok: true, item: updated ? mapTreatmentCatalogRow(updated) : null });
    }
    if (method === 'DELETE') {
      return handleSoftDeleteById(env.DB, 'treatment_catalog', wsId, id);
    }
  }

  // Referral Commissions
  if (path === '/api/commissions' && method === 'GET') {
    const res = await env.DB
      .prepare(
        `SELECT * FROM referral_commissions
         WHERE owner_workspace_id = ? OR recipient_workspace_id = ?
         ORDER BY created_at DESC`
      )
      .bind(wsId, wsId)
      .all();
    return json({ ok: true, commissions: res.results.map(mapReferralCommissionRow) });
  }

  if (path === '/api/settings/regenerate-feed-token' && method === 'POST') {
    const newToken = `ohcal_${generateOpaqueToken(18)}`;
    const now = Date.now();
    await env.DB
      .prepare(`UPDATE settings SET calendar_feed_token = ?, updated_at = ? WHERE workspace_id = ?`)
      .bind(newToken, now, wsId)
      .run();
    return json({ ok: true, token: newToken });
  }

  // Google Calendar OAuth (conexión directa por profesional)
  if (path === '/api/calendar/google/status' && method === 'GET') {
    const googleConfig = resolveGoogleOAuthConfig(env);
    const row = googleConfig
      ? await env.DB
          .prepare(
            `SELECT google_email, connected_at FROM google_calendar_connections
             WHERE workspace_id = ? AND user_id = ? LIMIT 1`
          )
          .bind(wsId, auth.userId)
          .first<{ google_email: string | null; connected_at: number }>()
      : null;
    return json({
      ok: true,
      available: Boolean(googleConfig),
      connected: Boolean(row),
      email: row?.google_email ?? null,
      connectedAt: row ? Number(row.connected_at) : null,
    });
  }

  if (path === '/api/calendar/google/start' && method === 'POST') {
    const googleConfig = resolveGoogleOAuthConfig(env);
    if (!googleConfig) {
      return errorJson(
        'La configuración de Google Calendar no está disponible en este entorno.',
        503
      );
    }
    const now = Date.now();
    const redirectUri = `${url.origin}${GOOGLE_CALENDAR_CALLBACK_PATH}`;
    const state = generateOpaqueToken(32);
    const stateHash = await sha256Hex(state);
    const pkce = await createPkcePair();
    await env.DB
      .prepare(
        `INSERT INTO google_oauth_states
           (state_hash, user_id, workspace_id, code_verifier, redirect_uri, expires_at, used_at, created_at)
         VALUES (?, ?, ?, ?, ?, ?, NULL, ?)`
      )
      .bind(
        stateHash,
        auth.userId,
        wsId,
        pkce.verifier,
        redirectUri,
        now + GOOGLE_OAUTH_STATE_TTL_MS,
        now
      )
      .run();
    await env.DB
      .prepare(`DELETE FROM google_oauth_states WHERE expires_at < ?`)
      .bind(now - DAY_MS)
      .run();
    return json(
      {
        ok: true,
        url: buildGoogleCalendarAuthUrl({
          clientId: googleConfig.clientId,
          redirectUri,
          state,
          codeChallenge: pkce.challenge,
        }),
      },
      200,
      {
        'Set-Cookie': buildGoogleOAuthStateCookie(
          request,
          state,
          Math.floor(GOOGLE_OAUTH_STATE_TTL_MS / 1000)
        ),
      }
    );
  }

  if (path === '/api/calendar/google/access-token' && method === 'GET') {
    const googleConfig = resolveGoogleOAuthConfig(env);
    if (!googleConfig) {
      return errorJson(
        'La configuración de Google Calendar no está disponible en este entorno.',
        503
      );
    }
    const row = await env.DB
      .prepare(
        `SELECT id, refresh_token_cipher, google_email FROM google_calendar_connections
         WHERE workspace_id = ? AND user_id = ? LIMIT 1`
      )
      .bind(wsId, auth.userId)
      .first<{ id: string; refresh_token_cipher: string; google_email: string | null }>();
    if (!row) {
      return errorJson('No hay una cuenta de Google Calendar conectada.', 404);
    }
    const refreshToken = await decryptGoogleRefreshToken(
      row.refresh_token_cipher,
      googleConfig.tokenKey
    );
    if (!refreshToken) {
      await env.DB
        .prepare(`DELETE FROM google_calendar_connections WHERE id = ? AND workspace_id = ?`)
        .bind(row.id, wsId)
        .run();
      return json(
        {
          ok: false,
          code: 'GOOGLE_REAUTH_REQUIRED',
          error: 'La conexión con Google Calendar no es válida. Volvé a conectarte.',
        },
        409
      );
    }
    const refreshed = await refreshGoogleAccessToken({
      clientId: googleConfig.clientId,
      clientSecret: googleConfig.clientSecret,
      refreshToken,
    });
    if (!refreshed.ok) {
      if (refreshed.error === 'invalid_grant') {
        await env.DB
          .prepare(`DELETE FROM google_calendar_connections WHERE id = ? AND workspace_id = ?`)
          .bind(row.id, wsId)
          .run();
        return json(
          { ok: false, code: 'GOOGLE_REAUTH_REQUIRED', error: refreshed.message },
          409
        );
      }
      return errorJson(refreshed.message, 502);
    }
    return json({
      ok: true,
      accessToken: refreshed.accessToken,
      expiresAt: Date.now() + refreshed.expiresIn * 1000,
      email: row.google_email,
    });
  }

  if (path === '/api/calendar/google/disconnect' && method === 'POST') {
    const row = await env.DB
      .prepare(
        `SELECT id, refresh_token_cipher FROM google_calendar_connections
         WHERE workspace_id = ? AND user_id = ? LIMIT 1`
      )
      .bind(wsId, auth.userId)
      .first<{ id: string; refresh_token_cipher: string }>();
    if (row) {
      const googleConfig = resolveGoogleOAuthConfig(env);
      if (googleConfig) {
        const refreshToken = await decryptGoogleRefreshToken(
          row.refresh_token_cipher,
          googleConfig.tokenKey
        );
        if (refreshToken) await revokeGoogleToken(refreshToken);
      }
      await env.DB
        .prepare(
          `DELETE FROM google_calendar_connections WHERE id = ? AND workspace_id = ? AND user_id = ?`
        )
        .bind(row.id, wsId, auth.userId)
        .run();
    }
    return json({ ok: true });
  }

  // Glossary
  if (path === '/api/glossary') {
    if (method === 'GET') {
      const res = await env.DB
        .prepare(`SELECT * FROM glossary_entries WHERE workspace_id = ? ORDER BY created_at ASC`)
        .bind(wsId)
        .all();
      return json({ ok: true, entries: res.results.map(mapGlossaryRow) });
    }
    if (method === 'POST') {
      const body = await readJsonBody(request);
      if (!body) return errorJson('Datos inválidos.');
      const incorrect = asOptStr(body.incorrect);
      const correct = asOptStr(body.correct);
      if (!incorrect || !correct) return errorJson('Completá término incorrecto y correcto.');
      const now = Date.now();
      const id = asOptStr(body.id) || generateRecordId('glo');
      await env.DB
        .prepare(
          `INSERT INTO glossary_entries (id, workspace_id, incorrect, correct, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?)`
        )
        .bind(id, wsId, incorrect, correct, asOptNum(body.createdAt) || now, now)
        .run();
      const row = await env.DB.prepare(`SELECT * FROM glossary_entries WHERE id = ?`).bind(id).first();
      return json({ ok: true, entry: row ? mapGlossaryRow(row) : null }, 201);
    }
  }

  const glossaryMatch = /^\/api\/glossary\/([^/]+)$/.exec(path);
  if (glossaryMatch) {
    const id = decodeURIComponent(glossaryMatch[1]);
    if (method === 'PATCH') {
      const body = await readJsonBody(request);
      if (!body) return errorJson('Datos inválidos.');
      const incorrect = asOptStr(body.incorrect);
      const correct = asOptStr(body.correct);
      if (!incorrect || !correct) return errorJson('Completá ambos campos.');
      await env.DB
        .prepare(
          `UPDATE glossary_entries SET incorrect = ?, correct = ?, updated_at = ? WHERE id = ? AND workspace_id = ?`
        )
        .bind(incorrect, correct, Date.now(), id, wsId)
        .run();
      return json({ ok: true });
    }
    if (method === 'DELETE') {
      await env.DB
        .prepare(`DELETE FROM glossary_entries WHERE id = ? AND workspace_id = ?`)
        .bind(id, wsId)
        .run();
      return json({ ok: true });
    }
  }

  // Patients
  if (path === '/api/patients/bulk-delete' && method === 'POST') {
    const body = await readJsonBody(request);
    const ids = Array.from(
      new Set(
        Array.isArray(body?.ids)
          ? body.ids.filter((x): x is string => typeof x === 'string' && x.length > 0)
          : []
      )
    );
    if (ids.length === 0) return json({ ok: true, deleted: 0 });
    const now = Date.now();
    let deletedCount = 0;
    for (let i = 0; i < ids.length; i += 80) {
      const chunk = ids.slice(i, i + 80);
      const placeholders = chunk.map(() => '?').join(', ');
      // Se resuelven primero los pacientes que pertenecen a este consultorio:
      // un id de otro tenant no debe permitir purgar sus archivos.
      const ownedRows = await env.DB
        .prepare(
          `SELECT id FROM patients WHERE workspace_id = ? AND id IN (${placeholders})`
        )
        .bind(wsId, ...chunk)
        .all<{ id: string }>();
      const ownedIds = ownedRows.results.map((row) => row.id);
      if (ownedIds.length === 0) continue;
      const ownedPlaceholders = ownedIds.map(() => '?').join(', ');
      await env.DB
        .prepare(
          `UPDATE patients SET deleted_at = ?, updated_at = ? WHERE workspace_id = ? AND id IN (${ownedPlaceholders})`
        )
        .bind(now, now, wsId, ...ownedIds)
        .run();
      // Los archivos adjuntos de los pacientes eliminados se borran también
      // de D1 y R2 (en todas las sedes vinculadas) para no dejar datos huérfanos.
      await purgePatientFilesForPatients(env, wsId, ownedIds);
      deletedCount += ownedIds.length;
    }
    return json({ ok: true, deleted: deletedCount });
  }

  if (path === '/api/patients') {
    if (method === 'GET') {
      const res = await env.DB
        .prepare(`SELECT * FROM patients WHERE workspace_id = ? AND deleted_at IS NULL ORDER BY created_at DESC`)
        .bind(wsId)
        .all();
      return json({ ok: true, patients: res.results.map(mapPatientRow) });
    }
    if (method === 'POST') {
      const body = await readJsonBody(request);
      if (!body) return errorJson('Datos inválidos.');
      const fullName = asOptStr(body.fullName);
      if (!fullName) return errorJson('El nombre del paciente es obligatorio.');
      const now = Date.now();
      const id = asOptStr(body.id) || generateRecordId('pat');
      await env.DB
        .prepare(
          `INSERT INTO patients (
             id, workspace_id, full_name, dni, birth_date, age, gender, phone, secondary_phone,
             email, address, group_tag, photo_data_url, insurance_provider, insurance_number,
             document_type, occupation, marital_status, emergency_contact_name, emergency_contact_phone,
             allergies, medical_history, chief_complaint, notes, next_control_date, next_control_note,
             anamnesis_json, physical_exam_json, source_session_id, created_at, updated_at, deleted_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)`
        )
        .bind(
          id,
          wsId,
          fullName,
          asOptStr(body.dni),
          asOptStr(body.birthDate),
          asOptStr(body.age),
          asOptStr(body.gender),
          asOptStr(body.phone),
          asOptStr(body.secondaryPhone),
          asOptStr(body.email),
          asOptStr(body.address),
          asOptStr(body.groupTag),
          asOptStr(body.photoDataUrl),
          asOptStr(body.insuranceProvider),
          asOptStr(body.insuranceNumber),
          asOptStr(body.documentType),
          asOptStr(body.occupation),
          asOptStr(body.maritalStatus),
          asOptStr(body.emergencyContactName),
          asOptStr(body.emergencyContactPhone),
          asOptStr(body.allergies),
          asOptStr(body.medicalHistory),
          asOptStr(body.chiefComplaint),
          asOptStr(body.notes),
          asOptStr(body.nextControlDate),
          asOptStr(body.nextControlNote),
          JSON.stringify(body.anamnesis && typeof body.anamnesis === 'object' ? body.anamnesis : {}),
          JSON.stringify(
            body.physicalExam && typeof body.physicalExam === 'object' ? body.physicalExam : {}
          ),
          asOptStr(body.sourceSessionId),
          asOptNum(body.createdAt) || now,
          now
        )
        .run();
      const row = await env.DB.prepare(`SELECT * FROM patients WHERE id = ?`).bind(id).first();
      return json({ ok: true, patient: row ? mapPatientRow(row) : null }, 201);
    }
  }

  const patientMatch = /^\/api\/patients\/([^/]+)$/.exec(path);
  if (patientMatch) {
    const id = decodeURIComponent(patientMatch[1]);
    if (method === 'GET') {
      const row = await env.DB
        .prepare(`SELECT * FROM patients WHERE id = ? AND workspace_id = ? AND deleted_at IS NULL LIMIT 1`)
        .bind(id, wsId)
        .first<Record<string, unknown>>();
      if (!row) return errorJson('Paciente no encontrado en tu clínica.', 404);
      return json({ ok: true, patient: mapPatientRow(row) });
    }
    if (method === 'PATCH') {
      const existingRow = await env.DB
        .prepare(`SELECT * FROM patients WHERE id = ? AND workspace_id = ? AND deleted_at IS NULL LIMIT 1`)
        .bind(id, wsId)
        .first<Record<string, unknown>>();
      if (!existingRow) return errorJson('Paciente no encontrado en tu clínica.', 404);
      const body = await readJsonBody(request);
      if (!body) return errorJson('Datos inválidos.');
      const curr = mapPatientRow(existingRow);
      const merged = { ...curr, ...body, id, workspaceId: wsId, updatedAt: Date.now() };
      await env.DB
        .prepare(
          `UPDATE patients SET
             full_name = ?, dni = ?, birth_date = ?, age = ?, gender = ?, phone = ?, secondary_phone = ?,
             email = ?, address = ?, group_tag = ?, photo_data_url = ?, insurance_provider = ?,
             insurance_number = ?, document_type = ?, occupation = ?, marital_status = ?,
             emergency_contact_name = ?, emergency_contact_phone = ?, allergies = ?, medical_history = ?,
             chief_complaint = ?, notes = ?, next_control_date = ?, next_control_note = ?,
             anamnesis_json = ?, physical_exam_json = ?, updated_at = ?
           WHERE id = ? AND workspace_id = ?`
        )
        .bind(
          merged.fullName,
          asOptStr(merged.dni),
          asOptStr(merged.birthDate),
          asOptStr(merged.age),
          asOptStr(merged.gender),
          asOptStr(merged.phone),
          asOptStr(merged.secondaryPhone),
          asOptStr(merged.email),
          asOptStr(merged.address),
          asOptStr(merged.groupTag),
          asOptStr(merged.photoDataUrl),
          asOptStr(merged.insuranceProvider),
          asOptStr(merged.insuranceNumber),
          asOptStr(merged.documentType),
          asOptStr(merged.occupation),
          asOptStr(merged.maritalStatus),
          asOptStr(merged.emergencyContactName),
          asOptStr(merged.emergencyContactPhone),
          asOptStr(merged.allergies),
          asOptStr(merged.medicalHistory),
          asOptStr(merged.chiefComplaint),
          asOptStr(merged.notes),
          asOptStr(merged.nextControlDate),
          asOptStr(merged.nextControlNote),
          JSON.stringify(merged.anamnesis || {}),
          JSON.stringify(merged.physicalExam || {}),
          merged.updatedAt,
          id,
          wsId
        )
        .run();
      const updated = await env.DB.prepare(`SELECT * FROM patients WHERE id = ?`).bind(id).first();
      return json({ ok: true, patient: updated ? mapPatientRow(updated) : null });
    }
    if (method === 'DELETE') {
      // Solo se purgan archivos si el paciente pertenece a este consultorio;
      // de lo contrario un id ajeno permitiría borrar archivos de otro tenant.
      const owned = await env.DB
        .prepare(`SELECT id FROM patients WHERE id = ? AND workspace_id = ? LIMIT 1`)
        .bind(id, wsId)
        .first<{ id: string }>();
      if (!owned) return errorJson('Paciente no encontrado en tu clínica.', 404);
      const deleted = await handleSoftDeleteById(env.DB, 'patients', wsId, id);
      await purgePatientFilesForPatients(env, wsId, [id]);
      return deleted;
    }
  }

  // Providers
  if (path === '/api/providers/bulk-delete' && method === 'POST') {
    const body = await readJsonBody(request);
    const ids = Array.from(
      new Set(
        Array.isArray(body?.ids)
          ? body.ids.filter((x): x is string => typeof x === 'string' && x.length > 0)
          : []
      )
    );
    if (ids.length === 0) return json({ ok: true, deleted: 0 });
    const now = Date.now();
    for (let i = 0; i < ids.length; i += 80) {
      const chunk = ids.slice(i, i + 80);
      const placeholders = chunk.map(() => '?').join(', ');
      await env.DB
        .prepare(
          `UPDATE providers SET deleted_at = ?, updated_at = ? WHERE workspace_id = ? AND id IN (${placeholders})`
        )
        .bind(now, now, wsId, ...chunk)
        .run();
    }
    return json({ ok: true, deleted: ids.length });
  }

  if (path === '/api/providers') {
    if (method === 'GET') {
      const res = await env.DB
        .prepare(`SELECT * FROM providers WHERE workspace_id = ? AND deleted_at IS NULL ORDER BY name ASC`)
        .bind(wsId)
        .all();
      return json({ ok: true, providers: res.results.map(mapProviderRow) });
    }
    if (method === 'POST') {
      const body = await readJsonBody(request);
      if (!body) return errorJson('Datos inválidos.');
      const name = asOptStr(body.name);
      if (!name) return errorJson('El nombre del proveedor es obligatorio.');
      const now = Date.now();
      const id = asOptStr(body.id) || generateRecordId('prov');
      await env.DB
        .prepare(
          `INSERT INTO providers (
             id, workspace_id, name, category, contact_name, tax_id, phone, email, address,
             specialty_or_products, payment_terms, notes, source_session_id, created_at, updated_at, deleted_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)`
        )
        .bind(
          id,
          wsId,
          name,
          asOptStr(body.category) || 'otro',
          asOptStr(body.contactName),
          asOptStr(body.taxId),
          asOptStr(body.phone),
          asOptStr(body.email),
          asOptStr(body.address),
          asOptStr(body.specialtyOrProducts),
          asOptStr(body.paymentTerms),
          asOptStr(body.notes),
          asOptStr(body.sourceSessionId),
          asOptNum(body.createdAt) || now,
          now
        )
        .run();
      const row = await env.DB.prepare(`SELECT * FROM providers WHERE id = ?`).bind(id).first();
      return json({ ok: true, provider: row ? mapProviderRow(row) : null }, 201);
    }
  }

  const providerMatch = /^\/api\/providers\/([^/]+)$/.exec(path);
  if (providerMatch) {
    const id = decodeURIComponent(providerMatch[1]);
    if (method === 'GET') {
      const row = await env.DB
        .prepare(`SELECT * FROM providers WHERE id = ? AND workspace_id = ? AND deleted_at IS NULL LIMIT 1`)
        .bind(id, wsId)
        .first<Record<string, unknown>>();
      if (!row) return errorJson('Proveedor no encontrado en tu clínica.', 404);
      return json({ ok: true, provider: mapProviderRow(row) });
    }
    if (method === 'PATCH') {
      const existingRow = await env.DB
        .prepare(`SELECT * FROM providers WHERE id = ? AND workspace_id = ? AND deleted_at IS NULL LIMIT 1`)
        .bind(id, wsId)
        .first<Record<string, unknown>>();
      if (!existingRow) return errorJson('Proveedor no encontrado.', 404);
      const body = await readJsonBody(request);
      if (!body) return errorJson('Datos inválidos.');
      const curr = mapProviderRow(existingRow);
      const merged = { ...curr, ...body, id, workspaceId: wsId, updatedAt: Date.now() };
      await env.DB
        .prepare(
          `UPDATE providers SET
             name = ?, category = ?, contact_name = ?, tax_id = ?, phone = ?, email = ?,
             address = ?, specialty_or_products = ?, payment_terms = ?, notes = ?, updated_at = ?
           WHERE id = ? AND workspace_id = ?`
        )
        .bind(
          merged.name,
          merged.category,
          asOptStr(merged.contactName),
          asOptStr(merged.taxId),
          asOptStr(merged.phone),
          asOptStr(merged.email),
          asOptStr(merged.address),
          asOptStr(merged.specialtyOrProducts),
          asOptStr(merged.paymentTerms),
          asOptStr(merged.notes),
          merged.updatedAt,
          id,
          wsId
        )
        .run();
      const updated = await env.DB.prepare(`SELECT * FROM providers WHERE id = ?`).bind(id).first();
      return json({ ok: true, provider: updated ? mapProviderRow(updated) : null });
    }
    if (method === 'DELETE') {
      return handleSoftDeleteById(env.DB, 'providers', wsId, id);
    }
  }

  // Appointments
  if (path === '/api/appointments') {
    if (method === 'GET') {
      const res = await env.DB
        .prepare(
          `SELECT * FROM appointments WHERE workspace_id = ? AND deleted_at IS NULL ORDER BY date ASC, start_time ASC`
        )
        .bind(wsId)
        .all();
      return json({ ok: true, appointments: res.results.map(mapAppointmentRow) });
    }
    if (method === 'POST') {
      const body = await readJsonBody(request);
      if (!body) return errorJson('Datos inválidos.');
      const patientName = asOptStr(body.patientName);
      const date = asOptStr(body.date);
      if (!patientName || !date) return errorJson('Paciente y fecha son obligatorios.');
      const now = Date.now();
      const id = asOptStr(body.id) || generateRecordId('apt');
      await env.DB
        .prepare(
          `INSERT INTO appointments (
             id, workspace_id, patient_id, patient_name, provider_id, provider_name,
             professional_id, professional_name, date, start_time, duration_min, procedure,
             status, notes, source_session_id, auto_captured, google_event_id, google_synced_at,
             created_at, updated_at, deleted_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)`
        )
        .bind(
          id,
          wsId,
          asOptStr(body.patientId),
          patientName,
          asOptStr(body.providerId),
          asOptStr(body.providerName),
          asOptStr(body.professionalId),
          asOptStr(body.professionalName),
          date,
          asOptStr(body.startTime) || '09:00',
          asOptNum(body.durationMin) ?? 30,
          asOptStr(body.procedure) || 'Consulta',
          asOptStr(body.status) || 'pending',
          asOptStr(body.notes),
          asOptStr(body.sourceSessionId),
          body.autoCaptured ? 1 : 0,
          asOptStr(body.googleEventId),
          asOptNum(body.googleSyncedAt),
          asOptNum(body.createdAt) || now,
          now
        )
        .run();
      const row = await env.DB.prepare(`SELECT * FROM appointments WHERE id = ?`).bind(id).first();
      return json({ ok: true, appointment: row ? mapAppointmentRow(row) : null }, 201);
    }
  }

  const appointmentMatch = /^\/api\/appointments\/([^/]+)$/.exec(path);
  if (appointmentMatch) {
    const id = decodeURIComponent(appointmentMatch[1]);
    if (method === 'PATCH') {
      const existingRow = await env.DB
        .prepare(`SELECT * FROM appointments WHERE id = ? AND workspace_id = ? AND deleted_at IS NULL LIMIT 1`)
        .bind(id, wsId)
        .first<Record<string, unknown>>();
      if (!existingRow) return errorJson('Turno no encontrado.', 404);
      const body = await readJsonBody(request);
      if (!body) return errorJson('Datos inválidos.');
      const curr = mapAppointmentRow(existingRow);
      const merged = { ...curr, ...body, id, workspaceId: wsId, updatedAt: Date.now() };
      await env.DB
        .prepare(
          `UPDATE appointments SET
             patient_id = ?, patient_name = ?, provider_id = ?, provider_name = ?,
             professional_id = ?, professional_name = ?, date = ?, start_time = ?,
             duration_min = ?, procedure = ?, status = ?, notes = ?,
             google_event_id = ?, google_synced_at = ?, updated_at = ?
           WHERE id = ? AND workspace_id = ?`
        )
        .bind(
          asOptStr(merged.patientId),
          merged.patientName,
          asOptStr(merged.providerId),
          asOptStr(merged.providerName),
          asOptStr(merged.professionalId),
          asOptStr(merged.professionalName),
          merged.date,
          merged.startTime,
          merged.durationMin,
          merged.procedure,
          merged.status,
          asOptStr(merged.notes),
          asOptStr(merged.googleEventId),
          asOptNum(merged.googleSyncedAt),
          merged.updatedAt,
          id,
          wsId
        )
        .run();
      const updated = await env.DB.prepare(`SELECT * FROM appointments WHERE id = ?`).bind(id).first();
      return json({ ok: true, appointment: updated ? mapAppointmentRow(updated) : null });
    }
    if (method === 'DELETE') {
      return handleSoftDeleteById(env.DB, 'appointments', wsId, id);
    }
  }

  // Sessions & Transcripts
  if (path === '/api/sessions') {
    if (method === 'GET') {
      const res = await env.DB
        .prepare(`SELECT * FROM sessions WHERE workspace_id = ? AND deleted_at IS NULL ORDER BY created_at DESC`)
        .bind(wsId)
        .all();
      return json({ ok: true, sessions: res.results.map(mapSessionRow) });
    }
    if (method === 'POST') {
      const body = await readJsonBody(request);
      if (!body) return errorJson('Datos inválidos.');
      const now = Date.now();
      const id = asOptStr(body.id) || generateRecordId('ses');
      await env.DB
        .prepare(
          `INSERT INTO sessions (
             id, workspace_id, title, reference, patient_id, intake_target, status, transcription_mode,
             duration_sec, consent_given, clinical_note_json, audio_file_name,
             audio_deleted, error, created_at, updated_at, deleted_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)`
        )
        .bind(
          id,
          wsId,
          asOptStr(body.title) || 'Consulta odontológica',
          asOptStr(body.reference),
          asOptStr(body.patientId),
          asOptStr(body.intakeTarget),
          asOptStr(body.status) || 'recorded',
          'dental',
          asOptNum(body.durationSec) ?? 0,
          body.consentGiven ? 1 : 0,
          body.clinicalNote ? JSON.stringify(body.clinicalNote) : null,
          asOptStr(body.audioFileName),
          body.audioDeleted ? 1 : 0,
          asOptStr(body.error),
          asOptNum(body.createdAt) || now,
          now
        )
        .run();
      const row = await env.DB.prepare(`SELECT * FROM sessions WHERE id = ?`).bind(id).first();
      return json({ ok: true, session: row ? mapSessionRow(row) : null }, 201);
    }
  }

  if (path === '/api/transcripts' && method === 'GET') {
    const ifNoneMatch = request.headers.get('If-None-Match');
    let checkState: ExportRateLimitState | null = null;
    let fullState: ExportRateLimitState | null = null;

    // El cupo se valida antes de tocar la base: una ráfaga de solicitudes
    // bloqueadas no llega a ejecutar ni siquiera el agregado del ETag.
    if (ifNoneMatch) {
      checkState = await consumeExportRateLimit(
        env.DB,
        wsId,
        TRANSCRIPTS_CHECK_LIMIT.action,
        TRANSCRIPTS_CHECK_LIMIT.maxRequests,
        TRANSCRIPTS_CHECK_LIMIT.windowMs
      );
      if (!checkState.allowed) {
        return exportRateLimitResponse(
          checkState,
          'BACKUP_CHECK_RATE_LIMITED',
          `Demasiadas verificaciones de respaldo en poco tiempo. Esperá ${checkState.retryAfterSeconds} segundos y volvé a intentar.`
        );
      }
    } else {
      fullState = await consumeExportRateLimit(
        env.DB,
        wsId,
        TRANSCRIPTS_FULL_EXPORT_LIMIT.action,
        TRANSCRIPTS_FULL_EXPORT_LIMIT.maxRequests,
        TRANSCRIPTS_FULL_EXPORT_LIMIT.windowMs
      );
      if (!fullState.allowed) {
        return exportRateLimitResponse(
          fullState,
          'BACKUP_RATE_LIMITED',
          `Para proteger la base de datos, limitamos los respaldos completos a ${fullState.limit} cada 10 minutos. Esperá ${fullState.retryAfterSeconds} segundos; si no hubo cambios, podés reutilizar el último respaldo.`
        );
      }
    }

    const version = await getWorkspaceTranscriptsEtag(env.DB, wsId);

    if (ifNoneMatch && checkState && ifNoneMatchIncludes(ifNoneMatch, version.etag)) {
      return new Response(null, {
        status: 304,
        headers: {
          ETag: version.etag,
          'Cache-Control': 'private, no-store',
          ...exportRateLimitHeaders(checkState),
        },
      });
    }

    // Un ETag desactualizado (o la ausencia de ETag) obliga a enviar el
    // contenido completo: también consume el cupo de descargas completas.
    if (!fullState) {
      fullState = await consumeExportRateLimit(
        env.DB,
        wsId,
        TRANSCRIPTS_FULL_EXPORT_LIMIT.action,
        TRANSCRIPTS_FULL_EXPORT_LIMIT.maxRequests,
        TRANSCRIPTS_FULL_EXPORT_LIMIT.windowMs
      );
      if (!fullState.allowed) {
        return exportRateLimitResponse(
          fullState,
          'BACKUP_RATE_LIMITED',
          `Para proteger la base de datos, limitamos los respaldos completos a ${fullState.limit} cada 10 minutos. Esperá ${fullState.retryAfterSeconds} segundos; si no hubo cambios, podés reutilizar el último respaldo.`
        );
      }
    }

    const res = await env.DB
      .prepare(
        `SELECT ts.*
         FROM transcript_segments ts
         INNER JOIN sessions s ON s.id = ts.session_id
         WHERE ts.workspace_id = ? AND s.workspace_id = ? AND s.deleted_at IS NULL
         ORDER BY s.created_at DESC, ts.start_sec ASC`
      )
      .bind(wsId, wsId)
      .all();
    return json(
      { ok: true, segments: res.results.map(mapTranscriptSegmentRow) },
      200,
      {
        ETag: version.etag,
        ...exportRateLimitHeaders(fullState),
      }
    );
  }

  const sessionTranscriptsMatch = /^\/api\/sessions\/([^/]+)\/transcripts$/.exec(path);
  if (sessionTranscriptsMatch) {
    const sessionId = decodeURIComponent(sessionTranscriptsMatch[1]);
    const ownSession = await env.DB
      .prepare(`SELECT id FROM sessions WHERE id = ? AND workspace_id = ? LIMIT 1`)
      .bind(sessionId, wsId)
      .first();
    if (!ownSession) return errorJson('Sesión no encontrada.', 404);

    if (method === 'GET') {
      const res = await env.DB
        .prepare(
          `SELECT * FROM transcript_segments WHERE session_id = ? AND workspace_id = ? ORDER BY start_sec ASC`
        )
        .bind(sessionId, wsId)
        .all();
      return json({ ok: true, segments: res.results.map(mapTranscriptSegmentRow) });
    }
    if (method === 'POST' || method === 'PUT') {
      const body = await readJsonBody(request);
      const rawList = Array.isArray(body?.segments)
        ? body.segments
        : body && typeof body.text === 'string'
        ? [body]
        : [];
      const statements = [];
      if (method === 'PUT' || body?.replace === true) {
        statements.push(
          env.DB
            .prepare(`DELETE FROM transcript_segments WHERE session_id = ? AND workspace_id = ?`)
            .bind(sessionId, wsId)
        );
      }
      const now = Date.now();
      // Los ids de segmento los propone el cliente. Si un id ya pertenece a
      // otra sesión u otro consultorio, no se reemplaza esa fila: se genera un
      // id nuevo para el segmento entrante.
      const uniqueRequestedIds = Array.from(
        new Set(
          rawList
            .map((item) => (item && typeof item === 'object' ? asOptStr((item as JsonObject).id) : null))
            .filter((value): value is string => Boolean(value && value.length <= 200))
        )
      );
      const conflictingIds = new Set<string>();
      for (let i = 0; i < uniqueRequestedIds.length; i += 80) {
        const chunk = uniqueRequestedIds.slice(i, i + 80);
        const placeholders = chunk.map(() => '?').join(', ');
        const conflicts = await env.DB
          .prepare(
            `SELECT id FROM transcript_segments
             WHERE id IN (${placeholders})
               AND NOT (workspace_id = ? AND session_id = ?)`
          )
          .bind(...chunk, wsId, sessionId)
          .all<{ id: string }>();
        for (const row of conflicts.results) conflictingIds.add(row.id);
      }
      for (const item of rawList) {
        if (!item || typeof item !== 'object') continue;
        const seg = item as JsonObject;
        const requestedId = asOptStr(seg.id);
        const segmentId =
          requestedId && requestedId.length <= 200 && !conflictingIds.has(requestedId)
            ? requestedId
            : generateRecordId('seg');
        statements.push(
          env.DB
            .prepare(
              `INSERT INTO transcript_segments (
                 id, workspace_id, session_id, start_sec, end_sec, text, original_text, speaker, edited, created_at, updated_at
               ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
               ON CONFLICT(id) DO UPDATE SET
                 workspace_id = excluded.workspace_id,
                 session_id = excluded.session_id,
                 start_sec = excluded.start_sec,
                 end_sec = excluded.end_sec,
                 text = excluded.text,
                 original_text = excluded.original_text,
                 speaker = excluded.speaker,
                 edited = excluded.edited,
                 created_at = excluded.created_at,
                 updated_at = excluded.updated_at
               WHERE transcript_segments.workspace_id = excluded.workspace_id
                 AND transcript_segments.session_id = excluded.session_id`
            )
            .bind(
              segmentId,
              wsId,
              sessionId,
              asOptNum(seg.start) ?? 0,
              asOptNum(seg.end) ?? 0,
              String(seg.text || ''),
              String(seg.originalText || seg.text || ''),
              asOptStr(seg.speaker),
              seg.edited ? 1 : 0,
              asOptNum(seg.createdAt) || now,
              asOptNum(seg.updatedAt) || now
            )
        );
      }
      if (statements.length > 0) {
        await env.DB.batch(statements);
      }
      const res = await env.DB
        .prepare(
          `SELECT * FROM transcript_segments WHERE session_id = ? AND workspace_id = ? ORDER BY start_sec ASC`
        )
        .bind(sessionId, wsId)
        .all();
      return json({ ok: true, segments: res.results.map(mapTranscriptSegmentRow) });
    }
    if (method === 'DELETE') {
      await env.DB
        .prepare(`DELETE FROM transcript_segments WHERE session_id = ? AND workspace_id = ?`)
        .bind(sessionId, wsId)
        .run();
      return json({ ok: true });
    }
  }

  const sessionMatch = /^\/api\/sessions\/([^/]+)$/.exec(path);
  if (sessionMatch) {
    const id = decodeURIComponent(sessionMatch[1]);
    if (method === 'GET') {
      const row = await env.DB
        .prepare(`SELECT * FROM sessions WHERE id = ? AND workspace_id = ? AND deleted_at IS NULL LIMIT 1`)
        .bind(id, wsId)
        .first();
      if (!row) return errorJson('Sesión no encontrada.', 404);
      return json({ ok: true, session: mapSessionRow(row) });
    }
    if (method === 'PATCH') {
      const existingRow = await env.DB
        .prepare(`SELECT * FROM sessions WHERE id = ? AND workspace_id = ? AND deleted_at IS NULL LIMIT 1`)
        .bind(id, wsId)
        .first<Record<string, unknown>>();
      if (!existingRow) return errorJson('Sesión no encontrada.', 404);
      const body = await readJsonBody(request);
      if (!body) return errorJson('Datos inválidos.');
      const curr = mapSessionRow(existingRow);
      const merged = { ...curr, ...body, id, workspaceId: wsId, updatedAt: Date.now() };
      // Al salir de un estado de error sin mandar un error explícito, limpiamos
      // el mensaje anterior para no arrastrarlo a una sesión ya transcrita.
      const nextStatus = typeof body.status === 'string' ? body.status : undefined;
      const hasExplicitError = Object.prototype.hasOwnProperty.call(body, 'error');
      if (nextStatus && nextStatus !== 'error' && !hasExplicitError) {
        merged.error = undefined;
      }
      await env.DB
        .prepare(
          `UPDATE sessions SET
             title = ?, reference = ?, patient_id = ?, intake_target = ?, status = ?,
             duration_sec = ?, consent_given = ?, clinical_note_json = ?, audio_file_name = ?,
             audio_deleted = ?, error = ?, updated_at = ?
           WHERE id = ? AND workspace_id = ?`
        )
        .bind(
          merged.title,
          asOptStr(merged.reference),
          asOptStr(merged.patientId),
          asOptStr(merged.intakeTarget),
          merged.status,
          merged.durationSec,
          merged.consentGiven ? 1 : 0,
          merged.clinicalNote ? JSON.stringify(merged.clinicalNote) : null,
          asOptStr(merged.audioFileName),
          merged.audioDeleted ? 1 : 0,
          asOptStr(merged.error),
          merged.updatedAt,
          id,
          wsId
        )
        .run();
      const updated = await env.DB.prepare(`SELECT * FROM sessions WHERE id = ?`).bind(id).first();
      return json({ ok: true, session: updated ? mapSessionRow(updated) : null });
    }
    if (method === 'DELETE') {
      return handleSoftDeleteById(env.DB, 'sessions', wsId, id);
    }
  }

  const transcriptMatch = /^\/api\/transcripts\/([^/]+)$/.exec(path);
  if (transcriptMatch) {
    const id = decodeURIComponent(transcriptMatch[1]);
    if (method === 'PATCH') {
      const body = await readJsonBody(request);
      if (!body) return errorJson('Datos inválidos.');
      const now = Date.now();
      if (typeof body.text === 'string') {
        await env.DB
          .prepare(
            `UPDATE transcript_segments SET text = ?, edited = 1, updated_at = ? WHERE id = ? AND workspace_id = ?`
          )
          .bind(body.text, now, id, wsId)
          .run();
      }
      if ('speaker' in body) {
        await env.DB
          .prepare(
            `UPDATE transcript_segments SET speaker = ?, updated_at = ? WHERE id = ? AND workspace_id = ?`
          )
          .bind(asOptStr(body.speaker), now, id, wsId)
          .run();
      }
      return json({ ok: true });
    }
    if (method === 'DELETE') {
      await env.DB
        .prepare(`DELETE FROM transcript_segments WHERE id = ? AND workspace_id = ?`)
        .bind(id, wsId)
        .run();
      return json({ ok: true });
    }
  }

  // Clinic Professionals
  if (path === '/api/professionals') {
    if (method === 'GET') {
      const res = await env.DB
        .prepare(
          `SELECT * FROM clinic_professionals WHERE workspace_id = ? AND deleted_at IS NULL ORDER BY created_at ASC`
        )
        .bind(wsId)
        .all();
      return json({ ok: true, professionals: res.results.map(mapProfessionalRow) });
    }
    if (method === 'POST') {
      const body = await readJsonBody(request);
      if (!body) return errorJson('Datos inválidos.');
      const fullName = asOptStr(body.fullName);
      if (!fullName) return errorJson('El nombre del profesional es obligatorio.');
      const now = Date.now();
      const id = asOptStr(body.id) || generateRecordId('prof');
      await env.DB
        .prepare(
          `INSERT INTO clinic_professionals (
             id, workspace_id, name, specialty, license_number, role, email, phone, color,
             can_view_finance, active, created_at, updated_at, deleted_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)`
        )
        .bind(
          id,
          wsId,
          fullName,
          asOptStr(body.specialty),
          asOptStr(body.licenseNumber),
          asOptStr(body.role) || 'odontologo',
          asOptStr(body.email),
          asOptStr(body.phone),
          asOptStr(body.agendaColor) || '#0d9488',
          body.canViewFinance ? 1 : 0,
          body.active === false ? 0 : 1,
          asOptNum(body.createdAt) || now,
          now
        )
        .run();
      const row = await env.DB.prepare(`SELECT * FROM clinic_professionals WHERE id = ?`).bind(id).first();
      return json({ ok: true, professional: row ? mapProfessionalRow(row) : null }, 201);
    }
  }

  const professionalMatch = /^\/api\/professionals\/([^/]+)$/.exec(path);
  if (professionalMatch) {
    const id = decodeURIComponent(professionalMatch[1]);
    if (method === 'PATCH') {
      const existingRow = await env.DB
        .prepare(`SELECT * FROM clinic_professionals WHERE id = ? AND workspace_id = ? AND deleted_at IS NULL LIMIT 1`)
        .bind(id, wsId)
        .first<Record<string, unknown>>();
      if (!existingRow) return errorJson('Profesional no encontrado.', 404);
      const body = await readJsonBody(request);
      if (!body) return errorJson('Datos inválidos.');
      const curr = mapProfessionalRow(existingRow);
      const merged = { ...curr, ...body, id, workspaceId: wsId, updatedAt: Date.now() };
      await env.DB
        .prepare(
          `UPDATE clinic_professionals SET
             name = ?, specialty = ?, license_number = ?, role = ?, email = ?, phone = ?,
             color = ?, can_view_finance = ?, active = ?, updated_at = ?
           WHERE id = ? AND workspace_id = ?`
        )
        .bind(
          merged.fullName,
          asOptStr(merged.specialty),
          asOptStr(merged.licenseNumber),
          merged.role,
          asOptStr(merged.email),
          asOptStr(merged.phone),
          merged.agendaColor,
          merged.canViewFinance ? 1 : 0,
          merged.active ? 1 : 0,
          merged.updatedAt,
          id,
          wsId
        )
        .run();
      const updated = await env.DB
        .prepare(`SELECT * FROM clinic_professionals WHERE id = ?`)
        .bind(id)
        .first();
      return json({ ok: true, professional: updated ? mapProfessionalRow(updated) : null });
    }
    if (method === 'DELETE') {
      return handleSoftDeleteById(env.DB, 'clinic_professionals', wsId, id);
    }
  }

  // Clinical Evolutions (shared-patient writable)
  if (path === '/api/evolutions' && method === 'POST') {
    const body = await readJsonBody(request);
    if (!body) return errorJson('Datos inválidos.');
    const patientId = asOptStr(body.patientId);
    const procedure = asOptStr(body.procedure);
    if (!patientId || !procedure) return errorJson('Paciente y procedimiento son obligatorios.');
    const access = await hasPatientAccess(env.DB, wsId, patientId);
    if (!access.allowed) return errorJson('No tenés acceso a este paciente.', 403);
    const toothParsed = parseFdiField(body.toothFdi);
    if (toothParsed.error) return errorJson(toothParsed.error);
    const now = Date.now();
    const id = asOptStr(body.id) || generateRecordId('evo');
    try {
      await env.DB
        .prepare(
          `INSERT INTO clinical_evolutions (
             id, workspace_id, patient_id, date, tooth_fdi, procedure, description,
             highlight_color, professional_id, professional_name, author_user_id, author_workspace_id,
             session_id, source_treatment_plan_id, source_treatment_item_id, created_at, updated_at, deleted_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)`
        )
        .bind(
          id,
          wsId,
          patientId,
          asOptStr(body.date) || new Date().toISOString().slice(0, 10),
          toothParsed.value,
          procedure,
          String(body.description || ''),
          asOptStr(body.highlightColor) || 'default',
          asOptStr(body.professionalId),
          asOptStr(body.professionalName) || auth.fullName,
          auth.userId,
          wsId,
          asOptStr(body.sourceSessionId),
          asOptStr(body.sourceTreatmentPlanId),
          asOptStr(body.sourceTreatmentItemId),
          asOptNum(body.createdAt) || now,
          now
        )
        .run();
    } catch (err) {
      if (isUniqueConstraintError(err)) {
        return errorJson('Ya hay una evolución registrada para esta prestación.', 409);
      }
      throw err;
    }
    const row = await env.DB.prepare(`SELECT * FROM clinical_evolutions WHERE id = ?`).bind(id).first();
    return json({ ok: true, evolution: row ? mapEvolutionRow(row) : null }, 201);
  }

  const evolutionMatch = /^\/api\/evolutions\/([^/]+)$/.exec(path);
  if (evolutionMatch) {
    const id = decodeURIComponent(evolutionMatch[1]);
    if (method === 'PATCH') {
      const existingRow = await env.DB
        .prepare(`SELECT * FROM clinical_evolutions WHERE id = ? AND workspace_id = ? AND deleted_at IS NULL LIMIT 1`)
        .bind(id, wsId)
        .first<Record<string, unknown>>();
      if (!existingRow) return errorJson('Evolución no encontrada.', 404);
      const body = await readJsonBody(request);
      if (!body) return errorJson('Datos inválidos.');
      const curr = mapEvolutionRow(existingRow);
      const merged = { ...curr, ...body, id, workspaceId: wsId, updatedAt: Date.now() };
      const toothParsed = parseFdiField(merged.toothFdi);
      if (toothParsed.error) return errorJson(toothParsed.error);
      await env.DB
        .prepare(
          `UPDATE clinical_evolutions SET
             date = ?, tooth_fdi = ?, procedure = ?, description = ?, highlight_color = ?,
             professional_id = ?, professional_name = ?, updated_at = ?
           WHERE id = ? AND workspace_id = ?`
        )
        .bind(
          merged.date,
          toothParsed.value,
          merged.procedure,
          merged.description,
          merged.highlightColor,
          asOptStr(merged.professionalId),
          asOptStr(merged.professionalName),
          merged.updatedAt,
          id,
          wsId
        )
        .run();
      const updated = await env.DB.prepare(`SELECT * FROM clinical_evolutions WHERE id = ?`).bind(id).first();
      return json({ ok: true, evolution: updated ? mapEvolutionRow(updated) : null });
    }
    if (method === 'DELETE') {
      return handleSoftDeleteById(env.DB, 'clinical_evolutions', wsId, id);
    }
  }

  // Odontograms
  if (path === '/api/odontograms' && method === 'POST') {
    const body = await readJsonBody(request);
    if (!body) return errorJson('Datos inválidos.');
    const patientId = asOptStr(body.patientId);
    if (!patientId) return errorJson('Falta el paciente.');
    const access = await hasPatientAccess(env.DB, wsId, patientId);
    if (!access.allowed) return errorJson('Sin acceso al paciente.', 403);
    const now = Date.now();
    const id = asOptStr(body.id) || generateRecordId('odo');
    await env.DB
      .prepare(
        `INSERT INTO odontograms (
           id, workspace_id, patient_id, label, dentition, teeth_json, notes,
           created_by, author_user_id, author_workspace_id, created_at, updated_at, deleted_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)`
      )
      .bind(
        id,
        wsId,
        patientId,
        asOptStr(body.label) || 'Odontograma',
        asOptStr(body.dentition) || 'adulto',
        JSON.stringify(body.teeth && typeof body.teeth === 'object' ? body.teeth : {}),
        asOptStr(body.notes),
        asOptStr(body.createdBy) || auth.fullName,
        auth.userId,
        wsId,
        asOptNum(body.createdAt) || now,
        now
      )
      .run();
    const row = await env.DB.prepare(`SELECT * FROM odontograms WHERE id = ?`).bind(id).first();
    return json({ ok: true, odontogram: row ? mapOdontogramRow(row) : null }, 201);
  }

  const odontogramMatch = /^\/api\/odontograms\/([^/]+)$/.exec(path);
  if (odontogramMatch) {
    const id = decodeURIComponent(odontogramMatch[1]);
    if (method === 'PATCH') {
      const existingRow = await env.DB
        .prepare(`SELECT * FROM odontograms WHERE id = ? AND workspace_id = ? AND deleted_at IS NULL LIMIT 1`)
        .bind(id, wsId)
        .first<Record<string, unknown>>();
      if (!existingRow) return errorJson('Odontograma no encontrado.', 404);
      const body = await readJsonBody(request);
      if (!body) return errorJson('Datos inválidos.');
      const curr = mapOdontogramRow(existingRow);
      const merged = { ...curr, ...body, id, workspaceId: wsId, updatedAt: Date.now() };
      await env.DB
        .prepare(
          `UPDATE odontograms SET label = ?, dentition = ?, teeth_json = ?, notes = ?, updated_at = ?
           WHERE id = ? AND workspace_id = ?`
        )
        .bind(
          merged.label,
          merged.dentition,
          JSON.stringify(merged.teeth || {}),
          asOptStr(merged.notes),
          merged.updatedAt,
          id,
          wsId
        )
        .run();
      const updated = await env.DB.prepare(`SELECT * FROM odontograms WHERE id = ?`).bind(id).first();
      return json({ ok: true, odontogram: updated ? mapOdontogramRow(updated) : null });
    }
    if (method === 'DELETE') {
      return handleSoftDeleteById(env.DB, 'odontograms', wsId, id);
    }
  }

  // Periodontograms
  if (path === '/api/periodontograms' && method === 'POST') {
    const body = await readJsonBody(request);
    if (!body) return errorJson('Datos inválidos.');
    const patientId = asOptStr(body.patientId);
    if (!patientId) return errorJson('Falta el paciente.');
    const access = await hasPatientAccess(env.DB, wsId, patientId);
    if (!access.allowed) return errorJson('Sin acceso al paciente.', 403);
    const now = Date.now();
    const id = asOptStr(body.id) || generateRecordId('perio');
    await env.DB
      .prepare(
        `INSERT INTO periodontograms (
           id, workspace_id, patient_id, label, sites_json, notes,
           created_by, author_user_id, author_workspace_id, created_at, updated_at, deleted_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)`
      )
      .bind(
        id,
        wsId,
        patientId,
        asOptStr(body.label) || 'Periodontograma',
        JSON.stringify(body.teeth && typeof body.teeth === 'object' ? body.teeth : {}),
        asOptStr(body.notes),
        asOptStr(body.createdBy) || auth.fullName,
        auth.userId,
        wsId,
        asOptNum(body.createdAt) || now,
        now
      )
      .run();
    const row = await env.DB.prepare(`SELECT * FROM periodontograms WHERE id = ?`).bind(id).first();
    return json({ ok: true, periodontogram: row ? mapPeriodontogramRow(row) : null }, 201);
  }

  const periodontogramMatch = /^\/api\/periodontograms\/([^/]+)$/.exec(path);
  if (periodontogramMatch) {
    const id = decodeURIComponent(periodontogramMatch[1]);
    if (method === 'PATCH') {
      const existingRow = await env.DB
        .prepare(`SELECT * FROM periodontograms WHERE id = ? AND workspace_id = ? AND deleted_at IS NULL LIMIT 1`)
        .bind(id, wsId)
        .first<Record<string, unknown>>();
      if (!existingRow) return errorJson('Periodontograma no encontrado.', 404);
      const body = await readJsonBody(request);
      if (!body) return errorJson('Datos inválidos.');
      const curr = mapPeriodontogramRow(existingRow);
      const merged = { ...curr, ...body, id, workspaceId: wsId, updatedAt: Date.now() };
      await env.DB
        .prepare(
          `UPDATE periodontograms SET label = ?, sites_json = ?, notes = ?, updated_at = ?
           WHERE id = ? AND workspace_id = ?`
        )
        .bind(
          merged.label,
          JSON.stringify(merged.teeth || {}),
          asOptStr(merged.notes),
          merged.updatedAt,
          id,
          wsId
        )
        .run();
      const updated = await env.DB.prepare(`SELECT * FROM periodontograms WHERE id = ?`).bind(id).first();
      return json({ ok: true, periodontogram: updated ? mapPeriodontogramRow(updated) : null });
    }
    if (method === 'DELETE') {
      return handleSoftDeleteById(env.DB, 'periodontograms', wsId, id);
    }
  }

  // Treatment plans
  if (path === '/api/treatment-plans' && method === 'POST') {
    const body = await readJsonBody(request);
    if (!body) return errorJson('Datos inválidos.');
    const patientId = asOptStr(body.patientId);
    const title = asOptStr(body.title);
    if (!patientId || !title) return errorJson('Paciente y título son obligatorios.');
    const itemsParsed = normalizeTreatmentPlanItems(Array.isArray(body.items) ? body.items : []);
    if (itemsParsed.error) return errorJson(itemsParsed.error);
    const now = Date.now();
    const id = asOptStr(body.id) || generateRecordId('plan');
    await env.DB
      .prepare(
        `INSERT INTO treatment_plans (
           id, workspace_id, patient_id, patient_name, title, items_json, currency,
           status, professional_id, professional_name, notes, valid_until, created_at, updated_at, deleted_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)`
      )
      .bind(
        id,
        wsId,
        patientId,
        asOptStr(body.patientName) || 'Paciente',
        title,
        JSON.stringify(itemsParsed.items),
        asOptStr(body.currency) || 'UYU',
        asOptStr(body.status) || 'borrador',
        asOptStr(body.professionalId),
        asOptStr(body.professionalName),
        asOptStr(body.notes),
        asOptStr(body.validUntil),
        asOptNum(body.createdAt) || now,
        now
      )
      .run();
    const row = await env.DB.prepare(`SELECT * FROM treatment_plans WHERE id = ?`).bind(id).first();
    return json({ ok: true, plan: row ? mapTreatmentPlanRow(row) : null }, 201);
  }

  const planMatch = /^\/api\/treatment-plans\/([^/]+)$/.exec(path);
  if (planMatch) {
    const id = decodeURIComponent(planMatch[1]);
    if (method === 'PATCH') {
      const existingRow = await env.DB
        .prepare(`SELECT * FROM treatment_plans WHERE id = ? AND workspace_id = ? AND deleted_at IS NULL LIMIT 1`)
        .bind(id, wsId)
        .first<Record<string, unknown>>();
      if (!existingRow) return errorJson('Presupuesto no encontrado.', 404);
      const body = await readJsonBody(request);
      if (!body) return errorJson('Datos inválidos.');
      const curr = mapTreatmentPlanRow(existingRow);
      const merged = { ...curr, ...body, id, workspaceId: wsId, updatedAt: Date.now() };
      const itemsParsed = normalizeTreatmentPlanItems(merged.items || []);
      if (itemsParsed.error) return errorJson(itemsParsed.error);
      await env.DB
        .prepare(
          `UPDATE treatment_plans SET
             patient_name = ?, title = ?, items_json = ?, currency = ?, status = ?,
             professional_id = ?, professional_name = ?, notes = ?, valid_until = ?, updated_at = ?
           WHERE id = ? AND workspace_id = ?`
        )
        .bind(
          merged.patientName,
          merged.title,
          JSON.stringify(itemsParsed.items),
          merged.currency,
          merged.status,
          asOptStr(merged.professionalId),
          asOptStr(merged.professionalName),
          asOptStr(merged.notes),
          asOptStr(merged.validUntil),
          merged.updatedAt,
          id,
          wsId
        )
        .run();
      const updated = await env.DB.prepare(`SELECT * FROM treatment_plans WHERE id = ?`).bind(id).first();
      return json({ ok: true, plan: updated ? mapTreatmentPlanRow(updated) : null });
    }
    if (method === 'DELETE') {
      return handleSoftDeleteById(env.DB, 'treatment_plans', wsId, id);
    }
  }

  // Atomic treatment record: charge + optional clinical evolution in one D1 batch
  if (path === '/api/treatments/record' && method === 'POST') {
    const body = await readJsonBody(request);
    if (!body) return errorJson('Datos inválidos.');
    const txRaw = body.transaction;
    if (!txRaw || typeof txRaw !== 'object' || Array.isArray(txRaw)) {
      return errorJson('Faltan los datos del movimiento.');
    }
    const txInput = txRaw as Record<string, unknown>;
    const concept = asOptStr(txInput.concept);
    const amount = asOptNum(txInput.amount);
    if (!concept) return errorJson('El concepto es obligatorio.');
    if (amount === null || amount < 0) return errorJson('Ingresá un monto válido.');
    const txType = asOptStr(txInput.type) || 'charge';
    const txCurrency = asOptStr(txInput.currency) || 'UYU';
    const patientId = asOptStr(txInput.patientId);
    if (patientId) {
      const access = await hasPatientAccess(env.DB, wsId, patientId);
      if (!access.allowed) return errorJson('No tenés acceso a este paciente.', 403);
    }

    let evolutionInput: Record<string, unknown> | null = null;
    if (body.evolution !== undefined && body.evolution !== null) {
      if (typeof body.evolution !== 'object' || Array.isArray(body.evolution)) {
        return errorJson('Datos inválidos.');
      }
      evolutionInput = body.evolution as Record<string, unknown>;
    }

    let evoPatientId: string | null = null;
    let evoProcedure: string | null = null;
    let evoTooth: string | null = null;
    let evoDescription = '';
    let evoHighlight = 'default';
    if (evolutionInput) {
      if (!patientId) return errorJson('La evolución clínica requiere un paciente.');
      const requestedPatientId = asOptStr(evolutionInput.patientId);
      if (requestedPatientId && requestedPatientId !== patientId) {
        return errorJson('El paciente de la evolución no coincide con el movimiento.');
      }
      evoPatientId = patientId;
      evoProcedure = asOptStr(evolutionInput.procedure);
      if (!evoProcedure) return errorJson('La prestación de la evolución es obligatoria.');
      const toothParsed = parseFdiField(evolutionInput.toothFdi);
      if (toothParsed.error) return errorJson(toothParsed.error);
      evoTooth = toothParsed.value;
      evoDescription = String(evolutionInput.description || '');
      evoHighlight = asOptStr(evolutionInput.highlightColor) || 'default';
    }

    const now = Date.now();
    const txId = asOptStr(txInput.id) || generateRecordId('tx');
    const evoId = evolutionInput ? asOptStr(evolutionInput.id) || generateRecordId('evo') : null;
    const sourceTreatmentPlanId =
      asOptStr(evolutionInput?.sourceTreatmentPlanId) ?? asOptStr(txInput.sourceTreatmentPlanId);
    const sourceTreatmentItemId =
      asOptStr(evolutionInput?.sourceTreatmentItemId) ?? asOptStr(txInput.sourceTreatmentItemId);

    const statements = [
      env.DB
        .prepare(
          `INSERT INTO financial_transactions (
             id, workspace_id, date, type, concept, amount, currency, payment_method,
             patient_id, patient_name, receipt_number, treatment_plan_id, source_treatment_item_id,
             professional_id, professional_name, notes, created_at, updated_at, deleted_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)`
        )
        .bind(
          txId,
          wsId,
          asOptStr(txInput.date) || new Date().toISOString().slice(0, 10),
          txType,
          concept,
          amount,
          txCurrency,
          asOptStr(txInput.paymentMethod) || 'efectivo',
          patientId,
          asOptStr(txInput.patientName),
          asOptStr(txInput.receiptNumber),
          sourceTreatmentPlanId,
          sourceTreatmentItemId,
          asOptStr(txInput.professionalId),
          asOptStr(txInput.professionalName),
          asOptStr(txInput.notes),
          asOptNum(txInput.createdAt) || now,
          now
        ),
    ];
    if (evolutionInput && evoId && evoPatientId && evoProcedure) {
      statements.push(
        env.DB
          .prepare(
            `INSERT INTO clinical_evolutions (
               id, workspace_id, patient_id, date, tooth_fdi, procedure, description,
               highlight_color, professional_id, professional_name, author_user_id, author_workspace_id,
               session_id, source_treatment_plan_id, source_treatment_item_id, created_at, updated_at, deleted_at
             ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)`
          )
          .bind(
            evoId,
            wsId,
            evoPatientId,
            asOptStr(evolutionInput.date) ||
              asOptStr(txInput.date) ||
              new Date().toISOString().slice(0, 10),
            evoTooth,
            evoProcedure,
            evoDescription,
            evoHighlight,
            asOptStr(evolutionInput.professionalId) ?? asOptStr(txInput.professionalId),
            asOptStr(evolutionInput.professionalName) ||
              asOptStr(txInput.professionalName) ||
              auth.fullName,
            auth.userId,
            wsId,
            asOptStr(evolutionInput.sourceSessionId),
            sourceTreatmentPlanId,
            sourceTreatmentItemId,
            asOptNum(evolutionInput.createdAt) || now,
            now
          )
      );
    }

    try {
      await env.DB.batch(statements);
    } catch (err) {
      if (isUniqueConstraintError(err)) {
        return errorJson('Ya existe un registro con ese identificador o prestación.', 409);
      }
      throw err;
    }

    let accruedResult: { commission: ReferralCommission; share: PatientShareLink } | null = null;
    if (txType === 'charge' && patientId && amount > 0) {
      try {
        accruedResult = await accrueDelegationCommissionIfEligible(env.DB, {
          recipientWorkspaceId: wsId,
          patientId,
          sourceType: 'transaction',
          sourceId: txId,
          treatmentConcept: concept,
          amount,
          currency: txCurrency,
          now,
        });
      } catch (err) {
        console.error('No se pudo acreditar la comisión de derivación:', err);
      }
    }

    const [txRow, evoRow] = await Promise.all([
      env.DB.prepare(`SELECT * FROM financial_transactions WHERE id = ?`).bind(txId).first(),
      evoId
        ? env.DB.prepare(`SELECT * FROM clinical_evolutions WHERE id = ?`).bind(evoId).first()
        : Promise.resolve(null),
    ]);
    return json(
      {
        ok: true,
        transaction: txRow ? mapTransactionRow(txRow) : null,
        evolution: evoRow ? mapEvolutionRow(evoRow) : null,
        accruedCommission: accruedResult?.commission || null,
        updatedShare: accruedResult?.share || null,
      },
      201
    );
  }

  // Financial transactions (accrues 10% capped at USD 100 for future treatments on delegated patients)
  if (path === '/api/transactions' && method === 'POST') {
    const body = await readJsonBody(request);
    if (!body) return errorJson('Datos inválidos.');
    const concept = asOptStr(body.concept);
    const amount = asOptNum(body.amount);
    if (!concept || amount === null) return errorJson('Concepto y monto son obligatorios.');
    if (!Number.isFinite(amount) || amount <= 0) {
      return errorJson('El monto debe ser mayor a 0.');
    }
    const now = Date.now();
    const id = asOptStr(body.id) || generateRecordId('tx');
    const txType = asOptStr(body.type) || 'payment';
    if (txType !== 'charge' && txType !== 'payment' && txType !== 'expense') {
      return errorJson('Tipo de movimiento inválido.');
    }
    const txCurrency = asOptStr(body.currency) || 'UYU';
    const patientId = asOptStr(body.patientId);
    if (patientId) {
      const access = await hasPatientAccess(env.DB, wsId, patientId);
      if (!access.allowed) return errorJson('Sin acceso al paciente.', 403);
    }

    await env.DB
      .prepare(
        `INSERT INTO financial_transactions (
           id, workspace_id, date, type, concept, amount, currency, payment_method,
           patient_id, patient_name, receipt_number, treatment_plan_id, source_treatment_item_id,
           professional_id, professional_name, notes, created_at, updated_at, deleted_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)`
      )
      .bind(
        id,
        wsId,
        asOptStr(body.date) || new Date().toISOString().slice(0, 10),
        txType,
        concept,
        amount,
        txCurrency,
        asOptStr(body.paymentMethod) || 'efectivo',
        patientId,
        asOptStr(body.patientName),
        asOptStr(body.receiptNumber),
        asOptStr(body.sourceTreatmentPlanId),
        asOptStr(body.sourceTreatmentItemId),
        asOptStr(body.professionalId),
        asOptStr(body.professionalName),
        asOptStr(body.notes),
        asOptNum(body.createdAt) || now,
        now
      )
      .run();

    let accruedResult: { commission: ReferralCommission; share: PatientShareLink } | null = null;
    if (txType === 'charge' && patientId && amount > 0) {
      accruedResult = await accrueDelegationCommissionIfEligible(env.DB, {
        recipientWorkspaceId: wsId,
        patientId,
        sourceType: 'transaction',
        sourceId: id,
        treatmentConcept: concept,
        amount,
        currency: txCurrency,
        now,
      });
    }

    const row = await env.DB.prepare(`SELECT * FROM financial_transactions WHERE id = ?`).bind(id).first();
    return json(
      {
        ok: true,
        transaction: row ? mapTransactionRow(row) : null,
        accruedCommission: accruedResult?.commission || null,
        updatedShare: accruedResult?.share || null,
      },
      201
    );
  }

  const txMatch = /^\/api\/transactions\/([^/]+)$/.exec(path);
  if (txMatch) {
    const id = decodeURIComponent(txMatch[1]);
    if (method === 'PATCH') {
      const existingRow = await env.DB
        .prepare(`SELECT * FROM financial_transactions WHERE id = ? AND workspace_id = ? AND deleted_at IS NULL LIMIT 1`)
        .bind(id, wsId)
        .first<Record<string, unknown>>();
      if (!existingRow) return errorJson('Movimiento no encontrado.', 404);
      const body = await readJsonBody(request);
      if (!body) return errorJson('Datos inválidos.');
      const curr = mapTransactionRow(existingRow);
      const merged = { ...curr, ...body, id, workspaceId: wsId, updatedAt: Date.now() };
      const nextType = asOptStr(merged.type);
      const nextAmount = asOptNum(merged.amount);
      const nextConcept = asOptStr(merged.concept);
      if (nextType !== 'charge' && nextType !== 'payment' && nextType !== 'expense') {
        return errorJson('Tipo de movimiento inválido.');
      }
      if (!nextConcept) return errorJson('Concepto y monto son obligatorios.');
      if (nextAmount === null || !Number.isFinite(nextAmount) || nextAmount <= 0) {
        return errorJson('El monto debe ser mayor a 0.');
      }
      const nextPatientId = asOptStr(merged.patientId);
      if (nextPatientId) {
        const access = await hasPatientAccess(env.DB, wsId, nextPatientId);
        if (!access.allowed) return errorJson('Sin acceso al paciente.', 403);
      }
      merged.type = nextType;
      merged.amount = nextAmount;
      merged.concept = nextConcept;
      merged.patientId = nextPatientId ?? undefined;
      await env.DB
        .prepare(
          `UPDATE financial_transactions SET
             date = ?, type = ?, concept = ?, amount = ?, currency = ?, payment_method = ?,
             patient_id = ?, patient_name = ?, receipt_number = ?, professional_id = ?,
             professional_name = ?, notes = ?, updated_at = ?
           WHERE id = ? AND workspace_id = ?`
        )
        .bind(
          merged.date,
          merged.type,
          merged.concept,
          merged.amount,
          merged.currency,
          merged.paymentMethod,
          asOptStr(merged.patientId),
          asOptStr(merged.patientName),
          asOptStr(merged.receiptNumber),
          asOptStr(merged.professionalId),
          asOptStr(merged.professionalName),
          asOptStr(merged.notes),
          merged.updatedAt,
          id,
          wsId
        )
        .run();
      const updated = await env.DB.prepare(`SELECT * FROM financial_transactions WHERE id = ?`).bind(id).first();
      return json({ ok: true, transaction: updated ? mapTransactionRow(updated) : null });
    }
    if (method === 'DELETE') {
      return handleSoftDeleteById(env.DB, 'financial_transactions', wsId, id);
    }
  }

  // Lab orders
  if (path === '/api/lab-orders' && method === 'POST') {
    const body = await readJsonBody(request);
    if (!body) return errorJson('Datos inválidos.');
    const patientName = asOptStr(body.patientName);
    const workType = asOptStr(body.workType);
    if (!patientName || !workType) return errorJson('Paciente y trabajo son obligatorios.');
    const toothParsed = parseFdiField(body.toothFdi);
    if (toothParsed.error) return errorJson(toothParsed.error);
    const now = Date.now();
    const id = asOptStr(body.id) || generateRecordId('lab');
    await env.DB
      .prepare(
        `INSERT INTO lab_orders (
           id, workspace_id, patient_id, patient_name, provider_id, provider_name,
           work_type, tooth_fdi, shade, status, sent_date, due_date, received_date,
           cost, currency, notes, created_at, updated_at, deleted_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)`
      )
      .bind(
        id,
        wsId,
        asOptStr(body.patientId),
        patientName,
        asOptStr(body.providerId),
        asOptStr(body.providerName),
        workType,
        toothParsed.value,
        asOptStr(body.shade),
        asOptStr(body.status) || 'sin_enviar',
        asOptStr(body.sentDate),
        asOptStr(body.dueDate),
        asOptStr(body.receivedDate),
        asOptNum(body.cost),
        asOptStr(body.currency) || 'UYU',
        asOptStr(body.notes),
        asOptNum(body.createdAt) || now,
        now
      )
      .run();
    const row = await env.DB.prepare(`SELECT * FROM lab_orders WHERE id = ?`).bind(id).first();
    return json({ ok: true, order: row ? mapLabOrderRow(row) : null }, 201);
  }

  const labMatch = /^\/api\/lab-orders\/([^/]+)$/.exec(path);
  if (labMatch) {
    const id = decodeURIComponent(labMatch[1]);
    if (method === 'PATCH') {
      const existingRow = await env.DB
        .prepare(`SELECT * FROM lab_orders WHERE id = ? AND workspace_id = ? AND deleted_at IS NULL LIMIT 1`)
        .bind(id, wsId)
        .first<Record<string, unknown>>();
      if (!existingRow) return errorJson('Orden de laboratorio no encontrada.', 404);
      const body = await readJsonBody(request);
      if (!body) return errorJson('Datos inválidos.');
      const curr = mapLabOrderRow(existingRow);
      const merged = { ...curr, ...body, id, workspaceId: wsId, updatedAt: Date.now() };
      const toothParsed = parseFdiField(merged.toothFdi);
      if (toothParsed.error) return errorJson(toothParsed.error);
      await env.DB
        .prepare(
          `UPDATE lab_orders SET
             patient_id = ?, patient_name = ?, provider_id = ?, provider_name = ?,
             work_type = ?, tooth_fdi = ?, shade = ?, status = ?, sent_date = ?,
             due_date = ?, received_date = ?, cost = ?, currency = ?, notes = ?, updated_at = ?
           WHERE id = ? AND workspace_id = ?`
        )
        .bind(
          asOptStr(merged.patientId),
          merged.patientName,
          asOptStr(merged.providerId),
          asOptStr(merged.providerName),
          merged.workType,
          toothParsed.value,
          asOptStr(merged.shade),
          merged.status,
          asOptStr(merged.sentDate),
          asOptStr(merged.dueDate),
          asOptStr(merged.receivedDate),
          asOptNum(merged.cost),
          merged.currency,
          asOptStr(merged.notes),
          merged.updatedAt,
          id,
          wsId
        )
        .run();
      const updated = await env.DB.prepare(`SELECT * FROM lab_orders WHERE id = ?`).bind(id).first();
      return json({ ok: true, order: updated ? mapLabOrderRow(updated) : null });
    }
    if (method === 'DELETE') {
      return handleSoftDeleteById(env.DB, 'lab_orders', wsId, id);
    }
  }

  // Patient files
  if (path === '/api/patient-files') {
    if (method === 'GET') {
      const patientId = url.searchParams.get('patientId')?.trim();
      if (patientId) {
        const access = await hasPatientAccess(env.DB, wsId, patientId);
        if (!access.allowed) return errorJson('Sin acceso al paciente.', 403);
        const res = await env.DB
          .prepare(`SELECT * FROM patient_files WHERE patient_id = ? ORDER BY created_at DESC`)
          .bind(patientId)
          .all();
        return json({ ok: true, files: res.results.map(mapPatientFileRow) });
      }
      const res = await env.DB
        .prepare(`SELECT * FROM patient_files WHERE workspace_id = ? ORDER BY created_at DESC`)
        .bind(wsId)
        .all();
      return json({ ok: true, files: res.results.map(mapPatientFileRow) });
    }
    if (method === 'POST') {
      if (env.FILES_UPLOADS_DISABLED === '1') {
        return errorJson(
          'Las subidas de archivos clínicos están deshabilitadas temporalmente.',
          503
        );
      }

      const contentType = (request.headers.get('content-type') || '').toLowerCase();
      let fields: Record<string, unknown> = {};
      let decoded: { bytes: Uint8Array } | null = null;
      let thumbDecoded: { bytes: Uint8Array } | null = null;
      let originalDataUrl: string | null = null;

      if (contentType.startsWith('multipart/form-data')) {
        const declaredLength = Number(request.headers.get('content-length') || '0');
        if (
          Number.isFinite(declaredLength) &&
          declaredLength > MAX_PATIENT_FILE_BYTES + MAX_PATIENT_FILE_THUMB_BYTES + 1024 * 1024
        ) {
          return errorJson('El archivo supera el límite de 15 MB por archivo.', 413);
        }
        let form: FormData;
        try {
          form = await request.formData();
        } catch {
          return errorJson('Datos inválidos.', 400);
        }
        const fileField = form.get('file');
        if (!fileField || typeof fileField === 'string') {
          return errorJson('Falta el archivo en la subida.', 400);
        }
        const fileBlob = fileField as Blob;
        if (typeof fileBlob.size === 'number' && fileBlob.size > MAX_PATIENT_FILE_BYTES) {
          return errorJson('El archivo supera el límite de 15 MB por archivo.', 413);
        }
        const fileBuffer = await fileBlob.arrayBuffer();
        if (fileBuffer.byteLength > MAX_PATIENT_FILE_BYTES) {
          return errorJson('El archivo supera el límite de 15 MB por archivo.', 413);
        }
        decoded = { bytes: new Uint8Array(fileBuffer) };
        const thumbField = form.get('thumb');
        if (thumbField && typeof thumbField !== 'string') {
          const thumbBlob = thumbField as Blob;
          if (typeof thumbBlob.size !== 'number' || thumbBlob.size <= MAX_PATIENT_FILE_THUMB_BYTES) {
            const thumbBuffer = await thumbBlob.arrayBuffer();
            if (thumbBuffer.byteLength <= MAX_PATIENT_FILE_THUMB_BYTES) {
              thumbDecoded = { bytes: new Uint8Array(thumbBuffer) };
            }
          }
        }
        for (const key of [
          'id',
          'patientId',
          'name',
          'category',
          'capturedAt',
          'notes',
          'uploadedBy',
        ]) {
          const value = form.get(key);
          if (typeof value === 'string') fields[key] = value;
        }
      } else {
        const body = await readJsonBody(request);
        if (!body) return errorJson('Datos inválidos.');
        fields = body;
        const dataUrl = asOptStr(body.dataUrl);
        if (!dataUrl) return errorJson('Faltan datos obligatorios del archivo.');
        if (!env.FILES_BUCKET && dataUrl.length > MAX_D1_FILE_DATA_URL_LENGTH) {
          return errorJson(
            'El archivo supera el límite de almacenamiento de la base sin R2 (aproximadamente 1,3 MB). Configurá R2 o subí un archivo más chico.',
            413
          );
        }
        if (dataUrl.length > MAX_PATIENT_FILE_DATA_URL_LENGTH) {
          return errorJson('El archivo supera el límite de 15 MB por archivo.', 413);
        }
        const decodedData = decodeDataUrlToBytes(dataUrl);
        if (!decodedData) {
          return errorJson('El archivo no tiene un formato válido (data URL base64).', 400);
        }
        decoded = decodedData;
        originalDataUrl = dataUrl;
        const thumbDataUrl = asOptStr(body.thumbDataUrl);
        if (
          thumbDataUrl &&
          thumbDataUrl.length <= Math.ceil((MAX_PATIENT_FILE_THUMB_BYTES * 4) / 3) + 256
        ) {
          const dt = decodeDataUrlToBytes(thumbDataUrl);
          if (dt) thumbDecoded = dt;
        }
      }

      const patientId = asOptStr(fields.patientId);
      const rawName = asOptStr(fields.name);
      if (!patientId || !rawName || !decoded) {
        return errorJson('Faltan datos obligatorios del archivo.');
      }
      if (decoded.bytes.length === 0) {
        return errorJson('El archivo está vacío.', 400);
      }
      if (decoded.bytes.length > MAX_PATIENT_FILE_BYTES) {
        return errorJson('El archivo supera el límite de 15 MB por archivo.', 413);
      }
      const access = await hasPatientAccess(env.DB, wsId, patientId);
      if (!access.allowed) return errorJson('Sin acceso al paciente.', 403);
      const normalizedName = normalizePatientFileName(rawName);
      const categoryRaw = asOptStr(fields.category) || 'documento';
      const category = PATIENT_FILE_CATEGORIES.has(categoryRaw) ? categoryRaw : 'documento';
      const now = Date.now();
      const id = asOptStr(fields.id) || generateRecordId('pfile');

      // Allowlist estricta por firma binaria: no confiamos en el MIME declarado.
      const mimeType = detectAllowedPatientFileMime(decoded.bytes);
      if (!mimeType) {
        if (isHeicBytes(decoded.bytes)) {
          return errorJson(HEIC_FORMAT_ERROR_MESSAGE, 415);
        }
        return errorJson(PATIENT_FILE_FORMAT_ERROR_MESSAGE, 415);
      }

      // Límite de frecuencia por consultorio (ventana móvil de 10 minutos).
      const uploadLimit = parsePositiveIntEnv(
        env.PATIENT_FILES_UPLOAD_LIMIT_PER_10MIN,
        DEFAULT_PATIENT_FILE_UPLOAD_LIMIT
      );
      const recentUploads = await env.DB
        .prepare(
          `SELECT COUNT(*) AS cnt FROM patient_files WHERE workspace_id = ? AND created_at > ?`
        )
        .bind(wsId, now - PATIENT_FILE_UPLOAD_WINDOW_MS)
        .first<{ cnt: number }>();
      if ((recentUploads?.cnt ?? 0) >= uploadLimit) {
        return json(
          {
            ok: false,
            error:
              'Demasiadas subidas de archivos en poco tiempo. Esperá unos minutos e intentá de nuevo.',
          },
          429,
          { 'Retry-After': '600' }
        );
      }

      // R2 opcional. Sin R2, D1 limita cada fila/string a ~2 MB.
      if (!env.FILES_BUCKET && decoded.bytes.length > 0) {
        const estimatedDataUrlLength =
          `data:${mimeType};base64,`.length + Math.ceil((decoded.bytes.length * 4) / 3);
        if (estimatedDataUrlLength > MAX_D1_FILE_DATA_URL_LENGTH) {
          return errorJson(
            'El archivo supera el límite de almacenamiento de la base sin R2 (aproximadamente 1,3 MB). Configurá R2 o subí un archivo más chico.',
            413
          );
        }
      }

      // Deduplicación por paciente: mismo contenido => misma fila, sin nuevo objeto en R2.
      const sha256 = await sha256HexBytes(decoded.bytes);
      const duplicateRow = await env.DB
        .prepare(
          `SELECT * FROM patient_files WHERE workspace_id = ? AND patient_id = ? AND sha256 = ? LIMIT 1`
        )
        .bind(wsId, patientId, sha256)
        .first();
      if (duplicateRow) {
        return json({ ok: true, duplicate: true, file: mapPatientFileRow(duplicateRow) }, 200);
      }

      // El id lo propone el cliente: no permitimos reutilizar uno existente
      // porque las claves de R2 se derivan de él y un PUT pisaría el objeto
      // de otro archivo (de este u otro consultorio).
      const idCollision = await env.DB
        .prepare(`SELECT id FROM patient_files WHERE id = ? LIMIT 1`)
        .bind(id)
        .first<{ id: string }>();
      if (idCollision) {
        return errorJson('Ya existe un archivo con ese identificador.', 409);
      }

      const quotaBytes = parsePositiveIntEnv(
        env.PATIENT_FILES_QUOTA_BYTES,
        DEFAULT_PATIENT_FILES_QUOTA_BYTES
      );
      const usage = await env.DB
        .prepare(
          `SELECT COALESCE(SUM(size_bytes), 0) AS used FROM patient_files WHERE workspace_id = ?`
        )
        .bind(wsId)
        .first<{ used: number }>();
      if ((usage?.used ?? 0) + decoded.bytes.length > quotaBytes) {
        return errorJson(
          'Se alcanzó la cuota de almacenamiento de archivos del consultorio. Eliminá archivos antiguos o solicitá ampliar la cuota.',
          413
        );
      }

      // Miniatura opcional generada en el cliente (solo fotos clínicas optimizadas).
      let thumb: { bytes: Uint8Array; mimeType: string } | null = null;
      if (env.FILES_BUCKET && thumbDecoded) {
        if (
          thumbDecoded.bytes.length > 0 &&
          thumbDecoded.bytes.length <= MAX_PATIENT_FILE_THUMB_BYTES
        ) {
          const thumbMime = detectAllowedPatientFileMime(thumbDecoded.bytes);
          if (
            thumbMime === 'image/webp' ||
            thumbMime === 'image/jpeg' ||
            thumbMime === 'image/png'
          ) {
            thumb = { bytes: thumbDecoded.bytes, mimeType: thumbMime };
          }
        }
      }

      // Primero reservamos la fila en D1 (id + cuota atómicos) y recién
      // después escribimos en R2. Así un id repetido nunca pisa un objeto
      // existente y, si el PUT falla, limpiamos la fila recién insertada.
      let r2Key: string | null = null;
      let thumbKey: string | null = null;
      let storedDataUrl: string | null = null;
      if (env.FILES_BUCKET) {
        r2Key = `${wsId}/${patientId}/${id}`;
        if (thumb) {
          thumbKey = `${wsId}/${patientId}/${id}.thumb`;
        }
      } else {
        if (originalDataUrl) {
          storedDataUrl = originalDataUrl;
        } else {
          let binary = '';
          const chunkSize = 0x8000;
          for (let i = 0; i < decoded.bytes.length; i += chunkSize) {
            binary += String.fromCharCode(...decoded.bytes.subarray(i, i + chunkSize));
          }
          storedDataUrl = `data:${mimeType};base64,${btoa(binary)}`;
        }
      }

      // Inserción atómica con verificación de cuota dentro de la misma sentencia.
      let inserted = false;
      try {
        const insertResult = await env.DB.prepare(
          `INSERT INTO patient_files (
             id, workspace_id, patient_id, name, mime_type, size_bytes, category,
             captured_at, data_url, r2_key, sha256, thumb_key, thumb_mime_type,
             notes, uploaded_by, author_user_id, author_workspace_id, created_at, updated_at
           )
           SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
           WHERE (SELECT COALESCE(SUM(size_bytes), 0) FROM patient_files WHERE workspace_id = ?) + ? <= ?`
        )
          .bind(
            id,
            wsId,
            patientId,
            normalizedName,
            mimeType,
            decoded.bytes.length,
            category,
            asOptStr(fields.capturedAt) || new Date(now).toISOString().slice(0, 10),
            storedDataUrl,
            r2Key,
            sha256,
            thumbKey,
            thumb?.mimeType ?? null,
            asOptStr(fields.notes),
            asOptStr(fields.uploadedBy) || auth.fullName,
            auth.userId,
            wsId,
            asOptNum(fields.createdAt) || now,
            now,
            wsId,
            decoded.bytes.length,
            quotaBytes
          )
          .run();
        inserted = (insertResult.meta?.changes ?? 0) > 0;
      } catch (err) {
        if (isUniqueConstraintError(err)) {
          const existing = await env.DB
            .prepare(
              `SELECT * FROM patient_files WHERE workspace_id = ? AND patient_id = ? AND sha256 = ? LIMIT 1`
            )
            .bind(wsId, patientId, sha256)
            .first();
          if (existing) {
            return json(
              { ok: true, duplicate: true, file: mapPatientFileRow(existing) },
              200
            );
          }
          const existingId = await env.DB
            .prepare(`SELECT id FROM patient_files WHERE id = ? LIMIT 1`)
            .bind(id)
            .first<{ id: string }>();
          if (existingId) {
            return errorJson('Ya existe un archivo con ese identificador.', 409);
          }
        }
        console.error('No se pudo registrar patient_files en D1', err);
        return errorJson('No se pudo guardar el archivo clínico.', 500);
      }
      if (!inserted) {
        return errorJson(
          'Se alcanzó la cuota de almacenamiento de archivos del consultorio. Eliminá archivos antiguos o solicitá ampliar la cuota.',
          413
        );
      }

      if (env.FILES_BUCKET) {
        try {
          await env.FILES_BUCKET.put(r2Key!, decoded.bytes, {
            httpMetadata: { contentType: mimeType },
          });
          if (thumb && thumbKey) {
            await env.FILES_BUCKET.put(thumbKey, thumb.bytes, {
              httpMetadata: { contentType: thumb.mimeType },
            });
          }
        } catch (err) {
          console.error('No se pudo guardar el archivo clínico en R2', err);
          await env.DB
            .prepare(`DELETE FROM patient_files WHERE id = ? AND workspace_id = ?`)
            .bind(id, wsId)
            .run()
            .catch(() => undefined);
          if (r2Key) await env.FILES_BUCKET.delete(r2Key).catch(() => undefined);
          if (thumbKey) await env.FILES_BUCKET.delete(thumbKey).catch(() => undefined);
          return errorJson('No se pudo guardar el archivo clínico.', 500);
        }
      }
      // Auditoría del lado del servidor (no depende de que el cliente siga abierto).
      await env.DB
        .prepare(
          `INSERT INTO activity_logs (id, workspace_id, action_type, entity_type, entity_id, summary, details, created_at)
           VALUES (?, ?, 'created', 'file', ?, ?, ?, ?)`
        )
        .bind(
          generateRecordId('act'),
          wsId,
          id,
          `Archivo clínico adjunto: ${normalizedName}`,
          `${category} · ${decoded.bytes.length} B`,
          now
        )
        .run()
        .catch(() => undefined);
      const row = await env.DB.prepare(`SELECT * FROM patient_files WHERE id = ?`).bind(id).first();
      return json({ ok: true, file: row ? mapPatientFileRow(row) : null }, 201);
    }
  }

  // Uso de cuota de archivos del consultorio
  if (path === '/api/patient-files/usage' && method === 'GET') {
    const quotaBytes = parsePositiveIntEnv(
      env.PATIENT_FILES_QUOTA_BYTES,
      DEFAULT_PATIENT_FILES_QUOTA_BYTES
    );
    const usageRow = await env.DB
      .prepare(
        `SELECT COALESCE(SUM(size_bytes), 0) AS used, COUNT(*) AS cnt
         FROM patient_files WHERE workspace_id = ?`
      )
      .bind(wsId)
      .first<{ used: number; cnt: number }>();
    const usedBytes = Math.max(0, Number(usageRow?.used || 0));
    const fileCount = Math.max(0, Number(usageRow?.cnt || 0));
    const remainingBytes = Math.max(0, quotaBytes - usedBytes);
    const percent = quotaBytes > 0 ? Math.min(100, (usedBytes / quotaBytes) * 100) : 0;
    return json({
      ok: true,
      usage: {
        usedBytes,
        quotaBytes,
        remainingBytes,
        fileCount,
        percent: Math.round(percent * 10) / 10,
        warning: percent >= 80,
        full: usedBytes >= quotaBytes,
      },
    });
  }

  const fileContentMatch = /^\/api\/patient-files\/([^/]+)\/(content|thumb)$/.exec(path);
  if (fileContentMatch && (method === 'GET' || method === 'HEAD')) {
    const id = decodeURIComponent(fileContentMatch[1]);
    const variant = fileContentMatch[2] as 'content' | 'thumb';
    const row = await env.DB
      .prepare(`SELECT * FROM patient_files WHERE id = ? LIMIT 1`)
      .bind(id)
      .first<Record<string, unknown>>();
    if (!row) return errorJson('Archivo no encontrado.', 404);
    const access = await hasPatientAccess(env.DB, wsId, String(row.patient_id));
    if (!access.allowed && String(row.workspace_id) !== wsId) {
      return errorJson('Sin permiso para ver este archivo.', 403);
    }
    const mimeType =
      variant === 'thumb'
        ? String(row.thumb_mime_type || 'image/webp')
        : String(row.mime_type || 'application/octet-stream');
    const disposition: 'inline' | 'attachment' =
      variant === 'thumb'
        ? 'inline'
        : isPreviewablePatientFileMime(mimeType)
          ? 'inline'
          : 'attachment';
    const total = Math.max(0, Number(row.size_bytes || 0));
    const etag = buildPatientFileEtag(row, variant);
    if (ifNoneMatchIncludes(request.headers.get('If-None-Match'), etag)) {
      return new Response(null, {
        status: 304,
        headers: {
          ETag: etag,
          'Cache-Control': 'private, max-age=300, must-revalidate',
          'Accept-Ranges': 'bytes',
        },
      });
    }

    // Miniatura desde R2 (si existe).
    if (variant === 'thumb' && env.FILES_BUCKET && row.thumb_key) {
      const thumbObj = await env.FILES_BUCKET.get(String(row.thumb_key));
      if (thumbObj) {
        const thumbBytes = new Uint8Array(await thumbObj.arrayBuffer());
        const res = buildPatientFileContentResponse({
          row,
          variant,
          mimeType,
          disposition,
          source: { kind: 'bytes', bytes: thumbBytes },
          request,
          totalSize: thumbBytes.length,
        });
        return method === 'HEAD' ? new Response(null, { status: res.status, headers: res.headers }) : res;
      }
    }

    // Contenido principal desde R2 (streaming + Range + ETag).
    if (variant === 'content' && env.FILES_BUCKET && row.r2_key) {
      let range: { start: number; end: number } | null = null;
      const rawRange = request.headers.get('Range');
      if (rawRange && total > 0) {
        const ifRange = request.headers.get('If-Range');
        if (!ifRange || ifRange.trim() === etag || ifRange.trim() === etag.replace(/"/g, '')) {
          const parsed = parseRangeHeader(rawRange, total);
          if (parsed === 'invalid') {
            return new Response(null, {
              status: 416,
              headers: {
                'Content-Range': `bytes */${total}`,
                'Accept-Ranges': 'bytes',
              },
            });
          }
          range = parsed;
        }
      }
      const obj = await env.FILES_BUCKET.get(
        String(row.r2_key),
        range ? { range: { offset: range.start, length: range.end - range.start + 1 } } : undefined
      );
      if (obj) {
        if (obj.body) {
          const res = buildPatientFileContentResponse({
            row,
            variant,
            mimeType,
            disposition,
            source: {
              kind: 'r2',
              body: obj.body,
              contentType: obj.httpMetadata?.contentType || mimeType,
            },
            request,
            totalSize: total,
          });
          return method === 'HEAD' ? new Response(null, { status: res.status, headers: res.headers }) : res;
        }
        const fullObj = range ? await env.FILES_BUCKET.get(String(row.r2_key)) : obj;
        if (fullObj) {
          const bytes = new Uint8Array(await fullObj.arrayBuffer());
          const res = buildPatientFileContentResponse({
            row,
            variant,
            mimeType,
            disposition,
            source: {
              kind: 'bytes',
              bytes,
              contentType: fullObj.httpMetadata?.contentType || mimeType,
            },
            request,
            totalSize: bytes.length,
          });
          return method === 'HEAD' ? new Response(null, { status: res.status, headers: res.headers }) : res;
        }
      }
    }

    // Fallback legado: fila con data URL en D1 (o miniatura inexistente => contenido).
    if (typeof row.data_url === 'string') {
      const decodedData = decodeDataUrlToBytes(row.data_url);
      if (decodedData) {
        const res = buildPatientFileContentResponse({
          row,
          variant,
          mimeType: variant === 'content' ? mimeType || decodedData.mimeType : decodedData.mimeType,
          disposition,
          source: { kind: 'bytes', bytes: decodedData.bytes },
          request,
          totalSize: decodedData.bytes.length,
        });
        return method === 'HEAD' ? new Response(null, { status: res.status, headers: res.headers }) : res;
      }
    }
    return errorJson('Contenido no disponible.', 404);
  }

  const fileMatch = /^\/api\/patient-files\/([^/]+)$/.exec(path);
  if (fileMatch && method === 'DELETE') {
    const id = decodeURIComponent(fileMatch[1]);
    const row = await env.DB
      .prepare(
        `SELECT workspace_id, patient_id, name, r2_key, thumb_key FROM patient_files WHERE id = ? LIMIT 1`
      )
      .bind(id)
      .first<{
        workspace_id: string;
        patient_id: string;
        name: string;
        r2_key: string | null;
        thumb_key: string | null;
      }>();
    if (!row || row.workspace_id !== wsId) {
      return errorJson('Archivo no encontrado o sin permiso.', 404);
    }
    await env.DB
      .prepare(`DELETE FROM patient_files WHERE id = ? AND workspace_id = ?`)
      .bind(id, wsId)
      .run();
    if (env.FILES_BUCKET) {
      if (row.r2_key) await env.FILES_BUCKET.delete(row.r2_key).catch(() => undefined);
      if (row.thumb_key) await env.FILES_BUCKET.delete(row.thumb_key).catch(() => undefined);
    }
    await env.DB
      .prepare(
        `INSERT INTO activity_logs (id, workspace_id, action_type, entity_type, entity_id, summary, details, created_at)
         VALUES (?, ?, 'deleted', 'file', ?, ?, NULL, ?)`
      )
      .bind(generateRecordId('act'), wsId, id, `Archivo clínico eliminado: ${row.name}`, Date.now())
      .run()
      .catch(() => undefined);
    return json({ ok: true });
  }

  // Patient shares
  const sharePreviewMatch = /^\/api\/shares\/preview\/([^/]+)$/.exec(path);
  if (sharePreviewMatch && method === 'GET') {
    const token = decodeURIComponent(sharePreviewMatch[1]);
    const row = await env.DB
      .prepare(`SELECT * FROM patient_shares WHERE invite_token = ? LIMIT 1`)
      .bind(token)
      .first<Record<string, unknown>>();
    if (!row) return errorJson('La invitación no existe o expiró.', 404);
    const s = mapShareRow(row);
    return json({
      ok: true,
      preview: {
        id: s.id,
        ownerName: s.ownerName,
        ownerSpecialty: s.ownerSpecialty,
        ownerLicense: s.ownerLicense,
        patientId: s.patientId,
        patientNameSnapshot: s.patientNameSnapshot,
        referralNote: s.referralNote,
        status: s.status,
        commissionPct: DEFAULT_REFERRAL_COMMISSION_PCT,
        commissionCapUsd: DEFAULT_REFERRAL_COMMISSION_CAP_USD,
        commissionEarnedUsd: s.commissionEarnedUsd ?? 0,
        createdAt: s.createdAt,
        isOwnShare: s.ownerWorkspaceId === wsId,
      },
    });
  }

  if (path === '/api/shares/accept' && method === 'POST') {
    const body = await readJsonBody(request);
    const token = asOptStr(body?.token);
    if (!token) return errorJson('Token de invitación faltante.');
    const row = await env.DB
      .prepare(`SELECT * FROM patient_shares WHERE invite_token = ? LIMIT 1`)
      .bind(token)
      .first<Record<string, unknown>>();
    if (!row) return errorJson('Invitación no encontrada.', 404);
    const share = mapShareRow(row);
    if (share.ownerWorkspaceId === wsId) {
      return errorJson('No podés aceptar tu propia invitación desde el mismo consultorio.');
    }
    if (share.status === 'revoked') {
      return errorJson('Esta invitación fue revocada por el colega.', 409);
    }
    if (share.status === 'accepted' && share.recipientWorkspaceId !== wsId) {
      return errorJson('Esta invitación ya fue aceptada por otro profesional.', 409);
    }
    const now = Date.now();
    const updateResult = await env.DB
      .prepare(
        `UPDATE patient_shares SET
           status = 'accepted',
           recipient_workspace_id = ?,
           recipient_user_id = ?,
           recipient_name = ?,
           recipient_specialty = ?,
           recipient_license = ?,
           accepted_at = ?,
           updated_at = ?
         WHERE id = ?
           AND (status = 'pending' OR (status = 'accepted' AND recipient_workspace_id = ?))`
      )
      .bind(
        wsId,
        auth.userId,
        asOptStr(body?.recipientName) || auth.fullName,
        asOptStr(body?.recipientSpecialty),
        asOptStr(body?.recipientLicense),
        share.acceptedAt || now,
        now,
        share.id,
        wsId
      )
      .run();
    if (Number(updateResult.meta?.changes || 0) === 0) {
      // Otra persona aceptó o el dueño revocó la invitación en paralelo.
      const latest = await env.DB
        .prepare(`SELECT * FROM patient_shares WHERE id = ? LIMIT 1`)
        .bind(share.id)
        .first<Record<string, unknown>>();
      const latestShare = latest ? mapShareRow(latest) : null;
      if (latestShare?.status === 'revoked') {
        return errorJson('Esta invitación fue revocada por el colega.', 409);
      }
      if (
        latestShare?.status === 'accepted' &&
        latestShare.recipientWorkspaceId !== wsId
      ) {
        return errorJson('Esta invitación ya fue aceptada por otro profesional.', 409);
      }
      return errorJson('No se pudo aceptar la invitación. Intentá nuevamente.', 409);
    }
    const updated = await env.DB.prepare(`SELECT * FROM patient_shares WHERE id = ?`).bind(share.id).first();
    return json({ ok: true, share: updated ? mapShareRow(updated) : share });
  }

  if (path === '/api/shares') {
    if (method === 'GET') {
      const res = await env.DB
        .prepare(
          `SELECT * FROM patient_shares
           WHERE owner_workspace_id = ? OR recipient_workspace_id = ?
           ORDER BY created_at DESC`
        )
        .bind(wsId, wsId)
        .all();
      return json({ ok: true, shares: res.results.map(mapShareRow) });
    }
    if (method === 'POST') {
      const body = await readJsonBody(request);
      if (!body) return errorJson('Datos inválidos.');
      const patientId = asOptStr(body.patientId);
      if (!patientId) return errorJson('Falta el paciente.');
      const ownPatient = await env.DB
        .prepare(`SELECT id, full_name FROM patients WHERE id = ? AND workspace_id = ? AND deleted_at IS NULL LIMIT 1`)
        .bind(patientId, wsId)
        .first<{ id: string; full_name: string }>();
      if (!ownPatient) return errorJson('Solo podés compartir pacientes creados en tu consultorio.', 403);
      const now = Date.now();
      const id = generateRecordId('share');
      const inviteToken = generateOpaqueToken(18);
      await env.DB
        .prepare(
          `INSERT INTO patient_shares (
             id, owner_workspace_id, owner_user_id, owner_name, owner_specialty, owner_license,
             patient_id, patient_name_snapshot, invite_token, status, referral_note,
             commission_pct, commission_cap_usd, commission_earned_usd,
             created_at, updated_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?, ?, 0, ?, ?)`
        )
        .bind(
          id,
          wsId,
          auth.userId,
          asOptStr(body.ownerName) || auth.fullName,
          asOptStr(body.ownerSpecialty),
          asOptStr(body.ownerLicense),
          ownPatient.id,
          ownPatient.full_name,
          inviteToken,
          asOptStr(body.referralNote),
          DEFAULT_REFERRAL_COMMISSION_PCT,
          DEFAULT_REFERRAL_COMMISSION_CAP_USD,
          now,
          now
        )
        .run();
      const row = await env.DB.prepare(`SELECT * FROM patient_shares WHERE id = ?`).bind(id).first();
      return json({ ok: true, share: row ? mapShareRow(row) : null }, 201);
    }
  }

  const shareMatch = /^\/api\/shares\/([^/]+)$/.exec(path);
  if (shareMatch && method === 'DELETE') {
    const id = decodeURIComponent(shareMatch[1]);
    const row = await env.DB
      .prepare(`SELECT * FROM patient_shares WHERE id = ? LIMIT 1`)
      .bind(id)
      .first<Record<string, unknown>>();
    if (!row) return errorJson('Vínculo no encontrado.', 404);
    if (row.owner_workspace_id !== wsId && row.recipient_workspace_id !== wsId) {
      return errorJson('Sin permiso.', 403);
    }
    const now = Date.now();
    await env.DB
      .prepare(`UPDATE patient_shares SET status = 'revoked', revoked_at = ?, updated_at = ? WHERE id = ?`)
      .bind(now, now, id)
      .run();
    return json({ ok: true });
  }

  // Activity Log
  if (path === '/api/activity') {
    if (method === 'POST') {
      const body = await readJsonBody(request);
      if (!body) return errorJson('Datos inválidos.');
      const now = Date.now();
      const id = asOptStr(body.id) || generateRecordId('act');
      await env.DB
        .prepare(
          `INSERT INTO activity_logs (id, workspace_id, action_type, entity_type, entity_id, summary, details, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .bind(
          id,
          wsId,
          asOptStr(body.actionType) || 'updated',
          asOptStr(body.entityType) || 'system',
          asOptStr(body.entityId),
          asOptStr(body.summary) || 'Actividad registrada',
          asOptStr(body.details),
          asOptNum(body.createdAt) || now
        )
        .run();
      const row = await env.DB.prepare(`SELECT * FROM activity_logs WHERE id = ?`).bind(id).first();
      return json({ ok: true, entry: row ? mapActivityLogRow(row) : null }, 201);
    }
    if (method === 'DELETE') {
      await env.DB.prepare(`DELETE FROM activity_logs WHERE workspace_id = ?`).bind(wsId).run();
      return json({ ok: true });
    }
  }

  // Subscription transfer payment request
  if (path === '/api/subscriptions/transfer' && method === 'POST') {
    const body = await readJsonBody(request);
    if (!body) return errorJson('Datos inválidos.');
    const requestedTier = asOptStr(body.requestedTier);
    const normalizedTier = requestedTier === 'extra' ? 'pro' : requestedTier;
    const payerName = asOptStr(body.payerName);
    const bankName = asOptStr(body.bankName);
    const transferReference = asOptStr(body.transferReference);
    const amountUsd = asOptNum(body.amountUsd);
    if (!normalizedTier || (normalizedTier !== 'base' && normalizedTier !== 'pro')) {
      return errorJson('El plan elegido no está disponible. Elegí Plan Base o Plan Pro.');
    }
    if (!payerName || !bankName || !transferReference || amountUsd === null) {
      return errorJson('Completá todos los campos del comprobante de transferencia.');
    }
    const now = Date.now();
    const id = generateRecordId('trreq');
    await env.DB.batch([
      env.DB
        .prepare(
          `INSERT INTO subscription_transfer_requests (
             id, workspace_id, user_id, requested_tier, billing_cycle, amount_usd,
             payer_name, bank_name, transfer_reference, notes, status, created_at, updated_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?)`
        )
        .bind(
          id,
          wsId,
          auth.userId,
          normalizedTier,
          asOptStr(body.billingCycle) || 'monthly',
          amountUsd,
          payerName,
          bankName,
          transferReference,
          asOptStr(body.notes),
          now,
          now
        ),
      env.DB
        .prepare(
          `UPDATE workspace_subscriptions SET pending_transfer_id = ?, updated_at = ? WHERE workspace_id = ?`
        )
        .bind(id, now, wsId),
    ]);
    const [reqRes, subRes] = await env.DB.batch<Record<string, unknown>>([
      env.DB.prepare(`SELECT * FROM subscription_transfer_requests WHERE id = ?`).bind(id),
      env.DB.prepare(`SELECT * FROM workspace_subscriptions WHERE workspace_id = ?`).bind(wsId),
    ]);
    return json(
      {
        ok: true,
        transferRequest: reqRes.results[0] ? mapTransferRequestRow(reqRes.results[0]) : null,
        subscription: subRes.results[0] ? mapSubscriptionRow(subRes.results[0]) : null,
      },
      201
    );
  }

  return errorJson(`Ruta de API no encontrada: ${path}`, 404);
}
