import {
  PaidSubscriptionPlanTier,
  SubscriptionAlertLevel,
  SubscriptionBillingCycle,
  SubscriptionPlanTier,
  WorkspaceSubscription,
} from '../types';

export const FREE_TRIAL_DAYS = 7;
export const FOUNDING_PROMO_MAX_SLOTS = 5;
export const FOUNDING_PROMO_FREE_DAYS = 30;
export const FOUNDING_PROMO_DAILY_RECORDING_SEC = 3600;
export const PRO_PLAN_MONTHLY_RECORDING_HOURS = 50;
export const EXTRA_PLAN_MONTHLY_RECORDING_HOURS = 75;
export const MEGA_PLAN_MONTHLY_RECORDING_HOURS = 200;
export const PRO_PLAN_MONTHLY_RECORDING_SEC = PRO_PLAN_MONTHLY_RECORDING_HOURS * 3600;
export const EXTRA_PLAN_MONTHLY_RECORDING_SEC = EXTRA_PLAN_MONTHLY_RECORDING_HOURS * 3600;
export const MEGA_PLAN_MONTHLY_RECORDING_SEC = MEGA_PLAN_MONTHLY_RECORDING_HOURS * 3600;
export const DAY_MS = 24 * 60 * 60 * 1000;
export const EXPIRATION_WARNING_DAYS = 5;
export const EXPIRATION_CRITICAL_DAYS = 1;

export function getMonthlyRecordingLimitSecForPlan(tier: SubscriptionPlanTier): number | null {
  switch (tier) {
    case 'base':
      return PRO_PLAN_MONTHLY_RECORDING_SEC;
    case 'extra':
      return EXTRA_PLAN_MONTHLY_RECORDING_SEC;
    case 'mega':
      return MEGA_PLAN_MONTHLY_RECORDING_SEC;
    case 'trial':
    default:
      return null;
  }
}

export interface BillingCycleOption {
  id: SubscriptionBillingCycle;
  label: string;
  shortLabel: string;
  months: number;
  discountPct: number;
  badgeText?: string;
}

export const BILLING_CYCLE_OPTIONS: BillingCycleOption[] = [
  {
    id: 'monthly',
    label: 'Mes a mes',
    shortLabel: 'Mes a mes',
    months: 1,
    discountPct: 0,
  },
  {
    id: 'quarterly',
    label: '4 meses',
    shortLabel: '4 meses (-17%)',
    months: 4,
    discountPct: 17,
    badgeText: '17% OFF',
  },
  {
    id: 'annual',
    label: '12 meses',
    shortLabel: '12 meses (-33%)',
    months: 12,
    discountPct: 33,
    badgeText: '33% OFF',
  },
];

export interface SubscriptionPlanDefinition {
  id: PaidSubscriptionPlanTier;
  name: string;
  tagline: string;
  monthlyUsd: number;
  cycleMonthlyUsd?: Partial<Record<SubscriptionBillingCycle, number>>;
  monthlyRecordingHours: number;
  highlighted?: boolean;
  available: boolean;
  availabilityLabel: string;
  cloudAudioStorage: boolean;
  cloudAudioProcessing: boolean;
  features: string[];
}

export const SUBSCRIPTION_PLANS: SubscriptionPlanDefinition[] = [
  {
    id: 'base',
    name: 'Plan Profesional',
    tagline: 'Todo tu consultorio organizado con historia clínica, agenda, caja y 50 horas mensuales de dictado por voz.',
    monthlyUsd: 30,
    cycleMonthlyUsd: {
      monthly: 30,
      quarterly: 25,
      annual: 20,
    },
    monthlyRecordingHours: PRO_PLAN_MONTHLY_RECORDING_HOURS,
    highlighted: true,
    available: true,
    availabilityLabel: '50 horas/mes de grabación · 7 días gratis',
    cloudAudioStorage: false,
    cloudAudioProcessing: true,
    features: [
      'Hasta 50 horas por mes de grabación y dictado clínico por voz',
      'Historias clínicas completas, odontograma FDI y periodontograma accesibles desde cualquier dispositivo',
      'Audio temporal solo durante la consulta para transcribir: no queda guardado en el equipo ni archivado en servidores',
      'Agenda ordenada con avisos por WhatsApp, Google Calendar y Apple Calendar',
      'Presupuestos con arancel propio, caja en pesos o dólares y derivación entre colegas (10% hasta USD 100)',
      'Subí radiografías o fotos clínicas, generá reportes en CSV/PDF y descargá un respaldo completo en un clic (fichas, evoluciones y caja para vos o tu contador)',
    ],
  },
  {
    id: 'extra',
    name: 'Plan Extra',
    tagline: '50% más horas de dictado mensual y acompañamiento prioritario para consultorios con agenda completa: 75 horas al mes.',
    monthlyUsd: 42,
    cycleMonthlyUsd: {
      monthly: 42,
      quarterly: 35,
      annual: 28,
    },
    monthlyRecordingHours: EXTRA_PLAN_MONTHLY_RECORDING_HOURS,
    available: true,
    availabilityLabel: '75 horas/mes de grabación · +50% capacidad',
    cloudAudioStorage: false,
    cloudAudioProcessing: true,
    features: [
      'Hasta 75 horas por mes de grabación y dictado por voz (+25 horas extra frente al Plan Profesional)',
      'Ideal para doble turno, cirugías o agendas completas que dictan toda la jornada',
      'Puesta a punto asistida por WhatsApp: te ayudamos a cargar tu arancel de tratamientos y glosario dental',
      'Soporte prioritario directo el mismo día para dudas operativas de tu consultorio',
      'Misma velocidad y precisión de dictado en cada consulta, sin audios guardados en el dispositivo',
      'Todas las herramientas clínicas, agenda, presupuestos, caja y respaldo completo del Plan Profesional',
    ],
  },
  {
    id: 'mega',
    name: 'Mega Plan',
    tagline: 'Capacidad compartida de 200 h/mes para clínicas con varios sillones y odontólogos trabajando en paralelo, en preparación.',
    monthlyUsd: 78,
    cycleMonthlyUsd: {
      monthly: 78,
      quarterly: 65,
      annual: 52,
    },
    monthlyRecordingHours: MEGA_PLAN_MONTHLY_RECORDING_HOURS,
    available: false,
    availabilityLabel: 'No disponible por el momento',
    cloudAudioStorage: false,
    cloudAudioProcessing: true,
    features: [
      'Hasta 200 horas por mes de grabación compartidas entre sillones y profesionales',
      'Agenda y liquidación de honorarios segmentada por cada odontólogo del equipo',
      'Control de actividad por integrante y reportes consolidados de toda la clínica',
      'Todo lo incluido en el Plan Extra con atención prioritaria para todo el equipo',
    ],
  },
];

export interface CalculatedPlanPricing {
  tier: PaidSubscriptionPlanTier;
  cycle: SubscriptionBillingCycle;
  months: number;
  discountPct: number;
  baseMonthlyUsd: number;
  effectiveMonthlyUsd: number;
  totalUsd: number;
  savingsUsd: number;
}

export function getPlanDefinition(tier: SubscriptionPlanTier): SubscriptionPlanDefinition {
  if (tier === 'trial') {
    return SUBSCRIPTION_PLANS[0];
  }
  return SUBSCRIPTION_PLANS.find((p) => p.id === tier) || SUBSCRIPTION_PLANS[0];
}

export function getBillingCycleOption(cycle: SubscriptionBillingCycle): BillingCycleOption {
  return BILLING_CYCLE_OPTIONS.find((c) => c.id === cycle) || BILLING_CYCLE_OPTIONS[0];
}

export function calculatePlanPricing(
  tier: PaidSubscriptionPlanTier,
  cycle: SubscriptionBillingCycle
): CalculatedPlanPricing {
  const plan = getPlanDefinition(tier);
  const opt = getBillingCycleOption(cycle);
  const fullTotal = plan.monthlyUsd * opt.months;
  const explicitMonthly = plan.cycleMonthlyUsd?.[cycle];
  const effectiveMonthlyUsd =
    typeof explicitMonthly === 'number'
      ? explicitMonthly
      : Math.round(plan.monthlyUsd * (1 - opt.discountPct / 100) * 100) / 100;
  const totalUsd = Math.round(effectiveMonthlyUsd * opt.months);
  const savingsUsd = Math.max(0, fullTotal - totalUsd);
  const discountPct =
    fullTotal > 0 ? Math.round((savingsUsd / fullTotal) * 100) : opt.discountPct;
  return {
    tier,
    cycle,
    months: opt.months,
    discountPct,
    baseMonthlyUsd: plan.monthlyUsd,
    effectiveMonthlyUsd,
    totalUsd,
    savingsUsd,
  };
}

export function getTierDisplayLabel(tier: SubscriptionPlanTier): string {
  switch (tier) {
    case 'trial':
      return 'Prueba gratuita (7 días)';
    case 'base':
      return 'Plan Profesional · 50 h/mes';
    case 'extra':
      return 'Plan Extra · 75 h/mes';
    case 'mega':
      return 'Mega Plan · 200 h/mes';
  }
}

export function getCycleDisplayLabel(cycle: SubscriptionBillingCycle): string {
  switch (cycle) {
    case 'monthly':
      return 'Mes a mes';
    case 'quarterly':
      return '4 meses';
    case 'annual':
      return '12 meses';
  }
}

export interface SubscriptionEvaluation {
  tier: SubscriptionPlanTier;
  tierLabel: string;
  billingCycle: SubscriptionBillingCycle;
  isTrial: boolean;
  isFoundingPromo: boolean;
  foundingSlot: number | null;
  dailyRecordingLimitSec: number | null;
  isIndefinite: boolean;
  isExpired: boolean;
  expiresAt: number;
  msRemaining: number;
  daysRemaining: number;
  hoursRemaining: number;
  alertLevel: SubscriptionAlertLevel;
  headline: string;
  description: string;
}

export function evaluateSubscriptionStatus(
  sub: WorkspaceSubscription | null | undefined,
  now: number = Date.now()
): SubscriptionEvaluation {
  const fallbackEnd = now + FREE_TRIAL_DAYS * DAY_MS;
  if (!sub) {
    return {
      tier: 'trial',
      tierLabel: getTierDisplayLabel('trial'),
      billingCycle: 'monthly',
      isTrial: true,
      isFoundingPromo: false,
      foundingSlot: null,
      dailyRecordingLimitSec: null,
      isIndefinite: false,
      isExpired: false,
      expiresAt: fallbackEnd,
      msRemaining: FREE_TRIAL_DAYS * DAY_MS,
      daysRemaining: FREE_TRIAL_DAYS,
      hoursRemaining: FREE_TRIAL_DAYS * 24,
      alertLevel: 'ok',
      headline: `Prueba gratuita activa · quedan ${FREE_TRIAL_DAYS} días`,
      description: 'Tenés acceso completo al consultorio. Podés activar tu plan de 4 meses (USD 25/mes) o 12 meses (USD 20/mes) por transferencia bancaria.',
    };
  }

  const tier = sub.planTier;
  const isTrial = tier === 'trial';
  const isFoundingPromo = Boolean(sub.isFoundingPromo || (sub.foundingSlot && sub.foundingSlot > 0));
  const foundingSlot = typeof sub.foundingSlot === 'number' && sub.foundingSlot > 0 ? sub.foundingSlot : null;
  const dailyRecordingLimitSec =
    typeof sub.dailyRecordingLimitSec === 'number' && sub.dailyRecordingLimitSec > 0
      ? sub.dailyRecordingLimitSec
      : isFoundingPromo && isTrial
      ? FOUNDING_PROMO_DAILY_RECORDING_SEC
      : null;

  const tierLabel =
    isTrial && isFoundingPromo
      ? foundingSlot
        ? `Mes gratis Fundador #${foundingSlot}/5`
        : 'Mes gratis promocional (1 h/día)'
      : getTierDisplayLabel(tier);

  const isIndefinite = Boolean(
    sub.isIndefinite || (!isTrial && sub.status === 'active' && sub.currentPeriodEnd == null)
  );

  if (isIndefinite) {
    return {
      tier,
      tierLabel,
      billingCycle: sub.billingCycle,
      isTrial: false,
      isFoundingPromo,
      foundingSlot,
      dailyRecordingLimitSec,
      isIndefinite: true,
      isExpired: false,
      expiresAt: Number.MAX_SAFE_INTEGER,
      msRemaining: Number.MAX_SAFE_INTEGER,
      daysRemaining: Number.MAX_SAFE_INTEGER,
      hoursRemaining: Number.MAX_SAFE_INTEGER,
      alertLevel: 'ok',
      headline: `${tierLabel} activo · Sin vencimiento`,
      description: 'Acceso completo habilitado de forma indefinida para este consultorio.',
    };
  }

  const expiresAt = isTrial
    ? sub.trialEndsAt
    : sub.currentPeriodEnd ?? sub.trialEndsAt;

  const msRemaining = Math.max(0, expiresAt - now);
  const daysRemaining = msRemaining <= 0 ? 0 : Math.ceil(msRemaining / DAY_MS);
  const hoursRemaining = msRemaining <= 0 ? 0 : Math.ceil(msRemaining / (60 * 60 * 1000));
  const isExpired = sub.status === 'expired' || msRemaining <= 0;

  let alertLevel: SubscriptionAlertLevel = 'ok';
  if (isExpired) {
    alertLevel = 'expired';
  } else if (daysRemaining <= EXPIRATION_CRITICAL_DAYS) {
    alertLevel = 'critical';
  } else if (daysRemaining <= EXPIRATION_WARNING_DAYS) {
    alertLevel = 'warning';
  }

  const targetPlanForCopy = isTrial
    ? isFoundingPromo
      ? 'tu mes gratis promocional'
      : 'tu prueba gratuita de 7 días'
    : `tu ${tierLabel}`;
  const formattedDate = new Intl.DateTimeFormat('es-UY', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  }).format(new Date(expiresAt));

  let headline = '';
  let description = '';

  if (alertLevel === 'expired') {
    headline = isTrial
      ? isFoundingPromo
        ? 'Finalizó tu mes gratis promocional'
        : 'Finalizó tu prueba gratuita de 7 días'
      : `Venció la vigencia de ${tierLabel}`;
    description =
      'Tus historias clínicas, odontogramas y pacientes siguen guardados de forma segura. Informá tu transferencia en USD para renovar o activar el plan.';
  } else if (alertLevel === 'critical') {
    headline =
      hoursRemaining <= 24
        ? `Atención: ${targetPlanForCopy} vence en ${hoursRemaining} h (${formattedDate})`
        : `Atención: ${targetPlanForCopy} vence mañana (${formattedDate})`;
    description = isFoundingPromo && isTrial
      ? 'Tenés hasta 1 hora/día de grabación y transcripción. Informá tu transferencia bancaria en USD para continuar con 50 h/mes (Plan Profesional) o 75 h/mes (Plan Extra).'
      : 'Realizá e informá tu transferencia bancaria en USD para evitar interrupciones en la agenda y el registro clínico.';
  } else if (alertLevel === 'warning') {
    headline = `Aviso de vencimiento: quedan ${daysRemaining} ${daysRemaining === 1 ? 'día' : 'días'} en ${targetPlanForCopy}`;
    description = `Vigencia hasta el ${formattedDate}. Podés renovar por transferencia en USD con descuento por 4 meses (-17%) o 12 meses (-33%).`;
  } else {
    headline = `${tierLabel} activo · ${daysRemaining} ${daysRemaining === 1 ? 'día restante' : 'días restantes'}`;
    description =
      isTrial && isFoundingPromo
        ? `Mes gratis hasta el ${formattedDate} con tope de 1 hora diaria de grabación (${FOUNDING_PROMO_DAILY_RECORDING_SEC / 60} min/día).`
        : `Vigencia actual hasta el ${formattedDate} (${getCycleDisplayLabel(sub.billingCycle)}).`;
  }

  return {
    tier,
    tierLabel,
    billingCycle: sub.billingCycle,
    isTrial,
    isFoundingPromo,
    foundingSlot,
    dailyRecordingLimitSec,
    isIndefinite: false,
    isExpired,
    expiresAt,
    msRemaining,
    daysRemaining,
    hoursRemaining,
    alertLevel,
    headline,
    description,
  };
}

export const URUGUAY_BANK_TRANSFER_INFO = {
  beneficiary: 'OdontoHelper Uruguay',
  banks: [
    { name: 'BROU (Banco República)', detail: 'Caja de Ahorros en USD · Solicitar número al confirmar' },
    { name: 'Santander / Itaú / BBVA Uruguay', detail: 'Transferencia bancaria exclusivamente en dólares (USD)' },
    { name: 'Prex / OCA Blue', detail: 'Transferencia directa en USD sin comisiones de tarjeta' },
  ],
  whatsappNumber: '59899000000',
};

export function buildWorkspaceTransferCode(workspaceId: string): string {
  const clean = workspaceId.replace(/[^a-zA-Z0-9]/g, '').toUpperCase();
  const suffix = clean.slice(-6).padStart(6, '0');
  return `OH-${suffix}`;
}

export function buildTransferWhatsappUrl(params: {
  workspaceId: string;
  planTier: PaidSubscriptionPlanTier;
  billingCycle: SubscriptionBillingCycle;
  amountUsd: number;
  payerName: string;
  bankName: string;
  transferReference: string;
  email?: string | null;
}): string {
  const planName = getTierDisplayLabel(params.planTier);
  const cycleName = getCycleDisplayLabel(params.billingCycle);
  const code = buildWorkspaceTransferCode(params.workspaceId);
  const msg = [
    'Hola OdontoHelper, informo una transferencia para activar/renovar suscripción:',
    `- Código consultorio: ${code}`,
    params.email ? `- Cuenta: ${params.email}` : null,
    `- Plan: ${planName} (${cycleName})`,
    `- Monto: USD ${params.amountUsd}`,
    `- Titular origen: ${params.payerName}`,
    `- Banco / Billetera: ${params.bankName}`,
    `- Comprobante / Referencia: ${params.transferReference}`,
  ]
    .filter(Boolean)
    .join('\n');

  return `https://wa.me/${URUGUAY_BANK_TRANSFER_INFO.whatsappNumber}?text=${encodeURIComponent(msg)}`;
}

export interface RecordingQuotaCopy {
  shortBadge: string;
  headline: string;
  detail: string;
}

export function getRecordingQuotaStatusCopy(
  quota: {
    planTier?: SubscriptionPlanTier;
    dailyLimitSec?: number | null;
    monthlyLimitSec?: number | null;
    blockedReason?: 'daily' | 'monthly' | null;
    blocked?: boolean;
  } | null | undefined
): RecordingQuotaCopy {
  if (quota?.blockedReason === 'monthly') {
    const limitHours = Math.max(
      1,
      Math.round((quota.monthlyLimitSec || PRO_PLAN_MONTHLY_RECORDING_SEC) / 3600)
    );
    const upgradeHint =
      quota.planTier === 'base'
        ? `Podés ampliar al Plan Extra (${EXTRA_PLAN_MONTHLY_RECORDING_HOURS} h/mes) desde Configuración o esperar al próximo mes.`
        : 'El cupo mensual se renueva el próximo mes.';
    return {
      shortBadge: `Cupo ${limitHours}h/mes agotado`,
      headline: `Alcanzaste el tope mensual de ${limitHours} horas de grabación de tu plan.`,
      detail: `Alcanzaste el tope mensual de ${limitHours} horas de grabación de tu plan actual. ${upgradeHint}`,
    };
  }

  return {
    shortBadge: 'Cupo diario 1h agotado',
    headline: 'Alcanzaste el tope diario de 1 hora (60 min) de grabación.',
    detail:
      'Alcanzaste el límite diario de 1 hora (60 minutos) de grabación del mes gratis promocional. Volvé a grabar mañana o activá un plan pago.',
  };
}
