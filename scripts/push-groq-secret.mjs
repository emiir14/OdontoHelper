#!/usr/bin/env node
/**
 * Carga GROQ_API_KEY como secreto del Worker en Cloudflare leyéndola de `.dev.vars`.
 *
 * La clave nunca se imprime en pantalla, no viaja por el chat y no queda en el repo:
 * se pega una sola vez en `.dev.vars` (ignorado por git) y este script la envía a
 * Cloudflare por stdin.
 *
 * Uso:
 *   npm run secret:groq                 # lee .dev.vars
 *   npm run secret:groq -- --file=.env.local
 *   npm run secret:groq -- --name=OTRA_CLAVE
 *
 * Requiere `wrangler login` (o CLOUDFLARE_API_TOKEN + CLOUDFLARE_ACCOUNT_ID).
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

function parseArgs(argv) {
  const args = { file: '.dev.vars', name: 'GROQ_API_KEY' };
  for (const arg of argv) {
    if (arg.startsWith('--file=')) args.file = arg.slice('--file='.length);
    else if (arg.startsWith('--name=')) args.name = arg.slice('--name='.length);
    else if (arg === '--help' || arg === '-h') args.help = true;
    else {
      console.error(`Argumento no reconocido: ${arg}`);
      process.exit(1);
    }
  }
  return args;
}

/** Lee un KEY=VALUE simple, ignorando comentarios y comillas. */
function readVar(filePath, name) {
  const raw = fs.readFileSync(filePath, 'utf8');
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq === -1) continue;
    const key = trimmed.slice(0, eq).trim();
    if (key !== name) continue;
    return trimmed
      .slice(eq + 1)
      .trim()
      .replace(/^(['"])(.*)\1$/, '$2')
      .trim();
  }
  return '';
}

const args = parseArgs(process.argv.slice(2));
if (args.help) {
  console.log('Uso: npm run secret:groq [-- --file=.dev.vars] [-- --name=GROQ_API_KEY]');
  process.exit(0);
}

const projectRoot = fileURLToPath(new URL('..', import.meta.url));
const target = path.resolve(projectRoot, args.file);

if (!fs.existsSync(target)) {
  console.error(`No existe ${args.file}. Copiá .dev.vars.example a .dev.vars y pegá la clave ahí.`);
  process.exit(1);
}

const value = readVar(target, args.name);
if (!value) {
  console.error(
    `Falta ${args.name} en ${args.file}. Editá el archivo y pegá la clave (no la pongas en el chat).`
  );
  process.exit(1);
}
if (args.name === 'GROQ_API_KEY' && !/^gsk_[A-Za-z0-9]{20,}/.test(value)) {
  console.error(
    `El valor de ${args.name} no parece una clave de Groq (debería empezar con "gsk_"). ` +
      'Creala en https://console.groq.com/keys'
  );
  process.exit(1);
}

const wranglerBin = fileURLToPath(new URL('../node_modules/wrangler/bin/wrangler.js', import.meta.url));
const wranglerArgs = ['secret', 'put', args.name];

console.log(`Enviando ${args.name} a Cloudflare desde ${args.file} (${value.length} caracteres)...`);

const result = fs.existsSync(wranglerBin)
  ? spawnSync(process.execPath, [wranglerBin, ...wranglerArgs], {
      cwd: projectRoot,
      input: value,
      encoding: 'utf8',
    })
  : spawnSync(process.platform === 'win32' ? 'npx.cmd' : 'npx', ['--no-install', 'wrangler', ...wranglerArgs], {
      cwd: projectRoot,
      input: value,
      encoding: 'utf8',
      shell: process.platform === 'win32',
    });

if (result.error) {
  console.error('No se pudo ejecutar wrangler:', result.error.message);
  process.exit(1);
}

const output = `${result.stdout || ''}${result.stderr || ''}`.trim();
if (result.status !== 0) {
  console.error('Cloudflare rechazó el secreto.');
  if (/not authenticated|login/i.test(output)) {
    console.error('Ejecutá `npx wrangler login` o exportá CLOUDFLARE_API_TOKEN y CLOUDFLARE_ACCOUNT_ID.');
  }
  // Se filtra por las dudas: nunca mostrar la clave.
  console.error(output.split('\n').filter((line) => !line.includes(value)).join('\n').slice(0, 1500));
  process.exit(1);
}

console.log(`✅ ${args.name} cargada en el Worker. Verificá con: curl https://<tu-worker>/api/health`);
