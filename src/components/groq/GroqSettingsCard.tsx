import React, { useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Cloud,
  Eye,
  EyeOff,
  ExternalLink,
  KeyRound,
  RefreshCw,
  Server,
  ShieldCheck,
  Zap,
} from 'lucide-react';
import {
  formatQuotaDuration,
  formatQuotaHours,
  formatResetClock,
  formatTimeUntil,
  resetGroqQuota,
} from '../../core/transcription/groq/groqQuota';
import {
  GROQ_MODELS,
  getGroqReadinessIssue,
  isGroqReady,
  looksLikeGroqKey,
  maskGroqKey,
} from '../../core/transcription/groq/groqConfig';
import { validateGroqKey, validateGroqServerConnection } from '../../core/transcription/groq/groqClient';
import { useAppStore } from '../../store/useAppStore';
import { Button } from '../ui/Button';
import { inputClass, labelCompactClass } from '../ui/uiClasses';
import { useGroqConfig, useGroqQuota, useGroqServerStatus } from './useGroq';

const TONE_BAR: Record<'ok' | 'warning' | 'empty', string> = {
  ok: 'bg-teal-500',
  warning: 'bg-amber-500',
  empty: 'bg-rose-500',
};

const TONE_TEXT: Record<'ok' | 'warning' | 'empty', string> = {
  ok: 'text-teal-700 dark:text-teal-300',
  warning: 'text-amber-700 dark:text-amber-300',
  empty: 'text-rose-700 dark:text-rose-300',
};

export const GroqSettingsCard: React.FC = () => {
  const { showToast } = useAppStore();
  const [config, updateConfig] = useGroqConfig();
  const quota = useGroqQuota(config.model);
  const server = useGroqServerStatus();

  const [showKey, setShowKey] = useState(false);
  const [showPersonalKey, setShowPersonalKey] = useState(false);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<{ ok: boolean; message: string } | null>(null);

  const ready = isGroqReady(config);
  const issue = getGroqReadinessIssue(config);
  const dailyUsedPct = Math.min(100, Math.round(quota.dailyUsedRatio * 100));
  const hourlyUsedPct = Math.min(100, Math.round(quota.hourlyUsedRatio * 100));
  const keyLooksValid = config.apiKey ? looksLikeGroqKey(config.apiKey) : true;
  const usingServerKey = server.available && !showPersonalKey && !config.apiKey;

  const handleTest = async () => {
    if (!config.apiKey.trim() && !server.available) {
      setTestResult({
        ok: false,
        message: server.checked
          ? 'El servidor no tiene una clave configurada. Pegá tu API key de Groq.'
          : 'Todavía no se pudo verificar la clave del servidor.',
      });
      return;
    }
    setTesting(true);
    setTestResult(null);
    const result = config.apiKey.trim()
      ? await validateGroqKey(config.apiKey.trim())
      : await validateGroqServerConnection();
    setTestResult({ ok: result.ok, message: result.message });
    setTesting(false);
    showToast(result.message, result.ok ? 'success' : 'warning');
  };

  const handleResetCounter = () => {
    resetGroqQuota();
    showToast('Contador local del cupo reiniciado', 'info');
  };

  return (
    <section
      aria-labelledby="groq-settings-title"
      className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-6 space-y-5"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-9 h-9 rounded-xl bg-teal-50 dark:bg-teal-950/60 flex items-center justify-center text-teal-600 dark:text-teal-400 shrink-0">
            <Cloud className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <h2
              id="groq-settings-title"
              className="text-sm font-semibold text-slate-900 dark:text-slate-100"
            >
              Transcripción en la nube (Groq)
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Mucho más rápida que el navegador. Plan gratuito: 8 horas de audio por día.
            </p>
          </div>
        </div>

        <button
          type="button"
          role="switch"
          aria-checked={config.enabled}
          aria-label="Activar transcripción en la nube"
          onClick={() => updateConfig({ enabled: !config.enabled })}
          className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors cursor-pointer ${
            config.enabled ? 'bg-teal-600' : 'bg-slate-300 dark:bg-slate-700'
          }`}
        >
          <span
            className={`inline-block h-5 w-5 transform rounded-full bg-white shadow transition-transform ${
              config.enabled ? 'translate-x-5' : 'translate-x-0.5'
            }`}
          />
        </button>
      </div>

      {!config.enabled && (
        <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
          Con el motor en la nube activo, cada consulta se transcribe en segundos con
          <span className="font-medium"> whisper-large-v3</span> en lugar de esperar al modelo
          local. Si algo falla o se agota el cupo, la app vuelve sola al motor local.
        </p>
      )}

      {config.enabled && (
        <>
          {/* Autenticación: clave del servidor o clave personal */}
          {usingServerKey ? (
            <div className="rounded-2xl border border-teal-200 dark:border-teal-900/60 bg-teal-50/70 dark:bg-teal-950/30 p-3.5 space-y-2.5">
              <div className="flex items-start gap-2">
                <Server className="w-4 h-4 text-teal-600 dark:text-teal-400 shrink-0 mt-0.5" />
                <div className="min-w-0">
                  <p className="text-xs font-semibold text-teal-900 dark:text-teal-200">
                    Clave de Groq configurada en el servidor
                  </p>
                  <p className="text-[11px] text-teal-800/80 dark:text-teal-300/80 leading-relaxed">
                    La app usa una clave compartida de la instalación. No hace falta pegarla en cada
                    dispositivo y nunca se envía al navegador.
                  </p>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  variant="secondary"
                  size="sm"
                  loading={testing}
                  onClick={handleTest}
                  icon={<RefreshCw className="w-3.5 h-3.5" />}
                >
                  Probar conexión
                </Button>
                <button
                  type="button"
                  onClick={() => setShowPersonalKey(true)}
                  className="px-2 py-1 rounded-lg text-[10px] font-medium text-teal-700 dark:text-teal-300 hover:bg-teal-100/70 dark:hover:bg-teal-900/40 transition-colors min-h-[28px]"
                >
                  Usar mi propia clave
                </button>
              </div>
              {testResult && (
                <p
                  className={`text-[11px] flex items-start gap-1.5 ${
                    testResult.ok
                      ? 'text-teal-700 dark:text-teal-300'
                      : 'text-rose-700 dark:text-rose-300'
                  }`}
                >
                  {testResult.ok ? (
                    <CheckCircle2 className="w-3.5 h-3.5 mt-0.5 shrink-0" />
                  ) : (
                    <AlertTriangle className="w-3.5 h-3.5 mt-0.5 shrink-0" />
                  )}
                  <span>{testResult.message}</span>
                </p>
              )}
            </div>
          ) : (
            <div className="space-y-1.5">
              <label className={labelCompactClass} htmlFor="groq-api-key">
                API key personal de Groq
              </label>
              <div className="flex flex-col sm:flex-row gap-2">
                <div className="relative flex-1">
                  <KeyRound className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    id="groq-api-key"
                    type={showKey ? 'text' : 'password'}
                    value={config.apiKey}
                    onChange={(event) => updateConfig({ apiKey: event.target.value })}
                    placeholder="gsk_..."
                    autoComplete="off"
                    spellCheck={false}
                    className={`${inputClass} pl-9 pr-10 font-mono text-xs`}
                  />
                  <button
                    type="button"
                    onClick={() => setShowKey((prev) => !prev)}
                    className="absolute right-2 top-1/2 -translate-y-1/2 p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                    aria-label={showKey ? 'Ocultar clave' : 'Mostrar clave'}
                    title={showKey ? 'Ocultar clave' : 'Mostrar clave'}
                  >
                    {showKey ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
                <Button
                  variant="secondary"
                  size="sm"
                  loading={testing}
                  onClick={handleTest}
                  icon={<RefreshCw className="w-3.5 h-3.5" />}
                  className="sm:w-auto"
                >
                  Probar conexión
                </Button>
              </div>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Se guarda solo en este dispositivo. Nunca se sincroniza con la nube de OdontoHelper.
                {config.apiKey && (
                  <span className="ml-1 font-mono text-slate-400">
                    {maskGroqKey(config.apiKey)}
                  </span>
                )}
              </p>
              {!server.available && server.checked && (
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  Este servidor no tiene una clave compartida. Podés usar tu propia clave gratuita
                  de Groq.
                </p>
              )}
              {!keyLooksValid && (
                <p className="text-[11px] text-amber-700 dark:text-amber-300 flex items-center gap-1.5">
                  <AlertTriangle className="w-3.5 h-3.5" />
                  Las claves de Groq empiezan con <span className="font-mono">gsk_</span>.
                </p>
              )}
              {testResult && (
                <p
                  className={`text-[11px] flex items-start gap-1.5 ${
                    testResult.ok
                      ? 'text-teal-700 dark:text-teal-300'
                      : 'text-rose-700 dark:text-rose-300'
                  }`}
                >
                  {testResult.ok ? (
                    <CheckCircle2 className="w-3.5 h-3.5 mt-0.5 shrink-0" />
                  ) : (
                    <AlertTriangle className="w-3.5 h-3.5 mt-0.5 shrink-0" />
                  )}
                  <span>{testResult.message}</span>
                </p>
              )}
              {server.available && (
                <button
                  type="button"
                  onClick={() => {
                    updateConfig({ apiKey: '' });
                    setShowPersonalKey(false);
                    setTestResult(null);
                  }}
                  className="px-2 py-1 rounded-lg text-[10px] font-medium text-teal-700 dark:text-teal-300 hover:bg-teal-50 dark:hover:bg-teal-950/50 transition-colors min-h-[28px]"
                >
                  Volver a la clave del servidor
                </button>
              )}
            </div>
          )}

          {/* Modelo */}
          <div className="space-y-2">
            <div className={labelCompactClass}>Modelo</div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {GROQ_MODELS.map((model) => {
                const selected = config.model === model.id;
                return (
                  <button
                    key={model.id}
                    type="button"
                    onClick={() => updateConfig({ model: model.id })}
                    className={`p-3 rounded-2xl border text-left transition-all min-h-[44px] ${
                      selected
                        ? 'border-teal-600 bg-teal-50/50 dark:bg-teal-950/30 ring-1 ring-teal-600'
                        : 'border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/50'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold font-mono text-slate-900 dark:text-slate-100">
                        {model.label}
                      </span>
                      {selected && <CheckCircle2 className="w-4 h-4 text-teal-600 shrink-0" />}
                    </div>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1 leading-relaxed">
                      {model.description}
                    </p>
                    <p className="text-[10px] text-slate-400 dark:text-slate-500 mt-1">
                      US$ {model.pricePerHourUsd.toFixed(3)} / hora si se supera el cupo gratis
                    </p>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Contador de cupo */}
          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/40 p-3.5 sm:p-4 space-y-3.5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Zap className={`w-4 h-4 ${TONE_TEXT[quota.tone]}`} />
                <span className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                  Cupo gratuito de hoy
                </span>
              </div>
              <span
                className={`text-xs font-mono font-semibold tabular-nums ${TONE_TEXT[quota.tone]}`}
              >
                {formatQuotaHours(quota.remainingSecondsToday)} /{' '}
                {formatQuotaHours(quota.dailyLimitSeconds)}
              </span>
            </div>

            <div className="space-y-1">
              <div className="h-2.5 w-full rounded-full bg-slate-200/80 dark:bg-slate-800 overflow-hidden">
                <div
                  className={`h-full rounded-full transition-all ${TONE_BAR[quota.tone]}`}
                  style={{ width: `${Math.max(2, dailyUsedPct)}%` }}
                />
              </div>
              <div className="flex items-center justify-between text-[10px] text-slate-500 dark:text-slate-400">
                <span>
                  Usadas {formatQuotaDuration(quota.usedSecondsToday)} de{' '}
                  {formatQuotaDuration(quota.dailyLimitSeconds)}
                </span>
                <span>
                  Se renueva a las {formatResetClock(quota.dailyResetAt)} (en{' '}
                  {formatTimeUntil(quota.dailyResetAt)})
                </span>
              </div>
            </div>

            <div className="space-y-1">
              <div className="flex items-center justify-between text-[11px]">
                <span className="text-slate-600 dark:text-slate-300">
                  Límite por hora
                  {quota.hourlyIsAuthoritative && (
                    <span className="ml-1.5 text-[9px] font-semibold uppercase tracking-wide text-teal-600 dark:text-teal-400">
                      real
                    </span>
                  )}
                </span>
                <span className="font-mono tabular-nums text-slate-600 dark:text-slate-300">
                  {formatQuotaHours(quota.remainingSecondsThisHour)} /{' '}
                  {formatQuotaHours(quota.hourlyLimitSeconds)}
                </span>
              </div>
              <div className="h-1.5 w-full rounded-full bg-slate-200/80 dark:bg-slate-800 overflow-hidden">
                <div
                  className={`h-full rounded-full transition-all ${
                    hourlyUsedPct >= 80 ? 'bg-amber-500' : 'bg-teal-500'
                  }`}
                  style={{ width: `${Math.max(2, hourlyUsedPct)}%` }}
                />
              </div>
            </div>

            {/* Historial de 7 días */}
            <div className="pt-1">
              <div className="text-[10px] font-semibold uppercase tracking-wide text-slate-400 dark:text-slate-500 mb-1.5">
                Últimos 7 días
              </div>
              <div className="flex items-end gap-1 h-10">
                {quota.history.map((day) => {
                  const ratio =
                    quota.dailyLimitSeconds > 0
                      ? Math.min(1, day.seconds / quota.dailyLimitSeconds)
                      : 0;
                  const height = Math.max(6, Math.round(ratio * 100));
                  const isToday = day.dayKey === quota.history[quota.history.length - 1]?.dayKey;
                  return (
                    <div
                      key={day.dayKey}
                      className="flex-1 flex flex-col items-center justify-end h-full"
                      title={`${day.dayKey}: ${formatQuotaDuration(day.seconds)}`}
                    >
                      <div
                        className={`w-full rounded-t ${
                          isToday ? 'bg-teal-500' : 'bg-teal-500/35 dark:bg-teal-400/30'
                        }`}
                        style={{ height: `${height}%` }}
                      />
                    </div>
                  );
                })}
              </div>
              <div className="flex justify-between text-[9px] text-slate-400 dark:text-slate-500 mt-1">
                <span>hace 6 días</span>
                <span>hoy</span>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-slate-200/70 dark:border-slate-800">
              <p className="text-[10px] text-slate-500 dark:text-slate-400 max-w-[280px] leading-relaxed">
                {usingServerKey
                  ? 'La clave es compartida por toda la instalación: la barra por hora usa el dato real de Groq y el total diario es una estimación del audio enviado desde este dispositivo.'
                  : quota.hourlyIsAuthoritative
                    ? 'La barra por hora usa el dato real que informa Groq; el total diario se estima con el audio enviado.'
                    : 'Estimado por la app según el audio enviado. El número oficial está en la consola de Groq.'}
              </p>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={handleResetCounter}
                  className="px-2 py-1 rounded-lg text-[10px] font-medium text-slate-500 hover:bg-slate-200/70 dark:hover:bg-slate-800 transition-colors min-h-[28px]"
                  title="Reinicia el contador local sin afectar tu cupo real en Groq"
                >
                  Reiniciar contador
                </button>
                <a
                  href="https://console.groq.com/settings/limits"
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[10px] font-semibold text-teal-700 dark:text-teal-300 hover:bg-teal-50 dark:hover:bg-teal-950/50 transition-colors min-h-[28px]"
                >
                  Ver en Groq
                  <ExternalLink className="w-3 h-3" />
                </a>
              </div>
            </div>
          </div>

          {/* Privacidad y consentimiento */}
          <div className="rounded-2xl border border-amber-200 dark:border-amber-900/60 bg-amber-50/70 dark:bg-amber-950/30 p-3.5 space-y-2.5">
            <div className="flex items-start gap-2">
              <ShieldCheck className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
              <p className="text-[11px] text-amber-900 dark:text-amber-200 leading-relaxed">
                El audio de la consulta sale de este dispositivo, pasa por una función del servidor de
                OdontoHelper que no lo almacena y se procesa en servidores de Groq en Estados Unidos.
                Groq puede retener las entradas hasta 30 días salvo que actives Zero Data Retention
                en su consola. Es dato sensible de salud: informá al paciente antes de grabar.
              </p>
            </div>
            <label className="flex items-start gap-2.5 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={config.consentAccepted}
                onChange={(event) => updateConfig({ consentAccepted: event.target.checked })}
                className="mt-0.5 h-4 w-4 rounded border-slate-300 text-teal-600 focus:ring-teal-500"
              />
              <span className="text-[11px] text-amber-900 dark:text-amber-200 leading-relaxed">
                Entiendo que el audio se envía a Groq y me comprometo a informar y obtener el
                consentimiento del paciente.
              </span>
            </label>
          </div>

          {/* Estado */}
          {ready ? (
            <p className="text-[11px] text-teal-700 dark:text-teal-300 flex items-center gap-1.5">
              <CheckCircle2 className="w-3.5 h-3.5" />
              Groq está listo. Las próximas transcripciones usan la nube.
            </p>
          ) : (
            <p className="text-[11px] text-amber-700 dark:text-amber-300 flex items-center gap-1.5">
              <AlertTriangle className="w-3.5 h-3.5" />
              {issue} Mientras tanto se sigue usando el motor local.
            </p>
          )}

          <label className="flex items-start gap-2.5 cursor-pointer select-none pt-1 border-t border-slate-100 dark:border-slate-800">
            <input
              type="checkbox"
              checked={config.autoFallbackToLocal}
              onChange={(event) =>
                updateConfig({ autoFallbackToLocal: event.target.checked })
              }
              className="mt-0.5 h-4 w-4 rounded border-slate-300 text-teal-600 focus:ring-teal-500"
            />
            <span className="text-[11px] text-slate-600 dark:text-slate-300 leading-relaxed">
              Si Groq falla o se agota el cupo, continuar automáticamente con el motor local
              (recomendado).
            </span>
          </label>
        </>
      )}
    </section>
  );
};
