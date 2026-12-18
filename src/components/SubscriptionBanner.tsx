import React, { useState } from 'react';
import { AlertTriangle, Clock, Landmark, X } from 'lucide-react';
import { evaluateSubscriptionStatus } from '../core/clinic/subscriptionPlans';
import { useAppStore } from '../store/useAppStore';

function formatAlertBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const gib = 1024 * 1024 * 1024;
  const mib = 1024 * 1024;
  if (bytes >= gib) return `${(bytes / gib).toFixed(2)} GB`;
  if (bytes >= mib) return `${(bytes / mib).toFixed(1)} MB`;
  return `${Math.round(bytes / 1024)} KB`;
}

export const SubscriptionBanner: React.FC = () => {
  const {
    workspaceSubscription,
    recordingQuota,
    patientFilesUsage,
    transferRequests,
    openTransferModal,
    setView,
  } = useAppStore();
  const [dismissedOkTrial, setDismissedOkTrial] = useState(false);

  if (!workspaceSubscription) return null;

  const evaluation = evaluateSubscriptionStatus(workspaceSubscription);
  const hasPendingTransfer = transferRequests.some((r) => r.status === 'pending');

  // Alerta roja en la parte superior únicamente cuando alguna cuota del
  // consultorio está cerca del tope (>= 80 %) o ya agotada. El detalle del
  // consumo vive solo en "Mi Perfil".
  const quotaAlerts: string[] = [];

  if (patientFilesUsage && (patientFilesUsage.warning || patientFilesUsage.full)) {
    const pct = Math.round(patientFilesUsage.percent);
    quotaAlerts.push(
      patientFilesUsage.full
        ? `Almacenamiento clínico completo: ${formatAlertBytes(patientFilesUsage.usedBytes)} de ${formatAlertBytes(patientFilesUsage.quotaBytes)} (${pct} %).`
        : `Almacenamiento clínico cerca del tope: ${pct} % usado (${formatAlertBytes(patientFilesUsage.usedBytes)} de ${formatAlertBytes(patientFilesUsage.quotaBytes)}).`
    );
  }

  if (recordingQuota?.dailyLimitSec && recordingQuota.dailyLimitSec > 0) {
    const pct = Math.min(
      100,
      Math.round((recordingQuota.usedSecondsToday / recordingQuota.dailyLimitSec) * 100)
    );
    if (pct >= 80) {
      quotaAlerts.push(
        recordingQuota.blockedReason === 'daily' || recordingQuota.blocked
          ? 'Cupo diario de grabación agotado.'
          : `Grabación diaria cerca del tope: ${pct} % del cupo usado.`
      );
    }
  }

  if (recordingQuota?.monthlyLimitSec && recordingQuota.monthlyLimitSec > 0) {
    const pct = Math.min(
      100,
      Math.round(
        ((recordingQuota.usedSecondsThisMonth ?? 0) / recordingQuota.monthlyLimitSec) * 100
      )
    );
    if (pct >= 80) {
      quotaAlerts.push(
        recordingQuota.blockedReason === 'monthly' || recordingQuota.blocked
          ? 'Cupo mensual de grabación agotado.'
          : `Grabación mensual cerca del tope: ${pct} % del cupo usado.`
      );
    }
  }

  const hasQuotaAlert = quotaAlerts.length > 0;

  // Avisos de suscripción (vencimiento / prueba) se mantienen aparte.
  const shouldShowSubscription =
    evaluation.alertLevel !== 'ok' || (evaluation.isTrial && !dismissedOkTrial);

  if (!hasQuotaAlert && !shouldShowSubscription) return null;

  const toneClass =
    evaluation.alertLevel === 'expired'
      ? 'bg-rose-50 dark:bg-rose-950/50 border-rose-200 dark:border-rose-900/70 text-rose-900 dark:text-rose-100'
      : evaluation.alertLevel === 'critical' || evaluation.alertLevel === 'warning'
      ? 'bg-amber-50 dark:bg-amber-950/40 border-amber-200 dark:border-amber-900/60 text-amber-950 dark:text-amber-100'
      : 'bg-teal-50/80 dark:bg-teal-950/35 border-teal-200/80 dark:border-teal-900/60 text-teal-950 dark:text-teal-100';

  const preferredTier =
    evaluation.tier === 'trial' ? 'base' : evaluation.tier;

  return (
    <>
      {hasQuotaAlert && (
        <div
          role="alert"
          className="no-print border-b border-rose-200/70 dark:border-rose-900/60 bg-white/95 dark:bg-slate-950/95 px-3 sm:px-6 lg:px-8 py-2 text-xs text-rose-700 dark:text-rose-300"
        >
          <div className="max-w-7xl mx-auto flex flex-wrap items-center gap-x-3 gap-y-1">
            <AlertTriangle className="w-4 h-4 shrink-0 text-rose-600 dark:text-rose-400" />
            {quotaAlerts.map((text) => (
              <span key={text} className="font-semibold tabular-nums">
                {text}
              </span>
            ))}
            <button
              type="button"
              onClick={() => setView('profile')}
              className="font-semibold underline underline-offset-2 hover:text-rose-900 dark:hover:text-rose-200 cursor-pointer"
            >
              Ver consumo en Mi Perfil
            </button>
          </div>
        </div>
      )}

      {shouldShowSubscription && (
        <div
          role={evaluation.alertLevel === 'expired' ? 'alert' : 'status'}
          className={`no-print border-b px-3 sm:px-6 lg:px-8 py-2.5 text-xs ${toneClass}`}
        >
          <div className="max-w-7xl mx-auto flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
            <div className="flex items-start sm:items-center gap-2.5 min-w-0 flex-1">
              {evaluation.alertLevel === 'expired' || evaluation.alertLevel === 'critical' ? (
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 sm:mt-0 text-rose-600 dark:text-rose-400" />
              ) : (
                <Clock className="w-4 h-4 shrink-0 mt-0.5 sm:mt-0 text-teal-700 dark:text-teal-300" />
              )}
              <div className="min-w-0 space-y-1 flex-1">
                <div>
                  <span className="font-semibold tabular-nums">{evaluation.headline}</span>
                  <span className="hidden md:inline opacity-80">
                    {' '}
                    · {evaluation.description}
                  </span>
                  {hasPendingTransfer && (
                    <span className="block sm:inline sm:ml-2 font-medium underline underline-offset-2">
                      Transferencia pendiente de verificación
                    </span>
                  )}
                </div>
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 shrink-0">
              <button
                type="button"
                onClick={() => openTransferModal(preferredTier, evaluation.billingCycle)}
                title="Abrir modal para activar o renovar tu plan mediante transferencia bancaria"
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-white dark:bg-slate-900 border border-current/20 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap cursor-pointer"
              >
                <Landmark className="w-3.5 h-3.5 shrink-0" />
                <span>
                  {evaluation.isExpired
                    ? 'Renovar por transferencia'
                    : evaluation.isTrial
                    ? 'Activar plan por transferencia'
                    : 'Renovar plan'}
                </span>
              </button>

              {evaluation.alertLevel === 'ok' && evaluation.isTrial && (
                <button
                  type="button"
                  onClick={() => setDismissedOkTrial(true)}
                  aria-label="Ocultar aviso temporalmente"
                  title="Ocultar temporalmente este aviso informativo durante la sesión"
                  className="p-1.5 rounded-lg hover:bg-black/5 dark:hover:bg-white/10 transition-colors cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </>
  );
};
