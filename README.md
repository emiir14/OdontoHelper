# OdontoHelper — Software Odontológico Multi-Consultorio con Dictado por Voz

**OdontoHelper** es una aplicación web progresiva (PWA) para consultorios y clínicas odontológicas en Uruguay, ejecutada **100% en Cloudflare (Workers + Static Assets + Cloudflare D1)** dentro del free tier y con **Groq** como único proveedor de transcripción de audio a texto.

---

## Características Principales

- **100% en Cloudflare Free Tier:** Frontend React + API REST en un único Cloudflare Worker con Cloudflare D1 (SQLite distribuido), autenticación propia con hash PBKDF2-SHA256 y sesiones `HttpOnly` persistidas en D1.
- **Aislamiento Multi-Tenant estricto:** Cada consultorio opera en su propio `workspace_id`, con soporte para múltiples profesionales, agenda, odontograma FDI, periodontograma, evoluciones, presupuestos, caja diaria (`$ UYU` / `USD`), órdenes de laboratorio y derivación segura por enlace compartido.
- **Dictado por Voz Clínico con Groq:** Captura mediante `AudioWorklet` en PCM Int16 mono a 16 kHz mantenido únicamente en RAM de sesión (`MemoryAudioStore`), enviado en bloques de hasta 2 minutos al proxy `/api/groq-transcribe` en el Worker (`whisper-large-v3-turbo`). La clave `GROQ_API_KEY` nunca se expone al navegador.
- **Glosario Odontológico y Filtro de Alucinaciones:** Limpia frases parásitas de transcripción y corrige terminología odontológica (conductometría, obturación, amalgama, periodonto, piezas FDI, etc.).
- **Carga Única (`GET /api/bootstrap`) e Índices Incrementales:** Un solo endpoint inicializa todo el espacio de trabajo autenticado y las mutaciones actualizan índices en memoria sin recargas completas.
- **Dominio Personalizado:** Producción opera en `https://odontohelper.app` (apex y `www`) sin fallback `workers.dev`; los dominios están versionados en `wrangler.jsonc` y el build fija `VITE_SITE_URL`.

---

## Requisitos Previos

- Node.js 22.12 o superior (utiliza `node:sqlite` nativo para ejecutar exactamente la misma lógica D1 en desarrollo local y pruebas). Recomendado Node 24 LTS.
- Cuenta de Cloudflare (`wrangler`) para desplegar Workers + D1. Funciona en free tier; Workers Paid (USD 5/mes) es recomendable para producción.
- Clave de Groq (`GROQ_API_KEY`) obtenida en [console.groq.com](https://console.groq.com/keys). Es una sola clave del servidor: la cuota se controla por consultorio en D1.

---

## Desarrollo Local y Pruebas

1. **Instalar dependencias:**
   ```bash
   npm install
   ```

2. **Iniciar servidor de desarrollo (Vite + Worker API + SQLite local en `.data/`):**
   ```bash
   npm run dev
   ```
   Abrí `http://localhost:3000`. Podés ingresar con la cuenta demo (`drtest` / `test`), que incluye 2 pacientes completos y 1 proveedor inicializados automáticamente.

3. **Ejecutar tests (Vitest):**
   ```bash
   npm test
   ```

4. **Compilar frontend para producción:**
   ```bash
   npm run build
   ```

---

## Despliegue en Cloudflare

La guía completa, paso a paso, está en **[DEPLOY.md](DEPLOY.md)**. Resumen:

```bash
npx wrangler login
npm run db:create        # copiar database_id en wrangler.jsonc
npm run db:migrate       # migraciones + seed demo
npx wrangler secret put GROQ_API_KEY
npx wrangler secret put ADMIN_API_TOKEN   # autoriza crear invitaciones de alta
npm run deploy
```

Verificación: `GET /api/health` debe devolver `ok: true` y `groqProxyConfigured: true`.

El registro público está cerrado. La landing ofrece **Agendar demo** por WhatsApp y las cuentas
se crean con una invitación de un solo uso:

```bash
npm run invite -- --email dra@consultorio.uy --name "Dra. Ana Pérez" --plan base
```

El comando imprime el link `/registro?invite=...` para compartir. Ver [DEPLOY.md](DEPLOY.md) §8.1.

Seguimiento de consumo de dictado por consultorio:

```bash
npm run usage:report
```

### Pruebas y entorno de staging

- Cada PR y rama ejecuta `lint`, `schema:check`, tests y build en GitHub Actions
  (`.github/workflows/ci.yml`).
- `main` se valida y despliega a producción con `.github/workflows/deploy.yml`.
- El entorno de staging es un Worker y una D1 separados (`odontohelper-staging` /
  `odontohelper-staging-db`, sin datos reales). Se despliega manualmente desde
  **Actions → Deploy a Staging** o con:

```bash
npx wrangler d1 migrations apply DB --remote --env staging
npm run build
npx wrangler deploy --env staging
```

- Archivos clínicos de pacientes:
  - **Límite de 15 MB por archivo** y allowlist estricta validada por firma binaria
    en el servidor: JPG, PNG, WebP, PDF y DICOM. El MIME declarado por el
    navegador no se confía.
  - **Fotos clínicas**: se optimizan en el navegador (máx. 2560 px, WebP/JPEG de
    alta calidad, sin EXIF/GPS) y generan una miniatura liviana. Se guarda una
    sola copia optimizada.
  - **Radiografías, PDF y DICOM**: se guardan intactos, sin recomprimir.
  - Con R2 (`FILES_BUCKET`): objetos privados en `odontohelper-files`
    (producción) y `odontohelper-staging-files` (staging), con hash SHA-256 y
    deduplicación por paciente, cuota por consultorio (1 GiB por defecto,
    `PATIENT_FILES_QUOTA_BYTES`), límite de 60 subidas cada 10 minutos por
    consultorio (`PATIENT_FILES_UPLOAD_LIMIT_PER_10MIN`) y kill switch de
    subidas (`FILES_UPLOADS_DISABLED=1`).
  - Sin R2 configurado, los archivos chicos se siguen guardando como data URL en
    D1 (límite ~1,3 MB por fila de D1); las fotos igual se optimizan en el
    cliente.

---

## Documentación Técnica

- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md): Arquitectura por capas en Cloudflare Workers + D1, multi-tenancy y flujo de audio/Groq.
- [docs/DECISIONS.md](docs/DECISIONS.md): Decisiones técnicas vigentes tras la migración a Cloudflare y Groq.
- [docs/PRIVACY.md](docs/PRIVACY.md): Política de privacidad clínica y consentimiento informado para dictado con Groq.
