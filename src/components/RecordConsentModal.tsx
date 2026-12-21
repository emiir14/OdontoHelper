import React from 'react';
import { Mic, ShieldCheck } from 'lucide-react';
import { useAppStore } from '../store/useAppStore';
import { Button } from './ui/Button';
import { Modal } from './ui/Modal';

/**
 * Confirmación única del consentimiento informado del paciente cuando la
 * configuración lo exige y el dictado se inicia desde Agenda, ficha de
 * paciente u otro acceso directo (no desde el modal de Inicio).
 */
export const RecordConsentModal: React.FC = () => {
  const pending = useAppStore((state) => state.pendingRecordConsent);
  const resolveRecordConsent = useAppStore((state) => state.resolveRecordConsent);
  const cancelRecordConsent = useAppStore((state) => state.cancelRecordConsent);

  if (!pending) return null;

  return (
    <Modal
      onClose={cancelRecordConsent}
      size="md"
      title="Consentimiento informado"
      subtitle="Confirmá el consentimiento del paciente antes de grabar."
      icon={
        <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-teal-50 text-teal-600 dark:bg-teal-950/60 dark:text-teal-300">
          <ShieldCheck className="h-4 w-4" />
        </span>
      }
      footer={
        <>
          <Button
            variant="ghost"
            onClick={cancelRecordConsent}
            title="Cancelar y cerrar sin iniciar la grabación"
          >
            Cancelar
          </Button>
          <Button
            variant="primary"
            icon={<Mic className="w-3.5 h-3.5" />}
            onClick={() => void resolveRecordConsent(true)}
            title="Confirmar el consentimiento informado e iniciar la grabación"
          >
            Confirmo y grabar
          </Button>
        </>
      }
    >
      <div className="space-y-3 text-xs leading-relaxed text-slate-600 dark:text-slate-300">
        <p>
          Informá al paciente sobre el registro de la consulta y confirmá que contás con su
          consentimiento informado para grabar.
        </p>
        <p>
          La grabación se detiene automáticamente al alcanzar el tope de la cuota y el audio se usa
          únicamente para transcribir la consulta.
        </p>
      </div>
    </Modal>
  );
};
