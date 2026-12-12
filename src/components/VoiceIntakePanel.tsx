import React, { useEffect, useRef, useState } from 'react';
import { Mic, FileAudio, Sparkles, ChevronDown, ChevronUp, RotateCcw } from 'lucide-react';
import { getRecordingQuotaStatusCopy } from '../core/clinic/subscriptionPlans';
import { revealExpandedSection } from '../core/utils/scrollReveal';
import { transcriptRepo, useAppStore } from '../store/useAppStore';
import { Button } from './ui/Button';
import { cardClass, inputClass, selectClass } from './ui/uiClasses';

interface VoiceIntakePanelProps {
  target: 'patient' | 'provider';
  onExtractText: (text: string, sessionId?: string) => void;
  onClearDraft?: () => void;
}

export const VoiceIntakePanel: React.FC<VoiceIntakePanelProps> = ({
  target,
  onExtractText,
  onClearDraft,
}) => {
  const {
    sessions,
    startIntakeRecording,
    voiceIntakeDraft,
    recordingQuota,
    showToast,
  } = useAppStore();

  const recordingBlocked = Boolean(recordingQuota?.blocked);
  const quotaCopy = getRecordingQuotaStatusCopy(recordingQuota);

  const [selectedSessionId, setSelectedSessionId] = useState('');
  const [showManualText, setShowManualText] = useState(false);
  const [expanded, setExpanded] = useState(
    Boolean(voiceIntakeDraft?.target === target)
  );
  const [manualText, setManualText] = useState(
    voiceIntakeDraft?.target === target ? voiceIntakeDraft.transcriptText : ''
  );
  const [loadingSession, setLoadingSession] = useState(false);
  const manualSectionRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (voiceIntakeDraft?.target === target) setExpanded(true);
  }, [voiceIntakeDraft?.target, target]);

  // Las grabaciones de fichas no se ofrecen como transcripción reutilizable:
  // no son consultas clínicas.
  const completedSessions = sessions.filter(
    (s) =>
      s.status === 'completed' &&
      s.intakeTarget !== 'patient' &&
      s.intakeTarget !== 'provider'
  );

  const samplePrompt =
    target === 'patient'
      ? 'Ejemplo: "Nuevo paciente Lucía Fernández, DNI 35.420.118, edad 33 años, teléfono 11 5544 3322, mail lucia arroba gmail punto com, obra social OSDE, afiliado 405012, alergia a la penicilina, motivo de consulta dolor en pieza 3.6."'
      : 'Ejemplo: "Nuevo proveedor Laboratorio Dental Sur, categoría laboratorio, contacto Martín Gómez, CUIT 30-71234567-9, teléfono 11 4890 1122, mail pedidos arroba dentalsur punto com, dirección Av. Rivadavia 4200, productos coronas de zirconio y prótesis flexibles, condiciones de pago cuenta corriente a 30 días."';

  const handleLoadFromSession = async (sessionId: string) => {
    setSelectedSessionId(sessionId);
    if (!sessionId) return;
    setLoadingSession(true);
    try {
      const segments = await transcriptRepo.getBySessionId(sessionId);
      const joined = segments.map((s) => s.text).join(' ').trim();
      if (!joined) {
        showToast('La grabación seleccionada aún no tiene texto transcrito.', 'warning');
        return;
      }
      setManualText(joined);
      onExtractText(joined, sessionId);
    } finally {
      setLoadingSession(false);
    }
  };

  return (
    <section className={`${cardClass} p-4 sm:p-5`}>
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="flex items-start gap-3">
          <div className="w-9 h-9 rounded-xl bg-teal-50 dark:bg-teal-950/60 flex items-center justify-center text-teal-600 dark:text-teal-400 shrink-0">
            <Mic className="w-5 h-5" />
          </div>
          <div className="space-y-1">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Completar ficha por voz{' '}
              <span className="font-normal text-slate-400 dark:text-slate-500">
                (opcional)
              </span>
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed max-w-2xl">
              Solo completa los datos de esta ficha. No crea una consulta ni queda en el
              historial de grabaciones.
            </p>
          </div>
        </div>

        <Button
          variant="subtle"
          size="md"
          aria-expanded={expanded}
          icon={
            expanded ? (
              <ChevronUp className="w-3.5 h-3.5" />
            ) : (
              <ChevronDown className="w-3.5 h-3.5" />
            )
          }
          onClick={() => setExpanded((prev) => !prev)}
        >
          <span>{expanded ? 'Ocultar dictado' : 'Abrir dictado'}</span>
        </Button>
      </div>

      {expanded && (
        <div className="pt-4 mt-4 border-t border-slate-200/70 dark:border-slate-800/70 space-y-4">
          <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
            Dictá nombre, documento, contacto, mutualista, alergias y motivo de consulta.
            La grabación se usa solo para autocompletar los campos y se descarta al
            aplicarla.
          </p>

          <div className="flex flex-wrap items-center gap-2.5">
            <Button
              variant="primary"
              size="md"
              disabled={recordingBlocked}
              title={
                recordingBlocked
                  ? quotaCopy.detail
                  : 'Grabar los datos de la ficha por voz'
              }
              icon={<Mic className="w-4 h-4" />}
              onClick={() => startIntakeRecording(target)}
            >
              {recordingBlocked ? quotaCopy.shortBadge : 'Grabar dictado'}
            </Button>

            <Button
              variant="subtle"
              size="md"
              icon={<Sparkles className="w-3.5 h-3.5 text-teal-600 dark:text-teal-400" />}
              aria-expanded={showManualText}
              onClick={() => {
                const next = !showManualText;
                setShowManualText(next);
                if (next) revealExpandedSection(manualSectionRef.current);
              }}
            >
              <span>Pegar texto dictado</span>
              {showManualText ? (
                <ChevronUp className="w-3.5 h-3.5" />
              ) : (
                <ChevronDown className="w-3.5 h-3.5" />
              )}
            </Button>
          </div>

          {(completedSessions.length > 0 || voiceIntakeDraft?.target === target) && (
            <div className="flex flex-col sm:flex-row sm:items-center gap-2.5">
              {completedSessions.length > 0 && (
                <>
                  <label className="text-xs font-medium text-slate-600 dark:text-slate-300 flex items-center gap-1.5 shrink-0">
                    <FileAudio className="w-3.5 h-3.5 text-teal-600 dark:text-teal-400" />
                    <span>Usar transcripción existente:</span>
                  </label>
                  <select
                    value={selectedSessionId}
                    onChange={(e) => handleLoadFromSession(e.target.value)}
                    disabled={loadingSession}
                    className={`${selectClass} w-full sm:flex-1 sm:max-w-md min-h-[38px]`}
                  >
                    <option value="">Seleccionar una consulta ya transcrita...</option>
                    {completedSessions.map((s) => (
                      <option key={s.id} value={s.id}>
                        {(s.reference || s.title) +
                          ' · ' +
                          new Date(s.createdAt).toLocaleDateString('es-AR')}
                      </option>
                    ))}
                  </select>
                </>
              )}

              {voiceIntakeDraft?.target === target && onClearDraft && (
                <Button
                  variant="ghost"
                  size="xs"
                  className="sm:ml-auto"
                  icon={<RotateCcw className="w-3.5 h-3.5" />}
                  onClick={() => {
                    setSelectedSessionId('');
                    setManualText('');
                    onClearDraft();
                  }}
                >
                  Limpiar borrador
                </Button>
              )}
            </div>
          )}

          {(showManualText || voiceIntakeDraft?.target === target) && (
            <div
              ref={manualSectionRef}
              className="pt-3 border-t border-slate-200/70 dark:border-slate-800/70 space-y-2.5"
            >
              <p className="text-[11px] text-slate-500 dark:text-slate-400">{samplePrompt}</p>
              <textarea
                rows={3}
                value={manualText}
                onChange={(e) => setManualText(e.target.value)}
                placeholder="Pega o ajusta aquí el texto dictado para extraer los campos automáticamente..."
                className={`${inputClass} leading-relaxed`}
              />
              <div className="flex justify-center sm:justify-end">
                <Button
                  variant="soft"
                  size="sm"
                  onClick={() => onExtractText(manualText)}
                  disabled={!manualText.trim()}
                >
                  Autocompletar campos desde texto
                </Button>
              </div>
            </div>
          )}
        </div>
      )}
    </section>
  );
};
