/**
 * Configuración del motor de transcripción en la nube (Groq).
 *
 * La clave se configura en Cloudflare (`GROQ_API_KEY`) y el navegador
 * la usa a través de `/api/groq-transcribe`. La clave nunca llega al cliente.
 */

export type GroqModelId = 'whisper-large-v3-turbo' | 'whisper-large-v3';

export interface GroqConfig {
  /** Motor Groq habilitado. */
  enabled: boolean;
  /** Modelo de Groq a utilizar. */
  model: GroqModelId;
  /** El profesional leyó y aceptó el aviso de privacidad. */
  consentAccepted: boolean;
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
      'Máxima precisión en audio difícil con un cupo gratuito independiente del modelo turbo.',
    pricePerHourUsd: 0.111,
  },
];

export const DEFAULT_GROQ_CONFIG: GroqConfig = {
  enabled: true,
  model: 'whisper-large-v3-turbo',
  consentAccepted: false,
};

const STORAGE_KEY = 'odontohelper:groq:config:v1';
const SERVER_CHECK_TIMEOUT_MS = 6000;
const SERVER_CHECK_THROTTLE_MS = 5000;

const listeners = new Set<(config: GroqConfig) => void>();
const serverListeners = new Set<(available: boolean) => void>();
let cachedConfig: GroqConfig | null = null;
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

export function normalizeGroqConfig(raw: unknown): GroqConfig {
  const source = (raw && typeof raw === 'object' ? raw : {}) as Partial<GroqConfig>;
  return {
    enabled: source.enabled !== false,
    model: isGroqModelId(source.model) ? source.model : DEFAULT_GROQ_CONFIG.model,
    consentAccepted: source.consentAccepted === true,
  };
}

export interface ReadGroqConfigOptions {
  force?: boolean;
}

export function readGroqConfig(options: ReadGroqConfigOptions = {}): GroqConfig {
  if (!options.force && cachedConfig) return cachedConfig;
  const storage = safeStorage();
  if (!storage) {
    cachedConfig = cachedConfig ?? { ...DEFAULT_GROQ_CONFIG };
    return cachedConfig;
  }
  try {
    const raw = storage.getItem(STORAGE_KEY);
    if (!raw) {
      cachedConfig = cachedConfig ?? { ...DEFAULT_GROQ_CONFIG };
      return cachedConfig;
    }
    const parsed = JSON.parse(raw) as unknown;
    cachedConfig = normalizeGroqConfig(parsed);
  } catch {
    cachedConfig = cachedConfig ?? { ...DEFAULT_GROQ_CONFIG };
  }
  return cachedConfig;
}

export function writeGroqConfig(patch: Partial<GroqConfig>): GroqConfig {
  const next = normalizeGroqConfig({ ...readGroqConfig({ force: true }), ...patch });
  cachedConfig = next;
  const storage = safeStorage();
  if (storage) {
    try {
      storage.setItem(STORAGE_KEY, JSON.stringify(next));
    } catch {
      // ignore storage errors
    }
  }
  listeners.forEach((listener) => {
    try {
      listener(next);
    } catch {
      // ignore broken listeners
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
        // ignore broken listeners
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

export async function refreshGroqServerStatus(signal?: AbortSignal): Promise<boolean> {
  if (typeof window === 'undefined') {
    setGroqServerAvailable(false);
    return false;
  }
  const now = Date.now();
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
    serverStatusCheckedAt = Date.now();
    setGroqServerAvailable(false);
    return false;
  }
}

export function isGroqReady(config: GroqConfig = readGroqConfig()): boolean {
  return Boolean(config.enabled && config.consentAccepted && serverAvailable);
}

export function getGroqReadinessIssue(config: GroqConfig = readGroqConfig()): string | null {
  if (!config.enabled) return 'El motor Groq está desactivado.';
  if (!serverAvailable) {
    return serverStatusChecked
      ? 'El servidor no tiene configurada la clave GROQ_API_KEY.'
      : 'Verificando la configuración del servidor...';
  }
  if (!config.consentAccepted) return 'Falta aceptar el aviso de privacidad de Groq.';
  return null;
}
