import React from 'react';
import { Mic } from 'lucide-react';
import { useAppStoreShallow } from '../store/useAppStore';
import { DetailView } from './DetailView';
import { HomeView } from './HomeView';
import { RecordingView } from './RecordingView';

export const DictateHubView: React.FC = () => {
  const { currentView } = useAppStoreShallow((s) => ({
    currentView: s.currentView,
  }));

  return (
    <div className="flex flex-col h-full">
      {currentView === 'home' && (
        <div className="no-print border-b border-slate-200/80 dark:border-slate-800/80 bg-white/70 dark:bg-slate-900/50 px-4 sm:px-6 lg:px-8 py-2.5">
          <div className="max-w-6xl mx-auto flex flex-wrap items-center justify-between gap-3">
            <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200">
              <Mic className="w-3.5 h-3.5 text-teal-600 dark:text-teal-400" />
              <span>Grabaciones y dictado</span>
            </div>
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
