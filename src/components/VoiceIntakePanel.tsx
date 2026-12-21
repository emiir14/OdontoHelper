import React from 'react';
import { Mic, RotateCcw } from 'lucide-react';
import { getRecordingQuotaStatusCopy } from '../core/clinic/subscriptionPlans';
import { useAppStoreShallow } from '../store/useAppStore';
import { Button } from './ui/Button';
import { cardClass } from './ui/uiClasses';

interface VoiceIntakePanelProps {
  target: 'patient' | 'provider';
  onClearDraft?: () => void;
}

export const VoiceIntakePanel: React.FC<VoiceIntakePanelProps> = ({
  target,
  onClearDraft,
}) => {
  const { startIntakeRecording, voiceIntakeDraft, recordingQuota } = useAppStoreShallow((s) => ({
    startIntakeRecording: s.startIntakeRecording,
    voiceIntakeDraft: s.voiceIntakeDraft,
    recordingQuota: s.recordingQuota,
  }));

  const recordingBlocked = Boolean(recordingQuota?.blocked);
  const quotaCopy = getRecordingQuotaStatusCopy(recordingQuota);

  const description =
    target === 'patient'
      ? 'Dictá nombre, documento, contacto, mutualista, alergias y motivo de consulta. La grabación se usa solo para autocompletar los campos y se descarta al aplicarla.'
      : 'Dictá razón social, categoría, contacto, teléfono, email, dirección y condiciones de pago. La grabación se usa solo para autocompletar los campos y se descarta al aplicarla.';

  return (
    <section className={`${cardClass} p-4 sm:p-5`}>
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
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
              {description}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 shrink-0">
          {voiceIntakeDraft?.target === target && onClearDraft && (
            <Button
              variant="ghost"
              size="sm"
              icon={<RotateCcw className="w-3.5 h-3.5" />}
              onClick={onClearDraft}
              title="Descartar los datos autocompletados del dictado anterior"
            >
              Limpiar borrador
            </Button>
          )}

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
            {recordingBlocked ? quotaCopy.shortBadge : 'Grabar'}
          </Button>
        </div>
      </div>
    </section>
  );
};
