import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  Eye,
  EyeOff,
  Lock,
  Mail,
  RotateCw,
  ShieldCheck,
  Sparkles,
  Stethoscope,
  User,
} from 'lucide-react';
import {
  fetchFoundingPromoStatus,
  loginDemoWithCloudflare,
  loginWithCloudflare,
  registerWithCloudflare,
} from '../adapters/cloudflare/CloudflareClient';
import { TEST_AUTH_PASSWORD, TEST_AUTH_USERNAME } from '../core/auth/testAuth';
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
  onBackToLanding?: () => void;
}

export const CloudflareAuthView: React.FC<CloudflareAuthViewProps> = ({
  onAuthenticated,
  initialMode = 'login',
  initialPlan = null,
  initialCycle = null,
  onBackToLanding,
}) => {
  const [mode, setMode] = useState<'login' | 'signup'>(initialMode);
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [fullName, setFullName] = useState('');
  const [clinicName, setClinicName] = useState('');
  const [loading, setLoading] = useState(false);
  const [demoLoading, setDemoLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [promo, setPromo] = useState<FoundingPromoStatus | null>(null);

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

  const hasFoundingPromo = Boolean(promo && promo.slotsRemaining > 0);
  const selectedPlanDef = initialPlan ? getPlanDefinition(initialPlan) : null;
  const selectedPricing =
    initialPlan && initialCycle ? calculatePlanPricing(initialPlan, initialCycle) : null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setLoading(true);
    try {
      if (mode === 'login') {
        await loginWithCloudflare({ identifier: identifier.trim(), password });
      } else {
        await registerWithCloudflare({
          fullName: fullName.trim() || 'Odontólogo Titular',
          clinicName: clinicName.trim() || 'Consultorio Odontológico',
          email: identifier.trim(),
          password,
          intendedPlan: initialPlan || undefined,
          intendedCycle: initialCycle || undefined,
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

  return (
    <div className="min-h-dvh bg-[#EDEFEA] dark:bg-slate-950 flex flex-col justify-center px-4 py-8">
      <div className="w-full max-w-md mx-auto space-y-5">
        {onBackToLanding && (
          <button
            type="button"
            onClick={onBackToLanding}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 dark:text-slate-300 hover:text-teal-700 dark:hover:text-teal-300 transition-colors cursor-pointer"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Volver al inicio</span>
          </button>
        )}

        <div className="rounded-3xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800/80 shadow-xl p-6 sm:p-8 space-y-6">
          <div className="flex items-center justify-between gap-3">
            <OdontoHelperLogo />
            <span className="inline-flex items-center gap-1 text-[11px] font-medium text-teal-700 dark:text-teal-300">
              <ShieldCheck className="w-3.5 h-3.5" />
              <span>Cloudflare D1</span>
            </span>
          </div>

          <div className="space-y-1">
            <h1 className="text-xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
              {mode === 'login'
                ? 'Ingresá a tu consultorio'
                : hasFoundingPromo
                ? 'Creá tu consultorio (1 mes gratis Fundadores)'
                : 'Creá tu consultorio (7 días gratis)'}
            </h1>
            <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
              {mode === 'login'
                ? 'Accedé a tus historias clínicas, odontogramas, agenda y dictado por voz con Groq.'
                : hasFoundingPromo
                ? 'Los primeros 5 usuarios registrados obtienen 1 mes completo gratis con tope de 1 hora diaria de grabación.'
                : 'Empezá tu prueba gratuita de 7 días sin tarjeta. Tu espacio multi-dispositivo queda listo al instante.'}
            </p>
          </div>

          {mode === 'signup' && promo && promo.slotsRemaining > 0 && (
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

          {selectedPlanDef && (
            <div className="p-3.5 rounded-2xl bg-teal-50/70 dark:bg-teal-950/30 border border-teal-200/80 dark:border-teal-800/60 text-xs space-y-0.5">
              <div className="font-semibold text-teal-900 dark:text-teal-200 flex items-center gap-1.5">
                <Sparkles className="w-3.5 h-3.5 text-teal-600 dark:text-teal-400" />
                <span>
                  Plan seleccionado: {selectedPlanDef.name}
                  {initialCycle ? ` · ${getCycleDisplayLabel(initialCycle)}` : ''}
                </span>
              </div>
              {selectedPricing && (
                <p className="text-[11px] text-teal-800/80 dark:text-teal-300/80">
                  Luego de tu período gratuito: USD {selectedPricing.totalUsd} ({selectedPricing.months} {selectedPricing.months === 1 ? 'mes' : 'meses'}).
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
              }}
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
              }}
              className={`py-2 rounded-lg text-xs font-semibold transition-all cursor-pointer ${
                mode === 'signup'
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                  : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
              }`}
            >
              Crear cuenta gratis
            </button>
          </div>

          {errorMsg && (
            <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-rose-800 dark:text-rose-200 text-xs flex items-start gap-2">
              <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
              <span>{errorMsg}</span>
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-4">
            {mode === 'signup' && (
              <>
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

            <div>
              <label className={labelClass}>
                {mode === 'login' ? 'Correo o usuario' : 'Correo electrónico'}
              </label>
              <div className="relative">
                <Mail className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type={mode === 'signup' ? 'email' : 'text'}
                  required
                  autoComplete={mode === 'login' ? 'username' : 'email'}
                  value={identifier}
                  onChange={(e) => setIdentifier(e.target.value)}
                  placeholder={mode === 'login' ? 'correo@consultorio.com o drtest' : 'correo@consultorio.com'}
                  className={`${inputClass} pl-9`}
                />
              </div>
            </div>

            <div>
              <label className={labelClass}>Contraseña</label>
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
                >
                  {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            <Button
              type="submit"
              variant="primary"
              size="lg"
              fullWidth
              disabled={loading || demoLoading}
              icon={loading ? <RotateCw className="w-4 h-4 animate-spin" /> : undefined}
            >
              {loading
                ? 'Ingresando...'
                : mode === 'login'
                ? 'Entrar al consultorio'
                : hasFoundingPromo
                ? 'Activar 1 mes gratis (Promo Fundadores)'
                : 'Comenzar prueba de 7 días gratis'}
            </Button>
          </form>

          <div className="pt-4 border-t border-slate-200/80 dark:border-slate-800/80 space-y-2.5">
            <Button
              type="button"
              variant="subtle"
              size="md"
              fullWidth
              onClick={handleDemoLogin}
              disabled={loading || demoLoading}
              icon={demoLoading ? <RotateCw className="w-4 h-4 animate-spin" /> : <Sparkles className="w-4 h-4 text-teal-600" />}
            >
              Probar demo con 2 pacientes y 1 proveedor ({TEST_AUTH_USERNAME} / {TEST_AUTH_PASSWORD})
            </Button>
            <p className="text-[11px] text-center text-slate-400 dark:text-slate-500">
              Cada consultorio cuenta con aislamiento multitenant en Cloudflare D1 y transcripción con Groq.
            </p>
          </div>
        </div>
      </div>
    </div>
  );
};
