import { handleWorkerRequest, reconcileOrphanedPatientFiles } from './router.ts';
import type { WorkerEnv } from './types.ts';

export default {
  async fetch(request: Request, env: WorkerEnv): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname === '/api' || url.pathname.startsWith('/api/')) {
      return handleWorkerRequest(request, env);
    }

    if (env.ASSETS) {
      return env.ASSETS.fetch(request);
    }

    return new Response('Static assets binding not configured.', { status: 404 });
  },

  async scheduled(_event: unknown, env: WorkerEnv): Promise<void> {
    // Limpieza periódica de objetos huérfanos en R2 (sin fila en D1).
    await reconcileOrphanedPatientFiles(env).catch((err) => {
      console.error('No se pudo reconciliar archivos clínicos huérfanos', err);
    });
  },
};
