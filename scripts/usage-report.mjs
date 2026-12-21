#!/usr/bin/env node
/**
 * Reporte de consumo de dictado (Groq / Whisper) por consultorio.
 *
 * Uso:
 *   npm run usage:report              # producción (D1 remoto)
 *   npm run usage:report -- --local   # base SQLite local de `wrangler dev`
 *   npm run usage:report -- --month=2026-11
 *   npm run usage:report -- --db=odontohelper-db
 *
 * Requiere `wrangler login` (o CLOUDFLARE_API_TOKEN + CLOUDFLARE_ACCOUNT_ID).
 * Los datos salen de `recording_usage_daily`, la misma tabla que aplica las cuotas.
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

// Debe coincidir con BASE_PLAN_MONTHLY_RECORDING_HOURS (50) y
// PRO_PLAN_MONTHLY_RECORDING_HOURS (75) de src/core/clinic/subscriptionPlans.ts.
const PLAN_MONTHLY_HOURS = { base: 50, pro: 75, extra: 75 };

function parseArgs(argv) {
  const args = {
    remote: true,
    db: process.env.D1_DATABASE_NAME || 'odontohelper-db',
    tzOffsetMinutes: -180,
  };
  for (const arg of argv) {
    if (arg === '--local') args.remote = false;
    else if (arg === '--remote') args.remote = true;
    else if (arg.startsWith('--month=')) args.month = arg.slice('--month='.length);
    else if (arg.startsWith('--db=')) args.db = arg.slice('--db='.length);
    else if (arg.startsWith('--tz-offset=')) {
      const parsed = Number(arg.slice('--tz-offset='.length));
      if (!Number.isFinite(parsed) || parsed < -840 || parsed > 840) {
        console.error('--tz-offset debe ser un número entre -840 y 840 (minutos).');
        process.exit(1);
      }
      args.tzOffsetMinutes = parsed;
    } else if (arg === '--help' || arg === '-h') args.help = true;
    else {
      console.error(`Argumento no reconocido: ${arg}`);
      process.exit(1);
    }
  }
  return args;
}

// Debe coincidir con QUOTA_UTC_OFFSET_MINUTES de worker/quotaTime.ts.
let tzOffsetMinutes = -180;

function localDayKey(date = new Date()) {
  return new Date(date.getTime() + tzOffsetMinutes * 60_000).toISOString().slice(0, 10);
}

function localMonthKey(date = new Date()) {
  return new Date(date.getTime() + tzOffsetMinutes * 60_000).toISOString().slice(0, 7);
}

function sqlLiteral(value) {
  return `'${String(value).replace(/'/g, "''")}'`;
}

function runD1(args, sql) {
  const wranglerBin = fileURLToPath(new URL('../node_modules/wrangler/bin/wrangler.js', import.meta.url));
  // `--command` en lugar de `--file`: en modo remoto, wrangler devuelve solo el resumen
  // de la ejecución (contadores) cuando se usa `--file`, no las filas.
  const wranglerArgs = [
    'd1',
    'execute',
    args.db,
    args.remote ? '--remote' : '--local',
    '--json',
    '--command',
    sql,
  ];

  const result = fs.existsSync(wranglerBin)
    ? spawnSync(process.execPath, [wranglerBin, ...wranglerArgs], {
        encoding: 'utf8',
        maxBuffer: 32 * 1024 * 1024,
      })
    : spawnSync(process.platform === 'win32' ? 'npx.cmd' : 'npx', ['--no-install', 'wrangler', ...wranglerArgs], {
        encoding: 'utf8',
        shell: process.platform === 'win32',
        maxBuffer: 32 * 1024 * 1024,
      });

  if (result.error) {
    console.error('\nNo se pudo ejecutar wrangler:', result.error.message);
    process.exit(1);
  }

  if (result.status !== 0) {
    const detail = (result.stderr || result.stdout || '').trim();
    console.error('\nNo se pudo consultar D1 con wrangler.');
    if (/not authenticated|login/i.test(detail)) {
      console.error('Ejecutá `npx wrangler login` o exportá CLOUDFLARE_API_TOKEN y CLOUDFLARE_ACCOUNT_ID.\n');
    }
    console.error(detail.slice(0, 2000));
    process.exit(1);
  }

  const stdout = result.stdout || '';
  const start = stdout.indexOf('[');
  const end = stdout.lastIndexOf(']');
  if (start === -1 || end === -1) {
    console.error('Respuesta inesperada de wrangler:\n' + stdout.slice(0, 2000));
    process.exit(1);
  }
  const parsed = JSON.parse(stdout.slice(start, end + 1));
  const first = Array.isArray(parsed) ? parsed[0] : parsed;
  const rows = first?.results || [];
  const looksLikeSummary =
    rows.length === 1 && Object.keys(rows[0] || {}).some((key) => /^(Total queries executed|Rows read)$/.test(key));
  if (looksLikeSummary) {
    console.error('wrangler devolvió un resumen en vez de filas. Actualizá wrangler e intentá de nuevo.');
    process.exit(1);
  }
  return rows;
}

function hours(seconds) {
  return `${(Number(seconds || 0) / 3600).toFixed(2)} h`;
}

function pct(used, limit) {
  if (!limit) return '—';
  return `${Math.round((Number(used || 0) / limit) * 100)}%`;
}

const DAY_MS = 24 * 60 * 60 * 1000;

function shortDate(ms) {
  if (!ms) return '—';
  try {
    return new Intl.DateTimeFormat('es-UY', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
    }).format(new Date(Number(ms)));
  } catch {
    return '—';
  }
}

function remainingLabel(ms) {
  if (!ms) return '—';
  const days = Math.ceil((Number(ms) - Date.now()) / DAY_MS);
  if (days <= 0) return 'vencido';
  if (days < 30) return `${days} d`;
  const months = Math.floor(days / 30);
  const rest = days % 30;
  return rest ? `${months} m ${rest} d` : `${months} m`;
}

const args = parseArgs(process.argv.slice(2));
if (args.help) {
  console.log(
    'Uso: npm run usage:report [-- --local] [-- --month=YYYY-MM] [-- --db=nombre-d1] [-- --tz-offset=-180]'
  );
  process.exit(0);
}

tzOffsetMinutes = args.tzOffsetMinutes;
const today = localDayKey();
const month = args.month || localMonthKey();
if (!/^\d{4}-\d{2}$/.test(month)) {
  console.error('--month debe tener formato YYYY-MM');
  process.exit(1);
}

const sql = `
SELECT
  w.id AS workspace_id,
  w.name AS workspace_name,
  u.email AS owner_email,
  COALESCE(s.plan_tier, 'trial') AS plan_tier,
  COALESCE(s.status, 'sin_suscripcion') AS status,
  COALESCE(s.is_founding_promo, 0) AS is_founding_promo,
  s.founding_slot AS founding_slot,
  s.daily_recording_limit_sec AS daily_recording_limit_sec,
  s.trial_ends_at AS trial_ends_at,
  s.current_period_end AS current_period_end,
  COALESCE(s.is_indefinite, 0) AS is_indefinite,
  COALESCE(SUM(CASE WHEN uu.day_key LIKE ${sqlLiteral(`${month}-%`)} THEN uu.used_seconds ELSE 0 END), 0) AS month_seconds,
  COALESCE(SUM(CASE WHEN uu.day_key = ${sqlLiteral(today)} THEN uu.used_seconds ELSE 0 END), 0) AS today_seconds
FROM workspaces w
LEFT JOIN users u ON u.id = w.owner_user_id
LEFT JOIN workspace_subscriptions s ON s.workspace_id = w.id
LEFT JOIN recording_usage_daily uu
  ON uu.workspace_id = w.id AND uu.day_key LIKE ${sqlLiteral(`${month}-%`)}
GROUP BY w.id, w.name, u.email, s.plan_tier, s.status, s.is_founding_promo,
         s.founding_slot, s.daily_recording_limit_sec, s.trial_ends_at,
         s.current_period_end, s.is_indefinite
ORDER BY month_seconds DESC
`.trim();

const rows = runD1(args, sql);

const table = rows.map((row) => {
  const planTier = String(row.plan_tier || 'trial');
  const monthlyLimitSec = PLAN_MONTHLY_HOURS[planTier]
    ? PLAN_MONTHLY_HOURS[planTier] * 3600
    : null;
  const rawDaily = Number(row.daily_recording_limit_sec || 0);
  const dailyLimitSec = rawDaily > 0 ? rawDaily : planTier === 'trial' ? 3600 : null;
  const monthSeconds = Number(row.month_seconds || 0);
  const isIndefinite = Number(row.is_indefinite || 0) !== 0;
  const expiresAt =
    planTier === 'trial' ? row.trial_ends_at : row.current_period_end ?? row.trial_ends_at;
  return {
    workspace: String(row.workspace_name || row.workspace_id),
    titular: String(row.owner_email || '—'),
    fundador: row.founding_slot ? `#${row.founding_slot}/5` : '—',
    plan:
      planTier === 'trial'
        ? Number(row.is_founding_promo || 0) !== 0
          ? 'trial/fundador'
          : 'trial'
        : planTier,
    estado: String(row.status || '—'),
    vence: isIndefinite ? 'sin venc.' : shortDate(expiresAt),
    restan: isIndefinite ? '—' : remainingLabel(expiresAt),
    hoy: hours(row.today_seconds),
    'límite hoy': dailyLimitSec ? hours(dailyLimitSec) : '—',
    '% hoy': pct(row.today_seconds, dailyLimitSec),
    mes: hours(monthSeconds),
    'límite mes': monthlyLimitSec ? hours(monthlyLimitSec) : '—',
    '% mes': pct(monthSeconds, monthlyLimitSec),
  };
});

const monthTotal = rows.reduce((acc, r) => acc + Number(r.month_seconds || 0), 0);
const todayTotal = rows.reduce((acc, r) => acc + Number(r.today_seconds || 0), 0);

console.log(
  `\nOdontoHelper · consumo de dictado · ${month} · ${today} (${args.remote ? 'D1 remoto' : 'D1 local'})\n`
);
if (table.length === 0) {
  console.log('Sin consultorios registrados todavía.\n');
} else {
  console.table(table);
  console.log(`Total del mes: ${hours(monthTotal)} · Total de hoy: ${hours(todayTotal)}`);
}
console.log(
  '\nRecordá que Groq aplica sus límites por organización, no por consultorio:\n' +
    '  Free: 2 h/hora y 8 h/día de audio, 20 req/min y 2000 req/día.\n' +
    '  Con 5 consultorios dictando a la vez, el tope por hora es el primero que se agota.\n'
);
