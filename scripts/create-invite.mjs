#!/usr/bin/env node
/**
 * Crea una invitación de alta en OdontoHelper.
 *
 * Uso:
 *   npm run invite -- --email dra@consultorio.uy --name "Dra. Ana Pérez" --plan base
 *
 * Requiere que el Worker tenga configurado el secreto ADMIN_API_TOKEN y,
 * para enviar el mail, el binding send_email (ver DEPLOY.md).
 */
import process from 'node:process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

function readArg(name, fallback = '') {
  const idx = process.argv.indexOf(`--${name}`);
  if (idx === -1) return fallback;
  return process.argv[idx + 1] || fallback;
}

/** Lee ADMIN_API_TOKEN de `.dev.vars` si no está en el entorno. */
function readDevVar(name) {
  try {
    const projectRoot = fileURLToPath(new URL('..', import.meta.url));
    const file = path.join(projectRoot, '.dev.vars');
    if (!fs.existsSync(file)) return '';
    for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      const eq = trimmed.indexOf('=');
      if (eq === -1) continue;
      if (trimmed.slice(0, eq).trim() !== name) continue;
      return trimmed
        .slice(eq + 1)
        .trim()
        .replace(/^(['"])(.*)\1$/, '$2')
        .trim();
    }
  } catch {
    // ignore
  }
  return '';
}

const email = readArg('email').trim();
const fullName = readArg('name').trim();
const plan = readArg('plan', '').trim();
const cycle = readArg('cycle', '').trim();
const days = readArg('days', '7').trim();
const site = (
  readArg('site') ||
  process.env.SITE_URL ||
  'https://odontohelper.dashboardsis.workers.dev'
).replace(/\/+$/, '');
const adminToken =
  process.env.ADMIN_API_TOKEN || readArg('admin-token') || readDevVar('ADMIN_API_TOKEN');

if (!email || !email.includes('@')) {
  console.error('Falta --email con un correo válido.');
  process.exit(1);
}
if (!adminToken) {
  console.error('Falta ADMIN_API_TOKEN (variable de entorno o --admin-token).');
  process.exit(1);
}

const res = await fetch(`${site}/api/admin/invitations`, {
  method: 'POST',
  headers: {
    'Content-Type': 'application/json',
    'x-admin-token': adminToken,
  },
  body: JSON.stringify({
    email,
    fullName,
    intendedPlan: plan || undefined,
    intendedCycle: cycle || undefined,
    expiresInDays: Number(days) || 7,
  }),
});

const payload = await res.json().catch(() => null);
if (!res.ok || !payload?.ok) {
  console.error(payload?.error || `Error ${res.status} al crear la invitación.`);
  process.exit(1);
}

console.log('Invitación creada.');
console.log(`Link: ${payload.inviteUrl}`);
console.log(`Vence: ${new Date(payload.expiresAt).toLocaleString('es-UY')}`);
console.log(`Email: ${payload.emailStatus}`);
