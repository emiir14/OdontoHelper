import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import type http from 'node:http';
import path from 'path';
import { defineConfig, loadEnv, Plugin } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';
import { forwardNodeRequestToWorker } from './worker/nodeHttpBridge.ts';

function cloudflareWorkerDevPlugin(envVars: Record<string, string>): Plugin {
  const apiMiddleware = (
    req: http.IncomingMessage,
    res: http.ServerResponse,
    next: () => void
  ) => {
    const pathname = (req.url || '').split('?')[0];
    if (pathname === '/api' || pathname.startsWith('/api/')) {
      void forwardNodeRequestToWorker(req, res, {
        GROQ_API_KEY: envVars.GROQ_API_KEY || process.env.GROQ_API_KEY,
        GROQ_PROXY_REQUIRE_AUTH:
          envVars.GROQ_PROXY_REQUIRE_AUTH || process.env.GROQ_PROXY_REQUIRE_AUTH,
        AUTH_SECRET: envVars.AUTH_SECRET || process.env.AUTH_SECRET,
        SITE_URL: envVars.SITE_URL || process.env.SITE_URL,
        ADMIN_API_TOKEN: envVars.ADMIN_API_TOKEN || process.env.ADMIN_API_TOKEN,
        ALLOW_PUBLIC_SIGNUP:
          envVars.ALLOW_PUBLIC_SIGNUP || process.env.ALLOW_PUBLIC_SIGNUP,
      }).catch((err) => {
        console.error('Worker API middleware error:', err);
        if (!res.headersSent) {
          res.statusCode = 500;
          res.setHeader('Content-Type', 'application/json; charset=utf-8');
          res.end(JSON.stringify({ ok: false, error: 'Error interno en el servidor local.' }));
        }
      });
      return;
    }
    next();
  };

  return {
    name: 'odontohelper-cloudflare-worker-dev',
    configureServer(server) {
      server.middlewares.use(apiMiddleware);
    },
    configurePreviewServer(server) {
      server.middlewares.use(apiMiddleware);
    },
  };
}

export default defineConfig(({ mode }) => {
  const envVars = loadEnv(mode, process.cwd(), '');

  return {
    appType: 'spa' as const,
    plugins: [
      cloudflareWorkerDevPlugin(envVars),
      react(),
      tailwindcss(),
      VitePWA({
        // La actualización se avisa dentro de la app y la aplica el usuario al
        // recargar, para no interrumpir una grabación o una ficha sin guardar.
        registerType: 'prompt',
        includeAssets: ['favicon.ico', 'apple-touch-icon.png', 'icon.svg'],
        manifest: {
          id: '/',
          lang: 'es',
          name: 'OdontoHelper - Software Odontológico en la Nube',
          short_name: 'OdontoHelper',
          description:
            'Historias clínicas odontológicas, odontograma FDI, agenda y dictado por voz en la nube con Cloudflare y Groq.',
          theme_color: '#0d9488',
          background_color: '#FAFAF8',
          display: 'standalone',
          start_url: '/',
          scope: '/',
          icons: [
            {
              src: '/pwa-192x192.png',
              sizes: '192x192',
              type: 'image/png',
              purpose: 'any',
            },
            {
              src: '/pwa-512x512.png',
              sizes: '512x512',
              type: 'image/png',
              purpose: 'any',
            },
            {
              src: '/pwa-maskable-512x512.png',
              sizes: '512x512',
              type: 'image/png',
              purpose: 'maskable',
            },
          ],
        },
        workbox: {
          // En modo 'prompt' el nuevo service worker queda esperando y se activa
          // cuando el usuario acepta recargar (updateSW). No forzamos skipWaiting
          // ni clientsClaim automáticos para evitar recargas en medio de una consulta.
          skipWaiting: false,
          clientsClaim: false,
          // Las navegaciones van primero a la red (con respaldo offline en caché)
          // para que un deploy nuevo nunca quede servido por un index.html viejo
          // que apunte a chunks ya inexistentes. El service worker nuevo sigue
          // esperando confirmación antes de activarse.
          navigateFallback: null,
          // Precarga solo el shell público (entrada + CSS). Los chunks de vistas
          // clínicas se cachean bajo demanda al visitarlos, para no descargar
          // ~1,3 MB en la primera visita a la landing.
          globPatterns: ['manifest.webmanifest', 'assets/index-*.js', 'assets/index-*.css'],
          runtimeCaching: [
            {
              urlPattern: ({ request, url }) =>
                request.mode === 'navigate' &&
                url.origin === location.origin &&
                !url.pathname.startsWith('/api/') &&
                !/\.[^/]+$/.test(url.pathname),
              handler: 'NetworkFirst',
              options: {
                cacheName: 'odontohelper-pages-v1',
                networkTimeoutSeconds: 4,
                expiration: {
                  maxEntries: 8,
                  maxAgeSeconds: 7 * 24 * 60 * 60,
                },
                cacheableResponse: {
                  statuses: [0, 200],
                },
              },
            },
            {
              urlPattern: /\/assets\/.*\.(?:js|css|woff2?|png|jpe?g|webp|svg)$/i,
              handler: 'CacheFirst',
              options: {
                cacheName: 'odontohelper-assets-v2',
                expiration: {
                  maxEntries: 120,
                  maxAgeSeconds: 30 * 24 * 60 * 60,
                },
                cacheableResponse: {
                  statuses: [0, 200],
                },
              },
            },
          ],
        },
        devOptions: {
          enabled: false,
        },
      }),
    ],
    resolve: {
      alias: {
        '@': path.resolve(import.meta.dirname || '.', '.'),
      },
      dedupe: ['react', 'react-dom', 'react/jsx-runtime', 'react/jsx-dev-runtime'],
    },
    optimizeDeps: {
      include: [
        'react',
        'react-dom',
        'react-dom/client',
        'react/jsx-runtime',
        'react/jsx-dev-runtime',
        'lucide-react',
        'zustand',
      ],
    },
    server: {
      host: '0.0.0.0',
      port: 3000,
      allowedHosts: true as const,
      headers: {
        'Cross-Origin-Opener-Policy': 'same-origin-allow-popups',
        'Referrer-Policy': 'no-referrer',
      },
      hmr: process.env.DISABLE_HMR !== 'true',
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
    preview: {
      host: '0.0.0.0',
      port: 3000,
      allowedHosts: true as const,
      headers: {
        'Cross-Origin-Opener-Policy': 'same-origin-allow-popups',
        'Referrer-Policy': 'no-referrer',
      },
    },
  };
});
