import type { WorkerEnv } from './types.ts';

export interface TransactionalEmailInput {
  to: string;
  subject: string;
  text: string;
  html?: string;
}

export interface TransactionalEmailResult {
  sent: boolean;
  reason?: 'not-configured' | 'invalid-recipient';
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
  await binding.send({
    from,
    to,
    subject: input.subject,
    text: input.text,
    html: input.html,
  });
  return { sent: true };
}
