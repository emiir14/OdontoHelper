import React from 'react';
import { Cloud, ShieldCheck } from 'lucide-react';
import { useAppStore } from '../../store/useAppStore';
import { Button } from '../ui/Button';
import { Modal } from '../ui/Modal';

/**
 * Único punto donde se acepta el aviso de privacidad antes de iniciar una
 * grabación para transcribir.
 */
export const CloudConsentModal: React.FC = () => {
  const pending = useAppStore((state) => state.pendingCloudConsent);
  const resolveCloudConsent = useAppStore((state) => state.resolveCloudConsent);
  const cancelCloudConsent = useAppStore((state) => state.cancelCloudConsent);
  const setView = useAppStore((state) => state.setView);

  if (!pending) return null;

  const handleOpenPrivacy = () => {
    cancelCloudConsent();
    setView('privacy');
  };

  return (
    <Modal
      onClose={cancelCloudConsent}
      size="md"
      title="Consentimiento y privacidad"
      subtitle="Confirmá el consentimiento antes de grabar y transcribir."
      icon={
        <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-teal-50 text-teal-600 dark:bg-teal-950/60 dark:text-teal-300">
          <Cloud className="h-4 w-4" />
        </span>
      }
      footer={
        <>
          <Button
            variant="ghost"
            onClick={cancelCloudConsent}
            title="Cancelar y cerrar sin iniciar la grabación"
          >
            Cancelar
          </Button>
          <Button
            variant="primary"
            icon={<ShieldCheck className="w-3.5 h-3.5" />}
            onClick={() => void resolveCloudConsent(true)}
            title="Confirmar el consentimiento del paciente y comenzar la transcripción"
          >
            Aceptar y transcribir
          </Button>
        </>
      }
    >
      <div className="space-y-3 text-xs leading-relaxed text-slate-600 dark:text-slate-300">
        <p>
          Es dato sensible de salud.
        </p>
        <p>
          El audio se sube y se procesa únicamente para transcribir la consulta a texto clínico, sin
          quedar guardado en tu dispositivo.{' '}
          <button
            type="button"
            onClick={handleOpenPrivacy}
            title="Abrir la sección de Privacidad para revisar el detalle técnico"
            className="font-medium text-teal-700 underline decoration-teal-700/40 underline-offset-2 hover:text-teal-800 dark:text-teal-300 dark:hover:text-teal-200 cursor-pointer"
          >
            Ver detalle técnico en Privacidad
          </button>
          .
        </p>
      </div>
    </Modal>
  );
};