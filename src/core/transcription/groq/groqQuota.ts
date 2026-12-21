/**
 * Contador del cupo gratuito de Groq.
 *
 * Fuentes de verdad, en orden:
 *  1. Headers de Groq (`x-ratelimit-remaining-audio-seconds`): dan los segundos
 *     reales que quedan en la ventana móvil de una hora. Se usan tal cual.
 *  2. Mensaje del 429: informa el total usado del día cuando se agota el cupo.
 *  3. Estimación local: suma de los segundos facturados por envío (con el
 *     mínimo de 10 s por request que aplica el servicio).
 *
 * Reglas del plan gratuito (verificadas contra la API en noviembre 2026):
 *  - 7.200 segundos de audio por hora (2 h), ventana móvil.
 *  - 28.800 segundos de audio por día (8 h), ventana UTC.
 *  - El cupo es por modelo y por organización.
 */

import { GroqModelId } from './groqConfig';

export const GROQ_QUOTA_EVENT = 'odontohelper:groq-quota-changed';

export interface GroqQuotaLimits {
  hourlySeconds: number;
  dailySeconds: number;
  requestsPerDay: number;
}

export interface GroqQuotaEvent {
  /** Momento en que se envió el audio (ms). */
  t: number;
  /** Segundos de audio. Puede ser negativo en eventos de corrección. */
  seconds: number;
  model: GroqModelId;
  kind: 'usage' | 'correction';
}

/** Último valor autoritativo de la ventana por hora informado por Groq. */
export interface GroqHourlySync {
  remaining: number;
  limit: number;
  at: number;
}

export interface GroqQuotaSnapshot {
  model: GroqModelId;
  usedSecondsToday: number;
  usedSecondsLastHour: number;
  dailyLimitSeconds: number;
  hourlyLimitSeconds: number;
  remainingSecondsToday: number;
  remainingSecondsThisHour: number;
  /** Próxima medianoche UTC (fin de la ventana diaria). */
  dailyResetAt: number;
  hourlyResetAt: number;
  /** 0..1 — proporción del cupo diario consumida. */
  dailyUsedRatio: number;
  hourlyUsedRatio: number;
  tone: 'ok' | 'warning' | 'empty';
  /** true si la ventana por hora viene de los headers de Groq. */
  hourlyIsAuthoritative: boolean;
  /** Historial de los últimos días (de más viejo a más nuevo). */
  history: Array<{ dayKey: string; seconds: number }>;
}

export const DEFAULT_GROQ_QUOTA_LIMITS: GroqQuotaLimits = {
  hourlySeconds: 7200,
  dailySeconds: 28800,
  requestsPerDay: 2000,
};

const STORAGE_KEY = 'odontohelper:groq:quota:v1';
const RETENTION_MS = 8 * 24 * 60 * 60 * 1000;
const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

interface PersistedQuota {
  events: GroqQuotaEvent[];
  limits: GroqQuotaLimits;
  hourly: Partial<Record<GroqModelId, GroqHourlySync>>;
}

const listeners = new Set<(snapshot: GroqQuotaSnapshot) => void>();
let cachedState: PersistedQuota | null = null;
let lastModel: GroqModelId = 'whisper-large-v3-turbo';
let storageSyncAttached = false;

function safeStorage(): Storage | null {
  try {
    if (typeof localStorage === 'undefined') return null;
    return localStorage;
  } catch {
    return null;
  }
}

/**
 * Otra pestaña del mismo navegador puede enviar audio a Groq y actualizar el
 * contador en localStorage. El evento `storage` invalida la caché local y
 * vuelve a notificar a los suscriptores con el estado más reciente.
 */
function attachStorageSync() {
  if (storageSyncAttached) return;
  if (typeof window === 'undefined' || typeof window.addEventListener !== 'function') return;
  storageSyncAttached = true;
  window.addEventListener('storage', (event) => {
    if (event.key !== STORAGE_KEY && event.key !== null) return;
    cachedState = null;
    const snapshot = getGroqQuotaSnapshot(lastModel);
    notify(snapshot);
  });
}

function isGroqModel(value: unknown): value is GroqModelId {
  return value === 'whisper-large-v3-turbo' || value === 'whisper-large-v3';
}

function normalizeLimits(raw: unknown): GroqQuotaLimits {
  const source = (raw && typeof raw === 'object' ? raw : {}) as Partial<GroqQuotaLimits>;
  const hourly =
    typeof source.hourlySeconds === 'number' && source.hourlySeconds > 0
      ? source.hourlySeconds
      : DEFAULT_GROQ_QUOTA_LIMITS.hourlySeconds;
  const daily =
    typeof source.dailySeconds === 'number' && source.dailySeconds > 0
      ? source.dailySeconds
      : DEFAULT_GROQ_QUOTA_LIMITS.dailySeconds;
  return {
    hourlySeconds: hourly,
    dailySeconds: daily,
    requestsPerDay:
      typeof source.requestsPerDay === 'number' && source.requestsPerDay > 0
        ? source.requestsPerDay
        : DEFAULT_GROQ_QUOTA_LIMITS.requestsPerDay,
  };
}

function normalizeEvents(raw: unknown): GroqQuotaEvent[] {
  if (!Array.isArray(raw)) return [];
  const events: GroqQuotaEvent[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const evt = item as Partial<GroqQuotaEvent>;
    if (typeof evt.t !== 'number' || !Number.isFinite(evt.t)) continue;
    if (typeof evt.seconds !== 'number' || !Number.isFinite(evt.seconds)) continue;
    if (!isGroqModel(evt.model)) continue;
    events.push({
      t: evt.t,
      seconds: evt.seconds,
      model: evt.model,
      kind: evt.kind === 'correction' ? 'correction' : 'usage',
    });
  }
  return events.sort((a, b) => a.t - b.t);
}

function normalizeHourly(raw: unknown): Partial<Record<GroqModelId, GroqHourlySync>> {
  const result: Partial<Record<GroqModelId, GroqHourlySync>> = {};
  if (!raw || typeof raw !== 'object') return result;
  for (const model of ['whisper-large-v3-turbo', 'whisper-large-v3'] as GroqModelId[]) {
    const entry = (raw as Record<string, unknown>)[model];
    if (!entry || typeof entry !== 'object') continue;
    const sync = entry as Partial<GroqHourlySync>;
    if (
      typeof sync.remaining === 'number' &&
      typeof sync.limit === 'number' &&
      typeof sync.at === 'number'
    ) {
      result[model] = { remaining: sync.remaining, limit: sync.limit, at: sync.at };
    }
  }
  return result;
}

function readState(): PersistedQuota {
  attachStorageSync();
  const storage = safeStorage();
  if (!storage) {
    if (!cachedState) {
      cachedState = {
        events: [],
        limits: { ...DEFAULT_GROQ_QUOTA_LIMITS },
        hourly: {},
      };
    }
    return cachedState;
  }
  // Se relee siempre el almacenamiento para no pisar cambios de otra pestaña
  // con una copia en memoria desactualizada.
  try {
    const raw = storage.getItem(STORAGE_KEY);
    if (!raw) {
      cachedState = {
        events: [],
        limits: { ...DEFAULT_GROQ_QUOTA_LIMITS },
        hourly: {},
      };
      return cachedState;
    }
    const parsed = JSON.parse(raw) as Partial<PersistedQuota>;
    cachedState = {
      events: normalizeEvents(parsed.events),
      limits: normalizeLimits(parsed.limits),
      hourly: normalizeHourly(parsed.hourly),
    };
  } catch {
    cachedState = {
      events: [],
      limits: { ...DEFAULT_GROQ_QUOTA_LIMITS },
      hourly: {},
    };
  }
  return cachedState;
}

function persistState(state: PersistedQuota) {
  cachedState = state;
  const storage = safeStorage();
  if (!storage) return;
  try {
    storage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Sin almacenamiento: el contador vive solo en memoria.
  }
}

function notify(snapshot: GroqQuotaSnapshot) {
  listeners.forEach((listener) => {
    try {
      listener(snapshot);
    } catch {
      // Un suscriptor roto no debe bloquear al resto.
    }
  });
  try {
    if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
      window.dispatchEvent(new CustomEvent(GROQ_QUOTA_EVENT, { detail: snapshot }));
    }
  } catch {
    // Entorno sin DOM (tests): no hace falta el evento.
  }
}

/** Clave de día en UTC (la ventana diaria de Groq es UTC). */
export function utcDayKey(timestamp: number): string {
  return new Date(timestamp).toISOString().slice(0, 10);
}

/** Próxima medianoche UTC en ms. */
export function nextUtcMidnight(timestamp: number): number {
  const date = new Date(timestamp);
  return Date.UTC(
    date.getUTCFullYear(),
    date.getUTCMonth(),
    date.getUTCDate() + 1,
    0,
    0,
    0,
    0
  );
}

/** Fin de la ventana móvil de una hora. */
export function nextHourlyReset(timestamp: number): number {
  return timestamp + HOUR_MS;
}

export function computeQuotaUsage(
  events: GroqQuotaEvent[],
  now: number,
  model: GroqModelId
): { todaySeconds: number; hourSeconds: number } {
  const todayKey = utcDayKey(now);
  const hourFloor = now - HOUR_MS;
  let todaySeconds = 0;
  let hourSeconds = 0;
  for (const evt of events) {
    if (evt.model !== model) continue;
    if (evt.t > now + 60_000) continue; // reloj adelantado: ignorar futuro lejano
    if (utcDayKey(evt.t) === todayKey) todaySeconds += evt.seconds;
    if (evt.t > hourFloor) hourSeconds += evt.seconds;
  }
  return {
    todaySeconds: Math.max(0, Math.round(todaySeconds)),
    hourSeconds: Math.max(0, Math.round(hourSeconds)),
  };
}

/** Segundos enviados después de una marca de tiempo (solo eventos reales). */
function usageSince(events: GroqQuotaEvent[], model: GroqModelId, since: number): number {
  return events.reduce((sum, evt) => {
    if (evt.model !== model || evt.kind !== 'usage' || evt.t <= since) return sum;
    return sum + Math.max(0, evt.seconds);
  }, 0);
}

/**
 * Calcula los segundos usados en la última hora combinando el dato
 * autoritativo de Groq con el uso registrado después de esa medición.
 */
export function resolveHourlyUsage(
  events: GroqQuotaEvent[],
  now: number,
  model: GroqModelId,
  hourlySync?: GroqHourlySync
): { seconds: number; authoritative: boolean } {
  const estimated = computeQuotaUsage(events, now, model).hourSeconds;
  if (!hourlySync) return { seconds: estimated, authoritative: false };
  if (now - hourlySync.at > HOUR_MS) return { seconds: estimated, authoritative: false };

  const baseUsed = Math.max(0, hourlySync.limit - hourlySync.remaining);
  const seconds = Math.min(
    hourlySync.limit,
    Math.max(0, Math.round(baseUsed + usageSince(events, model, hourlySync.at)))
  );
  return { seconds, authoritative: true };
}

export function buildHistory(
  events: GroqQuotaEvent[],
  now: number,
  model: GroqModelId,
  days = 7
): Array<{ dayKey: string; seconds: number }> {
  const buckets = new Map<string, number>();
  for (let i = days - 1; i >= 0; i--) {
    buckets.set(utcDayKey(now - i * DAY_MS), 0);
  }
  for (const evt of events) {
    if (evt.model !== model) continue;
    const key = utcDayKey(evt.t);
    if (!buckets.has(key)) continue;
    buckets.set(key, (buckets.get(key) || 0) + evt.seconds);
  }
  return Array.from(buckets.entries()).map(([dayKey, seconds]) => ({
    dayKey,
    seconds: Math.max(0, Math.round(seconds)),
  }));
}

export function buildQuotaSnapshot(
  events: GroqQuotaEvent[],
  limits: GroqQuotaLimits,
  now: number,
  model: GroqModelId,
  hourlySync?: GroqHourlySync
): GroqQuotaSnapshot {
  const { todaySeconds } = computeQuotaUsage(events, now, model);
  const hourly = resolveHourlyUsage(events, now, model, hourlySync);

  const remainingSecondsToday = Math.max(0, limits.dailySeconds - todaySeconds);
  const remainingSecondsThisHour = Math.max(0, limits.hourlySeconds - hourly.seconds);
  const dailyUsedRatio = limits.dailySeconds > 0 ? todaySeconds / limits.dailySeconds : 0;
  const hourlyUsedRatio = limits.hourlySeconds > 0 ? hourly.seconds / limits.hourlySeconds : 0;
  const tone: GroqQuotaSnapshot['tone'] =
    remainingSecondsToday <= 0
      ? 'empty'
      : dailyUsedRatio >= 0.8 || remainingSecondsThisHour <= 0
        ? 'warning'
        : 'ok';

  return {
    model,
    usedSecondsToday: todaySeconds,
    usedSecondsLastHour: hourly.seconds,
    dailyLimitSeconds: limits.dailySeconds,
    hourlyLimitSeconds: limits.hourlySeconds,
    remainingSecondsToday,
    remainingSecondsThisHour,
    dailyResetAt: nextUtcMidnight(now),
    hourlyResetAt: nextHourlyReset(now),
    dailyUsedRatio,
    hourlyUsedRatio,
    tone,
    hourlyIsAuthoritative: hourly.authoritative,
    history: buildHistory(events, now, model),
  };
}

export function getGroqQuotaSnapshot(
  model: GroqModelId,
  now: number = Date.now()
): GroqQuotaSnapshot {
  lastModel = model;
  const state = readState();
  return buildQuotaSnapshot(state.events, state.limits, now, model, state.hourly[model]);
}

/** Suma los segundos facturados por el servicio (mínimo de 10 s por envío). */
export function recordGroqUsage(
  seconds: number,
  model: GroqModelId,
  now: number = Date.now()
): GroqQuotaSnapshot {
  lastModel = model;
  if (!Number.isFinite(seconds) || seconds <= 0) {
    return getGroqQuotaSnapshot(model, now);
  }
  const state = readState();
  const cutoff = now - RETENTION_MS;
  const events = state.events
    .filter((evt) => evt.t >= cutoff)
    .concat({ t: now, seconds: Math.round(seconds), model, kind: 'usage' });
  const nextState: PersistedQuota = { ...state, events };
  persistState(nextState);
  const snapshot = buildQuotaSnapshot(
    nextState.events,
    nextState.limits,
    now,
    model,
    nextState.hourly[model]
  );
  notify(snapshot);
  return snapshot;
}

/** Guarda el dato autoritativo de la ventana por hora que devuelve Groq. */
export function syncGroqHourlyQuota(
  remainingSeconds: number,
  limitSeconds: number,
  model: GroqModelId,
  now: number = Date.now()
): GroqQuotaSnapshot {
  lastModel = model;
  const state = readState();
  const hourly: Partial<Record<GroqModelId, GroqHourlySync>> = {
    ...state.hourly,
    [model]: {
      remaining: Math.max(0, Math.round(remainingSeconds)),
      limit: Math.max(1, Math.round(limitSeconds)),
      at: now,
    },
  };
  const limits = normalizeLimits({ ...state.limits, hourlySeconds: limitSeconds });
  const nextState: PersistedQuota = { events: state.events, limits, hourly };
  persistState(nextState);
  const snapshot = buildQuotaSnapshot(state.events, limits, now, model, hourly[model]);
  notify(snapshot);
  return snapshot;
}

/**
 * Ajusta el contador diario con el total real informado por Groq en un 429.
 * Evita que el estimado local se desvíe con el uso de otros dispositivos
 * que comparten la misma organización.
 */
export function applyGroqUsageCorrection(
  usedSeconds: number,
  model: GroqModelId,
  now: number = Date.now()
): GroqQuotaSnapshot {
  lastModel = model;
  const state = readState();
  const { todaySeconds } = computeQuotaUsage(state.events, now, model);
  const delta = Math.round(usedSeconds) - todaySeconds;
  if (delta !== 0) {
    const events = state.events.concat({
      t: now,
      seconds: delta,
      model,
      kind: 'correction',
    });
    persistState({ ...state, events });
  }
  const snapshot = getGroqQuotaSnapshot(model, now);
  notify(snapshot);
  return snapshot;
}

/** Actualiza los límites con los valores que devuelve Groq en los headers. */
export function updateGroqQuotaLimits(
  partial: Partial<GroqQuotaLimits>,
  model: GroqModelId,
  now: number = Date.now()
): GroqQuotaSnapshot {
  lastModel = model;
  const state = readState();
  const limits = normalizeLimits({ ...state.limits, ...partial });
  persistState({ ...state, limits });
  const snapshot = buildQuotaSnapshot(
    state.events,
    limits,
    now,
    model,
    state.hourly[model]
  );
  notify(snapshot);
  return snapshot;
}

export function resetGroqQuota(now: number = Date.now()): void {
  persistState({ events: [], limits: readState().limits, hourly: {} });
  notify(getGroqQuotaSnapshot('whisper-large-v3-turbo', now));
}

export function subscribeGroqQuota(listener: (snapshot: GroqQuotaSnapshot) => void): () => void {
  attachStorageSync();
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/* ============================================================
 * Formato para la UI
 * ============================================================ */

/** "2 h 05 min" · "38 min" · "menos de 1 min" */
export function formatQuotaDuration(seconds: number): string {
  const safe = Math.max(0, Math.round(seconds));
  if (safe < 60) return safe <= 0 ? '0 min' : 'menos de 1 min';
  const minutes = Math.floor(safe / 60);
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return rest === 0 ? `${hours} h` : `${hours} h ${String(rest).padStart(2, '0')} min`;
}

/** "5,8 h" o "8 h" para chips compactos. */
export function formatQuotaHours(seconds: number): string {
  const hours = Math.max(0, seconds) / 3600;
  if (hours < 0.1) return '0 h';
  const rounded = Math.round(hours * 10) / 10;
  return Number.isInteger(rounded)
    ? `${rounded.toFixed(0)} h`
    : `${rounded.toFixed(1).replace('.', ',')} h`;
}

/** "en 3 h 12 min" hasta el próximo reinicio. */
export function formatTimeUntil(target: number, now: number = Date.now()): string {
  const delta = Math.max(0, target - now);
  return formatQuotaDuration(Math.round(delta / 1000));
}

/** Hora local (Uruguay) del próximo reinicio diario. */
export function formatResetClock(target: number): string {
  try {
    return new Date(target).toLocaleTimeString('es-UY', {
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return new Date(target).toISOString().slice(11, 16);
  }
}
