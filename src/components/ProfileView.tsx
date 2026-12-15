import React, { useEffect, useState } from 'react';
import { KeyRound, LogOut, ShieldCheck, Stethoscope, User } from 'lucide-react';
import { changeCloudflarePassword } from '../adapters/cloudflare/CloudflareClient';
import { resolvePractitionerDisplay } from '../core/clinic/clinicHelpers';
import { useAppStore } from '../store/useAppStore';
import { Button } from './ui/Button';
import {
  cardClass,
  inputClass,
  labelCompactClass,
  pageContainerNarrowClass,
  pageSubtitleClass,
  pageTitleClass,
} from './ui/uiClasses';

export const ProfileView: React.FC = () => {
  const {
    authEmail,
    signOutCloudflare,
    professionals,
    activeProfessionalId,
    profile,
    updatePersonalPractitioner,
    setView,
    showToast,
  } = useAppStore();

  const practitioner = resolvePractitionerDisplay(professionals, activeProfessionalId, profile);
  const activePractitioner =
    professionals.find((p) => p.id === activeProfessionalId) || professionals[0];

  const [practitionerName, setPractitionerName] = useState(
    activePractitioner?.fullName || profile?.fullName || ''
  );
  const [practitionerSpecialty, setPractitionerSpecialty] = useState(
    activePractitioner?.specialty || 'Odontología General'
  );
  const [practitionerLicense, setPractitionerLicense] = useState(
    activePractitioner?.licenseNumber || ''
  );
  const [savingPractitioner, setSavingPractitioner] = useState(false);

  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [changingPassword, setChangingPassword] = useState(false);

  useEffect(() => {
    setPractitionerName(activePractitioner?.fullName || profile?.fullName || '');
    setPractitionerSpecialty(activePractitioner?.specialty || 'Odontología General');
    setPractitionerLicense(activePractitioner?.licenseNumber || '');
  }, [
    activePractitioner?.id,
    activePractitioner?.fullName,
    activePractitioner?.specialty,
    activePractitioner?.licenseNumber,
    profile?.fullName,
  ]);

  const handleSavePractitioner = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!practitionerName.trim()) {
      showToast('Ingresá tu nombre y apellido profesional.', 'warning');
      return;
    }
    setSavingPractitioner(true);
    try {
      await updatePersonalPractitioner({
        fullName: practitionerName.trim(),
        specialty: practitionerSpecialty.trim() || undefined,
        licenseNumber: practitionerLicense.trim() || undefined,
      });
    } finally {
      setSavingPractitioner(false);
    }
  };

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!currentPassword || newPassword.length < 6) {
      showToast('Ingresá tu contraseña actual y una nueva de al menos 6 caracteres.', 'warning');
      return;
    }
    if (newPassword !== confirmPassword) {
      showToast('La nueva contraseña y su confirmación no coinciden.', 'warning');
      return;
    }
    setChangingPassword(true);
    try {
      await changeCloudflarePassword({ currentPassword, newPassword });
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      showToast('Contraseña actualizada correctamente', 'success');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'No se pudo cambiar la contraseña';
      showToast(msg, 'warning');
    } finally {
      setChangingPassword(false);
    }
  };

  return (
    <div className={`${pageContainerNarrowClass} py-6 sm:py-8 space-y-6`}>
      <div>
        <h1 className={pageTitleClass}>Mi Perfil profesional</h1>
        <p className={pageSubtitleClass}>
          Administrá tus datos profesionales para historias clínicas y presupuestos, actualizá tu contraseña o cerrá sesión.
        </p>
      </div>

      {/* Identity Summary Card */}
      <section className={`${cardClass} p-4 sm:p-6`}>
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-center gap-3.5 min-w-0">
            <div className="w-12 h-12 rounded-2xl bg-teal-600/12 dark:bg-teal-500/20 border border-teal-600/20 dark:border-teal-400/25 text-teal-700 dark:text-teal-300 font-bold text-base flex items-center justify-center shrink-0">
              {practitioner.initials}
            </div>
            <div className="min-w-0 space-y-0.5">
              <div className="text-base font-bold text-slate-900 dark:text-slate-100 truncate">
                {practitioner.name}
              </div>
              <div className="text-xs text-slate-500 dark:text-slate-400 truncate">
                {practitioner.meta}
                {authEmail ? ` · ${authEmail}` : ''}
              </div>
            </div>
          </div>

          <Button
            variant="dangerSoft"
            size="sm"
            icon={<LogOut className="w-3.5 h-3.5" />}
            onClick={() => void signOutCloudflare()}
            className="w-full sm:w-auto justify-center shrink-0"
            title="Cerrar tu sesión actual y volver a la pantalla de ingreso"
          >
            Cerrar sesión
          </Button>
        </div>
      </section>

      {/* Professional Profile Form */}
      <section className={`${cardClass} p-4 sm:p-6 space-y-4`}>
        <div className="flex items-center gap-3">
          <div className="w-9 h-9 rounded-xl bg-teal-50 dark:bg-teal-950/60 flex items-center justify-center text-teal-600 dark:text-teal-400 shrink-0">
            <Stethoscope className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Datos profesionales
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Se incluyen automáticamente en la firma de historias clínicas, prescripciones, derivaciones y presupuestos.
            </p>
          </div>
        </div>

        <form onSubmit={handleSavePractitioner} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <div className="sm:col-span-2">
              <label className={labelCompactClass}>Nombre y apellido del odontólogo *</label>
              <input
                type="text"
                required
                value={practitionerName}
                onChange={(e) => setPractitionerName(e.target.value)}
                placeholder="Ej: Dra. Sofía Martínez"
                className={`${inputClass} bg-white dark:bg-slate-900`}
              />
            </div>

            <div>
              <label className={labelCompactClass}>Especialidad</label>
              <input
                type="text"
                value={practitionerSpecialty}
                onChange={(e) => setPractitionerSpecialty(e.target.value)}
                placeholder="Odontología General"
                className={`${inputClass} bg-white dark:bg-slate-900`}
              />
            </div>

            <div>
              <label className={labelCompactClass}>Matrícula profesional</label>
              <input
                type="text"
                value={practitionerLicense}
                onChange={(e) => setPractitionerLicense(e.target.value)}
                placeholder="Ej: MP 4521 / CJPPU"
                className={`${inputClass} bg-white dark:bg-slate-900 font-mono`}
              />
            </div>
          </div>

          <div className="flex justify-center sm:justify-end pt-1">
            <Button
              type="submit"
              variant="primary"
              size="sm"
              loading={savingPractitioner}
              icon={<User className="w-3.5 h-3.5" />}
              className="w-full sm:w-auto justify-center"
              title="Guardar tu nombre, especialidad y matrícula profesional"
            >
              {savingPractitioner ? 'Guardando...' : 'Guardar perfil profesional'}
            </Button>
          </div>
        </form>
      </section>

      {/* Security & Password Change */}
      <section className={`${cardClass} p-4 sm:p-6 space-y-4`}>
        <div className="flex items-center gap-3">
          <div className="w-9 h-9 rounded-xl bg-teal-50 dark:bg-teal-950/60 flex items-center justify-center text-teal-600 dark:text-teal-400 shrink-0">
            <KeyRound className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Cambiar contraseña de acceso
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Actualizá la contraseña con la que ingresás a tu consultorio ({authEmail || 'cuenta activa'}).
            </p>
          </div>
        </div>

        <form onSubmit={handleChangePassword} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className={labelCompactClass}>Contraseña actual</label>
              <input
                type="password"
                required
                value={currentPassword}
                onChange={(e) => setCurrentPassword(e.target.value)}
                className={`${inputClass} bg-white dark:bg-slate-900`}
                placeholder="••••••••"
              />
            </div>
            <div>
              <label className={labelCompactClass}>Nueva contraseña (mín. 6)</label>
              <input
                type="password"
                required
                minLength={6}
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                className={`${inputClass} bg-white dark:bg-slate-900`}
                placeholder="••••••••"
              />
            </div>
            <div>
              <label className={labelCompactClass}>Confirmar nueva</label>
              <input
                type="password"
                required
                minLength={6}
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                className={`${inputClass} bg-white dark:bg-slate-900`}
                placeholder="••••••••"
              />
            </div>
          </div>

          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-1">
            <button
              type="button"
              onClick={() => setView('privacy')}
              title="Consultar la política de privacidad y términos de uso de OdontoHelper"
              className="inline-flex items-center gap-1.5 text-xs font-medium text-teal-700 dark:text-teal-300 hover:underline cursor-pointer"
            >
              <ShieldCheck className="w-3.5 h-3.5" />
              <span>Ver Privacidad y Términos y Condiciones</span>
            </button>

            <Button
              type="submit"
              variant="subtle"
              size="sm"
              loading={changingPassword}
              className="w-full sm:w-auto justify-center"
              title="Guardar la nueva contraseña de acceso para tu cuenta"
            >
              Actualizar contraseña
            </Button>
          </div>
        </form>
      </section>
    </div>
  );
};
