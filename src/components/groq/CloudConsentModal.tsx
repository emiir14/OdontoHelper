import React from 'react';
import { Cloud, Monitor, ShieldCheck } from 'lucide-react';
import { useAppStore } from '../../store/useAppStore';
import { Button } from '../ui/Button';
import { Modal } from '../ui/Modal';

/**
 * Único punto donde se acepta el aviso de privacidad de la transcripción en la
 * nube. Se muestra desde cualquier forma de iniciar una grabación (Home,
 * dictado rápido, agenda, ficha de paciente, intake por voz o anexo), porque
 * el store deja la grabación pendiente hasta que el profesional decida.
 */
export const CloudConsentModal: React.FC = () => {
  const pending = useAppStore((state) => state.pendingCloudConsent);
  const resolveCloudConsent = useAppStore((state) => state.resolveCloudConsent);
  const cancelCloudConsent = useAppStore((state) => state.cancelCloudConsent);

  if (!pending) return null;

  const isImport = pending.kind === 'import-audio';
  const audioOnlyLabel = isImport
    ? 'Importar sin transcribir'
    : 'Grabar solo audio (sin nube)';

  return (
    <Modal
      onClose={cancelCloudConsent}
      size="md"
      title="Aviso de privacidad de la nube (Groq)"
      subtitle="La transcripción automática se procesa con Groq."
      icon={
        <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-teal-50 text-teal-600 dark:bg-teal-950/60 dark:text-teal-300">
          <Cloud className="h-4 w-4" />
        </span>
      }
      footer={
        <>
          <Button variant="ghost" onClick={cancelCloudConsent}>
            Cancelar
          </Button>
          <Button
            variant="secondary"
            icon={<Monitor className="w-3.5 h-3.5" />}
            onClick={() => void resolveCloudConsent(false)}
          >
            {audioOnlyLabel}
          </Button>
          <Button
            variant="primary"
            icon={<ShieldCheck className="w-3.5 h-3.5" />}
            onClick={() => void resolveCloudConsent(true)}
          >
            Aceptar y transcribir con Groq
          </Button>
        </>
      }
    >
      <div className="space-y-3 text-xs leading-relaxed text-slate-600 dark:text-slate-300">
        <p>
          El audio que se va a transcribir sale de este dispositivo, pasa por el Worker de
          OdontoHelper en Cloudflare (que no lo almacena) y se procesa en los servidores de Groq.
          El proveedor puede retener las entradas hasta 30 días salvo que actives Zero Data
          Retention en su consola.
        </p>
        <p>
          Es dato sensible de salud: antes de continuar, asegurate de haber informado al
          paciente y contar con su consentimiento para el registro de la consulta.
        </p>
        <div className="rounded-xl border border-teal-200/70 bg-teal-50/70 p-3 text-teal-900 dark:border-teal-800/60 dark:bg-teal-950/30 dark:text-teal-200">
          Si preferís no enviar el audio a Groq, elegí{' '}
          <strong className="font-semibold">{audioOnlyLabel}</strong>. El audio quedará solo en la
          memoria de tu navegador para escucharlo o descargarlo en .wav, sin transcripción
          automática. Podés reactivar Groq en Configuración.
        </div>
      </div>
    </Modal>
  );
};