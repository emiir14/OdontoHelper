import React, { useEffect, useState } from 'react';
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
  loginDemoWithCloudflare,
  loginWithCloudflare,
  registerWithCloudflare,
} from '../adapters/cloudflare/CloudflareClient';
import type { InvitationInfo } from '../adapters/cloudflare/CloudflareClient';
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
import { inputClass, labelClass } from './ui/uiClasses';

interface CloudflareAuthViewProps {
  onAuthenticated: () => void;
  initialMode?: 'login' | 'signup';
  initialPlan?: PaidSubscriptionPlanTier | null;
  initialCycle?: SubscriptionBillingCycle | null;
  invitationToken?: string | null;
  onBackToLanding?: () => void;
}

export const CloudflareAuthView: React.FC<CloudflareAuthViewProps> = ({
  onAuthenticated,
  initialMode = 'login',
  initialPlan = null,
  initialCycle = null,
  invitationToken = null,
  onBackToLanding,
}) => {
  const [mode, setMode] = useState<'login' | 'signup'>(initialMode);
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

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setLoading(true);
    try {
      if (mode === 'login') {
        await loginWithCloudflare({ identifier: identifier.trim(), password });
      } else {
        if (!readyToActivate) {
          setErrorMsg('Necesitás una invitación válida para crear tu cuenta.');
          return;
        }
        if (password !== confirmPassword) {
          setErrorMsg('La contraseña y su confirmación no coinciden.');
          return;
        }
        await registerWithCloudflare({
          inviteToken,
          fullName: fullName.trim() || inviteInfo?.fullName || 'Odontólogo Titular',
          clinicName: clinicName.trim() || 'Consultorio Odontológico',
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

  const heading = mode === 'login'
    ? 'Ingresá a tu consultorio'
    : readyToActivate
    ? 'Activá tu consultorio'
    : 'Tu acceso es por invitación';

  const subheading = mode === 'login'
    ? 'Accedé a tus historias clínicas, odontogramas, agenda y dictado por voz.'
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
          <div className="grid grid-cols-2 p-1 rounded-xl bg-slate-100 dark:bg-slate-800/80 border border-slate-200/60 dark:border-slate-700/60">
            <button
              type="button"
              onClick={() => {
                setMode('login');
                setErrorMsg(null);
                setInviteError(null);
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

          {(inviteError || errorMsg) && (
            <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-rose-800 dark:text-rose-200 text-xs flex items-start gap-2">
              <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
              <span>{inviteError || errorMsg}</span>
            </div>
          )}

          {mode === 'signup' && !readyToActivate ? (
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
            <form onSubmit={handleSubmit} className="space-y-4">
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
                    <label className={labelClass}>Nombre completo del profesional</label>
                    <div className="relative">
                      <User className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                      <input
                        type="text"
                        required
                        value={fullName}
                        onChange={(e) => setFullName(e.target.value)}
                        placeholder="Dra. Valentina Silva"
                        className={`${inputClass} pl-9`}
                      />
                    </div>
                  </div>
                  <div>
                    <label className={labelClass}>Nombre del consultorio o clínica</label>
                    <div className="relative">
                      <Stethoscope className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                      <input
                        type="text"
                        required
                        value={clinicName}
                        onChange={(e) => setClinicName(e.target.value)}
                        placeholder="Consultorio Dental Pocitos"
                        className={`${inputClass} pl-9`}
                      />
                    </div>
                  </div>
                </>
              )}

              {mode === 'login' && (
                <div>
                  <label className={labelClass}>Correo o usuario</label>
                  <div className="relative">
                    <Mail className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      required
                      autoComplete="username"
                      value={identifier}
                      onChange={(e) => setIdentifier(e.target.value)}
                      placeholder="correo@consultorio.com o drtest"
                      className={`${inputClass} pl-9`}
                    />
                  </div>
                </div>
              )}

              <div>
                <label className={labelClass}>
                  {mode === 'signup' ? 'Creá tu contraseña' : 'Contraseña'}
                </label>
                <div className="relative">
                  <Lock className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type={showPassword ? 'text' : 'password'}
                    required
                    minLength={mode === 'signup' ? 6 : 1}
                    autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder={mode === 'signup' ? 'Mínimo 6 caracteres' : 'Tu contraseña'}
                    className={`${inputClass} pl-9 pr-10`}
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
              </div>

              {mode === 'signup' && (
                <div>
                  <label className={labelClass}>Confirmá tu contraseña</label>
                  <div className="relative">
                    <Lock className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type={showPassword ? 'text' : 'password'}
                      required
                      minLength={6}
                      autoComplete="new-password"
                      value={confirmPassword}
                      onChange={(e) => setConfirmPassword(e.target.value)}
                      placeholder="Repetí la contraseña"
                      className={`${inputClass} pl-9`}
                    />
                  </div>
                </div>
              )}

              <Button
                type="submit"
                variant="primary"
                size="lg"
                fullWidth
                disabled={loading || demoLoading || (mode === 'signup' && !readyToActivate)}
                title={mode === 'login' ? 'Ingresar al consultorio con tus credenciales' : 'Activar tu cuenta y crear el consultorio'}
                icon={loading ? <RotateCw className="w-4 h-4 animate-spin" /> : undefined}
              >
                {loading
                  ? 'Procesando...'
                  : mode === 'login'
                  ? 'Entrar al consultorio'
                  : 'Activar mi cuenta'}
              </Button>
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
