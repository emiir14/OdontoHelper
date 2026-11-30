import { useEffect, useState } from 'react';
import type { GroqConfig, GroqModelId } from '../../core/transcription/groq/groqConfig';
import {
  readGroqConfig,
  subscribeGroqConfig,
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
