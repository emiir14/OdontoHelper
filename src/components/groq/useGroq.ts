import { useEffect, useState } from 'react';
import type { GroqConfig } from '../../core/transcription/groq/groqConfig';
import {
  hasGroqServerStatus,
  isGroqServerAvailable,
  readGroqConfig,
  refreshGroqServerStatus,
  subscribeGroqConfig,
  subscribeGroqServerStatus,
  writeGroqConfig,
} from '../../core/transcription/groq/groqConfig';

/** Configuración local de Groq, sincronizada entre componentes. */
export function useGroqConfig(): [GroqConfig, (patch: Partial<GroqConfig>) => GroqConfig] {
  const [config, setConfig] = useState<GroqConfig>(() => readGroqConfig());

  useEffect(() => subscribeGroqConfig(setConfig), []);

  return [config, writeGroqConfig];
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
