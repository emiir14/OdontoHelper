import React from 'react';
import { Cloud } from 'lucide-react';
import {
  formatQuotaDuration,
  formatQuotaHours,
  formatResetClock,
} from '../../core/transcription/groq/groqQuota';
import { isGroqReady } from '../../core/transcription/groq/groqConfig';
import { useGroqConfig, useGroqQuota, useGroqServerStatus } from './useGroq';

/**
 * Chip compacto con las horas gratuitas restantes de Groq.
 * Se oculta si la nube no está configurada.
 */
export const GroqQuotaChip: React.FC<{ onClick?: () => void }> = ({ onClick }) => {
  const [config] = useGroqConfig();
  const quota = useGroqQuota(config.model);
  // Suscribe el chip al estado del proxy para que aparezca apenas se detecta
  // la clave del servidor, sin esperar a otro cambio de configuración.
  useGroqServerStatus();

  if (!isGroqReady(config)) return null;

  const toneClass =
    quota.tone === 'empty'
      ? 'text-rose-700 dark:text-rose-300 bg-rose-50 dark:bg-rose-950/40 border-rose-200 dark:border-rose-900/60'
      : quota.tone === 'warning'
        ? 'text-amber-700 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/40 border-amber-200 dark:border-amber-900/60'
        : 'text-teal-700 dark:text-teal-300 bg-teal-50 dark:bg-teal-950/40 border-teal-200 dark:border-teal-900/60';

  const title = [
    `Groq gratis: quedan ${formatQuotaDuration(quota.remainingSecondsToday)} de ${formatQuotaHours(quota.dailyLimitSeconds)} hoy`,
    `Límite por hora: ${formatQuotaDuration(quota.remainingSecondsThisHour)} de ${formatQuotaHours(quota.hourlyLimitSeconds)}${quota.hourlyIsAuthoritative ? ' (dato de Groq)' : ''}`,
    `Se renueva a las ${formatResetClock(quota.dailyResetAt)}`,
  ].join(' · ');

  return (
    <button
      type="button"
      onClick={onClick}
      title={title}
      aria-label={title}
      className={`inline-flex items-center gap-1.5 px-2 py-1.5 rounded-xl border text-[11px] font-semibold transition-colors min-h-[34px] cursor-pointer hover:brightness-95 ${toneClass}`}
    >
      <Cloud className="w-3.5 h-3.5 shrink-0" />
      <span className="font-mono tabular-nums">{formatQuotaHours(quota.remainingSecondsToday)}</span>
      <span className="hidden xl:inline text-[10px] font-medium opacity-70">restantes</span>
    </button>
  );
};
