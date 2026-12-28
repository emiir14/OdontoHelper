# Despliegue de OdontoHelper en Cloudflare

Guía operativa para dejar la app publicada, con D1, Groq y el seguimiento de consumo.
Seguí los pasos en orden: cada uno indica qué ejecutás vos y qué resultado tenés que ver.

---

## 0. Antes de empezar: tres decisiones

### 0.1 Los límites de Cloudflare son por cuenta, no por proyecto

Workers, D1 y R2 tienen un free tier **por cuenta de Cloudflare**. Si en la misma cuenta
tenés otro proyecto desplegado, ambos comparten el mismo cupo (por ejemplo, las
100.000 requests/día de Workers Free o las 5 bases D1).

Si querés cupos separados, usá una cuenta distinta por producto.

### 0.2 Free tier vs. Workers Paid (USD 5/mes)

El free tier alcanza para los 5 consultorios iniciales, pero tiene dos techos que duelen
en un login con PBKDF2-SHA256 (100.000 iteraciones):

| | Free | Paid (USD 5/mes) |
|---|---|---|
| Requests | 100.000/día (error 1027 al superarlo) | Sin tope práctico |
| CPU por request | 10 ms | 30 s |
| Logs | Limitados | Incluidos |

Puntos clave del free tier:

- **No se pasa solo al plan pago.** Cloudflare nunca cobra ni cambia de plan
  automáticamente: al superar las 100.000 requests/día devuelve error 1027 hasta las
  00:00 UTC del día siguiente. Vos activás Paid manualmente desde el dashboard.
- Los **assets estáticos no consumen** la cuota de Workers: el HTML, JS, CSS e imágenes
  los sirve la CDN gratis e ilimitada. Solo `/api/*` invoca el Worker.
- La app no se vuelve lenta por estar en free. Lo único riesgoso son los endpoints de
  login/registro (PBKDF2 puede acercarse a los 10 ms de CPU y, si se pasa, devuelve
  error 1102). El dictado y las consultas D1 esperan red, no CPU.
- Si activás Paid, configurá un **spending limit** en el dashboard para no llevarte
  sorpresas.

Recomendación: arrancar en free para validar, y pasar a Paid antes de abrir la venta
de planes. No es obligatorio que todo sea free tier.

### 0.3 Groq: una sola clave del servidor, cuota por consultorio

- **No** se crea una `GROQ_API_KEY` por usuario. Se usa **una única clave** guardada como
  secreto del Worker.
- El límite del free tier de Groq es **por organización**: 2 h/hora, 8 h/día y
  2.000 requests/día para `whisper-large-v3-turbo`. No importa cuántos usuarios haya.
- 5 consultorios × 50 h/mes **no entran** en el free tier de Groq. Cuando empieces a
  cobrar planes, pasá la organización de Groq a pago (se paga por hora de audio).
- La app ya controla el consumo **por workspace** en D1 (`recording_usage_daily`), con
  topes diarios y mensuales según el plan. El navegador informa los segundos grabados y
  el Worker bloquea antes de llamar a Groq cuando se agota el cupo.

---

## 1. Requisitos

- Node.js **22.12 o superior** (recomendado 24 LTS; wrangler lo exige).
- Cuenta de Cloudflare.
- Clave de Groq: <https://console.groq.com/keys>.

## 2. Instalar dependencias

```bash
npm install
```

> El warning de `glob` viene de `workbox-build` y no se puede resolver sin actualización upstream.

## 3. Iniciar sesión en Cloudflare

```bash
npx wrangler login
```

Se abre el navegador y autorizás el CLI con tu cuenta. **No compartas tu contraseña de
Cloudflare ni un API token por chat o correo**: con `wrangler login` alcanza, y el token
queda guardado solo en tu máquina.

En CI, en lugar del login interactivo:

```bash
export CLOUDFLARE_API_TOKEN=...      # PowerShell: $env:CLOUDFLARE_API_TOKEN="..."
export CLOUDFLARE_ACCOUNT_ID=...
```

Si alguna vez pegás un token en un chat, revocalo en
<https://dash.cloudflare.com/profile/api-tokens> y generá otro.

## 4. Crear la base D1 (una sola vez)

```bash
npm run db:create
```

La salida incluye un `database_id`. Copialo en `wrangler.jsonc`:

```jsonc
"database_id": "xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx"
```

Si `wrangler` te ofrece agregarlo solo, decile **no** (o elegí el binding `DB`): si aceptás
con otro nombre crea una segunda entrada y el Worker sigue apuntando a la placeholder.

Si la base ya existe, listá las bases con `npx wrangler d1 list` y reutilizá su id.

> Al cambiar el `database_id`, la base local de `wrangler` cambia de archivo: volvé a
> correr `npm run db:migrate:local` para tener datos en desarrollo.

## 5. Aplicar migraciones

```bash
npm run db:migrate
```

Crea tablas, índices y los datos demo (usuario `drtest` / `test`). Es idempotente:
podés volver a ejecutarlo sin romper nada.

## 6. Cargar la clave de Groq como secreto

Opción A (recomendada): pegala en `.dev.vars` y subila sin exponerla en la terminal.

```bash
copy .dev.vars.example .dev.vars     # si todavía no existe
# editá .dev.vars y completá GROQ_API_KEY=gsk_...
npm run secret:groq
```

Opción B: cargarla a mano.

```bash
npx wrangler secret put GROQ_API_KEY
```

Pegá la clave cuando la pida. En ambos casos queda cifrada en Cloudflare y **no** viaja al
navegador. No la pongas en `wrangler.jsonc` ni en `.env` para producción: `.dev.vars` está
en `.gitignore` y es solo para tu máquina.

La clave es la misma para todos los consultorios. Si todavía no tenés una, creala en
<https://console.groq.com/keys>.

## 7. Compilar y desplegar

```bash
npm run deploy
```

El script hace `vite build` y `wrangler deploy`. Producción se publica en
`https://odontohelper.app` (y `https://www.odontohelper.app`) según los `routes` de
`wrangler.jsonc`. El fallback `workers.dev` está desactivado en producción; solo el
entorno `staging` conserva su URL `odontohelper-staging.<subdominio>.workers.dev`.

### 7.1 Despliegue automático con GitHub Actions

El repo incluye `.github/workflows/deploy.yml`, que en **cada push a `main`** (y también
a mano desde la pestaña *Actions*) hace:

1. `npm ci` e instalación de dependencias.
2. `npm run lint` y `npx vitest run` (si falla, no se despliega).
3. `wrangler d1 migrations apply odontohelper-db --remote`: aplica **solo** las
   migraciones nuevas. Si no hay archivos nuevos, no hace nada.
4. `npm run build`.
5. `wrangler deploy`.

Para que funcione, una sola vez:

1. Creá un **API Token** en <https://dash.cloudflare.com/profile/api-tokens> con la
   plantilla **Edit Cloudflare Workers** y agregá el permiso **D1 → Edit**. Copiá el token.
2. En GitHub: repositorio → *Settings* → *Secrets and variables* → *Actions* →
   *New repository secret*, y agregá:
   - `CLOUDFLARE_API_TOKEN` = el token del paso 1.
   - `CLOUDFLARE_ACCOUNT_ID` = `c9b3141135917789810f6064c39c2a15`.
3. Listo: el próximo push a `main` despliega solo. Los secretos del Worker
   (`GROQ_API_KEY`) no se tocan ni se borran en cada deploy.

> Los secretos nunca se guardan en el repo ni se muestran en los logs. El token del
> paso 1 se puede revocar cuando quieras desde el dashboard de Cloudflare.

## 8. Verificar el despliegue

```bash
curl https://odontohelper.app/api/health
```

Tenés que ver:

```json
{
  "ok": true,
  "status": "ok",
  "databaseReady": true,
  "groqProxyConfigured": true
}
```

Después, en el navegador:

1. Entrá con la cuenta demo (`drtest` / `test`) o con una cuenta creada por invitación.
2. Dictá 30 segundos y verificá que aparezca el texto.
3. Corré `npm run usage:report` y confirmá que el consumo figura con la duración real.

### 8.1 Alta de usuarios reales por invitación

El registro público está cerrado: `/registro` solo funciona con un link de invitación y
`POST /api/auth/register` responde `403 SIGNUP_INVITE_REQUIRED` si no recibe `inviteToken`.
La landing y la pantalla de acceso ofrecen **Agendar demo** por WhatsApp.

**Primer usuario real:**

1. Cargá el secreto que autoriza la creación de invitaciones:
   ```bash
   npx wrangler secret put ADMIN_API_TOKEN
   ```
   Usá una cadena larga y aleatoria (por ejemplo, 32+ caracteres).
2. Creá la invitación desde tu máquina:
   ```bash
   set ADMIN_API_TOKEN=la-clave-que-cargaste
   npm run invite -- --email dra@consultorio.uy --name "Dra. Ana Pérez" --plan base
   ```
   En PowerShell también podés usar `$env:ADMIN_API_TOKEN="..."` antes del comando.
3. El script imprime el link `https://tu-dominio/registro?invite=...`. Compartilo por
   WhatsApp o email. La persona define su contraseña, su consultorio y queda con un
   workspace propio, su profesional titular y la prueba correspondiente.
4. Cada link se usa una sola vez y vence a los 7 días por defecto (`--days 1..30`).

Si preferís hacerlo por HTTP:

```bash
curl -X POST https://tu-dominio/api/admin/invitations \
  -H "Content-Type: application/json" \
  -H "x-admin-token: $ADMIN_API_TOKEN" \
  -d '{"email":"dra@consultorio.uy","fullName":"Dra. Ana Pérez","intendedPlan":"base","expiresInDays":7}'
```

**Demo por WhatsApp:** el número comercial por defecto es `5493517887715` (Argentina,
formato internacional sin `+`). Se puede pisar en el build con
`VITE_DEMO_WHATSAPP_NUMBER=5493517887715` o cambiando
`URUGUAY_BANK_TRANSFER_INFO` en `src/core/clinic/subscriptionPlans.ts`.

### 8.2 Emails transaccionales (Resend)

El Worker envía las invitaciones, el aviso de cambio de contraseña y los links de
recuperación de contraseña con la API HTTP de Resend (no usa el binding `send_email` de
Cloudflare). El plan Free de Resend incluye
3.000 mails/mes (máximo 100/día) y permite verificar dominios propios.

1. Crear una cuenta en Resend y agregar `odontohelper.app` en **Domains**. Cargar en
   Cloudflare → DNS los registros que indique Resend (DKIM/SPF y el DMARC recomendado),
   verificar el dominio y activar **Enable sending**. No hace falta activar
   **Enable receiving**.
2. Para recibir respuestas en `hola@odontohelper.app`, activar Cloudflare → `odontohelper.app`
   → **Email** → **Email Routing**, verificar el destino deseado y crear la regla
   `hola@odontohelper.app → destino`.
3. Crear una API key de Resend con permiso **Sending access** y cargarla como secreto:
   ```bash
   npx wrangler secret put RESEND_API_KEY
   ```
4. `wrangler.jsonc` define `EMAIL_FROM` como
   `OdontoHelper <hola@odontohelper.app>` (se puede cambiar por otra dirección del
   dominio verificado).
5. Desplegar con `npm run deploy`.

Mientras no esté configurado `RESEND_API_KEY`, la invitación **igual se crea**: la API
devuelve `emailStatus: "not-configured"` y el link para compartir a mano por WhatsApp. Si
Resend falla, devuelve `emailStatus: "failed"` y el link sigue disponible. El aviso de
cambio de contraseña tampoco bloquea el cambio si el envío falla; la respuesta incluye
`emailStatus`.

### 8.3 Contraseña y recuperación

- Cada usuario cambia su contraseña desde **Perfil → Cambiar contraseña de acceso**
  (pide la actual y una nueva de 8+ caracteres; se guarda con PBKDF2-SHA256). Si el envío
  está configurado, se manda un aviso por email a la dirección de la cuenta.
- En **/login → ¿Olvidaste tu contraseña?** el usuario ingresa su correo y recibe un link
  a **/restablecer?token=...** válido por 1 hora y de un solo uso. La respuesta de la API
  es siempre genérica para no revelar si el correo existe; el token se guarda hasheado
  (SHA-256) en `password_reset_tokens` y pedir un link nuevo invalida los anteriores.
  Al guardar la nueva contraseña (mínimo 8 caracteres) se invalida el link y se cierran
  todas las sesiones abiertas de esa cuenta; el usuario vuelve al login con la nueva.
  Las rutas públicas son `POST /api/auth/forgot-password`,
  `GET /api/auth/password-reset?token=...` y `POST /api/auth/password-reset`, con rate
  limit por IP igual que el resto de las rutas de autenticación. Si Resend no está
  configurado o falla, la respuesta sigue siendo genérica y el token queda creado en D1
  (el link se puede reenviar o entregar a mano desde soporte).

### 8.4 Google Calendar (sincronización directa opcional)

La agenda siempre permite **suscribir un calendario ICS** (Apple Calendar, Google Calendar
u otro cliente) mediante un enlace privado; eso no requiere configuración extra.

La **sincronización directa** (crear/actualizar/borrar eventos en Google Calendar con
OAuth) usa el flujo `authorization code + PKCE` del lado del servidor: el Worker hace el
intercambio, guarda el **refresh token cifrado con AES-GCM** en D1 y renueva los access
tokens solo. El profesional conecta una vez y el navegador nunca ve el refresh token.
Sin configuración, la app muestra “La configuración de Google Calendar no está disponible
en este entorno” y el resto de la agenda sigue funcionando.

Todo es gratuito y no requiere tarjeta (Calendar API Standard Tier + OAuth sin
verificación para hasta 100 usuarios). Para habilitarla:

1. En <https://console.cloud.google.com> creá un proyecto (o usá uno existente) y en
   *APIs y servicios* habilitá **Google Calendar API**.
2. En *Google Auth Platform* → *Audiencia* (pantalla de consentimiento OAuth), elegí
   tipo **External** y agregá los scopes `openid`, `email` y
   `https://www.googleapis.com/auth/calendar.events`. Después tocá **Publicar app**
   (*In production*): sin verificación permite hasta 100 usuarios, que ven una vez el
   aviso “Google no verificó esta app” y continúan. No la dejes en *Testing*: ahí los
   refresh tokens expiran a los 7 días y hay que cargar cada usuario a mano.
3. En *Clientes* → **Crear cliente de OAuth** → tipo **Aplicación web**, agregá en
   *URIs de redireccionamiento autorizados*:
   `https://odontohelper.app/api/calendar/google/callback`
   (y `https://www.odontohelper.app/api/calendar/google/callback` si se entra por `www`,
   o `http://localhost:3000/...` si se usa en local). No se necesitan orígenes JavaScript
   autorizados.
4. Cargá los 3 secretos del Worker:
   ```bash
   npx wrangler secret put GOOGLE_OAUTH_CLIENT_ID
   npx wrangler secret put GOOGLE_OAUTH_CLIENT_SECRET
   npx wrangler secret put GOOGLE_TOKEN_KEY   # p. ej. `openssl rand -hex 32`
   ```
   `GOOGLE_TOKEN_KEY` cifra los refresh tokens en D1: no la cambies sin avisar (si
   cambia, las conexiones existentes se invalidan y hay que reconectar). En local, los
   mismos nombres van en `.dev.vars`.
5. Redesplegá. No hace falta ningún `VITE_*`: el build ya no incluye Firebase. La app
   consulta `/api/calendar/google/status` y, si los secretos faltan, oculta la conexión
   directa y deja disponible el enlace ICS.

Notas: cada profesional conecta su propia cuenta (la conexión es por usuario +
consultorio); “Desconectar” revoca el token en Google y borra la conexión local. El feed
ICS sigue disponible como alternativa sin configuración.

## 9. Dominio personalizado

Producción usa `https://odontohelper.app` y `https://www.odontohelper.app` con el Worker
`odontohelper`, y `workers_dev: false` para no exponerlo en `*.workers.dev`. Los custom
domains y `SITE_URL` están versionados en `wrangler.jsonc` (`routes` con
`custom_domain: true`); el entorno `staging` define `routes: []` y `workers_dev: true`
para no heredar ni reasignar el dominio en sus deploys y conservar su URL de pruebas.

El flujo completo la primera vez es:

1. Agregar la zona del dominio en Cloudflare (plan Free) y cambiar en el registrador los
   nameservers por los dos que asigne Cloudflare.
2. Esperar a que la zona quede **Active**. No hace falta crear registros A/CNAME a mano:
   Cloudflare los crea al conectar el custom domain del Worker.
3. Desplegar producción (`npx wrangler deploy` o push a `main`). El deploy conecta los
   `routes` y Cloudflare emite/renueva el certificado automáticamente.
4. Verificar `https://odontohelper.app/api/health`, la portada y `/registro`.
5. En Google Cloud Console, agregar
   `https://odontohelper.app/api/calendar/google/callback` en **Authorized redirect URIs**
   del cliente OAuth. El Worker arma el `redirect_uri` con el origen de la petición.
6. El build de producción usa `VITE_SITE_URL=https://odontohelper.app` (definido en
   `.github/workflows/deploy.yml`) para canonical, Open Graph y enlaces de la app.
   `SITE_URL` en el Worker hace que las invitaciones nuevas usen el dominio propio.

---

## 10. Desarrollo local

```bash
copy .dev.vars.example .dev.vars   # PowerShell
npm run dev
```

- `npm run dev` levanta Vite en `http://localhost:3000` y ejecuta el Worker real contra
  SQLite nativo en `.data/`. Es el flujo más cómodo para desarrollar.
- `npm run worker:dev` compila y levanta `wrangler dev` (equivalente a producción).
- Para borrar la base local: eliminá la carpeta `.data/`.

`.dev.vars` está en `.gitignore`: nunca se sube al repo.

---

## 11. Seguimiento del consumo de Groq

### 11.1 Cómo se controla hoy

- El consumo se registra en `recording_usage_daily` **por workspace** (cada cuenta creada
  tiene su propio workspace). El navegador informa los segundos grabados cada
  10 s y al importar un audio; el Worker rechaza el pedido antes de llamar a Groq si la
  cuota ya está agotada.
- Topes por plan: 50 h/mes (Profesional), 75 h/mes (Extra), 200 h/mes (Mega).
- **Todos los workspaces en prueba tienen 1 h/día** (los 5 Fundadores durante 30 días y
  cualquier cuenta nueva durante sus 7 días). La demo no tiene tope.
- El tope se puede cambiar en `src/core/clinic/subscriptionPlans.ts`
  (`TRIAL_DAILY_RECORDING_SEC` y `FOUNDING_PROMO_DAILY_RECORDING_SEC`).
- El "día" del tope se reinicia a **medianoche de Argentina (UTC-3)**, no a medianoche
  UTC, para que nadie gane una hora extra de noche. Se define en
  `worker/quotaTime.ts` (`QUOTA_UTC_OFFSET_MINUTES`, por defecto `-180`).
- Al activar un plan pago, además de cambiar `plan_tier` hay que dejar
  `daily_recording_limit_sec = NULL` para que no quede el tope de 1 h/día.

### 11.2 Reporte por consultorio (operador)

```bash
npm run usage:report                # producción (D1 remoto)
npm run usage:report:local          # base SQLite local
node scripts/usage-report.mjs --month=2026-11
node scripts/usage-report.mjs --tz-offset=-180   # si cambiás el huso del tope diario
```

> En PowerShell 5.1, `npm run usage:report -- --month=2026-11` pierde los argumentos.
> Usá `node scripts/usage-report.mjs --month=2026-11` o `npm run usage:report "--" "--month=2026-11"`.

Muestra, por usuario/consultorio: email del titular, slot de Fundador, plan, estado,
fecha de vencimiento, cuánto le resta, horas de hoy con su tope, horas del mes con su
tope y porcentaje usado.
Requiere `wrangler login` o las variables `CLOUDFLARE_API_TOKEN` / `CLOUDFLARE_ACCOUNT_ID`.

### 11.3 Vencimiento, avisos y modo solo lectura

La vigencia se calcula por workspace con `evaluateSubscriptionStatus`:

| Situación | Cuándo avisa |
|---|---|
| Prueba gratuita de 7 días | 3 días antes |
| Plan mes a mes | 1 semana antes |
| Plan de 4 o 12 meses | 1 mes y 1 semana antes |
| Último día | Aviso crítico (menos de 24 h) |

Los umbrales están en `src/core/clinic/subscriptionPlans.ts`
(`TRIAL_WARNING_DAYS`, `MONTHLY_PLAN_WARNING_DAYS`, `MULTI_MONTH_PLAN_WARNING_DAYS`).

Al vencer, el Worker pasa la cuenta a **solo lectura**: se permiten `GET` (consultar,
exportar, descargar respaldo) y las rutas de login, logout, cambio y recuperación de
contraseña e informe de la transferencia; cualquier otra escritura devuelve `403` con código
`SUBSCRIPTION_EXPIRED`. El dictado y el consumo de Groq quedan bloqueados. Al registrar
una transferencia y activar el plan, la cuenta vuelve a escribir normalmente.

> La alerta del cliente y el bloqueo del servidor usan la misma regla: no hace falta
> tocar la base para que una cuenta vencida quede en solo lectura.

### 11.4 Consumo real de la organización en Groq

El reporte anterior mide el consumo **por consultorio**. El límite de Groq es **global de
la organización**, así que compará el total del reporte contra:

- <https://console.groq.com/usage> (consumo y límites en vivo).
- Encabezados `x-ratelimit-remaining-*` que el proxy devuelve al navegador.

Regla práctica: si el total del mes se acerca al 80 % de lo que permite tu plan de Groq,
ampliá el plan antes de sumar consultorios.

---

## 12. Operación

| Necesidad | Comando |
|---|---|
| Ver logs en vivo | `npx wrangler tail` |
| Ver despliegues | `npx wrangler deployments list` |
| Volver a la versión anterior | `npx wrangler rollback` |
| Exportar/backup de D1 | `npx wrangler d1 export odontohelper-db --remote --output backup.sql` |
| Deshabilitar el ingreso demo | `npx wrangler secret put ALLOW_DEMO_LOGIN` y cargar `0` |
| Crear invitación de alta | `npm run invite -- --email ... --name ... --plan base` |
| Ver invitaciones pendientes | `npx wrangler d1 execute odontohelper-db --remote --command "SELECT email, expires_at, used_at FROM account_invitations ORDER BY created_at DESC"` |

### R2 para archivos de pacientes (recomendado en producción)

Sin R2, las radiografías y fotos se guardan como data URL dentro de D1 (máximo 2 MB por
fila y 500 MB por base). Para producción:

```bash
npx wrangler r2 bucket create odontohelper-files
```

Descomentá el bloque `r2_buckets` en `wrangler.jsonc` y volvé a desplegar con
`npm run deploy`. Los archivos nuevos se guardan en R2 automáticamente.

---

## 13. Checklist final

- [ ] `database_id` real en `wrangler.jsonc`.
- [ ] `npm run db:migrate` aplicado sin errores.
- [ ] `GROQ_API_KEY` cargada como secreto.
- [ ] `ADMIN_API_TOKEN` cargado como secreto (alta por invitación).
- [ ] `VITE_DEMO_WHATSAPP_NUMBER` definido con el número comercial real.
- [ ] Dominio verificado en Resend, `RESEND_API_KEY` cargada y `EMAIL_FROM` configurado (o decidido compartir links a mano).
- [ ] `/api/health` devuelve `ok: true`, `databaseReady: true` y `groqProxyConfigured: true`.
- [ ] Demo agendada + cuenta creada por invitación + dictado de prueba funcionando.
- [ ] Secretos `GOOGLE_OAUTH_CLIENT_ID`, `GOOGLE_OAUTH_CLIENT_SECRET` y `GOOGLE_TOKEN_KEY` cargados si se quiere habilitar la sincronización directa con Google Calendar (opcional; el enlace ICS funciona sin ellos).
- [ ] `npm run usage:report` muestra el consumo del dictado de prueba.
- [ ] Dominio personalizado y certificado activos (si corresponde).
- [ ] Decidido free tier vs. Workers Paid y Groq free vs. pago antes de vender planes.
