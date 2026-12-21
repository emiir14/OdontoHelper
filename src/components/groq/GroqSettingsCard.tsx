import React, { useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Cloud,
  RefreshCw,
  Server,
  ShieldCheck,
} from 'lucide-react';
import {
  GROQ_MODELS,
  getGroqReadinessIssue,
  isGroqReady,
} from '../../core/transcription/groq/groqConfig';
import { validateGroqServerConnection } from '../../core/transcription/groq/groqClient';
import { useAppStoreShallow } from '../../store/useAppStore';
import { Button } from '../ui/Button';
import { labelCompactClass } from '../ui/uiClasses';
import { useGroqConfig, useGroqServerStatus } from './useGroq';

export const GroqSettingsCard: React.FC = () => {
  const { showToast } = useAppStoreShallow((s) => ({
    showToast: s.showToast,
  }));
  const [config, updateConfig] = useGroqConfig();
  const server = useGroqServerStatus();

  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<{ ok: boolean; message: string } | null>(null);

  const ready = isGroqReady(config);
  const issue = getGroqReadinessIssue(config);

  const handleTest = async () => {
    if (!server.available) {
      setTestResult({
        ok: false,
        message: server.checked
          ? 'El servidor no tiene configurado el servicio en la nube.'
          : 'Todavía no se pudo verificar la configuración del servidor.',
      });
      return;
    }
    setTesting(true);
    setTestResult(null);
    const result = await validateGroqServerConnection();
    setTestResult({ ok: result.ok, message: result.message });
    setTesting(false);
    showToast(result.message, result.ok ? 'success' : 'warning');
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
              Transcripción en la nube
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
          title={
            config.enabled
              ? 'Desactivar la transcripción en la nube'
              : 'Activar la transcripción en la nube'
          }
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
          Con Groq activo, cada consulta se transcribe en segundos con{' '}
          <span className="font-medium">whisper-large-v3-turbo</span> o{' '}
          <span className="font-medium">whisper-large-v3</span> desde Cloudflare Workers.
        </p>
      )}

      {config.enabled && (
        <>
          {/* Autenticación: solo clave del servidor */}
          <div
            className={`rounded-2xl border p-3.5 space-y-2.5 ${
              server.available
                ? 'border-teal-200 dark:border-teal-900/60 bg-teal-50/70 dark:bg-teal-950/30'
                : 'border-amber-200 dark:border-amber-900/60 bg-amber-50/70 dark:bg-amber-950/30'
            }`}
          >
            <div className="flex items-start gap-2">
              <Server
                className={`w-4 h-4 shrink-0 mt-0.5 ${
                  server.available
                    ? 'text-teal-600 dark:text-teal-400'
                    : 'text-amber-600 dark:text-amber-400'
                }`}
              />
              <div className="min-w-0">
                <p
                  className={`text-xs font-semibold ${
                    server.available
                      ? 'text-teal-900 dark:text-teal-200'
                      : 'text-amber-900 dark:text-amber-200'
                  }`}
                >
                  {server.available
                    ? 'Servicio en la nube configurado en el servidor'
                    : 'El servicio en la nube no está configurado en el servidor'}
                </p>
                <p
                  className={`text-[11px] leading-relaxed ${
                    server.available
                      ? 'text-teal-800/80 dark:text-teal-300/80'
                      : 'text-amber-900/80 dark:text-amber-200/80'
                  }`}
                >
                  {server.available
                    ? 'La app usa el secreto GROQ_API_KEY en Cloudflare Workers. No se pega ninguna clave en el navegador.'
                    : server.checked
                      ? 'El administrador debe configurar el secreto GROQ_API_KEY en Cloudflare Workers para transcribir audios.'
                      : 'Verificando la configuración del servidor...'}
                </p>
              </div>
            </div>
            <Button
              variant="secondary"
              size="sm"
              loading={testing}
              onClick={handleTest}
              title="Probar si la conexión con el servicio de transcripción en la nube responde correctamente"
              icon={<RefreshCw className="w-3.5 h-3.5" />}
            >
              Probar conexión
            </Button>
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
                    title={`Seleccionar el modelo ${model.label} para transcribir las consultas`}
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

          {/* Privacidad y consentimiento */}
          <div className="rounded-2xl border border-amber-200 dark:border-amber-900/60 bg-amber-50/70 dark:bg-amber-950/30 p-3.5 space-y-2.5">
            <div className="flex items-start gap-2">
              <ShieldCheck className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
              <p className="text-[11px] text-amber-900 dark:text-amber-200 leading-relaxed">
                El audio temporal de la consulta se envía desde la sesión al Worker de OdontoHelper en
                Cloudflare (que no lo almacena ni lo guarda en local) y se procesa en Groq. El proveedor
                puede retener las entradas hasta 30 días salvo que actives Zero Data Retention en su consola.
                Es dato sensible de salud: informá al paciente antes de grabar.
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
                Entiendo que el audio se envía al servicio en la nube y me comprometo a informar y
                obtener el consentimiento del paciente.
              </span>
            </label>
            <p className="text-[10px] text-amber-800/80 dark:text-amber-200/70 leading-relaxed">
              Cada envío necesita al menos 5 segundos de voz. El servicio factura un mínimo de 10
              segundos por envío, aunque el audio sea más corto, así que conviene agrupar dictados
              breves en uno solo.
            </p>
          </div>

          {/* Estado */}
          {ready ? (
            <p className="text-[11px] text-teal-700 dark:text-teal-300 flex items-center gap-1.5">
              <CheckCircle2 className="w-3.5 h-3.5" />
              La nube está lista. Las próximas transcripciones se procesan en la nube.
            </p>
          ) : (
            <p className="text-[11px] text-amber-700 dark:text-amber-300 flex items-center gap-1.5">
              <AlertTriangle className="w-3.5 h-3.5" />
              {issue} Activá o completá estos requisitos para transcribir consultas con Groq.
            </p>
          )}
        </>
      )}
    </section>
  );
};
