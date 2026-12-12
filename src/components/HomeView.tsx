import React, { useRef, useState } from 'react';
import {
  Mic,
  Upload,
  Search,
  ShieldCheck,
  Clock,
  ChevronRight,
  AlertCircle,
  FileAudio,
  CheckCircle2,
  RotateCw,
  Trash2,
  Zap,
} from 'lucide-react';
import { formatTimeDisplay } from '../core/export/formatter';
import { getRecordingQuotaStatusCopy } from '../core/clinic/subscriptionPlans';
import { Session } from '../core/types';
import { useAppStore } from '../store/useAppStore';
import { Button } from './ui/Button';
import { Modal } from './ui/Modal';
import { inputClass, labelClass, selectClass } from './ui/uiClasses';

export const HomeView: React.FC = () => {
  const {
    sessions,
    setView,
    startRecording,
    deleteSession,
    openConfirm,
    unclosedSession,
    recoverRecording,
    dismissRecovery,
    importAudioFile,
    settings,
    patients,
    localAudioAvailability,
    recordingQuota,
    moduleQuery,
    setModuleQuery,
  } = useAppStore();

  const quotaBlocked = Boolean(recordingQuota?.blocked);
  const quotaCopy = getRecordingQuotaStatusCopy(recordingQuota);
  const dailyLimitMin =
    recordingQuota?.dailyLimitSec != null
      ? Math.round(recordingQuota.dailyLimitSec / 60)
      : null;
  const usedDailyMin = recordingQuota
    ? Math.floor(recordingQuota.usedSecondsToday / 60)
    : 0;
  const remainingDailyMin =
    recordingQuota?.remainingSecondsToday != null
      ? Math.max(0, Math.ceil(recordingQuota.remainingSecondsToday / 60))
      : null;
  const monthlyLimitHours =
    recordingQuota?.monthlyLimitSec != null
      ? Math.round(recordingQuota.monthlyLimitSec / 3600)
      : null;
  const usedMonthlyHours =
    recordingQuota?.usedSecondsThisMonth != null
      ? Math.round((recordingQuota.usedSecondsThisMonth / 3600) * 10) / 10
      : 0;
  const remainingMonthlyHours =
    recordingQuota?.remainingSecondsThisMonth != null
      ? Math.max(0, Math.round((recordingQuota.remainingSecondsThisMonth / 3600) * 10) / 10)
      : null;

  const [searchQuery, setSearchQuery] = useState('');
  const statusFilter: 'all' | 'recorded' | 'transcribing' | 'completed' =
    moduleQuery.status === 'recorded' ||
    moduleQuery.status === 'transcribing' ||
    moduleQuery.status === 'completed'
      ? moduleQuery.status
      : 'all';
  const [showModal, setShowModal] = useState(false);
  const [selectedPatientId, setSelectedPatientId] = useState('');
  const [referenceInput, setReferenceInput] = useState('');
  const [consentChecked, setConsentChecked] = useState(false);

  const fileInputRef = useRef<HTMLInputElement>(null);

  // Las capturas de fichas (Nuevo paciente / Nuevo proveedor) son un atajo
  // administrativo: no deben aparecer como consultas clínicas. Si quedaron
  // pendientes por un error de transcripción, se muestran para poder reintentar.
  const visibleSessions = sessions.filter(
    (s) =>
      !(
        (s.intakeTarget === 'patient' || s.intakeTarget === 'provider') &&
        s.status === 'completed'
      )
  );

  const filteredSessions = visibleSessions.filter((s) => {
    // Status filter
    if (statusFilter !== 'all' && s.status !== statusFilter) return false;
    // Search query
    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase();
      const matchTitle = s.title.toLowerCase().includes(q);
      const matchRef = (s.reference || '').toLowerCase().includes(q);
      return matchTitle || matchRef;
    }
    return true;
  });

  const handleStartModalConfirm = async () => {
    if (settings?.requireConsent && !consentChecked) return;

    setShowModal(false);
    await startRecording(referenceInput, consentChecked, {
      patientId: selectedPatientId || undefined,
    });
    setSelectedPatientId('');
    setReferenceInput('');
    setConsentChecked(false);
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      await importAudioFile(file);
      e.target.value = '';
    }
  };

  return (
    <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 py-8 space-y-8">
      {/* Unclosed Session Recovery Banner */}
      {unclosedSession && (
        <div className="p-4 sm:p-5 rounded-2xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800/60 shadow-xs flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
          <div className="flex items-start gap-3">
            <AlertCircle className="w-5 h-5 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
            <div>
              <div className="text-sm font-semibold text-amber-900 dark:text-amber-200">
                Grabación anterior interrumpida
              </div>
              <p className="text-xs text-amber-800/80 dark:text-amber-300/80 mt-0.5">
                Se detectó una consulta que quedó abierta ({unclosedSession.reference || unclosedSession.title}).
                Los bloques temporales capturados están listos para recuperarse.
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2.5 w-full sm:w-auto shrink-0">
            <button
              onClick={() => dismissRecovery()}
              className="flex-1 sm:flex-none px-3.5 py-2 text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-amber-100/60 dark:hover:bg-amber-900/40 rounded-xl transition-colors"
            >
              Descartar
            </button>
            <button
              onClick={() => recoverRecording(unclosedSession)}
              className="flex-1 sm:flex-none px-4 py-2 text-xs font-semibold text-white bg-amber-600 hover:bg-amber-700 rounded-xl shadow-xs transition-colors"
            >
              Recuperar consulta
            </button>
          </div>
        </div>
      )}

      {/* Hero & Dominant Primary Action */}
      <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-6 pb-6 border-b border-slate-200/80 dark:border-slate-800/80">
        <div>
          <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
            Nueva consulta por voz
          </h1>
          <div className="flex items-center gap-2 mt-1.5 text-xs text-slate-500 dark:text-slate-400">
            <ShieldCheck className="w-4 h-4 text-teal-600 dark:text-teal-400" />
            <span>Grabá, transcribí y guardá la consulta en la historia clínica</span>
            <span aria-hidden="true">·</span>
            <span>Mínimo 5 s de voz</span>
          </div>
        </div>

        {/* Action Buttons */}
        <div className="grid grid-cols-3 items-stretch gap-2 w-full md:w-auto sm:flex sm:flex-wrap sm:items-center sm:gap-2.5">
          <input
            type="file"
            ref={fileInputRef}
            onChange={handleFileChange}
            accept="audio/mp3,audio/wav,audio/m4a,audio/webm,audio/*"
            className="hidden"
          />
          <button
            disabled={quotaBlocked}
            onClick={() => fileInputRef.current?.click()}
            title={
              quotaBlocked
                ? quotaCopy.detail
                : 'Importar archivo de audio'
            }
            className="min-w-0 flex flex-col sm:flex-row items-center justify-center gap-1 sm:gap-2 px-1.5 py-2.5 sm:px-4 sm:py-3 rounded-2xl text-[11px] leading-tight sm:text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/80 disabled:opacity-45 disabled:cursor-not-allowed transition-colors shadow-xs text-center sm:whitespace-nowrap h-full min-h-[56px] sm:min-h-0 sm:h-12 cursor-pointer"
          >
            <Upload className="w-4 h-4 text-slate-500 shrink-0" />
            <span>Importar audio</span>
          </button>

          <button
            disabled={quotaBlocked}
            onClick={() => startRecording('', true, { isQuickDictation: true })}
            className="min-w-0 flex flex-col sm:flex-row items-center justify-center gap-1 sm:gap-2 px-1.5 py-2.5 sm:px-4 sm:py-3 rounded-2xl text-[11px] leading-tight sm:text-xs font-semibold text-teal-800 dark:text-teal-200 bg-teal-50 dark:bg-teal-950/60 border border-teal-200 dark:border-teal-800/80 hover:bg-teal-100 dark:hover:bg-teal-900/40 disabled:opacity-45 disabled:cursor-not-allowed transition-colors text-center sm:whitespace-nowrap h-full min-h-[56px] sm:min-h-0 sm:h-12 cursor-pointer"
            title={
              quotaBlocked
                ? quotaCopy.detail
                : 'Dictado breve post-atención (mínimo 5 segundos de voz): transcribe solo al detener'
            }
          >
            <Zap className="w-4 h-4 text-teal-600 dark:text-teal-400 shrink-0" />
            <span>Dictado rápido</span>
          </button>

          <button
            disabled={quotaBlocked}
            title={
              quotaBlocked
                ? quotaCopy.detail
                : 'Iniciar grabación de consulta'
            }
            onClick={() => {
              // El consentimiento del paciente se pide en este modal. El aviso de
              // la nube lo muestra el modal global al iniciar la grabación.
              if (settings?.requireConsent) {
                setShowModal(true);
              } else {
                startRecording();
              }
            }}
            className="min-w-0 group relative flex flex-col sm:flex-row items-center justify-center gap-1 sm:gap-2.5 px-1.5 py-2.5 sm:px-6 sm:py-3 rounded-2xl text-[11px] leading-tight sm:text-sm font-semibold text-white bg-teal-600 hover:bg-teal-700 disabled:opacity-45 disabled:cursor-not-allowed active:scale-[0.98] transition-all shadow-md shadow-teal-600/20 text-center sm:whitespace-nowrap h-full min-h-[56px] sm:min-h-0 sm:h-12 cursor-pointer"
          >
            <Mic className="w-4 h-4 shrink-0" />
            <span>Grabar consulta</span>
          </button>
        </div>
      </div>

      {/* Monthly Plan Recording Cap Banner (50h / 75h / 200h) */}
      {dailyLimitMin === null && monthlyLimitHours !== null && (
        <div
          className={`p-4 rounded-2xl border flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs ${
            quotaBlocked
              ? 'bg-rose-50 dark:bg-rose-950/40 border-rose-200 dark:border-rose-900/70 text-rose-900 dark:text-rose-100'
              : 'bg-white dark:bg-slate-900 border-slate-200/80 dark:border-slate-800/80 text-slate-800 dark:text-slate-200'
          }`}
        >
          <div className="flex items-start sm:items-center gap-2.5">
            {quotaBlocked ? (
              <AlertCircle className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0 mt-0.5 sm:mt-0" />
            ) : (
              <Clock className="w-4 h-4 text-teal-600 dark:text-teal-400 shrink-0 mt-0.5 sm:mt-0" />
            )}
            <div>
              <div className="font-semibold">
                {quotaBlocked ? quotaCopy.headline : 'Cupo mensual de grabación'}
              </div>
              <p className="text-[11px] opacity-85">
                {quotaBlocked
                  ? quotaCopy.detail
                  : `Tu plan incluye hasta ${monthlyLimitHours} h de grabación al mes. Quedan ${remainingMonthlyHours} h disponibles este mes.`}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-3 shrink-0 font-mono tabular-nums">
            <span className="font-bold">
              {usedMonthlyHours} / {monthlyLimitHours} h
            </span>
            <div className="w-28 h-2 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
              <div
                className={`h-full rounded-full transition-all ${
                  quotaBlocked ? 'bg-rose-600' : 'bg-teal-600'
                }`}
                style={{
                  width: `${Math.min(
                    100,
                    Math.round((usedMonthlyHours / Math.max(1, monthlyLimitHours)) * 100)
                  )}%`,
                }}
              />
            </div>
          </div>
        </div>
      )}

      {/* Founding-5 Daily Recording Cap Banner */}
      {dailyLimitMin !== null && (
        <div
          className={`p-4 rounded-2xl border flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs ${
            quotaBlocked
              ? 'bg-rose-50 dark:bg-rose-950/40 border-rose-200 dark:border-rose-900/70 text-rose-900 dark:text-rose-100'
              : 'bg-white dark:bg-slate-900 border-slate-200/80 dark:border-slate-800/80 text-slate-800 dark:text-slate-200'
          }`}
        >
          <div className="flex items-start sm:items-center gap-2.5">
            {quotaBlocked ? (
              <AlertCircle className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0 mt-0.5 sm:mt-0" />
            ) : (
              <Clock className="w-4 h-4 text-teal-600 dark:text-teal-400 shrink-0 mt-0.5 sm:mt-0" />
            )}
            <div>
              <div className="font-semibold">
                {quotaBlocked
                  ? 'Límite diario de 1 hora de grabación alcanzado'
                  : 'Promo Fundadores · Cupo diario de grabación'}
              </div>
              <p className="text-[11px] opacity-85">
                {quotaBlocked
                  ? 'Completaste los 60 minutos diarios incluidos en tu mes gratis. La grabación se desbloquea automáticamente mañana.'
                  : `Tu mes gratis incluye hasta ${dailyLimitMin} min diarios de grabación. Quedan ${remainingDailyMin} min disponibles hoy.`}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-3 shrink-0 font-mono tabular-nums">
            <span className="font-bold">
              {usedDailyMin} / {dailyLimitMin} min
            </span>
            <div className="w-28 h-2 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
              <div
                className={`h-full rounded-full transition-all ${
                  quotaBlocked ? 'bg-rose-600' : 'bg-teal-600'
                }`}
                style={{
                  width: `${Math.min(
                    100,
                    Math.round((usedDailyMin / Math.max(1, dailyLimitMin)) * 100)
                  )}%`,
                }}
              />
            </div>
          </div>
        </div>
      )}

      {/* Consultas recientes: archivo clínico separado del grabador */}
      <div className="space-y-3">
        <div className="flex items-center justify-between gap-3">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            Consultas recientes
          </h2>
          <span className="text-[11px] text-slate-400 dark:text-slate-500 font-mono tabular-nums">
            {visibleSessions.length} {visibleSessions.length === 1 ? 'consulta' : 'consultas'}
          </span>
        </div>

        <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-4">
          {/* Segmented Filter Control */}
          <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-900/80 rounded-xl border border-slate-200/60 dark:border-slate-800/60 overflow-x-auto">
            {[
              { id: 'all', label: 'Todas' },
              { id: 'recorded', label: 'Por transcribir' },
              { id: 'transcribing', label: 'En proceso' },
              { id: 'completed', label: 'Listas' },
            ].map((tab) => {
              const isSelected = statusFilter === tab.id;
              return (
                <button
                  key={tab.id}
                  onClick={() => setModuleQuery({ status: tab.id === 'all' ? undefined : tab.id })}
                  className={`px-3 py-1.5 text-xs font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    isSelected
                      ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                  }`}
                >
                  {tab.label}
                </button>
              );
            })}
          </div>

          {/* Search */}
          <div className="relative w-full sm:flex-1 sm:max-w-xs">
            <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Buscar por referencia o fecha..."
              className="w-full pl-9 pr-3 py-2 text-xs rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-hidden focus:ring-2 focus:ring-teal-500/20 focus:border-teal-500 transition-colors"
            />
          </div>
        </div>
      </div>

      {/* Session List */}
      {filteredSessions.length > 0 ? (
        <div className="divide-y divide-slate-100 dark:divide-slate-800/80 bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/80 dark:border-slate-800/80 shadow-xs overflow-hidden">
          {filteredSessions.map((session) => (
            <SessionRow
              key={session.id}
              session={session}
              hasLocalAudio={
                !session.audioDeleted && localAudioAvailability[session.id] !== false
              }
              onClick={() => setView('detail', session.id)}
              onDelete={() => {
                openConfirm({
                  title: '¿Eliminar consulta?',
                  description: `Se eliminará permanentemente la consulta "${session.reference || session.title}", incluyendo su transcripción y el audio asociado.`,
                  confirmText: 'Eliminar consulta',
                  cancelText: 'Cancelar',
                  isDestructive: true,
                  onConfirm: () => deleteSession(session.id),
                });
              }}
            />
          ))}
        </div>
      ) : (
        <div className="py-16 px-6 text-center rounded-3xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800/80">
          <div className="w-14 h-14 mx-auto rounded-2xl bg-teal-50 dark:bg-teal-950/60 flex items-center justify-center text-teal-600 dark:text-teal-400 mb-4">
            <Mic className="w-6 h-6" />
          </div>
          <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
            {searchQuery ? 'No se encontraron grabaciones coincidentes' : 'Sin consultas grabadas aún'}
          </h2>
          <p className="mt-1.5 text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto leading-relaxed">
            {searchQuery
              ? 'Probá modificando el término de búsqueda o limpiá el filtro.'
              : 'Presioná "Grabar consulta" para capturar audio desde el micrófono, exportarlo en .wav o transcribirlo.'}
          </p>
          {!searchQuery && (
            <button
              disabled={quotaBlocked}
              onClick={() => {
                if (settings?.requireConsent) {
                  setShowModal(true);
                } else {
                  startRecording();
                }
              }}
              className="mt-5 px-5 py-2.5 text-xs font-semibold text-teal-700 dark:text-teal-300 bg-teal-50 dark:bg-teal-950 hover:bg-teal-100 dark:hover:bg-teal-900/60 disabled:opacity-45 disabled:cursor-not-allowed rounded-xl transition-colors cursor-pointer"
            >
              {quotaBlocked ? quotaCopy.shortBadge : 'Comenzar primera grabación'}
            </button>
          )}
        </div>
      )}

      {/* New Recording Confirmation Modal */}
      {showModal && (
        <Modal
          onClose={() => setShowModal(false)}
          size="md"
          title="Nueva grabación clínica"
          subtitle="Configurá los datos de referencia antes de iniciar la captura de audio."
          footer={
            <>
              <Button variant="ghost" onClick={() => setShowModal(false)}>
                Cancelar
              </Button>
              <Button
                variant="primary"
                onClick={handleStartModalConfirm}
                disabled={Boolean(settings?.requireConsent && !consentChecked)}
                icon={<Mic className="w-3.5 h-3.5" />}
              >
                Iniciar grabación
              </Button>
            </>
          }
        >
          <div className="space-y-4">
            {patients.length > 0 && (
              <div>
                <label className={labelClass}>
                  Vincular a paciente registrado (Opcional)
                </label>
                <select
                  value={selectedPatientId}
                  onChange={(e) => {
                    const id = e.target.value;
                    setSelectedPatientId(id);
                    const found = patients.find((p) => p.id === id);
                    if (found) setReferenceInput(found.fullName);
                  }}
                  className={selectClass}
                >
                  <option value="">Sin vincular / Consulta nueva</option>
                  {patients.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.fullName} {p.dni ? `(DNI ${p.dni})` : ''}
                    </option>
                  ))}
                </select>
              </div>
            )}

            <div>
              <label className={labelClass}>
                Referencia o código del paciente (Opcional)
              </label>
              <input
                type="text"
                value={referenceInput}
                onChange={(e) => setReferenceInput(e.target.value)}
                placeholder="Ej: Paciente M.G. / Implante 1.4"
                className={inputClass}
              />
              <p className="text-[11px] text-slate-400 dark:text-slate-500 mt-1">
                Por privacidad, sugerimos iniciales o número de historia clínica en lugar del nombre completo.
              </p>
            </div>

            {settings?.requireConsent && (
              <label className="flex items-start gap-3 p-3.5 rounded-xl bg-teal-50/60 dark:bg-teal-950/30 border border-teal-200/60 dark:border-teal-800/40 cursor-pointer">
                <input
                  type="checkbox"
                  checked={consentChecked}
                  onChange={(e) => setConsentChecked(e.target.checked)}
                  className="mt-0.5 rounded accent-teal-600 focus:ring-teal-500"
                />
                <span className="text-xs text-teal-900 dark:text-teal-200 leading-snug">
                  Informé al paciente sobre el registro de la consulta y cuento con su consentimiento informado para grabar.
                </span>
              </label>
            )}
          </div>
        </Modal>
      )}
    </div>
  );
};

// Row component adhering to Zero-Pill and 44px touch targets
const SessionRow: React.FC<{
  session: Session;
  hasLocalAudio: boolean;
  onClick: () => void;
  onDelete: () => void;
}> = ({ session, hasLocalAudio, onClick, onDelete }) => {
  const dateStr = new Date(session.createdAt).toLocaleDateString('es-AR', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });

  const renderStatus = () => {
    switch (session.status) {
      case 'completed':
        return (
          <span className="inline-flex items-center gap-1.5 text-xs font-medium text-teal-700 dark:text-teal-400">
            <CheckCircle2 className="w-3.5 h-3.5" />
            <span>Lista</span>
          </span>
        );
      case 'transcribing':
        return (
          <span className="inline-flex items-center gap-1.5 text-xs font-medium text-blue-600 dark:text-blue-400">
            <RotateCw className="w-3.5 h-3.5 animate-spin" />
            <span>Transcribiendo...</span>
          </span>
        );
      case 'error':
        return (
          <span className="inline-flex items-center gap-1.5 text-xs font-medium text-rose-600 dark:text-rose-400">
            <AlertCircle className="w-3.5 h-3.5" />
            <span>Error</span>
          </span>
        );
      case 'recording':
        return (
          <span className="inline-flex items-center gap-1.5 text-xs font-medium text-amber-600 dark:text-amber-400">
            <span className="w-2 h-2 rounded-full bg-amber-500 animate-pulse" />
            <span>Grabando</span>
          </span>
        );
      case 'recorded':
      default:
        return (
          <span className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 dark:text-slate-400">
            <Clock className="w-3.5 h-3.5" />
            <span>Por transcribir</span>
          </span>
        );
    }
  };

  return (
    <div
      onClick={onClick}
      role="button"
      tabIndex={0}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          onClick();
        }
      }}
      className="w-full text-left p-4 sm:p-5 hover:bg-slate-50 dark:hover:bg-slate-800/50 transition-colors flex items-center justify-between gap-3 sm:gap-4 group min-h-[64px] cursor-pointer"
    >
      <div className="flex items-center gap-3 sm:gap-4 min-w-0 flex-1">
        <div className="w-10 h-10 rounded-xl bg-slate-100 dark:bg-slate-800 flex items-center justify-center text-slate-600 dark:text-slate-300 shrink-0 group-hover:bg-teal-50 dark:group-hover:bg-teal-950/60 group-hover:text-teal-600 transition-colors">
          <FileAudio className="w-5 h-5" />
        </div>

        <div className="min-w-0 flex-1">
          <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
            {session.reference ? session.reference : session.title}
          </h3>

          {/* Unboxed Metadata Line with separators */}
          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            <span>{dateStr}</span>
            <span aria-hidden="true">·</span>
            <span className="font-mono tabular-nums">{formatTimeDisplay(session.durationSec)}</span>
            {session.audioFileName && (
              <>
                <span aria-hidden="true">·</span>
                <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400 truncate max-w-[160px] sm:max-w-[200px]">
                  {session.audioFileName}
                </span>
              </>
            )}
            {session.audioDeleted ? (
              <>
                <span aria-hidden="true">·</span>
                <span className="text-slate-400 dark:text-slate-500">Audio liberado</span>
              </>
            ) : !hasLocalAudio ? (
              <>
                <span aria-hidden="true">·</span>
                <span className="text-amber-700 dark:text-amber-300 font-medium">
                  Audio temporal no disponible en esta sesión
                </span>
              </>
            ) : null}
          </div>
        </div>
      </div>

      <div className="flex items-center gap-3 shrink-0">
        <div className="text-right hidden sm:block">{renderStatus()}</div>
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onDelete();
          }}
          className="p-2 text-slate-400 hover:text-rose-600 dark:hover:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 rounded-xl transition-colors min-h-[40px] min-w-[40px] flex items-center justify-center"
          title="Eliminar consulta"
        >
          <Trash2 className="w-4 h-4" />
        </button>
        <ChevronRight className="w-4 h-4 text-slate-400 group-hover:text-slate-700 dark:group-hover:text-slate-200 group-hover:translate-x-0.5 transition-all" />
      </div>
    </div>
  );
};
