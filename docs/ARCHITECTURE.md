# Arquitectura del Sistema - OdontoHelper

**OdontoHelper** está construida bajo principios de **Clean Architecture** y ejecutada íntegramente en **Cloudflare Workers + Static Assets + Cloudflare D1**, con **Groq** como único proveedor de transcripción de voz.

---

## 1. Diagrama de Capas

```
┌──────────────────────────────────────────────────────────┐
│                     UI & VISTAS                          │
│  (React 19 + Vite + Tailwind · Landing, EMR, Dictado)    │
└────────────────────────────┬─────────────────────────────┘
                             │
┌────────────────────────────▼─────────────────────────────┐
│                 GESTOR DE ESTADO (Zustand)               │
│   useAppStore.ts (Bootstrap único + índices incrementales)│
└──────────────┬─────────────────────────────┬─────────────┘
               │                             │
┌──────────────▼─────────────┐ ┌─────────────▼─────────────┐
│    AUDIO EN RAM DE SESIÓN  │ │   TRANSCRIPCIÓN EN NUBE   │
│   RecordingController.ts   │ │   GroqClient / Pipeline   │
│   MemoryAudioStore.ts      │ │   (Bloques ≤ 2 min)       │
└──────────────┬─────────────┘ └─────────────┬─────────────┘
               │                             │
               └──────────────┬──────────────┘
                              │
┌─────────────────────────────▼────────────────────────────┐
│         CLOUDFLARE WORKER (/worker/router.ts)            │
│   Auth PBKDF2 + Cookies HttpOnly · API REST · Groq Proxy │
└─────────────────────────────┬────────────────────────────┘
                              │
┌─────────────────────────────▼────────────────────────────┐
│              CLOUDFLARE D1 (Multi-Tenant SQLite)         │
│   Tablas aisladas por workspace_id (/migrations/*.sql)   │
└──────────────────────────────────────────────────────────┘
```

---

## 2. Descripción de Componentes

### A. Backend Unificado (`/worker/`)
- **`index.ts`:** Entrada de Cloudflare Worker que atiende `/api/*` y sirve los archivos estáticos de `dist/` mediante el binding `ASSETS` con fallback SPA.
- **`router.ts`:** Router HTTP único utilizado tanto por Cloudflare Workers en producción como por Vite/Express (`node:sqlite` via `nodeSqliteD1.ts`) en desarrollo y tests.
- **`crypto.ts`:** Hash de contraseñas PBKDF2-SHA256 con salt aleatorio (Web Crypto API estándar compatible con Workers y Node) y verificación en tiempo constante.
- **`schema.ts` & `/migrations/`:** Esquema completo D1 (`0001_init.sql`) y seed inicial (`0002_seed.sql`) con usuario demo (`drtest`), 2 pacientes completos y 1 proveedor.

### B. Adaptadores y Estado (`/src/adapters/` y `/src/store/`)
- **`CloudflareClient.ts` & `CloudflareRepositories.ts`:** Cliente REST autenticado por cookie `HttpOnly` + Bearer fallback para sesiones en iframes. Carga todo el consultorio en una única llamada `GET /api/bootstrap`.
- **`MemoryAudioStore.ts`:** Almacena PCM 16 kHz Int16 únicamente en memoria RAM durante la sesión para reproducción, exportación `.wav` y envío a Groq sin persistir bases de datos locales en el navegador.

### C. Dominio Clínico (`/src/core/`)
- **`clinic/`:** Helpers unificados (moneda, fechas locales `toLocalIsoDate`, indexación incremental `buildClinicPatientIndexes`, planes y feeds ICS).
- **`transcription/groq/`:** Codificación WAV, recorte en bloques de hasta 120 s, glosario odontológico y filtro de alucinaciones.
