import { describe, expect, it } from 'vitest';
import {
  DAY_MS,
  FREE_TRIAL_DAYS,
  MONTHLY_PLAN_WARNING_DAYS,
  MULTI_MONTH_PLAN_WARNING_DAYS,
  SUBSCRIPTION_PLANS,
  TRIAL_WARNING_DAYS,
  URUGUAY_BANK_TRANSFER_INFO,
  buildTransferWhatsappUrl,
  buildWorkspaceTransferCode,
  calculatePlanPricing,
  evaluateSubscriptionStatus,
  formatRemainingDuration,
  getExpirationWarningDays,
  getMonthlyRecordingLimitSecForPlan,
  getRecordingQuotaStatusCopy,
} from '../src/core/clinic/subscriptionPlans';
import { isPublicMarketingPath, parseAppLocation } from '../src/core/routing/appRoutes';
import {
  PUBLIC_SEO_MAP,
  getCanonicalOrigin,
  getPublicSeoSpec,
  URUGUAY_LANDING_FAQS,
} from '../src/core/seo/seoManager';
import { WorkspaceSubscription } from '../src/core/types';

describe('Subscriptions, 7-Day Trial & All-Tier Expiration Alerts', () => {
  it('calculates USD 30/25/20 base pricing and proportional 4-month (-17%) / 12-month (-33%) discounts', () => {
    const monthly = calculatePlanPricing('base', 'monthly');
    expect(monthly.totalUsd).toBe(30);
    expect(monthly.effectiveMonthlyUsd).toBe(30);
    expect(monthly.savingsUsd).toBe(0);

    const quarterly = calculatePlanPricing('base', 'quarterly');
    expect(quarterly.months).toBe(4);
    expect(quarterly.discountPct).toBe(17);
    expect(quarterly.totalUsd).toBe(100);
    expect(quarterly.effectiveMonthlyUsd).toBe(25);
    expect(quarterly.savingsUsd).toBe(20);

    const annual = calculatePlanPricing('base', 'annual');
    expect(annual.months).toBe(12);
    expect(annual.discountPct).toBe(33);
    expect(annual.totalUsd).toBe(240);
    expect(annual.effectiveMonthlyUsd).toBe(20);
    expect(annual.savingsUsd).toBe(120);

    const extraMonthly = calculatePlanPricing('extra', 'monthly');
    const extraQuarterly = calculatePlanPricing('extra', 'quarterly');
    const extraAnnual = calculatePlanPricing('extra', 'annual');
    const megaMonthly = calculatePlanPricing('mega', 'monthly');
    expect(extraMonthly.totalUsd).toBe(42);
    expect(extraQuarterly.effectiveMonthlyUsd).toBe(35);
    expect(extraQuarterly.totalUsd).toBe(140);
    expect(extraAnnual.effectiveMonthlyUsd).toBe(28);
    expect(extraAnnual.totalUsd).toBe(336);
    expect(megaMonthly.totalUsd).toBe(78);

    expect(getMonthlyRecordingLimitSecForPlan('trial')).toBeNull();
    expect(getMonthlyRecordingLimitSecForPlan('base')).toBe(50 * 3600);
    expect(getMonthlyRecordingLimitSecForPlan('extra')).toBe(75 * 3600);
    expect(getMonthlyRecordingLimitSecForPlan('mega')).toBe(200 * 3600);
  });

  it('evaluates expiration warnings across ALL tiers (trial, base, extra, mega)', () => {
    const now = 1_750_000_000_000;

    // 7-day trial fresh -> ok
    const freshTrial: WorkspaceSubscription = {
      workspaceId: 'ws_1',
      planTier: 'trial',
      billingCycle: 'monthly',
      status: 'trialing',
      trialStartsAt: now,
      trialEndsAt: now + FREE_TRIAL_DAYS * DAY_MS,
      lastPaymentMethod: 'bank_transfer',
      createdAt: now,
      updatedAt: now,
    };
    const evalFreshTrial = evaluateSubscriptionStatus(freshTrial, now);
    expect(evalFreshTrial.daysRemaining).toBe(7);
    expect(evalFreshTrial.alertLevel).toBe('ok');

    // Paid plans within <= 7 days (monthly) trigger warning, <= 1 day critical, <= 0 expired
    for (const tier of ['base', 'extra', 'mega'] as const) {
      const subWarning: WorkspaceSubscription = {
        ...freshTrial,
        planTier: tier,
        status: 'active',
        currentPeriodStart: now - 26 * DAY_MS,
        currentPeriodEnd: now + 4 * DAY_MS,
      };
      expect(evaluateSubscriptionStatus(subWarning, now).alertLevel).toBe('warning');

      const subCritical: WorkspaceSubscription = {
        ...subWarning,
        currentPeriodEnd: now + 12 * 60 * 60 * 1000,
      };
      expect(evaluateSubscriptionStatus(subCritical, now).alertLevel).toBe('critical');

      const subExpired: WorkspaceSubscription = {
        ...subWarning,
        currentPeriodEnd: now - 1000,
      };
      const evalExp = evaluateSubscriptionStatus(subExpired, now);
      expect(evalExp.alertLevel).toBe('expired');
      expect(evalExp.isExpired).toBe(true);
      expect(evalExp.readOnly).toBe(true);
    }
  });

  it('avisa 7 días antes en planes mensuales y 1 mes + 1 semana antes en 4/12 meses', () => {
    const now = 1_750_000_000_000;
    const paid = (billingCycle: 'monthly' | 'quarterly' | 'annual', days: number): WorkspaceSubscription => ({
      workspaceId: 'ws_aviso',
      planTier: 'base',
      billingCycle,
      status: 'active',
      trialStartsAt: now - 400 * DAY_MS,
      trialEndsAt: now - 300 * DAY_MS,
      currentPeriodStart: now - 10 * DAY_MS,
      currentPeriodEnd: now + days * DAY_MS,
      lastPaymentMethod: 'bank_transfer',
      createdAt: now - 400 * DAY_MS,
      updatedAt: now,
    });

    expect(MONTHLY_PLAN_WARNING_DAYS).toBe(7);
    expect(MULTI_MONTH_PLAN_WARNING_DAYS).toBe(35);
    expect(TRIAL_WARNING_DAYS).toBe(3);
    expect(getExpirationWarningDays('monthly')).toBe(7);
    expect(getExpirationWarningDays('quarterly')).toBe(35);
    expect(getExpirationWarningDays('annual')).toBe(35);
    expect(getExpirationWarningDays('monthly', true)).toBe(3);

    // Plan mes a mes: avisa desde los 7 días.
    expect(evaluateSubscriptionStatus(paid('monthly', 6), now).alertLevel).toBe('warning');
    expect(evaluateSubscriptionStatus(paid('monthly', 8), now).alertLevel).toBe('ok');

    // Planes de 4 y 12 meses: avisa desde los 35 días (1 mes + 1 semana).
    expect(evaluateSubscriptionStatus(paid('quarterly', 34), now).alertLevel).toBe('warning');
    expect(evaluateSubscriptionStatus(paid('quarterly', 36), now).alertLevel).toBe('ok');
    expect(evaluateSubscriptionStatus(paid('annual', 30), now).alertLevel).toBe('warning');
    expect(evaluateSubscriptionStatus(paid('annual', 36), now).alertLevel).toBe('ok');

    // Restante legible en días y meses.
    expect(formatRemainingDuration(1)).toBe('1 día');
    expect(formatRemainingDuration(12)).toBe('12 días');
    expect(formatRemainingDuration(30)).toBe('1 mes');
    expect(formatRemainingDuration(35)).toBe('1 mes y 5 días');
    expect(formatRemainingDuration(365)).toBe('12 meses y 5 días');

    const evalAnnual = evaluateSubscriptionStatus(paid('annual', 35), now);
    expect(evalAnnual.remainingLabel).toBe('1 mes y 5 días');
    expect(evalAnnual.headline).toContain('Quedan 1 mes y 5 días');
    expect(evalAnnual.readOnly).toBe(false);
  });

  it('generates workspace transfer code and WhatsApp confirmation message', () => {
    const code = buildWorkspaceTransferCode('ws_abc123xyz');
    expect(code.startsWith('OH-')).toBe(true);

    const url = buildTransferWhatsappUrl({
      workspaceId: 'ws_abc123xyz',
      planTier: 'base',
      billingCycle: 'annual',
      amountUsd: 240,
      payerName: 'Dra. Lucía Rodríguez',
      bankName: 'BROU',
      transferReference: 'TRF-9012',
      email: 'lucia@clinica.uy',
    });
    expect(url).toContain('https://wa.me/');
    expect(decodeURIComponent(url)).toContain('USD 240');
    expect(decodeURIComponent(url)).toContain('TRF-9012');
    expect(decodeURIComponent(url)).toContain(code);
  });

  it('builds consistent status copy for daily Founding-5 and monthly 50h/75h recording quotas', () => {
    const monthlyBlocked = getRecordingQuotaStatusCopy({
      planTier: 'base',
      dailyLimitSec: null,
      monthlyLimitSec: 50 * 3600,
      blocked: true,
      blockedReason: 'monthly',
    });
    expect(monthlyBlocked.shortBadge).toBe('Cupo 50h/mes agotado');
    expect(monthlyBlocked.headline).toContain('50 horas');
    expect(monthlyBlocked.detail).toContain('75 h/mes');

    const dailyBlocked = getRecordingQuotaStatusCopy({
      planTier: 'trial',
      dailyLimitSec: 3600,
      monthlyLimitSec: null,
      blocked: true,
      blockedReason: 'daily',
    });
    expect(dailyBlocked.shortBadge).toBe('Cupo diario 1h agotado');
    expect(dailyBlocked.headline).toContain('1 hora (60 min)');
  });

  it('marks Mega Plan as unavailable while keeping Base and Extra active and USD-only transfer instructions', () => {
    const base = SUBSCRIPTION_PLANS.find((p) => p.id === 'base');
    const extra = SUBSCRIPTION_PLANS.find((p) => p.id === 'extra');
    const mega = SUBSCRIPTION_PLANS.find((p) => p.id === 'mega');

    expect(base?.available).toBe(true);
    expect(extra?.available).toBe(true);
    expect(mega?.available).toBe(false);
    expect(mega?.availabilityLabel.toLowerCase()).toContain('no disponible');

    const bankDetails = URUGUAY_BANK_TRANSFER_INFO.banks.map((b) => b.detail).join(' ');
    expect(bankDetails).toContain('USD');
    expect(bankDetails).not.toContain('UYU');

    const allPlanSelectionCopy = SUBSCRIPTION_PLANS.map(
      (p) => `${p.name} ${p.tagline} ${p.availabilityLabel} ${p.features.join(' ')}`
    )
      .join(' ')
      .toLowerCase();
    expect(allPlanSelectionCopy).not.toMatch(/\bgroq\b|\bcloudflare\b|\bwhisper\b|\br2\b|\bd1\b/);
  });

  it('reserves browser audio compression and future cloud R2 backup strictly for advanced tiers (never Base or Trial)', async () => {
    const {
      isPlanEligibleForCloudAudio,
      shouldCompressAudioForPlan,
      CLOUD_AUDIO_FAIR_USE_BYTES,
      CLOUD_AUDIO_TARGET_BITRATE_BPS,
    } = await import('../src/core/audio/cloudAudioSync');

    expect(isPlanEligibleForCloudAudio('trial')).toBe(false);
    expect(isPlanEligibleForCloudAudio('base')).toBe(false);
    expect(shouldCompressAudioForPlan('trial')).toBe(false);
    expect(shouldCompressAudioForPlan('base')).toBe(false);

    expect(isPlanEligibleForCloudAudio('extra')).toBe(true);
    expect(shouldCompressAudioForPlan('extra')).toBe(true);
    expect(isPlanEligibleForCloudAudio('mega')).toBe(true);
    expect(CLOUD_AUDIO_FAIR_USE_BYTES).toBe(20 * 1024 * 1024 * 1024);
    expect(CLOUD_AUDIO_TARGET_BITRATE_BPS).toBe(24_000);
  });

  it('keeps Dr. Test (drtest) and indefinite D1 subscriptions active forever without expiration', () => {
    const past = Date.now() - 30 * DAY_MS;
    const drTestSub: WorkspaceSubscription = {
      workspaceId: 'ws_demo_odonto',
      planTier: 'base',
      billingCycle: 'monthly',
      status: 'active',
      trialStartsAt: past - 7 * DAY_MS,
      trialEndsAt: past,
      isIndefinite: true,
      lastPaymentMethod: 'bank_transfer',
      createdAt: past,
      updatedAt: past,
    };

    const tenYearsLater = Date.now() + 3650 * DAY_MS;
    const evalResult = evaluateSubscriptionStatus(drTestSub, tenYearsLater);
    expect(evalResult.tier).toBe('base');
    expect(evalResult.isIndefinite).toBe(true);
    expect(evalResult.isExpired).toBe(false);
    expect(evalResult.alertLevel).toBe('ok');
    expect(evalResult.headline).toContain('Sin vencimiento');

    // Also supports Cloudflare D1 active base rows where currentPeriodEnd is null/undefined
    const cloudIndefinite: WorkspaceSubscription = {
      workspaceId: 'ws_d1_test',
      planTier: 'base',
      billingCycle: 'annual',
      status: 'active',
      trialStartsAt: past - 7 * DAY_MS,
      trialEndsAt: past,
      currentPeriodEnd: undefined,
      lastPaymentMethod: 'bank_transfer',
      createdAt: past,
      updatedAt: past,
    };
    const evalCloud = evaluateSubscriptionStatus(cloudIndefinite, tenYearsLater);
    expect(evalCloud.isIndefinite).toBe(true);
    expect(evalCloud.isExpired).toBe(false);
    expect(evalCloud.alertLevel).toBe('ok');
  });
});

describe('Public Marketing Routes & Uruguay SEO Metadata', () => {
  it('recognizes all indexable public marketing routes and parses signup query params', () => {
    expect(isPublicMarketingPath('/')).toBe(true);
    expect(isPublicMarketingPath('/funciones')).toBe(true);
    expect(isPublicMarketingPath('/dictado-por-voz')).toBe(true);
    expect(isPublicMarketingPath('/planes')).toBe(true);
    expect(isPublicMarketingPath('/preguntas-frecuentes')).toBe(true);
    expect(isPublicMarketingPath('/dictar')).toBe(false);
    expect(isPublicMarketingPath('/pacientes/pat_1')).toBe(false);

    expect(parseAppLocation('/').publicRoute).toBe('landing');
    expect(parseAppLocation('/planes').publicRoute).toBe('planes');
    expect(parseAppLocation('/dictado-por-voz').publicRoute).toBe('dictado-por-voz');

    const signup = parseAppLocation('/registro', '?plan=extra&ciclo=anual');
    expect(signup.isLoginRoute).toBe(true);
    expect(signup.isSignupRoute).toBe(true);
    expect(signup.requestedPlan).toBe('extra');
    expect(signup.requestedCycle).toBe('annual');
  });

  it('provides localized Uruguay SEO specifications, valid title/description lengths, and FAQs', () => {
    expect(getCanonicalOrigin()).toMatch(/^https?:\/\//);

    const landingSeo = getPublicSeoSpec('landing');
    expect(landingSeo.title).toContain('Uruguay');
    expect(landingSeo.robots).toContain('index');

    const pricingSeo = getPublicSeoSpec('planes');
    expect(pricingSeo.title).toContain('USD 20/mes');
    expect(pricingSeo.description).toContain('50 h/mes');
    expect(pricingSeo.description).toContain('75 h/mes');
    expect(pricingSeo.canonicalPath).toBe('/planes');

    for (const spec of Object.values(PUBLIC_SEO_MAP)) {
      expect(spec.title.length).toBeGreaterThanOrEqual(30);
      expect(spec.title.length).toBeLessThanOrEqual(60);
      expect(spec.description.length).toBeGreaterThanOrEqual(120);
      expect(spec.description.length).toBeLessThanOrEqual(160);
      expect(spec.canonicalPath.startsWith('/')).toBe(true);
      expect(spec.robots).toContain('index');
      expect(spec.robots).not.toContain('noindex');
    }

    expect(URUGUAY_LANDING_FAQS.length).toBeGreaterThanOrEqual(5);
    const faqText = URUGUAY_LANDING_FAQS.map((f) => `${f.question} ${f.answer}`).join(' ');
    expect(faqText).toContain('50 horas');
    expect(faqText).toContain('75 horas');
    expect(faqText).toContain('no quedan grabados en local');
  });
});
