import React, { useEffect, useState } from 'react';
import { Clock, HardDrive, KeyRound, LogOut, ShieldCheck, Stethoscope, User } from 'lucide-react';
import { changeCloudflarePassword } from '../adapters/cloudflare/CloudflareClient';
import {
  SIGNUP_MIN_PASSWORD_LENGTH,
  validatePasswordChangeFields,
} from '../core/auth/registrationValidation';
import type { PasswordChangeFieldKey } from '../core/auth/registrationValidation';
import { resolvePractitionerDisplay } from '../core/clinic/clinicHelpers';
import { validatePractitionerFields } from '../core/clinic/profileValidation';
import type { PractitionerFieldKey } from '../core/clinic/profileValidation';
import { getRecordingQuotaStatusCopy } from '../core/clinic/subscriptionPlans';
import { formatBytes } from '../core/utils/formatBytes';
import { useAppStoreShallow } from '../store/useAppStore';
import { Button } from './ui/Button';
import { FieldError } from './ui/FieldError';
import { useFieldValidation } from './ui/useFieldValidation';
import {
  cardClass,
  inputClass,
  labelCompactClass,
  pageContainerNarrowClass,
  pageSubtitleClass,
  pageTitleClass,
} from './ui/uiClasses';

const PRACTITIONER_FIELDS: readonly PractitionerFieldKey[] = ['fullName'];
const PASSWORD_CHANGE_FIELDS: readonly PasswordChangeFieldKey[] = [
  'currentPassword',
  'newPassword',
  'confirmPassword',
];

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
    patientFilesUsage,
    loadPatientFilesUsage,
    recordingQuota,
    syncRecordingQuota,
  } = useAppStoreShallow((s) => ({
    authEmail: s.authEmail,
    signOutCloudflare: s.signOutCloudflare,
    professionals: s.professionals,
    activeProfessionalId: s.activeProfessionalId,
    profile: s.profile,
    updatePersonalPractitioner: s.updatePersonalPractitioner,
    setView: s.setView,
    showToast: s.showToast,
    patientFilesUsage: s.patientFilesUsage,
    loadPatientFilesUsage: s.loadPatientFilesUsage,
    recordingQuota: s.recordingQuota,
    syncRecordingQuota: s.syncRecordingQuota,
  }));

  useEffect(() => {
    void loadPatientFilesUsage();
    void syncRecordingQuota();
  }, [loadPatientFilesUsage, syncRecordingQuota]);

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

  const practitionerErrors = validatePractitionerFields({ fullName: practitionerName });
  const practitionerValidation = useFieldValidation(PRACTITIONER_FIELDS, practitionerErrors);
  const practitionerNameError = practitionerValidation.getError('fullName');

  const passwordErrors = validatePasswordChangeFields({
    currentPassword,
    newPassword,
    confirmPassword,
  });
  const passwordValidation = useFieldValidation(PASSWORD_CHANGE_FIELDS, passwordErrors);
  const currentPasswordError = passwordValidation.getError('currentPassword');
  const newPasswordError = passwordValidation.getError('newPassword');
  const confirmPasswordError = passwordValidation.getError('confirmPassword');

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
    if (!practitionerValidation.validate()) return;
    setSavingPractitioner(true);
    try {
      await updatePersonalPractitioner({
        fullName: practitionerName.trim(),
        specialty: practitionerSpecialty.trim() || undefined,
        licenseNumber: practitionerLicense.trim() || undefined,
      });
    } catch (err) {
      showToast(
        err instanceof Error && err.message.trim()
          ? err.message
          : 'No se pudo guardar el perfil profesional.',
        'warning'
      );
    } finally {
      setSavingPractitioner(false);
    }
  };

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!passwordValidation.validate()) return;
    setChangingPassword(true);
    try {
      await changeCloudflarePassword({ currentPassword, newPassword });
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      passwordValidation.reset();
      showToast('Contraseña actualizada correctamente', 'success');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'No se pudo cambiar la contraseña';
      showToast(msg, 'warning');
    } finally {
      setChangingPassword(false);
    }
  };

  const quotaBlocked = Boolean(recordingQuota?.blocked);
  const quotaCopy = getRecordingQuotaStatusCopy(recordingQuota);
  const dailyLimitSec =
    recordingQuota?.dailyLimitSec && recordingQuota.dailyLimitSec > 0
      ? recordingQuota.dailyLimitSec
      : null;
  const dailyUsedSec = recordingQuota?.usedSecondsToday ?? 0;
  const dailyPct = dailyLimitSec
    ? Math.min(100, Math.round((dailyUsedSec / dailyLimitSec) * 100))
    : 0;
  const monthlyLimitSec =
    recordingQuota?.monthlyLimitSec && recordingQuota.monthlyLimitSec > 0
      ? recordingQuota.monthlyLimitSec
      : null;
  const monthlyUsedSec = recordingQuota?.usedSecondsThisMonth ?? 0;
  const monthlyPct = monthlyLimitSec
    ? Math.min(100, Math.round((monthlyUsedSec / monthlyLimitSec) * 100))
    : 0;
  const hasRecordingLimit = Boolean(dailyLimitSec || monthlyLimitSec);
  const storagePercent = patientFilesUsage
    ? Math.min(100, Math.max(0, Math.round(patientFilesUsage.percent)))
    : 0;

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

        <form onSubmit={handleSavePractitioner} noValidate className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <div className="sm:col-span-2">
              <label className={labelCompactClass}>Nombre y apellido del odontólogo *</label>
              <input
                ref={practitionerValidation.registerField('fullName')}
                type="text"
                required
                value={practitionerName}
                onChange={(e) => setPractitionerName(e.target.value)}
                onBlur={() => practitionerValidation.handleBlur('fullName')}
                placeholder="Ej: Dra. Sofía Martínez"
                {...practitionerValidation.ariaProps('fullName')}
                className={`${inputClass} bg-white dark:bg-slate-900 ${
                  practitionerNameError ? 'border-rose-400 dark:border-rose-600' : ''
                }`}
              />
              <FieldError
                id={practitionerValidation.errorId('fullName')}
                error={practitionerNameError}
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

      {/* Consumption Summary Card */}
      <section className={`${cardClass} p-4 sm:p-6 space-y-4`}>
        <div className="flex items-center gap-3">
          <div className="w-9 h-9 rounded-xl bg-teal-50 dark:bg-teal-950/60 flex items-center justify-center text-teal-600 dark:text-teal-400 shrink-0">
            <HardDrive className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Consumo del consultorio
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Cuotas de almacenamiento clínico y grabación compartidas por todos los usuarios de este consultorio.
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
          {/* Clinical storage */}
          <div className="rounded-2xl border border-slate-200/80 dark:border-slate-700/70 bg-slate-50/60 dark:bg-slate-900/40 p-4 space-y-2">
            <div className="flex items-center justify-between gap-2 text-xs">
              <span className="font-semibold text-slate-800 dark:text-slate-200 inline-flex items-center gap-1.5">
                <HardDrive className="w-3.5 h-3.5 text-teal-600 dark:text-teal-400" />
                Archivos clínicos
              </span>
              {patientFilesUsage ? (
                <span
                  className={`font-mono tabular-nums font-bold ${
                    patientFilesUsage.full
                      ? 'text-rose-600 dark:text-rose-400'
                      : patientFilesUsage.warning
                      ? 'text-amber-600 dark:text-amber-400'
                      : 'text-slate-700 dark:text-slate-200'
                  }`}
                >
                  {storagePercent}%
                </span>
              ) : (
                <span className="text-[11px] text-slate-400">Cargando...</span>
              )}
            </div>
            {patientFilesUsage && (
              <>
                <div className="text-[11px] text-slate-600 dark:text-slate-300 tabular-nums">
                  {formatBytes(patientFilesUsage.usedBytes)} de{' '}
                  {formatBytes(patientFilesUsage.quotaBytes)} ·{' '}
                  {patientFilesUsage.fileCount}{' '}
                  {patientFilesUsage.fileCount === 1 ? 'archivo' : 'archivos'}
                </div>
                <div className="h-2 w-full rounded-full bg-slate-200 dark:bg-slate-700 overflow-hidden">
                  <div
                    className={`h-full rounded-full transition-all ${
                      patientFilesUsage.full
                        ? 'bg-rose-500'
                        : patientFilesUsage.warning
                        ? 'bg-amber-500'
                        : 'bg-teal-600'
                    }`}
                    style={{ width: `${Math.min(100, Math.max(2, storagePercent))}%` }}
                  />
                </div>
                {patientFilesUsage.full && (
                  <p className="text-[11px] text-rose-700 dark:text-rose-300">
                    Cuota completa: eliminá archivos antiguos o solicitá ampliarla.
                  </p>
                )}
                {patientFilesUsage.warning && !patientFilesUsage.full && (
                  <p className="text-[11px] text-amber-700 dark:text-amber-300">
                    Queda poco espacio de almacenamiento clínico.
                  </p>
                )}
              </>
            )}
          </div>

          {/* Recording quotas */}
          <div className="rounded-2xl border border-slate-200/80 dark:border-slate-700/70 bg-slate-50/60 dark:bg-slate-900/40 p-4 space-y-2.5">
            <div className="flex items-center justify-between gap-2 text-xs">
              <span className="font-semibold text-slate-800 dark:text-slate-200 inline-flex items-center gap-1.5">
                <Clock className="w-3.5 h-3.5 text-teal-600 dark:text-teal-400" />
                Horas de grabación
              </span>
              {recordingQuota?.blocked && (
                <span className="text-[11px] font-semibold text-rose-600 dark:text-rose-400">
                  Cupo agotado
                </span>
              )}
            </div>

            {!recordingQuota && (
              <div className="text-[11px] text-slate-400">Cargando cuota de grabación...</div>
            )}

            {recordingQuota && !hasRecordingLimit && (
              <div className="text-[11px] text-slate-600 dark:text-slate-300">
                Este consultorio no tiene tope de grabación configurado.
              </div>
            )}

            {dailyLimitSec && (
              <div className="space-y-1">
                <div className="flex items-center justify-between gap-2 text-[11px] text-slate-600 dark:text-slate-300 tabular-nums">
                  <span>Diaria</span>
                  <span className="font-mono font-semibold">
                    {Math.floor(dailyUsedSec / 60)} min / {Math.round(dailyLimitSec / 60)} min hoy
                  </span>
                </div>
                <div className="h-2 w-full rounded-full bg-slate-200 dark:bg-slate-700 overflow-hidden">
                  <div
                    className={`h-full rounded-full transition-all ${
                      quotaBlocked ? 'bg-rose-500' : dailyPct >= 80 ? 'bg-amber-500' : 'bg-teal-600'
                    }`}
                    style={{ width: `${Math.min(100, Math.max(2, dailyPct))}%` }}
                  />
                </div>
              </div>
            )}

            {monthlyLimitSec && (
              <div className="space-y-1">
                <div className="flex items-center justify-between gap-2 text-[11px] text-slate-600 dark:text-slate-300 tabular-nums">
                  <span>Mensual del plan</span>
                  <span className="font-mono font-semibold">
                    {Math.round((monthlyUsedSec / 3600) * 10) / 10} h /{' '}
                    {Math.round(monthlyLimitSec / 3600)} h este mes
                  </span>
                </div>
                <div className="h-2 w-full rounded-full bg-slate-200 dark:bg-slate-700 overflow-hidden">
                  <div
                    className={`h-full rounded-full transition-all ${
                      recordingQuota?.blockedReason === 'monthly' || monthlyPct >= 100
                        ? 'bg-rose-500'
                        : monthlyPct >= 85
                        ? 'bg-amber-500'
                        : 'bg-teal-600'
                    }`}
                    style={{ width: `${Math.min(100, Math.max(2, monthlyPct))}%` }}
                  />
                </div>
              </div>
            )}

            {recordingQuota?.blocked && (
              <p className="text-[11px] text-rose-700 dark:text-rose-300">{quotaCopy.detail}</p>
            )}
          </div>
        </div>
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

        <form onSubmit={handleChangePassword} noValidate className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label htmlFor={passwordValidation.inputId('currentPassword')} className={labelCompactClass}>
                Contraseña actual
              </label>
              <input
                id={passwordValidation.inputId('currentPassword')}
                ref={passwordValidation.registerField('currentPassword')}
                type="password"
                required
                value={currentPassword}
                onChange={(e) => setCurrentPassword(e.target.value)}
                onBlur={() => passwordValidation.handleBlur('currentPassword')}
                {...passwordValidation.ariaProps('currentPassword')}
                className={`${inputClass} bg-white dark:bg-slate-900 ${
                  currentPasswordError ? 'border-rose-400 dark:border-rose-600' : ''
                }`}
                placeholder="••••••••"
              />
              <FieldError
                id={passwordValidation.errorId('currentPassword')}
                error={currentPasswordError}
              />
            </div>
            <div>
              <label htmlFor={passwordValidation.inputId('newPassword')} className={labelCompactClass}>
                Nueva contraseña (mín. {SIGNUP_MIN_PASSWORD_LENGTH})
              </label>
              <input
                id={passwordValidation.inputId('newPassword')}
                ref={passwordValidation.registerField('newPassword')}
                type="password"
                required
                minLength={SIGNUP_MIN_PASSWORD_LENGTH}
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                onBlur={() => passwordValidation.handleBlur('newPassword')}
                {...passwordValidation.ariaProps('newPassword')}
                className={`${inputClass} bg-white dark:bg-slate-900 ${
                  newPasswordError ? 'border-rose-400 dark:border-rose-600' : ''
                }`}
                placeholder="••••••••"
              />
              <FieldError
                id={passwordValidation.errorId('newPassword')}
                error={newPasswordError}
              />
            </div>
            <div>
              <label htmlFor={passwordValidation.inputId('confirmPassword')} className={labelCompactClass}>
                Confirmar nueva
              </label>
              <input
                id={passwordValidation.inputId('confirmPassword')}
                ref={passwordValidation.registerField('confirmPassword')}
                type="password"
                required
                minLength={SIGNUP_MIN_PASSWORD_LENGTH}
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                onBlur={() => passwordValidation.handleBlur('confirmPassword')}
                {...passwordValidation.ariaProps('confirmPassword')}
                className={`${inputClass} bg-white dark:bg-slate-900 ${
                  confirmPasswordError ? 'border-rose-400 dark:border-rose-600' : ''
                }`}
                placeholder="••••••••"
              />
              <FieldError
                id={passwordValidation.errorId('confirmPassword')}
                error={confirmPasswordError}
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
