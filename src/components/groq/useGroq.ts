import { useEffect, useState } from 'react';
import type { GroqConfig, GroqModelId } from '../../core/transcription/groq/groqConfig';
import {
  hasGroqServerStatus,
  isGroqServerAvailable,
  readGroqConfig,
  refreshGroqServerStatus,
  subscribeGroqConfig,
  subscribeGroqServerStatus,
  writeGroqConfig,
} from '../../core/transcription/groq/groqConfig';
import type { GroqQuotaSnapshot } from '../../core/transcription/groq/groqQuota';
import {
  getGroqQuotaSnapshot,
  subscribeGroqQuota,
} from '../../core/transcription/groq/groqQuota';

/** Configuración local de Groq, sincronizada entre componentes. */
export function useGroqConfig(): [GroqConfig, (patch: Partial<GroqConfig>) => GroqConfig] {
  const [config, setConfig] = useState<GroqConfig>(() => readGroqConfig());

  useEffect(() => subscribeGroqConfig(setConfig), []);

  return [config, writeGroqConfig];
}

/** Snapshot del cupo gratuito, actualizado cada 30 segundos y al registrar uso. */
export function useGroqQuota(model: GroqModelId): GroqQuotaSnapshot {
  const [snapshot, setSnapshot] = useState<GroqQuotaSnapshot>(() =>
    getGroqQuotaSnapshot(model)
  );

  useEffect(() => {
    const refresh = () => setSnapshot(getGroqQuotaSnapshot(model));
    refresh();

    const unsubscribe = subscribeGroqQuota((next) => {
      if (next.model === model) setSnapshot(next);
    });
    const intervalId = window.setInterval(refresh, 30_000);

    return () => {
      unsubscribe();
      window.clearInterval(intervalId);
    };
  }, [model]);

  return snapshot;
}

export interface GroqServerStatus {
  /** El despliegue tiene GROQ_API_KEY y acepta transcripciones por proxy. */
  available: boolean;
  /** Ya se consultó /api/health al menos una vez. */
  checked: boolean;
}

/** Estado de la clave del servidor (proxy), consultado una vez y sincronizado. */
export function useGroqServerStatus(): GroqServerStatus {
  const [status, setStatus] = useState<GroqServerStatus>(() => ({
    available: isGroqServerAvailable(),
    checked: hasGroqServerStatus(),
  }));

  useEffect(() => {
    const unsubscribe = subscribeGroqServerStatus((available) => {
      setStatus({ available, checked: true });
    });

    if (!hasGroqServerStatus()) {
      void refreshGroqServerStatus().then((available) => {
        setStatus({ available, checked: true });
      });
    } else {
      setStatus({ available: isGroqServerAvailable(), checked: true });
    }

    return unsubscribe;
  }, []);

  return status;
}
