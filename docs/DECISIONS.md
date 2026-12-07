# Registro de Decisiones de Arquitectura (ADR) - OdontoHelper

Este documento resume las decisiones técnicas vigentes de **OdontoHelper**.

---

## 1. Plataforma Única en Cloudflare Workers + D1 (Free Tier)

- **Decisión:** Consolidar frontend estático, API REST, autenticación y base de datos relacional en un único Cloudflare Worker con Cloudflare D1 (`wrangler.jsonc`).
- **Motivo:** Elimina infraestructura dispersa, mantiene costos dentro del tier gratuito de Cloudflare, simplifica el soporte para dominio propio y garantiza baja latencia con un solo endpoint de arranque (`GET /api/bootstrap`).

## 2. Autenticación Propia en D1 (PBKDF2-SHA256 + Cookies HttpOnly)

- **Decisión:** Implementar autenticación multi-tenant propia usando Web Crypto API (`PBKDF2-SHA256`) y tabla `auth_sessions`, aceptando cookies `HttpOnly` y header `Authorization: Bearer` como respaldo para vistas embebidas.
- **Motivo:** Aísla cada consultorio mediante `workspace_id` en el servidor sin dependencias externas ni límites de terceros.

## 3. Transcripción Exclusiva con Groq (`whisper-large-v3-turbo`)

- **Decisión:** Utilizar únicamente Groq a través del proxy autenticado `/api/groq-transcribe` en el Worker (`GROQ_API_KEY` en secreto de servidor), dividiendo audios largos en bloques de hasta 2 minutos.
- **Motivo:** Elimina descargas de cientos de megabytes de modelos en el navegador, evita fallos de drivers WebGPU/WASM y ofrece transcripción clínica veloz en cualquier dispositivo web.

## 4. Captura PCM 16 kHz en Memoria RAM (`MemoryAudioStore`)

- **Decisión:** Capturar el micrófono con `AudioWorklet` en PCM Int16 mono 16 kHz y mantener los fragmentos en RAM durante la sesión activa, sin IndexedDB persistente.
- **Motivo:** Permite reproducir la consulta y descargar archivos `.wav` sin dejar copias pesadas ni bases de datos locales acumuladas en el equipo.

## 5. Paridad Local con `node:sqlite`

- **Decisión:** Implementar un adaptador ligero (`worker/nodeSqliteD1.ts`) que expone la misma interfaz de `D1Database` sobre `node:sqlite` en desarrollo y en Vitest.
- **Motivo:** El código del Worker se ejecuta y prueba localmente contra SQLite real sin requerir servicios externos encendidos.
