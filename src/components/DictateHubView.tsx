import React from 'react';
import { Mic } from 'lucide-react';
import { getRecordingQuotaStatusCopy } from '../core/clinic/subscriptionPlans';
import { useAppStore } from '../store/useAppStore';
import { DetailView } from './DetailView';
import { HomeView } from './HomeView';
import { RecordingView } from './RecordingView';

export const DictateHubView: React.FC = () => {
  const { currentView, recordingQuota } = useAppStore();

  const hasDailyLimit = Boolean(
    recordingQuota?.dailyLimitSec && recordingQuota.dailyLimitSec > 0
  );
  const hasMonthlyLimit = Boolean(
    recordingQuota?.monthlyLimitSec && recordingQuota.monthlyLimitSec > 0
  );
  const limitMin =
    recordingQuota?.dailyLimitSec != null
      ? Math.round(recordingQuota.dailyLimitSec / 60)
      : 60;
  const remainingMin =
    recordingQuota?.remainingSecondsToday != null
      ? Math.max(0, Math.ceil(recordingQuota.remainingSecondsToday / 60))
      : limitMin;
  const limitHours =
    recordingQuota?.monthlyLimitSec != null
      ? Math.round(recordingQuota.monthlyLimitSec / 3600)
      : 0;
  const remainingHours =
    recordingQuota?.remainingSecondsThisMonth != null
      ? Math.max(0, Math.round((recordingQuota.remainingSecondsThisMonth / 3600) * 10) / 10)
      : limitHours;
  const quotaCopy = getRecordingQuotaStatusCopy(recordingQuota);

  return (
    <div className="flex flex-col h-full">
      {currentView === 'home' && (
        <div className="no-print border-b border-slate-200/80 dark:border-slate-800/80 bg-white/70 dark:bg-slate-900/50 px-4 sm:px-6 lg:px-8 py-2.5">
          <div className="max-w-6xl mx-auto flex flex-wrap items-center justify-between gap-3">
            <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200">
              <Mic className="w-3.5 h-3.5 text-teal-600 dark:text-teal-400" />
              <span>Grabaciones y dictado</span>
            </div>

            <span className="text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
              {hasDailyLimit
                ? recordingQuota?.blocked
                  ? quotaCopy.shortBadge
                  : `Groq · Restan ${remainingMin} / ${limitMin} min hoy`
                : hasMonthlyLimit
                ? recordingQuota?.blocked
                  ? quotaCopy.shortBadge
                  : `Groq · Restan ${remainingHours} / ${limitHours} h este mes`
                : 'Transcripción por voz en la nube con Groq'}
            </span>
          </div>
        </div>
      )}

      <div className="flex-1 min-h-0">
        {currentView === 'home' && <HomeView />}
        {currentView === 'recording' && <RecordingView />}
        {currentView === 'detail' && <DetailView />}
      </div>
    </div>
  );
};
