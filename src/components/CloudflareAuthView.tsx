import React, { useEffect, useId, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  CheckCircle2,
  Eye,
  EyeOff,
  Lock,
  Mail,
  MessageCircle,
  RotateCw,
  Sparkles,
  Stethoscope,
  User,
} from 'lucide-react';
import {
  fetchFoundingPromoStatus,
  fetchInvitationInfo,
  fetchPasswordResetInfo,
  loginDemoWithCloudflare,
  loginWithCloudflare,
  registerWithCloudflare,
  requestPasswordReset,
  resetPasswordWithCloudflare,
} from '../adapters/cloudflare/CloudflareClient';
import type {
  InvitationInfo,
  PasswordResetInfo,
} from '../adapters/cloudflare/CloudflareClient';
import {
  evaluatePasswordStrength,
  hasSignupFieldErrors,
  SIGNUP_MIN_PASSWORD_LENGTH,
  validateConfirmPassword,
  validateForgotPasswordFields,
  validateLoginFields,
  validatePasswordResetFields,
  validateSignupFields,
} from '../core/auth/registrationValidation';
import type {
  ForgotPasswordFieldKey,
  LoginFieldKey,
  PasswordResetFieldKey,
  SignupFieldErrors,
  SignupFieldKey,
} from '../core/auth/registrationValidation';
import type { FieldErrors } from '../core/validation/fieldValidation';
import { buildDemoWhatsappUrl } from '../core/marketing/demoRequest';
import { dispatchSyntheticPopState } from '../core/routing/popState';
import {
  calculatePlanPricing,
  getCycleDisplayLabel,
  getPlanDefinition,
} from '../core/clinic/subscriptionPlans';
import type {
  FoundingPromoStatus,
  PaidSubscriptionPlanTier,
  SubscriptionBillingCycle,
} from '../core/types';
import { OdontoHelperLogo } from './Sidebar';
import { Button } from './ui/Button';
import { FieldError } from './ui/FieldError';
import { useFieldValidation } from './ui/useFieldValidation';
import { inputClass, labelClass } from './ui/uiClasses';

type AuthMode = 'login' | 'signup' | 'forgot' | 'reset';
type AuthFieldKey =
  | SignupFieldKey
  | LoginFieldKey
  | ForgotPasswordFieldKey
  | PasswordResetFieldKey;

const AUTH_VALIDATION_FIELDS: readonly AuthFieldKey[] = [
  'fullName',
  'identifier',
  'email',
  'password',
  'confirmPassword',
];

interface CloudflareAuthViewProps {
  onAuthenticated: () => void;
  initialMode?: 'login' | 'signup' | 'reset';
  initialPlan?: PaidSubscriptionPlanTier | null;
  initialCycle?: SubscriptionBillingCycle | null;
  invitationToken?: string | null;
  passwordResetToken?: string | null;
  onPasswordResetCompleted?: () => void;
  onBackToLanding?: () => void;
}

export const CloudflareAuthView: React.FC<CloudflareAuthViewProps> = ({
  onAuthenticated,
  initialMode = 'login',
  initialPlan = null,
  initialCycle = null,
  invitationToken = null,
  passwordResetToken = null,
  onPasswordResetCompleted,
  onBackToLanding,
}) => {
  const [mode, setMode] = useState<AuthMode>(initialMode);
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [fullName, setFullName] = useState('');
  const [clinicName, setClinicName] = useState('');
  const [loading, setLoading] = useState(false);
  const [demoLoading, setDemoLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [promo, setPromo] = useState<FoundingPromoStatus | null>(null);
  const [inviteToken, setInviteToken] = useState(invitationToken?.trim() || '');
  const [inviteInfo, setInviteInfo] = useState<InvitationInfo | null>(null);
  const [inviteLoading, setInviteLoading] = useState(false);
  const [inviteError, setInviteError] = useState<string | null>(null);
  const [pastedToken, setPastedToken] = useState('');
  const [serverFieldErrors, setServerFieldErrors] = useState<SignupFieldErrors>({});
  const [resetEmail, setResetEmail] = useState('');
  const [resetToken, setResetToken] = useState(passwordResetToken?.trim() || '');
  const [resetInfo, setResetInfo] = useState<PasswordResetInfo | null>(null);
  const [resetInfoLoading, setResetInfoLoading] = useState(
    Boolean(passwordResetToken) || initialMode === 'reset'
  );
  const [resetInfoError, setResetInfoError] = useState<string | null>(null);
  const [forgotSentMessage, setForgotSentMessage] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const fieldIdPrefix = useId();
  const clinicNameInputId = `${fieldIdPrefix}-clinic-name`;

  const signupErrors = validateSignupFields({ fullName, password, confirmPassword });
  const loginErrors = validateLoginFields({ identifier, password });
  const forgotErrors = validateForgotPasswordFields({ email: resetEmail });
  const resetErrors = validatePasswordResetFields({ password, confirmPassword });
  const hasSignupValidationErrors = hasSignupFieldErrors(signupErrors);
  const activeFieldErrors: FieldErrors<AuthFieldKey> =
    mode === 'signup'
      ? {
          fullName: signupErrors.fullName,
          identifier: null,
          email: null,
          password: signupErrors.password,
          confirmPassword: signupErrors.confirmPassword,
        }
      : mode === 'login'
      ? {
          fullName: null,
          identifier: loginErrors.identifier,
          email: null,
          password: loginErrors.password,
          confirmPassword: null,
        }
      : mode === 'forgot'
      ? {
          fullName: null,
          identifier: null,
          email: forgotErrors.email,
          password: null,
          confirmPassword: null,
        }
      : {
          fullName: null,
          identifier: null,
          email: null,
          password: resetErrors.password,
          confirmPassword: resetErrors.confirmPassword,
        };
  const validation = useFieldValidation(AUTH_VALIDATION_FIELDS, activeFieldErrors);
  const passwordStrength = evaluatePasswordStrength(password);
  const fullNameInputId = validation.inputId('fullName');
  const identifierInputId = validation.inputId('identifier');
  const emailInputId = validation.inputId('email');
  const passwordInputId = validation.inputId('password');
  const passwordStrengthId = `${passwordInputId}-strength`;
  const confirmPasswordInputId = validation.inputId('confirmPassword');
  const fullNameError =
    validation.getError('fullName') || serverFieldErrors.fullName || null;
  const identifierError = validation.getError('identifier');
  const passwordError =
    validation.getError('password') || serverFieldErrors.password || null;
  const confirmPasswordError =
    validation.getError('confirmPassword') || serverFieldErrors.confirmPassword || null;
  const hasServerFieldErrors = Boolean(
    serverFieldErrors.fullName ||
      serverFieldErrors.password ||
      serverFieldErrors.confirmPassword
  );
  const passwordDescribedBy =
    [
      passwordError ? validation.errorId('password') : null,
      passwordStrength ? passwordStrengthId : null,
    ]
      .filter(Boolean)
      .join(' ') || undefined;
  const passwordStrengthTextClass =
    passwordStrength?.level === 'strong'
      ? 'text-emerald-600 dark:text-emerald-400'
      : passwordStrength?.level === 'medium'
      ? 'text-amber-600 dark:text-amber-400'
      : 'text-rose-600 dark:text-rose-400';
  const passwordStrengthBarClass =
    passwordStrength?.level === 'strong'
      ? 'bg-emerald-500'
      : passwordStrength?.level === 'medium'
      ? 'bg-amber-500'
      : 'bg-rose-500';

  const clearServerFieldError = (field: SignupFieldKey) => {
    setServerFieldErrors((prev) => {
      if (!prev[field]) return prev;
      const next = { ...prev };
      delete next[field];
      return next;
    });
  };

  const resetFieldValidation = () => {
    validation.reset();
    setServerFieldErrors({});
  };

  useEffect(() => {
    let active = true;
    fetchFoundingPromoStatus()
      .then((res) => {
        if (active && res) setPromo(res);
      })
      .catch(() => {
        // non-blocking
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!invitationToken) return;
    let active = true;
    setInviteLoading(true);
    setInviteError(null);
    fetchInvitationInfo(invitationToken)
      .then((info) => {
        if (!active) return;
        setInviteInfo(info);
        setInviteToken(invitationToken);
        setIdentifier(info.email);
        setFullName(info.fullName || '');
        setMode('signup');
        resetFieldValidation();
      })
      .catch((err: unknown) => {
        if (!active) return;
        setInviteError(
          err instanceof Error ? err.message : 'No pudimos validar la invitación.'
        );
      })
      .finally(() => {
        if (active) setInviteLoading(false);
      });
    return () => {
      active = false;
    };
  }, [invitationToken]);

  useEffect(() => {
    if (!passwordResetToken) {
      if (initialMode === 'reset') {
        setMode('reset');
        setResetInfo(null);
        setResetInfoError(
          'El link de recuperación está incompleto. Pedí uno nuevo para continuar.'
        );
      }
      return;
    }
    let active = true;
    setResetToken(passwordResetToken);
    setResetInfo(null);
    setResetInfoError(null);
    setSuccessMsg(null);
    setResetInfoLoading(true);
    fetchPasswordResetInfo(passwordResetToken)
      .then((info) => {
        if (!active) return;
        setResetInfo(info);
        setResetEmail(info.email);
        setMode('reset');
        resetFieldValidation();
      })
      .catch((err: unknown) => {
        if (!active) return;
        setResetInfo(null);
        setMode('reset');
        setResetInfoError(
          err instanceof Error ? err.message : 'No pudimos validar el link de recuperación.'
        );
      })
      .finally(() => {
        if (active) setResetInfoLoading(false);
      });
    return () => {
      active = false;
    };
  }, [passwordResetToken, initialMode]);

  const goToLogin = (options?: { presetIdentifier?: string; clearReset?: boolean }) => {
    setMode('login');
    setErrorMsg(null);
    setInviteError(null);
    setResetInfoError(null);
    setForgotSentMessage(null);
    if (options?.clearReset) {
      setResetInfo(null);
      setResetToken('');
      setPassword('');
      setConfirmPassword('');
      setShowPassword(false);
    }
    if (options?.presetIdentifier !== undefined) {
      setIdentifier(options.presetIdentifier);
    }
    resetFieldValidation();
    if (typeof window !== 'undefined' && window.location.pathname !== '/login') {
      window.history.replaceState(null, '', '/login');
      dispatchSyntheticPopState();
    }
  };

  const invitePlan: PaidSubscriptionPlanTier | null =
    inviteInfo?.intendedPlan === 'base' || inviteInfo?.intendedPlan === 'pro'
      ? inviteInfo.intendedPlan
      : null;
  const inviteCycle: SubscriptionBillingCycle | null =
    inviteInfo?.intendedCycle === 'monthly' ||
    inviteInfo?.intendedCycle === 'quarterly' ||
    inviteInfo?.intendedCycle === 'annual'
      ? inviteInfo.intendedCycle
      : null;
  const effectivePlan = invitePlan || initialPlan;
  const effectiveCycle = inviteCycle || initialCycle;
  const selectedPlanDef = effectivePlan ? getPlanDefinition(effectivePlan) : null;
  const selectedPricing =
    effectivePlan && effectiveCycle ? calculatePlanPricing(effectivePlan, effectiveCycle) : null;

  const readyToActivate = Boolean(inviteToken && inviteInfo);
  const isInviteMode = mode === 'signup';

  const handleValidateInvite = async () => {
    const token = (pastedToken || inviteToken).trim();
    if (!token) {
      setInviteError('Pegá el código de invitación que te enviamos.');
      return;
    }
    setInviteError(null);
    setErrorMsg(null);
    setInviteLoading(true);
    try {
      const info = await fetchInvitationInfo(token);
      setInviteInfo(info);
      setInviteToken(token);
      setIdentifier(info.email);
      setFullName(info.fullName || '');
      setMode('signup');
      resetFieldValidation();
      if (typeof window !== 'undefined') {
        window.history.replaceState(null, '', `/registro?invite=${encodeURIComponent(token)}`);
        // replaceState no dispara popstate; avisamos a App para que actualice
        // su clave de URL/SEO igual que con una navegación normal.
        dispatchSyntheticPopState();
      }
    } catch (err: unknown) {
      setInviteInfo(null);
      setInviteError(
        err instanceof Error ? err.message : 'No pudimos validar la invitación.'
      );
    } finally {
      setInviteLoading(false);
    }
  };

  const handleFullNameChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    const next = event.target.value;
    setFullName(next);
    setErrorMsg(null);
    const hadServerError = Boolean(serverFieldErrors.fullName);
    if (hadServerError) {
      clearServerFieldError('fullName');
      validation.showField('fullName');
    }
  };

  const handleIdentifierChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    setIdentifier(event.target.value);
    setErrorMsg(null);
  };

  const handleClinicNameChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    setClinicName(event.target.value);
    setErrorMsg(null);
  };

  const handlePasswordChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    const next = event.target.value;
    setPassword(next);
    setErrorMsg(null);
    const hadServerError = Boolean(serverFieldErrors.password);
    if (hadServerError) {
      clearServerFieldError('password');
      validation.showField('password');
    }
    // Si la confirmación ya fue completada, se revalida al cambiar la primera
    // contraseña para que el error de coincidencia aparezca o se limpie al instante.
    if (validation.visibleErrors.confirmPassword || confirmPassword.length > 0) {
      if (validateConfirmPassword(next, confirmPassword)) {
        validation.showField('confirmPassword');
      }
    }
  };

  const handleLoginPasswordChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    setPassword(event.target.value);
    setErrorMsg(null);
  };

  const handleConfirmPasswordChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    setConfirmPassword(event.target.value);
    setErrorMsg(null);
  };

  const handleResetEmailChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    setResetEmail(event.target.value);
    setErrorMsg(null);
    setForgotSentMessage(null);
  };

  const handleResetEmailBlur = () => {
    validation.handleBlur('email');
  };

  const handleIdentifierBlur = () => {
    validation.handleBlur('identifier');
  };

  const handleFullNameBlur = () => {
    validation.handleBlur('fullName');
  };

  const handlePasswordBlur = () => {
    validation.handleBlur('password');
  };

  const handleConfirmPasswordBlur = () => {
    validation.handleBlur('confirmPassword');
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setServerFieldErrors({});

    if (mode === 'signup') {
      if (!readyToActivate) {
        setErrorMsg('Necesitás una invitación válida para crear tu cuenta.');
        return;
      }
      if (!validation.validate()) return;
    } else if (!validation.validate()) {
      return;
    }

    if (mode === 'forgot') {
      setLoading(true);
      setForgotSentMessage(null);
      setSuccessMsg(null);
      try {
        const message = await requestPasswordReset(resetEmail.trim().toLowerCase());
        setForgotSentMessage(message);
      } catch (err: unknown) {
        setErrorMsg(
          err instanceof Error
            ? err.message
            : 'No pudimos enviar el link de recuperación. Intentá nuevamente.'
        );
      } finally {
        setLoading(false);
      }
      return;
    }

    if (mode === 'reset') {
      if (!resetToken || !resetInfo) {
        setErrorMsg('El link de recuperación no es válido. Pedí uno nuevo.');
        return;
      }
      setLoading(true);
      try {
        const message = await resetPasswordWithCloudflare({ token: resetToken, password });
        onPasswordResetCompleted?.();
        goToLogin({ presetIdentifier: resetInfo.email, clearReset: true });
        setResetEmail('');
        setSuccessMsg(message);
      } catch (err: unknown) {
        const msg =
          err instanceof Error ? err.message : 'No pudimos restablecer tu contraseña.';
        const normalized = msg.toLowerCase();
        if (normalized.includes('contraseña')) {
          setServerFieldErrors({ password: msg });
          validation.showField('password');
          validation.focusField('password');
        } else {
          setErrorMsg(msg);
        }
      } finally {
        setLoading(false);
      }
      return;
    }

    setLoading(true);
    try {
      if (mode === 'login') {
        await loginWithCloudflare({ identifier: identifier.trim(), password });
      } else {
        await registerWithCloudflare({
          inviteToken,
          fullName: fullName.trim(),
          clinicName: clinicName.trim() || `Consultorio ${fullName.trim()}`,
          email: inviteInfo?.email || identifier.trim(),
          password,
          intendedPlan: effectivePlan || undefined,
          intendedCycle: effectiveCycle || undefined,
        });
      }
      onAuthenticated();
    } catch (err: unknown) {
      const msg =
        err instanceof Error ? err.message : 'No se pudo completar la autenticación.';
      if (mode === 'signup') {
        const normalized = msg.toLowerCase();
        if (normalized.includes('contraseña')) {
          setServerFieldErrors({ password: msg });
          validation.showField('password');
          validation.focusField('password');
          return;
        }
        if (normalized.includes('nombre completo')) {
          setServerFieldErrors({ fullName: msg });
          validation.showField('fullName');
          validation.focusField('fullName');
          return;
        }
      }
      setErrorMsg(msg);
    } finally {
      setLoading(false);
    }
  };

  const handleDemoLogin = async () => {
    setErrorMsg(null);
    setDemoLoading(true);
    try {
      await loginDemoWithCloudflare();
      onAuthenticated();
    } catch (err: unknown) {
      const msg =
        err instanceof Error ? err.message : 'No se pudo abrir la sesión de demostración.';
      setErrorMsg(msg);
    } finally {
      setDemoLoading(false);
    }
  };

  const heading =
    mode === 'login'
      ? 'Ingresá a tu consultorio'
      : mode === 'forgot'
      ? 'Recuperá tu contraseña'
      : mode === 'reset'
      ? 'Creá una nueva contraseña'
      : readyToActivate
      ? 'Activá tu consultorio'
      : 'Tu acceso es por invitación';

  const subheading =
    mode === 'login'
      ? 'Accedé a tus historias clínicas, odontogramas, agenda y dictado por voz.'
      : mode === 'forgot'
      ? 'Ingresá el correo de tu cuenta y te enviamos un link para restablecer la contraseña.'
      : mode === 'reset'
      ? 'El link es de un solo uso y vence en 1 hora. Al guardar la nueva contraseña se cierran las sesiones abiertas.'
      : readyToActivate
      ? 'Tu invitación ya está validada. Elegí tu contraseña y terminá de crear el espacio de tu consultorio.'
      : 'Las cuentas se crean con una invitación personal. Agendá una demo y coordinamos el alta con vos.';

  return (
    <div className="min-h-dvh bg-[#EDEFEA] dark:bg-slate-950 flex flex-col justify-center px-4 py-8">
      <div className="w-full max-w-md mx-auto space-y-5">
        {onBackToLanding && (
          <button
            type="button"
            onClick={onBackToLanding}
            title="Volver a la página principal de OdontoHelper"
            className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 dark:text-slate-300 hover:text-teal-700 dark:hover:text-teal-300 transition-colors cursor-pointer"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Volver al inicio</span>
          </button>
        )}

        <div className="rounded-3xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800/80 shadow-xl p-6 sm:p-8 space-y-6">
          <div className="flex items-center justify-between gap-3">
            <OdontoHelperLogo />
          </div>

          <div className="space-y-1">
            <h1 className="text-xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
              {heading}
            </h1>
            <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
              {subheading}
            </p>
          </div>

          {isInviteMode && readyToActivate && promo && promo.slotsRemaining > 0 && (
            <div className="p-3.5 rounded-2xl bg-amber-50/85 dark:bg-amber-950/35 border border-amber-200 dark:border-amber-800/60 text-xs space-y-1">
              <div className="font-semibold text-amber-950 dark:text-amber-100 flex items-center gap-1.5">
                <Sparkles className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 shrink-0" />
                <span>
                  Promo Fundadores: 1 mes gratis para los primeros {promo.slotsTotal} usuarios
                </span>
              </div>
              <p className="text-[11px] text-amber-900/90 dark:text-amber-200/90 font-mono tabular-nums">
                Quedan {promo.slotsRemaining} de {promo.slotsTotal} cupos · Tope de{' '}
                {Math.round(promo.dailyLimitSec / 60)} min (1 hora) diaria de grabación.
              </p>
            </div>
          )}

          {isInviteMode && selectedPlanDef && (
            <div className="p-3.5 rounded-2xl bg-teal-50/70 dark:bg-teal-950/30 border border-teal-200/80 dark:border-teal-800/60 text-xs space-y-0.5">
              <div className="font-semibold text-teal-900 dark:text-teal-200 flex items-center gap-1.5">
                <Sparkles className="w-3.5 h-3.5 text-teal-600 dark:text-teal-400" />
                <span>
                  Plan seleccionado: {selectedPlanDef.name}
                  {effectiveCycle ? ` · ${getCycleDisplayLabel(effectiveCycle)}` : ''}
                </span>
              </div>
              {selectedPricing && (
                <p className="text-[11px] text-teal-800/80 dark:text-teal-300/80">
                  Luego de tu período gratuito: USD {selectedPricing.totalUsd} ({selectedPricing.months}{' '}
                  {selectedPricing.months === 1 ? 'mes' : 'meses'}).
                </p>
              )}
            </div>
          )}

          {/* Mode Toggle */}
          {(mode === 'login' || mode === 'signup') && (
          <div className="grid grid-cols-2 p-1 rounded-xl bg-slate-100 dark:bg-slate-800/80 border border-slate-200/60 dark:border-slate-700/60">
            <button
              type="button"
              onClick={() => {
                setMode('login');
                setErrorMsg(null);
                setInviteError(null);
                setSuccessMsg(null);
                setForgotSentMessage(null);
                resetFieldValidation();
              }}
              title="Cambiar a inicio de sesión con tu cuenta existente"
              className={`py-2 rounded-lg text-xs font-semibold transition-all cursor-pointer ${
                mode === 'login'
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                  : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
              }`}
            >
              Iniciar sesión
            </button>
            <button
              type="button"
              onClick={() => {
                setMode('signup');
                setErrorMsg(null);
                setInviteError(null);
                setSuccessMsg(null);
                setForgotSentMessage(null);
                resetFieldValidation();
              }}
              title="Activar una cuenta nueva usando un código de invitación"
              className={`py-2 rounded-lg text-xs font-semibold transition-all cursor-pointer ${
                mode === 'signup'
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                  : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
              }`}
            >
              Tengo una invitación
            </button>
          </div>
          )}

          {(inviteError || errorMsg) && (
            <div
              role="alert"
              className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-rose-800 dark:text-rose-200 text-xs flex items-start gap-2"
            >
              <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
              <span>{inviteError || errorMsg}</span>
            </div>
          )}

          {successMsg && mode === 'login' && (
            <div
              role="status"
              className="p-3 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-200 text-xs flex items-start gap-2"
            >
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
              <span>{successMsg}</span>
            </div>
          )}

          {mode === 'reset' && (!resetInfo || resetInfoLoading || resetInfoError) ? (
            <div className="space-y-4">
              {resetInfoLoading ? (
                <div className="p-4 rounded-2xl bg-slate-50 dark:bg-slate-950/40 border border-slate-200 dark:border-slate-800 flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300">
                  <RotateCw className="w-4 h-4 animate-spin text-teal-600 shrink-0" />
                  <span>Validando el link de recuperación...</span>
                </div>
              ) : (
                <>
                  {resetInfoError && (
                    <div
                      role="alert"
                      className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-rose-800 dark:text-rose-200 text-xs flex items-start gap-2"
                    >
                      <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                      <span>{resetInfoError}</span>
                    </div>
                  )}
                  <Button
                    type="button"
                    variant="primary"
                    size="lg"
                    fullWidth
                    onClick={() => {
                      resetFieldValidation();
                      setResetToken('');
                      setResetInfo(null);
                      setResetInfoError(null);
                      setMode('forgot');
                      setErrorMsg(null);
                    }}
                    title="Solicitar un nuevo link de recuperación de contraseña"
                  >
                    Pedir un nuevo link
                  </Button>
                </>
              )}
              <div className="text-center">
                <button
                  type="button"
                  onClick={() => goToLogin({ clearReset: true })}
                  className="text-xs font-medium text-slate-500 dark:text-slate-400 hover:text-teal-700 dark:hover:text-teal-300 transition-colors cursor-pointer"
                >
                  Volver a iniciar sesión
                </button>
              </div>
            </div>
          ) : mode === 'signup' && !readyToActivate ? (
            <div className="space-y-5">
              <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-950/40 p-4 space-y-3">
                <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                  Para cuidar los datos de cada consultorio no hay registro abierto. Coordinamos
                  una demo, conocemos tu flujo de trabajo y te enviamos una invitación para que
                  crees tu contraseña.
                </p>
                <ol className="text-xs text-slate-600 dark:text-slate-300 space-y-1.5 list-decimal list-inside">
                  <li>Agendás una demo por WhatsApp.</li>
                  <li>Revisamos tu agenda, fichas y dictado.</li>
                  <li>Recibís tu invitación personal por email.</li>
                </ol>
                <a
                  href={buildDemoWhatsappUrl()}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex w-full items-center justify-center gap-2 px-4 py-3 rounded-xl text-sm font-semibold text-white bg-teal-600 hover:bg-teal-700 transition-colors"
                >
                  <MessageCircle className="w-4 h-4" />
                  <span>Agendar demo por WhatsApp</span>
                </a>
              </div>

              <div className="space-y-2">
                <label className={labelClass}>¿Ya tenés tu código de invitación?</label>
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={pastedToken}
                    onChange={(e) => setPastedToken(e.target.value)}
                    placeholder="Pegá el código que recibiste"
                    className={inputClass}
                  />
                  <Button
                    type="button"
                    variant="subtle"
                    size="md"
                    onClick={handleValidateInvite}
                    disabled={inviteLoading}
                    title="Verificar el código de invitación ingresado"
                    icon={
                      inviteLoading ? <RotateCw className="w-4 h-4 animate-spin" /> : undefined
                    }
                  >
                    Validar
                  </Button>
                </div>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  También podés abrir directamente el link completo que te enviamos por email.
                </p>
              </div>
            </div>
          ) : (
            <form onSubmit={handleSubmit} noValidate className="space-y-4">
              {mode === 'reset' && resetInfo && (
                <div className="p-3.5 rounded-2xl bg-teal-50/70 dark:bg-teal-950/30 border border-teal-200/80 dark:border-teal-800/60 text-xs space-y-0.5">
                  <div className="font-semibold text-teal-900 dark:text-teal-200 flex items-center gap-1.5">
                    <CheckCircle2 className="w-3.5 h-3.5 text-teal-600 dark:text-teal-400 shrink-0" />
                    <span>Link validado</span>
                  </div>
                  <p className="text-[11px] text-teal-800/80 dark:text-teal-300/80 break-words">
                    Cuenta: <strong>{resetInfo.email}</strong>
                    {resetInfo.fullName ? ` · ${resetInfo.fullName}` : ''}
                  </p>
                </div>
              )}

              {mode === 'signup' && (
                <>
                  <div>
                    <label className={labelClass}>Email de la invitación</label>
                    <div className="relative">
                      <Mail className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                      <input
                        type="email"
                        readOnly
                        value={identifier}
                        className={`${inputClass} pl-9 bg-slate-100/70 dark:bg-slate-800/60 cursor-not-allowed`}
                      />
                      <CheckCircle2 className="w-4 h-4 text-teal-600 absolute right-3 top-1/2 -translate-y-1/2" />
                    </div>
                  </div>
                  <div>
                    <label htmlFor={fullNameInputId} className={labelClass}>
                      Nombre completo del profesional
                    </label>
                    <div className="relative">
                      <User className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                      <input
                        id={fullNameInputId}
                        ref={validation.registerField('fullName')}
                        type="text"
                        required
                        value={fullName}
                        onChange={handleFullNameChange}
                        onBlur={handleFullNameBlur}
                        placeholder="Dra. Valentina Silva"
                        {...validation.ariaProps('fullName')}
                        className={`${inputClass} pl-9 ${
                          fullNameError ? 'border-rose-400 dark:border-rose-600' : ''
                        }`}
                      />
                    </div>
                    <FieldError
                      id={validation.errorId('fullName')}
                      error={fullNameError}
                    />
                  </div>
                  <div>
                    <label htmlFor={clinicNameInputId} className={labelClass}>
                      Nombre del consultorio o clínica{' '}
                      <span className="font-normal text-slate-400 dark:text-slate-500">
                        (opcional)
                      </span>
                    </label>
                    <div className="relative">
                      <Stethoscope className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                      <input
                        id={clinicNameInputId}
                        type="text"
                        value={clinicName}
                        onChange={handleClinicNameChange}
                        placeholder="Consultorio Dental Pocitos"
                        className={`${inputClass} pl-9`}
                      />
                    </div>
                  </div>
                </>
              )}

              {mode === 'login' && (
                <div>
                  <label htmlFor={identifierInputId} className={labelClass}>
                    Correo o usuario
                  </label>
                  <div className="relative">
                    <Mail className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      id={identifierInputId}
                      ref={validation.registerField('identifier')}
                      type="text"
                      required
                      autoComplete="username"
                      value={identifier}
                      onChange={handleIdentifierChange}
                      onBlur={handleIdentifierBlur}
                      placeholder="correo@consultorio.com o drtest"
                      {...validation.ariaProps('identifier')}
                      className={`${inputClass} pl-9 ${
                        identifierError ? 'border-rose-400 dark:border-rose-600' : ''
                      }`}
                    />
                  </div>
                  <FieldError
                    id={validation.errorId('identifier')}
                    error={identifierError}
                  />
                </div>
              )}

              {mode === 'forgot' && (
                <>
                  <div>
                    <label htmlFor={emailInputId} className={labelClass}>
                      Correo de tu cuenta
                    </label>
                    <div className="relative">
                      <Mail className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                      <input
                        id={emailInputId}
                        ref={validation.registerField('email')}
                        type="email"
                        required
                        autoComplete="email"
                        value={resetEmail}
                        onChange={handleResetEmailChange}
                        onBlur={handleResetEmailBlur}
                        placeholder="correo@consultorio.com"
                        {...validation.ariaProps('email')}
                        className={`${inputClass} pl-9 ${
                          validation.getError('email')
                            ? 'border-rose-400 dark:border-rose-600'
                            : ''
                        }`}
                      />
                    </div>
                    <FieldError
                      id={validation.errorId('email')}
                      error={validation.getError('email')}
                    />
                  </div>
                  {forgotSentMessage && (
                    <div
                      role="status"
                      className="p-3 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-200 text-xs flex items-start gap-2"
                    >
                      <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                      <span>{forgotSentMessage}</span>
                    </div>
                  )}
                </>
              )}

              {mode !== 'forgot' && (
              <div>
                <label htmlFor={passwordInputId} className={labelClass}>
                  {mode === 'signup'
                    ? 'Creá tu contraseña'
                    : mode === 'reset'
                    ? 'Nueva contraseña'
                    : 'Contraseña'}
                </label>
                <div className="relative">
                  <Lock className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    id={passwordInputId}
                    ref={validation.registerField('password')}
                    type={showPassword ? 'text' : 'password'}
                    required
                    minLength={
                      mode === 'signup' || mode === 'reset'
                        ? SIGNUP_MIN_PASSWORD_LENGTH
                        : undefined
                    }
                    autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                    value={password}
                    onChange={
                      mode === 'login' ? handleLoginPasswordChange : handlePasswordChange
                    }
                    onBlur={handlePasswordBlur}
                    placeholder={
                      mode === 'signup' || mode === 'reset'
                        ? `Mínimo ${SIGNUP_MIN_PASSWORD_LENGTH} caracteres`
                        : 'Tu contraseña'
                    }
                    aria-invalid={Boolean(passwordError)}
                    aria-describedby={
                      mode === 'signup' || mode === 'reset'
                        ? passwordDescribedBy
                        : passwordError
                        ? validation.errorId('password')
                        : undefined
                    }
                    className={`${inputClass} pl-9 pr-10 ${
                      passwordError ? 'border-rose-400 dark:border-rose-600' : ''
                    }`}
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((prev) => !prev)}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 cursor-pointer"
                    aria-label={showPassword ? 'Ocultar contraseña' : 'Mostrar contraseña'}
                    title={showPassword ? 'Ocultar contraseña' : 'Mostrar contraseña'}
                  >
                    {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
                <FieldError id={validation.errorId('password')} error={passwordError} />
                {mode === 'login' && (
                  <div className="mt-1.5 flex justify-end">
                    <button
                      type="button"
                      onClick={() => {
                        setMode('forgot');
                        setErrorMsg(null);
                        setSuccessMsg(null);
                        setForgotSentMessage(null);
                        setResetEmail(identifier.includes('@') ? identifier.trim() : '');
                        resetFieldValidation();
                      }}
                      className="text-[11px] font-semibold text-teal-700 dark:text-teal-300 hover:underline cursor-pointer"
                      title="Recuperar el acceso a tu cuenta por email"
                    >
                      ¿Olvidaste tu contraseña?
                    </button>
                  </div>
                )}
                {(mode === 'signup' || mode === 'reset') && passwordStrength && (
                  <div id={passwordStrengthId} className="mt-2 space-y-1">
                    <div className="flex items-center justify-between gap-2 text-[11px]">
                      <span className="text-slate-500 dark:text-slate-400">
                        Fortaleza de la contraseña
                      </span>
                      <span className={`font-semibold ${passwordStrengthTextClass}`}>
                        {passwordStrength.label}
                      </span>
                    </div>
                    <div className="grid grid-cols-3 gap-1" aria-hidden="true">
                      {[0, 1, 2].map((index) => (
                        <span
                          key={index}
                          className={`h-1.5 rounded-full ${
                            index < passwordStrength.bars
                              ? passwordStrengthBarClass
                              : 'bg-slate-200 dark:bg-slate-700'
                          }`}
                        />
                      ))}
                    </div>
                    {passwordStrength.hint && (
                      <p className="text-[11px] text-rose-600 dark:text-rose-400">
                        {passwordStrength.hint}
                      </p>
                    )}
                  </div>
                )}
              </div>
              )}

              {(mode === 'signup' || mode === 'reset') && (
                <div>
                  <label htmlFor={confirmPasswordInputId} className={labelClass}>
                    {mode === 'reset' ? 'Confirmá la nueva contraseña' : 'Confirmá tu contraseña'}
                  </label>
                  <div className="relative">
                    <Lock className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      id={confirmPasswordInputId}
                      ref={validation.registerField('confirmPassword')}
                      type={showPassword ? 'text' : 'password'}
                      required
                      minLength={SIGNUP_MIN_PASSWORD_LENGTH}
                      autoComplete="new-password"
                      value={confirmPassword}
                      onChange={handleConfirmPasswordChange}
                      onBlur={handleConfirmPasswordBlur}
                      placeholder="Repetí la contraseña"
                      {...validation.ariaProps('confirmPassword')}
                      className={`${inputClass} pl-9 ${
                        confirmPasswordError ? 'border-rose-400 dark:border-rose-600' : ''
                      }`}
                    />
                  </div>
                  <FieldError
                    id={validation.errorId('confirmPassword')}
                    error={confirmPasswordError}
                  />
                </div>
              )}

              <Button
                type="submit"
                variant="primary"
                size="lg"
                fullWidth
                disabled={
                  loading ||
                  demoLoading ||
                  (mode === 'signup' &&
                    (!readyToActivate || hasSignupValidationErrors || hasServerFieldErrors))
                }
                title={
                  mode === 'login'
                    ? 'Ingresar al consultorio con tus credenciales'
                    : mode === 'forgot'
                    ? 'Enviar un link para restablecer tu contraseña'
                    : mode === 'reset'
                    ? 'Guardar la nueva contraseña y volver al inicio de sesión'
                    : !readyToActivate
                    ? 'Necesitás una invitación válida para activar tu cuenta'
                    : hasSignupValidationErrors || hasServerFieldErrors
                    ? 'Completá correctamente los campos para activar tu cuenta'
                    : 'Activar tu cuenta y crear el consultorio'
                }
                icon={loading ? <RotateCw className="w-4 h-4 animate-spin" /> : undefined}
              >
                {loading
                  ? 'Procesando...'
                  : mode === 'login'
                  ? 'Entrar al consultorio'
                  : mode === 'forgot'
                  ? 'Enviar link de recuperación'
                  : mode === 'reset'
                  ? 'Guardar nueva contraseña'
                  : 'Activar mi cuenta'}
              </Button>

              {(mode === 'forgot' || mode === 'reset') && (
                <div className="text-center">
                  <button
                    type="button"
                    onClick={() => goToLogin({ clearReset: mode === 'reset' })}
                    className="text-xs font-medium text-slate-500 dark:text-slate-400 hover:text-teal-700 dark:hover:text-teal-300 transition-colors cursor-pointer"
                  >
                    Volver a iniciar sesión
                  </button>
                </div>
              )}
            </form>
          )}

          {mode === 'login' && (
            <div className="pt-4 border-t border-slate-200/80 dark:border-slate-800/80 space-y-2.5">
              <Button
                type="button"
                variant="subtle"
                size="md"
                fullWidth
                onClick={handleDemoLogin}
                disabled={loading || demoLoading}
                title="Ingresar a una sesión de demostración con datos precargados"
                icon={
                  demoLoading ? (
                    <RotateCw className="w-4 h-4 animate-spin" />
                  ) : (
                    <Sparkles className="w-4 h-4 text-teal-600" />
                  )
                }
              >
                Explorar demo con datos de ejemplo
              </Button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
