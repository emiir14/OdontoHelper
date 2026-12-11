import React, { useEffect, useState, useRef } from 'react';
import {
  Mic,
  BookOpen,
  HardDrive,
  Trash2,
  Plus,
  Check,
  Laptop,
  RotateCw,
  Radio,
  Download,
  Upload,
  Coins,
  Cloud,
  Landmark,
  Lock,
  Clock,
  FileArchive,
  ShieldCheck,
} from 'lucide-react';
import {
  buildWorkspaceTransferCode,
  evaluateSubscriptionStatus,
  getCycleDisplayLabel,
  getTierDisplayLabel,
} from '../core/clinic/subscriptionPlans';
import { resolveCloudAudioCapability } from '../core/audio/cloudAudioSync';
import {
  CURRENCY_OPTIONS,
  DEFAULT_CURRENCY,
  DEFAULT_USD_EXCHANGE_RATE,
  downloadTextFile,
  formatMoney,
  getCurrencyMeta,
} from '../core/clinic/clinicHelpers';
import {
  getOrCreateLocalDeviceInfo,
  setCustomLocalDeviceLabel,
} from '../core/runtime/deviceIdentity';
import { CurrencyCode } from '../core/types';
import { useAppStore } from '../store/useAppStore';
import { GroqSettingsCard } from './groq/GroqSettingsCard';
import { Button } from './ui/Button';
import {
  cardClass,
  inputClass,
  labelCompactClass,
  pageContainerNarrowClass,
  pageSubtitleClass,
  pageTitleClass,
  selectClass,
} from './ui/uiClasses';

export const SettingsView: React.FC = () => {
  const {
    settings,
    updateSettings,
    glossary,
    addGlossaryEntry,
    removeGlossaryEntry,
    storageUsage,
    sessions,
    localAudioAvailability,
    clearTranscribedAudioAll,
    clearAllLocalAudio,
    openConfirm,
    showToast,
    exportGlossaryBackup,
    importGlossaryBackup,
    workspace,
    workspaceSubscription,
    recordingQuota,
    transferRequests,
    openTransferModal,
    patients,
    clinicalEvolutions,
    financialTransactions,
    exportingFullBackup,
    exportFullClinicBackup,
    setView,
  } = useAppStore();

  const [usdRateDraft, setUsdRateDraft] = useState(
    String(settings?.usdExchangeRate || DEFAULT_USD_EXCHANGE_RATE)
  );

  const [newIncorrect, setNewIncorrect] = useState('');
  const [newCorrect, setNewCorrect] = useState('');
  const [isAddingGlossary, setIsAddingGlossary] = useState(false);

  const [audioDevices, setAudioDevices] = useState<MediaDeviceInfo[]>([]);
  const [isTestingMic, setIsTestingMic] = useState(false);
  const [testVuLevel, setTestVuLevel] = useState(0);
  const [deviceInfo, setDeviceInfo] = useState(() => getOrCreateLocalDeviceInfo());
  const [deviceLabelInput, setDeviceLabelInput] = useState(() => getOrCreateLocalDeviceInfo().deviceLabel);

  const testStreamRef = useRef<MediaStream | null>(null);
  const testContextRef = useRef<AudioContext | null>(null);
  const testAnimFrameRef = useRef<number | null>(null);
  const glossaryInputRef = useRef<HTMLInputElement | null>(null);

  const loadAudioDevices = async () => {
    if (typeof navigator !== 'undefined' && navigator.mediaDevices?.enumerateDevices) {
      try {
        const devices = await navigator.mediaDevices.enumerateDevices();
        const inputs = devices.filter((d) => d.kind === 'audioinput');
        setAudioDevices(inputs);
      } catch {
        // ignore
      }
    }
  };

  useEffect(() => {
    loadAudioDevices();

    const handleDeviceChange = () => {
      loadAudioDevices();
    };

    navigator.mediaDevices?.addEventListener('devicechange', handleDeviceChange);
    return () => {
      navigator.mediaDevices?.removeEventListener('devicechange', handleDeviceChange);
      stopMicTest();
    };
  }, []);

  useEffect(() => {
    if (settings?.usdExchangeRate) {
      setUsdRateDraft(String(settings.usdExchangeRate));
    }
  }, [settings?.usdExchangeRate]);

  const handleRefreshDevices = async () => {
    try {
      const tempStream = await navigator.mediaDevices.getUserMedia({ audio: true });
      tempStream.getTracks().forEach((t) => t.stop());
    } catch {
      // ignore
    }
    await loadAudioDevices();
    showToast('Lista de micrófonos actualizada', 'info');
  };

  const stopMicTest = () => {
    if (testAnimFrameRef.current) {
      cancelAnimationFrame(testAnimFrameRef.current);
      testAnimFrameRef.current = null;
    }
    if (testStreamRef.current) {
      testStreamRef.current.getTracks().forEach((t) => t.stop());
      testStreamRef.current = null;
    }
    if (testContextRef.current && testContextRef.current.state !== 'closed') {
      try {
        testContextRef.current.close();
      } catch {
        // ignore
      }
      testContextRef.current = null;
    }
    setIsTestingMic(false);
    setTestVuLevel(0);
  };

  const toggleMicTest = async () => {
    if (isTestingMic) {
      stopMicTest();
      return;
    }

    try {
      const audioConstraints: MediaTrackConstraints = {
        echoCancellation: false,
        autoGainControl: false,
        noiseSuppression: settings?.noiseSuppression ?? false,
      };
      if (settings?.selectedAudioDeviceId) {
        audioConstraints.deviceId = { exact: settings.selectedAudioDeviceId };
      }

      let stream: MediaStream;
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          audio: audioConstraints,
          video: false,
        });
      } catch {
        if (settings?.selectedAudioDeviceId) {
          stream = await navigator.mediaDevices.getUserMedia({
            audio: {
              echoCancellation: false,
              autoGainControl: false,
              noiseSuppression: settings?.noiseSuppression ?? false,
            },
            video: false,
          });
        } else {
          throw new Error('No se pudo acceder al micrófono');
        }
      }

      testStreamRef.current = stream;
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      const audioCtx = new AudioCtx();
      testContextRef.current = audioCtx;

      const source = audioCtx.createMediaStreamSource(stream);
      const analyser = audioCtx.createAnalyser();
      analyser.fftSize = 512;
      source.connect(analyser);

      const dataArray = new Uint8Array(analyser.frequencyBinCount);
      setIsTestingMic(true);

      const checkLevel = () => {
        if (!testContextRef.current) return;
        analyser.getByteTimeDomainData(dataArray);
        let sum = 0;
        for (let i = 0; i < dataArray.length; i++) {
          const val = (dataArray[i] - 128) / 128;
          sum += val * val;
        }
        const rms = Math.sqrt(sum / dataArray.length);
        setTestVuLevel(Math.min(1, rms * 4.5));
        testAnimFrameRef.current = requestAnimationFrame(checkLevel);
      };
      checkLevel();
    } catch {
      stopMicTest();
      showToast('No se pudo iniciar la prueba del micrófono', 'warning');
    }
  };

  const handleAddGlossarySubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (newIncorrect.trim() && newCorrect.trim()) {
      await addGlossaryEntry(newIncorrect, newCorrect);
      setNewIncorrect('');
      setNewCorrect('');
      setIsAddingGlossary(false);
    }
  };

  const handleExportGlossary = () => {
    const json = exportGlossaryBackup();
    const dateTag = new Date().toISOString().slice(0, 10);
    downloadTextFile(`odontohelper_glosario_${dateTag}.json`, json, 'application/json');
    showToast('Glosario dental exportado', 'success');
  };

  const handleImportGlossary = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      await importGlossaryBackup(text);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Error al importar glosario';
      showToast(msg, 'warning');
    } finally {
      e.target.value = '';
    }
  };

  const usedMb = Math.round(storageUsage.usedBytes / (1024 * 1024));
  const totalMb = Math.round(storageUsage.quotaBytes / (1024 * 1024));
  const localAudioCount = sessions.filter((s) => localAudioAvailability[s.id]).length;
  const transcribedLocalAudioCount = sessions.filter(
    (s) => s.status === 'completed' && localAudioAvailability[s.id]
  ).length;
  const cloudAudioCap = resolveCloudAudioCapability(settings);

  const handleSaveDeviceLabel = (e: React.FormEvent) => {
    e.preventDefault();
    const updated = setCustomLocalDeviceLabel(deviceLabelInput);
    setDeviceInfo(updated);
    setDeviceLabelInput(updated.deviceLabel);
    showToast(`Nombre del dispositivo guardado: ${updated.deviceLabel}`, 'success');
  };

  const handleResetDeviceLabel = () => {
    const updated = setCustomLocalDeviceLabel('');
    setDeviceInfo(updated);
    setDeviceLabelInput(updated.deviceLabel);
    showToast('Nombre del dispositivo restablecido al detectado automáticamente', 'info');
  };

  return (
    <div className={`${pageContainerNarrowClass} py-8 space-y-8`}>
      <div>
        <h1 className={pageTitleClass}>
          Configuración
        </h1>
        <p className={pageSubtitleClass}>
          Moneda del consultorio, ajustes de dictado por voz con Groq, respaldos, audio en sesión y términos legales.
        </p>
      </div>

      {/* Section 0: Plan, Prueba Gratuita y Suscripción por Transferencia */}
      {(() => {
        const subEval = evaluateSubscriptionStatus(workspaceSubscription);
        const targetTier = subEval.tier === 'trial' ? 'base' : subEval.tier;
        const statusToneClass =
          subEval.alertLevel === 'expired'
            ? 'bg-rose-50/70 dark:bg-rose-950/35 border-rose-200 dark:border-rose-800/70 text-rose-900 dark:text-rose-100'
            : subEval.alertLevel === 'critical' || subEval.alertLevel === 'warning'
            ? 'bg-amber-50/70 dark:bg-amber-950/30 border-amber-200 dark:border-amber-800/70 text-amber-950 dark:text-amber-100'
            : 'bg-slate-50 dark:bg-slate-800/60 border-slate-200/80 dark:border-slate-700/70 text-slate-800 dark:text-slate-200';
        const transferCode = workspace ? buildWorkspaceTransferCode(workspace.id) : 'OH-CONSULTORIO';
        const expiresLabel = subEval.isIndefinite
          ? 'Sin vencimiento'
          : new Intl.DateTimeFormat('es-UY', {
              day: '2-digit',
              month: 'short',
              year: 'numeric',
            }).format(new Date(subEval.expiresAt));

        return (
          <section className={`${cardClass} p-4 sm:p-6 space-y-4`}>
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                <div className="w-9 h-9 rounded-xl bg-teal-50 dark:bg-teal-950/60 flex items-center justify-center text-teal-600 dark:text-teal-400 shrink-0">
                  <Landmark className="w-5 h-5" />
                </div>
                <div>
                  <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    Plan, vigencia y pago por transferencia
                  </h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Avisos automáticos de vencimiento en todos los planes · Código de referencia:{' '}
                    <span className="font-mono font-semibold text-slate-700 dark:text-slate-300">
                      {transferCode}
                    </span>
                  </p>
                </div>
              </div>

              <Button
                variant="primary"
                size="sm"
                icon={<Landmark className="w-3.5 h-3.5" />}
                onClick={() => openTransferModal(targetTier, subEval.billingCycle)}
                className="w-full sm:w-auto justify-center"
              >
                {subEval.isTrial ? 'Activar plan por transferencia' : 'Renovar o cambiar plan'}
              </Button>
            </div>

            <div className={`p-4 rounded-2xl border space-y-1.5 ${statusToneClass}`}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-bold tabular-nums">{subEval.headline}</span>
                <span className="text-[11px] font-mono font-semibold">
                  {subEval.isIndefinite
                    ? `${subEval.tierLabel} · Indefinido`
                    : `${subEval.tierLabel} · ${getCycleDisplayLabel(subEval.billingCycle)}`}
                </span>
              </div>
              <p className="text-[11px] opacity-85 leading-relaxed">{subEval.description}</p>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-2 mt-1 border-t border-current/15 text-[11px]">
                <div className="min-w-0">
                  <div className="opacity-70">Plan</div>
                  <div className="font-semibold truncate">{subEval.tierLabel}</div>
                </div>
                <div className="min-w-0">
                  <div className="opacity-70">Ciclo</div>
                  <div className="font-semibold truncate">
                    {subEval.isIndefinite ? 'Indefinido' : getCycleDisplayLabel(subEval.billingCycle)}
                  </div>
                </div>
                <div className="min-w-0">
                  <div className="opacity-70">Vence</div>
                  <div className="font-semibold tabular-nums truncate">{expiresLabel}</div>
                </div>
                <div className="min-w-0">
                  <div className="opacity-70">
                    {subEval.isExpired ? 'Estado' : 'Le quedan'}
                  </div>
                  <div
                    className={`font-semibold tabular-nums truncate ${
                      subEval.isExpired ? 'text-rose-700 dark:text-rose-300' : ''
                    }`}
                  >
                    {subEval.isExpired ? 'Solo lectura · renovar' : subEval.remainingLabel}
                  </div>
                </div>
              </div>

              {recordingQuota?.dailyLimitSec && (
                <div className="pt-2 mt-2 border-t border-current/15 space-y-1.5">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                    <span className="font-semibold flex items-center gap-1.5">
                      <Clock className="w-3.5 h-3.5" />
                      <span>
                        Cuota diaria de grabación (Promo Fundadores{' '}
                        {recordingQuota.foundingSlot ? `#${recordingQuota.foundingSlot}` : ''})
                      </span>
                    </span>
                    <span className="font-mono tabular-nums font-bold">
                      {Math.floor(recordingQuota.usedSecondsToday / 60)} min /{' '}
                      {Math.round(recordingQuota.dailyLimitSec / 60)} min hoy
                    </span>
                  </div>
                  <div className="h-2 w-full rounded-full bg-black/10 dark:bg-white/10 overflow-hidden">
                    <div
                      className={`h-full rounded-full transition-all ${
                        recordingQuota.blocked ? 'bg-rose-600' : 'bg-teal-600'
                      }`}
                      style={{
                        width: `${Math.min(
                          100,
                          Math.round(
                            (recordingQuota.usedSecondsToday / recordingQuota.dailyLimitSec) * 100
                          )
                        )}%`,
                      }}
                    />
                  </div>
                </div>
              )}

              {recordingQuota?.monthlyLimitSec && (
                <div className="pt-2 mt-2 border-t border-current/15 space-y-1.5">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                    <span className="font-semibold flex items-center gap-1.5">
                      <Clock className="w-3.5 h-3.5" />
                      <span>Cuota mensual de grabación del plan</span>
                    </span>
                    <span className="font-mono tabular-nums font-bold">
                      {Math.round(((recordingQuota.usedSecondsThisMonth ?? 0) / 3600) * 10) / 10} h /{' '}
                      {Math.round(recordingQuota.monthlyLimitSec / 3600)} h este mes
                    </span>
                  </div>
                  <div className="h-2 w-full rounded-full bg-black/10 dark:bg-white/10 overflow-hidden">
                    <div
                      className={`h-full rounded-full transition-all ${
                        recordingQuota.blockedReason === 'monthly' ? 'bg-rose-600' : 'bg-teal-600'
                      }`}
                      style={{
                        width: `${Math.min(
                          100,
                          Math.round(
                            ((recordingQuota.usedSecondsThisMonth ?? 0) /
                              recordingQuota.monthlyLimitSec) *
                              100
                          )
                        )}%`,
                      }}
                    />
                  </div>
                </div>
              )}
            </div>

            {transferRequests.length > 0 && (
              <div className="space-y-2 pt-1">
                <div className="text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                  Últimos avisos de transferencia informados
                </div>
                <div className="divide-y divide-slate-100 dark:divide-slate-800 rounded-xl border border-slate-200/70 dark:border-slate-800">
                  {transferRequests.slice(0, 4).map((req) => (
                    <div
                      key={req.id}
                      className="px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs"
                    >
                      <div className="min-w-0">
                        <span className="font-semibold text-slate-900 dark:text-slate-100">
                          {getTierDisplayLabel(req.requestedTier)} ({getCycleDisplayLabel(req.billingCycle)})
                        </span>
                        <span className="block text-[11px] text-slate-500 dark:text-slate-400">
                          {req.bankName} · Ref <span className="font-mono">{req.transferReference}</span>
                        </span>
                      </div>
                      <div className="text-right tabular-nums">
                        <div className="font-mono font-bold text-slate-900 dark:text-slate-100">
                          USD {req.amountUsd}
                        </div>
                        <div className="text-[11px] font-medium text-amber-700 dark:text-amber-300">
                          {req.status === 'approved'
                            ? 'Aprobada'
                            : req.status === 'rejected'
                            ? 'Revisar'
                            : 'En verificación'}
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </section>
        );
      })()}

      {/* Section 0b: Moneda del sistema (Moneda única configurable) */}
      <section className={`${cardClass} p-4 sm:p-6 space-y-4`}>
        <div className="flex items-center gap-3">
          <div className="w-9 h-9 rounded-xl bg-teal-50 dark:bg-teal-950/60 flex items-center justify-center text-teal-600 dark:text-teal-400">
            <Coins className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Moneda del consultorio (Latinoamérica y USD)
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Todo el sistema opera en una sola moneda unificada (por defecto Pesos Uruguayos). Elegí la moneda para presupuestos, caja, cuenta corriente, laboratorio y reportes.
            </p>
          </div>
        </div>

        {(() => {
          const activeCurrency = settings?.currency || DEFAULT_CURRENCY;
          const activeMeta = getCurrencyMeta(activeCurrency);
          const showCurrencyCode = Boolean(settings?.showCurrencyCode);
          return (
            <div className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-center">
                <div className="sm:col-span-8">
                  <label className={labelCompactClass}>
                    Moneda activa del sistema
                  </label>
                  <select
                    aria-label="Moneda activa del sistema"
                    value={activeCurrency}
                    onChange={(e) => updateSettings({ currency: e.target.value as CurrencyCode })}
                    className={`${selectClass} font-medium min-h-[42px]`}
                  >
                    {CURRENCY_OPTIONS.map((opt) => (
                      <option key={opt.code} value={opt.code}>
                        {opt.code} ({opt.symbol}) — {opt.name} · {opt.country}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="sm:col-span-4 p-3 rounded-2xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200/70 dark:border-slate-700/70">
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">
                    Vista previa ({activeMeta.country})
                  </div>
                  <div className="text-sm font-bold font-mono tabular-nums text-teal-700 dark:text-teal-300 mt-0.5">
                    {formatMoney(2500, activeCurrency, showCurrencyCode)}
                  </div>
                </div>
              </div>

              <div className="flex items-center justify-between gap-4 pt-3 border-t border-slate-100 dark:border-slate-800">
                <div>
                  <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                    Mostrar tipo de moneda en la app
                  </div>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 max-w-lg leading-relaxed">
                    Por defecto los importes muestran solo el símbolo (ej. $ 2.500). Activá esta opción para ver el código de la moneda seleccionada (ej. {activeCurrency} {activeMeta.symbol} 2.500) en tablas y reportes.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => updateSettings({ showCurrencyCode: !showCurrencyCode })}
                  className={`w-11 h-6 flex items-center rounded-full p-1 transition-colors shrink-0 cursor-pointer ${
                    showCurrencyCode ? 'bg-teal-600' : 'bg-slate-300 dark:bg-slate-700'
                  }`}
                  aria-label="Alternar visualización del tipo de moneda"
                  aria-pressed={showCurrencyCode}
                >
                  <div
                    className={`bg-white w-4 h-4 rounded-full shadow-md transform transition-transform ${
                      showCurrencyCode ? 'translate-x-5' : 'translate-x-0'
                    }`}
                  />
                </button>
              </div>

              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-3 border-t border-slate-100 dark:border-slate-800">
                <div>
                  <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                    Tipo de cambio USD de referencia ({activeCurrency} → USD)
                  </div>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 max-w-lg leading-relaxed">
                    Equivalencia para expresar en dólares importes cargados en moneda local ({activeCurrency}). La retribución por derivación es fija (10% con tope de USD 100 por paciente derivado).
                  </p>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <input
                    type="number"
                    min="0.01"
                    step="0.01"
                    value={usdRateDraft}
                    onChange={(e) => setUsdRateDraft(e.target.value)}
                    aria-label="Cotización USD de referencia"
                    className={`${inputClass} w-24 font-mono tabular-nums bg-white dark:bg-slate-900`}
                  />
                  <Button
                    type="button"
                    variant="subtle"
                    size="sm"
                    onClick={() => {
                      const parsed = Number(usdRateDraft);
                      if (!Number.isFinite(parsed) || parsed <= 0) {
                        showToast('Ingresá una cotización USD válida mayor a 0.', 'warning');
                        return;
                      }
                      void updateSettings({ usdExchangeRate: parsed });
                    }}
                  >
                    Guardar
                  </Button>
                </div>
              </div>
            </div>
          );
        })()}
      </section>

      {/* Section 1: Vocabulary Context for Groq Dictation */}
      <section className={`${cardClass} p-4 sm:p-6 space-y-4`}>
        <div>
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            Contexto del vocabulario (Dictado con Groq)
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Elegí si querés priorizar terminología odontológica o español general sin sesgo médico (reuniones, charlas, notas libres).
          </p>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          {[
            {
              id: 'dental' as const,
              title: 'Odontología (Clínico)',
              desc: 'Aplica vocabulario dental, piezas FDI y corrección automática del glosario.',
            },
            {
              id: 'general' as const,
              title: 'General / Conversación libre',
              desc: 'Español rioplatense neutro sin glosario dental para evitar palabras forzadas.',
            },
          ].map((modeOption) => {
            const activeMode = settings?.transcriptionMode || 'dental';
            const isSelected = activeMode === modeOption.id;
            return (
              <button
                key={modeOption.id}
                type="button"
                onClick={() => updateSettings({ transcriptionMode: modeOption.id })}
                className={`p-3.5 rounded-2xl border text-left transition-all min-h-[44px] ${
                  isSelected
                    ? 'border-teal-600 bg-teal-50/50 dark:bg-teal-950/30 ring-1 ring-teal-600'
                    : 'border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/50'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                    {modeOption.title}
                  </span>
                  {isSelected && <Check className="w-4 h-4 text-teal-600 shrink-0" />}
                </div>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1 leading-relaxed">
                  {modeOption.desc}
                </p>
              </button>
            );
          })}
        </div>
      </section>

      {/* Transcripción en la nube (Groq) */}
      <GroqSettingsCard />

      {/* Section 2: Audio, Mic & Recording Settings */}
      <section className={`${cardClass} p-4 sm:p-6 space-y-5`}>
        <div className="flex items-center gap-3">
          <div className="w-9 h-9 rounded-xl bg-teal-50 dark:bg-teal-950/60 flex items-center justify-center text-teal-600 dark:text-teal-400">
            <Mic className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Micrófono y grabación
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Ajustes acústicos para el consultorio.
            </p>
          </div>
        </div>

        <div className="space-y-4 pt-1 divide-y divide-slate-100 dark:divide-slate-800">
          <div className="pt-2 space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
              <div>
                <div className="text-xs font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-1.5">
                  <span>Dispositivo de micrófono de entrada</span>
                  {settings?.selectedAudioDeviceId && (
                    <span className="text-[10px] text-teal-700 dark:text-teal-300 font-medium">
                      · Personalizado
                    </span>
                  )}
                </div>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                  Elige qué micrófono utilizar (auriculares Bluetooth, micrófono de escritorio o micrófono integrado).
                </p>
              </div>

              <button
                type="button"
                onClick={handleRefreshDevices}
                className="self-start sm:self-auto px-3 py-1.5 text-[11px] font-medium rounded-xl text-slate-600 dark:text-slate-300 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 flex items-center gap-1.5 transition-colors min-h-[36px]"
              >
                <RotateCw className="w-3 h-3 text-slate-500" />
                <span>Actualizar dispositivos</span>
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-center">
              <div className="sm:col-span-2">
                <select
                  value={settings?.selectedAudioDeviceId || ''}
                  onChange={(e) => updateSettings({ selectedAudioDeviceId: e.target.value || undefined })}
                  className="w-full px-3 py-2 text-xs rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 focus:outline-hidden focus:border-teal-500 font-medium min-h-[40px]"
                >
                  <option value="">Predeterminado del sistema / navegador</option>
                  {audioDevices.map((dev, idx) => (
                    <option key={dev.deviceId || idx} value={dev.deviceId}>
                      {dev.label || `Micrófono ${idx + 1}`}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <button
                  type="button"
                  onClick={toggleMicTest}
                  className={`w-full px-3 py-2 text-xs font-semibold rounded-xl border transition-colors flex items-center justify-center gap-2 min-h-[40px] ${
                    isTestingMic
                      ? 'bg-rose-50 dark:bg-rose-950/40 border-rose-300 dark:border-rose-800 text-rose-700 dark:text-rose-300'
                      : 'bg-teal-50/70 dark:bg-teal-950/40 border-teal-200 dark:border-teal-800/80 text-teal-800 dark:text-teal-200 hover:bg-teal-100 dark:hover:bg-teal-900/50'
                  }`}
                >
                  <span className={`w-2 h-2 rounded-full ${isTestingMic ? 'bg-rose-500 animate-ping' : 'bg-teal-500'}`} />
                  <span>{isTestingMic ? 'Detener prueba' : 'Probar nivel'}</span>
                </button>
              </div>
            </div>

            {isTestingMic && (
              <div className="p-3 rounded-2xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700/80 space-y-1.5">
                <div className="flex items-center justify-between text-[11px] text-slate-600 dark:text-slate-300">
                  <span className="font-medium flex items-center gap-1.5">
                    <Radio className="w-3.5 h-3.5 text-teal-600 animate-pulse" />
                    <span>Nivel captado por el micrófono:</span>
                  </span>
                  <span className="font-mono font-bold text-teal-600">{Math.round(testVuLevel * 100)}%</span>
                </div>
                <div className="h-2 w-full bg-slate-200 dark:bg-slate-700 rounded-full overflow-hidden">
                  <div
                    className={`h-full transition-all duration-75 rounded-full ${
                      testVuLevel > 0.7
                        ? 'bg-amber-500'
                        : testVuLevel > 0.05
                        ? 'bg-teal-500'
                        : 'bg-slate-400'
                    }`}
                    style={{ width: `${Math.min(100, Math.max(2, testVuLevel * 100))}%` }}
                  />
                </div>
                <p className="text-[10px] text-slate-500 dark:text-slate-400">
                  {testVuLevel < 0.03
                    ? 'Hablá hacia el micrófono. Si la barra no responde, verificá que los auriculares no estén silenciados o probá otro dispositivo de la lista.'
                    : 'Nivel óptimo detectado. Tu voz está llegando con buena amplitud.'}
                </p>
              </div>
            )}
          </div>

          {/* Noise Suppression Toggle */}
          <div className="flex items-center justify-between gap-4 pt-4">
            <div>
              <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                Supresión de ruido por hardware del navegador
              </div>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 max-w-lg leading-relaxed">
                Desactivada por defecto para evitar que los algoritmos de cancelación corten consonantes o voces suaves en el gabinete.
              </p>
            </div>
            <button
              onClick={() => updateSettings({ noiseSuppression: !settings?.noiseSuppression })}
              className={`w-11 h-6 flex items-center rounded-full p-1 transition-colors shrink-0 ${
                settings?.noiseSuppression ? 'bg-teal-600' : 'bg-slate-300 dark:bg-slate-700'
              }`}
              aria-label="Alternar supresión de ruido"
            >
              <div
                className={`bg-white w-4 h-4 rounded-full shadow-md transform transition-transform ${
                  settings?.noiseSuppression ? 'translate-x-5' : 'translate-x-0'
                }`}
              />
            </button>
          </div>

          {/* Cloud Transcription Auto-Start Note */}
          <div className="pt-4">
            <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
              Transcripción en bloques de 2 minutos con Groq
            </div>
            <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 max-w-lg leading-relaxed">
              Al finalizar la grabación o importar un audio, Groq procesa la consulta en bloques de hasta 2 minutos y guarda el texto directo en Cloudflare D1.
            </p>
          </div>

          {/* Consent Requirement Toggle */}
          <div className="flex items-center justify-between gap-4 pt-4">
            <div>
              <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                Recordatorio de consentimiento informado
              </div>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                Muestra la confirmación de consentimiento antes de cada nueva consulta.
              </p>
            </div>
            <button
              onClick={() => updateSettings({ requireConsent: !settings?.requireConsent })}
              className={`w-11 h-6 flex items-center rounded-full p-1 transition-colors shrink-0 ${
                settings?.requireConsent ? 'bg-teal-600' : 'bg-slate-300 dark:bg-slate-700'
              }`}
              aria-label="Alternar recordatorio de consentimiento"
            >
              <div
                className={`bg-white w-4 h-4 rounded-full shadow-md transform transition-transform ${
                  settings?.requireConsent ? 'translate-x-5' : 'translate-x-0'
                }`}
              />
            </button>
          </div>
        </div>
      </section>

      {/* Section 3: Dental Glossary + Share/Migrate */}
      <section className={`${cardClass} p-4 sm:p-6 space-y-5`}>
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-xl bg-teal-50 dark:bg-teal-950/60 flex items-center justify-center text-teal-600 dark:text-teal-400">
              <BookOpen className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Glosario odontológico post-proceso
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Corrige automáticamente palabras técnicas y compártelo entre tus equipos.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-center sm:justify-end gap-2">
            <input
              type="file"
              ref={glossaryInputRef}
              onChange={handleImportGlossary}
              accept=".json,application/json"
              className="hidden"
            />
            <Button
              variant="subtle"
              size="xs"
              icon={<Upload className="w-3.5 h-3.5" />}
              onClick={() => glossaryInputRef.current?.click()}
            >
              Importar
            </Button>
            <Button
              variant="subtle"
              size="xs"
              icon={<Download className="w-3.5 h-3.5" />}
              onClick={handleExportGlossary}
            >
              Exportar
            </Button>
            <Button
              variant="soft"
              size="xs"
              icon={<Plus className="w-3.5 h-3.5" />}
              onClick={() => setIsAddingGlossary(true)}
            >
              Agregar término
            </Button>
          </div>
        </div>

        {isAddingGlossary && (
          <form onSubmit={handleAddGlossarySubmit} className="p-4 rounded-2xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className={labelCompactClass}>
                  Texto escuchado / erróneo
                </label>
                <input
                  type="text"
                  value={newIncorrect}
                  onChange={(e) => setNewIncorrect(e.target.value)}
                  placeholder="Ej: conducto metría"
                  className={`${inputClass} bg-white dark:bg-slate-900`}
                  required
                />
              </div>
              <div>
                <label className={labelCompactClass}>
                  Término odontológico correcto
                </label>
                <input
                  type="text"
                  value={newCorrect}
                  onChange={(e) => setNewCorrect(e.target.value)}
                  placeholder="Ej: conductometría"
                  className={`${inputClass} bg-white dark:bg-slate-900`}
                  required
                />
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-1">
              <Button variant="ghost" size="xs" onClick={() => setIsAddingGlossary(false)}>
                Cancelar
              </Button>
              <Button type="submit" variant="primary" size="xs">
                Guardar
              </Button>
            </div>
          </form>
        )}

        <div className="max-h-60 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800 rounded-xl border border-slate-200/60 dark:border-slate-800/60">
          {glossary.map((entry) => (
            <div key={entry.id} className="flex items-center justify-between gap-2 p-3 text-xs hover:bg-slate-50/50 dark:hover:bg-slate-800/40">
              <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 min-w-0 flex-1">
                <span className="text-rose-600 line-through dark:text-rose-400 break-words">{entry.incorrect}</span>
                <span className="text-slate-400">→</span>
                <span className="font-semibold text-teal-700 dark:text-teal-300 break-words">{entry.correct}</span>
              </div>
              <button
                onClick={() => removeGlossaryEntry(entry.id)}
                className="p-2 text-slate-400 hover:text-rose-600 transition-colors min-h-[36px] min-w-[36px] flex items-center justify-center"
                title="Eliminar término"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            </div>
          ))}
        </div>
      </section>

      {/* Section 3b: Complete 1-Click Clinic Backup (Included in All Plans) */}
      <section className={`${cardClass} p-4 sm:p-6 space-y-4`}>
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start sm:items-center gap-3">
            <div className="w-9 h-9 rounded-xl bg-teal-50 dark:bg-teal-950/60 flex items-center justify-center text-teal-600 dark:text-teal-400 shrink-0">
              <FileArchive className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Respaldo descargable completo (en un clic)
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Incluido en todos los planes. Descargá un único archivo <span className="font-mono">.zip</span> ordenado en carpetas con todas las fichas de pacientes, evoluciones, dictados, presupuestos, agenda y movimientos de caja listos para vos o para tu contador.
              </p>
            </div>
          </div>

          <Button
            variant="primary"
            size="sm"
            icon={<Download className="w-3.5 h-3.5" />}
            loading={exportingFullBackup}
            onClick={() => void exportFullClinicBackup()}
            className="w-full sm:w-auto justify-center shrink-0"
          >
            Descargar respaldo completo
          </Button>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs">
          <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200/60 dark:border-slate-800">
            <div className="text-[11px] text-slate-500 dark:text-slate-400">Pacientes / fichas</div>
            <div className="font-mono font-bold text-slate-900 dark:text-slate-100 tabular-nums mt-0.5">
              {patients.length}
            </div>
          </div>
          <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200/60 dark:border-slate-800">
            <div className="text-[11px] text-slate-500 dark:text-slate-400">Evoluciones</div>
            <div className="font-mono font-bold text-slate-900 dark:text-slate-100 tabular-nums mt-0.5">
              {clinicalEvolutions.length}
            </div>
          </div>
          <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200/60 dark:border-slate-800">
            <div className="text-[11px] text-slate-500 dark:text-slate-400">Consultas / dictados</div>
            <div className="font-mono font-bold text-slate-900 dark:text-slate-100 tabular-nums mt-0.5">
              {sessions.length}
            </div>
          </div>
          <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200/60 dark:border-slate-800">
            <div className="text-[11px] text-slate-500 dark:text-slate-400">Movimientos de caja</div>
            <div className="font-mono font-bold text-slate-900 dark:text-slate-100 tabular-nums mt-0.5">
              {financialTransactions.length}
            </div>
          </div>
        </div>
      </section>

      {/* Section 5: Session In-Memory Audio & Cleanup */}
      <section className={`${cardClass} p-4 sm:p-6 space-y-5`}>
        <div className="flex items-center gap-3">
          <div className="w-9 h-9 rounded-xl bg-teal-50 dark:bg-teal-950/60 flex items-center justify-center text-teal-600 dark:text-teal-400">
            <HardDrive className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Audio en memoria de la sesión
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              El audio grabado se mantiene en memoria RAM únicamente durante la sesión activa para reproducirlo o exportarlo en WAV. Tus pacientes, historias clínicas, turnos y transcripciones viven en Cloudflare D1.
            </p>
          </div>
        </div>

        <div className="p-4 rounded-2xl bg-slate-50 dark:bg-slate-800/60 text-xs space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2 sm:gap-4">
            <span className="text-slate-600 dark:text-slate-300">Memoria RAM de audio en uso:</span>
            <span className="font-mono tabular-nums font-semibold text-slate-900 dark:text-slate-100">
              ~{usedMb} MB de {totalMb > 0 ? `${totalMb} MB disponibles` : 'cuota de sesión'}
            </span>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2 sm:gap-4">
            <span className="text-slate-600 dark:text-slate-300">Grabaciones disponibles en esta sesión:</span>
            <span className="font-mono tabular-nums font-semibold text-slate-900 dark:text-slate-100">
              {localAudioCount} {localAudioCount === 1 ? 'consulta' : 'consultas'}
            </span>
          </div>
        </div>

        {/* Cleanup Actions */}
        <div className="flex flex-col sm:flex-row items-center gap-3 pt-2 border-t border-slate-100 dark:border-slate-800">
          <Button
            variant="subtle"
            size="md"
            className="w-full sm:w-auto"
            disabled={transcribedLocalAudioCount === 0}
            onClick={() => {
              openConfirm({
                title: '¿Liberar audio de consultas ya transcritas?',
                description: `Se liberarán de la memoria los audios de ${transcribedLocalAudioCount} ${transcribedLocalAudioCount === 1 ? 'consulta ya transcrita' : 'consultas ya transcritas'}. Las transcripciones, notas y fichas clínicas guardadas en Cloudflare D1 permanecerán intactas.`,
                confirmText: 'Liberar audio',
                cancelText: 'Cancelar',
                isDestructive: false,
                onConfirm: () => clearTranscribedAudioAll(),
              });
            }}
          >
            Liberar audios de consultas ya transcritas
          </Button>

          <Button
            variant="dangerSoft"
            size="md"
            className="w-full sm:w-auto"
            disabled={localAudioCount === 0}
            onClick={() => {
              openConfirm({
                title: '¿Vaciar audios de esta sesión?',
                description: 'Se eliminarán los buffers de audio temporales en memoria de esta pestaña. Tus pacientes, evoluciones, turnos y transcripciones ya guardadas en Cloudflare D1 no se perderán.',
                confirmText: 'Vaciar memoria',
                cancelText: 'Cancelar',
                isDestructive: true,
                onConfirm: () => clearAllLocalAudio(),
              });
            }}
          >
            Vaciar audios en memoria
          </Button>
        </div>
      </section>

      {/* Section 5b: Device Identity & Optional Cloud Audio Archive */}
      <section className={`${cardClass} p-4 sm:p-6 space-y-5`}>
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-xl bg-teal-50 dark:bg-teal-950/60 flex items-center justify-center text-teal-600 dark:text-teal-400">
              <Cloud className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Identificación de terminal y Respaldo de audios (Plan Extra)
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Tus transcripciones, radiografías y fichas clínicas se sincronizan en la nube; el archivo persistente de audio permanece desactivado por defecto.
              </p>
            </div>
          </div>
          <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-slate-700 dark:text-slate-300 bg-slate-100 dark:bg-slate-800 px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 self-start sm:self-auto shrink-0">
            <Lock className="w-3.5 h-3.5 text-amber-600" />
            <span>
              {cloudAudioCap.tier === 'premium_audio'
                ? 'Plan Extra · Archivo pendiente'
                : 'Plan Profesional · Sin archivo de audio'}
            </span>
          </span>
        </div>

        {/* Device Name Form */}
        <form
          onSubmit={handleSaveDeviceLabel}
          className="p-4 rounded-2xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200/70 dark:border-slate-700/70 space-y-3"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="text-xs font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-1.5">
                <Laptop className="w-3.5 h-3.5 text-teal-600" />
                <span>Nombre identificador de este equipo</span>
              </div>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                Se registra en la metadata de tus sesiones para identificar desde qué consultorio o equipo se grabó la consulta.
              </p>
            </div>
            <span className="text-[11px] font-mono text-slate-400 dark:text-slate-500">
              ID: {deviceInfo.deviceId}
            </span>
          </div>

          <div className="flex flex-col sm:flex-row gap-2">
            <input
              type="text"
              value={deviceLabelInput}
              onChange={(e) => setDeviceLabelInput(e.target.value)}
              placeholder={deviceInfo.defaultLabel}
              className={`${inputClass} bg-white dark:bg-slate-900 flex-1`}
            />
            <div className="flex flex-wrap items-center justify-center sm:justify-end gap-2 shrink-0">
              <Button type="submit" variant="primary" size="sm">
                Guardar nombre
              </Button>
              {deviceInfo.hasCustomLabel && (
                <Button type="button" variant="ghost" size="sm" onClick={handleResetDeviceLabel}>
                  Restablecer
                </Button>
              )}
            </div>
          </div>
        </form>

        {/* Locked Premium Cloud Audio Tier Info */}
        <div className="p-4 rounded-2xl bg-amber-50/60 dark:bg-amber-950/25 border border-amber-200/80 dark:border-amber-800/50 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="text-xs font-semibold text-amber-950 dark:text-amber-100 flex items-center gap-1.5">
              <Lock className="w-3.5 h-3.5 text-amber-600 shrink-0" />
              <span>Archivo persistente de audios en la nube inactivo en el plan actual</span>
            </div>
            <p className="text-[11px] text-amber-900/85 dark:text-amber-200/85 leading-relaxed">
              {cloudAudioCap.blockedReason} El dictado ya transcribe al instante sin archivar el audio. Mientras tanto, podés descargar cualquier grabación en <span className="font-mono font-semibold">.wav</span> desde el detalle de la consulta antes de cerrar la sesión.
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0 opacity-60 cursor-not-allowed" title="Disponible cuando se habilite el respaldo de audio">
            <span className="text-[11px] font-medium text-slate-600 dark:text-slate-400 whitespace-nowrap">
              Auto-sync nube
            </span>
            <div className="w-11 h-6 flex items-center rounded-full p-1 bg-slate-300 dark:bg-slate-700">
              <div className="bg-white w-4 h-4 rounded-full shadow-md" />
            </div>
          </div>
        </div>
      </section>

      {/* Section 6: Privacidad y Términos y Condiciones */}
      <section className={`${cardClass} p-4 sm:p-6 space-y-3`}>
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-xl bg-teal-50 dark:bg-teal-950/60 flex items-center justify-center text-teal-600 dark:text-teal-400 shrink-0">
              <ShieldCheck className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Privacidad y Términos y Condiciones
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Consultá la política de privacidad clínica, el manejo de audio y voz en la nube, y los términos generales de uso de OdontoHelper.
              </p>
            </div>
          </div>

          <Button
            type="button"
            variant="subtle"
            size="sm"
            icon={<ShieldCheck className="w-3.5 h-3.5" />}
            onClick={() => setView('privacy')}
            className="w-full sm:w-auto justify-center shrink-0"
          >
            Ver Privacidad y Términos
          </Button>
        </div>
      </section>
    </div>
  );
};
