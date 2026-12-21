/**
 * Suscripción única a `popstate` para toda la app.
 *
 * Antes App, AuthenticatedApp y la vista de autenticación registraban/emitían
 * sus propios listeners; ahora comparten un solo listener nativo y se avisa a
 * cada suscriptor en orden de registro.
 */

export type PopStateHandler = (event: PopStateEvent) => void;

const handlers = new Set<PopStateHandler>();
let installed = false;

function handleNativePopState(event: PopStateEvent): void {
  // Copia para tolerar bajas/altas de suscriptores durante la notificación.
  for (const handler of Array.from(handlers)) {
    try {
      handler(event);
    } catch (err) {
      console.error('Error en suscriptor popstate:', err);
    }
  }
}

export function subscribePopState(handler: PopStateHandler): () => void {
  if (typeof window === 'undefined') return () => {};
  handlers.add(handler);
  if (!installed) {
    window.addEventListener('popstate', handleNativePopState);
    installed = true;
  }
  return () => {
    handlers.delete(handler);
    if (installed && handlers.size === 0) {
      window.removeEventListener('popstate', handleNativePopState);
      installed = false;
    }
  };
}

/**
 * `history.replaceState`/`pushState` no disparan `popstate`; este helper
 * notifica a todos los suscriptores igual que una navegación real.
 */
export function dispatchSyntheticPopState(): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new PopStateEvent('popstate'));
}
