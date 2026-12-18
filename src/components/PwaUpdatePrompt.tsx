import { useEffect, useRef, useState } from 'react';
import { RefreshCw, X } from 'lucide-react';
import { registerSW } from 'virtual:pwa-register';

const UPDATE_CHECK_INTERVAL_MS = 15 * 60 * 1000;

/**
 * Avisa cuando hay una nueva versión del service worker esperando.
 * El usuario decide cuándo recargar; no interrumpimos grabaciones ni fichas
 * con cambios sin guardar.
 */
export function PwaUpdatePrompt() {
  const [needRefresh, setNeedRefresh] = useState(false);
  const updateSWRef = useRef<((reloadPage?: boolean) => Promise<void>) | null>(null);

  useEffect(() => {
    let cancelled = false;
    let registration: ServiceWorkerRegistration | null = null;
    let intervalId: number | null = null;

    const checkForUpdate = () => {
      if (document.visibilityState !== 'visible' || !registration) return;
      void registration.update().catch(() => {
        // Sin conexión o error transitorio: se reintenta en el próximo foco/intervalo.
      });
    };

    const onFocus = () => checkForUpdate();
    const onVisibilityChange = () => checkForUpdate();

    const updateSW = registerSW({
      immediate: true,
      onNeedRefresh() {
        if (!cancelled) setNeedRefresh(true);
      },
      onRegisteredSW(_swUrl, swRegistration) {
        if (cancelled || !swRegistration) return;
        registration = swRegistration;
        intervalId = window.setInterval(checkForUpdate, UPDATE_CHECK_INTERVAL_MS);
        window.addEventListener('focus', onFocus);
        document.addEventListener('visibilitychange', onVisibilityChange);
      },
      onRegisterError(error) {
        console.warn('No se pudo registrar el modo offline de OdontoHelper.', error);
      },
    });
    updateSWRef.current = updateSW;

    return () => {
      cancelled = true;
      if (intervalId !== null) window.clearInterval(intervalId);
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, []);

  if (!needRefresh) return null;

  const applyUpdate = async () => {
    // Import dinámico: el aviso de actualización vive en el bundle público y no
    // debe arrastrar el store clínico completo a la landing.
    const { useAppStore } = await import('../store/useAppStore');
    const state = useAppStore.getState();
    if (state.isRecording || state.transcribingSessionId) {
      state.showToast(
        'Terminá o pausá la grabación antes de recargar para actualizar OdontoHelper.',
        'warning'
      );
      return;
    }
    if (
      state.hasUnsavedChanges() &&
      typeof window !== 'undefined' &&
      !window.confirm(
        'Hay cambios sin guardar en esta pantalla. ¿Recargar igual para actualizar OdontoHelper?'
      )
    ) {
      return;
    }
    void updateSWRef.current?.(true);
  };

  return (
    <div
      role="status"
      aria-live="polite"
      data-pwa-update-prompt="true"
      className="fixed bottom-4 left-1/2 -translate-x-1/2 z-[100] w-[calc(100%-1.5rem)] max-w-xl"
    >
      <div className="flex items-start gap-3 rounded-2xl border border-teal-200 dark:border-teal-800 bg-white dark:bg-slate-900 shadow-xl shadow-slate-900/15 px-4 py-3">
        <span className="mt-0.5 inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-teal-50 dark:bg-teal-950/60 text-teal-700 dark:text-teal-300">
          <RefreshCw className="h-4 w-4" />
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            Hay una versión nueva de OdontoHelper
          </p>
          <p className="mt-0.5 text-xs text-slate-600 dark:text-slate-300">
            Recargá cuando termines la consulta actual para no perder grabaciones ni cambios sin
            guardar.
          </p>
          <div className="mt-2.5 flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void applyUpdate()}
              className="inline-flex items-center gap-1.5 rounded-lg bg-teal-600 hover:bg-teal-700 px-3 py-1.5 text-xs font-semibold text-white transition-colors min-h-[34px]"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              <span>Recargar ahora</span>
            </button>
            <button
              type="button"
              onClick={() => setNeedRefresh(false)}
              className="rounded-lg px-2.5 py-1.5 text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors min-h-[34px]"
            >
              Después
            </button>
          </div>
        </div>
        <button
          type="button"
          onClick={() => setNeedRefresh(false)}
          aria-label="Ocultar aviso de actualización"
          className="rounded-lg p-1.5 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
        >
          <X className="h-4 w-4" />
        </button>
      </div>
    </div>
  );
}
