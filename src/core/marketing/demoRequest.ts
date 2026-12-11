import {
  getCycleDisplayLabel,
  getTierDisplayLabel,
  URUGUAY_BANK_TRANSFER_INFO,
} from '../clinic/subscriptionPlans';
import type { PaidSubscriptionPlanTier, SubscriptionBillingCycle } from '../types';

const FALLBACK_WHATSAPP_NUMBER = URUGUAY_BANK_TRANSFER_INFO.whatsappNumber;

/**
 * Número comercial para coordinar demos. Se puede pisar con
 * `VITE_DEMO_WHATSAPP_NUMBER` en el build (formato internacional, sin +).
 */
export function getDemoWhatsappNumber(): string {
  const env =
    typeof import.meta !== 'undefined'
      ? (import.meta as { env?: Record<string, string | undefined> }).env
      : undefined;
  const raw = env?.VITE_DEMO_WHATSAPP_NUMBER || FALLBACK_WHATSAPP_NUMBER;
  const digits = raw.replace(/\D/g, '');
  return digits || FALLBACK_WHATSAPP_NUMBER;
}

export interface DemoRequestParams {
  planTier?: PaidSubscriptionPlanTier | null;
  billingCycle?: SubscriptionBillingCycle | null;
}

export function buildDemoWhatsappUrl(params: DemoRequestParams = {}): string {
  const lines = [
    '¡Hola! Quiero agendar una demo de OdontoHelper para mi consultorio.',
    params.planTier ? `- Plan de interés: ${getTierDisplayLabel(params.planTier)}` : null,
    params.billingCycle ? `- Modalidad: ${getCycleDisplayLabel(params.billingCycle)}` : null,
    '- ¿Qué días y horarios tienen disponibles?',
  ].filter(Boolean);

  return `https://wa.me/${getDemoWhatsappNumber()}?text=${encodeURIComponent(lines.join('\n'))}`;
}

export function openDemoWhatsapp(params: DemoRequestParams = {}): void {
  if (typeof window === 'undefined') return;
  window.open(buildDemoWhatsappUrl(params), '_blank', 'noopener,noreferrer');
}
