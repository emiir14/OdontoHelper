/**
 * Configuración del motor de transcripción en la nube (Groq).
 *
 * Hay dos formas de autenticar:
 *  1. Clave del servidor (recomendada para producción): se configura una sola
 *     vez como `GROQ_API_KEY` en Vercel y la app la usa a través de
 *     `/api/groq-transcribe`. La clave nunca llega al navegador.
 *  2. Clave personal: se guarda SOLO en este dispositivo (localStorage), para
 *     uso offline, escritorio o instalaciones sin backend propio.
 */

import { isTauriDesktop } from '../../runtime/platform';

export type GroqModelId = 'whisper-large-v3-turbo' | 'whisper-large-v3';
export type GroqTransport = 'direct' | 'proxy';

export interface GroqConfig {
  /** Motor en la nube habilitado. */
  enabled: boolean;
  /** Clave personal del profesional (gsk_...). */
  apiKey: string;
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
  enabled: false,
  apiKey: '',
  model: 'whisper-large-v3-turbo',
  consentAccepted: false,
  autoFallbackToLocal: true,
};

const STORAGE_KEY = 'odontohelper:groq:config:v1';

const listeners = new Set<(config: GroqConfig) => void>();
const serverListeners = new Set<(available: boolean) => void>();
let cachedConfig: GroqConfig | null = null;
/** ¿El servidor tiene configurada una GROQ_API_KEY? Se consulta a /api/health. */
let serverAvailable = false;
let serverStatusChecked = false;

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
    apiKey: typeof source.apiKey === 'string' ? source.apiKey.trim() : '',
    model: isGroqModelId(source.model) ? source.model : DEFAULT_GROQ_CONFIG.model,
    consentAccepted: source.consentAccepted === true,
    autoFallbackToLocal: source.autoFallbackToLocal !== false,
  };
}

export function readGroqConfig(): GroqConfig {
  if (cachedConfig) return cachedConfig;
  const storage = safeStorage();
  if (!storage) {
    cachedConfig = { ...DEFAULT_GROQ_CONFIG };
    return cachedConfig;
  }
  try {
    const raw = storage.getItem(STORAGE_KEY);
    cachedConfig = raw ? normalizeGroqConfig(JSON.parse(raw)) : { ...DEFAULT_GROQ_CONFIG };
  } catch {
    cachedConfig = { ...DEFAULT_GROQ_CONFIG };
  }
  return cachedConfig;
}

export function writeGroqConfig(patch: Partial<GroqConfig>): GroqConfig {
  const next = normalizeGroqConfig({ ...readGroqConfig(), ...patch });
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
 * En escritorio/Tauri no hay backend propio: se usa la clave personal.
 */
export async function refreshGroqServerStatus(signal?: AbortSignal): Promise<boolean> {
  if (typeof window === 'undefined' || isTauriDesktop()) {
    setGroqServerAvailable(false);
    return false;
  }
  try {
    const timeout =
      typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function'
        ? AbortSignal.timeout(3000)
        : undefined;
    const response = await fetch('/api/health', {
      headers: { Accept: 'application/json' },
      signal: signal ?? timeout,
    });
    if (!response.ok) {
      setGroqServerAvailable(false);
      return false;
    }
    const data = (await response.json()) as { groqProxyConfigured?: boolean };
    const available = data.groqProxyConfigured === true;
    setGroqServerAvailable(available);
    return available;
  } catch {
    setGroqServerAvailable(false);
    return false;
  }
}

/** Clave personal si existe; si no, proxy con la clave del servidor. */
export function resolveGroqTransport(config: GroqConfig = readGroqConfig()): GroqTransport {
  return config.apiKey ? 'direct' : 'proxy';
}

/** Solo se usa Groq cuando está habilitado, hay una clave disponible y el aviso fue aceptado. */
export function isGroqReady(config: GroqConfig = readGroqConfig()): boolean {
  return Boolean(
    config.enabled && config.consentAccepted && (config.apiKey || serverAvailable)
  );
}

/** Motivo por el que Groq no está operativo, para mostrarlo en la UI. */
export function getGroqReadinessIssue(config: GroqConfig = readGroqConfig()): string | null {
  if (!config.enabled) return 'El motor en la nube está desactivado.';
  if (!config.apiKey && !serverAvailable) {
    return serverStatusChecked
      ? 'Falta la API key de Groq y el servidor no tiene una clave configurada.'
      : 'Falta la API key de Groq.';
  }
  if (!config.consentAccepted) return 'Falta aceptar el aviso de privacidad.';
  return null;
}

export function looksLikeGroqKey(key: string): boolean {
  return /^gsk_[A-Za-z0-9]{20,}$/.test(key.trim());
}

/** Muestra la clave enmascarada para confirmar cuál está cargada. */
export function maskGroqKey(key: string): string {
  const trimmed = key.trim();
  if (trimmed.length <= 10) return trimmed ? '••••' : '';
  return `${trimmed.slice(0, 6)}••••••••${trimmed.slice(-4)}`;
}
