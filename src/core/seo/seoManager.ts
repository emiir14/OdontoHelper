import type { PublicMarketingRoute } from '../routing/appRoutes';

export interface SeoMetadataSpec {
  title: string;
  description: string;
  canonicalPath: string;
  robots: string;
  ogType?: 'website' | 'product';
}

export const URUGUAY_LANDING_FAQS: Array<{ question: string; answer: string }> = [
  {
    question: '¿Cómo funciona la prueba gratis de 7 días en OdontoHelper?',
    answer:
      'Te registrás con tu nombre y correo electrónico en menos de un minuto, sin ingresar tarjeta. Tenés acceso completo durante 7 días corridos a historias clínicas, odontograma FDI, agenda, caja y dictado por voz para probarlo con tu consultorio real.',
  },
  {
    question: '¿Cuánto cuesta el sistema después de los 7 días y cómo se paga en Uruguay?',
    answer:
      'El Plan Profesional (50 horas de grabación por mes) cuesta USD 20/mes contratando 12 meses (USD 240 total), USD 25/mes contratando 4 meses (USD 100 total) o USD 30 mes a mes. Todos los abonos se pagan exclusivamente en dólares (USD) por transferencia bancaria en Uruguay (BROU, Santander, Itaú, BBVA, Prex o OCA Blue).',
  },
  {
    question: '¿Cómo funciona la privacidad de mis grabaciones e historias clínicas?',
    answer:
      'Tus historias clínicas, odontogramas y agenda se guardan de forma aislada por consultorio en Cloudflare D1. Al dictar, los audios no quedan grabados en local ni archivados en servidores: se procesan temporalmente en sesión para convertir voz en texto con Groq y guardar únicamente la evolución clínica.',
  },
  {
    question: '¿Cuál es la diferencia entre el Plan Profesional y el Plan Extra?',
    answer:
      'La diferencia principal es la cantidad de horas de grabación y dictado permitidas al mes: el Plan Profesional incluye 50 horas mensuales y el Plan Extra amplía el cupo a 75 horas mensuales (+25 h/mes), sumando además puesta a punto prioritaria por WhatsApp de tu arancel de tratamientos y glosario clínico y soporte directo el mismo día.',
  },
  {
    question: '¿Puedo trabajar en Pesos Uruguayos ($ UYU) y en Dólares (USD) con mis pacientes?',
    answer:
      'Sí. Para tus pacientes y tu caja diaria el sistema viene configurado en Pesos Uruguayos ($ UYU) y podés cambiarlo a USD desde Configuración en presupuestos, cuentas y laboratorio. (La suscripción al sistema sí se abona únicamente en dólares USD).',
  },
  {
    question: '¿Qué pasa si vence mi prueba o suscripción? ¿Pierdo las fichas de mis pacientes?',
    answer:
      'Nunca perdés tus datos. El sistema muestra avisos previos al vencimiento en todos los planes y, si se cumple la fecha, conserva tus historias clínicas, odontogramas y radiografías intactos para que retomes apenas informes tu transferencia en USD.',
  },
  {
    question: '¿Se puede compartir una historia clínica con otro odontólogo o especialista?',
    answer:
      'Sí. Podés generar un enlace privado para enviar por WhatsApp a un colega (endodoncista, cirujano o ortodoncista). Ambos ven y evolucionan el mismo odontograma y ficha clínica, manteniendo tus presupuestos y caja 100% privados.',
  },
];

export function getCanonicalOrigin(): string {
  const configured =
    typeof import.meta !== 'undefined'
      ? (import.meta as { env?: Record<string, string | undefined> }).env?.VITE_SITE_URL
      : undefined;
  if (configured && configured.trim()) {
    return configured.trim().replace(/\/+$/, '');
  }
  if (typeof window !== 'undefined' && window.location?.origin) {
    return window.location.origin.replace(/\/+$/, '');
  }
  return 'https://odontohelper.workers.dev';
}

export const PUBLIC_SEO_MAP: Record<PublicMarketingRoute, SeoMetadataSpec> = {
  landing: {
    title: 'OdontoHelper Uruguay · Software Odontológico con Voz',
    description:
      'Software odontológico en Uruguay en Cloudflare: historia clínica digital, odontograma FDI, agenda y dictado por voz con Groq. Probá 7 días gratis.',
    canonicalPath: '/',
    robots: 'index, follow, max-image-preview:large',
    ogType: 'website',
  },
  funciones: {
    title: 'Funciones Clínicas · OdontoHelper Uruguay',
    description:
      'Odontograma FDI interactivo, periodontograma, evoluciones, presupuestos, caja diaria en $ UYU/USD, laboratorio y fichas compartidas.',
    canonicalPath: '/funciones',
    robots: 'index, follow, max-image-preview:large',
    ogType: 'website',
  },
  'dictado-por-voz': {
    title: 'Dictado por Voz Dental con Groq · OdontoHelper Uruguay',
    description:
      'Dictá historias clínicas por voz entre pacientes con transcripción rápida en la nube vía Groq y reconocimiento de piezas FDI.',
    canonicalPath: '/dictado-por-voz',
    robots: 'index, follow, max-image-preview:large',
    ogType: 'website',
  },
  planes: {
    title: 'Planes OdontoHelper Uruguay · Desde USD 20/mes',
    description:
      'Plan Profesional 50 h/mes: USD 20/mes (12 meses), USD 25/mes (4 meses) o USD 30 mes a mes. Plan Extra 75 h/mes. 7 días gratis.',
    canonicalPath: '/planes',
    robots: 'index, follow, max-image-preview:large',
    ogType: 'product',
  },
  'preguntas-frecuentes': {
    title: 'Preguntas Frecuentes · OdontoHelper Uruguay',
    description:
      'Dudas sobre prueba gratis de 7 días, pago por transferencia en Uruguay, privacidad en Cloudflare y Groq, odontograma y resguardo clínico.',
    canonicalPath: '/preguntas-frecuentes',
    robots: 'index, follow, max-image-preview:large',
    ogType: 'website',
  },
};

export function getPublicSeoSpec(route: PublicMarketingRoute): SeoMetadataSpec {
  return PUBLIC_SEO_MAP[route] || PUBLIC_SEO_MAP.landing;
}

function upsertMeta(attr: 'name' | 'property', key: string, content: string): void {
  if (typeof document === 'undefined') return;
  let el = document.head.querySelector(`meta[${attr}="${key}"]`) as HTMLMetaElement | null;
  if (!el) {
    el = document.createElement('meta');
    el.setAttribute(attr, key);
    document.head.appendChild(el);
  }
  el.setAttribute('content', content);
}

function upsertCanonical(url: string): void {
  if (typeof document === 'undefined') return;
  let link = document.head.querySelector('link[rel="canonical"]') as HTMLLinkElement | null;
  if (!link) {
    link = document.createElement('link');
    link.setAttribute('rel', 'canonical');
    document.head.appendChild(link);
  }
  link.setAttribute('href', url);
}

function removeCanonical(): void {
  if (typeof document === 'undefined') return;
  const link = document.head.querySelector('link[rel="canonical"]');
  if (link) link.remove();
}

export function applyPublicSeoMetadata(route: PublicMarketingRoute): void {
  if (typeof document === 'undefined' || typeof window === 'undefined') return;
  const spec = getPublicSeoSpec(route);
  const origin = getCanonicalOrigin();
  const canonicalUrl = `${origin}${spec.canonicalPath}`;
  const ogImageUrl = `${origin}/og-image.jpg`;

  document.title = spec.title;
  upsertMeta('name', 'description', spec.description);
  upsertMeta('name', 'robots', spec.robots);
  upsertMeta('property', 'og:title', spec.title);
  upsertMeta('property', 'og:description', spec.description);
  upsertMeta('property', 'og:type', spec.ogType || 'website');
  upsertMeta('property', 'og:locale', 'es_UY');
  upsertMeta('property', 'og:url', canonicalUrl);
  upsertMeta('property', 'og:image', ogImageUrl);
  upsertMeta('property', 'og:image:alt', `${spec.title} — OdontoHelper`);
  upsertMeta('name', 'twitter:title', spec.title);
  upsertMeta('name', 'twitter:description', spec.description);
  upsertMeta('name', 'twitter:image', ogImageUrl);
  upsertCanonical(canonicalUrl);
}

export function applyPrivateNoIndexMetadata(title: string): void {
  if (typeof document === 'undefined') return;
  document.title = title;
  upsertMeta('name', 'robots', 'noindex, nofollow');
  removeCanonical();
}

export function applyNotFoundMetadata(): void {
  if (typeof document === 'undefined') return;
  document.title = '404 · Página no encontrada · OdontoHelper';
  upsertMeta(
    'name',
    'description',
    'La página solicitada no existe o fue movida en OdontoHelper Uruguay.'
  );
  upsertMeta('name', 'robots', 'noindex, nofollow');
  removeCanonical();
}
