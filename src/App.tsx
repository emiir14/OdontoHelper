/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { Suspense, lazy, useCallback, useEffect, useState } from 'react';
import { RotateCw } from 'lucide-react';
import {
  getCloudflareAuthToken,
  setCloudflareAuthToken,
} from './adapters/cloudflare/CloudflareClient';
import {
  DEFAULT_AUTHENTICATED_ROUTE,
  LOGIN_ROUTE,
  PublicMarketingRoute,
  SIGNUP_ROUTE,
  parseAppLocation,
  sanitizeInternalNextPath,
} from './core/routing/appRoutes';
import {
  applyNotFoundMetadata,
  applyPrivateNoIndexMetadata,
  applyPublicSeoMetadata,
} from './core/seo/seoManager';
import { subscribePopState } from './core/routing/popState';
import type {
  PaidSubscriptionPlanTier,
  SubscriptionBillingCycle,
} from './core/types';

// Code-split strictly by public vs authenticated surface so landing visitors NEVER download clinical/AI bundles.
const LandingPage = lazy(() =>
  import('./components/landing/LandingPage').then((m) => ({ default: m.LandingPage }))
);
const CloudflareAuthView = lazy(() =>
  import('./components/CloudflareAuthView').then((m) => ({ default: m.CloudflareAuthView }))
);
const AuthenticatedApp = lazy(() =>
  import('./components/AuthenticatedApp').then((m) => ({ default: m.AuthenticatedApp }))
);
const NotFoundView = lazy(() =>
  import('./components/NotFoundView').then((m) => ({ default: m.NotFoundView }))
);
const PrivacyView = lazy(() =>
  import('./components/PrivacyView').then((m) => ({ default: m.PrivacyView }))
);

const ShellLoadingFallback: React.FC = () => (
  <div className="min-h-dvh flex items-center justify-center bg-[#F8F9F5] dark:bg-slate-950 px-4">
    <div className="inline-flex items-center gap-2.5 text-xs font-medium text-slate-500 dark:text-slate-400">
      <RotateCw className="w-4 h-4 animate-spin text-teal-600" />
      <span>Cargando OdontoHelper...</span>
    </div>
  </div>
);

function getMarketingPathForRoute(route: PublicMarketingRoute): string {
  return route === 'landing' ? '/' : `/${route}`;
}

export default function App() {
  const [urlKey, setUrlKey] = useState(() =>
    typeof window !== 'undefined' ? `${window.location.pathname}${window.location.search}` : '/'
  );
  const [hasActiveSession, setHasActiveSession] = useState<boolean>(false);
  const [checkingAuthSession, setCheckingAuthSession] = useState<boolean>(true);

  useEffect(() => {
    let cancelled = false;
    const token = getCloudflareAuthToken();
    const headers: Record<string, string> = { Accept: 'application/json' };
    if (token) {
      headers.Authorization = `Bearer ${token}`;
    }

    fetch('/api/auth/me', {
      method: 'GET',
      headers,
      credentials: 'include',
    })
      .then(async (res) => {
        if (!res.ok) {
          if (token) setCloudflareAuthToken(null);
          return false;
        }
        const data = (await res.json().catch(() => null)) as { authenticated?: boolean } | null;
        return Boolean(data?.authenticated);
      })
      .catch(() => false)
      .then((authenticated) => {
        if (!cancelled) {
          setHasActiveSession(authenticated);
          setCheckingAuthSession(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    const syncUrlKey = () => {
      setUrlKey(`${window.location.pathname}${window.location.search}`);
    };
    return subscribePopState(syncUrlKey);
  }, []);

  const parsed = parseAppLocation(
    typeof window !== 'undefined' ? window.location.pathname : '/',
    typeof window !== 'undefined' ? window.location.search : ''
  );

  // Ensure SEO metadata matches the active public marketing route, 404, or private auth routes
  useEffect(() => {
    if (parsed.isNotFound) {
      applyNotFoundMetadata();
    } else if (parsed.publicRoute) {
      applyPublicSeoMetadata(parsed.publicRoute);
    } else if (!hasActiveSession && parsed.isLoginRoute) {
      applyPrivateNoIndexMetadata(
        parsed.isPasswordResetRoute
          ? 'Restablecer contraseña · OdontoHelper'
          : parsed.isSignupRoute
          ? 'Prueba gratis 7 días · OdontoHelper Uruguay'
          : 'Iniciar sesión · OdontoHelper'
      );
    }
  }, [
    hasActiveSession,
    parsed.isNotFound,
    parsed.publicRoute,
    parsed.isLoginRoute,
    parsed.isSignupRoute,
    parsed.isPasswordResetRoute,
    urlKey,
  ]);

  const navigateToUrl = useCallback((targetUrl: string, replace = false) => {
    if (typeof window === 'undefined') return;
    if (replace) {
      window.history.replaceState(null, '', targetUrl);
    } else {
      window.history.pushState(null, '', targetUrl);
    }
    setUrlKey(`${window.location.pathname}${window.location.search}`);
  }, []);

  // Con sesión activa, /login o /registro no deben dejar la app clínica mon-
  // tada bajo la URL de ingreso (p. ej. al volver con el botón Atrás): se
  // normaliza la URL al destino interno o al inicio del consultorio.
  useEffect(() => {
    if (!hasActiveSession || !parsed.isLoginRoute || parsed.isPasswordResetRoute) return;
    const destination =
      sanitizeInternalNextPath(parsed.nextPath) || DEFAULT_AUTHENTICATED_ROUTE;
    if (typeof window !== 'undefined') {
      window.history.replaceState(null, '', destination);
    }
    setUrlKey(destination);
  }, [hasActiveSession, parsed.isLoginRoute, parsed.isPasswordResetRoute, parsed.nextPath]);

  const handleNavigateMarketing = useCallback(
    (route: PublicMarketingRoute) => {
      navigateToUrl(getMarketingPathForRoute(route));
    },
    [navigateToUrl]
  );

  const handleNavigateAuth = useCallback(
    (
      mode: 'login' | 'signup',
      plan?: PaidSubscriptionPlanTier,
      cycle?: SubscriptionBillingCycle
    ) => {
      if (mode === 'login') {
        navigateToUrl(LOGIN_ROUTE);
        return;
      }
      const params = new URLSearchParams();
      if (plan) params.set('plan', plan);
      if (cycle) params.set('ciclo', cycle);
      const q = params.toString();
      navigateToUrl(q ? `${SIGNUP_ROUTE}?${q}` : SIGNUP_ROUTE);
    },
    [navigateToUrl]
  );

  const handleAuthenticated = useCallback(() => {
    const currentParsed = parseAppLocation(window.location.pathname, window.location.search);
    const destination =
      sanitizeInternalNextPath(currentParsed.nextPath) || DEFAULT_AUTHENTICATED_ROUTE;
    if (
      window.location.pathname === '/' ||
      window.location.pathname === LOGIN_ROUTE ||
      window.location.pathname === SIGNUP_ROUTE
    ) {
      window.history.replaceState(null, '', destination);
      setUrlKey(destination);
    }
    setHasActiveSession(true);
  }, []);

  const handleSignedOut = useCallback(() => {
    setHasActiveSession(false);
    navigateToUrl('/', true);
  }, [navigateToUrl]);

  const handlePasswordResetCompleted = useCallback(() => {
    setCloudflareAuthToken(null);
    setHasActiveSession(false);
  }, []);

  if (parsed.isNotFound) {
    return (
      <Suspense fallback={<ShellLoadingFallback />}>
        <NotFoundView
          requestedPath={typeof window !== 'undefined' ? window.location.pathname : '/'}
          isAuthenticated={hasActiveSession}
          onNavigate={navigateToUrl}
        />
      </Suspense>
    );
  }

  // Public Commercial Landing & Marketing Subpages (/, /funciones, /dictado-por-voz, /planes, /preguntas-frecuentes)
  // Always accessible even if the browser already holds an active clinical session.
  if (parsed.publicRoute) {
    return (
      <Suspense fallback={<ShellLoadingFallback />}>
        <LandingPage
          activeRoute={parsed.publicRoute}
          isAuthenticated={hasActiveSession}
          onGoToWorkspace={() => navigateToUrl(DEFAULT_AUTHENTICATED_ROUTE)}
          onNavigateMarketing={handleNavigateMarketing}
          onNavigateAuth={handleNavigateAuth}
        />
      </Suspense>
    );
  }

  // Password reset link works even if another session is open in this browser.
  if (parsed.isPasswordResetRoute) {
    return (
      <Suspense fallback={<ShellLoadingFallback />}>
        <CloudflareAuthView
          onAuthenticated={handleAuthenticated}
          initialMode="reset"
          passwordResetToken={parsed.passwordResetToken}
          onPasswordResetCompleted={handlePasswordResetCompleted}
          onBackToLanding={() => navigateToUrl('/')}
        />
      </Suspense>
    );
  }

  // If authenticated on any non-public route -> lazy-load and mount the full clinical application
  if (hasActiveSession) {
    // Mientras el efecto normaliza /login o /registro a una ruta clínica, no
    // montar AuthenticatedApp con la URL de ingreso.
    if (parsed.isLoginRoute) {
      return <ShellLoadingFallback />;
    }
    return (
      <Suspense fallback={<ShellLoadingFallback />}>
        <AuthenticatedApp onSignedOut={handleSignedOut} />
      </Suspense>
    );
  }

  // Publicly accessible legal/privacy notice (/privacidad)
  if (!checkingAuthSession && parsed.currentView === 'privacy' && window.location.pathname === '/privacidad') {
    return (
      <div className="min-h-dvh bg-[#F8F9F5] dark:bg-slate-950 text-slate-800 dark:text-slate-100">
        <header className="sticky top-0 z-20 h-14 px-4 sm:px-6 bg-white/90 dark:bg-slate-900/90 backdrop-blur border-b border-slate-200/80 dark:border-slate-800 flex items-center justify-between">
          <a
            href="/"
            onClick={(e) => {
              e.preventDefault();
              navigateToUrl('/');
            }}
            className="text-sm font-bold text-slate-900 dark:text-slate-100 hover:text-teal-700 dark:hover:text-teal-300"
          >
            ← Volver a OdontoHelper
          </a>
          <a
            href="/login"
            onClick={(e) => {
              e.preventDefault();
              handleNavigateAuth('login');
            }}
            className="text-xs font-semibold text-teal-700 dark:text-teal-300 hover:underline"
          >
            Iniciar sesión
          </a>
        </header>
        <Suspense fallback={<ShellLoadingFallback />}>
          <PrivacyView />
        </Suspense>
      </div>
    );
  }

  // Show lightweight spinner only while checking the Cloudflare session on a non-public route
  if (checkingAuthSession) {
    return <ShellLoadingFallback />;
  }

  // Auth Views (/login, /registro) + protected routes (/compartir/:token or deep clinical paths when unauthenticated)
  const nextRedirect = parsed.isLoginRoute
    ? parsed.nextPath
    : sanitizeInternalNextPath(`${window.location.pathname}${window.location.search}`);

  if (!parsed.isLoginRoute && nextRedirect) {
    const redirectUrl = `${LOGIN_ROUTE}?next=${encodeURIComponent(nextRedirect)}`;
    if (`${window.location.pathname}${window.location.search}` !== redirectUrl) {
      window.history.replaceState(null, '', redirectUrl);
    }
  }

  return (
    <Suspense fallback={<ShellLoadingFallback />}>
      <CloudflareAuthView
        onAuthenticated={handleAuthenticated}
        initialMode={parsed.isSignupRoute ? 'signup' : 'login'}
        initialPlan={parsed.requestedPlan}
        initialCycle={parsed.requestedCycle}
        invitationToken={parsed.invitationToken}
        onBackToLanding={() => navigateToUrl('/')}
      />
    </Suspense>
  );
}
