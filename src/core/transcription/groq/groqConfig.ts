/**
 * Configuración del motor de transcripción en la nube (Groq).
 *
 * La clave se configura UNA sola vez en el servidor (`GROQ_API_KEY` en Vercel)
 * y el navegador la usa a través de `/api/groq-transcribe`. La clave nunca llega
 * al cliente ni se guarda en localStorage.
 */

import { isTauriDesktop } from '../../runtime/platform';

export type GroqModelId = 'whisper-large-v3-turbo' | 'whisper-large-v3';

export interface GroqConfig {
  /** Motor en la nube habilitado. */
  enabled: boolean;
  /** Modelo de Groq a utilizar. */
  model: GroqModelId;
  /** El profesional leyó y aceptó el aviso de privacidad. */
  consentAccepted: boolean;
  /** Si Groq falla o se agota el cupo, continuar con el motor local. */
  autoFallbackToLocal: boolean;
}

export interface GroqModelMeta {
  id: GroqModelId;
  label: string;
  description: string;
  /** Precio de referencia en USD por hora de audio (plan pago). */
  pricePerHourUsd: number;
}

export const GROQ_MODELS: GroqModelMeta[] = [
  {
    id: 'whisper-large-v3-turbo',
    label: 'whisper-large-v3-turbo',
    description:
      'Recomendado. Máxima velocidad (hasta 160× tiempo real) con precisión large-v3 para español clínico.',
    pricePerHourUsd: 0.04,
  },
  {
    id: 'whisper-large-v3',
    label: 'whisper-large-v3',
    description:
      'Un poco más preciso en audio difícil, algo más lento. Tiene un cupo gratuito independiente del turbo.',
    pricePerHourUsd: 0.111,
  },
];

export const DEFAULT_GROQ_CONFIG: GroqConfig = {
  enabled: true,
  model: 'whisper-large-v3-turbo',
  consentAccepted: false,
  autoFallbackToLocal: true,
};

const STORAGE_KEY = 'odontohelper:groq:config:v1';
const SERVER_CHECK_TIMEOUT_MS = 6000;
const SERVER_CHECK_THROTTLE_MS = 5000;

const listeners = new Set<(config: GroqConfig) => void>();
const serverListeners = new Set<(available: boolean) => void>();
let cachedConfig: GroqConfig | null = null;
/** ¿El servidor tiene configurada una GROQ_API_KEY? Se consulta a /api/health. */
let serverAvailable = false;
let serverStatusChecked = false;
let serverStatusCheckedAt = 0;

function safeStorage(): Storage | null {
  try {
    if (typeof localStorage === 'undefined') return null;
    return localStorage;
  } catch {
    return null;
  }
}

export function isGroqModelId(value: unknown): value is GroqModelId {
  return value === 'whisper-large-v3-turbo' || value === 'whisper-large-v3';
}

/** Normaliza datos persistidos o parciales a una configuración válida. */
export function normalizeGroqConfig(raw: unknown): GroqConfig {
  const source = (raw && typeof raw === 'object' ? raw : {}) as Partial<GroqConfig>;
  return {
    enabled: source.enabled === true,
    model: isGroqModelId(source.model) ? source.model : DEFAULT_GROQ_CONFIG.model,
    consentAccepted: source.consentAccepted === true,
    autoFallbackToLocal: source.autoFallbackToLocal !== false,
  };
}

export interface ReadGroqConfigOptions {
  /** Ignora la caché en memoria y relee localStorage. */
  force?: boolean;
}

export function readGroqConfig(options: ReadGroqConfigOptions = {}): GroqConfig {
  if (!options.force && cachedConfig) return cachedConfig;
  const storage = safeStorage();
  if (!storage) {
    // Sin almacenamiento, dentro de esta sesión vale la config en memoria.
    cachedConfig = cachedConfig ?? { ...DEFAULT_GROQ_CONFIG };
    return cachedConfig;
  }
  try {
    const raw = storage.getItem(STORAGE_KEY);
    if (!raw) {
      // Si nunca se guardó nada (o el navegador bloqueó la escritura),
      // conservamos lo que ya había en memoria en lugar de perder el consentimiento.
      cachedConfig = cachedConfig ?? { ...DEFAULT_GROQ_CONFIG };
      return cachedConfig;
    }
    const parsed = JSON.parse(raw) as unknown;
    cachedConfig = normalizeGroqConfig(parsed);

    // Migración: versiones anteriores guardaban la clave personal en el
    // navegador. La eliminamos del almacenamiento local al leerla.
    if (parsed && typeof parsed === 'object' && 'apiKey' in parsed) {
      try {
        storage.setItem(STORAGE_KEY, JSON.stringify(cachedConfig));
      } catch {
        // Sin almacenamiento disponible: la configuración queda solo en memoria.
      }
    }
  } catch {
    cachedConfig = cachedConfig ?? { ...DEFAULT_GROQ_CONFIG };
  }
  return cachedConfig;
}

export function writeGroqConfig(patch: Partial<GroqConfig>): GroqConfig {
  // Partimos siempre de lo persistido para no pisar cambios hechos por otra
  // pestaña o por otra instancia del módulo con una caché vieja.
  const next = normalizeGroqConfig({ ...readGroqConfig({ force: true }), ...patch });
  cachedConfig = next;
  const storage = safeStorage();
  if (storage) {
    try {
      storage.setItem(STORAGE_KEY, JSON.stringify(next));
    } catch {
      // Sin almacenamiento disponible: la configuración queda solo en memoria.
    }
  }
  listeners.forEach((listener) => {
    try {
      listener(next);
    } catch {
      // Un suscriptor roto no debe bloquear al resto.
    }
  });
  return next;
}

export function subscribeGroqConfig(listener: (config: GroqConfig) => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/* ============================================================
 * Clave del servidor (proxy /api/groq-transcribe)
 * ============================================================ */

export function isGroqServerAvailable(): boolean {
  return serverAvailable;
}

export function hasGroqServerStatus(): boolean {
  return serverStatusChecked;
}

export function setGroqServerAvailable(available: boolean): void {
  const next = Boolean(available);
  const changed = next !== serverAvailable || !serverStatusChecked;
  serverAvailable = next;
  serverStatusChecked = true;
  if (changed) {
    serverListeners.forEach((listener) => {
      try {
        listener(next);
      } catch {
        // Un suscriptor roto no debe bloquear al resto.
      }
    });
  }
}

export function subscribeGroqServerStatus(
  listener: (available: boolean) => void
): () => void {
  serverListeners.add(listener);
  return () => {
    serverListeners.delete(listener);
  };
}

/**
 * Consulta /api/health para saber si el despliegue tiene GROQ_API_KEY.
 * En escritorio/Tauri no hay backend propio: la nube queda deshabilitada.
 */
export async function refreshGroqServerStatus(signal?: AbortSignal): Promise<boolean> {
  if (typeof window === 'undefined' || isTauriDesktop()) {
    setGroqServerAvailable(false);
    return false;
  }
  const now = Date.now();
  // Evita repetir la consulta en ráfaga (p. ej. varias sesiones pendientes).
  if (serverStatusChecked && now - serverStatusCheckedAt < SERVER_CHECK_THROTTLE_MS) {
    return serverAvailable;
  }
  try {
    const timeout =
      typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function'
        ? AbortSignal.timeout(SERVER_CHECK_TIMEOUT_MS)
        : undefined;
    const response = await fetch('/api/health', {
      headers: { Accept: 'application/json' },
      signal: signal ?? timeout,
    });
    serverStatusCheckedAt = Date.now();
    if (!response.ok) {
      setGroqServerAvailable(false);
      return false;
    }
    const data = (await response.json()) as { groqProxyConfigured?: boolean };
    const available = data.groqProxyConfigured === true;
    setGroqServerAvailable(available);
    return available;
  } catch {
    // Un timeout de arranque no debe dejar la nube apagada para siempre: la
    // próxima transcripción vuelve a consultar (con throttle de 5 s).
    serverStatusCheckedAt = Date.now();
    setGroqServerAvailable(false);
    return false;
  }
}

/** Solo se usa Groq cuando está habilitado, el aviso fue aceptado y el servidor tiene clave. */
export function isGroqReady(config: GroqConfig = readGroqConfig()): boolean {
  return Boolean(config.enabled && config.consentAccepted && serverAvailable);
}

/** Motivo por el que Groq no está operativo, para mostrarlo en la UI. */
export function getGroqReadinessIssue(config: GroqConfig = readGroqConfig()): string | null {
  if (!config.enabled) return 'El motor en la nube está desactivado.';
  if (!serverAvailable) {
    return serverStatusChecked
      ? 'El servidor no tiene configurada la clave del servicio en la nube.'
      : 'Verificando la configuración del servidor...';
  }
  if (!config.consentAccepted) return 'Falta aceptar el aviso de privacidad.';
  return null;
}
