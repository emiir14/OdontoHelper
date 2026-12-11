import type { WorkerEnv } from './types.ts';

export interface TransactionalEmailInput {
  to: string;
  subject: string;
  text: string;
}

export interface TransactionalEmailResult {
  sent: boolean;
  reason?: 'not-configured' | 'invalid-recipient';
}

function toBase64(value: string): string {
  const bytes = new TextEncoder().encode(value);
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

function encodeHeader(value: string): string {
  // RFC 2047 para asuntos/encabezados con acentos.
  return /^[\x20-\x7E]*$/.test(value) ? value : `=?UTF-8?B?${toBase64(value)}?=`;
}

function buildRawMessage(input: TransactionalEmailInput, from: string, date: Date): string {
  const messageId = `${Date.now()}.${Math.random().toString(36).slice(2)}@odontohelper`;
  return [
    `From: ${from}`,
    `To: ${input.to}`,
    `Subject: ${encodeHeader(input.subject)}`,
    `Date: ${date.toUTCString()}`,
    `Message-ID: <${messageId}>`,
    'MIME-Version: 1.0',
    'Content-Type: text/plain; charset=UTF-8',
    'Content-Transfer-Encoding: base64',
    '',
    toBase64(input.text),
  ].join('\r\n');
}

/**
 * Envía un mail transaccional con el binding `send_email` de Cloudflare Email Workers.
 * Si el binding no está configurado, devuelve `sent: false` sin romper el flujo.
 */
export async function sendTransactionalEmail(
  env: WorkerEnv,
  input: TransactionalEmailInput
): Promise<TransactionalEmailResult> {
  const binding = env.EMAIL;
  const to = input.to.trim();
  if (!to || !to.includes('@')) {
    return { sent: false, reason: 'invalid-recipient' };
  }
  if (!binding) {
    return { sent: false, reason: 'not-configured' };
  }

  const from = (env.EMAIL_FROM || 'no-reply@odontohelper.uy').trim();
  const moduleName = 'cloudflare:email';
  const { EmailMessage } = (await import(/* @vite-ignore */ moduleName)) as {
    EmailMessage: new (from: string, to: string, raw: string) => unknown;
  };
  const raw = buildRawMessage({ ...input, to }, from, new Date());
  await binding.send(new EmailMessage(from, to, raw));
  return { sent: true };
}
