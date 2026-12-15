import React, { useEffect, useState } from 'react';
import {
  ArrowRight,
  Calendar,
  Check,
  ChevronDown,
  FileText,
  Menu,
  Mic,
  Play,
  Share2,
  ShieldCheck,
  Wallet,
  X,
} from 'lucide-react';
import clinicOperatoryImg from '../../assets/images/clinic_operatory_hero_1795530859590.jpg';
import clinicDeskImg from '../../assets/images/clinic_consultation_desk_1795530850935.jpg';
import {
  BILLING_CYCLE_OPTIONS,
  SUBSCRIPTION_PLANS,
  calculatePlanPricing,
} from '../../core/clinic/subscriptionPlans';
import { openDemoWhatsapp } from '../../core/marketing/demoRequest';
import type { PublicMarketingRoute } from '../../core/routing/appRoutes';
import { URUGUAY_LANDING_FAQS } from '../../core/seo/seoManager';
import type { PaidSubscriptionPlanTier, SubscriptionBillingCycle } from '../../core/types';
import {
  AlternatingModuleShowcases,
  HeroMultiDeviceShowcase,
} from './SystemWalkthroughs';

interface LandingPageProps {
  activeRoute: PublicMarketingRoute;
  isAuthenticated?: boolean;
  onGoToWorkspace?: () => void;
  onNavigateMarketing: (route: PublicMarketingRoute) => void;
  onNavigateAuth: (
    mode: 'login' | 'signup',
    plan?: PaidSubscriptionPlanTier,
    cycle?: SubscriptionBillingCycle
  ) => void;
}

const ROUTE_SECTION_ID: Partial<Record<PublicMarketingRoute, string>> = {
  funciones: 'funciones',
  'dictado-por-voz': 'hero-demo',
  planes: 'planes',
  'preguntas-frecuentes': 'preguntas',
};

const ROUTE_HERO_COPY: Record<
  PublicMarketingRoute,
  { heading: string; subtitle: string; primaryCta: string }
> = {
  landing: {
    heading: 'Historia clínica, agenda y dictado por voz pensados para tu consultorio.',
    subtitle:
      'Organizá tus turnos con avisos por WhatsApp, Google y Apple Calendar, odontograma FDI y caja en pesos uruguayos o dólares, sin complicarte.',
    primaryCta: 'Agendar demo',
  },
  funciones: {
    heading: 'Todo tu consultorio conectado en una sola plataforma web y móvil.',
    subtitle:
      'Desde la agenda diaria y el odontograma interactivo hasta trabajos de laboratorio, caja en pesos o dólares y derivación privada entre colegas.',
    primaryCta: 'Agendar demo',
  },
  'dictado-por-voz': {
    heading: 'Dictá la consulta al terminar y dejá el próximo control agendado en segundos.',
    subtitle:
      'El sistema convierte tu voz en texto directo en tu computadora o celular, reconoce piezas dentarias e indicaciones y prepara el próximo turno.',
    primaryCta: 'Agendar demo',
  },
  planes: {
    heading: 'Dos planes simples: Plan Base a USD 20/mes y Plan Pro a USD 30/mes.',
    subtitle:
      'Agendá una demo y conocemos tu consultorio. Elegí Plan Base (50 h/mes) o Plan Pro (75 h/mes + soporte prioritario) y aboná en USD por transferencia bancaria en Uruguay.',
    primaryCta: 'Agendar demo',
  },
  'preguntas-frecuentes': {
    heading: 'Todo claro antes de sumar OdontoHelper a tu consultorio.',
    subtitle:
      'Conocé cómo funciona la demo, la privacidad del dictado por voz, el resguardo de tus fichas y el pago por transferencia en USD.',
    primaryCta: 'Agendar demo',
  },
};

const CLINICAL_CAPABILITIES = [
  {
    icon: Mic,
    title: 'Dictado clínico por voz',
    desc: 'Hablás al terminar de atender y la evolución queda redactada en segundos. El audio se envía solo para transcribirlo y se borra de la memoria al terminar; nunca se guarda en la nube.',
  },
  {
    icon: Calendar,
    title: 'Agenda, WhatsApp y calendarios',
    desc: 'Turnos por profesional, control en sala de espera, recordatorios por WhatsApp y sincronización con Google Calendar y Apple Calendar.',
  },
  {
    icon: FileText,
    title: 'Odontograma FDI y periodontograma',
    desc: 'Marcá caras dentarias, sondajes y sangrado, y guardá radiografías o fotos clínicas ordenadas en la línea temporal del paciente.',
  },
  {
    icon: Share2,
    title: 'Derivación segura entre colegas',
    desc: 'Compartí historia clínica y odontograma por enlace de WhatsApp con otro especialista manteniendo tus presupuestos y saldos privados.',
  },
  {
    icon: Wallet,
    title: 'Presupuestos, caja y laboratorio',
    desc: 'Operá en $ UYU o USD, registrá cobros y saldos pendientes, y seguí tus órdenes de laboratorio antes de confirmar cada cita.',
  },
  {
    icon: ShieldCheck,
    title: 'Avisos claros antes de cada vencimiento',
    desc: 'Notificaciones anticipadas dentro del sistema para que renueves con tiempo y nunca se interrumpa tu agenda diaria.',
  },
];

type DividerVariant = 'wave' | 'arch' | 'tilt';

const SectionDivider: React.FC<{
  variant: DividerVariant;
  bgClass: string;
  fillClass: string;
  flip?: boolean;
}> = ({ variant, bgClass, fillClass, flip = false }) => {
  const paths: Record<DividerVariant, { back: string; front: string; line: string }> = {
    wave: {
      back: 'M0,48 C260,12 520,76 820,44 C1060,18 1280,52 1440,30 L1440,80 L0,80 Z',
      front: 'M0,58 C300,20 580,78 900,48 C1140,26 1310,56 1440,38 L1440,80 L0,80 Z',
      line: 'M0,58 C300,20 580,78 900,48 C1140,26 1310,56 1440,38',
    },
    arch: {
      back: 'M0,62 Q720,-4 1440,56 L1440,80 L0,80 Z',
      front: 'M0,68 Q720,8 1440,64 L1440,80 L0,80 Z',
      line: 'M0,68 Q720,8 1440,64',
    },
    tilt: {
      back: 'M0,26 C380,68 980,14 1440,56 L1440,80 L0,80 Z',
      front: 'M0,36 C420,74 1020,22 1440,64 L1440,80 L0,80 Z',
      line: 'M0,36 C420,74 1020,22 1440,64',
    },
  };

  const shape = paths[variant];

  return (
    <div
      aria-hidden="true"
      className={`relative w-full overflow-hidden leading-none select-none -mt-px ${bgClass}`}
    >
      <svg
        viewBox="0 0 1440 80"
        preserveAspectRatio="none"
        className={`w-full h-10 sm:h-14 lg:h-16 block ${flip ? '-scale-x-100' : ''}`}
      >
        <path
          d={shape.back}
          className="fill-teal-500/12 dark:fill-teal-400/10"
        />
        <path d={shape.front} className={fillClass} />
        <path
          d={shape.line}
          fill="none"
          strokeWidth="1.5"
          vectorEffect="non-scaling-stroke"
          className="stroke-teal-600/20 dark:stroke-teal-400/20"
        />
      </svg>
    </div>
  );
};

export const LandingPage: React.FC<LandingPageProps> = ({
  activeRoute,
  isAuthenticated = false,
  onGoToWorkspace,
  onNavigateMarketing,
  onNavigateAuth,
}) => {
  const [selectedCycle, setSelectedCycle] = useState<SubscriptionBillingCycle>('annual');
  const [openFaqIndex, setOpenFaqIndex] = useState<number | null>(0);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const heroCopy = ROUTE_HERO_COPY[activeRoute] || ROUTE_HERO_COPY.landing;

  useEffect(() => {
    const targetId = ROUTE_SECTION_ID[activeRoute];
    if (!targetId) {
      window.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }
    const timer = window.setTimeout(() => {
      const el = document.getElementById(targetId);
      if (el) {
        el.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
    }, 60);
    return () => window.clearTimeout(timer);
  }, [activeRoute]);

  const handleNavClick = (route: PublicMarketingRoute) => {
    setMobileMenuOpen(false);
    onNavigateMarketing(route);
  };

  const handlePrimaryAction = () => {
    if (isAuthenticated && onGoToWorkspace) {
      onGoToWorkspace();
      return;
    }
    openDemoWhatsapp();
  };

  const getRouteHref = (route: PublicMarketingRoute): string =>
    route === 'landing' ? '/' : `/${route}`;

  return (
    <div className="min-h-dvh overflow-x-clip bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100">
      {/* 3-Zone Top Bar */}
      <header className="sticky top-0 z-40 h-16 bg-white/95 dark:bg-slate-950/95 backdrop-blur-md border-b border-slate-200/80 dark:border-slate-800/80">
        <div className="max-w-6xl mx-auto h-full px-4 sm:px-6 flex items-center justify-between gap-4">
          {/* Zone 1: Brand */}
          <a
            href="/"
            onClick={(e) => {
              e.preventDefault();
              handleNavClick('landing');
            }}
            className="flex items-center gap-2.5 shrink-0 text-left cursor-pointer"
          >
            <div className="w-8 h-8 rounded-xl bg-teal-600 flex items-center justify-center text-white shrink-0">
              <svg className="w-4.5 h-4.5" viewBox="0 0 32 32" fill="none" aria-hidden="true">
                <path
                  d="M16 4.5C11.2 4.5 8 7.5 8 12.2C8 16.5 9.8 19.8 10.9 24.4C11.5 26.8 12.7 27.8 13.9 27.8C15 27.8 15.5 25.4 16 23.8C16.5 25.4 17 27.8 18.1 27.8C19.3 27.8 20.5 26.8 21.1 24.4C22.2 19.8 24 16.5 24 12.2C24 7.5 20.8 4.5 16 4.5Z"
                  fill="currentColor"
                  fillOpacity="0.24"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinejoin="round"
                />
                <path
                  d="M16 9.8V16.2M12.8 13H19.2"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                />
              </svg>
            </div>
            <span className="text-base font-bold tracking-tight text-slate-900 dark:text-white whitespace-nowrap">
              OdontoHelper
            </span>
          </a>

          {/* Zone 2: Nav Links */}
          <nav aria-label="Navegación principal" className="hidden md:flex items-center gap-6">
            {[
              { id: 'dictado-por-voz' as const, label: 'Cómo funciona' },
              { id: 'funciones' as const, label: 'Módulos' },
              { id: 'planes' as const, label: 'Planes' },
              { id: 'preguntas-frecuentes' as const, label: 'Preguntas' },
            ].map((item) => (
              <a
                key={item.id}
                href={getRouteHref(item.id)}
                onClick={(e) => {
                  e.preventDefault();
                  handleNavClick(item.id);
                }}
                className={`text-xs font-semibold whitespace-nowrap transition-colors cursor-pointer ${
                  activeRoute === item.id
                    ? 'text-teal-700 dark:text-teal-300'
                    : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                {item.label}
              </a>
            ))}
          </nav>

          {/* Zone 3: Single Primary Action + Mobile Drawer */}
          <div className="flex items-center gap-2 shrink-0">
            {isAuthenticated && onGoToWorkspace ? (
              <a
                href="/inicio"
                onClick={(e) => {
                  e.preventDefault();
                  onGoToWorkspace();
                }}
                className="inline-flex items-center gap-1.5 px-3.5 sm:px-4 py-2 rounded-xl text-xs font-semibold text-white bg-teal-600 hover:bg-teal-700 transition-colors cursor-pointer whitespace-nowrap"
              >
                <span>Ir al consultorio</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </a>
            ) : (
              <>
                <a
                  href="/login"
                  onClick={(e) => {
                    e.preventDefault();
                    onNavigateAuth('login');
                  }}
                  className="hidden sm:inline-flex items-center px-3 py-2 rounded-xl text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer whitespace-nowrap"
                >
                  Iniciar sesión
                </a>
                <button
                  type="button"
                  onClick={() => openDemoWhatsapp({ planTier: 'base', billingCycle: selectedCycle })}
                  title="Solicitar una demostración personalizada por WhatsApp"
                  className="inline-flex items-center gap-1.5 px-3.5 sm:px-4 py-2 rounded-xl text-xs font-semibold text-white bg-teal-600 hover:bg-teal-700 transition-colors cursor-pointer whitespace-nowrap"
                >
                  <span>Agendar demo</span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              </>
            )}

            <button
              type="button"
              onClick={() => setMobileMenuOpen((v) => !v)}
              aria-label={mobileMenuOpen ? 'Cerrar menú' : 'Abrir menú'}
              title={mobileMenuOpen ? 'Cerrar menú de navegación' : 'Abrir menú de navegación'}
              className="md:hidden p-2 rounded-xl text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
            >
              {mobileMenuOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
            </button>
          </div>
        </div>

        {/* Mobile Drawer */}
        {mobileMenuOpen && (
          <div className="md:hidden bg-white dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 px-4 py-4 space-y-2 shadow-lg">
            {[
              { id: 'dictado-por-voz' as const, label: 'Grabación y Agenda en vivo' },
              { id: 'funciones' as const, label: 'Módulos del consultorio' },
              { id: 'planes' as const, label: 'Planes y precios' },
              { id: 'preguntas-frecuentes' as const, label: 'Preguntas frecuentes' },
            ].map((item) => (
              <a
                key={item.id}
                href={getRouteHref(item.id)}
                onClick={(e) => {
                  e.preventDefault();
                  handleNavClick(item.id);
                }}
                className="block w-full text-left px-3 py-2.5 rounded-xl text-sm font-semibold text-slate-800 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                {item.label}
              </a>
            ))}

            <div className="pt-2 border-t border-slate-200 dark:border-slate-800 flex gap-2">
              {isAuthenticated && onGoToWorkspace ? (
                <a
                  href="/inicio"
                  onClick={(e) => {
                    e.preventDefault();
                    setMobileMenuOpen(false);
                    onGoToWorkspace();
                  }}
                  className="flex-1 py-2.5 rounded-xl text-xs font-semibold bg-teal-600 text-white text-center cursor-pointer"
                >
                  Ir al consultorio
                </a>
              ) : (
                <a
                  href="/login"
                  onClick={(e) => {
                    e.preventDefault();
                    setMobileMenuOpen(false);
                    onNavigateAuth('login');
                  }}
                  className="flex-1 py-2.5 rounded-xl text-xs font-semibold border border-slate-300 dark:border-slate-700 text-slate-800 dark:text-slate-200 text-center cursor-pointer"
                >
                  Iniciar sesión
                </a>
              )}
            </div>
          </div>
        )}
      </header>

      <main>
        {/* Hero Split Section (OdontoSys crisp light cyan-white clinical framing) */}
        <section className="bg-gradient-to-b from-[#E7F4F5] via-[#F2FAFA] to-[#F6FBFB] dark:from-slate-900 dark:via-slate-900 dark:to-slate-900">
          <div className="max-w-6xl mx-auto px-4 sm:px-6 pt-10 pb-10 lg:pt-16 lg:pb-14">
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-12 items-center">
              <div className="lg:col-span-6 space-y-6">
                <p className="text-xs font-semibold text-teal-700 dark:text-teal-300 tracking-wide">
                  Software odontológico para consultorios en Uruguay
                </p>

                <h1 className="text-3xl sm:text-4xl lg:text-[42px] font-bold tracking-tight leading-[1.12] text-slate-900 dark:text-white text-balance">
                  {heroCopy.heading}
                </h1>

                <p className="text-base text-slate-600 dark:text-slate-300 leading-relaxed max-w-xl">
                  {heroCopy.subtitle}
                </p>

                <ul className="space-y-2 text-sm text-slate-700 dark:text-slate-200">
                  <li className="flex items-center gap-2.5">
                    <Check className="w-4 h-4 text-teal-600 shrink-0" />
                    <span>Agenda multiconsultorio con WhatsApp, Google Calendar y Apple Calendar</span>
                  </li>
                  <li className="flex items-center gap-2.5">
                    <Check className="w-4 h-4 text-teal-600 shrink-0" />
                    <span>Historia clínica, Odontograma FDI, caja en $ UYU o USD y laboratorio</span>
                  </li>
                  <li className="flex items-center gap-2.5">
                    <Check className="w-4 h-4 text-teal-600 shrink-0" />
                    <span>Dictado clínico por voz en segundos desde computadora o celular</span>
                  </li>
                </ul>

                <div className="flex flex-col sm:flex-row sm:items-center gap-3 pt-1">
                  <button
                    type="button"
                    onClick={handlePrimaryAction}
                    title={
                      isAuthenticated
                        ? 'Ir al panel principal de tu consultorio'
                        : 'Solicitar una demostración personalizada por WhatsApp'
                    }
                    className="inline-flex items-center justify-center gap-2 px-6 py-3.5 rounded-2xl text-sm font-semibold text-white bg-teal-600 hover:bg-teal-700 transition-colors cursor-pointer shadow-sm whitespace-nowrap shrink-0"
                  >
                    <span>
                      {isAuthenticated ? 'Entrar a mi consultorio' : heroCopy.primaryCta}
                    </span>
                    <ArrowRight className="w-4 h-4" />
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      const el = document.getElementById('funciones');
                      if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
                    }}
                    title="Desplazarse para ver los módulos del consultorio"
                    className="inline-flex items-center justify-center gap-2 px-5 py-3.5 rounded-2xl text-sm font-semibold text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 hover:border-teal-500 transition-colors cursor-pointer whitespace-nowrap shrink-0"
                  >
                    <Play className="w-3.5 h-3.5 text-teal-600 fill-current" />
                    <span>Ver cómo funciona</span>
                  </button>
                </div>

                <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                  Plan Base: USD 20/mes (12 meses) · Plan Pro: USD 30/mes (12 meses) · Demo sin cargo
                </p>
              </div>

              {/* Multi-device Preview (Desktop Browser + Mobile Dictation Frame) */}
              <div id="hero-demo" className="lg:col-span-6 scroll-mt-20">
                <HeroMultiDeviceShowcase />
              </div>
            </div>
          </div>
        </section>

        <SectionDivider
          variant="wave"
          bgClass="bg-[#F6FBFB] dark:bg-slate-900"
          fillClass="fill-white dark:fill-slate-950"
        />

        {/* Core Modules Section (Positioned directly below Hero) */}
        <section id="funciones" className="scroll-mt-20 bg-white dark:bg-slate-950">
          <div className="max-w-6xl mx-auto px-4 sm:px-6 py-12 lg:py-18 space-y-10">
            <div className="max-w-2xl space-y-2">
              <p className="text-xs font-semibold text-teal-700 dark:text-teal-300">
                Sistema completo para consultorios
              </p>
              <h2 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-white text-balance">
                Todo lo que necesitás entre consulta y recepción
              </h2>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-12 gap-5">
              {CLINICAL_CAPABILITIES.map((cap, idx) => {
                const Icon = cap.icon;
                const spanClasses = [
                  'md:col-span-7',
                  'md:col-span-5',
                  'md:col-span-5',
                  'md:col-span-7',
                  'md:col-span-6',
                  'md:col-span-6',
                ];
                const isFeaturedCard = idx === 0 || idx === 3;
                return (
                  <div
                    key={cap.title}
                    className={`${spanClasses[idx] || 'md:col-span-6'} p-6 rounded-3xl border space-y-3 transition-colors ${
                      isFeaturedCard
                        ? 'bg-[#F3FAFA] dark:bg-slate-900 border-teal-200/70 dark:border-slate-800'
                        : 'bg-[#F9FCFC] dark:bg-slate-900/70 border-slate-200/80 dark:border-slate-800'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-3">
                      <div className="w-10 h-10 rounded-2xl bg-teal-600/10 dark:bg-teal-950/60 flex items-center justify-center text-teal-700 dark:text-teal-300">
                        <Icon className="w-5 h-5" />
                      </div>
                      <span className="font-mono text-xs font-semibold text-slate-400 dark:text-slate-500 tabular-nums">
                        {String(idx + 1).padStart(2, '0')}
                      </span>
                    </div>
                    <h3 className="text-base font-bold text-slate-900 dark:text-white">
                      {cap.title}
                    </h3>
                    <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
                      {cap.desc}
                    </p>
                  </div>
                );
              })}
            </div>

            <div className="flex flex-wrap items-center gap-x-6 gap-y-2 text-xs font-semibold text-teal-700 dark:text-teal-300">
              <a
                href="/dictado-por-voz"
                onClick={(e) => {
                  e.preventDefault();
                  handleNavClick('dictado-por-voz');
                }}
                className="inline-flex items-center gap-1 hover:underline"
              >
                <span>Ver dictado clínico por voz</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </a>
              <a
                href="/planes"
                onClick={(e) => {
                  e.preventDefault();
                  handleNavClick('planes');
                }}
                className="inline-flex items-center gap-1 hover:underline"
              >
                <span>Comparar planes en USD</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </a>
              <a
                href="/preguntas-frecuentes"
                onClick={(e) => {
                  e.preventDefault();
                  handleNavClick('preguntas-frecuentes');
                }}
                className="inline-flex items-center gap-1 hover:underline"
              >
                <span>Resolver dudas frecuentes</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </a>
            </div>
          </div>
        </section>

        <SectionDivider
          variant="arch"
          bgClass="bg-white dark:bg-slate-950"
          fillClass="fill-[#EAF4F5] dark:fill-slate-900"
        />

        {/* Interactive Odontogram & Referral Showcase */}
        <section className="bg-[#EAF4F5] dark:bg-slate-900">
          <div className="max-w-6xl mx-auto px-4 sm:px-6 py-14 lg:py-20">
            <AlternatingModuleShowcases />
          </div>
        </section>

        <SectionDivider
          variant="tilt"
          bgClass="bg-[#EAF4F5] dark:bg-slate-900"
          fillClass="fill-white dark:fill-slate-950"
        />

        {/* Pricing Section */}
        <section
          id="planes"
          className="scroll-mt-20 py-14 lg:py-20 bg-white dark:bg-slate-950"
        >
          <div className="max-w-6xl mx-auto px-4 sm:px-6 space-y-10">
            <div className="flex flex-col md:flex-row md:items-end justify-between gap-6">
              <div className="max-w-2xl space-y-2">
                <p className="text-xs font-semibold text-teal-700 dark:text-teal-300">
                  Precios transparentes · Demo personalizada sin cargo
                </p>
                <h2 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-white">
                  Elegí tu plan y aboná exclusivamente en USD por transferencia
                </h2>
                <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
                  Sin pasarelas ni débitos automáticos sorpresa. Todos los planes se abonan únicamente en dólares (USD) por transferencia bancaria y te avisan antes de cada vencimiento.
                </p>
              </div>

              {/* Billing Cycle Toggle */}
              <div className="inline-flex rounded-2xl bg-[#F4F8F8] dark:bg-slate-900 p-1.5 border border-slate-200 dark:border-slate-800 self-start">
                {BILLING_CYCLE_OPTIONS.map((opt) => {
                  const active = selectedCycle === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setSelectedCycle(opt.id)}
                      title={`Ver precios para ciclo de facturación: ${opt.shortLabel}`}
                      className={`px-3.5 py-2 rounded-xl text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                        active
                          ? 'bg-teal-600 text-white'
                          : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                      }`}
                    >
                      {opt.shortLabel}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 max-w-4xl mx-auto gap-6 items-stretch">
              {SUBSCRIPTION_PLANS.map((plan) => {
                const calc = calculatePlanPricing(plan.id, selectedCycle);
                const isFeatured = Boolean(plan.highlighted);
                return (
                  <div
                    key={plan.id}
                    className={`p-6 sm:p-7 rounded-3xl flex flex-col justify-between gap-6 border ${
                      isFeatured
                        ? 'bg-[#F5FAFA] dark:bg-slate-900 border-teal-600 ring-1 ring-teal-600 shadow-md'
                        : 'bg-[#FAFDFD] dark:bg-slate-900/70 border-slate-200/90 dark:border-slate-800 shadow-xs'
                    }`}
                  >
                    <div className="space-y-5">
                      <div className="space-y-1.5">
                        <span className="text-xs font-semibold text-teal-700 dark:text-teal-300">
                          {plan.availabilityLabel}
                        </span>
                        <h3 className="text-xl font-bold text-slate-900 dark:text-white">
                          {plan.name}
                        </h3>
                        <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
                          {plan.tagline}
                        </p>
                      </div>

                      <div className="pt-4 border-t border-slate-200/70 dark:border-slate-800 space-y-1 tabular-nums">
                        <div className="flex items-baseline gap-2">
                          <span className="text-4xl font-bold font-mono tracking-tight text-slate-900 dark:text-white">
                            USD {calc.effectiveMonthlyUsd}
                          </span>
                          <span className="text-xs text-slate-500 dark:text-slate-400">
                            / mes
                          </span>
                          {calc.discountPct > 0 && (
                            <span className="text-xs line-through text-slate-400">
                              USD {calc.baseMonthlyUsd}
                            </span>
                          )}
                        </div>
                        <p className="text-xs text-slate-500 dark:text-slate-400">
                          {calc.months === 1
                            ? 'Facturación mes a mes por transferencia en USD'
                            : `Pago único de USD ${calc.totalUsd} por ${calc.months} meses (ahorrás USD ${calc.savingsUsd})`}
                        </p>
                      </div>

                      <ul className="space-y-2.5 text-sm text-slate-700 dark:text-slate-200">
                        {plan.features.map((feat) => (
                          <li key={feat} className="flex items-start gap-2.5">
                            <Check className="w-4 h-4 shrink-0 mt-0.5 text-teal-600" />
                            <span>{feat}</span>
                          </li>
                        ))}
                      </ul>
                    </div>

                    <button
                      type="button"
                      title={
                        isAuthenticated
                          ? 'Ver detalles del plan dentro de tu consultorio'
                          : `Agendar una demo para el ${plan.name}`
                      }
                      onClick={() =>
                        isAuthenticated && onGoToWorkspace
                          ? onGoToWorkspace()
                          : openDemoWhatsapp({
                              planTier: plan.id,
                              billingCycle: selectedCycle,
                            })
                      }
                      className={`w-full py-3 px-4 rounded-2xl text-sm font-semibold transition-colors cursor-pointer flex items-center justify-center gap-2 ${
                        isFeatured
                          ? 'bg-teal-600 hover:bg-teal-700 text-white'
                          : 'bg-slate-900 hover:bg-slate-800 dark:bg-slate-800 dark:hover:bg-slate-700 text-white'
                      }`}
                    >
                      <span>{isAuthenticated ? 'Ver plan en mi consultorio' : 'Agendar demo'}</span>
                      <ArrowRight className="w-4 h-4" />
                    </button>
                  </div>
                );
              })}
            </div>
          </div>
        </section>

        <SectionDivider
          variant="wave"
          bgClass="bg-white dark:bg-slate-950"
          fillClass="fill-[#EDF5F6] dark:fill-slate-900"
          flip
        />

        {/* Visual Gallery Section */}
        <section className="bg-[#EDF5F6] dark:bg-slate-900 py-14 lg:py-20">
          <div className="max-w-6xl mx-auto px-4 sm:px-6 space-y-10">
            <div className="max-w-2xl space-y-2.5">
              <p className="text-xs font-semibold text-teal-700 dark:text-teal-300">
                Hecho para odontólogos en Uruguay
              </p>
              <h2 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-white text-balance">
                Pensado para el ritmo entre el sillón y el escritorio
              </h2>
              <p className="text-sm sm:text-base text-slate-600 dark:text-slate-300 leading-relaxed">
                Adaptado a consultorios individuales y clínicas multidisciplinarias de Montevideo e interior, con historia clínica, agenda y caja en un mismo lugar.
              </p>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
              <div className="lg:col-span-7 aspect-[16/9] rounded-3xl overflow-hidden bg-gradient-to-br from-teal-50 to-slate-100 dark:from-slate-800 dark:to-slate-950 border border-slate-200/80 dark:border-slate-800 shadow-sm">
                <img
                  src={clinicOperatoryImg}
                  alt="Sillón odontológico y box clínico luminoso en consultorio moderno de Uruguay"
                  width={1200}
                  height={675}
                  loading="lazy"
                  decoding="async"
                  referrerPolicy="no-referrer"
                  className="w-full h-full object-cover"
                />
              </div>

              <div className="lg:col-span-5 aspect-[16/9] lg:aspect-auto rounded-3xl overflow-hidden bg-gradient-to-br from-slate-100 to-teal-50 dark:from-slate-800 dark:to-slate-950 border border-slate-200/80 dark:border-slate-800 shadow-sm">
                <img
                  src={clinicDeskImg}
                  alt="Escritorio de consulta odontológica con vista al sillón clínico"
                  width={960}
                  height={540}
                  loading="lazy"
                  decoding="async"
                  referrerPolicy="no-referrer"
                  className="w-full h-full object-cover"
                />
              </div>
            </div>
          </div>
        </section>

        <SectionDivider
          variant="arch"
          bgClass="bg-[#EDF5F6] dark:bg-slate-900"
          fillClass="fill-white dark:fill-slate-950"
        />

        {/* FAQ Section */}
        <section
          id="preguntas"
          className="scroll-mt-20 py-14 lg:py-20 bg-white dark:bg-slate-950"
        >
          <div className="max-w-4xl mx-auto px-4 sm:px-6 space-y-8">
            <div className="space-y-2">
              <p className="text-xs font-semibold text-teal-700 dark:text-teal-300">
                Preguntas frecuentes
              </p>
              <h2 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-white">
                Dudas comunes antes de empezar
              </h2>
            </div>

            <div className="space-y-3">
              {URUGUAY_LANDING_FAQS.map((faq, idx) => {
                const isOpen = openFaqIndex === idx;
                return (
                  <div
                    key={faq.question}
                    className="rounded-2xl bg-[#F8FCFC] dark:bg-slate-900 border border-slate-200/90 dark:border-slate-800 overflow-hidden"
                  >
                    <button
                      type="button"
                      aria-expanded={isOpen}
                      title={isOpen ? 'Ocultar respuesta' : 'Ver respuesta a esta pregunta'}
                      onClick={() => setOpenFaqIndex(isOpen ? null : idx)}
                      className="w-full px-5 py-4 flex items-center justify-between gap-4 text-left cursor-pointer"
                    >
                      <span className="text-sm font-bold text-slate-900 dark:text-white">
                        {faq.question}
                      </span>
                      <ChevronDown
                        className={`w-4 h-4 text-slate-500 shrink-0 transition-transform ${
                          isOpen ? 'rotate-180' : ''
                        }`}
                      />
                    </button>
                    {isOpen && (
                      <div className="px-5 pb-4 text-sm text-slate-600 dark:text-slate-300 leading-relaxed border-t border-slate-100 dark:border-slate-800 pt-3">
                        {faq.answer}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>

            {/* Bottom Call to Action */}
            <div className="p-6 sm:p-8 rounded-3xl bg-[#0D2B2D] text-white flex flex-col sm:flex-row sm:items-center justify-between gap-6">
              <div className="space-y-1.5">
                <h3 className="text-xl font-bold tracking-tight">
                  Conocé OdontoHelper en una demo de tu consultorio
                </h3>
                <p className="text-sm text-teal-100/80">
                  Coordinamos un horario, revisamos tu agenda y tus fichas, y te acompañamos en el alta.
                </p>
              </div>
              <button
                type="button"
                onClick={handlePrimaryAction}
                title={
                  isAuthenticated
                    ? 'Ir a tu consultorio en OdontoHelper'
                    : 'Solicitar una demo de OdontoHelper por WhatsApp'
                }
                className="inline-flex items-center justify-center gap-2 px-5 py-3 rounded-2xl text-sm font-semibold bg-teal-500 hover:bg-teal-400 text-slate-950 transition-colors shrink-0 cursor-pointer"
              >
                <span>{isAuthenticated ? 'Ir a mi consultorio' : 'Agendar demo'}</span>
                <ArrowRight className="w-4 h-4" />
              </button>
            </div>
          </div>
        </section>

        <SectionDivider
          variant="tilt"
          bgClass="bg-white dark:bg-slate-950"
          fillClass="fill-[#F1F6F6] dark:fill-slate-900"
        />
      </main>

      {/* Structured Quiet Footer */}
      <footer className="bg-[#F1F6F6] dark:bg-slate-900">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 pt-14 pb-10 space-y-10">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-12 gap-8 lg:gap-10">
            {/* Brand & Position */}
            <div className="sm:col-span-2 lg:col-span-5 space-y-4">
              <a
                href="/"
                onClick={(e) => {
                  e.preventDefault();
                  handleNavClick('landing');
                }}
                className="inline-flex items-center gap-2.5 text-left cursor-pointer"
              >
                <div className="w-8 h-8 rounded-xl bg-teal-600 flex items-center justify-center text-white shrink-0">
                  <svg className="w-4.5 h-4.5" viewBox="0 0 32 32" fill="none" aria-hidden="true">
                    <path
                      d="M16 4.5C11.2 4.5 8 7.5 8 12.2C8 16.5 9.8 19.8 10.9 24.4C11.5 26.8 12.7 27.8 13.9 27.8C15 27.8 15.5 25.4 16 23.8C16.5 25.4 17 27.8 18.1 27.8C19.3 27.8 20.5 26.8 21.1 24.4C22.2 19.8 24 16.5 24 12.2C24 7.5 20.8 4.5 16 4.5Z"
                      fill="currentColor"
                      fillOpacity="0.24"
                      stroke="currentColor"
                      strokeWidth="2"
                      strokeLinejoin="round"
                    />
                    <path
                      d="M16 9.8V16.2M12.8 13H19.2"
                      stroke="currentColor"
                      strokeWidth="2"
                      strokeLinecap="round"
                    />
                  </svg>
                </div>
                <span className="text-base font-bold tracking-tight text-slate-900 dark:text-white whitespace-nowrap">
                  OdontoHelper
                </span>
              </a>

              <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-300 leading-relaxed max-w-sm">
                Historia clínica digital, odontograma FDI, agenda con avisos y dictado por voz pensados para consultorios odontológicos en Uruguay.
              </p>

              <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-500 dark:text-slate-400">
                <span>Uruguay</span>
                <span aria-hidden="true">·</span>
                <span>Operación en $ UYU o USD</span>
                <span aria-hidden="true">·</span>
                <span>Demo personalizada sin cargo</span>
              </div>
            </div>

            {/* Product Links */}
            <div className="lg:col-span-2 space-y-3">
              <h3 className="text-xs font-semibold text-slate-900 dark:text-white">
                Plataforma
              </h3>
              <ul className="space-y-2.5 text-xs text-slate-600 dark:text-slate-300">
                <li>
                  <a
                    href="/dictado-por-voz"
                    onClick={(e) => {
                      e.preventDefault();
                      handleNavClick('dictado-por-voz');
                    }}
                    className="hover:text-teal-700 dark:hover:text-teal-300 transition-colors whitespace-nowrap"
                  >
                    Cómo funciona
                  </a>
                </li>
                <li>
                  <a
                    href="/funciones"
                    onClick={(e) => {
                      e.preventDefault();
                      handleNavClick('funciones');
                    }}
                    className="hover:text-teal-700 dark:hover:text-teal-300 transition-colors whitespace-nowrap"
                  >
                    Módulos clínicos
                  </a>
                </li>
                <li>
                  <a
                    href="/planes"
                    onClick={(e) => {
                      e.preventDefault();
                      handleNavClick('planes');
                    }}
                    className="hover:text-teal-700 dark:hover:text-teal-300 transition-colors whitespace-nowrap"
                  >
                    Planes y precios
                  </a>
                </li>
                <li>
                  <a
                    href="/preguntas-frecuentes"
                    onClick={(e) => {
                      e.preventDefault();
                      handleNavClick('preguntas-frecuentes');
                    }}
                    className="hover:text-teal-700 dark:hover:text-teal-300 transition-colors whitespace-nowrap"
                  >
                    Preguntas frecuentes
                  </a>
                </li>
              </ul>
            </div>

            {/* Account & Legal */}
            <div className="lg:col-span-2 space-y-3">
              <h3 className="text-xs font-semibold text-slate-900 dark:text-white">
                Consultorio
              </h3>
              <ul className="space-y-2.5 text-xs text-slate-600 dark:text-slate-300">
                <li>
                  <a
                    href={isAuthenticated ? '/inicio' : '/login'}
                    onClick={(e) => {
                      e.preventDefault();
                      if (isAuthenticated && onGoToWorkspace) {
                        onGoToWorkspace();
                      } else {
                        onNavigateAuth('login');
                      }
                    }}
                    className="hover:text-teal-700 dark:hover:text-teal-300 transition-colors whitespace-nowrap"
                  >
                    {isAuthenticated ? 'Ir al consultorio' : 'Ingresar'}
                  </a>
                </li>
                <li>
                  <button
                    type="button"
                    onClick={handlePrimaryAction}
                    title={
                      isAuthenticated
                        ? 'Ir al panel principal del consultorio'
                        : 'Agendar una demostración por WhatsApp'
                    }
                    className="hover:text-teal-700 dark:hover:text-teal-300 transition-colors whitespace-nowrap cursor-pointer"
                  >
                    {isAuthenticated ? 'Panel principal' : 'Agendar demo'}
                  </button>
                </li>
                <li>
                  <a
                    href="/privacidad"
                    className="hover:text-teal-700 dark:hover:text-teal-300 transition-colors whitespace-nowrap"
                  >
                    Privacidad y Términos
                  </a>
                </li>
              </ul>
            </div>

            {/* Payments & Trial Action */}
            <div className="sm:col-span-2 lg:col-span-3 space-y-3">
              <h3 className="text-xs font-semibold text-slate-900 dark:text-white">
                Suscripción por transferencia
              </h3>
              <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                Abono mensual, semestral o anual en USD sin débito automático.
              </p>
              <div className="pt-1">
                <a
                  href="/planes"
                  onClick={(e) => {
                    e.preventDefault();
                    handleNavClick('planes');
                  }}
                  className="inline-flex items-center gap-1.5 text-xs font-semibold text-teal-700 dark:text-teal-300 hover:underline whitespace-nowrap"
                >
                  <span>Comparar planes en USD</span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </a>
              </div>
            </div>
          </div>

          <div className="pt-6 border-t border-slate-200/80 dark:border-slate-800/80 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 text-xs text-slate-500 dark:text-slate-400">
            <p className="tabular-nums">
              © {new Date().getFullYear()} OdontoHelper Uruguay · Software odontológico e historia clínica digital
            </p>
            <div className="flex items-center gap-4">
              <a
                href="/privacidad"
                className="hover:text-slate-900 dark:hover:text-white transition-colors whitespace-nowrap"
              >
                Política de privacidad y Términos de uso
              </a>
            </div>
          </div>
        </div>
      </footer>
    </div>
  );
};
