import React, { useState } from 'react';
import { AlertTriangle, Clock, Landmark, Mic, X } from 'lucide-react';
import { evaluateSubscriptionStatus, getRecordingQuotaStatusCopy } from '../core/clinic/subscriptionPlans';
import { useAppStore } from '../store/useAppStore';

export const SubscriptionBanner: React.FC = () => {
  const { workspaceSubscription, recordingQuota, transferRequests, openTransferModal } =
    useAppStore();
  const [dismissedOkTrial, setDismissedOkTrial] = useState(false);

  if (!workspaceSubscription) return null;

  const evaluation = evaluateSubscriptionStatus(workspaceSubscription);
  const hasPendingTransfer = transferRequests.some((r) => r.status === 'pending');

  const hasDailyLimit = Boolean(
    recordingQuota?.dailyLimitSec && recordingQuota.dailyLimitSec > 0
  );
  const hasMonthlyLimit = Boolean(
    recordingQuota?.monthlyLimitSec && recordingQuota.monthlyLimitSec > 0
  );
  const quotaBlocked = Boolean(recordingQuota?.blocked);
  const quotaCopy = getRecordingQuotaStatusCopy(recordingQuota);

  const limitMin =
    recordingQuota?.dailyLimitSec != null
      ? Math.round(recordingQuota.dailyLimitSec / 60)
      : 60;
  const usedMin = recordingQuota ? Math.floor(recordingQuota.usedSecondsToday / 60) : 0;
  const remainingMin =
    recordingQuota?.remainingSecondsToday != null
      ? Math.max(0, Math.ceil(recordingQuota.remainingSecondsToday / 60))
      : limitMin;
  const usedDailyPct =
    recordingQuota?.dailyLimitSec && recordingQuota.dailyLimitSec > 0
      ? Math.min(
          100,
          Math.round((recordingQuota.usedSecondsToday / recordingQuota.dailyLimitSec) * 100)
        )
      : 0;

  const monthlyLimitHours =
    recordingQuota?.monthlyLimitSec != null
      ? Math.round(recordingQuota.monthlyLimitSec / 3600)
      : 0;
  const usedMonthHours =
    recordingQuota?.usedSecondsThisMonth != null
      ? Math.round((recordingQuota.usedSecondsThisMonth / 3600) * 10) / 10
      : 0;
  const remainingMonthHours =
    recordingQuota?.remainingSecondsThisMonth != null
      ? Math.max(0, Math.round((recordingQuota.remainingSecondsThisMonth / 3600) * 10) / 10)
      : monthlyLimitHours;
  const usedMonthPct =
    recordingQuota?.monthlyLimitSec && recordingQuota.monthlyLimitSec > 0
      ? Math.min(
          100,
          Math.round(
            ((recordingQuota.usedSecondsThisMonth ?? 0) / recordingQuota.monthlyLimitSec) * 100
          )
        )
      : 0;

  // Show alert banners on ALL tiers when approaching expiration or expired,
  // when daily or monthly recording cap is reached (or >=85% monthly), or during active trial.
  const shouldShow =
    evaluation.alertLevel !== 'ok' ||
    quotaBlocked ||
    (hasMonthlyLimit && usedMonthPct >= 85) ||
    (evaluation.isTrial && !dismissedOkTrial);

  if (!shouldShow) return null;

  const toneClass =
    evaluation.alertLevel === 'expired' || quotaBlocked
      ? 'bg-rose-50 dark:bg-rose-950/50 border-rose-200 dark:border-rose-900/70 text-rose-900 dark:text-rose-100'
      : evaluation.alertLevel === 'critical' || evaluation.alertLevel === 'warning' || (hasMonthlyLimit && usedMonthPct >= 85)
      ? 'bg-amber-50 dark:bg-amber-950/40 border-amber-200 dark:border-amber-900/60 text-amber-950 dark:text-amber-100'
      : 'bg-teal-50/80 dark:bg-teal-950/35 border-teal-200/80 dark:border-teal-900/60 text-teal-950 dark:text-teal-100';

  const preferredTier =
    evaluation.tier === 'trial' ? 'base' : evaluation.tier;

  return (
    <div
      role={evaluation.alertLevel === 'expired' || quotaBlocked ? 'alert' : 'status'}
      className={`no-print border-b px-3 sm:px-6 lg:px-8 py-2.5 text-xs ${toneClass}`}
    >
      <div className="max-w-7xl mx-auto flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
        <div className="flex items-start sm:items-center gap-2.5 min-w-0 flex-1">
          {evaluation.alertLevel === 'expired' ||
          evaluation.alertLevel === 'critical' ||
          quotaBlocked ? (
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 sm:mt-0 text-rose-600 dark:text-rose-400" />
          ) : (
            <Clock className="w-4 h-4 shrink-0 mt-0.5 sm:mt-0 text-teal-700 dark:text-teal-300" />
          )}
          <div className="min-w-0 space-y-1 flex-1">
            <div>
              <span className="font-semibold tabular-nums">
                {quotaBlocked ? quotaCopy.headline : evaluation.headline}
              </span>
              <span className="hidden md:inline opacity-80">
                {' '}
                ·{' '}
                {quotaBlocked ? quotaCopy.detail : evaluation.description}
              </span>
              {hasPendingTransfer && (
                <span className="block sm:inline sm:ml-2 font-medium underline underline-offset-2">
                  Transferencia pendiente de verificación
                </span>
              )}
            </div>

            {hasDailyLimit && (
              <div className="flex flex-wrap items-center gap-2.5 text-[11px] font-mono tabular-nums">
                <span className="inline-flex items-center gap-1 font-semibold">
                  <Mic className="w-3 h-3 shrink-0" />
                  <span>
                    {quotaBlocked && recordingQuota?.blockedReason !== 'monthly'
                      ? `Cupo diario agotado (${usedMin}/${limitMin} min) · Renueva mañana`
                      : `Grabación diaria: ${usedMin}/${limitMin} min usados · Restan ${remainingMin} min hoy`}
                  </span>
                </span>
                <div className="w-28 h-1.5 rounded-full bg-black/10 dark:bg-white/15 overflow-hidden">
                  <div
                    className={`h-full rounded-full transition-all ${
                      quotaBlocked
                        ? 'bg-rose-600'
                        : usedDailyPct >= 80
                        ? 'bg-amber-600'
                        : 'bg-teal-600'
                    }`}
                    style={{ width: `${usedDailyPct}%` }}
                  />
                </div>
              </div>
            )}

            {!hasDailyLimit && hasMonthlyLimit && (
              <div className="flex flex-wrap items-center gap-2.5 text-[11px] font-mono tabular-nums">
                <span className="inline-flex items-center gap-1 font-semibold">
                  <Mic className="w-3 h-3 shrink-0" />
                  <span>
                    {quotaBlocked
                      ? `Cupo mensual agotado (${usedMonthHours}/${monthlyLimitHours} h este mes)`
                      : `Grabación mensual: ${usedMonthHours}/${monthlyLimitHours} h usadas · Restan ${remainingMonthHours} h`}
                  </span>
                </span>
                <div className="w-28 h-1.5 rounded-full bg-black/10 dark:bg-white/15 overflow-hidden">
                  <div
                    className={`h-full rounded-full transition-all ${
                      quotaBlocked
                        ? 'bg-rose-600'
                        : usedMonthPct >= 85
                        ? 'bg-amber-600'
                        : 'bg-teal-600'
                    }`}
                    style={{ width: `${usedMonthPct}%` }}
                  />
                </div>
              </div>
            )}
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

          {evaluation.alertLevel === 'ok' && evaluation.isTrial && !quotaBlocked && (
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
  );
};
