import type { WorkerEnv } from './types.ts';

export interface TransactionalEmailInput {
  to: string;
  subject: string;
  text: string;
  html?: string;
}

export interface TransactionalEmailResult {
  sent: boolean;
  reason?: 'not-configured' | 'invalid-recipient' | 'failed';
}

const RESEND_EMAILS_URL = 'https://api.resend.com/emails';
const DEFAULT_EMAIL_FROM = 'OdontoHelper <hola@odontohelper.app>';

/**
 * Envía un mail transaccional con la API HTTP de Resend.
 * Si falta RESEND_API_KEY o falla el proveedor, devuelve `sent: false` sin romper el flujo.
 */
export async function sendTransactionalEmail(
  env: WorkerEnv,
  input: TransactionalEmailInput
): Promise<TransactionalEmailResult> {
  const to = input.to.trim();
  if (!to || !to.includes('@')) {
    return { sent: false, reason: 'invalid-recipient' };
  }
  const apiKey = (env.RESEND_API_KEY || '').trim();
  if (!apiKey) {
    return { sent: false, reason: 'not-configured' };
  }

  const from = (env.EMAIL_FROM || DEFAULT_EMAIL_FROM).trim();
  if (!from) {
    return { sent: false, reason: 'not-configured' };
  }

  try {
    const response = await fetch(RESEND_EMAILS_URL, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from,
        to: [to],
        subject: input.subject,
        text: input.text,
        ...(input.html ? { html: input.html } : {}),
      }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) {
      return { sent: false, reason: 'failed' };
    }
    await response.json().catch(() => null);
    return { sent: true };
  } catch {
    return { sent: false, reason: 'failed' };
  }
}
